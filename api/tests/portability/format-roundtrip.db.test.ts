import { it, expect, beforeAll, afterAll } from 'vitest'
import { describeWithDatabase } from '../helpers/test-db.js'
import { createHash, randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'

/**
 * Ida y vuelta del formato con la base de verdad (guarda 5 de
 * datos-y-formato.md §3.4): una clase sembrada con todo se lee
 * (`readClassSnapshot`), se escribe en el formato v1, se vuelve a leer
 * (`parseExport`) y se crea como clase nueva (`createClassFromSnapshot`). La
 * nueva, leída otra vez y escrita en el formato, es la misma que la original:
 * sin ids ni fechas de fila, que el formato no lleva.
 *
 * Usa Postgres de verdad: necesita TEST_DATABASE_URL (ver tests/helpers/test-db.ts).
 */

import { buildApp, createClassFixture, prisma, type ClassFixture } from '../helpers/class-fixture.js'
import {
  createClassFromSnapshot,
  readClassSnapshot,
  snapshotTransaction,
  type ClassSnapshot,
} from '../../src/modules/portability/snapshot.js'
import { exportEntries, serializeSnapshot } from '../../src/modules/portability/format/serialize.js'
import { parseExport, platformUrlCheck } from '../../src/modules/portability/format/parse.js'
import type { ExportFileInfo, SerializedExport } from '../../src/modules/portability/format/v1.js'
import { REVIEW_CODES } from '../../src/modules/portability/report.js'
import { MISSION_ORDER } from '../../src/utils/mission-order.js'
import { resolveLevelConfig } from '../../src/utils/level-config.js'

const NOW = new Date('2027-01-10T12:00:00.000Z')
const DEADLINE = new Date('2031-05-20T10:00:00.000Z')
const UPLOADED = new Date('2030-01-15T08:30:00.000Z')
const LINK = 'https://example.invalid/lectura'
const HELP_COVER = '/app/ayuda/portada-mapa.svg'
// Niveles a medida, como los guarda la pantalla de niveles (ya resueltos).
const LEVELS = resolveLevelConfig({
  mode: 'custom',
  baseXp: 80,
  exponent: 1.4,
  cap: 6,
  levelXp: [100, 150, 220, 300, 400],
  tiers: [
    { fromLevel: 1, toLevel: 3, title: 'Aprendiz', color: '#336699' },
    { fromLevel: 4, toLevel: 6, title: 'Maestra', color: '#AA3300' },
  ],
})
const RANKING = { types: ['xp', 'missions'], mode: 'top', topN: 3, compare: true, seasonStartedAt: '2026-01-01' }
const SCHEDULE = [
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
]

const sha = (url: string) => createHash('sha256').update(url).digest('hex')

/** Lo que diría el exportador (entrega 5) de cada fichero: los subidos, con una huella inventada. */
function describeFiles(snapshot: ClassSnapshot): Map<string, ExportFileInfo> {
  return new Map(
    snapshot.files.map(({ id, url }): [string, ExportFileInfo] => {
      if (url.startsWith('http')) return [id, { kind: 'link', url }]
      if (url.startsWith('/app/')) return [id, { kind: 'static', path: url }]
      const ext = url.split('.').pop()!
      return [
        id,
        {
          kind: 'file',
          sha256: sha(url),
          size: 1000,
          ext,
          mimeType: ext === 'pdf' ? 'application/pdf' : 'image/png',
          originalName: null,
          missing: false,
        },
      ]
    })
  )
}

describeWithDatabase('el formato v1, ida y vuelta con la base', () => {
  let app: FastifyInstance
  let f: ClassFixture
  let classId: string
  const tag = randomUUID().slice(0, 8)
  const cover = `/uploads/covers/${tag}.png`
  const badgeImage = `/uploads/badges/${tag}.png`
  const docUrl = `/uploads/documents/${tag}.pdf`

  const read = (id: string) => snapshotTransaction(tx => readClassSnapshot(tx, id))

  /** Las misiones de la clase que se hacen por equipos, por su id local (el orden de la instantánea). */
  const teamMissions = async (id: string) => {
    const rows = await prisma.mission.findMany({
      where: { classId: id },
      orderBy: MISSION_ORDER,
      select: { teamSetId: true },
    })
    return rows.flatMap((row, i) => (row.teamSetId ? [`m${i + 1}`] : []))
  }

  const serialize = async (id: string, snapshot: ClassSnapshot) =>
    serializeSnapshot(snapshot, {
      locale: 'es',
      files: describeFiles(snapshot),
      exportId: '00000000-0000-4000-8000-000000000001',
      exportedAt: new Date('2027-01-01T00:00:00.000Z'),
      omitted: {
        teachers: await prisma.classTeacher.count({ where: { classId: id } }),
        teamMissions: await teamMissions(id),
      },
    })

  /**
   * Para comparar: sin el orden de lo que se crea en lote con la misma fecha
   * (la tienda, los comportamientos y los requisitos), que la base desempata
   * por id, y sin lo que no viaja (`omitted`).
   */
  const comparable = ({ manifest, data }: SerializedExport) => {
    const withoutId = <T extends { id: string }>(rows: T[]) =>
      rows.map(({ id: _id, ...row }) => row).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
    const { omitted: _omitted, ...rest } = manifest
    return {
      manifest: rest,
      data: {
        ...data,
        shop: withoutId(data.shop),
        behaviors: withoutId(data.behaviors),
        prerequisites: withoutId(data.prerequisites),
      },
    }
  }

  beforeAll(async () => {
    app = await buildApp(async () => {})
    f = await createClassFixture(app)
    classId = f.classId

    await prisma.class.update({
      where: { id: classId },
      data: {
        name: `Ida y vuelta ${tag}`,
        narrative: 'Una historia con **negritas**',
        schedule: 'Lunes y miércoles',
        backgroundImage: cover,
        subject: 'Historia',
        language: 'Castellano',
        educationLevel: 'ESO',
        province: 'Madrid',
        settings: { mana: false, missionMap: false },
        levelConfig: LEVELS as never,
        rankingConfig: RANKING,
        scheduleConfig: SCHEDULE,
      },
    })
    await prisma.classTeacher.create({
      data: { classId, userId: f.users.other.id, access: 'edit', profile: 'titular' },
    })
    await prisma.classGuide.create({ data: { classId, content: '# Guía\n\nCómo funciona la clase.' } })
    await prisma.shopItem.create({ data: { classId, name: 'Pluma', price: 5 } })
    await prisma.shopItem.create({
      data: { classId, name: 'Poder', price: 30, kind: 'power', manaCost: 2, active: false, lifeRestore: 1 },
    })
    await prisma.shopItem.create({ data: { classId, name: 'Pase', price: 12, usage: 'unlimited' } })
    await prisma.behaviorTemplate.create({ data: { classId, kind: 'positive', name: 'Ayuda', xpDelta: 5, coinDelta: 2 } })
    await prisma.behaviorTemplate.create({ data: { classId, kind: 'negative', name: 'Interrumpe', lifeDelta: 1 } })
    const teamSet = await prisma.teamSet.create({ data: { classId, title: 'Equipos' } })

    const first = await prisma.mission.create({
      data: {
        classId,
        title: 'Primera',
        description: 'La de entrada',
        rarity: 'epica',
        backgroundImage: cover,
        orderIndex: 0,
      },
    })
    const second = await prisma.mission.create({
      data: {
        classId,
        title: 'Segunda',
        status: 'bloqueada',
        deadline: DEADLINE,
        backgroundImage: HELP_COVER,
        teamSetId: teamSet.id,
        orderIndex: 1,
      },
    })
    const third = await prisma.mission.create({
      data: { classId, title: 'Tercera', rarity: 'legendaria', orderIndex: 2 },
    })
    await prisma.missionPrerequisite.createMany({
      data: [
        { missionId: second.id, requiredMissionId: first.id },
        { missionId: third.id, requiredMissionId: first.id },
        { missionId: third.id, requiredMissionId: second.id },
      ],
    })
    await prisma.missionEnigma.createMany({
      data: [
        { missionId: first.id, title: 'A', isOptional: true, coinReward: 4, orderIndex: 0 },
        { missionId: first.id, title: 'B', description: 'Piensa', objectives: ['Leer', 'Resumir'], xpReward: 30, manaReward: 2, orderIndex: 1 },
        { missionId: second.id, title: 'C', xpReward: 10 },
        { missionId: third.id, title: 'D', xpReward: 50 },
      ],
    })
    await prisma.missionHint.create({ data: { missionId: first.id, content: 'Mira el mapa', costType: 'coins', cost: 5, orderIndex: 0 } })
    await prisma.missionHint.create({ data: { missionId: first.id, content: 'Cuenta los pasos', costType: 'xp', cost: 10, orderIndex: 1 } })
    await prisma.missionHint.create({ data: { missionId: first.id, content: 'Empieza por A', costType: 'percent', cost: 20, orderIndex: 2 } })
    await prisma.missionDocument.create({
      data: {
        missionId: first.id,
        name: 'Apuntes',
        description: 'Tema 1',
        fileUrl: docUrl,
        fileName: 'apuntes.pdf',
        fileSize: 2048,
        mimeType: 'application/pdf',
        tags: ['lectura'],
        uploadedAt: UPLOADED,
      },
    })
    await prisma.missionDocument.create({
      data: {
        missionId: first.id,
        name: 'Lectura',
        fileUrl: LINK,
        fileName: 'Lectura',
        fileSize: 0,
        mimeType: 'text/html',
        orderIndex: 1,
        uploadedAt: UPLOADED,
      },
    })
    await prisma.badge.create({
      data: {
        name: 'Cartógrafa',
        description: 'Por abrir el mapa',
        imageUrl: badgeImage,
        rarity: 'epic',
        category: 'missions',
        teacherId: f.users.owner.id,
        missionId: first.id,
      },
    })
  })

  afterAll(async () => {
    await f?.cleanup()
    await app?.close()
  })

  it('una clase con todo se escribe, se lee, se crea y vuelve igual', async () => {
    const original = (await read(classId))!
    const written = await serialize(classId, original)
    const files = exportEntries(written)

    const parsed = parseExport(files, { now: NOW, isPlatformUrl: await platformUrlCheck() })
    // Lo que se dice al importarla: la misión por equipos y el resto del profesorado.
    expect(parsed.report).toEqual([
      { code: REVIEW_CODES.TEAM_MISSION, entity: 'missions', ref: 'm2', detail: null },
      { code: REVIEW_CODES.TEACHERS_NOT_IMPORTED, entity: 'class', ref: null, detail: { teachers: 2 } },
    ])
    expect(parsed.files.map(file => file.uses)).toEqual([['cover'], ['document'], ['badge']])

    // El «almacenamiento» de la prueba: cada fichero del archivo vuelve a su dirección.
    const byHash = new Map(original.files.map(file => [sha(file.url), file.url]))
    const snapshot: ClassSnapshot = {
      ...parsed.snapshot,
      files: [
        ...parsed.snapshot.files,
        ...parsed.files.map(file => ({ id: file.id, url: byHash.get(file.sha256)! })),
      ],
    }
    const { class: created } = await prisma.$transaction(tx =>
      createClassFromSnapshot(tx, snapshot, f.users.other.id, {
        invitationCode: randomUUID().slice(0, 6).toUpperCase(),
      })
    )

    const again = (await read(created.id))!
    const rewritten = await serialize(created.id, again)
    expect(comparable(rewritten)).toEqual(comparable(written))
    // Y la clase nueva es otra: de quien importa, sin equipos ni más profesorado.
    expect(rewritten.manifest.omitted).toEqual({ teachers: 1, teamMissions: [] })

    // Lo que llega, mirado en la base.
    const stored = await prisma.class.findUniqueOrThrow({
      where: { id: created.id },
      include: { guide: true, missions: { include: { badges: true }, orderBy: { orderIndex: 'asc' } } },
    })
    expect(stored).toMatchObject({
      teacherId: f.users.other.id,
      backgroundImage: cover,
      subject: 'Historia',
      language: 'Castellano',
      educationLevel: 'ESO',
      province: 'Madrid',
      schedule: 'Lunes y miércoles',
      scheduleConfig: SCHEDULE,
      levelConfig: LEVELS,
      // Sin la clave de la temporada que se retiró.
      rankingConfig: { types: ['xp', 'missions'], mode: 'top', topN: 3, compare: true },
      guide: { content: '# Guía\n\nCómo funciona la clase.' },
      isTemplate: false,
      archived: false,
    })
    expect(
      stored.missions.map(m => [m.title, m.status, m.deadline?.toISOString() ?? null, m.backgroundImage, m.teamSetId])
    ).toEqual([
      ['Primera', 'activa', null, cover, null],
      ['Segunda', 'bloqueada', DEADLINE.toISOString(), HELP_COVER, null],
      ['Tercera', 'activa', null, null, null],
    ])
    expect(stored.missions[0]!.badges.map(b => [b.name, b.imageUrl, b.teacherId])).toEqual([
      ['Cartógrafa', badgeImage, f.users.other.id],
    ])
  })

  it('«como clase nueva»: las mismas misiones, sin fechas límite', async () => {
    const original = (await read(classId))!
    const parsed = parseExport(exportEntries(await serialize(classId, original)), {
      now: NOW,
      isPlatformUrl: await platformUrlCheck(),
    })
    const { class: created } = await prisma.$transaction(tx =>
      createClassFromSnapshot(tx, parsed.snapshot, f.users.other.id, {
        invitationCode: randomUUID().slice(0, 6).toUpperCase(),
        missions: { deadline: null },
      })
    )
    const missions = await prisma.mission.findMany({
      where: { classId: created.id },
      orderBy: { orderIndex: 'asc' },
      include: { documents: true },
    })
    expect(missions.map(m => [m.title, m.deadline])).toEqual([
      ['Primera', null],
      ['Segunda', null],
      ['Tercera', null],
    ])
    // Sin guardar los ficheros del archivo, solo llega lo que ya tenía dirección: el enlace.
    expect(missions[0]!.documents.map(d => d.fileUrl)).toEqual([LINK])
    expect(missions[1]!.backgroundImage).toBe(HELP_COVER)
  })

  it('un NUL en los textos del archivo (también en la configuración) no rompe la creación de la clase', async () => {
    const original = (await read(classId))!
    const files = exportEntries(await serialize(classId, original))
    const nul = (name: string, change: (json: any) => void) => {
      const json = JSON.parse(files[name]!)
      change(json)
      files[name] = JSON.stringify(json)
    }
    nul('data/class.json', c => {
      c.name = `Con\u0000 NUL ${tag}`
      c.guide.content = 'Guía\u0000'
      c.levelConfig.tiers[0].title = 'Apren\u0000diz'
    })
    nul('data/missions.json', list => {
      list[0].title = 'Pri\u0000mera'
    })
    nul('data/enigmas.json', list => {
      list[1].objectives = ['Leer\u0000', 'Resumir']
    })

    const parsed = parseExport(files, { now: NOW, isPlatformUrl: await platformUrlCheck() })
    const { class: created } = await prisma.$transaction(tx =>
      createClassFromSnapshot(tx, parsed.snapshot, f.users.other.id, {
        invitationCode: randomUUID().slice(0, 6).toUpperCase(),
      })
    )
    const stored = await prisma.class.findUniqueOrThrow({
      where: { id: created.id },
      include: { guide: true, missions: { include: { enigmas: true }, orderBy: { orderIndex: 'asc' } } },
    })
    expect(stored.name).toBe(`Con NUL ${tag}`)
    expect(stored.guide?.content).toBe('Guía')
    expect((stored.levelConfig as { tiers: { title: string }[] }).tiers[0]!.title).toBe('Aprendiz')
    expect(stored.missions[0]!.title).toBe('Primera')
    expect(stored.missions[0]!.enigmas.flatMap(e => e.objectives)).toEqual(['Leer', 'Resumir'])
  })
})
