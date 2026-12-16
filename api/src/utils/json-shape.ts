/**
 * Cuántas piezas tiene un JSON, sin leerlo: lo que más memoria gasta al leer
 * uno (`JSON.parse`) es la cantidad de listas, objetos y valores, no sus bytes.
 * 16 MB de `[[],[],…]` son unos cinco millones de listas vacías y más de 200 MB
 * de memoria. Recorre el texto una vez, sin contar lo de dentro de los textos,
 * y para en cuanto pasa de un tope.
 */

export interface JsonShapeLimits {
  /** Listas y objetos (`[` y `{`). */
  containers: number
  /** Valores, por sus comas: una lista de N valores lleva N − 1. */
  values: number
}

/** El tope que pasa `text` (`containers` o `values`), o null si cabe en los dos. */
export function jsonShapeOverflow(text: string, limits: JsonShapeLimits): keyof JsonShapeLimits | null {
  let containers = 0
  let commas = 0
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (inString) {
      if (escaped) escaped = false
      else if (c === 0x5c) escaped = true
      else if (c === 0x22) inString = false
      continue
    }
    if (c === 0x22) inString = true
    else if (c === 0x5b || c === 0x7b) {
      if (++containers > limits.containers) return 'containers'
    } else if (c === 0x2c) {
      if (++commas > limits.values) return 'values'
    }
  }
  return null
}
