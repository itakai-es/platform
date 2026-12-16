import type { Prisma } from '../../generated/prisma/client.js'
import type { ClassTransferKind } from '../../generated/prisma/enums.js'

/**
 * Manejadores de las tareas de exportar e importar una clase, uno por tipo.
 *
 * El ejecutor (`transfer-runner.ts`) no sabe hacer ninguna de las dos cosas:
 * coge la tarea, llama al manejador de su tipo con un contexto y apunta cómo
 * acaba. El manejador de exportar (entrega 5) escribe el ZIP en
 * `transferFilePath(id, 'export')`; el de importar (entrega 6) lee el subido en
 * `transferFilePath(id, 'upload')` y devuelve la clase creada.
 *
 * Reglas para escribir uno:
 *  - Cada fichero que escriba en el almacenamiento se apunta con
 *    `recordWrittenKey` ANTES de escribirlo: si la tarea falla, se pasa de
 *    tiempo o se muere el proceso a medias, se borra todo lo apuntado. Borrar
 *    lo que no llegó a escribirse no hace nada.
 *  - Tiene que hacer caso de `signal`: a los 10 minutos se aborta, la tarea se
 *    da por fallida y lo escrito se borra. Lo que se apunte después de abortar
 *    se borra en el momento.
 *  - Para fallar con un motivo que se pueda contar en pantalla, lanza un
 *    `TransferFailure` con su código. Cualquier otro error queda como
 *    `INTERNAL_ERROR`, y su detalle solo en el registro del sistema.
 */

/** La tarea, tal como la recibe su manejador. */
export interface TransferTask {
  id: string
  kind: ClassTransferKind
  /** Exportar: la clase de origen. Importar: null hasta que se cree. */
  classId: string | null
  requestedById: string
  options: Prisma.JsonValue | null
  /** Importar: el tamaño del ZIP subido. */
  uploadSize: bigint | null
}

export interface TransferContext {
  task: TransferTask
  /** Se aborta al pasarse de tiempo. */
  signal: AbortSignal
  /** Avance, de 0 a 100. Se guarda como mucho una vez por segundo. */
  setProgress: (percent: number) => Promise<void>
  /** Apunta un fichero que la tarea va a escribir (la URL que devuelve `saveUpload`). */
  recordWrittenKey: (key: string) => Promise<void>
}

export interface TransferResult {
  /** Importar: la clase creada. Es obligatoria. */
  classId?: string
  /** Informe para las pantallas (lo que hay que revisar, cifras…). */
  report?: Prisma.InputJsonValue
}

export type TransferHandler = (ctx: TransferContext) => Promise<TransferResult | void>

/** Código de error que se puede guardar en la tarea y enseñar en pantalla. */
const ERROR_CODE = /^[A-Z][A-Z0-9_]{1,63}$/

/** Fallo con motivo, para contarlo en pantalla. El mensaje no sale de la API. */
export class TransferFailure extends Error {
  readonly code: string
  constructor(code: string, message?: string) {
    super(message ?? code)
    this.name = 'TransferFailure'
    this.code = ERROR_CODE.test(code) ? code : 'INTERNAL_ERROR'
  }
}

const handlers = new Map<ClassTransferKind, TransferHandler>()

/** Registra el manejador de un tipo. Repetirlo sustituye al anterior. */
export function registerTransferHandler(kind: ClassTransferKind, handler: TransferHandler) {
  handlers.set(kind, handler)
}

/** Quita el manejador de un tipo (pruebas). */
export function unregisterTransferHandler(kind: ClassTransferKind) {
  handlers.delete(kind)
}

export function transferHandler(kind: ClassTransferKind): TransferHandler | null {
  return handlers.get(kind) ?? null
}
