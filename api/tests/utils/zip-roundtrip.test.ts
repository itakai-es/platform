import { describe, expect, it, afterAll } from 'vitest'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pipeline } from 'node:stream/promises'
import type { Readable } from 'node:stream'
import { ZipFile } from 'yazl'
import * as yauzl from 'yauzl'
import { sniff } from '../../src/utils/file-signature.js'

/**
 * Ida y vuelta con las dos librerías de ZIP: lo que escribe yazl lo lee yauzl
 * igual, desde un buffer y desde un fichero, con las comprobaciones de nombres
 * y de tamaños encendidas. Así se fija que las dos versiones elegidas funcionan
 * juntas en Node 20.
 */

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
)
const MANIFEST = JSON.stringify({ format: 'itakai-class', version: '1.0', files: 1 })
const CLASS = JSON.stringify({ name: 'Clase de prueba', missions: Array.from({ length: 50 }, (_, i) => ({ i })) })

const ENTRIES: Record<string, { body: Buffer; compress: boolean }> = {
  'manifest.json': { body: Buffer.from(MANIFEST), compress: true },
  'data/class.json': { body: Buffer.from(CLASS), compress: true },
  // Los medios ya comprimidos van sin comprimir otra vez («store»).
  'files/portada.png': { body: PNG, compress: false },
}

function buildZip(): ZipFile {
  const zip = new ZipFile()
  for (const [name, { body, compress }] of Object.entries(ENTRIES)) {
    zip.addBuffer(body, name, { compress })
  }
  zip.end()
  return zip
}

async function readAll(stream: NodeJS.ReadableStream | Readable): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer))
  return Buffer.concat(chunks)
}

const READ_OPTIONS = { lazyEntries: true, validateEntrySizes: true, strictFileNames: true }

/** Cada entrada del ZIP con su contenido y su método de compresión. */
async function readZip(zip: yauzl.ZipFile) {
  const found: Record<string, { body: Buffer; method: number }> = {}
  for await (const entry of zip.eachEntry()) {
    const body = await readAll(await zip.openReadStreamPromise(entry))
    found[entry.fileName] = { body, method: entry.compressionMethod }
  }
  zip.close()
  return found
}

function expectSameEntries(found: Record<string, { body: Buffer; method: number }>) {
  expect(Object.keys(found).sort()).toEqual(Object.keys(ENTRIES).sort())
  for (const [name, { body, compress }] of Object.entries(ENTRIES)) {
    expect(found[name].body.equals(body), name).toBe(true)
    expect(found[name].method, name).toBe(compress ? 8 : 0)
  }
}

describe('yazl escribe, yauzl lee', () => {
  const dirs: string[] = []

  afterAll(async () => {
    await Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true })))
  })

  it('desde un buffer', async () => {
    const buffer = await readAll(buildZip().outputStream)
    expect(sniff(buffer)?.ext).toBe('zip')

    const found = await readZip(await yauzl.fromBufferPromise(buffer, READ_OPTIONS))
    expectSameEntries(found)
    expect(sniff(found['files/portada.png'].body)?.ext).toBe('png')
    expect(JSON.parse(found['manifest.json'].body.toString())).toMatchObject({ version: '1.0' })
  })

  it('desde un fichero temporal, escrito en flujo', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'itakai-zip-'))
    dirs.push(dir)
    const path = join(dir, 'clase.zip')
    await pipeline(buildZip().outputStream, createWriteStream(path))

    expectSameEntries(await readZip(await yauzl.openPromise(path, READ_OPTIONS)))
  })

  it('yauzl rechaza por su cuenta los nombres que se salen de la carpeta', () => {
    expect(yauzl.validateFileName('../fuera.txt')).not.toBeNull()
    expect(yauzl.validateFileName('/etc/passwd')).not.toBeNull()
    expect(yauzl.validateFileName('files\\x.png')).not.toBeNull()
    expect(yauzl.validateFileName('files/portada.png')).toBeNull()
  })
})
