import { prisma } from '../../config/database.js'
import type { Prisma } from '../../generated/prisma/client.js'
import { createSystemLog } from '../admin/system-log.service.js'
import { deleteUpload } from '../storage/storage.service.js'
import { deleteTransferFile } from '../storage/transfer-files.js'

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

/** Borra estos ficheros del almacenamiento. Devuelve los que no se han podido borrar. */
export async function deleteStoredKeys(keys: string[]): Promise<string[]> {
  const unique = [...new Set(keys)]
  const results = await Promise.allSettled(unique.map(key => deleteUpload(key)))
  return unique.filter((_, i) => {
    const result = results[i]!
    return result.status === 'rejected' || !result.value
  })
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
