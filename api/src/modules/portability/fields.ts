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

// ==================== EL MAPA DE COLUMNAS ====================

/** Por qué no viaja una columna, en una frase: lo leen quien la añade y la guarda de columnas. */
type OmitReason = string

const ROW_ID = 'id de la fila: no sirve en otra instalación (el archivo usa ids locales)'
const ROW_DATE = 'fecha de la fila, no del diseño'
const IN_CLASS = 'la clase es la del archivo: no hace falta decir de cuál es'

/**
 * Cada columna de cada modelo del diseño de una clase, clasificada: o es un
 * campo de diseño (`fields`, la lista de arriba, que va siempre), o es una
 * clave ajena a otra fila del diseño, que en el archivo va con el id local de
 * esa fila (`references`, con el fichero de datos al que apunta), o no viaja
 * (`omitted`, con el motivo).
 *
 * La guarda de columnas (tests/portability/format-guards.test.ts) compara esto
 * con las columnas que genera Prisma: si un bloque añade una columna a uno de
 * estos modelos, falla hasta que alguien decide aquí si viaja (y entonces la
 * añade también al formato, con su valor por defecto, y sube la versión menor)
 * o por qué no.
 */
export const DESIGN_MODELS = {
  Class: {
    fields: CLASS_FIELDS,
    references: {},
    omitted: {
      id: ROW_ID,
      archived: 'la clase importada llega sin archivar',
      invitationCode: 'único en cada instalación: la importada estrena uno',
      isTemplate: 'publicar es del catálogo de cada instalación',
      teacherId: 'cuenta de la instalación: la propietaria es quien importa',
      deletedAt: 'papelera de la instalación',
      deletedById: 'papelera de la instalación',
      trashWarnedAt: 'papelera de la instalación',
      recommendedAt: 'recomendación del catálogo de la instalación',
      recommendedById: 'recomendación del catálogo de la instalación',
      createdAt: ROW_DATE,
      updatedAt: ROW_DATE,
    },
  },
  ClassGuide: {
    fields: GUIDE_FIELDS,
    references: {},
    omitted: {
      id: ROW_ID,
      classId: 'va dentro de la clase (`class.json`, `guide`)',
      lastUpdated: ROW_DATE,
    },
  },
  ShopItem: {
    fields: SHOP_ITEM_FIELDS,
    references: {},
    omitted: { id: ROW_ID, classId: IN_CLASS, createdAt: ROW_DATE, updatedAt: ROW_DATE },
  },
  BehaviorTemplate: {
    fields: BEHAVIOR_FIELDS,
    references: {},
    omitted: { id: ROW_ID, classId: IN_CLASS, createdAt: ROW_DATE, updatedAt: ROW_DATE },
  },
  Mission: {
    fields: MISSION_FIELDS,
    references: {},
    omitted: {
      id: ROW_ID,
      classId: IN_CLASS,
      teamSetId: 'los equipos no viajan (decisión 4): la misión llega individual y sale en el informe',
      createdAt: ROW_DATE,
      updatedAt: ROW_DATE,
    },
  },
  MissionEnigma: {
    fields: ENIGMA_FIELDS,
    references: { missionId: 'missions' },
    omitted: { id: ROW_ID },
  },
  MissionHint: {
    fields: HINT_FIELDS,
    references: { missionId: 'missions' },
    omitted: { id: ROW_ID, createdAt: ROW_DATE, updatedAt: ROW_DATE },
  },
  MissionPrerequisite: {
    fields: {},
    references: { missionId: 'missions', requiredMissionId: 'missions' },
    omitted: { id: ROW_ID, createdAt: ROW_DATE },
  },
  MissionDocument: {
    fields: DOCUMENT_FIELDS,
    references: { missionId: 'missions' },
    omitted: { id: ROW_ID },
  },
  Badge: {
    fields: BADGE_FIELDS,
    references: { missionId: 'missions' },
    omitted: {
      id: ROW_ID,
      teacherId: 'cuenta de la instalación: la autora es quien importa',
      triggerType: 'solo de las insignias del sistema, que no viajan',
      triggerValue: 'solo de las insignias del sistema, que no viajan',
      createdAt: ROW_DATE,
    },
  },
} as const satisfies Record<
  string,
  {
    fields: Record<string, true>
    references: Record<string, string>
    omitted: Record<string, OmitReason>
  }
>

/**
 * De qué es cada modelo de la base, para saber si es del diseño de una clase:
 * `design`, lo que viaja en el archivo (las columnas, en `DESIGN_MODELS`);
 * `student`, el alumnado, su actividad y lo que se reparte entre él (equipos
 * incluidos: decisiones 2 y 4); `account`, cuentas y profesorado; `instance`,
 * lo que es de cada instalación; `content`, la ayuda y el blog.
 *
 * La guarda de modelos falla si aparece un modelo que no está aquí: un bloque
 * que añade uno tiene que decidir si es del diseño de una clase.
 */
export const MODEL_SCOPES: Record<string, 'design' | 'student' | 'account' | 'instance' | 'content'> = {
  User: 'account',
  UserSettings: 'account',
  RefreshToken: 'account',
  InstanceSetting: 'instance',
  Class: 'design',
  ClassTeacher: 'account',
  ClassActionLog: 'student',
  ClassEnrollment: 'student',
  ClassGuide: 'design',
  ShopItem: 'design',
  ShopPurchase: 'student',
  ShopItemUse: 'student',
  Mission: 'design',
  MissionPrerequisite: 'design',
  MissionDocument: 'design',
  MissionEnigma: 'design',
  StudentEnigmaProgress: 'student',
  MissionHint: 'design',
  MissionHintUse: 'student',
  EnigmaSubmission: 'student',
  StudentMissionProgress: 'student',
  // Solo la de cada misión; las del sistema y las sueltas de cada docente no viajan.
  Badge: 'design',
  StudentBadge: 'student',
  JoinRequest: 'student',
  Invitation: 'student',
  Notification: 'student',
  Activity: 'student',
  SystemLog: 'instance',
  ChatConversation: 'student',
  ChatMessage: 'student',
  BehaviorTemplate: 'design',
  BehaviorApplication: 'student',
  AttendanceSession: 'student',
  AttendanceRecord: 'student',
  TeamSet: 'student',
  Team: 'student',
  TeamMember: 'student',
  TeamAward: 'student',
  HelpCategory: 'content',
  HelpArticle: 'content',
  // Las visitas a los artículos de la ayuda (0.9.0): del centro de soporte.
  HelpArticleVisit: 'content',
  // Las tareas de exportar e importar: de la instalación, con su carpeta privada.
  ClassTransfer: 'instance',
}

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
