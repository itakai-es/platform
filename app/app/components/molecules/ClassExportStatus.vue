<template>
  <!-- Sin nada que contar no ocupa sitio: el hueco de arriba (`spacing`), solo
       cuando hay algo -->
  <div :class="['text-sm', (state !== 'idle' || errorText) && spacing]">
    <!-- Región viva, siempre presente y nunca oculta (vacía no ocupa sitio):
         se anuncia al empezar a prepararse y al quedar lista. -->
    <div role="status" aria-live="polite">
      <p v-if="state === 'preparing'" class="flex items-center gap-2 text-navy-700">
        <ArrowPathIcon
          class="h-4 w-4 flex-shrink-0 animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
        <span>{{ t('teacher.classes.export.preparing') }}</span>
      </p>
      <p v-else-if="state === 'ready' && transfer" class="flex items-center gap-2 text-navy-700">
        <CheckCircleIcon class="h-4 w-4 flex-shrink-0" aria-hidden="true" />
        <span>{{ readyText }}</span>
      </p>
    </div>

    <!-- Lista: «Descargar» y hasta cuándo se puede -->
    <div
      v-if="state === 'ready' && transfer"
      class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2"
    >
      <Button
        v-if="withActions"
        type="button"
        variant="primary"
        size="sm"
        :icon-left="ArrowDownTrayIcon"
        :loading="downloading"
        @click="download"
      >
        {{ t('teacher.classes.export.download') }}
      </Button>
      <span class="text-navy-700/80">{{ untilText }}</span>
    </div>

    <!-- No se ha podido: dicho al momento y, aquí, con «Reintentar» al lado.
         Una clase demasiado grande no se arregla reintentando: sin el botón. -->
    <div
      v-if="state === 'failed'"
      role="alert"
      class="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-red-50 px-4 py-3 text-red-700"
    >
      <span class="flex items-start gap-2">
        <ExclamationTriangleIcon class="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
        {{ tooLarge ? t('teacher.classes.export.too_large') : t('teacher.classes.export.failed') }}
      </span>
      <Button
        v-if="withActions && !tooLarge"
        type="button"
        variant="outline"
        size="sm"
        class="flex-shrink-0"
        :loading="requesting"
        @click="request"
      >
        {{ t('teacher.classes.export.retry') }}
      </Button>
    </div>

    <!-- No se ha podido pedir o bajar (ya hay una en marcha, el tope de hoy…):
         aquí mismo, junto al botón que se ha pulsado -->
    <p
      v-if="errorText"
      role="alert"
      class="flex items-start gap-2 rounded-2xl bg-red-50 px-4 py-3 text-red-700"
      :class="state !== 'idle' ? 'mt-2' : ''"
    >
      <ExclamationTriangleIcon class="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
      <span>{{ errorText }}</span>
    </p>
  </div>
</template>

<script setup lang="ts">
import {
  ArrowDownTrayIcon,
  ArrowPathIcon,
  CheckCircleIcon,
  ExclamationTriangleIcon,
} from '@heroicons/vue/24/outline'
import { resolveDateLocale } from '~/utils/notifications'
import { formatFileSize } from '~/utils/number-format'

/**
 * Cómo va la copia de una clase (`useClassExport`): «Preparando la copia…»,
 * lista (cuándo, cuánto pesa y hasta cuándo se puede bajar) o el fallo. Con
 * `withActions`, también sus botones: «Descargar» y «Reintentar». Sin ellos (la
 * papelera), solo el texto: allí el botón «Descargar copia» hace las dos cosas.
 * También por qué no se ha podido pedir o bajar (`error`), con `role="alert"`.
 * Cada estado lleva texto e icono, nunca solo color.
 */
const props = withDefaults(
  defineProps<{
    classId: string
    withActions?: boolean
    /** Clase del hueco que la separa de lo de arriba, solo cuando hay algo que contar. */
    spacing?: string
  }>(),
  { withActions: true, spacing: 'mt-3' }
)

const { t, locale } = useI18n()
const { transfer, state, requesting, downloading, error, request, download } = useClassExport(
  props.classId
)

/** La copia no se ha hecho porque la clase trae más de lo que se podría volver a importar. */
const tooLarge = computed(() => transfer.value?.error === 'EXPORT_TOO_LARGE')

/** Por qué no se ha podido pedir o bajar la copia, si es el caso. */
const errorText = computed(() => (error.value ? t(`teacher.classes.export.errors.${error.value}`) : ''))

const formatDate = (value: string) =>
  new Intl.DateTimeFormat(resolveDateLocale(locale.value), {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value))

const readyText = computed(() => {
  const current = transfer.value
  if (!current) return ''
  return t('teacher.classes.export.ready', {
    date: formatDate(current.finishedAt ?? current.createdAt),
    size: formatFileSize(current.sizeBytes ?? 0, locale.value),
  })
})

const untilText = computed(() => {
  const expiresAt = transfer.value?.expiresAt
  return expiresAt ? t('teacher.classes.export.until', { date: formatDate(expiresAt) }) : ''
})
</script>
