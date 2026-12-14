import { lstat, readdir } from 'fs/promises'
import { join } from 'path'
import { prisma } from '../../config/database.js'
import type { ClassTransferStatus } from '../../generated/prisma/enums.js'
import { registerJob, type JobContext } from '../../utils/scheduler.js'
import { deleteTransferFile, transfersDir } from '../storage/transfer-files.js'
import {
  deleteExportNotices,
  discardTransferLeftovers,
  keepFailedKeys,
  writtenKeysOf,
} from './transfer-cleanup.js'
import { kickTransferRunner, stats } from './transfer-runner.js'
import {
  FINISHED_RETENTION_MS,
  ORPHAN_FILE_GRACE_MS,
  TRANSFER_DAILY_WINDOW_MS,
  UPLOAD_ABANDONED_AFTER_MS,
} from './transfer-limits.js'

/**
 * Tareas del planificador para exportar e importar clases:
 *  - `class-transfers`, cada 15 s: recoge lo que se haya quedado en la cola
 *    (el ejecutor ya arranca al encolar; esto es por si el proceso se reinició
 *    o se encoló en otro) y da por muertas las que lleven demasiado en marcha;
 *  - `class-transfers-cleanup`, cada hora: borra los ZIP caducados (así ninguno
 *    pasa más de una hora de sus 48 en el disco), las subidas abandonadas y los
 *    ficheros que ninguna tarea explica.
 * Las dos son idempotentes, como pide el planificador.
 */

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

/**
 * Cada cuánto pasa la limpieza. Un ZIP caducado sigue en el disco hasta la
 * pasada siguiente: con una por hora, como mucho 49 horas en vez de 72.
 */
export const TRANSFER_CLEANUP_EVERY_MS = HOUR

/** Filas por paso de la limpieza, como mucho: si hay más, sigue en la pasada siguiente. */
const CLEANUP_BATCH = 500

/** Nombre de los ficheros de las tareas en `transfers/`. */
const TRANSFER_FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(zip|upload)$/

/** Estados en los que cada fichero de una tarea tiene razón de ser. */
const FILE_KEEPS: Record<'zip' | 'upload', { kind: 'export' | 'import'; statuses: ClassTransferStatus[] }> = {
  zip: { kind: 'export', statuses: ['running', 'done'] },
  upload: { kind: 'import', statuses: ['uploading', 'queued', 'running'] },
}

export async function runTransferQueueJob() {
  const before = { ...stats }
  await kickTransferRunner()
  return { processed: stats.processed - before.processed, reaped: stats.reaped - before.reaped }
}

/** Exportaciones hechas cuyo ZIP ya ha caducado: pasan a `expired` y se borra el ZIP. */
async function expireOldExports(now: Date) {
  const rows = await prisma.classTransfer.findMany({
    where: { kind: 'export', status: 'done', expiresAt: { lte: now } },
    select: { id: true },
    take: CLEANUP_BATCH,
  })
  if (rows.length === 0) return 0
  const ids = rows.map(row => row.id)
  await prisma.classTransfer.updateMany({
    where: { id: { in: ids }, status: 'done' },
    data: { status: 'expired', fileKey: null },
  })
  await deleteExportNotices(ids)
  await discardTransferLeftovers({ ids, keys: [] })
  return ids.length
}

/** Subidas por trozos sin trozos nuevos desde hace un día: fallan y se borra lo subido. */
async function abandonStaleUploads(now: Date) {
  const cutoff = new Date(now.getTime() - UPLOAD_ABANDONED_AFTER_MS)
  const rows = await prisma.classTransfer.findMany({
    where: { status: 'uploading', updatedAt: { lt: cutoff } },
    select: { id: true },
    take: CLEANUP_BATCH,
  })
  if (rows.length === 0) return 0
  const ids = rows.map(row => row.id)
  await prisma.classTransfer.updateMany({
    where: { id: { in: ids }, status: 'uploading' },
    data: { status: 'failed', error: 'UPLOAD_ABANDONED', finishedAt: now },
  })
  await discardTransferLeftovers({ ids, keys: [] })
  return ids.length
}

/**
 * Tareas cerradas que aún tienen ficheros apuntados: el proceso se cayó entre
 * cerrarla y borrarlos, o el almacenamiento falló. Se vuelve a intentar.
 */
async function retryLeftoverKeys() {
  const rows = await prisma.classTransfer.findMany({
    where: { status: { in: ['failed', 'expired'] }, NOT: { writtenKeys: { equals: [] } } },
    select: { id: true, writtenKeys: true },
    take: CLEANUP_BATCH,
  })
  if (rows.length === 0) return 0
  const ids = rows.map(row => row.id)
  const failed = await discardTransferLeftovers({
    ids,
    keys: rows.flatMap(row => writtenKeysOf(row.writtenKeys)),
  })
  await keepFailedKeys(ids, failed)
  return ids.length
}

/**
 * Ficheros de `transfers/` que ninguna tarea explica: de una tarea borrada, de
 * una cerrada cuyos ficheros no se llegaron a borrar o restos de un proceso
 * caído. Solo los que tienen ya una hora, para no tocar uno que se está creando.
 */
async function sweepOrphanFiles(now: Date) {
  let names: string[]
  try {
    names = await readdir(transfersDir())
  } catch {
    return 0 // sin carpeta, nada que barrer
  }
  const files = names
    .map(name => TRANSFER_FILE.exec(name))
    .filter((match): match is RegExpExecArray => match !== null)
    .map(match => ({ name: match[0], id: match[1]!, ext: match[2] as 'zip' | 'upload' }))
  if (files.length === 0) return 0

  const rows = await prisma.classTransfer.findMany({
    where: { id: { in: [...new Set(files.map(file => file.id))] } },
    select: { id: true, kind: true, status: true },
  })
  const byId = new Map(rows.map(row => [row.id, row]))

  let deleted = 0
  for (const file of files) {
    const row = byId.get(file.id)
    const keeps = FILE_KEEPS[file.ext]
    if (row && row.kind === keeps.kind && keeps.statuses.includes(row.status)) continue
    try {
      const info = await lstat(join(transfersDir(), file.name))
      if (now.getTime() - info.mtimeMs < ORPHAN_FILE_GRACE_MS) continue
    } catch {
      continue
    }
    if (await deleteTransferFile(file.id, file.ext === 'zip' ? 'export' : 'upload')) deleted++
  }
  return deleted
}

/**
 * Tareas cerradas hace más de 30 días, sin nada pendiente de borrar, y las
 * importaciones hechas cuya clase ya no existe: su informe ya no sirve. Las
 * importaciones con su clase se quedan: su informe vale mientras la clase exista.
 * Ninguna de las pedidas en las últimas 24 horas: cuentan en el cupo del día, y
 * purgar la clase no puede devolverlo.
 */
async function forgetOldTransfers(now: Date) {
  const cutoff = new Date(now.getTime() - FINISHED_RETENTION_MS)
  const today = new Date(now.getTime() - TRANSFER_DAILY_WINDOW_MS)
  const { count } = await prisma.classTransfer.deleteMany({
    where: {
      createdAt: { lt: today },
      OR: [
        {
          status: { in: ['failed', 'expired'] },
          finishedAt: { lt: cutoff },
          writtenKeys: { equals: [] },
        },
        { kind: 'import', status: 'done', classId: null },
      ],
    },
  })
  return count
}

export async function runTransferCleanup({ now }: JobContext) {
  return {
    expired: await expireOldExports(now),
    abandonedUploads: await abandonStaleUploads(now),
    retriedKeys: await retryLeftoverKeys(),
    orphanFiles: await sweepOrphanFiles(now),
    forgotten: await forgetOldTransfers(now),
  }
}

export function registerClassTransferJobs() {
  registerJob({
    name: 'class-transfers',
    everyMs: 15 * SECOND,
    firstRunDelayMs: 20 * SECOND,
    run: runTransferQueueJob,
  })

  registerJob({
    name: 'class-transfers-cleanup',
    everyMs: TRANSFER_CLEANUP_EVERY_MS,
    firstRunDelayMs: 15 * MINUTE,
    run: runTransferCleanup,
  })
}
