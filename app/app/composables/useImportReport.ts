import type { Component } from 'vue'
import { ArrowPathIcon, ExclamationTriangleIcon, MinusCircleIcon } from '@heroicons/vue/24/outline'
import type { ReviewListGroup } from '~/components/molecules/ImportReviewList.vue'
import type { StatusTone } from '~/components/atoms/StatusLine.vue'
import type { ImportError, ReviewDetail, ReviewItem } from '~/types/transfer.types'
import { groupReport, omittedCount, reviewCount, type ReviewGroupKey } from '~/utils/import-report'
import { resolveDateLocale } from '~/utils/notifications'
import { formatNumber, formatSizeLimit } from '~/utils/number-format'
import { IMPORT_MAX_BYTES } from '~/utils/import-upload'

/**
 * Los textos de importar una clase: cada aviso del informe de revisión y cada
 * motivo por el que un archivo no se puede importar, en el idioma de quien
 * mira. La API solo da códigos con sus datos (`detail`); aquí se ponen las
 * cifras (con los separadores del idioma), las fechas y los plurales. Un
 * código sin texto sale con uno general, nunca con su clave.
 */

/** El dato de `detail` que decide el plural de cada aviso; los demás no tienen. */
const PLURAL_BY: Record<string, string> = {
  teachers_not_imported: 'teachers',
  schedule_past: 'slots',
  mcg_completion_bonus: 'missions',
  mcg_levels_curve: 'tiers',
  mcg_levels_dropped: 'count',
  mcg_hp_scale_invalid: 'behaviors',
  mcg_xp_off_scale: 'enigmas',
  mcg_rubric_as_objectives: 'enigmas',
  mcg_missions_locked: 'missions',
  mcg_energy_as_mana: 'powers',
  mcg_min_level_dropped: 'items',
  mcg_behavior_category: 'behaviors',
  mcg_students_not_imported: 'count',
  mcg_tasks_orphaned: 'count',
}

/** Las listas (objetivos, etiquetas): su tope es de elementos, no de caracteres. */
const LIST_FIELDS = new Set(['objectives', 'tags'])

/** Para qué se usaba un fichero del archivo (`detail.use`), con el nombre que ya tiene en la app. */
const FILE_USE_KEYS: Record<string, string> = {
  cover: 'teacher.classes.import.fields.backgroundImage',
  document: 'teacher.classes.import.entities.documents',
  badge: 'teacher.classes.import.entities.badges',
}

const GROUP_LOOK: Record<ReviewGroupKey, { tone: StatusTone; icon: Component }> = {
  review: { tone: 'warning', icon: ExclamationTriangleIcon },
  adjusted: { tone: 'info', icon: ArrowPathIcon },
  skipped: { tone: 'neutral', icon: MinusCircleIcon },
}

export function useImportReport() {
  const { t, te, locale } = useI18n()

  const num = (value: unknown) =>
    typeof value === 'number' ? formatNumber(value, locale.value) : String(value ?? '')

  const formatDate = (value: unknown) => {
    const date = new Date(String(value))
    if (Number.isNaN(date.getTime())) return ''
    return new Intl.DateTimeFormat(resolveDateLocale(locale.value), { dateStyle: 'medium' }).format(
      date
    )
  }

  /** Los datos de un aviso listos para el texto: los números, con los separadores del idioma. */
  function paramsOf(detail: ReviewDetail | null | undefined): Record<string, string> {
    const params: Record<string, string> = {}
    for (const [key, value] of Object.entries(detail ?? {})) params[key] = num(value)
    return params
  }

  /** Un texto con plural si el aviso lo tiene. */
  function choose(key: string, params: Record<string, string>, by: unknown) {
    const choice = Number(by)
    return Number.isFinite(choice) ? t(key, params, choice) : t(key, params)
  }

  /** El texto de un aviso del informe. */
  function itemText(item: ReviewItem): string {
    const { code } = item
    const detail = item.detail ?? {}
    const key = `teacher.classes.import.codes.${code}`
    if (!te(key)) return t(`teacher.classes.import.codes.unknown`)
    const params = paramsOf(detail)

    if (code === 'deadline_past') {
      const date = formatDate(detail.deadline)
      return date ? t(key, { date }) : t(`teacher.classes.import.codes_extra.deadline_past_any`)
    }
    // Un fichero que descomprimido ocuparía mucho más de lo que pesa: sospechoso.
    if (code === 'file_too_large' && detail.reason === 'compression') {
      return t(`teacher.classes.import.codes_extra.file_too_large_compression`)
    }
    if (code === 'text_clipped' && LIST_FIELDS.has(String(detail.field))) {
      return t(`teacher.classes.import.codes_extra.text_clipped_list`, params)
    }
    if (code === 'mcg_images_not_imported') {
      const parts = [t(key, params)]
      if (detail.cover === true) parts.push(t(`teacher.classes.import.codes_extra.images_cover`))
      const missions = Number(detail.missions)
      if (missions > 0)
        parts.push(t(`teacher.classes.import.codes_extra.images_missions`, params, missions))
      return parts.join(' ')
    }
    const by = PLURAL_BY[code]
    return by ? choose(key, params, detail[by]) : t(key, params)
  }

  /** Cómo se llama un dato de la clase (`title`, `levelConfig.tiers.title`…), si lo conocemos. */
  function fieldLabel(field: unknown): string | undefined {
    if (typeof field !== 'string' || !field) return undefined
    const key = `teacher.classes.import.fields.${field.replace(/\./g, '_')}`
    return te(key) ? t(key) : undefined
  }

  const quoted = (value: unknown) =>
    typeof value === 'string' && value.trim() ? `«${value.trim()}»` : undefined

  /**
   * Dónde está el aviso, en una línea: en qué (misión, enigma, tienda…), su
   * título si la API lo da (`detail.title`: el de la misión, el enigma, el
   * comportamiento, el artículo o el fichero, nunca de personas), el campo y,
   * de un fichero, para qué se usaba. Nunca un nombre técnico tal cual: un
   * campo que no conocemos (de una versión más nueva, por ejemplo) no sale.
   */
  function itemContext(item: ReviewItem): string | undefined {
    const detail = item.detail ?? {}
    const parts: string[] = []
    const entityKey = `teacher.classes.import.entities.${item.entity ?? ''}`
    if (item.entity && te(entityKey)) parts.push(t(entityKey))
    const title = quoted(detail.title)
    if (title) parts.push(title)
    const label = fieldLabel(detail.field ?? detail.entry)
    if (label) parts.push(label)
    // Un fichero del archivo: para qué se usaba (portada, documento, insignia) y,
    // sin título, el nombre con el que se subió.
    const use = detail.use
    if (typeof use === 'string' && use in FILE_USE_KEYS) parts.push(t(FILE_USE_KEYS[use]!))
    const fileName = title ? undefined : quoted(detail.fileName)
    if (fileName) parts.push(fileName)
    // El valor que no está en las listas (una asignatura de otra instalación), tal cual.
    const value = item.code === 'class_metadata_unknown' ? quoted(detail.value) : undefined
    if (value) parts.push(value)
    return parts.length ? parts.join(' · ') : undefined
  }

  /** «… · 3 veces» detrás del contexto, si el aviso sale más de una vez igual. */
  function withTimes(context: string | undefined, times: number): string | undefined {
    if (times <= 1) return context
    const many = t(`teacher.classes.import.report.times`, { count: num(times) }, times)
    return context ? `${context} · ${many}` : many
  }

  /**
   * El informe en sus grupos, con sus textos, para `ImportReviewList`. Los
   * avisos que se leen igual (mismo texto y mismo sitio) van en una línea con
   * cuántas veces salen: dos listas que faltan en una copia, por ejemplo.
   */
  function groupsOf(items: readonly ReviewItem[]): ReviewListGroup[] {
    return groupReport(items).map(group => {
      const lines = new Map<
        string,
        { code: string; text: string; context?: string; times: number }
      >()
      for (const { item, times } of group.items) {
        const text = itemText(item)
        const context = itemContext(item)
        const key = `${text}\u0000${context ?? ''}`
        const seen = lines.get(key)
        if (seen) seen.times += times
        else lines.set(key, { code: item.code, text, context, times })
      }
      return {
        key: group.key,
        label: t(`teacher.classes.import.report.groups.${group.key}`),
        ...GROUP_LOOK[group.key],
        count: group.count,
        items: [...lines.values()].map((line, index) => ({
          key: `${group.key}-${index}`,
          code: line.code,
          text: line.text,
          context: withTimes(line.context, line.times),
        })),
      }
    })
  }

  /** «Para revisar: 3 · Adaptado a ITAKAI: 8 · No se ha traído: 12». */
  function summaryOf(groups: readonly ReviewListGroup[]): string {
    return groups
      .map(group =>
        t(`teacher.classes.import.report.group_count`, {
          group: group.label,
          count: num(group.count),
        })
      )
      .join(' · ')
  }

  /** La línea de los avisos que no han cabido en el informe, si los hay. */
  function footnoteOf(items: readonly ReviewItem[]): string | undefined {
    const omitted = omittedCount(items)
    return omitted > 0
      ? t(`teacher.classes.import.codes.report_truncated`, { omitted: num(omitted) }, omitted)
      : undefined
  }

  /** «Requiere revisión (N)», o que no hay nada por revisar. */
  function reviewTitle(items: readonly ReviewItem[]): string {
    const count = reviewCount(items)
    return t(`teacher.classes.import.report.title`, { count: num(count) }, count)
  }

  /**
   * Por qué no se puede importar el archivo, o por qué ha fallado una subida o
   * la creación de la clase. Los códigos de la lectura (`EXPORT_*`, `MCG_*`),
   * los de la subida y los de los topes de cada persona; uno desconocido (o
   * ninguno), `fallback` o el texto general.
   */
  function rejectText(error: ImportError | null | undefined, fallback?: string): string {
    const unknown = () => fallback ?? t('teacher.classes.import.rejects.unknown')
    if (!error) return unknown()
    const detail = error.detail ?? {}
    const params = paramsOf(detail)
    switch (error.code) {
      case 'TRANSFER_IN_PROGRESS':
        return t('teacher.classes.export.errors.in_progress')
      case 'TRANSFER_DAILY_LIMIT':
        return t('teacher.classes.export.errors.daily_limit')
      case 'IMPORT_TOO_LARGE':
        return t(`teacher.classes.import.rejects.IMPORT_TOO_LARGE`, {
          max: formatSizeLimit(IMPORT_MAX_BYTES, locale.value),
        })
      case 'MCG_NOT_RECOGNIZED': {
        const reasonKey = `teacher.classes.import.rejects_mcg.${String(detail.reason ?? '')}`
        return te(reasonKey) ? t(reasonKey) : t('teacher.classes.import.rejects.MCG_NOT_RECOGNIZED')
      }
      case 'EXPORT_ZIP_INVALID': {
        const reasonKey = `teacher.classes.import.rejects_zip.${String(detail.reason ?? '')}`
        return te(reasonKey) ? t(reasonKey) : t('teacher.classes.import.rejects.EXPORT_ZIP_INVALID')
      }
      // La subida ya no está: cancelada, abandonada o cerrada por la API.
      case 'IMPORT_NOT_UPLOADING':
      case 'IMPORT_UPLOAD_MISSING':
      case 'UPLOAD_ABANDONED':
      case 'CANCELLED':
        return t('teacher.classes.import.rejects.IMPORT_GONE')
    }
    const key = `teacher.classes.import.rejects.${error.code}`
    return te(key) ? t(key, params) : unknown()
  }

  return {
    itemText,
    itemContext,
    groupsOf,
    summaryOf,
    footnoteOf,
    reviewTitle,
    rejectText,
  }
}
