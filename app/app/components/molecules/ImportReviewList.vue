<template>
  <section :aria-labelledby="headingId" class="space-y-4">
    <!-- Enfocable: al llegar a la revisión, el foco viene aquí (`focus()`) -->
    <component
      :is="`h${headingLevel}`"
      :id="headingId"
      ref="headingRef"
      tabindex="-1"
      class="text-base font-semibold text-navy-700 focus:outline-none"
    >
      {{ title }}
    </component>
    <p v-if="summary" class="text-sm text-navy-700" aria-live="polite">{{ summary }}</p>
    <slot name="note" />

    <!-- Lo revisado: por defecto, los avisos por grupos; quien necesite otra
         forma (una tabla con columnas) pone la suya aquí. -->
    <slot>
      <div class="space-y-4">
        <section
          v-for="group in groups"
          :key="group.key"
          :aria-labelledby="`${headingId}-${group.key}`"
        >
          <component
            :is="`h${headingLevel + 1}`"
            :id="`${headingId}-${group.key}`"
            class="mb-2 flex items-center gap-2 text-sm font-semibold text-navy-700"
          >
            <component :is="group.icon" class="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{{ group.label }} ({{ group.count }})</span>
          </component>
          <!-- En lista, nunca en tabla: se lee igual a 375 px y con la letra grande -->
          <ul class="divide-y divide-navy-700/10 rounded-2xl border border-border-primary">
            <li
              v-for="entry in group.items"
              :key="entry.key"
              class="flex flex-col gap-2 px-4 py-3 text-sm sm:flex-row sm:items-start sm:justify-between"
            >
              <StatusLine :tone="group.tone" :icon="group.icon">
                {{ entry.text }}
                <span v-if="entry.context" class="mt-0.5 block text-xs text-navy-700/70">
                  {{ entry.context }}
                </span>
              </StatusLine>
              <slot name="item-action" :entry="entry" :group="group" />
            </li>
          </ul>
        </section>
        <p v-if="footnote" class="text-sm text-navy-700/80">{{ footnote }}</p>
      </div>
    </slot>
  </section>
</template>

<script setup lang="ts">
import type { Component } from 'vue'
import type { StatusTone } from '~/components/atoms/StatusLine.vue'

/**
 * Una revisión antes (o después) de importar algo: un título enfocable, el
 * recuento debajo (anunciado al cambiar), una nota opcional y lo revisado. Por
 * defecto, los avisos agrupados por tipo, cada uno con su icono y su texto
 * (`StatusLine`) y, si hace falta, dónde está (`context`) y una acción
 * (`#item-action`, como «Crear cuentas»). La usan el informe de una clase
 * importada (`ImportReport`) y la revisión de una lista de alumnado
 * (`ManagedAccountsImport`), que pone su tabla en el hueco por defecto.
 */
export interface ReviewListEntry {
  key: string
  text: string
  /** Dónde está o cuántas veces sale, en una segunda línea más suave. */
  context?: string
  /** El código o lo que haga falta para la acción de la fila. */
  code?: string
}

export interface ReviewListGroup {
  key: string
  label: string
  tone: StatusTone
  icon: Component
  /** Cuántos avisos hay en el grupo, contando los repetidos. */
  count: number
  items: ReviewListEntry[]
}

withDefaults(
  defineProps<{
    title: string
    summary?: string
    groups?: ReviewListGroup[]
    /** El nivel del título; el de cada grupo, el siguiente. */
    headingLevel?: 2 | 3 | 4
    /** Una línea al final de la lista (los avisos que no han cabido). */
    footnote?: string
  }>(),
  { summary: undefined, groups: () => [], headingLevel: 3, footnote: undefined }
)

defineSlots<{
  default?: () => unknown
  note?: () => unknown
  'item-action'?: (props: { entry: ReviewListEntry; group: ReviewListGroup }) => unknown
}>()

const headingId = `review-${useId()}`.replace(/[^\w-]/g, '-')
const headingRef = ref<HTMLElement | null>(null)

/** Lleva el foco al título: al llegar a la revisión o al quitar una fila. */
function focus() {
  headingRef.value?.focus()
}

defineExpose({ focus })
</script>
