import { describe, expect, it } from 'vitest'
import { ZipFile } from 'yazl'
import { sniff, SNIFF_BYTES } from '../../src/utils/file-signature.js'

/**
 * La tabla de firmas: qué es un fichero por sus primeros bytes. Cada caso usa
 * el principio de un fichero real de ese tipo (copiado de ficheros de verdad o
 * generado con su herramienta), no solo los bytes mágicos.
 */

const hex = (text: string) => Buffer.from(text.replace(/\s+/g, ''), 'hex')
const b64 = (text: string) => Buffer.from(text, 'base64')

/** Un ZIP de verdad, escrito con yazl. */
function zipOf(entries: Record<string, string>): Promise<Buffer> {
  const zip = new ZipFile()
  for (const [name, body] of Object.entries(entries)) zip.addBuffer(Buffer.from(body), name)
  zip.end()
  const chunks: Buffer[] = []
  return new Promise((resolve, reject) => {
    zip.outputStream.on('data', (chunk: Buffer) => chunks.push(chunk))
    zip.outputStream.on('end', () => resolve(Buffer.concat(chunks)))
    zip.outputStream.on('error', reject)
  })
}

/** Un WAV de verdad: cabecera RIFF/WAVE, formato PCM y unas muestras de silencio. */
function wav(): Buffer {
  const samples = Buffer.alloc(16)
  const header = Buffer.alloc(44)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(36 + samples.length, 4)
  header.write('WAVE', 8, 'ascii')
  header.write('fmt ', 12, 'ascii')
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(1, 22) // mono
  header.writeUInt32LE(8000, 24)
  header.writeUInt32LE(16000, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36, 'ascii')
  header.writeUInt32LE(samples.length, 40)
  return Buffer.concat([header, samples])
}

const REAL = {
  // Portada PNG y JPG de las subidas de desarrollo (sus primeros bytes).
  png: hex('89504e470d0a1a0a0000000d4948445200 0003c000000168'),
  jpg: hex('ffd8ffe000104a46494600010100000100010000ffe201d8'),
  // GIF y WebP de 1×1 completos.
  gif: b64('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw=='),
  webp: b64('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA=='),
  // Documento PDF de las subidas de desarrollo.
  pdf: Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'),
  // Vídeo de misión de las subidas de desarrollo (salida de ffmpeg).
  mp4: hex('0000002066747970 69736f6d00000200 69736f6d69736f32 617663316d703431 000004ce6d6f6f76'),
  // QuickTime de un iPhone y audio M4A.
  mov: hex('0000001466747970 7174202000000000 71742020 0000000877696465'),
  m4a: hex('0000001c66747970 4d34412000000200 4d34412069736f6d 69736f32'),
  // Cabecera EBML de un WebM de ffmpeg, y la de un Matroska (.mkv).
  webm: hex('1a45dfa39f4286810142f7810142f2810442f381084282847765626d4287810442858102'),
  mkv: hex('1a45dfa3a34286810142f7810142f2810442f381084282886d6174726f736b614287810442858102'),
  // MP3 con etiqueta ID3v2.4 y MP3 que empieza directamente por una trama (128 kbps, 44,1 kHz).
  mp3: hex('4944330400000000002354535345000000 0f0000034c61766636302e332e313030'),
  mp3Frame: hex('fffb9064000000000000000000000000'),
  // Primera página de un Ogg Vorbis.
  ogg: hex('4f67675300020000000000000000 a1b2c3d4 00000000 a7b5d0f2 011e 01766f72626973'),
  // Cabecera de un .doc de Word 97-2003 (compound file de OLE).
  ole: hex('d0cf11e0a1b11ae1 00000000000000000000000000000000 3e000300feff0900 0600000000000000'),
}

describe('sniff: formatos binarios', () => {
  it.each([
    ['png', REAL.png, 'image/png'],
    ['jpg', REAL.jpg, 'image/jpeg'],
    ['gif', REAL.gif, 'image/gif'],
    ['webp', REAL.webp, 'image/webp'],
    ['pdf', REAL.pdf, 'application/pdf'],
    ['mp4', REAL.mp4, 'video/mp4'],
    ['mov', REAL.mov, 'video/quicktime'],
    ['m4a', REAL.m4a, 'audio/mp4'],
    ['webm', REAL.webm, 'video/webm'],
    ['mp3', REAL.mp3, 'audio/mpeg'],
    ['mp3', REAL.mp3Frame, 'audio/mpeg'],
    ['ogg', REAL.ogg, 'audio/ogg'],
    ['wav', wav(), 'audio/wav'],
    ['cfb', REAL.ole, 'application/x-cfb'],
  ])('reconoce %s', (ext, bytes, mime) => {
    expect(sniff(bytes)).toMatchObject({ ext, mime })
  })

  it('un ZIP, también un .docx (que es un ZIP por dentro), y un ZIP vacío', async () => {
    expect(sniff(await zipOf({ 'manifest.json': '{}' }))).toMatchObject({ ext: 'zip', mime: 'application/zip' })
    const docx = await zipOf({ '[Content_Types].xml': '<Types/>', 'word/document.xml': '<w:document/>' })
    expect(sniff(docx)?.ext).toBe('zip')
    expect(sniff(hex('504b0506000000000000000000000000000000000000'))?.ext).toBe('zip')
  })

  it('basta con el principio del fichero, y lo de después no cuenta', () => {
    const big = Buffer.concat([REAL.png, Buffer.alloc(SNIFF_BYTES * 2)])
    expect(sniff(big)?.ext).toBe('png')
    expect(sniff(big.subarray(0, SNIFF_BYTES))?.ext).toBe('png')
  })

  it('lo que no es de la tabla, o se queda a medias, no es nada', () => {
    expect(sniff(REAL.mkv)).toBeNull() // Matroska que no es WebM
    expect(sniff(hex('0000001c667479706865696300000000'))).toBeNull() // HEIC
    expect(sniff(hex('52494646240000004156492000000000'))).toBeNull() // AVI
    expect(sniff(hex('fff1508000'))).toBeNull() // AAC, no MP3
    expect(sniff(hex('424d3a000000'))).toBeNull() // BMP
    expect(sniff(hex('7f454c46020101'))).toBeNull() // ejecutable ELF
    expect(sniff(hex('4d5a90000300'))).toBeNull() // ejecutable de Windows
    expect(sniff(hex('00000020667479'))).toBeNull() // ftyp cortado
    expect(sniff(Buffer.alloc(0))).toBeNull()
  })
})

describe('sniff: SVG y texto', () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="45"/></svg>'

  it('un SVG, con o sin declaración XML, comentarios y DOCTYPE delante', () => {
    expect(sniff(Buffer.from(svg))).toMatchObject({ ext: 'svg', mime: 'image/svg+xml' })
    expect(sniff(Buffer.from(`﻿<?xml version="1.0" encoding="UTF-8"?>\n<!-- insignia -->\n${svg}`))?.ext).toBe('svg')
    const doctype =
      '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">'
    expect(sniff(Buffer.from(`<?xml version="1.0"?>${doctype}\n${svg}`))?.ext).toBe('svg')
  })

  it('texto UTF-8, con acentos y saltos de línea', () => {
    expect(sniff(Buffer.from('Hola, ¿qué tal?\r\nÑandú, pingüino y €.\n\tFin'))).toMatchObject({
      ext: 'txt',
      mime: 'text/plain',
    })
    expect(sniff(Buffer.from('nombre;nota\nAna;9,5\n'))?.ext).toBe('txt')
  })

  it('una página web es texto, nunca HTML; y XML que no es SVG, también', () => {
    expect(sniff(Buffer.from('<!doctype html><html><script>alert(1)</script></html>'))?.mime).toBe('text/plain')
    expect(sniff(Buffer.from('<?xml version="1.0"?><svgx/>'))?.ext).toBe('txt')
    expect(sniff(Buffer.from('<?xml version="1.0"?><html><svg/></html>'))?.ext).toBe('txt')
  })

  it('un carácter de varios bytes cortado al final del trozo no lo estropea', () => {
    const text = Buffer.from('a'.repeat(SNIFF_BYTES - 1) + 'ñ') // la ñ queda partida en el byte 4096
    expect(sniff(text)?.ext).toBe('txt')
  })

  it('con bytes nulos, controles, UTF-8 roto o UTF-16, no es texto', () => {
    expect(sniff(Buffer.from('hola\0adiós'))).toBeNull()
    expect(sniff(Buffer.from('hola\x01adiós'))).toBeNull()
    expect(sniff(hex('486f6c61c328'))).toBeNull() // «Hola» y un byte que no es UTF-8
    expect(sniff(hex('fffe48006f006c006100'))).toBeNull() // UTF-16
  })
})
