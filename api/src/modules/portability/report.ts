import { clipChars } from '../../utils/design-rules.js'
import { ValidationError } from '../../utils/errors.js'

/**
 * Los códigos de importar una clase desde un archivo, en un solo sitio: los
 * avisos del informe de revisión (`REVIEW_CODES`) y los motivos por los que un
 * archivo no se puede importar (`REJECT_CODES`). La API solo da códigos; los
 * textos, en los diez idiomas, los pone el navegador. Lo usan el lector del
 * formato (`format/parse.ts`), el guardado de los ficheros del archivo
 * (entregas 5 y 6), las diferencias entre instalaciones (entrega 8) y el
 * conversor de MyClassGame (entrega 9): un solo informe para las tres vías de
 * C1, C2 y C3.
 */

/**
 * Lo que hay que mirar en una clase importada: llega distinto de como estaba,
 * o hay algo que conviene revisar. Un aviso nunca impide importar.
 */
export const REVIEW_CODES = {
  /** Una misión con fecha límite que ya ha pasado. `detail.deadline`. */
  DEADLINE_PAST: 'deadline_past',
  /** Un texto más largo que su tope, recortado. `detail.field` y `detail.max`. */
  TEXT_CLIPPED: 'text_clipped',
  /** Ajustes, niveles, ranking u horario corregidos por sus normas. `detail.field`. */
  SETTING_ADJUSTED: 'setting_adjusted',
  /** Un valor de una fila recolocado (el coste de una pista). `detail.field`. */
  VALUE_ADJUSTED: 'value_adjusted',
  /** Un campo o un fichero de una versión más nueva del formato, ignorado. `detail.field` o `detail.entry`. */
  NEWER_VERSION_FIELD: 'newer_version_field',
  /** Una insignia de más en una misión (va una por misión), descartada. `detail.missionId`. */
  BADGE_EXTRA: 'badge_extra',
  /** Una misión que se hacía por equipos: los equipos no viajan y llega individual. */
  TEAM_MISSION: 'team_mission',
  /**
   * La clase la daba más de una persona: se la queda quien importa y el resto
   * del profesorado no viene. `detail.teachers`, cuántas la daban en el origen.
   */
  TEACHERS_NOT_IMPORTED: 'teachers_not_imported',
  /** Tramos del horario que ya han terminado. `detail.slots`. */
  SCHEDULE_PAST: 'schedule_past',
  /** El mapa de misiones (beta) llega encendido. */
  MISSION_MAP_ON: 'mission_map_on',
  /** El archivo era de un formato más viejo y se ha actualizado. `detail.from`. */
  FORMAT_UPGRADED: 'format_upgraded',

  // ---- Ficheros (los usan las entregas 5, 6 y 8) ----

  /** El fichero ya faltaba en la clase de origen al exportarla. `detail.field`. */
  FILE_MISSING_IN_SOURCE: 'file_missing_in_source',
  /** El manifiesto lo nombra, pero no viene en el archivo. */
  FILE_MISSING_IN_ARCHIVE: 'file_missing_in_archive',
  /** No cuadra con su huella (sha256). */
  FILE_HASH_MISMATCH: 'file_hash_mismatch',
  /** Su contenido no es del tipo que dice (por su firma), o no es de un tipo admitido ahí. */
  FILE_TYPE_MISMATCH: 'file_type_mismatch',
  /** Pasa del tope de tamaño de un fichero. */
  FILE_TOO_LARGE: 'file_too_large',
  /** Una dirección de fuera donde solo vale un fichero de la plataforma: se quita, nunca se descarga. */
  FILE_EXTERNAL_REMOVED: 'file_external_removed',
  /** Una ruta del propio frontend que esta instalación no conoce: se quita. */
  FILE_STATIC_UNKNOWN: 'file_static_unknown',
  /** Un documento de tipo enlace que apunta a la instalación de origen. */
  DOCUMENT_LINK_TO_SOURCE: 'document_link_to_source',
  /** La imagen de una insignia no pasa el filtro de SVG: llega sin imagen. */
  BADGE_IMAGE_REJECTED: 'badge_image_rejected',
  /** Un metadato de la clase (asignatura, nivel…) que no está en las listas de esta instalación. */
  CLASS_METADATA_UNKNOWN: 'class_metadata_unknown',
  /** Esta instalación no tiene la IA configurada. */
  AI_NOT_CONFIGURED: 'ai_not_configured',

  // ---- El propio informe ----

  /**
   * El informe ha llegado a su tope (`REVIEW_ITEMS_LIMIT`) y el resto de avisos
   * no se guarda con su detalle, solo se cuenta. Va siempre el último.
   * `detail.omitted`, cuántos se han omitido en total, y por cada código
   * omitido (`detail.text_clipped`…), cuántos de ese.
   */
  REPORT_TRUNCATED: 'report_truncated',
} as const

export type ReviewCode = (typeof REVIEW_CODES)[keyof typeof REVIEW_CODES]

/** Datos de un aviso para el texto del navegador: cifras, nombres de campo y fechas, nunca frases. */
export type ReviewDetail = Record<string, string | number | boolean | null>

/**
 * Un aviso del informe: qué (`code`), en qué fichero de datos (`entity`:
 * `class`, `missions`, `enigmas`…, `manifest` o `files`), en qué fila (`ref`,
 * su id local en el archivo) y con qué datos (`detail`).
 */
export interface ReviewItem {
  code: ReviewCode
  entity: string | null
  ref: string | null
  detail: ReviewDetail | null
}

/**
 * Cuántos avisos guarda un informe con su detalle. Los de más solo se cuentan
 * (`REPORT_TRUNCATED`): un archivo con 12 000 enigmas recortados daba 24 000
 * avisos, 2,3 MB guardados en la tarea y enviados al navegador.
 */
export const REVIEW_ITEMS_LIMIT = 500

/** Caracteres de cada texto de un aviso (`entity`, `ref` y los de `detail`). */
export const REVIEW_TEXT_LIMIT = 200

/** Caracteres de control, el NUL incluido: `jsonb` no admite `\u0000`. */
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/g
/** Medio carácter suelto (UTF-16 mal formado): `jsonb` tampoco lo admite. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

/**
 * Un texto de un aviso listo para guardar: sin caracteres de control ni medios
 * caracteres sueltos, y con `REVIEW_TEXT_LIMIT` caracteres como mucho. Puede
 * venir del archivo (un nombre de campo, una ruta, un id), así que no se fía.
 */
export function cleanReviewText(value: string): string {
  // Primero, un trozo con margen: no se limpia un texto enorme entero para quedarse con 200.
  const head = value.length > REVIEW_TEXT_LIMIT * 2 ? value.slice(0, REVIEW_TEXT_LIMIT * 2) : value
  return clipChars(head.replace(LONE_SURROGATE, '').replace(CONTROL_CHARS, ''), REVIEW_TEXT_LIMIT)
}

const cleanOrNull = (value: string | null) => (value === null ? null : cleanReviewText(value))

function cleanDetail(detail: ReviewDetail | null): ReviewDetail | null {
  if (!detail) return null
  const clean: ReviewDetail = {}
  for (const [key, value] of Object.entries(detail)) {
    clean[cleanReviewText(key)] = typeof value === 'string' ? cleanReviewText(value) : value
  }
  return clean
}

/**
 * Un informe que se va llenando: cada aviso, una vez, con sus textos limpios
 * (`cleanReviewText`). Guarda como mucho `REVIEW_ITEMS_LIMIT` con su detalle;
 * del resto solo cuenta cuántos hay de cada código, en un último aviso
 * `REPORT_TRUNCATED`.
 */
export class ReviewReport {
  readonly items: ReviewItem[] = []
  private readonly seen = new Set<string>()
  /** El detalle del aviso `REPORT_TRUNCATED`, una vez pasado el tope. */
  private omitted: ReviewDetail & { omitted: number } | null = null

  add(
    code: ReviewCode,
    entity: string | null,
    ref: string | null = null,
    detail: ReviewDetail | null = null
  ): void {
    const item: ReviewItem = {
      code,
      entity: cleanOrNull(entity),
      ref: cleanOrNull(ref),
      detail: cleanDetail(detail),
    }
    const key = JSON.stringify(item)
    if (this.seen.has(key)) return
    this.seen.add(key)
    if (this.items.length < REVIEW_ITEMS_LIMIT) {
      this.items.push(item)
      return
    }
    if (!this.omitted) {
      this.omitted = { omitted: 0 }
      this.items.push({ code: REVIEW_CODES.REPORT_TRUNCATED, entity: null, ref: null, detail: this.omitted })
    }
    this.omitted.omitted += 1
    const byCode = this.omitted[code]
    this.omitted[code] = (typeof byCode === 'number' ? byCode : 0) + 1
  }
}

/**
 * Por qué no se puede importar un archivo. Lo que no tiene arreglo nunca
 * entra: no se crea nada y se dice el motivo.
 */
export const REJECT_CODES = {
  /** Un nombre que no es del formato (ni `manifest.json` ni `data/<entidad>.json`). */
  ENTRY_UNEXPECTED: 'EXPORT_ENTRY_UNEXPECTED',
  /** Falta el manifiesto o un fichero de datos. */
  ENTRY_MISSING: 'EXPORT_ENTRY_MISSING',
  /** Un JSON que pasa de su tope de tamaño. */
  JSON_TOO_LARGE: 'EXPORT_JSON_TOO_LARGE',
  /** Un JSON que no se puede leer. */
  JSON_INVALID: 'EXPORT_JSON_INVALID',
  /** No es un archivo de una clase de Itakai. */
  NOT_AN_EXPORT: 'EXPORT_NOT_ITAKAI',
  /** La versión del formato no se entiende. */
  VERSION_INVALID: 'EXPORT_VERSION_INVALID',
  /** De una versión mayor más nueva: hay que actualizar la instalación. `detail.version`, `detail.supported`. */
  VERSION_TOO_NEW: 'EXPORT_VERSION_TOO_NEW',
  /** De una versión mayor más vieja que ya no se sabe actualizar. */
  VERSION_UNSUPPORTED: 'EXPORT_VERSION_UNSUPPORTED',
  /** Un campo con un tipo o una forma que no es la del formato. */
  STRUCTURE_INVALID: 'EXPORT_STRUCTURE_INVALID',
  /** Un campo que el formato no tiene (en la misma versión o en una más vieja). */
  FIELD_UNKNOWN: 'EXPORT_FIELD_UNKNOWN',
  /** Un valor fuera de su lista cerrada (estado, rareza, tipo…). */
  ENUM_UNKNOWN: 'EXPORT_ENUM_UNKNOWN',
  /** Más filas o elementos de los que admite el formato. */
  LIMIT_EXCEEDED: 'EXPORT_LIMIT_EXCEEDED',
  /** Dos filas con el mismo id en un fichero. */
  ID_DUPLICATE: 'EXPORT_ID_DUPLICATE',
  /** Una referencia a una fila o a un fichero que no está. */
  REFERENCE_BROKEN: 'EXPORT_REFERENCE_BROKEN',
  /** Los recuentos del manifiesto no cuadran con los datos. */
  COUNT_MISMATCH: 'EXPORT_COUNT_MISMATCH',
  /** Una misión que se pide a sí misma. */
  PREREQUISITE_SELF: 'EXPORT_PREREQUISITE_SELF',
  /** El mismo requisito dos veces. */
  PREREQUISITE_DUPLICATE: 'EXPORT_PREREQUISITE_DUPLICATE',
  /** Una misión que pide más de las que admite el mapa. */
  PREREQUISITE_LIMIT: 'EXPORT_PREREQUISITE_LIMIT',
  /** Requisitos en círculo. */
  PREREQUISITE_CYCLE: 'EXPORT_PREREQUISITE_CYCLE',
  /** Una misión con más pistas de las que admite. */
  HINT_LIMIT: 'EXPORT_HINT_LIMIT',
  /** Un fichero que se usa a la vez como documento (privado) y como imagen (pública). */
  FILE_USE_MIXED: 'EXPORT_FILE_USE_MIXED',
} as const

export type RejectCode = (typeof REJECT_CODES)[keyof typeof REJECT_CODES]

/**
 * Un archivo que no se puede importar: un 400 con su código, el fichero de
 * datos (`entity`), la fila (`ref`) y dónde (`detail.path`). El mensaje es para
 * los registros; lo que ve quien importa lo pone el navegador por el código.
 */
export class ImportRejectedError extends ValidationError {
  readonly entity: string | null
  readonly ref: string | null
  readonly detail: ReviewDetail | null

  constructor(
    code: RejectCode,
    entity: string | null = null,
    ref: string | null = null,
    detail: ReviewDetail | null = null
  ) {
    // Limpios como los avisos: pueden venir del archivo y acabar en los registros o en la tarea.
    entity = cleanOrNull(entity)
    ref = cleanOrNull(ref)
    detail = cleanDetail(detail)
    const where = [entity, ref, detail?.path].filter(Boolean).join(' · ')
    super(`El archivo no se puede importar (${code}${where ? `: ${where}` : ''})`, code)
    this.name = 'ImportRejectedError'
    this.entity = entity
    this.ref = ref
    this.detail = detail
  }
}
