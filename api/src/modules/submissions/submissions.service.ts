import { prisma } from '../../config/database.js'
import { existsSync, mkdirSync } from 'fs'
import { deleteUpload, saveUpload, uploadExtension } from '../storage/storage.service.js'
import { Prisma } from '../../generated/prisma/client.js'
import { join } from 'path'
import { randomUUID } from 'crypto'
import { getMissionCompletionRewards, validateCustomEnigmaXp } from '../../utils/xp-calculator.js'
import { hintPenaltyFrom, rewardAfterHints } from '../../utils/mission-hints.js'
import { applyXpDelta } from '../../utils/enrollment-xp.js'
import { resolveClassSettings } from '../../utils/class-settings.js'
import { notify, notifyMany } from '../notifications/notifications.service.js'
import {
  assertClassAccess,
  assertEnigmaAccess,
  assertSubmissionAccess,
  classTeacherRecipients,
  getStudentEnrollment,
  recordClassAction,
  type ClassUser,
} from '../../utils/class-access.js'
import { ConflictError, NotFoundError, ValidationError } from '../../utils/errors.js'
import { awaitingReview } from '../../utils/pending-review.js'
import { assertMissionOpenOnPath } from '../../utils/mission-path.js'
import { MISSION_BADGE_ORDER } from '../../utils/badge-access.js'

const UPLOADS_DIR = join(process.cwd(), 'uploads', 'submissions')

// Ensure uploads directory exists
if (!existsSync(UPLOADS_DIR)) {
  mkdirSync(UPLOADS_DIR, { recursive: true })
}

/**
 * Una entrega tal y como sale al cliente: sin la URL del fichero, que solo se
 * entrega por `/files/submissions/:id` tras comprobar el acceso. `hasFile` dice
 * si hay algo que descargar.
 */
function withoutFileUrl<T extends { fileUrl: string | null }>(submission: T) {
  const { fileUrl, ...rest } = submission
  return { ...rest, hasFile: !!fileUrl }
}

/**
 * Dónde revisa el profesor una entrega: la misión, con la ventana de entregas
 * del enigma abierta (`?entregas=<enigmaId>`).
 */
export const submissionReviewUrl = (classId: string, missionId: string, enigmaId: string) =>
  `/profesor/clases/${classId}/misiones/${missionId}?entregas=${enigmaId}`

/** Ya hay una entrega de ese enigma esperando revisión: 409 `SUBMISSION_PENDING`. */
const pendingSubmissionConflict = () =>
  new ConflictError('Ya tienes una entrega pendiente de revisión', 'SUBMISSION_PENDING')

export class SubmissionsService {
  /**
   * Submit an enigma (student uploads a file)
   */
  async submitEnigma(
    user: ClassUser,
    enigmaId: string,
    file?: { buffer: Buffer; filename: string; mimetype: string }
  ) {
    const studentId = user.id
    // Verify enigma exists and get mission info
    const enigma = await prisma.missionEnigma.findUnique({
      where: { id: enigmaId },
      include: { mission: { include: { class: true } } },
    })

    // Sin matrícula válida en la clase, el enigma no existe para quien entrega.
    const ref = enigma && (await getStudentEnrollment(enigma.mission.classId, user))
    if (!enigma || !ref) throw new NotFoundError('Enigma no encontrado')
    if (enigma.mission.class.archived) throw new Error('La clase está archivada y no admite nuevas entregas')
    if (enigma.mission.status === 'bloqueada') throw new Error('La misión está bloqueada y no admite entregas')
    if (enigma.mission.deadline && new Date(enigma.mission.deadline) < new Date()) {
      throw new Error('La misión ha expirado y ya no admite entregas')
    }
    // Cerrada por el camino del mapa (le falta completar otra antes): 409. Al
    // profesorado que entrega en la vista previa no se le cierra nada.
    await assertMissionOpenOnPath(
      {
        id: enigma.mission.id,
        classId: enigma.mission.classId,
        settings: enigma.mission.class.settings,
      },
      user
    )

    const enrollment = await prisma.classEnrollment.findUniqueOrThrow({
      where: { id: ref.id },
      // El nombre real es el recurso si el alumno no se ha puesto alias en la clase:
      // el aviso al profesor tiene que decir quién ha entregado.
      include: { student: { select: { name: true } } },
    })

    // Un enigma ya aprobado no se vuelve a entregar: esa entrega no se podría
    // aprobar (daría la recompensa dos veces) y se quedaría para siempre
    // pendiente de revisar.
    const approved = await prisma.studentEnigmaProgress.findUnique({
      where: { studentId_enigmaId: { studentId, enigmaId } },
      select: { id: true },
    })
    if (approved) {
      throw new ConflictError('Ya tienes este enigma aprobado', 'ENIGMA_ALREADY_APPROVED')
    }

    // Check if already submitted and pending
    const existingSubmission = await prisma.enigmaSubmission.findFirst({
      where: { studentId, enigmaId, status: 'pendiente' },
    })

    if (existingSubmission) throw pendingSubmissionConflict()

    // Save file if provided
    let fileUrl: string | null = null
    let fileName: string | null = null
    let fileSize: number | null = null

    if (file) {
      const uniqueName = `${randomUUID()}.${uploadExtension(file.filename)}`

      fileUrl = await saveUpload(`submissions/${uniqueName}`, file.buffer, file.mimetype)
      fileName = file.filename
      fileSize = file.buffer.length
    }

    // Create submission. Dos entregas a la vez del mismo enigma (un doble clic)
    // pasan las dos la comprobación de arriba: el índice único de pendientes
    // (estudiante, enigma) deja solo una, y la otra responde como si ya la hubiera.
    let submission
    try {
      submission = await prisma.enigmaSubmission.create({
        data: {
          studentId,
          enigmaId,
          fileUrl,
          fileName,
          fileSize,
          status: 'pendiente',
        },
        include: {
          enigma: { include: { mission: true } },
        },
      })
    } catch (error) {
      // El fichero ya subido no se queda huérfano.
      await deleteUpload(fileUrl)
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw pendingSubmissionConflict()
      }
      throw error
    }

    // Get class name for activity
    const classInfo = await prisma.class.findUnique({
      where: { id: enigma.mission.classId },
      select: { name: true },
    })

    // Create activity with class-specific profile
    await prisma.activity.create({
      data: {
        userId: studentId,
        type: 'enigma_submitted',
        description: `Has enviado "${enigma.title}" a revisión`,
        // Class-specific student profile
        avatar: enrollment.avatarUrl,
        username: enrollment.nickname || 'Estudiante',
        classId: enigma.mission.classId,
        className: classInfo?.name,
        // Activity-specific fields
        enigmaTitle: enigma.title,
        metadata: {
          enigmaId,
          missionId: enigma.missionId,
          submissionId: submission.id,
        },
      },
    })

    // Aviso al profesorado que puede revisarla (edición o más), uno por persona.
    // Va sin correo a propósito: una clase de treinta alumnos entregando la misma
    // misión llenaría el buzón, y el profesor las ve agrupadas en la aplicación.
    // No bloquea la respuesta: la entrega ya está guardada.
    this.notifyReviewers({
      classId: enigma.mission.classId,
      studentId,
      params: {
        student: enrollment.nickname || enrollment.student.name,
        enigma: enigma.title,
        class: enigma.mission.class.name,
      },
      // Lleva directo a lo que hay que revisar: la misión con la ventana de
      // entregas de ese enigma abierta.
      actionUrl: submissionReviewUrl(enigma.mission.classId, enigma.missionId, enigmaId),
      metadata: {
        submissionId: submission.id,
        enigmaId,
        missionId: enigma.missionId,
        classId: enigma.mission.classId,
      },
    }).catch(error => {
      console.error('[submissions] no se pudo avisar al profesorado de la entrega:', error)
    })

    return {
      submission: {
        id: submission.id,
        enigmaId: submission.enigmaId,
        enigmaTitle: submission.enigma.title,
        missionTitle: submission.enigma.mission.title,
        status: submission.status,
        fileName: submission.fileName,
        submittedAt: submission.submittedAt,
      },
      message: 'Entrega enviada correctamente. Tu docente la revisará.',
    }
  }

  /**
   * Avisa de una entrega nueva a quien la puede revisar. Quien la ha hecho no se
   * avisa a sí mismo aunque imparta la clase (entregas desde la vista previa).
   * Sin clave antiduplicados: cada entrega avisa una sola vez, al crearse.
   */
  private async notifyReviewers(input: {
    classId: string
    studentId: string
    params: Record<string, string>
    actionUrl: string
    metadata: { submissionId: string } & Record<string, string>
  }) {
    const recipients = await classTeacherRecipients(input.classId, 'edit')
    await notifyMany(
      recipients
        .filter(userId => userId !== input.studentId)
        .map(userId => ({
          userId,
          type: 'submission_received' as const,
          copy: 'submission_received' as const,
          params: input.params,
          actionUrl: input.actionUrl,
          metadata: input.metadata,
        }))
    )
  }

  /**
   * Get student's submissions for an enigma
   */
  async getEnigmaSubmissions(studentId: string, enigmaId: string) {
    const submissions = await prisma.enigmaSubmission.findMany({
      where: { studentId, enigmaId },
      orderBy: { submittedAt: 'desc' },
      select: {
        id: true,
        enigmaId: true,
        studentId: true,
        fileName: true,
        fileSize: true,
        fileUrl: true,
        status: true,
        xpAwarded: true,
        submittedAt: true,
        reviewedAt: true,
      },
    })

    return { submissions: submissions.map(withoutFileUrl) }
  }

  /**
   * Get all student's pending submissions
   */
  async getMySubmissions(studentId: string, status?: string) {
    // Las de clases en la papelera no salen: la clase ya no aparece al alumnado.
    const where: any = { studentId, enigma: { mission: { class: { deletedAt: null } } } }
    if (status) where.status = status

    const submissions = await prisma.enigmaSubmission.findMany({
      where,
      include: {
        enigma: { include: { mission: { include: { class: true } } } },
      },
      orderBy: { submittedAt: 'desc' },
    })

    return {
      submissions: submissions.map((s) => ({
        id: s.id,
        enigmaId: s.enigmaId,
        enigmaTitle: s.enigma.title,
        missionTitle: s.enigma.mission.title,
        className: s.enigma.mission.class.name,
        status: s.status,
        fileName: s.fileName,
        hasFile: !!s.fileUrl,
        xpAwarded: s.xpAwarded,
        submittedAt: s.submittedAt,
        reviewedAt: s.reviewedAt,
      })),
      total: submissions.length,
    }
  }

  /**
   * Teacher: Get submissions for a specific enigma
   */
  async getEnigmaSubmissionsForTeacher(userId: string, enigmaId: string, status?: string) {
    await assertEnigmaAccess(enigmaId, userId, 'submission.view')
    const enigma = await prisma.missionEnigma.findUnique({
      where: { id: enigmaId },
      include: { mission: { include: { teamSet: { select: { id: true, title: true } } } } },
    })

    if (!enigma) throw new NotFoundError('Enigma no encontrado')
    // Misión por equipos: cada entrega lleva el equipo de quien la hizo.
    const teamSetId = enigma.mission.teamSetId

    const where: any = { enigmaId }
    if (status) where.status = status

    const allSubmissions = await prisma.enigmaSubmission.findMany({
      where,
      include: {
        student: {
          select: {
            id: true,
            name: true,
            enrollments: {
              where: { classId: enigma.mission.classId },
              select: {
                nickname: true,
                avatarUrl: true,
                teamMemberships: {
                  where: { setId: teamSetId ?? '' },
                  select: { team: { select: { id: true, title: true, color: true, emblem: true } } },
                },
              },
            },
          },
        },
      },
      orderBy: { submittedAt: 'desc' },
    })
    // Las pendientes de quien ya tiene el enigma aprobado no se pueden revisar:
    // no salen en la ventana ni cuentan como pendientes (ver utils/pending-review.ts).
    const reviewable = new Set(
      (await awaitingReview(allSubmissions.filter(s => s.status === 'pendiente'))).map(s => s.id)
    )
    const submissions = allSubmissions.filter(s => s.status !== 'pendiente' || reviewable.has(s.id))

    // Lo que restan las pistas de % de cada estudiante en esta misión: la
    // ventana enseña «Recibirá» con el descuento, igual que se pagará.
    const percentUses = await prisma.missionHintUse.findMany({
      where: {
        missionId: enigma.missionId,
        studentId: { in: [...new Set(submissions.map(s => s.studentId))] },
        costType: 'percent',
      },
      select: { studentId: true, costType: true, cost: true },
    })
    const hintPenaltyOf = (studentId: string) =>
      hintPenaltyFrom(percentUses.filter(use => use.studentId === studentId))

    return {
      enigma: {
        id: enigma.id,
        title: enigma.title,
        description: enigma.description,
        xpReward: enigma.xpReward,
        missionTitle: enigma.mission.title,
        missionId: enigma.missionId,
        teamSet: enigma.mission.teamSet,
      },
      submissions: submissions.map((s) => {
        const enrollment = s.student.enrollments[0]
        return {
          id: s.id,
          student: {
            id: s.student.id,
            name: enrollment?.nickname || s.student.name,
            avatar: enrollment?.avatarUrl || null,
          },
          team: enrollment?.teamMemberships[0]?.team ?? null,
          // % que restan sus pistas en lo que le queda por cobrar (0 sin pistas de %).
          hintPenalty: hintPenaltyOf(s.studentId),
          status: s.status,
          fileName: s.fileName,
          hasFile: !!s.fileUrl,
          fileSize: s.fileSize,
          xpAwarded: s.xpAwarded,
          submittedAt: s.submittedAt,
          reviewedAt: s.reviewedAt,
        }
      }),
      total: submissions.length,
      pending: submissions.filter((s) => s.status === 'pendiente').length,
    }
  }

  /**
   * Teacher: Get pending submissions for a class
   */
  async getClassSubmissions(userId: string, classId: string, status?: string) {
    await assertClassAccess(classId, userId, 'submission.view')

    const where: any = {
      enigma: { mission: { classId } },
    }
    if (status) where.status = status

    const submissions = await prisma.enigmaSubmission.findMany({
      where,
      include: {
        student: { select: { id: true, name: true } },
        enigma: { include: { mission: true } },
      },
      orderBy: { submittedAt: 'desc' },
    })

    return {
      submissions: submissions.map((s) => ({
        id: s.id,
        student: { id: s.student.id, name: s.student.name },
        enigmaId: s.enigmaId,
        enigmaTitle: s.enigma.title,
        missionTitle: s.enigma.mission.title,
        status: s.status,
        fileName: s.fileName,
        hasFile: !!s.fileUrl,
        submittedAt: s.submittedAt,
      })),
      total: submissions.length,
    }
  }

  /**
   * Teacher: Approve submission and award XP.
   * Runs inside a single transaction so that XP, level, progress and activity
   * updates are all-or-nothing. Also prevents double-awarding the mission bonus
   * under concurrent approvals by requiring `completedAt: null` in the atomic
   * `updateMany` that marks the mission as complete.
   */
  /**
   * Misiones por equipos: aprueba con el mismo porcentaje la entrega pendiente
   * de cada integrante del equipo de quien hizo esta, en ese enigma. Es
   * `approveSubmission` una vez por entrega, sin tocar el circuito: cada una
   * comprueba su acceso, da sus recompensas y avisa como siempre. Quien ya
   * tiene ese enigma aprobado se salta y se cuenta aparte; si una aprobación
   * falla, las anteriores se quedan hechas (cada una es completa por sí sola).
   */
  async approveTeamSubmissions(userId: string, submissionId: string, percentage: number) {
    await assertSubmissionAccess(submissionId, userId, 'submission.approve')
    const submission = await prisma.enigmaSubmission.findUnique({
      where: { id: submissionId },
      select: {
        enigmaId: true,
        studentId: true,
        enigma: { select: { mission: { select: { classId: true, teamSetId: true } } } },
      },
    })
    if (!submission) throw new NotFoundError('Entrega no encontrada')
    const { classId, teamSetId } = submission.enigma.mission
    if (!teamSetId) throw new ValidationError('Esta misión no se hace por equipos')

    const membership = await prisma.teamMember.findFirst({
      where: { setId: teamSetId, enrollment: { classId, studentId: submission.studentId } },
      select: { team: { select: { id: true, title: true, members: { select: { enrollment: { select: { studentId: true } } } } } } },
    })
    if (!membership) throw new ValidationError('Quien hizo esta entrega no está en ningún equipo')
    const studentIds = membership.team.members.map(m => m.enrollment.studentId)

    // La pendiente más reciente de cada integrante; la de quien se eligió, siempre.
    const pending = await prisma.enigmaSubmission.findMany({
      where: { enigmaId: submission.enigmaId, studentId: { in: studentIds }, status: 'pendiente' },
      orderBy: { submittedAt: 'desc' },
      select: { id: true, studentId: true },
    })
    const latest = new Map<string, string>()
    for (const p of pending) if (!latest.has(p.studentId)) latest.set(p.studentId, p.id)
    const done = await prisma.studentEnigmaProgress.findMany({
      where: { enigmaId: submission.enigmaId, studentId: { in: [...latest.keys()] } },
      select: { studentId: true },
    })
    const alreadyApproved = new Set(done.map(d => d.studentId))

    // Con el descuento de pistas con el que se ha aprobado a cada cual: la
    // ventana lo compara con el que enseñaba y avisa si ha cambiado.
    const approved: { submissionId: string; studentId: string; hintPenalty: number }[] = []
    for (const [studentId, id] of latest) {
      if (alreadyApproved.has(studentId)) continue
      const { hintPenalty } = await this.approveSubmission(userId, id, { percentage })
      approved.push({ submissionId: id, studentId, hintPenalty })
    }
    const skipped = alreadyApproved.size
    return {
      team: { id: membership.team.id, title: membership.team.title },
      approved,
      skipped,
      withoutSubmission: studentIds.length - latest.size,
    }
  }

  async approveSubmission(
    userId: string,
    submissionId: string,
    opts: { xpAwarded?: number; percentage?: number } = {}
  ) {
    const access = await assertSubmissionAccess(submissionId, userId, 'submission.approve')
    const submission = await prisma.enigmaSubmission.findUnique({
      where: { id: submissionId },
      include: {
        enigma: { include: { mission: true } },
        student: true,
      },
    })

    if (!submission) throw new NotFoundError('Entrega no encontrada')

    if (submission.status !== 'pendiente') {
      throw new Error('Esta entrega ya fue revisada')
    }

    // Guard against double-crediting: if this enigma was already approved for the
    // student (a progress record exists from an earlier submission), refuse —
    // re-approving a fresh submission would grant the rewards a second time.
    const alreadyApproved = await prisma.studentEnigmaProgress.findUnique({
      where: { studentId_enigmaId: { studentId: submission.studentId, enigmaId: submission.enigmaId } },
    })
    if (alreadyApproved) {
      throw new Error('Este enigma ya se aprobó para esta cuenta de estudiante')
    }

    const { xpReward, coinReward, manaReward } = submission.enigma

    // The teacher marks the % of the task completed; that single percentage
    // scales every reward (XP, coins and mana) independently. We resolve the
    // percentage server-side so we never trust client-sent reward amounts.
    let pct: number
    if (opts.percentage !== undefined && opts.percentage !== null) {
      pct = opts.percentage
    } else if (opts.xpAwarded !== undefined && opts.xpAwarded !== null && xpReward > 0) {
      // Backward compat: derive the percentage from a legacy absolute XP value.
      pct = (opts.xpAwarded / xpReward) * 100
    } else {
      pct = 100
    }
    if (!Number.isFinite(pct)) pct = 100
    pct = Math.min(100, Math.max(0, pct))

    const studentId = submission.studentId
    const classId = submission.enigma.mission.classId
    const missionId = submission.enigma.missionId

    // Pre-fetch class info (read-only) before the write transaction so we don't
    // hold locks while talking to unrelated tables. En el feed del alumno figura
    // quien revisa la entrega, que no tiene por qué ser el propietario de la clase.
    const [classInfo, reviewer] = await Promise.all([
      prisma.class.findUnique({
        where: { id: classId },
        select: { name: true, settings: true },
      }),
      prisma.user.findUnique({ where: { id: userId }, select: { name: true } }),
    ])

    // Respect the class settings: don't award resources the class has disabled
    // (keeps balances consistent with what's shown).
    const classSettings = resolveClassSettings(classInfo?.settings)

    const result = await prisma.$transaction(async (tx) => {
      // La matrícula del estudiante, bloqueada hasta confirmar: usar una pista o
      // comprar en la tienda esperan, y lo que ya hayan hecho se ve aquí. Así un
      // uso de pista a la vez que esta aprobación cuenta entero o no cuenta.
      await tx.$queryRaw`SELECT id FROM class_enrollments WHERE student_id = ${studentId} AND class_id = ${classId} FOR UPDATE`

      // Re-check status inside the tx to close the race window between
      // the pre-check above and this write.
      const locked = await tx.enigmaSubmission.findUnique({
        where: { id: submissionId },
        select: { status: true },
      })
      if (!locked || locked.status !== 'pendiente') {
        throw new Error('Esta entrega ya fue revisada')
      }

      // Lo que restan las pistas de % que ha usado en esta misión (suma, tope
      // 100): se multiplica con el % de aprobación y solo toca lo que aún no ha
      // cobrado. Se guarda en el progreso del enigma para que subir después su
      // recompensa no devuelva el descuento.
      const hintPenalty = hintPenaltyFrom(
        await tx.missionHintUse.findMany({
          where: { missionId, studentId },
          select: { costType: true, cost: true },
        })
      )

      // Validate + resolve XP to award (integer, 0..xpReward).
      const xpToAward = classSettings.xp
        ? validateCustomEnigmaXp(rewardAfterHints(xpReward, pct, hintPenalty), xpReward)
        : 0
      const coinsToAward = classSettings.coins
        ? rewardAfterHints(coinReward ?? 0, pct, hintPenalty)
        : 0
      const manaToAward = classSettings.mana
        ? rewardAfterHints(manaReward ?? 0, pct, hintPenalty)
        : 0

      // Mark the submission as approved.
      const updated = await tx.enigmaSubmission.update({
        where: { id: submissionId },
        data: {
          status: 'aprobada',
          xpAwarded: xpToAward,
          reviewedAt: new Date(),
          reviewedById: userId,
        },
      })

      // Record enigma progress (idempotent via unique constraint). We store the
      // completion %, plus the XP/coins/mana actually earned, so each enigma's
      // contribution is auditable and can be recomputed if the teacher later
      // edits the enigma's rewards.
      const roundedPct = Math.round(pct)
      await tx.studentEnigmaProgress.upsert({
        where: { studentId_enigmaId: { studentId, enigmaId: submission.enigmaId } },
        update: {
          xpEarned: xpToAward,
          coinsEarned: coinsToAward,
          manaEarned: manaToAward,
          percentage: roundedPct,
          hintPenalty,
        },
        create: {
          studentId,
          enigmaId: submission.enigmaId,
          xpEarned: xpToAward,
          coinsEarned: coinsToAward,
          manaEarned: manaToAward,
          percentage: roundedPct,
          hintPenalty,
        },
      })

      // Recompute mission progress. El % cuenta todos los enigmas; completar la
      // misión, solo los obligatorios (la regla de `enigmasComplete`, utils/mission-path.ts): un opcional sin
      // hacer no la deja abierta para siempre, ni encierra a nadie en el mapa.
      // Lo ya aprobado antes de esta regla no se recalcula: se completa con la
      // próxima aprobación (y el mapa ya lo cuenta como hecho).
      const [missionEnigmasCompleted, totalEnigmas, requiredPending] = await Promise.all([
        tx.studentEnigmaProgress.count({
          where: { studentId, enigma: { missionId } },
        }),
        tx.missionEnigma.count({ where: { missionId } }),
        tx.missionEnigma.count({
          where: { missionId, isOptional: false, progress: { none: { studentId } } },
        }),
      ])

      if (totalEnigmas === 0) {
        throw new Error('La misión no tiene enigmas configurados')
      }

      // Con todos opcionales, basta con este (ya aprobado): `requiredPending` es 0.
      const isComplete = requiredPending === 0 && missionEnigmasCompleted > 0
      const progressPct = Math.round((missionEnigmasCompleted / totalEnigmas) * 100)

      // Upsert progress but DO NOT set completedAt here — we use a conditional
      // updateMany below so that only one concurrent transaction can flip it.
      await tx.studentMissionProgress.upsert({
        where: { studentId_missionId: { studentId, missionId } },
        update: {
          enigmasCompleted: missionEnigmasCompleted,
          progress: progressPct,
        },
        create: {
          studentId,
          missionId,
          enigmasCompleted: missionEnigmasCompleted,
          progress: progressPct,
        },
      })

      let justCompleted = false
      if (isComplete) {
        const flipped = await tx.studentMissionProgress.updateMany({
          where: { studentId, missionId, completedAt: null },
          data: { completedAt: new Date() },
        })
        justCompleted = flipped.count > 0
      }

      // Award enigma rewards (always). Coins and mana scale with the same
      // percentage as XP but are credited independently (the teacher configures
      // them separately on the enigma).
      const enigmaXpResult = await applyXpDelta({
        studentId,
        classId,
        delta: xpToAward,
        coinsDelta: coinsToAward,
        manaDelta: manaToAward,
        tx,
      })

      // Fresh enrollment after the enigma XP change — needed for activity metadata.
      const enrollmentAfter = await tx.classEnrollment.findUniqueOrThrow({
        where: { studentId_classId: { studentId, classId } },
      })

      await tx.activity.create({
        data: {
          userId: studentId,
          type: 'enigma_completed',
          description: `Tu entrega de "${submission.enigma.title}" fue aprobada`,
          avatar: enrollmentAfter.avatarUrl,
          username: enrollmentAfter.nickname || 'Estudiante',
          classId,
          className: classInfo?.name,
          teacherName: reviewer?.name,
          actorId: userId,
          actorName: reviewer?.name,
          enigmaTitle: submission.enigma.title,
          enigmaXp: xpToAward,
          metadata: {
            enigmaId: submission.enigmaId,
            missionId,
          },
        },
      })

      // Mission completion bonus: only fire on the transaction that flipped completedAt.
      if (justCompleted) {
        // Su insignia; si tuviera más de una (de antes), siempre la misma: la más antigua.
        const mission = await tx.mission.findUnique({
          where: { id: missionId },
          include: { badges: { orderBy: MISSION_BADGE_ORDER, take: 1 } },
        })

        if (mission?.badges[0]) {
          await tx.studentBadge.create({
            data: { studentId, badgeId: mission.badges[0].id },
          }).catch(() => {}) // Unique constraint catches repeats.
        }

        // El bonus de rareza también es «lo que la misión aún tiene que pagar»:
        // lleva el descuento de las pistas (no el % de aprobación, como siempre).
        const bonusXp = rewardAfterHints(
          getMissionCompletionRewards(submission.enigma.mission.rarity).xp,
          100,
          hintPenalty
        )

        // Skip the completion XP bonus if XP is disabled for the class.
        if (classSettings.xp) {
          await applyXpDelta({
            studentId,
            classId,
            delta: bonusXp,
            tx,
          })
        }

        await tx.activity.create({
          data: {
            userId: studentId,
            type: 'mission_completed',
            description: `Has completado la misión "${submission.enigma.mission.title}"`,
            avatar: enrollmentAfter.avatarUrl,
            username: enrollmentAfter.nickname || 'Estudiante',
            classId,
            className: classInfo?.name,
            missionTitle: submission.enigma.mission.title,
            missionXp: bonusXp,
            metadata: { missionId },
          },
        })
      }

      await recordClassAction(tx, {
        classId,
        actorId: userId,
        action: 'submission.approved',
        entityType: 'submission',
        entityId: submissionId,
        targetUserId: studentId,
        metadata: {
          title: submission.enigma.title,
          enigmaId: submission.enigmaId,
          missionId,
          percentage: roundedPct,
          xpAwarded: xpToAward,
          coinsAwarded: coinsToAward,
          manaAwarded: manaToAward,
          // El % que restaban sus pistas: «con un 80 %» no cuenta todo si no.
          hintPenalty,
        },
      })

      return {
        updated,
        enigmaXpResult,
        xpToAward,
        coinsToAward,
        manaToAward,
        hintPenalty,
      }
    })

    const { updated, xpToAward, coinsToAward, manaToAward, hintPenalty } = result

    // La entrega ya está revisada: su aviso deja de estar pendiente para todo el
    // profesorado que lo recibió. Se busca solo entre los avisos del profesorado
    // de la clase. Si falla, la aprobación sigue valiendo.
    classTeacherRecipients(access.classId, 'read')
      .then(teachers =>
        prisma.notification.updateMany({
          where: {
            userId: { in: teachers },
            type: 'submission_received',
            isRead: false,
            metadata: { path: ['submissionId'], equals: submissionId },
          },
          data: { isRead: true },
        })
      )
      .catch(error => {
        console.error('[submissions] no se pudo marcar como leído el aviso de la entrega:', error)
      })

    // Confirmación al alumno. Esta sí sale también por correo:
    // es un aviso por entrega revisada, no una avalancha, y es justo lo que el
    // alumno está esperando.
    notify({
      userId: studentId,
      type: 'submission_reviewed',
      copy: 'submission_reviewed',
      params: { enigma: submission.enigma.title, percentage: Math.round(pct) },
      actionUrl: `/alumno/misiones/${missionId}`,
      metadata: {
        submissionId,
        enigmaId: submission.enigmaId,
        missionId,
        classId,
        percentage: Math.round(pct),
      },
      alsoByEmail: true,
      emailAction: 'view_mission',
    }).catch(error => {
      console.error('[submissions] no se pudo avisar al alumno de la revisión:', error)
    })

    return {
      submission: updated,
      xpAwarded: xpToAward,
      coinsAwarded: coinsToAward,
      manaAwarded: manaToAward,
      percentage: Math.round(pct),
      hintPenalty,
      message: 'Entrega aprobada',
    }
  }
}

export const submissionsService = new SubmissionsService()
