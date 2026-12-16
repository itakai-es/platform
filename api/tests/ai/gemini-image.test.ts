import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const GOOGLE_BASE = 'https://generativelanguage.googleapis.com/v1beta/openai'
let imageBaseUrl = GOOGLE_BASE
let imageModel = 'gemini-3.1-flash-lite-image'

vi.mock('../../src/modules/settings/settings.service.js', () => ({
  getAiSettings: async () => ({
    text: { baseUrl: GOOGLE_BASE, apiKey: 'test-key', model: 'gemini-4-hydrogen', reasoningEffort: 'low' },
    image: { baseUrl: imageBaseUrl, apiKey: 'test-google-key', model: imageModel },
  }),
}))

const { isGoogleAiBaseUrl, generateGeminiImage, normalizeGeminiModelName } = await import(
  '../../src/modules/ai/providers/gemini-image.js'
)
const { SparkRouterProvider } = await import('../../src/modules/ai/providers/spark-router.js')
const { GoogleAdkProvider } = await import('../../src/modules/ai/providers/google-adk.js')

const SAMPLE_JPG_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString('base64')

function geminiImageResponse(mimeType = 'image/jpeg', b64 = SAMPLE_JPG_B64) {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ inlineData: { mimeType, data: b64 } }] } }],
    }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  )
}

describe('generación de imágenes nativa con Google Gemini', () => {
  const prevGoogleKey = process.env.GOOGLE_API_KEY
  const prevGeminiImageModel = process.env.GEMINI_IMAGE_MODEL
  const prevOpenRouterKey = process.env.OPENROUTER_API_KEY

  beforeEach(() => {
    imageBaseUrl = GOOGLE_BASE
    imageModel = 'gemini-3.1-flash-lite-image'
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    if (prevGoogleKey === undefined) delete process.env.GOOGLE_API_KEY
    else process.env.GOOGLE_API_KEY = prevGoogleKey
    if (prevGeminiImageModel === undefined) delete process.env.GEMINI_IMAGE_MODEL
    else process.env.GEMINI_IMAGE_MODEL = prevGeminiImageModel
    if (prevOpenRouterKey === undefined) delete process.env.OPENROUTER_API_KEY
    else process.env.OPENROUTER_API_KEY = prevOpenRouterKey
  })

  it('reconoce solo URLs del host generativelanguage.googleapis.com', () => {
    expect(isGoogleAiBaseUrl('https://generativelanguage.googleapis.com/v1beta/openai')).toBe(true)
    expect(isGoogleAiBaseUrl('https://api.openai.com/v1')).toBe(false)
    expect(isGoogleAiBaseUrl('http://192.168.14.2:8000')).toBe(false)
    expect(isGoogleAiBaseUrl('not-a-url')).toBe(false)
    expect(normalizeGeminiModelName('models/gemini-3.1-flash-lite-image')).toBe('gemini-3.1-flash-lite-image')
  })

  it('envía x-goog-api-key en cabecera y decodifica inlineData a Buffer', async () => {
    const calls: Array<{ url: string; headers: HeadersInit | undefined; body: Record<string, unknown> }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), headers: init?.headers, body: JSON.parse(String(init?.body)) })
        return geminiImageResponse('image/jpeg')
      })
    )

    const result = await generateGeminiImage({
      apiKey: 'secret-key',
      model: 'gemini-3.1-flash-lite-image',
      prompt: 'Greek temple banner',
    })

    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite-image:generateContent'
    )
    expect(calls[0]!.url).not.toContain('secret-key')
    expect((calls[0]!.headers as Record<string, string>)['x-goog-api-key']).toBe('secret-key')
    expect(calls[0]!.body).toMatchObject({ generationConfig: { responseModalities: ['IMAGE'] } })
    expect(result.mimeType).toBe('image/jpeg')
    expect(result.extension).toBe('jpg')
    expect(result.buffer.byteLength).toBeGreaterThan(0)
  })

  it('SparkRouterProvider usa Gemini nativo cuando image.baseUrl apunta a Google AI', async () => {
    const urls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(String(url))
        if (String(url).endsWith('/health')) return new Response('', { status: 404 })
        return geminiImageResponse('image/png')
      })
    )

    const provider = new SparkRouterProvider()
    const result = await provider.generateImage('Portada mitológica', { type: 'covers' })

    expect(urls.some(u => u.includes(':generateContent'))).toBe(true)
    expect(urls.some(u => u.includes('images/generations'))).toBe(false)
    expect(result.extension).toBe('png')
    expect(provider.lastUsedProvider).toBe('gemini')
  })

  it('GoogleAdkProvider usa Gemini image antes que OpenRouter y cae a OpenRouter si falla', async () => {
    process.env.GOOGLE_API_KEY = 'google-fallback-key'
    process.env.GEMINI_IMAGE_MODEL = 'gemini-3.1-flash-lite-image'
    process.env.OPENROUTER_API_KEY = 'openrouter-fallback-key'

    const urls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const u = String(url)
        urls.push(u)
        if (u.includes('generativelanguage.googleapis.com')) {
          return new Response('quota exceeded', { status: 429 })
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  images: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${SAMPLE_JPG_B64}` } }],
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      })
    )

    const fallback = new GoogleAdkProvider()
    const result = await fallback.generateImage('Portada', { type: 'covers' })

    expect(urls).toHaveLength(2)
    expect(urls[0]).toContain('generativelanguage.googleapis.com')
    expect(urls[1]).toContain('openrouter.ai')
    expect(result.mimeType).toBe('image/png')
  })
})
