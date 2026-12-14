import { jsonShapeOverflow } from '../../../utils/json-shape.js'
import { FORMAT_LIMITS } from '../format/v1.js'

/**
 * ¿Es esto una copia de MyClassGame? MyClassGame (Meteor + MongoDB) guarda su
 * copia desde Configuración → Administración → «Backup»: un JSON con el
 * `classId` de la clase y una lista por colección, sin versión. Solo se
 * reconoce por su forma (bloque 7, mapa de pantallas y MyClassGame §2.8):
 *
 * 1. no es un ZIP (`PK…`), ni el CSV del alumnado que también exporta;
 * 2. la raíz es un objeto con `classId` y, como mínimo, las listas `classes`,
 *    `students`, `challenges` y `chalMissions` (la copia conocida trae las 28
 *    claves de `MCG_PROFILE.keys`);
 * 3. `classes` tiene un solo documento, y su `_id` es el `classId`;
 * 4. cada documento tiene un `_id` de 17 caracteres del alfabeto de Meteor,
 *    único en su lista;
 * 5. cada documento (menos el de la clase, que lo lleva como `_id`) lleva ese
 *    `classId`.
 *
 * Antes de mirar nada, los topes de tamaño (`MCG_LIMITS`). No lee el
 * contenido: solo la forma, ids y `classId`.
 */

/**
 * La forma que conocemos, de la copia real de noviembre de 2026 y del código
 * de MyClassGame (`client/templates/settingsPage/admin/admin.js`): las 28
 * claves de la raíz, en su orden. `date` dice en el informe con qué se ha
 * comparado una copia que trae de más o de menos.
 */
export const MCG_PROFILE = {
  date: '2026-11',
  keys: [
    'classId',
    'classes',
    'students',
    'images',
    'levels',
    'badges',
    'groups',
    'store',
    'cards',
    'chromes',
    'behaviours',
    'behavioursLog',
    'questions',
    'quizzes',
    'randomEvents',
    'convictions',
    'quotes',
    'challenges',
    'chalMissions',
    'challengesXP',
    'diary',
    'notebook',
    'notebookWork',
    'chatClass',
    'chatStudentTeacher',
    'chatTeachers',
    'notifications',
    'villains',
  ],
} as const

/** Las listas de la copia: todas las claves menos `classId`. */
export type McgList = Exclude<(typeof MCG_PROFILE.keys)[number], 'classId'>
export const MCG_LISTS = MCG_PROFILE.keys.filter((k): k is McgList => k !== 'classId')

/** Las que tiene que traer como mínimo para ser una copia. */
const REQUIRED_LISTS: readonly McgList[] = ['classes', 'students', 'challenges', 'chalMissions']

/**
 * Topes de una copia, antes de mirar nada. La real ocupa 253 KB y trae 968
 * documentos (45 estudiantes, 731 notas); con mucho margen para una clase de
 * varios cursos.
 */
export const MCG_LIMITS = {
  /** Bytes del JSON: el mismo tope que cada JSON del archivo de Itakai. */
  bytes: FORMAT_LIMITS.jsonBytes,
  /** Documentos de una lista. */
  documentsPerList: 50_000,
  /** Documentos de toda la copia. */
  documents: 200_000,
  /**
   * Listas y objetos, y valores, del JSON, antes de leerlo (`jsonShapeOverflow`):
   * con los documentos de arriba, cada uno con sus listas y sus campos, y margen.
   */
  containers: 1_000_000,
  values: 8_000_000,
} as const

/** Un id de Meteor: 17 caracteres de su alfabeto (sin 0, 1, I, O, U, V, l…). */
export const METEOR_ID = /^[23456789ABCDEFGHJKLMNPQRSTWXYZabcdefghijkmnopqrstuvwxyz]{17}$/

/** Por qué no es una copia de MyClassGame. */
export const MCG_NOT_REASONS = {
  /** Pasa de `MCG_LIMITS` (bytes o documentos). */
  TOO_LARGE: 'too_large',
  /** Es un ZIP: el archivo de una clase de Itakai va por `parseExport`. */
  ZIP: 'zip',
  /** Es el CSV del alumnado de MyClassGame (`id,alias,name,email,level,XP,HP`): va a «Crear cuentas». */
  STUDENTS_CSV: 'students_csv',
  /** No es texto JSON. */
  NOT_JSON: 'not_json',
  /** Es JSON, pero no tiene la forma de una copia. */
  SHAPE: 'shape',
} as const

/** Por qué parece una copia de MyClassGame, pero está rota. `list` dice en qué lista, si es de una. */
export const MCG_BROKEN_REASONS = {
  /** `classId` no es un texto. */
  CLASS_ID: 'class_id',
  /** Falta una de las listas mínimas (`classes`, `students`, `challenges`, `chalMissions`). */
  LIST_MISSING: 'list_missing',
  /** Una lista conocida que no es una lista. */
  LIST_NOT_ARRAY: 'list_not_array',
  /** `classes` no tiene exactamente un documento. */
  CLASSES_COUNT: 'classes_count',
  /** El `_id` de la clase no es el `classId` de la raíz. */
  CLASS_ID_MISMATCH: 'class_id_mismatch',
  /** Un documento que no es un objeto. */
  DOCUMENT_INVALID: 'document_invalid',
  /** Un `_id` que no es de Meteor (17 caracteres de su alfabeto). */
  ID_FORMAT: 'id_format',
  /** Dos documentos con el mismo `_id` en una lista. */
  ID_DUPLICATE: 'id_duplicate',
  /** Un documento de otra clase (su `classId` no es el de la raíz). */
  FOREIGN_CLASS: 'foreign_class',
} as const

export type McgNotReason = (typeof MCG_NOT_REASONS)[keyof typeof MCG_NOT_REASONS]
export type McgBrokenReason = (typeof MCG_BROKEN_REASONS)[keyof typeof MCG_BROKEN_REASONS]

/**
 * Una copia reconocida. `root` es la copia entera tal como llega, datos del
 * alumnado incluidos: solo para pasarla a `parseMyClassGame`, que se queda con
 * el diseño. No se guarda ni se registra.
 */
export interface McgDetected {
  verdict: 'myclassgame'
  root: Readonly<Record<string, unknown>>
  /** Con qué forma se ha comparado (`MCG_PROFILE.date`). */
  profile: string
  /** Las listas de la forma conocida que no trae: cuentan como vacías. */
  missingLists: McgList[]
  /** Las claves de la raíz que la forma conocida no tiene (una versión más nueva): se ignoran. */
  unknownKeys: string[]
}

export type McgDetection =
  | McgDetected
  | { verdict: 'not_myclassgame'; reason: McgNotReason }
  | { verdict: 'broken'; reason: McgBrokenReason; list: McgList | null }

/** Cuántas claves de más se apuntan, como mucho. */
const UNKNOWN_KEYS_LIMIT = 50

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const hasOwn = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key)

/** La cabecera del CSV del alumnado, sin comillas, espacios ni mayúsculas. */
const STUDENTS_CSV_HEADER = 'id,alias,name,email,level,xp,hp'

function isStudentsCsv(text: string): boolean {
  const firstLine = text.slice(0, 500).split(/\r?\n/, 1)[0] ?? ''
  const header = firstLine.replace(/["'\s]/g, '').replace(/;/g, ',').toLowerCase()
  return header === STUDENTS_CSV_HEADER
}

const notMcg = (reason: McgNotReason): McgDetection => ({ verdict: 'not_myclassgame', reason })
const broken = (reason: McgBrokenReason, list: McgList | null = null): McgDetection => ({
  verdict: 'broken',
  reason,
  list,
})

/**
 * Lo que es `content` (el fichero tal cual, en texto o en bytes): una copia
 * de MyClassGame, otra cosa (con el motivo) o una copia rota (con el motivo y
 * la lista). Nunca lanza.
 */
export function detectMyClassGame(content: string | Uint8Array): McgDetection {
  // ---- Topes y tipo de fichero, antes de leer el JSON ----

  let text: string
  if (typeof content === 'string') {
    // Cada unidad de UTF-16 es al menos un byte en UTF-8: si ya pasa en unidades, pasa.
    if (content.length > MCG_LIMITS.bytes || Buffer.byteLength(content, 'utf8') > MCG_LIMITS.bytes) {
      return notMcg(MCG_NOT_REASONS.TOO_LARGE)
    }
    text = content
  } else {
    if (content.byteLength > MCG_LIMITS.bytes) return notMcg(MCG_NOT_REASONS.TOO_LARGE)
    if (content[0] === 0x50 && content[1] === 0x4b && content[2] === 0x03 && content[3] === 0x04) {
      return notMcg(MCG_NOT_REASONS.ZIP)
    }
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(content)
    } catch {
      return notMcg(MCG_NOT_REASONS.NOT_JSON)
    }
  }
  if (text.startsWith('﻿')) text = text.slice(1)
  if (text.startsWith('PK\u0003\u0004')) return notMcg(MCG_NOT_REASONS.ZIP)
  if (isStudentsCsv(text)) return notMcg(MCG_NOT_REASONS.STUDENTS_CSV)

  // Lo que más memoria gasta al leerlo son sus piezas: se cuentan antes.
  if (jsonShapeOverflow(text, MCG_LIMITS)) return notMcg(MCG_NOT_REASONS.TOO_LARGE)

  let root: unknown
  try {
    root = JSON.parse(text)
  } catch {
    return notMcg(MCG_NOT_REASONS.NOT_JSON)
  }
  if (!isPlainObject(root)) return notMcg(MCG_NOT_REASONS.SHAPE)

  // Cuántos documentos trae, en cualquier lista de la raíz.
  let documents = 0
  for (const value of Object.values(root)) {
    if (!Array.isArray(value)) continue
    if (value.length > MCG_LIMITS.documentsPerList) return notMcg(MCG_NOT_REASONS.TOO_LARGE)
    documents += value.length
    if (documents > MCG_LIMITS.documents) return notMcg(MCG_NOT_REASONS.TOO_LARGE)
  }

  // ---- ¿Parece una copia? ----

  // `classId` y la lista de la clase o la de los retos: la huella de MyClassGame.
  if (!hasOwn(root, 'classId') || !(hasOwn(root, 'classes') || hasOwn(root, 'challenges'))) {
    return notMcg(MCG_NOT_REASONS.SHAPE)
  }

  // ---- Lo es, o está rota ----

  const classId = root.classId
  if (typeof classId !== 'string') return broken(MCG_BROKEN_REASONS.CLASS_ID)
  for (const list of REQUIRED_LISTS) {
    if (!hasOwn(root, list)) return broken(MCG_BROKEN_REASONS.LIST_MISSING, list)
  }
  const missingLists: McgList[] = []
  for (const list of MCG_LISTS) {
    if (!hasOwn(root, list)) {
      missingLists.push(list)
      continue
    }
    if (!Array.isArray(root[list])) return broken(MCG_BROKEN_REASONS.LIST_NOT_ARRAY, list)
  }

  const classes = root.classes as unknown[]
  if (classes.length !== 1) return broken(MCG_BROKEN_REASONS.CLASSES_COUNT, 'classes')
  const cls = classes[0]
  if (!isPlainObject(cls)) return broken(MCG_BROKEN_REASONS.DOCUMENT_INVALID, 'classes')
  if (cls._id !== classId) return broken(MCG_BROKEN_REASONS.CLASS_ID_MISMATCH, 'classes')

  for (const list of MCG_LISTS) {
    const docs = root[list]
    if (!Array.isArray(docs)) continue
    const ids = new Set<string>()
    for (const doc of docs) {
      if (!isPlainObject(doc)) return broken(MCG_BROKEN_REASONS.DOCUMENT_INVALID, list)
      const id = doc._id
      if (typeof id !== 'string' || !METEOR_ID.test(id)) return broken(MCG_BROKEN_REASONS.ID_FORMAT, list)
      if (ids.has(id)) return broken(MCG_BROKEN_REASONS.ID_DUPLICATE, list)
      ids.add(id)
      if (list !== 'classes' && doc.classId !== classId) return broken(MCG_BROKEN_REASONS.FOREIGN_CLASS, list)
    }
  }

  const known = new Set<string>(MCG_PROFILE.keys)
  const unknownKeys = Object.keys(root)
    .filter(key => !known.has(key))
    .slice(0, UNKNOWN_KEYS_LIMIT)

  return { verdict: 'myclassgame', root, profile: MCG_PROFILE.date, missingLists, unknownKeys }
}
