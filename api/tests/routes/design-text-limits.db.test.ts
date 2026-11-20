import { it, expect, beforeAll, afterAll } from 'vitest'
import { describeWithDatabase } from '../helpers/test-db.js'
import type { FastifyInstance } from 'fastify'

/**
 * Topes de largo de lo que se escribe en misiones, enigmas (con sus objetivos)
 * y la guía de la clase (decisión 7 del bloque 7): justo en el tope se guarda;
 * pasado, un 400 que dice qué campo y cuánto cabe, sin guardar nada. Por las
 * dos familias de rutas que crean y editan misiones (`/missions` y
 * `/teacher/missions`). Son los mismos topes que recorta el formato del
 * archivo de una clase al importarlo.
 *
 * Usa Fastify, JWT, servicios y Postgres de verdad: necesita TEST_DATABASE_URL
 * (ver tests/helpers/test-db.ts).
 */

import { buildApp, createClassFixture, prisma, type ClassFixture } from '../helpers/class-fixture.js'
import { missionsRoutes } from '../../src/modules/missions/missions.routes.js'
import { teacherRoutes } from '../../src/modules/teachers/teachers.routes.js'
import { ENIGMA_TEXT_LIMITS, GUIDE_TEXT_LIMIT, MISSION_TEXT_LIMITS } from '../../src/utils/design-rules.js'

describeWithDatabase('topes de los textos de misiones, enigmas y la guía', () => {
  let app: FastifyInstance
  let f: ClassFixture
  let missionId: string
  let enigmaId: string

  const send = (method: 'POST' | 'PUT' | 'PATCH', url: string, payload: Record<string, unknown>) =>
    app.inject({ method, url, payload, headers: { authorization: `Bearer ${f.token('owner')}` } })
  const missionCount = () => prisma.mission.count({ where: { classId: f.classId } })
  const tooLong = (status: number, body: { message?: string; code?: string }, message: string) => {
    expect(status).toBe(400)
    expect(body).toMatchObject({ message, code: 'VALIDATION_ERROR' })
  }

  beforeAll(async () => {
    app = await buildApp(async instance => {
      await instance.register(teacherRoutes, { prefix: '/teacher' })
      await instance.register(missionsRoutes, { prefix: '/missions' })
    })
    f = await createClassFixture(app)
    missionId = await f.newMission()
    enigmaId = await f.newEnigma(missionId)
  })

  afterAll(async () => {
    await f?.cleanup()
    await app?.close()
  })

  it('crear una misión: en el tope se guarda; pasado, 400 y nada nuevo', async () => {
    const before = await missionCount()
    const base = { classId: f.classId, enigmas: [{ title: 'E', xp: 10 }] }

    const long = await send('POST', '/missions', { ...base, title: 't'.repeat(MISSION_TEXT_LIMITS.title + 1) })
    tooLong(long.statusCode, long.json(), 'El título de la misión no puede pasar de 200 caracteres.')
    const viaTeacher = await send('POST', '/teacher/missions', {
      ...base,
      title: 'Bien',
      description: 'd'.repeat(MISSION_TEXT_LIMITS.description + 1),
    })
    tooLong(viaTeacher.statusCode, viaTeacher.json(), 'La descripción de la misión no puede pasar de 50.000 caracteres.')
    const badEnigma = await send('POST', '/missions', {
      ...base,
      title: 'Bien',
      enigmas: [{ title: 'E', objectives: ['o'.repeat(ENIGMA_TEXT_LIMITS.objective + 1)] }],
    })
    tooLong(badEnigma.statusCode, badEnigma.json(), 'Cada objetivo no puede pasar de 500 caracteres.')
    expect(await missionCount()).toBe(before)

    // Se cuentan caracteres: 200 emojis caben.
    const atLimit = await send('POST', '/missions', {
      ...base,
      title: '🦉'.repeat(MISSION_TEXT_LIMITS.title),
      description: 'd'.repeat(MISSION_TEXT_LIMITS.description),
    })
    expect(atLimit.statusCode).toBe(201)
    expect(await missionCount()).toBe(before + 1)
  })

  it('editar una misión, por las dos rutas', async () => {
    const patch = await send('PATCH', `/missions/${missionId}`, { title: 't'.repeat(201) })
    tooLong(patch.statusCode, patch.json(), 'El título de la misión no puede pasar de 200 caracteres.')
    const put = await send('PUT', `/teacher/missions/${missionId}`, { description: 'd'.repeat(50_001) })
    tooLong(put.statusCode, put.json(), 'La descripción de la misión no puede pasar de 50.000 caracteres.')
    expect((await prisma.mission.findUniqueOrThrow({ where: { id: missionId } })).description).toBeNull()

    const ok = await send('PATCH', `/missions/${missionId}`, { title: 't'.repeat(200) })
    expect(ok.statusCode).toBe(200)
  })

  it('enigmas: título, descripción, cuántos objetivos y el largo de cada uno', async () => {
    const url = `/missions/${missionId}/enigmas`
    const count = () => prisma.missionEnigma.count({ where: { missionId } })
    const before = await count()

    const title = await send('POST', url, { title: 't'.repeat(ENIGMA_TEXT_LIMITS.title + 1) })
    tooLong(title.statusCode, title.json(), 'El título del enigma no puede pasar de 200 caracteres.')
    const many = await send('POST', url, {
      title: 'Muchos',
      objectives: Array.from({ length: ENIGMA_TEXT_LIMITS.objectives + 1 }, (_, i) => `Objetivo ${i}`),
    })
    tooLong(many.statusCode, many.json(), 'Un enigma no puede tener más de 50 objetivos.')
    const edit = await send('PUT', `${url}/${enigmaId}`, {
      title: 'Enigma',
      description: 'd'.repeat(ENIGMA_TEXT_LIMITS.description + 1),
    })
    tooLong(edit.statusCode, edit.json(), 'La descripción del enigma no puede pasar de 50.000 caracteres.')
    expect(await count()).toBe(before)

    const atLimit = await send('POST', url, {
      title: 't'.repeat(ENIGMA_TEXT_LIMITS.title),
      objectives: Array.from({ length: ENIGMA_TEXT_LIMITS.objectives }, () => 'o'.repeat(ENIGMA_TEXT_LIMITS.objective)),
    })
    expect(atLimit.statusCode).toBe(201)
    expect(await count()).toBe(before + 1)
  })

  it('la guía de la clase', async () => {
    const url = `/teacher/classes/${f.classId}/guide`
    const long = await send('PUT', url, { content: 'g'.repeat(GUIDE_TEXT_LIMIT + 1) })
    tooLong(long.statusCode, long.json(), 'La guía de la clase no puede pasar de 50.000 caracteres.')
    expect(await prisma.classGuide.findUnique({ where: { classId: f.classId } })).toBeNull()

    const ok = await send('PUT', url, { content: 'g'.repeat(GUIDE_TEXT_LIMIT) })
    expect(ok.statusCode).toBe(200)
  })
})
