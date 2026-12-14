import type {
  ClassImportTask,
  ImportAnalysis,
  ImportError,
  ImportMode,
  ImportUpload,
} from '~/types/transfer.types'
import { CHUNK_RETRY_DELAYS, chunkRange, pendingChunks, uploadPercent } from '~/utils/import-upload'

/**
 * Importar una clase desde un archivo (bloque 7): subirlo por trozos, que la API
 * lo lea (vista previa e informe), crear la clase y esperar a que esté. Lo usa
 * la ventana de importar de Mis clases.
 *
 * - **Subir.** `POST /teacher/imports` abre la subida y dice el tamaño de cada
 *   trozo; cada uno va con `PUT …/chunks/:index` en bruto (`Blob.slice`), de uno
 *   en uno. Un trozo que falla por la red se reintenta solo unas veces; si sigue
 *   fallando, la subida se para y se puede seguir donde se quedó (la API dice
 *   qué trozos tiene). Cancelar corta la petición en curso y borra la subida.
 * - **Leer.** Con todos los trozos, `…/analyze` devuelve qué es el archivo, sus
 *   modos, la vista previa y el informe; o un 400 con el motivo del rechazo.
 * - **Crear.** `…/start` con el modo encola la tarea y se pregunta cada pocos
 *   segundos hasta que acaba. Si la ventana se cierra antes, la tarea sigue en
 *   la API y el aviso de la app («Clase importada») lleva a la clase.
 */

export type ClassImportPhase =
  /** Sin archivo subido. */
  | 'idle'
  | 'uploading'
  /** Un trozo no ha podido subirse tras reintentarlo: se puede seguir. */
  | 'interrupted'
  | 'analyzing'
  /** La lectura no ha respondido (la red, la API): se puede volver a pedir. */
  | 'analyze_failed'
  /** La API no admite el archivo: `rejection` dice por qué. */
  | 'rejected'
  /** Leído: se ve la vista previa y el informe, y se puede crear la clase. */
  | 'ready'
  | 'creating'
  | 'done'
  /** No se ha podido crear la clase (`rejection`, si se sabe por qué). */
  | 'failed'

/** Cada cuánto se pregunta por la clase que se está creando. */
const POLL_EVERY_MS = 2500

const errorStatus = (error: unknown): number | undefined =>
  (error as { status?: number })?.status ??
  (error as { statusCode?: number })?.statusCode ??
  (error as { response?: { status?: number } })?.response?.status

const errorData = (error: unknown) =>
  (error as { data?: { code?: string; detail?: ImportError['detail'] } })?.data

/** El fallo de la API como `{ code, detail }`, o con `fallback` si no trae código. */
function toImportError(error: unknown, fallback: string): ImportError {
  const data = errorData(error)
  return { code: data?.code ?? fallback, detail: data?.detail ?? null }
}

/** La subida ya no está: no existe, caducó o la API ya no la deja cambiar (`IMPORT_NOT_UPLOADING`). */
const isGone = (status: number | undefined) => status === 404 || status === 409 || status === 410

/** Cada cuánto se vuelve a pedir la lectura de un archivo que ya se está leyendo. */
const ANALYZE_WAIT_MS = 2500

/** Fallos que no se arreglan reintentando el mismo trozo. */
const isFinal = (status: number | undefined) =>
  status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429

/** Espera `ms`, o menos si se cancela. */
function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>(resolve => {
    if (signal.aborted) return resolve()
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

export function useClassImport() {
  const config = useRuntimeConfig()
  const api = (path: string) => `${config.public.apiBase}${path}`

  const phase = ref<ClassImportPhase>('idle')
  const file = ref<File | null>(null)
  const upload = ref<ImportUpload | null>(null)
  const received = ref<number[]>([])
  /** Un trozo ha fallado y se está volviendo a mandar. */
  const retrying = ref(false)
  const analysis = ref<ImportAnalysis | null>(null)
  const mode = ref<ImportMode>('new')
  const rejection = ref<ImportError | null>(null)
  const task = ref<ClassImportTask | null>(null)

  let controller: AbortController | null = null
  let pollTimer: ReturnType<typeof setTimeout> | null = null

  const percent = computed(() =>
    upload.value && file.value
      ? uploadPercent(received.value, upload.value.chunkSize, file.value.size)
      : 0
  )

  /** Subiendo, leyendo o creando: no se elige otro archivo ni se cambia el modo. */
  const busy = computed(() => ['uploading', 'analyzing', 'creating'].includes(phase.value))

  function abortRequests() {
    controller?.abort()
    controller = null
  }

  function stopPolling() {
    if (pollTimer) clearTimeout(pollTimer)
    pollTimer = null
  }

  /** Cómo está la importación en la API, o null si no responde. */
  async function taskState(id: string): Promise<ClassImportTask | null> {
    try {
      return await $fetch<ClassImportTask>(api(`/teacher/imports/${id}`))
    } catch {
      return null
    }
  }

  /**
   * Por qué ya no está la subida: el código con el que la cerró la API
   * (`IMPORT_EXPIRED`, `IMPORT_ANALYSIS_FAILED`…) o, sin saberlo, el general de
   * una subida que ya no está (`IMPORT_GONE`, solo de la pantalla).
   */
  async function goneReason(id: string): Promise<ImportError> {
    const state = await taskState(id)
    return state && state.status !== 'uploading' && state.error?.code
      ? state.error
      : { code: 'IMPORT_GONE' }
  }

  // ---- Subir ----

  /** Manda un trozo, reintentándolo si falla la red o la API. */
  async function sendChunk(index: number, signal: AbortSignal) {
    const current = upload.value!
    const [start, end] = chunkRange(index, current.chunkSize, file.value!.size)
    const body = file.value!.slice(start, end)
    for (let attempt = 0; ; attempt++) {
      try {
        await $fetch(api(`/teacher/imports/${current.id}/chunks/${index}`), {
          method: 'PUT',
          body,
          headers: { 'Content-Type': 'application/octet-stream' },
          signal,
        })
        retrying.value = false
        return
      } catch (error) {
        if (signal.aborted) throw error
        const status = errorStatus(error)
        if (isFinal(status) || attempt >= CHUNK_RETRY_DELAYS.length) throw error
        retrying.value = true
        await wait(CHUNK_RETRY_DELAYS[attempt]!, signal)
      }
    }
  }

  /** Sube los trozos que faltan y, con todos, pide leer el archivo. */
  async function uploadPending() {
    const current = upload.value
    if (!current || !file.value) return
    abortRequests()
    const own = new AbortController()
    controller = own
    phase.value = 'uploading'
    rejection.value = null
    try {
      for (const index of pendingChunks(current.totalChunks, received.value)) {
        await sendChunk(index, own.signal)
        if (own.signal.aborted) return
        received.value = [...received.value, index]
      }
    } catch (error) {
      if (own.signal.aborted) return
      retrying.value = false
      // Ya no se puede seguir (cancelada, caducada o cerrada): hay que volver a elegir.
      if (isGone(errorStatus(error))) {
        rejection.value = await goneReason(current.id)
        phase.value = 'rejected'
      } else {
        phase.value = 'interrupted'
      }
      return
    }
    if (own.signal.aborted) return
    await analyze()
  }

  /**
   * Empieza con un archivo: abre la subida y la lleva hasta leerlo. La anterior
   * de quien importa, si se quedó a medias, la cancela la propia API.
   */
  async function begin(chosen: File) {
    reset()
    file.value = chosen
    phase.value = 'uploading'
    try {
      upload.value = await $fetch<ImportUpload>(api('/teacher/imports'), {
        method: 'POST',
        body: { fileName: chosen.name, size: chosen.size },
      })
    } catch (error) {
      rejection.value = toImportError(error, 'IMPORT_START_FAILED')
      phase.value = 'rejected'
      return
    }
    await uploadPending()
  }

  /** Sigue una subida cortada: pregunta qué trozos tiene ya la API y manda el resto. */
  async function resume() {
    const current = upload.value
    if (!current) return
    phase.value = 'uploading'
    try {
      const state = await $fetch<ClassImportTask>(api(`/teacher/imports/${current.id}`))
      if (state.status !== 'uploading') {
        rejection.value = state.error?.code ? state.error : { code: 'IMPORT_GONE' }
        phase.value = 'rejected'
        return
      }
      received.value = [...state.received]
    } catch (error) {
      if (isGone(errorStatus(error))) {
        rejection.value = { code: 'IMPORT_GONE' }
        phase.value = 'rejected'
        return
      }
      // Sin respuesta: se sigue con lo que se sabía.
    }
    await uploadPending()
  }

  // ---- Leer ----

  async function analyze() {
    const current = upload.value
    if (!current) return
    phase.value = 'analyzing'
    rejection.value = null
    try {
      const result = await $fetch<ImportAnalysis>(api(`/teacher/imports/${current.id}/analyze`), {
        method: 'POST',
      })
      if (upload.value?.id !== current.id) return
      analysis.value = result
      mode.value = result.modes.includes('new') ? 'new' : (result.modes[0] ?? 'new')
      phase.value = 'ready'
    } catch (error) {
      if (upload.value?.id !== current.id) return
      const code = errorData(error)?.code
      // Le faltaba algún trozo: se sigue subiendo lo que falte.
      if (code === 'IMPORT_UPLOAD_INCOMPLETE') {
        await resume()
        return
      }
      // Ya se está leyendo (un reintento que se cruza con la lectura en marcha):
      // no es un fallo, se espera y se vuelve a preguntar.
      if (code === 'IMPORT_ANALYSIS_IN_PROGRESS') {
        const own = controller ?? (controller = new AbortController())
        await wait(ANALYZE_WAIT_MS, own.signal)
        if (own.signal.aborted || upload.value?.id !== current.id) return
        await analyze()
        return
      }
      const status = errorStatus(error)
      if (status === 400 || status === 413) {
        rejection.value = toImportError(error, 'IMPORT_REJECTED')
        phase.value = 'rejected'
      } else if (code === 'IMPORT_ANALYSIS_INTERRUPTED') {
        // La lectura anterior se cortó a mitad y la API ha cerrado la subida.
        rejection.value = { code }
        phase.value = 'rejected'
      } else if (isGone(status)) {
        rejection.value = await goneReason(current.id)
        phase.value = 'rejected'
      } else {
        // Un fallo de la API al leer cierra la subida (`IMPORT_ANALYSIS_FAILED`):
        // entonces hay que volver a subirlo. Uno de la red la deja abierta, y
        // basta con volver a leerla.
        const state = await taskState(current.id)
        if (upload.value?.id !== current.id) return
        if (state && state.status !== 'uploading') {
          rejection.value = state.error?.code ? state.error : { code: 'IMPORT_ANALYSIS_FAILED' }
          phase.value = 'rejected'
        } else {
          phase.value = 'analyze_failed'
        }
      }
    }
  }

  // ---- Crear ----

  async function poll() {
    const current = upload.value
    if (!current) return
    try {
      const state = await $fetch<ClassImportTask>(api(`/teacher/imports/${current.id}`))
      if (upload.value?.id !== current.id) return
      task.value = state
      if (state.status === 'done') {
        phase.value = 'done'
        return
      }
      if (state.status === 'failed' || state.status === 'expired') {
        rejection.value = state.error ?? null
        phase.value = 'failed'
        return
      }
    } catch {
      // Sin respuesta: se vuelve a preguntar en la vuelta siguiente.
    }
    if (phase.value === 'creating') pollTimer = setTimeout(poll, POLL_EVERY_MS)
  }

  /** Crea la clase con el modo elegido y espera a que esté. */
  async function create() {
    const current = upload.value
    if (!current || phase.value !== 'ready') return
    phase.value = 'creating'
    rejection.value = null
    try {
      await $fetch(api(`/teacher/imports/${current.id}/start`), {
        method: 'POST',
        body: { mode: mode.value },
      })
    } catch (error) {
      rejection.value = toImportError(error, 'IMPORT_START_FAILED')
      // Lo que se puede volver a intentar sin subir otra vez (la red, un tope
      // de hoy) deja la revisión como estaba; lo demás es un fallo. Si la API
      // ya había cerrado la subida (más de dos horas revisada sin crear la
      // clase, `IMPORT_EXPIRED`), se dice por qué.
      const status = errorStatus(error)
      if (isGone(status)) {
        const state = await taskState(current.id)
        if (state && state.status !== 'uploading' && state.error?.code)
          rejection.value = state.error
      }
      phase.value = status === undefined || status >= 500 || status === 429 ? 'ready' : 'failed'
      return
    }
    stopPolling()
    pollTimer = setTimeout(poll, POLL_EVERY_MS)
  }

  // ---- Cancelar y empezar de nuevo ----

  /**
   * Corta lo que esté en marcha y, si la clase no se ha empezado a crear, borra
   * la subida. Una clase que ya se está creando sigue en la API: aquí solo se
   * deja de preguntar.
   */
  function cancel() {
    abortRequests()
    stopPolling()
    const current = upload.value
    const keepsGoing = ['creating', 'done', 'failed'].includes(phase.value)
    if (current && !keepsGoing) {
      $fetch(api(`/teacher/imports/${current.id}`), { method: 'DELETE' }).catch(() => {
        // Si no llega, la API la cancela sola con la siguiente subida o al caducar.
      })
    }
  }

  /** Todo como al abrir la ventana. */
  function reset() {
    abortRequests()
    stopPolling()
    phase.value = 'idle'
    file.value = null
    upload.value = null
    received.value = []
    retrying.value = false
    analysis.value = null
    mode.value = 'new'
    rejection.value = null
    task.value = null
  }

  onBeforeUnmount(() => {
    abortRequests()
    stopPolling()
  })

  return {
    phase,
    file,
    upload,
    percent,
    retrying,
    busy,
    analysis,
    mode,
    rejection,
    task,
    begin,
    resume,
    analyze,
    create,
    cancel,
    reset,
  }
}
