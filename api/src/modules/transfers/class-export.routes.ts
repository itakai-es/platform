import type { FastifyInstance } from 'fastify'
import type { ClassUser } from '../../utils/class-access.js'
import { assertCanExportClass } from './export-access.js'
import { enqueueTransfer } from './transfers.service.js'

/**
 * `POST /teacher/classes/:classId/export`: encarga la copia de una clase en
 * segundo plano (decisión 9 del bloque 7) y responde al momento con la tarea
 * (202). Se registra dentro de las rutas del profesorado, detrás de su
 * comprobación de sesión y papel.
 *
 * Basta con `class.export` (lectura); con la clase en la papelera, solo quien
 * tiene la propiedad. Los topes por persona (una en marcha, cinco al día) los
 * pone `enqueueTransfer` (409 y 429). El estado se sigue y el ZIP se baja por
 * las rutas de `/transfers`.
 */
export async function classExportRoutes(fastify: FastifyInstance) {
  fastify.post<{ Params: { classId: string } }>('/classes/:classId/export', async (request, reply) => {
    const user = request.user as ClassUser
    const { classId } = request.params
    await assertCanExportClass(classId, user.id)
    const transfer = await enqueueTransfer({ kind: 'export', requestedById: user.id, classId })
    return reply.status(202).send({ transfer })
  })
}
