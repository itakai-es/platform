import type { Prisma } from '../generated/prisma/client.js'
import { CLASS_ACTION_LEVEL, accessibleClassesWhere } from './class-access.js'

/**
 * Insignias que un profesor puede usar, cambiar y borrar. Las sueltas son
 * personales: solo las de quien las creó. Una vinculada a una misión es
 * contenido de su clase: la usa quien puede editar esa misión, también su
 * autor, que la pierde si deja de poder editarla. Las del sistema (sin autor)
 * no entran: se ven, pero no se tocan.
 */
export function manageableBadgesWhere(userId: string): Prisma.BadgeWhereInput {
  return {
    OR: [
      { teacherId: userId, missionId: null },
      {
        teacherId: { not: null },
        mission: { class: accessibleClassesWhere(userId, CLASS_ACTION_LEVEL['mission.edit']) },
      },
    ],
  }
}

/**
 * Insignias que se pueden vincular a una misión de la clase `classId`. Además de
 * poder usarlas, tienen que ser sueltas o ser ya de esa clase: vincularla a otra
 * misión la quita de la suya, y una insignia no se saca de su clase. Su autor sí
 * puede llevarse la suya a otra clase donde también edita.
 */
export function assignableBadgesWhere(userId: string, classId: string): Prisma.BadgeWhereInput {
  return {
    AND: [
      manageableBadgesWhere(userId),
      { OR: [{ missionId: null }, { mission: { classId } }, { teacherId: userId }] },
    ],
  }
}

/**
 * La insignia de una misión, si tuviera más de una (de antes de que crear o
 * vincular una soltara la anterior): la más antigua. Es la que se da al
 * completarla, la que enseña su detalle y la que se lleva una copia.
 */
export const MISSION_BADGE_ORDER = [
  { createdAt: 'asc' },
  { id: 'asc' },
] satisfies Prisma.BadgeOrderByWithRelationInput[]

/**
 * Bloquea las misiones `missionIds` hasta que se confirme la transacción, en
 * orden de id: quien pone o mueve una insignia a la vez (crearla, vincularla o
 * cambiar las recompensas de la misión) espera a la otra, y dos que se cruzan
 * entre las mismas misiones no se bloquean entre sí.
 */
export async function lockMissionsForBadge(tx: Prisma.TransactionClient, missionIds: string[]) {
  const ids = [...new Set(missionIds)].sort()
  if (ids.length === 0) return
  await tx.$queryRaw`SELECT id FROM missions WHERE id = ANY(${ids}::text[]) ORDER BY id FOR NO KEY UPDATE`
}

/**
 * Suelta la insignia que tuviera la misión `missionId` (menos `keep`), en la
 * transacción en la que se le pone otra: una misión da una sola insignia. La
 * misión tiene que estar ya bloqueada (ver `lockMissionsForBadge`).
 */
export async function releaseMissionBadge(
  tx: Prisma.TransactionClient,
  missionId: string,
  keep?: string
) {
  await tx.badge.updateMany({
    where: { missionId, ...(keep ? { id: { not: keep } } : {}) },
    data: { missionId: null },
  })
}
