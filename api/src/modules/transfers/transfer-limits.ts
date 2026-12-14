/**
 * Tiempos y topes de las tareas de exportar e importar una clase (decisiones 9
 * a 11 del bloque 7 y las menores de `ficheros-y-seguridad.md` §5).
 */

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** Tope de tiempo de una tarea: pasado, se aborta y se da por fallida. */
export const TRANSFER_TIMEOUT_MS = 10 * MINUTE

/**
 * Lo que se espera a que el manejador pare tras abortarlo por el tope. Mientras,
 * la tarea sigue en marcha (con su latido) y no se coge otra. Si para dentro de
 * este margen, se cierra con lo que haya hecho; si no, se da por fallida igual.
 */
export const TRANSFER_ABORT_GRACE_MS = 2 * MINUTE

/** Cada cuánto dice el ejecutor que la tarea sigue viva (`updatedAt`). */
export const TRANSFER_HEARTBEAT_EVERY_MS = 30 * SECOND

/**
 * Una tarea en marcha sin latido desde hace más que esto se da por muerta: el
 * proceso que la llevaba se reinició o se cayó. Cuatro latidos perdidos.
 */
export const TRANSFER_DEAD_AFTER_MS = 2 * MINUTE

/**
 * Pasado esto desde que empezó, el latido se para aunque la tarea siga: así un
 * ejecutor atascado al cerrarla no tiene la cola parada para siempre. Es el
 * tope, el margen y tres minutos para cerrarla.
 */
export const TRANSFER_HEARTBEAT_MAX_MS = TRANSFER_TIMEOUT_MS + TRANSFER_ABORT_GRACE_MS + 3 * MINUTE

/** Horas que vive el ZIP de una exportación. */
export const EXPORT_TTL_HOURS = 48
export const EXPORT_TTL_MS = EXPORT_TTL_HOURS * HOUR

/** Tareas que una persona puede pedir en un día (las últimas 24 horas). */
export const TRANSFER_DAILY_LIMIT = 5
export const TRANSFER_DAILY_WINDOW_MS = DAY

/** Una subida por trozos sin trozos nuevos desde hace esto se da por abandonada. */
export const UPLOAD_ABANDONED_AFTER_MS = DAY

/**
 * Un fichero de `transfers/` sin tarea que lo explique se borra si tiene al
 * menos esta edad: así nunca se borra uno que se está creando ahora mismo.
 */
export const ORPHAN_FILE_GRACE_MS = HOUR

/** Las tareas fallidas o caducadas se borran pasados estos días. */
export const FINISHED_RETENTION_MS = 30 * DAY

/** Cada cuánto guarda el ejecutor el avance de una tarea, como mucho. */
export const PROGRESS_WRITE_EVERY_MS = 1000
