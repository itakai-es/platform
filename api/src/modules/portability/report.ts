import { clipChars } from '../../utils/design-rules.js'
import { ValidationError } from '../../utils/errors.js'
import { LONE_SURROGATE } from '../../utils/storable-text.js'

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
  /**
   * Pasa del tope de tamaño de un fichero. Con `detail.reason: 'compression'`,
   * descomprimido ocuparía mucho más de lo que pesa (ver `IMPORT_LIMITS.compressionRatio`).
   */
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

  // ---- MyClassGame: convertido con una regla (decisión 14), con su cálculo en `detail` ----
  // Las misiones `Grupal` usan `team_mission`, como las de un archivo de Itakai.

  /**
   * Itakai da XP al completar cada misión común y MyClassGame no: no se puede
   * quitar misión a misión. `detail.xp` (por misión), `detail.missions` y
   * `detail.total` (lo más que puede sumar cada estudiante).
   */
  MCG_COMPLETION_BONUS: 'mcg_completion_bonus',
  /**
   * Los niveles, con la curva de MyClassGame como niveles a medida: para pasar
   * del nivel n al siguiente, `round(baseXp × ratio^(n−1))`. `detail.baseXp`
   * (`levelXP`), `detail.ratio` (`levelXPRatio`), `detail.cap` (el nivel
   * máximo) y `detail.tiers` (cuántos títulos de nivel llegan).
   */
  MCG_LEVELS_CURVE: 'mcg_levels_curve',
  /** La curva de niveles no se puede leer (`levelXP` o `levelXPRatio`): llega la de serie de Itakai. */
  MCG_LEVELS_DEFAULT: 'mcg_levels_default',
  /** En MyClassGame el nivel se ponía a mano (`xpChangeLevel` apagado); en Itakai sale siempre de la XP. */
  MCG_LEVELS_MANUAL: 'mcg_levels_manual',
  /**
   * Títulos de nivel que no llegan: de un nivel por encima del máximo, con el
   * número ilegible o repetido. `detail.count` y `detail.cap`.
   */
  MCG_LEVELS_DROPPED: 'mcg_levels_dropped',
  /**
   * La vida que resta un comportamiento negativo, escalada a las 100 vidas de
   * Itakai: `round(points × 100 / iniHP)`. `detail.points` (en MyClassGame),
   * `detail.iniHP` (su vida inicial) y `detail.lives` (lo que resta en Itakai).
   */
  MCG_HP_SCALED: 'mcg_hp_scaled',
  /**
   * La vida inicial de MyClassGame (`iniHP`) no se puede leer: lo que restan
   * los comportamientos llega sin escalar. `detail.behaviors`, cuántos.
   */
  MCG_HP_SCALE_INVALID: 'mcg_hp_scale_invalid',
  /**
   * Monedas por XP (`CoinXP`): cada recompensa de XP da también
   * `round(xp × coins / xp)` monedas. `detail.coins` (`CoinsRel`), `detail.xp`
   * (`XPsRel`), `detail.enigmas` y `detail.behaviors` (a cuántos se ha puesto).
   */
  MCG_COINS_FROM_XP: 'mcg_coins_from_xp',
  /** Monedas por XP encendido, pero la relación no se puede leer: no se ponen monedas. */
  MCG_COINS_RATIO_INVALID: 'mcg_coins_ratio_invalid',
  /**
   * XP de enigmas que no está entre las del formulario (20, 40, 60, 80, 100):
   * llega tal cual. `detail.enigmas`, cuántos.
   */
  MCG_XP_OFF_SCALE: 'mcg_xp_off_scale',
  /**
   * La rúbrica de una tarea (`r1`…`r6`) llega como objetivos del enigma: en
   * Itakai se aprueba con un porcentaje. `detail.enigmas`, cuántos.
   */
  MCG_RUBRIC_AS_OBJECTIVES: 'mcg_rubric_as_objectives',
  /** Una tarea oculta: en Itakai los enigmas no se ocultan y llega visible. `detail.missionId`. */
  MCG_TASK_HIDDEN: 'mcg_task_hidden',
  /** Misiones que no veía el alumnado (`missionVisible` apagado): llegan bloqueadas. `detail.missions`. */
  MCG_MISSIONS_LOCKED: 'mcg_missions_locked',
  /** La energía de las cartas pasa a ser el maná de los poderes, y el maná llega encendido. `detail.powers`. */
  MCG_ENERGY_AS_MANA: 'mcg_energy_as_mana',
  /** Artículos y cartas que pedían un nivel mínimo: en Itakai no se pide. `detail.items`. */
  MCG_MIN_LEVEL_DROPPED: 'mcg_min_level_dropped',
  /** La categoría de cada comportamiento (`behaviourType`) va delante de su descripción. `detail.behaviors`. */
  MCG_BEHAVIOR_CATEGORY: 'mcg_behavior_category',
  /** Un nombre o un título vacío en MyClassGame: llega vacío y hay que ponérselo. `detail.field`. */
  MCG_NAME_EMPTY: 'mcg_name_empty',

  // ---- MyClassGame: no convertido, con cuántos había ----

  /** El alumnado no se trae (decisión 15): se crea en «Crear cuentas». `detail.count`, cuántas personas. */
  MCG_STUDENTS_NOT_IMPORTED: 'mcg_students_not_imported',
  /**
   * Las imágenes (Cloudinary) no se traen ni se descargan (decisión 16).
   * `detail.count` (las de la lista de imágenes), `detail.cover` (si la clase
   * tenía portada) y `detail.missions` (misiones con imagen).
   */
  MCG_IMAGES_NOT_IMPORTED: 'mcg_images_not_imported',
  /** Las insignias de la clase: en Itakai son de cada misión y no se dan a mano. `detail.count`. */
  MCG_BADGES_NOT_IMPORTED: 'mcg_badges_not_imported',
  /** Los equipos (`groups`) no viajan. `detail.count`. */
  MCG_TEAMS_NOT_IMPORTED: 'mcg_teams_not_imported',
  /** Los eventos aleatorios: la ruleta de Itakai elige personas, no eventos. `detail.count`. */
  MCG_EVENTS_NOT_IMPORTED: 'mcg_events_not_imported',
  /** Los villanos: Itakai no los tiene. `detail.count`. */
  MCG_VILLAIN_NOT_IMPORTED: 'mcg_villain_not_imported',
  /** Las penalizaciones al perder la vida (`convictions`): Itakai no las tiene. `detail.count`. */
  MCG_CONVICTIONS_NOT_IMPORTED: 'mcg_convictions_not_imported',
  /** Los cromos: Itakai no los tiene. `detail.count` (cromos) y `detail.types` (tipos de cromo). */
  MCG_STICKERS_NOT_IMPORTED: 'mcg_stickers_not_imported',
  /** Las notas de cada tarea (`challengesXP`): son progreso del alumnado. `detail.count`. */
  MCG_GRADES_NOT_IMPORTED: 'mcg_grades_not_imported',
  /** El historial de comportamientos aplicados: es del alumnado. `detail.count`. */
  MCG_BEHAVIOR_LOG_NOT_IMPORTED: 'mcg_behavior_log_not_imported',
  /** Preguntas y cuestionarios: sin equivalente. `detail.questions` y `detail.quizzes`. */
  MCG_QUIZZES_NOT_IMPORTED: 'mcg_quizzes_not_imported',
  /** Las frases: sin equivalente. `detail.count`. */
  MCG_QUOTES_NOT_IMPORTED: 'mcg_quotes_not_imported',
  /**
   * Datos personales que se descartan al leer y nunca se guardan: diario,
   * cuaderno, chats y avisos. `detail.diary`, `detail.notebook`,
   * `detail.chats` y `detail.notifications`, cuántos de cada.
   */
  MCG_PERSONAL_DATA_NOT_IMPORTED: 'mcg_personal_data_not_imported',
  /**
   * Los nombres propios de la moneda, la XP o la vida: Itakai no los tiene.
   * `detail.coins`, `detail.xp` y `detail.hp`, cuáles tenían nombre.
   */
  MCG_CUSTOM_WORDS_NOT_IMPORTED: 'mcg_custom_words_not_imported',
  /** La clase estaba archivada en MyClassGame: llega sin archivar. */
  MCG_CLASS_WAS_ARCHIVED: 'mcg_class_was_archived',
  /** Tareas de un reto que no está en la copia: no llegan. `detail.count`. */
  MCG_TASKS_ORPHANED: 'mcg_tasks_orphaned',

  // ---- MyClassGame: la copia comparada con la forma conocida ----

  /** Una lista que la copia no trae: cuenta como vacía. `detail.list` y `detail.profile` (la forma conocida). */
  MCG_LIST_MISSING: 'mcg_list_missing',
  /** Una clave de la raíz que no conocemos (una versión más nueva): se ignora. `detail.key` y `detail.profile`. */
  MCG_UNKNOWN_KEY: 'mcg_unknown_key',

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

/** Caracteres de control, el NUL y los saltos incluidos: un aviso va en una línea. */
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/g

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
    // El aviso de omitidos, si ya lo hay, sigue el último.
    const kept = this.items.length - (this.omitted ? 1 : 0)
    if (kept < REVIEW_ITEMS_LIMIT) {
      this.items.splice(kept, 0, item)
      return
    }
    this.countOmitted(code, 1)
  }

  /**
   * Los avisos de otro informe (`items`, como los da `parseExport`), con el
   * tope de este: los que aquel ya había omitido siguen contados por su código.
   */
  addAll(items: readonly ReviewItem[]): void {
    for (const item of items) {
      if (item.code !== REVIEW_CODES.REPORT_TRUNCATED) {
        this.add(item.code, item.entity, item.ref, item.detail)
        continue
      }
      for (const [code, count] of Object.entries(item.detail ?? {})) {
        if (code !== 'omitted' && typeof count === 'number' && count > 0) this.countOmitted(code, count)
      }
    }
  }

  private countOmitted(code: string, count: number): void {
    if (!this.omitted) {
      this.omitted = { omitted: 0 }
      this.items.push({ code: REVIEW_CODES.REPORT_TRUNCATED, entity: null, ref: null, detail: this.omitted })
    }
    this.omitted.omitted += count
    const key = cleanReviewText(code)
    const byCode = this.omitted[key]
    this.omitted[key] = (typeof byCode === 'number' ? byCode : 0) + count
  }
}

/**
 * El título o el nombre de cada elemento del diseño que puede nombrar un aviso
 * (`entity` y `ref`): el de la misión, el enigma, la pista, el documento, la
 * insignia, el artículo o el poder de la tienda, el comportamiento, o el nombre
 * original de un fichero. Nunca nada de personas. Lo da el lector del formato
 * (`ParsedExport.titles`), que es por donde pasan los ZIP y MyClassGame.
 */
export type ReviewTitles = ReadonlyMap<string, string>

/** La clave de `ReviewTitles` de una fila: su fichero de datos y su id local. */
export const titleKey = (entity: string, ref: string) => `${entity}/${ref}`

/**
 * `items` con `detail.title` en cada aviso que habla de un elemento del
 * diseño (con `entity` y `ref`), para que la pantalla diga de cuál: el id local
 * del archivo no le dice nada a nadie. Con la misma limpieza y el mismo tope que
 * el resto del aviso. Se hace en un solo sitio, al acabar el informe.
 */
export function withTitles(items: readonly ReviewItem[], titles: ReviewTitles): ReviewItem[] {
  return items.map(item => {
    if (!item.entity || !item.ref || item.detail?.title !== undefined) return item
    const title = titles.get(titleKey(item.entity, item.ref))
    if (!title) return item
    return { ...item, detail: { ...(item.detail ?? {}), title: cleanReviewText(title) } }
  })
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
  /**
   * El ZIP no se puede abrir con seguridad (entrega 6). `detail.reason` (ver
   * `ZIP_INVALID_REASONS`): roto, con demasiadas entradas, demasiado grande,
   * con una entrada repetida, un enlace simbólico o una entrada cifrada.
   */
  ZIP_INVALID: 'EXPORT_ZIP_INVALID',

  // ---- Una copia de MyClassGame (C3) ----

  /**
   * No es una copia de MyClassGame (ni un archivo de Itakai). `detail.reason`:
   * `too_large`, `zip`, `students_csv` (el CSV del alumnado, que va a «Crear
   * cuentas»), `not_json` o `shape` (ver `MCG_NOT_REASONS`).
   */
  MCG_NOT_RECOGNIZED: 'MCG_NOT_RECOGNIZED',
  /**
   * Parece una copia de MyClassGame, pero está rota. `detail.reason` (ver
   * `MCG_BROKEN_REASONS`) y `detail.list`, la lista donde está el fallo.
   */
  MCG_BROKEN: 'MCG_BROKEN',
} as const

export type RejectCode = (typeof REJECT_CODES)[keyof typeof REJECT_CODES]

/** Por qué un ZIP no se puede abrir (`EXPORT_ZIP_INVALID`, en `detail.reason`). */
export const ZIP_INVALID_REASONS = {
  /** No es un ZIP que se pueda leer: roto, truncado, un ZIP64 mal formado, una entrada que no cuadra. */
  UNREADABLE: 'unreadable',
  /** Más entradas de las que admite el formato. `detail.max`. */
  TOO_MANY_ENTRIES: 'too_many_entries',
  /** Descomprimido, pasaría del tope del archivo. `detail.max` (bytes). */
  TOO_LARGE: 'too_large',
  /** Dos entradas con el mismo nombre. `detail.entry`. */
  DUPLICATE_ENTRY: 'duplicate_entry',
  /** Un enlace simbólico (o algo que no es un fichero normal). `detail.entry`. */
  SYMLINK: 'symlink',
  /** Una entrada cifrada. `detail.entry`. */
  ENCRYPTED: 'encrypted',
  /**
   * Sus ficheros, juntos, ocuparían descomprimidos más de `detail.max` veces
   * lo que pesan: unos pocos MB que llenarían el disco.
   */
  TOO_COMPRESSED: 'too_compressed',
} as const

export type ZipInvalidReason = (typeof ZIP_INVALID_REASONS)[keyof typeof ZIP_INVALID_REASONS]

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
