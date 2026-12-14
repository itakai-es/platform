import type { z } from 'zod'
import type { Prisma } from '../../../generated/prisma/client.js'
import { resolveClassSettings } from '../../../utils/class-settings.js'
import { clipChars, fitsChars } from '../../../utils/design-rules.js'
import { jsonShapeOverflow } from '../../../utils/json-shape.js'
import { storableJson, storableText } from '../../../utils/storable-text.js'
import { resolveLevelConfig } from '../../../utils/level-config.js'
import { HINT_LIMITS, normalizeHintCost } from '../../../utils/mission-hints.js'
import {
  MISSION_PREREQUISITE_LIMIT,
  orderViolation,
  pathOrder,
  type PathEdge,
} from '../../../utils/mission-path.js'
import { resolveRankingConfig } from '../../../utils/ranking-config.js'
import { scheduleConfigSchema } from '../../teachers/schedule-config.schema.js'
import { uploadResolver } from '../../storage/storage.service.js'
import {
  ImportRejectedError,
  REJECT_CODES,
  REVIEW_CODES,
  ReviewReport,
  titleKey,
  type RejectCode,
  type ReviewDetail,
  type ReviewItem,
  type ReviewTitles,
} from '../report.js'
import type {
  ClassSnapshot,
  FileRef,
  SnapshotDocument,
  SnapshotFile,
  SnapshotMission,
} from '../snapshot.js'
import {
  COUNT_KEYS,
  DATA_ENTITIES,
  DATA_ENTRY_PATTERN,
  dataEntry,
  FORMAT_LIMITS,
  FORMAT_NAME,
  FORMAT_VERSION_STRING,
  LENIENT_SCHEMAS,
  LOCAL_ID,
  MANIFEST_ENTRY,
  STRICT_SCHEMAS,
  TEXT_LIMITS,
  type DataEntity,
  type ExportData,
  type ExportManifest,
  type ManifestFile,
  type RowEntity,
} from './v1.js'
import {
  formatVersionString,
  parseFormatVersion,
  upgradeExport,
  versionPlan,
  type FormatVersion,
  type RawExport,
  type Upgrader,
  type VersionPlan,
} from './version.js'

/**
 * Del archivo de una clase a su instantánea, con el informe de lo que hay que
 * revisar. Es puro: recibe los JSON del archivo por su nombre en el ZIP
 * (`manifest.json` y `data/<entidad>.json`, como texto o como bytes) y no toca
 * la base ni el almacenamiento. Los ficheros (`files/…`) los lee, comprueba y
 * guarda quien importa (entrega 6), con la lista que devuelve esto.
 *
 * Comprueba, en este orden (datos-y-formato.md §3.2 y §3.3), y lo que no tiene
 * arreglo rechaza el archivo entero con su código (`ImportRejectedError`):
 *
 * 1. el manifiesto y su versión (una mayor más vieja se actualiza; una más
 *    nueva se rechaza);
 * 2. la estructura, con zod en modo estricto (en una menor más nueva, lo
 *    desconocido se quita y se apunta);
 * 3. ids únicos y referencias que existen;
 * 4. recuentos que cuadran con el manifiesto;
 * 5. el mapa de misiones: sin requisitos a sí mismas, repetidos, de más ni en
 *    círculo;
 * 6. como mucho 10 pistas por misión (si no, se rechaza) y una insignia (las
 *    de más se descartan con aviso);
 * 7. los valores: textos recortados a su tope y configuración corregida por sus
 *    normas, como al guardar; cada cambio, al informe.
 *
 * Además, ningún texto del archivo llega con caracteres de control (salvo el
 * tabulador y los saltos de línea) ni medios caracteres sueltos: se quitan nada
 * más validar la estructura (`storableText`).
 */

/** Para qué usa la clase un fichero, que decide su carpeta al guardarlo. */
export type FileUse = 'cover' | 'document' | 'badge'

/** Un fichero del archivo que hay que guardar: va en el ZIP como `files/<sha256>.<ext>`. */
export type ImportFile = Extract<ManifestFile, { kind: 'file' }> & {
  sha256: string
  size: number
  missing: false
  /** Dónde se usa: la carpeta la decide esto, nunca el archivo. */
  uses: FileUse[]
}

export interface ParsedExport {
  /** El manifiesto, ya validado (y actualizado, si era de una versión más vieja). */
  manifest: ExportManifest
  /** La versión del formato con la que llegó el archivo. */
  sourceVersion: string
  /**
   * La clase, lista para `createClassFromSnapshot`. En `files` solo trae lo que
   * ya tiene dirección sin guardar nada (documentos de tipo enlace y rutas del
   * frontend): cada fichero del archivo lo guarda quien importa y añade aquí su
   * dirección nueva con la misma referencia. Una referencia sin dirección se
   * queda sin fichero al crear la clase.
   */
  snapshot: ClassSnapshot
  /** Los ficheros del archivo que usa la clase, para guardarlos. */
  files: ImportFile[]
  report: ReviewItem[]
  /** El título de cada fila que puede nombrar un aviso (ver `withTitles`). */
  titles: ReviewTitles
}

export interface ParseOptions {
  /** Para las fechas que ya han pasado. Sin ella, ahora. */
  now?: Date
  /** Los actualizadores de versiones mayores más viejas (ver `version.ts`). */
  upgraders?: ReadonlyMap<number, Upgrader>
  /**
   * ¿Es `url` un fichero de esta instalación, público o privado, en disco o en
   * el almacenamiento externo? Un documento de tipo enlace así se quita y va al
   * informe: abriría un fichero sin pasar por el acceso a su misión (los
   * documentos de otra clase, las entregas del alumnado), como al crear un
   * enlace (ver `uploadMissionDocument`). Obligatorio: lo da `platformUrlCheck`.
   */
  isPlatformUrl: (url: string) => boolean
  /** El manifiesto ya leído del JSON (`planExportRead`): así no se lee dos veces. */
  manifest?: unknown
  /** Ficheros de datos del archivo que no se han leído (`planExportRead`). */
  skipped?: readonly string[]
}

/**
 * El `isPlatformUrl` de esta instalación, con su almacenamiento de ahora:
 * cualquier fichero suyo, público o privado (`uploadResolver`).
 */
export async function platformUrlCheck(): Promise<(url: string) => boolean> {
  const locate = await uploadResolver()
  return url => locate(url) !== null
}

/**
 * ¿Apunta `url` a un fichero de la plataforma? Se mira tal cual y en sus
 * formas normalizadas (servidor en minúsculas, sin `./` ni `../`, y con el
 * camino decodificado), que el navegador o el almacenamiento entenderían
 * igual: `https://FICHEROS…/docu%6Dents/x` es `https://ficheros…/documents/x`.
 */
function pointsToPlatform(url: string, isPlatformUrl: (url: string) => boolean): boolean {
  const forms = new Set([url])
  try {
    const parsed = new URL(url)
    forms.add(parsed.href)
    forms.add(`${parsed.origin}${parsed.pathname}`)
    try {
      forms.add(`${parsed.origin}${decodeURIComponent(parsed.pathname)}`)
    } catch {
      // Un camino mal codificado: basta con las otras formas.
    }
  } catch {
    // No es una URL: ya se ha mirado tal cual.
  }
  return [...forms].some(form => isPlatformUrl(form))
}

/** Caracteres de control, los saltos incluidos: para lo que va de una línea (nombres de campo, caminos). */
const LINE_CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/g
/** Largo de lo que el archivo pone en el informe o en un rechazo (un nombre de campo, un camino). */
const REPORTED_TEXT_MAX = 200

/** Un texto del archivo para el informe o un rechazo: en una línea, sin control y con tope. */
function reportedText(value: string): string {
  return clipChars(
    storableText(value.slice(0, REPORTED_TEXT_MAX * 4)).replace(LINE_CONTROL_CHARS, ''),
    REPORTED_TEXT_MAX
  )
}

/**
 * `value` (lo que ha validado zod) con cada texto sin caracteres de control ni
 * medios caracteres sueltos (`storableText`), también los de la configuración:
 * nada que la base no pueda guardar. `changed` recibe el camino de cada uno que
 * cambia. Objetos y listas nuevos, con las claves de zod: ninguna es `__proto__`.
 */
function withoutControls<T>(
  value: T,
  changed: (path: (string | number)[]) => void,
  path: (string | number)[] = []
): T {
  if (typeof value === 'string') {
    const clean = storableText(value)
    if (clean !== value) changed(path)
    return clean as T
  }
  if (Array.isArray(value)) {
    return value.map((item, i) => withoutControls(item, changed, [...path, i])) as T
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, withoutControls(item, changed, [...path, key])])
    ) as T
  }
  return value
}

/** Las rutas del frontend que pueden viajar como tales: las insignias del sistema y las imágenes de la app. */
const STATIC_PATH = /^\/(?:badges|app)\/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*$/

const hasOwn = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key)

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function reject(
  code: RejectCode,
  entity: string | null = null,
  ref: string | null = null,
  detail: ReviewDetail | null = null
): never {
  throw new ImportRejectedError(code, entity, ref, detail)
}

/** Un JSON del archivo, con su tope de tamaño. */
function readJson(content: unknown, entity: string, entry: string): unknown {
  let text: string
  if (typeof content === 'string') {
    // Cada unidad de UTF-16 es al menos un byte en UTF-8: si ya pasa en unidades, pasa.
    if (content.length > FORMAT_LIMITS.jsonBytes || Buffer.byteLength(content, 'utf8') > FORMAT_LIMITS.jsonBytes) {
      reject(REJECT_CODES.JSON_TOO_LARGE, entity, null, { entry })
    }
    text = content
  } else if (content instanceof Uint8Array) {
    if (content.byteLength > FORMAT_LIMITS.jsonBytes) {
      reject(REJECT_CODES.JSON_TOO_LARGE, entity, null, { entry })
    }
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(content)
    } catch {
      reject(REJECT_CODES.JSON_INVALID, entity, null, { entry })
    }
  } else {
    reject(REJECT_CODES.JSON_INVALID, entity, null, { entry })
  }
  // Antes de leerlo, sus piezas (ver `jsonShapeOverflow`).
  const over = jsonShapeOverflow(text, { containers: FORMAT_LIMITS.jsonContainers, values: FORMAT_LIMITS.jsonValues })
  if (over) {
    const max = over === 'containers' ? FORMAT_LIMITS.jsonContainers : FORMAT_LIMITS.jsonValues
    reject(REJECT_CODES.LIMIT_EXCEEDED, entity, null, { entry, max })
  }
  try {
    return JSON.parse(text)
  } catch {
    reject(REJECT_CODES.JSON_INVALID, entity, null, { entry })
  }
}

/** `missions[3].status`, para decir dónde está el fallo. */
function formatPath(path: (string | number)[]): string {
  return path.map((p, i) => (typeof p === 'number' ? `[${p}]` : i === 0 ? p : `.${p}`)).join('')
}

/** El id local de la fila donde está el fallo, si lo tiene. */
function rowRef(value: unknown, path: (string | number)[]): string | null {
  if (!Array.isArray(value) || typeof path[0] !== 'number') return null
  const row: unknown = value[path[0]]
  if (!isPlainObject(row)) return null
  return typeof row.id === 'string' && LOCAL_ID.test(row.id) ? row.id : null
}

function rejectIssue(entity: string, value: unknown, issue: z.ZodIssue): never {
  let code: RejectCode = REJECT_CODES.STRUCTURE_INVALID
  // El camino puede llevar claves del archivo (un campo de más, la fecha de una
  // excepción): en una línea y con tope.
  let path = formatPath(issue.path)
  switch (issue.code) {
    case 'unrecognized_keys':
      code = REJECT_CODES.FIELD_UNKNOWN
      path = formatPath([...issue.path, reportedText(issue.keys[0] ?? '')])
      break
    case 'invalid_enum_value':
    case 'invalid_literal':
    case 'invalid_union':
    case 'invalid_union_discriminator':
      code = REJECT_CODES.ENUM_UNKNOWN
      break
    case 'too_big':
      code = REJECT_CODES.LIMIT_EXCEEDED
      break
  }
  reject(code, entity, rowRef(value, issue.path), { path: reportedText(path) || null })
}

/** Un JSON de configuración pasado a texto con las claves en orden, para comparar el antes y el después. */
function canonical(value: unknown): string {
  const sorted = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sorted)
    if (!isPlainObject(v)) return v
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map(k => [k, sorted(v[k])])
    )
  }
  return JSON.stringify(sorted(value)) ?? 'undefined'
}

const toJson = (value: unknown) => value as Prisma.JsonValue

/** Agrupa `rows` por su misión, en el orden de `orderIndex` (a igualdad, el del archivo). */
function byMission<T extends { missionId: string; orderIndex?: number }>(rows: T[]) {
  const sorted = [...rows].sort((a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0))
  const grouped = new Map<string, T[]>()
  for (const row of sorted) {
    const list = grouped.get(row.missionId)
    if (list) list.push(row)
    else grouped.set(row.missionId, [row])
  }
  return grouped
}

/** Lo que dice el manifiesto de sí mismo, antes de validarlo: qué versión y cómo se lee. */
interface ManifestHead {
  manifest: Record<string, unknown>
  version: FormatVersion
  sourceVersion: string
  plan: Exclude<VersionPlan, 'too-new'>
}

/** El manifiesto (ya leído del JSON), si es nuestro y de una versión que se puede leer. */
function manifestPlan(rawManifest: unknown): ManifestHead {
  if (!isPlainObject(rawManifest) || rawManifest.format !== FORMAT_NAME) {
    reject(REJECT_CODES.NOT_AN_EXPORT, 'manifest')
  }
  const version = parseFormatVersion(rawManifest.formatVersion)
  if (!version) {
    reject(REJECT_CODES.VERSION_INVALID, 'manifest', null, {
      version:
        typeof rawManifest.formatVersion === 'string' ? reportedText(rawManifest.formatVersion.slice(0, 20)) : null,
    })
  }
  const sourceVersion = formatVersionString(version)
  const plan = versionPlan(version)
  if (plan === 'too-new') {
    reject(REJECT_CODES.VERSION_TOO_NEW, 'manifest', null, {
      version: sourceVersion,
      supported: FORMAT_VERSION_STRING,
    })
  }
  return { manifest: rawManifest, version, sourceVersion, plan }
}

/** Qué ficheros de datos de un archivo hay que leer, y el manifiesto ya leído. */
export interface ExportReadPlan {
  /** El manifiesto, leído del JSON (sin validar): para `ParseOptions.manifest`. */
  manifest: unknown
  /** Los ficheros de datos que hay que leer y dar a `parseExport`. */
  read: string[]
  /** Los que no hace falta leer (de una versión más nueva): para `ParseOptions.skipped`. */
  skipped: string[]
}

/**
 * Antes de leer los ficheros de datos de un archivo: su manifiesto (con su
 * tope) y cuáles hay que leer. Los de esta versión, sí; uno que esta versión no
 * conoce, no: en la misma versión rechaza el archivo y en una menor más nueva
 * solo se avisa de su nombre, así que leerlo no sirve de nada (y un ZIP de unos
 * KB podía traer decenas de JSON de 16 MB). De una mayor más vieja, todos: el
 * actualizador puede necesitarlos. Lo que no tiene arreglo (no es un archivo
 * nuestro, una versión más nueva) se rechaza ya, sin leer nada más.
 */
export function planExportRead(manifestContent: string | Uint8Array, names: readonly string[]): ExportReadPlan {
  const manifest = readJson(manifestContent, 'manifest', MANIFEST_ENTRY)
  const { plan } = manifestPlan(manifest)
  const dataNames = names.filter(name => DATA_ENTRY_PATTERN.test(name))
  if (plan === 'upgrade') return { manifest, read: dataNames, skipped: [] }
  const known = (name: string) => (DATA_ENTITIES as readonly string[]).includes(DATA_ENTRY_PATTERN.exec(name)![1]!)
  return { manifest, read: dataNames.filter(known), skipped: dataNames.filter(name => !known(name)) }
}

/** Fallos que se apuntan al validar un JSON, como mucho; con más, se para (salvo campos de más). */
const ISSUE_LIMIT = 100
/** Campos de más que se apuntan como mucho (una menor más nueva: uno por fila, con margen). */
const UNKNOWN_KEYS_ISSUE_LIMIT = 50_000

class IssueLimitReached extends Error {
  constructor(readonly issue: z.ZodIssue) {
    super('Demasiados fallos al validar')
  }
}

/**
 * `schema.safeParse(value)` sin acumular fallos sin fin: zod sigue validando
 * después del primero (y de un `max`), y un JSON de 16 MB hecho para eso daba
 * millones, con gigas de memoria. Se para al pasar de `ISSUE_LIMIT` fallos (o
 * de `UNKNOWN_KEYS_ISSUE_LIMIT` campos de más) y devuelve el primero. Un
 * archivo bueno no se acerca: solo da algún fallo de prueba en las uniones.
 */
function boundedSafeParse<S extends z.ZodTypeAny>(
  schema: S,
  value: unknown
): { success: true; data: z.infer<S> } | { success: false; issues: z.ZodIssue[] } {
  let issues = 0
  let unknownKeys = 0
  let first: z.ZodIssue | null = null
  const errorMap: z.ZodErrorMap = (issue, ctx) => {
    const full = { ...issue, message: ctx.defaultError } as z.ZodIssue
    if (issue.code === 'unrecognized_keys') {
      if (++unknownKeys > UNKNOWN_KEYS_ISSUE_LIMIT) throw new IssueLimitReached(first ?? full)
    } else {
      first ??= full
      if (++issues > ISSUE_LIMIT) throw new IssueLimitReached(first)
    }
    return { message: ctx.defaultError }
  }
  try {
    const result = schema.safeParse(value, { errorMap })
    return result.success ? { success: true, data: result.data } : { success: false, issues: result.error.issues }
  } catch (error) {
    if (error instanceof IssueLimitReached) return { success: false, issues: [error.issue] }
    throw error
  }
}

/**
 * El archivo `files` (sus JSON, por su nombre en el ZIP) como instantánea, con
 * el informe de lo que hay que revisar y la lista de ficheros que guardar; o
 * `ImportRejectedError` con el motivo, sin nada a medias.
 */
export function parseExport(
  files: Readonly<Record<string, string | Uint8Array>>,
  options: ParseOptions
): ParsedExport {
  // Sin ella, un enlace podría abrir un fichero de la plataforma: no se lee nada.
  if (typeof options?.isPlatformUrl !== 'function') {
    throw new Error('parseExport necesita `isPlatformUrl` (ver `platformUrlCheck`)')
  }
  const now = options.now ?? new Date()
  const report = new ReviewReport()

  // ---- 1. Los nombres, el manifiesto y la versión ----

  // Con los ficheros de datos que no se han leído (ver `planExportRead`).
  const names = [...Object.keys(files), ...(options.skipped ?? [])]
  for (const name of names) {
    if (name !== MANIFEST_ENTRY && !DATA_ENTRY_PATTERN.test(name)) {
      // El nombre lo pone el ZIP: en una línea y con tope.
      reject(REJECT_CODES.ENTRY_UNEXPECTED, null, null, { entry: reportedText(name) })
    }
  }
  if (!hasOwn(files, MANIFEST_ENTRY)) {
    reject(REJECT_CODES.ENTRY_MISSING, 'manifest', null, { entry: MANIFEST_ENTRY })
  }
  // Entre todos, con su tope (antes de leer ninguno).
  let jsonBytes = 0
  for (const content of Object.values(files)) {
    jsonBytes += typeof content === 'string' ? Buffer.byteLength(content, 'utf8') : content.byteLength
  }
  if (jsonBytes > FORMAT_LIMITS.jsonTotalBytes) {
    reject(REJECT_CODES.JSON_TOO_LARGE, null, null, { max: FORMAT_LIMITS.jsonTotalBytes })
  }
  const head = manifestPlan(
    options.manifest !== undefined ? options.manifest : readJson(files[MANIFEST_ENTRY], 'manifest', MANIFEST_ENTRY)
  )
  const { version, sourceVersion, plan } = head
  const newerMinor = plan === 'newer-minor'

  // Los ficheros de datos, por su entidad. Sus nombres ya son de la forma
  // `data/<a-z…>.json`: ninguno puede ser `__proto__`. Solo se leen los de esta
  // versión (los demás, ni se leen: ver `planExportRead`), y de uno en uno: cada
  // uno se valida nada más leerlo y lo leído se suelta antes del siguiente. Una
  // versión mayor más vieja, en cambio, se lee entera para actualizarla.
  const isKnown = (entity: string) => (DATA_ENTITIES as readonly string[]).includes(entity)
  const dataNames = names.filter(name => DATA_ENTRY_PATTERN.test(name))
  let raw: RawExport | null = null
  const unknown: string[] = []
  if (plan === 'upgrade') {
    raw = { manifest: head.manifest, data: {} }
    for (const name of dataNames) {
      const entity = DATA_ENTRY_PATTERN.exec(name)![1]!
      if (!hasOwn(files, name)) reject(REJECT_CODES.VERSION_UNSUPPORTED, 'manifest', null, { version: sourceVersion })
      raw.data[entity] = readJson(files[name], entity, name)
    }
    const upgraded = upgradeExport(raw, version, options.upgraders)
    const reached = upgraded && parseFormatVersion(upgraded.manifest.formatVersion)
    if (!upgraded || !reached || versionPlan(reached) !== 'strict') {
      reject(REJECT_CODES.VERSION_UNSUPPORTED, 'manifest', null, { version: sourceVersion })
    }
    raw = upgraded
    report.add(REVIEW_CODES.FORMAT_UPGRADED, 'manifest', null, { from: sourceVersion })
    unknown.push(...Object.keys(raw.data).filter(entity => !isKnown(entity)))
  } else {
    for (const name of dataNames) {
      const entity = DATA_ENTRY_PATTERN.exec(name)![1]!
      if (!isKnown(entity)) unknown.push(entity)
    }
  }
  for (const entity of unknown) {
    // Un fichero de datos de una versión más nueva se ignora; en esta, sobra.
    if (!newerMinor) reject(REJECT_CODES.ENTRY_UNEXPECTED, null, null, { entry: dataEntry(entity) })
    report.add(REVIEW_CODES.NEWER_VERSION_FIELD, null, null, { entry: dataEntry(entity) })
  }
  for (const entity of DATA_ENTITIES) {
    const present = raw ? hasOwn(raw.data, entity) : hasOwn(files, dataEntry(entity))
    if (!present) reject(REJECT_CODES.ENTRY_MISSING, entity, null, { entry: dataEntry(entity) })
  }

  // ---- 2. La estructura ----

  /**
   * `value` validado con el esquema estricto. En una menor más nueva, si solo
   * sobran campos, se vuelve a validar quitándolos y se apuntan en el informe.
   * Con un tope de fallos (`boundedSafeParse`): un JSON hecho para dar
   * millones no los acumula.
   */
  const validate = <S extends z.ZodTypeAny>(
    entity: string,
    strict: S,
    lenient: z.ZodTypeAny,
    value: unknown
  ): z.infer<S> => {
    const result = boundedSafeParse(strict, value)
    if (result.success) return result.data
    const issues = result.issues
    const other = issues.find(issue => issue.code !== 'unrecognized_keys')
    if (!newerMinor || other) rejectIssue(entity, value, other ?? issues[0]!)
    for (const issue of issues) {
      if (issue.code !== 'unrecognized_keys') continue
      const at = issue.path.filter((p): p is string => typeof p === 'string')
      for (const key of issue.keys) {
        // El nombre lo pone el archivo: en una línea y con tope.
        report.add(REVIEW_CODES.NEWER_VERSION_FIELD, entity, null, {
          field: reportedText([...at, key].join('.')),
        })
      }
    }
    const stripped = boundedSafeParse(lenient, value)
    if (!stripped.success) rejectIssue(entity, value, stripped.issues[0]!)
    return stripped.data as z.infer<S>
  }

  /**
   * Lo validado, sin caracteres de control en ningún texto (también los de la
   * configuración): cada campo que cambia, al informe, con su fila.
   */
  const clean = <T>(entity: string, value: T): T =>
    withoutControls(value, path => {
      const ref =
        entity === 'manifest' && path[0] === 'files'
          ? rowRef((value as { files: unknown }).files, path.slice(1))
          : rowRef(value, path)
      const field = path.filter((p): p is string => typeof p === 'string').join('.')
      report.add(REVIEW_CODES.VALUE_ADJUSTED, entity, ref, { field: reportedText(field) || null })
    })

  const manifest = clean(
    'manifest',
    validate('manifest', STRICT_SCHEMAS.manifest, LENIENT_SCHEMAS.manifest, raw ? raw.manifest : head.manifest)
  )
  const dataOf = <E extends DataEntity>(entity: E) => {
    const name = dataEntry(entity)
    const value = raw ? raw.data[entity] : readJson(files[name], entity, name)
    // Lo leído de la versión vieja, fuera en cuanto se valida.
    if (raw) delete raw.data[entity]
    return clean(entity, validate(entity, STRICT_SCHEMAS.data[entity], LENIENT_SCHEMAS.data[entity], value))
  }
  const data: ExportData = {
    class: dataOf('class'),
    missions: dataOf('missions'),
    enigmas: dataOf('enigmas'),
    hints: dataOf('hints'),
    prerequisites: dataOf('prerequisites'),
    documents: dataOf('documents'),
    badges: dataOf('badges'),
    shop: dataOf('shop'),
    behaviors: dataOf('behaviors'),
  }
  // Un fichero que faltaba en el origen no tiene huella ni tamaño; uno que viaja, sí.
  manifest.files.forEach((file, i) => {
    if (file.kind !== 'file') return
    if (file.missing !== (file.sha256 === null) || file.missing !== (file.size === null)) {
      reject(REJECT_CODES.STRUCTURE_INVALID, 'manifest', file.id, { path: `files[${i}]` })
    }
  })

  // ---- 3. Ids únicos y referencias que existen ----

  const uniqueIds = (entity: string, rows: { id: string }[]) => {
    const ids = new Set<string>()
    for (const row of rows) {
      if (ids.has(row.id)) reject(REJECT_CODES.ID_DUPLICATE, entity, row.id)
      ids.add(row.id)
    }
    return ids
  }
  const missionIds = uniqueIds('missions', data.missions)
  for (const entity of DATA_ENTITIES) {
    if (entity !== 'class' && entity !== 'missions') uniqueIds(entity, data[entity])
  }
  const fileIds = uniqueIds('files', manifest.files)
  // Cada contenido, una sola entrada: el exportador junta los ficheros iguales
  // (ver `serializeSnapshot`). Con dos, el mismo fichero del ZIP podría
  // guardarse a la vez como documento (privado) y como imagen (pública).
  const hashes = new Set<string>()
  for (const file of manifest.files) {
    if (file.kind !== 'file' || file.sha256 === null) continue
    if (hashes.has(file.sha256)) {
      reject(REJECT_CODES.FILE_USE_MIXED, 'files', file.id, { field: 'sha256' })
    }
    hashes.add(file.sha256)
  }

  const needMission = (entity: RowEntity, row: { id: string }, field: string, target: string) => {
    if (!missionIds.has(target)) reject(REJECT_CODES.REFERENCE_BROKEN, entity, row.id, { field, target })
  }
  for (const entity of ['enigmas', 'hints', 'documents', 'badges'] as const) {
    for (const row of data[entity]) needMission(entity, row, 'missionId', row.missionId)
  }
  for (const p of data.prerequisites) {
    needMission('prerequisites', p, 'missionId', p.missionId)
    needMission('prerequisites', p, 'requiredMissionId', p.requiredMissionId)
  }
  for (const id of manifest.omitted.teamMissions) {
    if (!missionIds.has(id)) {
      reject(REJECT_CODES.REFERENCE_BROKEN, 'manifest', null, { field: 'omitted.teamMissions', target: id })
    }
  }
  const needFile = (entity: string, ref: string | null, field: string, target: string | null) => {
    if (target !== null && !fileIds.has(target)) {
      reject(REJECT_CODES.REFERENCE_BROKEN, entity, ref, { field, target })
    }
  }
  needFile('class', null, 'backgroundImage', data.class.backgroundImage)
  for (const m of data.missions) needFile('missions', m.id, 'backgroundImage', m.backgroundImage)
  for (const d of data.documents) needFile('documents', d.id, 'fileUrl', d.fileUrl)
  for (const b of data.badges) needFile('badges', b.id, 'imageUrl', b.imageUrl)

  // ---- 4. Recuentos ----

  for (const [entity, key] of Object.entries(COUNT_KEYS) as [RowEntity, keyof typeof manifest.counts][]) {
    const actual = data[entity].length
    if (manifest.counts[key] !== actual) {
      reject(REJECT_CODES.COUNT_MISMATCH, entity, null, { expected: manifest.counts[key], actual })
    }
  }
  if (manifest.counts.files !== manifest.files.length) {
    reject(REJECT_CODES.COUNT_MISMATCH, 'files', null, {
      expected: manifest.counts.files,
      actual: manifest.files.length,
    })
  }

  // ---- 5. El mapa de misiones ----

  const missions = [...data.missions].sort((a, b) => a.orderIndex - b.orderIndex)
  const edges: PathEdge[] = []
  const pairs = new Set<string>()
  const asked = new Map<string, number>()
  for (const p of data.prerequisites) {
    if (p.missionId === p.requiredMissionId) reject(REJECT_CODES.PREREQUISITE_SELF, 'prerequisites', p.id)
    const pair = `${p.missionId} ${p.requiredMissionId}`
    if (pairs.has(pair)) reject(REJECT_CODES.PREREQUISITE_DUPLICATE, 'prerequisites', p.id)
    pairs.add(pair)
    const n = (asked.get(p.missionId) ?? 0) + 1
    if (n > MISSION_PREREQUISITE_LIMIT) {
      reject(REJECT_CODES.PREREQUISITE_LIMIT, 'missions', p.missionId, { max: MISSION_PREREQUISITE_LIMIT })
    }
    asked.set(p.missionId, n)
    edges.push({ missionId: p.missionId, requiredMissionId: p.requiredMissionId })
  }
  // `pathOrder` no detecta círculos: los deja como estaban, y entonces el orden
  // que devuelve contradice alguna arista.
  const loop = orderViolation(
    pathOrder(
      missions.map(m => m.id),
      edges
    ),
    edges
  )
  if (loop) reject(REJECT_CODES.PREREQUISITE_CYCLE, 'missions', loop.missionId)

  // ---- 6. Pistas e insignias por misión ----

  const hintsByMission = byMission(data.hints)
  for (const [missionId, hints] of hintsByMission) {
    if (hints.length > HINT_LIMITS.perMission) {
      reject(REJECT_CODES.HINT_LIMIT, 'missions', missionId, { max: HINT_LIMITS.perMission })
    }
  }
  // Una por misión: la primera del archivo (el exportador pone la más antigua).
  const badgeByMission = new Map<string, ExportData['badges'][number]>()
  for (const b of data.badges) {
    if (badgeByMission.has(b.missionId)) {
      report.add(REVIEW_CODES.BADGE_EXTRA, 'badges', b.id, { missionId: b.missionId })
    } else {
      badgeByMission.set(b.missionId, b)
    }
  }

  // ---- 7. Ficheros y valores ----

  // Dónde se usa cada fichero del archivo. Uno no puede ser a la vez un
  // documento (privado, se abre comprobando el acceso a su misión) y una
  // imagen (pública): Itakai no lo genera así.
  const fileById = new Map(manifest.files.map(f => [f.id, f]))
  const uses = new Map<FileRef, Set<FileUse>>()
  const use = (ref: FileRef | null, how: FileUse) => {
    if (ref) uses.set(ref, (uses.get(ref) ?? new Set()).add(how))
  }
  use(data.class.backgroundImage, 'cover')
  for (const m of data.missions) use(m.backgroundImage, 'cover')
  for (const d of data.documents) use(d.fileUrl, 'document')
  for (const b of badgeByMission.values()) use(b.imageUrl, 'badge')
  for (const [ref, how] of uses) {
    const file = fileById.get(ref)
    if (file?.kind === 'file' && !file.missing && how.has('document') && how.size > 1) {
      reject(REJECT_CODES.FILE_USE_MIXED, 'files', ref)
    }
  }

  const known: SnapshotFile[] = []
  const knownIds = new Set<FileRef>()
  const toStore = new Set<FileRef>()
  /**
   * La referencia, si lo que apunta vale para ese uso; si no, null y un aviso.
   * Un fichero del archivo se guarda después; un enlace solo vale como
   * documento y si apunta fuera de la plataforma (nunca se descarga); una ruta
   * del frontend, como imagen y si es de las conocidas.
   */
  const keep = (
    ref: FileRef | null,
    how: FileUse,
    entity: string,
    row: string | null,
    field: string
  ): FileRef | null => {
    if (!ref) return null
    const file = fileById.get(ref)!
    const address = (url: string) => {
      if (!knownIds.has(ref)) known.push({ id: ref, url })
      knownIds.add(ref)
      return ref
    }
    switch (file.kind) {
      case 'file':
        if (!file.missing) {
          toStore.add(ref)
          return ref
        }
        report.add(REVIEW_CODES.FILE_MISSING_IN_SOURCE, entity, row, { field })
        return null
      case 'link':
        if (how !== 'document' || !isExternalLink(file.url)) {
          report.add(REVIEW_CODES.FILE_EXTERNAL_REMOVED, entity, row, { field })
          return null
        }
        // Un enlace a un fichero de la plataforma lo abriría sin pasar por el
        // acceso a su misión: los documentos de otra clase, las entregas.
        if (pointsToPlatform(file.url, options.isPlatformUrl)) {
          report.add(REVIEW_CODES.DOCUMENT_LINK_TO_SOURCE, entity, row, { field })
          return null
        }
        return address(file.url)
      case 'static':
        if (how !== 'document' && STATIC_PATH.test(file.path)) return address(file.path)
        report.add(REVIEW_CODES.FILE_STATIC_UNKNOWN, entity, row, { field })
        return null
    }
  }

  /** `value` con su tope de largo; si se pasa, recortado y al informe. */
  const clip = (entity: string, row: string | null, field: string, value: string, max: number) => {
    if (fitsChars(value, max)) return value
    report.add(REVIEW_CODES.TEXT_CLIPPED, entity, row, { field, max })
    return clipChars(value, max)
  }
  const clipOrNull = (entity: string, row: string | null, field: string, value: string | null, max: number) =>
    value === null ? null : clip(entity, row, field, value, max)
  /** Una lista de textos con su tope de elementos y de largo de cada uno. */
  const clipList = (
    entity: string,
    row: string,
    [listField, itemField]: [string, string],
    list: string[],
    maxItems: number,
    maxChars: number
  ) => {
    if (list.length > maxItems) report.add(REVIEW_CODES.TEXT_CLIPPED, entity, row, { field: listField, max: maxItems })
    return list.slice(0, maxItems).map(item => clip(entity, row, itemField, item, maxChars))
  }
  /**
   * La configuración corregida por sus normas: si cambia, al informe. Sus
   * textos, otra vez por `storableJson`: una norma que recorta en unidades de
   * UTF-16 (el título de un nivel) puede partir un emoji por la mitad.
   */
  const adjusted = <T>(field: string, before: unknown, after: T): T => {
    if (canonical(before) !== canonical(after)) {
      report.add(REVIEW_CODES.SETTING_ADJUSTED, 'class', null, { field })
    }
    return storableJson(after)
  }

  // La clase
  const c = data.class
  const T = TEXT_LIMITS
  const settings = adjusted('settings', c.settings, resolveClassSettings(c.settings))
  const levelConfig = c.levelConfig && adjusted('levelConfig', c.levelConfig, resolveLevelConfig(c.levelConfig))
  const rankingConfig =
    c.rankingConfig && adjusted('rankingConfig', c.rankingConfig, resolveRankingConfig(c.rankingConfig))
  let scheduleConfig: unknown = null
  if (c.scheduleConfig) {
    const parsed = scheduleConfigSchema.safeParse(c.scheduleConfig)
    scheduleConfig = adjusted('scheduleConfig', c.scheduleConfig, parsed.success ? parsed.data : null)
  }
  const cls: ClassSnapshot['class'] = {
    name: clip('class', null, 'name', c.name, T.class.name),
    narrative: clipOrNull('class', null, 'narrative', c.narrative, T.class.narrative),
    schedule: clipOrNull('class', null, 'schedule', c.schedule, T.class.schedule),
    backgroundImage: keep(c.backgroundImage, 'cover', 'class', null, 'backgroundImage'),
    subject: clipOrNull('class', null, 'subject', c.subject, T.class.subject),
    language: clipOrNull('class', null, 'language', c.language, T.class.language),
    educationLevel: clipOrNull('class', null, 'educationLevel', c.educationLevel, T.class.educationLevel),
    province: clipOrNull('class', null, 'province', c.province, T.class.province),
    settings: toJson(settings),
    levelConfig: levelConfig ? toJson(levelConfig) : null,
    rankingConfig: rankingConfig ? toJson(rankingConfig) : null,
    scheduleConfig: scheduleConfig ? toJson(scheduleConfig) : null,
  }
  const guide = c.guide ? { content: clip('class', null, 'guide', c.guide.content, T.class.guide) } : null

  // Las misiones, en su orden, con lo que cuelga de cada una.
  const enigmasByMission = byMission(data.enigmas)
  const documentsByMission = byMission(data.documents)
  const snapshotMissions = missions.map((m): SnapshotMission => {
    const badge = badgeByMission.get(m.id)
    return {
      id: m.id,
      title: clip('missions', m.id, 'title', m.title, T.missions.title),
      description: clipOrNull('missions', m.id, 'description', m.description, T.missions.description),
      status: m.status,
      rarity: m.rarity,
      deadline: m.deadline ? new Date(m.deadline) : null,
      backgroundImage: keep(m.backgroundImage, 'cover', 'missions', m.id, 'backgroundImage'),
      orderIndex: m.orderIndex,
      enigmas: (enigmasByMission.get(m.id) ?? []).map(e => ({
        title: clip('enigmas', e.id, 'title', e.title, T.enigmas.title),
        description: clipOrNull('enigmas', e.id, 'description', e.description, T.enigmas.description),
        objectives: clipList(
          'enigmas',
          e.id,
          ['objectives', 'objective'],
          e.objectives,
          T.enigmas.objectives,
          T.enigmas.objective
        ),
        isOptional: e.isOptional,
        xpReward: e.xpReward,
        coinReward: e.coinReward,
        manaReward: e.manaReward,
        orderIndex: e.orderIndex,
      })),
      hints: (hintsByMission.get(m.id) ?? []).map(h => {
        const cost = normalizeHintCost(h.costType, h.cost)
        if (cost.cost !== h.cost) report.add(REVIEW_CODES.VALUE_ADJUSTED, 'hints', h.id, { field: 'cost' })
        return {
          content: clip('hints', h.id, 'content', h.content, T.hints.content),
          orderIndex: h.orderIndex,
          ...cost,
        }
      }),
      documents: (documentsByMission.get(m.id) ?? []).flatMap((d): SnapshotDocument[] => {
        // Sin fichero, un documento no es nada: no llega (el aviso ya lo dice).
        const fileUrl = keep(d.fileUrl, 'document', 'documents', d.id, 'fileUrl')
        if (!fileUrl) return []
        return [
          {
            name: clip('documents', d.id, 'name', d.name, T.documents.name),
            description: clipOrNull('documents', d.id, 'description', d.description, T.documents.description),
            fileUrl,
            fileName: clip('documents', d.id, 'fileName', d.fileName, T.documents.fileName),
            fileSize: d.fileSize,
            mimeType: d.mimeType,
            tags: clipList('documents', d.id, ['tags', 'tag'], d.tags, T.documents.tags, T.documents.tag),
            orderIndex: d.orderIndex,
            uploadedAt: new Date(d.uploadedAt),
          },
        ]
      }),
      badge: badge
        ? {
            name: clip('badges', badge.id, 'name', badge.name, T.badges.name),
            description: clipOrNull('badges', badge.id, 'description', badge.description, T.badges.description),
            imageUrl: keep(badge.imageUrl, 'badge', 'badges', badge.id, 'imageUrl'),
            rarity: badge.rarity,
            category: badge.category,
          }
        : null,
    }
  })

  const snapshot: ClassSnapshot = {
    class: cls,
    guide,
    shopItems: data.shop.map(s => ({
      name: clip('shop', s.id, 'name', s.name, T.shop.name),
      description: clip('shop', s.id, 'description', s.description, T.shop.description),
      price: s.price,
      active: s.active,
      kind: s.kind,
      manaCost: s.manaCost,
      usage: s.usage,
      lifeRestore: s.lifeRestore,
    })),
    behaviors: data.behaviors.map(b => ({
      kind: b.kind,
      name: clip('behaviors', b.id, 'name', b.name, T.behaviors.name),
      description: clip('behaviors', b.id, 'description', b.description, T.behaviors.description),
      xpDelta: b.xpDelta,
      coinDelta: b.coinDelta,
      manaDelta: b.manaDelta,
      lifeDelta: b.lifeDelta,
    })),
    missions: snapshotMissions,
    prerequisites: edges,
    // En el orden del manifiesto.
    files: manifest.files.flatMap(f => known.filter(k => k.id === f.id)),
  }

  // ---- Lo que hay que mirar, aunque haya llegado bien ----

  for (const m of missions) {
    if (m.deadline && new Date(m.deadline) < now) {
      report.add(REVIEW_CODES.DEADLINE_PAST, 'missions', m.id, { deadline: m.deadline })
    }
  }
  for (const id of manifest.omitted.teamMissions) report.add(REVIEW_CODES.TEAM_MISSION, 'missions', id)
  // La propietaria de la clase importada es quien importa; si la daba más gente, no viene.
  if (manifest.omitted.teachers > 1) {
    report.add(REVIEW_CODES.TEACHERS_NOT_IMPORTED, 'class', null, { teachers: manifest.omitted.teachers })
  }
  if (settings.missionMap) report.add(REVIEW_CODES.MISSION_MAP_ON, 'class')
  const pastSlots = pastScheduleSlots(scheduleConfig, now)
  if (pastSlots > 0) report.add(REVIEW_CODES.SCHEDULE_PAST, 'class', null, { slots: pastSlots })

  const importFiles = manifest.files.flatMap((file): ImportFile[] =>
    file.kind === 'file' && toStore.has(file.id)
      ? [{ ...(file as ImportFile), uses: [...(uses.get(file.id) ?? [])] }]
      : []
  )

  // El título de cada fila, para los avisos que hablan de ella (`withTitles`).
  const titles = new Map<string, string>()
  const name = <R extends { id: string }>(entity: RowEntity | 'files', rows: readonly R[], pick: (row: R) => string | null) => {
    for (const row of rows) {
      const title = pick(row)
      if (title) titles.set(titleKey(entity, row.id), title)
    }
  }
  name('missions', data.missions, m => m.title)
  name('enigmas', data.enigmas, e => e.title)
  name('hints', data.hints, h => h.content)
  name('documents', data.documents, d => d.name)
  name('badges', data.badges, b => b.name)
  name('shop', data.shop, s => s.name)
  name('behaviors', data.behaviors, b => b.name)
  name('files', manifest.files, f => (f.kind === 'file' ? f.originalName : null))

  return { manifest, sourceVersion, snapshot, files: importFiles, report: report.items, titles }
}

/** ¿Una dirección de fuera que el navegador puede abrir (`http` o `https`), sin espacios? */
function isExternalLink(url: string): boolean {
  if (/\s/.test(url)) return false
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

/**
 * Tramos del horario que ya han terminado el día de `now`: los de un solo día
 * (`none`) de antes, y los que acaban en una fecha que ya pasó.
 */
function pastScheduleSlots(schedule: unknown, now: Date): number {
  if (!Array.isArray(schedule)) return 0
  const today = now.toISOString().slice(0, 10)
  return schedule.filter(slot => {
    if (!isPlainObject(slot)) return false
    const ends = isPlainObject(slot.ends) ? slot.ends : {}
    if (slot.freq === 'none') return typeof slot.startDate === 'string' && slot.startDate !== '' && slot.startDate < today
    return ends.type === 'on' && typeof ends.onDate === 'string' && ends.onDate < today
  }).length
}
