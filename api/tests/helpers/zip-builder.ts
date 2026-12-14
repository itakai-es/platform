import { createHash } from 'node:crypto'
import { crc32, deflateRawSync } from 'node:zlib'
import { exportEntries, serializeSnapshot } from '../../src/modules/portability/format/serialize.js'
import { fileEntry, type ExportFileInfo } from '../../src/modules/portability/format/v1.js'
import type { ClassSnapshot, FileRef } from '../../src/modules/portability/snapshot.js'

/**
 * Un ZIP escrito a mano, byte a byte, para las pruebas de importar: así se
 * pueden fabricar los que ningún programa de verdad escribe (nombres con
 * `../`, entradas repetidas, cifradas o que son enlaces, tamaños que mienten,
 * un ZIP64 roto…). Nada de esto se guarda en el repositorio: se genera al vuelo.
 */

export interface RawZipEntry {
  /** El nombre tal cual, en bytes o en texto (UTF-8). */
  name: string | Buffer
  data: Buffer
  /** 0, tal cual; 8, *deflate* (por defecto). */
  method?: 0 | 8
  /** Lo que dice el ZIP que mide descomprimido, si no es la verdad. */
  declaredSize?: number
  /** Bits de la cabecera (1, cifrada). */
  flags?: number
  /** Permisos Unix (`0o120777`, un enlace simbólico): el ZIP lo hizo un Unix. */
  mode?: number
  /** `data` va tal cual, sin comprimir aunque el método diga *deflate* (un contenido roto). */
  raw?: boolean
}

export function buildZip(entries: RawZipEntry[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.isBuffer(entry.name) ? entry.name : Buffer.from(entry.name, 'utf8')
    const method = entry.method ?? 8
    const body = method === 8 && !entry.raw ? deflateRawSync(entry.data) : entry.data
    const crc = crc32(entry.data)
    const size = entry.declaredSize ?? entry.data.length
    const flags = entry.flags ?? 0

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0x21, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(size, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, name, body)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(entry.mode === undefined ? 20 : (3 << 8) | 20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(flags, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0x21, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(size, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(entry.mode === undefined ? 0 : (entry.mode << 16) >>> 0, 38)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, name)

    offset += local.length + name.length + body.length
  }
  const directory = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

/**
 * Un ZIP64 roto: sus cifras del final, a tope, y el localizador del registro
 * ZIP64 en su sitio, pero apuntando a algo que no es ese registro (la primera
 * cabecera local).
 */
export function brokenZip64(entries: RawZipEntry[]): Buffer {
  const zip = buildZip(entries)
  const end = zip.length - 22
  const broken = Buffer.from(zip)
  broken.writeUInt16LE(0xffff, end + 8)
  broken.writeUInt16LE(0xffff, end + 10)
  broken.writeUInt32LE(0xffffffff, end + 16)
  const locator = Buffer.alloc(20)
  locator.writeUInt32LE(0x07064b50, 0)
  locator.writeUInt32LE(0, 4)
  locator.writeBigUInt64LE(0n, 8)
  locator.writeUInt32LE(1, 16)
  return Buffer.concat([broken.subarray(0, end), locator, broken.subarray(end)])
}

export const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex')

/** Un fichero de una instantánea, con su contenido, para meterlo en el ZIP. */
export interface ArchiveFile {
  data: Buffer
  ext: string
  mimeType?: string
  originalName?: string | null
}

export interface ArchiveOptions {
  /** Ficheros de la instantánea que van en el ZIP, por su referencia. */
  files?: Map<FileRef, ArchiveFile>
  /** Lo que dice el manifiesto de las demás referencias (enlaces, rutas, ausentes). */
  info?: Map<FileRef, ExportFileInfo | null>
  /** Cambia los JSON antes de meterlos en el ZIP. */
  edit?: (json: Record<string, string>) => Record<string, string>
  /** Cambia las entradas antes de escribir el ZIP (quitar o cambiar ficheros). */
  entries?: (entries: RawZipEntry[]) => RawZipEntry[]
  appVersion?: string
}

/**
 * Un ZIP de una clase en el formato v1, escrito desde una instantánea: sus
 * JSON (como los escribe el exportador) y cada fichero en `files/`.
 */
export function archiveOf(snapshot: ClassSnapshot, options: ArchiveOptions = {}): Buffer {
  const info = new Map(options.info ?? [])
  for (const [ref, file] of options.files ?? []) {
    info.set(ref, {
      kind: 'file',
      sha256: sha256(file.data),
      size: file.data.length,
      ext: file.ext,
      mimeType: file.mimeType ?? 'application/octet-stream',
      originalName: file.originalName ?? null,
      missing: false,
    })
  }
  const serialized = serializeSnapshot(snapshot, {
    locale: 'es',
    files: info,
    exportedAt: new Date('2026-11-01T00:00:00.000Z'),
    appVersion: options.appVersion ?? '0.9.0',
    omitted: { teachers: 1, teamMissions: [] },
  })
  let json = exportEntries(serialized)
  if (options.edit) json = options.edit(json)
  let entries: RawZipEntry[] = Object.entries(json).map(([name, text]) => ({ name, data: Buffer.from(text) }))
  const seen = new Set<string>()
  for (const file of options.files?.values() ?? []) {
    const name = fileEntry({ sha256: sha256(file.data), ext: file.ext })
    if (seen.has(name)) continue
    seen.add(name)
    entries.push({ name, data: file.data, method: 0 })
  }
  if (options.entries) entries = options.entries(entries)
  return buildZip(entries)
}
