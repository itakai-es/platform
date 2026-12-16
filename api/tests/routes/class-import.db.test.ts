import { it, expect, vi, beforeAll, afterAll, beforeEach, describe } from 'vitest'
import { describeWithDatabase } from '../helpers/test-db.js'
import { randomUUID } from 'node:crypto'
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { FastifyInstance } from 'fastify'

/**
 * Importar una clase desde un archivo (bloque 7, entrega 6), por sus rutas y
 * con el ejecutor de tareas de verdad:
 *  - subir por trozos, analizar, empezar, cancelar y el informe de la clase,
 *    con el contrato de la pantalla;
 *  - permisos: la tarea de otra persona no existe, el alumnado no entra, y los
 *    topes por persona;
 *  - la ida y vuelta de verdad: una clase sembrada con todo se exporta con el
 *    exportador, se sube por trozos y se importa en los dos modos, y la clase
 *    creada es la misma;
 *  - una importación que falla a mitad no deja clase, ni ficheros, ni subida.
 *
 * Encola tareas y pone a trabajar el ejecutor, que coge cualquier tarea de la
 * base: va en el grupo de pruebas que corre de uno en uno (vitest.config.ts).
 * Necesita TEST_DATABASE_URL y escribe ficheros de verdad en `uploads/`, que
 * borra al acabar.
 */

vi.mock('../../src/utils/email.js', () => ({
  sendEmail: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  sendPasswordChangedEmail: vi.fn(),
  sendNotificationEmail: vi.fn(),
}))

// La creación de la clase y el guardado de ficheros, los de verdad, pero espiados.
vi.mock('../../src/modules/portability/snapshot.js', async importOriginal => {
  const original = await importOriginal<typeof import('../../src/modules/portability/snapshot.js')>()
  return { ...original, createClassFromSnapshot: vi.fn(original.createClassFromSnapshot) }
})
vi.mock('../../src/modules/storage/storage.service.js', async importOriginal => {
  const original = await importOriginal<typeof import('../../src/modules/storage/storage.service.js')>()
  return { ...original, saveUpload: vi.fn(original.saveUpload) }
})

// El análisis, el de verdad, pero espiado: para dejarlo a medias o hacerlo fallar.
vi.mock('../../src/modules/portability/class-import.js', async importOriginal => {
  const original = await importOriginal<typeof import('../../src/modules/portability/class-import.js')>()
  return { ...original, analyzeImport: vi.fn(original.analyzeImport) }
})

import { buildApp, createClassFixture, prisma, type Actor, type ClassFixture } from '../helpers/class-fixture.js'
import { archiveOf, sha256 } from '../helpers/zip-builder.js'
import { classImportRoutes } from '../../src/modules/transfers/class-import.routes.js'
import { analyzeImport, registerClassImportHandler } from '../../src/modules/portability/class-import.js'
import { runTransferCleanup } from '../../src/modules/transfers/transfers.jobs.js'
import { Readable } from 'node:stream'
import { exportClassTask } from '../../src/modules/portability/class-export.js'
import {
  createClassFromSnapshot,
  readClassSnapshot,
  snapshotTransaction,
} from '../../src/modules/portability/snapshot.js'
import { UPLOADS_ROOT, saveUpload } from '../../src/modules/storage/storage.service.js'
import { transferFilePath } from '../../src/modules/storage/transfer-files.js'
import { transferRunnerIdle } from '../../src/modules/transfers/transfer-runner.js'
import { createClassWithOwner } from '../../src/utils/class-owner.js'
import { resolveClassSettings } from '../../src/utils/class-settings.js'
import { REVIEW_CODES } from '../../src/modules/portability/report.js'
import type { TransferContext } from '../../src/modules/transfers/transfer-handlers.js'
import type { ClassSnapshot, FileRef } from '../../src/modules/portability/snapshot.js'
import { snapshot as formatSnapshot } from '../portability/format-fixture.js'

const actualSnapshot = await vi.importActual<typeof import('../../src/modules/portability/snapshot.js')>(
  '../../src/modules/portability/snapshot.js'
)

/** Trozos pequeños en las pruebas, para que un ZIP de unos KB vaya en varios. */
const CHUNK = 4096

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false
  )

const fixture = (name: string) => readFile(new URL(`../fixtures/myclassgame/${name}`, import.meta.url))

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from(Array.from({ length: 6000 }, (_, i) => (i * 7919) % 251)),
])
const PDF = Buffer.from(`%PDF-1.4\n${'Apuntes de la misión. '.repeat(2000)}\n%%EOF\n`)
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>')
const LINK = 'https://example.invalid/lectura'
const HELP_COVER = '/app/ayuda/portada-mapa.svg'
const SYSTEM_BADGE = '/badges/estrella.svg'
const DEADLINE = new Date('2031-05-20T10:00:00.000Z')
const UPLOADED = new Date('2026-09-15T08:30:00.000Z')

/** Un ZIP pequeño del formato, para lo que no necesita una clase de verdad. */
function smallZip(edit?: (json: Record<string, string>) => Record<string, string>) {
  const snap = formatSnapshot()
  snap.class.subject = null
  snap.class.educationLevel = null
  return archiveOf(snap, {
    files: new Map([
      ['f1', { data: PNG, ext: 'png', mimeType: 'image/png' }],
      ['f2', { data: PDF, ext: 'pdf', mimeType: 'application/pdf', originalName: 'apuntes.pdf' }],
      ['f3', { data: SVG, ext: 'svg', mimeType: 'image/svg+xml' }],
    ]),
    info: new Map([
      ['f4', { kind: 'link', url: LINK }],
      ['f5', { kind: 'static', path: '/app/ayuda/portada.svg' }],
    ]),
    edit,
  })
}

describeWithDatabase('importar una clase desde un archivo, por sus rutas', () => {
  let app: FastifyInstance
  let f: ClassFixture
  let adminId: string
  const written = new Set<string>()

  const auth = (actor: Actor | 'admin') => ({
    authorization: `Bearer ${actor === 'admin' ? app.jwt.sign({ id: adminId, role: 'admin' }) : f.token(actor)}`,
  })
  const send = (method: 'GET' | 'POST' | 'DELETE', url: string, actor: Actor | 'admin' = 'owner', payload?: unknown) =>
    app.inject({ method, url, headers: auth(actor), ...(payload === undefined ? {} : { payload: payload as object }) })
  const putChunk = (id: string, index: number | string, body: Buffer, actor: Actor = 'owner', type = 'application/octet-stream') =>
    app.inject({
      method: 'PUT',
      url: `/teacher/imports/${id}/chunks/${index}`,
      headers: { ...auth(actor), 'content-type': type },
      payload: body,
    })

  /** Abre una subida y manda sus trozos (del último al primero, para ver que da igual el orden). */
  async function upload(content: Buffer, actor: Actor = 'owner') {
    const res = await send('POST', '/teacher/imports', actor, { fileName: 'copia.zip', size: content.length })
    expect(res.statusCode).toBe(201)
    const { id, chunkSize, totalChunks } = res.json()
    expect(chunkSize).toBe(CHUNK)
    expect(totalChunks).toBe(Math.ceil(content.length / CHUNK))
    for (let i = totalChunks - 1; i >= 0; i--) {
      const put = await putChunk(id, i, content.subarray(i * CHUNK, (i + 1) * CHUNK), actor)
      expect(put.statusCode).toBe(204)
    }
    return id as string
  }

  /** Sube, analiza, empieza y espera a que el ejecutor acabe. Devuelve cómo ha quedado. */
  async function importFile(content: Buffer, mode: 'new' | 'restore' = 'new') {
    const id = await upload(content)
    const analyzed = await send('POST', `/teacher/imports/${id}/analyze`)
    expect(analyzed.statusCode).toBe(200)
    const started = await send('POST', `/teacher/imports/${id}/start`, 'owner', { mode })
    expect(started.statusCode).toBe(202)
    expect(started.json()).toEqual({ id, status: 'queued' })
    await transferRunnerIdle()
    const state = await send('GET', `/teacher/imports/${id}`)
    return { id, analysis: analyzed.json(), state: state.json() }
  }

  const mine = () => ({ requestedById: { in: [f.users.owner.id, f.users.other.id, adminId] } })

  beforeAll(async () => {
    app = await buildApp(async instance => {
      await instance.register(classImportRoutes, { prefix: '/teacher', chunkSize: CHUNK })
    })
    f = await createClassFixture(app)
    adminId = (
      await prisma.user.create({
        data: { email: `admin.${randomUUID().slice(0, 8)}@test.invalid`, passwordHash: 'x', name: 'Admin', role: 'admin', isOnboarded: true },
      })
    ).id
    registerClassImportHandler()
  })

  beforeEach(async () => {
    // Cada prueba, con el cupo del día entero.
    const rows = await prisma.classTransfer.findMany({ where: mine(), select: { id: true } })
    for (const row of rows) await rm(transferFilePath(row.id, 'upload'), { force: true })
    await prisma.classTransfer.deleteMany({ where: mine() })
    vi.mocked(saveUpload).mockClear()
  })

  afterAll(async () => {
    await transferRunnerIdle()
    const rows = await prisma.classTransfer.findMany({ where: mine(), select: { id: true } })
    for (const row of rows) await rm(transferFilePath(row.id, 'upload'), { force: true })
    await prisma.classTransfer.deleteMany({ where: mine() })
    await prisma.class.deleteMany({ where: { teacherId: adminId } })
    await prisma.user.deleteMany({ where: { id: adminId } })
    await f?.cleanup()
    await app?.close()
    for (const path of written) await rm(path, { force: true })
  })

  /** Apunta para borrar al acabar los ficheros que haya escrito el importador. */
  const trackWritten = () => {
    for (const result of vi.mocked(saveUpload).mock.results) {
      if (result.type === 'return') {
        void (result.value as Promise<string>).then(url => written.add(join(UPLOADS_ROOT, url.replace(/^\/uploads\//, ''))))
      }
    }
  }

  describe('quién puede', () => {
    it('sin sesión, 401; el alumnado y la administración, 403', async () => {
      const anonymous = await app.inject({ method: 'POST', url: '/teacher/imports', payload: { fileName: 'a.zip', size: 10 } })
      expect(anonymous.statusCode).toBe(401)
      expect((await send('POST', '/teacher/imports', 'student', { fileName: 'a.zip', size: 10 })).statusCode).toBe(403)
      expect((await send('GET', `/teacher/classes/${f.classId}/import-report`, 'student')).statusCode).toBe(403)
      expect((await send('POST', '/teacher/imports', 'admin', { fileName: 'a.zip', size: 10 })).statusCode).toBe(403)
    })

    it('la tarea de otra persona responde como si no existiera', async () => {
      const id = await upload(smallZip())
      for (const [method, url, payload] of [
        ['GET', `/teacher/imports/${id}`],
        ['POST', `/teacher/imports/${id}/analyze`],
        ['POST', `/teacher/imports/${id}/start`, { mode: 'new' }],
        ['POST', `/teacher/imports/${id}/dismiss`],
        ['DELETE', `/teacher/imports/${id}`],
      ] as const) {
        const res = await send(method, url, 'other', payload)
        expect(res.statusCode, `${method} ${url}`).toBe(404)
      }
      expect((await putChunk(id, 0, Buffer.alloc(CHUNK), 'other')).statusCode).toBe(404)
      // Y sigue como estaba.
      expect((await send('GET', `/teacher/imports/${id}`)).json()).toMatchObject({ status: 'uploading' })
    })
  })

  describe('topes', () => {
    it('más de 2 GB, 413 sin crear nada; un tamaño que no es un tamaño, 400', async () => {
      const big = await send('POST', '/teacher/imports', 'owner', { fileName: 'enorme.zip', size: 2 * 1024 ** 3 + 1 })
      expect(big.statusCode).toBe(413)
      expect(big.json()).toMatchObject({ code: 'IMPORT_TOO_LARGE' })
      for (const size of [0, -1, 1.5, '10']) {
        expect((await send('POST', '/teacher/imports', 'owner', { fileName: 'a.zip', size })).statusCode).toBe(400)
      }
      expect(await prisma.classTransfer.count({ where: mine() })).toBe(0)
    })

    it('una subida nueva cancela y borra la que estaba a medias', async () => {
      const first = await upload(smallZip())
      expect(await exists(transferFilePath(first, 'upload'))).toBe(true)
      const second = await send('POST', '/teacher/imports', 'owner', { fileName: 'otra.zip', size: 10 })
      expect(second.statusCode).toBe(201)
      expect(await exists(transferFilePath(first, 'upload'))).toBe(false)
      expect((await send('GET', `/teacher/imports/${first}`)).json()).toMatchObject({
        status: 'failed',
        error: { code: 'CANCELLED' },
      })
    })

    it('con otra copia o importación en marcha, 409; pasadas cinco hoy, 429', async () => {
      const running = await prisma.classTransfer.create({
        data: { kind: 'export', requestedById: f.users.owner.id, classId: f.classId, status: 'running', startedAt: new Date() },
      })
      const busy = await send('POST', '/teacher/imports', 'owner', { fileName: 'a.zip', size: 10 })
      expect(busy.statusCode).toBe(409)
      expect(busy.json()).toMatchObject({ code: 'TRANSFER_IN_PROGRESS' })
      await prisma.classTransfer.delete({ where: { id: running.id } })

      for (let i = 0; i < 4; i++) {
        expect((await send('POST', '/teacher/imports', 'owner', { fileName: 'a.zip', size: 10 })).statusCode).toBe(201)
      }
      // La quinta del día, sí; la sexta, no (las canceladas también cuentan).
      expect((await send('POST', '/teacher/imports', 'owner', { fileName: 'a.zip', size: 10 })).statusCode).toBe(201)
      const sixth = await send('POST', '/teacher/imports', 'owner', { fileName: 'a.zip', size: 10 })
      expect(sixth.statusCode).toBe(429)
      expect(sixth.json()).toMatchObject({ code: 'TRANSFER_DAILY_LIMIT' })
    })
  })

  describe('la revisión de seguridad', () => {
    /** Una puerta que el análisis espera y la prueba abre. */
    function gate() {
      let open!: () => void
      const wait = new Promise<void>(resolve => {
        open = resolve
      })
      return { wait, open }
    }

    it('un trozo sin sesión da 401 sin leer el cuerpo', async () => {
      const id = await upload(smallZip())
      let reads = 0
      // Un cuerpo que nunca acaba: si se leyera, la petición no terminaría.
      const body = new Readable({
        read() {
          reads++
        },
      })
      const res = await app.inject({
        method: 'PUT',
        url: `/teacher/imports/${id}/chunks/0`,
        headers: { 'content-type': 'application/octet-stream' },
        payload: body,
      })
      expect(res.statusCode).toBe(401)
      expect(reads).toBeLessThanOrEqual(1)
      body.destroy()
      const student = await app.inject({
        method: 'PUT',
        url: `/teacher/imports/${id}/chunks/0`,
        headers: { ...auth('student'), 'content-type': 'application/octet-stream' },
        payload: new Readable({ read() {} }),
      })
      expect(student.statusCode).toBe(403)
    })

    it('mientras se analiza, ni otro análisis ni un trozo: el archivo no cambia a medias', async () => {
      const content = smallZip()
      const id = await upload(content)
      const door = gate()
      vi.mocked(analyzeImport).mockImplementationOnce(async (...args) => {
        await door.wait
        return (await vi.importActual<typeof import('../../src/modules/portability/class-import.js')>(
          '../../src/modules/portability/class-import.js'
        )).analyzeImport(...args)
      })
      const first = send('POST', `/teacher/imports/${id}/analyze`)
      // Hasta que la primera tiene la marca puesta.
      for (let i = 0; i < 50 && vi.mocked(analyzeImport).mock.calls.length === 0; i++) await new Promise(r => setTimeout(r, 20))
      const second = await send('POST', `/teacher/imports/${id}/analyze`)
      expect(second.statusCode).toBe(409)
      expect(second.json()).toMatchObject({ code: 'IMPORT_ANALYSIS_IN_PROGRESS' })
      const chunk = await putChunk(id, 0, content.subarray(0, CHUNK))
      expect(chunk.statusCode).toBe(409)
      expect(chunk.json()).toMatchObject({ code: 'IMPORT_NOT_UPLOADING' })
      door.open()
      expect((await first).statusCode).toBe(200)
      const row = await prisma.classTransfer.findUniqueOrThrow({ where: { id } })
      expect(row.options).not.toHaveProperty('analyzing')
      expect(row.options).toHaveProperty('analyzedAt')
    })

    it('si el proceso se murió a mitad del análisis, el intento siguiente falla con su código y no lo repite', async () => {
      const id = await upload(smallZip())
      const row = await prisma.classTransfer.findUniqueOrThrow({ where: { id } })
      await prisma.classTransfer.update({
        where: { id },
        data: {
          options: { ...(row.options as object), analyzing: { at: new Date().toISOString(), by: 'un-proceso-que-ya-no-esta' } },
        },
      })
      vi.mocked(analyzeImport).mockClear()
      const res = await send('POST', `/teacher/imports/${id}/analyze`)
      expect(res.statusCode).toBe(409)
      expect(res.json()).toMatchObject({ code: 'IMPORT_ANALYSIS_INTERRUPTED' })
      expect(analyzeImport).not.toHaveBeenCalled()
      expect((await send('GET', `/teacher/imports/${id}`)).json()).toMatchObject({
        status: 'failed',
        error: { code: 'IMPORT_ANALYSIS_INTERRUPTED' },
      })
      expect(await exists(transferFilePath(id, 'upload'))).toBe(false)
    })

    it('un fallo inesperado al analizar también cierra la tarea y borra lo subido', async () => {
      const id = await upload(smallZip())
      vi.mocked(analyzeImport).mockRejectedValueOnce(new Error('se ha roto algo nuestro'))
      const res = await send('POST', `/teacher/imports/${id}/analyze`)
      expect(res.statusCode).toBe(500)
      expect((await send('GET', `/teacher/imports/${id}`)).json()).toMatchObject({
        status: 'failed',
        error: { code: 'IMPORT_ANALYSIS_FAILED' },
      })
      expect(await exists(transferFilePath(id, 'upload'))).toBe(false)
    })

    it('repetir un trozo ya recibido no cuenta como avance; uno nuevo, sí', async () => {
      const content = Buffer.from(Array.from({ length: CHUNK * 2 }, (_, i) => i % 256))
      const { id } = (await send('POST', '/teacher/imports', 'owner', { fileName: 'a.zip', size: content.length })).json()
      expect((await putChunk(id, 0, content.subarray(0, CHUNK))).statusCode).toBe(204)
      const old = new Date(Date.now() - 3 * 60 * 60 * 1000)
      await prisma.$executeRaw`UPDATE class_transfers SET updated_at = ${old}::timestamp WHERE id = ${id}`
      const before = (await prisma.classTransfer.findUniqueOrThrow({ where: { id } })).updatedAt
      expect((await putChunk(id, 0, content.subarray(0, CHUNK))).statusCode).toBe(204)
      expect((await prisma.classTransfer.findUniqueOrThrow({ where: { id } })).updatedAt).toEqual(before)
      expect((await putChunk(id, 1, content.subarray(CHUNK))).statusCode).toBe(204)
      expect((await prisma.classTransfer.findUniqueOrThrow({ where: { id } })).updatedAt.getTime()).toBeGreaterThan(
        before.getTime()
      )
    })

    it('la limpieza acaba con las subidas de más de un día y con lo analizado y sin empezar de más de dos horas', async () => {
      const now = new Date()
      const at = (hours: number) => new Date(now.getTime() - hours * 60 * 60 * 1000)
      const make = async (createdHours: number, updatedHours: number, analyzed: boolean) => {
        const row = await prisma.classTransfer.create({
          data: {
            kind: 'import',
            requestedById: f.users.owner.id,
            status: 'uploading',
            uploadSize: BigInt(10),
            createdAt: at(createdHours),
            options: analyzed ? { fileName: 'a.zip', analysis: { source: 'myclassgame' } } : { fileName: 'a.zip' },
          },
        })
        await prisma.$executeRaw`UPDATE class_transfers SET updated_at = ${at(updatedHours)}::timestamp WHERE id = ${row.id}`
        return row.id
      }
      const oldButActive = await make(25, 0, false)
      const analyzedLongAgo = await make(3, 3, true)
      const analyzedRecently = await make(1, 1, true)
      const fresh = await make(1, 0, false)

      await runTransferCleanup({ now })
      const status = async (id: string) => {
        const row = await prisma.classTransfer.findUniqueOrThrow({ where: { id } })
        return [row.status, row.error]
      }
      expect(await status(oldButActive)).toEqual(['failed', 'UPLOAD_ABANDONED'])
      expect(await status(analyzedLongAgo)).toEqual(['failed', 'IMPORT_EXPIRED'])
      expect(await status(analyzedRecently)).toEqual(['uploading', null])
      expect(await status(fresh)).toEqual(['uploading', null])
    })
  })

  describe('los trozos', () => {
    it('cada trozo mide lo que tiene que medir y va en su sitio; repetirlo no cambia nada', async () => {
      const content = Buffer.from(Array.from({ length: CHUNK * 2 + 100 }, (_, i) => i % 256))
      const res = await send('POST', '/teacher/imports', 'owner', { fileName: 'a.zip', size: content.length })
      const { id, totalChunks } = res.json()
      expect(totalChunks).toBe(3)

      const bad = [
        await putChunk(id, 0, Buffer.alloc(CHUNK - 1)),
        await putChunk(id, 2, Buffer.alloc(101)),
        await putChunk(id, 3, Buffer.alloc(100)),
        await putChunk(id, '01', Buffer.alloc(CHUNK)),
        await putChunk(id, -1, Buffer.alloc(CHUNK)),
        await putChunk(id, 0, Buffer.alloc(CHUNK * 3)),
      ]
      for (const r of bad) {
        expect(r.statusCode).toBe(400)
        expect(r.json()).toMatchObject({ code: 'IMPORT_CHUNK_INVALID' })
      }
      expect((await putChunk(id, 0, Buffer.alloc(CHUNK), 'owner', 'application/json')).statusCode).toBeGreaterThanOrEqual(400)

      expect((await putChunk(id, 2, content.subarray(CHUNK * 2))).statusCode).toBe(204)
      expect((await putChunk(id, 0, content.subarray(0, CHUNK))).statusCode).toBe(204)
      expect((await putChunk(id, 0, content.subarray(0, CHUNK))).statusCode).toBe(204)
      let state = (await send('GET', `/teacher/imports/${id}`)).json()
      expect(state).toEqual({ id, status: 'uploading', received: [0, 2], totalChunks: 3, progress: 0 })

      const early = await send('POST', `/teacher/imports/${id}/analyze`)
      expect(early.statusCode).toBe(409)
      expect(early.json()).toMatchObject({ code: 'IMPORT_UPLOAD_INCOMPLETE' })

      expect((await putChunk(id, 1, content.subarray(CHUNK, CHUNK * 2))).statusCode).toBe(204)
      state = (await send('GET', `/teacher/imports/${id}`)).json()
      expect(state.received).toEqual([0, 1, 2])
      expect(await readFile(transferFilePath(id, 'upload'))).toEqual(content)
    })

    it('analizado el archivo, ya no admite trozos', async () => {
      const content = smallZip()
      const id = await upload(content)
      expect((await send('POST', `/teacher/imports/${id}/analyze`)).statusCode).toBe(200)
      const late = await putChunk(id, 0, content.subarray(0, CHUNK))
      expect(late.statusCode).toBe(409)
      expect(late.json()).toMatchObject({ code: 'IMPORT_NOT_UPLOADING' })
    })
  })

  describe('analizar, empezar y cancelar', () => {
    it('el análisis se guarda y no se repite; la tarea sigue en subida hasta que se empieza', async () => {
      const id = await upload(smallZip())
      const first = await send('POST', `/teacher/imports/${id}/analyze`)
      expect(first.statusCode).toBe(200)
      const analysis = first.json()
      expect(analysis).toMatchObject({
        source: 'itakai',
        formatVersion: '1.0',
        appVersion: '0.9.0',
        modes: ['new', 'restore'],
        preview: {
          template: { name: 'Clase de prueba', narrative: 'Una historia', backgroundImage: null },
          features: expect.objectContaining({ shop: true, mana: false }),
          counts: { missions: 3, enigmas: 4, hints: 3, documents: 2, badges: 1, shopItems: 2, behaviors: 1, files: 3 },
        },
      })
      expect(analysis.preview.template.missions[0]).toEqual(
        expect.objectContaining({ title: 'Primera', rarity: 'epica', enigmasCount: 2, xpReward: expect.any(Number) })
      )
      expect(Array.isArray(analysis.report)).toBe(true)

      // Sin volver a leer el archivo: ya ni hace falta que esté.
      await rm(transferFilePath(id, 'upload'))
      const again = await send('POST', `/teacher/imports/${id}/analyze`)
      expect(again.json()).toEqual(analysis)
      expect((await send('GET', `/teacher/imports/${id}`)).json()).toMatchObject({ status: 'uploading', analysis })
    })

    it('un texto del archivo con medio emoji suelto no impide guardar el análisis', async () => {
      const id = await upload(smallZip(json => ({
        ...json,
        'data/missions.json': json['data/missions.json']!.replace('"Primera"', '"Primera \\ud83d"'),
      })))
      const res = await send('POST', `/teacher/imports/${id}/analyze`)
      expect(res.statusCode).toBe(200)
      // El lector lo quita: lo que se ve es lo que se creará.
      expect(res.json().preview.template.missions[0].title).toBe('Primera ')
      expect((await send('GET', `/teacher/imports/${id}`)).json().analysis).toEqual(res.json())
      // Y el nombre del fichero, que solo se guarda, en una línea.
      const named = await send('POST', '/teacher/imports', 'owner', { fileName: 'copia\u0000\n.zip', size: 10 })
      expect(named.statusCode).toBe(201)
      const row = await prisma.classTransfer.findUniqueOrThrow({ where: { id: named.json().id } })
      expect(row.options).toEqual({ fileName: 'copia.zip' })
    })

    it('un archivo que no se puede importar se rechaza con su código y su detalle, y la tarea se cierra', async () => {
      const tooNew = smallZip(json => ({
        ...json,
        'manifest.json': json['manifest.json']!.replace('"formatVersion": "1.0"', '"formatVersion": "2.0"'),
      }))
      const id = await upload(tooNew)
      const res = await send('POST', `/teacher/imports/${id}/analyze`)
      expect(res.statusCode).toBe(400)
      expect(res.json()).toMatchObject({
        code: 'EXPORT_VERSION_TOO_NEW',
        detail: { version: '2.0', supported: '1.0' },
      })
      expect((await send('GET', `/teacher/imports/${id}`)).json()).toMatchObject({
        status: 'failed',
        error: { code: 'EXPORT_VERSION_TOO_NEW', detail: { version: '2.0', supported: '1.0' } },
      })
      expect(await exists(transferFilePath(id, 'upload'))).toBe(false)

      // Ya no cuenta como en marcha: se puede subir otro, también el CSV del alumnado, que no es una copia.
      const csv = await upload(await fixture('alumnado.csv'))
      const rejected = await send('POST', `/teacher/imports/${csv}/analyze`)
      expect(rejected.statusCode).toBe(400)
      expect(rejected.json()).toMatchObject({ code: 'MCG_NOT_RECOGNIZED', detail: { reason: 'students_csv' } })
    })

    it('empezar pide el análisis y un modo que el archivo admita', async () => {
      const mcg = await upload(await fixture('como-el-real.json'))
      const notYet = await send('POST', `/teacher/imports/${mcg}/start`, 'owner', { mode: 'new' })
      expect(notYet.statusCode).toBe(409)
      expect(notYet.json()).toMatchObject({ code: 'IMPORT_NOT_ANALYZED' })
      const analyzed = (await send('POST', `/teacher/imports/${mcg}/analyze`)).json()
      expect(analyzed).toMatchObject({ source: 'myclassgame', modes: ['new'] })
      const restore = await send('POST', `/teacher/imports/${mcg}/start`, 'owner', { mode: 'restore' })
      expect(restore.statusCode).toBe(400)
      expect(restore.json()).toMatchObject({ code: 'IMPORT_MODE_INVALID' })
      expect((await send('POST', `/teacher/imports/${mcg}/start`, 'owner', { mode: 'otro' })).statusCode).toBe(400)
      expect((await send('GET', `/teacher/imports/${mcg}`)).json()).toMatchObject({ status: 'uploading' })
    })

    it('cancelar borra lo subido; una vez empezada, ya no se cancela', async () => {
      const id = await upload(smallZip())
      const res = await send('DELETE', `/teacher/imports/${id}`)
      expect(res.statusCode).toBe(204)
      expect(await exists(transferFilePath(id, 'upload'))).toBe(false)
      expect((await send('GET', `/teacher/imports/${id}`)).json()).toMatchObject({ status: 'failed', error: { code: 'CANCELLED' } })
      expect((await send('DELETE', `/teacher/imports/${id}`)).statusCode).toBe(409)
    })

    it('una copia de MyClassGame se importa en segundo plano, con su aviso, su informe y sin ficheros', async () => {
      const { id, state } = await importFile(await fixture('como-el-real.json'))
      expect(state).toMatchObject({ id, status: 'done', progress: 100, classId: expect.any(String) })
      expect(state.report).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: REVIEW_CODES.MCG_STUDENTS_NOT_IMPORTED })])
      )
      expect(state).not.toHaveProperty('error')
      expect(saveUpload).not.toHaveBeenCalled()
      const notices = await prisma.notification.findMany({ where: { metadata: { path: ['transferId'], equals: id } } })
      expect(notices.map(n => n.type)).toEqual(['class_import_done'])
      expect((await send('DELETE', `/teacher/imports/${id}`)).statusCode).toBe(409)
      expect((await send('POST', `/teacher/imports/${id}/start`, 'owner', { mode: 'new' })).statusCode).toBe(409)
    })
  })

  describe('el informe de la clase importada', () => {
    it('solo para quien la importó, hasta que lo cierra', async () => {
      const { id, state } = await importFile(smallZip())
      trackWritten()
      const url = `/teacher/classes/${state.classId}/import-report`
      const report = await send('GET', url)
      expect(report.statusCode).toBe(200)
      expect(report.json()).toEqual({ transferId: id, source: 'itakai', formatVersion: '1.0', report: state.report })

      // Otra persona sin acceso a la clase: como si no existiera. Con acceso, pero sin haberla importado: nada.
      expect((await send('GET', url, 'other')).statusCode).toBe(404)
      await prisma.classTeacher.create({ data: { classId: state.classId, userId: f.users.other.id, access: 'read', profile: 'practicas' } })
      const other = await send('GET', url, 'other')
      expect(other.statusCode).toBe(200)
      expect(other.json()).toBeNull()

      expect((await send('POST', `/teacher/imports/${id}/dismiss`)).statusCode).toBe(204)
      const dismissed = await send('GET', url)
      expect(dismissed.statusCode).toBe(200)
      expect(dismissed.json()).toBeNull()
      // Una clase de siempre no tiene informe.
      expect((await send('GET', `/teacher/classes/${f.classId}/import-report`)).json()).toBeNull()
    })
  })

  describe('la ida y vuelta de verdad', () => {
    let original: string
    let zip: Buffer

    /** Una portada, un documento o una insignia de verdad en `uploads/`. */
    async function put(folder: string, ext: string, data: Buffer) {
      const key = `${folder}/${randomUUID()}.${ext}`
      const path = join(UPLOADS_ROOT, key)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, data)
      written.add(path)
      return `/uploads/${key}`
    }

    /** La clase como instantánea, con cada fichero por su contenido (las direcciones cambian al importar). */
    async function comparable(classId: string) {
      const snap: ClassSnapshot = (await snapshotTransaction(tx => readClassSnapshot(tx, classId)))!
      const urls = new Map(snap.files.map(file => [file.id, file.url]))
      const content = async (ref: FileRef | null) => {
        if (!ref) return null
        const url = urls.get(ref)!
        return url.startsWith('/uploads/') ? `sha256:${sha256(await readFile(join(UPLOADS_ROOT, url.slice(9))))}` : url
      }
      return {
        class: {
          ...snap.class,
          settings: resolveClassSettings(snap.class.settings),
          backgroundImage: await content(snap.class.backgroundImage),
        },
        guide: snap.guide,
        shopItems: snap.shopItems,
        behaviors: snap.behaviors,
        missions: await Promise.all(
          snap.missions.map(async m => ({
            ...m,
            backgroundImage: await content(m.backgroundImage),
            documents: await Promise.all(m.documents.map(async d => ({ ...d, fileUrl: await content(d.fileUrl) }))),
            badge: m.badge ? { ...m.badge, imageUrl: await content(m.badge.imageUrl) } : null,
          }))
        ),
        prerequisites: snap.prerequisites,
        urls: snap.files.map(file => file.url),
      }
    }

    beforeAll(async () => {
      const cover = await put('covers', 'png', PNG)
      const document = await put('documents', 'pdf', PDF)
      const badge = await put('badges', 'svg', SVG)
      const cls = await prisma.$transaction(tx =>
        createClassWithOwner(
          tx,
          {
            name: `Ida y vuelta ${randomUUID().slice(0, 6)}`,
            invitationCode: randomUUID().slice(0, 6).toUpperCase(),
            narrative: '# La historia\n\nCon *Markdown*.',
            backgroundImage: cover,
            subject: 'Geografía e Historia',
            language: 'Castellano',
            educationLevel: 'Educación Secundaria (ESO)',
            province: 'Madrid',
            settings: { mana: false },
            scheduleConfig: [
              {
                freq: 'weekly',
                interval: 1,
                weekdays: [0, 2],
                start: '09:00',
                end: '10:00',
                startDate: '2026-09-08',
                ends: { type: 'never' },
                overrides: {},
              },
            ],
          },
          f.users.owner.id
        )
      )
      original = cls.id
      await prisma.classGuide.create({ data: { classId: original, content: '# Guía\n\nCómo va la clase.' } })
      await prisma.shopItem.create({ data: { classId: original, name: 'Pluma', description: 'Para escribir', price: 5 } })
      await prisma.shopItem.create({
        data: { classId: original, name: 'Poder', description: 'Vuela', price: 30, kind: 'power', manaCost: 2, active: false },
      })
      await prisma.behaviorTemplate.create({ data: { classId: original, kind: 'positive', name: 'Ayuda', description: 'A otra persona', xpDelta: 5 } })
      const teamSet = await prisma.teamSet.create({ data: { classId: original, title: 'Equipos' } })
      const first = await prisma.mission.create({
        data: { classId: original, title: 'Primera', description: 'La de entrada', backgroundImage: cover, orderIndex: 0, deadline: DEADLINE, rarity: 'epica' },
      })
      const second = await prisma.mission.create({
        data: { classId: original, title: 'Segunda', backgroundImage: HELP_COVER, teamSetId: teamSet.id, orderIndex: 1 },
      })
      const third = await prisma.mission.create({
        data: { classId: original, title: 'Tercera', status: 'bloqueada', orderIndex: 2 },
      })
      await prisma.missionPrerequisite.create({ data: { missionId: third.id, requiredMissionId: first.id } })
      await prisma.missionEnigma.create({
        data: { missionId: first.id, title: 'Acertijo', objectives: ['Leer', 'Resumir'], xpReward: 20, coinReward: 3, orderIndex: 0 },
      })
      await prisma.missionEnigma.create({ data: { missionId: first.id, title: 'Opcional', isOptional: true, xpReward: 10, orderIndex: 1 } })
      await prisma.missionEnigma.create({ data: { missionId: third.id, title: 'Final', xpReward: 40 } })
      await prisma.missionHint.create({ data: { missionId: first.id, content: 'Mira el mapa', costType: 'coins', cost: 5, orderIndex: 0 } })
      await prisma.missionHint.create({ data: { missionId: first.id, content: 'Cuenta los pasos', costType: 'percent', cost: 20, orderIndex: 1 } })
      await prisma.missionDocument.create({
        data: {
          missionId: first.id, name: 'Apuntes', description: 'Lo básico', fileUrl: document, fileName: 'Apuntes.pdf',
          fileSize: PDF.length, mimeType: 'application/pdf', tags: ['lectura'], orderIndex: 0, uploadedAt: UPLOADED,
        },
      })
      await prisma.missionDocument.create({
        data: { missionId: first.id, name: 'Lectura', fileUrl: LINK, fileName: 'Lectura', fileSize: 0, mimeType: 'text/html', orderIndex: 1, uploadedAt: UPLOADED },
      })
      await prisma.badge.create({
        data: { name: 'Exploradora', description: 'Llegó lejos', teacherId: f.users.owner.id, missionId: first.id, imageUrl: badge, rarity: 'epic' },
      })
      await prisma.badge.create({ data: { name: 'Estrella', teacherId: f.users.owner.id, missionId: second.id, imageUrl: SYSTEM_BADGE } })

      // Exportada con el exportador de verdad.
      const exportId = randomUUID()
      const ctx: TransferContext = {
        task: { id: exportId, kind: 'export', classId: original, requestedById: f.users.owner.id, options: null, uploadSize: null },
        signal: new AbortController().signal,
        setProgress: vi.fn(async () => {}),
        recordWrittenKey: vi.fn(async () => {}),
      }
      await exportClassTask(ctx)
      zip = await readFile(transferFilePath(exportId, 'export'))
      await rm(transferFilePath(exportId, 'export'), { force: true })
      expect(zip.length).toBeGreaterThan(CHUNK * 2)
    })

    it('«como clase nueva»: la misma clase, con ficheros nuevos y sin fechas límite', async () => {
      const { state, analysis } = await importFile(zip, 'new')
      trackWritten()
      expect(state.status).toBe('done')
      expect(analysis.preview.counts).toEqual({
        missions: 3, enigmas: 3, hints: 2, documents: 2, badges: 2, shopItems: 2, behaviors: 1, files: 3,
      })
      const before = await comparable(original)
      const after = await comparable(state.classId)

      // Lo que cambia a propósito: las direcciones (ficheros duplicados, con clave nueva) y las fechas.
      const fresh = after.urls.filter(url => url.startsWith('/uploads/'))
      expect(fresh).toHaveLength(3)
      for (const url of fresh) {
        expect(before.urls).not.toContain(url)
        expect(url).toMatch(/^\/uploads\/(covers|documents|badges)\/[0-9a-f-]{36}\.(png|pdf|svg)$/)
      }
      const { urls: _a, ...rest } = after
      const { urls: _b, ...expected } = before
      expect(rest).toEqual({
        ...expected,
        missions: expected.missions.map(m => ({ ...m, deadline: null })),
      })
      // La misión por equipos llega individual, y el informe lo dice.
      expect(state.report).toEqual(
        expect.arrayContaining([{ code: REVIEW_CODES.TEAM_MISSION, entity: 'missions', ref: 'm2', detail: { title: 'Segunda' } }])
      )
      const cls = await prisma.class.findUniqueOrThrow({ where: { id: state.classId } })
      expect(cls.invitationCode).not.toBe((await prisma.class.findUniqueOrThrow({ where: { id: original } })).invitationCode)
    })

    it('«restaurar»: la misma clase, también con sus fechas', async () => {
      const { state } = await importFile(zip, 'restore')
      trackWritten()
      const { urls: _a, ...after } = await comparable(state.classId)
      const { urls: _b, ...before } = await comparable(original)
      expect(after).toEqual(before)
      expect(after.missions[0]!.deadline).toEqual(DEADLINE)
    })

    it('una importación que falla a mitad no deja clase, ni ficheros, ni subida', async () => {
      vi.mocked(createClassFromSnapshot).mockImplementationOnce(async (...args) => {
        await actualSnapshot.createClassFromSnapshot(...args)
        throw new Error('la base se ha ido a mitad de la transacción')
      })
      const classes = await prisma.class.count({ where: { teacherId: f.users.owner.id } })
      const { id, state } = await importFile(zip, 'new')
      expect(state).toMatchObject({ status: 'failed', error: { code: 'INTERNAL_ERROR' } })
      expect(state).not.toHaveProperty('classId')

      const urls = await Promise.all(
        vi.mocked(saveUpload).mock.results.map(result => result.value as Promise<string>)
      )
      expect(urls).toHaveLength(3)
      for (const url of urls) {
        const path = join(UPLOADS_ROOT, url.replace(/^\/uploads\//, ''))
        written.add(path)
        expect(await exists(path), url).toBe(false)
      }
      expect(await exists(transferFilePath(id, 'upload'))).toBe(false)
      expect(await prisma.class.count({ where: { teacherId: f.users.owner.id } })).toBe(classes)
      const row = await prisma.classTransfer.findUniqueOrThrow({ where: { id } })
      expect(row.writtenKeys).toEqual([])
      const notices = await prisma.notification.findMany({ where: { metadata: { path: ['transferId'], equals: id } } })
      expect(notices.map(n => n.type)).toEqual(['class_import_failed'])
    })
  })
})
