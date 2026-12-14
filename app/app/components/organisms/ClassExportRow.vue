<template>
  <SettingsActionRow
    :title="t('teacher.classes.export.title')"
    :hint="t('teacher.classes.export.hint')"
  >
    <template #action>
      <!-- Sin ventana ni confirmación: no cambia nada de la clase. Mientras se
           prepara está ocupado, no desactivado: el foco se queda en él. -->
      <Button
        type="button"
        variant="outline"
        size="md"
        :icon-left="ArrowDownTrayIcon"
        :loading="requesting || state === 'preparing'"
        @click="request"
      >
        {{ t('teacher.classes.export.cta') }}
      </Button>
    </template>
    <template #details>
      <ClassExportStatus :class-id="classId" />
    </template>
  </SettingsActionRow>
</template>

<script setup lang="ts">
import { ArrowDownTrayIcon } from '@heroicons/vue/24/outline'

/**
 * La fila «Exportar la clase» de Ajustes → Gestión: «Exportar» encarga la copia
 * en segundo plano y debajo de la pista se ve cómo va (`ClassExportStatus`), con
 * «Descargar» cuando está lista. Lo mismo que «Descargar copia» de la papelera
 * (`useClassExport`).
 */
const props = defineProps<{ classId: string }>()

const { t } = useI18n()
const { state, requesting, request } = useClassExport(props.classId)
</script>
