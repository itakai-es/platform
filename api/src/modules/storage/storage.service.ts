import { mkdir, writeFile, unlink, stat, open, realpath, type FileHandle } from 'fs/promises'
import { constants, createReadStream, existsSync } from 'fs'
import { basename, dirname, join, posix, resolve, sep } from 'path'
import type { Readable } from 'stream'
import { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3'
import { getStorageSettings } from '../settings/settings.service.js'
import type { S3StorageConfig, StorageSettings } from '../settings/settings.types.js'

/**
 * Capa de almacenamiento de ficheros subidos (portadas e imágenes generadas por
 * IA, avatares, insignias, documentos de misión, entregas de alumnos…).
 *
 * Driver por defecto: `local` (disco, servido por Fastify en `/uploads`).
 * Driver opcional: `s3` (Cloudflare R2 u otro S3-compatible), configurable desde
 * el panel de administración. En modo S3 se devuelven URLs públicas absolutas
 * (bucket público / dominio propio de R2), de modo que el servido es directo.
 *
 * Todos los sitios de subida pasan por `saveUpload`, así que cambiar de local a
 * R2 no requiere tocar código.
 *
 * PREFIJOS PRIVADOS (`PRIVATE_PREFIXES`): `submissions/` y `documents/` guardan
 * trabajo del alumnado y material de clase, y solo se entregan tras comprobar el
 * acceso (módulo `files`). `transfers/` guarda las exportaciones e importaciones
 * de clases en curso: va siempre en disco, nunca en el almacenamiento externo, y
 * solo se toca con `transfer-files.ts`. Por eso:
 *  - el servido estático de `/uploads` los deja fuera;
 *  - con driver `s3`, las entregas y los documentos se leen desde el bucket con
 *    `readUpload`, nunca por su URL pública, y el bucket debería mantener
 *    `submissions/` y `documents/` sin acceso público (solo las credenciales de
 *    la instancia). Si el bucket es público de raíz —el caso habitual de R2 con
 *    dominio propio—, hay que restringir esos prefijos en el propio bucket o en
 *    el borde; el resto (`badges/`, `covers/`, `help/`,
 *    `ai-generated/`, avatares) sí es público a propósito.
 */

/** Carpeta de subidas en disco (el volumen de subidas en los contenedores). */
export const UPLOADS_ROOT = join(process.cwd(), 'uploads')

// Cliente S3 cacheado por firma de configuración (se recrea si cambia en el panel).
let _s3: { client: S3Client; sig: string } | null = null

function getS3Client(cfg: S3StorageConfig): S3Client {
  const sig = [cfg.endpoint, cfg.region, cfg.accessKeyId, cfg.secretAccessKey, cfg.forcePathStyle].join('|')
  if (_s3 && _s3.sig === sig) return _s3.client
  const client = new S3Client({
    region: cfg.region || 'auto',
    endpoint: cfg.endpoint || undefined,
    forcePathStyle: cfg.forcePathStyle,
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
  })
  _s3 = { client, sig }
  return client
}

/** ¿Está el modo S3 activo Y suficientemente configurado para usarlo? */
function useS3(storage: StorageSettings): boolean {
  return storage.driver === 's3' && !!storage.s3.bucket && !!storage.s3.accessKeyId
}

function s3PublicUrl(cfg: S3StorageConfig, key: string): string {
  const base = (cfg.publicBaseUrl || `${cfg.endpoint}/${cfg.bucket}`).replace(/\/+$/, '')
  return `${base}/${key}`
}

/**
 * Clave y almacenamiento a los que apunta una URL guardada, o null si no apunta
 * a ninguno de los dos. La clave se normaliza, así que `/uploads/./documents/x`
 * y `/uploads/covers/../documents/x` se reconocen igual que `/uploads/documents/x`.
 *
 * El almacenamiento sale de la FORMA de la URL, no del driver de ahora: un
 * fichero guardado como `/uploads/...` está en disco aunque hoy el driver sea
 * externo (y al revés), así que tras cambiar de driver las filas de antes se
 * siguen leyendo y borrando donde están.
 */
function locateUpload(fileUrl: string, s3: S3StorageConfig): StoredUpload | null {
  const at = (raw: string, origin: StoredUpload['origin']): StoredUpload | null => {
    const key = normalizeUploadKey(raw)
    return key ? { key, origin } : null
  }

  if (fileUrl.startsWith('/uploads/')) return at(fileUrl.slice('/uploads/'.length), 'local')
  const candidates = [
    s3.publicBaseUrl,
    s3.endpoint && s3.bucket ? `${s3.endpoint}/${s3.bucket}` : '',
  ]
  for (const c of candidates) {
    const base = (c || '').replace(/\/+$/, '')
    if (base && fileUrl.startsWith(base + '/')) return at(fileUrl.slice(base.length + 1), 's3')
  }
  return null
}

// ─────────────────────────── Ficheros privados ───────────────────────────

/** Carpetas privadas con ficheros de las clases: se entregan por `/files`. */
const CLASS_PRIVATE_PREFIXES = ['submissions/', 'documents/'] as const

/**
 * Carpeta privada de las tareas de exportar e importar clases. Solo en disco y
 * solo con `transfer-files.ts`: ni `saveUpload`, ni `readUpload`, ni
 * `readStoredFile`, ni `deleteUpload` la tocan.
 */
export const TRANSFERS_PREFIX = 'transfers/'

/**
 * Carpetas que el estático de `/uploads` no sirve nunca: lo de las clases solo
 * sale por `/files`, tras comprobar el acceso, y lo de las transferencias, por
 * su propia descarga.
 */
export const PRIVATE_PREFIXES = [...CLASS_PRIVATE_PREFIXES, TRANSFERS_PREFIX] as const

/** Un fichero guardado, localizado: su clave y dónde está. */
export interface StoredUpload {
  key: string
  origin: 'local' | 's3'
}

/**
 * Clave canónica de una ruta o clave de subida, o null si no nombra un fichero
 * de dentro de `uploads/`. Es la forma única con la que se compara luego: así
 * `./documents/x`, `documents//x` y `covers/../documents/x` son la misma clave,
 * y lo que se sale de la carpeta (`../`) no es clave de nada.
 */
function normalizeUploadKey(raw: string): string | null {
  if (raw.includes('\\') || raw.includes('\0')) return null
  // La barra inicial se quita antes de normalizar: así una ruta que sube por
  // encima de la carpeta (`/../../etc/passwd`) no se queda en nada, se descarta.
  const key = posix.normalize(raw.replace(/^\/+/, ''))
  if (!key || key === '.' || key.endsWith('/') || key === '..' || key.startsWith('../')) return null
  return key
}

/**
 * ¿Nombra esta clave alguna de esas carpetas, en cualquier tramo? También la
 * carpeta misma, sin nada detrás (`transfers`).
 */
function inFolder(key: string, prefixes: readonly string[]): boolean {
  const lower = key.toLowerCase()
  return prefixes.some(prefix => {
    const name = prefix.slice(0, -1)
    return (
      lower.startsWith(prefix) ||
      lower.includes(`/${prefix}`) ||
      lower === name ||
      lower.endsWith(`/${name}`)
    )
  })
}

/** ¿Nombra esta clave una de las carpetas privadas, en cualquier tramo? */
function inPrivateFolder(key: string): boolean {
  return inFolder(key, PRIVATE_PREFIXES)
}

/** ¿Es de la carpeta de las transferencias, aunque venga disfrazada? */
function inTransfersFolder(key: string): boolean {
  return inFolder(key, [TRANSFERS_PREFIX])
}

/**
 * ¿Se puede servir esta ruta de `/uploads` como estático, sin comprobar nada?
 * Se normaliza antes de mirar la carpeta, para que no cuele disfrazada de `.`,
 * `..` o barras de más; lo que no se pueda normalizar no se sirve.
 */
export function isPublicUploadPath(pathName: string): boolean {
  const key = normalizeUploadKey(pathName)
  return key !== null && !inPrivateFolder(key)
}

/**
 * ¿Es esta clave la de un fichero privado? Tiene que estar en una de las
 * carpetas privadas y venir ya normalizada: la carpeta manda, no la forma del
 * nombre, porque el nombre lo hereda del fichero que subió quien lo subió y
 * puede traer acentos, espacios o paréntesis.
 */
export function isPrivateKey(key: string): boolean {
  const normalized = normalizeUploadKey(key)
  if (normalized === null || normalized !== key) return false
  return PRIVATE_PREFIXES.some(prefix => normalized.startsWith(prefix))
}

/**
 * Fichero privado al que apunta una URL guardada, o null si no apunta a uno.
 * Reconoce tanto las relativas (`/uploads/<clave>`) como las absolutas del
 * almacenamiento externo, así que las filas de antes del cambio siguen valiendo.
 */
export function privateUploadFromUrl(
  fileUrl: string | null | undefined,
  s3: S3StorageConfig
): StoredUpload | null {
  if (!fileUrl) return null
  const found = locateUpload(fileUrl, s3)
  return found && isPrivateKey(found.key) ? found : null
}

/**
 * `privateUploadFromUrl` ya resuelto con la configuración actual, para recorrer
 * varias filas sin volver a leerla en cada una.
 */
export async function privateUploadResolver(): Promise<
  (fileUrl: string | null | undefined) => StoredUpload | null
> {
  const { s3 } = await getStorageSettings()
  return fileUrl => privateUploadFromUrl(fileUrl, s3)
}

/** Igual que `privateUploadResolver`, para una sola URL. */
export async function resolvePrivateUpload(fileUrl: string | null | undefined) {
  return (await privateUploadResolver())(fileUrl)
}

// ─────────────────────────── Ficheros públicos ───────────────────────────

/** Una clave como las que pone la plataforma: tramos de letras, números, `_`, `.` y `-`. */
const PLAIN_KEY = /^[\w.-]+(?:\/[\w.-]+)*$/

/**
 * La URL guardada, si apunta a un fichero público de los nuestros (`/uploads/…`
 * o el almacenamiento externo), o null si apunta a cualquier otro sitio, a una
 * carpeta privada o a una clave que no es de las que pone la plataforma.
 *
 * Es para lo que se enseña sin sesión, como las portadas del catálogo público
 * de plantillas: la URL la escribe quien edita la clase, y una de fuera haría
 * que el navegador de cada visitante pidiera una dirección de un tercero. Con
 * solo esos caracteres en la clave, tampoco se sale del `url(…)` de CSS en el
 * que se pinta.
 */
export function publicUploadFromUrl(
  fileUrl: string | null | undefined,
  s3: S3StorageConfig
): string | null {
  if (!fileUrl) return null
  const found = locateUpload(fileUrl, s3)
  return found && PLAIN_KEY.test(found.key) && !inPrivateFolder(found.key) ? fileUrl : null
}

/** `publicUploadFromUrl` ya resuelto con la configuración actual, como `privateUploadResolver`. */
export async function publicUploadResolver(): Promise<
  (fileUrl: string | null | undefined) => string | null
> {
  const { s3 } = await getStorageSettings()
  return fileUrl => publicUploadFromUrl(fileUrl, s3)
}

/**
 * Extensión con la que se guarda una subida: en minúsculas y solo letras y
 * números, para que la clave sea siempre canónica por mucho que el nombre
 * original traiga espacios, acentos o paréntesis. Si no hay una extensión
 * reconocible, `bin`. El nombre con el que se subió se guarda aparte, y es el
 * que se usa al descargar y para adivinar el tipo.
 */
export function uploadExtension(filename: string): string {
  const tail = filename.includes('.') ? (filename.split('.').pop() || '').trim().toLowerCase() : ''
  return /^[a-z0-9]{1,10}$/.test(tail) ? tail : 'bin'
}

/** Un fichero leído del almacenamiento, listo para enviar. */
export interface UploadRead {
  stream: Readable
  /** Bytes que se envían, si se conocen. */
  length: number | null
  contentType: string | null
  /** Trozo enviado cuando la petición traía `Range`. */
  range: { start: number; end: number; total: number } | null
}

/** `bytes=inicio-fin` sobre un fichero de `total` bytes, o null si no se puede aplicar. */
function parseRange(range: string | undefined, total: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec((range || '').trim())
  if (!match || total === 0) return null
  const [, rawStart, rawEnd] = match
  if (!rawStart && !rawEnd) return null
  let start = rawStart ? Number(rawStart) : total - Number(rawEnd)
  let end = rawStart ? (rawEnd ? Number(rawEnd) : total - 1) : total - 1
  start = Math.max(0, start)
  end = Math.min(end, total - 1)
  if (start > end) return null
  return { start, end, total }
}

/** Ruta en disco de una clave, o null si se saldría de la carpeta de subidas. */
function localPath(key: string): string | null {
  const abs = resolve(UPLOADS_ROOT, key)
  return abs.startsWith(UPLOADS_ROOT + sep) ? abs : null
}

/**
 * Lee un fichero privado del almacenamiento para enviarlo desde la API. Devuelve
 * null si no existe. Con `range` entrega solo ese trozo, para que un vídeo se
 * pueda recorrer sin descargarlo entero.
 *
 * Se lee de donde está el fichero (`origin`), no de donde guardaría el driver de
 * ahora: si la instancia cambia de disco a almacenamiento externo, lo subido
 * antes se sigue entregando.
 */
export async function readUpload(upload: StoredUpload, range?: string): Promise<UploadRead | null> {
  const { key } = upload
  // Solo entregas y documentos: las transferencias tienen su propia descarga.
  if (!isPrivateKey(key) || !CLASS_PRIVATE_PREFIXES.some(prefix => key.startsWith(prefix))) {
    return null
  }

  if (upload.origin === 's3') {
    const storage = await getStorageSettings()
    if (!storage.s3.bucket || !storage.s3.accessKeyId) return null
    const client = getS3Client(storage.s3)
    try {
      const res = await client.send(
        new GetObjectCommand({ Bucket: storage.s3.bucket, Key: key, Range: range })
      )
      if (!res.Body) return null
      const matched = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.ContentRange || '')
      return {
        stream: res.Body as Readable,
        length: res.ContentLength ?? null,
        contentType: res.ContentType ?? null,
        range: matched
          ? { start: Number(matched[1]), end: Number(matched[2]), total: Number(matched[3]) }
          : null,
      }
    } catch {
      return null
    }
  }

  const abs = localPath(key)
  if (!abs) return null
  try {
    const info = await stat(abs)
    if (!info.isFile()) return null
    const chunk = parseRange(range, info.size)
    return {
      stream: chunk
        ? createReadStream(abs, { start: chunk.start, end: chunk.end })
        : createReadStream(abs),
      length: chunk ? chunk.end - chunk.start + 1 : info.size,
      contentType: null,
      range: chunk,
    }
  } catch {
    return null
  }
}

/** Un fichero guardado, leído entero y en flujo. */
export interface StoredFileRead {
  stream: Readable
  /** Bytes del fichero, si se conocen. */
  length: number | null
  /** Tipo con el que se guardó, si el almacenamiento lo sabe (el disco no). */
  contentType: string | null
}

/** Una carpeta que se puede pedir a `readStoredFile`: `covers/`, `ai-generated/covers/`… */
const READABLE_FOLDER = /^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*\/$/

/**
 * Lee entero y en flujo un fichero guardado de la plataforma, público o
 * privado, en disco o en el almacenamiento externo. Es para la API por dentro
 * (exportar una clase): no comprueba el acceso de nadie. Devuelve null si el
 * fichero no está, no se puede abrir o no es de las carpetas pedidas, para que
 * quien llama lo cuente como ausente; nunca un error con la ruta en disco.
 *
 * El fichero sale de una URL guardada ya resuelta (`uploadResolver`), así que se
 * lee de donde está (`origin`), no de donde guardaría el driver de ahora, como
 * `readUpload`. Esas URL las escribe a veces quien edita la clase, así que
 * `folders` es obligatorio: quien llama dice de qué carpetas puede ser cada
 * fichero (una portada, de `covers/` o `ai-generated/covers/`…) y lo que caiga
 * fuera no se lee. Una carpeta privada (`documents/`, `submissions/`) solo vale
 * si se pide ella misma, nunca por colgar de otra. La de las transferencias no
 * se lee nunca.
 *
 * En disco el fichero ya queda abierto al volver: si luego lo borran o lo
 * cambian, el flujo sigue leyendo lo que se abrió. El flujo aún puede fallar a
 * medias (el almacenamiento externo se corta): quien lo consuma tiene que
 * escuchar su `error`, porque yazl no lo hace.
 */
export async function readStoredFile(
  stored: StoredUpload,
  folders: readonly string[]
): Promise<StoredFileRead | null> {
  if (
    folders.length === 0 ||
    !folders.every(folder => READABLE_FOLDER.test(folder) && !inTransfersFolder(folder))
  ) {
    throw new Error('readStoredFile: carpetas no válidas')
  }
  const { key } = stored
  if (normalizeUploadKey(key) !== key || inTransfersFolder(key)) return null
  if (!folders.some(folder => key.startsWith(folder))) return null
  if (
    inPrivateFolder(key) &&
    !CLASS_PRIVATE_PREFIXES.some(prefix => key.startsWith(prefix) && folders.includes(prefix))
  ) {
    return null
  }

  if (stored.origin === 's3') {
    const storage = await getStorageSettings()
    if (!storage.s3.bucket || !storage.s3.accessKeyId) return null
    try {
      const res = await getS3Client(storage.s3).send(
        new GetObjectCommand({ Bucket: storage.s3.bucket, Key: key })
      )
      if (!res.Body) return null
      return {
        stream: res.Body as Readable,
        length: res.ContentLength ?? null,
        contentType: res.ContentType ?? null,
      }
    } catch {
      return null
    }
  }

  return openLocalFile(key)
}

/**
 * Abre ya un fichero de las subidas en disco. Las carpetas del camino, con los
 * enlaces simbólicos resueltos, tienen que seguir dentro de las subidas, y el
 * último tramo no puede ser un enlace (`O_NOFOLLOW`). Solo ficheros normales:
 * ni carpetas, ni tuberías (`O_NONBLOCK` para no quedarse esperando a una).
 */
async function openLocalFile(key: string): Promise<StoredFileRead | null> {
  const abs = localPath(key)
  if (!abs) return null
  let handle: FileHandle | null = null
  try {
    const root = await realpath(UPLOADS_ROOT)
    const dir = await realpath(dirname(abs))
    if (dir !== root && !dir.startsWith(root + sep)) return null

    handle = await open(
      join(dir, basename(abs)),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    )
    const info = await handle.stat()
    if (!info.isFile()) return null
    const stream = handle.createReadStream()
    handle = null // ahora es del flujo, que lo cierra al acabar o al fallar
    return { stream, length: info.size, contentType: null }
  } catch {
    return null
  } finally {
    if (handle) await handle.close().catch(() => {})
  }
}

/**
 * Guarda un fichero y devuelve su URL pública.
 * @param key  ruta relativa dentro de uploads, sin barra inicial
 *             (p. ej. 'ai-generated/covers/covers-<uuid>.png'). Para las
 *             carpetas privadas, la extensión sale de `uploadExtension`.
 */
export async function saveUpload(
  key: string,
  body: Buffer | string,
  contentType?: string
): Promise<string> {
  const cleanKey = key.replace(/^\/+/, '')
  // Las transferencias van siempre en disco y por su lado (`transfer-files.ts`).
  if (inTransfersFolder(normalizeUploadKey(cleanKey) ?? cleanKey)) {
    throw new Error('Los ficheros de transferencias no se guardan con saveUpload')
  }
  const buffer = typeof body === 'string' ? Buffer.from(body, 'utf-8') : body
  const storage = await getStorageSettings()

  if (useS3(storage)) {
    const client = getS3Client(storage.s3)
    await client.send(
      new PutObjectCommand({
        Bucket: storage.s3.bucket,
        Key: cleanKey,
        Body: buffer,
        ContentType: contentType,
      })
    )
    return s3PublicUrl(storage.s3, cleanKey)
  }

  const abs = join(UPLOADS_ROOT, cleanKey)
  await mkdir(dirname(abs), { recursive: true })
  await writeFile(abs, buffer)
  return `/uploads/${cleanKey}`
}

/**
 * La URL que devolverá `saveUpload` con esta clave y el almacenamiento de
 * ahora, sin guardar nada: para apuntar un fichero antes de escribirlo (las
 * tareas de importar una clase, ver `recordWrittenKey`).
 */
export async function plannedUploadUrl(key: string): Promise<string> {
  const cleanKey = key.replace(/^\/+/, '')
  const storage = await getStorageSettings()
  return useS3(storage) ? s3PublicUrl(storage.s3, cleanKey) : `/uploads/${cleanKey}`
}

/**
 * Borra un fichero previamente guardado (best-effort: nunca lanza).
 * Acepta la URL almacenada (relativa `/uploads/...` o absoluta del
 * almacenamiento externo), y solo borra dentro de la carpeta de subidas: una URL
 * que apunte a cualquier otro sitio no borra nada.
 *
 * Devuelve false si el fichero estaba y no se ha podido borrar (el
 * almacenamiento externo falla o ya no está configurado), para quien quiera
 * contarlo; sin nada que borrar, true.
 */
export async function deleteUpload(fileUrl: string | null | undefined): Promise<boolean> {
  if (!fileUrl) return true
  try {
    const storage = await getStorageSettings()
    const found = locateUpload(fileUrl, storage.s3)
    // Solo se borra lo que es un fichero de `uploads/`: la URL puede venir de un
    // documento de tipo enlace, que la escribe quien crea el documento. Y nunca
    // una transferencia, que no es de ninguna fila: se borra con su tarea.
    if (!found || inTransfersFolder(found.key)) return true

    if (found.origin === 'local') {
      const abs = localPath(found.key)
      if (abs && existsSync(abs)) await unlink(abs)
      return true
    }

    if (!storage.s3.bucket) return false
    const client = getS3Client(storage.s3)
    await client.send(new DeleteObjectCommand({ Bucket: storage.s3.bucket, Key: found.key }))
    return true
  } catch {
    /* best-effort: no rompemos la operación principal por un borrado fallido */
    return false
  }
}

/**
 * Clave y almacenamiento del fichero de la plataforma al que apunta una URL
 * guardada, sea pública o privada, o null si no apunta a ninguno; ya resuelto
 * con la configuración actual, como `privateUploadResolver`.
 */
export async function uploadResolver(): Promise<
  (fileUrl: string | null | undefined) => StoredUpload | null
> {
  const { s3 } = await getStorageSettings()
  return fileUrl => (fileUrl ? locateUpload(fileUrl, s3) : null)
}
