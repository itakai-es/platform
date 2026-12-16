import { prisma } from '../../config/database.js'
import type { Prisma } from '../../generated/prisma/client.js'
import {
  CLASS_ACTION_LEVEL,
  assertClassAccess,
  getClassAccess,
  hasClassLevel,
  type ClassAccess,
  type ClassAction,
} from '../../utils/class-access.js'
import { NotFoundError } from '../../utils/errors.js'

/**
 * Quién puede exportar una clase y bajar sus copias (decisiones 6 y 11 del
 * bloque 7): quien tiene `class.export` en ella, que es lectura, como duplicar,
 * porque el archivo lleva el mismo diseño y nada del alumnado. Una clase
 * archivada se exporta igual: es el caso de fin de curso.
 *
 * Con la clase en la papelera, solo quien tiene la propiedad, que es quien la
 * ve en la papelera («Descargar copia»). Las copias pedidas antes de enviarla
 * caducaron al enviarla (`expireClassExportsInTx`); las que pide desde la
 * papelera, no.
 */

type Db = Prisma.TransactionClient

/** La acción con la que se mira el acceso a la clase de una exportación. */
export const EXPORT_ACTION: ClassAction = 'class.export'

const NOT_FOUND = 'Clase no encontrada'

/** ¿Llega este acceso para exportar una clase con este estado de papelera? */
function accessAllows(access: ClassAccess | null, deletedAt: Date | null): access is ClassAccess {
  if (!access || !hasClassLevel(access, CLASS_ACTION_LEVEL[EXPORT_ACTION])) return false
  return deletedAt === null || access.isOwner
}

/**
 * Exige poder exportar la clase, para las rutas: 404 sin acceso (o con la clase
 * en la papelera sin ser su propietario, como si no existiera) y 403 con un
 * nivel que no llega, como el resto de rutas de una clase.
 */
export async function assertCanExportClass(classId: string, userId: string, db: Db = prisma) {
  const access = await assertClassAccess(classId, userId, EXPORT_ACTION, db)
  const cls = await db.class.findUnique({ where: { id: classId }, select: { deletedAt: true } })
  if (!cls || !accessAllows(access, cls.deletedAt)) throw new NotFoundError(NOT_FOUND)
  return { access, deletedAt: cls.deletedAt }
}

export interface ExportableClass {
  name: string
  deletedAt: Date | null
  access: ClassAccess
}

/**
 * La clase, si `userId` puede exportarla ahora; si no, null. Sin lanzar: para
 * comprobarlo otra vez al hacer la copia y al bajarla.
 */
export async function exportableClass(
  classId: string,
  userId: string,
  db: Db = prisma
): Promise<ExportableClass | null> {
  const access = await getClassAccess(classId, userId, db)
  if (!access) return null
  const cls = await db.class.findUnique({
    where: { id: classId },
    select: { name: true, deletedAt: true },
  })
  if (!cls || !accessAllows(access, cls.deletedAt)) return null
  return { name: cls.name, deletedAt: cls.deletedAt, access }
}
