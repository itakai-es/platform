<template>
  <FieldGroup
    :label="label"
    :hint="hint"
    :error="shownError"
    :required="required"
    native-control
  >
    <template #default="{ id, describedby }">
      <!-- La zona entera abre el selector (el campo de fichero, invisible, la
           cubre) y admite soltar el archivo encima. Arrastrar es un extra: con
           el teclado se llega al campo, que tiene su etiqueta, y se abre con
           Intro o Espacio. El foco se ve en el borde de la zona. -->
      <div
        class="relative rounded-xl border-2 border-dashed p-6 text-center transition-colors focus-within:ring-2 focus-within:ring-navy-700 focus-within:ring-offset-2"
        :class="zoneClass"
        @dragover.prevent="onDragOver"
        @dragleave="dragging = false"
        @drop.prevent="onDrop"
      >
        <input
          :id="id"
          ref="inputRef"
          type="file"
          :accept="accept"
          :disabled="disabled"
          :aria-describedby="[typesText ? typesId : '', describedby].filter(Boolean).join(' ') || undefined"
          :aria-invalid="shownError ? 'true' : undefined"
          class="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
          @change="onChange"
        />
        <div v-if="model" class="pointer-events-none flex flex-col items-center gap-2">
          <span class="flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10">
            <ArchiveBoxIcon class="h-6 w-6 text-primary" aria-hidden="true" />
          </span>
          <span class="min-w-0">
            <span class="block text-sm font-medium text-navy-700 [overflow-wrap:anywhere]">
              {{ model.name }}
            </span>
            <span class="block text-xs text-navy-700/70">{{ fileSize }}</span>
          </span>
          <span v-if="!disabled" class="text-xs font-medium text-navy-700 underline">
            {{ t('common.file_drop.change') }}
          </span>
        </div>
        <div v-else class="pointer-events-none">
          <ArrowUpTrayIcon class="mx-auto mb-3 h-10 w-10 text-navy-700/50" aria-hidden="true" />
          <p class="text-sm font-medium text-navy-700">
            {{ dropText ?? t('common.file_drop.drop') }}
          </p>
        </div>
        <!-- Los tipos y el tope describen el campo siempre; con un archivo ya
             elegido, solo para el lector de pantalla -->
        <p
          v-if="typesText"
          :id="typesId"
          class="pointer-events-none"
          :class="model ? 'sr-only' : 'mt-1 text-xs text-navy-700/70'"
        >
          {{ typesText }}
        </p>
      </div>
      <!-- El archivo elegido, dicho al lector de pantalla al elegirlo -->
      <p class="sr-only" aria-live="polite">{{ chosenText }}</p>
    </template>
  </FieldGroup>
</template>

<script setup lang="ts">
import { ArchiveBoxIcon, ArrowUpTrayIcon } from '@heroicons/vue/24/outline'
import { formatFileSize, formatSizeLimit } from '~/utils/number-format'

/**
 * Elegir un archivo: arrastrándolo a la zona o con el selector del sistema. Un
 * campo de fichero de verdad, unido a su etiqueta (`FieldGroup`), con la pista
 * o el error debajo; el error se anuncia. Ya elegido, se ve su nombre y cuánto
 * pesa.
 *
 * Comprueba la extensión (las de `accept` que empiezan por punto) y el tamaño
 * (`maxBytes`) antes de aceptarlo; lo que no pasa deja el campo vacío y dice
 * por qué. Los textos de esos errores tienen uno general; quien lo usa puede
 * poner los suyos. Lo usan la entrega del alumnado y el importador de clases.
 */
const props = withDefaults(
  defineProps<{
    label: string
    /** Las extensiones (y tipos) que admite, como en `<input accept>`: `.zip,.json`. */
    accept: string
    /** Lo más que puede pesar, en bytes. */
    maxBytes: number
    /** Debajo de la zona, si no hay error. */
    hint?: string
    /** Dentro de la zona, bajo la invitación a arrastrar: qué tipos admite y hasta cuánto. */
    typesText?: string
    /** La invitación a arrastrar; sin ella, la general. */
    dropText?: string
    /** Un error de quien lo usa (falta el archivo, la API lo ha rechazado…). */
    error?: string
    invalidTypeText?: string
    tooLargeText?: string
    required?: boolean
    disabled?: boolean
  }>(),
  {
    hint: undefined,
    typesText: undefined,
    dropText: undefined,
    error: undefined,
    invalidTypeText: undefined,
    tooLargeText: undefined,
  }
)

const model = defineModel<File | null>({ default: null })

const { t, locale } = useI18n()

const inputRef = ref<HTMLInputElement | null>(null)
/** Los tipos y el tope, también para el lector de pantalla (`aria-describedby`). */
const typesId = `file-types-${useId()}`.replace(/[^\w-]/g, '-')
const dragging = ref(false)
/** Por qué no vale el último archivo elegido, si no vale. */
const ownError = ref('')

const shownError = computed(() => ownError.value || props.error || undefined)

const extensions = computed(() =>
  props.accept
    .split(',')
    .map(part => part.trim().toLowerCase())
    .filter(part => part.startsWith('.'))
)

const zoneClass = computed(() => {
  if (shownError.value) return 'border-red-300 bg-red-50'
  if (dragging.value) return 'border-primary bg-gray-50'
  if (model.value) return 'border-primary/40 bg-primary/5'
  return props.disabled ? 'border-gray-200 bg-gray-50' : 'border-gray-200 hover:border-primary hover:bg-gray-50'
})

const fileSize = computed(() => (model.value ? formatFileSize(model.value.size, locale.value) : ''))

const chosenText = computed(() =>
  model.value
    ? t('common.file_drop.chosen', { name: model.value.name, size: fileSize.value })
    : ''
)

function onDragOver() {
  if (!props.disabled) dragging.value = true
}

function validate(file: File): string {
  const name = file.name.toLowerCase()
  if (extensions.value.length > 0 && !extensions.value.some(ext => name.endsWith(ext))) {
    return (
      props.invalidTypeText ??
      t('common.file_drop.invalid_type', { types: extensions.value.join(', ') })
    )
  }
  if (file.size > props.maxBytes) {
    return (
      props.tooLargeText ??
      t('common.file_drop.too_large', { max: formatSizeLimit(props.maxBytes, locale.value) })
    )
  }
  return ''
}

function pick(file: File | undefined) {
  if (!file || props.disabled) return
  const problem = validate(file)
  ownError.value = problem
  model.value = problem ? null : file
}

function onChange(event: Event) {
  const input = event.target as HTMLInputElement
  pick(input.files?.[0])
  // Así se puede volver a elegir el mismo archivo (tras arreglarlo, por ejemplo).
  input.value = ''
}

function onDrop(event: DragEvent) {
  dragging.value = false
  pick(event.dataTransfer?.files[0])
}

/** Vacía el campo y su error (al abrir de nuevo una ventana, por ejemplo). */
function reset() {
  ownError.value = ''
  model.value = null
  if (inputRef.value) inputRef.value.value = ''
}

/** Lleva el foco al campo (tras un error, para volver a elegir). */
function focus() {
  inputRef.value?.focus()
}

defineExpose({ reset, focus })
</script>
