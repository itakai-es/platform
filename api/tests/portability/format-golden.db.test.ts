import { it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest'
import { describeWithDatabase } from '../helpers/test-db.js'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'

/**
 * Los ficheros de referencia del formato del archivo de una clase (guarda 6 de
 * datos-y-formato.md §3.4): el formato es un contrato, y todo archivo que se
 * descargue con una versión tiene que poder importarse siempre.
 *
 * Por cada versión del formato hay una carpeta en
 * tests/fixtures/portability/v<mayor>.<menor>/ con:
 *  - `class.zip`: un ZIP de verdad, escrito por el exportador de esa versión
 *    (`exportClassTask`) a partir de una clase de prueba sembrada con todo
 *    (`seedReferenceClass`, sin datos de nadie): portada, guía, horario,
 *    datos generales, niveles a medida, ranking, misiones activas y
 *    bloqueadas, con fecha pasada y futura, por equipos, con requisitos,
 *    pistas de los tres tipos, documentos (subido, enlace y uno que ya
 *    faltaba), insignias (subida y de serie), tienda y comportamientos;
 *  - `expected.json`: lo que tiene que dar al importarlo, escrito al crear el
 *    fichero y revisado a mano.
 *
 * Esta prueba importa cada uno con el importador de hoy, en los dos modos, y
 * lo compara con lo esperado. La clase tiene que llegar igual: un formato más
 * nuevo puede añadir campos (que llegan con su valor por defecto), pero lo que
 * ya estaba no puede cambiar. El informe se compara entero: si un cambio
 * futuro lo hace distinto, se decide y se cambia aquí a mano, con su porqué.
 *
 * LOS FICHEROS DE REFERENCIA DE VERSIONES VIEJAS NO SE BORRAN NUNCA, NI SE
 * REGENERAN. Cada versión nueva del formato añade el suyo y deja los demás como
 * están: se escribe con la última prueba de este fichero, que solo corre a mano
 * y nunca pisa una carpeta que ya exista:
 *
 *   PORTABILITY_WRITE_REFERENCE=1 TEST_DATABASE_URL=… npx vitest run tests/portability/format-golden.db.test.ts
 *
 * (antes, sube la versión en format/v1.ts y añade a `seedReferenceClass` lo
 * que trae de nuevo). Después se revisa `expected.json` a mano.
 *
 * Usa Postgres de verdad (TEST_DATABASE_URL) y escribe ficheros de verdad en
 * `uploads/`, que borra al acabar.
 */

import { buildApp, createClassFixture, prisma, type ClassFixture } from '../helpers/class-fixture.js'
import { exportClassTask } from '../../src/modules/portability/class-export.js'
import {
  analyzeImport,
  importClassTask,
  type ImportAnalysis,
  type ImportMode,
  type ImportReport,
} from '../../src/modules/portability/class-import.js'
import { FORMAT_VERSION_STRING } from '../../src/modules/portability/format/v1.js'
import { readClassSnapshot, snapshotTransaction, type ClassSnapshot } from '../../src/modules/portability/snapshot.js'
import type { ReviewItem } from '../../src/modules/portability/report.js'
import { UPLOADS_ROOT } from '../../src/modules/storage/storage.service.js'
import { createTransferFile, transferFilePath } from '../../src/modules/storage/transfer-files.js'
import type { TransferContext } from '../../src/modules/transfers/transfer-handlers.js'

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), '../fixtures/portability')
const WRITE = process.env.PORTABILITY_WRITE_REFERENCE === '1'

/** Las carpetas de referencia que hay, de la versión más vieja a la más nueva. */
const VERSIONS = existsSync(FIXTURES)
  ? readdirSync(FIXTURES)
      .filter(name => /^v\d+\.\d+$/.test(name))
      .sort((a, b) => {
        const [am, an] = a.slice(1).split('.').map(Number)
        const [bm, bn] = b.slice(1).split('.').map(Number)
        return am! - bm! || an! - bn!
      })
  : []

const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex')

/** Un fichero guardado en esta instalación, descrito por lo que es y no por su dirección, que es nueva en cada importación. */
interface StoredFile {
  folder: string
  ext: string
  sha256: string
  size: number
}

/** Lo que tiene que dar el fichero de referencia de una versión. */
interface Expected {
  about: string
  analysis: {
    source: ImportAnalysis['source']
    formatVersion: string
    appVersion: string
    modes: ImportMode[]
    counts: ImportAnalysis['preview']['counts']
    missions: string[]
    report: ReviewItem[]
  }
  /** El informe de la clase importada en cada modo. */
  reports: Record<ImportMode, ReviewItem[]>
  /**
   * La clase importada al restaurar, tal cual («como clase nueva» es la misma
   * sin fechas límite), leída de la base: con cada fichero descrito por lo que
   * es, sin ids ni fechas de fila.
   */
  class: unknown
}

/** El informe en un orden fijo, para comparar lo que dice y no en qué orden lo dice. */
const sorted = (items: readonly ReviewItem[]) =>
  [...items].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))

// ---- La clase de prueba con todo ----

// Ficheros pequeños, con la firma de su tipo: lo que comprueba el importador.
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from(Array.from({ length: 600 }, (_, i) => (i * 7919) % 251)),
])
const PDF = Buffer.from(`%PDF-1.4\n${'Apuntes de la primera misión. '.repeat(40)}\n%%EOF\n`)
const TXT = Buffer.from('Lecturas para la prueba:\n- El viaje del héroe\n- Mapas antiguos\n')
const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#336699"/></svg>'
)

/**
 * Siembra en la clase de `f` una clase de prueba con todo lo que lleva el
 * formato de esta versión, y escribe sus ficheros en `uploads/` (las rutas, en
 * `written`, para borrarlos). Sin datos de nadie: nombres y textos inventados.
 */
async function seedReferenceClass(f: ClassFixture, written: Set<string>): Promise<string> {
  const classId = f.classId
  const put = async (folder: string, ext: string, data: Buffer | null) => {
    const key = `${folder}/${randomUUID()}.${ext}`
    if (data) {
      const path = join(UPLOADS_ROOT, key)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, data)
      written.add(path)
    }
    return `/uploads/${key}`
  }
  const cover = await put('covers', 'png', PNG)
  const missionCover = await put('covers', 'png', PNG)
  const pdf = await put('documents', 'pdf', PDF)
  const txt = await put('documents', 'txt', TXT)
  // Ya faltaba en la clase de origen: viaja como ausente.
  const lost = await put('documents', 'pdf', null)
  const badgeImage = await put('badges', 'svg', SVG)

  await prisma.class.update({
    where: { id: classId },
    data: {
      name: 'Clase de referencia',
      narrative: '# La isla del faro\n\nUna tripulación busca el faro perdido.',
      schedule: 'Lunes y miércoles, de 9 a 10',
      backgroundImage: cover,
      subject: 'Geografía e Historia',
      language: 'Castellano',
      educationLevel: 'Educación Secundaria (ESO)',
      province: 'Madrid',
      // Archivada: se exporta igual, y llega sin archivar.
      archived: true,
      settings: { sounds: false, missionMap: true },
      levelConfig: {
        mode: 'custom',
        baseXp: 80,
        exponent: 1.4,
        cap: 4,
        levelXp: [100, 150, 220],
        tiers: [
          { fromLevel: 1, toLevel: 2, title: 'Grumete', color: '#336699' },
          { fromLevel: 3, toLevel: 4, title: 'Capitana', color: '#AA3300' },
        ],
      },
      rankingConfig: { types: ['xp', 'missions'], mode: 'top', topN: 3, compare: true },
      scheduleConfig: [
        {
          freq: 'weekly',
          interval: 1,
          weekdays: [0, 2],
          start: '09:00',
          end: '10:00',
          startDate: '2026-09-08',
          ends: { type: 'never' },
          overrides: { '2026-10-12': 'off' },
        },
        // Un día suelto que ya pasó: al importar, al informe.
        {
          freq: 'none',
          interval: 1,
          weekdays: [],
          start: '12:00',
          end: '13:00',
          startDate: '2020-03-02',
          ends: { type: 'never' },
          overrides: {},
        },
      ],
    },
  })
  await prisma.classGuide.create({ data: { classId, content: '# Guía\n\nCada misión se entrega en su enigma.' } })
  // Dos personas dan la clase: el archivo lo cuenta, pero no las lleva.
  await prisma.classTeacher.create({ data: { classId, userId: f.users.other.id, access: 'read', profile: 'practicas' } })

  await prisma.shopItem.create({
    data: { classId, name: 'Pista extra', description: 'Una pista más en cualquier misión', price: 20 },
  })
  await prisma.shopItem.create({
    data: { classId, name: 'Elegir sitio', description: 'Para una sesión', price: 50, active: false, usage: 'unlimited' },
  })
  await prisma.shopItem.create({
    data: { classId, name: 'Escudo', description: 'Recupera vida', price: 80, kind: 'power', manaCost: 3, lifeRestore: 10 },
  })
  await prisma.behaviorTemplate.create({
    data: { classId, kind: 'positive', name: 'Ayuda a otra persona', description: 'En clase', xpDelta: 10, coinDelta: 5 },
  })
  await prisma.behaviorTemplate.create({
    data: { classId, kind: 'negative', name: 'Llega tarde', description: 'Sin avisar', lifeDelta: -10, manaDelta: -1 },
  })

  const teamSet = await prisma.teamSet.create({ data: { classId, title: 'Tripulaciones' } })
  const mission = (data: Omit<Parameters<typeof prisma.mission.create>[0]['data'], 'classId'>) =>
    prisma.mission.create({ data: { classId, ...data } as never })
  const first = await mission({
    title: 'La llamada',
    description: 'Lee el mensaje de la botella.',
    rarity: 'comun',
    backgroundImage: missionCover,
    orderIndex: 0,
  })
  const second = await mission({
    title: 'El viaje',
    description: 'Navega por equipos hasta la isla.',
    rarity: 'rara',
    deadline: new Date('2099-06-15T10:00:00.000Z'),
    backgroundImage: '/app/ayuda/mision.svg',
    teamSetId: teamSet.id,
    orderIndex: 1,
  })
  const third = await mission({
    title: 'La prueba',
    description: 'Descifra el mapa del faro.',
    status: 'bloqueada',
    rarity: 'epica',
    deadline: new Date('2020-05-20T10:00:00.000Z'),
    orderIndex: 2,
  })
  const fourth = await mission({
    title: 'El regreso',
    description: null,
    rarity: 'legendaria',
    backgroundImage: cover,
    orderIndex: 3,
  })
  await prisma.missionPrerequisite.createMany({
    data: [
      { missionId: second.id, requiredMissionId: first.id },
      { missionId: third.id, requiredMissionId: first.id },
      { missionId: third.id, requiredMissionId: second.id },
    ],
  })

  const enigma = (missionId: string, data: Record<string, unknown>) =>
    prisma.missionEnigma.create({ data: { missionId, ...data } as never })
  await enigma(first.id, {
    title: 'Abre la botella',
    description: 'Cuenta qué dice el mensaje.',
    objectives: ['Leer el mensaje', 'Resumirlo en tres frases'],
    xpReward: 40,
    coinReward: 10,
    manaReward: 1,
    orderIndex: 0,
  })
  await enigma(first.id, {
    title: 'Dibuja la botella',
    objectives: [],
    isOptional: true,
    xpReward: 20,
    orderIndex: 1,
  })
  await enigma(second.id, { title: 'Traza la ruta', objectives: ['Usar la escala'], xpReward: 60, coinReward: 15, orderIndex: 0 })
  await enigma(third.id, { title: 'Descifra el mapa', objectives: [], xpReward: 80, manaReward: 2, orderIndex: 0 })
  await enigma(fourth.id, { title: 'Cuenta el viaje', objectives: ['Escribir el diario'], xpReward: 100, orderIndex: 0 })

  await prisma.missionHint.createMany({
    data: [
      { missionId: first.id, content: 'Mira el sello del corcho', costType: 'coins', cost: 5, orderIndex: 0 },
      { missionId: first.id, content: 'El mensaje está al revés', costType: 'xp', cost: 10, orderIndex: 1 },
      { missionId: third.id, content: 'El norte está abajo', costType: 'percent', cost: 20, orderIndex: 0 },
    ],
  })

  const uploadedAt = new Date('2026-11-02T08:30:00.000Z')
  const document = (missionId: string, data: Record<string, unknown>) =>
    prisma.missionDocument.create({ data: { missionId, uploadedAt, ...data } as never })
  await document(first.id, {
    name: 'Apuntes',
    description: 'Para leer antes de empezar',
    fileUrl: pdf,
    fileName: 'apuntes.pdf',
    fileSize: PDF.length,
    mimeType: 'application/pdf',
    tags: ['lectura', 'inicio'],
    orderIndex: 0,
  })
  await document(first.id, {
    name: 'Mapa en línea',
    fileUrl: 'https://example.org/mapa',
    fileName: 'Mapa en línea',
    fileSize: 0,
    mimeType: 'text/html',
    orderIndex: 1,
  })
  await document(second.id, {
    name: 'Lecturas',
    fileUrl: txt,
    fileName: 'lecturas.txt',
    fileSize: TXT.length,
    mimeType: 'text/plain',
    orderIndex: 0,
  })
  await document(third.id, {
    name: 'Perdido',
    fileUrl: lost,
    fileName: 'perdido.pdf',
    fileSize: 10,
    mimeType: 'application/pdf',
    orderIndex: 0,
  })

  await prisma.badge.create({
    data: {
      name: 'Lectora de botellas',
      description: 'Completó la llamada',
      teacherId: f.users.owner.id,
      missionId: first.id,
      imageUrl: badgeImage,
      rarity: 'rare',
      category: 'missions',
    },
  })
  await prisma.badge.create({
    data: {
      name: 'Campeona del viaje',
      teacherId: f.users.owner.id,
      missionId: second.id,
      imageUrl: '/badges/campeon-olimpico.svg',
    },
  })
  return classId
}

describeWithDatabase('los ficheros de referencia del formato', () => {
  let app: FastifyInstance
  let f: ClassFixture
  const written = new Set<string>()
  const taskIds: string[] = []

  /** El contexto que el ejecutor daría a una tarea. */
  function context(task: TransferContext['task']): TransferContext {
    return {
      task,
      signal: new AbortController().signal,
      setProgress: vi.fn(async () => {}),
      recordWrittenKey: vi.fn(async (key: string) => {
        written.add(join(UPLOADS_ROOT, key.replace(/^\/uploads\//, '')))
      }),
    }
  }

  /** Deja `zip` como el fichero subido de una tarea nueva. */
  async function upload(zip: string) {
    const id = randomUUID()
    taskIds.push(id)
    await copyFile(zip, await createTransferFile(id, 'upload'))
    return id
  }

  /** Un fichero de la clase importada: lo que es, o la dirección tal cual si no se ha guardado aquí (un enlace, una ruta de serie). */
  async function describeFile(snap: ClassSnapshot, ref: string | null): Promise<StoredFile | string | null> {
    if (!ref) return null
    const url = snap.files.find(file => file.id === ref)?.url
    if (!url) throw new Error(`Referencia sin dirección: ${ref}`)
    const local = /^\/uploads\/(.+)\/[^/]+\.([a-z0-9]+)$/.exec(url)
    if (!local) return url
    const data = await readFile(join(UPLOADS_ROOT, url.replace(/^\/uploads\//, '')))
    return { folder: local[1]!, ext: local[2]!, sha256: sha(data), size: data.length }
  }

  /** La clase importada, para comparar: sin ids ni direcciones nuevas, con fechas en texto. */
  async function describeClass(classId: string) {
    const snap = (await snapshotTransaction(tx => readClassSnapshot(tx, classId)))!
    const file = (ref: string | null) => describeFile(snap, ref)
    const described = {
      class: { ...snap.class, backgroundImage: await file(snap.class.backgroundImage) },
      guide: snap.guide,
      shopItems: snap.shopItems,
      behaviors: snap.behaviors,
      missions: await Promise.all(
        snap.missions.map(async m => ({
          ...m,
          backgroundImage: await file(m.backgroundImage),
          documents: await Promise.all(m.documents.map(async d => ({ ...d, fileUrl: await file(d.fileUrl) }))),
          badge: m.badge ? { ...m.badge, imageUrl: await file(m.badge.imageUrl) } : null,
        }))
      ),
      // Sin orden propio: se crean en lote.
      prerequisites: [...snap.prerequisites].sort((a, b) =>
        `${a.missionId} ${a.requiredMissionId}`.localeCompare(`${b.missionId} ${b.requiredMissionId}`)
      ),
      teamMissions: snap.teamMissions ?? [],
    }
    return JSON.parse(JSON.stringify(described)) as Record<string, unknown> & { missions: { deadline: string | null }[] }
  }

  /** Analiza el ZIP e impórtalo en un modo: el análisis, el informe y la clase que deja. */
  async function importZip(zip: string, mode: ImportMode) {
    const id = await upload(zip)
    const analysis = await analyzeImport(id)
    const result = await importClassTask(
      context({
        id,
        kind: 'import',
        classId: null,
        requestedById: f.users.owner.id,
        options: { analysis, mode } as never,
        uploadSize: null,
      })
    )
    return { analysis, classId: result.classId!, report: result.report as unknown as ImportReport }
  }

  beforeAll(async () => {
    app = await buildApp(async () => {})
    f = await createClassFixture(app)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  afterAll(async () => {
    await f?.cleanup()
    await app?.close()
    for (const path of written) await rm(path, { force: true })
    for (const id of taskIds) {
      await rm(transferFilePath(id, 'upload'), { force: true })
      await rm(transferFilePath(id, 'export'), { force: true })
    }
  })

  it.skipIf(WRITE)('hay uno de la versión actual del formato, y ninguno de una más nueva', () => {
    expect(VERSIONS).toContain(`v${FORMAT_VERSION_STRING}`)
    expect(VERSIONS.at(-1)).toBe(`v${FORMAT_VERSION_STRING}`)
  })

  for (const version of VERSIONS) {
    const dir = join(FIXTURES, version)
    const zip = join(dir, 'class.zip')
    const expected = JSON.parse(readFileSync(join(dir, 'expected.json'), 'utf8')) as Expected

    it(`${version}: se analiza como se espera`, async () => {
      // La IA, configurada: si no, el informe lo diría (y eso es de la instalación, no del archivo).
      vi.stubEnv('GOOGLE_API_KEY', 'referencia')
      const analysis = await analyzeImport(await upload(zip))
      expect({
        source: analysis.source,
        formatVersion: analysis.formatVersion,
        appVersion: analysis.appVersion,
        modes: analysis.modes,
      }).toEqual({
        source: expected.analysis.source,
        formatVersion: expected.analysis.formatVersion,
        appVersion: expected.analysis.appVersion,
        modes: expected.analysis.modes,
      })
      expect(analysis.preview.counts).toMatchObject(expected.analysis.counts)
      expect(analysis.preview.template.missions.map(m => m.title)).toEqual(expected.analysis.missions)
      expect(sorted(analysis.report)).toEqual(sorted(expected.analysis.report))
    })

    it(`${version}: al restaurar llega la clase esperada, tal cual, con sus fechas`, async () => {
      vi.stubEnv('GOOGLE_API_KEY', 'referencia')
      const { classId, report } = await importZip(zip, 'restore')
      expect(await describeClass(classId)).toMatchObject(expected.class as object)
      expect(sorted(report.items)).toEqual(sorted(expected.reports.restore))
      expect(report).toMatchObject({ source: 'itakai', mode: 'restore', formatVersion: expected.analysis.formatVersion })
    })

    it(`${version}: como clase nueva llega la misma clase, sin fechas límite`, async () => {
      vi.stubEnv('GOOGLE_API_KEY', 'referencia')
      const { classId, report } = await importZip(zip, 'new')
      const restored = expected.class as { missions: { deadline: string | null }[] }
      expect(await describeClass(classId)).toMatchObject({
        ...restored,
        missions: restored.missions.map(m => ({ ...m, deadline: null })),
      })
      expect(sorted(report.items)).toEqual(sorted(expected.reports.new))

      // Una clase nueva de quien importa: sin archivar, sin publicar, con código propio y sola.
      const cls = await prisma.class.findUniqueOrThrow({
        where: { id: classId },
        select: { archived: true, isTemplate: true, invitationCode: true, teacherId: true, deletedAt: true },
      })
      expect(cls).toMatchObject({ archived: false, isTemplate: false, teacherId: f.users.owner.id, deletedAt: null })
      expect(cls.invitationCode).toMatch(/^[A-Z0-9_-]{6}$/)
      expect(await prisma.classTeacher.count({ where: { classId } })).toBe(1)
      const log = await prisma.classActionLog.findFirst({ where: { classId, action: 'class.imported' } })
      expect(log?.metadata).toMatchObject({ source: 'itakai', mode: 'new', formatVersion: expected.analysis.formatVersion })
    })
  }

  it.skipIf(!WRITE)('escribe el fichero de referencia de la versión actual (solo a mano, y nunca encima de otro)', async () => {
    const dir = join(FIXTURES, `v${FORMAT_VERSION_STRING}`)
    if (existsSync(dir)) {
      throw new Error(`${dir} ya existe: los ficheros de referencia de una versión no se regeneran nunca`)
    }
    vi.stubEnv('GOOGLE_API_KEY', 'referencia')

    // Exportar la clase sembrada con el exportador de verdad.
    const classId = await seedReferenceClass(f, written)
    const exportId = randomUUID()
    taskIds.push(exportId)
    await exportClassTask(
      context({ id: exportId, kind: 'export', classId, requestedById: f.users.owner.id, options: null, uploadSize: null })
    )
    await mkdir(dir, { recursive: true })
    const zip = join(dir, 'class.zip')
    await copyFile(transferFilePath(exportId, 'export'), zip)

    // Lo que da al importarlo hoy, para revisarlo a mano.
    const restored = await importZip(zip, 'restore')
    const created = await importZip(zip, 'new')
    const expected: Expected = {
      about:
        'Lo que tiene que dar class.zip al importarlo. No se regenera nunca: ver tests/portability/format-golden.db.test.ts.',
      analysis: {
        source: restored.analysis.source,
        formatVersion: restored.analysis.formatVersion!,
        appVersion: restored.analysis.appVersion!,
        modes: restored.analysis.modes,
        counts: restored.analysis.preview.counts,
        missions: restored.analysis.preview.template.missions.map(m => m.title),
        report: restored.analysis.report,
      },
      reports: { restore: restored.report.items, new: created.report.items },
      class: await describeClass(restored.classId),
    }
    await writeFile(join(dir, 'expected.json'), `${JSON.stringify(expected, null, 2)}\n`)
  })
})
