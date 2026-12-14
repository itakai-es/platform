import { it, expect, beforeAll, afterAll, describe } from 'vitest'
import { describeWithDatabase } from '../helpers/test-db.js'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'

/**
 * La instantánea de una clase (portability/snapshot.ts): se lee de la base con
 * todo el diseño (también lo que hoy no lleva ninguna copia: la guía, el
 * horario, los metadatos, los documentos y la insignia de cada misión), sin un
 * solo id ni autor de la instalación, con ids locales y referencias a ficheros;
 * y se vuelve a crear como clase nueva, fiel a la original.
 *
 * Usa Postgres de verdad: necesita TEST_DATABASE_URL (ver tests/helpers/test-db.ts).
 */

import { buildApp, createClassFixture, prisma, type ClassFixture } from '../helpers/class-fixture.js'
import {
  createClassFromSnapshot,
  isSerializationFailure,
  readClassSnapshot,
  snapshotTransaction,
  type ClassSnapshot,
} from '../../src/modules/portability/snapshot.js'
import { createClassWithOwner } from '../../src/utils/class-owner.js'
import { resolveRankingConfig } from '../../src/utils/ranking-config.js'

const COVER = '/uploads/covers/portada-instantanea.png'
const BADGE_IMAGE = '/uploads/badges/insignia-instantanea.png'
const LINK = 'https://example.invalid/lectura'
const DEADLINE = new Date('2031-05-20T10:00:00.000Z')
const UPLOADED = new Date('2030-01-15T08:30:00.000Z')
const LEVELS = { mode: 'curve', baseXp: 150, exponent: 1.5, cap: 20, tiers: [] }
const RANKING = { types: ['xp'], mode: 'top', topN: 5, compare: null, seasonStartedAt: '2026-01-01' }
const SCHEDULE = [
  {
    freq: 'weekly',
    interval: 1,
    weekdays: [1, 3],
    start: '09:00',
    end: '10:00',
    startDate: '2026-09-08',
    ends: { type: 'never' },
    overrides: {},
  },
]

describeWithDatabase('la instantánea de una clase', () => {
  let app: FastifyInstance
  let f: ClassFixture
  let classId: string
  const tag = randomUUID().slice(0, 8)
  const fileUrl = `/uploads/documents/${randomUUID()}.pdf`
  /** Ids de la instalación que no pueden salir en la instantánea. */
  const sourceIds: string[] = []

  const read = (id: string, parts?: Parameters<typeof readClassSnapshot>[2]) =>
    prisma.$transaction(tx => readClassSnapshot(tx, id, parts))

  const create = (snapshot: ClassSnapshot) =>
    prisma.$transaction(tx =>
      createClassFromSnapshot(tx, snapshot, f.users.other.id, {
        invitationCode: randomUUID().slice(0, 6).toUpperCase(),
      })
    )

  beforeAll(async () => {
    app = await buildApp(async () => {})
    f = await createClassFixture(app)
    classId = f.classId
    sourceIds.push(classId, f.users.owner.id)

    await prisma.class.update({
      where: { id: classId },
      data: {
        name: `Instantánea ${tag}`,
        narrative: 'Una historia',
        schedule: 'Lunes y miércoles',
        backgroundImage: COVER,
        subject: 'Historia',
        language: 'Castellano',
        educationLevel: 'ESO',
        province: 'Madrid',
        settings: { mana: false },
        levelConfig: LEVELS,
        rankingConfig: RANKING,
        scheduleConfig: SCHEDULE,
      },
    })
    await prisma.classGuide.create({ data: { classId, content: 'La guía' } })
    await prisma.shopItem.create({ data: { classId, name: 'Pluma', price: 5 } })
    await prisma.shopItem.create({
      data: { classId, name: 'Poder', price: 30, kind: 'power', manaCost: 2, active: false },
    })
    await prisma.behaviorTemplate.create({
      data: { classId, kind: 'negative', name: 'Interrumpe', lifeDelta: 1 },
    })

    // Una agrupación de equipos: no viaja, ni la misión dice que es por equipos.
    const teamSet = await prisma.teamSet.create({ data: { classId, title: 'Equipos' } })

    // La segunda en crearse va primero en el orden; pide la otra en el mapa, así
    // que la primera de la progresión es la que se creó después.
    const second = await prisma.mission.create({
      data: { classId, title: 'Segunda', orderIndex: 1, teamSetId: teamSet.id },
    })
    const first = await prisma.mission.create({
      data: {
        classId,
        title: 'Primera',
        description: 'La de entrada',
        status: 'bloqueada',
        rarity: 'epica',
        deadline: DEADLINE,
        backgroundImage: COVER,
        orderIndex: 0,
      },
    })
    await prisma.missionPrerequisite.create({
      data: { missionId: second.id, requiredMissionId: first.id },
    })
    const enigmaB = await prisma.missionEnigma.create({
      data: { missionId: first.id, title: 'B', objectives: ['Leer'], xpReward: 30, orderIndex: 1 },
    })
    const enigmaA = await prisma.missionEnigma.create({
      data: { missionId: first.id, title: 'A', isOptional: true, coinReward: 4, orderIndex: 0 },
    })
    const hint = await prisma.missionHint.create({
      data: { missionId: first.id, content: 'Mira el mapa', costType: 'percent', cost: 20 },
    })
    const doc = await prisma.missionDocument.create({
      data: {
        missionId: first.id,
        name: 'Apuntes',
        fileUrl,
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
    // Dos insignias de antes en la misma misión: va la más antigua.
    const oldest = await prisma.badge.create({
      data: {
        name: 'Cartógrafa',
        imageUrl: BADGE_IMAGE,
        rarity: 'epic',
        category: 'social',
        teacherId: f.users.owner.id,
        missionId: first.id,
        createdAt: new Date('2026-01-01T00:00:00Z'),
      },
    })
    await prisma.badge.create({
      data: { name: 'De sobra', teacherId: f.users.owner.id, missionId: first.id },
    })
    await prisma.studentBadge.create({ data: { studentId: f.users.student.id, badgeId: oldest.id } })
    sourceIds.push(first.id, second.id, enigmaA.id, enigmaB.id, hint.id, doc.id, oldest.id, teamSet.id)
  })

  afterAll(async () => {
    await f?.cleanup()
    await app?.close()
  })

  it('lleva todo el diseño, con ids locales y referencias a ficheros, sin nada de la instalación', async () => {
    const snapshot = await read(classId)

    expect(snapshot).toEqual({
      class: {
        name: `Instantánea ${tag}`,
        narrative: 'Una historia',
        schedule: 'Lunes y miércoles',
        backgroundImage: 'f1',
        subject: 'Historia',
        language: 'Castellano',
        educationLevel: 'ESO',
        province: 'Madrid',
        settings: { mana: false },
        levelConfig: LEVELS,
        rankingConfig: RANKING,
        scheduleConfig: SCHEDULE,
      },
      guide: { content: 'La guía' },
      shopItems: [
        expect.objectContaining({ name: 'Pluma', price: 5, kind: 'reward', active: true }),
        expect.objectContaining({ name: 'Poder', kind: 'power', manaCost: 2, active: false }),
      ],
      behaviors: [
        {
          kind: 'negative',
          name: 'Interrumpe',
          description: '',
          xpDelta: 0,
          coinDelta: 0,
          manaDelta: 0,
          lifeDelta: 1,
        },
      ],
      missions: [
        {
          id: 'm1',
          title: 'Primera',
          description: 'La de entrada',
          status: 'bloqueada',
          rarity: 'epica',
          deadline: DEADLINE,
          // La misma portada que la clase: el mismo fichero, una sola vez.
          backgroundImage: 'f1',
          orderIndex: 0,
          enigmas: [
            {
              title: 'A',
              description: null,
              objectives: [],
              isOptional: true,
              xpReward: 0,
              coinReward: 4,
              manaReward: 0,
              orderIndex: 0,
            },
            {
              title: 'B',
              description: null,
              objectives: ['Leer'],
              isOptional: false,
              xpReward: 30,
              coinReward: 0,
              manaReward: 0,
              orderIndex: 1,
            },
          ],
          hints: [{ content: 'Mira el mapa', orderIndex: 0, costType: 'percent', cost: 20 }],
          documents: [
            {
              name: 'Apuntes',
              description: null,
              fileUrl: 'f2',
              fileName: 'apuntes.pdf',
              fileSize: 2048,
              mimeType: 'application/pdf',
              tags: ['lectura'],
              orderIndex: 0,
              uploadedAt: UPLOADED,
            },
            expect.objectContaining({ name: 'Lectura', fileUrl: 'f3', orderIndex: 1 }),
          ],
          badge: {
            name: 'Cartógrafa',
            description: null,
            imageUrl: 'f4',
            rarity: 'epic',
            category: 'social',
          },
        },
        expect.objectContaining({
          id: 'm2',
          title: 'Segunda',
          backgroundImage: null,
          enigmas: [],
          hints: [],
          documents: [],
          badge: null,
        }),
      ],
      prerequisites: [{ missionId: 'm2', requiredMissionId: 'm1' }],
      files: [
        { id: 'f1', url: COVER },
        { id: 'f2', url: fileUrl },
        { id: 'f3', url: LINK },
        { id: 'f4', url: BADGE_IMAGE },
      ],
      // Solo qué misiones eran por equipos, por su id local: los equipos no viajan.
      teamMissions: ['m2'],
    })

    // Ni un id, ni un autor, ni la agrupación de equipos.
    const json = JSON.stringify(snapshot)
    for (const id of sourceIds) expect(json).not.toContain(id)
    expect(json).not.toContain('teamSetId')
    expect(json).not.toContain('invitationCode')
  })

  it('solo lee lo que se pide además de los campos de la clase', async () => {
    const snapshot = await read(classId, {
      guide: false,
      shop: false,
      documents: false,
      badges: false,
    })
    expect(snapshot).toMatchObject({
      class: { scheduleConfig: SCHEDULE, subject: 'Historia' },
      guide: null,
      shopItems: [],
      behaviors: [expect.objectContaining({ name: 'Interrumpe' })],
      files: [{ id: 'f1', url: COVER }],
    })
    expect(snapshot!.missions.map(m => [m.id, m.documents, m.badge])).toEqual([
      ['m1', [], null],
      ['m2', [], null],
    ])

    const bare = await read(classId, { missions: false, behaviors: false })
    expect(bare).toMatchObject({ missions: [], prerequisites: [], behaviors: [] })
    expect(await read(randomUUID())).toBeNull()
  })

  it('se vuelve a crear fiel: otra clase de quien la crea, con todo lo que trae', async () => {
    const snapshot = (await read(classId))!
    const { class: created, missionIds } = await create(snapshot)

    expect(created).toMatchObject({
      teacherId: f.users.other.id,
      isTemplate: false,
      archived: false,
      recommendedAt: null,
    })
    expect(created.invitationCode).not.toBe(
      (await prisma.class.findUniqueOrThrow({ where: { id: classId } })).invitationCode
    )
    expect([...missionIds.keys()]).toEqual(['m1', 'm2'])

    // Leída otra vez, es la misma instantánea; el ranking, sin claves de antes.
    // La tienda se crea de una vez, con la misma fecha: se compara sin su orden.
    const byName = (items: ClassSnapshot['shopItems']) =>
      [...items].sort((a, b) => a.name.localeCompare(b.name))
    const again = (await read(created.id))!
    // Las misiones llegan individuales: ya ninguna es por equipos.
    expect({ ...again, shopItems: byName(again.shopItems) }).toEqual({
      ...snapshot,
      class: { ...snapshot.class, rankingConfig: resolveRankingConfig(RANKING) },
      shopItems: byName(snapshot.shopItems),
      teamMissions: [],
    })

    // Con quien la crea como único profesor y como autor de la insignia, sin nadie que la tenga.
    expect(
      await prisma.classTeacher.findMany({
        where: { classId: created.id },
        select: { userId: true, isOwner: true },
      })
    ).toEqual([{ userId: f.users.other.id, isOwner: true }])
    const badges = await prisma.badge.findMany({
      where: { mission: { classId: created.id } },
      include: { students: true },
    })
    expect(badges.map(b => [b.teacherId, b.missionId, b.students.length])).toEqual([
      [f.users.other.id, missionIds.get('m1'), 0],
    ])
    // Lo que pide cada misión, entre las nuevas.
    expect(
      await prisma.missionPrerequisite.findMany({
        where: { mission: { classId: created.id } },
        select: { missionId: true, requiredMissionId: true },
      })
    ).toEqual([{ missionId: missionIds.get('m2'), requiredMissionId: missionIds.get('m1') }])
    expect(
      await prisma.mission.count({ where: { classId: created.id, teamSetId: { not: null } } })
    ).toBe(0)
  })

  it('una instantánea hecha a mano: el orden lo pone el camino, y sin fichero lo que no está en la lista', async () => {
    const snapshot: ClassSnapshot = {
      class: {
        name: `A mano ${tag}`,
        narrative: null,
        schedule: null,
        backgroundImage: 'f9',
        subject: null,
        language: null,
        educationLevel: null,
        province: null,
        settings: {},
        levelConfig: null,
        rankingConfig: null,
        scheduleConfig: null,
      },
      guide: null,
      shopItems: [],
      behaviors: [],
      missions: (['Después', 'Antes'] as const).map((title, i) => ({
        id: `x${i}`,
        title,
        description: null,
        status: 'activa' as const,
        rarity: 'comun' as const,
        deadline: null,
        backgroundImage: 'f9',
        orderIndex: i,
        enigmas: [],
        hints: [],
        documents: [
          {
            name: 'Perdido',
            description: null,
            fileUrl: 'f9',
            fileName: 'perdido.pdf',
            fileSize: 1,
            mimeType: 'application/pdf',
            tags: [],
            orderIndex: 0,
            uploadedAt: UPLOADED,
          },
        ],
        badge: {
          name: 'Sin imagen',
          description: null,
          imageUrl: 'f9',
          rarity: 'common',
          category: 'missions',
        },
      })),
      // «Después» pide «Antes»: va detrás aunque esté primero en la lista.
      prerequisites: [{ missionId: 'x0', requiredMissionId: 'x1' }],
      files: [],
    }

    const { class: created } = await create(snapshot)
    expect(created).toMatchObject({ backgroundImage: null, levelConfig: null, rankingConfig: null })
    const missions = await prisma.mission.findMany({
      where: { classId: created.id },
      include: { documents: true, badges: true },
      orderBy: { orderIndex: 'asc' },
    })
    expect(missions.map(m => [m.title, m.orderIndex, m.backgroundImage])).toEqual([
      ['Antes', 0, null],
      ['Después', 1, null],
    ])
    for (const m of missions) {
      expect(m.documents).toEqual([])
      expect(m.badges.map(b => b.imageUrl)).toEqual([null])
    }
  })

  describe('una sola foto de la base', () => {
    /** Una clase aparte con dos misiones sin documentos, para borrar una a mitad de lectura. */
    const twoMissions = async () => {
      const cls = await prisma.$transaction(tx =>
        createClassWithOwner(
          tx,
          { name: `Foto ${tag}`, invitationCode: randomUUID().slice(0, 6).toUpperCase() },
          f.users.owner.id
        )
      )
      const [kept, gone] = await Promise.all(
        ['Se queda', 'Se va'].map((title, orderIndex) =>
          prisma.mission.create({ data: { classId: cls.id, title, orderIndex } })
        )
      )
      for (const m of [kept, gone]) {
        await prisma.missionEnigma.create({ data: { missionId: m.id, title: `De ${m.title}` } })
      }
      return { classId: cls.id, gone: gone.id }
    }

    it('con snapshotTransaction, lo que se borra a mitad de lectura sigue ahí hasta acabar', async () => {
      const { classId: id, gone } = await twoMissions()
      const [before, after] = await snapshotTransaction(async tx => {
        const first = await readClassSnapshot(tx, id)
        // Otra conexión borra una misión y confirma mientras tanto.
        await prisma.mission.delete({ where: { id: gone } })
        return [first, await readClassSnapshot(tx, id)]
      })
      expect(after).toEqual(before)
      expect(after!.missions.map(m => [m.title, m.enigmas.length])).toEqual([
        ['Se queda', 1],
        ['Se va', 1],
      ])
    })

    it('en una transacción normal, cada consulta ve la base como está: por eso no basta', async () => {
      const { classId: id, gone } = await twoMissions()
      const after = await prisma.$transaction(async tx => {
        await readClassSnapshot(tx, id)
        await prisma.mission.delete({ where: { id: gone } })
        return readClassSnapshot(tx, id)
      })
      expect(after!.missions.map(m => m.title)).toEqual(['Se queda'])
    })

    it('si choca con un cambio de otra transacción (40001), se repite con una foto nueva', async () => {
      const { classId: id } = await twoMissions()
      let attempts = 0
      const name = await snapshotTransaction(async tx => {
        attempts++
        await tx.$queryRaw`SELECT 1`
        // En el primer intento, otra conexión cambia la clase después de la foto.
        if (attempts === 1) {
          await prisma.class.update({ where: { id }, data: { name: `Cambiada ${tag}` } })
        }
        await tx.$queryRaw`SELECT id FROM classes WHERE id = ${id} FOR UPDATE`
        return (await tx.class.findUniqueOrThrow({ where: { id } })).name
      })
      expect(attempts).toBe(2)
      expect(name).toBe(`Cambiada ${tag}`)
    })

    it('lo que no es un choque no se repite, y un choque que no cesa acaba saliendo', async () => {
      let attempts = 0
      await expect(
        snapshotTransaction(async () => {
          attempts++
          throw new Error('otra cosa')
        })
      ).rejects.toThrow('otra cosa')
      expect(attempts).toBe(1)

      const { classId: id } = await twoMissions()
      attempts = 0
      const failure = await snapshotTransaction(async tx => {
        attempts++
        await tx.$queryRaw`SELECT 1`
        await prisma.class.update({ where: { id }, data: { name: `Otra vez ${attempts}` } })
        await tx.$queryRaw`SELECT id FROM classes WHERE id = ${id} FOR UPDATE`
      }).catch(error => error)
      expect(isSerializationFailure(failure)).toBe(true)
      expect(attempts).toBe(3)
    })
  })
})
