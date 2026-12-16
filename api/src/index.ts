import Fastify from 'fastify'
import cors from '@fastify/cors'
import jwt from '@fastify/jwt'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import fastifyStatic from '@fastify/static'
import { join } from 'path'
import { env } from './config/env.js'
import { API_VERSION } from './config/version.js'
import { getDomainSettings, getGeneralSettings } from './modules/settings/settings.service.js'
import { publicConfigRoutes } from './modules/settings/public.routes.js'
import { authRoutes, onboardingRoutes } from './modules/auth/auth.routes.js'
import { studentsRoutes } from './modules/students/students.routes.js'
import { teacherRoutes } from './modules/teachers/teachers.routes.js'
import { classesRoutes } from './modules/classes/classes.routes.js'
import { missionsRoutes } from './modules/missions/missions.routes.js'
import { notificationsRoutes } from './modules/notifications/notifications.routes.js'
import { chatRoutes } from './modules/chat/chat.routes.js'
import { aiRoutes } from './modules/ai/ai.routes.js'
import { adminRoutes } from './modules/admin/admin.routes.js'
import { healthRoutes } from './modules/health/health.routes.js'
import { submissionsRoutes } from './modules/submissions/submissions.routes.js'
import { profileRoutes } from './modules/profile/profile.routes.js'
import { publicHelpRoutes, adminHelpRoutes } from './modules/help/help.routes.js'
import { registerHelpVisitJobs } from './modules/help/help-visits.service.js'
import { publicTemplateRoutes } from './modules/templates/templates.routes.js'
import { filesRoutes } from './modules/files/files.routes.js'
import { transfersRoutes } from './modules/transfers/transfers.routes.js'
import { isPublicUploadPath } from './modules/storage/storage.service.js'
import { registerNotificationJobs } from './modules/notifications/notifications.jobs.js'
import { registerClassTrashJobs } from './modules/teachers/class-trash.jobs.js'
import { registerClassTransferJobs } from './modules/transfers/transfers.jobs.js'
import { registerClassExportHandler } from './modules/portability/class-export.js'
import { registerClassImportHandler } from './modules/portability/class-import.js'
import { classImportRoutes } from './modules/transfers/class-import.routes.js'
import { startScheduler, stopScheduler } from './utils/scheduler.js'
import { HttpError } from './utils/errors.js'
import { authenticate, sessionGate } from './utils/session-gate.js'
import { resolveTrustProxy } from './utils/trust-proxy.js'
import { ZodError } from 'zod'
import { Prisma } from './generated/prisma/client.js'

// Extend Fastify types for JWT
declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { id: string; role: string | null }
    user: { id: string; role: string | null }
  }
}

async function buildServer() {
  const fastify = Fastify({
    logger: {
      level: env.NODE_ENV === 'development' ? 'info' : 'warn',
      transport:
        env.NODE_ENV === 'development'
          ? {
              target: 'pino-pretty',
              options: {
                translateTime: 'HH:MM:ss Z',
                ignore: 'pid,hostname',
              },
            }
          : undefined,
    },
    // Increase body limit to 10MB for base64 images in JSON payloads
    bodyLimit: 10 * 1024 * 1024,
    // `request.ip` es la dirección del cliente que da el proxy de delante, sin
    // hacer caso a la cabecera que mande el propio cliente (ver utils/trust-proxy.ts).
    trustProxy: resolveTrustProxy(env.TRUST_PROXY),
  })

  // Global error handler — last-resort net so no raw error ever leaks to the user.
  // Per-route catches still run first; this only fires for whatever escapes them.
  fastify.setErrorHandler((error: unknown, request, reply) => {
    if (error instanceof HttpError) {
      return reply.status(error.statusCode).send({ message: error.message, code: error.code })
    }

    if (error instanceof ZodError) {
      return reply.status(400).send({
        message: error.errors[0]?.message || 'Datos inválidos',
        code: 'VALIDATION_ERROR',
        errors: error.errors,
      })
    }

    // Fastify's own validation errors (schema, body parsing, etc.)
    if ((error as { validation?: unknown }).validation) {
      return reply.status(400).send({ message: 'Datos inválidos', code: 'VALIDATION_ERROR' })
    }

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2025') {
        return reply.status(404).send({ message: 'Recurso no encontrado', code: 'NOT_FOUND' })
      }
      if (error.code === 'P2002') {
        return reply.status(409).send({ message: 'Ya existe un recurso con esos datos', code: 'CONFLICT' })
      }
      if (error.code === 'P2003') {
        return reply.status(400).send({ message: 'Referencia inválida', code: 'INVALID_REFERENCE' })
      }
    }

    // Body too large, payload errors, etc. — Fastify sets statusCode
    const fastifyStatus = (error as { statusCode?: number }).statusCode
    if (fastifyStatus && fastifyStatus >= 400 && fastifyStatus < 500) {
      return reply.status(fastifyStatus).send({
        message: fastifyStatus === 401 ? 'No autorizado'
          : fastifyStatus === 403 ? 'Acceso denegado'
          : fastifyStatus === 404 ? 'Recurso no encontrado'
          : fastifyStatus === 413 ? 'El archivo es demasiado grande'
          : fastifyStatus === 429 ? 'Demasiadas peticiones'
          : 'Petición inválida',
        code: `HTTP_${fastifyStatus}`,
      })
    }

    // Everything else: log full detail server-side, give user a generic message.
    request.log.error({ err: error, url: request.url, method: request.method }, 'Unhandled route error')
    return reply.status(500).send({
      message: 'Ha ocurrido un error inesperado. Inténtalo de nuevo en unos momentos.',
      code: 'INTERNAL_ERROR',
    })
  })

  fastify.setNotFoundHandler((request, reply) => {
    return reply.status(404).send({
      message: 'Ruta no encontrada',
      code: 'ROUTE_NOT_FOUND',
    })
  })

  // Register CORS. Los orígenes permitidos se resuelven desde la configuración
  // de instancia (panel de admin), con `.env` (CORS_ORIGIN) como default de
  // arranque — así el dominio se puede cambiar sin tocar código.
  await fastify.register(cors, {
    origin: (origin, cb) => {
      // Sin cabecera Origin (same-origin, curl, apps nativas) → permitir.
      if (!origin) {
        cb(null, true)
        return
      }
      getDomainSettings()
        .then(({ corsOrigins }) => {
          const allowed = corsOrigins.split(',').map((o) => o.trim()).filter(Boolean)
          cb(null, allowed.includes(origin))
        })
        .catch(() => cb(null, false))
    },
    credentials: true,
  })

  // Register Cookie plugin (for HttpOnly refresh tokens)
  await fastify.register(cookie)

  // Register Multipart for file uploads (50MB max)
  await fastify.register(multipart, {
    limits: {
      fileSize: 50 * 1024 * 1024, // 50MB
    },
  })

  // Serve runtime user uploads (teacher badges, class covers, help imagery,
  // etc.). Backed by the `api_uploads_prod` Docker volume so contents persist
  // across deploys. Versioned static assets (system badge SVGs, seed imagery)
  // live in the frontend's `public/` folder and are served by nginx directly —
  // not here.
  //
  // Las carpetas privadas (entregas del alumnado y documentos de misión) quedan
  // fuera: solo se entregan por `/files`, que comprueba el acceso antes.
  await fastify.register(fastifyStatic, {
    root: join(process.cwd(), 'uploads'),
    prefix: '/uploads/',
    decorateReply: false,
    allowedPath: isPublicUploadPath,
    // Aquí solo hay imágenes, que se ven dentro de la app con <img> y ahí estas
    // cabeceras no cuentan. Si alguien abre una directamente y no es lo que dice
    // (un SVG con código, un fichero disfrazado), no puede ejecutar ni cargar
    // nada: va aislada, sin el origen de la app ni su sesión.
    setHeaders: (res: { setHeader: (name: string, value: string) => void }) => {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox"
      )
      res.setHeader('X-Content-Type-Options', 'nosniff')
    },
  })

  // Register JWT with access token secret
  await fastify.register(jwt, {
    secret: env.JWT_ACCESS_SECRET,
  })

  // Auth middleware decorator (ver utils/session-gate.ts)
  fastify.decorate('authenticate', authenticate)

  // Modo mantenimiento (configurable desde el panel). Si está activo se bloquea
  // a todos con 503, salvo administradores — que pueden seguir entrando para
  // desactivarlo. Siempre se permiten login, health, config pública, ficheros y
  // el preflight CORS, para no dejar a nadie encerrado fuera.
  fastify.addHook('onRequest', async (request, reply) => {
    if (request.method === 'OPTIONS') return

    let maintenanceMode = false
    try {
      maintenanceMode = (await getGeneralSettings()).maintenanceMode
    } catch {
      return // no se pudo leer la config → no bloqueamos (fail-open)
    }
    if (!maintenanceMode) return

    const url = request.url
    if (
      url === '/' ||
      url.startsWith('/auth') ||
      url.startsWith('/health') ||
      url.startsWith('/public') ||
      url.startsWith('/uploads')
    ) {
      return
    }

    try {
      await request.jwtVerify()
      if ((request.user as { role?: string | null })?.role === 'admin') return
    } catch {
      /* sin sesión válida → tratado como no-admin */
    }

    return reply.status(503).send({
      message: 'La plataforma está en mantenimiento. Vuelve a intentarlo en unos minutos.',
      code: 'MAINTENANCE',
    })
  })

  // Cada petición con sesión comprueba que la cuenta sigue activa, que la sesión
  // es posterior al último cambio de contraseña y que no tiene uno pendiente
  // (ver utils/session-gate.ts).
  fastify.addHook('onRequest', sessionGate)

  // Role middleware helper
  const requireRole = (...roles: string[]) => {
    return async (request: any, reply: any) => {
      await fastify.authenticate(request, reply)
      if (reply.sent) return

      const user = request.user as { id: string; role: string | null }
      if (!user.role || !roles.includes(user.role)) {
        reply.status(403).send({ message: 'Acceso denegado' })
      }
    }
  }

  // Decorate fastify with requireRole helper
  fastify.decorate('requireRole', requireRole)

  // Health check root
  fastify.get('/', async () => {
    return {
      name: 'ITAKAI API',
      version: API_VERSION,
      status: 'running',
      timestamp: new Date().toISOString(),
    }
  })

  // Register routes
  await fastify.register(healthRoutes, { prefix: '/health' })
  await fastify.register(publicConfigRoutes, { prefix: '/public' })
  await fastify.register(authRoutes, { prefix: '/auth' })
  await fastify.register(onboardingRoutes, { prefix: '/onboarding' })
  await fastify.register(studentsRoutes, { prefix: '/students' })
  await fastify.register(teacherRoutes, { prefix: '/teacher' })
  await fastify.register(classesRoutes, { prefix: '/classes' })
  await fastify.register(missionsRoutes, { prefix: '/missions' })
  await fastify.register(notificationsRoutes, { prefix: '/notifications' })
  await fastify.register(chatRoutes, { prefix: '/chat' })
  await fastify.register(aiRoutes, { prefix: '/ai' })
  await fastify.register(adminRoutes, { prefix: '/admin' })
  await fastify.register(submissionsRoutes, { prefix: '/submissions' })
  await fastify.register(profileRoutes, { prefix: '/profile' })
  // Ficheros privados (entregas y documentos de misión), con comprobación de acceso.
  await fastify.register(filesRoutes, { prefix: '/files' })
  // Tareas de exportar e importar clases (bloque 7): su estado y el enlace del ZIP.
  // El manejador de exportar va siempre: el ejecutor arranca al encolar, haya
  // planificador o no.
  registerClassExportHandler()
  registerClassImportHandler()
  await fastify.register(transfersRoutes, { prefix: '/transfers' })
  // Importar una clase desde un archivo: la subida por trozos, el análisis y
  // empezar. Bajo `/teacher`, pero aparte: también para la administración.
  await fastify.register(classImportRoutes, { prefix: '/teacher' })
  // Centro de ayuda: la parte pública no pide sesión (cuelga de la landing).
  await fastify.register(publicHelpRoutes, { prefix: '/public/help' })
  await fastify.register(adminHelpRoutes, { prefix: '/admin/help' })
  // Catálogo de plantillas sin sesión, para abrir sin cuenta el enlace a una
  // plantilla. Bajo `/public` a propósito: como la ayuda, se sigue viendo con la
  // plataforma en mantenimiento.
  await fastify.register(publicTemplateRoutes, { prefix: '/public/templates' })

  return fastify
}

async function start() {
  try {
    const server = await buildServer()

    // Tareas periódicas (recordatorios de entrega, limpieza de avisos, purga de
    // la papelera de clases, la cola de exportar e importar clases y su limpieza).
    // La cola arranca también al encolar, aunque estén apagadas. Se pueden desactivar con SCHEDULER_ENABLED=false
    // (útil si algún día hay más de una instancia y solo una debe ejecutarlas). El hook de apagado se
    // registra antes de escuchar: Fastify no admite `addHook` una vez arrancado.
    if (env.SCHEDULER_ENABLED) {
      registerNotificationJobs()
      registerClassTrashJobs()
      registerClassTransferJobs()
      registerHelpVisitJobs()
      server.addHook('onClose', async () => stopScheduler())
    }

    await server.listen({
      port: env.PORT,
      host: env.LISTEN_HOST,
    })

    // Los timers arrancan ya escuchando, para no retrasar el arranque.
    if (env.SCHEDULER_ENABLED) startScheduler(server.log)

    console.log(`
🚀 ITAKAI Backend running!

   Local:    http://localhost:${env.PORT}
   Health:   http://localhost:${env.PORT}/health

   Environment: ${env.NODE_ENV}
`)
  } catch (err) {
    console.error('Error starting server:', err)
    process.exit(1)
  }
}

start()
