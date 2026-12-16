/**
 * Subir el archivo de una clase por trozos (bloque 7, decisión 10): qué bytes
 * van en cada trozo, cuáles faltan y cuánto se ha subido. Sin Vue ni la API,
 * para probarlo en Node; lo usa `useClassImport`.
 *
 * Los topes son los de la API: el ZIP de ITAKAI hasta 2 GiB (más, `413
 * IMPORT_TOO_LARGE`) y la copia de MyClassGame, un JSON, hasta 16 MiB (lo mismo
 * que cada JSON del archivo de ITAKAI). Aquí solo se comprueban la extensión y
 * el tamaño, antes de subir nada: qué es el archivo lo decide la API.
 */

const MiB = 1024 * 1024

/** Lo más que puede pesar el ZIP de una clase. */
export const IMPORT_MAX_BYTES = 2 * 1024 * MiB

/** Lo más que puede pesar la copia de MyClassGame. */
export const MCG_MAX_BYTES = 16 * MiB

/**
 * Lo que admite el campo del archivo: el ZIP de ITAKAI y el JSON de MyClassGame.
 * También el CSV, que no es una clase: así quien sube la lista del alumnado de
 * MyClassGame se entera de dónde va (a «Crear cuentas») en vez de leer que el
 * tipo no vale.
 */
export const IMPORT_ACCEPT = '.zip,.json,.csv'

/** Cuánto se espera antes de volver a mandar un trozo que ha fallado (ms). */
export const CHUNK_RETRY_DELAYS = [1000, 3000, 8000] as const

export type ImportFileKind = 'zip' | 'json' | 'csv'

/** Qué es el archivo por su extensión, o `null` si no es ninguno de los tres. */
export function importFileKind(name: string): ImportFileKind | null {
  const ext = /\.([^.]+)$/.exec(name.trim())?.[1]?.toLowerCase()
  return ext === 'zip' || ext === 'json' || ext === 'csv' ? ext : null
}

/** El tope de tamaño de un archivo de ese tipo (un CSV no se sube). */
export function importMaxBytes(kind: Exclude<ImportFileKind, 'csv'>): number {
  return kind === 'json' ? MCG_MAX_BYTES : IMPORT_MAX_BYTES
}

/** Los bytes del trozo `index`: desde `start` hasta `end`, sin incluirlo. El último, más corto. */
export function chunkRange(index: number, chunkSize: number, size: number): [number, number] {
  const start = Math.min(index * chunkSize, size)
  return [start, Math.min(start + chunkSize, size)]
}

/** Los trozos que la API aún no tiene, en orden: por ellos se sigue una subida cortada. */
export function pendingChunks(totalChunks: number, received: Iterable<number>): number[] {
  const have = new Set(received)
  const pending: number[] = []
  for (let i = 0; i < totalChunks; i++) if (!have.has(i)) pending.push(i)
  return pending
}

/** Cuánto se ha subido, de 0 a 100 y sin decimales: los bytes de los trozos que ya tiene la API. */
export function uploadPercent(received: Iterable<number>, chunkSize: number, size: number): number {
  if (size <= 0) return 100
  let bytes = 0
  for (const index of new Set(received)) {
    const [start, end] = chunkRange(index, chunkSize, size)
    bytes += end - start
  }
  return Math.min(100, Math.floor((bytes * 100) / size))
}

/**
 * El avance que se anuncia al lector de pantalla: de 10 en 10, para no
 * interrumpir con cada trozo. La barra sí enseña el número exacto.
 */
export function announcedPercent(percent: number, step = 10): number {
  return Math.floor(Math.max(0, Math.min(100, percent)) / step) * step
}
