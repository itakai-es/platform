import { stat } from 'fs/promises'
import { prisma } from '../../config/database.js'
import { Prisma, type ClassTransfer } from '../../generated/prisma/client.js'
import { createSystemLog } from '../admin/system-log.service.js'
import { TRANSFERS_PREFIX } from '../storage/storage.service.js'
import { deleteTransferFile, transferFilePath } from '../storage/transfer-files.js'
import {
  TransferFailure,
  transferHandler,
  type TransferContext,
  type TransferResult,
} from './transfer-handlers.js'
import {
  deleteExportNotices,
  deleteStoredKeys,
  discardTransferLeftovers,
  keepFailedKeys,
  writtenKeysOf,
} from './transfer-cleanup.js'
import { notifyTransferFinished } from './transfer-notices.js'
import {
  EXPORT_TTL_MS,
  PROGRESS_WRITE_EVERY_MS,
  TRANSFER_DEAD_AFTER_MS,
  TRANSFER_TIMEOUT_MS,
} from './transfer-limits.js'

/**
 * Ejecutor de las tareas de exportar e importar una clase.
 *
 * **Una a la vez en toda la instancia**, aunque haya varios procesos de la API
 * contra la misma base: coger una tarea va en una transacción con una cerradura
 * de la base (`pg_advisory_xact_lock`) que hace que dos procesos no cojan a la
 * vez; dentro, si ya hay alguna en marcha, no se coge ninguna, y si no, la más
 * antigua de la cola, con `FOR UPDATE SKIP LOCKED`, pasa a `running`. Como el
 * «en marcha» queda escrito en la tarea, no hace falta tener la cerradura
 * mientras dura: se suelta al confirmar.
 *
 * Al coger, antes, se recogen las muertas: en marcha desde hace más de 15
 * minutos, porque el proceso que las llevaba se cayó (una viva nunca pasa de
 * los 10 del tope). Quedan fallidas con `INTERRUPTED` y se borra lo que habían
 * escrito.
 *
 * Se arranca al encolar (`kickTransferRunner`) y, cada 15 s, el planificador
 * recoge lo que se haya quedado atrás (`transfers.jobs.ts`). En cada proceso
 * hay como mucho una pasada a la vez: un aviso mientras trabaja solo le pide
 * que mire otra vez la cola al acabar.
 */

export interface RunnerOptions {
  /** Tope de tiempo de cada tarea. Por defecto, 10 minutos. */
  timeoutMs?: number
  /** Cuándo se da por muerta una en marcha. Por defecto, 15 minutos. */
  deadAfterMs?: number
}

export interface ProcessResult {
  /** La tarea que se ha hecho en esta pasada, si se ha cogido alguna. */
  transferId: string | null
  /** Tareas muertas recogidas. */
  reaped: number
}

const CLAIM_LOCK = 'class-transfers:claim'

/** Códigos de fallo que no son culpa del archivo ni de quien lo pide: van al registro del sistema. */
const UNEXPECTED_CODES = new Set(['INTERNAL_ERROR', 'TIMEOUT', 'INTERRUPTED', 'NO_HANDLER'])

const TIMED_OUT = Symbol('timed-out')

/** Cuentas para el registro del planificador: tareas hechas y muertas recogidas. */
export const stats = { processed: 0, reaped: 0 }

type Outcome =
  | { ok: true; result: TransferResult; sizeBytes?: number }
  | { ok: false; code: string; detail?: string }

function failure(code: string, detail?: string): Outcome {
  return { ok: false, code, detail }
}

function failureFrom(error: unknown): Outcome {
  if (error instanceof TransferFailure) return failure(error.code)
  return failure('INTERNAL_ERROR', error instanceof Error ? error.message : String(error))
}

/**
 * Coge la siguiente tarea de la cola, si no hay ninguna en marcha, y recoge
 * antes las muertas. Todo en una transacción con la cerradura de la cola.
 */
async function claimNext(deadAfterMs: number) {
  const now = new Date()
  const cutoff = new Date(now.getTime() - deadAfterMs)
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${CLAIM_LOCK}))`

    // Las muertas, bloqueadas: si su ejecutor aún las está cerrando, se saltan.
    const dead = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM class_transfers
       WHERE status = 'running' AND started_at < ${cutoff}::timestamp
       FOR UPDATE SKIP LOCKED`
    let reaped: ClassTransfer[] = []
    if (dead.length > 0) {
      const ids = dead.map(row => row.id)
      await tx.classTransfer.updateMany({
        where: { id: { in: ids }, status: 'running' },
        data: { status: 'failed', error: 'INTERRUPTED', finishedAt: now },
      })
      reaped = await tx.classTransfer.findMany({ where: { id: { in: ids } } })
    }

    const busy = await tx.classTransfer.findFirst({
      where: { status: 'running' },
      select: { id: true },
    })
    if (busy) return { task: null, reaped }

    const [next] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM class_transfers
       WHERE status = 'queued'
       ORDER BY created_at, id
       LIMIT 1
       FOR UPDATE SKIP LOCKED`
    if (!next) return { task: null, reaped }

    const task = await tx.classTransfer.update({
      where: { id: next.id },
      data: { status: 'running', startedAt: now, progress: 0, error: null },
    })
    return { task, reaped }
  })
}

/** Lo que dejaron las muertas: sus ficheros, su aviso si eran importaciones y su rastro. */
async function settleReaped(reaped: ClassTransfer[]) {
  if (reaped.length === 0) return
  const ids = reaped.map(task => task.id)
  const failedKeys = await discardTransferLeftovers({
    ids,
    keys: reaped.flatMap(task => writtenKeysOf(task.writtenKeys)),
  })
  await keepFailedKeys(ids, failedKeys)
  await createSystemLog({
    level: 'warning',
    category: 'backup',
    title: 'Tareas de exportar o importar interrumpidas',
    message: `${reaped.length} tarea(s) llevaban demasiado en marcha y se han dado por muertas; se ha borrado lo que habían escrito.`,
    service: 'class-transfers',
    metadata: { transferIds: ids },
  }).catch(() => {})
  for (const task of reaped) await notifyTransferFinished(task)
}

/** ¿Ha dejado la tarea lo que tenía que dejar? */
async function checkResult(task: ClassTransfer, result: TransferResult): Promise<Outcome> {
  if (task.kind === 'export') {
    try {
      const info = await stat(transferFilePath(task.id, 'export'))
      if (!info.isFile()) return failure('EXPORT_FILE_MISSING')
      return { ok: true, result, sizeBytes: info.size }
    } catch {
      return failure('EXPORT_FILE_MISSING')
    }
  }
  const classId = typeof result.classId === 'string' ? result.classId : null
  const exists =
    classId && (await prisma.class.findUnique({ where: { id: classId }, select: { id: true } }))
  return exists ? { ok: true, result } : failure('IMPORT_RESULT_MISSING')
}

/** Ejecuta el manejador de una tarea ya en marcha y la cierra. */
async function runTask(task: ClassTransfer, timeoutMs: number) {
  const controller = new AbortController()
  const written = writtenKeysOf(task.writtenKeys)
  let lastProgress = 0
  let lastProgressAt = 0
  const stillRunning = { id: task.id, status: 'running' as const }

  const ctx: TransferContext = {
    task: {
      id: task.id,
      kind: task.kind,
      classId: task.classId,
      requestedById: task.requestedById,
      options: task.options,
      uploadSize: task.uploadSize,
    },
    signal: controller.signal,
    setProgress: async percent => {
      if (controller.signal.aborted || !Number.isFinite(percent)) return
      // El 100 lo pone el ejecutor al cerrarla bien.
      const value = Math.min(99, Math.max(0, Math.round(percent)))
      const now = Date.now()
      if (value === lastProgress || now - lastProgressAt < PROGRESS_WRITE_EVERY_MS) return
      lastProgress = value
      lastProgressAt = now
      await prisma.classTransfer.updateMany({ where: stillRunning, data: { progress: value } })
    },
    recordWrittenKey: async key => {
      if (typeof key !== 'string' || key.length === 0) {
        throw new Error('recordWrittenKey: clave vacía')
      }
      if (controller.signal.aborted) {
        // La tarea ya se ha cerrado: lo que llegue tarde se borra en el momento.
        await deleteStoredKeys([key])
        throw new TransferFailure('ABORTED')
      }
      written.push(key)
      const { count } = await prisma.classTransfer.updateMany({
        where: stillRunning,
        data: { writtenKeys: written },
      })
      if (count === 0) {
        // Ya no es nuestra (la clase fue a la papelera, se borró la cuenta…).
        controller.abort()
        throw new TransferFailure('CANCELLED')
      }
    },
  }

  const handler = transferHandler(task.kind)
  let outcome: Outcome
  if (!handler) {
    outcome = failure('NO_HANDLER')
  } else {
    const work = Promise.resolve().then(() => handler(ctx))
    // Si acaba después del tope, que su fallo no quede sin recoger.
    work.catch(() => {})
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<typeof TIMED_OUT>(resolve => {
      timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs)
    })
    try {
      const value = await Promise.race([work, timeout])
      outcome =
        value === TIMED_OUT ? failure('TIMEOUT') : await checkResult(task, value ?? {})
    } catch (error) {
      outcome = failureFrom(error)
    } finally {
      clearTimeout(timer)
    }
  }

  if (outcome.ok) await finishDone(task, outcome, written)
  else {
    controller.abort()
    await finishFailed(task, outcome, written)
  }
}

async function finishDone(
  task: ClassTransfer,
  outcome: Extract<Outcome, { ok: true }>,
  written: string[]
) {
  const finishedAt = new Date()
  const isExport = task.kind === 'export'
  const { count } = await prisma.classTransfer.updateMany({
    where: { id: task.id, status: 'running' },
    data: {
      status: 'done',
      progress: 100,
      finishedAt,
      error: null,
      // Lo escrito ya es de la clase importada: deja de ser algo que borrar.
      writtenKeys: [],
      report: outcome.result.report ?? Prisma.DbNull,
      ...(isExport
        ? {
            fileKey: `${TRANSFERS_PREFIX}${task.id}.zip`,
            sizeBytes: BigInt(outcome.sizeBytes ?? 0),
            expiresAt: new Date(finishedAt.getTime() + EXPORT_TTL_MS),
          }
        : { classId: outcome.result.classId! }),
    },
  })

  if (count === 0) {
    // Ya no es nuestra: se cerró por otro lado mientras se hacía. El ZIP generado
    // o el subido sobran; lo que escribió una importación terminada, no, porque
    // ya lo apunta su clase.
    await discardTransferLeftovers({ ids: [task.id], keys: isExport ? written : [] })
    return
  }

  const done = await prisma.classTransfer.findUnique({ where: { id: task.id } })
  if (!done) return
  if (isExport) {
    await supersedeOlderExports(done)
  } else {
    await deleteTransferFile(task.id, 'upload')
  }
  await notifyTransferFinished(done)
}

/**
 * Una exportación nueva deja sin valor las anteriores de la misma clase y
 * persona: caducan ya y se borran sus ZIP, que pueden pesar gigas.
 */
async function supersedeOlderExports(task: ClassTransfer) {
  const older = await prisma.classTransfer.findMany({
    where: {
      kind: 'export',
      classId: task.classId,
      requestedById: task.requestedById,
      status: 'done',
      id: { not: task.id },
    },
    select: { id: true },
  })
  if (older.length === 0) return
  const ids = older.map(row => row.id)
  await prisma.classTransfer.updateMany({
    where: { id: { in: ids }, status: 'done' },
    data: { status: 'expired', fileKey: null },
  })
  await deleteExportNotices(ids)
  await discardTransferLeftovers({ ids, keys: [] })
}

async function finishFailed(
  task: ClassTransfer,
  outcome: Extract<Outcome, { ok: false }>,
  written: string[]
) {
  // Primero se cierra, con lo escrito aún apuntado; luego se borra. Si el
  // proceso se cae entre medias, la limpieza diaria lo recoge.
  const { count } = await prisma.classTransfer.updateMany({
    where: { id: task.id, status: 'running' },
    data: { status: 'failed', error: outcome.code, finishedAt: new Date() },
  })
  const failedKeys = await discardTransferLeftovers({ ids: [task.id], keys: written })
  await keepFailedKeys([task.id], failedKeys)
  if (count === 0) return

  if (UNEXPECTED_CODES.has(outcome.code)) {
    await createSystemLog({
      level: outcome.code === 'INTERNAL_ERROR' ? 'error' : 'warning',
      category: 'backup',
      title: 'Una tarea de exportar o importar ha fallado',
      message: `La tarea ha terminado con el código ${outcome.code}.`,
      service: 'class-transfers',
      metadata: {
        transferId: task.id,
        kind: task.kind,
        code: outcome.code,
        ...(outcome.detail ? { detail: outcome.detail.slice(0, 500) } : {}),
      },
    }).catch(() => {})
  }
  const failed = await prisma.classTransfer.findUnique({ where: { id: task.id } })
  if (failed) await notifyTransferFinished(failed)
}

/**
 * Una pasada: recoge las muertas y, si no hay ninguna en marcha, coge la
 * siguiente de la cola y la hace entera. No hay dos a la vez en la instancia,
 * aunque se llame desde dos sitios o dos procesos.
 */
export async function processNextTransfer(options: RunnerOptions = {}): Promise<ProcessResult> {
  const { task, reaped } = await claimNext(options.deadAfterMs ?? TRANSFER_DEAD_AFTER_MS)
  stats.reaped += reaped.length
  await settleReaped(reaped)
  if (!task) return { transferId: null, reaped: reaped.length }
  await runTask(task, options.timeoutMs ?? TRANSFER_TIMEOUT_MS)
  stats.processed++
  return { transferId: task.id, reaped: reaped.length }
}

// ---- La pasada de este proceso ----

let draining: Promise<void> | null = null
let lookAgain = false

async function drain(options: RunnerOptions) {
  try {
    while (lookAgain) {
      lookAgain = false
      for (;;) {
        const { transferId } = await processNextTransfer(options)
        if (!transferId) break
      }
    }
  } catch (error) {
    // La siguiente pasada del planificador lo vuelve a intentar.
    console.error(
      '[class-transfers] el ejecutor se ha parado:',
      error instanceof Error ? error.message : error
    )
  }
}

/**
 * Pide al ejecutor de este proceso que vacíe la cola. Si ya está trabajando,
 * mirará la cola otra vez al acabar. Devuelve la pasada en curso, que no lanza.
 */
export function kickTransferRunner(options: RunnerOptions = {}): Promise<void> {
  lookAgain = true
  if (!draining) {
    draining = drain(options).finally(() => {
      draining = null
    })
  }
  return draining
}

/** Espera a que el ejecutor de este proceso termine lo que esté haciendo (pruebas). */
export function transferRunnerIdle(): Promise<void> {
  return draining ?? Promise.resolve()
}
