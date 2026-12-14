import { prisma } from '../../config/database.js'
import type { ClassTransfer } from '../../generated/prisma/client.js'
import { notify } from '../notifications/notifications.service.js'
import { EXPORT_TTL_HOURS } from './transfer-limits.js'

/**
 * Avisos al terminar una tarea, a quien la pidió (decisión 9 del bloque 7):
 *  - exportación hecha: «la copia está lista», que lleva a Ajustes → Gestión
 *    de la clase (o a la papelera, si se pidió desde ella) y caduca con el ZIP;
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

/**
 * Dónde se baja la copia: los ajustes de la clase abiertos en Gestión; con la
 * clase en la papelera, la papelera («Descargar copia»), porque la clase no se
 * abre mientras esté en ella.
 */
export function exportReadyActionUrl(classId: string, inTrash = false) {
  return inTrash ? '/profesor/clases/papelera' : `/profesor/clases/${classId}/ajustes?seccion=gestion`
}

const dedupeKey = (transferId: string) => `class-transfer:${transferId}`

async function classOf(classId: string | null) {
  if (!classId) return null
  return prisma.class.findUnique({ where: { id: classId }, select: { name: true, deletedAt: true } })
}

/** Avisa de una tarea que acaba de terminar (la fila ya en su estado final). */
export async function notifyTransferFinished(task: ClassTransfer) {
  try {
    if (task.kind === 'export' && task.status === 'done') {
      const cls = await classOf(task.classId)
      if (!cls) return
      const inTrash = cls.deletedAt !== null
      await notify({
        userId: task.requestedById,
        type: 'class_export_ready',
        // El texto dice dónde se baja: en Gestión o, con la clase en la papelera, allí.
        copy: inTrash ? 'class_export_ready_trash' : 'class_export_ready',
        params: { class: cls.name, hours: EXPORT_TTL_HOURS },
        actionUrl: exportReadyActionUrl(task.classId!, inTrash),
        metadata: { classId: task.classId, transferId: task.id },
        dedupeKey: dedupeKey(task.id),
        expiresAt: task.expiresAt ?? undefined,
      })
      return
    }
    if (task.kind === 'import' && task.status === 'done') {
      const cls = await classOf(task.classId)
      if (!cls) return
      await notify({
        userId: task.requestedById,
        type: 'class_import_done',
        copy: 'class_import_done',
        params: { class: cls.name },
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
