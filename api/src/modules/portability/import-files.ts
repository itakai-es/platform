import { createHash } from 'node:crypto'
import { close, constants, fstat, open } from 'node:fs'
import { promisify } from 'node:util'
import yauzl, { type Entry, type ZipFile } from 'yauzl'
import { SNIFF_BYTES, sniff, type SniffedType } from '../../utils/file-signature.js'
import { checkBadgeSvg } from '../../utils/svg-filter.js'
import { planExportRead, type FileUse, type ImportFile } from './format/parse.js'
import {
  DATA_ENTITIES,
  DATA_ENTRY_PATTERN,
  FORMAT_LIMITS,
  MANIFEST_ENTRY,
  fileEntry,
} from './format/v1.js'
import {
  ImportRejectedError,
  REJECT_CODES,
  REVIEW_CODES,
  ZIP_INVALID_REASONS,
  type ReviewCode,
  type ReviewDetail,
  type ZipInvalidReason,
} from './report.js'

/**
 * Leer con seguridad el ZIP de una clase que se importa (entrega 6 del bloque
 * 7; ficheros-y-seguridad.md §3, #4 y #6): el archivo viene de fuera y no ha
 * pasado por ninguna pantalla, así que se trata como hostil.
 *
 * - **Lista cerrada de nombres:** `manifest.json`, `data/<entidad>.json` y
 *   `files/<sha256>.<ext>`. Cualquier otra entrada (una carpeta, `../x`, una
 *   ruta absoluta, un nombre con caracteres raros) rechaza el ZIP. Los nombres
 *   se leen en crudo, sin decodificar: ninguno decide una ruta de disco ni una
 *   carpeta del almacenamiento, que las pone quien importa.
 * - **Topes**, antes de descomprimir nada (lo que dice el directorio central):
 *   5000 entradas, 16 MB por JSON, 50 MB por fichero y 2 GB en total. Al
 *   descomprimir se vuelve a contar: yauzl corta una entrada que da más bytes de
 *   los que dice (una cabecera que miente, una bomba) y aquí se corta también
 *   al pasar del tope.
 * - **Rechazo** de entradas repetidas, enlaces simbólicos y cifradas.
 * - **Cada fichero**, comprobado entero antes de guardarlo: que venga, su
 *   tamaño, su huella (sha256) y su firma, que tiene que encajar con su
 *   extensión y con su uso; las insignias en SVG, además, pasan el filtro.
 *
 * Lo que rompe el ZIP o sus JSON lo rechaza entero (`ImportRejectedError`);
 * un fichero que no pasa sus comprobaciones se queda fuera y va al informe.
 */

const openFd = promisify(open)
const fstatFd = promisify(fstat)

export const IMPORT_LIMITS = {
  /** Entradas del ZIP. */
  entries: FORMAT_LIMITS.zipEntries,
  /** Bytes de cada JSON (`manifest.json` y `data/*.json`). */
  jsonBytes: FORMAT_LIMITS.jsonBytes,
  /** Bytes de todos los JSON que se leen, juntos. */
  jsonTotalBytes: FORMAT_LIMITS.jsonTotalBytes,
  /** Bytes de cada fichero de `files/`: el tope de una subida. */
  fileBytes: FORMAT_LIMITS.fileBytes,
  /** Bytes del ZIP, y de todo lo que lleva descomprimido. */
  totalBytes: FORMAT_LIMITS.zipBytes,
  /**
   * Lo más que puede ocupar descomprimido un fichero de `files/` por cada byte
   * que pesa en el ZIP. Un fichero que pasa (y es de más de
   * `compressionCheckedFrom` bytes) se queda fuera; si lo pasan todos juntos
   * (con más de `compressionTotalFrom` bytes), se rechaza el ZIP entero.
   */
  compressionRatio: FORMAT_LIMITS.compressionRatio,
  compressionCheckedFrom: FORMAT_LIMITS.compressionCheckedFrom,
  compressionTotalFrom: 16 * 1024 * 1024,
} as const

/** Los primeros bytes de un ZIP (la cabecera local de su primera entrada). */
export const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04])

/** Un fichero del archivo: `files/<sha256>.<ext>`. */
const FILE_ENTRY_PATTERN = /^files\/[0-9a-f]{64}\.[a-z0-9]{1,10}$/

/** El tipo de fichero en los permisos Unix de una entrada (los 16 bits altos de sus atributos). */
const S_IFMT = 0o170000
const S_IFREG = 0o100000
/** El ZIP lo hizo un sistema Unix: solo entonces los atributos llevan permisos. */
const HOST_UNIX = 3

const rejectZip = (reason: ZipInvalidReason, detail: ReviewDetail = {}): never => {
  throw new ImportRejectedError(REJECT_CODES.ZIP_INVALID, null, null, { reason, ...detail })
}

/** Un nombre del ZIP tal cual, byte a byte (`latin1`): lo que no es ASCII no casa con la lista. */
function rawName(entry: Entry): string {
  const name = entry.fileName as unknown
  return Buffer.isBuffer(name) ? name.toString('latin1') : String(name)
}

/** El nombre para un aviso o un rechazo: en ASCII visible y con tope. */
function shownName(name: string): string {
  return name.replace(/[^\x20-\x7e]/g, '?').slice(0, 200)
}

/** ¿Es un enlace simbólico (o cualquier cosa que no sea un fichero normal)? */
function isSpecialFile(entry: Entry): boolean {
  if (entry.versionMadeBy >> 8 !== HOST_UNIX) return false
  const type = (entry.externalFileAttributes >>> 16) & S_IFMT
  return type !== 0 && type !== S_IFREG
}

/** Una entrada que no se ha podido leer entera, o que da más de lo que dice. */
class EntryUnreadable extends Error {}
/** Una entrada que pasa de su tope al descomprimirla. */
class EntryTooLarge extends Error {}

/** Los JSON leídos del ZIP, listos para `parseExport`. */
export interface ArchiveJson {
  files: Record<string, Buffer>
  /** El manifiesto ya leído (`ParseOptions.manifest`), si lo hay. */
  manifest?: unknown
  /** Los ficheros de datos que no se han leído (`ParseOptions.skipped`). */
  skipped: string[]
}

/** ¿Es un fichero de datos de esta versión del formato (o el manifiesto)? */
function isKnownJson(name: string): boolean {
  if (name === MANIFEST_ENTRY) return true
  const entity = DATA_ENTRY_PATTERN.exec(name)?.[1]
  return entity !== undefined && (DATA_ENTITIES as readonly string[]).includes(entity)
}

/** La entidad de un JSON del archivo, para los avisos (`manifest`, `missions`…). */
const entityOf = (name: string) => (name === MANIFEST_ENTRY ? 'manifest' : DATA_ENTRY_PATTERN.exec(name)![1]!)

/** El ZIP subido, abierto y con sus entradas ya revisadas por su nombre. */
export interface ImportArchive {
  /** `manifest.json` y `data/*.json`, por su nombre. */
  readonly jsonEntries: ReadonlyMap<string, Entry>
  /** `files/<sha256>.<ext>`, por su nombre. */
  readonly fileEntries: ReadonlyMap<string, Entry>
  /**
   * Los JSON del archivo que hacen falta, leídos con sus topes, para
   * `parseExport` (con `manifest` y `skipped` en sus opciones): primero el
   * manifiesto, que dice cuáles hay que leer (`planExportRead`); los de una
   * versión más nueva, ni se descomprimen.
   */
  readJson(): Promise<ArchiveJson>
  /** Un fichero del archivo, entero y comprobado (ver `readImportFile`). */
  readFile(file: ImportFile, signal?: AbortSignal): Promise<ReadFileResult>
  close(): Promise<void>
}

/**
 * Abre el ZIP de `path` y revisa su directorio central, sin descomprimir nada:
 * los topes, la lista de nombres, las entradas repetidas, los enlaces y las
 * cifradas. Lo que no pasa rechaza el ZIP. Hay que cerrarlo (`close`).
 */
export async function openImportArchive(path: string): Promise<ImportArchive> {
  // Un descriptor de fichero suelto, y no un `FileHandle`: en cuanto yauzl lo
  // tiene, lo cierra él (al cerrar el ZIP y acabar sus lecturas). Hasta
  // entonces, si algo falla, se cierra aquí.
  const fd = await openFd(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  let fdIsOurs = true
  let zip: ZipFile | null = null
  try {
    const info = await fstatFd(fd)
    if (!info.isFile()) rejectZip(ZIP_INVALID_REASONS.UNREADABLE)
    if (info.size > IMPORT_LIMITS.totalBytes) rejectZip(ZIP_INVALID_REASONS.TOO_LARGE, { max: IMPORT_LIMITS.totalBytes })
    try {
      zip = await yauzl.fromFdPromise(fd, {
        lazyEntries: true,
        autoClose: false,
        // En crudo: yauzl no interpreta los nombres (ni el campo extra con el
        // nombre en Unicode); la lista de abajo los compara byte a byte.
        decodeStrings: false,
        validateEntrySizes: true,
      })
    } catch {
      rejectZip(ZIP_INVALID_REASONS.UNREADABLE)
    }
    fdIsOurs = false
    const opened = zip!
    // Un fallo al cerrar el fichero no puede tumbar el proceso (un 'error' sin escuchar).
    opened.on('error', () => {})
    if (opened.entryCount > IMPORT_LIMITS.entries) {
      rejectZip(ZIP_INVALID_REASONS.TOO_MANY_ENTRIES, { max: IMPORT_LIMITS.entries })
    }

    const jsonEntries = new Map<string, Entry>()
    const fileEntries = new Map<string, Entry>()
    let total = 0
    let filesUncompressed = 0
    let filesCompressed = 0
    try {
      for await (const entry of opened.eachEntry()) {
        const name = rawName(entry)
        if (isSpecialFile(entry)) rejectZip(ZIP_INVALID_REASONS.SYMLINK, { entry: shownName(name) })
        if (entry.isEncrypted()) rejectZip(ZIP_INVALID_REASONS.ENCRYPTED, { entry: shownName(name) })
        const isJson = name === MANIFEST_ENTRY || DATA_ENTRY_PATTERN.test(name)
        if (!isJson && !FILE_ENTRY_PATTERN.test(name)) {
          throw new ImportRejectedError(REJECT_CODES.ENTRY_UNEXPECTED, null, null, { entry: shownName(name) })
        }
        if (jsonEntries.has(name) || fileEntries.has(name)) {
          rejectZip(ZIP_INVALID_REASONS.DUPLICATE_ENTRY, { entry: shownName(name) })
        }
        total += entry.uncompressedSize
        if (total > IMPORT_LIMITS.totalBytes) rejectZip(ZIP_INVALID_REASONS.TOO_LARGE, { max: IMPORT_LIMITS.totalBytes })
        if (!isJson) {
          filesUncompressed += entry.uncompressedSize
          filesCompressed += entry.compressedSize
        }
        // Los de una versión más nueva no se leen (ver `readJson`): su tamaño no importa.
        if (isJson && isKnownJson(name) && entry.uncompressedSize > IMPORT_LIMITS.jsonBytes) {
          throw new ImportRejectedError(REJECT_CODES.JSON_TOO_LARGE, entityOf(name), null, { entry: name })
        }
        ;(isJson ? jsonEntries : fileEntries).set(name, entry)
      }
    } catch (error) {
      if (error instanceof ImportRejectedError) throw error
      // El directorio central no se puede leer: roto, truncado, un ZIP64 mal hecho…
      rejectZip(ZIP_INVALID_REASONS.UNREADABLE)
    }
    // Entre todos los ficheros, lo que ocuparían en el disco para lo que pesan:
    // unos pocos MB que se vuelven gigas (40 documentos de 50 MB de ceros).
    if (overCompressed(filesUncompressed, filesCompressed, IMPORT_LIMITS.compressionTotalFrom)) {
      rejectZip(ZIP_INVALID_REASONS.TOO_COMPRESSED, { max: IMPORT_LIMITS.compressionRatio })
    }

    const archive = new OpenArchive(opened, jsonEntries, fileEntries)
    zip = null
    return archive
  } finally {
    zip?.close()
    if (fdIsOurs) close(fd, () => {})
  }
}


class OpenArchive implements ImportArchive {
  constructor(
    private readonly zip: ZipFile,
    readonly jsonEntries: ReadonlyMap<string, Entry>,
    readonly fileEntries: ReadonlyMap<string, Entry>
  ) {}

  async readJson(): Promise<ArchiveJson> {
    const manifestEntry = this.jsonEntries.get(MANIFEST_ENTRY)
    // Sin manifiesto, el lector lo rechaza: no hace falta leer nada.
    if (!manifestEntry) return { files: {}, skipped: [...this.jsonEntries.keys()] }
    const manifestBytes = await this.readJsonEntry(MANIFEST_ENTRY, manifestEntry)
    const plan = planExportRead(manifestBytes, [...this.jsonEntries.keys()])

    // Entre todos, con su tope, antes de descomprimir ninguno más.
    let total = manifestBytes.length
    for (const name of plan.read) total += this.jsonEntries.get(name)!.uncompressedSize
    if (total > IMPORT_LIMITS.jsonTotalBytes) {
      throw new ImportRejectedError(REJECT_CODES.JSON_TOO_LARGE, null, null, { max: IMPORT_LIMITS.jsonTotalBytes })
    }
    const files: Record<string, Buffer> = { [MANIFEST_ENTRY]: manifestBytes }
    for (const name of plan.read) files[name] = await this.readJsonEntry(name, this.jsonEntries.get(name)!)
    return { files, manifest: plan.manifest, skipped: plan.skipped }
  }

  /** Un JSON del archivo, entero y con su tope. */
  private async readJsonEntry(name: string, entry: Entry): Promise<Buffer> {
    try {
      return await readEntry(this.zip, entry, IMPORT_LIMITS.jsonBytes)
    } catch (error) {
      if (error instanceof EntryTooLarge) {
        throw new ImportRejectedError(REJECT_CODES.JSON_TOO_LARGE, entityOf(name), null, { entry: name })
      }
      return rejectZip(ZIP_INVALID_REASONS.UNREADABLE, { entry: name })
    }
  }

  async readFile(file: ImportFile, signal?: AbortSignal): Promise<ReadFileResult> {
    const entry = this.fileEntries.get(fileEntry(file))
    if (!entry) return { ok: false, code: REVIEW_CODES.FILE_MISSING_IN_ARCHIVE }
    const declared = declaredFileProblem(file, entry)
    if (declared) return { ok: false, ...declared }
    let data: Buffer
    try {
      data = await readEntry(this.zip, entry, Math.min(file.size, IMPORT_LIMITS.fileBytes), signal)
    } catch (error) {
      if (signal?.aborted) throw error
      if (error instanceof EntryTooLarge) return { ok: false, code: REVIEW_CODES.FILE_TOO_LARGE }
      // Se corta, da más de lo que dice o va con una compresión que no se conoce.
      return { ok: false, code: REVIEW_CODES.FILE_HASH_MISMATCH }
    }
    if (data.length !== file.size || createHash('sha256').update(data).digest('hex') !== file.sha256) {
      return { ok: false, code: REVIEW_CODES.FILE_HASH_MISMATCH }
    }
    return { ok: true, data, sniffed: sniff(data.subarray(0, SNIFF_BYTES)) }
  }

  async close() {
    // yauzl cierra el fichero cuando acaban también las lecturas que queden.
    this.zip.close()
  }
}

/** Un problema de un fichero: su código y, si hace falta, por qué (`reason`, para su aviso). */
export interface FileProblem {
  code: ReviewCode
  reason?: 'compression'
}

/**
 * ¿Ocuparía descomprimido más de `compressionRatio` veces lo que pesa? Solo a
 * partir de `from` bytes: un fichero pequeño puede comprimir mucho sin que
 * importe. Ni las imágenes, ni los vídeos, ni el audio se acercan; un texto o
 * un PDF de verdad se quedan muy por debajo (y el exportador guarda sin
 * comprimir los que pasan de `compressionCheckedFrom`).
 */
export function overCompressed(uncompressed: number, compressed: number, from: number): boolean {
  return uncompressed > from && uncompressed > IMPORT_LIMITS.compressionRatio * Math.max(compressed, 1)
}

/**
 * Lo que ya se ve, sin leer el fichero, en lo que dice de él el ZIP: que pasa
 * del tope, que comprime demasiado o que no mide lo que dice el manifiesto.
 * Null si nada.
 */
function declaredFileProblem(file: ImportFile, entry: Entry): FileProblem | null {
  if (entry.uncompressedSize > IMPORT_LIMITS.fileBytes) return { code: REVIEW_CODES.FILE_TOO_LARGE }
  if (entry.uncompressedSize !== file.size) return { code: REVIEW_CODES.FILE_HASH_MISMATCH }
  if (overCompressed(entry.uncompressedSize, entry.compressedSize, IMPORT_LIMITS.compressionCheckedFrom)) {
    return { code: REVIEW_CODES.FILE_TOO_LARGE, reason: 'compression' }
  }
  return null
}

/**
 * Lo que ya se sabe de un fichero del manifiesto sin descomprimirlo: si falta
 * en el ZIP o no cuadra con lo que dice el manifiesto. Para el informe de la
 * vista previa; al importar se comprueba todo otra vez, leyéndolo.
 */
export function precheckFile(archive: ImportArchive, file: ImportFile): FileProblem | null {
  const entry = archive.fileEntries.get(fileEntry(file))
  if (!entry) return { code: REVIEW_CODES.FILE_MISSING_IN_ARCHIVE }
  return declaredFileProblem(file, entry)
}

/**
 * Una entrada entera, con `max` bytes como mucho. yauzl ya corta la que da más
 * de lo que dice el directorio central; el tope de aquí es por si acaso.
 */
async function readEntry(zip: ZipFile, entry: Entry, max: number, signal?: AbortSignal): Promise<Buffer> {
  if (entry.uncompressedSize > max) throw new EntryTooLarge()
  if (!entry.canDecodeFileData()) throw new EntryUnreadable()
  let stream
  try {
    stream = await zip.openReadStreamPromise(entry)
  } catch {
    throw new EntryUnreadable()
  }
  const chunks: Buffer[] = []
  let size = 0
  try {
    for await (const chunk of stream) {
      if (signal?.aborted) throw signal.reason ?? new Error('aborted')
      size += (chunk as Buffer).length
      if (size > max) throw new EntryTooLarge()
      chunks.push(chunk as Buffer)
    }
  } catch (error) {
    stream.destroy()
    if (error instanceof EntryTooLarge || signal?.aborted) throw error
    throw new EntryUnreadable()
  }
  return Buffer.concat(chunks, size)
}

export type ReadFileResult =
  | { ok: true; data: Buffer; sniffed: SniffedType | null }
  | ({ ok: false } & FileProblem)

// ---- La firma, la extensión y el uso ----

/** Extensiones de imagen: un fichero con una de ellas tiene que serlo. */
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'])

/** Qué puede ser cada uso, por su firma (la extensión de `sniff`). */
const COVER_TYPES = new Set(['png', 'jpg', 'gif', 'webp'])
const BADGE_TYPES = new Set([...COVER_TYPES, 'svg'])

/**
 * Para un documento con una de estas extensiones, las firmas que encajan (`null`,
 * ninguna reconocida: un texto en otra codificación que UTF-8). Con otra
 * extensión, vale cualquier contenido, como al subir un documento: se guarda con
 * el tipo de su firma o, si no la tiene, para descargar.
 */
const DOCUMENT_TYPES: Record<string, readonly (string | null)[]> = {
  pdf: ['pdf'],
  png: ['png'],
  jpg: ['jpg'],
  jpeg: ['jpg'],
  gif: ['gif'],
  webp: ['webp'],
  svg: ['svg'],
  mp4: ['mp4', 'mov', 'm4a'],
  m4v: ['mp4', 'mov'],
  mov: ['mov', 'mp4'],
  m4a: ['m4a', 'mp4'],
  webm: ['webm'],
  mp3: ['mp3'],
  ogg: ['ogg'],
  oga: ['ogg'],
  ogv: ['ogg'],
  wav: ['wav'],
  zip: ['zip'],
  docx: ['zip'],
  xlsx: ['zip'],
  pptx: ['zip'],
  odt: ['zip'],
  ods: ['zip'],
  odp: ['zip'],
  epub: ['zip'],
  doc: ['cfb'],
  xls: ['cfb'],
  ppt: ['cfb'],
  txt: ['txt', null],
  csv: ['txt', null],
  md: ['txt', null],
}

/** El tipo de los documentos de Office, que por su firma son un ZIP o un OLE. */
const OFFICE_MIME: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  epub: 'application/epub+zip',
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
}

/** Cómo se guarda un fichero para un uso: su extensión y su tipo, sacados del contenido. */
export type StoredAs = { ok: true; ext: string; mime: string } | { ok: false; code: ReviewCode }

/**
 * ¿Vale este contenido para este uso, con la extensión que dice el manifiesto?
 * Una portada, solo imagen (PNG, JPEG, GIF o WebP); una insignia, eso o un SVG
 * que pase el filtro; un documento, lo que encaje con su extensión. La
 * extensión y el tipo con los que se guarda salen del contenido: un documento
 * de tipo desconocido, para descargar (`application/octet-stream`). Nunca
 * `text/html`: `sniff` no lo da.
 */
export function storedAs(
  file: Pick<ImportFile, 'ext'>,
  use: FileUse,
  data: Buffer,
  sniffed: SniffedType | null
): StoredAs {
  const mismatch = { ok: false as const, code: REVIEW_CODES.FILE_TYPE_MISMATCH }
  if (use === 'document') {
    const accepted = DOCUMENT_TYPES[file.ext]
    if (accepted && !accepted.includes(sniffed?.ext ?? null)) return mismatch
    const office = sniffed && (sniffed.ext === 'zip' || sniffed.ext === 'cfb') ? OFFICE_MIME[file.ext] : undefined
    return { ok: true, ext: file.ext, mime: office ?? sniffed?.mime ?? 'application/octet-stream' }
  }
  // Una imagen tiene que decir que lo es; si es de otro formato de imagen que el
  // de su extensión, se guarda con la de su contenido.
  if (!IMAGE_EXTENSIONS.has(file.ext) || !sniffed) return mismatch
  const allowed = use === 'cover' ? COVER_TYPES : BADGE_TYPES
  if (!allowed.has(sniffed.ext)) return mismatch
  if (sniffed.ext === 'svg' && !checkBadgeSvg(data).ok) {
    return { ok: false, code: REVIEW_CODES.BADGE_IMAGE_REJECTED }
  }
  return { ok: true, ext: sniffed.ext, mime: sniffed.mime }
}

/** La carpeta de cada uso, en la que la plataforma guarda lo que se sube para él. */
export const USE_FOLDER: Record<FileUse, string> = {
  cover: 'covers/',
  document: 'documents/',
  badge: 'badges/',
}

/** ¿Empieza `head` como un ZIP? */
export function looksLikeZip(head: Uint8Array): boolean {
  return head.length >= ZIP_MAGIC.length && ZIP_MAGIC.every((byte, i) => head[i] === byte)
}
