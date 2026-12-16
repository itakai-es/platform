import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify'

/**
 * POST /ai/badge-image: solo para el profesorado y la administración, con el
 * límite de peticiones de la IA. La IA dibuja la insignia en SVG y se guarda
 * solo si pasa el filtro de SVG. Si no pasa, no se guarda nada, la ruta responde como cuando
 * el modelo no devuelve un SVG (el front deja la insignia sin imagen y ofrece
 * reintentar) y queda apuntado en el registro del sistema.
 *
 * El modelo, el almacenamiento y el registro se simulan: no hace falta base de
 * datos ni red.
 */

const model = vi.hoisted(() => ({ reply: '' }))

vi.mock('../../src/modules/ai/ai.service.js', () => ({
  aiService: { generateRawText: vi.fn(async () => model.reply) },
}))

vi.mock('../../src/modules/ai/providers/index.js', () => ({
  getAIProvider: () => ({}),
  getLastUsedProvider: () => 'glm',
}))

const saveUpload = vi.hoisted(() => vi.fn(async (key: string) => `/uploads/${key}`))
vi.mock('../../src/modules/storage/storage.service.js', () => ({ saveUpload }))

const createSystemLog = vi.hoisted(() => vi.fn(async () => ({})))
vi.mock('../../src/modules/admin/system-log.service.js', () => ({ createSystemLog }))

const limits = vi.hoisted(() => ({ allowed: true, calls: [] as string[] }))
vi.mock('../../src/modules/ai/middleware/rate-limiter.js', () => ({
  checkRateLimit: (userId: string) => {
    limits.calls.push(userId)
    return { allowed: limits.allowed, remaining: limits.allowed ? 10 : 0, resetInSeconds: 1800 }
  },
}))

const session = vi.hoisted(() => ({ role: 'teacher' as string | null }))

import { aiRoutes } from '../../src/modules/ai/ai.routes.js'

const GOOD = `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
  <defs><linearGradient id="b1-bg" x1="0%" y1="0%" x2="100%" y2="100%">
    <stop offset="0%" stop-color="#0F4C5C"/><stop offset="100%" stop-color="#1B998B"/>
  </linearGradient></defs>
  <circle cx="50" cy="50" r="45" fill="url(#b1-bg)"/>
  <path d="M50 30 L54 44 L50 41 L46 44 Z" fill="#FFD700"/>
</svg>`

describe('POST /ai/badge-image', () => {
  let app: FastifyInstance

  beforeAll(async () => {
    app = Fastify()
    app.decorate('authenticate', async (request: FastifyRequest) => {
      ;(request as unknown as { user: unknown }).user = { id: 'docente-1', role: session.role }
    })
    await app.register(aiRoutes, { prefix: '/ai' })
    await app.ready()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(() => {
    saveUpload.mockClear()
    createSystemLog.mockClear()
    session.role = 'teacher'
    limits.allowed = true
    limits.calls.length = 0
  })

  const generate = () =>
    app.inject({
      method: 'POST',
      url: '/ai/badge-image',
      payload: { name: 'Maestro de fracciones', description: 'Completa la misión', locale: 'es' },
    })

  it('el alumnado o una cuenta sin rol no puede: 403, sin llamar al modelo ni gastar límite', async () => {
    model.reply = GOOD
    const { aiService } = await import('../../src/modules/ai/ai.service.js')
    const generateRawText = vi.mocked(aiService.generateRawText)
    generateRawText.mockClear()
    for (const role of ['student', null]) {
      session.role = role
      const res = await generate()
      expect(res.statusCode, String(role)).toBe(403)
    }
    expect(generateRawText).not.toHaveBeenCalled()
    expect(saveUpload).not.toHaveBeenCalled()
    expect(limits.calls).toEqual([])
  })

  it('el profesorado y la administración sí, y cada petición cuenta en el límite', async () => {
    model.reply = GOOD
    for (const role of ['teacher', 'admin']) {
      session.role = role
      expect((await generate()).statusCode, role).toBe(200)
    }
    expect(limits.calls).toEqual(['docente-1', 'docente-1'])
  })

  it('pasado el límite: 429, sin llamar al modelo', async () => {
    model.reply = GOOD
    limits.allowed = false
    const { aiService } = await import('../../src/modules/ai/ai.service.js')
    const generateRawText = vi.mocked(aiService.generateRawText)
    generateRawText.mockClear()
    const res = await generate()
    expect(res.statusCode).toBe(429)
    expect(res.json()).toMatchObject({ resetInSeconds: 1800 })
    expect(generateRawText).not.toHaveBeenCalled()
    expect(saveUpload).not.toHaveBeenCalled()
  })

  it('un SVG de dibujo se guarda en badges/ y se devuelve su dirección', async () => {
    model.reply = GOOD
    const res = await generate()
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({
      imageUrl: expect.stringMatching(/^\/uploads\/badges\/badge-[0-9a-f-]{36}\.svg$/),
      prompt: 'Maestro de fracciones',
      provider: 'glm',
    })
    expect(saveUpload).toHaveBeenCalledWith(expect.stringMatching(/^badges\//), GOOD, 'image/svg+xml')
    expect(createSystemLog).not.toHaveBeenCalled()
  })

  it('también si el modelo lo envuelve en un bloque de código', async () => {
    model.reply = 'Aquí tienes:\n```svg\n' + GOOD + '\n```'
    const res = await generate()
    expect(res.statusCode).toBe(200)
    expect(saveUpload).toHaveBeenCalledWith(expect.any(String), GOOD, 'image/svg+xml')
  })

  it.each([
    ['<script>', GOOD.replace('</svg>', '<script>alert(1)</script></svg>'), 'elemento script'],
    ['onload', GOOD.replace('<svg ', '<svg onload="alert(1)" '), 'atributo on*'],
    [
      'foreignObject',
      GOOD.replace('</svg>', '<foreignObject><div>hola</div></foreignObject></svg>'),
      'elemento foreignobject',
    ],
    [
      'un href externo',
      GOOD.replace('</svg>', '<linearGradient id="z" href="https://ejemplo.org/x.svg#a"/></svg>'),
      'href hacia fuera',
    ],
    ['use anidados', GOOD.replace('</svg>', '<g id="a"><use href="#a"/></g></svg>'), 'elemento use'],
    ['un escape en fill', GOOD.replace('fill="#FFD700"', 'fill="u\\72l(https://ejemplo.org/x)"'), 'escape en CSS'],
    [
      // La declaración XML se queda fuera al recortar el SVG, pero el escape
      // de ISO-2022-JP no: es un carácter que XML no admite.
      'el truco de ISO-2022-JP',
      `<?xml version="1.0" encoding="ISO-2022-JP"?>${GOOD.replace(
        '</svg>',
        '<desc>\x1b$B<!--\x1b(B<script>alert(1)</script>--></desc></svg>'
      )}`,
      'caracteres que XML no admite',
    ],
  ])('con %s no se guarda nada y se apunta en el registro', async (_case, svg, reason) => {
    model.reply = svg
    const res = await generate()
    // Igual que cuando el modelo no devuelve un SVG: el front ya lo trata así.
    expect(res.statusCode).toBe(400)
    expect(res.json()).not.toHaveProperty('imageUrl')
    expect(saveUpload).not.toHaveBeenCalled()
    expect(createSystemLog).toHaveBeenCalledTimes(1)
    expect(createSystemLog).toHaveBeenCalledWith(
      expect.objectContaining({
        level: 'warning',
        category: 'security',
        service: 'ai',
        metadata: { userId: 'docente-1', reason, provider: 'glm' },
      })
    )
  })

  it('si el registro falla, la respuesta es la misma', async () => {
    model.reply = GOOD.replace('</svg>', '<script>alert(1)</script></svg>')
    createSystemLog.mockRejectedValueOnce(new Error('base caída'))
    const res = await generate()
    expect(res.statusCode).toBe(400)
    expect(saveUpload).not.toHaveBeenCalled()
  })

  it('sin SVG en la respuesta, como hasta ahora: 400 y nada guardado ni apuntado', async () => {
    model.reply = 'No puedo dibujar eso.'
    const res = await generate()
    expect(res.statusCode).toBe(400)
    expect(saveUpload).not.toHaveBeenCalled()
    expect(createSystemLog).not.toHaveBeenCalled()
  })
})
