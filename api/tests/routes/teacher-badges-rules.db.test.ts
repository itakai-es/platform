import { it, expect, vi, beforeAll, afterAll, describe } from 'vitest'
import { describeWithDatabase } from '../helpers/test-db.js'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'

/**
 * Dos reglas de las insignias del profesorado:
 *
 * - Una misión da una sola insignia. Crear una insignia con `missionId`, o
 *   vincular a una misión una que ya existe, suelta la que tuviera la misión,
 *   en la misma transacción (como al cambiar las recompensas de la misión).
 * - Su imagen, como la portada de una clase: una imagen nueva en base64, un
 *   fichero público de la plataforma o una de las del frontend (`/badges/…`,
 *   las de las insignias del sistema). Una de fuera, no; la que ya tenía
 *   guardada, sí, para poder seguir editando lo demás.
 *
 * Usa Fastify, JWT, servicios y Postgres de verdad: necesita TEST_DATABASE_URL
 * (ver tests/helpers/test-db.ts).
 */

vi.mock('../../src/utils/email.js', () => ({
  sendEmail: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  sendPasswordChangedEmail: vi.fn(),
  sendNotificationEmail: vi.fn(),
}))

import {
  buildApp,
  createClassFixture,
  prisma,
  type Actor,
  type ClassFixture,
} from '../helpers/class-fixture.js'
import { teacherRoutes } from '../../src/modules/teachers/teachers.routes.js'
import { missionsRoutes } from '../../src/modules/missions/missions.routes.js'
import { submissionsRoutes } from '../../src/modules/submissions/submissions.routes.js'

/** Un PNG de 1×1 de verdad. */
const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

describeWithDatabase('reglas de las insignias del profesorado', () => {
  let app: FastifyInstance
  let f: ClassFixture
  const written: string[] = []

  const send = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object, actor: Actor = 'owner') =>
    app.inject({
      method,
      url,
      payload,
      headers: { authorization: `Bearer ${f.token(actor)}` },
    })
  const createBadge = (payload: object) => send('POST', '/teacher/badges', payload)
  const updateBadge = (id: string, payload: object) => send('PUT', `/teacher/badges/${id}`, payload)

  const linkedTo = async (missionId: string) =>
    (await prisma.badge.findMany({ where: { missionId }, select: { id: true } })).map(b => b.id)

  beforeAll(async () => {
    app = await buildApp(async instance => {
      await instance.register(teacherRoutes, { prefix: '/teacher' })
      await instance.register(missionsRoutes, { prefix: '/missions' })
      await instance.register(submissionsRoutes, { prefix: '/submissions' })
    })
    f = await createClassFixture(app)
  })

  afterAll(async () => {
    await Promise.all(written.map(url => rm(join(process.cwd(), url), { force: true })))
    await f?.cleanup()
    await app?.close()
  })

  describe('una sola insignia por misión', () => {
    it('crear una con misión suelta la que tenía esa misión', async () => {
      const missionId = await f.newMission()
      const first = await createBadge({ name: 'Primera', missionId })
      expect(first.statusCode, first.body).toBe(201)

      const second = await createBadge({ name: 'Segunda', missionId })
      expect(second.statusCode, second.body).toBe(201)
      expect(await linkedTo(missionId)).toEqual([second.json().badge.id])
      // La de antes sigue existiendo, suelta, en la biblioteca de quien la hizo.
      expect(
        await prisma.badge.findUniqueOrThrow({
          where: { id: first.json().badge.id },
          select: { missionId: true, teacherId: true },
        })
      ).toEqual({ missionId: null, teacherId: f.users.owner.id })
    })

    it('vincular una que ya existe suelta la de la misión; volver a vincularla no suelta nada', async () => {
      const missionId = await f.newMission()
      const linked = (await createBadge({ name: 'De la misión', missionId })).json().badge.id
      const loose = await f.newBadge('owner')

      const moved = await updateBadge(loose, { missionId })
      expect(moved.statusCode, moved.body).toBe(200)
      expect(await linkedTo(missionId)).toEqual([loose])
      expect((await prisma.badge.findUniqueOrThrow({ where: { id: linked } })).missionId).toBeNull()

      // La misma misión otra vez: se queda como estaba.
      expect((await updateBadge(loose, { missionId, name: 'Renombrada' })).statusCode).toBe(200)
      expect(await linkedTo(missionId)).toEqual([loose])
      // Sin misión en el cambio, no se toca ninguna.
      expect((await updateBadge(linked, { name: 'Suelta' })).statusCode).toBe(200)
      expect(await linkedTo(missionId)).toEqual([loose])
    })

    it('una misión que ya tenía dos (de antes) se queda solo con la nueva', async () => {
      const missionId = await f.newMission()
      for (const name of ['Vieja 1', 'Vieja 2']) {
        await prisma.badge.create({ data: { name, teacherId: f.users.owner.id, missionId } })
      }
      const created = await createBadge({ name: 'Nueva', missionId })
      expect(created.statusCode).toBe(201)
      expect(await linkedTo(missionId)).toEqual([created.json().badge.id])
    })

    it('dos a la vez para la misma misión: se queda con una', async () => {
      const missionId = await f.newMission()
      const responses = await Promise.all(
        ['A la vez 1', 'A la vez 2', 'A la vez 3'].map(name => createBadge({ name, missionId }))
      )
      expect(responses.map(r => r.statusCode)).toEqual([201, 201, 201])
      expect(await linkedTo(missionId)).toHaveLength(1)
    })

    it('si la misión no se puede editar, no suelta nada', async () => {
      const foreign = await f.newMission(f.otherClassId)
      const theirs = await prisma.badge.create({
        data: { name: 'Ajena', teacherId: f.users.other.id, missionId: foreign },
      })
      expect((await createBadge({ name: 'Intrusa', missionId: foreign })).statusCode).toBe(404)
      expect(await linkedTo(foreign)).toEqual([theirs.id])
    })
  })

  describe('la imagen, solo de la plataforma', () => {
    it('una de fuera, un data: que no es imagen o una carpeta privada: 400, y no se crea nada', async () => {
      const before = await prisma.badge.count({ where: { teacherId: f.users.owner.id } })
      for (const imageUrl of [
        'https://otro.invalid/insignia.png',
        'http://192.0.2.10:3003/uploads/badges/x.png',
        '//otro.invalid/insignia.png',
        'javascript:alert(1)',
        'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
        '/uploads/documents/apuntes.png',
        '/uploads/submissions/entrega.png',
        '/badges/../uploads/x.svg',
        '/badges/insignia.png',
      ]) {
        const response = await createBadge({ name: 'Rara', imageUrl })
        expect([imageUrl, response.statusCode]).toEqual([imageUrl, 400])
      }
      // Un base64 que dice ser PNG y no lo es, tampoco.
      const fake = `data:image/png;base64,${Buffer.from('<html></html>').toString('base64')}`
      expect((await createBadge({ name: 'Falsa', imageUrl: fake })).statusCode).toBe(400)
      expect(await prisma.badge.count({ where: { teacherId: f.users.owner.id } })).toBe(before)
    })

    it('una subida a la plataforma, una de las del frontend o ninguna: se guarda tal cual', async () => {
      for (const imageUrl of [
        '/uploads/badges/badge-de-la-ia.svg',
        '/uploads/ai-generated/imagen.png',
        '/badges/trono-olimpo.svg',
      ]) {
        const response = await createBadge({ name: 'Buena', imageUrl })
        expect([imageUrl, response.statusCode]).toEqual([imageUrl, 201])
        expect(response.json().badge.imageUrl).toBe(imageUrl)
      }
      const without = await createBadge({ name: 'Sin imagen' })
      expect(without.statusCode).toBe(201)
      expect(without.json().badge.imageUrl).toBeNull()
    })

    it('una imagen nueva en base64 se guarda en /uploads/badges', async () => {
      const response = await createBadge({ name: 'Subida', imageUrl: PNG_DATA_URL })
      expect(response.statusCode, response.body).toBe(201)
      const imageUrl: string = response.json().badge.imageUrl
      expect(imageUrl).toMatch(/^\/uploads\/badges\/[0-9a-f-]+\.png$/)
      written.push(imageUrl.slice(1))
    })

    it('al editar, la que ya tenía pasa aunque sea de fuera; cambiarla por otra de fuera, no', async () => {
      const legacy = 'http://192.0.2.10:3003/uploads/badges/vieja.png'
      const badge = await prisma.badge.create({
        data: { name: 'De antes', teacherId: f.users.owner.id, imageUrl: legacy },
      })

      // El formulario manda la imagen guardada aunque no se toque.
      const renamed = await updateBadge(badge.id, { name: 'Renombrada', imageUrl: legacy })
      expect(renamed.statusCode, renamed.body).toBe(200)
      expect(renamed.json().badge).toMatchObject({ name: 'Renombrada', imageUrl: legacy })

      const outside = await updateBadge(badge.id, { imageUrl: 'https://otro.invalid/nueva.png' })
      expect(outside.statusCode).toBe(400)
      expect(
        await prisma.badge.findUniqueOrThrow({
          where: { id: badge.id },
          select: { name: true, imageUrl: true },
        })
      ).toEqual({ name: 'Renombrada', imageUrl: legacy })

      // Por una de la plataforma, sí.
      const fixed = await updateBadge(badge.id, { imageUrl: '/uploads/badges/arreglada.png' })
      expect(fixed.statusCode).toBe(200)
      expect(fixed.json().badge.imageUrl).toBe('/uploads/badges/arreglada.png')
    })

    it('una imagen de fuera no vincula la insignia a la misión ni suelta la que tenía', async () => {
      const missionId = await f.newMission()
      const linked = (await createBadge({ name: 'Vinculada', missionId })).json().badge.id
      const response = await createBadge({
        name: 'De fuera',
        missionId,
        imageUrl: 'https://otro.invalid/x.png',
      })
      expect(response.statusCode).toBe(400)
      expect(await linkedTo(missionId)).toEqual([linked])
    })
  })

  describe('la insignia de una misión, siempre la misma', () => {
    it('con dos de antes, la misión enseña y da la más antigua, aunque se guardara después', async () => {
      const missionId = await f.newMission()
      const enigmaId = await f.newEnigma(missionId)
      // La nueva va primero en la tabla; la antigua, detrás pero con fecha de antes.
      const newer = await prisma.badge.create({
        data: { name: 'La nueva', teacherId: f.users.owner.id, missionId },
      })
      const older = await prisma.badge.create({
        data: {
          name: 'La antigua',
          teacherId: f.users.owner.id,
          missionId,
          createdAt: new Date('2020-01-01T00:00:00Z'),
        },
      })

      const detail = await send('GET', `/missions/${missionId}`)
      expect(detail.statusCode, detail.body).toBe(200)
      const body = detail.json()
      expect((body.mission ?? body).badgeReward).toMatchObject({ id: older.id, name: 'La antigua' })

      // Al completarla, la misma.
      const submissionId = await f.newSubmission(enigmaId)
      const approved = await send('POST', `/submissions/${submissionId}/approve`, { percentage: 100 })
      expect(approved.statusCode, approved.body).toBe(200)
      const earned = await prisma.studentBadge.findMany({
        where: { studentId: f.users.student.id, badgeId: { in: [older.id, newer.id] } },
        select: { badgeId: true },
      })
      expect(earned).toEqual([{ badgeId: older.id }])
    })
  })

  describe('mover insignias entre misiones', () => {
    /**
     * Cuántas conexiones esperan a que `pid` suelte un bloqueo. Solo las de
     * esta prueba: contar todas las esperas de la base vería también las de
     * otros ficheros de pruebas que corren a la vez.
     */
    const blockedBy = async (pid: number) => {
      const [row] = await prisma.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`
      return row.n
    }

    it('llevarse una insignia de una misión a otra bloquea también la de origen', async () => {
      const from = await f.newMission()
      const to = await f.newMission()
      const badge = (await createBadge({ name: 'Viajera', missionId: from })).json().badge.id

      // Otra transacción tiene la misión de origen: la que se la lleva espera.
      let release!: () => void
      const gate = new Promise<void>(resolve => (release = resolve))
      let locked!: (pid: number) => void
      const ready = new Promise<number>(resolve => (locked = resolve))
      const holder = prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM missions WHERE id = ${from} FOR NO KEY UPDATE`
        const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`
        locked(pid)
        await gate
      })
      const holderPid = await ready
      try {
        const moving = updateBadge(badge, { missionId: to })
        const until = Date.now() + 5000
        while ((await blockedBy(holderPid)) < 1) {
          if (Date.now() > until) throw new Error('No ha esperado a la misión de origen')
          await new Promise(resolve => setTimeout(resolve, 10))
        }
        release()
        await holder
        expect((await moving).statusCode).toBe(200)
        expect(await linkedTo(to)).toEqual([badge])
        expect(await linkedTo(from)).toEqual([])
      } finally {
        release()
      }
    })

    it('dos insignias que se cruzan entre dos misiones a la vez acaban sin bloquearse', async () => {
      const a = await f.newMission()
      const b = await f.newMission()
      const x = (await createBadge({ name: 'X', missionId: a })).json().badge.id
      const y = (await createBadge({ name: 'Y', missionId: b })).json().badge.id
      const rewards = (missionId: string, badgeId: string) =>
        send('PUT', `/missions/${missionId}/rewards`, { badgeId })

      for (let round = 0; round < 6; round++) {
        await prisma.badge.update({ where: { id: x }, data: { missionId: a } })
        await prisma.badge.update({ where: { id: y }, data: { missionId: b } })
        // Por las dos puertas: editar la insignia y cambiar las recompensas de la misión.
        const crossed =
          round % 2 === 0
            ? await Promise.all([updateBadge(x, { missionId: b }), updateBadge(y, { missionId: a })])
            : await Promise.all([rewards(b, x), rewards(a, y)])
        expect(crossed.map(r => r.statusCode), `vuelta ${round}`).toEqual([200, 200])
        // Cada misión, con una como mucho.
        for (const missionId of [a, b]) {
          expect((await linkedTo(missionId)).length).toBeLessThanOrEqual(1)
        }
      }
    })
  })
})
