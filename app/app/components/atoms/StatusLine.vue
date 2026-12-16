<template>
  <!-- El icono es solo dibujo: lo que significa lo dice el texto (o el grupo en
       el que va), nunca solo el color. -->
  <span class="flex items-start gap-1.5 text-navy-700">
    <component
      :is="icon ?? ICONS[tone]"
      class="mt-0.5 h-4 w-4 shrink-0"
      :class="COLORS[tone]"
      aria-hidden="true"
    />
    <span class="min-w-0 [overflow-wrap:anywhere]"><slot /></span>
  </span>
</template>

<script setup lang="ts">
import type { Component } from 'vue'
import {
  CheckCircleIcon,
  ExclamationTriangleIcon,
  InformationCircleIcon,
  MinusCircleIcon,
  XCircleIcon,
} from '@heroicons/vue/24/outline'

/**
 * Un estado con su icono delante: cada fila de la revisión de una lista de
 * alumnado («Lista para crear», «Falta el nombre»…). El tono elige el icono y
 * su color; `icon` cambia el icono si el del tono no es el que mejor lo cuenta.
 * Sus tonos son también los de los grupos del informe de una clase importada
 * (`ImportReviewList`).
 */
export type StatusTone = 'success' | 'warning' | 'error' | 'info' | 'neutral'

withDefaults(defineProps<{ tone?: StatusTone; icon?: Component }>(), {
  tone: 'info',
  icon: undefined,
})

const ICONS: Record<StatusTone, Component> = {
  success: CheckCircleIcon,
  warning: ExclamationTriangleIcon,
  error: XCircleIcon,
  info: InformationCircleIcon,
  neutral: MinusCircleIcon,
}

const COLORS: Record<StatusTone, string> = {
  success: 'text-success',
  warning: 'text-warning',
  error: 'text-error',
  info: 'text-navy-700',
  neutral: 'text-navy-700/70',
}
</script>
