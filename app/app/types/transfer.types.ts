/**
 * Una tarea de exportar o importar una clase, tal como la cuenta la API
 * (`GET /transfers/:id`). Sin claves de ficheros ni rutas: el ZIP se baja con
 * un enlace firmado (`POST /transfers/:id/link`).
 */
export type ClassTransferKind = 'export' | 'import'

export type ClassTransferStatus = 'uploading' | 'queued' | 'running' | 'done' | 'failed' | 'expired'

export interface ClassTransfer {
  id: string
  kind: ClassTransferKind
  status: ClassTransferStatus
  /** De 0 a 100. */
  progress: number
  classId: string | null
  /** El tamaño del ZIP de una exportación hecha. */
  sizeBytes: number | null
  /** El código del fallo (`TIMEOUT`, `CLASS_TRASHED`…), nunca una frase. */
  error: string | null
  createdAt: string
  finishedAt: string | null
  /** Hasta cuándo se puede bajar el ZIP de una exportación hecha. */
  expiresAt: string | null
}
