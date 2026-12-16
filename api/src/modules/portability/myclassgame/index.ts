import { ImportRejectedError, REJECT_CODES } from '../report.js'
import { convertMyClassGame, type ConvertedMyClassGame, type ConvertOptions } from './convert.js'
import { detectMyClassGame } from './detect.js'
import { parseMyClassGame } from './parse.js'

/**
 * El conversor de MyClassGame (C3): de una copia («Backup» de MyClassGame) a
 * la instantánea de una clase de Itakai, con su informe. Tres pasos, que se
 * pueden usar sueltos:
 *
 * 1. `detectMyClassGame`: ¿es una copia? (para decidir qué hacer con un fichero);
 * 2. `parseMyClassGame`: el diseño, sin nada del alumnado;
 * 3. `convertMyClassGame`: la instantánea, pasada por el lector del formato.
 *
 * `readMyClassGame` los junta, y lo que no se puede importar lo rechaza con
 * su código, como `parseExport` con un ZIP.
 */

export * from './detect.js'
export * from './parse.js'
export * from './convert.js'

/**
 * La copia `content` (el fichero tal cual) convertida; o `ImportRejectedError`:
 * `MCG_NOT_RECOGNIZED` o `MCG_BROKEN`, con `detail.reason` (y `detail.list`),
 * o el rechazo del formato si se pasa de sus topes.
 */
export function readMyClassGame(
  content: string | Uint8Array,
  options: ConvertOptions = {}
): ConvertedMyClassGame {
  const detection = detectMyClassGame(content)
  if (detection.verdict === 'not_myclassgame') {
    throw new ImportRejectedError(REJECT_CODES.MCG_NOT_RECOGNIZED, null, null, { reason: detection.reason })
  }
  if (detection.verdict === 'broken') {
    throw new ImportRejectedError(REJECT_CODES.MCG_BROKEN, detection.list, null, {
      reason: detection.reason,
      list: detection.list,
    })
  }
  return convertMyClassGame(parseMyClassGame(detection), options)
}
