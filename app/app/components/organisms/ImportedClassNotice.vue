<template>
  <section
    v-if="report"
    :aria-labelledby="titleId"
    class="rounded-2xl border border-border-primary bg-white p-4 sm:p-5"
  >
    <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div class="flex min-w-0 items-start gap-3">
        <IconCircle :icon="ArrowDownTrayIcon" size="sm" />
        <div class="min-w-0">
          <h2 :id="titleId" class="text-base font-semibold text-navy-700">{{ title }}</h2>
          <p class="text-sm text-navy-700/80">{{ countText }}</p>
        </div>
      </div>
      <div class="flex flex-shrink-0 flex-wrap gap-2">
        <Button
          v-if="items.length > 0"
          variant="outline"
          size="sm"
          :aria-expanded="open"
          :aria-controls="panelId"
          @click="open = !open"
        >
          {{ open ? t(`teacher.classes.import.notice.hide_report`) : t(`teacher.classes.import.notice.show_report`) }}
        </Button>
        <Button variant="ghost" size="sm" :loading="dismissing" @click="dismiss">
          {{ t('common.actions.close') }}
          <span class="sr-only">{{ t(`teacher.classes.import.notice.close_hint`) }}</span>
        </Button>
      </div>
    </div>

    <!-- El informe entero, a petición: en lista, también en el móvil -->
    <div v-show="open" :id="panelId" class="mt-4 border-t border-navy-700/10 pt-4">
      <ImportReport v-if="open" :items="items" :heading-level="3">
        <template #item-action="{ entry }">
          <Button
            v-if="entry.code === MCG_STUDENTS_NOT_IMPORTED && canCreateAccounts"
            variant="outline"
            size="sm"
            class="flex-shrink-0"
            :icon-left="UserPlusIcon"
            @click="emit('create-accounts')"
          >
            {{ t('teacher.classes.import.create_accounts') }}
          </Button>
        </template>
      </ImportReport>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ArrowDownTrayIcon, UserPlusIcon } from '@heroicons/vue/24/outline'
import type { ClassImportReport } from '~/types/transfer.types'
import { MCG_STUDENTS_NOT_IMPORTED, reviewCount } from '~/utils/import-report'
import { formatNumber } from '~/utils/number-format'

/**
 * El aviso de una clase que viene de un archivo, arriba en la clase, para quien
 * la importó y hasta que lo cierre: «Viene de un archivo: N cosas por revisar ·
 * Ver el informe · Cerrar». El informe es el que se guardó al crearla
 * (`GET /teacher/classes/:classId/import-report`); cerrarlo lo quita para
 * siempre (`POST /teacher/imports/:id/dismiss`). El aviso del alumnado de
 * MyClassGame, que no se trae, lleva a «Crear cuentas» de la clase.
 *
 * Sin informe (una clase que no se importó, o de otra persona) no pinta nada.
 */
const props = defineProps<{
  classId: string
  /** Puede crear cuentas en la clase (la administra y no está archivada). */
  canCreateAccounts?: boolean
}>()

const emit = defineEmits<{
  'create-accounts': []
  /** Cerrado: el foco se va con él, quien lo usa lo pone en su sitio. */
  dismissed: []
}>()

const { t, locale } = useI18n()
const config = useRuntimeConfig()
const toast = useToast()

const report = ref<ClassImportReport | null>(null)
const open = ref(false)
const dismissing = ref(false)

const titleId = `imported-${useId()}`.replace(/[^\w-]/g, '-')
const panelId = `${titleId}-report`

const items = computed(() => report.value?.report ?? [])

const title = computed(() =>
  report.value?.source === 'myclassgame' ? t(`teacher.classes.import.notice.title_myclassgame`) : t(`teacher.classes.import.notice.title_itakai`)
)

const countText = computed(() => {
  const count = reviewCount(items.value)
  return t(`teacher.classes.import.notice.count`, { count: formatNumber(count, locale.value) }, count)
})

async function load() {
  try {
    report.value = await $fetch<ClassImportReport | null>(
      `${config.public.apiBase}/teacher/classes/${props.classId}/import-report`
    )
  } catch {
    // Sin informe que enseñar: la clase se ve igual.
    report.value = null
  }
}

async function dismiss() {
  const current = report.value
  if (!current || dismissing.value) return
  dismissing.value = true
  try {
    await $fetch(`${config.public.apiBase}/teacher/imports/${current.transferId}/dismiss`, {
      method: 'POST',
    })
    report.value = null
    emit('dismissed')
  } catch {
    toast.error(t(`teacher.classes.import.notice.dismiss_error`))
  } finally {
    dismissing.value = false
  }
}

watch(
  () => props.classId,
  () => {
    open.value = false
    void load()
  },
  { immediate: true }
)
</script>
