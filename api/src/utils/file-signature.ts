/**
 * Qué es de verdad un fichero, mirando sus primeros bytes y no su nombre ni lo
 * que diga quien lo manda.
 *
 * Es una tabla propia, pequeña y cerrada: la librería habitual (`file-type`)
 * pide Node 22 en su versión actual. Solo reconoce los formatos que la
 * plataforma guarda (imágenes, PDF, vídeo, audio, ZIP y Office, SVG y texto).
 * Lo que no reconoce devuelve `null`, y quien llama lo trata como un fichero
 * cualquiera que solo se descarga.
 *
 * Nunca devuelve `text/html`: una página es texto, y como texto se queda.
 */

export type FileFamily = 'image' | 'video' | 'audio' | 'document' | 'archive' | 'text'

export interface SniffedType {
  /** Tipo MIME con el que se puede servir. */
  mime: string
  /** Extensión con la que se guarda, en minúsculas y sin punto. */
  ext: string
  family: FileFamily
}

/**
 * Bytes que hace falta leer del principio del fichero para decidir. El texto y
 * el SVG se deciden con lo que haya en ese trozo: un SVG con un comentario muy
 * largo delante sale como texto.
 */
export const SNIFF_BYTES = 4096

const PNG: SniffedType = { mime: 'image/png', ext: 'png', family: 'image' }
const JPEG: SniffedType = { mime: 'image/jpeg', ext: 'jpg', family: 'image' }
const GIF: SniffedType = { mime: 'image/gif', ext: 'gif', family: 'image' }
const WEBP: SniffedType = { mime: 'image/webp', ext: 'webp', family: 'image' }
const SVG: SniffedType = { mime: 'image/svg+xml', ext: 'svg', family: 'image' }
const PDF: SniffedType = { mime: 'application/pdf', ext: 'pdf', family: 'document' }
const MP4: SniffedType = { mime: 'video/mp4', ext: 'mp4', family: 'video' }
const MOV: SniffedType = { mime: 'video/quicktime', ext: 'mov', family: 'video' }
const M4A: SniffedType = { mime: 'audio/mp4', ext: 'm4a', family: 'audio' }
const WEBM: SniffedType = { mime: 'video/webm', ext: 'webm', family: 'video' }
const MP3: SniffedType = { mime: 'audio/mpeg', ext: 'mp3', family: 'audio' }
const OGG: SniffedType = { mime: 'audio/ogg', ext: 'ogg', family: 'audio' }
const WAV: SniffedType = { mime: 'audio/wav', ext: 'wav', family: 'audio' }
// Un .docx, un .xlsx o un .pptx son ZIP por dentro: aquí basta con saber eso.
const ZIP: SniffedType = { mime: 'application/zip', ext: 'zip', family: 'archive' }
// El formato de Office antiguo (.doc, .xls, .ppt) es un «compound file» de OLE.
const OLE: SniffedType = { mime: 'application/x-cfb', ext: 'cfb', family: 'document' }
const TEXT: SniffedType = { mime: 'text/plain', ext: 'txt', family: 'text' }

/** Marcas de `ftyp` de la familia MP4 que se aceptan, con el tipo que dan. */
const FTYP_BRANDS: Record<string, SniffedType> = {
  isom: MP4,
  iso2: MP4,
  iso4: MP4,
  iso5: MP4,
  iso6: MP4,
  mp41: MP4,
  mp42: MP4,
  avc1: MP4,
  dash: MP4,
  mmp4: MP4,
  'M4V ': MP4,
  'M4VH': MP4,
  'M4VP': MP4,
  'qt  ': MOV,
  'M4A ': M4A,
  'M4B ': M4A,
}

/**
 * El tipo del fichero que empieza por estos bytes, o `null` si no es uno de los
 * de la tabla. Basta con pasarle los primeros `SNIFF_BYTES`; si se le pasa el
 * fichero entero, solo mira ese principio.
 */
export function sniff(head: Uint8Array): SniffedType | null {
  const bytes = head.subarray(0, SNIFF_BYTES)
  const starts = (signature: readonly number[], offset = 0) =>
    bytes.length >= offset + signature.length &&
    signature.every((b, i) => bytes[offset + i] === b)
  const ascii = (text: string, offset = 0) =>
    starts([...text].map(c => c.charCodeAt(0)), offset)

  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return PNG
  if (starts([0xff, 0xd8, 0xff])) return JPEG
  if (ascii('GIF87a') || ascii('GIF89a')) return GIF
  if (ascii('RIFF')) {
    if (ascii('WEBP', 8)) return WEBP
    if (ascii('WAVE', 8)) return WAV
    return null
  }
  if (ascii('%PDF-')) return PDF
  if (ascii('ftyp', 4)) return ftypBrand(bytes)
  if (starts([0x1a, 0x45, 0xdf, 0xa3])) return isWebm(bytes) ? WEBM : null
  if (ascii('OggS')) return OGG
  if (ascii('ID3') || isMp3Frame(bytes)) return MP3
  if (starts([0x50, 0x4b, 0x03, 0x04]) || starts([0x50, 0x4b, 0x05, 0x06])) return ZIP
  if (starts([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return OLE

  const text = utf8Text(bytes)
  if (text === null) return null
  return looksLikeSvg(text) ? SVG : TEXT
}

/** MP4, MOV o M4A según la marca principal de la caja `ftyp`. */
function ftypBrand(bytes: Uint8Array): SniffedType | null {
  if (bytes.length < 12) return null
  const brand = String.fromCharCode(...bytes.subarray(8, 12))
  return FTYP_BRANDS[brand] ?? null
}

/**
 * Un WebM es un Matroska (cabecera EBML) cuyo `DocType` dice `webm`. Se busca
 * el elemento `DocType` (0x42 0x82) en la cabecera y se compara su valor.
 */
function isWebm(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length, 64)
  for (let i = 4; i + 3 < limit; i++) {
    if (bytes[i] !== 0x42 || bytes[i + 1] !== 0x82) continue
    // El tamaño va con un byte de longitud variable: para «webm» es 0x84.
    if (bytes[i + 2] !== 0x84) return false
    return String.fromCharCode(...bytes.subarray(i + 3, i + 7)) === 'webm'
  }
  return false
}

/**
 * Una trama de MP3 sin etiqueta ID3 delante: 11 bits de sincronía, versión
 * válida y capa III. Así no se confunde con el AAC (capa 00) ni con un JPEG.
 */
function isMp3Frame(bytes: Uint8Array): boolean {
  if (bytes.length < 3) return false
  if (bytes[0] !== 0xff || (bytes[1] & 0xe0) !== 0xe0) return false
  const version = (bytes[1] >> 3) & 0x03
  const layer = (bytes[1] >> 1) & 0x03
  const bitrate = bytes[2] >> 4
  const sampleRate = (bytes[2] >> 2) & 0x03
  return version !== 0x01 && layer === 0x01 && bitrate !== 0x0f && bitrate !== 0 && sampleRate !== 0x03
}

/**
 * El trozo como texto UTF-8, o `null` si no lo es: bytes que no son UTF-8 o
 * caracteres de control (el nulo y los demás salvo tabulador, salto de línea,
 * retorno de carro y salto de página). Si el trozo corta un carácter de varios
 * bytes al final, ese carácter a medias no cuenta. Un trozo vacío no es nada.
 */
function utf8Text(bytes: Uint8Array): string | null {
  if (bytes.length === 0) return null
  let body = bytes
  if (starts3(body, 0xef, 0xbb, 0xbf)) body = body.subarray(3)
  body = body.subarray(0, body.length - incompleteTail(body))

  for (const b of body) {
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d && b !== 0x0c) return null
    if (b === 0x7f) return null
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body)
  } catch {
    return null
  }
}

function starts3(bytes: Uint8Array, a: number, b: number, c: number): boolean {
  return bytes.length >= 3 && bytes[0] === a && bytes[1] === b && bytes[2] === c
}

/** Cuántos bytes del final son un carácter UTF-8 cortado (0 si no hay ninguno). */
function incompleteTail(bytes: Uint8Array): number {
  for (let back = 1; back <= Math.min(3, bytes.length); back++) {
    const b = bytes[bytes.length - back]
    if ((b & 0xc0) === 0x80) continue // byte de continuación: se sigue mirando atrás
    const needed = (b & 0xe0) === 0xc0 ? 2 : (b & 0xf0) === 0xe0 ? 3 : (b & 0xf8) === 0xf0 ? 4 : 1
    return needed > back ? back : 0
  }
  return 0
}

/**
 * ¿Es un SVG? Texto que, quitando espacios, la declaración XML, comentarios y
 * un `DOCTYPE`, empieza por el elemento `<svg`. Solo dice qué es: si se puede
 * guardar lo decide el filtro de SVG (`svg-filter.ts`).
 */
function looksLikeSvg(text: string): boolean {
  let rest = text.replace(/^﻿/, '')
  for (;;) {
    rest = rest.trimStart()
    if (rest.startsWith('<?xml')) {
      const end = rest.indexOf('?>')
      if (end < 0) return false
      rest = rest.slice(end + 2)
    } else if (rest.startsWith('<!--')) {
      const end = rest.indexOf('-->')
      if (end < 0) return false
      rest = rest.slice(end + 3)
    } else if (/^<!DOCTYPE\s/i.test(rest)) {
      const end = rest.indexOf('>')
      if (end < 0) return false
      rest = rest.slice(end + 1)
    } else {
      return /^<svg[\s>/]/.test(rest)
    }
  }
}
