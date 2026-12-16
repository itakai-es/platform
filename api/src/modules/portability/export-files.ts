import { createHash } from 'node:crypto'
import { Transform, Writable, type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { clipChars } from '../../utils/design-rules.js'
import { SNIFF_BYTES, sniff } from '../../utils/file-signature.js'
import {
  readStoredFile,
  uploadExtension,
  uploadResolver,
  type StoredUpload,
} from '../storage/storage.service.js'
import { TransferFailure } from '../transfers/transfer-handlers.js'
import { FORMAT_LIMITS, fileEntry, type ExportFileInfo, type ExportManifest } from './format/v1.js'
import type { ClassSnapshot, FileRef } from './snapshot.js'

/**
 * Los ficheros de la clase que se exporta: qué es cada referencia de la
 * instantánea (`snapshot.files`) y, los subidos a la plataforma, su huella,
 * para el manifiesto y para meterlos en el ZIP (`class-export.ts`).
 *
 * Cada referencia es una de cuatro cosas (`ExportFileInfo`):
 *  - `file`: un fichero de la plataforma, leído con `readStoredFile` solo de
 *    las carpetas de su columna (`USE_FOLDERS`): así una dirección escrita a
 *    mano no mete en el ZIP un fichero de otra carpeta, ni un documento
 *    privado como portada. Si no está (o no está donde debe), `missing`;
 *  - `static`: una ruta del frontend (`/badges/…`, `/app/…`), que no viaja;
 *  - `link`: una dirección de fuera (un documento de tipo enlace), que nunca se
 *    descarga;
 *  - null: nada que se pueda llevar (no viaja, y lo que la usa se queda sin él).
 *
 * Cada contenido va una sola vez en el ZIP: lo que va es lo que nombra el
 * manifiesto (`zipSources`), que junta las referencias a un mismo contenido.
 *
 * Cada fichero se lee dos veces, en flujo y sin guardarlo en ningún sitio: una
 * para su huella (el nombre del ZIP es `files/<sha256>.<ext>` y va en la
 * cabecera de la entrada, antes que los datos) y otra al escribirlo, que
 * comprueba que la huella sigue siendo la misma.
 */

/** Para qué usa la clase un fichero: decide de qué carpetas se puede leer. */
type FileUse = 'cover' | 'document' | 'badge'

/**
 * Carpetas de las que se lee cada columna, las mismas en las que la plataforma
 * guarda lo que se sube o se genera para ella.
 */
const USE_FOLDERS: Record<FileUse, readonly string[]> = {
  cover: ['covers/', 'ai-generated/covers/'],
  document: ['documents/'],
  badge: ['badges/', 'ai-generated/badges/'],
}

/** Rutas del frontend que viajan como tales (las mismas que acepta el lector). */
const STATIC_PATH = /^\/(?:badges|app)\/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*$/

/** Topes del manifiesto (`v1.ts`): lo que no cabe no viaja. */
const MAX_LINK = 4096
const MAX_STATIC = 1024
const MAX_MIME = 255
const MAX_NAME = 1000

/** Veces que se intenta leer un fichero que se corta a medias (el almacenamiento externo). */
const READ_ATTEMPTS = 3

/** Ficheros que ya van comprimidos: en el ZIP, tal cual (*store*). El resto, con *deflate*. */
const STORED_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'gif',
  'mp4', 'm4v', 'webm', 'mov', 'mp3', 'm4a', 'ogg', 'oga',
  'zip', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp',
])

/** ¿Va ya comprimido el fichero de esta extensión? */
export const isPrecompressed = (ext: string) => STORED_EXTENSIONS.has(ext)

/**
 * ¿Se comprime en el ZIP? Lo que ya va comprimido, no; lo demás, sí, salvo a
 * partir de `compressionCheckedFrom` bytes: al importarlo, un fichero grande
 * que comprime demasiado se queda fuera (un PDF o un texto muy repetitivos), y
 * guardado tal cual nunca pasa del tope.
 */
export const shouldCompress = (source: { ext: string; size: number }) =>
  !isPrecompressed(source.ext) && source.size < FORMAT_LIMITS.compressionCheckedFrom

/** Lo que se sabe de un documento que usa el fichero: su tipo y su nombre original. */
interface DocumentInfo {
  mimeType: string | null
  fileName: string | null
}

/** Un fichero de la plataforma que va en el ZIP. */
export interface ZipFileSource {
  /** `files/<sha256>.<ext>`, como lo nombra el manifiesto. */
  entry: string
  stored: StoredUpload
  folders: readonly string[]
  sha256: string
  size: number
  ext: string
}

export interface DescribedFiles {
  /** Lo que dice el manifiesto de cada referencia de la instantánea. */
  meta: Map<FileRef, ExportFileInfo | null>
  /** De dónde se lee cada referencia que va en el ZIP (ver `zipSources`). */
  stored: Map<FileRef, Omit<ZipFileSource, 'entry'>>
}

export interface DescribeOptions {
  signal: AbortSignal
  /** Una referencia más ya descrita, de `total`: para el avance. */
  onFile?: (done: number, total: number) => void
}

/** Para qué se usa cada referencia y qué dicen de ella sus documentos. */
function usesOf(snapshot: ClassSnapshot) {
  const uses = new Map<FileRef, Set<FileUse>>()
  const documents = new Map<FileRef, DocumentInfo>()
  const use = (ref: FileRef | null, how: FileUse) => {
    if (ref) uses.set(ref, (uses.get(ref) ?? new Set()).add(how))
  }
  use(snapshot.class.backgroundImage, 'cover')
  for (const m of snapshot.missions) {
    use(m.backgroundImage, 'cover')
    for (const d of m.documents) {
      use(d.fileUrl, 'document')
      if (!documents.has(d.fileUrl)) {
        documents.set(d.fileUrl, { mimeType: d.mimeType, fileName: d.fileName })
      }
    }
    if (m.badge) use(m.badge.imageUrl, 'badge')
  }
  return { uses, documents }
}

/**
 * La instantánea con una referencia propia para cada documento que comparte
 * dirección con una imagen (una portada o una insignia). La plataforma no lo
 * genera así, pero una dirección escrita a mano sí podría: así cada uso se lee
 * solo de sus carpetas (la imagen sigue viajando y el documento, que no está
 * en la suya, va como ausente) y el archivo nunca mezcla un documento privado
 * con una imagen pública, que el lector rechazaría.
 */
export function separateDocumentFiles(snapshot: ClassSnapshot): ClassSnapshot {
  const images = new Set<FileRef>()
  if (snapshot.class.backgroundImage) images.add(snapshot.class.backgroundImage)
  for (const m of snapshot.missions) {
    if (m.backgroundImage) images.add(m.backgroundImage)
    if (m.badge?.imageUrl) images.add(m.badge.imageUrl)
  }
  const shared = snapshot.missions.some(m => m.documents.some(d => images.has(d.fileUrl)))
  if (!shared) return snapshot

  const urlOf = new Map(snapshot.files.map(file => [file.id, file.url]))
  const files = [...snapshot.files]
  const taken = new Set(files.map(file => file.id))
  const own = new Map<FileRef, FileRef>()
  const ownRef = (ref: FileRef) => {
    let id = own.get(ref)
    if (!id) {
      let n = files.length + 1
      while (taken.has(`f${n}`)) n++
      id = `f${n}`
      taken.add(id)
      own.set(ref, id)
      files.push({ id, url: urlOf.get(ref)! })
    }
    return id
  }
  return {
    ...snapshot,
    missions: snapshot.missions.map(m => ({
      ...m,
      documents: m.documents.map(d => (images.has(d.fileUrl) ? { ...d, fileUrl: ownRef(d.fileUrl) } : d)),
    })),
    files,
  }
}

const isExternalLink = (url: string) => {
  try {
    const { protocol } = new URL(url)
    return protocol === 'https:' || protocol === 'http:'
  } catch {
    return false
  }
}

const abortedFailure = () => new TransferFailure('ABORTED')

class FileTooLarge extends Error {}

/** Lo que se lee de un fichero en la primera pasada. */
interface FileFingerprint {
  sha256: string
  size: number
  head: Buffer
  contentType: string | null
}

/**
 * La huella, el tamaño y el principio de un fichero guardado, leído en flujo.
 * Null si no está; `too-large` si pasa del tope del formato. Si el flujo se
 * corta a medias, se vuelve a intentar; a la tercera, falla la exportación con
 * `EXPORT_FILE_UNREADABLE` (un fichero que está y no se puede leer no se da por
 * ausente: la copia saldría sin él sin que nadie lo supiera).
 */
async function fingerprint(
  stored: StoredUpload,
  folders: readonly string[],
  signal: AbortSignal
): Promise<FileFingerprint | null | 'too-large'> {
  for (let attempt = 1; ; attempt++) {
    if (signal.aborted) throw abortedFailure()
    const read = await readStoredFile(stored, folders)
    if (!read) return null
    const hash = createHash('sha256')
    const head: Buffer[] = []
    let headBytes = 0
    let size = 0
    const sink = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        size += chunk.length
        if (size > FORMAT_LIMITS.fileBytes) return callback(new FileTooLarge())
        hash.update(chunk)
        if (headBytes < SNIFF_BYTES) {
          head.push(chunk.subarray(0, SNIFF_BYTES - headBytes))
          headBytes += Math.min(chunk.length, SNIFF_BYTES - headBytes)
        }
        callback()
      },
    })
    try {
      await pipeline(read.stream, sink, { signal })
      return {
        sha256: hash.digest('hex'),
        size,
        head: Buffer.concat(head),
        contentType: read.contentType,
      }
    } catch (error) {
      if (signal.aborted) throw abortedFailure()
      if (error instanceof FileTooLarge) return 'too-large'
      if (attempt >= READ_ATTEMPTS) {
        throw new TransferFailure(
          'EXPORT_FILE_UNREADABLE',
          error instanceof Error ? error.message : String(error)
        )
      }
    }
  }
}

/** Un tipo MIME que cabe en el manifiesto, o null. */
const fitMime = (value: string | null | undefined) =>
  value && value.length <= MAX_MIME && /^[\w.+-]+\/[\w.+-]+$/.test(value) ? value : null

/**
 * Qué es cada fichero de la instantánea y, de los que van en el ZIP, su huella
 * y de dónde se lee. Lee cada fichero de la plataforma una vez, de principio a
 * fin (primera pasada); no escribe nada.
 */
export async function describeSnapshotFiles(
  snapshot: ClassSnapshot,
  { signal, onFile }: DescribeOptions
): Promise<DescribedFiles> {
  const { uses, documents } = usesOf(snapshot)
  const resolve = await uploadResolver()
  const meta = new Map<FileRef, ExportFileInfo | null>()
  const storedFiles = new Map<FileRef, Omit<ZipFileSource, 'entry'>>()

  const total = snapshot.files.length
  for (const { id, url } of snapshot.files) {
    if (signal.aborted) throw abortedFailure()
    onFile?.(meta.size, total)
    const how = uses.get(id) ?? new Set<FileUse>()
    // Un documento que comparte referencia con una imagen ya no llega aquí
    // (`separateDocumentFiles`); si llegara, el lector lo rechazaría: no viaja.
    if (how.size === 0 || (how.has('document') && how.size > 1)) {
      meta.set(id, null)
      continue
    }

    const stored = resolve(url)
    if (!stored) {
      if (STATIC_PATH.test(url) && url.length <= MAX_STATIC) meta.set(id, { kind: 'static', path: url })
      else if (isExternalLink(url) && url.length <= MAX_LINK) meta.set(id, { kind: 'link', url })
      else meta.set(id, null)
      continue
    }

    const folders = [...new Set([...how].flatMap(use => USE_FOLDERS[use]))]
    const doc = documents.get(id)
    const ext = uploadExtension(stored.key)
    const originalName = doc?.fileName ? clipChars(doc.fileName, MAX_NAME) : null
    const found = await fingerprint(stored, folders, signal)
    if (found === null || found === 'too-large') {
      if (found === 'too-large') {
        console.warn(`[class-export] un fichero de la clase pasa del tope de ${FORMAT_LIMITS.fileBytes} bytes: va como ausente`)
      }
      meta.set(id, {
        kind: 'file',
        sha256: null,
        size: null,
        ext,
        mimeType: fitMime(doc?.mimeType) ?? 'application/octet-stream',
        originalName,
        missing: true,
      })
      continue
    }

    const sniffed = sniff(found.head)
    meta.set(id, {
      kind: 'file',
      sha256: found.sha256,
      size: found.size,
      ext,
      mimeType:
        fitMime(doc?.mimeType) ?? sniffed?.mime ?? fitMime(found.contentType) ?? 'application/octet-stream',
      originalName,
      missing: false,
    })
    storedFiles.set(id, { stored, folders, sha256: found.sha256, size: found.size, ext })
  }

  return { meta, stored: storedFiles }
}

/**
 * Lo que va en `files/` del ZIP: cada entrada que nombra el manifiesto ya
 * escrito, una vez, leída de la primera referencia que la nombra. Así el ZIP
 * lleva justo lo que dice su manifiesto (que junta en una entrada las
 * referencias a un mismo contenido: ver `serializeSnapshot`).
 */
export function zipSources(manifest: ExportManifest, described: DescribedFiles): ZipFileSource[] {
  const sources = new Map<string, ZipFileSource>()
  for (const file of manifest.files) {
    if (file.kind !== 'file' || file.missing || !file.sha256) continue
    const entry = fileEntry({ sha256: file.sha256, ext: file.ext })
    const from = described.stored.get(file.id)
    if (sources.has(entry)) continue
    if (!from || from.sha256 !== file.sha256) {
      throw new Error(`El manifiesto nombra un fichero que no se ha leído (${file.id})`)
    }
    sources.set(entry, { entry, ...from })
  }
  return [...sources.values()]
}

/**
 * Abre otra vez un fichero que va en el ZIP (segunda pasada) y lo devuelve
 * pasando por una comprobación de su huella: si al acabar no es la misma que
 * en la primera pasada (lo han cambiado entre medias), el flujo falla con
 * `EXPORT_FILE_CHANGED`. Si ya no está, también.
 *
 * El flujo del almacenamiento queda unido al devuelto con `pipeline`, que
 * escucha los errores de los dos: un corte a medias no tira el proceso, llega
 * a `onError` (una sola vez) y destruye los dos.
 */
export async function openVerifiedSource(
  source: ZipFileSource,
  onError: (error: Error) => void,
  onBytes?: (bytes: number) => void
): Promise<Readable> {
  const read = await readStoredFile(source.stored, source.folders)
  if (!read) throw new TransferFailure('EXPORT_FILE_CHANGED')
  const hash = createHash('sha256')
  let size = 0
  const verify = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length
      if (size > source.size) return callback(new TransferFailure('EXPORT_FILE_CHANGED'))
      hash.update(chunk)
      onBytes?.(chunk.length)
      callback(null, chunk)
    },
    flush(callback) {
      if (size !== source.size || hash.digest('hex') !== source.sha256) {
        return callback(new TransferFailure('EXPORT_FILE_CHANGED'))
      }
      callback()
    },
  })
  let reported = false
  void pipeline(read.stream, verify).catch((error: unknown) => {
    if (reported) return
    reported = true
    onError(
      error instanceof TransferFailure
        ? error
        : new TransferFailure('EXPORT_FILE_UNREADABLE', error instanceof Error ? error.message : String(error))
    )
  })
  return verify
}
