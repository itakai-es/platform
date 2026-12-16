import { prisma } from '../../config/database.js'
import type { Prisma } from '../../generated/prisma/client.js'
import { getMissionCompletionRewards, calculateMissionTotalXP, ENIGMA_XP_PRESETS, getLevelFromXP } from '../../utils/xp-calculator.js'
import { applyXpDelta } from '../../utils/enrollment-xp.js'
import { formatMission, getMissionStatus } from '../../utils/mission-formatter.js'
import { resolveClassSettings } from '../../utils/class-settings.js'
import { resolveLevelConfig } from '../../utils/level-config.js'
import {
  CLASS_ACTION_LEVEL,
  assertClassAccess,
  assertDocumentAccess,
  assertEnigmaAccess,
  assertMissionAccess,
  assertMissionMember,
  hasClassLevel,
  recordClassAction,
  studentEnrollmentsWhere,
  type ClassUser,
} from '../../utils/class-access.js'
import {
  assignableBadgesWhere,
  lockMissionsForBadge,
  MISSION_BADGE_ORDER,
  releaseMissionBadge,
} from '../../utils/badge-access.js'
import { missionHintsFor } from './mission-hints.service.js'
import { rewardAfterHints } from '../../utils/mission-hints.js'
import {
  MISSION_ORDER,
  lockMissionOrder,
  mergeMissionOrder,
  nextMissionOrderIndex,
} from '../../utils/mission-order.js'
import {
  MISSION_PREREQUISITE_LIMIT,
  chainEdges,
  classPathEdges,
  classPathsFor,
  cycleWith,
  lockMissionPath,
  missionMapOn,
  orderViolation,
  placeAfterPrerequisites,
  startedMissionIds,
  type PathEdge,
  type PathRequirement,
} from '../../utils/mission-path.js'
import { ConflictError, NotFoundError, ValidationError } from '../../utils/errors.js'
import { assertEnigmaTexts, assertMissionTexts } from '../../utils/design-rules.js'
import { IMAGE_FORMAT_ERROR, parseImageDataUrl } from '../../utils/image-data-url.js'
import { awaitingReview } from '../../utils/pending-review.js'
import { enigmaTally } from '../analytics/definitions.js'
import { missionClassStats, studentProgressByClass, sumProgress } from '../analytics/student-progress.js'
import { existsSync, mkdirSync } from 'fs'
import {
  saveUpload,
  deleteUpload,
  privateUploadResolver,
  resolvePrivateUpload,
  uploadExtension,
  type StoredUpload,
} from '../storage/storage.service.js'
import { join } from 'path'
import { randomUUID } from 'crypto'

const DOCUMENTS_DIR = join(process.cwd(), 'uploads', 'documents')

// Ensure uploads directory exists
if (!existsSync(DOCUMENTS_DIR)) {
  mkdirSync(DOCUMENTS_DIR, { recursive: true })
}

// Helper: persist a base64 data URL cover to disk, returning its stored URL.
// Solo PNG, JPG, WebP o GIF de verdad: la extensión la pone el contenido, no
// quien sube (ver utils/image-data-url.ts).
async function saveBase64Image(base64Data: string, subdir: 'covers' = 'covers'): Promise<string | null> {
  const image = parseImageDataUrl(base64Data)
  if (!image) throw new ValidationError(IMAGE_FORMAT_ERROR)
  return saveUpload(`${subdir}/${randomUUID()}.${image.ext}`, image.buffer, image.mime)
}

type Db = Prisma.TransactionClient

/** Campos de un enigma que no son recompensas: cambiarlos es editarlo. */
const ENIGMA_CONTENT_FIELDS = ['title', 'description', 'objectives', 'isOptional'] as const

/** Mismo valor, también para listas y fechas. */
function sameValue(a: unknown, b: unknown) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
}

function enigmaRewards(enigma: { xpReward: number; coinReward: number; manaReward: number }) {
  return { xp: enigma.xpReward, coins: enigma.coinReward, mana: enigma.manaReward }
}

/** Apunta en el registro de la clase un cambio en los documentos de una misión. */
function recordDocumentChange(
  tx: Db,
  actorId: string,
  classId: string,
  action: 'document.created' | 'document.updated' | 'document.deleted',
  document: { id: string; missionId: string; name: string }
) {
  return recordClassAction(tx, {
    classId,
    actorId,
    action,
    entityType: 'document',
    entityId: document.id,
    metadata: { title: document.name, missionId: document.missionId },
  })
}

/** Campos de la misión que se comparan al editarla; la clase va aparte. */
const MISSION_FIELDS = [
  'title',
  'description',
  'status',
  'rarity',
  'deadline',
  'backgroundImage',
  'teamSetId',
] as const

type MissionFields = { id: string; classId: string; title: string } & Record<
  (typeof MISSION_FIELDS)[number],
  unknown
>

/**
 * Apunta la edición de una misión con los campos que cambiaron. Si pasa a otra
 * clase, queda en las dos: en cada una se ve de dónde salió y adónde fue.
 */
async function recordMissionUpdate(
  tx: Db,
  actorId: string,
  before: MissionFields,
  after: MissionFields
) {
  const fields = MISSION_FIELDS.filter(field => !sameValue(before[field], after[field]))
  if (before.classId !== after.classId) {
    for (const classId of [before.classId, after.classId]) {
      await recordClassAction(tx, {
        classId,
        actorId,
        action: 'mission.moved',
        entityType: 'mission',
        entityId: after.id,
        metadata: {
          title: after.title,
          fromClassId: before.classId,
          toClassId: after.classId,
          fields,
        },
      })
    }
    return
  }
  if (fields.length === 0) return
  await recordClassAction(tx, {
    classId: after.classId,
    actorId,
    action: 'mission.updated',
    entityType: 'mission',
    entityId: after.id,
    // Bloquear o abrir la misión se ve en el historial tal cual.
    metadata: {
      title: after.title,
      fields,
      ...(fields.includes('status') ? { status: String(after.status) } : {}),
    },
  })
}

// Helper: Convert mimeType to document type
function getDocumentType(mimeType: string): 'pdf' | 'video' | 'docx' | 'image' | 'link' {
  if (mimeType === 'application/pdf') return 'pdf'
  if (mimeType.startsWith('video/')) return 'video'
  if (mimeType.startsWith('image/')) return 'image'
  if (mimeType.includes('word') || mimeType.includes('document')) return 'docx'
  return 'pdf' // default
}

// Helper: Convert mimeType to format string
function getDocumentFormat(mimeType: string): string {
  if (mimeType === 'application/pdf') return 'PDF'
  if (mimeType === 'video/mp4') return 'MP4'
  if (mimeType === 'video/webm') return 'WEBM'
  if (mimeType === 'video/quicktime') return 'MOV'
  if (mimeType === 'image/png') return 'PNG'
  if (mimeType === 'image/jpeg' || mimeType === 'image/jpg') return 'JPG'
  if (mimeType === 'image/gif') return 'GIF'
  if (mimeType === 'image/svg+xml') return 'SVG'
  if (mimeType === 'image/webp') return 'WEBP'
  if (mimeType.includes('word')) return 'DOCX'
  const ext = mimeType.split('/').pop()?.toUpperCase()
  return ext || 'FILE'
}

// Helper: Convert fileSize to human-readable metadata
function getDocumentMetadata(fileSize: number): string {
  if (fileSize < 1024) return `${fileSize} B`
  if (fileSize < 1024 * 1024) return `${(fileSize / 1024).toFixed(1)} KB`
  return `${(fileSize / (1024 * 1024)).toFixed(1)} MB`
}

// Helper: Format document for frontend.
// De un documento que es un fichero guardado no sale su URL: `storedFile` le
// dice al cliente que lo pida a `/files/documents/:id`, que comprueba el acceso.
// Los que son un enlace externo siguen saliendo con su URL, tal cual.
function formatDocumentForFrontend(
  d: {
    id: string
    name: string
    description: string | null
    fileUrl: string
    fileName: string
    fileSize: number
    mimeType: string
    tags: string[]
    uploadedAt: Date
  },
  privateUploadOf: (fileUrl: string | null | undefined) => StoredUpload | null
) {
  const storedFile = privateUploadOf(d.fileUrl) !== null
  return {
    id: d.id,
    title: d.name, // Frontend expects 'title'
    name: d.name,
    type: getDocumentType(d.mimeType),
    format: getDocumentFormat(d.mimeType),
    metadata: getDocumentMetadata(d.fileSize),
    description: d.description || '',
    tags: d.tags || [],
    storedFile,
    fileUrl: storedFile ? null : d.fileUrl,
    fileName: d.fileName,
    fileSize: d.fileSize,
    mimeType: d.mimeType,
    uploadedAt: d.uploadedAt,
  }
}

/**
 * Rechaza un orden en el que una misión va delante de algo que pide (409, con
 * las dos en el mensaje). El mapa, la lista y el tabulador siguen el mismo orden.
 * Solo con el mapa encendido: apagado, los requisitos no estorban, y al
 * encenderlo se recoloca lo que haga falta (ver `placeAfterPrerequisites`).
 */
async function assertOrderKeepsPath(tx: Db, classId: string, order: string[]) {
  const broken = orderViolation(order, await classPathEdges(tx, classId))
  if (!broken) return
  const titles = new Map(
    (
      await tx.mission.findMany({
        where: { id: { in: [broken.missionId, broken.requiredMissionId] } },
        select: { id: true, title: true },
      })
    ).map(m => [m.id, m.title])
  )
  throw new ConflictError(
    `«${titles.get(broken.missionId) ?? ''}» se abre al completar «${titles.get(broken.requiredMissionId) ?? ''}»: tiene que ir detrás`,
    'MISSION_ORDER_BREAKS_PATH'
  )
}

export class MissionsService {
  async getMissions(user: ClassUser, filters?: { subject?: string; search?: string }) {
    const userId = user.id
    // Clases en las que actúa como alumno: las suyas o, para el profesorado, la
    // vista previa de las que sigue impartiendo.
    const enrollments = await prisma.classEnrollment.findMany({
      where: studentEnrollmentsWhere(user),
      select: { classId: true },
    })

    const classIds = enrollments.map((e) => e.classId)

    // Las misiones de clases archivadas no aparecen en el listado del alumno.
    const whereClause: any = { classId: { in: classIds }, class: { archived: false } }

    // Buscar por la historia solo encuentra las que la enseñan: en una cerrada
    // (a mano aquí; por el camino, abajo), solo cuenta el título.
    const search = filters?.search
    if (search) {
      whereClause.OR = [
        { title: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' }, status: { not: 'bloqueada' } },
      ]
    }

    const missions = await prisma.mission.findMany({
      where: whereClause,
      include: {
        enigmas: {
          include: { progress: { where: { studentId: userId } } },
        },
        progress: { where: { studentId: userId } },
        class: true,
      },
      // Por clase y, dentro de cada una, en el orden de la progresión.
      orderBy: [{ class: { name: 'asc' } }, { classId: 'asc' }, ...MISSION_ORDER],
    })

    // El camino del mapa de cada clase para esta persona: las cerradas por él
    // salen bloqueadas, con lo que les falta.
    // Y las que ya ha empezado (`started`), con la regla de «Mis resultados».
    const [paths, started] = await Promise.all([
      classPathsFor(
        prisma,
        user,
        missions.map(m => ({ id: m.classId, settings: m.class.settings }))
      ),
      startedMissionIds(prisma, userId, missions.map(m => m.id)),
    ])
    const lockOf = (m: { id: string; classId: string }) => paths.get(m.classId)?.locks.get(m.id)
    // La cerrada por el camino que solo ha salido por su historia, fuera.
    const needle = search?.toLowerCase()
    const listed = needle
      ? missions.filter(m => !lockOf(m) || m.title.toLowerCase().includes(needle))
      : missions

    return {
      missions: listed.map((m) => ({
        ...formatMission(m, true, resolveClassSettings(m.class.settings), {
          requires: lockOf(m),
          prerequisiteIds: paths.get(m.classId)?.prerequisites.get(m.id),
        }),
        started: started.has(m.id),
      })),
      total: listed.length,
    }
  }

  async getMissionById(user: ClassUser, missionId: string) {
    // La ve el profesorado de la clase, con cualquier nivel, y el alumnado
    // matriculado. Al alumno se le cierra (404) con la clase archivada o la
    // misión bloqueada; al profesorado no, que la sigue gestionando. Quien es
    // las dos cosas (vista previa) la ve como profesor.
    // Cerrada por el camino del mapa, el alumno no entra, pero sí ve qué le
    // falta para abrirla (ver `lockedMissionView`).
    const membership = await assertMissionMember(missionId, user, prisma, { allowPathLocked: true })
    if (membership.pathLock) return this.lockedMissionView(missionId, membership.pathLock)
    const isTeacher = membership.teacher !== null
    const canEdit =
      membership.teacher !== null &&
      hasClassLevel(membership.teacher, CLASS_ACTION_LEVEL['mission.edit'])
    const userId = user.id

    const mission = await prisma.mission.findUnique({
      where: { id: missionId },
      include: {
        enigmas: {
          orderBy: { orderIndex: 'asc' },
          include: {
            progress: { where: { studentId: userId } },
            // Las de toda la clase solo hacen falta al profesorado (las cuenta por
            // revisar); al alumno, nada más que las suyas.
            submissions: {
              where: isTeacher ? {} : { studentId: userId },
              select: { id: true, studentId: true, enigmaId: true, status: true },
            },
            _count: { select: { progress: true } }, // total completions across all students
          },
        },
        progress: { where: { studentId: userId } },
        class: true,
        // La más antigua primero: la que se enseña es la que se da al completarla.
        badges: { orderBy: MISSION_BADGE_ORDER },
        teamSet: { select: { id: true, title: true, archivedAt: true } },
        documents: {
          orderBy: { orderIndex: 'asc' },
        },
        // Lo que pide para abrirse en el mapa, en el orden de la clase.
        prerequisites: {
          select: {
            requiredMission: {
              select: { id: true, title: true, orderIndex: true, createdAt: true, status: true, deadline: true },
            },
          },
        },
      },
    })

    if (!mission) throw new NotFoundError('Misión no encontrada')

    const tally = enigmaTally(
      mission.enigmas,
      new Set(mission.enigmas.filter(e => e.progress.length > 0).map(e => e.id))
    )

    // Para el profesorado, cómo va la misión en la clase: la definición única,
    // sin la vista previa ni quien la hizo en otra clase.
    const classStats = isTeacher ? await missionClassStats(mission.classId, missionId) : null
    const teacherStats = classStats?.stats ?? null

    // Si llegó importada de otra clase (copiarla en la suya es duplicarla, no
    // importarla): solo entonces se ofrece adaptarla con IA a esta clase.
    const importedFromOtherClass = canEdit
      ? (
          await prisma.classActionLog.findMany({
            where: { classId: mission.classId, action: 'mission.imported', entityId: missionId },
            select: { metadata: true },
          })
        ).some(row => {
          const from = (row.metadata as { fromClassId?: unknown } | null)?.fromClassId
          return typeof from === 'string' && from !== mission.classId
        })
      : false

    // For students, get their submissions separately to ensure we have them
    let studentSubmissionsMap = new Map<string, { status: string }>()
    if (!isTeacher) {
      const studentSubmissions = await prisma.enigmaSubmission.findMany({
        where: {
          studentId: userId,
          enigma: { missionId },
        },
        orderBy: { submittedAt: 'desc' },
      })
      // Group by enigmaId, keep latest submission
      for (const sub of studentSubmissions) {
        if (!studentSubmissionsMap.has(sub.enigmaId)) {
          studentSubmissionsMap.set(sub.enigmaId, { status: sub.status })
        }
      }
    }

    // Por revisar, para el profesorado: de su alumnado y sin las pendientes de
    // quien ya tiene el enigma aprobado, que no se pueden revisar (ver
    // utils/pending-review.ts).
    const reviewable = new Set(
      classStats
        ? (
            await awaitingReview(
              mission.enigmas.flatMap(e =>
                e.submissions.filter(
                  sub => sub.status === 'pendiente' && classStats.students.has(sub.studentId)
                )
              )
            )
          ).map(sub => sub.id)
        : []
    )

    const privateUploadOf = await privateUploadResolver()

    // Pistas: el profesorado las ve enteras; el alumnado, el texto solo de las
    // que ya ha usado, con lo que cuesta la siguiente y su saldo.
    const { hints, hintState } = await missionHintsFor({
      isTeacher,
      missionId,
      classId: mission.classId,
      deadline: mission.deadline,
      studentId: userId,
      enrollmentId: membership.enrollment?.id ?? null,
      settings: mission.class.settings,
    })

    return {
      mission: {
        id: mission.id,
        title: mission.title,
        description: mission.description,
        className: mission.class.name,
        classId: mission.classId,
        classSettings: resolveClassSettings(mission.class.settings),
        status: getMissionStatus(
          mission,
          mission.progress[0],
          mission.enigmas.map(e => ({ isOptional: e.isOptional, approved: e.progress.length > 0 }))
        ),
        // Estado real de la misión (activa/bloqueada), independiente del status
        // calculado de arriba, para poder editarlo en Ajustes.
        blocked: mission.status === 'bloqueada',
        // Aquí no llega cerrada por el camino (ver `lockedMissionView`).
        lockReason: mission.status === 'bloqueada' ? 'teacher' : null,
        requires: [],
        // Lo que pide para abrirse en el mapa (Ajustes > Camino), en el orden de
        // la clase, con el estado de cada una (`bloqueada`, `expirada`…): una
        // caducada o sin enigmas ya no cierra nada. Solo para el profesorado: el
        // alumno ve lo que le falta.
        prerequisites: isTeacher
          ? mission.prerequisites
              .map(p => p.requiredMission)
              .sort(
                (a, b) =>
                  a.orderIndex - b.orderIndex ||
                  a.createdAt.getTime() - b.createdAt.getTime() ||
                  a.id.localeCompare(b.id)
              )
              .map(required => ({
                id: required.id,
                title: required.title,
                status: getMissionStatus(required),
              }))
          : [],
        rarity: mission.rarity,
        deadline: mission.deadline,
        backgroundImage: mission.backgroundImage,
        // Se hace por equipos de esta agrupación (solo informativo).
        teamSet: mission.teamSet
          ? { id: mission.teamSet.id, title: mission.teamSet.title, archived: !!mission.teamSet.archivedAt }
          : null,
        isTeacher,
        // Si quien la mira como profesor puede cambiarla (con lectura, solo la ve).
        canEdit,
        // Llegó importada de otra clase (ver arriba).
        importedFromOtherClass,
        // Sus enigmas obligatorios; los opcionales, aparte (ver analytics/definitions.ts).
        progress: {
          done: tally.required.approved,
          total: tally.required.total,
          extraDone: tally.optional.approved,
          extraTotal: tally.optional.total,
        },
        rewards: {
          xp: calculateMissionTotalXP(mission.rarity, mission.enigmas.map(e => e.xpReward)),
        },
        enigmas: mission.enigmas.map((e) => {
          const enigmaProgress = e.progress[0]
          // For teachers, count pending submissions
          const pendingSubmissions = isTeacher
            ? e.submissions.filter((s) => reviewable.has(s.id)).length
            : 0
          const totalSubmissions = isTeacher ? e.submissions.length : 0

          // Determine enigma status
          let status: string
          if (enigmaProgress) {
            status = 'completado'
          } else if (!isTeacher) {
            // Use the separately queried submissions for students
            const studentSubmission = studentSubmissionsMap.get(e.id)
            status = studentSubmission?.status === 'pendiente' ? 'pendiente' : 'disponible'
          } else {
            status = 'disponible'
          }

          return {
            id: e.id,
            title: e.title,
            description: e.description,
            xp: e.xpReward,
            coins: e.coinReward,
            mana: e.manaReward,
            topic: null,
            status,
            submissionType: 'entregable',
            objectives: e.objectives || [],
            isOptional: e.isOptional,
            earnedXp: enigmaProgress?.xpEarned || 0,
            earnedCoins: enigmaProgress?.coinsEarned || 0,
            earnedMana: enigmaProgress?.manaEarned || 0,
            // Rewards become raise-only once any student has completed the enigma.
            // Solo al profesorado (el editor lo usa): al alumnado no se le dice
            // cuántos compañeros lo tienen aprobado.
            ...(isTeacher ? { completedCount: e._count.progress } : {}),
            submissionsCount: pendingSubmissions,
            pendingSubmissions,
            totalSubmissions,
          }
        }),
        documents: mission.documents.map(d => formatDocumentForFrontend(d, privateUploadOf)),
        hints,
        // Solo del alumno: el descuento que llevan sus pistas y si puede usar más.
        hintState,
        badgeReward: mission.badges[0]
          ? {
              id: mission.badges[0].id,
              name: mission.badges[0].name,
              description: mission.badges[0].description,
              imageUrl: mission.badges[0].imageUrl,
              rarity: mission.badges[0].rarity,
            }
          : null,
        // Teacher-only stats (null for students)
        teacherStats,
        // La rareza no se puede cambiar una vez que alguien completó la misión
        // (alteraría su XP), esté o no en la clase: la condición de updateMission.
        rarityLocked: isTeacher
          ? (await prisma.studentMissionProgress.count({
              where: { missionId, completedAt: { not: null } },
            })) > 0
          : false,
      },
    }
  }

  /**
   * Una misión cerrada por el camino, como la ve el alumno: la cabecera (título,
   * clase, rareza, fecha, portada y lo que da) y qué le falta completar para
   * abrirla, cada requisito con su `state` (si su docente lo tiene cerrado, aún
   * no se puede hacer). Ni la historia, ni los enigmas, ni los documentos ni
   * las pistas: eso se ve al abrirse. Misma forma que el detalle, con las
   * listas vacías.
   */
  private async lockedMissionView(missionId: string, requires: PathRequirement[]) {
    const mission = await prisma.mission.findUnique({
      where: { id: missionId },
      include: { class: true, enigmas: { select: { xpReward: true, isOptional: true } } },
    })
    if (!mission) throw new NotFoundError('Misión no encontrada')
    return {
      mission: {
        id: mission.id,
        title: mission.title,
        description: null,
        className: mission.class.name,
        classId: mission.classId,
        classSettings: resolveClassSettings(mission.class.settings),
        status: 'bloqueada',
        blocked: false,
        lockReason: 'path' as const,
        requires,
        prerequisites: [],
        rarity: mission.rarity,
        deadline: mission.deadline,
        backgroundImage: mission.backgroundImage,
        teamSet: null,
        isTeacher: false,
        canEdit: false,
        importedFromOtherClass: false,
        progress: {
          done: 0,
          total: mission.enigmas.filter(e => !e.isOptional).length,
          extraDone: 0,
          extraTotal: mission.enigmas.filter(e => e.isOptional).length,
        },
        rewards: {
          xp: calculateMissionTotalXP(mission.rarity, mission.enigmas.map(e => e.xpReward)),
        },
        enigmas: [],
        documents: [],
        hints: [],
        hintState: null,
        badgeReward: null,
        teacherStats: null,
        rarityLocked: false,
      },
    }
  }

  async getStats(user: ClassUser) {
    // Coherente con el listado: las clases archivadas no cuentan en las stats.
    const enrollments = await prisma.classEnrollment.findMany({
      where: { AND: [studentEnrollmentsWhere(user), { class: { archived: false } }] },
      select: { classId: true },
    })
    const byClass = [
      ...(await studentProgressByClass(user.id, enrollments.map(e => e.classId))).values(),
    ]
    const overall = sumProgress(byClass)

    return {
      total: overall.missionsCounted,
      completed: overall.missionsCompleted,
      inProgress: byClass.reduce((sum, c) => sum + c.pending.in_progress, 0),
      available: byClass.reduce((sum, c) => sum + c.pending.not_started, 0),
      percent: overall.percent,
    }
  }

  async getFilters() {
    return {
      filters: [
        { id: 'todas', label: 'Todas', count: 0 },
        { id: 'activas', label: 'Activas', count: 0 },
        { id: 'completadas', label: 'Completadas', count: 0 },
        { id: 'urgentes', label: 'Urgentes', count: 0 },
      ],
      total: 4,
    }
  }

  // Document methods
  async getMissionDocuments(user: ClassUser, missionId: string) {
    // Los documentos los ve quien ve la misión: profesorado de la clase o alumno matriculado.
    await assertMissionMember(missionId, user)

    const documents = await prisma.missionDocument.findMany({
      where: { missionId },
      orderBy: { orderIndex: 'asc' },
    })

    const privateUploadOf = await privateUploadResolver()

    return {
      documents: documents.map(d => formatDocumentForFrontend(d, privateUploadOf)),
    }
  }

  async uploadMissionDocument(
    userId: string,
    missionId: string,
    data: {
      name: string
      description?: string
      tags?: string[]
      url?: string
      type?: string
    },
    file?: { buffer: Buffer; filename: string; mimetype: string }
  ) {
    const { classId } = await assertMissionAccess(missionId, userId, 'mission.edit')

    let fileUrl: string
    let fileName: string
    let fileSize: number
    let mimeType: string

    if (file) {
      // File upload
      const uniqueName = `${randomUUID()}.${uploadExtension(file.filename)}`
      fileUrl = await saveUpload(`documents/${uniqueName}`, file.buffer, file.mimetype)
      fileName = file.filename
      fileSize = file.buffer.length
      mimeType = file.mimetype
    } else if (data.url) {
      // URL/link document. Un enlace apunta fuera: no sirve para señalar un
      // fichero guardado de la plataforma, que solo se entrega tras comprobar el
      // acceso a la misión a la que pertenece.
      if (await resolvePrivateUpload(data.url)) {
        throw new Error('La dirección del enlace no es válida')
      }
      fileUrl = data.url
      fileName = data.name
      fileSize = 0
      mimeType = data.type === 'video' ? 'video/mp4' : 'text/html'
    } else {
      throw new Error('Debes proporcionar un archivo o una URL')
    }

    const document = await prisma.$transaction(async tx => {
      const created = await tx.missionDocument.create({
        data: {
          missionId,
          name: data.name,
          description: data.description,
          fileUrl,
          fileName,
          fileSize,
          mimeType,
          tags: data.tags || [],
        },
      })
      await recordDocumentChange(tx, userId, classId, 'document.created', created)
      return created
    })

    return {
      document: formatDocumentForFrontend(document, await privateUploadResolver()),
      message: 'Documento subido correctamente',
    }
  }

  async updateMissionDocument(
    userId: string,
    documentId: string,
    data: {
      name?: string
      description?: string
      tags?: string[]
    }
  ) {
    const { classId } = await assertDocumentAccess(documentId, userId, 'mission.edit')

    const document = await prisma.$transaction(async tx => {
      const updated = await tx.missionDocument.update({
        where: { id: documentId },
        data: {
          name: data.name,
          description: data.description,
          tags: data.tags,
        },
      })
      await recordDocumentChange(tx, userId, classId, 'document.updated', updated)
      return updated
    })

    return {
      document: formatDocumentForFrontend(document, await privateUploadResolver()),
      message: 'Documento actualizado correctamente',
    }
  }

  async deleteMissionDocument(userId: string, documentId: string) {
    const { classId } = await assertDocumentAccess(documentId, userId, 'mission.edit')
    const document = await prisma.missionDocument.findUnique({
      where: { id: documentId },
      select: { id: true, missionId: true, name: true, fileUrl: true },
    })
    if (!document) throw new NotFoundError('Documento no encontrado')
    // Un documento de tipo enlace lleva la dirección que escribió quien lo creó:
    // solo se borra un fichero de la carpeta de documentos.
    const stored = await resolvePrivateUpload(document.fileUrl)

    await prisma.$transaction(async tx => {
      await tx.missionDocument.delete({ where: { id: documentId } })
      await recordDocumentChange(tx, userId, classId, 'document.deleted', document)
    })

    // El fichero se borra cuando ya no lo usa ninguna fila (la copia de una
    // misión importada comparte el del original), y se cuenta después de
    // confirmar el borrado: con dos borrados a la vez, el último ve que no queda
    // ninguna; y una importación en curso, que bloquea los documentos que copia
    // (ver readMissionForCopy), ya está confirmada cuando se cuenta.
    if (stored?.key.startsWith('documents/')) {
      const inUse = await prisma.missionDocument.count({ where: { fileUrl: document.fileUrl } })
      if (inUse === 0) await deleteUpload(document.fileUrl)
    }

    return { message: 'Documento eliminado correctamente' }
  }

  // Teacher methods
  // Crear, cambiar, bloquear o mover misiones y tocar sus enigmas, documentos y
  // recompensas es editar el contenido de la clase: hace falta edición en ella.
  async createMission(userId: string, data: any) {
    if (!data.classId) throw new NotFoundError('Clase no encontrada')
    await assertClassAccess(data.classId, userId, 'mission.edit')
    // Los textos, con su tope (decisión 7 del bloque 7), antes de guardar nada.
    assertMissionTexts(data)
    if (Array.isArray(data.enigmas)) data.enigmas.forEach(assertEnigmaTexts)

    // A mission without enigmas would be trivially "complete" on first check,
    // handing out a free bonus. Require at least one enigma up front.
    if (!Array.isArray(data.enigmas) || data.enigmas.length === 0) {
      throw new Error('La misión debe tener al menos un enigma')
    }

    // Las recompensas admiten cualquier valor entero ≥ 0 (los presets son solo
    // sugerencias de UI/IA). El schema de la ruta ya garantiza `int().min(0)`.

    // Una portada subida por el profesor llega como data URL y se guarda en
    // disco antes de anotarla, igual que al editar; la generada por la IA ya es
    // una ruta /uploads/….
    const backgroundImage: string | null = data.backgroundImage
      ? data.backgroundImage.startsWith('data:image/')
        ? await saveBase64Image(data.backgroundImage, 'covers')
        : data.backgroundImage
      : null

    return await prisma.$transaction(async (tx) => {
      const mission = await tx.mission.create({
        data: {
          classId: data.classId,
          title: data.title,
          description: data.description,
          status: data.status || 'activa',
          rarity: data.rarity || 'comun',
          deadline: data.deadline ? new Date(data.deadline) : null,
          backgroundImage,
          // La nueva, al final del orden de la clase.
          orderIndex: await nextMissionOrderIndex(tx, data.classId),
        },
      })

      await tx.missionEnigma.createMany({
        data: data.enigmas.map((e: any, index: number) => ({
          missionId: mission.id,
          title: e.title,
          description: e.description,
          xpReward: e.xp ?? ENIGMA_XP_PRESETS[0],
          coinReward: e.coins ?? 0,
          manaReward: e.mana ?? 0,
          objectives: e.objectives || [],
          orderIndex: index,
        })),
      })

      await recordClassAction(tx, {
        classId: mission.classId,
        actorId: userId,
        action: 'mission.created',
        entityType: 'mission',
        entityId: mission.id,
        metadata: { title: mission.title, enigmas: data.enigmas.length, status: mission.status },
      })

      return { mission }
    })
  }

  async updateMission(userId: string, missionId: string, data: any) {
    // El permiso se mira en la clase en la que está ahora; dentro de la
    // transacción, con esa clase ya bloqueada, se comprueba que sigue ahí.
    const { classId } = await assertMissionAccess(missionId, userId, 'mission.edit')
    assertMissionTexts(data)
    const targetClassId: string = data.classId ?? classId
    const moving = targetClassId !== classId
    // Moverla a otra clase es añadirle contenido a esa también: la misma
    // exigencia allí (edición en las dos).
    if (moving) await assertClassAccess(targetClassId, userId, 'mission.edit')

    // Por equipos de una agrupación de la clase en la que se queda.
    if (data.teamSetId) {
      const set = await prisma.teamSet.findFirst({
        where: { id: data.teamSetId, classId: targetClassId },
        select: { id: true },
      })
      if (!set) throw new ValidationError('Esa agrupación de equipos no es de la clase')
    }

    // Persist an uploaded cover (base64 data URL) to disk before storing.
    // undefined = no se toca.
    let backgroundImage: string | null | undefined
    if (data.backgroundImage !== undefined) {
      backgroundImage = data.backgroundImage
        ? data.backgroundImage.startsWith('data:image/')
          ? await saveBase64Image(data.backgroundImage, 'covers')
          : data.backgroundImage
        : null
    }

    const updated = await prisma.$transaction(async tx => {
      if (moving) {
        // El camino de las dos clases, quieto hasta confirmar: nadie la pide ni
        // la deja de pedir mientras se va.
        await lockMissionPath(tx, [classId, targetClassId])
      } else {
        // Antes que la fila de la misión, como al guardar requisitos (que
        // pueden recolocarla): así nunca se esperan en cruz.
        await lockMissionOrder(tx, classId)
      }
      // La misión, leída ya con su clase bloqueada (nadie la puede mover
      // mientras): lo que se guarda y lo que se apunta sale de aquí. Si
      // entretanto ha pasado a otra clase, el permiso comprobado ya no vale.
      const mission = await tx.mission.findUnique({ where: { id: missionId } })
      if (!mission || mission.classId !== classId) throw new NotFoundError('Misión no encontrada')

      // Changing the rarity of a mission that has already been completed by any
      // student would retroactively alter the XP they earned. Lock it instead.
      if (data.rarity && data.rarity !== mission.rarity) {
        const completedCount = await tx.studentMissionProgress.count({
          where: { missionId, completedAt: { not: null } },
        })
        if (completedCount > 0) {
          throw new Error('No puedes cambiar la rareza de una misión que alguien de la clase ya ha completado')
        }
      }

      // Llega sin requisitos (los suyos eran de la otra clase) y en la de
      // origen ya no la pide nadie.
      if (moving) {
        await tx.missionPrerequisite.deleteMany({
          where: { OR: [{ missionId }, { requiredMissionId: missionId }] },
        })
      }
      const saved = await tx.mission.update({
        where: { id: missionId },
        data: {
          // La que llega de otra clase va al final del orden de esa clase.
          ...(moving ? { orderIndex: await nextMissionOrderIndex(tx, targetClassId) } : {}),
          classId: targetClassId,
          title: data.title ?? mission.title,
          description: data.description ?? mission.description,
          status: data.status ?? mission.status,
          rarity: data.rarity ?? mission.rarity,
          deadline: data.deadline !== undefined ? (data.deadline ? new Date(data.deadline) : null) : mission.deadline,
          backgroundImage: backgroundImage === undefined ? mission.backgroundImage : backgroundImage,
          // Al cambiar de clase vuelve a ser individual: los equipos son de
          // estudiantes concretos.
          teamSetId: data.teamSetId !== undefined ? data.teamSetId : moving ? null : mission.teamSetId,
        },
        include: {
          enigmas: true,
          badges: { orderBy: MISSION_BADGE_ORDER },
          class: true,
        },
      })
      await recordMissionUpdate(tx, userId, mission, saved)
      return saved
    })

    return {
      mission: updated,
      message: 'Misión actualizada correctamente',
    }
  }

  /**
   * Ordena las misiones de una clase: el orden de la progresión, que siguen
   * todos los listados. `missionIds` es el orden nuevo; un id de otra clase no
   * cuenta y las que falten (creadas mientras tanto) quedan detrás, en el orden
   * que tenían (ver `mergeMissionOrder`). Una sola entrada en el registro por
   * cambio, sin títulos: el orden entero no cabe en una línea. Si no cambia nada,
   * no se escribe ni se apunta nada.
   */
  async reorderMissions(userId: string, classId: string, missionIds: string[]) {
    await assertClassAccess(classId, userId, 'mission.edit')

    const order = await prisma.$transaction(async tx => {
      await lockMissionOrder(tx, classId)
      const current = await tx.mission.findMany({
        where: { classId },
        orderBy: MISSION_ORDER,
        select: { id: true, orderIndex: true },
      })
      const next = mergeMissionOrder(
        current.map(m => m.id),
        missionIds
      )
      // El orden no contradice el camino: una misión no va delante de lo que
      // pide. Con el mapa apagado, sí se puede (se recoloca al encenderlo).
      if (await missionMapOn(tx, classId)) await assertOrderKeepsPath(tx, classId, next)
      const changed = current.filter((m, index) => m.id !== next[index] || m.orderIndex !== index)
      if (changed.length === 0) return next
      // Una fila por misión, de una en una: van todas por la misma conexión.
      // Se escribe por id y clase: si una misión se va a otra clase mientras
      // tanto, Postgres vuelve a mirar el WHERE tras esperar su fila y se la
      // salta, y la misión se queda al final de su clase nueva.
      const gone = new Set<string>()
      for (const [index, id] of next.entries()) {
        const before = current.find(m => m.id === id)
        if (before?.orderIndex === index) continue
        const { count } = await tx.mission.updateMany({
          where: { id, classId },
          data: { orderIndex: index },
        })
        if (count === 0) gone.add(id)
      }
      const kept = next.filter(id => !gone.has(id))
      const previous = current.map(m => m.id).filter(id => !gone.has(id))
      const moved = kept.filter((id, index) => previous[index] !== id).length
      if (moved > 0) {
        await recordClassAction(tx, {
          classId,
          actorId: userId,
          action: 'mission.reordered',
          entityType: 'class',
          entityId: classId,
          metadata: { count: kept.length, moved },
        })
      }
      return kept
    })

    return { order, message: 'Orden actualizado correctamente' }
  }

  /**
   * Fija lo que pide una misión para abrirse en el mapa (Ajustes > Camino):
   * `requiredIds` sustituye a lo que pedía. Solo «todas» (Y), solo misiones de
   * su clase, nunca ella misma, como mucho `MISSION_PREREQUISITE_LIMIT` y sin
   * ciclos. Todo con el camino de la clase bloqueado (ver `lockMissionPath`):
   * dos guardados a la vez no cierran un círculo entre los dos. Con el mapa
   * encendido, si la misión iba delante de algo que ahora pide, se recoloca
   * detrás (y con ella lo que la pide a ella), lo justo para que el orden
   * cumpla el camino.
   *
   * Se guarda aunque el mapa esté apagado en la clase; entonces no cierra nada
   * ni mueve el orden: eso se hace al encenderlo (ver teachersService.updateClass).
   * Una entrada `mission.updated` con el campo `prerequisites`, si cambia algo.
   * Devuelve lo que pide ahora, en el orden de la clase y con el estado de cada
   * una (como en el detalle del profesorado), y el orden que queda.
   */
  async setPrerequisites(userId: string, missionId: string, requiredIds: string[]) {
    const { classId } = await assertMissionAccess(missionId, userId, 'mission.edit')
    const wanted = [...new Set(requiredIds)]
    if (wanted.includes(missionId)) {
      throw new ValidationError('Una misión no puede pedirse a sí misma', 'MISSION_PREREQUISITE_SELF')
    }
    if (wanted.length > MISSION_PREREQUISITE_LIMIT) {
      throw new ValidationError(
        `Una misión puede pedir como mucho ${MISSION_PREREQUISITE_LIMIT} misiones`,
        'MISSION_PREREQUISITE_LIMIT'
      )
    }

    return prisma.$transaction(async tx => {
      await lockMissionPath(tx, [classId])
      const mission = await tx.mission.findUnique({
        where: { id: missionId },
        select: { id: true, classId: true, title: true },
      })
      // Si entretanto ha pasado a otra clase, el permiso comprobado ya no vale.
      if (!mission || mission.classId !== classId) throw new NotFoundError('Misión no encontrada')
      const found = await tx.mission.findMany({
        where: { id: { in: wanted }, classId },
        select: { id: true, title: true, status: true, deadline: true },
      })
      if (found.length !== wanted.length) {
        throw new ValidationError(
          'Una misión solo puede pedir misiones de su misma clase',
          'MISSION_PREREQUISITE_INVALID'
        )
      }

      const edges = await classPathEdges(tx, classId)
      const cycle = cycleWith(edges, missionId, wanted)
      if (cycle) {
        const title = found.find(m => m.id === cycle)?.title ?? ''
        throw new ConflictError(
          `«${title}» ya necesita «${mission.title}» para abrirse: pedirla cerraría un círculo`,
          'MISSION_PREREQUISITE_CYCLE'
        )
      }

      const before = edges.filter(e => e.missionId === missionId).map(e => e.requiredMissionId)
      const changed = before.length !== wanted.length || before.some(id => !wanted.includes(id))
      let moved = 0
      if (changed) {
        await tx.missionPrerequisite.deleteMany({
          where: { missionId, requiredMissionId: { notIn: wanted } },
        })
        const added = wanted.filter(id => !before.includes(id))
        if (added.length > 0) {
          await tx.missionPrerequisite.createMany({
            data: added.map(requiredMissionId => ({ missionId, requiredMissionId })),
            skipDuplicates: true,
          })
        }
        if (await missionMapOn(tx, classId)) moved = await placeAfterPrerequisites(tx, classId)
        await recordClassAction(tx, {
          classId,
          actorId: userId,
          action: 'mission.updated',
          entityType: 'mission',
          entityId: missionId,
          metadata: { title: mission.title, fields: ['prerequisites'], count: wanted.length, moved },
        })
      }

      const order = (
        await tx.mission.findMany({ where: { classId }, orderBy: MISSION_ORDER, select: { id: true } })
      ).map(m => m.id)
      const position = new Map(order.map((id, index) => [id, index]))
      return {
        prerequisites: [...found]
          .sort((a, b) => position.get(a.id)! - position.get(b.id)!)
          .map(m => ({ id: m.id, title: m.title, status: getMissionStatus(m) })),
        order,
        moved,
        message: 'Requisitos guardados',
      }
    })
  }

  /**
   * «Encadenar en orden»: cada misión abierta de la clase pide la abierta
   * anterior, en el orden de la clase, y deja de pedir lo que pidiera. Las
   * bloqueadas (borradores) se quedan fuera: no piden nada y nadie las pide, así
   * que un borrador no deja cerrado lo que va detrás. Es el camino simple, para
   * quien no quiere pensar ramas. El orden no cambia (una cadena en orden ya lo
   * cumple). Una sola entrada `mission.chained` (`count`, las encadenadas); si
   * ya estaba así, ninguna. Devuelve lo que pide cada misión.
   */
  async chainMissions(userId: string, classId: string) {
    await assertClassAccess(classId, userId, 'mission.edit')
    return prisma.$transaction(async tx => {
      await lockMissionPath(tx, [classId])
      const order = (
        await tx.mission.findMany({
          where: { classId, status: { not: 'bloqueada' } },
          orderBy: MISSION_ORDER,
          select: { id: true },
        })
      ).map(m => m.id)
      const chain = chainEdges(order)
      const edges = await classPathEdges(tx, classId)
      const key = (e: PathEdge) => `${e.missionId}>${e.requiredMissionId}`
      const same =
        edges.length === chain.length && chain.every(e => edges.some(old => key(old) === key(e)))
      if (!same) {
        await tx.missionPrerequisite.deleteMany({ where: { mission: { classId } } })
        if (chain.length > 0) await tx.missionPrerequisite.createMany({ data: chain })
        await recordClassAction(tx, {
          classId,
          actorId: userId,
          action: 'mission.chained',
          entityType: 'class',
          entityId: classId,
          metadata: { count: order.length, replaced: edges.length },
        })
      }
      return {
        prerequisites: Object.fromEntries(chain.map(e => [e.missionId, [e.requiredMissionId]])),
        message: 'Misiones encadenadas en orden',
      }
    })
  }

  /**
   * Quita todos los requisitos de la clase: el mapa vuelve a ser un camino sin
   * cierres. Una sola entrada `mission.prerequisites_cleared`; si no había
   * ninguno, nada.
   */
  async clearPrerequisites(userId: string, classId: string) {
    await assertClassAccess(classId, userId, 'mission.edit')
    return prisma.$transaction(async tx => {
      await lockMissionPath(tx, [classId])
      const { count } = await tx.missionPrerequisite.deleteMany({ where: { mission: { classId } } })
      if (count > 0) {
        await recordClassAction(tx, {
          classId,
          actorId: userId,
          action: 'mission.prerequisites_cleared',
          entityType: 'class',
          entityId: classId,
          metadata: { count },
        })
      }
      return { removed: count, message: 'Requisitos quitados' }
    })
  }

  // Teacher: Reorder enigmas
  async reorderEnigmas(userId: string, missionId: string, enigmaIds: string[]) {
    await assertMissionAccess(missionId, userId, 'mission.edit')

    // Solo se reordena lo que es de esta misión: un id de otra no cambia nada.
    const updates = enigmaIds.map((enigmaId, index) =>
      prisma.missionEnigma.updateMany({
        where: { id: enigmaId, missionId },
        data: { orderIndex: index },
      })
    )

    await prisma.$transaction(updates)

    return { message: 'Orden actualizado correctamente' }
  }

  // Teacher: Reorder documents
  async reorderDocuments(userId: string, missionId: string, documentIds: string[]) {
    await assertMissionAccess(missionId, userId, 'mission.edit')

    // Solo se reordena lo que es de esta misión: un id de otra no cambia nada.
    // Antes, sus documentos se bloquean de una vez y en orden de id, como los
    // bloquea una copia de la clase (ver `lockDocuments`): escribirlos en el
    // orden pedido, fila a fila, se cruzaría con ella y se bloquearían entre sí.
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`
        SELECT id FROM mission_documents WHERE mission_id = ${missionId} ORDER BY id FOR UPDATE`
      for (const [index, docId] of documentIds.entries()) {
        await tx.missionDocument.updateMany({
          where: { id: docId, missionId },
          data: { orderIndex: index },
        })
      }
    })

    return { message: 'Orden actualizado correctamente' }
  }

  // Teacher: Create enigma for existing mission
  async createEnigma(userId: string, missionId: string, data: {
    title: string
    description?: string
    xp?: number
    coins?: number
    mana?: number
    objectives?: string[]
    isOptional?: boolean
  }) {
    const { classId } = await assertMissionAccess(missionId, userId, 'mission.edit')
    assertEnigmaTexts(data)
    const mission = await prisma.mission.findUnique({
      where: { id: missionId },
      select: { enigmas: { select: { id: true } } },
    })
    if (!mission) throw new NotFoundError('Misión no encontrada')

    const enigma = await prisma.$transaction(async tx => {
      const created = await tx.missionEnigma.create({
        data: {
          missionId,
          title: data.title,
          description: data.description || '',
          xpReward: data.xp || ENIGMA_XP_PRESETS[0],
          coinReward: data.coins ?? 0,
          manaReward: data.mana ?? 0,
          objectives: data.objectives || [],
          isOptional: data.isOptional || false,
          orderIndex: mission.enigmas.length,
        },
      })
      await recordClassAction(tx, {
        classId,
        actorId: userId,
        action: 'enigma.created',
        entityType: 'enigma',
        entityId: created.id,
        metadata: { title: created.title, missionId, rewards: enigmaRewards(created) },
      })
      return created
    })

    return {
      message: 'Enigma creado correctamente',
      enigma: {
        id: enigma.id,
        title: enigma.title,
        description: enigma.description,
        xp: enigma.xpReward,
        coins: enigma.coinReward,
        mana: enigma.manaReward,
        objectives: enigma.objectives,
        isOptional: enigma.isOptional,
        orderIndex: enigma.orderIndex,
        status: 'disponible',
      },
    }
  }

  // Teacher: Update enigma
  async updateEnigma(userId: string, enigmaId: string, data: {
    title?: string
    description?: string
    xp?: number
    coins?: number
    mana?: number
    objectives?: string[]
    isOptional?: boolean
  }) {
    await assertEnigmaAccess(enigmaId, userId, 'mission.edit')
    assertEnigmaTexts(data)
    const enigma = await prisma.missionEnigma.findUnique({
      where: { id: enigmaId },
      include: { mission: { include: { class: true } } },
    })
    if (!enigma) throw new NotFoundError('Enigma no encontrado')

    // El XP admite cualquier valor entero ≥ 0 (input libre + atajos rápidos en la
    // UI). El schema de la ruta ya garantiza `int().min(0)`.

    const classId = enigma.mission.classId
    const classSettings = resolveClassSettings(enigma.mission.class.settings)
    const newXpReward = data.xp ?? enigma.xpReward
    const newCoinReward = data.coins ?? enigma.coinReward
    const newManaReward = data.mana ?? enigma.manaReward
    const rewardsChanged =
      newXpReward !== enigma.xpReward ||
      newCoinReward !== enigma.coinReward ||
      newManaReward !== enigma.manaReward

    // Once a student has completed this enigma the rewards have been granted (and
    // possibly spent). Raising them is fine (everyone who did it gets topped up to
    // their %), but LOWERING is blocked — clawing back currency a student may have
    // already spent would corrupt their balance. Title/description/objectives stay
    // freely editable regardless.
    if (rewardsChanged) {
      const completedCount = await prisma.studentEnigmaProgress.count({ where: { enigmaId } })
      if (
        completedCount > 0 &&
        (newXpReward < enigma.xpReward ||
          newCoinReward < enigma.coinReward ||
          newManaReward < enigma.manaReward)
      ) {
        throw new Error(
          'No puedes reducir las recompensas (XP, monedas o maná) de un enigma que alguien de la clase ya ha completado, porque podría haberlas gastado. Solo puedes mantenerlas o aumentarlas.'
        )
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      const u = await tx.missionEnigma.update({
        where: { id: enigmaId },
        data: {
          title: data.title ?? enigma.title,
          description: data.description ?? enigma.description,
          xpReward: newXpReward,
          coinReward: newCoinReward,
          manaReward: newManaReward,
          objectives: data.objectives ?? enigma.objectives,
          isOptional: data.isOptional ?? enigma.isOptional,
        },
      })

      const contentFields = ENIGMA_CONTENT_FIELDS.filter(
        field => data[field] !== undefined && !sameValue(data[field], enigma[field])
      )
      if (contentFields.length > 0) {
        await recordClassAction(tx, {
          classId,
          actorId: userId,
          action: 'enigma.updated',
          entityType: 'enigma',
          entityId: enigmaId,
          metadata: { title: u.title, missionId: enigma.missionId, fields: contentFields },
        })
      }
      // Cuántos alumnos reciben la diferencia en el reparto retroactivo de abajo.
      let affectedCount = 0

      // If the rewards changed, re-grant every student who already completed this
      // enigma the partial share of the NEW rewards (the same % they were graded),
      // adjusting their per-class wallet by the difference. Keeps XP, coins and
      // mana in sync — editing rewards after completion never leaves things dangling.
      if (rewardsChanged) {
        const clsRow = await tx.class.findUnique({ where: { id: classId }, select: { levelConfig: true } })
        const levelCfg = resolveLevelConfig(clsRow?.levelConfig)
        const progresses = await tx.studentEnigmaProgress.findMany({ where: { enigmaId } })
        for (const p of progresses) {
          // Lo que le toca con la recompensa nueva: su % de aprobación y el
          // descuento de sus pistas al aprobarlo, el mismo de entonces. Sin él,
          // subir la recompensa le devolvería lo que restaron sus pistas.
          const owed = (reward: number) => rewardAfterHints(reward, p.percentage, p.hintPenalty)
          // Rewards can only increase after completion (guarded above), so every
          // delta is ≥ 0 — we only ever top up, never claw back. The student keeps
          // whatever they already earned/spent.
          // Don't top up resources the class has disabled.
          const addXp = classSettings.xp ? Math.max(0, owed(newXpReward) - p.xpEarned) : 0
          const addCoin = classSettings.coins ? Math.max(0, owed(newCoinReward) - p.coinsEarned) : 0
          const addMana = classSettings.mana ? Math.max(0, owed(newManaReward) - p.manaEarned) : 0
          if (addXp === 0 && addCoin === 0 && addMana === 0) continue
          affectedCount += 1

          const enr = await tx.classEnrollment.update({
            where: { studentId_classId: { studentId: p.studentId, classId } },
            data: {
              xp: { increment: addXp },
              coins: { increment: addCoin },
              mana: { increment: addMana },
            },
          })
          const newLevel = getLevelFromXP(enr.xp, levelCfg)
          if (newLevel !== enr.level) {
            await tx.classEnrollment.update({
              where: { studentId_classId: { studentId: p.studentId, classId } },
              data: { level: newLevel },
            })
          }
          await tx.studentEnigmaProgress.update({
            where: { id: p.id },
            data: {
              xpEarned: p.xpEarned + addXp,
              coinsEarned: p.coinsEarned + addCoin,
              manaEarned: p.manaEarned + addMana,
            },
          })
        }

        await recordClassAction(tx, {
          classId,
          actorId: userId,
          action: 'enigma.rewards_changed',
          entityType: 'enigma',
          entityId: enigmaId,
          metadata: {
            title: u.title,
            missionId: enigma.missionId,
            before: enigmaRewards(enigma),
            after: enigmaRewards(u),
            affectedCount,
          },
        })
      }

      return u
    })

    return {
      message: 'Enigma actualizado correctamente',
      enigma: {
        id: updated.id,
        title: updated.title,
        description: updated.description,
        xp: updated.xpReward,
        coins: updated.coinReward,
        mana: updated.manaReward,
        objectives: updated.objectives,
        isOptional: updated.isOptional,
        orderIndex: updated.orderIndex,
        status: 'disponible',
      },
    }
  }

  // Teacher: Delete enigma
  async deleteEnigma(userId: string, enigmaId: string) {
    const { classId } = await assertEnigmaAccess(enigmaId, userId, 'mission.edit')
    const enigma = await prisma.missionEnigma.findUnique({
      where: { id: enigmaId },
      include: {
        mission: { select: { enigmas: { select: { id: true } } } },
        submissions: { select: { id: true } },
        progress: { select: { id: true } },
      },
    })

    if (!enigma) throw new NotFoundError('Enigma no encontrado')
    if (enigma.submissions.length > 0) throw new Error('No se puede eliminar un enigma que ya tiene entregas del alumnado')
    if (enigma.progress.length > 0) throw new Error('No se puede eliminar un enigma que alguien de la clase ya ha completado')
    if (enigma.mission.enigmas.length <= 1) {
      throw new Error('La misión debe tener al menos un enigma; no puedes eliminar el último')
    }

    await prisma.$transaction(async tx => {
      await tx.missionEnigma.delete({ where: { id: enigmaId } })
      await recordClassAction(tx, {
        classId,
        actorId: userId,
        action: 'enigma.deleted',
        entityType: 'enigma',
        entityId: enigmaId,
        metadata: { title: enigma.title, missionId: enigma.missionId },
      })
    })

    return { message: 'Enigma eliminado correctamente' }
  }

  // Teacher: Update mission rewards (assign/remove badge)
  async updateMissionRewards(userId: string, missionId: string, badgeId: string | null) {
    const { classId } = await assertMissionAccess(missionId, userId, 'mission.edit')

    // Solo se asigna una insignia que quien edita puede usar en esta clase: una
    // suelta suya, una de otra misión de la clase o una suya de otra clase donde
    // también edita (ver `assignableBadgesWhere`).
    if (badgeId) {
      const badge = await prisma.badge.findFirst({
        where: { AND: [{ id: badgeId }, assignableBadgesWhere(userId, classId)] },
        select: { id: true },
      })
      if (!badge) throw new NotFoundError('Insignia no encontrada')
    }

    // Se quita la que tuviera y se pone la nueva a la vez: o las dos cosas o ninguna.
    await prisma.$transaction(async tx => {
      // La misión, bloqueada hasta confirmar, como al crear o editar una insignia
      // con misión: dos que se le pongan a la vez van una detrás de otra y la
      // misión acaba con una sola. Si la insignia viene de otra misión, también
      // esa, en orden (ver `lockMissionsForBadge`): dos que se cruzan no se
      // bloquean entre sí.
      const from = badgeId
        ? (await tx.badge.findUnique({ where: { id: badgeId }, select: { missionId: true } }))
            ?.missionId
        : null
      await lockMissionsForBadge(tx, from ? [from, missionId] : [missionId])
      await releaseMissionBadge(tx, missionId)
      if (badgeId) await tx.badge.update({ where: { id: badgeId }, data: { missionId } })
      const mission = await tx.mission.findUnique({
        where: { id: missionId },
        select: { title: true },
      })
      await recordClassAction(tx, {
        classId,
        actorId: userId,
        action: 'mission.rewards_changed',
        entityType: 'mission',
        entityId: missionId,
        metadata: { title: mission?.title ?? '', badgeId },
      })
    })

    return { message: badgeId ? 'Insignia asignada correctamente' : 'Insignia eliminada de la misión' }
  }
}

export const missionsService = new MissionsService()
