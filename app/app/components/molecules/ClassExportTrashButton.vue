<template>
  <!-- Encarga la copia y, cuando está lista, la baja; mientras se prepara,
       espera ocupado (no desactivado: el foco se queda en él) -->
  <Button
    type="button"
    variant="outline"
    size="md"
    :icon-left="ArrowDownTrayIcon"
    :loading="requesting || downloading || state === 'preparing'"
    :disabled="disabled"
    :aria-describedby="describedBy"
    @click="act"
  >
    {{ t('teacher.classes.export.trash_cta') }}
  </Button>
</template>

<script setup lang="ts">
import { ArrowDownTrayIcon } from '@heroicons/vue/24/outline'

/**
 * «Descargar copia» de una clase de la papelera: el mismo circuito que
 * «Exportar la clase» de Gestión (`useClassExport`), en un solo botón. La línea
 * que cuenta cómo va (`ClassExportStatus`) la pone la fila, junto a sus datos.
 */
const props = defineProps<{
  classId: string
  disabled?: boolean
  /** Id de lo que nombra la clase, para quien no ve la fila entera. */
  describedBy?: string
}>()

const { t } = useI18n()
const { state, requesting, downloading, request, download } = useClassExport(props.classId)

function act() {
  if (state.value === 'ready') void download()
  else void request()
}
</script>
