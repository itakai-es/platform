import { it, expect, beforeAll, afterAll, describe } from 'vitest'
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

import {
  buildApp,
  createClassFixture,
  prisma,
  type Actor,
  type ClassFixture,
} from '../helpers/class-fixture.js'
import { teacherRoutes } from '../../src/modules/teachers/teachers.routes.js'

/** Un PNG de 1×1 de verdad. */
const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

describeWithDatabase('reglas de las insignias del profesorado', () => {
  let app: FastifyInstance
  let f: ClassFixture
  const written: string[] = []

  const send = (method: 'POST' | 'PUT', url: string, payload: object, actor: Actor = 'owner') =>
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
})
