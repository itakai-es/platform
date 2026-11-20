import { constants, type ReadStream } from 'fs'
import { open, type FileHandle } from 'fs/promises'
import { prisma } from '../../config/database.js'
import type { ClassTransfer, Prisma } from '../../generated/prisma/client.js'
import type { ClassTransferKind, ClassTransferStatus } from '../../generated/prisma/enums.js'
import {
  CLASS_ACTION_LEVEL,
  assertClassAccess,
  getClassAccess,
  hasClassLevel,
  type ClassAction,
  type ClassUser,
} from '../../utils/class-access.js'
import { ConflictError, GoneError, NotFoundError, RateLimitError } from '../../utils/errors.js'
import { signFileLink, type FileLinkPayload } from '../files/file-links.js'
import { transferFilePath } from '../storage/transfer-files.js'
import { kickTransferRunner } from './transfer-runner.js'
import {
  TRANSFER_DAILY_LIMIT,
  TRANSFER_DAILY_WINDOW_MS,
} from './transfer-limits.js'

/**
 * Tareas de exportar e importar una clase, vistas desde fuera del ejecutor:
 * encolarlas con los topes por persona, lo que ven las pantallas y el enlace
 * para bajar el ZIP de una exportación.
 *
 * Una tarea solo la ve quien la pidió. Su ZIP lo baja solo esa persona, solo
 * mientras siga teniendo acceso a la clase y durante 48 horas, con un enlace
 * firmado de 5 minutos (decisión 11 del bloque 7).
 */

type Db = Prisma.TransactionClient

/**
 * Acción con la que se mira el acceso a la clase de una exportación.
 * TODO entrega 5: `class.export`, cuando exista en las dos tablas de permisos.
 * Hasta entonces, la de lectura (decisión 6: exporta quien puede duplicar).
 */
const EXPORT_ACTION: ClassAction = 'class.view'

/** Estados en los que una tarea cuenta como «en marcha» para el tope por persona. */
const IN_FLIGHT: ClassTransferStatus[] = ['uploading', 'queued', 'running']

/** Lo que ven las pantallas de una tarea. Sin claves de ficheros ni rutas. */
export interface TransferView {
  id: string
  kind: ClassTransferKind
  status: ClassTransferStatus
  progress: number
  classId: string | null
  sizeBytes: number | null
  error: string | null
  report: Prisma.JsonValue | null
  uploadSize: number | null
  uploadChunks: number[]
  createdAt: Date
  startedAt: Date | null
  finishedAt: Date | null
  expiresAt: Date | null
}

export function toTransferView(row: ClassTransfer): TransferView {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    progress: row.progress,
    classId: row.classId,
    sizeBytes: row.sizeBytes === null ? null : Number(row.sizeBytes),
    error: row.error,
    report: row.report,
    uploadSize: row.uploadSize === null ? null : Number(row.uploadSize),
    uploadChunks: row.uploadChunks ?? [],
    createdAt: row.createdAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    expiresAt: row.expiresAt,
  }
}

// ---- Encolar ----

/**
 * Los topes por persona: una tarea en marcha a la vez (contando la subida de
 * una importación) y cinco al día. Va dentro de la transacción que crea la
 * tarea, con una cerradura por persona hasta el final: dos peticiones a la vez
 * no pasan las dos. La entrega 6 lo usa al empezar una subida.
 */
export async function assertTransferQuota(tx: Db, userId: string, now = new Date()) {
  const lockKey = `class-transfers:user:${userId}`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`

  const inFlight = await tx.classTransfer.count({
    where: { requestedById: userId, status: { in: IN_FLIGHT } },
  })
  if (inFlight > 0) {
    throw new ConflictError(
      'Ya tienes una copia o una importación en marcha. Espera a que termine.',
      'TRANSFER_IN_PROGRESS'
    )
  }
  const today = await tx.classTransfer.count({
    where: {
      requestedById: userId,
      createdAt: { gt: new Date(now.getTime() - TRANSFER_DAILY_WINDOW_MS) },
    },
  })
  if (today >= TRANSFER_DAILY_LIMIT) {
    throw new RateLimitError(
      `Ya has pedido ${TRANSFER_DAILY_LIMIT} copias o importaciones hoy. Vuelve a intentarlo mañana.`,
      'TRANSFER_DAILY_LIMIT'
    )
  }
}

export interface EnqueueTransferInput {
  kind: ClassTransferKind
  requestedById: string
  /** Exportar: la clase de origen, ya comprobado el acceso por quien llama. */
  classId?: string | null
  /** Lo que necesita el manejador (el modo de importar). */
  options?: Prisma.InputJsonValue
}

/**
 * Pone una tarea en la cola, si los topes de la persona lo dejan, y arranca el
 * ejecutor en el momento, haya planificador o no. El acceso a la clase lo
 * comprueba la ruta que encola, antes.
 */
export async function enqueueTransfer(input: EnqueueTransferInput): Promise<TransferView> {
  const row = await prisma.$transaction(async tx => {
    await assertTransferQuota(tx, input.requestedById)
    return tx.classTransfer.create({
      data: {
        kind: input.kind,
        requestedById: input.requestedById,
        classId: input.classId ?? null,
        options: input.options,
        status: 'queued',
      },
    })
  })
  void kickTransferRunner()
  return toTransferView(row)
}

// ---- Lo que ven las pantallas ----

/** Una tarea de quien pregunta. La de otra persona, como si no existiera. */
export async function getMyTransfer(userId: string, transferId: string): Promise<TransferView> {
  const row = await prisma.classTransfer.findFirst({
    where: { id: transferId, requestedById: userId },
  })
  if (!row) throw new NotFoundError('Tarea no encontrada')
  return toTransferView(row)
}

/** La última exportación que ha pedido quien pregunta de una clase a la que tiene acceso. */
export async function getMyLatestClassExport(user: ClassUser, classId: string) {
  await assertClassAccess(classId, user.id, EXPORT_ACTION)
  const row = await prisma.classTransfer.findFirst({
    where: { classId, kind: 'export', requestedById: user.id },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  return { transfer: row ? toTransferView(row) : null }
}

// ---- Descargar el ZIP ----

const LINK_GONE = 'El enlace ya no es válido'

/**
 * ¿Se puede bajar ahora el ZIP de esta exportación? Hecha, sin caducar, con su
 * clase fuera de la papelera y con quien la pidió aún con acceso a ella. Lanza
 * si no: 404 si no hay acceso, 409 si aún no está, 410 si ya no está.
 */
async function assertDownloadable(row: ClassTransfer, now = new Date()) {
  if (row.kind !== 'export' || !row.classId) throw new NotFoundError('Tarea no encontrada')
  const access = await getClassAccess(row.classId, row.requestedById)
  if (!access || !hasClassLevel(access, CLASS_ACTION_LEVEL[EXPORT_ACTION])) {
    throw new NotFoundError('Tarea no encontrada')
  }
  if (row.status === 'queued' || row.status === 'running') {
    throw new ConflictError('La copia aún se está preparando', 'TRANSFER_NOT_READY')
  }
  if (row.status === 'failed') {
    throw new ConflictError('No se ha podido preparar la copia', 'TRANSFER_FAILED')
  }
  if (row.status !== 'done' || !row.fileKey || !row.expiresAt || row.expiresAt <= now) {
    throw new GoneError('La copia ya no está disponible', 'TRANSFER_EXPIRED')
  }
  // TODO entrega 5: «Descargar copia» desde la papelera tendrá que dejar bajar
  // las copias pedidas después de enviarla. Las de antes se borran al enviarla.
  const cls = await prisma.class.findUnique({
    where: { id: row.classId },
    select: { name: true, deletedAt: true },
  })
  if (!cls) throw new NotFoundError('Tarea no encontrada')
  if (cls.deletedAt) throw new GoneError('La copia ya no está disponible', 'TRANSFER_EXPIRED')
  return { className: cls.name }
}

/** Enlace de 5 minutos para bajar el ZIP de una exportación de quien pregunta. */
export async function issueTransferDownloadLink(user: ClassUser, transferId: string) {
  const row = await prisma.classTransfer.findFirst({
    where: { id: transferId, requestedById: user.id },
  })
  if (!row) throw new NotFoundError('Tarea no encontrada')
  await assertDownloadable(row)
  const { token, expiresAt } = signFileLink({
    k: 'transfer',
    i: row.id,
    f: row.fileKey!,
    d: 'attachment',
  })
  return {
    url: `/files/link?token=${encodeURIComponent(token)}`,
    expiresAt: expiresAt.toISOString(),
  }
}

/** Fecha del día en Madrid, `AAAA-MM-DD`, para el nombre del fichero. */
function madridDay(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

/**
 * Nombre del ZIP: `itakai-<nombre-de-la-clase>-<fecha>.zip`, con el nombre sin
 * lo que no vale en un nombre de fichero y los espacios como guiones. Los
 * acentos se quedan: la cabecera lo manda también en ASCII.
 */
export function exportFileName(className: string, date: Date): string {
  const slug = className
    .normalize('NFC')
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 80)
    .replace(/^[-.]+|[-.]+$/g, '')
  return `itakai-${slug || 'clase'}-${madridDay(date)}.zip`
}

export interface TransferDownload {
  stream: ReadStream
  length: number
  fileName: string
}

/** Abre el ZIP de una exportación, sin seguir enlaces simbólicos. Null si no está. */
async function openExportFile(transferId: string): Promise<{ stream: ReadStream; length: number } | null> {
  let handle: FileHandle | null = null
  try {
    handle = await open(
      transferFilePath(transferId, 'export'),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    )
    const info = await handle.stat()
    if (!info.isFile()) return null
    const stream = handle.createReadStream()
    handle = null // ahora es del flujo, que lo cierra al acabar o al fallar
    return { stream, length: info.size }
  } catch {
    return null
  } finally {
    if (handle) await handle.close().catch(() => {})
  }
}

/**
 * El ZIP al que apunta un enlace firmado. Se vuelve a mirar todo: que la tarea
 * siga hecha y sin caducar, con el mismo fichero, y que quien la pidió siga
 * teniendo acceso a la clase. Si algo no cuadra, 404, como cualquier enlace que
 * ya no vale.
 */
export async function resolveTransferDownload(
  payload: FileLinkPayload<'transfer'>
): Promise<TransferDownload> {
  const row = await prisma.classTransfer.findUnique({ where: { id: payload.i } })
  if (!row || row.fileKey !== payload.f) throw new NotFoundError(LINK_GONE)
  let className: string
  try {
    ;({ className } = await assertDownloadable(row))
  } catch {
    throw new NotFoundError(LINK_GONE)
  }
  const file = await openExportFile(row.id)
  if (!file) throw new NotFoundError(LINK_GONE)
  return { ...file, fileName: exportFileName(className, row.finishedAt ?? row.createdAt) }
}
