import type { ClassTransfer, ClassTransferStatus } from '~/types/transfer.types'

/**
 * Exportar una clase a un archivo (bloque 7): encargar la copia, seguirla
 * mientras se prepara y bajarla cuando está lista. La usan la fila «Exportar la
 * clase» de Ajustes → Gestión y «Descargar copia» de la papelera.
 *
 * La copia se hace en segundo plano en la API y sobrevive a recargar la página:
 * al montarse se pregunta por la última exportación de la clase que ha pedido
 * quien mira, y mientras está en cola o en marcha se vuelve a preguntar cada
 * pocos segundos. El estado es uno por clase (`useState`), compartido por todo
 * lo que lo enseña a la vez (el botón y su línea de estado), con un solo
 * sondeo aunque lo usen varios.
 *
 * Bajarla pide un enlace firmado de unos minutos y va a él: la API la manda
 * como adjunto, así que el navegador la descarga sin salir de la página.
 *
 * Si no se puede pedir (ya hay una en marcha, el tope de hoy) o bajar, el
 * motivo queda en `error` y lo cuenta la propia fila (`ClassExportStatus`).
 */

/** Cómo está la copia de la clase, para la pantalla. */
export type ClassExportState = 'idle' | 'preparing' | 'ready' | 'failed'

/** Por qué no se ha podido pedir o bajar la copia: el texto, en `export.errors.<código>`. */
export type ClassExportError = 'in_progress' | 'daily_limit' | 'request' | 'expired' | 'download'

interface SharedExport {
  transfer: ClassTransfer | null
  loading: boolean
  requesting: boolean
  downloading: boolean
  error: ClassExportError | null
}

/** Cada cuánto se pregunta por una copia que se está preparando. */
const POLL_EVERY_MS = 3000

const IN_FLIGHT: ClassTransferStatus[] = ['uploading', 'queued', 'running']

/** Quién mira cada clase y su sondeo: uno por clase, lo use quien lo use. */
const pollers = new Map<string, { users: number; timer: ReturnType<typeof setTimeout> | null }>()

/** El estado de una copia, sin la API: lo que se enseña. */
export function classExportState(
  transfer: ClassTransfer | null,
  now = Date.now()
): ClassExportState {
  if (!transfer) return 'idle'
  if (IN_FLIGHT.includes(transfer.status)) return 'preparing'
  if (transfer.status === 'done') {
    return transfer.expiresAt && new Date(transfer.expiresAt).getTime() > now ? 'ready' : 'idle'
  }
  // La que falló porque la clase fue a la papelera no es un fallo de la copia:
  // desde la papelera se puede pedir otra.
  if (transfer.status === 'failed' && transfer.error !== 'CLASS_TRASHED') return 'failed'
  return 'idle'
}

export function useClassExport(classId: string) {
  const config = useRuntimeConfig()
  const api = (path: string) => `${config.public.apiBase}${path}`

  const shared = useState<SharedExport>(`class-export:${classId}`, () => ({
    transfer: null,
    loading: false,
    requesting: false,
    downloading: false,
    error: null,
  }))

  const transfer = computed(() => shared.value.transfer)
  const state = computed(() => classExportState(shared.value.transfer))
  const requesting = computed(() => shared.value.requesting)
  const downloading = computed(() => shared.value.downloading)
  const error = computed(() => shared.value.error)

  // ---- El sondeo, mientras se prepara y alguien mira ----

  function schedule() {
    const poller = pollers.get(classId)
    if (!poller || poller.users === 0 || poller.timer || state.value !== 'preparing') return
    poller.timer = setTimeout(async () => {
      poller.timer = null
      await refresh()
      schedule()
    }, POLL_EVERY_MS)
  }

  /** La copia en curso, otra vez. Si falla la red, se intenta en la vuelta siguiente. */
  async function refresh() {
    const id = shared.value.transfer?.id
    if (!id) return
    try {
      const res = await $fetch<{ transfer: ClassTransfer }>(api(`/transfers/${id}`))
      if (shared.value.transfer?.id === id) shared.value.transfer = res.transfer
    } catch {
      /* en la vuelta siguiente */
    }
  }

  /** La última copia que ha pedido quien mira, para saber dónde está. */
  async function load() {
    if (shared.value.loading) return
    shared.value.loading = true
    try {
      const res = await $fetch<{ transfer: ClassTransfer | null }>(
        api(`/transfers/classes/${classId}/export`)
      )
      shared.value.transfer = res.transfer
    } catch {
      // Sin respuesta, la fila se queda como estaba: se puede pedir una copia.
    } finally {
      shared.value.loading = false
      schedule()
    }
  }

  // ---- Encargar y bajar ----

  const errorCode = (error: unknown) => (error as { data?: { code?: string } })?.data?.code
  const errorStatus = (error: unknown) =>
    (error as { status?: number; response?: { status?: number } })?.status ??
    (error as { response?: { status?: number } })?.response?.status

  /** Encarga una copia nueva; la anterior, si la había, deja de valer al acabar esta. */
  async function request() {
    if (shared.value.requesting || state.value === 'preparing') return
    shared.value.requesting = true
    shared.value.error = null
    try {
      const res = await $fetch<{ transfer: ClassTransfer }>(
        api(`/teacher/classes/${classId}/export`),
        { method: 'POST' }
      )
      shared.value.transfer = res.transfer
      schedule()
    } catch (error) {
      // Se cuenta junto a la fila (`ClassExportStatus`), donde se ha pedido.
      const code = errorCode(error)
      shared.value.error =
        code === 'TRANSFER_IN_PROGRESS'
          ? 'in_progress'
          : code === 'TRANSFER_DAILY_LIMIT'
            ? 'daily_limit'
            : 'request'
    } finally {
      shared.value.requesting = false
    }
  }

  /** Baja la copia lista: pide su enlace firmado y va a él. */
  async function download() {
    const current = shared.value.transfer
    if (!current || shared.value.downloading) return
    shared.value.downloading = true
    shared.value.error = null
    try {
      const res = await $fetch<{ url: string }>(api(`/transfers/${current.id}/link`), {
        method: 'POST',
      })
      window.location.assign(api(res.url))
    } catch (error) {
      const status = errorStatus(error)
      if (status === 404 || status === 410) {
        shared.value.error = 'expired'
        await load()
      } else {
        shared.value.error = 'download'
      }
    } finally {
      shared.value.downloading = false
    }
  }

  onMounted(() => {
    const poller = pollers.get(classId) ?? { users: 0, timer: null }
    poller.users++
    pollers.set(classId, poller)
    // Siempre al montarse: la copia puede haber acabado mientras no se miraba.
    void load()
  })

  onBeforeUnmount(() => {
    const poller = pollers.get(classId)
    if (!poller) return
    poller.users--
    if (poller.users > 0) return
    if (poller.timer) clearTimeout(poller.timer)
    pollers.delete(classId)
  })

  return { transfer, state, requesting, downloading, error, request, download }
}
