import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { NotFoundError } from '../../utils/errors.js'
import type { ClassUser } from '../../utils/class-access.js'
import { getDomainSettings } from '../settings/settings.service.js'
import { verifyTransferLink, type FileDisposition } from './file-links.js'
import { resolveTransferDownload, type TransferDownload } from '../transfers/transfers.service.js'
import {
  issueFileLink,
  openPrivateFile,
  resolveDocumentFile,
  resolveSignedFile,
  resolveSubmissionFile,
  type PrivateFile,
} from './files.service.js'

/**
 * Descarga de los ficheros privados (entregas y documentos de misión). Dos vías,
 * las dos con la comprobación de acceso delante:
 *  - con la sesión en la cabecera, para descargar desde la aplicación;
 *  - con un enlace temporal firmado, que emite una ruta con sesión, para lo que
 *    tiene que pedir el navegador por su cuenta (abrir un vídeo en otra pestaña).
 *
 * El enlace firmado sirve también el ZIP de una exportación (bloque 7), que se
 * resuelve en `transfers.service.ts` con sus propias reglas.
 *
 * Sin acceso, 404. Nada de esto se cachea.
 */

/** Sustitutos sueltos (medio emoji, de un nombre cortado): `encodeURIComponent` no los acepta. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

/**
 * Cabecera con el nombre original: en ASCII para navegadores viejos y en UTF-8
 * para el resto. En la versión ASCII las letras con tilde pierden la tilde
 * («Matemáticas» queda «Matematicas») y lo demás que no es ASCII pasa a `_`. Un
 * medio emoji (un nombre cortado a mitad) pasa a `�`; un nombre que se queda en
 * nada, en cualquiera de las dos, es `archivo`.
 */
export function contentDisposition(disposition: FileDisposition, fileName: string): string {
  const safe = fileName.replace(LONE_SURROGATE, '\uFFFD').replace(/[\\/\r\n]/g, '_').trim() || 'archivo'
  const ascii =
    safe
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\x20-\x7e]/g, '_')
      .replace(/"/g, '_')
      .trim() || 'archivo'
  return `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safe)}`
}

/** El ZIP de una exportación: siempre se descarga, sin guardarse en ninguna caché. */
function sendTransferDownload(reply: FastifyReply, download: TransferDownload) {
  return reply
    .header('Content-Type', 'application/zip')
    .header('Content-Disposition', contentDisposition('attachment', download.fileName))
    .header('Cache-Control', 'no-store')
    .header('X-Content-Type-Options', 'nosniff')
    .header('Content-Length', download.length)
    .send(download.stream)
}

async function sendPrivateFile(
  request: FastifyRequest,
  reply: FastifyReply,
  file: PrivateFile,
  disposition: FileDisposition
) {
  const content = await openPrivateFile(file, request.headers.range)

  reply
    .header('Content-Type', file.mimeType)
    .header('Content-Disposition', contentDisposition(disposition, file.fileName))
    .header('Cache-Control', 'no-store')
    .header('X-Content-Type-Options', 'nosniff')
    .header('Accept-Ranges', 'bytes')

  if (disposition === 'inline') {
    // Lo que se muestra en el navegador no puede cargar nada más ni ejecutar nada.
    reply.header(
      'Content-Security-Policy',
      "default-src 'none'; img-src 'self'; media-src 'self'; object-src 'self'; style-src 'unsafe-inline'"
    )
  }
  if (content.range) {
    reply
      .status(206)
      .header(
        'Content-Range',
        `bytes ${content.range.start}-${content.range.end}/${content.range.total}`
      )
  }
  if (content.length !== null) reply.header('Content-Length', content.length)

  return reply.send(content.stream)
}

export async function filesRoutes(fastify: FastifyInstance) {
  const withSession = { preHandler: fastify.authenticate }

  // Descarga de una entrega: su autor o el profesorado de la clase.
  fastify.get<{ Params: { submissionId: string } }>(
    '/submissions/:submissionId',
    withSession,
    async (request, reply) => {
      const file = await resolveSubmissionFile(
        request.params.submissionId,
        request.user as ClassUser
      )
      return sendPrivateFile(request, reply, file, 'attachment')
    }
  )

  // Enlace temporal para abrir una entrega en el navegador.
  fastify.post<{ Params: { submissionId: string } }>(
    '/submissions/:submissionId/link',
    withSession,
    async request => {
      const file = await resolveSubmissionFile(
        request.params.submissionId,
        request.user as ClassUser
      )
      return issueFileLink(file)
    }
  )

  // Descarga de un documento de misión: profesorado de la clase y alumnado matriculado.
  fastify.get<{ Params: { documentId: string } }>(
    '/documents/:documentId',
    withSession,
    async (request, reply) => {
      const file = await resolveDocumentFile(request.params.documentId, request.user as ClassUser)
      return sendPrivateFile(request, reply, file, 'attachment')
    }
  )

  // Enlace temporal para abrir un documento (un vídeo, una vista previa).
  fastify.post<{ Params: { documentId: string } }>(
    '/documents/:documentId/link',
    withSession,
    async request => {
      const file = await resolveDocumentFile(request.params.documentId, request.user as ClassUser)
      return issueFileLink(file)
    }
  )

  // Enlace firmado: sin sesión, pero solo vale para ese fichero y caduca pronto.
  // Si ya no vale y quien lo pide es una pestaña del navegador, se le lleva a la
  // página que lo explica en su idioma; si es una petición de la aplicación, 404.
  fastify.get<{ Querystring: { token?: string } }>('/link', async (request, reply) => {
    try {
      const token = request.query.token || ''
      const transfer = verifyTransferLink(token)
      if (transfer) return sendTransferDownload(reply, await resolveTransferDownload(transfer))
      const { file, disposition } = await resolveSignedFile(token)
      return await sendPrivateFile(request, reply, file, disposition)
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error
      const { appUrl } = await getDomainSettings()
      if (appUrl && (request.headers.accept || '').includes('text/html')) {
        return reply.redirect(`${appUrl.replace(/\/+$/, '')}/archivo-no-disponible`, 302)
      }
      throw error
    }
  })
}
