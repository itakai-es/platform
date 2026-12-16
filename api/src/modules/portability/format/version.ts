import { FORMAT_VERSION, FORMAT_VERSION_PATTERN } from './v1.js'

/**
 * Versiones del formato (decisión 8 del bloque 7): `mayor.menor`, la del
 * formato, no la de la app ni la del esquema de la base (esas van en el
 * manifiesto solo para informar).
 *
 * - Misma mayor y menor igual o más vieja: se lee en modo estricto.
 * - Misma mayor y menor más nueva (una instalación más al día): entra; lo que
 *   esta versión no conoce se quita y sale en el informe.
 * - Mayor más vieja: se actualiza paso a paso con `UPGRADERS` y entra.
 * - Mayor más nueva: se rechaza; hay que actualizar la instalación.
 *
 * La menor sube con un campo nuevo opcional (con `.default()` en el esquema);
 * la mayor, con un cambio que rompe, y entonces se añade aquí el actualizador
 * de la anterior. Ninguno se borra nunca.
 */

export interface FormatVersion {
  major: number
  minor: number
}

/**
 * `"1.0"` → `{ major: 1, minor: 0 }`, o null si no es una versión en su forma
 * única (`01.0` y `1.00` no lo son: ver `FORMAT_VERSION_PATTERN`).
 */
export function parseFormatVersion(value: unknown): FormatVersion | null {
  if (typeof value !== 'string') return null
  const match = FORMAT_VERSION_PATTERN.exec(value)
  if (!match) return null
  return { major: Number(match[1]), minor: Number(match[2]) }
}

export const formatVersionString = (v: FormatVersion) => `${v.major}.${v.minor}`

/** Cómo se lee un archivo de la versión `v` con esta. */
export type VersionPlan = 'strict' | 'newer-minor' | 'upgrade' | 'too-new'

export function versionPlan(v: FormatVersion, current: FormatVersion = FORMAT_VERSION): VersionPlan {
  if (v.major > current.major) return 'too-new'
  if (v.major < current.major) return 'upgrade'
  return v.minor > current.minor ? 'newer-minor' : 'strict'
}

/**
 * Un archivo tal como sale del JSON, antes de validarlo: el manifiesto y cada
 * fichero de datos por su entidad (`missions`…). Los actualizadores trabajan
 * sobre esto.
 */
export interface RawExport {
  manifest: Record<string, unknown>
  data: Record<string, unknown>
}

/**
 * Pasa un archivo de la mayor N a la N+1: una función pura sobre el JSON, que
 * deja `manifest.formatVersion` en `"<N+1>.0"`.
 */
export type Upgrader = (raw: RawExport) => RawExport

/**
 * Los actualizadores, por la mayor de la que parten. Vacío: la 1 es la
 * primera. El día que salga la 2, aquí va el de la 1 a la 2.
 */
export const UPGRADERS: ReadonlyMap<number, Upgrader> = new Map()

/**
 * `raw`, de la versión `from`, actualizado hasta la mayor de esta versión con
 * `upgraders`; o null si falta algún paso.
 */
export function upgradeExport(
  raw: RawExport,
  from: FormatVersion,
  upgraders: ReadonlyMap<number, Upgrader> = UPGRADERS,
  current: FormatVersion = FORMAT_VERSION
): RawExport | null {
  let doc = raw
  for (let major = from.major; major < current.major; major++) {
    const step = upgraders.get(major)
    if (!step) return null
    doc = step(doc)
  }
  return doc
}
