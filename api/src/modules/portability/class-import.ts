import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { nanoid } from 'nanoid'
import { prisma } from '../../config/database.js'
import { Prisma } from '../../generated/prisma/client.js'
import { recordClassAction } from '../../utils/class-access.js'
import { resolveClassSettings, templateFeatures, type TemplateFeatures } from '../../utils/class-settings.js'
import {
  isKnownEducationLevel,
  isKnownProvince,
  isKnownSubject,
} from '../../utils/class-metadata.js'
import { missionRewards } from '../../utils/mission-formatter.js'
import { storableJson } from '../../utils/storable-text.js'
import { pathOrder } from '../../utils/mission-path.js'
import { createSystemLog } from '../admin/system-log.service.js'
import { getAiSettings } from '../settings/settings.service.js'
import { deleteUpload, plannedUploadUrl, saveUpload } from '../storage/storage.service.js'
import { deleteTransferFile, transferFilePath } from '../storage/transfer-files.js'
import type { TemplateBehavior, TemplateMission, TemplateShopItem } from '../templates/templates.service.js'
import {
  TransferFailure,
  registerTransferHandler,
  type TransferContext,
  type TransferResult,
} from '../transfers/transfer-handlers.js'
import { fileTable } from './fields.js'
import { parseExport, platformUrlCheck, type FileUse, type ImportFile } from './format/parse.js'
import { UPGRADERS } from './format/version.js'
import {
  IMPORT_LIMITS,
  USE_FOLDER,
  looksLikeZip,
  openImportArchive,
  precheckFile,
  storedAs,
  ZIP_MAGIC,
} from './import-files.js'
import { MCG_LIMITS, MCG_NOT_REASONS, readMyClassGame } from './myclassgame/index.js'
import {
  ImportRejectedError,
  REJECT_CODES,
  REVIEW_CODES,
  ReviewReport,
  withTitles,
  type ReviewDetail,
  type ReviewItem,
  type ReviewTitles,
} from './report.js'
import { createClassFromSnapshot, type ClassSnapshot, type FileRef, type SnapshotFile } from './snapshot.js'

/**
 * Importar una clase desde un archivo (C1, C2 y C3; entregas 6 y 8 del bloque
 * 7): el ZIP de una clase de Itakai, de esta instalación o de otra, o la copia
 * («Backup») de una clase de MyClassGame. Las dos vías acaban en la misma
 * instantánea (`ClassSnapshot`), la misma vista previa y el mismo informe.
 *
 * El ZIP se sube por trozos (`transfers/class-import.routes.ts`) y después:
 *
 * 1. **Se analiza** (`analyzeImport`), al momento y sin escribir nada: solo se
 *    leen sus JSON. Da la vista previa, el informe y los modos que admite.
 * 2. **Se importa** en segundo plano (`importClassTask`), sin fiarse de lo
 *    analizado: se vuelve a leer todo. Primero los ficheros del archivo, cada
 *    uno comprobado (`import-files.ts`) y guardado con una clave nueva en la
 *    carpeta de su uso, apuntado antes en la tarea (`recordWrittenKey`); luego
 *    la clase, en una sola transacción, con `class.imported` en su historial.
 *    Si algo falla, el ejecutor borra lo escrito y el ZIP subido.
 *
 * Nunca se pisa una clase (decisión 3): siempre es una nueva, de quien
 * importa, sin archivar ni publicar, con código nuevo y su nombre tal cual.
 * «Como clase nueva» (`new`) llega sin fechas límite; «restaurar» (`restore`),
 * con las suyas. Los ficheros se duplican siempre (decisión 12).
 *
 * De la instalación de destino (C2), además: la asignatura, el nivel y la
 * provincia que aquí no se pueden elegir se quitan, y se avisa si la IA no
 * está configurada. De una copia de MyClassGame no se registra nada de su
 * contenido: solo cifras.
 */

export type ImportSource = 'itakai' | 'myclassgame'
export type ImportMode = 'new' | 'restore'

/** Los modos que admite cada origen: una copia de MyClassGame no es una copia de seguridad. */
export const IMPORT_MODES: Record<ImportSource, ImportMode[]> = {
  itakai: ['new', 'restore'],
  myclassgame: ['new'],
}

/** Cuánto trae el archivo, también lo que no se ve en las pestañas de la vista previa. */
export interface ImportCounts {
  missions: number
  enigmas: number
  hints: number
  documents: number
  badges: number
  shopItems: number
  behaviors: number
  /** Ficheros que trae el ZIP para guardar (portadas, documentos e insignias). */
  files: number
}

/**
 * La vista previa de lo que se va a importar, con la forma de la ficha de una
 * plantilla (`TemplateContentTabs` en la app: `template` y `features`), más
 * los recuentos. La portada, solo si es una ruta pública del frontend; un
 * fichero del archivo aún no tiene dirección.
 */
export interface ImportPreview {
  template: {
    name: string
    narrative: string | null
    backgroundImage: string | null
    missions: TemplateMission[]
    shopItems: TemplateShopItem[]
    behaviorTemplates: TemplateBehavior[]
  }
  features: TemplateFeatures
  counts: ImportCounts
}

/**
 * Lo que dice el análisis del archivo subido. `report` lleva todos los avisos;
 * los `deadline_past` solo cuentan al restaurar (`restore`): «como clase
 * nueva» llega sin fechas, así que la pantalla los quita en ese modo, y la
 * clase importada así no los guarda en su informe.
 */
export interface ImportAnalysis {
  source: ImportSource
  /** La versión del formato con la que llegó el ZIP (solo Itakai). */
  formatVersion?: string
  /** La versión de Itakai que lo exportó (solo Itakai). */
  appVersion?: string
  modes: ImportMode[]
  preview: ImportPreview
  report: ReviewItem[]
}

/** El informe que queda en la tarea al importar (`ClassTransfer.report`). */
export interface ImportReport {
  source: ImportSource
  mode: ImportMode
  formatVersion?: string
  items: ReviewItem[]
}

/** Lo que guarda la tarea de una importación en `options`. */
export interface ImportTaskOptions {
  /** El nombre del fichero subido, solo para enseñarlo. */
  fileName?: string
  analysis?: ImportAnalysis
  mode?: ImportMode
  /** Cuándo cerró quien importó el informe de la clase. */
  dismissedAt?: string
  /**
   * Se está analizando: desde cuándo y en qué proceso de la API. Si se queda
   * (el proceso se murió a mitad), el intento siguiente falla.
   */
  analyzing?: { at: string; by: string }
  /** Cuándo se analizó: lo analizado y no empezado caduca pronto (puede llevar datos del alumnado). */
  analyzedAt?: string
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Las opciones de una tarea de importar, tal como se guardaron (las escribe solo la API). */
export function importOptionsOf(value: Prisma.JsonValue | null): ImportTaskOptions {
  return isPlainObject(value) ? (value as unknown as ImportTaskOptions) : {}
}

// ---- Lo que depende de la instalación de destino (C2) ----

/** La dirección y la clave de serie del texto de la IA: sin tocar, la IA no está configurada. */
const DEFAULT_AI_BASE_URL = 'http://localhost:8000'
const DEFAULT_AI_API_KEY = 'local-testing-key'

/**
 * ¿Tiene esta instalación la IA de texto configurada? Un servicio propio en el
 * panel (o en el entorno), distinto del de serie, o el respaldo de Google.
 */
export async function isAiConfigured(): Promise<boolean> {
  if (process.env.GOOGLE_API_KEY) return true
  const { text } = await getAiSettings()
  const baseUrl = (text.baseUrl || '').replace(/\/+$/, '')
  if (!baseUrl || !text.apiKey || !text.model) return false
  return !(baseUrl === DEFAULT_AI_BASE_URL && text.apiKey === DEFAULT_AI_API_KEY)
}

/**
 * La instantánea, con lo que esta instalación no tiene quitado: la asignatura,
 * el nivel o la provincia fuera de sus listas (`class_metadata_unknown`). Y el
 * aviso si no tiene la IA configurada (`ai_not_configured`).
 */
export async function destinationReview(
  snapshot: ClassSnapshot
): Promise<{ snapshot: ClassSnapshot; items: ReviewItem[] }> {
  const report = new ReviewReport()
  const c = snapshot.class
  const keep = (field: string, value: string | null, known: (value: string) => boolean) => {
    if (value === null || value.trim() === '') return null
    if (known(value)) return value
    report.add(REVIEW_CODES.CLASS_METADATA_UNKNOWN, 'class', null, { field, value })
    return null
  }
  const educationLevel = keep('educationLevel', c.educationLevel, isKnownEducationLevel)
  const subject = keep('subject', c.subject, value => isKnownSubject(value, educationLevel))
  const province = keep('province', c.province, isKnownProvince)
  if (!(await isAiConfigured())) report.add(REVIEW_CODES.AI_NOT_CONFIGURED, null)
  return {
    snapshot: { ...snapshot, class: { ...c, subject, educationLevel, province } },
    items: report.items,
  }
}

// ---- La vista previa ----

/** Lo que trae la instantánea, como la ficha de una plantilla. */
export function previewOf(snapshot: ClassSnapshot, files: number): ImportPreview {
  const settings = resolveClassSettings(snapshot.class.settings)
  const byId = new Map(snapshot.missions.map(m => [m.id, m]))
  // En el orden en que se crearán: el de la progresión que cumple su camino.
  const order = pathOrder(
    snapshot.missions.map(m => m.id),
    snapshot.prerequisites
  )
  const addresses = fileTable(snapshot.files)
  const cover = snapshot.class.backgroundImage ? (addresses.get(snapshot.class.backgroundImage) ?? null) : null
  return {
    template: {
      name: snapshot.class.name,
      narrative: snapshot.class.narrative,
      // Solo una ruta del frontend (`/app/…`, `/badges/…`): un fichero del archivo aún no tiene dirección.
      backgroundImage: cover && cover.startsWith('/') && !cover.startsWith('//') ? cover : null,
      missions: order.map(id => {
        const m = byId.get(id)!
        return {
          title: m.title,
          rarity: m.rarity,
          enigmasCount: m.enigmas.length,
          ...missionRewards({ rarity: m.rarity, enigmas: m.enigmas }, settings),
        }
      }),
      shopItems: snapshot.shopItems.map(s => ({
        name: s.name,
        description: s.description,
        price: s.price,
        active: s.active,
        kind: s.kind,
        manaCost: s.manaCost,
        usage: s.usage,
        lifeRestore: s.lifeRestore,
      })),
      behaviorTemplates: snapshot.behaviors.map(b => ({
        kind: b.kind,
        name: b.name,
        description: b.description,
        xpDelta: b.xpDelta,
        coinDelta: b.coinDelta,
        manaDelta: b.manaDelta,
        lifeDelta: b.lifeDelta,
      })),
    },
    features: templateFeatures(snapshot.class.settings),
    counts: {
      missions: snapshot.missions.length,
      enigmas: snapshot.missions.reduce((sum, m) => sum + m.enigmas.length, 0),
      hints: snapshot.missions.reduce((sum, m) => sum + m.hints.length, 0),
      documents: snapshot.missions.reduce((sum, m) => sum + m.documents.length, 0),
      badges: snapshot.missions.filter(m => m.badge !== null).length,
      shopItems: snapshot.shopItems.length,
      behaviors: snapshot.behaviors.length,
      files,
    },
  }
}

// ---- El informe ----

/** Los datos de un aviso sobre un fichero del archivo: para qué se usaba y su nombre, si lo tenía. */
const fileDetail = (file: ImportFile, use: FileUse, problem?: { reason?: string }): ReviewDetail => ({
  use,
  fileName: file.originalName,
  ...(problem?.reason ? { reason: problem.reason } : {}),
})

/**
 * `items` sin los avisos de `code`, también de la cuenta de los omitidos: «como
 * clase nueva» no lleva fechas límite, y sus `deadline_past` no dicen nada.
 */
export function withoutCode(items: readonly ReviewItem[], code: string): ReviewItem[] {
  return items.flatMap(item => {
    if (item.code === code) return []
    if (item.code !== REVIEW_CODES.REPORT_TRUNCATED || !item.detail || typeof item.detail[code] !== 'number') {
      return [item]
    }
    const { [code]: dropped, ...detail } = item.detail
    const omitted = (typeof detail.omitted === 'number' ? detail.omitted : 0) - (dropped as number)
    return omitted > 0 ? [{ ...item, detail: { ...detail, omitted } }] : []
  })
}

/** Cuántos avisos hay de cada código, contando los omitidos (para el historial: solo cifras). */
export function countByCode(items: readonly ReviewItem[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const item of items) {
    if (item.code !== REVIEW_CODES.REPORT_TRUNCATED) {
      counts[item.code] = (counts[item.code] ?? 0) + 1
      continue
    }
    for (const [code, n] of Object.entries(item.detail ?? {})) {
      if (code !== 'omitted' && typeof n === 'number') counts[code] = (counts[code] ?? 0) + n
    }
  }
  return counts
}

// ---- Leer el fichero subido ----

/** Los primeros bytes del fichero subido, sin seguir enlaces; null si no está. */
async function uploadHead(path: string): Promise<Buffer | null> {
  try {
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
    try {
      const head = Buffer.alloc(ZIP_MAGIC.length)
      const { bytesRead } = await handle.read(head, 0, head.length, 0)
      return head.subarray(0, bytesRead)
    } finally {
      await handle.close()
    }
  } catch {
    return null
  }
}

/** El fichero subido entero, para la copia de MyClassGame (con su tope, que se mira antes). */
async function readUpload(path: string): Promise<Buffer> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size > MCG_LIMITS.bytes) {
      throw new ImportRejectedError(REJECT_CODES.MCG_NOT_RECOGNIZED, null, null, {
        reason: MCG_NOT_REASONS.TOO_LARGE,
      })
    }
    return await handle.readFile()
  } finally {
    await handle.close()
  }
}

/** De dónde viene el fichero subido: si empieza como un ZIP, del ZIP de Itakai; si no, de MyClassGame. */
async function uploadSource(taskId: string): Promise<{ path: string; source: ImportSource } | null> {
  const path = transferFilePath(taskId, 'upload')
  const head = await uploadHead(path)
  if (!head) return null
  return { path, source: looksLikeZip(head) ? 'itakai' : 'myclassgame' }
}

/** Lo leído del ZIP de Itakai, listo para la vista previa o para importar. */
async function readItakai(path: string, now: Date) {
  const archive = await openImportArchive(path)
  try {
    const json = await archive.readJson()
    const parsed = parseExport(json.files, {
      now,
      isPlatformUrl: await platformUrlCheck(),
      upgraders: UPGRADERS,
      manifest: json.manifest,
      skipped: json.skipped,
    })
    return { archive, parsed }
  } catch (error) {
    await archive.close()
    throw error
  }
}

/**
 * Analiza el fichero subido de la tarea `taskId`, sin escribir nada: el ZIP de
 * Itakai (solo sus JSON, y lo que el ZIP dice de cada fichero, sin leerlo) o la
 * copia de MyClassGame. Devuelve la vista previa y el informe, o lanza
 * `ImportRejectedError` si no se puede importar.
 */
export async function analyzeImport(taskId: string, { now = new Date() } = {}): Promise<ImportAnalysis> {
  const upload = await uploadSource(taskId)
  if (!upload) throw new TransferFailure('IMPORT_UPLOAD_MISSING')

  if (upload.source === 'myclassgame') {
    const converted = readMyClassGame(await readUpload(upload.path), { now })
    const review = await destinationReview(converted.snapshot)
    const report = new ReviewReport()
    report.addAll(review.items)
    report.addAll(converted.report)
    return {
      source: 'myclassgame',
      modes: IMPORT_MODES.myclassgame,
      preview: previewOf(review.snapshot, 0),
      report: withTitles(report.items, converted.titles),
    }
  }

  const { archive, parsed } = await readItakai(upload.path, now)
  try {
    const review = await destinationReview(parsed.snapshot)
    const report = new ReviewReport()
    // Primero lo de la instalación y los ficheros: así el tope del informe nunca los deja fuera.
    report.addAll(review.items)
    for (const file of parsed.files) {
      const problem = precheckFile(archive, file)
      if (problem) for (const use of file.uses) report.add(problem.code, 'files', file.id, fileDetail(file, use, problem))
    }
    report.addAll(parsed.report)
    return {
      source: 'itakai',
      formatVersion: parsed.sourceVersion,
      appVersion: parsed.manifest.app.version,
      modes: IMPORT_MODES.itakai,
      preview: previewOf(review.snapshot, parsed.files.length),
      report: withTitles(report.items, parsed.titles),
    }
  } finally {
    await archive.close()
  }
}

// ---- Importar (la tarea en segundo plano) ----

/** El avance: la lectura de los JSON, hasta el 5 %; los ficheros, por bytes, hasta el 90 %. */
const PROGRESS_READ = 5
const PROGRESS_FILES = 90
const PROGRESS_SAVING = 95

/** Veces que se intenta crear la clase si su código de invitación choca con otro. */
const CREATE_ATTEMPTS = 3

const aborted = () => new TransferFailure('ABORTED')

function throwIfAborted(signal: AbortSignal) {
  if (signal.aborted) throw aborted()
}

/** La referencia de un fichero del archivo para un uso: cada uso, su propia copia. */
const useRef = (ref: FileRef, use: FileUse) => `${ref}~${use}`

/** Lo que dice de sí mismo un documento guardado, sacado del fichero real. */
interface StoredDocument {
  mimeType: string
  fileSize: number
}

/**
 * La instantánea con los ficheros del archivo ya guardados: cada referencia a
 * uno de ellos pasa a la de su uso (`useRef`), que apunta a su dirección nueva
 * si se ha guardado y a nada si no. Los documentos guardados, con el tipo y el
 * tamaño de su fichero; los de tipo enlace, con los de un enlace.
 */
function withStoredFiles(
  snapshot: ClassSnapshot,
  stored: ReadonlySet<FileRef>,
  saved: ReadonlyMap<FileRef, string>,
  documents: ReadonlyMap<FileRef, StoredDocument>
): ClassSnapshot {
  const ref = (value: FileRef | null, use: FileUse) => (value && stored.has(value) ? useRef(value, use) : value)
  const files: SnapshotFile[] = [...snapshot.files, ...[...saved].map(([id, url]) => ({ id, url }))]
  return {
    ...snapshot,
    class: { ...snapshot.class, backgroundImage: ref(snapshot.class.backgroundImage, 'cover') },
    missions: snapshot.missions.map(m => ({
      ...m,
      backgroundImage: ref(m.backgroundImage, 'cover'),
      documents: m.documents.map(d => {
        if (!stored.has(d.fileUrl)) {
          // Un enlace: no hay fichero del que sacar nada; se queda como los crea la plataforma.
          return { ...d, fileSize: 0, mimeType: d.mimeType === 'video/mp4' ? 'video/mp4' : 'text/html' }
        }
        const fileUrl = useRef(d.fileUrl, 'document')
        const real = documents.get(fileUrl)
        return real ? { ...d, fileUrl, ...real } : { ...d, fileUrl }
      }),
      badge: m.badge ? { ...m.badge, imageUrl: ref(m.badge.imageUrl, 'badge') } : null,
    })),
    files,
  }
}

interface SaveFilesResult {
  /** Dirección nueva de cada fichero guardado, por la referencia de su uso. */
  saved: Map<FileRef, string>
  documents: Map<FileRef, StoredDocument>
  report: ReviewReport
}

/**
 * Lee, comprueba y guarda cada fichero del archivo, uno a uno: uno por uso, en
 * la carpeta de ese uso y con una clave nueva, apuntada en la tarea antes de
 * escribirlo. Lo que no pasa sus comprobaciones no se guarda y va al informe.
 */
async function saveArchiveFiles(
  ctx: TransferContext,
  archive: Awaited<ReturnType<typeof openImportArchive>>,
  files: ImportFile[]
): Promise<SaveFilesResult> {
  const { signal } = ctx
  const saved = new Map<FileRef, string>()
  const documents = new Map<FileRef, StoredDocument>()
  const report = new ReviewReport()
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0)
  let doneBytes = 0
  const progress = () =>
    ctx
      .setProgress(PROGRESS_READ + (totalBytes > 0 ? doneBytes / totalBytes : 1) * (PROGRESS_FILES - PROGRESS_READ))
      .catch(error => {
        if (error instanceof TransferFailure) throw error
      })

  for (const file of files) {
    throwIfAborted(signal)
    const read = await archive.readFile(file, signal).catch(error => {
      throw signal.aborted ? aborted() : error
    })
    if (!read.ok) {
      for (const use of file.uses) report.add(read.code, 'files', file.id, fileDetail(file, use, read))
    } else {
      for (const use of file.uses) {
        const as = storedAs(file, use, read.data, read.sniffed)
        if (!as.ok) {
          report.add(as.code, 'files', file.id, fileDetail(file, use))
          continue
        }
        throwIfAborted(signal)
        const key = `${USE_FOLDER[use]}${randomUUID()}.${as.ext}`
        const url = await plannedUploadUrl(key)
        await ctx.recordWrittenKey(url)
        const written = await saveUpload(key, read.data, as.mime)
        if (written !== url) {
          // El almacenamiento ha cambiado entre medias (se ha pasado de disco a S3, o al revés).
          await deleteUpload(written)
          throw new TransferFailure('IMPORT_STORAGE_CHANGED')
        }
        saved.set(useRef(file.id, use), written)
        if (use === 'document') documents.set(useRef(file.id, use), { mimeType: as.mime, fileSize: read.data.length })
      }
    }
    doneBytes += file.size
    await progress()
  }
  return { saved, documents, report }
}

interface CreateImportedClass {
  snapshot: ClassSnapshot
  ownerId: string
  mode: ImportMode
  /** Lo que va en `class.imported` del historial (sin nombres). */
  metadata: Prisma.InputJsonObject
}

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'

/**
 * Crea la clase importada en una sola transacción, con `class.imported` en su
 * historial. «Como clase nueva», sin fechas límite. Si el código de invitación
 * choca con el de otra clase, se intenta otra vez con otro.
 */
async function createImportedClass({ snapshot, ownerId, mode, metadata }: CreateImportedClass): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(
        async tx => {
          const created = await createClassFromSnapshot(tx, snapshot, ownerId, {
            invitationCode: nanoid(6).toUpperCase(),
            missions: mode === 'new' ? { deadline: null } : undefined,
          })
          await recordClassAction(tx, {
            classId: created.class.id,
            actorId: ownerId,
            action: 'class.imported',
            entityType: 'class',
            entityId: created.class.id,
            // Ya viene limpio del lector; por si acaso, nada que `jsonb` no admita.
            metadata: storableJson(metadata),
          })
          return created.class.id
        },
        { timeout: 60_000 }
      )
    } catch (error) {
      if (attempt >= CREATE_ATTEMPTS || !isUniqueViolation(error)) throw error
    }
  }
}

/** En el registro del sistema, una importación hecha: solo cifras, nada de su contenido. */
async function logImported(task: TransferContext['task'], figures: Record<string, unknown>) {
  await createSystemLog({
    level: 'info',
    category: 'backup',
    title: 'Clase importada desde un archivo',
    message: 'Se ha importado una clase desde un archivo.',
    service: 'class-transfers',
    metadata: { transferId: task.id, ...figures },
  }).catch(() => {})
}

/**
 * El manejador de las tareas `import`: crea la clase del fichero subido. Ver
 * el comentario del módulo. Lo que no se puede importar sale como
 * `ImportRejectedError` (su código y dónde, al informe de la tarea); el resto
 * de fallos, como `TransferFailure` con su código, sin detalles.
 */
export async function importClassTask(ctx: TransferContext): Promise<TransferResult> {
  const { task, signal } = ctx
  const options = importOptionsOf(task.options)
  const mode = options.mode
  if (!options.analysis || (mode !== 'new' && mode !== 'restore')) throw new TransferFailure('IMPORT_NOT_ANALYZED')

  const upload = await uploadSource(task.id)
  if (!upload) throw new TransferFailure('IMPORT_UPLOAD_MISSING')
  // Lo analizado solo ha servido para elegir: el fichero se vuelve a leer entero.
  if (upload.source !== options.analysis.source) throw new TransferFailure('IMPORT_SOURCE_CHANGED')
  if (!IMPORT_MODES[upload.source].includes(mode)) throw new TransferFailure('IMPORT_MODE_INVALID')
  throwIfAborted(signal)

  const now = new Date()
  const report = new ReviewReport()
  let snapshot: ClassSnapshot
  let formatVersion: string | undefined
  const history: Prisma.InputJsonObject = { source: upload.source, mode, transferId: task.id }
  let files = { stored: 0, skipped: 0 }
  let titles: ReviewTitles = new Map()

  if (upload.source === 'myclassgame') {
    const converted = readMyClassGame(await readUpload(upload.path), { now })
    const review = await destinationReview(converted.snapshot)
    report.addAll(review.items)
    // Siempre «como clase nueva»: sin fechas límite que avisar.
    report.addAll(withoutCode(converted.report, REVIEW_CODES.DEADLINE_PAST))
    snapshot = review.snapshot
    titles = converted.titles
    Object.assign(history, { profile: converted.profile })
  } else {
    const { archive, parsed } = await readItakai(upload.path, now)
    try {
      void ctx.setProgress(PROGRESS_READ).catch(() => {})
      const review = await destinationReview(parsed.snapshot)
      const result = await saveArchiveFiles(ctx, archive, parsed.files)
      report.addAll(review.items)
      report.addAll(result.report.items)
      report.addAll(mode === 'new' ? withoutCode(parsed.report, REVIEW_CODES.DEADLINE_PAST) : parsed.report)
      snapshot = withStoredFiles(
        review.snapshot,
        new Set(parsed.files.map(file => file.id)),
        result.saved,
        result.documents
      )
      formatVersion = parsed.sourceVersion
      titles = parsed.titles
      files = {
        stored: result.saved.size,
        skipped: parsed.files.reduce((sum, file) => sum + file.uses.length, 0) - result.saved.size,
      }
      Object.assign(history, {
        formatVersion,
        appVersion: parsed.manifest.app.version,
        exportId: parsed.manifest.exportId,
      })
    } catch (error) {
      throw signal.aborted && !(error instanceof TransferFailure) ? aborted() : error
    } finally {
      await archive.close()
    }
  }

  throwIfAborted(signal)
  void ctx.setProgress(PROGRESS_SAVING).catch(() => {})
  // Cada aviso, con el nombre de lo que habla (en un solo sitio, al acabar).
  const items = withTitles(report.items, titles)
  const warnings = countByCode(items)
  const classId = await createImportedClass({
    snapshot,
    ownerId: task.requestedById,
    mode,
    metadata: { ...history, warnings },
  })

  // El ZIP subido ya no hace falta (el ejecutor también lo borra al cerrarla).
  await deleteTransferFile(task.id, 'upload')
  const counts = previewOf(snapshot, files.stored).counts
  await logImported(task, {
    source: upload.source,
    mode,
    ...(formatVersion ? { formatVersion } : {}),
    counts,
    files,
    warnings: Object.values(warnings).reduce((sum, n) => sum + n, 0),
  })

  const importReport: ImportReport = { source: upload.source, mode, ...(formatVersion ? { formatVersion } : {}), items }
  return { classId, report: importReport as unknown as Prisma.InputJsonValue }
}

/** Pone el manejador de importar en el ejecutor de tareas. Al arrancar la API. */
export function registerClassImportHandler() {
  registerTransferHandler('import', importClassTask)
}

/** El tope del fichero subido (el ZIP), para la ruta que abre la subida. */
export const IMPORT_MAX_BYTES = IMPORT_LIMITS.totalBytes
