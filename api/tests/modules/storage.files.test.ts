import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { mkdtemp, mkdir, writeFile, rm, symlink, stat, readdir, unlink } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { Readable as ReadableType } from 'node:stream'
import Fastify, { type FastifyInstance } from 'fastify'
import fastifyStatic from '@fastify/static'
import { S3Client } from '@aws-sdk/client-s3'
import { ZipFile } from 'yazl'
import * as yauzl from 'yauzl'
import type { StorageSettings } from '../../src/modules/settings/settings.types.js'

/**
 * La base de ficheros de exportar e importar clases:
 *  - `readStoredFile` lee entero y en flujo un fichero público o privado, de
 *    donde esté (disco o almacenamiento externo), solo de las carpetas que se le
 *    piden, sin salir de las subidas por un enlace simbólico, con el fichero ya
 *    abierto al volver, y nunca de la carpeta de las transferencias;
 *  - la carpeta privada `transfers/` va siempre en disco, aunque la instalación
 *    use almacenamiento externo; la ruta de cada fichero la decide la tarea, y
 *    el estático de `/uploads` no la sirve.
 *
 * La carpeta de subidas se cambia por una temporal antes de cargar el módulo:
 * estas pruebas no escriben en las subidas de verdad.
 */

const settings: StorageSettings = {
  driver: 'local',
  s3: {
    endpoint: 'https://ejemplo.r2.cloudflarestorage.com',
    region: 'auto',
    bucket: 'itakai',
    accessKeyId: 'clave',
    secretAccessKey: 'secreto',
    publicBaseUrl: 'https://ficheros.ejemplo.es',
    forcePathStyle: true,
  },
}

vi.mock('../../src/modules/settings/settings.service.js', () => ({
  getStorageSettings: vi.fn(async () => settings),
}))

const workdir = await mkdtemp(join(tmpdir(), 'itakai-files-'))
const cwd = vi.spyOn(process, 'cwd').mockReturnValue(workdir)
const storage = await import('../../src/modules/storage/storage.service.js')
const transfers = await import('../../src/modules/storage/transfer-files.js')
cwd.mockRestore()

const {
  UPLOADS_ROOT,
  readStoredFile,
  readUpload,
  saveUpload,
  deleteUpload,
  uploadResolver,
  isPublicUploadPath,
  publicUploadFromUrl,
  privateUploadFromUrl,
} = storage
const { transferFilePath, createTransferFile, deleteTransferFile, transfersDir } = transfers

async function put(key: string, body: string | Buffer) {
  await mkdir(join(UPLOADS_ROOT, key, '..'), { recursive: true })
  await writeFile(join(UPLOADS_ROOT, key), body)
}

async function readAll(stream: ReadableType): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

afterAll(async () => {
  await rm(workdir, { recursive: true, force: true })
})

beforeEach(() => {
  settings.driver = 'local'
  vi.restoreAllMocks()
})

describe('la carpeta de subidas de estas pruebas', () => {
  it('es la temporal, no la de verdad', () => {
    expect(UPLOADS_ROOT).toBe(join(workdir, 'uploads'))
    expect(transfersDir()).toBe(join(workdir, 'uploads', 'transfers'))
  })
})

describe('readStoredFile en disco', () => {
  const COVERS = ['covers/', 'ai-generated/covers/'] as const

  beforeAll(async () => {
    await put('covers/portada.png', 'portada')
    await put('badges/insignia.svg', '<svg/>')
    await put('documents/apuntes.pdf', '%PDF-1.4 apuntes')
    await put('submissions/entrega.txt', 'entrega')
    await put('covers/documents/escondido.pdf', 'documento en una portada')
    await put('transfers/11111111-2222-4333-8444-555555555555.zip', 'zip de otra persona')
    await mkdir(join(workdir, 'fuera'), { recursive: true })
    await writeFile(join(workdir, 'fuera', 'secreto.txt'), 'SECRETO-FUERA-DE-LAS-SUBIDAS')
  })

  it('lee públicos y privados enteros, a partir de la URL guardada y con su carpeta', async () => {
    const resolve = await uploadResolver()
    for (const [url, folder, body] of [
      ['/uploads/covers/portada.png', 'covers/', 'portada'],
      ['/uploads/badges/insignia.svg', 'badges/', '<svg/>'],
      ['/uploads/documents/apuntes.pdf', 'documents/', '%PDF-1.4 apuntes'],
      ['/uploads/submissions/entrega.txt', 'submissions/', 'entrega'],
    ]) {
      const stored = resolve(url)
      expect(stored, url).toMatchObject({ origin: 'local' })
      const read = await readStoredFile(stored!, [folder])
      expect(read, url).not.toBeNull()
      expect(read!.length).toBe(Buffer.byteLength(body))
      expect(read!.contentType).toBeNull()
      expect((await readAll(read!.stream)).toString()).toBe(body)
    }
  })

  it('las carpetas son obligatorias y tienen que ser carpetas de verdad', async () => {
    const cover = { key: 'covers/portada.png', origin: 'local' as const }
    for (const folders of [[], [''], ['covers'], ['../'], ['/covers/'], ['covers/../'], ['transfers/']]) {
      await expect(readStoredFile(cover, folders), JSON.stringify(folders)).rejects.toThrow()
    }
    // Sin el segundo argumento no compila; y si llega sin él, tampoco lee nada.
    await expect(
      (readStoredFile as unknown as (s: typeof cover) => Promise<unknown>)(cover)
    ).rejects.toThrow()
  })

  it('solo lee de las carpetas pedidas', async () => {
    const cover = { key: 'covers/portada.png', origin: 'local' as const }
    expect(await readStoredFile(cover, COVERS)).not.toBeNull()
    expect(await readStoredFile(cover, ['badges/'])).toBeNull()
    expect(await readStoredFile({ key: 'badges/insignia.svg', origin: 'local' }, COVERS)).toBeNull()
  })

  it('lo privado, solo si se pide su carpeta tal cual; nunca por defecto ni colgando de otra', async () => {
    expect(await readStoredFile({ key: 'submissions/entrega.txt', origin: 'local' }, COVERS)).toBeNull()
    expect(await readStoredFile({ key: 'documents/apuntes.pdf', origin: 'local' }, COVERS)).toBeNull()
    expect(await readStoredFile({ key: 'documents/apuntes.pdf', origin: 'local' }, ['submissions/'])).toBeNull()
    expect(
      await readStoredFile({ key: 'covers/documents/escondido.pdf', origin: 'local' }, COVERS)
    ).toBeNull()
    expect(
      await readStoredFile({ key: 'covers/documents/escondido.pdf', origin: 'local' }, ['covers/documents/'])
    ).toBeNull()
    expect(await readStoredFile({ key: 'documents/apuntes.pdf', origin: 'local' }, ['documents/'])).not.toBeNull()
  })

  it('lo que no está, no es un fichero o se sale de la carpeta, es null', async () => {
    expect(await readStoredFile({ key: 'covers/no-existe.png', origin: 'local' }, COVERS)).toBeNull()
    expect(await readStoredFile({ key: 'covers', origin: 'local' }, COVERS)).toBeNull()
    expect(await readStoredFile({ key: 'covers/documents', origin: 'local' }, COVERS)).toBeNull()
    expect(await readStoredFile({ key: '../fuera.txt', origin: 'local' }, COVERS)).toBeNull()
    expect(await readStoredFile({ key: 'covers/../covers/portada.png', origin: 'local' }, COVERS)).toBeNull()
  })

  it('no sigue un enlace simbólico en el último tramo', async () => {
    await symlink(join(workdir, 'fuera', 'secreto.txt'), join(UPLOADS_ROOT, 'covers', 'enlace.png'))
    expect(await readStoredFile({ key: 'covers/enlace.png', origin: 'local' }, COVERS)).toBeNull()
  })

  it('ni un enlace simbólico en una carpeta del camino', async () => {
    await mkdir(join(UPLOADS_ROOT, 'ai-generated'), { recursive: true })
    await symlink(join(workdir, 'fuera'), join(UPLOADS_ROOT, 'ai-generated', 'covers'))
    expect(
      await readStoredFile({ key: 'ai-generated/covers/secreto.txt', origin: 'local' }, COVERS)
    ).toBeNull()
    // Un enlace que se queda dentro de las subidas sí se puede recorrer.
    await symlink(join(UPLOADS_ROOT, 'covers'), join(UPLOADS_ROOT, 'covers', 'dentro'))
    const inside = await readStoredFile({ key: 'covers/dentro/portada.png', origin: 'local' }, COVERS)
    expect((await readAll(inside!.stream)).toString()).toBe('portada')
  })

  it('el fichero queda abierto al volver: si lo borran o lo cambian por un enlace, se lee lo que había', async () => {
    await put('badges/real.svg', 'contenido-legitimo')
    const read = await readStoredFile({ key: 'badges/real.svg', origin: 'local' }, ['badges/'])
    await unlink(join(UPLOADS_ROOT, 'badges', 'real.svg'))
    await symlink(join(workdir, 'fuera', 'secreto.txt'), join(UPLOADS_ROOT, 'badges', 'real.svg'))
    expect(read!.length).toBe('contenido-legitimo'.length)
    expect((await readAll(read!.stream)).toString()).toBe('contenido-legitimo')
  })

  it('un fichero borrado mientras se mete en un ZIP con yazl no tira el proceso ni lo deja a medias', async () => {
    await put('covers/a.png', 'portada que se borra')
    const read = await readStoredFile({ key: 'covers/a.png', origin: 'local' }, COVERS)
    await unlink(join(UPLOADS_ROOT, 'covers', 'a.png'))

    const zip = new ZipFile()
    const errors: Error[] = []
    zip.on('error', (error: Error) => errors.push(error))
    zip.addReadStream(read!.stream, 'files/a.png')
    zip.end()
    const zipped = await readAll(zip.outputStream as unknown as ReadableType)
    expect(errors).toEqual([])

    const unzipped = await yauzl.fromBufferPromise(zipped, { lazyEntries: true })
    const contents: string[] = []
    for await (const entry of unzipped.eachEntry()) {
      contents.push((await readAll(await unzipped.openReadStreamPromise(entry))).toString())
    }
    unzipped.close()
    expect(contents).toEqual(['portada que se borra'])
  })

  it('no lee nunca la carpeta de las transferencias, ni disfrazada', async () => {
    const key = 'transfers/11111111-2222-4333-8444-555555555555.zip'
    expect(await readStoredFile({ key, origin: 'local' }, COVERS)).toBeNull()
    expect(await readStoredFile({ key: `covers/../${key}`, origin: 'local' }, COVERS)).toBeNull()
    expect(
      await readStoredFile({ key: key.replace('transfers', 'TRANSFERS'), origin: 'local' }, COVERS)
    ).toBeNull()
  })
})

describe('readStoredFile en el almacenamiento externo (simulado)', () => {
  it('pide al bucket la clave y devuelve el flujo con su tamaño y su tipo', async () => {
    const send = vi.spyOn(S3Client.prototype, 'send').mockImplementation((async () => ({
      Body: Readable.from([Buffer.from('portada en R2')]),
      ContentLength: 13,
      ContentType: 'image/png',
    })) as never)
    const resolve = await uploadResolver()
    const stored = resolve('https://ficheros.ejemplo.es/covers/portada.png')
    expect(stored).toEqual({ key: 'covers/portada.png', origin: 's3' })

    const read = await readStoredFile(stored!, ['covers/'])
    expect(read).toMatchObject({ length: 13, contentType: 'image/png' })
    expect((await readAll(read!.stream)).toString()).toBe('portada en R2')
    expect(send).toHaveBeenCalledTimes(1)
    const command = send.mock.calls[0][0] as unknown as { input: Record<string, unknown> }
    expect(command.input).toEqual({ Bucket: 'itakai', Key: 'covers/portada.png' })
  })

  it('lee también los privados por la URL del bucket, si se pide su carpeta', async () => {
    const send = vi.spyOn(S3Client.prototype, 'send').mockImplementation((async () => ({
      Body: Readable.from([Buffer.from('%PDF')]),
    })) as never)
    const resolve = await uploadResolver()
    const stored = resolve('https://ejemplo.r2.cloudflarestorage.com/itakai/documents/a.pdf')
    expect(stored).toEqual({ key: 'documents/a.pdf', origin: 's3' })
    expect(await readStoredFile(stored!, ['covers/'])).toBeNull()
    expect(send).not.toHaveBeenCalled()
    const read = await readStoredFile(stored!, ['documents/'])
    expect(read).toMatchObject({ length: null, contentType: null })
    expect((await readAll(read!.stream)).toString()).toBe('%PDF')
  })

  it('si el bucket falla o no tiene el fichero, null; las transferencias, ni se piden', async () => {
    const send = vi.spyOn(S3Client.prototype, 'send').mockImplementation((async () => {
      throw Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' })
    }) as never)
    expect(await readStoredFile({ key: 'covers/no-existe.png', origin: 's3' }, ['covers/'])).toBeNull()
    send.mockClear()
    expect(await readStoredFile({ key: 'transfers/x.zip', origin: 's3' }, ['covers/'])).toBeNull()
    expect(send).not.toHaveBeenCalled()
  })
})

describe('readUpload sigue siendo solo para entregas y documentos', () => {
  it('lee las entregas y los documentos, y no las portadas ni las transferencias', async () => {
    expect(await readUpload({ key: 'submissions/entrega.txt', origin: 'local' })).not.toBeNull()
    expect(await readUpload({ key: 'documents/apuntes.pdf', origin: 'local' })).not.toBeNull()
    expect(await readUpload({ key: 'covers/portada.png', origin: 'local' })).toBeNull()
    expect(
      await readUpload({ key: 'transfers/11111111-2222-4333-8444-555555555555.zip', origin: 'local' })
    ).toBeNull()
  })
})

describe('la carpeta privada transfers/', () => {
  const id = randomUUID()

  it('la ruta sale solo del id de la tarea y de la clase de fichero', () => {
    expect(transferFilePath(id, 'export')).toBe(join(UPLOADS_ROOT, 'transfers', `${id}.zip`))
    expect(transferFilePath(id, 'upload')).toBe(join(UPLOADS_ROOT, 'transfers', `${id}.upload`))
  })

  it('un nombre que viene de fuera no decide nada: lanza', () => {
    for (const bad of [
      '../../etc/passwd',
      `${id}/../../covers/x`,
      `${id}.zip`,
      'mi-clase.zip',
      id.toUpperCase(),
      '',
    ]) {
      expect(() => transferFilePath(bad, 'export'), bad).toThrow()
    }
    expect(() => transferFilePath(id, '../covers' as never)).toThrow()
    expect(() => transferFilePath(id, 'constructor' as never)).toThrow()
  })

  it('se crea vacía en disco, sin pisar una que ya exista, y se borra', async () => {
    const path = await createTransferFile(id, 'export')
    expect(path).toBe(transferFilePath(id, 'export'))
    const info = await stat(path)
    expect(info.size).toBe(0)
    expect(info.mode & 0o777).toBe(0o600)
    await expect(createTransferFile(id, 'export')).rejects.toThrow()

    expect(await deleteTransferFile(id, 'export')).toBe(true)
    expect(existsSync(path)).toBe(false)
    // Borrar lo que ya no está no es un fallo; un id que no vale, sí, pero no lanza.
    expect(await deleteTransferFile(id, 'export')).toBe(true)
    expect(await deleteTransferFile('../covers/portada', 'export')).toBe(false)
    expect(existsSync(join(UPLOADS_ROOT, 'covers', 'portada.png'))).toBe(true)
  })

  it('va en disco aunque la instalación use almacenamiento externo', async () => {
    settings.driver = 's3'
    const send = vi.spyOn(S3Client.prototype, 'send')
    const other = randomUUID()
    const path = await createTransferFile(other, 'upload')
    expect(existsSync(path)).toBe(true)
    expect(send).not.toHaveBeenCalled()
    await deleteTransferFile(other, 'upload')
  })

  it('saveUpload no escribe ahí, ni disfrazado; deleteUpload no la borra', async () => {
    settings.driver = 's3'
    const send = vi.spyOn(S3Client.prototype, 'send').mockImplementation((async () => ({})) as never)
    await expect(saveUpload(`transfers/${randomUUID()}.zip`, 'x')).rejects.toThrow()
    await expect(saveUpload(`/transfers/${randomUUID()}.zip`, 'x')).rejects.toThrow()
    await expect(saveUpload(`covers/../transfers/${randomUUID()}.zip`, 'x')).rejects.toThrow()
    expect(send).not.toHaveBeenCalled()

    settings.driver = 'local'
    const victim = await createTransferFile(randomUUID(), 'export')
    const name = victim.split('/').pop()
    expect(await deleteUpload(`/uploads/transfers/${name}`)).toBe(true)
    expect(await deleteUpload(`/uploads/covers/../transfers/${name}`)).toBe(true)
    expect(existsSync(victim)).toBe(true)
  })

  it('cuenta como privada: no es pública, y un enlace no puede apuntarla', () => {
    expect(isPublicUploadPath('/transfers/x.zip')).toBe(false)
    expect(isPublicUploadPath('/transfers')).toBe(false)
    expect(isPublicUploadPath('/TRANSFERS/x.zip')).toBe(false)
    expect(isPublicUploadPath('/covers/../transfers/x.zip')).toBe(false)
    expect(publicUploadFromUrl('/uploads/transfers/x.zip', settings.s3)).toBeNull()
    // Reconocerla como privada es lo que hace que un documento de tipo enlace
    // no pueda apuntar aquí (missions.service rechaza los enlaces a privados).
    expect(privateUploadFromUrl('/uploads/transfers/x.zip', settings.s3)).toEqual({
      key: 'transfers/x.zip',
      origin: 'local',
    })
  })
})

describe('el estático de /uploads no sirve transfers/', () => {
  let app: FastifyInstance
  const id = randomUUID()

  beforeAll(async () => {
    await createTransferFile(id, 'export')
    await writeFile(transferFilePath(id, 'export'), 'PK zip con la clase')
    await put('covers/publica.png', 'portada')

    app = Fastify()
    // La misma configuración que la aplicación para lo que aquí importa.
    await app.register(fastifyStatic, {
      root: UPLOADS_ROOT,
      prefix: '/uploads/',
      decorateReply: false,
      allowedPath: isPublicUploadPath,
    })
    await app.ready()
  })

  afterAll(async () => {
    await app?.close()
  })

  it('las portadas sí salen', async () => {
    const res = await app.inject({ method: 'GET', url: '/uploads/covers/publica.png' })
    expect(res.statusCode).toBe(200)
    expect(res.body).toBe('portada')
  })

  it('el ZIP de una tarea no sale, ni disfrazado en la ruta', async () => {
    expect((await readdir(transfersDir())).includes(`${id}.zip`)).toBe(true)
    for (const url of [
      `/uploads/transfers/${id}.zip`,
      `/uploads/./transfers/${id}.zip`,
      `/uploads//transfers/${id}.zip`,
      `/uploads/covers/../transfers/${id}.zip`,
      `/uploads/transfers%2F${id}.zip`,
      `/uploads/TRANSFERS/${id}.zip`,
      '/uploads/transfers/',
    ]) {
      const res = await app.inject({ method: 'GET', url })
      expect(res.statusCode, url).not.toBe(200)
      expect(res.body, url).not.toContain('PK zip')
    }
  })
})
