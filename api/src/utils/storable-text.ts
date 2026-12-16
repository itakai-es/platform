/**
 * Textos que llegan de fuera (el archivo de una clase, una copia de MyClassGame)
 * listos para guardarlos en la base: sin caracteres de control y sin medios
 * caracteres sueltos.
 *
 * Postgres no admite el NUL (`\u0000`) en una columna de texto ni en `jsonb`, y
 * `jsonb` tampoco admite medio carácter suelto (un sustituto de UTF-16 sin su
 * pareja: medio emoji, `\ud83d` en un JSON). Un archivo puede traer los dos: si
 * pasaran del lector, el análisis saldría bien y la creación de la clase
 * fallaría (o guardaría otra cosa que lo enseñado). Se quitan al leerlo, en un
 * solo sitio, para que la vista previa y la clase creada digan lo mismo.
 */

/** Medio carácter suelto: un sustituto alto sin el bajo detrás, o uno bajo sin el alto delante. */
export const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

/** Caracteres de control, el NUL incluido, menos el tabulador y los saltos de línea. */
export const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g

/** `value` sin caracteres de control (salvo tabulador y saltos) ni medios caracteres sueltos. */
export function storableText(value: string): string {
  return value.replace(CONTROL_CHARS, '').replace(LONE_SURROGATE, '')
}

/**
 * Una copia de `value` (JSON) con cada texto, también las claves, pasado por
 * `storableText`. Para lo que va a una columna `jsonb` (el historial de una
 * clase). Recorre como mucho `maxDepth` niveles; lo de más abajo se queda en null.
 */
export function storableJson<T>(value: T, maxDepth = 32): T {
  const walk = (item: unknown, depth: number): unknown => {
    if (typeof item === 'string') return storableText(item)
    if (item === null || typeof item !== 'object') return item
    if (depth >= maxDepth) return null
    if (Array.isArray(item)) return item.map(inner => walk(inner, depth + 1))
    return Object.fromEntries(
      Object.entries(item).map(([key, inner]) => [storableText(key), walk(inner, depth + 1)])
    )
  }
  return walk(value, 0) as T
}
