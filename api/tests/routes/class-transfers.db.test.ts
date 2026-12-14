import { it, expect, vi, beforeAll, afterAll, afterEach, describe } from 'vitest'
import { describeWithDatabase } from '../helpers/test-db.js'
import { access, mkdir, rm, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'

/**
 * Tareas en segundo plano de exportar e importar una clase (bloque 7, entrega 4),
 * con un manejador de prueba en lugar de los de verdad:
 *  - el ejecutor: éxito, fallo, tope de tiempo, tarea muerta y una a la vez aunque
 *    haya dos ejecutores a la vez;
 *  - los topes por persona: una en marcha y cinco al día;
 *  - la limpieza diaria;
 *  - el enlace firmado del ZIP: quién puede y quién no;
 *  - el borrado con la papelera, la purga y la cuenta;
 *  - los avisos: se crean, uno por tarea y sin correo;
 *  - exportar de verdad (entrega 5), por la ruta y con el manejador de verdad:
 *    el ZIP se baja y se lee, la papelera solo para quien tiene la propiedad y
 *    el tope de tiempo no deja nada.
 *
 * Todo en un solo fichero a propósito: el ejecutor coge cualquier tarea de la
 * base, así que dos ficheros de pruebas a la vez se quitarían las tareas.
 *
 * Necesita TEST_DATABASE_URL (ver tests/helpers/test-db.ts) y escribe ficheros
 * de verdad en `uploads/`, que borra al acabar.
 */

const sendNotificationEmail = vi.fn()
vi.mock('../../src/utils/email.js', () => ({
  sendEmail: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  sendPasswordChangedEmail: vi.fn(),
  sendNotificationEmail: (...args: unknown[]) => sendNotificationEmail(...args),
}))

// La lectura de ficheros, la de verdad salvo donde una prueba la deja colgada.
vi.mock('../../src/modules/storage/storage.service.js', async importOriginal => {
  const original = await importOriginal<typeof import('../../src/modules/storage/storage.service.js')>()
  return { ...original, readStoredFile: vi.fn(original.readStoredFile) }
})

import { buildApp, createClassFixture, prisma, type Actor, type ClassFixture } from '../helpers/class-fixture.js'
import type { Prisma } from '../../src/generated/prisma/client.js'
import { filesRoutes } from '../../src/modules/files/files.routes.js'
import { signFileLink, verifyFileLink, verifyTransferLink } from '../../src/modules/files/file-links.js'
import { transfersRoutes } from '../../src/modules/transfers/transfers.routes.js'
import {
  enqueueTransfer,
  exportFileName,
} from '../../src/modules/transfers/transfers.service.js'
import {
  kickTransferRunner,
  processNextTransfer,
  transferRunnerIdle,
} from '../../src/modules/transfers/transfer-runner.js'
import {
  TransferFailure,
  registerTransferHandler,
  unregisterTransferHandler,
  type TransferHandler,
} from '../../src/modules/transfers/transfer-handlers.js'
import { notifyTransferFinished } from '../../src/modules/transfers/transfer-notices.js'
import { runTransferCleanup } from '../../src/modules/transfers/transfers.jobs.js'
import {
  createTransferFile,
  transferFilePath,
} from '../../src/modules/storage/transfer-files.js'
import { UPLOADS_ROOT, readStoredFile } from '../../src/modules/storage/storage.service.js'
import { teacherRoutes } from '../../src/modules/teachers/teachers.routes.js'
import { registerClassExportHandler } from '../../src/modules/portability/class-export.js'
import { parseExport } from '../../src/modules/portability/format/parse.js'
import { jsonEntries, readZip } from '../helpers/zip-reader.js'
import { tmpdir } from 'node:os'
import { Readable } from 'node:stream'
import { trashClass } from '../../src/modules/teachers/class-trash.service.js'
import { purgeTrashedClass } from '../../src/modules/teachers/class-purge.service.js'
import { deleteUserAccount } from '../../src/modules/profile/account-deletion.service.js'
import { createClassWithOwner } from '../../src/utils/class-owner.js'
import { contentDisposition } from '../../src/modules/files/files.routes.js'
import { ImportRejectedError, REJECT_CODES } from '../../src/modules/portability/report.js'

const HOUR = 60 * 60 * 1000

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false
  )

/** Una puerta que el manejador espera y la prueba abre. */
function gate() {
  let open!: () => void
  const wait = new Promise<void>(resolve => {
    open = resolve
  })
  return { wait, open }
}

describeWithDatabase('tareas de exportar e importar clases', () => {
  let app: FastifyInstance
  let f: ClassFixture
  const written = new Set<string>()

  /** Una portada de verdad en `uploads/covers/`; devuelve la URL que guardaría la base. */
  async function putCover() {
    const key = `covers/${randomUUID()}.png`
    await mkdir(join(UPLOADS_ROOT, 'covers'), { recursive: true })
    await writeFile(join(UPLOADS_ROOT, key), 'png')
    written.add(join(UPLOADS_ROOT, key))
    return `/uploads/${key}`
  }
  const coverPath = (url: string) => join(UPLOADS_ROOT, url.replace('/uploads/', ''))

  /** La URL de una portada nueva, sin escribirla: una tarea la apunta antes de escribirla. */
  const newCoverUrl = () => {
    const url = `/uploads/covers/${randomUUID()}.png`
    written.add(coverPath(url))
    return url
  }
  const writeCover = async (url: string) => {
    await mkdir(join(UPLOADS_ROOT, 'covers'), { recursive: true })
    await writeFile(coverPath(url), 'png')
  }

  /** Deja una tarea con su último latido hace `ms`. */
  const lastBeat = (id: string, ms: number) =>
    prisma.classTransfer.update({ where: { id }, data: { updatedAt: new Date(Date.now() - ms) } })

  /** Una clase nueva del propietario, para no tocar la del montaje. */
  const ownClass = (name: string) =>
    prisma.$transaction(tx =>
      createClassWithOwner(
        tx,
        { name, invitationCode: randomUUID().slice(0, 6).toUpperCase() },
        f.users.owner.id
      )
    )

  async function putTransferFile(id: string, kind: 'export' | 'upload', body = 'PK-zip') {
    const path = await createTransferFile(id, kind)
    await writeFile(path, body)
    written.add(path)
    return path
  }

  const insert = (data: Partial<Prisma.ClassTransferUncheckedCreateInput> = {}) =>
    prisma.classTransfer.create({
      data: {
        kind: 'export',
        requestedById: f.users.owner.id,
        classId: f.classId,
        status: 'queued',
        ...data,
      },
    })

  /** Una exportación ya hecha, con su ZIP en disco. */
  async function doneExport(data: Partial<Prisma.ClassTransferUncheckedCreateInput> = {}) {
    const row = await insert({
      status: 'done',
      progress: 100,
      startedAt: new Date(),
      finishedAt: new Date(),
      expiresAt: new Date(Date.now() + 48 * HOUR),
      sizeBytes: BigInt(6),
      ...data,
    })
    await putTransferFile(row.id, 'export')
    return prisma.classTransfer.update({
      where: { id: row.id },
      data: { fileKey: `transfers/${row.id}.zip` },
    })
  }

  /** Manejador de exportar que deja un ZIP de mentira. */
  const writeExport: TransferHandler = async ({ task, setProgress }) => {
    await setProgress(50)
    await putTransferFile(task.id, 'export', 'PK-zip')
    return { report: { missions: 3 } }
  }

  const send = (method: 'GET' | 'POST', url: string, actor?: Actor) =>
    app.inject({
      method,
      url,
      headers: actor ? { authorization: `Bearer ${f.token(actor)}` } : {},
    })

  const noticesOf = (transferId: string) =>
    prisma.notification.findMany({
      where: { metadata: { path: ['transferId'], equals: transferId } },
    })

  beforeAll(async () => {
    app = await buildApp(async instance => {
      await instance.register(filesRoutes, { prefix: '/files' })
      await instance.register(transfersRoutes, { prefix: '/transfers' })
      await instance.register(teacherRoutes, { prefix: '/teacher' })
    })
    f = await createClassFixture(app)
    // Un correo que se podría entregar: si algún aviso saliera por correo, se vería.
    await prisma.user.update({
      where: { id: f.users.owner.id },
      data: { email: `owner.${randomUUID().slice(0, 8)}@example.com` },
    })
  })

  afterEach(async () => {
    await transferRunnerIdle()
    unregisterTransferHandler('export')
    unregisterTransferHandler('import')
    const ids = Object.values(f.users).map(u => u.id)
    await prisma.classTransfer.deleteMany({ where: { requestedById: { in: ids } } })
    await prisma.notification.deleteMany({ where: { userId: { in: ids } } })
    sendNotificationEmail.mockClear()
  })

  afterAll(async () => {
    await transferRunnerIdle()
    await f?.cleanup()
    await app?.close()
    for (const path of written) await rm(path, { force: true })
  })

  describe('el ejecutor', () => {
    it('al encolar arranca solo y deja la exportación hecha, con su ZIP, su aviso y sin correo', async () => {
      registerTransferHandler('export', writeExport)
      const queued = await enqueueTransfer({
        kind: 'export',
        requestedById: f.users.owner.id,
        classId: f.classId,
      })
      expect(queued.status).toBe('queued')
      await transferRunnerIdle()

      const row = await prisma.classTransfer.findUniqueOrThrow({ where: { id: queued.id } })
      expect(row).toMatchObject({
        status: 'done',
        progress: 100,
        fileKey: `transfers/${row.id}.zip`,
        sizeBytes: BigInt(6),
        error: null,
        writtenKeys: [],
        report: { missions: 3 },
      })
      expect(row.expiresAt!.getTime() - row.finishedAt!.getTime()).toBe(48 * HOUR)
      expect(await exists(transferFilePath(row.id, 'export'))).toBe(true)

      const notices = await noticesOf(row.id)
      expect(notices).toHaveLength(1)
      expect(notices[0]).toMatchObject({
        userId: f.users.owner.id,
        type: 'class_export_ready',
        actionUrl: `/profesor/clases/${f.classId}/ajustes?seccion=gestion`,
        metadata: {
          classId: f.classId,
          transferId: row.id,
          dedupeKey: `class-transfer:${row.id}`,
        },
      })
      expect(notices[0]!.expiresAt?.getTime()).toBe(row.expiresAt!.getTime())
      expect(notices[0]!.message).toContain('48')
      expect(sendNotificationEmail).not.toHaveBeenCalled()

      // El aviso es uno por tarea, aunque se pida dos veces.
      await notifyTransferFinished(row)
      expect(await noticesOf(row.id)).toHaveLength(1)
    })

    it('una exportación nueva deja caducada la anterior de la misma clase y persona, y borra su ZIP', async () => {
      registerTransferHandler('export', writeExport)
      const old = await doneExport()
      await insert()
      await processNextTransfer()
      const after = await prisma.classTransfer.findUniqueOrThrow({ where: { id: old.id } })
      expect(after).toMatchObject({ status: 'expired', fileKey: null })
      expect(await exists(transferFilePath(old.id, 'export'))).toBe(false)
    })

    it('una importación hecha guarda la clase nueva, se queda con lo escrito, borra la subida y avisa', async () => {
      let newClassId = ''
      let coverUrl = ''
      registerTransferHandler('import', async ({ task, recordWrittenKey, setProgress }) => {
        coverUrl = newCoverUrl()
        await recordWrittenKey(coverUrl)
        await writeCover(coverUrl)
        await setProgress(80)
        const cls = await prisma.$transaction(tx =>
          createClassWithOwner(
            tx,
            {
              name: 'Importada',
              invitationCode: randomUUID().slice(0, 6).toUpperCase(),
              backgroundImage: coverUrl,
            },
            task.requestedById
          )
        )
        newClassId = cls.id
        return { classId: cls.id, report: { review: 2 } }
      })
      const task = await insert({ kind: 'import', classId: null, uploadSize: BigInt(6) })
      await putTransferFile(task.id, 'upload')

      const result = await processNextTransfer()
      expect(result.transferId).toBe(task.id)
      const row = await prisma.classTransfer.findUniqueOrThrow({ where: { id: task.id } })
      expect(row).toMatchObject({
        status: 'done',
        classId: newClassId,
        writtenKeys: [],
        report: { review: 2 },
        expiresAt: null,
        fileKey: null,
      })
      // La portada ya es de la clase: no se borra.
      expect(await exists(coverPath(coverUrl))).toBe(true)
      expect(await exists(transferFilePath(task.id, 'upload'))).toBe(false)

      const notices = await noticesOf(task.id)
      expect(notices.map(n => [n.type, n.actionUrl])).toEqual([
        ['class_import_done', `/profesor/clases/${newClassId}`],
      ])
      expect(notices[0]!.message).toContain('Importada')
      expect(sendNotificationEmail).not.toHaveBeenCalled()
    })

    it('una importación que falla borra lo escrito y la subida, guarda solo el código y avisa', async () => {
      let coverUrl = ''
      registerTransferHandler('import', async ({ recordWrittenKey }) => {
        coverUrl = newCoverUrl()
        await recordWrittenKey(coverUrl)
        await writeCover(coverUrl)
        throw new TransferFailure('ZIP_INVALID')
      })
      const task = await insert({ kind: 'import', classId: null })
      await putTransferFile(task.id, 'upload')

      await processNextTransfer()
      const row = await prisma.classTransfer.findUniqueOrThrow({ where: { id: task.id } })
      expect(row).toMatchObject({ status: 'failed', error: 'ZIP_INVALID', writtenKeys: [] })
      expect(row.finishedAt).not.toBeNull()
      expect(await exists(coverPath(coverUrl))).toBe(false)
      expect(await exists(transferFilePath(task.id, 'upload'))).toBe(false)

      const notices = await noticesOf(task.id)
      expect(notices.map(n => [n.type, n.actionUrl])).toEqual([
        ['class_import_failed', '/profesor/clases'],
      ])
      expect(sendNotificationEmail).not.toHaveBeenCalled()
    })

    it('un error inesperado queda como INTERNAL_ERROR, sin el detalle; una exportación fallida no avisa', async () => {
      registerTransferHandler('export', async ({ task }) => {
        await putTransferFile(task.id, 'export')
        throw new Error('detalle interno /app/uploads/secreto')
      })
      const task = await insert()
      await processNextTransfer()
      const row = await prisma.classTransfer.findUniqueOrThrow({ where: { id: task.id } })
      expect(row).toMatchObject({ status: 'failed', error: 'INTERNAL_ERROR' })
      expect(JSON.stringify(row)).not.toContain('secreto')
      expect(await exists(transferFilePath(task.id, 'export'))).toBe(false)
      expect(await noticesOf(task.id)).toHaveLength(0)
    })

    it('una exportación que no deja ZIP falla; sin manejador para su tipo, también', async () => {
      registerTransferHandler('export', async () => ({}))
      const noZip = await insert()
      await processNextTransfer()
      expect(
        (await prisma.classTransfer.findUniqueOrThrow({ where: { id: noZip.id } })).error
      ).toBe('EXPORT_FILE_MISSING')

      const noHandler = await insert({ kind: 'import', classId: null })
      await processNextTransfer()
      expect(
        await prisma.classTransfer.findUniqueOrThrow({ where: { id: noHandler.id } })
      ).toMatchObject({ status: 'failed', error: 'NO_HANDLER' })
    })

    it('al pasarse de tiempo aborta, espera a que pare y borra lo escrito, también lo escrito después del tope', async () => {
      const before = newCoverUrl()
      const afterwards = newCoverUrl()
      const late = newCoverUrl()
      let lateError: unknown = null
      let stopped = false
      registerTransferHandler('import', async ({ signal, recordWrittenKey }) => {
        await recordWrittenKey(before)
        await writeCover(before)
        await recordWrittenKey(afterwards)
        await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve()))
        // Un manejador que tarda en parar: escribe lo que ya tenía apuntado…
        await new Promise(resolve => setTimeout(resolve, 150))
        await writeCover(afterwards)
        // …y aún intenta apuntar algo nuevo.
        await writeCover(late)
        try {
          await recordWrittenKey(late)
        } catch (error) {
          lateError = error
        }
        stopped = true
        throw new TransferFailure('ABORTED')
      })
      const task = await insert({ kind: 'import', classId: null })

      await processNextTransfer({ timeoutMs: 100, abortGraceMs: 5000 })
      // Ha esperado a que parara antes de cerrarla.
      expect(stopped).toBe(true)
      const row = await prisma.classTransfer.findUniqueOrThrow({ where: { id: task.id } })
      expect(row).toMatchObject({ status: 'failed', error: 'TIMEOUT', writtenKeys: [] })
      expect(lateError).toBeInstanceOf(TransferFailure)
      for (const url of [before, afterwards, late]) expect(await exists(coverPath(url))).toBe(false)
    })

    it('una importación que confirma justo después del tope se da por hecha: la clase está entera', async () => {
      let classId = ''
      const cover = newCoverUrl()
      registerTransferHandler('import', async ({ task, signal, recordWrittenKey }) => {
        await recordWrittenKey(cover)
        await writeCover(cover)
        await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve()))
        // Ya estaba guardando: la clase se confirma después del tope.
        const cls = await prisma.$transaction(tx =>
          createClassWithOwner(
            tx,
            {
              name: 'Llegó justa',
              invitationCode: randomUUID().slice(0, 6).toUpperCase(),
              backgroundImage: cover,
            },
            task.requestedById
          )
        )
        classId = cls.id
        return { classId: cls.id }
      })
      const task = await insert({ kind: 'import', classId: null })

      await processNextTransfer({ timeoutMs: 100, abortGraceMs: 5000 })
      const row = await prisma.classTransfer.findUniqueOrThrow({ where: { id: task.id } })
      expect(row).toMatchObject({ status: 'done', classId, error: null, writtenKeys: [] })
      expect(await prisma.class.findUnique({ where: { id: classId } })).not.toBeNull()
      expect(await exists(coverPath(cover))).toBe(true)
      expect((await noticesOf(task.id)).map(n => n.type)).toEqual(['class_import_done'])
    })

    it('si no para dentro del margen, falla, la cola sigue y lo que deje después se recoge: su clase se purga', async () => {
      let classId = ''
      const cover = newCoverUrl()
      registerTransferHandler('import', async ({ task, signal, recordWrittenKey }) => {
        await recordWrittenKey(cover)
        await writeCover(cover)
        await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve()))
        await new Promise(resolve => setTimeout(resolve, 400))
        const cls = await prisma.$transaction(tx =>
          createClassWithOwner(
            tx,
            {
              name: 'Llegó tarde',
              invitationCode: randomUUID().slice(0, 6).toUpperCase(),
              backgroundImage: cover,
            },
            task.requestedById
          )
        )
        classId = cls.id
        return { classId: cls.id }
      })
      const task = await insert({ kind: 'import', classId: null })

      await processNextTransfer({ timeoutMs: 100, abortGraceMs: 100 })
      expect(await prisma.classTransfer.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({
        status: 'failed',
        error: 'TIMEOUT',
      })

      await transferRunnerIdle()
      expect(classId).not.toBe('')
      expect(await prisma.class.findUnique({ where: { id: classId } })).toBeNull()
      expect(await exists(coverPath(cover))).toBe(false)
      expect((await noticesOf(task.id)).map(n => n.type)).toEqual(['class_import_failed'])
    })

    it('mientras espera a que pare una que se pasó de tiempo, no se coge otra: nunca hay dos activas', async () => {
      let active = 0
      let maxActive = 0
      const events: string[] = []
      registerTransferHandler('export', async ctx => {
        active++
        maxActive = Math.max(maxActive, active)
        events.push(`empieza ${ctx.task.id}`)
        try {
          if (ctx.task.requestedById === f.users.owner.id) {
            // La primera no para en cuanto se le pide.
            await new Promise<void>(resolve => ctx.signal.addEventListener('abort', () => resolve()))
            await new Promise(resolve => setTimeout(resolve, 300))
            throw new TransferFailure('ABORTED')
          }
          await putTransferFile(ctx.task.id, 'export')
          return {}
        } finally {
          events.push(`acaba ${ctx.task.id}`)
          active--
        }
      })
      const slow = await insert()
      const next = await insert({ requestedById: f.users.other.id, classId: f.otherClassId })

      await kickTransferRunner({ timeoutMs: 100, abortGraceMs: 5000 })
      await transferRunnerIdle()
      expect(maxActive).toBe(1)
      expect(events).toEqual([
        `empieza ${slow.id}`,
        `acaba ${slow.id}`,
        `empieza ${next.id}`,
        `acaba ${next.id}`,
      ])
      const rows = await prisma.classTransfer.findMany({ where: { id: { in: [slow.id, next.id] } } })
      expect(Object.fromEntries(rows.map(r => [r.id, r.status]))).toEqual({
        [slow.id]: 'failed',
        [next.id]: 'done',
      })
    })

    it('una importación sin latido desde hace más de 2 minutos se da por muerta: falla y se borra lo suyo', async () => {
      const coverUrl = await putCover()
      const dead = await insert({
        kind: 'import',
        classId: null,
        status: 'running',
        startedAt: new Date(Date.now() - 3 * 60 * 1000),
        writtenKeys: [coverUrl],
      })
      await lastBeat(dead.id, 3 * 60 * 1000)
      await putTransferFile(dead.id, 'upload')

      const result = await processNextTransfer()
      expect(result).toEqual({ transferId: null, reaped: 1 })
      const row = await prisma.classTransfer.findUniqueOrThrow({ where: { id: dead.id } })
      expect(row).toMatchObject({ status: 'failed', error: 'INTERRUPTED', writtenKeys: [] })
      expect(await exists(coverPath(coverUrl))).toBe(false)
      expect(await exists(transferFilePath(dead.id, 'upload'))).toBe(false)
      expect((await noticesOf(dead.id)).map(n => n.type)).toEqual(['class_import_failed'])
    })

    it('una exportación muerta vuelve a la cola y se hace; si se vuelve a morir, falla sin avisar', async () => {
      registerTransferHandler('export', writeExport)
      const dead = await insert({ status: 'running', startedAt: new Date() })
      await lastBeat(dead.id, 3 * 60 * 1000)
      await putTransferFile(dead.id, 'export', 'a medias')

      expect(await processNextTransfer()).toEqual({ transferId: dead.id, reaped: 1 })
      const redone = await prisma.classTransfer.findUniqueOrThrow({ where: { id: dead.id } })
      expect(redone).toMatchObject({ status: 'done', error: null, sizeBytes: BigInt(6) })

      const twice = await insert({
        requestedById: f.users.other.id,
        classId: f.otherClassId,
        status: 'running',
        startedAt: new Date(),
        error: 'INTERRUPTED',
      })
      await lastBeat(twice.id, 3 * 60 * 1000)
      await putTransferFile(twice.id, 'export', 'a medias')
      expect(await processNextTransfer()).toEqual({ transferId: null, reaped: 1 })
      expect(await prisma.classTransfer.findUniqueOrThrow({ where: { id: twice.id } })).toMatchObject({
        status: 'failed',
        error: 'INTERRUPTED',
      })
      expect(await exists(transferFilePath(twice.id, 'export'))).toBe(false)
      expect(await noticesOf(twice.id)).toHaveLength(0)
    })

    it('una en marcha con latido reciente no se da por muerta aunque empezara hace mucho', async () => {
      await insert({
        status: 'running',
        startedAt: new Date(Date.now() - 20 * 60 * 1000),
        requestedById: f.users.other.id,
        classId: f.otherClassId,
      })
      const queued = await insert()
      expect(await processNextTransfer()).toEqual({ transferId: null, reaped: 0 })
      expect((await prisma.classTransfer.findUniqueOrThrow({ where: { id: queued.id } })).status).toBe(
        'queued'
      )
    })

    it('el latido mantiene viva la tarea mientras corre', async () => {
      let beatSeen = false
      registerTransferHandler('export', async ctx => {
        const at = (await prisma.classTransfer.findUniqueOrThrow({ where: { id: ctx.task.id } })).updatedAt
        await new Promise(resolve => setTimeout(resolve, 300))
        const now = (await prisma.classTransfer.findUniqueOrThrow({ where: { id: ctx.task.id } })).updatedAt
        beatSeen = now.getTime() > at.getTime()
        await writeExport(ctx)
      })
      await insert()
      await processNextTransfer({ heartbeatEveryMs: 50 })
      expect(beatSeen).toBe(true)
    })

    it('si la base rechaza el informe, se guarda limpio y la tarea queda hecha', async () => {
      registerTransferHandler('export', async ctx => {
        await putTransferFile(ctx.task.id, 'export')
        return { report: { text: 'a\u0000b', ['clave\u0000']: { half: 'x\uD83D' } } }
      })
      const task = await insert()
      await processNextTransfer()
      const row = await prisma.classTransfer.findUniqueOrThrow({ where: { id: task.id } })
      expect(row).toMatchObject({
        status: 'done',
        writtenKeys: [],
        report: { text: 'ab', clave: { half: 'x�' } },
      })
    })

    it('una exportación que se cancela a mitad (su clase va a la papelera) se entera al dar su avance', async () => {
      const cls = await ownClass('Cancelada a mitad')
      const started = gate()
      const resume = gate()
      let progressError: unknown = null
      let abortedAfter = false
      registerTransferHandler('export', async ctx => {
        await putTransferFile(ctx.task.id, 'export', 'a medias')
        started.open()
        await resume.wait
        try {
          await ctx.setProgress(30)
        } catch (error) {
          progressError = error
          abortedAfter = ctx.signal.aborted
          throw error
        }
        return {}
      })
      const task = await insert({ classId: cls.id })
      const run = processNextTransfer()
      await started.wait
      await trashClass({ id: f.users.owner.id, role: 'teacher' }, cls.id)
      resume.open()
      await run

      expect(progressError).toBeInstanceOf(TransferFailure)
      expect((progressError as TransferFailure).code).toBe('CANCELLED')
      expect(abortedAfter).toBe(true)
      expect(await prisma.classTransfer.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({
        status: 'failed',
        error: 'CLASS_TRASHED',
      })
      expect(await exists(transferFilePath(task.id, 'export'))).toBe(false)
    })

    it('solo se apunta lo que una importación puede escribir y es nuevo: nunca la portada de otra clase', async () => {
      // La portada de otra clase, que existe y apunta una fila.
      const othersCover = await putCover()
      await prisma.class.update({ where: { id: f.otherClassId }, data: { backgroundImage: othersCover } })
      // Un fichero que existe aunque no lo apunte nadie.
      const loose = await putCover()
      const uuid = randomUUID()
      const invalid = [
        `/uploads/submissions/${uuid}.txt`,
        `/uploads/transfers/${uuid}.zip`,
        '/uploads/covers/no-es-un-uuid.png',
        `/uploads/covers/sub/${uuid}.png`,
        `/uploads/covers/../documents/${uuid}.pdf`,
        `https://example.com/covers/${uuid}.png`,
        '',
      ]
      const codes: Record<string, string> = {}
      registerTransferHandler('import', async ({ recordWrittenKey }) => {
        for (const key of [othersCover, loose, ...invalid]) {
          try {
            await recordWrittenKey(key)
            codes[key] = 'OK'
          } catch (error) {
            codes[key] = (error as TransferFailure).code
          }
        }
        await recordWrittenKey(othersCover)
        return {}
      })
      const task = await insert({ kind: 'import', classId: null })
      await processNextTransfer()

      expect(codes[othersCover]).toBe('WRITTEN_KEY_EXISTS')
      expect(codes[loose]).toBe('WRITTEN_KEY_EXISTS')
      for (const key of invalid) expect(codes[key]).toBe('WRITTEN_KEY_INVALID')
      expect(await prisma.classTransfer.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({
        status: 'failed',
        error: 'WRITTEN_KEY_EXISTS',
        writtenKeys: [],
      })
      expect(await exists(coverPath(othersCover))).toBe(true)
      expect(await exists(coverPath(loose))).toBe(true)

      // Y aunque una fila vieja la tuviera apuntada, la limpieza no la borra.
      const forged = await insert({
        kind: 'import',
        classId: null,
        status: 'failed',
        finishedAt: new Date(),
        writtenKeys: [othersCover],
      })
      await runTransferCleanup({ now: new Date() })
      expect(await exists(coverPath(othersCover))).toBe(true)
      expect((await prisma.classTransfer.findUniqueOrThrow({ where: { id: forged.id } })).writtenKeys).toEqual(
        []
      )
    })

    it('un archivo que el importador rechaza deja su código y dónde, recortado, para quien importa', async () => {
      registerTransferHandler('import', async () => {
        throw new ImportRejectedError(REJECT_CODES.JSON_INVALID, 'missions', 'r'.repeat(300), {
          path: 'p'.repeat(500),
          line: 3,
        })
      })
      const task = await insert({ kind: 'import', classId: null })
      await processNextTransfer()
      const row = await prisma.classTransfer.findUniqueOrThrow({ where: { id: task.id } })
      expect(row).toMatchObject({
        status: 'failed',
        error: REJECT_CODES.JSON_INVALID,
        report: {
          rejected: {
            code: REJECT_CODES.JSON_INVALID,
            entity: 'missions',
            ref: 'r'.repeat(100),
            detail: { path: 'p'.repeat(200), line: 3 },
          },
        },
      })
      expect((await noticesOf(task.id)).map(n => n.type)).toEqual(['class_import_failed'])
    })

    it('mientras una está en marcha (y viva) no se coge otra', async () => {
      registerTransferHandler('export', writeExport)
      const alive = await insert({
        status: 'running',
        startedAt: new Date(Date.now() - 60 * 1000),
        requestedById: f.users.other.id,
        classId: f.otherClassId,
      })
      const queued = await insert()

      expect(await processNextTransfer()).toEqual({ transferId: null, reaped: 0 })
      expect(
        (await prisma.classTransfer.findUniqueOrThrow({ where: { id: queued.id } })).status
      ).toBe('queued')
      expect(
        (await prisma.classTransfer.findUniqueOrThrow({ where: { id: alive.id } })).status
      ).toBe('running')
    })

    it('con dos ejecutores a la vez, solo una tarea en marcha en toda la instancia', async () => {
      let active = 0
      let maxActive = 0
      const release = gate()
      registerTransferHandler('export', async ctx => {
        active++
        maxActive = Math.max(maxActive, active)
        await release.wait
        await writeExport(ctx)
        active--
      })
      const a = await insert()
      const b = await insert({ requestedById: f.users.other.id, classId: f.otherClassId })

      const first = processNextTransfer()
      const second = processNextTransfer()
      // El que vuelve antes es el que no ha cogido nada: el otro espera en la puerta.
      const early = await Promise.race([first, second])
      expect(early.transferId).toBeNull()
      release.open()
      const results = await Promise.all([first, second])
      expect(results.filter(r => r.transferId)).toHaveLength(1)
      expect(maxActive).toBe(1)

      // La otra se coge en la siguiente pasada; el ejecutor del proceso vacía la cola.
      await kickTransferRunner()
      const rows = await prisma.classTransfer.findMany({ where: { id: { in: [a.id, b.id] } } })
      expect(rows.map(r => r.status)).toEqual(['done', 'done'])
      expect(maxActive).toBe(1)
    })
  })

  describe('los topes por persona', () => {
    it('una en marcha a la vez, también con dos peticiones juntas y con una subida a medias', async () => {
      const release = gate()
      registerTransferHandler('export', async ctx => {
        await release.wait
        await writeExport(ctx)
      })
      const results = await Promise.allSettled([
        enqueueTransfer({ kind: 'export', requestedById: f.users.owner.id, classId: f.classId }),
        enqueueTransfer({ kind: 'export', requestedById: f.users.owner.id, classId: f.classId }),
      ])
      expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
      const rejected = results.find(r => r.status === 'rejected') as PromiseRejectedResult
      expect(rejected.reason).toMatchObject({ statusCode: 409, code: 'TRANSFER_IN_PROGRESS' })

      // Otra persona sí puede, aunque la cola sea una sola.
      await expect(
        enqueueTransfer({ kind: 'export', requestedById: f.users.other.id, classId: f.otherClassId })
      ).resolves.toMatchObject({ status: 'queued' })

      release.open()
      await transferRunnerIdle()
      expect(
        await prisma.classTransfer.count({
          where: { requestedById: { in: [f.users.owner.id, f.users.other.id] }, status: 'done' },
        })
      ).toBe(2)

      await insert({ kind: 'import', classId: null, status: 'uploading' })
      await expect(
        enqueueTransfer({ kind: 'export', requestedById: f.users.owner.id, classId: f.classId })
      ).rejects.toMatchObject({ code: 'TRANSFER_IN_PROGRESS' })
    })

    it('las que se murieron con el proceso no gastan el cupo', async () => {
      registerTransferHandler('export', writeExport)
      await Promise.all(
        Array.from({ length: 4 }, () => insert({ status: 'failed', finishedAt: new Date() }))
      )
      await insert({
        kind: 'import',
        classId: null,
        status: 'failed',
        error: 'INTERRUPTED',
        finishedAt: new Date(),
      })
      await expect(
        enqueueTransfer({ kind: 'export', requestedById: f.users.owner.id, classId: f.classId })
      ).resolves.toMatchObject({ status: 'queued' })
    })

    it('cinco al día: la sexta se rechaza y las de hace más de 24 h no cuentan', async () => {
      registerTransferHandler('export', writeExport)
      const five = await Promise.all(
        Array.from({ length: 5 }, () => insert({ status: 'failed', finishedAt: new Date() }))
      )
      await expect(
        enqueueTransfer({ kind: 'export', requestedById: f.users.owner.id, classId: f.classId })
      ).rejects.toMatchObject({ statusCode: 429, code: 'TRANSFER_DAILY_LIMIT' })

      await prisma.classTransfer.updateMany({
        where: { id: { in: five.map(r => r.id) } },
        data: { createdAt: new Date(Date.now() - 25 * HOUR) },
      })
      await expect(
        enqueueTransfer({ kind: 'export', requestedById: f.users.owner.id, classId: f.classId })
      ).resolves.toMatchObject({ status: 'queued' })
    })
  })

  describe('la limpieza diaria', () => {
    it('caduca los ZIP vencidos, abandona las subidas viejas, reintenta lo pendiente y barre lo suelto', async () => {
      const now = new Date()
      // ZIP vencido, con su aviso.
      const stale = await doneExport({ expiresAt: new Date(now.getTime() - 1000) })
      await prisma.notification.create({
        data: {
          userId: f.users.owner.id,
          type: 'class_export_ready',
          title: 't',
          message: 'm',
          metadata: { classId: f.classId, transferId: stale.id },
        },
      })
      // ZIP aún vigente (de otra clase, para que no se pisen).
      const fresh = await doneExport({ requestedById: f.users.other.id, classId: f.otherClassId })
      // Subida sin trozos nuevos desde hace un día y pico.
      const upload = await insert({ kind: 'import', classId: null, status: 'uploading' })
      await putTransferFile(upload.id, 'upload')
      await prisma.$executeRaw`UPDATE class_transfers SET updated_at = now() - interval '25 hours' WHERE id = ${upload.id}`
      // Fallida con un fichero que no se llegó a borrar.
      const leftoverUrl = await putCover()
      const leftover = await insert({
        kind: 'import',
        classId: null,
        status: 'failed',
        finishedAt: now,
        writtenKeys: [leftoverUrl],
      })
      // Fallida hace más de 30 días.
      const ancient = await insert({
        status: 'failed',
        createdAt: new Date(now.getTime() - 31 * 24 * HOUR),
        finishedAt: new Date(now.getTime() - 31 * 24 * HOUR),
      })
      // Ficheros sueltos: uno viejo sin tarea, uno recién creado sin tarea y el ZIP de una en marcha.
      const orphanOld = await putTransferFile(randomUUID(), 'export')
      const old = new Date(now.getTime() - 2 * HOUR)
      await utimes(orphanOld, old, old)
      const orphanNew = await putTransferFile(randomUUID(), 'export')
      const running = await insert({ status: 'running', startedAt: now })
      const runningZip = await putTransferFile(running.id, 'export')
      await utimes(runningZip, old, old)

      const result = await runTransferCleanup({ now })
      expect(result.expired).toBeGreaterThanOrEqual(1)

      expect(await prisma.classTransfer.findUniqueOrThrow({ where: { id: stale.id } })).toMatchObject({
        status: 'expired',
        fileKey: null,
      })
      expect(await exists(transferFilePath(stale.id, 'export'))).toBe(false)
      expect(await noticesOf(stale.id)).toHaveLength(0)

      expect((await prisma.classTransfer.findUniqueOrThrow({ where: { id: fresh.id } })).status).toBe(
        'done'
      )
      expect(await exists(transferFilePath(fresh.id, 'export'))).toBe(true)

      expect(await prisma.classTransfer.findUniqueOrThrow({ where: { id: upload.id } })).toMatchObject(
        { status: 'failed', error: 'UPLOAD_ABANDONED' }
      )
      expect(await exists(transferFilePath(upload.id, 'upload'))).toBe(false)

      expect(
        (await prisma.classTransfer.findUniqueOrThrow({ where: { id: leftover.id } })).writtenKeys
      ).toEqual([])
      expect(await exists(coverPath(leftoverUrl))).toBe(false)

      expect(await prisma.classTransfer.findUnique({ where: { id: ancient.id } })).toBeNull()

      expect(await exists(orphanOld)).toBe(false)
      expect(await exists(orphanNew)).toBe(true)
      expect(await exists(runningZip)).toBe(true)
    })
  })

  describe('el enlace firmado del ZIP', () => {
    const linkFor = async (transferId: string, actor: Actor = 'owner') => {
      const res = await send('POST', `/transfers/${transferId}/link`, actor)
      expect(res.statusCode).toBe(200)
      return res.json().url as string
    }

    it('quien lo pidió lo baja como adjunto, sin caché y con el nombre de la clase y la fecha', async () => {
      const row = await doneExport()
      const url = await linkFor(row.id)
      expect(url).toMatch(/^\/files\/link\?token=/)

      const res = await send('GET', url)
      expect(res.statusCode).toBe(200)
      expect(res.body).toBe('PK-zip')
      expect(res.headers['content-type']).toBe('application/zip')
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.headers['x-content-type-options']).toBe('nosniff')
      const cls = await prisma.class.findUniqueOrThrow({ where: { id: f.classId } })
      const name = exportFileName(cls.name, row.finishedAt!)
      expect(name).toMatch(/^itakai-Clase-[0-9a-f]{8}-\d{4}-\d{2}-\d{2}\.zip$/)
      expect(res.headers['content-disposition']).toBe(
        `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`
      )
    })

    it('un nombre de clase cortado a mitad de un emoji se baja igual', async () => {
      const cls = await ownClass(`${'a'.repeat(79)}😀 fin`)
      const row = await doneExport({ classId: cls.id })
      const res = await send('GET', await linkFor(row.id))
      expect(res.statusCode).toBe(200)
      expect(res.headers['content-disposition']).toMatch(
        new RegExp(`^attachment; filename="itakai-${'a'.repeat(79)}_-\\d{4}-\\d{2}-\\d{2}\\.zip"; filename\\*=UTF-8''`)
      )
    })

    it('nadie más: ni otra persona del profesorado, ni el alumnado, ni sin sesión', async () => {
      const row = await doneExport()
      expect((await send('POST', `/transfers/${row.id}/link`, 'other')).statusCode).toBe(404)
      expect((await send('POST', `/transfers/${row.id}/link`, 'student')).statusCode).toBe(404)
      expect((await send('POST', `/transfers/${row.id}/link`)).statusCode).toBe(401)
    })

    it('mientras siga teniendo acceso a la clase: sin él, ni enlace nuevo ni el ya emitido', async () => {
      await prisma.classTeacher.create({
        data: { classId: f.classId, userId: f.users.other.id, access: 'read', profile: 'practicas' },
      })
      try {
        const row = await doneExport({ requestedById: f.users.other.id })
        const url = await linkFor(row.id, 'other')
        expect((await send('GET', url)).statusCode).toBe(200)

        await prisma.classTeacher.deleteMany({
          where: { classId: f.classId, userId: f.users.other.id },
        })
        expect((await send('POST', `/transfers/${row.id}/link`, 'other')).statusCode).toBe(404)
        expect((await send('GET', url)).statusCode).toBe(404)
      } finally {
        await prisma.classTeacher.deleteMany({
          where: { classId: f.classId, userId: f.users.other.id },
        })
      }
    })

    it('caducada, sin terminar o fallida, no; y un enlace tocado, vencido o de otro fichero tampoco', async () => {
      const row = await doneExport()
      const url = await linkFor(row.id)

      await prisma.classTransfer.update({
        where: { id: row.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      })
      const gone = await send('POST', `/transfers/${row.id}/link`, 'owner')
      expect(gone.statusCode).toBe(410)
      expect(gone.json().code).toBe('TRANSFER_EXPIRED')
      expect((await send('GET', url)).statusCode).toBe(404)

      const queued = await insert({ requestedById: f.users.other.id, classId: f.otherClassId })
      const notReady = await send('POST', `/transfers/${queued.id}/link`, 'other')
      expect(notReady.statusCode).toBe(409)
      expect(notReady.json().code).toBe('TRANSFER_NOT_READY')

      const failed = await insert({ status: 'failed', error: 'INTERNAL_ERROR' })
      expect((await send('POST', `/transfers/${failed.id}/link`, 'owner')).json().code).toBe(
        'TRANSFER_FAILED'
      )

      const valid = await doneExport({ requestedById: f.users.other.id, classId: f.otherClassId })
      const validUrl = await linkFor(valid.id, 'other')
      const token = decodeURIComponent(validUrl.split('token=')[1]!)
      const [body, mac] = token.split('.')
      const tampered = `${body}x.${mac}`
      expect((await send('GET', `/files/link?token=${encodeURIComponent(tampered)}`)).statusCode).toBe(404)

      const wrongFile = signFileLink({
        k: 'transfer',
        i: valid.id,
        f: `transfers/${randomUUID()}.zip`,
        d: 'attachment',
      }).token
      expect((await send('GET', `/files/link?token=${encodeURIComponent(wrongFile)}`)).statusCode).toBe(404)

      const expiredLink = signFileLink(
        { k: 'transfer', i: valid.id, f: valid.fileKey!, d: 'attachment' },
        -1
      ).token
      expect(verifyTransferLink(expiredLink)).toBeNull()
      expect((await send('GET', `/files/link?token=${encodeURIComponent(expiredLink)}`)).statusCode).toBe(404)

      // Un enlace de exportación no vale como el de un documento, ni al revés.
      expect(verifyFileLink(token)).toBeNull()
      const asDocument = signFileLink({ k: 'document', i: valid.id, f: valid.fileKey!, d: 'attachment' }).token
      expect(verifyTransferLink(asDocument)).toBeNull()
      expect((await send('GET', `/files/link?token=${encodeURIComponent(asDocument)}`)).statusCode).toBe(404)
    })

    it('con la clase en la papelera: caducan sus copias, se borran sus ZIP y sus avisos, y no hay enlace', async () => {
      const cls = await prisma.$transaction(tx =>
        createClassWithOwner(
          tx,
          { name: 'Para la papelera', invitationCode: randomUUID().slice(0, 6).toUpperCase() },
          f.users.owner.id
        )
      )
      registerTransferHandler('export', writeExport)
      await insert({ classId: cls.id })
      const { transferId } = await processNextTransfer()
      const url = await linkFor(transferId!)
      expect(await noticesOf(transferId!)).toHaveLength(1)

      await trashClass({ id: f.users.owner.id, role: 'teacher' }, cls.id)

      expect(await prisma.classTransfer.findUniqueOrThrow({ where: { id: transferId! } })).toMatchObject({
        status: 'expired',
        fileKey: null,
      })
      expect(await exists(transferFilePath(transferId!, 'export'))).toBe(false)
      expect(await noticesOf(transferId!)).toHaveLength(0)
      expect((await send('POST', `/transfers/${transferId}/link`, 'owner')).statusCode).toBe(410)
      expect((await send('GET', url)).statusCode).toBe(404)
    })

    it('una exportación en marcha cuando la clase va a la papelera falla y su ZIP no se queda', async () => {
      const cls = await prisma.$transaction(tx =>
        createClassWithOwner(
          tx,
          { name: 'En marcha', invitationCode: randomUUID().slice(0, 6).toUpperCase() },
          f.users.owner.id
        )
      )
      const release = gate()
      const started = gate()
      registerTransferHandler('export', async ctx => {
        started.open()
        await release.wait
        await writeExport(ctx)
      })
      const task = await insert({ classId: cls.id })
      const run = processNextTransfer()
      await started.wait
      await trashClass({ id: f.users.owner.id, role: 'teacher' }, cls.id)
      release.open()
      await run

      expect(await prisma.classTransfer.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({
        status: 'failed',
        error: 'CLASS_TRASHED',
      })
      expect(await exists(transferFilePath(task.id, 'export'))).toBe(false)
      expect(await noticesOf(task.id)).toHaveLength(0)
    })
  })

  describe('las rutas de consulta', () => {
    it('una tarea por id, solo para quien la pidió y sin claves de ficheros', async () => {
      const row = await doneExport()
      const mine = await send('GET', `/transfers/${row.id}`, 'owner')
      expect(mine.statusCode).toBe(200)
      expect(mine.json().transfer).toMatchObject({
        id: row.id,
        kind: 'export',
        status: 'done',
        progress: 100,
        sizeBytes: 6,
        classId: f.classId,
      })
      expect(mine.body).not.toContain('transfers/')
      expect(mine.json().transfer).not.toHaveProperty('writtenKeys')

      expect((await send('GET', `/transfers/${row.id}`, 'other')).statusCode).toBe(404)
      expect((await send('GET', `/transfers/${randomUUID()}`, 'owner')).statusCode).toBe(404)
    })

    it('la última exportación de una clase de quien pregunta, con acceso a la clase', async () => {
      await doneExport({ createdAt: new Date(Date.now() - HOUR) })
      const latest = await insert({ status: 'running', startedAt: new Date() })

      const res = await send('GET', `/transfers/classes/${f.classId}/export`, 'owner')
      expect(res.statusCode).toBe(200)
      expect(res.json().transfer).toMatchObject({ id: latest.id, status: 'running' })

      // Sin acceso a la clase, 404; con acceso pero sin copias suyas, null.
      expect((await send('GET', `/transfers/classes/${f.classId}/export`, 'other')).statusCode).toBe(404)
      expect(
        (await send('GET', `/transfers/classes/${f.otherClassId}/export`, 'other')).json()
      ).toEqual({ transfer: null })
    })
  })

  describe('el borrado en cascada', () => {
    it('al purgar una clase sus tareas se quedan sin clase y sin fichero, y siguen contando en el cupo', async () => {
      const cls = await ownClass('Para purgar')
      await prisma.class.update({ where: { id: cls.id }, data: { deletedAt: new Date() } })
      const exported = await doneExport({ classId: cls.id })
      const imported = await insert({ kind: 'import', classId: cls.id, status: 'done' })
      const leftoverUrl = await putCover()
      const failed = await insert({
        classId: cls.id,
        status: 'failed',
        writtenKeys: [leftoverUrl],
      })
      const queued = await insert({ classId: cls.id })

      const outcome = await purgeTrashedClass(cls.id, { reason: 'owner', ownerId: f.users.owner.id })
      expect(outcome).not.toBeNull()
      const rows = await prisma.classTransfer.findMany({
        where: { id: { in: [exported.id, imported.id, failed.id, queued.id] } },
      })
      expect(Object.fromEntries(rows.map(r => [r.id, [r.status, r.classId, r.fileKey]]))).toEqual({
        [exported.id]: ['expired', null, null],
        [imported.id]: ['done', null, null],
        [failed.id]: ['failed', null, null],
        [queued.id]: ['failed', null, null],
      })
      expect(rows.find(r => r.id === queued.id)!.error).toBe('CLASS_DELETED')
      expect(rows.find(r => r.id === failed.id)!.writtenKeys).toEqual([])
      expect(await exists(transferFilePath(exported.id, 'export'))).toBe(false)
      expect(await exists(coverPath(leftoverUrl))).toBe(false)

      // La limpieza no las olvida en su día: con una más son cinco, y la sexta no entra.
      await runTransferCleanup({ now: new Date() })
      expect(await prisma.classTransfer.count({ where: { id: { in: rows.map(r => r.id) } } })).toBe(4)
      await insert({ status: 'failed', finishedAt: new Date() })
      await expect(
        enqueueTransfer({ kind: 'export', requestedById: f.users.owner.id, classId: f.classId })
      ).rejects.toMatchObject({ code: 'TRANSFER_DAILY_LIMIT' })
    })

    it('al borrar una cuenta se van sus tareas y sus ficheros', async () => {
      const leaver = await prisma.user.create({
        data: {
          email: `leaver.${randomUUID().slice(0, 8)}@test.invalid`,
          passwordHash: 'x',
          name: 'Se va',
          role: 'teacher',
          isOnboarded: true,
        },
      })
      const exported = await doneExport({ requestedById: leaver.id })
      const uploading = await insert({
        kind: 'import',
        classId: null,
        status: 'uploading',
        requestedById: leaver.id,
      })
      await putTransferFile(uploading.id, 'upload')
      const leftoverUrl = await putCover()
      await insert({
        kind: 'import',
        classId: null,
        status: 'failed',
        requestedById: leaver.id,
        writtenKeys: [leftoverUrl],
      })

      await deleteUserAccount(leaver.id, { actorId: leaver.id, bySelf: true })
      expect(await prisma.classTransfer.count({ where: { requestedById: leaver.id } })).toBe(0)
      expect(await exists(transferFilePath(exported.id, 'export'))).toBe(false)
      expect(await exists(transferFilePath(uploading.id, 'upload'))).toBe(false)
      expect(await exists(coverPath(leftoverUrl))).toBe(false)
    })
  })
  describe('exportar de verdad, por la ruta', () => {
    const actual = vi.importActual<typeof import('../../src/modules/storage/storage.service.js')>(
      '../../src/modules/storage/storage.service.js'
    )

    afterEach(async () => {
      vi.mocked(readStoredFile).mockImplementation((await actual).readStoredFile)
    })

    /** Una clase nueva del propietario, con una misión y una portada de verdad. */
    async function classToExport(name: string, data: Partial<Prisma.ClassUncheckedCreateInput> = {}) {
      const cover = await putCover()
      const cls = await prisma.$transaction(tx =>
        createClassWithOwner(
          tx,
          { name, invitationCode: randomUUID().slice(0, 6).toUpperCase(), backgroundImage: cover, ...data },
          f.users.owner.id
        )
      )
      const mission = await prisma.mission.create({ data: { classId: cls.id, title: 'Primera misión' } })
      await prisma.missionEnigma.create({ data: { missionId: mission.id, title: 'Un acertijo' } })
      return { id: cls.id, cover }
    }

    /** Baja el ZIP de una exportación hecha con su enlace y lo lee. */
    async function download(transferId: string, actor: Actor = 'owner') {
      const link = await send('POST', `/transfers/${transferId}/link`, actor)
      expect(link.statusCode).toBe(200)
      const res = await send('GET', link.json().url)
      expect(res.statusCode).toBe(200)
      const path = join(tmpdir(), `${randomUUID()}.zip`)
      await writeFile(path, res.rawPayload)
      written.add(path)
      const entries = await readZip(path)
      return { entries, parsed: parseExport(jsonEntries(entries), { isPlatformUrl: () => false }) }
    }

    it('una clase archivada: la ruta encola (202), el ejecutor la hace, queda en el historial y el ZIP se baja y se lee', async () => {
      registerClassExportHandler()
      const cls = await classToExport('Fin de curso', { archived: true })

      const res = await send('POST', `/teacher/classes/${cls.id}/export`, 'owner')
      expect(res.statusCode).toBe(202)
      const { transfer } = res.json()
      expect(transfer).toMatchObject({ kind: 'export', status: 'queued', classId: cls.id })
      await transferRunnerIdle()

      const row = await prisma.classTransfer.findUniqueOrThrow({ where: { id: transfer.id } })
      expect(row).toMatchObject({ status: 'done', progress: 100, error: null })
      expect(row.report).toMatchObject({ formatVersion: '1.0', counts: { missions: 1, enigmas: 1, files: 1 } })
      const [notice] = await noticesOf(transfer.id)
      expect(notice!.actionUrl).toBe(`/profesor/clases/${cls.id}/ajustes?seccion=gestion`)

      const { entries, parsed } = await download(transfer.id)
      expect(Number(row.sizeBytes)).toBeGreaterThan(0)
      expect(parsed.manifest.exportId).toBe((row.report as { exportId: string }).exportId)
      expect(parsed.snapshot.class.name).toBe('Fin de curso')
      expect(parsed.snapshot.missions.map(m => m.title)).toEqual(['Primera misión'])
      expect(entries.filter(e => e.name.startsWith('files/'))).toHaveLength(1)

      const log = await prisma.classActionLog.findFirst({ where: { classId: cls.id, action: 'class.exported' } })
      expect(log).toMatchObject({ actorId: f.users.owner.id, metadata: { exportId: parsed.manifest.exportId } })
    })

    it('en la papelera, solo quien tiene la propiedad: encarga la copia y la baja; las de antes siguen caducadas', async () => {
      registerClassExportHandler()
      const cls = await classToExport('A la papelera')
      // Otra persona con administración: fuera de la papelera, también exporta.
      await prisma.classTeacher.create({
        data: { classId: cls.id, userId: f.users.other.id, access: 'admin', profile: 'titular' },
      })
      const before = (await send('POST', `/teacher/classes/${cls.id}/export`, 'other')).json().transfer
      await transferRunnerIdle()
      expect((await prisma.classTransfer.findUniqueOrThrow({ where: { id: before.id } })).status).toBe('done')

      await trashClass({ id: f.users.owner.id, role: 'teacher' }, cls.id)
      expect((await prisma.classTransfer.findUniqueOrThrow({ where: { id: before.id } })).status).toBe('expired')

      // Quien no tiene la propiedad ya no la ve: ni encarga, ni consulta, ni baja.
      expect((await send('POST', `/teacher/classes/${cls.id}/export`, 'other')).statusCode).toBe(404)
      expect((await send('GET', `/transfers/classes/${cls.id}/export`, 'other')).statusCode).toBe(404)
      expect((await send('POST', `/transfers/${before.id}/link`, 'other')).statusCode).toBe(404)

      // Quien la tiene, sí: «Descargar copia» desde la papelera.
      const res = await send('POST', `/teacher/classes/${cls.id}/export`, 'owner')
      expect(res.statusCode).toBe(202)
      const { transfer } = res.json()
      await transferRunnerIdle()
      const latest = await send('GET', `/transfers/classes/${cls.id}/export`, 'owner')
      expect(latest.json().transfer).toMatchObject({ id: transfer.id, status: 'done' })
      const [notice] = await noticesOf(transfer.id)
      expect(notice!.actionUrl).toBe('/profesor/clases/papelera')
      const { parsed } = await download(transfer.id)
      expect(parsed.snapshot.class.name).toBe('A la papelera')

      // Una copia pedida antes de enviarla, aunque siguiera hecha, no se baja.
      await prisma.classTransfer.update({
        where: { id: before.id },
        data: {
          status: 'done',
          requestedById: f.users.owner.id,
          fileKey: `transfers/${before.id}.zip`,
          expiresAt: new Date(Date.now() + HOUR),
        },
      })
      expect((await send('POST', `/transfers/${before.id}/link`, 'owner')).statusCode).toBe(410)
    })

    it('el profesorado sin acceso y el alumnado no encargan copias', async () => {
      expect((await send('POST', `/teacher/classes/${f.classId}/export`, 'other')).statusCode).toBe(404)
      expect((await send('POST', `/teacher/classes/${f.classId}/export`, 'student')).statusCode).toBe(403)
      expect((await send('POST', `/teacher/classes/${f.classId}/export`)).statusCode).toBe(401)
      expect(await prisma.classTransfer.count({ where: { classId: f.classId } })).toBe(0)
    })

    it('al pasarse de tiempo, la exportación de verdad para a mitad de un fichero y no deja ZIP ni historial', async () => {
      registerClassExportHandler()
      const cls = await classToExport('Se pasa de tiempo')
      const real = (await actual).readStoredFile
      let hanging: Readable | null = null
      vi.mocked(readStoredFile).mockImplementation(async (stored, folders) => {
        if (`/uploads/${stored.key}` !== cls.cover) return real(stored, folders)
        // Llega la mitad y el almacenamiento se queda callado.
        hanging = new Readable({ read() {} })
        hanging.push(Buffer.from('png'))
        return { stream: hanging, length: 100, contentType: null }
      })
      const task = await insert({ classId: cls.id })

      await processNextTransfer({ timeoutMs: 200 })
      expect(await prisma.classTransfer.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({
        status: 'failed',
        error: 'TIMEOUT',
      })
      await vi.waitFor(() => expect(hanging?.destroyed).toBe(true))
      expect(await exists(transferFilePath(task.id, 'export'))).toBe(false)
      expect(await prisma.classActionLog.count({ where: { classId: cls.id, action: 'class.exported' } })).toBe(0)
      expect(await noticesOf(task.id)).toHaveLength(0)
    })
  })
})

describe('cabecera con el nombre del fichero', () => {
  it('un nombre que en ASCII se queda en nada es «archivo», y medio emoji no la rompe', () => {
    expect(contentDisposition('attachment', '\u0301\u0302')).toBe(
      `attachment; filename="archivo"; filename*=UTF-8''${encodeURIComponent('\u0301\u0302')}`
    )
    expect(contentDisposition('attachment', 'nota\uD83D.txt')).toBe(
      `attachment; filename="nota_.txt"; filename*=UTF-8''${encodeURIComponent('nota\uFFFD.txt')}`
    )
  })
})

describe('nombre del ZIP de una exportación', () => {
  it('lleva el nombre de la clase sin lo que no vale en un fichero y la fecha de Madrid', () => {
    // 23:30 en UTC del 20 de noviembre ya es 21 en Madrid.
    const at = new Date('2026-11-20T23:30:00Z')
    expect(exportFileName('Matemáticas 2º ESO', at)).toBe('itakai-Matemáticas-2º-ESO-2026-11-21.zip')
    expect(exportFileName('  a/b\\c:"d"  ', at)).toBe('itakai-a-b-c-d-2026-11-21.zip')
    expect(exportFileName('...', at)).toBe('itakai-clase-2026-11-21.zip')
    expect(exportFileName('x'.repeat(200), at)).toBe(`itakai-${'x'.repeat(80)}-2026-11-21.zip`)
  })
})
