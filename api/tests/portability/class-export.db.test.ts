import { it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest'
import { describeWithDatabase } from '../helpers/test-db.js'
import { createHash, randomUUID } from 'node:crypto'
import { access, mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import type { FastifyInstance } from 'fastify'

/**
 * Exportar una clase (bloque 7, entrega 5), llamando al manejador de la tarea
 * directamente, sin la cola: así estas pruebas no se cruzan con las del
 * ejecutor (tests/routes/class-transfers.db.test.ts), que coge cualquier tarea
 * de la base.
 *
 *  - una clase sembrada con todo se exporta, el ZIP se vuelve a leer con yauzl
 *    y `parseExport`, y cuadra con la clase: los JSON son los de la clase tal
 *    como está, y cada fichero va una vez, con su huella;
 *  - lo que falta (o no está en la carpeta de su columna) sale como ausente,
 *    un enlace como enlace y una ruta del frontend como estática;
 *  - abortar a mitad para, cierra el flujo y no deja ni ZIP ni historial;
 *  - un corte del almacenamiento a mitad de un fichero no tira el proceso.
 *
 * Usa Postgres de verdad (TEST_DATABASE_URL) y escribe ficheros de verdad en
 * `uploads/`, que borra al acabar. Solo se simula, en algunas pruebas, la
 * lectura de un fichero, para cortarla o dejarla colgada.
 */

vi.mock('../../src/modules/storage/storage.service.js', async importOriginal => {
  const original = await importOriginal<typeof import('../../src/modules/storage/storage.service.js')>()
  return { ...original, readStoredFile: vi.fn(original.readStoredFile) }
})

import { buildApp, createClassFixture, prisma, type ClassFixture } from '../helpers/class-fixture.js'
import { jsonEntries, readZip } from '../helpers/zip-reader.js'
import {
  UPLOADS_ROOT,
  readStoredFile,
  type StoredFileRead,
  type StoredUpload,
} from '../../src/modules/storage/storage.service.js'
import { transferFilePath } from '../../src/modules/storage/transfer-files.js'
import { exportClassTask } from '../../src/modules/portability/class-export.js'
import {
  describeSnapshotFiles,
  separateDocumentFiles,
} from '../../src/modules/portability/export-files.js'
import { readClassSnapshot, snapshotTransaction } from '../../src/modules/portability/snapshot.js'
import { exportEntries, serializeSnapshot } from '../../src/modules/portability/format/serialize.js'
import { parseExport } from '../../src/modules/portability/format/parse.js'
import { fileEntry, type ExportManifest } from '../../src/modules/portability/format/v1.js'
import { REVIEW_CODES } from '../../src/modules/portability/report.js'
import type { TransferContext } from '../../src/modules/transfers/transfer-handlers.js'

const actualStorage = await vi.importActual<typeof import('../../src/modules/storage/storage.service.js')>(
  '../../src/modules/storage/storage.service.js'
)
const readMock = vi.mocked(readStoredFile)

const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex')
const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false
  )

const LINK = 'https://example.invalid/lectura'
const HELP_COVER = '/app/ayuda/portada-mapa.svg'
const SYSTEM_BADGE = '/badges/estrella.svg'

// Una imagen PNG (firma y bytes que no se comprimen), un PDF (texto, que sí) y un SVG.
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from(Array.from({ length: 4000 }, (_, i) => (i * 7919) % 251)),
])
const PDF = Buffer.from(`%PDF-1.4\n${'Apuntes de la misión. '.repeat(3000)}\n%%EOF\n`)
const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>'
)

describeWithDatabase('exportar una clase a un archivo', () => {
  let app: FastifyInstance
  let f: ClassFixture
  let classId: string
  const tag = randomUUID().slice(0, 8)
  const written = new Set<string>()
  const transferIds: string[] = []

  const key = (folder: string, ext: string) => `${folder}/${randomUUID()}.${ext}`
  const coverKey = key('covers', 'png')
  // Otra portada con los mismos bytes: en el ZIP, una sola vez.
  const coverCopyKey = key('covers', 'png')
  const documentKey = key('documents', 'pdf')
  const badgeKey = key('badges', 'svg')
  const missingKey = key('documents', 'pdf')
  const url = (k: string) => `/uploads/${k}`

  async function put(k: string, data: Buffer) {
    const path = join(UPLOADS_ROOT, k)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, data)
    written.add(path)
  }

  /** El contexto que el ejecutor daría a la tarea, con su propio `signal`. */
  function context(controller = new AbortController(), requestedById = f.users.owner.id) {
    const id = randomUUID()
    transferIds.push(id)
    const ctx: TransferContext = {
      task: { id, kind: 'export', classId, requestedById, options: null, uploadSize: null },
      signal: controller.signal,
      setProgress: vi.fn(async () => {}),
      recordWrittenKey: vi.fn(async () => {}),
    }
    return { ctx, controller, zipPath: transferFilePath(id, 'export') }
  }

  /**
   * Cambia lo que devuelve la lectura de un fichero: `onRead` recibe cuántas
   * veces se ha leído ya (1, la huella; 2, al meterlo en el ZIP) y la lectura
   * de verdad.
   */
  function interceptRead(
    k: string,
    onRead: (n: number, real: () => Promise<StoredFileRead | null>) => Promise<StoredFileRead | null>
  ) {
    let n = 0
    readMock.mockImplementation(async (stored: StoredUpload, folders: readonly string[]) => {
      const real = () => actualStorage.readStoredFile(stored, folders)
      if (stored.key !== k) return real()
      n++
      return onRead(n, real)
    })
    return { calls: () => n }
  }

  /** Un flujo que entrega la mitad del fichero y se queda esperando, o se corta con `error`. */
  function halfStream(data: Buffer, error?: Error) {
    const stream = new Readable({ read() {} })
    stream.push(data.subarray(0, data.length / 2))
    if (error) setImmediate(() => stream.destroy(error))
    return stream
  }

  const exportedLogs = (transferId: string) =>
    prisma.classActionLog.findMany({
      where: { classId, action: 'class.exported', metadata: { path: ['transferId'], equals: transferId } },
    })

  beforeAll(async () => {
    app = await buildApp(async () => {})
    f = await createClassFixture(app)
    classId = f.classId

    await put(coverKey, PNG)
    await put(coverCopyKey, PNG)
    await put(documentKey, PDF)
    await put(badgeKey, SVG)

    await prisma.userSettings.create({ data: { userId: f.users.owner.id, language: 'gl' } })
    await prisma.class.update({
      where: { id: classId },
      data: {
        name: `Para exportar ${tag}`,
        narrative: 'Una historia',
        backgroundImage: url(coverKey),
        subject: 'Historia',
        language: 'Castellano',
        educationLevel: 'ESO',
        province: 'Madrid',
        // Archivada: se exporta igual (fin de curso).
        archived: true,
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
    })
    // Dos personas dan la clase: el archivo lo cuenta, pero no las lleva.
    await prisma.classTeacher.create({
      data: { classId, userId: f.users.other.id, access: 'read', profile: 'practicas' },
    })
    await prisma.classGuide.create({ data: { classId, content: '# Guía\n\nCómo va la clase.' } })
    await prisma.shopItem.create({ data: { classId, name: 'Pluma', price: 5 } })
    await prisma.behaviorTemplate.create({ data: { classId, kind: 'positive', name: 'Ayuda', xpDelta: 5 } })
    const teamSet = await prisma.teamSet.create({ data: { classId, title: 'Equipos' } })

    const first = await prisma.mission.create({
      data: { classId, title: 'Primera', backgroundImage: url(coverKey), orderIndex: 0 },
    })
    const second = await prisma.mission.create({
      data: {
        classId,
        title: 'Segunda',
        backgroundImage: HELP_COVER,
        teamSetId: teamSet.id,
        orderIndex: 1,
      },
    })
    const third = await prisma.mission.create({
      data: { classId, title: 'Tercera', backgroundImage: url(coverCopyKey), orderIndex: 2 },
    })
    await prisma.missionPrerequisite.create({
      data: { missionId: second.id, requiredMissionId: first.id },
    })
    await prisma.missionEnigma.create({ data: { missionId: first.id, title: 'Acertijo', xpReward: 20 } })
    await prisma.missionHint.create({
      data: { missionId: first.id, content: 'Mira el mapa', costType: 'coins', cost: 5 },
    })
    const doc = (missionId: string, name: string, fileUrl: string, orderIndex: number, mimeType = 'application/pdf') =>
      prisma.missionDocument.create({
        data: { missionId, name, fileUrl, fileName: `${name}.pdf`, fileSize: 10, mimeType, orderIndex },
      })
    await doc(first.id, 'Apuntes', url(documentKey), 0)
    await doc(first.id, 'Lectura', LINK, 1, 'text/html')
    await doc(third.id, 'Perdido', url(missingKey), 0)
    // Un documento que apunta a una portada: no es de su carpeta, no se lee.
    await doc(third.id, 'Disfrazado', url(coverKey), 1, 'image/png')
    await prisma.badge.create({
      data: { name: 'Exploradora', teacherId: f.users.owner.id, missionId: first.id, imageUrl: url(badgeKey) },
    })
    await prisma.badge.create({
      data: { name: 'Estrella', teacherId: f.users.owner.id, missionId: second.id, imageUrl: SYSTEM_BADGE },
    })
  })

  afterEach(() => {
    readMock.mockImplementation(actualStorage.readStoredFile)
  })

  afterAll(async () => {
    await f?.cleanup()
    await app?.close()
    for (const path of written) await rm(path, { force: true })
    for (const id of transferIds) await rm(transferFilePath(id, 'export'), { force: true })
  })

  it('escribe un ZIP que se vuelve a leer y cuadra con la clase, con cada fichero una vez y su huella', async () => {
    const { ctx, zipPath } = context()
    const result = await exportClassTask(ctx)

    const entries = await readZip(zipPath)
    const json = jsonEntries(entries)
    const manifest = JSON.parse(json['manifest.json']!) as ExportManifest

    // Lo que dice la tarea, para el informe.
    expect(result.report).toEqual({
      exportId: manifest.exportId,
      formatVersion: '1.0',
      counts: manifest.counts,
      missingFiles: 2,
    })
    expect(manifest).toMatchObject({
      format: 'itakai.class',
      formatVersion: '1.0',
      locale: 'gl',
      contentLanguage: 'Castellano',
      scope: 'design',
      counts: { missions: 3, enigmas: 1, hints: 1, prerequisites: 1, documents: 4, badges: 2, shopItems: 1, behaviors: 1 },
      omitted: { teachers: 2, teamMissions: ['m2'] },
    })

    // Los JSON son los de la clase tal como está: los mismos que salen de leerla ahora
    // y describir sus ficheros otra vez.
    const snapshot = (await snapshotTransaction(tx => readClassSnapshot(tx, classId)))!
    const separated = separateDocumentFiles(snapshot)
    const described = await describeSnapshotFiles(separated, { signal: new AbortController().signal })
    const again = serializeSnapshot(separated, {
      locale: manifest.locale,
      files: described.meta,
      exportId: manifest.exportId,
      exportedAt: new Date(manifest.exportedAt),
      appVersion: manifest.app.version,
      omitted: manifest.omitted,
    })
    expect(json).toEqual(exportEntries(again))

    // Cada contenido, una vez en el ZIP: la portada subida dos veces va una sola
    // vez, y las dos portadas apuntan a ese contenido.
    const uploaded = manifest.files.filter(
      (file): file is Extract<ExportManifest['files'][number], { kind: 'file' }> =>
        file.kind === 'file' && !file.missing
    )
    const fileNames = [...new Set(uploaded.map(file => fileEntry({ sha256: file.sha256!, ext: file.ext })))]
    expect(fileNames).toHaveLength(3)
    const missions = JSON.parse(json['data/missions.json']!) as { backgroundImage: string | null }[]
    const cls = JSON.parse(json['data/class.json']!) as { backgroundImage: string | null }
    const shaOf = (ref: string | null) => uploaded.find(file => file.id === ref)?.sha256
    expect(shaOf(cls.backgroundImage)).toBe(sha(PNG))
    expect(shaOf(missions[2]!.backgroundImage)).toBe(sha(PNG))
    expect(entries.map(e => e.name)).toEqual([
      'manifest.json',
      'data/class.json',
      'data/missions.json',
      'data/enigmas.json',
      'data/hints.json',
      'data/prerequisites.json',
      'data/documents.json',
      'data/badges.json',
      'data/shop.json',
      'data/behaviors.json',
      ...fileNames,
    ])
    for (const file of uploaded) {
      const entry = entries.find(e => e.name === fileEntry({ sha256: file.sha256!, ext: file.ext }))!
      expect(sha(entry.data)).toBe(file.sha256)
      expect(entry.data.length).toBe(file.size)
    }
    const byExt = (ext: string) => uploaded.find(file => file.ext === ext)!
    expect(byExt('png')).toMatchObject({ sha256: sha(PNG), size: PNG.length, mimeType: 'image/png', originalName: null })
    expect(byExt('pdf')).toMatchObject({ sha256: sha(PDF), mimeType: 'application/pdf', originalName: 'Apuntes.pdf' })
    expect(byExt('svg')).toMatchObject({ sha256: sha(SVG), mimeType: 'image/svg+xml' })

    // Lo ya comprimido va tal cual; el JSON, el texto, el PDF y el SVG, comprimidos.
    const method = (name: string) => entries.find(e => e.name === name)!.compressionMethod
    expect(method(fileEntry({ sha256: sha(PNG), ext: 'png' }))).toBe(0)
    expect(method(fileEntry({ sha256: sha(PDF), ext: 'pdf' }))).toBe(8)
    expect(method(fileEntry({ sha256: sha(SVG), ext: 'svg' }))).toBe(8)
    expect(method('data/missions.json')).toBe(8)

    // Se vuelve a leer con el lector del formato, sin rechazo, con lo que hay que revisar.
    const parsed = parseExport(json, { isPlatformUrl: url => url.startsWith('/uploads/') })
    expect(parsed.snapshot.missions.map(m => m.title)).toEqual(['Primera', 'Segunda', 'Tercera'])
    expect(parsed.snapshot.guide).toEqual({ content: '# Guía\n\nCómo va la clase.' })
    expect(parsed.files.map(file => file.sha256).sort()).toEqual(uploaded.map(file => file.sha256).sort())
    expect(parsed.report).toEqual(
      expect.arrayContaining([
        { code: REVIEW_CODES.TEAM_MISSION, entity: 'missions', ref: 'm2', detail: null },
        { code: REVIEW_CODES.TEACHERS_NOT_IMPORTED, entity: 'class', ref: null, detail: { teachers: 2 } },
      ])
    )
    expect(parsed.report.filter(item => item.code === REVIEW_CODES.FILE_MISSING_IN_SOURCE)).toHaveLength(2)

    // En el historial de la clase, con el id del archivo y sin nombres de fichero.
    const [log] = await exportedLogs(ctx.task.id)
    expect(log).toMatchObject({
      actorId: f.users.owner.id,
      entityType: 'class',
      entityId: classId,
      metadata: { exportId: manifest.exportId, transferId: ctx.task.id },
    })
    expect(JSON.stringify(log!.metadata)).not.toMatch(/Apuntes|\.pdf|uploads/)

    // El avance sube y nunca llega al 100 (lo pone el ejecutor).
    const progress = vi.mocked(ctx.setProgress).mock.calls.map(([p]) => p)
    expect(progress.length).toBeGreaterThan(2)
    expect(progress).toEqual([...progress].sort((a, b) => a - b))
    expect(Math.max(...progress)).toBeLessThanOrEqual(99)

    // Nada de la instalación ni de las cuentas en el archivo.
    const all = Object.values(json).join('\n')
    for (const id of [classId, f.users.owner.id, f.users.other.id]) expect(all).not.toContain(id)
    expect(all).not.toContain('/uploads/')
    expect(all).not.toContain('teamSetId')
  })

  it('lo que falta o no está en la carpeta de su columna va como ausente; un enlace, como enlace; una ruta del frontend, como estática', async () => {
    const { ctx, zipPath } = context()
    await exportClassTask(ctx)
    const json = jsonEntries(await readZip(zipPath))
    const manifest = JSON.parse(json['manifest.json']!) as ExportManifest
    const documents = JSON.parse(json['data/documents.json']!) as { name: string; fileUrl: string }[]
    const badges = JSON.parse(json['data/badges.json']!) as { name: string; imageUrl: string | null }[]
    const missions = JSON.parse(json['data/missions.json']!) as { title: string; backgroundImage: string | null }[]
    const fileOf = (ref: string | null) => manifest.files.find(file => file.id === ref)
    const docFile = (name: string) => fileOf(documents.find(d => d.name === name)!.fileUrl)

    // El que no está en el almacenamiento y el que apunta a una portada: ausentes, sin huella.
    const missing = { kind: 'file', sha256: null, size: null, ext: 'pdf', missing: true }
    expect(docFile('Perdido')).toMatchObject({ ...missing, mimeType: 'application/pdf', originalName: 'Perdido.pdf' })
    expect(docFile('Disfrazado')).toMatchObject({ ...missing, ext: 'png', originalName: 'Disfrazado.pdf' })
    // La portada a la que apunta sí viaja: su uso como portada no cambia por eso.
    expect(fileOf(missions.find(m => m.title === 'Primera')!.backgroundImage)).toMatchObject({
      kind: 'file',
      missing: false,
      sha256: sha(PNG),
    })
    // El enlace va como enlace, sin descargar nada.
    expect(docFile('Lectura')).toEqual({ id: expect.any(String), kind: 'link', url: LINK })
    // Las rutas del frontend no viajan: van como estáticas.
    expect(fileOf(missions.find(m => m.title === 'Segunda')!.backgroundImage)).toMatchObject({
      kind: 'static',
      path: HELP_COVER,
    })
    expect(fileOf(badges.find(b => b.name === 'Estrella')!.imageUrl)).toMatchObject({
      kind: 'static',
      path: SYSTEM_BADGE,
    })
    // La lectura del documento disfrazado se pidió solo en la carpeta de los documentos.
    expect(readMock).toHaveBeenCalledWith(
      expect.objectContaining({ key: coverKey }),
      ['documents/']
    )
  })

  it('si se aborta (el tope de tiempo) a mitad de un fichero, para, cierra su flujo y no deja ZIP ni historial', async () => {
    let hanging: Readable | null = null
    const { ctx, controller, zipPath } = context()
    interceptRead(documentKey, async (n, real) => {
      if (n === 1) return real()
      // Al meterlo en el ZIP, se queda a medias; entonces se acaba el tiempo.
      hanging = halfStream(PDF)
      setImmediate(() => controller.abort())
      return { stream: hanging, length: PDF.length, contentType: null }
    })

    await expect(exportClassTask(ctx)).rejects.toMatchObject({ name: 'TransferFailure', code: 'ABORTED' })
    expect(hanging!.destroyed).toBe(true)
    expect(await exists(zipPath)).toBe(false)
    expect(await exportedLogs(ctx.task.id)).toHaveLength(0)
  })

  it('abortado mientras saca las huellas, también para y no deja nada', async () => {
    let hanging: Readable | null = null
    const { ctx, controller, zipPath } = context()
    interceptRead(documentKey, async () => {
      hanging = halfStream(PDF)
      setImmediate(() => controller.abort())
      return { stream: hanging, length: PDF.length, contentType: null }
    })

    await expect(exportClassTask(ctx)).rejects.toMatchObject({ code: 'ABORTED' })
    expect(hanging!.destroyed).toBe(true)
    expect(await exists(zipPath)).toBe(false)
  })

  it('un corte del almacenamiento a mitad de un fichero no tira el proceso: falla con EXPORT_FILE_UNREADABLE y sin ZIP', async () => {
    const { ctx, zipPath } = context()
    interceptRead(documentKey, async (n, real) =>
      n === 1
        ? real()
        : { stream: halfStream(PDF, new Error('socket hang up')), length: PDF.length, contentType: null }
    )

    await expect(exportClassTask(ctx)).rejects.toMatchObject({ code: 'EXPORT_FILE_UNREADABLE' })
    expect(await exists(zipPath)).toBe(false)
    expect(await exportedLogs(ctx.task.id)).toHaveLength(0)
  })

  it('al sacar las huellas, un corte se vuelve a intentar; si no cesa, falla a la tercera', async () => {
    const cut = () => ({ stream: halfStream(PDF, new Error('ECONNRESET')), length: PDF.length, contentType: null })

    const flaky = context()
    const once = interceptRead(documentKey, async (n, real) => (n === 1 ? cut() : real()))
    await exportClassTask(flaky.ctx)
    expect(once.calls()).toBe(3) // un corte, la huella y el ZIP
    expect(await exists(flaky.zipPath)).toBe(true)

    const broken = context()
    const always = interceptRead(documentKey, async () => cut())
    await expect(exportClassTask(broken.ctx)).rejects.toMatchObject({ code: 'EXPORT_FILE_UNREADABLE' })
    expect(always.calls()).toBe(3)
    expect(await exists(broken.zipPath)).toBe(false)
  })

  it('un fichero que cambia entre la huella y el ZIP hace fallar la copia (EXPORT_FILE_CHANGED)', async () => {
    const { ctx, zipPath } = context()
    const changed = Buffer.from(PDF)
    changed[changed.length - 2] = 0x41
    interceptRead(documentKey, async (n, real) =>
      n === 1 ? real() : { stream: Readable.from([changed]), length: changed.length, contentType: null }
    )

    await expect(exportClassTask(ctx)).rejects.toMatchObject({ code: 'EXPORT_FILE_CHANGED' })
    expect(await exists(zipPath)).toBe(false)
  })

  it('quien ya no puede exportar la clase no la exporta, ni con la clase en la papelera sin ser su propietario', async () => {
    const outsider = context(undefined, f.users.outsider.id)
    await expect(exportClassTask(outsider.ctx)).rejects.toMatchObject({ code: 'EXPORT_NOT_ALLOWED' })
    expect(await exists(outsider.zipPath)).toBe(false)

    await prisma.class.update({ where: { id: classId }, data: { deletedAt: new Date() } })
    try {
      // Con lectura en la clase, pero en la papelera solo exporta quien tiene la propiedad.
      const reader = context(undefined, f.users.other.id)
      await expect(exportClassTask(reader.ctx)).rejects.toMatchObject({ code: 'EXPORT_NOT_ALLOWED' })
      const owner = context()
      await exportClassTask(owner.ctx)
      expect(await exists(owner.zipPath)).toBe(true)
    } finally {
      await prisma.class.update({ where: { id: classId }, data: { deletedAt: null } })
    }
  })
})
