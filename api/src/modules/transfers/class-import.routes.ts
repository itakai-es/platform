import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { prisma } from '../../config/database.js'
import type { ClassTransfer, Prisma } from '../../generated/prisma/client.js'
import { getClassAccess, type ClassUser } from '../../utils/class-access.js'
import { ConflictError, HttpError, NotFoundError, ValidationError } from '../../utils/errors.js'
import {
  IMPORT_MAX_BYTES,
  analyzeImport,
  importOptionsOf,
  type ImportReport,
  type ImportTaskOptions,
} from '../portability/class-import.js'
import { ImportRejectedError, cleanReviewText } from '../portability/report.js'
import { createTransferFile, deleteTransferFile, transferFilePath } from '../storage/transfer-files.js'
import { cleanJson, kickTransferRunner } from './transfer-runner.js'
import { TransferFailure } from './transfer-handlers.js'
import { assertTransferQuota } from './transfers.service.js'

/**
 * Importar una clase desde un archivo (bloque 7, entrega 6): las rutas que
 * usa la pantalla de importar, todas bajo `/teacher` y solo para el
 * profesorado, como el resto de `/teacher`: importar crea una clase propia y la
 * administración no tiene clases. Una tarea solo la ve quien la creó: la de otra persona
 * responde como si no existiera (404).
 *
 *   POST   /imports                     abre la subida: { fileName, size } → 201 { id, chunkSize, totalChunks }
 *   PUT    /imports/:id/chunks/:index   un trozo, en bruto (`application/octet-stream`) → 204
 *   GET    /imports/:id                 cómo va: trozos recibidos, análisis, informe, fallo y clase
 *   POST   /imports/:id/analyze         lee el archivo subido, sin escribir nada → 200 ImportAnalysis
 *   POST   /imports/:id/start           { mode } → a la cola, 202 { id, status: 'queued' }
 *   DELETE /imports/:id                 cancela la subida (o el análisis sin empezar) → 204
 *   POST   /imports/:id/dismiss         cierra el informe de la clase importada → 204
 *   GET    /classes/:classId/import-report   el informe de la importación que creó la clase, o null
 *
 * La subida va por trozos de 20 MiB (decisión 10): ninguna petición pasa del
 * tope del proxy, se puede reanudar preguntando qué trozos tiene ya la API, y
 * la memoria se queda en un trozo. Como mucho 2 GiB por archivo. La tarea
 * nace en `uploading` (cuenta en los topes por persona como una en marcha) y
 * sigue así, con su análisis guardado, hasta que se empieza.
 */

/** Bytes de cada trozo: todos miden esto, salvo el último. */
export const IMPORT_CHUNK_BYTES = 20 * 1024 * 1024

export interface ClassImportRoutesOptions {
  /** Bytes de cada trozo. Solo para las pruebas: la API usa `IMPORT_CHUNK_BYTES`. */
  chunkSize?: number
}

const createSchema = z.object({
  fileName: z.string().min(1).max(1000),
  size: z.number().int().positive(),
})

const startSchema = z.object({ mode: z.enum(['new', 'restore']) })

const NOT_FOUND = 'Importación no encontrada'

/** Un índice de trozo tal como llega en la ruta: un número, sin signos ni ceros delante. */
const CHUNK_INDEX = /^(0|[1-9]\d{0,6})$/

type Request = FastifyRequest<{ Params: { id: string } }>

/** Lo que guarda la tarea en `report` al terminar bien. */
function importReportOf(value: Prisma.JsonValue | null): ImportReport | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const report = value as Record<string, unknown>
  return Array.isArray(report.items) && typeof report.source === 'string'
    ? (report as unknown as ImportReport)
    : null
}

/** El motivo de un archivo rechazado, tal como lo guarda la tarea en `report.rejected`. */
function rejectedOf(value: Prisma.JsonValue | null) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const rejected = (value as Record<string, unknown>).rejected
  if (!rejected || typeof rejected !== 'object' || Array.isArray(rejected)) return null
  const { entity, ref, detail } = rejected as Record<string, unknown>
  return {
    entity: typeof entity === 'string' ? entity : null,
    ref: typeof ref === 'string' ? ref : null,
    detail: detail && typeof detail === 'object' && !Array.isArray(detail) ? detail : null,
  }
}

/** El rechazo de un archivo para guardarlo en la tarea, como lo guarda el ejecutor. */
function rejectedReport(error: ImportRejectedError): Prisma.InputJsonValue {
  return {
    rejected: {
      code: error.code,
      entity: error.entity,
      ref: error.ref,
      detail: error.detail,
    },
  } as Prisma.InputJsonValue
}

/** Este proceso de la API, para saber de quién es la marca de «analizando» de una tarea. */
const INSTANCE_ID = randomUUID()

/** Las tareas que este proceso está analizando ahora mismo. */
const analyzingHere = new Set<string>()

export async function classImportRoutes(fastify: FastifyInstance, opts: ClassImportRoutesOptions) {
  const chunkSize = opts.chunkSize ?? IMPORT_CHUNK_BYTES
  const totalChunks = (size: bigint | null) => (size === null ? 0 : Math.ceil(Number(size) / chunkSize))

  // Con sesión y como docente: importar crea una clase propia. En `onRequest`,
  // antes de leer el cuerpo: un trozo sin sesión no llega a leerse.
  fastify.addHook('onRequest', async (request, reply) => {
    await fastify.authenticate(request, reply)
    if (reply.sent) return reply
    const { role } = request.user as ClassUser
    if (role !== 'teacher') {
      return reply.status(403).send({ message: 'Acceso denegado', code: 'FORBIDDEN' })
    }
  })

  /** Una importación de quien pregunta. La de otra persona, como si no existiera. */
  async function findMine(request: Request): Promise<ClassTransfer> {
    const user = request.user as ClassUser
    const row = await prisma.classTransfer.findFirst({
      where: { id: request.params.id, requestedById: user.id, kind: 'import' },
    })
    if (!row) throw new NotFoundError(NOT_FOUND)
    return row
  }

  const notUploading = () =>
    new ConflictError('Esta importación ya no admite cambios en el archivo', 'IMPORT_NOT_UPLOADING')

  /**
   * `fn` con la fila de la tarea bloqueada hasta que acaba (`FOR UPDATE`): un
   * trozo, el análisis y cancelar no se cruzan. Hay margen de tiempo para
   * escribir un trozo entero en el disco.
   */
  function lockedUpload<T>(id: string, fn: (tx: Prisma.TransactionClient, row: ClassTransfer) => Promise<T>) {
    return prisma.$transaction(
      async tx => {
        await tx.$executeRaw`SELECT id FROM class_transfers WHERE id = ${id} FOR UPDATE`
        const row = await tx.classTransfer.findUnique({ where: { id } })
        if (!row) throw new NotFoundError(NOT_FOUND)
        return fn(tx, row)
      },
      { timeout: 60_000 }
    )
  }

  /** ¿Están todos los trozos, y el fichero mide lo que se dijo al abrir la subida? */
  async function uploadComplete(row: ClassTransfer) {
    const total = totalChunks(row.uploadSize)
    const received = new Set(row.uploadChunks)
    if (received.size !== total || ![...received].every(i => i >= 0 && i < total)) return false
    try {
      const handle = await open(transferFilePath(row.id, 'upload'), constants.O_RDONLY | constants.O_NOFOLLOW)
      try {
        return (await handle.stat()).size === Number(row.uploadSize)
      } finally {
        await handle.close()
      }
    } catch {
      return false
    }
  }

  /** ¿Admite aún cambios en el archivo? En subida, sin analizar ni analizándose. */
  const acceptsChunks = (row: ClassTransfer) => {
    const options = importOptionsOf(row.options)
    return row.status === 'uploading' && !options.analysis && !options.analyzing
  }

  /** Una tarea en subida que se cierra: falla con `code` y se borra lo subido. */
  async function closeUpload(id: string, code: string, report?: Prisma.InputJsonValue) {
    const { count } = await prisma.classTransfer.updateMany({
      where: { id, status: 'uploading' },
      data: { status: 'failed', error: code, finishedAt: new Date(), ...(report ? { report } : {}) },
    })
    await deleteTransferFile(id, 'upload')
    return count > 0
  }

  // ---- Abrir la subida ----

  fastify.post('/imports', async (request, reply) => {
    const user = request.user as ClassUser
    const body = createSchema.parse(request.body)
    if (body.size > IMPORT_MAX_BYTES) {
      throw new HttpError(413, 'El archivo pasa de 2 GB', 'IMPORT_TOO_LARGE')
    }
    const now = new Date()
    const { row, cancelled } = await prisma.$transaction(async tx => {
      // La subida a medias que tuviera (también la analizada sin empezar) se
      // cancela: es la de antes, que se ha dejado por esta.
      const stale = await tx.classTransfer.findMany({
        where: { requestedById: user.id, kind: 'import', status: 'uploading' },
        select: { id: true },
      })
      const cancelled = stale.map(s => s.id)
      if (cancelled.length > 0) {
        await tx.classTransfer.updateMany({
          where: { id: { in: cancelled }, status: 'uploading' },
          data: { status: 'failed', error: 'CANCELLED', finishedAt: now },
        })
      }
      await assertTransferQuota(tx, user.id, now)
      // Solo para enseñarlo: en una línea, sin caracteres de control y con tope.
      const options: ImportTaskOptions = { fileName: cleanReviewText(body.fileName) }
      const row = await tx.classTransfer.create({
        data: {
          kind: 'import',
          requestedById: user.id,
          status: 'uploading',
          uploadSize: BigInt(body.size),
          options: options as Prisma.InputJsonValue,
        },
      })
      return { row, cancelled }
    })
    for (const id of cancelled) await deleteTransferFile(id, 'upload')
    try {
      await createTransferFile(row.id, 'upload')
    } catch (error) {
      await closeUpload(row.id, 'INTERNAL_ERROR')
      throw error
    }
    return reply.status(201).send({ id: row.id, chunkSize, totalChunks: totalChunks(row.uploadSize) })
  })

  // ---- Cada trozo, en bruto ----

  // En su propio ámbito: el analizador de bytes en bruto y su tope solo valen aquí.
  await fastify.register(async chunks => {
    chunks.addContentTypeParser(
      'application/octet-stream',
      { parseAs: 'buffer', bodyLimit: chunkSize },
      (_request, body, done) => done(null, body)
    )
    // Un trozo más grande que un trozo no cuadra: 400, como uno más pequeño.
    chunks.setErrorHandler((error, _request, reply) => {
      if ((error as { code?: string }).code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
        return reply.status(400).send({ message: 'El trozo no tiene el tamaño esperado', code: 'IMPORT_CHUNK_INVALID' })
      }
      throw error
    })

    chunks.put<{ Params: { id: string; index: string } }>(
      '/imports/:id/chunks/:index',
      { bodyLimit: chunkSize },
      async (request, reply) => {
        const row = await findMine(request)
        if (!acceptsChunks(row)) throw notUploading()

        const total = totalChunks(row.uploadSize)
        const index = CHUNK_INDEX.test(request.params.index) ? Number(request.params.index) : -1
        const size = Number(row.uploadSize)
        const expected = index === total - 1 ? size - chunkSize * (total - 1) : chunkSize
        const body = request.body
        if (index < 0 || index >= total || !Buffer.isBuffer(body) || body.length !== expected) {
          throw new ValidationError('El trozo no tiene el tamaño o el número esperado', 'IMPORT_CHUNK_INVALID')
        }

        // Con la fila bloqueada, de principio a fin: el análisis no puede
        // empezar con un trozo a medio escribir, ni un trozo cambiar el archivo
        // ya analizado. Dos trozos a la vez tampoco se pisan la lista.
        await lockedUpload(row.id, async (tx, current) => {
          if (!acceptsChunks(current)) throw notUploading()
          // En su sitio del fichero de la tarea, que ya existe: si no está, se ha cancelado.
          let handle
          try {
            handle = await open(transferFilePath(row.id, 'upload'), constants.O_WRONLY | constants.O_NOFOLLOW)
          } catch {
            throw notUploading()
          }
          try {
            await handle.write(body, 0, body.length, index * chunkSize)
          } finally {
            await handle.close()
          }
          // Solo un trozo nuevo cuenta como avance (y aleja el abandono de la
          // subida); repetir uno que ya tenía no cambia nada.
          if (!current.uploadChunks.includes(index)) {
            await tx.classTransfer.update({
              where: { id: row.id },
              data: { uploadChunks: [...current.uploadChunks, index].sort((a, b) => a - b) },
            })
          }
        })
        return reply.status(204).send()
      }
    )
  })

  // ---- Cómo va ----

  fastify.get<{ Params: { id: string } }>('/imports/:id', async request => {
    const row = await findMine(request)
    const options = importOptionsOf(row.options)
    const report = importReportOf(row.report)
    const rejected = rejectedOf(row.report)
    return {
      id: row.id,
      status: row.status,
      received: [...row.uploadChunks].sort((a, b) => a - b),
      totalChunks: totalChunks(row.uploadSize),
      progress: row.progress,
      ...(options.analysis ? { analysis: options.analysis } : {}),
      ...(report ? { report: report.items } : {}),
      ...(row.error ? { error: { code: row.error, ...(rejected ?? {}) } } : {}),
      ...(row.status === 'done' && row.classId ? { classId: row.classId } : {}),
    }
  })

  // ---- Analizar ----

  fastify.post<{ Params: { id: string } }>('/imports/:id/analyze', async (request, reply) => {
    const row = await findMine(request)
    if (row.status !== 'uploading') throw notUploading()
    // Ya analizado: lo mismo, sin volver a leerlo (el archivo ya no cambia).
    const known = importOptionsOf(row.options).analysis
    if (known) return known

    // Se marca como «analizando» antes de leer nada, con la fila bloqueada: no
    // hay dos análisis a la vez ni un trozo a medias. Si el proceso se muere a
    // mitad (un archivo que agota la memoria), la marca se queda, y el intento
    // siguiente falla con su código en vez de repetirlo sin fin.
    const claim = await lockedUpload(row.id, async (tx, current) => {
      const options = importOptionsOf(current.options)
      if (current.status !== 'uploading') return { kind: 'closed' as const }
      if (options.analysis) return { kind: 'done' as const, analysis: options.analysis }
      if (options.analyzing) {
        const live = options.analyzing.by === INSTANCE_ID && analyzingHere.has(current.id)
        return { kind: live ? ('busy' as const) : ('interrupted' as const) }
      }
      if (!(await uploadComplete(current))) return { kind: 'incomplete' as const }
      const analyzing = { at: new Date().toISOString(), by: INSTANCE_ID }
      await tx.classTransfer.update({
        where: { id: current.id },
        data: { options: { ...options, analyzing } as unknown as Prisma.InputJsonValue },
      })
      return { kind: 'claimed' as const, options }
    })
    switch (claim.kind) {
      case 'closed':
        throw notUploading()
      case 'done':
        return claim.analysis
      case 'busy':
        throw new ConflictError('El archivo ya se está leyendo', 'IMPORT_ANALYSIS_IN_PROGRESS')
      case 'interrupted':
        await closeUpload(row.id, 'IMPORT_ANALYSIS_INTERRUPTED')
        throw new ConflictError('La lectura del archivo se cortó a mitad', 'IMPORT_ANALYSIS_INTERRUPTED')
      case 'incomplete':
        throw new ConflictError('Aún faltan trozos del archivo', 'IMPORT_UPLOAD_INCOMPLETE')
    }

    let analysis
    analyzingHere.add(row.id)
    try {
      analysis = await analyzeImport(row.id)
    } catch (error) {
      if (error instanceof ImportRejectedError) {
        // No se puede importar: la tarea se cierra (deja de contar como en
        // marcha) con su motivo, y se borra lo subido.
        await closeUpload(row.id, error.code, rejectedReport(error))
        return reply.status(400).send({
          message: 'El archivo no se puede importar',
          code: error.code,
          entity: error.entity,
          ref: error.ref,
          detail: error.detail,
        })
      }
      if (error instanceof TransferFailure) {
        await closeUpload(row.id, error.code)
        throw new ConflictError('El archivo subido ya no está', error.code)
      }
      // Un fallo nuestro: tampoco se queda el archivo (puede llevar datos del
      // alumnado, como una copia de MyClassGame).
      await closeUpload(row.id, 'IMPORT_ANALYSIS_FAILED')
      throw error
    } finally {
      analyzingHere.delete(row.id)
    }

    // Sin nada que la base no admita, y sin la marca de «analizando».
    const { analyzing: _done, ...options } = claim.options
    const saved =
      cleanJson({ ...options, analysis, analyzedAt: new Date().toISOString() } satisfies ImportTaskOptions) ?? {}
    const { count } = await prisma.classTransfer.updateMany({
      where: { id: row.id, status: 'uploading' },
      data: { options: saved },
    })
    if (count === 0) throw notUploading()
    return importOptionsOf(saved as Prisma.JsonValue).analysis
  })

  // ---- Empezar ----

  fastify.post<{ Params: { id: string } }>('/imports/:id/start', async (request, reply) => {
    const { mode } = startSchema.parse(request.body)
    const row = await findMine(request)
    if (row.status !== 'uploading') throw notUploading()
    const options = importOptionsOf(row.options)
    if (!options.analysis) throw new ConflictError('Primero hay que analizar el archivo', 'IMPORT_NOT_ANALYZED')
    if (!options.analysis.modes.includes(mode)) {
      throw new ValidationError('Este archivo no se puede importar de ese modo', 'IMPORT_MODE_INVALID')
    }
    const started: ImportTaskOptions = { ...options, mode }
    const { count } = await prisma.classTransfer.updateMany({
      where: { id: row.id, status: 'uploading' },
      data: { status: 'queued', progress: 0, options: started as unknown as Prisma.InputJsonValue },
    })
    if (count === 0) throw notUploading()
    void kickTransferRunner()
    return reply.status(202).send({ id: row.id, status: 'queued' })
  })

  // ---- Cancelar ----

  fastify.delete<{ Params: { id: string } }>('/imports/:id', async (request, reply) => {
    const row = await findMine(request)
    if (row.status !== 'uploading' || !(await closeUpload(row.id, 'CANCELLED'))) throw notUploading()
    return reply.status(204).send()
  })

  // ---- El informe de la clase importada ----

  fastify.post<{ Params: { id: string } }>('/imports/:id/dismiss', async (request, reply) => {
    const row = await findMine(request)
    const options = importOptionsOf(row.options)
    if (!options.dismissedAt) {
      const dismissed: ImportTaskOptions = { ...options, dismissedAt: new Date().toISOString() }
      await prisma.classTransfer.update({
        where: { id: row.id },
        data: { options: dismissed as unknown as Prisma.InputJsonValue },
      })
    }
    return reply.status(204).send()
  })

  fastify.get<{ Params: { classId: string } }>(
    '/classes/:classId/import-report',
    async (request: FastifyRequest<{ Params: { classId: string } }>, reply: FastifyReply) => {
      const user = request.user as ClassUser
      const { classId } = request.params
      // Como cualquier ruta de una clase: sin acceso, como si no existiera.
      if (!(await getClassAccess(classId, user.id))) throw new NotFoundError('Clase no encontrada')
      const row = await prisma.classTransfer.findFirst({
        where: { kind: 'import', status: 'done', classId, requestedById: user.id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      })
      const report = row && !importOptionsOf(row.options).dismissedAt ? importReportOf(row.report) : null
      if (!row || !report) return reply.send(null)
      return {
        transferId: row.id,
        source: report.source,
        ...(report.formatVersion ? { formatVersion: report.formatVersion } : {}),
        report: report.items,
      }
    }
  )
}
