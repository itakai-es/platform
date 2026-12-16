import { mkdir, open, unlink } from 'fs/promises'
import { join, sep } from 'path'
import { TRANSFERS_PREFIX, UPLOADS_ROOT } from './storage.service.js'

/**
 * Ficheros de las tareas de exportar e importar una clase: el ZIP que se genera
 * al exportar y el que se va subiendo por trozos al importar.
 *
 * Van en la carpeta privada `transfers/` del volumen de subidas, escritos con
 * `fs` y nunca en el almacenamiento externo, aunque la instalación lo use: un
 * ZIP de una clase no puede acabar en un bucket que quizá sea público. El
 * estático de `/uploads` no sirve esta carpeta (`PRIVATE_PREFIXES`).
 *
 * La ruta la decide solo la tarea: su id (un UUID) y la clase de fichero. Ningún
 * nombre que llegue de fuera (el del ZIP subido, el de la clase) entra en ella.
 */

/** `export`: el ZIP generado al exportar. `upload`: el ZIP que se está subiendo. */
export type TransferFileKind = 'export' | 'upload'

const EXTENSIONS: Record<TransferFileKind, string> = {
  export: 'zip',
  upload: 'upload',
}

const TASK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Carpeta de las transferencias en disco. */
export function transfersDir(): string {
  return join(UPLOADS_ROOT, TRANSFERS_PREFIX.replace(/\/+$/, ''))
}

/**
 * Ruta en disco del fichero de una tarea. Lanza si el id no es un UUID o la
 * clase de fichero no es una de las dos: sería un fallo del código, no algo que
 * deba arreglarse probando otra ruta.
 */
export function transferFilePath(taskId: string, kind: TransferFileKind): string {
  const ext = Object.hasOwn(EXTENSIONS, kind) ? EXTENSIONS[kind] : null
  if (!TASK_ID.test(taskId) || !ext) {
    throw new Error('Fichero de transferencia no válido')
  }
  const dir = transfersDir()
  const path = join(dir, `${taskId}.${ext}`)
  if (!path.startsWith(dir + sep)) {
    throw new Error('Fichero de transferencia no válido')
  }
  return path
}

/**
 * Crea vacío el fichero de una tarea y devuelve su ruta. Si ya existe, lanza en
 * vez de pisarlo: cada tarea escribe el suyo una sola vez. Solo lo puede leer el
 * proceso de la API.
 */
export async function createTransferFile(taskId: string, kind: TransferFileKind): Promise<string> {
  const path = transferFilePath(taskId, kind)
  await mkdir(transfersDir(), { recursive: true, mode: 0o700 })
  const handle = await open(path, 'wx', 0o600)
  await handle.close()
  return path
}

/**
 * Borra el fichero de una tarea (sin lanzar nunca). Devuelve false si estaba y
 * no se ha podido borrar, para quien quiera contarlo; si no estaba, true.
 */
export async function deleteTransferFile(taskId: string, kind: TransferFileKind): Promise<boolean> {
  try {
    await unlink(transferFilePath(taskId, kind))
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException)?.code === 'ENOENT'
  }
}
