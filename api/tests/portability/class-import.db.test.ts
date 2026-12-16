import { it, expect, vi, beforeAll, afterAll, afterEach, describe } from 'vitest'
import { describeWithDatabase } from '../helpers/test-db.js'
import { randomUUID } from 'node:crypto'
import { access, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'

/**
 * Importar una clase desde un archivo (bloque 7, entregas 6 y 8), llamando al
 * análisis y al manejador de la tarea directamente, sin la cola: así estas
 * pruebas no se cruzan con las del ejecutor (que coge cualquier tarea de la
 * base). Las rutas y el ejecutor de verdad van en
 * tests/routes/class-import.db.test.ts.
 *
 *  - los ficheros malos de dentro de `files/` (un PNG que es HTML, un SVG con
 *    `<script>`, un «PDF» que no lo es) se quedan fuera y van al informe; los
 *    buenos se guardan con clave nueva, en la carpeta de su uso, apuntados
 *    antes de escribirlos;
 *  - lo que cambia de una instalación a otra (C2): URLs de un S3 ajeno, enlaces
 *    a ficheros de la propia instalación de destino, una menor más nueva, una
 *    mayor más nueva, un formato «v0» con un actualizador de prueba, metadatos
 *    que aquí no existen y la IA sin configurar;
 *  - los dos modos: «como clase nueva», sin fechas; «restaurar», con ellas;
 *  - las copias de MyClassGame inventadas de tests/fixtures/myclassgame;
 *  - analizar no escribe nada.
 *
 * Usa Postgres de verdad (TEST_DATABASE_URL) y escribe ficheros de verdad en
 * `uploads/`, que borra al acabar.
 */

// La IA y el almacenamiento, los de verdad salvo donde una prueba los cambia.
// El almacenamiento externo dice tener esta dirección pública (sin usarse para
// guardar: el driver sigue siendo el disco), para probar los enlaces a ficheros
// de la propia instalación.
const DESTINATION_CDN = 'https://cdn.destino.example'
vi.mock('../../src/modules/settings/settings.service.js', async importOriginal => {
  const original = await importOriginal<typeof import('../../src/modules/settings/settings.service.js')>()
  return {
    ...original,
    getAiSettings: vi.fn(original.getAiSettings),
    getStorageSettings: vi.fn(async () => {
      const storage = await original.getStorageSettings()
      return { ...storage, s3: { ...storage.s3, publicBaseUrl: DESTINATION_CDN } }
    }),
  }
})

// El guardado de ficheros, el de verdad, pero espiado: analizar no guarda nada.
vi.mock('../../src/modules/storage/storage.service.js', async importOriginal => {
  const original = await importOriginal<typeof import('../../src/modules/storage/storage.service.js')>()
  return { ...original, saveUpload: vi.fn(original.saveUpload) }
})

// Un actualizador de prueba de la «v0» a la 1: en la v0, el título de una misión se llamaba `name`.
vi.mock('../../src/modules/portability/format/version.js', async importOriginal => {
  const original = await importOriginal<typeof import('../../src/modules/portability/format/version.js')>()
  const v0ToV1 = (raw: { manifest: Record<string, unknown>; data: Record<string, unknown> }) => ({
    manifest: { ...raw.manifest, formatVersion: '1.0' },
    data: {
      ...raw.data,
      missions: (raw.data.missions as Record<string, unknown>[]).map(({ name, ...m }) => ({ ...m, title: name })),
    },
  })
  return { ...original, UPGRADERS: new Map([[0, v0ToV1]]) }
})

import { buildApp, createClassFixture, prisma, type ClassFixture } from '../helpers/class-fixture.js'
import { archiveOf, sha256, type ArchiveFile } from '../helpers/zip-builder.js'
import { DEADLINE, LINK, snapshot as fixtureSnapshot } from './format-fixture.js'
import {
  analyzeImport,
  importClassTask,
  type ImportAnalysis,
  type ImportMode,
  type ImportReport,
} from '../../src/modules/portability/class-import.js'
import { getAiSettings } from '../../src/modules/settings/settings.service.js'
import { UPLOADS_ROOT, saveUpload } from '../../src/modules/storage/storage.service.js'
import { createTransferFile, transferFilePath } from '../../src/modules/storage/transfer-files.js'
import { readClassSnapshot, snapshotTransaction, type ClassSnapshot } from '../../src/modules/portability/snapshot.js'
import { ImportRejectedError, REVIEW_CODES, type ReviewItem } from '../../src/modules/portability/report.js'
import type { TransferContext } from '../../src/modules/transfers/transfer-handlers.js'
import { FORMAT_LIMITS, type ExportFileInfo } from '../../src/modules/portability/format/v1.js'
import { exportClassTask } from '../../src/modules/portability/class-export.js'
import { createClassWithOwner } from '../../src/utils/class-owner.js'
import { readZip } from '../helpers/zip-reader.js'
import { mkdir } from 'node:fs/promises'
import type { FileRef } from '../../src/modules/portability/snapshot.js'

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from(Array.from({ length: 3000 }, (_, i) => (i * 7919) % 251)),
])
const PDF = Buffer.from(`%PDF-1.4\n${'Apuntes de la misión. '.repeat(400)}\n%%EOF\n`)
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>')
const HTML = Buffer.from('<!doctype html><html><body><script>alert(document.cookie)</script></body></html>')
const SVG_SCRIPT = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>alert(1)</script><circle cx="5" cy="5" r="4"/></svg>'
)
const FOREIGN_S3 = 'https://otra-instalacion.r2.cloudflarestorage.example/itakai'

const actualSettings = await vi.importActual<typeof import('../../src/modules/settings/settings.service.js')>(
  '../../src/modules/settings/settings.service.js'
)

const fixture = (name: string) => readFile(new URL(`../fixtures/myclassgame/${name}`, import.meta.url))

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false
  )

/** Los ficheros de la clase del formato (f1 portada, f2 documento, f3 insignia) y lo demás. */
function filesOf(over: { cover?: Buffer; document?: Buffer; badge?: Buffer } = {}) {
  return new Map<FileRef, ArchiveFile>([
    ['f1', { data: over.cover ?? PNG, ext: 'png', mimeType: 'image/png' }],
    ['f2', { data: over.document ?? PDF, ext: 'pdf', mimeType: 'application/pdf', originalName: 'apuntes.pdf' }],
    ['f3', { data: over.badge ?? SVG, ext: 'svg', mimeType: 'image/svg+xml' }],
  ])
}
const OTHER_INFO = new Map<FileRef, ExportFileInfo | null>([
  ['f4', { kind: 'link', url: LINK }],
  ['f5', { kind: 'static', path: '/app/ayuda/portada.svg' }],
])

/** La clase del formato con metadatos de las listas de aquí, para no tener avisos de más. */
function cleanSnapshot(): ClassSnapshot {
  const snap = fixtureSnapshot()
  return {
    ...snap,
    class: {
      ...snap.class,
      subject: 'Geografía e Historia',
      educationLevel: 'Educación Secundaria (ESO)',
      province: 'Madrid',
    },
  }
}

const codes = (report: readonly ReviewItem[]) => report.map(item => item.code)

describeWithDatabase('importar una clase desde un archivo, sin la cola', () => {
  let app: FastifyInstance
  let f: ClassFixture
  const taskIds: string[] = []
  const writtenKeys: string[] = []

  /** Deja `content` como el fichero subido de una tarea nueva. */
  async function upload(content: Buffer) {
    const id = randomUUID()
    taskIds.push(id)
    await writeFile(await createTransferFile(id, 'upload'), content)
    return id
  }

  /** El contexto que el ejecutor daría a la tarea. */
  function context(id: string, analysis: ImportAnalysis, mode: ImportMode, controller = new AbortController()) {
    const recorded: string[] = []
    const ctx: TransferContext = {
      task: {
        id,
        kind: 'import',
        classId: null,
        requestedById: f.users.owner.id,
        options: { analysis, mode } as never,
        uploadSize: null,
      },
      signal: controller.signal,
      setProgress: vi.fn(async () => {}),
      recordWrittenKey: vi.fn(async (key: string) => {
        recorded.push(key)
        writtenKeys.push(key)
      }),
    }
    return { ctx, recorded }
  }

  /** Sube, analiza e importa en un modo. */
  async function importArchive(content: Buffer, mode: ImportMode = 'new') {
    const id = await upload(content)
    const analysis = await analyzeImport(id)
    const { ctx, recorded } = context(id, analysis, mode)
    const result = await importClassTask(ctx)
    const report = result.report as unknown as ImportReport
    const snap = (await snapshotTransaction(tx => readClassSnapshot(tx, result.classId!)))!
    return { id, analysis, result, report, snap, recorded, ctx }
  }

  const pathOf = (url: string) => join(UPLOADS_ROOT, url.replace(/^\/uploads\//, ''))
  const urlOf = (snap: ClassSnapshot, ref: FileRef | null) => (ref ? snap.files.find(f => f.id === ref)?.url ?? null : null)

  beforeAll(async () => {
    app = await buildApp(async () => {})
    f = await createClassFixture(app)
  })

  afterEach(() => {
    vi.mocked(getAiSettings).mockReset()
    vi.mocked(getAiSettings).mockImplementation(actualSettings.getAiSettings)
    vi.unstubAllEnvs()
  })

  afterAll(async () => {
    await f?.cleanup()
    await app?.close()
    for (const key of writtenKeys) await rm(pathOf(key), { force: true })
    for (const id of taskIds) {
      await rm(transferFilePath(id, 'upload'), { force: true })
      await rm(transferFilePath(id, 'export'), { force: true })
    }
  })

  it('analizar solo lee: ni una fila ni un fichero nuevos', async () => {
    const mine = { teacherId: f.users.owner.id }
    const classes = await prisma.class.count({ where: mine })
    const id = await upload(archiveOf(cleanSnapshot(), { files: filesOf(), info: OTHER_INFO }))
    vi.mocked(saveUpload).mockClear()
    const analysis = await analyzeImport(id)
    expect(saveUpload).not.toHaveBeenCalled()

    expect(analysis).toMatchObject({ source: 'itakai', formatVersion: '1.0', appVersion: '0.9.0', modes: ['new', 'restore'] })
    expect(analysis.preview.template).toMatchObject({
      name: 'Clase de prueba',
      narrative: 'Una historia',
      // La portada es un fichero del archivo: aún no tiene dirección.
      backgroundImage: null,
    })
    expect(analysis.preview.template.missions.map(m => m.title)).toEqual(['Primera', 'Segunda', 'Tercera'])
    expect(analysis.preview.template.shopItems.map(s => s.name)).toEqual(['Pluma', 'Poder'])
    expect(analysis.preview.counts).toEqual({
      missions: 3, enigmas: 4, hints: 3, documents: 2, badges: 1, shopItems: 2, behaviors: 1, files: 3,
    })
    expect(analysis.preview.features).not.toHaveProperty('missionMap')
    // Las fechas límite, para quien restaura; las demás, avisos normales.
    expect(codes(analysis.report)).not.toContain(REVIEW_CODES.CLASS_METADATA_UNKNOWN)

    expect(await prisma.class.count({ where: mine })).toBe(classes)
  })

  it('los ficheros buenos se guardan con clave nueva en la carpeta de su uso; los malos, fuera y al informe', async () => {
    const goodDoc = Buffer.from(`%PDF-1.7\n${'Otro documento. '.repeat(50)}\n%%EOF\n`)
    const snap = cleanSnapshot()
    // Un segundo documento, bueno, en la primera misión.
    snap.missions[0]!.documents.push({
      ...snap.missions[0]!.documents[0]!,
      name: 'Bueno',
      fileUrl: 'f6',
      fileName: 'bueno.pdf',
      fileSize: 1,
      mimeType: 'text/html',
      orderIndex: 2,
    })
    snap.files.push({ id: 'f6', url: '/uploads/documents/bueno.pdf' })
    const files = filesOf({ cover: HTML, document: Buffer.from('<html>No soy un PDF</html>'), badge: SVG_SCRIPT })
    files.set('f6', { data: goodDoc, ext: 'pdf', mimeType: 'text/html', originalName: 'bueno.pdf' })

    const { report, snap: created, recorded } = await importArchive(archiveOf(snap, { files, info: OTHER_INFO }))

    expect(report.items).toEqual(
      expect.arrayContaining([
        { code: REVIEW_CODES.FILE_TYPE_MISMATCH, entity: 'files', ref: 'f1', detail: { use: 'cover', fileName: null } },
        { code: REVIEW_CODES.FILE_TYPE_MISMATCH, entity: 'files', ref: 'f2', detail: { use: 'document', fileName: 'apuntes.pdf', title: 'apuntes.pdf' } },
        { code: REVIEW_CODES.BADGE_IMAGE_REJECTED, entity: 'files', ref: 'f3', detail: { use: 'badge', fileName: null } },
      ])
    )
    // Solo se ha apuntado (y escrito) el bueno, antes de escribirlo y con un nombre nuevo.
    expect(recorded).toHaveLength(1)
    expect(recorded[0]).toMatch(/^\/uploads\/documents\/[0-9a-f-]{36}\.pdf$/)
    expect(await readFile(pathOf(recorded[0]!))).toEqual(goodDoc)

    // Sin portada, sin la imagen de la insignia y solo con el documento bueno (y el enlace).
    expect(created.class.backgroundImage).toBeNull()
    const first = created.missions[0]!
    expect(first.backgroundImage).toBeNull()
    expect(first.badge).toMatchObject({ name: 'Cartógrafa', imageUrl: null })
    expect(first.documents.map(d => d.name)).toEqual(['Lectura', 'Bueno'])
    const good = first.documents.find(d => d.name === 'Bueno')!
    // El tipo y el tamaño, los del fichero de verdad, no los que decía el archivo.
    expect(good).toMatchObject({ mimeType: 'application/pdf', fileSize: goodDoc.length, fileName: 'bueno.pdf' })
    expect(urlOf(created, good.fileUrl)).toBe(recorded[0])
    // El enlace, como los crea la plataforma.
    expect(first.documents.find(d => d.name === 'Lectura')).toMatchObject({ fileSize: 0, mimeType: 'text/html' })
  })

  it('una imagen que es a la vez portada e insignia se guarda dos veces, cada una en su carpeta', async () => {
    const snap = cleanSnapshot()
    snap.missions[0]!.badge!.imageUrl = 'f1'
    const files = filesOf()
    files.delete('f3')
    snap.files = snap.files.filter(file => file.id !== 'f3')
    const { snap: created, recorded } = await importArchive(archiveOf(snap, { files, info: OTHER_INFO }))

    const coverUrl = urlOf(created, created.class.backgroundImage)!
    const badgeUrl = urlOf(created, created.missions[0]!.badge!.imageUrl)!
    expect(coverUrl).toMatch(/^\/uploads\/covers\/[0-9a-f-]{36}\.png$/)
    expect(badgeUrl).toMatch(/^\/uploads\/badges\/[0-9a-f-]{36}\.png$/)
    expect(urlOf(created, created.missions[0]!.backgroundImage)).toBe(coverUrl)
    expect(recorded.sort()).toEqual([coverUrl, badgeUrl, expect.stringMatching(/^\/uploads\/documents\//)].sort())
    expect(sha256(await readFile(pathOf(badgeUrl)))).toBe(sha256(PNG))
  })

  describe('de otra instalación (C2)', () => {
    it('las URLs absolutas de un S3 ajeno se quitan y van al informe; nunca se descargan', async () => {
      const snap = cleanSnapshot()
      const info = new Map(OTHER_INFO)
      info.set('f1', { kind: 'link', url: `${FOREIGN_S3}/covers/portada.png` })
      info.set('f3', { kind: 'link', url: `${FOREIGN_S3}/badges/insignia.svg` })
      const files = filesOf()
      files.delete('f1')
      files.delete('f3')
      const fetchSpy = vi.spyOn(globalThis, 'fetch')
      const { report, snap: created } = await importArchive(archiveOf(snap, { files, info }))

      expect(report.items).toEqual(
        expect.arrayContaining([
          { code: REVIEW_CODES.FILE_EXTERNAL_REMOVED, entity: 'class', ref: null, detail: { field: 'backgroundImage' } },
          { code: REVIEW_CODES.FILE_EXTERNAL_REMOVED, entity: 'missions', ref: 'm1', detail: { field: 'backgroundImage', title: 'Primera' } },
          { code: REVIEW_CODES.FILE_EXTERNAL_REMOVED, entity: 'badges', ref: expect.any(String), detail: { field: 'imageUrl', title: 'Cartógrafa' } },
        ])
      )
      expect(created.class.backgroundImage).toBeNull()
      expect(created.missions[0]!.badge!.imageUrl).toBeNull()
      expect(JSON.stringify(created)).not.toContain(FOREIGN_S3)
      expect(fetchSpy).not.toHaveBeenCalled()
      fetchSpy.mockRestore()
    })

    it('un enlace a un fichero de esta misma instalación se quita, aunque venga disfrazado', async () => {
      const snap = cleanSnapshot()
      const disguised = [
        `${DESTINATION_CDN}/documents/apuntes-de-otra-clase.pdf`,
        `${DESTINATION_CDN.toUpperCase().replace('HTTPS', 'https')}/docu%6Dents/x.pdf`,
        `${DESTINATION_CDN}/covers/../submissions/entrega.pdf`,
      ]
      for (const [i, url] of disguised.entries()) {
        snap.missions[1]!.documents.push({
          ...snap.missions[0]!.documents[1]!,
          name: `Enlace ${i}`,
          fileUrl: `f${10 + i}`,
        })
        snap.files.push({ id: `f${10 + i}`, url })
      }
      const info = new Map(OTHER_INFO)
      disguised.forEach((url, i) => info.set(`f${10 + i}`, { kind: 'link', url }))
      const { report, snap: created } = await importArchive(archiveOf(snap, { files: filesOf(), info }))

      expect(report.items.filter(item => item.code === REVIEW_CODES.DOCUMENT_LINK_TO_SOURCE)).toHaveLength(3)
      expect(created.missions[1]!.documents).toEqual([])
      // El enlace de fuera sigue.
      expect(created.missions[0]!.documents.map(d => d.name)).toContain('Lectura')
    })

    it('una menor más nueva entra: los campos y ficheros de datos que no conoce, fuera y al informe', async () => {
      const zip = archiveOf(cleanSnapshot(), {
        files: filesOf(),
        info: OTHER_INFO,
        edit: json => {
          const manifest = JSON.parse(json['manifest.json']!)
          manifest.formatVersion = '1.7'
          manifest.counts.quests = 0
          const missions = JSON.parse(json['data/missions.json']!)
          missions[0].estimatedMinutes = 45
          return {
            ...json,
            'manifest.json': JSON.stringify(manifest),
            'data/missions.json': JSON.stringify(missions),
            'data/quests.json': '[]',
          }
        },
      })
      const { analysis, report, snap: created } = await importArchive(zip)
      expect(analysis.formatVersion).toBe('1.7')
      expect(report.formatVersion).toBe('1.7')
      expect(report.items).toEqual(
        expect.arrayContaining([
          { code: REVIEW_CODES.NEWER_VERSION_FIELD, entity: null, ref: null, detail: { entry: 'data/quests.json' } },
          { code: REVIEW_CODES.NEWER_VERSION_FIELD, entity: 'missions', ref: null, detail: { field: 'estimatedMinutes' } },
          { code: REVIEW_CODES.NEWER_VERSION_FIELD, entity: 'manifest', ref: null, detail: { field: 'counts.quests' } },
        ])
      )
      expect(created.missions).toHaveLength(3)
    })

    it('una mayor más nueva se rechaza al analizarla: hay que actualizar la instalación', async () => {
      const zip = archiveOf(cleanSnapshot(), {
        files: filesOf(),
        info: OTHER_INFO,
        edit: json => ({
          ...json,
          'manifest.json': json['manifest.json']!.replace('"formatVersion": "1.0"', '"formatVersion": "2.0"'),
        }),
      })
      const error = await analyzeImport(await upload(zip)).catch(e => e)
      expect(error).toBeInstanceOf(ImportRejectedError)
      expect(error).toMatchObject({ code: 'EXPORT_VERSION_TOO_NEW', detail: { version: '2.0', supported: '1.0' } })
    })

    it('un formato «v0» pasa por su actualizador y entra, diciéndolo en el informe', async () => {
      const zip = archiveOf(cleanSnapshot(), {
        files: filesOf(),
        info: OTHER_INFO,
        edit: json => {
          const missions = JSON.parse(json['data/missions.json']!).map(({ title, ...m }: { title: string }) => ({ ...m, name: title }))
          return {
            ...json,
            'manifest.json': json['manifest.json']!.replace('"formatVersion": "1.0"', '"formatVersion": "0.3"'),
            'data/missions.json': JSON.stringify(missions),
          }
        },
      })
      const { analysis, report, snap: created } = await importArchive(zip)
      expect(analysis.formatVersion).toBe('0.3')
      expect(report.items).toEqual(
        expect.arrayContaining([{ code: REVIEW_CODES.FORMAT_UPGRADED, entity: 'manifest', ref: null, detail: { from: '0.3' } }])
      )
      expect(created.missions.map(m => m.title)).toEqual(['Primera', 'Segunda', 'Tercera'])
    })

    it('la asignatura, el nivel o la provincia que aquí no se pueden elegir se quitan, con su aviso', async () => {
      const snap = cleanSnapshot()
      snap.class.subject = 'Historia'
      snap.class.educationLevel = 'ESO'
      snap.class.province = 'Atlántida'
      const { analysis, report, snap: created } = await importArchive(archiveOf(snap, { files: filesOf(), info: OTHER_INFO }))
      const unknown = [
        { code: REVIEW_CODES.CLASS_METADATA_UNKNOWN, entity: 'class', ref: null, detail: { field: 'educationLevel', value: 'ESO' } },
        { code: REVIEW_CODES.CLASS_METADATA_UNKNOWN, entity: 'class', ref: null, detail: { field: 'subject', value: 'Historia' } },
        { code: REVIEW_CODES.CLASS_METADATA_UNKNOWN, entity: 'class', ref: null, detail: { field: 'province', value: 'Atlántida' } },
      ]
      expect(analysis.report).toEqual(expect.arrayContaining(unknown))
      expect(report.items).toEqual(expect.arrayContaining(unknown))
      expect(created.class).toMatchObject({ subject: null, educationLevel: null, province: null, language: 'Castellano' })

      // Una asignatura de otro nivel tampoco; la del suyo, sí.
      const other = cleanSnapshot()
      other.class.subject = 'Crecimiento en Armonía'
      const second = await importArchive(archiveOf(other, { files: filesOf(), info: OTHER_INFO }))
      expect(second.snap.class).toMatchObject({ subject: null, educationLevel: 'Educación Secundaria (ESO)', province: 'Madrid' })
    })

    it('avisa si esta instalación no tiene la IA configurada', async () => {
      const zip = archiveOf(cleanSnapshot(), { files: filesOf(), info: OTHER_INFO })
      vi.stubEnv('GOOGLE_API_KEY', '')
      vi.mocked(getAiSettings).mockResolvedValue({
        text: { baseUrl: 'http://localhost:8000', apiKey: 'local-testing-key', model: 'm', reasoningEffort: 'low' },
        image: { baseUrl: 'http://localhost:8000', apiKey: 'local-testing-key', model: 'i' },
      })
      const without = await analyzeImport(await upload(zip))
      expect(without.report[0]).toEqual({ code: REVIEW_CODES.AI_NOT_CONFIGURED, entity: null, ref: null, detail: null })

      vi.mocked(getAiSettings).mockResolvedValue({
        text: { baseUrl: 'https://ia.instituto.example/v1', apiKey: 'clave', model: 'm', reasoningEffort: 'low' },
        image: { baseUrl: 'https://ia.instituto.example/v1', apiKey: 'clave', model: 'i' },
      })
      const withAi = await analyzeImport(await upload(zip))
      expect(codes(withAi.report)).not.toContain(REVIEW_CODES.AI_NOT_CONFIGURED)
    })
  })

  describe('los dos modos', () => {
    /** La clase del formato con la primera misión vencida. */
    const withPastDeadline = () => {
      const snap = cleanSnapshot()
      snap.missions[0]!.deadline = new Date('2020-03-01T10:00:00.000Z')
      return archiveOf(snap, { files: filesOf(), info: OTHER_INFO })
    }

    it('«como clase nueva», sin fechas límite y sin avisos de fechas pasadas', async () => {
      const { analysis, report, snap: created } = await importArchive(withPastDeadline(), 'new')
      // El análisis las da siempre: la pantalla las enseña solo al restaurar.
      expect(codes(analysis.report)).toContain(REVIEW_CODES.DEADLINE_PAST)
      expect(codes(report.items)).not.toContain(REVIEW_CODES.DEADLINE_PAST)
      expect(report.mode).toBe('new')
      expect(created.missions.map(m => m.deadline)).toEqual([null, null, null])
    })

    it('«restaurar», con sus fechas, y las pasadas en el informe', async () => {
      const { report, snap: created } = await importArchive(withPastDeadline(), 'restore')
      expect(report.items).toEqual(
        expect.arrayContaining([
          { code: REVIEW_CODES.DEADLINE_PAST, entity: 'missions', ref: 'm1', detail: { deadline: '2020-03-01T10:00:00.000Z', title: 'Primera' } },
        ])
      )
      expect(created.missions.map(m => m.deadline?.toISOString() ?? null)).toEqual([
        '2020-03-01T10:00:00.000Z',
        DEADLINE.toISOString(),
        null,
      ])
    })

    it('la clase llega de quien importa, sin publicar ni archivar, con código nuevo y con class.imported en su historial', async () => {
      const { id, result } = await importArchive(archiveOf(cleanSnapshot(), { files: filesOf(), info: OTHER_INFO }), 'restore')
      const cls = await prisma.class.findUniqueOrThrow({
        where: { id: result.classId! },
        include: { teachers: true },
      })
      expect(cls).toMatchObject({ name: 'Clase de prueba', archived: false, isTemplate: false, deletedAt: null })
      expect(cls.teachers).toEqual([expect.objectContaining({ userId: f.users.owner.id, isOwner: true })])
      const [log] = await prisma.classActionLog.findMany({ where: { classId: cls.id, action: 'class.imported' } })
      expect(log).toMatchObject({
        actorId: f.users.owner.id,
        entityType: 'class',
        entityId: cls.id,
        metadata: {
          source: 'itakai',
          mode: 'restore',
          transferId: id,
          formatVersion: '1.0',
          appVersion: '0.9.0',
          exportId: expect.any(String),
          warnings: expect.any(Object),
        },
      })
      expect(JSON.stringify(log!.metadata)).not.toMatch(/Clase de prueba|apuntes|uploads/)
      // En el registro del sistema, solo cifras.
      const [system] = await prisma.systemLog.findMany({ where: { category: 'backup', metadata: { path: ['transferId'], equals: id } } })
      expect(system).toMatchObject({ level: 'info', metadata: { source: 'itakai', mode: 'restore', counts: { missions: 3 } } })
      expect(JSON.stringify(system)).not.toMatch(/Clase de prueba|Primera|apuntes/)
      // El fichero subido ya no está.
      expect(await exists(transferFilePath(id, 'upload'))).toBe(false)
    })
  })

  describe('cada aviso dice de qué habla (detail.title)', () => {
    it('en un ZIP de Itakai: la misión, el enigma, la pista, el artículo, el comportamiento o el fichero', async () => {
      const snap = cleanSnapshot()
      const longTitle = `El enigma de ${'muy '.repeat(80)}largo`
      snap.missions[0]!.enigmas[0]!.title = longTitle
      const longHint = `La respuesta ${'empieza por A y '.repeat(80)}sigue`
      snap.missions[0]!.hints[2]!.content = longHint
      snap.shopItems[1]!.name = `Poder de ${'mucho '.repeat(12)}alcance`
      snap.behaviors[0]!.name = `Interrumpe ${'una y otra vez '.repeat(5)}`
      snap.missions[0]!.deadline = new Date('2020-03-01T10:00:00.000Z')
      const zip = archiveOf(snap, {
        files: filesOf({ document: Buffer.from('<html>No soy un PDF</html>') }),
        info: OTHER_INFO,
      })
      const id = await upload(zip)
      const analysis = await analyzeImport(id)
      const find = (code: string, entity: string) => analysis.report.find(i => i.code === code && i.entity === entity)
      expect(find(REVIEW_CODES.TEXT_CLIPPED, 'enigmas')!.detail!.title).toBe(Array.from(longTitle).slice(0, 200).join(''))
      expect(find(REVIEW_CODES.TEXT_CLIPPED, 'hints')!.detail).toMatchObject({ title: longHint.slice(0, 200) })
      expect(find(REVIEW_CODES.TEXT_CLIPPED, 'shop')!.detail).toMatchObject({ title: snap.shopItems[1]!.name })
      expect(find(REVIEW_CODES.TEXT_CLIPPED, 'behaviors')!.detail).toMatchObject({ title: snap.behaviors[0]!.name })
      expect(find(REVIEW_CODES.DEADLINE_PAST, 'missions')!.detail).toMatchObject({ title: 'Primera' })
      // Lo que no habla de una fila (la clase entera) no lleva título.
      expect(analysis.report.filter(i => !i.ref).every(i => i.detail?.title === undefined)).toBe(true)

      // Y el informe que queda en la clase, igual.
      const { ctx } = context(id, analysis, 'restore')
      const report = (await importClassTask(ctx)).report as unknown as ImportReport
      expect(report.items.find(i => i.code === REVIEW_CODES.TEXT_CLIPPED && i.entity === 'enigmas')!.detail!.title).toBe(
        Array.from(longTitle).slice(0, 200).join('')
      )
      // El fichero que no ha pasado sus comprobaciones (eso se ve al importarlo), por su nombre original.
      expect(report.items.find(i => i.code === REVIEW_CODES.FILE_TYPE_MISMATCH)!.detail).toMatchObject({ title: 'apuntes.pdf' })
    })

    it('en una copia de MyClassGame: misiones, tareas y comportamientos; nada del alumnado', async () => {
      const content = await fixture('lo-que-no-trae.json')
      const analysis = await analyzeImport(await upload(content))
      const titled = analysis.report.filter(i => i.detail?.title !== undefined)
      expect(titled.map(i => [i.code, i.entity, i.detail!.title])).toEqual(
        expect.arrayContaining([
          [REVIEW_CODES.MCG_TASK_HIDDEN, 'enigmas', 'Pieza escondida'],
          [REVIEW_CODES.TEAM_MISSION, 'missions', 'Un invento entre todos'],
        ])
      )
      const students = (JSON.parse(content.toString('utf8')).students as { studentName?: string; alias?: string }[])
        .flatMap(student => [student.studentName, student.alias])
        .filter((name): name is string => Boolean(name))
      expect(students.length).toBeGreaterThan(0)
      const text = JSON.stringify(analysis.report)
      for (const name of students) expect(text).not.toContain(name)
    })
  })

  describe('exportar respeta los topes de importar', () => {
    /** Exporta `classId` con el exportador de verdad, como lo haría la tarea. */
    async function exportOf(classId: string) {
      const id = randomUUID()
      taskIds.push(id)
      const ctx: TransferContext = {
        task: { id, kind: 'export', classId, requestedById: f.users.owner.id, options: null, uploadSize: null },
        signal: new AbortController().signal,
        setProgress: vi.fn(async () => {}),
        recordWrittenKey: vi.fn(async () => {}),
      }
      return { ctx, zipPath: transferFilePath(id, 'export') }
    }
    const newClass = (name: string) =>
      prisma.$transaction(tx =>
        createClassWithOwner(tx, { name, invitationCode: randomUUID().slice(0, 6).toUpperCase() }, f.users.owner.id)
      )

    it('una clase con más de lo que admite el formato no se exporta (EXPORT_TOO_LARGE) y no deja ZIP', async () => {
      const cls = await newClass('Demasiadas misiones')
      await prisma.mission.createMany({
        data: Array.from({ length: FORMAT_LIMITS.missions + 1 }, (_, i) => ({ classId: cls.id, title: `M${i}`, orderIndex: i })),
      })
      const { ctx, zipPath } = await exportOf(cls.id)
      await expect(exportClassTask(ctx)).rejects.toMatchObject({ name: 'TransferFailure', code: 'EXPORT_TOO_LARGE' })
      expect(await exists(zipPath)).toBe(false)
    })

    it('un documento grande que comprime mucho va en el ZIP tal cual, y al importarlo llega', async () => {
      const cls = await newClass('Con un documento enorme')
      const mission = await prisma.mission.create({ data: { classId: cls.id, title: 'Con anexos' } })
      const big = Buffer.from(`${'línea de un registro que se repite mucho\n'.repeat(60_000)}`)
      expect(big.length).toBeGreaterThan(FORMAT_LIMITS.compressionCheckedFrom)
      const key = `documents/${randomUUID()}.txt`
      await mkdir(join(UPLOADS_ROOT, 'documents'), { recursive: true })
      await writeFile(join(UPLOADS_ROOT, key), big)
      writtenKeys.push(`/uploads/${key}`)
      await prisma.missionDocument.create({
        data: { missionId: mission.id, name: 'Registro', fileUrl: `/uploads/${key}`, fileName: 'registro.txt', fileSize: big.length, mimeType: 'text/plain' },
      })
      const { ctx, zipPath } = await exportOf(cls.id)
      await exportClassTask(ctx)
      const entries = await readZip(zipPath)
      const entry = entries.find(e => e.name.endsWith('.txt'))!
      expect(entry.compressionMethod).toBe(0)

      const { report, snap } = await importArchive(await readFile(zipPath))
      expect(codes(report.items)).not.toContain(REVIEW_CODES.FILE_TOO_LARGE)
      expect(snap.missions[0]!.documents).toEqual([expect.objectContaining({ name: 'Registro', fileSize: big.length })])
      await rm(zipPath, { force: true })
    })
  })

  describe('medios emojis sueltos y caracteres de control', () => {
    /** Lo que guarda la base de la clase creada, para compararlo con el análisis. */
    const stored = (classId: string) =>
      prisma.class.findUniqueOrThrow({
        where: { id: classId },
        include: { missions: { orderBy: { orderIndex: 'asc' } } },
      })

    it('se quitan al leer el archivo: el análisis y la clase creada dicen lo mismo', async () => {
      const snap = cleanSnapshot()
      // Un título de nivel de 41 caracteres: la norma de los niveles lo corta en 40, sin partir el emoji.
      ;(snap.class.levelConfig as { tiers: { title: string }[] }).tiers.push({
        ...(snap.class.levelConfig as { tiers: { title: string }[] }).tiers[0]!,
        title: `${'x'.repeat(39)}😀😀`,
      })
      const zip = archiveOf(snap, {
        files: filesOf(),
        info: OTHER_INFO,
        edit: json => ({
          ...json,
          'manifest.json': json['manifest.json']!.replace('"version": "0.9.0"', '"version": "0.9.0\\ud800"'),
          'data/class.json': json['data/class.json']!
            .replace('"title": "Aprendiz"', '"title": "Aprendiz \\ud83d"')
            .replace('"name": "Clase de prueba"', '"name": "Clase\\u0000 de prueba \\udc00"'),
          'data/missions.json': json['data/missions.json']!.replace('"Primera"', '"Primera \\ud83d\\u0000"'),
        }),
      })
      const { id, analysis, result } = await importArchive(zip, 'restore')

      expect(analysis.appVersion).toBe('0.9.0')
      expect(analysis.preview.template.name).toBe('Clase de prueba ')
      expect(analysis.preview.template.missions[0]!.title).toBe('Primera ')
      const cls = await stored(result.classId!)
      expect(cls.name).toBe(analysis.preview.template.name)
      expect(cls.missions[0]!.title).toBe(analysis.preview.template.missions[0]!.title)
      expect((cls.levelConfig as { tiers: { title: string }[] }).tiers.map(t => t.title)).toEqual([
        'Aprendiz ',
        `${'x'.repeat(39)}😀`,
      ])
      const [log] = await prisma.classActionLog.findMany({ where: { classId: cls.id, action: 'class.imported' } })
      expect(log!.metadata).toMatchObject({ appVersion: '0.9.0', transferId: id })
    })

    it('también en una copia de MyClassGame', async () => {
      const content = (await fixture('como-el-real.json'))
        .toString('utf8')
        .replace(/"levelDescription":\s*"([^"]*)"/, '"levelDescription": "$1 \\ud83d\\u0000"')
      expect(content).toContain('\\ud83d')
      const id = await upload(Buffer.from(content))
      const analysis = await analyzeImport(id)
      const { ctx } = context(id, analysis, 'new')
      const result = await importClassTask(ctx)
      const cls = await stored(result.classId!)
      const titles = (cls.levelConfig as { tiers: { title: string }[] }).tiers.map(t => t.title)
      expect(titles.join('')).not.toMatch(/[\ud800-\udfff\u0000]/)
    })
  })

  describe('MyClassGame (C3)', () => {
    it('las copias inventadas se analizan y se importan como clase nueva, sin ficheros y sin registrar su contenido', async () => {
      for (const name of ['como-el-real.json', 'lo-que-no-trae.json']) {
        const content = await fixture(name)
        const id = await upload(content)
        const analysis = await analyzeImport(id)
        expect(analysis).toMatchObject({ source: 'myclassgame', modes: ['new'] })
        expect(analysis).not.toHaveProperty('formatVersion')
        expect(analysis.preview.counts.files).toBe(0)
        expect(codes(analysis.report)).toContain(REVIEW_CODES.MCG_STUDENTS_NOT_IMPORTED)

        const { ctx, recorded } = context(id, analysis, 'new')
        const result = await importClassTask(ctx)
        expect(recorded).toEqual([])
        const cls = await prisma.class.findUniqueOrThrow({ where: { id: result.classId! }, include: { missions: true } })
        expect(cls.missions.length).toBe(analysis.preview.counts.missions)
        expect(cls.missions.every(m => m.deadline === null)).toBe(true)

        const [log] = await prisma.classActionLog.findMany({ where: { classId: cls.id, action: 'class.imported' } })
        expect(log!.metadata).toMatchObject({ source: 'myclassgame', mode: 'new', profile: '2026-11' })
        const system = await prisma.systemLog.findMany({ where: { metadata: { path: ['transferId'], equals: id } } })
        expect(system).toHaveLength(1)
        const word = cls.name.split(/\s/)[0]!
        expect(JSON.stringify(system)).not.toContain(word)
        expect(JSON.stringify(log)).not.toContain(word)
      }
    })

    it('una copia de MyClassGame no se restaura: solo como clase nueva', async () => {
      const id = await upload(await fixture('como-el-real.json'))
      const analysis = await analyzeImport(id)
      const { ctx } = context(id, analysis, 'restore')
      await expect(importClassTask(ctx)).rejects.toMatchObject({ name: 'TransferFailure', code: 'IMPORT_MODE_INVALID' })
    })

    it('lo que no es una copia ni un ZIP se rechaza al analizarlo, con su motivo', async () => {
      const cases: [Buffer, string, string][] = [
        [await fixture('alumnado.csv'), 'MCG_NOT_RECOGNIZED', 'students_csv'],
        [Buffer.from('{"hola": "mundo"}'), 'MCG_NOT_RECOGNIZED', 'shape'],
        [Buffer.from([0xff, 0xfe, 0x00, 0x01]), 'MCG_NOT_RECOGNIZED', 'not_json'],
        [await fixture('rota.json'), 'MCG_BROKEN', expect.any(String) as unknown as string],
      ]
      for (const [content, code, reason] of cases) {
        const error = await analyzeImport(await upload(content)).catch(e => e)
        expect(error).toBeInstanceOf(ImportRejectedError)
        expect(error).toMatchObject({ code, detail: expect.objectContaining({ reason }) })
      }
    })
  })

  it('el fichero subido se vuelve a leer al importar: si ya no es lo analizado, no se importa', async () => {
    const id = await upload(archiveOf(cleanSnapshot(), { files: filesOf(), info: OTHER_INFO }))
    const analysis = await analyzeImport(id)
    await writeFile(transferFilePath(id, 'upload'), await fixture('como-el-real.json'))
    const { ctx } = context(id, analysis, 'new')
    await expect(importClassTask(ctx)).rejects.toMatchObject({ code: 'IMPORT_SOURCE_CHANGED' })
  })

  it('si se aborta a mitad de los ficheros, para sin crear la clase', async () => {
    const id = await upload(archiveOf(cleanSnapshot(), { files: filesOf(), info: OTHER_INFO }))
    const analysis = await analyzeImport(id)
    const controller = new AbortController()
    const { ctx, recorded } = context(id, analysis, 'new', controller)
    vi.mocked(ctx.recordWrittenKey).mockImplementation(async key => {
      recorded.push(key)
      writtenKeys.push(key)
      controller.abort()
    })
    const classes = await prisma.class.count({ where: { teacherId: f.users.owner.id } })
    await expect(importClassTask(ctx)).rejects.toMatchObject({ code: 'ABORTED' })
    expect(recorded).toHaveLength(1)
    expect(await prisma.class.count({ where: { teacherId: f.users.owner.id } })).toBe(classes)
  })
})
