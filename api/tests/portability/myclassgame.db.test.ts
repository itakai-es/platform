import { it, expect, beforeAll, afterAll } from 'vitest'
import { describeWithDatabase } from '../helpers/test-db.js'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { FastifyInstance } from 'fastify'

/**
 * Una copia de MyClassGame convertida se crea como clase nueva con
 * `createClassFromSnapshot`, igual que un archivo de Itakai: con sus misiones
 * en orden, sus enigmas, la tienda, los comportamientos y los niveles; sin
 * alumnado, sin publicar ni archivar y de quien importa.
 *
 * Usa Postgres de verdad: necesita TEST_DATABASE_URL (ver tests/helpers/test-db.ts).
 * Los ficheros de tests/fixtures/myclassgame son INVENTADOS.
 */

import { buildApp, createClassFixture, prisma, type ClassFixture } from '../helpers/class-fixture.js'
import {
  createClassFromSnapshot,
  readClassSnapshot,
  snapshotTransaction,
} from '../../src/modules/portability/snapshot.js'
import { readMyClassGame } from '../../src/modules/portability/myclassgame/index.js'
import { MISSION_ORDER } from '../../src/utils/mission-order.js'

const fixture = (name: string) => readFileSync(new URL(`../fixtures/myclassgame/${name}`, import.meta.url), 'utf8')

describeWithDatabase('una copia de MyClassGame, creada como clase', () => {
  let app: FastifyInstance
  let f: ClassFixture

  beforeAll(async () => {
    app = await buildApp(async () => {})
    f = await createClassFixture(app)
  })

  afterAll(async () => {
    await f?.cleanup()
    await app?.close()
  })

  const create = async (name: string) => {
    const converted = readMyClassGame(fixture(name))
    const { class: created, missionIds } = await prisma.$transaction(tx =>
      createClassFromSnapshot(tx, converted.snapshot, f.users.owner.id, {
        invitationCode: randomUUID().slice(0, 6).toUpperCase(),
      })
    )
    return { converted, created, missionIds }
  }

  it('«como el real» se crea entera, y leída de la base es la misma instantánea', async () => {
    const { converted, created, missionIds } = await create('como-el-real.json')

    const stored = await prisma.class.findUniqueOrThrow({
      where: { id: created.id },
      include: {
        missions: { orderBy: MISSION_ORDER, include: { enigmas: { orderBy: { orderIndex: 'asc' } } } },
        shopItems: { orderBy: { createdAt: 'asc' } },
        behaviorTemplates: true,
        enrollments: true,
        teachers: true,
      },
    })
    expect(stored).toMatchObject({
      name: 'Faro 3ºB',
      teacherId: f.users.owner.id,
      archived: false,
      isTemplate: false,
      backgroundImage: null,
    })
    expect(stored.enrollments).toEqual([])
    expect(stored.teachers.map(t => t.userId)).toEqual([f.users.owner.id])
    expect(stored.missions.map(m => [m.title, m.status, m.rarity, m.orderIndex, m.teamSetId])).toEqual([
      ['Encender la mecha', 'activa', 'comun', 0, null],
      ['El mapa roto', 'activa', 'comun', 1, null],
      ['La luz vuelve', 'activa', 'comun', 2, null],
    ])
    expect(stored.missions.map(m => m.enigmas.map(e => [e.title, e.xpReward, e.coinReward]))).toEqual([
      [
        ['Lee el cuaderno de bitácora', 10, 10],
        ['Dibuja la isla', 20, 20],
      ],
      [
        ['Junta los trozos', 50, 50],
        ['Calcula la ruta', 100, 100],
        ['Explica la ruta', 30, 30],
      ],
      [
        ['Bitácora final', 200, 200],
        ['Prueba final', 300, 300],
      ],
    ])
    expect(stored.shopItems.map(s => [s.kind, s.name, s.price, s.manaCost]).sort()).toEqual(
      [
        ['power', 'Bengala', 0, 0],
        ['power', 'Catalejo', 100, 0],
        ['reward', 'Elegir sitio un día', 100, 0],
      ].sort()
    )
    expect(
      stored.behaviorTemplates.map(b => [b.kind, b.name, b.xpDelta, b.coinDelta, b.lifeDelta]).sort()
    ).toEqual(
      [
        ['negative', 'Interrumpe', 0, 0, 8],
        ['negative', 'Sin material', 0, 0, 17],
        ['positive', 'Ayuda a otro', 10, 10, 0],
        ['positive', 'Gran trabajo', 50, 50, 0],
      ].sort()
    )
    expect(stored.levelConfig).toMatchObject({ mode: 'custom', cap: 50 })
    expect(missionIds.size).toBe(3)

    // Leída otra vez, la clase es lo que se convirtió (sin el orden de lo creado en lote).
    const again = (await snapshotTransaction(tx => readClassSnapshot(tx, created.id)))!
    expect(again.class).toEqual(converted.snapshot.class)
    expect(again.missions.map(({ id: _id, ...m }) => m)).toEqual(converted.snapshot.missions.map(({ id: _id, ...m }) => m))
    const sorted = <T>(rows: T[]) => [...rows].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
    expect(sorted(again.shopItems)).toEqual(sorted(converted.snapshot.shopItems))
    expect(sorted(again.behaviors)).toEqual(sorted(converted.snapshot.behaviors))
  })

  it('«lo que no trae el real» también: la grupal llega individual y la oculta, bloqueada', async () => {
    const { created } = await create('lo-que-no-trae.json')
    const stored = await prisma.class.findUniqueOrThrow({
      where: { id: created.id },
      include: { missions: { orderBy: MISSION_ORDER, include: { enigmas: { orderBy: { orderIndex: 'asc' } } } } },
    })
    // Archivada en MyClassGame: aquí llega sin archivar.
    expect(stored.archived).toBe(false)
    expect(stored.settings).toMatchObject({ shop: true, coins: true, mana: true, behaviors: true, lives: true })
    expect(stored.missions.map(m => [m.title, m.status, m.teamSetId])).toEqual([
      ['Un invento entre todos', 'activa', null],
      ['El prototipo secreto', 'bloqueada', null],
      ['La gran feria', 'activa', null],
    ])
    expect(stored.missions[0]!.enigmas[0]!.objectives).toEqual([
      'El boceto tiene todas las piezas',
      'Cada pieza tiene nombre',
      'Se explica para qué sirve',
    ])
  })
})
