import type { Prisma } from '../../generated/prisma/client.js'

/**
 * Qué es el diseño de una clase, campo a campo: lo que se lleva una copia
 * (duplicar, importar una plantilla, importar una misión) y lo que llevará el
 * archivo de una clase. Una sola lista para todas las vías: si un bloque añade
 * un campo de diseño a uno de estos modelos, se añade aquí y viaja en todas.
 *
 * Nunca está aquí lo que es de la fila o de la instalación: ids, `classId`,
 * fechas de fila, autores, código de invitación, publicación, archivo ni
 * papelera; tampoco lo que es del alumnado ni los equipos (`Mission.teamSetId`).
 * Los campos se llaman como en Prisma. Los que apuntan a un fichero
 * (`backgroundImage`, `fileUrl`, `imageUrl`) llevan en la instantánea una
 * referencia a su lista de ficheros (ver `SnapshotFile`), no una dirección.
 */

export const CLASS_FIELDS = {
  name: true,
  narrative: true,
  // El horario en texto de antes del calendario: lo tienen pocas clases.
  schedule: true,
  backgroundImage: true,
  subject: true,
  language: true,
  educationLevel: true,
  province: true,
  settings: true,
  levelConfig: true,
  rankingConfig: true,
  scheduleConfig: true,
} satisfies Prisma.ClassSelect

export const GUIDE_FIELDS = {
  content: true,
} satisfies Prisma.ClassGuideSelect

/** Incluido si lo ve el alumnado (`active`): el oculto llega oculto. */
export const SHOP_ITEM_FIELDS = {
  name: true,
  description: true,
  price: true,
  active: true,
  kind: true,
  manaCost: true,
  usage: true,
  lifeRestore: true,
} satisfies Prisma.ShopItemSelect

export const BEHAVIOR_FIELDS = {
  kind: true,
  name: true,
  description: true,
  xpDelta: true,
  coinDelta: true,
  manaDelta: true,
  lifeDelta: true,
} satisfies Prisma.BehaviorTemplateSelect

export const MISSION_FIELDS = {
  title: true,
  description: true,
  status: true,
  rarity: true,
  deadline: true,
  backgroundImage: true,
  orderIndex: true,
} satisfies Prisma.MissionSelect

export const ENIGMA_FIELDS = {
  title: true,
  description: true,
  objectives: true,
  isOptional: true,
  xpReward: true,
  coinReward: true,
  manaReward: true,
  orderIndex: true,
} satisfies Prisma.MissionEnigmaSelect

export const HINT_FIELDS = {
  content: true,
  orderIndex: true,
  costType: true,
  cost: true,
} satisfies Prisma.MissionHintSelect

/** `uploadedAt` es del fichero, no de la fila: cuándo se subió. */
export const DOCUMENT_FIELDS = {
  name: true,
  description: true,
  fileUrl: true,
  fileName: true,
  fileSize: true,
  mimeType: true,
  tags: true,
  orderIndex: true,
  uploadedAt: true,
} satisfies Prisma.MissionDocumentSelect

/** De la insignia de una misión; su autor es quien crea la copia. */
export const BADGE_FIELDS = {
  name: true,
  description: true,
  imageUrl: true,
  rarity: true,
  category: true,
} satisfies Prisma.BadgeSelect

/** Los campos `fields` de `row`, y solo esos. */
export function pickFields<S extends object, R extends { [K in keyof S]: unknown }>(
  row: R,
  fields: S
): Pick<R, keyof S> {
  const picked = {} as Pick<R, keyof S>
  for (const key of Object.keys(fields) as (keyof S)[]) picked[key] = row[key]
  return picked
}

// ==================== LA INSTANTÁNEA ====================

/** Id local de una fila en la instantánea (`m1`, `m2`…): no sale de ella. */
export type LocalId = string

/** Referencia a un fichero de la instantánea (`f1`, `f2`…): ver `SnapshotFile`. */
export type FileRef = string

/**
 * Un fichero de la instantánea: su referencia y su dirección. Leída de la base,
 * la dirección es la de la instalación de origen; al crear la clase, cada
 * referencia se cambia por la dirección que diga esta lista, así que quien
 * guarde los ficheros en otro sitio (un archivo, otra instalación) solo cambia
 * la lista. Cada dirección sale una vez, aunque la usen varias filas.
 */
export interface SnapshotFile {
  id: FileRef
  url: string
}

/** Dirección de cada referencia, para crear la clase (ver `fileTable`). */
export type SnapshotFileTable = ReadonlyMap<FileRef, string>

export function fileTable(files: SnapshotFile[]): SnapshotFileTable {
  return new Map(files.map(f => [f.id, f.url]))
}

/** La dirección a la que apunta `ref`, o null si no apunta a nada que se pueda guardar. */
export function resolveFile(files: SnapshotFileTable, ref: FileRef | null): string | null {
  return ref ? (files.get(ref) ?? null) : null
}
