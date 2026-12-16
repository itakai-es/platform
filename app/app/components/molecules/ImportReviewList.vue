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
    <!-- Con grupos, el recuento se ve en las tarjetas de abajo; esta línea queda
         para el lector de pantalla, que la anuncia cuando cambia. -->
    <p v-if="summary" :class="groups.length ? 'sr-only' : 'text-sm text-navy-700'" aria-live="polite">
      {{ summary }}
    </p>
    <slot name="note" />

    <!-- Lo revisado: por defecto, los avisos por grupos; quien necesite otra
         forma (una tabla con columnas) pone la suya aquí. -->
    <slot>
      <div class="space-y-4">
        <!-- Cuántos hay de cada tipo, en grande. Al pulsar una, se abre su grupo
             y el foco va a él. -->
        <ul v-if="groups.length > 1" class="grid gap-3" :class="TILE_COLUMNS[groups.length] ?? 'grid-cols-3'">
          <li v-for="group in groups" :key="group.key" class="min-w-0">
            <button
              type="button"
              class="flex h-full w-full flex-col items-center rounded-2xl px-2 py-3 text-center text-navy-700 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-navy-700 motion-reduce:transition-none"
              :class="LOOK[group.tone].tile"
              :aria-controls="panelId(group.key)"
              :aria-expanded="isOpen(group.key)"
              @click="reveal(group.key)"
            >
              <IconCircle :icon="group.icon" :tone="LOOK[group.tone].circle" size="sm" />
              <!-- A la vista, la cifra arriba; el lector oye «Adaptado a ITAKAI: 7» -->
              <span class="sr-only">{{ group.label }}: {{ group.count }}</span>
              <span class="mt-2 text-2xl font-semibold leading-none tabular-nums" aria-hidden="true">{{
                group.count
              }}</span>
              <span class="mt-1 hyphens-auto break-words text-xs sm:text-sm" aria-hidden="true">{{
                group.label
              }}</span>
            </button>
          </li>
        </ul>

        <!-- Cada grupo se abre y se cierra desde su título -->
        <section
          v-for="group in groups"
          :key="group.key"
          class="overflow-hidden rounded-2xl border border-border-primary"
        >
          <component :is="`h${headingLevel + 1}`" class="text-sm font-semibold text-navy-700">
            <button
              :ref="el => setHeader(group.key, el)"
              type="button"
              class="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-navy-700/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-navy-700 motion-reduce:transition-none"
              :aria-expanded="isOpen(group.key)"
              :aria-controls="panelId(group.key)"
              @click="toggle(group.key)"
            >
              <IconCircle :icon="group.icon" :tone="LOOK[group.tone].circle" size="sm" />
              <!-- El título se lee «Adaptado a ITAKAI (7)»; a la vista, la cifra en su pastilla -->
              <span class="min-w-0 flex-1">{{ group.label }}</span>
              <span class="sr-only">({{ group.count }})</span>
              <span
                class="rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums"
                :class="LOOK[group.tone].count"
                aria-hidden="true"
                >{{ group.count }}</span
              >
              <ChevronDownIcon
                class="h-5 w-5 shrink-0 transition-transform motion-reduce:transition-none"
                :class="isOpen(group.key) ? 'rotate-180' : ''"
                aria-hidden="true"
              />
            </button>
          </component>
          <!-- En lista, nunca en tabla: se lee igual a 375 px y con la letra grande -->
          <ul
            v-show="isOpen(group.key)"
            :id="panelId(group.key)"
            class="divide-y divide-navy-700/10 border-t border-border-primary"
          >
            <li
              v-for="entry in group.items"
              :key="entry.key"
              class="flex flex-col gap-2 px-4 py-3 text-sm sm:flex-row sm:items-start sm:justify-between"
            >
              <span class="flex min-w-0 items-start gap-3">
                <!-- Solo dibujo: el grupo ya dice de qué tipo es -->
                <span class="mt-1.5 h-2 w-2 shrink-0 rounded-full" :class="LOOK[group.tone].dot" aria-hidden="true" />
                <span class="min-w-0 text-navy-700 [overflow-wrap:anywhere]">
                  {{ entry.text }}
                  <!-- Dónde está («Comportamiento · «Ausente»»), en etiquetas -->
                  <span v-if="entry.context" class="mt-1.5 flex flex-wrap gap-1.5">
                    <span
                      v-for="(part, index) in contextParts(entry.context)"
                      :key="index"
                      class="rounded-full bg-navy-700/5 px-2 py-0.5 text-xs text-navy-700"
                      >{{ part }}</span
                    >
                  </span>
                </span>
              </span>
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
import type { Component, ComponentPublicInstance } from 'vue'
import { ChevronDownIcon } from '@heroicons/vue/24/outline'
import type { StatusTone } from '~/components/atoms/StatusLine.vue'

/**
 * Una revisión antes (o después) de importar algo: un título enfocable, el
 * recuento debajo (anunciado al cambiar), una nota opcional y lo revisado. Por
 * defecto, los avisos agrupados por tipo: arriba, una tarjeta con cuántos hay
 * de cada uno; debajo, cada grupo con su icono, que se abre y se cierra, y en
 * cada aviso su texto, dónde está (`context`, en etiquetas) y, si hace falta,
 * una acción (`#item-action`, como «Crear cuentas»). La usan el informe de una
 * clase importada (`ImportReport`) y la revisión de una lista de alumnado
 * (`ManagedAccountsImport`), que pone su tabla en el hueco por defecto.
 */
export interface ReviewListEntry {
  key: string
  text: string
  /** Dónde está o cuántas veces sale: cada parte, separada por « · », va en su etiqueta. */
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

const props = withDefaults(
  defineProps<{
    title: string
    summary?: string
    groups?: ReviewListGroup[]
    /** El nivel del título; el de cada grupo, el siguiente. */
    headingLevel?: 2 | 3 | 4
    /** Una línea al final de la lista (los avisos que no han cabido). */
    footnote?: string
    /**
     * Con muchos avisos, empezar con solo el primer grupo abierto (lo que hay
     * que revisar). Sin esto, empiezan todos abiertos: así se ve la acción de
     * cualquier aviso («Crear cuentas») sin tener que buscarla.
     */
    openFirstOnly?: boolean
  }>(),
  { summary: undefined, groups: () => [], headingLevel: 3, footnote: undefined, openFirstOnly: false }
)

defineSlots<{
  default?: () => unknown
  note?: () => unknown
  'item-action'?: (props: { entry: ReviewListEntry; group: ReviewListGroup }) => unknown
}>()

/** El color de cada tono: de la tarjeta, del círculo del icono, del recuento y del punto de cada aviso. */
const LOOK: Record<
  StatusTone,
  { tile: string; circle: 'navy' | 'purple' | 'warning' | 'soft'; count: string; dot: string }
> = {
  warning: {
    tile: 'bg-warning-light hover:bg-warning/30',
    circle: 'warning',
    count: 'bg-warning text-navy-700',
    dot: 'bg-warning',
  },
  info: {
    tile: 'bg-purple-light/60 hover:bg-purple-light',
    circle: 'purple',
    count: 'bg-purple-light text-navy-700',
    dot: 'bg-purple-dark',
  },
  neutral: {
    tile: 'bg-navy-700/5 hover:bg-navy-700/10',
    circle: 'soft',
    count: 'bg-navy-700/10 text-navy-700',
    dot: 'bg-navy-700/40',
  },
  success: {
    tile: 'bg-navy-700/5 hover:bg-navy-700/10',
    circle: 'navy',
    count: 'bg-navy-700/10 text-navy-700',
    dot: 'bg-success',
  },
  error: {
    tile: 'bg-navy-700/5 hover:bg-navy-700/10',
    circle: 'navy',
    count: 'bg-navy-700/10 text-navy-700',
    dot: 'bg-error',
  },
}

const TILE_COLUMNS: Record<number, string> = { 2: 'grid-cols-2', 3: 'grid-cols-3' }

const headingId = `review-${useId()}`.replace(/[^\w-]/g, '-')
const headingRef = ref<HTMLElement | null>(null)

const panelId = (key: string) => `${headingId}-${key}`

/** Con `openFirstOnly`, hasta cuántos avisos se abren igualmente todos los grupos. */
const OPEN_ALL_UP_TO = 6
const opened = ref<string[]>([])
watch(
  () => props.groups.map(group => group.key).join(),
  () => {
    const keys = props.groups.map(group => group.key)
    // Al cambiar el modo cambian los avisos: lo que ya estaba abierto sigue abierto.
    const kept = opened.value.filter(key => keys.includes(key))
    if (kept.length) {
      opened.value = kept
      return
    }
    const total = props.groups.reduce((sum, group) => sum + group.items.length, 0)
    opened.value = props.openFirstOnly && total > OPEN_ALL_UP_TO ? keys.slice(0, 1) : keys
  },
  { immediate: true }
)

const isOpen = (key: string) => opened.value.includes(key)

function toggle(key: string) {
  opened.value = isOpen(key) ? opened.value.filter(k => k !== key) : [...opened.value, key]
}

const headers = new Map<string, HTMLElement>()
function setHeader(key: string, el: Element | ComponentPublicInstance | null) {
  if (el instanceof HTMLElement) headers.set(key, el)
  else headers.delete(key)
}

/** Desde su tarjeta: abre el grupo y lleva el foco a su título. */
async function reveal(key: string) {
  if (!isOpen(key)) opened.value = [...opened.value, key]
  await nextTick()
  headers.get(key)?.focus()
}

function contextParts(context: string): string[] {
  return context.split(' · ').filter(Boolean)
}

/** Lleva el foco al título: al llegar a la revisión o al quitar una fila. */
function focus() {
  headingRef.value?.focus()
}

defineExpose({ focus })
</script>
