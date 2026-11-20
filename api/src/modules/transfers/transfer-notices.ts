import { prisma } from '../../config/database.js'
import type { ClassTransfer } from '../../generated/prisma/client.js'
import { notify } from '../notifications/notifications.service.js'
import { EXPORT_TTL_HOURS } from './transfer-limits.js'

/**
 * Avisos al terminar una tarea, a quien la pidió (decisión 9 del bloque 7):
 *  - exportación hecha: «la copia está lista», que lleva a Ajustes → Gestión
 *    de la clase y caduca con el ZIP;
 *  - importación hecha: «clase importada», que lleva a la clase nueva;
 *  - importación fallida: «no se ha podido importar», que lleva a Mis clases.
 *
 * Solo en la aplicación, nunca por correo, como el resto de avisos del
 * profesorado salvo el de la papelera. Una exportación que falla no avisa: lo
 * cuenta su fila en Gestión. Uno por tarea (`dedupeKey`), y nunca lanza: que
 * falle el aviso no cambia cómo acabó la tarea.
 *
 * Llevan `classId` en los datos cuando hay clase: así la purga de la clase los
 * quita con ella, como el resto de avisos que hablan de una clase.
 */

/** Ajustes de la clase abiertos en Gestión. TODO entrega 5: que la página abra ese apartado con `seccion=gestion`. */
export function exportReadyActionUrl(classId: string) {
  return `/profesor/clases/${classId}/ajustes?seccion=gestion`
}

const dedupeKey = (transferId: string) => `class-transfer:${transferId}`

async function className(classId: string | null) {
  if (!classId) return null
  const cls = await prisma.class.findUnique({ where: { id: classId }, select: { name: true } })
  return cls?.name ?? null
}

/** Avisa de una tarea que acaba de terminar (la fila ya en su estado final). */
export async function notifyTransferFinished(task: ClassTransfer) {
  try {
    if (task.kind === 'export' && task.status === 'done') {
      const name = await className(task.classId)
      if (!name) return
      await notify({
        userId: task.requestedById,
        type: 'class_export_ready',
        copy: 'class_export_ready',
        params: { class: name, hours: EXPORT_TTL_HOURS },
        actionUrl: exportReadyActionUrl(task.classId!),
        metadata: { classId: task.classId, transferId: task.id },
        dedupeKey: dedupeKey(task.id),
        expiresAt: task.expiresAt ?? undefined,
      })
      return
    }
    if (task.kind === 'import' && task.status === 'done') {
      const name = await className(task.classId)
      if (!name) return
      await notify({
        userId: task.requestedById,
        type: 'class_import_done',
        copy: 'class_import_done',
        params: { class: name },
        actionUrl: `/profesor/clases/${task.classId}`,
        metadata: { classId: task.classId, transferId: task.id },
        dedupeKey: dedupeKey(task.id),
      })
      return
    }
    if (task.kind === 'import' && task.status === 'failed') {
      await notify({
        userId: task.requestedById,
        type: 'class_import_failed',
        copy: 'class_import_failed',
        priority: 'high',
        actionUrl: '/profesor/clases',
        metadata: { transferId: task.id },
        dedupeKey: dedupeKey(task.id),
      })
    }
  } catch (error) {
    console.error(
      `[class-transfers] no se pudo avisar del final de la tarea ${task.id}:`,
      error instanceof Error ? error.message : error
    )
  }
}
