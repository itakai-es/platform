/**
 * Topes de largo de lo que se escribe en misiones, enigmas y la guía de la
 * clase: espejo de `api/src/utils/design-rules.ts`, para poner el mismo
 * `maxlength` en los campos. La API cuenta caracteres y el navegador, unidades
 * de UTF-16 (un emoji, dos): el campo nunca deja escribir más de lo que la API
 * guarda.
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
