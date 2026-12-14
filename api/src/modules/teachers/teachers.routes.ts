import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { teachersService } from './teachers.service.js'
import { missionsService } from '../missions/missions.service.js'
import { shopService } from '../shop/shop.service.js'
import { behaviorsService } from '../behaviors/behaviors.service.js'
import { classroomRoutes } from '../behaviors/classroom.routes.js'
import { attendanceRoutes } from '../attendance/attendance.routes.js'
import { analyticsRoutes } from '../analytics/analytics.routes.js'
import { teamsRoutes } from '../teams/teams.routes.js'
import { classExportRoutes } from '../transfers/class-export.routes.js'
import { z, ZodError } from 'zod'
import { scheduleConfigSchema } from './schedule-config.schema.js'
import { templateFiltersOf, type TemplateFiltersQuery } from '../templates/templates.routes.js'
import { rethrowHttpError } from '../../utils/errors.js'
import { RANKING_MODES, RANKING_TOP_SIZES, RANKING_TYPES } from '../../utils/ranking-config.js'
import { consumeRateLimit, releaseRateLimit } from '../../utils/rate-limit.js'
import { USERNAME_MAX_LENGTH, USERNAME_MIN_LENGTH } from '../../utils/identity.js'
import {
  BADGE_RARITIES,
  BEHAVIOR_KINDS,
  BEHAVIOR_TEXT_LIMITS,
  SHOP_ITEM_KINDS,
  SHOP_ITEM_TEXT_LIMITS,
  SHOP_ITEM_USAGES,
} from '../../utils/design-rules.js'
import {
  createManagedStudent,
  createManagedStudents,
  ManagedRowsError,
  MANAGED_BATCH_MAX,
  proposeUsername,
  resetManagedStudentPassword,
} from './managed-students.service.js'
import {
  NICKNAME_MAX_LENGTH,
  removeStudentFromClass,
  updateStudentAvatar,
  updateStudentNickname,
} from './class-students.service.js'
import {
  addClassTeacher,
  leaveClass,
  listClassTeachers,
  removeClassTeacher,
  transferClass,
  updateClassTeacher,
} from './class-teachers.service.js'
import {
  CLASS_HISTORY_MAX_LIMIT,
  CLASS_HISTORY_TYPES,
  getClassHistory,
} from './class-history.service.js'
import {
  classDeletionImpact,
  listClassTrash,
  restoreClass,
  trashClass,
} from './class-trash.service.js'
import { purgeClassNow } from './class-purge.service.js'
import {
  listTeacherStudents,
  STUDENT_LIST_MAX_LIMIT,
  STUDENT_LIST_MAX_PAGE,
  STUDENT_LIST_SORTS,
  STUDENT_PROGRESS_RANGES,
} from './student-list.service.js'
import { wallLimit } from '../../utils/activity.js'

/** Quien hace la petición: el `id` y el `role` que viajan en el token. */
type RequestUser = { id: string; role: string | null }

// Schemas
const createManagedStudentSchema = z.object({
  name: z.string().min(2, 'El nombre debe tener al menos 2 caracteres').max(120),
  // Sin usuario, lo propone el sistema.
  username: z.string().min(USERNAME_MIN_LENGTH).max(USERNAME_MAX_LENGTH).optional(),
})

// Las filas llegan tal cual se han escrito o importado: la revisión de cada una
// (nombre vacío, repetido, usuario mal formado) la hace el servicio y la devuelve
// fila a fila, así que aquí solo se acota el tamaño.
const managedBatchSchema = z.object({
  students: z
    .array(
      z.object({
        name: z.string().max(200),
        username: z.string().max(100).optional(),
      })
    )
    .min(1, 'La lista está vacía')
    .max(MANAGED_BATCH_MAX, `Como mucho ${MANAGED_BATCH_MAX} estudiantes de una vez`),
})

const batchQuerySchema = z.object({
  dryRun: z.enum(['true', 'false']).optional(),
})

const studentNicknameSchema = z.object({
  nickname: z.string().max(NICKNAME_MAX_LENGTH * 2),
})

// La ruta del personaje; que sea del catálogo lo comprueba el servicio.
const studentAvatarSchema = z.object({
  avatar: z.string().max(200),
})

/**
 * Revisiones de listas por hora y por profesor. Revisar no crea nada, pero cada
 * revisión dice qué usuarios escritos están ocupados: con este límite no sirve
 * para recorrer usuarios en bucle.
 */
const MANAGED_REVIEW_LIMIT = { max: 30, windowMs: 60 * 60 * 1000 }

const usernameProposalSchema = z.object({
  name: z.string().min(1, 'Escribe el nombre de quien va a usar la cuenta').max(120),
})

/**
 * Altas de alumnado por hora y por profesor. Da de sobra para pasar varias listas
 * de clase de una sentada y corta el crear cuentas en bucle, que es lo que
 * abultaría la base sin coste para quien lo hace.
 */
const MANAGED_CREATE_LIMIT = { max: 200, windowMs: 60 * 60 * 1000 }
const teacherProfileSchema = z.enum(['titular', 'sustituto', 'practicas'])
const teacherAccessSchema = z.enum(['read', 'edit', 'admin'])

const addClassTeacherSchema = z.object({
  email: z.string().email('Escribe un correo válido').max(254),
  profile: teacherProfileSchema,
  access: teacherAccessSchema.optional(),
})

const updateClassTeacherSchema = z
  .object({ profile: teacherProfileSchema.optional(), access: teacherAccessSchema.optional() })
  .refine(data => data.profile || data.access, 'Indica el perfil o el nivel')

const transferClassSchema = z.object({
  userId: z.string().min(1, 'Elige a quién pasar la clase'),
})

// Un parámetro vacío (`?classId=`) cuenta como no puesto.
const optionalParam = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess(value => (value === '' ? undefined : value), schema.optional())

const studentListQuerySchema = z.object({
  classId: optionalParam(z.string()),
  archived: optionalParam(z.enum(['active', 'archived', 'all'])),
  search: optionalParam(z.string().max(100)),
  progress: optionalParam(z.enum(STUDENT_PROGRESS_RANGES)),
  sort: optionalParam(z.enum(STUDENT_LIST_SORTS)),
  page: optionalParam(z.coerce.number().int().min(1).max(STUDENT_LIST_MAX_PAGE)),
  // Sin límite solo sale todo con `classId`; si no, una página por defecto.
  limit: optionalParam(z.coerce.number().int().min(1).max(STUDENT_LIST_MAX_LIMIT)),
})

const classHistoryQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(CLASS_HISTORY_MAX_LIMIT).optional(),
  actorId: z.string().min(1).optional(),
  type: z.enum(CLASS_HISTORY_TYPES).optional(),
})

/**
 * Intentos de añadir profesorado por hora y por profesor, salgan bien o mal. La
 * respuesta dice si un correo es de una cuenta de profesorado: con este límite
 * no sirve para recorrer correos.
 */
const CLASS_TEACHER_ADD_LIMIT = { max: 20, windowMs: 60 * 60 * 1000 }

const createClassSchema = z.object({
  name: z.string().min(1),
  narrative: z.string().optional(),
  schedule: z.string().optional(),
  backgroundImage: z.string().optional(),
  // Metadatos de clasificación (opcionales; alimentan los filtros de plantillas).
  subject: z.string().optional(),
  language: z.string().optional(),
  educationLevel: z.string().optional(),
  province: z.string().optional(),
})

const classSettingsSchema = z
  .object({
    shop: z.boolean(),
    coins: z.boolean(),
    mana: z.boolean(),
    rankings: z.boolean(),
    xp: z.boolean(),
    behaviors: z.boolean(),
    lives: z.boolean(),
    visualEffects: z.boolean(),
    sounds: z.boolean(),
    // En pruebas (beta): apagado de entrada.
    missionMap: z.boolean(),
  })
  .partial()

const levelConfigSchema = z
  .object({
    mode: z.enum(['curve', 'custom']),
    baseXp: z.number(),
    exponent: z.number(),
    cap: z.number(),
    levelXp: z.array(z.number()),
    tiers: z.array(
      z.object({
        fromLevel: z.number(),
        toLevel: z.number(),
        title: z.string(),
        color: z.string(),
      })
    ),
  })
  .partial()

const rankingConfigSchema = z
  .object({
    types: z.array(z.enum(RANKING_TYPES)).min(1),
    mode: z.enum(RANKING_MODES),
    topN: z.union([
      z.literal(RANKING_TOP_SIZES[0]),
      z.literal(RANKING_TOP_SIZES[1]),
      z.literal(RANKING_TOP_SIZES[2]),
    ]),
    compare: z.boolean(),
  })
  .partial()

const updateClassSchema = z.object({
  name: z.string().optional(),
  narrative: z.string().optional(),
  schedule: z.string().optional(),
  backgroundImage: z.string().optional(),
  // Metadatos de clasificación (cadena vacía = sin especificar).
  subject: z.string().optional(),
  language: z.string().optional(),
  educationLevel: z.string().optional(),
  province: z.string().optional(),
  settings: classSettingsSchema.optional(),
  levelConfig: levelConfigSchema.optional(),
  rankingConfig: rankingConfigSchema.optional(),
  scheduleConfig: scheduleConfigSchema.optional(),
})

const createBadgeSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  // Una imagen nueva en base64, un fichero público de la plataforma o una de
  // las del frontend: lo comprueba el servicio (ver `badgeImageToSave`).
  imageUrl: z.string().optional(),
  rarity: z.enum(BADGE_RARITIES).optional(),
  missionId: z.string().uuid().optional(),
})

const updateGuideSchema = z.object({
  content: z.string(),
})

const archiveClassSchema = z.object({
  archived: z.boolean(),
})

// Qué copiar al duplicar una clase. Todo a true por defecto (copia completa),
// salvo los documentos y la insignia de cada misión, que llegaron después: sin
// decir nada, como ha duplicado siempre la API, no van. La pantalla los manda
// marcados.
const duplicateClassSchema = z.object({
  narrative: z.boolean().default(true),
  features: z.boolean().default(true),
  shop: z.boolean().default(true),
  behaviors: z.boolean().default(true),
  missions: z.boolean().default(true),
  documentsAndBadges: z.boolean().optional(),
})

// Importar una misión a otra clase. Los documentos van siempre; la insignia
// vinculada, salvo que se diga que no. Estricto: una opción con otro nombre
// (`withBadge`…) no se descarta en silencio, da 400.
const importMissionSchema = z
  .object({
    targetClassId: z.string().uuid(),
    copyBadge: z.boolean().default(true),
  })
  .strict()

// Importar una plantilla. Sus misiones van solo si se piden: sin cuerpo, como
// siempre, sin ellas. Estricto, como importar una misión: una opción con otro
// nombre (`withMissions`…) no se descarta en silencio, da 400.
const importTemplateSchema = z
  .object({
    missions: z.boolean().default(false),
  })
  .strict()

const shopItemSchema = z.object({
  name: z.string().min(1).max(SHOP_ITEM_TEXT_LIMITS.name),
  description: z.string().max(SHOP_ITEM_TEXT_LIMITS.description).optional(),
  price: z.number().int().min(0),
  active: z.boolean().optional(),
  kind: z.enum(SHOP_ITEM_KINDS).optional(),
  manaCost: z.number().int().min(0).optional(),
  usage: z.enum(SHOP_ITEM_USAGES).optional(),
  lifeRestore: z.number().int().min(0).optional(),
})

const shopItemUpdateSchema = shopItemSchema.partial()

const behaviorSchema = z.object({
  kind: z.enum(BEHAVIOR_KINDS),
  name: z.string().min(1).max(BEHAVIOR_TEXT_LIMITS.name),
  description: z.string().max(BEHAVIOR_TEXT_LIMITS.description).optional(),
  xp: z.number().int().min(0).optional(),
  coins: z.number().int().min(0).optional(),
  mana: z.number().int().min(0).optional(),
  lives: z.number().int().min(0).optional(),
})

const behaviorUpdateSchema = behaviorSchema.partial()

const applyBehaviorSchema = z.object({
  studentId: z.string().uuid(),
})

// El orden nuevo de las misiones de la clase: sus ids, de la primera a la última.
// Lo que no sea de la clase no cuenta (ver missionsService.reorderMissions).
const missionOrderSchema = z.object({
  ids: z.array(z.string().max(64)).max(1000),
})

export async function teacherRoutes(fastify: FastifyInstance) {
  // All routes require authentication
  fastify.addHook('preHandler', async (request, reply) => {
    await fastify.authenticate(request, reply)
    if (reply.sent) return

    const user = request.user as { role: string | null }
    if (user.role !== 'teacher') {
      reply.status(403).send({ message: 'Acceso denegado. Solo para el profesorado.' })
    }
  })

  // ==================== STATS ====================

  fastify.get('/stats', async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const stats = await teachersService.getStats(id)
      return stats
    } catch (error) {
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  // ==================== CLASSES ====================

  fastify.get('/classes', async (request: FastifyRequest<{ Querystring: { limit?: string; archived?: 'active' | 'archived' | 'all' } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const limit = request.query.limit ? parseInt(request.query.limit) : undefined
      const archived = request.query.archived || 'active'
      const result = await teachersService.getClasses(id, limit, archived)
      return result
    } catch (error) {
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  fastify.get('/classes/:classId', async (request: FastifyRequest<{ Params: { classId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const { classId } = request.params
      const cls = await teachersService.getClassById(id, classId)
      return { class: cls }
    } catch (error) {
      rethrowHttpError(error)
      if (error instanceof Error) {
        return reply.status(404).send({ message: error.message })
      }
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  fastify.post('/classes', async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const data = createClassSchema.parse(request.body)
      const result = await teachersService.createClass(id, data)
      return reply.status(201).send(result)
    } catch (error) {
      if (error instanceof ZodError) {
        return reply.status(400).send({ message: 'Datos inválidos', errors: error.errors })
      }
      // Un texto que no cabe o una portada que no vale (400) llegan con su mensaje.
      rethrowHttpError(error)
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  // ==================== SHOP (teacher) ====================
  // El acceso a la clase lo comprueba el servicio: sin acceso responde 404 y con
  // un nivel que no llega, 403, a través del manejador global.

  fastify.get('/classes/:classId/shop', async (request: FastifyRequest<{ Params: { classId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      return await shopService.getTeacherShop(id, request.params.classId)
    } catch (error) {
      rethrowHttpError(error)
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  fastify.post('/classes/:classId/shop/items', async (request: FastifyRequest<{ Params: { classId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const data = shopItemSchema.parse(request.body)
      const item = await shopService.createItem(id, request.params.classId, data)
      return reply.status(201).send(item)
    } catch (error) {
      if (error instanceof ZodError) {
        return reply.status(400).send({ message: 'Datos inválidos', errors: error.errors })
      }
      rethrowHttpError(error)
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  fastify.put('/classes/:classId/shop/items/:itemId', async (request: FastifyRequest<{ Params: { classId: string; itemId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const data = shopItemUpdateSchema.parse(request.body)
      const item = await shopService.updateItem(id, request.params.classId, request.params.itemId, data)
      return item
    } catch (error) {
      if (error instanceof ZodError) {
        return reply.status(400).send({ message: 'Datos inválidos', errors: error.errors })
      }
      rethrowHttpError(error)
      if (error instanceof Error) {
        return reply.status(404).send({ message: error.message })
      }
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  fastify.delete('/classes/:classId/shop/items/:itemId', async (request: FastifyRequest<{ Params: { classId: string; itemId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const result = await shopService.deleteItem(id, request.params.classId, request.params.itemId)
      return result
    } catch (error) {
      rethrowHttpError(error)
      if (error instanceof Error) {
        return reply.status(404).send({ message: error.message })
      }
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  // ==================== BEHAVIORS (teacher) ====================

  // Aplicar en lote, recompensas libres, asistencia y equipos: en sus propios
  // módulos, detrás de la misma comprobación de sesión y papel.
  await fastify.register(classroomRoutes)
  await fastify.register(attendanceRoutes)
  await fastify.register(analyticsRoutes)
  await fastify.register(teamsRoutes)
  // Exportar la clase a un archivo (bloque 7): encola la copia en segundo plano.
  await fastify.register(classExportRoutes)

  fastify.get('/classes/:classId/behaviors', async (request: FastifyRequest<{ Params: { classId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      return await behaviorsService.getBehaviors(id, request.params.classId)
    } catch (error) {
      rethrowHttpError(error)
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  fastify.post('/classes/:classId/behaviors', async (request: FastifyRequest<{ Params: { classId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const data = behaviorSchema.parse(request.body)
      const behavior = await behaviorsService.createBehavior(id, request.params.classId, data)
      return reply.status(201).send(behavior)
    } catch (error) {
      if (error instanceof ZodError) {
        return reply.status(400).send({ message: 'Datos inválidos', errors: error.errors })
      }
      rethrowHttpError(error)
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  fastify.put('/classes/:classId/behaviors/:behaviorId', async (request: FastifyRequest<{ Params: { classId: string; behaviorId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const data = behaviorUpdateSchema.parse(request.body)
      const behavior = await behaviorsService.updateBehavior(
        id,
        request.params.classId,
        request.params.behaviorId,
        data,
      )
      return behavior
    } catch (error) {
      if (error instanceof ZodError) {
        return reply.status(400).send({ message: 'Datos inválidos', errors: error.errors })
      }
      rethrowHttpError(error)
      if (error instanceof Error) {
        return reply.status(404).send({ message: error.message })
      }
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  fastify.delete('/classes/:classId/behaviors/:behaviorId', async (request: FastifyRequest<{ Params: { classId: string; behaviorId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const result = await behaviorsService.deleteBehavior(
        id,
        request.params.classId,
        request.params.behaviorId,
      )
      return result
    } catch (error) {
      rethrowHttpError(error)
      if (error instanceof Error) {
        return reply.status(404).send({ message: error.message })
      }
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  fastify.post('/classes/:classId/behaviors/:behaviorId/apply', async (request: FastifyRequest<{ Params: { classId: string; behaviorId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const { studentId } = applyBehaviorSchema.parse(request.body)
      const result = await behaviorsService.applyBehavior(
        id,
        request.params.classId,
        request.params.behaviorId,
        studentId,
      )
      return result
    } catch (error) {
      if (error instanceof ZodError) {
        return reply.status(400).send({ message: 'Datos inválidos', errors: error.errors })
      }
      rethrowHttpError(error)
      if (error instanceof Error) {
        return reply.status(400).send({ message: error.message })
      }
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  fastify.put('/classes/:classId', async (request: FastifyRequest<{ Params: { classId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const { classId } = request.params
      const data = updateClassSchema.parse(request.body)
      const result = await teachersService.updateClass(id, classId, data)
      return result
    } catch (error) {
      if (error instanceof ZodError) {
        return reply.status(400).send({ message: 'Datos inválidos', errors: error.errors })
      }
      // El acceso (404/403) y las validaciones, como la de una plantilla publicada
      // sin metadatos o la del largo de la historia (400), llegan con su estado;
      // cualquier otro fallo, un 500 sin el detalle interno (el editor de la
      // historia enseña el mensaje que llega).
      rethrowHttpError(error)
      request.log.error(error, 'Error al guardar la clase')
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  // ── Marketplace de plantillas ──
  fastify.post('/classes/:classId/publish-template', async (request: FastifyRequest<{ Params: { classId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const { publish } = z.object({ publish: z.boolean() }).parse(request.body)
      const result = await teachersService.publishTemplate(id, request.params.classId, publish)
      return result
    } catch (error) {
      if (error instanceof ZodError) {
        return reply.status(400).send({ message: 'Datos inválidos', errors: error.errors })
      }
      // El acceso (404/403) y los metadatos que faltan (400) llegan con su
      // estado; cualquier otro fallo, como un 500 sin el detalle interno.
      rethrowHttpError(error)
      request.log.error(error, 'Error al publicar o retirar una plantilla')
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  // El catálogo lee los filtros como el público: lo que no tiene la forma
  // esperada (la clave repetida, un byte nulo…) se ignora en vez de llegar a la
  // base. Ante un fallo interno, el detalle va al registro y no a la respuesta.
  fastify.get('/templates', async (request: FastifyRequest<{ Querystring: TemplateFiltersQuery }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const result = await teachersService.listTemplates(id, templateFiltersOf(request.query))
      return result
    } catch (error) {
      request.log.error(error, 'Error al listar las plantillas')
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  fastify.get('/templates/:classId', async (request: FastifyRequest<{ Params: { classId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const result = await teachersService.getTemplateDetail(id, request.params.classId)
      return result
    } catch (error) {
      // La plantilla que no está da su 404; cualquier otro fallo, un 500 sin el detalle.
      rethrowHttpError(error)
      request.log.error(error, 'Error al leer una plantilla')
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  fastify.post('/templates/:classId/import', async (request: FastifyRequest<{ Params: { classId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const options = importTemplateSchema.parse(request.body ?? {})
      const result = await teachersService.importTemplate(id, request.params.classId, options)
      return result
    } catch (error) {
      if (error instanceof ZodError) {
        return reply.status(400).send({ message: 'Datos inválidos', errors: error.errors })
      }
      // La plantilla que no está da su 404; cualquier otro fallo de la copia,
      // un 500 sin el detalle interno.
      rethrowHttpError(error)
      request.log.error(error, 'Error al importar una plantilla')
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  fastify.patch('/classes/:classId/archive', async (request: FastifyRequest<{ Params: { classId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const { classId } = request.params
      const { archived } = archiveClassSchema.parse(request.body)
      const result = await teachersService.setClassArchived(id, classId, archived)
      return result
    } catch (error) {
      if (error instanceof ZodError) {
        return reply.status(400).send({ message: 'Datos inválidos', errors: error.errors })
      }
      rethrowHttpError(error)
      if (error instanceof Error) {
        return reply.status(404).send({ message: error.message })
      }
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  // ── Papelera ──
  // Sin try/catch propio: el acceso (404/403) y el estado (409, ya en la
  // papelera o fuera de ella) los resuelve el manejador global con su estado.

  // Las clases de la papelera de quien pregunta, como propietario.
  fastify.get('/classes/trash', async (request: FastifyRequest) => {
    return listClassTrash((request.user as RequestUser).id)
  })

  // Lo que se perdería al purgarla, para el aviso antes de confirmar. No borra nada.
  fastify.get(
    '/classes/:classId/deletion-impact',
    async (request: FastifyRequest<{ Params: { classId: string } }>) => {
      return classDeletionImpact(request.user as RequestUser, request.params.classId)
    }
  )

  // A la papelera: se archiva, se retira del marketplace y a los 30 días se purga.
  fastify.delete(
    '/classes/:classId',
    async (request: FastifyRequest<{ Params: { classId: string } }>) => {
      return trashClass(request.user as RequestUser, request.params.classId)
    }
  )

  // Fuera de la papelera: vuelve archivada.
  fastify.post(
    '/classes/:classId/restore',
    async (request: FastifyRequest<{ Params: { classId: string } }>) => {
      return restoreClass(request.user as RequestUser, request.params.classId)
    }
  )

  // Borrar ya, para siempre, una clase de la papelera, sin esperar a la purga.
  // Solo quien es propietario; fuera de la papelera, 409.
  fastify.post(
    '/classes/:classId/purge',
    async (request: FastifyRequest<{ Params: { classId: string } }>) => {
      return purgeClassNow(request.user as RequestUser, request.params.classId)
    }
  )

  fastify.post('/classes/:classId/duplicate', async (request: FastifyRequest<{ Params: { classId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const options = duplicateClassSchema.parse(request.body ?? {})
      const result = await teachersService.duplicateClass(id, request.params.classId, options)
      return result
    } catch (error) {
      if (error instanceof ZodError) {
        return reply.status(400).send({ message: 'Datos inválidos', errors: error.errors })
      }
      // La clase que no está da su 404; cualquier otro fallo de la copia, un
      // 500 sin el detalle interno (el de la base no es para nadie).
      rethrowHttpError(error)
      request.log.error(error, 'Error al duplicar una clase')
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  fastify.get('/classes/:classId/invitation-code', async (request: FastifyRequest<{ Params: { classId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const { classId } = request.params
      const result = await teachersService.getInvitationCode(id, classId)
      return result
    } catch (error) {
      rethrowHttpError(error)
      if (error instanceof Error) {
        return reply.status(404).send({ message: error.message })
      }
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  fastify.get('/classes/:classId/missions', async (request: FastifyRequest<{ Params: { classId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const { classId } = request.params
      const result = await teachersService.getClassMissions(id, classId)
      return result
    } catch (error) {
      rethrowHttpError(error)
      if (error instanceof Error) {
        return reply.status(404).send({ message: error.message })
      }
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  // Ordenar las misiones de la clase (el orden de la progresión): edición.
  // Sin try/catch propio: el acceso (404/403) y la validación los resuelve el
  // manejador global.
  fastify.put(
    '/classes/:classId/missions/order',
    async (request: FastifyRequest<{ Params: { classId: string } }>) => {
      const { id } = request.user as { id: string }
      const { ids } = missionOrderSchema.parse(request.body)
      return missionsService.reorderMissions(id, request.params.classId, ids)
    }
  )

  // Encadenar en orden: cada misión de la clase pide la anterior (edición).
  fastify.post(
    '/classes/:classId/missions/chain',
    async (request: FastifyRequest<{ Params: { classId: string } }>) => {
      const { id } = request.user as { id: string }
      return missionsService.chainMissions(id, request.params.classId)
    }
  )

  // Quitar todos los requisitos del camino de la clase (edición).
  fastify.delete(
    '/classes/:classId/missions/prerequisites',
    async (request: FastifyRequest<{ Params: { classId: string } }>) => {
      const { id } = request.user as { id: string }
      return missionsService.clearPrerequisites(id, request.params.classId)
    }
  )

  fastify.get('/classes/:classId/ranking', async (request: FastifyRequest<{ Params: { classId: string }; Querystring: { type?: string; period?: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const { classId } = request.params
      const result = await teachersService.getClassRanking(id, classId, request.query)
      return result
    } catch (error) {
      rethrowHttpError(error)
      if (error instanceof Error) {
        return reply.status(404).send({ message: error.message })
      }
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  fastify.get('/classes/:classId/students', async (request: FastifyRequest<{ Params: { classId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const { classId } = request.params
      const result = await teachersService.getClassStudents(id, classId)
      return result
    } catch (error) {
      rethrowHttpError(error)
      if (error instanceof Error) {
        return reply.status(404).send({ message: error.message })
      }
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  // Alta de una cuenta de alumnado sin correo en esta clase. Devuelve el usuario
  // y la contraseña temporal una sola vez: no se guardan en claro en ningún sitio.
  fastify.post(
    '/classes/:classId/students',
    async (request: FastifyRequest<{ Params: { classId: string } }>, reply: FastifyReply) => {
      try {
        const actor = request.user as RequestUser
        const { classId } = request.params
        const data = createManagedStudentSchema.parse(request.body)
        consumeRateLimit(`managed-student-create:${actor.id}`, MANAGED_CREATE_LIMIT)
        const result = await createManagedStudent(actor, { classId, ...data })
        return reply.status(201).send(result)
      } catch (error) {
        if (error instanceof ZodError) {
          return reply.status(400).send({ message: error.errors[0]?.message || 'Datos inválidos' })
        }
        rethrowHttpError(error)
        return reply.status(500).send({ message: 'Error interno' })
      }
    }
  )

  // Restablecer la contraseña de una cuenta gestionada. No lleva clase en el
  // camino: quien puede hacerlo se decide por la clase de ORIGEN de la cuenta,
  // que es la que la gestiona, y es también donde se registra la acción. Con una
  // clase en el camino, el camino diría que se comprueba algo que no se comprueba.
  fastify.post(
    '/students/:studentId/reset-password',
    async (request: FastifyRequest<{ Params: { studentId: string } }>, reply: FastifyReply) => {
      try {
        const actor = request.user as RequestUser
        const { studentId } = request.params
        const result = await resetManagedStudentPassword(actor, studentId)
        return result
      } catch (error) {
        rethrowHttpError(error)
        return reply.status(500).send({ message: 'Error interno' })
      }
    }
  )

  // Propuesta de usuario libre para un nombre. No responde si un usuario existe:
  // devuelve uno que se puede usar, así que no sirve para averiguar qué cuentas hay.
  fastify.get(
    '/classes/:classId/students/username-proposal',
    async (
      request: FastifyRequest<{ Params: { classId: string }; Querystring: { name?: string } }>,
      reply: FastifyReply
    ) => {
      try {
        const actor = request.user as RequestUser
        const { classId } = request.params
        const { name } = usernameProposalSchema.parse(request.query)
        consumeRateLimit(`username-proposal:${actor.id}`, { max: 120, windowMs: 60 * 60 * 1000 })
        const result = await proposeUsername(actor, classId, name)
        return result
      } catch (error) {
        if (error instanceof ZodError) {
          return reply.status(400).send({ message: error.errors[0]?.message || 'Datos inválidos' })
        }
        rethrowHttpError(error)
        return reply.status(500).send({ message: 'Error interno' })
      }
    }
  )

  // Varias cuentas de una vez: las filas del formulario o una lista importada.
  // Con ?dryRun=true solo revisa la lista y dice el estado de cada fila; sin él,
  // crea todas en una transacción o ninguna, y devuelve las contraseñas
  // temporales una sola vez.
  fastify.post(
    '/classes/:classId/students/import',
    async (
      request: FastifyRequest<{ Params: { classId: string }; Querystring: { dryRun?: string } }>,
      reply: FastifyReply
    ) => {
      try {
        const actor = request.user as RequestUser
        const { classId } = request.params
        const dryRun = batchQuerySchema.parse(request.query).dryRun === 'true'
        const { students } = managedBatchSchema.parse(request.body)
        if (dryRun) {
          consumeRateLimit(`managed-student-review:${actor.id}`, MANAGED_REVIEW_LIMIT)
          return await createManagedStudents(actor, classId, students, { dryRun })
        }
        // Las altas cuentan de una en una, y solo las que se crean. El cupo se
        // aparta antes de crear, para que varias listas a la vez no quepan todas
        // en el mismo hueco, y se devuelve lo que no se llega a crear.
        const createKey = `managed-student-create:${actor.id}`
        consumeRateLimit(createKey, MANAGED_CREATE_LIMIT, students.length)
        let created = 0
        try {
          const result = await createManagedStudents(actor, classId, students)
          created = result.dryRun ? 0 : result.created.length
          return reply.status(201).send(result)
        } finally {
          releaseRateLimit(createKey, students.length - created)
        }
      } catch (error) {
        if (error instanceof ZodError) {
          return reply.status(400).send({ message: error.errors[0]?.message || 'Datos inválidos' })
        }
        if (error instanceof ManagedRowsError) {
          // Una lista rechazada enseña su revisión igual que el modo de prueba,
          // así que gasta del mismo cupo de revisiones.
          consumeRateLimit(`managed-student-review:${(request.user as RequestUser).id}`, MANAGED_REVIEW_LIMIT)
          return reply
            .status(400)
            .send({ message: error.message, code: error.code, rows: error.rows })
        }
        rethrowHttpError(error)
        return reply.status(500).send({ message: 'Error interno' })
      }
    }
  )

  // Alias del alumno en esta clase.
  fastify.patch(
    '/classes/:classId/students/:studentId',
    async (
      request: FastifyRequest<{ Params: { classId: string; studentId: string } }>,
      reply: FastifyReply
    ) => {
      try {
        const actor = request.user as RequestUser
        const { classId, studentId } = request.params
        const { nickname } = studentNicknameSchema.parse(request.body)
        const result = await updateStudentNickname(actor, classId, studentId, nickname)
        return result
      } catch (error) {
        if (error instanceof ZodError) {
          return reply.status(400).send({ message: error.errors[0]?.message || 'Datos inválidos' })
        }
        rethrowHttpError(error)
        return reply.status(500).send({ message: 'Error interno' })
      }
    }
  )

  // Avatar del alumno en esta clase: devolverlo a uno del catálogo.
  fastify.put(
    '/classes/:classId/students/:studentId/avatar',
    async (
      request: FastifyRequest<{ Params: { classId: string; studentId: string } }>,
      reply: FastifyReply
    ) => {
      try {
        const actor = request.user as RequestUser
        const { classId, studentId } = request.params
        const { avatar } = studentAvatarSchema.parse(request.body)
        return await updateStudentAvatar(actor, classId, studentId, avatar)
      } catch (error) {
        if (error instanceof ZodError) {
          return reply.status(400).send({ message: error.errors[0]?.message || 'Datos inválidos' })
        }
        rethrowHttpError(error)
        return reply.status(500).send({ message: 'Error interno' })
      }
    }
  )

  // Quitar al alumno de esta clase: su matrícula y lo que tenía en ella.
  fastify.delete(
    '/classes/:classId/students/:studentId',
    async (
      request: FastifyRequest<{ Params: { classId: string; studentId: string } }>,
      reply: FastifyReply
    ) => {
      try {
        const actor = request.user as RequestUser
        const { classId, studentId } = request.params
        const result = await removeStudentFromClass(actor, classId, studentId)
        return result
      } catch (error) {
        rethrowHttpError(error)
        return reply.status(500).send({ message: 'Error interno' })
      }
    }
  )

  // ==================== PROFESORADO DE LA CLASE ====================
  // Sin try/catch propio: el acceso (404/403), la validación y el límite de
  // intentos los resuelve el manejador global con su estado.

  fastify.get(
    '/classes/:classId/teachers',
    async (request: FastifyRequest<{ Params: { classId: string } }>) => {
      return listClassTeachers(request.user as RequestUser, request.params.classId)
    }
  )

  // Añadir por correo exacto: entra al momento, sin aceptar nada.
  fastify.post(
    '/classes/:classId/teachers',
    async (request: FastifyRequest<{ Params: { classId: string } }>, reply: FastifyReply) => {
      const actor = request.user as RequestUser
      const data = addClassTeacherSchema.parse(request.body)
      consumeRateLimit(`class-teacher-add:${actor.id}`, CLASS_TEACHER_ADD_LIMIT)
      const result = await addClassTeacher(actor, request.params.classId, data)
      return reply.status(201).send(result)
    }
  )

  fastify.patch(
    '/classes/:classId/teachers/:userId',
    async (request: FastifyRequest<{ Params: { classId: string; userId: string } }>) => {
      const { classId, userId } = request.params
      const data = updateClassTeacherSchema.parse(request.body)
      return updateClassTeacher(request.user as RequestUser, classId, userId, data)
    }
  )

  fastify.delete(
    '/classes/:classId/teachers/:userId',
    async (request: FastifyRequest<{ Params: { classId: string; userId: string } }>) => {
      const { classId, userId } = request.params
      return removeClassTeacher(request.user as RequestUser, classId, userId)
    }
  )

  // Salir de la clase: todo el profesorado menos el propietario.
  fastify.post(
    '/classes/:classId/leave',
    async (request: FastifyRequest<{ Params: { classId: string } }>) => {
      return leaveClass(request.user as RequestUser, request.params.classId)
    }
  )

  // Pasar la propiedad: solo el propietario, a alguien con administración.
  fastify.post(
    '/classes/:classId/transfer',
    async (request: FastifyRequest<{ Params: { classId: string } }>) => {
      const { userId } = transferClassSchema.parse(request.body)
      return transferClass(request.user as RequestUser, request.params.classId, userId)
    }
  )

  // Historial de lo que ha hecho el profesorado en la clase, por páginas.
  fastify.get(
    '/classes/:classId/history',
    async (request: FastifyRequest<{ Params: { classId: string } }>) => {
      const query = classHistoryQuerySchema.parse(request.query)
      return getClassHistory(request.user as RequestUser, request.params.classId, query)
    }
  )

  fastify.get('/classes/:classId/activities', async (request: FastifyRequest<{ Params: { classId: string }; Querystring: { limit?: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const { classId } = request.params
      const limit = wallLimit(request.query.limit, 10)
      const result = await teachersService.getClassActivities(id, classId, limit)
      return result
    } catch (error) {
      rethrowHttpError(error)
      if (error instanceof Error) {
        return reply.status(404).send({ message: error.message })
      }
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  // Update class guide
  fastify.put('/classes/:classId/guide', async (request: FastifyRequest<{ Params: { classId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const { classId } = request.params
      const data = updateGuideSchema.parse(request.body)
      const result = await teachersService.updateClassGuide(id, classId, data.content)
      return result
    } catch (error) {
      if (error instanceof ZodError) {
        return reply.status(400).send({ message: 'Datos inválidos', errors: error.errors })
      }
      rethrowHttpError(error)
      if (error instanceof Error) {
        return reply.status(404).send({ message: error.message })
      }
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  // ==================== STUDENTS ====================

  // Alumnado de las clases accesibles, buscado, filtrado y por páginas.
  fastify.get('/students', async (request: FastifyRequest) => {
    const query = studentListQuerySchema.parse(request.query)
    return listTeacherStudents((request.user as RequestUser).id, query)
  })

  fastify.get('/students/:studentId', async (request: FastifyRequest<{ Params: { studentId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const { studentId } = request.params
      const result = await teachersService.getStudentById(id, studentId)
      return result
    } catch (error) {
      rethrowHttpError(error)
      if (error instanceof Error) {
        return reply.status(404).send({ message: error.message })
      }
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  // ==================== MISSIONS ====================

  fastify.get('/missions', async (request: FastifyRequest<{ Querystring: { classIdFilter?: string; limit?: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const { classIdFilter, limit } = request.query
      const result = await teachersService.getMissions(id, classIdFilter, limit ? parseInt(limit) : undefined)
      return result
    } catch (error) {
      rethrowHttpError(error)
      if (error instanceof Error) {
        return reply.status(404).send({ message: error.message })
      }
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  fastify.post('/missions', async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const body = request.body as any

      // Map frontend field names to backend expected names
      const data = {
        title: body.title,
        description: body.description,
        classId: body.classId,
        status: body.status === 'publicada' ? 'activa' : body.status === 'borrador' ? 'bloqueada' : (body.status || 'activa'),
        rarity: body.rarity,
        deadline: body.dueDate || body.deadline,
        // La portada (ruta /uploads/… generada por la IA o data URL subida por el
        // profesor) se perdía aquí: el asistente la manda y nadie la copiaba.
        backgroundImage: typeof body.backgroundImage === 'string' ? body.backgroundImage : undefined,
        enigmas: body.enigmas,
      }

      const result = await missionsService.createMission(id, data)
      return reply.status(201).send(result)
    } catch (error) {
      rethrowHttpError(error)
      if (error instanceof Error) {
        return reply.status(400).send({ message: error.message })
      }
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  fastify.put('/missions/:missionId', async (request: FastifyRequest<{ Params: { missionId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const { missionId } = request.params
      const body = request.body as any

      const data = {
        title: body.title,
        description: body.description,
        classId: body.classId,
        // Sin estado en la petición (al guardar solo la historia, por ejemplo) se queda el
        // que tenía: antes se ponía «activa» y la misión se desbloqueaba sin querer.
        status: body.status === 'publicada' ? 'activa' : body.status === 'borrador' ? 'bloqueada' : body.status || undefined,
        rarity: body.rarity,
        deadline: body.dueDate || body.deadline,
      }

      const result = await missionsService.updateMission(id, missionId, data)
      return result
    } catch (error) {
      rethrowHttpError(error)
      if (error instanceof Error) {
        return reply.status(400).send({ message: error.message })
      }
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  // Copia la misión en otra clase: hace falta verla en su clase y editar las
  // misiones de la de destino (ver teachersService.importMission).
  fastify.post(
    '/missions/:missionId/import',
    async (request: FastifyRequest<{ Params: { missionId: string } }>, reply: FastifyReply) => {
      try {
        const { id } = request.user as { id: string }
        const options = importMissionSchema.parse(request.body ?? {})
        const result = await teachersService.importMission(id, request.params.missionId, options)
        return reply.status(201).send(result)
      } catch (error) {
        if (error instanceof ZodError) {
          return reply.status(400).send({ message: 'Datos inválidos', errors: error.errors })
        }
        // Lo que no está o no se puede da su error; cualquier otro fallo de la
        // copia, un 500 sin el detalle interno.
        rethrowHttpError(error)
        request.log.error(error, 'Error al importar una misión')
        return reply.status(500).send({ message: 'Error interno' })
      }
    }
  )

  // ==================== ACTIVITIES ====================

  fastify.get('/activities', async (request: FastifyRequest<{ Querystring: { limit?: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const limit = wallLimit(request.query.limit, 10)
      const result = await teachersService.getActivities(id, limit)
      return result
    } catch (error) {
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  // ==================== BADGES ====================

  fastify.get('/badges', async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const result = await teachersService.getBadges(id)
      return result
    } catch (error) {
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  fastify.get('/badges/:badgeId', async (request: FastifyRequest<{ Params: { badgeId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const result = await teachersService.getBadges(id)
      const badge = result.badges.find((b) => b.id === request.params.badgeId)
      if (!badge) {
        return reply.status(404).send({ message: 'Insignia no encontrada' })
      }
      return { badge }
    } catch (error) {
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  fastify.post('/badges', async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const data = createBadgeSchema.parse(request.body)
      const result = await teachersService.createBadge(id, data)
      return reply.status(201).send(result)
    } catch (error) {
      if (error instanceof ZodError) {
        return reply.status(400).send({ message: 'Datos inválidos', errors: error.errors })
      }
      // La insignia puede vincularse a una misión: si no hay acceso a ella, el
      // servicio lanza el error con su estado y lo resuelve el manejador global.
      rethrowHttpError(error)
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  fastify.put('/badges/:badgeId', async (request: FastifyRequest<{ Params: { badgeId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const { badgeId } = request.params
      const data = createBadgeSchema.partial().parse(request.body)
      const result = await teachersService.updateBadge(id, badgeId, data)
      return result
    } catch (error) {
      if (error instanceof ZodError) {
        return reply.status(400).send({ message: 'Datos inválidos', errors: error.errors })
      }
      // La insignia o la misión que no están dan su 404; cualquier otro fallo,
      // un 500 sin el detalle interno.
      rethrowHttpError(error)
      request.log.error(error, 'Error al cambiar una insignia')
      return reply.status(500).send({ message: 'Error interno' })
    }
  })

  fastify.delete('/badges/:badgeId', async (request: FastifyRequest<{ Params: { badgeId: string } }>, reply: FastifyReply) => {
    try {
      const { id } = request.user as { id: string }
      const { badgeId } = request.params
      const result = await teachersService.deleteBadge(id, badgeId)
      return result
    } catch (error) {
      rethrowHttpError(error)
      if (error instanceof Error) {
        return reply.status(404).send({ message: error.message })
      }
      return reply.status(500).send({ message: 'Error interno' })
    }
  })
}
