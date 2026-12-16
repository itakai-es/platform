<template>
  <div
    class="flex flex-col gap-3 rounded-2xl border border-border-primary p-4 sm:flex-row sm:items-center sm:justify-between"
  >
    <div class="min-w-0">
      <p :id="labelId" class="font-semibold text-navy-700">{{ title }}</p>
      <p :id="descriptionId" class="mt-0.5 text-sm text-navy-700/80">{{ hint }}</p>
      <!-- Lo que cuenta cómo va la acción (la copia que se prepara…), debajo de la pista -->
      <slot name="details" />
    </div>
    <!-- En columna para que en móvil un botón ocupe todo el ancho, como si fuera
         hijo directo de la fila; un interruptor mantiene su tamaño. -->
    <div class="flex flex-shrink-0 flex-col">
      <slot name="action" :label-id="labelId" :description-id="descriptionId" />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * Una acción de los ajustes de una clase: qué hace y una pista a la izquierda,
 * y su control (un botón, un interruptor…) a la derecha, en el hueco `#action`.
 * En móvil el control baja debajo del texto. La usan las filas de Gestión
 * (publicar como plantilla, duplicar) y la de salir de la clase en Profesorado.
 * El título y la pista llevan id, como en `ClassFeatureRow`: un interruptor en
 * `#action` los usa como nombre y descripción accesibles (un botón ya tiene su
 * propio texto y no los necesita). Debajo de la pista, el hueco `#details`
 * cuenta cómo va la acción si dura (la copia de «Exportar la clase»).
 */
defineProps<{
  title: string
  hint: string
}>()

defineSlots<{
  action?: (props: { labelId: string; descriptionId: string }) => unknown
  details?: () => unknown
}>()

const labelId = useId()
const descriptionId = useId()
</script>
