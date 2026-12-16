import type { GeneratedImageResult } from './provider.interface.js'

const GOOGLE_AI_HOST = 'generativelanguage.googleapis.com'
const DEFAULT_GEMINI_IMAGE_MODEL = 'gemini-3.1-flash-lite-image'
const DEFAULT_TIMEOUT_MS = 90_000

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        inlineData?: {
          mimeType?: string
          data?: string
        }
      }>
    }
  }>
}

export function isGoogleAiBaseUrl(baseUrl: string | null | undefined): boolean {
  if (!baseUrl) return false
  try {
    return new URL(baseUrl).hostname.toLowerCase() === GOOGLE_AI_HOST
  } catch {
    return false
  }
}

function extensionFromMime(mimeType: string): string {
  if (mimeType.includes('jpeg') || mimeType.includes('jpg')) return 'jpg'
  if (mimeType.includes('webp')) return 'webp'
  return 'png'
}

export function normalizeGeminiModelName(model?: string): string {
  const cleaned = (model || DEFAULT_GEMINI_IMAGE_MODEL).trim().replace(/^models\//, '')
  return cleaned || DEFAULT_GEMINI_IMAGE_MODEL
}

export async function generateGeminiImage(options: {
  apiKey: string
  model?: string
  prompt: string
  timeoutMs?: number
}): Promise<GeneratedImageResult> {
  const apiKey = options.apiKey.trim()
  if (!apiKey) {
    throw new Error('GOOGLE_API_KEY not configured')
  }

  const model = normalizeGeminiModelName(options.model)
  const url = `https://${GOOGLE_AI_HOST}/v1beta/models/${encodeURIComponent(model)}:generateContent`

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: options.prompt }] }],
      generationConfig: { responseModalities: ['IMAGE'] },
    }),
    signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
  })

  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error(`Gemini Image API ${response.status}: ${detail || response.statusText}`)
  }

  const data = (await response.json()) as GeminiGenerateContentResponse
  const parts = data.candidates?.[0]?.content?.parts ?? []
  const imagePart = parts.find(part => part.inlineData?.data)

  if (!imagePart?.inlineData?.data) {
    throw new Error('Gemini Image API returned no image data')
  }

  const mimeType = imagePart.inlineData.mimeType || 'image/png'
  const buffer = Buffer.from(imagePart.inlineData.data, 'base64')
  if (buffer.byteLength === 0) {
    throw new Error('Gemini Image API returned empty image data')
  }

  return {
    mimeType,
    buffer,
    extension: extensionFromMime(mimeType),
  }
}
