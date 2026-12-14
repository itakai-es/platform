import { stat } from 'fs/promises'
import { prisma } from '../../config/database.js'
import { Prisma, type ClassTransfer } from '../../generated/prisma/client.js'
import { createSystemLog } from '../admin/system-log.service.js'
import { ImportRejectedError } from '../portability/report.js'
import { readStoredFile, TRANSFERS_PREFIX, uploadResolver } from '../storage/storage.service.js'
import { deleteTransferFile, transferFilePath } from '../storage/transfer-files.js'
import { uploadInUse } from '../storage/upload-usage.js'
import { purgeTrashedClass } from '../teachers/class-purge.service.js'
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
  writableKeyOf,
  writtenKeysOf,
} from './transfer-cleanup.js'
import { notifyTransferFinished } from './transfer-notices.js'
import {
  EXPORT_TTL_MS,
  PROGRESS_WRITE_EVERY_MS,
  TRANSFER_ABORT_GRACE_MS,
  TRANSFER_DEAD_AFTER_MS,
  TRANSFER_HEARTBEAT_EVERY_MS,
  TRANSFER_HEARTBEAT_MAX_MS,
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
 * **Latido.** Mientras corre, el ejecutor toca la tarea cada 30 s (`updatedAt`).
 * Una en marcha sin latido desde hace más de 2 minutos es de un proceso que se
 * cayó o se reinició, y se recoge al coger la siguiente: una exportación vuelve
 * a la cola (una vez; si se vuelve a morir, falla), y una importación falla con
 * `INTERRUPTED`. En las dos se borra lo que había escrito.
 *
 * **Tope de tiempo.** A los 10 minutos se aborta su señal y se espera a que el
 * manejador pare, como mucho 2 minutos más; mientras, la tarea sigue en marcha
 * y no se coge otra. Si para dentro de ese margen, se cierra con lo que haya
 * hecho: una importación que llegó a crear su clase justo después del tope se
 * da por hecha, porque la clase está entera y borrarla sería perder el trabajo
 * sin motivo; si falló, falla con `TIMEOUT`. Si no para a tiempo, la tarea
 * falla con `TIMEOUT` y la cola sigue; cuando por fin termine, se vuelve a
 * borrar lo que apuntó y, si creó una clase, se purga: a quien la pidió ya se
 * le dijo que no se pudo.
 *
 * Se arranca al encolar (`kickTransferRunner`) y, cada 15 s, el planificador
 * recoge lo que se haya quedado atrás (`transfers.jobs.ts`). En cada proceso
 * hay como mucho una pasada a la vez: un aviso mientras trabaja solo le pide
 * que mire otra vez la cola al acabar.
 */

export interface RunnerOptions {
  /** Tope de tiempo de cada tarea. Por defecto, 10 minutos. */
  timeoutMs?: number
  /** Lo que se espera a que pare tras el tope. Por defecto, 2 minutos. */
  abortGraceMs?: number
  /** Cuándo se da por muerta una en marcha sin latido. Por defecto, 2 minutos. */
  deadAfterMs?: number
  /** Cada cuánto late la tarea en marcha. Por defecto, 30 s. */
  heartbeatEveryMs?: number
}

type Limits = Required<RunnerOptions>

function limitsOf(options: RunnerOptions): Limits {
  return {
    timeoutMs: options.timeoutMs ?? TRANSFER_TIMEOUT_MS,
    abortGraceMs: options.abortGraceMs ?? TRANSFER_ABORT_GRACE_MS,
    deadAfterMs: options.deadAfterMs ?? TRANSFER_DEAD_AFTER_MS,
    heartbeatEveryMs: options.heartbeatEveryMs ?? TRANSFER_HEARTBEAT_EVERY_MS,
  }
}

export interface ProcessResult {
  /** La tarea que se ha hecho en esta pasada, si se ha cogido alguna. */
  transferId: string | null
  /** Tareas muertas recogidas (vueltas a la cola o fallidas). */
  reaped: number
}

const CLAIM_LOCK = 'class-transfers:claim'

/** Lo que se guarda en `error` de una tarea que se murió: la marca para no reintentarla dos veces. */
const INTERRUPTED = 'INTERRUPTED'

/** Códigos de fallo que no son culpa del archivo ni de quien lo pide: van al registro del sistema. */
const UNEXPECTED_CODES = new Set([
  'INTERNAL_ERROR',
  'TIMEOUT',
  INTERRUPTED,
  'NO_HANDLER',
  'WRITTEN_KEY_INVALID',
  'WRITTEN_KEY_EXISTS',
])

const TIMED_OUT = Symbol('timed-out')

/** Cuentas para el registro del planificador: tareas hechas y muertas recogidas. */
export const stats = { processed: 0, reaped: 0 }

type Outcome =
  | { ok: true; result: TransferResult; sizeBytes?: number }
  | { ok: false; code: string; detail?: string; report?: Prisma.InputJsonValue }

/** Lo que dejó el manejador al acabar, bien o mal. */
type Settled = { ok: true; value: TransferResult | void } | { ok: false; error: unknown }

function failure(code: string, detail?: string): Outcome {
  return { ok: false, code, detail }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// ---- Textos que van a la base ----

/** Sustitutos sueltos (medio emoji): no se pueden escribir en la base ni en una cabecera. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

function cleanText(text: string, max = Infinity): string {
  const clean = text.replace(/\u0000/g, '').replace(LONE_SURROGATE, '�')
  return clean.length > max ? clean.slice(0, max).replace(LONE_SURROGATE, '') : clean
}

/**
 * Un JSON que la base acepta seguro: sin `\u0000` ni medios emojis en textos ni
 * claves, y sin nada que no sea JSON. Para reintentar guardar un informe que la
 * base ha rechazado.
 */
export function cleanJson(value: unknown, depth = 0): Prisma.InputJsonValue | null {
  if (depth > 32 || value === null || value === undefined) return null
  if (typeof value === 'string') return cleanText(value)
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'boolean') return value
  if (Array.isArray(value)) {
    return value.map(item => cleanJson(item, depth + 1)) as Prisma.InputJsonValue
  }
  if (typeof value === 'object') {
    const out: Record<string, Prisma.InputJsonValue | null> = {}
    for (const [key, item] of Object.entries(value)) out[cleanText(key)] = cleanJson(item, depth + 1)
    return out as Prisma.InputJsonValue
  }
  return null
}

/**
 * Un archivo que el importador rechaza: su código y dónde, recortado, en el
 * informe de la tarea, para que quien importa vea el motivo.
 */
function rejectedReport(error: ImportRejectedError): Prisma.InputJsonValue {
  const detail = error.detail
    ? Object.fromEntries(
        Object.entries(error.detail)
          .slice(0, 10)
          .map(([key, value]) => [
            cleanText(key, 64),
            typeof value === 'string' ? cleanText(value, 200) : value,
          ])
      )
    : null
  return {
    rejected: {
      code: error.code,
      entity: error.entity === null ? null : cleanText(error.entity, 100),
      ref: error.ref === null ? null : cleanText(error.ref, 100),
      detail,
    },
  }
}

function failureFrom(error: unknown): Outcome {
  if (error instanceof TransferFailure) return failure(error.code)
  if (error instanceof ImportRejectedError) {
    // El código pasa por el mismo filtro que los de `TransferFailure`.
    const code = new TransferFailure(error.code).code
    return { ok: false, code, report: rejectedReport(error) }
  }
  return failure('INTERNAL_ERROR', describe(error))
}

// ---- Coger la siguiente ----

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
       WHERE status = 'running' AND updated_at < ${cutoff}::timestamp
       FOR UPDATE SKIP LOCKED`
    let reaped: ClassTransfer[] = []
    if (dead.length > 0) {
      reaped = await tx.classTransfer.findMany({ where: { id: { in: dead.map(row => row.id) } } })
      // Una exportación no ha dejado nada que valga: vuelve a la cola, una vez.
      const retry = reaped.filter(task => task.kind === 'export' && task.error !== INTERRUPTED)
      const give = reaped.filter(task => !retry.includes(task))
      if (retry.length > 0) {
        await tx.classTransfer.updateMany({
          where: { id: { in: retry.map(task => task.id) }, status: 'running' },
          data: {
            status: 'queued',
            error: INTERRUPTED,
            progress: 0,
            startedAt: null,
            writtenKeys: [],
          },
        })
      }
      if (give.length > 0) {
        await tx.classTransfer.updateMany({
          where: { id: { in: give.map(task => task.id) }, status: 'running' },
          data: { status: 'failed', error: INTERRUPTED, finishedAt: now },
        })
      }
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

    // El `error` se queda: si es `INTERRUPTED`, ya se murió una vez.
    const task = await tx.classTransfer.update({
      where: { id: next.id },
      data: { status: 'running', startedAt: now, progress: 0 },
    })
    return { task, reaped }
  })
}

/**
 * Lo que dejaron las muertas: sus ficheros (las que vuelven a la cola, antes de
 * que se vuelvan a hacer), el aviso de las importaciones y su rastro.
 */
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
    message: `${reaped.length} tarea(s) se habían quedado sin latido: las exportaciones vuelven a la cola una vez y el resto falla; se ha borrado lo que habían escrito.`,
    service: 'class-transfers',
    metadata: { transferIds: ids },
  }).catch(() => {})
  const closed = await prisma.classTransfer.findMany({ where: { id: { in: ids }, status: 'failed' } })
  for (const task of closed) await notifyTransferFinished(task)
}

// ---- Hacerla ----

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

/** Lo que ha dejado el manejador, o `TIMED_OUT` si no ha acabado a tiempo. */
function within(settled: Promise<Settled>, ms: number): Promise<Settled | typeof TIMED_OUT> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<typeof TIMED_OUT>(resolve => {
    timer = setTimeout(() => resolve(TIMED_OUT), ms)
  })
  return Promise.race([settled, timeout]).finally(() => clearTimeout(timer))
}

/**
 * ¿Puede la tarea escribir aquí? Solo en las carpetas de una importación, con
 * un nombre nuevo, en un fichero que aún no existe y que no apunta ninguna
 * fila: así lo apuntado nunca puede ser algo de otra clase, que la limpieza
 * borraría después.
 */
async function assertNewWritableKey(key: string) {
  const resolve = await uploadResolver()
  const writable = writableKeyOf(key, resolve)
  if (!writable) throw new TransferFailure('WRITTEN_KEY_INVALID')
  if (await uploadInUse(writable.stored, resolve)) throw new TransferFailure('WRITTEN_KEY_EXISTS')
  const existing = await readStoredFile(writable.stored, [writable.folder])
  if (existing) {
    existing.stream.destroy()
    throw new TransferFailure('WRITTEN_KEY_EXISTS')
  }
}

/** Ejecuta el manejador de una tarea ya en marcha y la cierra. */
async function runTask(task: ClassTransfer, limits: Limits) {
  const controller = new AbortController()
  const written = writtenKeysOf(task.writtenKeys)
  const startedAt = Date.now()
  let lastProgress = 0
  let lastProgressAt = 0
  const stillRunning = { id: task.id, status: 'running' as const }

  /** La tarea ya no es nuestra (la clase fue a la papelera, se borró…): se para el manejador. */
  const lost = () => {
    controller.abort()
    return new TransferFailure('CANCELLED')
  }

  // El latido: mientras la tarea sea nuestra y no pase del máximo.
  const heartbeat = setInterval(() => {
    if (Date.now() - startedAt > TRANSFER_HEARTBEAT_MAX_MS) {
      clearInterval(heartbeat)
      return
    }
    prisma.classTransfer
      .updateMany({ where: stillRunning, data: { updatedAt: new Date() } })
      .then(({ count }) => {
        if (count === 0) controller.abort()
      })
      .catch(() => {}) // el siguiente latido lo vuelve a intentar
  }, limits.heartbeatEveryMs)
  heartbeat.unref()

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
      if (controller.signal.aborted) throw new TransferFailure('ABORTED')
      if (!Number.isFinite(percent)) return
      // El 100 lo pone el ejecutor al cerrarla bien.
      const value = Math.min(99, Math.max(0, Math.round(percent)))
      const now = Date.now()
      if (value === lastProgress || now - lastProgressAt < PROGRESS_WRITE_EVERY_MS) return
      lastProgress = value
      lastProgressAt = now
      const { count } = await prisma.classTransfer.updateMany({
        where: stillRunning,
        data: { progress: value },
      })
      if (count === 0) throw lost()
    },
    recordWrittenKey: async key => {
      if (controller.signal.aborted) {
        // La tarea ya se ha cerrado: lo que llegue tarde se borra en el momento
        // (si es de las que puede escribir y nadie lo usa).
        await deleteStoredKeys([key])
        throw new TransferFailure('ABORTED')
      }
      if (written.includes(key)) return
      await assertNewWritableKey(key)
      written.push(key)
      const { count } = await prisma.classTransfer.updateMany({
        where: stillRunning,
        data: { writtenKeys: written },
      })
      if (count === 0) throw lost()
    },
  }

  try {
    const handler = transferHandler(task.kind)
    let outcome: Outcome
    if (!handler) {
      outcome = failure('NO_HANDLER')
    } else {
      const settled: Promise<Settled> = Promise.resolve()
        .then(() => handler(ctx))
        .then(
          value => ({ ok: true as const, value }),
          error => ({ ok: false as const, error })
        )
      let result = await within(settled, limits.timeoutMs)
      let timedOut = false
      if (result === TIMED_OUT) {
        // Se le pide que pare y se espera a que lo haga, con un margen. La tarea
        // sigue en marcha mientras: no se coge otra ni se borra nada aún.
        timedOut = true
        controller.abort()
        result = await within(settled, limits.abortGraceMs)
      }
      if (result === TIMED_OUT) {
        outcome = failure('TIMEOUT')
        // Se recoge cuando por fin termine, aunque cerrarla falle ahora.
        trackLateCleanup(cleanUpLateHandler(task, settled, written))
      } else if (result.ok) {
        // También si acabó justo después del tope: lo hecho está entero.
        const checked = await checkResult(task, result.value ?? {})
        outcome = timedOut && !checked.ok ? failure('TIMEOUT') : checked
      } else {
        outcome = timedOut ? failure('TIMEOUT', describe(result.error)) : failureFrom(result.error)
      }
    }

    if (outcome.ok) await finishDone(task, outcome, written)
    else {
      controller.abort()
      await finishFailed(task, outcome, written)
    }
  } finally {
    clearInterval(heartbeat)
  }
}

// ---- Cerrarla ----

async function finishDone(
  task: ClassTransfer,
  outcome: Extract<Outcome, { ok: true }>,
  written: string[]
) {
  const finishedAt = new Date()
  const isExport = task.kind === 'export'
  const data = (
    report: Prisma.InputJsonValue | null
  ): Prisma.ClassTransferUncheckedUpdateManyInput => ({
    status: 'done',
    progress: 100,
    finishedAt,
    error: null,
    // Lo escrito ya es de la clase importada: deja de ser algo que borrar.
    writtenKeys: [],
    report: report ?? Prisma.DbNull,
    ...(isExport
      ? {
          fileKey: `${TRANSFERS_PREFIX}${task.id}.zip`,
          sizeBytes: BigInt(outcome.sizeBytes ?? 0),
          expiresAt: new Date(finishedAt.getTime() + EXPORT_TTL_MS),
        }
      : { classId: outcome.result.classId! }),
  })

  // Si la base rechaza el informe (un `\u0000`, un medio emoji…), otra vez con
  // el informe limpio y, si aun así no, sin informe: la tarea está hecha.
  const report = outcome.result.report ?? null
  const attempts = [report, cleanJson(report), null]
  let count: number | null = null
  let lastError: unknown = null
  for (const attempt of attempts) {
    try {
      ;({ count } = await prisma.classTransfer.updateMany({
        where: { id: task.id, status: 'running' },
        data: data(attempt),
      }))
      break
    } catch (error) {
      lastError = error
    }
  }

  if (count === null) {
    // No se ha podido cerrar. Que nadie borre lo que ya es de la clase: se
    // vacían sus claves (y, aunque no se pudiera, la limpieza nunca borra un
    // fichero que apunta una fila). Sin latido, se recogerá como muerta.
    await prisma.classTransfer
      .updateMany({ where: { id: task.id, status: 'running' }, data: { writtenKeys: [] } })
      .catch(() => {})
    await createSystemLog({
      level: 'error',
      category: 'backup',
      title: 'Una tarea de exportar o importar no se ha podido cerrar',
      message: 'La tarea terminó bien, pero no se ha podido guardar como hecha.',
      service: 'class-transfers',
      metadata: { transferId: task.id, kind: task.kind, detail: cleanText(describe(lastError), 500) },
    }).catch(() => {})
    return
  }

  if (count === 0) {
    // Ya no es nuestra: se cerró por otro lado mientras se hacía. El ZIP generado
    // o el subido sobran; lo que escribió una importación terminada, no, porque
    // ya lo apunta su clase.
    await discardTransferLeftovers({ ids: [task.id], keys: isExport ? written : [] })
    return
  }

  try {
    const done = await prisma.classTransfer.findUnique({ where: { id: task.id } })
    if (!done) return
    if (isExport) {
      await supersedeOlderExports(done)
    } else {
      await deleteTransferFile(task.id, 'upload')
    }
    await notifyTransferFinished(done)
  } catch (error) {
    // Ya está hecha: lo que falte (borrar una copia vieja, el aviso) no la cambia.
    console.error(
      `[class-transfers] la tarea ${task.id} está hecha, pero no se ha terminado de recoger:`,
      describe(error)
    )
  }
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
  // proceso se cae entre medias, la limpieza periódica lo recoge.
  const { count } = await prisma.classTransfer.updateMany({
    where: { id: task.id, status: 'running' },
    data: {
      status: 'failed',
      error: outcome.code,
      finishedAt: new Date(),
      ...(outcome.report ? { report: outcome.report } : {}),
    },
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
        ...(outcome.detail ? { detail: cleanText(outcome.detail, 500) } : {}),
      },
    }).catch(() => {})
  }
  const failed = await prisma.classTransfer.findUnique({ where: { id: task.id } })
  if (failed) await notifyTransferFinished(failed)
}

// ---- Un manejador que no paró a tiempo ----

const lateCleanups = new Set<Promise<void>>()

function trackLateCleanup(cleanup: Promise<void>) {
  lateCleanups.add(cleanup)
  void cleanup.finally(() => lateCleanups.delete(cleanup))
}

/**
 * Cuando por fin termina un manejador que pasó del margen (la tarea ya está
 * fallida y la cola ha seguido): la clase que haya creado se purga, porque a
 * quien la pidió ya se le dijo que no se pudo, y lo apuntado se vuelve a borrar,
 * porque pudo escribirse después de borrarlo. No lanza nunca.
 */
async function cleanUpLateHandler(task: ClassTransfer, late: Promise<Settled>, written: string[]) {
  const result = await late
  try {
    if (task.kind === 'import' && result.ok && typeof result.value?.classId === 'string') {
      await purgeLateImportedClass(task, result.value.classId)
    }
    // Después de la purga: lo que la clase apuntaba ya no lo apunta nadie.
    const failedKeys = await discardTransferLeftovers({ ids: [task.id], keys: written })
    await keepFailedKeys([task.id], failedKeys)
  } catch (error) {
    console.error(
      `[class-transfers] no se pudo recoger lo que dejó tarde la tarea ${task.id}:`,
      describe(error)
    )
  }
}

/**
 * La clase que creó tarde una importación fallida: a la papelera y purgada en
 * el momento. Solo si es de verdad suya: creada después de empezar la tarea y
 * con quien la pidió como propietario.
 */
async function purgeLateImportedClass(task: ClassTransfer, classId: string) {
  const startedAt = task.startedAt ?? task.createdAt
  const owned = await prisma.classTeacher.findFirst({
    where: {
      classId,
      userId: task.requestedById,
      isOwner: true,
      class: { createdAt: { gte: startedAt } },
    },
    select: { classId: true },
  })
  if (!owned) return
  await prisma.class.updateMany({
    where: { id: classId, deletedAt: null },
    data: { deletedAt: new Date(), archived: true, isTemplate: false },
  })
  await purgeTrashedClass(classId, { reason: 'import_failed' })
}

// ---- Una pasada ----

/**
 * Una pasada: recoge las muertas y, si no hay ninguna en marcha, coge la
 * siguiente de la cola y la hace entera. No hay dos a la vez en la instancia,
 * aunque se llame desde dos sitios o dos procesos.
 */
export async function processNextTransfer(options: RunnerOptions = {}): Promise<ProcessResult> {
  const limits = limitsOf(options)
  const { task, reaped } = await claimNext(limits.deadAfterMs)
  stats.reaped += reaped.length
  await settleReaped(reaped)
  if (!task) return { transferId: null, reaped: reaped.length }
  await runTask(task, limits)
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
    console.error('[class-transfers] el ejecutor se ha parado:', describe(error))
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

/**
 * Espera a que el ejecutor de este proceso termine lo que esté haciendo,
 * también lo que se recoge de un manejador que no paró a tiempo (pruebas).
 */
export async function transferRunnerIdle(): Promise<void> {
  await (draining ?? Promise.resolve())
  await Promise.all([...lateCleanups])
}
