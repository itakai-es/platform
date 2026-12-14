import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * El lector del ZIP que se importa (bloque 7, entrega 6) contra el corpus de
 * ZIP maliciosos de ficheros-y-seguridad.md §3 (#6), generados aquí al vuelo:
 * cada uno con lo que se espera, el rechazo del ZIP entero (con su código) o
 * la entrada fuera y su aviso en el informe. Sin base de datos: el ZIP, sus
 * JSON por el lector del formato y cada fichero por sus comprobaciones.
 */

import {
  IMPORT_LIMITS,
  openImportArchive,
  overCompressed,
  precheckFile,
  storedAs,
  type ImportArchive,
} from '../../src/modules/portability/import-files.js'
import { shouldCompress } from '../../src/modules/portability/export-files.js'
import { fitsImportLimits } from '../../src/modules/portability/class-export.js'
import { FORMAT_LIMITS } from '../../src/modules/portability/format/v1.js'
import { deflateRawSync } from 'node:zlib'
import { parseExport, type ImportFile } from '../../src/modules/portability/format/parse.js'
import { fileEntry } from '../../src/modules/portability/format/v1.js'
import { sniff } from '../../src/utils/file-signature.js'
import { MCG_LIMITS, readMyClassGame } from '../../src/modules/portability/myclassgame/index.js'
import { ImportRejectedError, REVIEW_CODES } from '../../src/modules/portability/report.js'
import { archiveOf, brokenZip64, buildZip, sha256, type RawZipEntry } from '../helpers/zip-builder.js'
import { entries as fixtureEntries, snapshot } from './format-fixture.js'

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from(Array.from({ length: 2000 }, (_, i) => (i * 7919) % 251)),
])
const PDF = Buffer.from(`%PDF-1.4\n${'Apuntes. '.repeat(200)}\n%%EOF\n`)
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>')
const HTML = Buffer.from('<!doctype html><html><body><script>alert(document.cookie)</script></body></html>')
const SVG_SCRIPT = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>alert(1)</script><circle cx="5" cy="5" r="4"/></svg>'
)

let dir: string
let n = 0

/** Escribe el ZIP en un fichero de pruebas y lo abre como lo abre quien importa. */
async function open(zip: Buffer): Promise<ImportArchive> {
  const path = join(dir, `zip-${++n}.zip`)
  await writeFile(path, zip)
  return openImportArchive(path)
}

/** El rechazo con el que acaba `promise`, para comprobar su código y su detalle. */
async function rejection(promise: Promise<unknown>): Promise<ImportRejectedError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof ImportRejectedError) return error
    throw error
  }
  throw new Error('Se esperaba un rechazo')
}

/** Abre el ZIP, lee sus JSON y los pasa por el lector del formato, como el análisis. */
async function readAll(zip: Buffer) {
  const archive = await open(zip)
  try {
    const json = await archive.readJson()
    const parsed = parseExport(json.files, { isPlatformUrl: () => false, manifest: json.manifest, skipped: json.skipped })
    return { archive, parsed }
  } catch (error) {
    await archive.close()
    throw error
  }
}

const json = (name: string, data: unknown): RawZipEntry => ({ name, data: Buffer.from(JSON.stringify(data)) })
const SHA = 'a'.repeat(64)

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'itakai-import-'))
})

afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('el ZIP entero se rechaza', () => {
  it('zip-slip y ruta absoluta: un nombre fuera de la lista cerrada', async () => {
    for (const name of ['../../evil.json', '/etc/passwd', 'files/../../evil.png', '..\\..\\evil.json', 'data/../manifest.json']) {
      const error = await rejection(open(buildZip([json('manifest.json', {}), { name, data: Buffer.from('x') }])))
      expect(error.code).toBe('EXPORT_ENTRY_UNEXPECTED')
      expect(error.detail?.entry).toBeTypeOf('string')
    }
  })

  it('una carpeta, o un nombre que no es ASCII aunque se parezca, tampoco está en la lista', async () => {
    const dirEntry = await rejection(open(buildZip([{ name: 'data/', data: Buffer.alloc(0) }])))
    expect(dirEntry.code).toBe('EXPORT_ENTRY_UNEXPECTED')
    // `manifest.json` con una «ѕ» cirílica.
    const lookalike = await rejection(open(buildZip([{ name: 'manifeѕt.json', data: Buffer.from('{}') }])))
    expect(lookalike.code).toBe('EXPORT_ENTRY_UNEXPECTED')
    expect(lookalike.detail?.entry).toMatch(/^manife\?\?t\.json$/)
  })

  it('10 000 entradas', async () => {
    const many = Array.from({ length: 10_000 }, (_, i) => ({
      name: `files/${sha256(Buffer.from(String(i)))}.txt`,
      data: Buffer.from(String(i)),
      method: 0 as const,
    }))
    const error = await rejection(open(buildZip(many)))
    expect(error).toMatchObject({ code: 'EXPORT_ZIP_INVALID', detail: { reason: 'too_many_entries', max: 5000 } })
  })

  it('nombres repetidos', async () => {
    const error = await rejection(open(buildZip([json('manifest.json', {}), json('manifest.json', { otro: true })])))
    expect(error).toMatchObject({ code: 'EXPORT_ZIP_INVALID', detail: { reason: 'duplicate_entry', entry: 'manifest.json' } })
  })

  it('un enlace simbólico', async () => {
    const link = { name: `files/${SHA}.png`, data: Buffer.from('../../../etc/passwd'), method: 0 as const, mode: 0o120777 }
    const error = await rejection(open(buildZip([json('manifest.json', {}), link])))
    expect(error).toMatchObject({ code: 'EXPORT_ZIP_INVALID', detail: { reason: 'symlink' } })
  })

  it('una entrada cifrada', async () => {
    const error = await rejection(open(buildZip([{ ...json('manifest.json', {}), flags: 1 }])))
    expect(error).toMatchObject({ code: 'EXPORT_ZIP_INVALID', detail: { reason: 'encrypted', entry: 'manifest.json' } })
  })

  it('un ZIP64 roto, uno truncado y uno que solo empieza como un ZIP', async () => {
    for (const zip of [
      brokenZip64([json('manifest.json', {})]),
      buildZip([json('manifest.json', {})]).subarray(0, 40),
      Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('no soy un zip')]),
    ]) {
      const error = await rejection(open(zip))
      expect(error).toMatchObject({ code: 'EXPORT_ZIP_INVALID', detail: { reason: 'unreadable' } })
    }
  })

  it('una bomba: lo que dice que ocupa descomprimido pasa del tope del archivo', async () => {
    const bomb = { name: `files/${SHA}.png`, data: Buffer.alloc(1000), declaredSize: 3_000_000_000 }
    const error = await rejection(open(buildZip([json('manifest.json', {}), bomb])))
    expect(error).toMatchObject({ code: 'EXPORT_ZIP_INVALID', detail: { reason: 'too_large', max: IMPORT_LIMITS.totalBytes } })
  })

  it('un JSON de 100 MB (un byte repetido, unos cientos de KB comprimido), sin descomprimirlo', async () => {
    const big = Buffer.alloc(100 * 1024 * 1024, 0x20)
    const zip = buildZip([{ name: 'data/missions.json', data: big }])
    expect(zip.length).toBeLessThan(1024 * 1024)
    const error = await rejection(open(zip))
    expect(error).toMatchObject({ code: 'EXPORT_JSON_TOO_LARGE', entity: 'missions' })
  })

  it('un JSON cuya cabecera miente sobre su tamaño: se corta al pasar de lo que dice', async () => {
    const lie = { name: 'data/missions.json', data: Buffer.alloc(2 * 1024 * 1024, 0x20), declaredSize: 100 }
    const files = fixtureEntries()
    const archive = await open(buildZip([{ name: 'manifest.json', data: Buffer.from(files['manifest.json']!) }, lie]))
    try {
      const error = await rejection(archive.readJson())
      expect(error).toMatchObject({ code: 'EXPORT_ZIP_INVALID', detail: { reason: 'unreadable', entry: 'data/missions.json' } })
    } finally {
      await archive.close()
    }
  })

  it('los ficheros de datos que esta versión no conoce ni se descomprimen: sobran o, en una menor más nueva, solo se avisa', async () => {
    const files = fixtureEntries()
    // Contenido roto que dice medir 16 MB: si se intentara leer, el ZIP no se podría leer.
    const extras = Array.from({ length: 16 }, (_, i) => ({
      name: `data/x${i}.json`,
      data: Buffer.from('esto no es deflate'),
      method: 8 as const,
      raw: true,
      declaredSize: 16 * 1024 * 1024,
    }))
    const zipOf = (version: string) =>
      buildZip([
        ...Object.entries(files).map(([name, text]) => ({
          name,
          data: Buffer.from(name === 'manifest.json' ? text.replace('"formatVersion": "1.0"', `"formatVersion": "${version}"`) : text),
        })),
        ...extras,
      ])
    const same = await rejection(readAll(zipOf('1.0')))
    expect(same).toMatchObject({ code: 'EXPORT_ENTRY_UNEXPECTED', detail: { entry: 'data/x0.json' } })

    const { archive, parsed } = await readAll(zipOf('1.4'))
    await archive.close()
    expect(parsed.report.filter(item => item.code === REVIEW_CODES.NEWER_VERSION_FIELD).map(item => item.detail?.entry)).toEqual(
      extras.map(extra => extra.name)
    )
  })

  it('todos los JSON juntos tienen su tope, y se mira antes de descomprimirlos', async () => {
    const files = fixtureEntries()
    const big = (name: string) => ({ name, data: Buffer.from('roto'), method: 8 as const, raw: true, declaredSize: IMPORT_LIMITS.jsonBytes })
    const zip = buildZip([
      ...Object.entries(files)
        .filter(([name]) => name !== 'data/missions.json' && name !== 'data/enigmas.json')
        .map(([name, text]) => ({ name, data: Buffer.from(text) })),
      big('data/missions.json'),
      big('data/enigmas.json'),
    ])
    const archive = await open(zip)
    try {
      const error = await rejection(archive.readJson())
      expect(error).toMatchObject({ code: 'EXPORT_JSON_TOO_LARGE', entity: null, detail: { max: IMPORT_LIMITS.jsonTotalBytes } })
    } finally {
      await archive.close()
    }
  })

  it('un JSON de 16 MB hecho para dar millones de fallos se rechaza en el primero, sin acumularlos', async () => {
    const files = fixtureEntries()
    // Unos 5,6 millones de filas vacías: cada una, un fallo para zod.
    const rows = `[${'[],'.repeat(Math.floor(IMPORT_LIMITS.jsonBytes / 3) - 2)}[]]`
    expect(rows.length).toBeLessThanOrEqual(IMPORT_LIMITS.jsonBytes)
    const zip = buildZip(
      Object.entries({ ...files, 'data/enigmas.json': rows }).map(([name, text]) => ({ name, data: Buffer.from(text) }))
    )
    const started = Date.now()
    const error = await rejection(readAll(zip))
    expect(error).toMatchObject({ code: 'EXPORT_LIMIT_EXCEEDED', entity: 'enigmas' })
    expect(Date.now() - started).toBeLessThan(15_000)
  })

  it('una copia de MyClassGame con millones de piezas se rechaza sin leerla', () => {
    const pieces = `{"classId":"x","classes":[${'[],'.repeat(5_000_000)}[]]}`
    expect(pieces.length).toBeLessThan(MCG_LIMITS.bytes)
    const started = Date.now()
    expect(() => readMyClassGame(pieces)).toThrow(
      expect.objectContaining({ code: 'MCG_NOT_RECOGNIZED', detail: { reason: 'too_large' } })
    )
    expect(Date.now() - started).toBeLessThan(2000)
  })

  it('un JSON con `__proto__`: un campo que el formato no tiene, sin tocar el prototipo de nada', async () => {
    const files = fixtureEntries()
    const manifest = files['manifest.json']!.replace(/^\{/, '{"__proto__": {"polluted": "sí"},')
    const missions = files['data/missions.json']!.replace('"id": "m1"', '"__proto__": {"polluted": "sí"}, "id": "m1"')
    for (const edit of [{ 'manifest.json': manifest }, { 'data/missions.json': missions }]) {
      const zip = buildZip(Object.entries({ ...files, ...edit }).map(([name, text]) => ({ name, data: Buffer.from(text) })))
      const error = await rejection(readAll(zip))
      expect(error.code).toBe('EXPORT_FIELD_UNKNOWN')
      expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    }
  })
})

describe('un fichero que no pasa sus comprobaciones se queda fuera, con su aviso', () => {
  /** La clase del formato con estos ficheros en el ZIP: portada (f1), documento (f2) e insignia (f3). */
  function zipWith(
    files: { cover?: Buffer; document?: Buffer; badge?: Buffer },
    entries?: (list: RawZipEntry[]) => RawZipEntry[]
  ) {
    return archiveOf(snapshot(), {
      files: new Map([
        ['f1', { data: files.cover ?? PNG, ext: 'png', mimeType: 'image/png' }],
        ['f2', { data: files.document ?? PDF, ext: 'pdf', mimeType: 'application/pdf', originalName: 'apuntes.pdf' }],
        ['f3', { data: files.badge ?? SVG, ext: 'svg', mimeType: 'image/svg+xml' }],
      ]),
      info: new Map([
        ['f4', { kind: 'link', url: 'https://example.invalid/lectura' }],
        ['f5', { kind: 'static', path: '/app/ayuda/portada.svg' }],
      ]),
      entries,
    })
  }

  /** Cada fichero del archivo, leído y comprobado para su uso, como al importar. */
  async function check(zip: Buffer) {
    const { archive, parsed } = await readAll(zip)
    try {
      const out: Record<string, unknown> = {}
      for (const file of parsed.files) {
        const read = await archive.readFile(file)
        const use = file.uses[0]!
        out[use] = read.ok ? storedAs(file, use, read.data, read.sniffed) : read
      }
      return out
    } finally {
      await archive.close()
    }
  }

  it('los buenos pasan, con la extensión y el tipo de su contenido', async () => {
    expect(await check(zipWith({}))).toEqual({
      cover: { ok: true, ext: 'png', mime: 'image/png' },
      document: { ok: true, ext: 'pdf', mime: 'application/pdf' },
      badge: { ok: true, ext: 'svg', mime: 'image/svg+xml' },
    })
  })

  it('un PNG que es HTML, un SVG con <script> y un «PDF» que no lo es', async () => {
    expect(await check(zipWith({ cover: HTML, document: Buffer.from('<html><body>No soy un PDF</body></html>'), badge: SVG_SCRIPT }))).toEqual({
      cover: { ok: false, code: REVIEW_CODES.FILE_TYPE_MISMATCH },
      document: { ok: false, code: REVIEW_CODES.FILE_TYPE_MISMATCH },
      badge: { ok: false, code: REVIEW_CODES.BADGE_IMAGE_REJECTED },
    })
  })

  it('uno que falta en el ZIP, uno que no cuadra con su huella y uno cuya cabecera miente', async () => {
    const coverName = fileEntry({ sha256: sha256(PNG), ext: 'png' })
    const pdfName = fileEntry({ sha256: sha256(PDF), ext: 'pdf' })
    const svgName = fileEntry({ sha256: sha256(SVG), ext: 'svg' })
    const result = await check(
      zipWith({}, list =>
        list.flatMap(entry => {
          if (entry.name === coverName) return []
          // Mismo tamaño, otro contenido.
          if (entry.name === pdfName) return [{ ...entry, data: Buffer.from(PDF.toString().replace('Apuntes', 'Apuntez')) }]
          // Dice medir lo que dice el manifiesto, pero da más al descomprimirlo.
          if (entry.name === svgName) {
            return [{ ...entry, data: Buffer.concat([SVG, Buffer.alloc(5000, 0x20)]), method: 8 as const, declaredSize: SVG.length }]
          }
          return [entry]
        })
      )
    )
    expect(result).toEqual({
      cover: { ok: false, code: REVIEW_CODES.FILE_MISSING_IN_ARCHIVE },
      document: { ok: false, code: REVIEW_CODES.FILE_HASH_MISMATCH },
      badge: { ok: false, code: REVIEW_CODES.FILE_HASH_MISMATCH },
    })
  })

  it('uno que pasa del tope de un fichero se queda fuera, sin descomprimirlo', async () => {
    const coverName = fileEntry({ sha256: sha256(PNG), ext: 'png' })
    const result = await check(
      zipWith({}, list =>
        // Tal cual, sin comprimir: pesa lo que dice, y aun así pasa del tope.
        list.map(entry => (entry.name === coverName ? { ...entry, data: Buffer.alloc(IMPORT_LIMITS.fileBytes + 1), method: 0 as const } : entry))
      )
    )
    expect(result.cover).toEqual({ ok: false, code: REVIEW_CODES.FILE_TOO_LARGE })
  })

  it('una bomba dentro de files/ (50 MB de ceros en unos KB) rechaza el ZIP entero', async () => {
    const coverName = fileEntry({ sha256: sha256(PNG), ext: 'png' })
    const zip = zipWith({}, list =>
      list.map(entry => (entry.name === coverName ? { ...entry, data: Buffer.alloc(IMPORT_LIMITS.fileBytes + 1), method: 8 as const } : entry))
    )
    expect(zip.length).toBeLessThan(1024 * 1024)
    const error = await rejection(open(zip))
    expect(error).toMatchObject({ code: 'EXPORT_ZIP_INVALID', detail: { reason: 'too_compressed' } })
  })
})

describe('lo que comprime demasiado: unos pocos MB que llenarían el disco', () => {
  const zeros = (bytes: number) => Buffer.alloc(bytes)

  it('un fichero grande que ocuparía más de 100 veces lo que pesa se queda fuera, con su aviso', async () => {
    const snap = snapshot()
    snap.missions[0]!.documents[0]!.fileName = 'ceros.bin'
    const doc = zeros(2 * 1024 * 1024)
    const zip = archiveOf(snap, {
      files: new Map([
        ['f1', { data: PNG, ext: 'png', mimeType: 'image/png' }],
        ['f2', { data: doc, ext: 'bin', mimeType: 'application/octet-stream', originalName: 'ceros.bin' }],
        ['f3', { data: SVG, ext: 'svg', mimeType: 'image/svg+xml' }],
      ]),
      info: new Map([
        ['f4', { kind: 'link', url: 'https://example.invalid/lectura' }],
        ['f5', { kind: 'static', path: '/app/ayuda/portada.svg' }],
      ]),
      entries: list => list.map(entry => (entry.name.endsWith('.bin') ? { ...entry, method: 8 as const } : entry)),
    })
    const { archive, parsed } = await readAll(zip)
    try {
      const file = parsed.files.find(f => f.ext === 'bin')!
      expect(precheckFile(archive, file)).toEqual({ code: REVIEW_CODES.FILE_TOO_LARGE, reason: 'compression' })
      expect(await archive.readFile(file)).toEqual({ ok: false, code: REVIEW_CODES.FILE_TOO_LARGE, reason: 'compression' })
      // Los demás, bien.
      const cover = parsed.files.find(f => f.ext === 'png')!
      expect(await archive.readFile(cover)).toMatchObject({ ok: true })
    } finally {
      await archive.close()
    }
  })

  it('si comprimen demasiado todos juntos, se rechaza el ZIP entero sin descomprimir nada', async () => {
    // 40 ficheros de 1 MiB de ceros: cada uno, por debajo del tope de uno; juntos, unos KB que serían 40 MB.
    const many = Array.from({ length: 40 }, (_, i) => ({
      name: `files/${sha256(Buffer.from(String(i)))}.bin`,
      data: zeros(1024 * 1024),
    }))
    const error = await rejection(open(buildZip([json('manifest.json', {}), ...many])))
    expect(error).toMatchObject({ code: 'EXPORT_ZIP_INVALID', detail: { reason: 'too_compressed', max: 100 } })
  })

  it('un texto o un PDF de verdad no se acercan', async () => {
    const words = ['misión', 'enigma', 'faro', 'mapa', 'ruta', 'pista', 'bitácora', 'isla', 'tormenta', 'luz']
    let seed = 7
    const text = Buffer.from(
      Array.from({ length: 400_000 }, () => {
        seed = (seed * 1103515245 + 12345) % 2147483648
        return words[seed % words.length]
      }).join(' ')
    )
    expect(text.length).toBeGreaterThan(IMPORT_LIMITS.compressionCheckedFrom)
    const compressed = deflateRawSync(text).length
    expect(overCompressed(text.length, compressed, IMPORT_LIMITS.compressionCheckedFrom)).toBe(false)
    expect(text.length / compressed).toBeLessThan(IMPORT_LIMITS.compressionRatio / 4)
  })

  it('el exportador guarda tal cual lo que podría comprimir demasiado', () => {
    expect(shouldCompress({ ext: 'pdf', size: 100_000 })).toBe(true)
    expect(shouldCompress({ ext: 'pdf', size: IMPORT_LIMITS.compressionCheckedFrom })).toBe(false)
    expect(shouldCompress({ ext: 'png', size: 10 })).toBe(false)
  })
})

describe('el exportador no escribe lo que no se podría importar', () => {
  const json = { 'manifest.json': '{}', 'data/class.json': '{}' }

  it('ni más bytes de los que admite el ZIP, ni más entradas, ni JSON que pasen de sus topes', () => {
    expect(fitsImportLimits(json, [{ size: 1000 }])).toBe(true)
    expect(fitsImportLimits(json, [{ size: FORMAT_LIMITS.zipBytes }])).toBe(false)
    expect(fitsImportLimits(json, Array.from({ length: FORMAT_LIMITS.zipEntries - 1 }, () => ({ size: 1 })))).toBe(false)
    expect(fitsImportLimits({ ...json, 'data/missions.json': `[${'[],'.repeat(FORMAT_LIMITS.jsonContainers)}[]]` }, [])).toBe(false)
    expect(FORMAT_LIMITS.files + 10).toBe(FORMAT_LIMITS.zipEntries)
  })
})

describe('la firma tiene que encajar con la extensión y con el uso', () => {
  const as = (ext: string, use: 'cover' | 'document' | 'badge', data: Buffer) =>
    storedAs({ ext } as Pick<ImportFile, 'ext'>, use, data, sniff(data))
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46])
  const DOCX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(40)])

  it('una portada solo es una imagen; un SVG, no', () => {
    expect(as('png', 'cover', PNG)).toMatchObject({ ok: true, ext: 'png' })
    // Un JPEG con extensión .png es una imagen: se guarda como lo que es.
    expect(as('png', 'cover', JPEG)).toEqual({ ok: true, ext: 'jpg', mime: 'image/jpeg' })
    expect(as('svg', 'cover', SVG)).toMatchObject({ ok: false, code: REVIEW_CODES.FILE_TYPE_MISMATCH })
    expect(as('pdf', 'cover', PDF)).toMatchObject({ ok: false, code: REVIEW_CODES.FILE_TYPE_MISMATCH })
  })

  it('un documento, lo que diga su extensión; si no la conoce, para descargar y nunca como página', () => {
    expect(as('docx', 'document', DOCX)).toEqual({
      ok: true,
      ext: 'docx',
      mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    })
    expect(as('pdf', 'document', PNG)).toMatchObject({ ok: false, code: REVIEW_CODES.FILE_TYPE_MISMATCH })
    expect(as('html', 'document', HTML)).toEqual({ ok: true, ext: 'html', mime: 'text/plain' })
    expect(as('bin', 'document', Buffer.from([0, 1, 2, 3]))).toEqual({ ok: true, ext: 'bin', mime: 'application/octet-stream' })
    // Un CSV en Latin-1 no es UTF-8, pero es texto de su extensión.
    expect(as('csv', 'document', Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]))).toMatchObject({ ok: true, ext: 'csv' })
  })
})
