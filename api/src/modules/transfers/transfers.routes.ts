import type { FastifyInstance } from 'fastify'
import type { ClassUser } from '../../utils/class-access.js'
import {
  getMyLatestClassExport,
  getMyTransfer,
  issueTransferDownloadLink,
} from './transfers.service.js'

/**
 * Rutas de las tareas de exportar e importar una clase, para las pantallas de
 * las entregas 5 a 7. Todas con sesión y solo sobre las tareas de quien
 * pregunta: la de otra persona responde como si no existiera (404).
 *
 * Encargar una exportación va con las rutas del profesorado
 * (`POST /teacher/classes/:classId/export`, en `class-export.routes.ts`), y
 * subir e importar un archivo, con las de `/teacher/imports`
 * (`class-import.routes.ts`). El ZIP se baja con el enlace firmado por
 * `GET /files/link`.
 */
export async function transfersRoutes(fastify: FastifyInstance) {
  const withSession = { preHandler: fastify.authenticate }

  // La última exportación que ha pedido quien pregunta de esta clase, o null.
  fastify.get<{ Params: { classId: string } }>(
    '/classes/:classId/export',
    withSession,
    async request => getMyLatestClassExport(request.user as ClassUser, request.params.classId)
  )

  // Una tarea de quien pregunta, para seguir su estado.
  fastify.get<{ Params: { transferId: string } }>(
    '/:transferId',
    withSession,
    async request => ({
      transfer: await getMyTransfer((request.user as ClassUser).id, request.params.transferId),
    })
  )

  // Enlace de 5 minutos para bajar el ZIP de una exportación hecha.
  fastify.post<{ Params: { transferId: string } }>(
    '/:transferId/link',
    withSession,
    async request => issueTransferDownloadLink(request.user as ClassUser, request.params.transferId)
  )
}
