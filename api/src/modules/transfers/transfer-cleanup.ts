import { prisma } from '../../config/database.js'
import type { Prisma } from '../../generated/prisma/client.js'
import { createSystemLog } from '../admin/system-log.service.js'
import { deleteUpload, uploadResolver, type StoredUpload } from '../storage/storage.service.js'
import { deleteTransferFile } from '../storage/transfer-files.js'
import { uploadInUse, type ResolveUpload } from '../storage/upload-usage.js'

/**
 * Borrar lo que deja una tarea de exportar o importar: sus dos ficheros de
 * `transfers/` (el ZIP generado y el subido) y lo que haya escrito en el
 * almacenamiento (`writtenKeys`).
 *
 * Siempre en dos tiempos: primero la base, dentro de su transacción (la tarea
 * se borra o cambia de estado y se recogen sus ficheros), y los ficheros
 * después de confirmar, con `discardTransferLeftovers`, que no lanza nunca. Si
 * el proceso se cae entre medias, la limpieza diaria lo recoge: un fichero de
 * `transfers/` sin tarea que lo explique, o una tarea que no está hecha y aún
 * tiene claves apuntadas.
 */

type Db = Prisma.TransactionClient

/** Lo que hay que borrar tras confirmar: los ficheros de estas tareas y estas claves. */
export interface TransferLeftovers {
  ids: string[]
  keys: string[]
}

export const NO_LEFTOVERS: TransferLeftovers = { ids: [], keys: [] }

/** Las claves apuntadas en una tarea, sin nada que no sea texto. */
export function writtenKeysOf(value: Prisma.JsonValue | null | undefined): string[] {
  return Array.isArray(value)
    ? value.filter((key): key is string => typeof key === 'string' && key.length > 0)
    : []
}

/**
 * Carpetas en las que una tarea puede escribir: las de lo que trae una clase
 * importada (portadas, documentos e imágenes de insignias). Nada de entregas,
 * avatares ni ayuda, y nunca `transfers/`, que va por su lado.
 */
const WRITABLE_FOLDERS = ['ai-generated/covers/', 'covers/', 'documents/', 'badges/'] as const

/** Nombre de un fichero nuevo de la plataforma: un UUID y su extensión, como los de `saveUpload`. */
const NEW_FILE_NAME = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{1,10}$/

/**
 * El fichero al que apunta una clave apuntada por una tarea (la URL que devuelve
 * `saveUpload`), con su carpeta, si es de las que una tarea puede escribir y se
 * llama como un fichero nuevo; si no, null.
 */
export function writableKeyOf(
  key: string,
  resolve: ResolveUpload
): { stored: StoredUpload; folder: string } | null {
  if (typeof key !== 'string' || key.length === 0 || key.length > 2048) return null
  // Tal cual la escribe `saveUpload`: sin `.`, `..`, barras de más ni `\`.
  const path = key.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
  if (/\\|\/\/|(^|\/)\.{1,2}(\/|$)/.test(path)) return null
  const stored = resolve(key)
  if (!stored) return null
  const folder = WRITABLE_FOLDERS.find(prefix => stored.key.startsWith(prefix))
  if (!folder || !NEW_FILE_NAME.test(stored.key.slice(folder.length))) return null
  return { stored, folder }
}

/**
 * Borra lo que apuntó una tarea. Solo lo que una tarea puede haber escrito
 * (`writableKeyOf`) y nunca un fichero que apunte alguna fila: lo que escribió
 * una importación que llegó a crear su clase ya es de la clase, aunque la tarea
 * no se haya podido cerrar. Lo que se salta por eso no se reintenta. Devuelve
 * los que no se han podido borrar.
 */
export async function deleteStoredKeys(keys: string[]): Promise<string[]> {
  const unique = [...new Set(keys)]
  if (unique.length === 0) return []
  const resolve = await uploadResolver()
  const failed: string[] = []
  // De diez en diez: cada una mira seis columnas antes de borrar.
  for (let i = 0; i < unique.length; i += 10) {
    const batch = unique.slice(i, i + 10)
    const results = await Promise.allSettled(
      batch.map(async key => {
        const writable = writableKeyOf(key, resolve)
        if (!writable) {
          console.warn('[class-transfers] clave apuntada que no es de una tarea; no se borra')
          return true
        }
        if (await uploadInUse(writable.stored, resolve)) return true
        return deleteUpload(key)
      })
    )
    results.forEach((result, j) => {
      if (result.status === 'rejected' || !result.value) failed.push(batch[j]!)
    })
  }
  return failed
}

/**
 * Borra los ficheros de unas tareas ya borradas o cerradas en la base. No lanza:
 * lo que no se pueda borrar queda en el registro del sistema con sus claves.
 * Devuelve las claves del almacenamiento que no se han podido borrar.
 */
export async function discardTransferLeftovers(leftovers: TransferLeftovers): Promise<string[]> {
  const failedFiles: string[] = []
  for (const id of new Set(leftovers.ids)) {
    for (const kind of ['export', 'upload'] as const) {
      if (!(await deleteTransferFile(id, kind))) failedFiles.push(`${id}.${kind}`)
    }
  }
  let failedKeys: string[] = []
  try {
    failedKeys = await deleteStoredKeys(leftovers.keys)
  } catch (error) {
    failedKeys = [...new Set(leftovers.keys)]
    console.error('[class-transfers] no se pudieron borrar los ficheros escritos:', error)
  }
  if (failedFiles.length > 0 || failedKeys.length > 0) {
    await createSystemLog({
      level: 'warning',
      category: 'backup',
      title: 'Ficheros sin borrar de una exportación o importación',
      message: `No se han podido borrar ${failedFiles.length + failedKeys.length} fichero(s) de tareas de exportar o importar clases.`,
      service: 'class-transfers',
      metadata: { transferIds: leftovers.ids, failedFiles, failedKeys },
    }).catch(error => {
      console.error('[class-transfers] no se pudo registrar los ficheros sin borrar:', error)
    })
  }
  return failedKeys
}

/**
 * Borra las tareas que cumplan `where` y devuelve lo que hay que borrar después
 * de confirmar. Las claves de una tarea hecha no se tocan: lo que escribió una
 * importación terminada ya es de la clase (y al terminar se vacían igualmente).
 * Es para el borrado de una cuenta; la purga de una clase usa
 * `detachClassTransfersInTx`, que deja las filas.
 */
export async function takeTransfersInTx(
  tx: Db,
  where: Prisma.ClassTransferWhereInput
): Promise<TransferLeftovers> {
  const rows = await tx.classTransfer.findMany({
    where,
    select: { id: true, status: true, writtenKeys: true },
  })
  if (rows.length === 0) return NO_LEFTOVERS
  await tx.classTransfer.deleteMany({ where: { id: { in: rows.map(r => r.id) } } })
  return {
    ids: rows.map(r => r.id),
    keys: rows.filter(r => r.status !== 'done').flatMap(r => writtenKeysOf(r.writtenKeys)),
  }
}

/**
 * La purga de una clase: sus tareas se quedan, sin la clase y sin fichero, para
 * que sigan contando en el cupo del día de quien las pidió. Las que no habían
 * acabado fallan con `CLASS_DELETED` (si una está en marcha, su ejecutor ya no
 * la puede cerrar y borra lo suyo) y las exportaciones hechas caducan. Devuelve
 * lo que hay que borrar después de confirmar.
 */
export async function detachClassTransfersInTx(
  tx: Db,
  classId: string,
  now = new Date()
): Promise<TransferLeftovers> {
  const rows = await tx.classTransfer.findMany({
    where: { classId },
    select: { id: true, status: true, writtenKeys: true },
  })
  if (rows.length === 0) return NO_LEFTOVERS
  const ids = rows.map(r => r.id)
  await tx.classTransfer.updateMany({
    where: { id: { in: ids }, status: { in: ['uploading', 'queued', 'running'] } },
    data: { status: 'failed', error: 'CLASS_DELETED', finishedAt: now },
  })
  await tx.classTransfer.updateMany({
    where: { id: { in: ids }, kind: 'export', status: 'done' },
    data: { status: 'expired' },
  })
  await tx.classTransfer.updateMany({
    where: { id: { in: ids } },
    data: { classId: null, fileKey: null },
  })
  return {
    ids,
    keys: rows.filter(r => r.status !== 'done').flatMap(r => writtenKeysOf(r.writtenKeys)),
  }
}

/** Quita los avisos de «la copia está lista» de estas exportaciones: su ZIP ya no está. */
export async function deleteExportNotices(ids: string[], db: Db = prisma) {
  if (ids.length === 0) return 0
  return db.$executeRaw`
    DELETE FROM notifications
    WHERE type = 'class_export_ready' AND metadata->>'transferId' = ANY(${ids}::text[])`
}

/**
 * La clase va a la papelera: sus exportaciones dejan de valer (decisión 11). Las
 * terminadas caducan y las que aún no han acabado fallan con `CLASS_TRASHED`; si
 * una está en marcha, su ejecutor ya no la puede cerrar y borra lo suyo. Los
 * avisos de «copia lista» se quitan. Las importaciones que crearon la clase no
 * se tocan: su informe sigue valiendo mientras la clase exista.
 */
export async function expireClassExportsInTx(
  tx: Db,
  classId: string,
  now = new Date()
): Promise<TransferLeftovers> {
  const rows = await tx.classTransfer.findMany({
    where: { classId, kind: 'export', status: { in: ['queued', 'running', 'done'] } },
    select: { id: true, status: true, writtenKeys: true },
  })
  if (rows.length === 0) return NO_LEFTOVERS
  const done = rows.filter(r => r.status === 'done').map(r => r.id)
  const pending = rows.filter(r => r.status !== 'done').map(r => r.id)
  if (done.length > 0) {
    await tx.classTransfer.updateMany({
      where: { id: { in: done }, status: 'done' },
      data: { status: 'expired', fileKey: null },
    })
  }
  if (pending.length > 0) {
    await tx.classTransfer.updateMany({
      where: { id: { in: pending }, status: { in: ['queued', 'running'] } },
      data: { status: 'failed', error: 'CLASS_TRASHED', finishedAt: now },
    })
  }
  await deleteExportNotices(rows.map(r => r.id), tx)
  return {
    ids: rows.map(r => r.id),
    keys: rows.filter(r => r.status !== 'done').flatMap(r => writtenKeysOf(r.writtenKeys)),
  }
}

/**
 * Tras borrar los ficheros de unas tareas que siguen existiendo, deja en cada
 * una solo las claves que no se han podido borrar, para que la limpieza diaria
 * lo vuelva a intentar. Solo las cerradas (fallidas o caducadas): una en marcha
 * es de su ejecutor, y una hecha ya no tiene claves.
 */
export async function keepFailedKeys(ids: string[], failedKeys: string[]) {
  if (ids.length === 0) return
  const failed = new Set(failedKeys)
  const closed = { in: ['failed', 'expired'] as ('failed' | 'expired')[] }
  const rows = await prisma.classTransfer.findMany({
    where: { id: { in: ids }, status: closed },
    select: { id: true, writtenKeys: true },
  })
  for (const row of rows) {
    const left = writtenKeysOf(row.writtenKeys).filter(key => failed.has(key))
    await prisma.classTransfer.updateMany({
      where: { id: row.id, status: closed },
      data: { writtenKeys: left },
    })
  }
}
