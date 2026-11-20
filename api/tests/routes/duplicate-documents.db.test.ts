import { it, expect, vi, beforeAll, afterAll, beforeEach, describe } from 'vitest'
import { describeWithDatabase } from '../helpers/test-db.js'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'

/**
 * Duplicar una clase con «Documentos e insignias» (`documentsAndBadges`):
 * cada misión copiada llega con sus documentos, que comparten fichero con el
 * origen, y con su insignia, copiada como insignia nueva de quien duplica.
 * Sin la opción (o sin decir nada, como siempre ha duplicado la API), sin
 * ellos. La guía, el horario y los metadatos no se copian nunca al duplicar.
 *
 * Usa Fastify, JWT, servicios y Postgres de verdad: necesita TEST_DATABASE_URL
 * (ver tests/helpers/test-db.ts). El borrado de ficheros se simula para ver
 * cuándo se pide.
 */

vi.mock('../../src/utils/email.js', () => ({
  sendEmail: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  sendPasswordChangedEmail: vi.fn(),
  sendNotificationEmail: vi.fn(),
}))

vi.mock('../../src/modules/storage/storage.service.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../../src/modules/storage/storage.service.js')>()),
  deleteUpload: vi.fn(async () => true),
}))

/**
 * Apuntes del registro que esperan a `gate`, con su transacción abierta, o que
 * fallan con un error de la base (ver mission-import).
 */
const log = vi.hoisted(() => ({
  held: new Set<string>(),
  failing: new Set<string>(),
  gate: Promise.resolve(),
  arrived: 0,
}))

vi.mock('../../src/utils/class-access.js', async importOriginal => {
  const original = await importOriginal<typeof import('../../src/utils/class-access.js')>()
  return {
    ...original,
    recordClassAction: async (...args: Parameters<typeof original.recordClassAction>) => {
      if (log.failing.has(args[1].action)) {
        throw new Error('Raw query failed. Code: `40P01`. Message: `deadlock detected`')
      }
      if (log.held.has(args[1].action)) {
        log.arrived++
        await log.gate
      }
      return original.recordClassAction(...args)
    },
  }
})

import {
  buildApp,
  createClassFixture,
  prisma,
  type Actor,
  type ClassFixture,
} from '../helpers/class-fixture.js'
import { teacherRoutes } from '../../src/modules/teachers/teachers.routes.js'
import { missionsRoutes } from '../../src/modules/missions/missions.routes.js'
import { deleteUpload } from '../../src/modules/storage/storage.service.js'

const UPLOADED = '2030-01-15T08:30:00.000Z'
const BADGE_IMAGE = '/uploads/badges/insignia-de-origen.png'
const LINK = 'https://example.invalid/lectura'

function holdLog(action: string) {
  let open!: () => void
  log.gate = new Promise<void>(resolve => (open = resolve))
  log.arrived = 0
  log.held.add(action)
  return () => {
    log.held.clear()
    open()
  }
}

async function waitUntil(condition: () => boolean | Promise<boolean>, what: string) {
  const until = Date.now() + 5000
  while (!(await condition())) {
    if (Date.now() > until) throw new Error(`No ha llegado a pasar: ${what}`)
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

async function documentLockWaits() {
  const [row] = await prisma.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM pg_stat_activity
    WHERE datname = current_database() AND wait_event_type = 'Lock'
      AND query ILIKE '%mission_documents%'`
  return row.n
}

/**
 * Una transacción aparte que bloquea `FOR SHARE` el documento `id` hasta llamar
 * a `release`: para que lo que viene detrás tenga que esperar justo ahí, a
 * medio camino. `pid` es su conexión, para saber quién la espera (`blockedBy`).
 */
async function holdDocument(id: string) {
  let open!: () => void
  const gate = new Promise<void>(resolve => (open = resolve))
  let locked!: (pid: number) => void
  const ready = new Promise<number>(resolve => (locked = resolve))
  const done = prisma.$transaction(
    async tx => {
      await tx.$queryRaw`SELECT id FROM mission_documents WHERE id = ${id} FOR SHARE`
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`
      locked(pid)
      await gate
    },
    { timeout: 20_000 }
  )
  const pid = await ready
  return {
    pid,
    release: async () => {
      open()
      await done
    },
  }
}

/**
 * Las conexiones que esperan a que `pid` suelte un bloqueo. Solo las de esta
 * prueba: contar todas las esperas de la base vería también las de otros
 * ficheros de pruebas que corren a la vez.
 */
async function blockedBy(pid: number) {
  const rows = await prisma.$queryRaw<{ pid: number }[]>`
    SELECT pid FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`
  return rows.map(row => row.pid)
}

describeWithDatabase('duplicar una clase con sus documentos e insignias', () => {
  let app: FastifyInstance
  let f: ClassFixture

  const duplicate = (payload: Record<string, unknown>, actor: Actor = 'owner') =>
    app.inject({
      method: 'POST',
      url: `/teacher/classes/${f.classId}/duplicate`,
      payload,
      headers: { authorization: `Bearer ${f.token(actor)}` },
    })

  const missionsOf = (classId: string) =>
    prisma.mission.findMany({
      where: { classId },
      include: {
        documents: { orderBy: { orderIndex: 'asc' } },
        badges: { include: { students: true } },
        enigmas: true,
      },
      orderBy: { orderIndex: 'asc' },
    })

  /** Una misión de la clase de la fixture con dos documentos (un fichero y un enlace) y su insignia. */
  const newSourceMission = async () => {
    const fileUrl = `/uploads/documents/${randomUUID()}.pdf`
    const mission = await prisma.mission.create({
      data: { classId: f.classId, title: `Con apuntes ${randomUUID().slice(0, 4)}` },
    })
    await prisma.missionEnigma.create({ data: { missionId: mission.id, title: 'Único' } })
    const file = await prisma.missionDocument.create({
      data: {
        missionId: mission.id,
        name: 'Apuntes',
        description: 'Para el primer enigma',
        fileUrl,
        fileName: 'apuntes.pdf',
        fileSize: 2048,
        mimeType: 'application/pdf',
        tags: ['lectura'],
        orderIndex: 0,
        uploadedAt: new Date(UPLOADED),
      },
    })
    await prisma.missionDocument.create({
      data: {
        missionId: mission.id,
        name: 'Lectura',
        fileUrl: LINK,
        fileName: 'Lectura',
        fileSize: 0,
        mimeType: 'text/html',
        orderIndex: 1,
      },
    })
    const badge = await prisma.badge.create({
      data: {
        name: 'Cartógrafa',
        description: 'Encontró el mapa',
        imageUrl: BADGE_IMAGE,
        rarity: 'epic',
        category: 'social',
        teacherId: f.users.owner.id,
        missionId: mission.id,
      },
    })
    await prisma.studentBadge.create({ data: { studentId: f.users.student.id, badgeId: badge.id } })
    return { mission, file, badge, fileUrl }
  }

  beforeAll(async () => {
    app = await buildApp(async instance => {
      await instance.register(teacherRoutes, { prefix: '/teacher' })
      await instance.register(missionsRoutes, { prefix: '/missions' })
    })
    f = await createClassFixture(app)
    // Lo que nunca se copia al duplicar: la guía, el horario y los metadatos.
    await prisma.class.update({
      where: { id: f.classId },
      data: {
        subject: 'Historia',
        language: 'Castellano',
        educationLevel: 'ESO',
        province: 'Madrid',
        schedule: 'Lunes y miércoles',
        scheduleConfig: [{ freq: 'weekly', interval: 1, weekdays: [1], start: '09:00', end: '10:00' }],
      },
    })
    await prisma.classGuide.create({ data: { classId: f.classId, content: 'La guía de la clase' } })
  })

  beforeEach(() => {
    vi.mocked(deleteUpload).mockClear()
    log.held.clear()
    log.failing.clear()
  })

  afterAll(async () => {
    await f?.cleanup()
    await app?.close()
  })

  it('con la opción, cada misión llega con sus documentos y una insignia nueva de quien duplica', async () => {
    const src = await newSourceMission()

    const response = await duplicate({ documentsAndBadges: true })
    expect(response.statusCode, response.body).toBe(200)
    const copyId: string = response.json().class.id

    const copy = (await missionsOf(copyId)).find(m => m.title === src.mission.title)!
    expect(copy.enigmas).toHaveLength(1)
    // Filas nuevas que apuntan al mismo fichero (o al mismo enlace), con la fecha del original.
    expect(copy.documents.map(d => d.id)).not.toContain(src.file.id)
    expect(copy.documents).toEqual([
      expect.objectContaining({
        name: 'Apuntes',
        description: 'Para el primer enigma',
        fileUrl: src.fileUrl,
        fileName: 'apuntes.pdf',
        fileSize: 2048,
        mimeType: 'application/pdf',
        tags: ['lectura'],
        orderIndex: 0,
        uploadedAt: new Date(UPLOADED),
      }),
      expect.objectContaining({ name: 'Lectura', fileUrl: LINK, orderIndex: 1 }),
    ])
    // Una insignia nueva, de quien duplica, con la misma imagen y sin nadie que la tenga.
    expect(copy.badges).toHaveLength(1)
    expect(copy.badges[0].id).not.toBe(src.badge.id)
    expect(copy.badges[0]).toMatchObject({
      name: 'Cartógrafa',
      description: 'Encontró el mapa',
      imageUrl: BADGE_IMAGE,
      rarity: 'epic',
      category: 'social',
      teacherId: f.users.owner.id,
      missionId: copy.id,
    })
    expect(copy.badges[0].students).toEqual([])

    // El origen, igual: su insignia sigue en su misión y con quien la ganó.
    const source = await prisma.badge.findUniqueOrThrow({
      where: { id: src.badge.id },
      include: { students: true },
    })
    expect(source.missionId).toBe(src.mission.id)
    expect(source.students).toHaveLength(1)

    // La guía, el horario y los metadatos siguen sin copiarse.
    const cls = await prisma.class.findUniqueOrThrow({
      where: { id: copyId },
      include: { guide: true },
    })
    expect(cls).toMatchObject({
      subject: null,
      language: null,
      educationLevel: null,
      province: null,
      schedule: null,
      scheduleConfig: null,
      guide: null,
    })

    // Y en el registro del origen, lo que se eligió.
    const logged = await prisma.classActionLog.findFirstOrThrow({
      where: { classId: f.classId, action: 'class.duplicated', entityId: copyId },
    })
    expect(logged.metadata).toEqual({
      narrative: true,
      features: true,
      shop: true,
      behaviors: true,
      missions: true,
      documentsAndBadges: true,
    })
  })

  it('sin la opción, las misiones llegan sin documentos ni insignia', async () => {
    const src = await newSourceMission()

    const response = await duplicate({ documentsAndBadges: false })
    expect(response.statusCode, response.body).toBe(200)
    const copy = (await missionsOf(response.json().class.id)).find(
      m => m.title === src.mission.title
    )!
    expect(copy.enigmas).toHaveLength(1)
    expect(copy.documents).toEqual([])
    expect(copy.badges).toEqual([])
    const logged = await prisma.classActionLog.findFirstOrThrow({
      where: { classId: f.classId, action: 'class.duplicated', entityId: response.json().class.id },
    })
    expect(logged.metadata).toMatchObject({ documentsAndBadges: false })
  })

  it('sin misiones no hay documentos ni insignias que copiar, aunque se marque', async () => {
    await newSourceMission()
    const badgesBefore = await prisma.badge.count({ where: { teacherId: f.users.owner.id } })

    const response = await duplicate({ missions: false, documentsAndBadges: true })
    expect(response.statusCode, response.body).toBe(200)
    expect(await prisma.mission.count({ where: { classId: response.json().class.id } })).toBe(0)
    expect(await prisma.badge.count({ where: { teacherId: f.users.owner.id } })).toBe(badgesBefore)
  })

  it('quien duplica con lectura se queda la insignia copiada', async () => {
    const src = await newSourceMission()
    await prisma.classTeacher.create({
      data: {
        classId: f.classId,
        userId: f.users.other.id,
        access: 'read',
        profile: 'practicas',
        addedById: f.users.owner.id,
      },
    })
    try {
      const response = await duplicate({ documentsAndBadges: true }, 'other')
      expect(response.statusCode, response.body).toBe(200)
      const copy = (await missionsOf(response.json().class.id)).find(
        m => m.title === src.mission.title
      )!
      expect(copy.documents).toHaveLength(2)
      expect(copy.badges.map(b => b.teacherId)).toEqual([f.users.other.id])
    } finally {
      await prisma.classTeacher.delete({
        where: { classId_userId: { classId: f.classId, userId: f.users.other.id } },
      })
    }
  })

  it('una opción que no es sí o no da 400 y no crea nada', async () => {
    const before = await prisma.class.count({ where: { teacherId: f.users.owner.id } })
    expect((await duplicate({ documentsAndBadges: 'sí' })).statusCode).toBe(400)
    expect(await prisma.class.count({ where: { teacherId: f.users.owner.id } })).toBe(before)
  })

  it('borrar el documento original mientras se duplica no deja la copia sin fichero', async () => {
    const src = await newSourceMission()

    // La copia ya ha leído y escrito los documentos y se queda sin confirmar.
    const release = holdLog('class.duplicated')
    try {
      const duplicating = duplicate({ documentsAndBadges: true })
      await waitUntil(() => log.arrived === 1, 'la copia llega al registro')

      let deleteDone = false
      const deleting = app
        .inject({
          method: 'DELETE',
          url: `/missions/${src.mission.id}/documents/${src.file.id}`,
          headers: { authorization: `Bearer ${f.token('owner')}` },
        })
        .then(response => {
          deleteDone = true
          return response
        })
      await waitUntil(
        async () => deleteDone || (await documentLockWaits()) > 0,
        'el borrado espera o acaba'
      )
      release()

      const [duplicated, removed] = await Promise.all([duplicating, deleting])
      expect(duplicated.statusCode, duplicated.body).toBe(200)
      expect(removed.statusCode, removed.body).toBe(200)
      const copy = (await missionsOf(duplicated.json().class.id)).find(
        m => m.title === src.mission.title
      )!
      expect(copy.documents.map(d => d.fileUrl)).toContain(src.fileUrl)
      expect(deleteUpload).not.toHaveBeenCalledWith(src.fileUrl)
    } finally {
      release()
    }
  })

  it('duplicar y reordenar los documentos a la vez no se bloquean entre sí', async () => {
    // Tres documentos más en la misma misión. Uno, retenido por otra
    // transacción, para que las dos operaciones se crucen justo ahí.
    const src = await newSourceMission()
    for (const name of ['Uno', 'Dos', 'Tres']) {
      await prisma.missionDocument.create({
        data: {
          missionId: src.mission.id,
          name,
          fileUrl: `${LINK}/${name}`,
          fileName: name,
          fileSize: 0,
          mimeType: 'text/html',
        },
      })
    }
    // En el orden en que están guardados, que es en el que los recorre una
    // consulta sin ORDER BY.
    const ids = (
      await prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM mission_documents WHERE mission_id = ${src.mission.id} ORDER BY ctid`
    ).map(d => d.id)
    // El retenido no puede ser el de id más bajo: el reordenado los bloquea
    // en orden de id, y se pararía en él sin tener ninguno, así que la copia
    // no llegaría a esperarle. Tampoco el último guardado: con él, antes del
    // arreglo, el reordenado tampoco tenía ninguno al pararse, y no se cruzaban.
    const lowest = [...ids].sort()[0]
    const heldId = ids.find((id, i) => i < ids.length - 1 && id !== lowest)!
    const held = await holdDocument(heldId)

    try {
      // Reordenar al revés de como están guardados. Antes, el reordenado los
      // escribía fila a fila en ese orden y la copia los bloqueaba en el suyo:
      // cada uno se quedaba con lo que el otro necesitaba (40P01, y la copia
      // respondía 404 con el mensaje de la base).
      const reordering = app.inject({
        method: 'PUT',
        url: `/missions/${src.mission.id}/documents/reorder`,
        payload: { ids: [...ids].reverse() },
        headers: { authorization: `Bearer ${f.token('owner')}` },
      })
      // El reordenado espera al documento retenido…
      let reorderPid: number | undefined
      await waitUntil(async () => {
        reorderPid = (await blockedBy(held.pid))[0]
        return reorderPid !== undefined
      }, 'el reordenado espera al documento retenido')
      // …y la copia, al reordenado.
      const duplicating = duplicate({ documentsAndBadges: true })
      await waitUntil(
        async () => (await blockedBy(reorderPid!)).length > 0,
        'la copia espera al reordenado'
      )
      await held.release()

      const [reordered, duplicated] = await Promise.all([reordering, duplicating])
      expect(reordered.statusCode, reordered.body).toBe(200)
      expect(duplicated.statusCode, duplicated.body).toBe(200)
      // La copia lleva los documentos, con el orden nuevo.
      const copy = (await missionsOf(duplicated.json().class.id)).find(
        m => m.title === src.mission.title
      )!
      const reversed = await prisma.missionDocument.findMany({
        where: { missionId: src.mission.id },
        orderBy: { orderIndex: 'asc' },
      })
      expect(copy.documents.map(d => d.name)).toEqual(reversed.map(d => d.name))
    } finally {
      await held.release().catch(() => {})
    }
  }, 20_000)

  it('un fallo interno al duplicar o al importar una misión da un 500 sin el detalle de la base', async () => {
    const src = await newSourceMission()

    log.failing.add('class.duplicated')
    const duplicated = await duplicate({ documentsAndBadges: true })
    expect(duplicated.statusCode).toBe(500)
    expect(duplicated.json()).toEqual({ message: 'Error interno' })

    log.failing.add('mission.imported')
    const imported = await app.inject({
      method: 'POST',
      url: `/teacher/missions/${src.mission.id}/import`,
      payload: { targetClassId: f.classId },
      headers: { authorization: `Bearer ${f.token('owner')}` },
    })
    expect(imported.statusCode).toBe(500)
    expect(imported.json()).toEqual({ message: 'Error interno' })
  })
})
