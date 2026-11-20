import { randomUUID } from 'crypto'
import type { Prisma } from '../../generated/prisma/client.js'
import type { MissionStatus } from '../../generated/prisma/enums.js'
import {
  BADGE_FIELDS,
  DOCUMENT_FIELDS,
  ENIGMA_FIELDS,
  HINT_FIELDS,
  MISSION_FIELDS,
  pickFields,
  resolveFile,
  type SnapshotFileTable,
} from '../portability/fields.js'
// Solo el tipo: snapshot.ts usa esta copia, y esta copia no puede cargarlo a él.
import type { SnapshotMission } from '../portability/snapshot.js'

/**
 * Copia de una misión dentro de otra clase: la usan duplicar una clase (todas
 * sus misiones), importar una plantilla e importar una misión suelta de otra
 * clase, y la usará importar una clase desde un archivo. La copia es
 * independiente del origen: fila nueva de misión, de cada enigma, de cada pista
 * y de cada documento, y nunca arrastra progreso de alumnos, entregas ni usos
 * de pistas.
 *
 * Copia una misión de una instantánea (`SnapshotMission`, ver
 * portability/snapshot.ts), no filas de la base: le vale igual una leída de la
 * base que una que llega de un archivo. Sus ficheros llegan como referencias, y
 * la dirección que se guarda la dice `files`. Al copiar dentro de la
 * instalación es la misma del origen: los documentos copiados apuntan al mismo
 * fichero (borrar un documento solo borra el fichero cuando ninguna otra fila
 * lo usa, ver `deleteMissionDocument`), y abrirlo lo decide la misión de la
 * fila, así que la copia lo abre a la clase nueva sin tocar el original. Para
 * que un borrado a la vez no se lleve el fichero de una copia a medio hacer, la
 * misión de origen se lee dentro de la transacción (ver `readMissionForCopy` y
 * `readClassSnapshot`).
 *
 * La insignia vinculada no se puede compartir (una insignia no sale de su
 * clase, ver `assignableBadgesWhere`): se copia como insignia nueva, de quien
 * hace la copia, con la misma imagen (borrar una insignia no borra su imagen).
 */

export interface MissionCopyOptions {
  /** Dirección de cada fichero de la instantánea; la referencia que no está, se queda sin fichero. */
  files: SnapshotFileTable
  /** Estado de la copia. Sin él, el del origen. */
  status?: MissionStatus
  /** Fecha límite de la copia (`null`, sin fecha). Sin él, la del origen. */
  deadline?: Date | null
  /** Copiar los documentos. */
  documents?: boolean
  /** Quién se queda la insignia copiada. Sin él, la insignia no se copia. */
  badgeAuthorId?: string
  /** Posición de la copia en el orden de su clase. Sin él, la del origen. */
  orderIndex?: number
  /**
   * Lote en el que se apunta la copia para escribirla junto con otras (ver
   * `MissionCopyBatch`). Sin él, se escribe ya.
   */
  batch?: MissionCopyBatch
}

/** La misión copiada, tal como se escribe: con su id, que se pone aquí y no en la base. */
export type CopiedMission = { id: string; classId: string } & Omit<
  Prisma.MissionGetPayload<{ select: typeof MISSION_FIELDS }>,
  'backgroundImage'
> & { backgroundImage: string | null }

export interface MissionCopyResult {
  mission: CopiedMission
  enigmas: number
  hints: number
  documents: number
  badges: { id: string; name: string }[]
}

/** Filas por sentencia, para no pasar del tope de parámetros de Postgres con una clase enorme. */
const ROWS_PER_INSERT = 1000

async function insertInChunks<T>(rows: T[], insert: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
    await insert(rows.slice(i, i + ROWS_PER_INSERT))
  }
}

/**
 * Filas de una o varias copias de misión, apuntadas para escribirlas de una
 * vez: una sentencia por tabla en vez de cuatro o cinco por misión. Los ids de
 * las misiones y de las insignias se ponen al apuntarlas, así que lo que cuelga
 * de ellas ya sabe adónde apunta antes de escribir nada.
 */
export class MissionCopyBatch {
  readonly missions: CopiedMission[] = []
  readonly enigmas: Prisma.MissionEnigmaCreateManyInput[] = []
  readonly hints: Prisma.MissionHintCreateManyInput[] = []
  readonly documents: Prisma.MissionDocumentCreateManyInput[] = []
  readonly badges: Prisma.BadgeCreateManyInput[] = []

  /** Escribe lo apuntado, cada fila después de la misión de la que cuelga, y vacía el lote. */
  async flush(tx: Prisma.TransactionClient) {
    await insertInChunks(this.missions.splice(0), data => tx.mission.createMany({ data }))
    await insertInChunks(this.enigmas.splice(0), data => tx.missionEnigma.createMany({ data }))
    await insertInChunks(this.hints.splice(0), data => tx.missionHint.createMany({ data }))
    await insertInChunks(this.documents.splice(0), data => tx.missionDocument.createMany({ data }))
    await insertInChunks(this.badges.splice(0), data => tx.badge.createMany({ data }))
  }
}

/**
 * Bloquea la clase de origen de una copia hasta que se confirme (`FOR KEY
 * SHARE`: no impide cambiarla, solo borrarla), o false si ya no existe. La
 * copia comparte con el origen la portada de la clase, las de sus misiones y
 * los documentos, y la purga de la papelera bloquea la clase `FOR UPDATE` antes
 * de borrarla: si llega a la vez, espera a que la copia esté confirmada y, al
 * mirar quién usa aún esos ficheros, ya la ve; si iba antes, la copia ya no
 * encuentra el origen y no se hace. Sin esto, la copia podría quedarse
 * apuntando a una portada recién borrada.
 */
export async function lockSourceClass(
  tx: Prisma.TransactionClient,
  classId: string
): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM classes WHERE id = ${classId} FOR KEY SHARE`
  return rows.length > 0
}

/**
 * Copia `source` en la clase `targetClassId`, dentro de la transacción `tx`.
 * Sin más opciones que los ficheros copia la misión, sus enigmas y sus pistas
 * tal cual (estado y fecha límite incluidos), que es lo que ha hecho siempre
 * duplicar una clase. Con `batch`, solo la apunta: la escribe quien vacíe el
 * lote. No comprueba permisos: eso lo hace quien la llama, antes.
 */
export async function copyMissionInto(
  tx: Prisma.TransactionClient,
  source: SnapshotMission,
  targetClassId: string,
  options: MissionCopyOptions
): Promise<MissionCopyResult> {
  const batch = options.batch ?? new MissionCopyBatch()
  const { files } = options

  const mission: CopiedMission = {
    ...pickFields(source, MISSION_FIELDS),
    id: randomUUID(),
    classId: targetClassId,
    status: options.status ?? source.status,
    deadline: options.deadline !== undefined ? options.deadline : source.deadline,
    backgroundImage: resolveFile(files, source.backgroundImage),
    orderIndex: options.orderIndex ?? source.orderIndex,
  }
  batch.missions.push(mission)

  // Enigma a enigma no hace falta: el orden va en orderIndex.
  batch.enigmas.push(
    ...source.enigmas.map(e => ({ ...pickFields(e, ENIGMA_FIELDS), missionId: mission.id }))
  )

  // Las pistas, con su texto, su orden y su coste. Los usos son del alumnado de
  // la clase de origen: no viajan.
  batch.hints.push(
    ...source.hints.map(h => ({ ...pickFields(h, HINT_FIELDS), missionId: mission.id }))
  )

  // Cada documento con su fichero; el que no tiene adónde apuntar no se copia.
  // `uploadedAt` va tal cual: es el mismo fichero, y se subió cuando se subió.
  const documents = (options.documents ? source.documents : []).flatMap(d => {
    const fileUrl = resolveFile(files, d.fileUrl)
    return fileUrl ? [{ ...pickFields(d, DOCUMENT_FIELDS), fileUrl, missionId: mission.id }] : []
  })
  batch.documents.push(...documents)

  const badges: MissionCopyResult['badges'] = []
  if (options.badgeAuthorId && source.badge) {
    const badge = {
      ...pickFields(source.badge, BADGE_FIELDS),
      id: randomUUID(),
      imageUrl: resolveFile(files, source.badge.imageUrl),
      // Autor de la insignia copiada: quien hace la copia, no quien hizo la original.
      teacherId: options.badgeAuthorId,
      missionId: mission.id,
    }
    batch.badges.push(badge)
    badges.push({ id: badge.id, name: badge.name })
  }

  if (!options.batch) await batch.flush(tx)

  return {
    mission,
    enigmas: source.enigmas.length,
    hints: source.hints.length,
    documents: documents.length,
    badges,
  }
}
