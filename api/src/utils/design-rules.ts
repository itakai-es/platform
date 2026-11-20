import { ValidationError } from './errors.js'

/**
 * Reglas del contenido de diseño de una clase que comparten la API y el
 * formato del archivo de una clase (`modules/portability/format`): los
 * topes de largo de lo que se escribe en misiones, enigmas y la guía, y las
 * listas cerradas de los campos que en la base son un texto libre (tipo y uso
 * de un objeto de la tienda, tipo de comportamiento, rareza y categoría de una
 * insignia).
 *
 * Los topes son holgados (decisión 7 del bloque 7): en desarrollo, el título de
 * misión más largo tiene 98 caracteres, la descripción de misión 1949, la de
 * enigma 252, la guía 2298 y los objetivos son 3 como mucho, de 80. No estorban
 * a nadie y cortan lo que no es una clase: un archivo manipulado que llenaría
 * la base. El navegador tiene el espejo en `app/app/utils/design-limits.ts`,
 * para poner el mismo `maxlength` en los campos.
 *
 * Se cuentan caracteres, no unidades de UTF-16, como en los topes de la clase
 * (`CLASS_TEXT_LIMITS`): un emoji cuenta como uno.
 */

export const MISSION_TEXT_LIMITS = {
  title: 200,
  description: 50_000,
} as const

export const ENIGMA_TEXT_LIMITS = {
  title: 200,
  description: 50_000,
  /** Cuántos objetivos puede tener un enigma. */
  objectives: 50,
  /** Caracteres de cada objetivo. */
  objective: 500,
} as const

export const GUIDE_TEXT_LIMIT = 50_000

/** Los de la tienda y los comportamientos, que ya tenían tope antes del bloque 7. */
export const SHOP_ITEM_TEXT_LIMITS = { name: 60, description: 200 } as const
export const BEHAVIOR_TEXT_LIMITS = { name: 60, description: 200 } as const

/** `reward` se compra con monedas; `power` también, y se usa gastando maná. */
export const SHOP_ITEM_KINDS = ['reward', 'power'] as const
/** `single` se gasta al canjearlo; `unlimited` se queda. Solo en las recompensas. */
export const SHOP_ITEM_USAGES = ['single', 'unlimited'] as const
export const BEHAVIOR_KINDS = ['positive', 'negative'] as const
export const BADGE_RARITIES = ['common', 'rare', 'epic', 'legendary'] as const
/** Las del sistema usan `xp`, `level` y `missions`; las de docente, `missions`. */
export const BADGE_CATEGORIES = ['missions', 'streak', 'xp', 'social', 'level'] as const

/** Caracteres de `value` (un emoji, uno). */
export function charLength(value: string): number {
  return Array.from(value).length
}

/** ¿Cabe `value` en `max` caracteres? Con menos unidades que el tope ya cabe: solo se cuentan los largos. */
export function fitsChars(value: string, max: number): boolean {
  return value.length <= max || charLength(value) <= max
}

/** `value` cortado a `max` caracteres, sin partir ninguno. */
export function clipChars(value: string, max: number): string {
  return fitsChars(value, max) ? value : Array.from(value).slice(0, max).join('')
}

/** Un 400 si `value` es un texto de más de `max` caracteres; `label` dice cuál. */
export function assertTextWithin(value: unknown, max: number, label: string): void {
  if (typeof value === 'string' && !fitsChars(value, max)) {
    throw new ValidationError(`${label} no puede pasar de ${max.toLocaleString('es-ES')} caracteres.`)
  }
}

/**
 * Los textos que llegan para guardar en una misión, con su tope: un 400 que
 * dice qué campo y cuánto cabe. Lo comprueba el servicio, no la ruta: hay dos
 * familias de rutas que crean y editan misiones (`/missions` y
 * `/teacher/missions`). Lo que no llega, o no es un texto, no se mira aquí.
 */
export function assertMissionTexts(data: { title?: unknown; description?: unknown }): void {
  assertTextWithin(data.title, MISSION_TEXT_LIMITS.title, 'El título de la misión')
  assertTextWithin(data.description, MISSION_TEXT_LIMITS.description, 'La descripción de la misión')
}

/** Los de un enigma, con sus objetivos: cuántos y el largo de cada uno. */
export function assertEnigmaTexts(data: {
  title?: unknown
  description?: unknown
  objectives?: unknown
}): void {
  assertTextWithin(data.title, ENIGMA_TEXT_LIMITS.title, 'El título del enigma')
  assertTextWithin(data.description, ENIGMA_TEXT_LIMITS.description, 'La descripción del enigma')
  if (!Array.isArray(data.objectives)) return
  if (data.objectives.length > ENIGMA_TEXT_LIMITS.objectives) {
    throw new ValidationError(
      `Un enigma no puede tener más de ${ENIGMA_TEXT_LIMITS.objectives} objetivos.`
    )
  }
  for (const objective of data.objectives) {
    assertTextWithin(objective, ENIGMA_TEXT_LIMITS.objective, 'Cada objetivo')
  }
}
