import { Prisma, type Class } from '../../generated/prisma/client.js'
import { prisma } from '../../config/database.js'
import { MISSION_BADGE_ORDER } from '../../utils/badge-access.js'
import { createClassWithOwner } from '../../utils/class-owner.js'
import { MISSION_ORDER } from '../../utils/mission-order.js'
import { classPathEdges, pathOrder } from '../../utils/mission-path.js'
import { resolveRankingConfig } from '../../utils/ranking-config.js'
import {
  copyMissionInto,
  MissionCopyBatch,
  type MissionCopyOptions,
} from '../teachers/mission-copy.js'
import {
  BADGE_FIELDS,
  BEHAVIOR_FIELDS,
  CLASS_FIELDS,
  DOCUMENT_FIELDS,
  ENIGMA_FIELDS,
  fileTable,
  GUIDE_FIELDS,
  HINT_FIELDS,
  MISSION_FIELDS,
  pickFields,
  resolveFile,
  SHOP_ITEM_FIELDS,
  type FileRef,
  type LocalId,
  type SnapshotFile,
} from './fields.js'

/**
 * La instantánea de una clase: su diseño, sin nada de su instalación ni de su
 * alumnado, en un tipo neutro que se lee de la base (`readClassSnapshot`) y se
 * vuelve a crear como clase nueva (`createClassFromSnapshot`). Pasan por aquí
 * todas las vías que copian el diseño de una clase: duplicar (leer, recortar
 * lo que no se marcó y crear), importar una plantilla (leer, recortar y crear)
 * e importar una misión suelta (`readMissionForCopy` y `copyMissionInto`). El
 * archivo de una clase y el conversor de MyClassGame la escribirán y la leerán
 * igual.
 *
 * Qué campos lleva cada fila lo dice `fields.ts`, la única lista. Las
 * relaciones van con ids locales (`m1`…) y los ficheros, con referencias a su
 * lista (`f1`…), nunca con ids ni direcciones sueltas. La configuración va tal
 * como está guardada: la normaliza quien la escribe (al crear la clase, el
 * ranking; el formato del archivo, todo).
 */

export type { FileRef, LocalId, SnapshotFile } from './fields.js'

type WithFile<T, K extends keyof T> = Omit<T, K> & { [P in K]: FileRef | null }

export type SnapshotClass = WithFile<
  Prisma.ClassGetPayload<{ select: typeof CLASS_FIELDS }>,
  'backgroundImage'
>
export type SnapshotGuide = Prisma.ClassGuideGetPayload<{ select: typeof GUIDE_FIELDS }>
export type SnapshotShopItem = Prisma.ShopItemGetPayload<{ select: typeof SHOP_ITEM_FIELDS }>
export type SnapshotBehavior = Prisma.BehaviorTemplateGetPayload<{
  select: typeof BEHAVIOR_FIELDS
}>
export type SnapshotEnigma = Prisma.MissionEnigmaGetPayload<{ select: typeof ENIGMA_FIELDS }>
export type SnapshotHint = Prisma.MissionHintGetPayload<{ select: typeof HINT_FIELDS }>
export type SnapshotDocument = Omit<
  Prisma.MissionDocumentGetPayload<{ select: typeof DOCUMENT_FIELDS }>,
  'fileUrl'
> & { fileUrl: FileRef }
export type SnapshotBadge = WithFile<
  Prisma.BadgeGetPayload<{ select: typeof BADGE_FIELDS }>,
  'imageUrl'
>

/**
 * Una misión con lo que cuelga de ella: sus enigmas y sus pistas en su orden,
 * sus documentos y su insignia. Una sola: si en la base hubiera más, la más
 * antigua (crear o vincular una insignia ya suelta la que tuviera la misión).
 */
export type SnapshotMission = WithFile<
  Prisma.MissionGetPayload<{ select: typeof MISSION_FIELDS }>,
  'backgroundImage'
> & {
  id: LocalId
  enigmas: SnapshotEnigma[]
  hints: SnapshotHint[]
  documents: SnapshotDocument[]
  badge: SnapshotBadge | null
}

/** Lo que pide una misión para abrirse (mapa de misiones), con los ids locales de las dos. */
export interface SnapshotPrerequisite {
  missionId: LocalId
  requiredMissionId: LocalId
}

/**
 * El diseño de una clase. Las misiones, en el orden de la progresión; la
 * tienda y los comportamientos, en el de creación. Lo que no se leyó va vacío
 * (ver `SnapshotParts`).
 */
export interface ClassSnapshot {
  class: SnapshotClass
  guide: SnapshotGuide | null
  shopItems: SnapshotShopItem[]
  behaviors: SnapshotBehavior[]
  missions: SnapshotMission[]
  prerequisites: SnapshotPrerequisite[]
  files: SnapshotFile[]
  /**
   * Las misiones que se hacían por equipos, por su id local. Los equipos no
   * viajan (decisión 4): solo sirve para avisar. Lo rellena `readClassSnapshot`.
   */
  teamMissions?: LocalId[]
}

/**
 * Qué se lee de una clase, además de sus campos (que van siempre: nombre,
 * historia, portada, metadatos, horario y configuración). Lo que no se lee no
 * se toca: los documentos, por ejemplo, no se bloquean.
 */
export interface SnapshotParts {
  guide: boolean
  shop: boolean
  behaviors: boolean
  missions: boolean
  /** Con las misiones: sus documentos, bloqueados hasta confirmar (ver `lockDocuments`). */
  documents: boolean
  /** Con las misiones: la insignia de cada una. */
  badges: boolean
}

/** Todo el diseño: lo que llevará el archivo de una clase. */
export const ALL_SNAPSHOT_PARTS: SnapshotParts = {
  guide: true,
  shop: true,
  behaviors: true,
  missions: true,
  documents: true,
  badges: true,
}

/** Cada dirección, una vez, con su referencia por orden de aparición. */
class FileRefs {
  readonly files: SnapshotFile[] = []
  private readonly byUrl = new Map<string, FileRef>()

  ref(url: string | null): FileRef | null {
    if (!url) return null
    let id = this.byUrl.get(url)
    if (!id) {
      id = `f${this.files.length + 1}`
      this.byUrl.set(url, id)
      this.files.push({ id, url })
    }
    return id
  }
}

/** Los enigmas y las pistas, en el orden de su misión: el id desempata. */
const ENIGMA_ORDER = [
  { orderIndex: 'asc' },
  { id: 'asc' },
] satisfies Prisma.MissionEnigmaOrderByWithRelationInput[]
const HINT_ORDER = [
  { orderIndex: 'asc' },
  { createdAt: 'asc' },
  { id: 'asc' },
] satisfies Prisma.MissionHintOrderByWithRelationInput[]
const DOCUMENT_ORDER = [
  { orderIndex: 'asc' },
  { uploadedAt: 'asc' },
  { id: 'asc' },
] satisfies Prisma.MissionDocumentOrderByWithRelationInput[]
const CREATION_ORDER = [{ createdAt: 'asc' as const }, { id: 'asc' as const }]

/** Agrupa `rows` por su misión, conservando el orden. */
function byMission<T extends { missionId: string | null }>(rows: T[]) {
  const grouped = new Map<string, Omit<T, 'missionId'>[]>()
  for (const { missionId, ...row } of rows) {
    if (!missionId) continue
    grouped.set(missionId, [...(grouped.get(missionId) ?? []), row])
  }
  return grouped
}

type MissionScope = { classId: string } | { missionId: string }

/**
 * Bloquea los documentos de las misiones de `scope` hasta que se confirme la
 * transacción (`FOR SHARE`). Un borrado de uno de ellos a la vez espera a que
 * la copia esté confirmada, y entonces ve que el fichero sigue en uso; si el
 * borrado iba antes, ese documento ya no se lee y no se copia. Sin esto, la
 * copia podría quedarse apuntando a un fichero recién borrado.
 */
async function lockDocuments(tx: Prisma.TransactionClient, scope: MissionScope) {
  // En orden de id, como los bloquea quien los reordena (`reorderDocuments`):
  // en otro orden, los dos podrían quedarse esperándose el uno al otro.
  if ('missionId' in scope) {
    await tx.$executeRaw`
      SELECT id FROM mission_documents WHERE mission_id = ${scope.missionId}
      ORDER BY id FOR SHARE`
  } else {
    await tx.$executeRaw`
      SELECT d.id FROM mission_documents d JOIN missions m ON m.id = d.mission_id
      WHERE m.class_id = ${scope.classId} ORDER BY d.id FOR SHARE OF d`
  }
}

/**
 * Las misiones de `scope` (una, o las de una clase en el orden de la
 * progresión) con lo que cuelga de ellas, y qué id local lleva cada una.
 *
 * Una consulta tras otra, y no con `include`: dentro de una transacción todas
 * van por la misma conexión, y un `include` de varias relaciones las lanza a la vez.
 */
async function readMissions(
  tx: Prisma.TransactionClient,
  scope: MissionScope,
  parts: Pick<SnapshotParts, 'documents' | 'badges'>,
  refs: FileRefs
) {
  if (parts.documents) await lockDocuments(tx, scope)
  const rows = await tx.mission.findMany({
    where: 'missionId' in scope ? { id: scope.missionId } : { classId: scope.classId },
    // `teamSetId`, solo para saber cuáles eran por equipos: no sale de aquí.
    select: { id: true, classId: true, teamSetId: true, ...MISSION_FIELDS },
    orderBy: MISSION_ORDER,
  })
  const missionIds = rows.map(m => m.id)
  const inMissions = { missionId: { in: missionIds } }
  const enigmas = byMission(
    await tx.missionEnigma.findMany({
      where: inMissions,
      select: { missionId: true, ...ENIGMA_FIELDS },
      orderBy: ENIGMA_ORDER,
    })
  )
  const hints = byMission(
    await tx.missionHint.findMany({
      where: inMissions,
      select: { missionId: true, ...HINT_FIELDS },
      orderBy: HINT_ORDER,
    })
  )
  const documents = byMission(
    parts.documents
      ? await tx.missionDocument.findMany({
          where: inMissions,
          select: { missionId: true, ...DOCUMENT_FIELDS },
          orderBy: DOCUMENT_ORDER,
        })
      : []
  )
  const badges = byMission(
    parts.badges
      ? await tx.badge.findMany({
          where: inMissions,
          select: { missionId: true, ...BADGE_FIELDS },
          orderBy: MISSION_BADGE_ORDER,
        })
      : []
  )

  const localIds = new Map<string, LocalId>()
  const teamMissions: LocalId[] = []
  const missions = rows.map(({ id, classId: _classId, teamSetId, ...row }, index): SnapshotMission => {
    const localId = `m${index + 1}`
    localIds.set(id, localId)
    if (teamSetId) teamMissions.push(localId)
    const badge = badges.get(id)?.[0]
    return {
      ...row,
      id: localId,
      backgroundImage: refs.ref(row.backgroundImage),
      enigmas: enigmas.get(id) ?? [],
      hints: hints.get(id) ?? [],
      documents: (documents.get(id) ?? []).flatMap(d => {
        const fileUrl = refs.ref(d.fileUrl)
        return fileUrl ? [{ ...d, fileUrl }] : []
      }),
      badge: badge ? { ...badge, imageUrl: refs.ref(badge.imageUrl) } : null,
    }
  })
  return { rows, missions, localIds, teamMissions }
}

/** Veces que se intenta una transacción de `snapshotTransaction` que choca con otra. */
const SNAPSHOT_ATTEMPTS = 3

/**
 * ¿Ha fallado por leer una foto de la base que otra transacción ha cambiado
 * (`40001`, «could not serialize access»)? En `REPEATABLE READ`, Postgres lo
 * dice así al bloquear o escribir una fila que otra cambió o borró después de
 * la foto: se vuelve a intentar con una foto nueva. Prisma lo envuelve distinto
 * según venga de un modelo (`P2034`) o de SQL a mano (`P2010`); el código de
 * Postgres va dentro.
 */
export function isSerializationFailure(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  const cause = (error.meta?.driverAdapterError as { cause?: { originalCode?: unknown } } | undefined)
    ?.cause
  return cause?.originalCode === '40001'
}

/**
 * Una transacción que ve la base como una sola foto (`REPEATABLE READ`): para
 * leer una instantánea entera sin que nada cambie entre una consulta y otra
 * (copiar una clase, y exportarla). Si choca con otra que cambió lo que se
 * bloquea o se escribe (ver `isSerializationFailure`), se repite desde el
 * principio, hasta `SNAPSHOT_ATTEMPTS` veces: `fn` no puede hacer nada fuera
 * de `tx` que no se pueda repetir.
 */
export async function snapshotTransaction<T>(
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  { timeout = 30_000 }: { timeout?: number } = {}
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(fn, {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout,
      })
    } catch (error) {
      if (attempt >= SNAPSHOT_ATTEMPTS || !isSerializationFailure(error)) throw error
      // Un respiro, distinto cada vez, para no volver a chocar a la par.
      await new Promise(resolve => setTimeout(resolve, 20 * attempt + Math.random() * 30))
    }
  }
}

/**
 * La instantánea de la clase `classId`, leída en la transacción `tx`, o null
 * si no existe. Con `parts`, solo lo que se pide además de los campos de la
 * clase. No comprueba permisos ni bloquea la clase: eso lo hace quien la llama
 * (ver `lockSourceClass`), antes.
 *
 * Lee una consulta tras otra, así que solo es una sola foto de la base si `tx`
 * la ve así: abierta con `snapshotTransaction` (`REPEATABLE READ`), todas las
 * consultas ven la base como estaba al empezar. En una transacción normal
 * (`READ COMMITTED`), cada una la ve como está en ese momento, y una misión
 * borrada entre la lectura de las misiones y la de sus enigmas llegaría vacía.
 */
export async function readClassSnapshot(
  tx: Prisma.TransactionClient,
  classId: string,
  parts: Partial<SnapshotParts> = {}
): Promise<ClassSnapshot | null> {
  const want = { ...ALL_SNAPSHOT_PARTS, ...parts }
  const row = await tx.class.findUnique({ where: { id: classId }, select: CLASS_FIELDS })
  if (!row) return null

  const refs = new FileRefs()
  const cls: SnapshotClass = { ...row, backgroundImage: refs.ref(row.backgroundImage) }
  const guide = want.guide
    ? await tx.classGuide.findUnique({ where: { classId }, select: GUIDE_FIELDS })
    : null
  const shopItems = want.shop
    ? await tx.shopItem.findMany({
        where: { classId },
        select: SHOP_ITEM_FIELDS,
        orderBy: CREATION_ORDER,
      })
    : []
  const behaviors = want.behaviors
    ? await tx.behaviorTemplate.findMany({
        where: { classId },
        select: BEHAVIOR_FIELDS,
        orderBy: CREATION_ORDER,
      })
    : []

  let missions: SnapshotMission[] = []
  let prerequisites: SnapshotPrerequisite[] = []
  let teamMissions: LocalId[] = []
  if (want.missions) {
    const read = await readMissions(tx, { classId }, want, refs)
    missions = read.missions
    teamMissions = read.teamMissions
    prerequisites = (await classPathEdges(tx, classId)).flatMap(e => {
      const missionId = read.localIds.get(e.missionId)
      const requiredMissionId = read.localIds.get(e.requiredMissionId)
      return missionId && requiredMissionId ? [{ missionId, requiredMissionId }] : []
    })
  }

  return {
    class: cls,
    guide,
    shopItems,
    behaviors,
    missions,
    prerequisites,
    files: refs.files,
    teamMissions,
  }
}

/**
 * La misión `missionId` entera (enigmas, pistas, documentos e insignia) para
 * copiarla, leída dentro de la transacción `tx` de la copia, con la clase de
 * la que es y la lista de sus ficheros; o null si no existe.
 *
 * Es una sola misión: para que sea una sola foto basta con que no se vaya a
 * mitad de lectura. Se bloquea (`FOR KEY SHARE`: se puede editar, no borrar)
 * y después sus documentos (ver `lockDocuments`), hasta que se confirme. En el
 * mismo orden que un borrado de la misión, que se lleva sus documentos detrás.
 * No hace falta `snapshotTransaction`, que no le iría bien a quien la importa:
 * coloca la copia al final de la clase de destino leyendo después de
 * bloquearla (`nextMissionOrderIndex`), y con una foto de antes no vería la
 * misión que otra persona acaba de poner ahí.
 */
export async function readMissionForCopy(
  tx: Prisma.TransactionClient,
  missionId: string
): Promise<{ classId: string; mission: SnapshotMission; files: SnapshotFile[] } | null> {
  await tx.$queryRaw`SELECT id FROM missions WHERE id = ${missionId} FOR KEY SHARE`
  const refs = new FileRefs()
  const { rows, missions } = await readMissions(
    tx,
    { missionId },
    { documents: true, badges: true },
    refs
  )
  if (missions.length === 0) return null
  return { classId: rows[0].classId, mission: missions[0], files: refs.files }
}

/** Un JSON opcional de la clase: sin nada guardado, `undefined`, que Prisma deja en nulo. */
const optionalJson = (value: Prisma.JsonValue | null) =>
  value ? (value as Prisma.InputJsonValue) : undefined

export interface CreateFromSnapshotOptions {
  /** Código de invitación de la clase nueva (único en la instalación). */
  invitationCode: string
  /** Cómo llega cada misión: otro estado, u otra fecha límite (`null`, sin fecha). Sin él, como está. */
  missions?: Pick<MissionCopyOptions, 'status' | 'deadline'>
}

export interface CreatedFromSnapshot {
  class: Class
  /** Qué misión nueva salió de cada una de la instantánea (id local → id nuevo). */
  missionIds: Map<LocalId, string>
}

/**
 * Crea una clase nueva de `ownerId` con todo lo que trae `snapshot`, dentro de
 * la transacción `tx`: si algo falla, no queda nada. Lo que no se quiera
 * llevar se quita antes de la instantánea (ver `copyClass`). La clase nace sin
 * publicar ni archivar y con quien la crea como único profesor; la insignia de
 * cada misión, también suya.
 *
 * Las misiones se crean en el orden de la progresión que cumple su camino
 * (`pathOrder`), numerado desde 0, y después lo que piden, entre las nuevas.
 * Lo que cuelga de ellas va en lote, con los ids puestos aquí: una sentencia
 * por tabla, no varias por misión. Cada fichero se guarda con la dirección de
 * `snapshot.files`; la referencia que no está ahí se queda sin fichero.
 */
export async function createClassFromSnapshot(
  tx: Prisma.TransactionClient,
  snapshot: ClassSnapshot,
  ownerId: string,
  options: CreateFromSnapshotOptions
): Promise<CreatedFromSnapshot> {
  const files = fileTable(snapshot.files)
  const fields = pickFields(snapshot.class, CLASS_FIELDS)
  const cls = await createClassWithOwner(
    tx,
    {
      ...fields,
      backgroundImage: resolveFile(files, fields.backgroundImage),
      settings: (fields.settings ?? {}) as Prisma.InputJsonValue,
      levelConfig: optionalJson(fields.levelConfig),
      // El ranking, normalizado: sin claves de versiones anteriores.
      rankingConfig: fields.rankingConfig
        ? (resolveRankingConfig(fields.rankingConfig) as unknown as Prisma.InputJsonValue)
        : undefined,
      scheduleConfig: optionalJson(fields.scheduleConfig),
      invitationCode: options.invitationCode,
      isTemplate: false,
    },
    ownerId
  )

  if (snapshot.guide) {
    await tx.classGuide.create({
      data: { ...pickFields(snapshot.guide, GUIDE_FIELDS), classId: cls.id },
    })
  }
  // La tienda y los comportamientos se listan por su fecha de creación: en un
  // lote todos tendrían la misma, y saldrían en cualquier orden. Un milisegundo
  // más cada uno conserva el de la instantánea.
  const createdAt = (i: number) => new Date(cls.createdAt.getTime() + i)
  if (snapshot.shopItems.length > 0) {
    await tx.shopItem.createMany({
      data: snapshot.shopItems.map((s, i) => ({
        ...pickFields(s, SHOP_ITEM_FIELDS),
        classId: cls.id,
        createdAt: createdAt(i),
      })),
    })
  }
  if (snapshot.behaviors.length > 0) {
    await tx.behaviorTemplate.createMany({
      data: snapshot.behaviors.map((b, i) => ({
        ...pickFields(b, BEHAVIOR_FIELDS),
        classId: cls.id,
        createdAt: createdAt(i),
      })),
    })
  }

  const missionIds = new Map<LocalId, string>()
  if (snapshot.missions.length > 0) {
    const localIds = snapshot.missions.map(m => m.id)
    const known = new Set(localIds)
    const edges = snapshot.prerequisites.filter(
      e => known.has(e.missionId) && known.has(e.requiredMissionId)
    )
    const byId = new Map(snapshot.missions.map(m => [m.id, m]))
    const batch = new MissionCopyBatch()
    for (const [position, localId] of pathOrder(localIds, edges).entries()) {
      const copy = await copyMissionInto(tx, byId.get(localId)!, cls.id, {
        ...options.missions,
        orderIndex: position,
        documents: true,
        badgeAuthorId: ownerId,
        files,
        batch,
      })
      missionIds.set(localId, copy.mission.id)
    }
    await batch.flush(tx)
    if (edges.length > 0) {
      await tx.missionPrerequisite.createMany({
        data: edges.map(e => ({
          missionId: missionIds.get(e.missionId)!,
          requiredMissionId: missionIds.get(e.requiredMissionId)!,
        })),
      })
    }
  }

  return { class: cls, missionIds }
}
