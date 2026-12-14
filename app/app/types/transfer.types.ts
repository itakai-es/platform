import type { TemplateFeatures } from '~/types/class.types'
import type { TemplateContents, TemplateStory } from '~/types/template.types'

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

// ---- Importar una clase desde un archivo (bloque 7, entrega 7) ----
// Las rutas `/teacher/imports…`: la subida por trozos, la lectura del archivo
// (vista previa e informe), crear la clase y el informe que queda en ella.

/** De dónde viene el archivo: el ZIP de ITAKAI o la copia («Backup») de MyClassGame. */
export type ImportSource = 'itakai' | 'myclassgame'

/**
 * Cómo llega la clase: «como clase nueva» (sin fechas límite) o «restaurar la
 * copia tal cual» (con sus fechas). Las dos crean una clase; ninguna pisa otra.
 */
export type ImportMode = 'new' | 'restore'

/** Los datos de un aviso o de un rechazo: cifras, nombres de campo y fechas, nunca frases. */
export type ReviewDetail = Record<string, string | number | boolean | null>

/**
 * Un aviso del informe de revisión. La API da solo el código (`api/src/modules/
 * portability/report.ts`); el texto, en el idioma de quien mira, lo pone la app.
 * `entity` es dónde (`class`, `missions`, `enigmas`, `shop`…) y `ref`, el id de
 * la fila en el archivo.
 */
export interface ReviewItem {
  code: string
  entity?: string | null
  ref?: string | null
  detail?: ReviewDetail | null
}

/** Cuánto trae el archivo, también lo que no se ve en las pestañas de la vista previa. */
export interface ImportCounts {
  missions: number
  enigmas: number
  hints: number
  documents: number
  badges: number
  shopItems: number
  behaviors: number
  files: number
}

/** La vista previa, con la forma de la de una plantilla (`TemplateContentTabs`). */
export interface ImportPreview {
  template: TemplateStory & TemplateContents
  features: TemplateFeatures
  counts: ImportCounts
}

/** Lo que dice la API al leer el archivo subido (`POST /teacher/imports/:id/analyze`). */
export interface ImportAnalysis {
  source: ImportSource
  formatVersion?: string
  appVersion?: string
  /** Los modos que admite: el ZIP de ITAKAI, los dos; la copia de MyClassGame, solo «nueva». */
  modes: ImportMode[]
  preview: ImportPreview
  /** Todos los avisos; los `deadline_past` vienen siempre y solo cuentan al restaurar. */
  report: ReviewItem[]
}

/** Un fallo con su código (`IMPORT_TOO_LARGE`, `EXPORT_VERSION_TOO_NEW`, `MCG_NOT_RECOGNIZED`…). */
export interface ImportError {
  code: string
  detail?: ReviewDetail | null
}

/** Una subida recién abierta (`POST /teacher/imports`): en trozos de `chunkSize` bytes. */
export interface ImportUpload {
  id: string
  chunkSize: number
  totalChunks: number
}

/** Cómo va una importación (`GET /teacher/imports/:id`). Solo la ve quien la empezó. */
export interface ClassImportTask {
  id: string
  status: ClassTransferStatus
  /** Los trozos que ya tiene la API, para seguir donde se quedó. */
  received: number[]
  totalChunks: number
  /** De 0 a 100. */
  progress: number
  analysis?: ImportAnalysis | null
  /** El informe de la clase creada. */
  report?: ReviewItem[] | null
  error?: ImportError | null
  /** La clase creada, al terminar. */
  classId?: string | null
}

/**
 * El informe de una clase importada (`GET /teacher/classes/:classId/import-report`),
 * para quien la importó y hasta que lo cierre. Sin informe, `null`.
 */
export interface ClassImportReport {
  transferId: string
  source: ImportSource
  formatVersion?: string
  report: ReviewItem[]
}
