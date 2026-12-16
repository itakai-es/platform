/**
 * El informe de revisión de una clase importada (bloque 7): qué avisos cuentan,
 * cuántos son y cómo se agrupan. La API da solo códigos
 * (`api/src/modules/portability/report.ts`); los textos los pone
 * `useImportReport`. Sin Vue, para probarlo en Node.
 *
 * Tres grupos, para que se lea de un vistazo:
 *  - «Para revisar»: lo que conviene mirar o arreglar en la clase nueva (una
 *    fecha que ya ha pasado, un fichero que no ha llegado, un texto recortado…);
 *  - «Adaptado a ITAKAI»: lo que llega distinto porque se ha convertido con una
 *    regla (las de MyClassGame, un formato más viejo, unos ajustes corregidos);
 *  - «No se ha traído»: lo que no viaja (el alumnado de MyClassGame, sus
 *    imágenes, sus insignias…), con cuántos había.
 * Un código que no se conozca va a «Para revisar»: mejor de más que de menos.
 */
import type { ImportMode, ReviewItem } from '~/types/transfer.types'

export type ReviewGroupKey = 'review' | 'adjusted' | 'skipped'

export const REVIEW_GROUP_ORDER: readonly ReviewGroupKey[] = ['review', 'adjusted', 'skipped']

/** El aviso de una fecha límite que ya ha pasado: solo cuenta al restaurar con sus fechas. */
export const DEADLINE_PAST = 'deadline_past'

/** El último aviso, cuando el informe llega a su tope: cuántos más hay (`detail.omitted`). */
export const REPORT_TRUNCATED = 'report_truncated'

/** El alumnado de MyClassGame, que no se trae: su aviso lleva a «Crear cuentas». */
export const MCG_STUDENTS_NOT_IMPORTED = 'mcg_students_not_imported'

const ADJUSTED = new Set([
  'format_upgraded',
  'setting_adjusted',
  'value_adjusted',
  'mcg_levels_curve',
  'mcg_levels_manual',
  'mcg_hp_scaled',
  'mcg_coins_from_xp',
  'mcg_xp_off_scale',
  'mcg_rubric_as_objectives',
  'mcg_task_hidden',
  'mcg_missions_locked',
  'mcg_energy_as_mana',
  'mcg_min_level_dropped',
  'mcg_behavior_category',
  'mcg_class_was_archived',
])

const SKIPPED = new Set([
  'newer_version_field',
  'mcg_students_not_imported',
  'mcg_images_not_imported',
  'mcg_badges_not_imported',
  'mcg_teams_not_imported',
  'mcg_events_not_imported',
  'mcg_villain_not_imported',
  'mcg_convictions_not_imported',
  'mcg_stickers_not_imported',
  'mcg_grades_not_imported',
  'mcg_behavior_log_not_imported',
  'mcg_quizzes_not_imported',
  'mcg_quotes_not_imported',
  'mcg_personal_data_not_imported',
  'mcg_custom_words_not_imported',
  'mcg_tasks_orphaned',
  'mcg_list_missing',
  'mcg_unknown_key',
])

/** El grupo de un código. */
export function reviewGroupOf(code: string): ReviewGroupKey {
  if (ADJUSTED.has(code)) return 'adjusted'
  if (SKIPPED.has(code)) return 'skipped'
  return 'review'
}

/**
 * Los avisos que cuentan con ese modo. Las fechas límite ya pasadas solo
 * importan al restaurar la copia tal cual: como clase nueva llega sin fechas.
 * Sin modo (el informe de una clase ya creada), todos.
 */
export function reportForMode(items: readonly ReviewItem[], mode: ImportMode | null): ReviewItem[] {
  return mode === 'new' ? items.filter(item => item.code !== DEADLINE_PAST) : [...items]
}

/** Cuántos avisos se han quedado fuera del informe por su tope (`report_truncated`). */
export function omittedCount(items: readonly ReviewItem[]): number {
  const truncated = items.find(item => item.code === REPORT_TRUNCATED)
  const omitted = Number(truncated?.detail?.omitted ?? 0)
  return Number.isFinite(omitted) && omitted > 0 ? Math.floor(omitted) : 0
}

/** Cuántos avisos hay en total: cada uno, más los que no han cabido en el informe. */
export function noticeCount(items: readonly ReviewItem[]): number {
  return items.filter(item => item.code !== REPORT_TRUNCATED).length + omittedCount(items)
}

/**
 * Cuántas cosas hay por revisar: solo las del grupo «Para revisar», también
 * las que no han cabido en el informe (que se cuentan por código). Lo adaptado
 * y lo que no se ha traído se cuenta en el informe, pero no es trabajo
 * pendiente: el paso 3, el aviso de la clase y «Requiere revisión (N)» dicen
 * lo mismo.
 */
export function reviewCount(items: readonly ReviewItem[]): number {
  let count = 0
  for (const item of items) {
    if (item.code !== REPORT_TRUNCATED) {
      if (reviewGroupOf(item.code) === 'review') count++
      continue
    }
    for (const [code, value] of Object.entries(item.detail ?? {})) {
      const omitted = Number(value)
      if (code !== 'omitted' && Number.isFinite(omitted) && reviewGroupOf(code) === 'review') {
        count += Math.max(0, Math.floor(omitted))
      }
    }
  }
  return count
}

/** Un aviso, con cuántas veces sale igual (mismo código, sitio y datos, en otra fila). */
export interface CollapsedReviewItem {
  item: ReviewItem
  times: number
}

export interface ReviewGroup {
  key: ReviewGroupKey
  items: CollapsedReviewItem[]
  /** Cuántos avisos hay en el grupo, contando los repetidos. */
  count: number
}

/** La huella de un aviso sin su fila: dos así se leen igual. */
function sameText(item: ReviewItem): string {
  const detail = item.detail ?? {}
  const sorted = Object.keys(detail)
    .sort()
    .map(key => [key, detail[key]])
  return JSON.stringify([item.code, item.entity ?? null, sorted])
}

/**
 * Los avisos en sus grupos, en el orden de `REVIEW_GROUP_ORDER` y, dentro, en
 * el que los da la API. Los que solo cambian de fila se juntan en uno con
 * cuántas veces sale (doce títulos de enigma recortados son una línea, no
 * doce). Sin el de omitidos, que va aparte (`omittedCount`), ni grupos vacíos.
 */
export function groupReport(items: readonly ReviewItem[]): ReviewGroup[] {
  const groups = new Map<ReviewGroupKey, Map<string, CollapsedReviewItem>>()
  for (const item of items) {
    if (item.code === REPORT_TRUNCATED) continue
    const key = reviewGroupOf(item.code)
    let group = groups.get(key)
    if (!group) groups.set(key, (group = new Map()))
    const print = sameText(item)
    const seen = group.get(print)
    if (seen) seen.times++
    else group.set(print, { item, times: 1 })
  }
  return REVIEW_GROUP_ORDER.flatMap(key => {
    const group = groups.get(key)
    if (!group) return []
    const list = [...group.values()]
    return [{ key, items: list, count: list.reduce((sum, entry) => sum + entry.times, 0) }]
  })
}
