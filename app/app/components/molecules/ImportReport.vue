<template>
  <ImportReviewList
    ref="listRef"
    :title="reviewTitle(items)"
    :summary="groups.length ? summaryOf(groups) : t('teacher.classes.import.report.none')"
    :groups="groups"
    :footnote="footnoteOf(items)"
    :heading-level="headingLevel"
    :open-first-only="openFirstOnly"
  >
    <template v-if="$slots['item-action']" #item-action="slotProps">
      <slot name="item-action" v-bind="slotProps" />
    </template>
  </ImportReviewList>
</template>

<script setup lang="ts">
import type { ReviewListEntry, ReviewListGroup } from '~/components/molecules/ImportReviewList.vue'
import type { ReviewItem } from '~/types/transfer.types'

/**
 * El informe de revisión de una clase importada, con sus textos: «Requiere
 * revisión (N)», cuántos hay de cada tipo y los avisos agrupados
 * (`ImportReviewList`). El mismo en el paso «Revisar» del importador y en el
 * aviso de la clase nueva (`ImportedClassNotice`). En `#item-action`, lo que
 * quien lo usa quiera ofrecer junto a un aviso («Crear cuentas»).
 */
const props = withDefaults(
  defineProps<{
    items: ReviewItem[]
    headingLevel?: 2 | 3 | 4
    /** Empezar con solo el primer grupo abierto, si hay muchos avisos (ver `ImportReviewList`). */
    openFirstOnly?: boolean
  }>(),
  { headingLevel: 3, openFirstOnly: false }
)

defineSlots<{
  'item-action'?: (props: { entry: ReviewListEntry; group: ReviewListGroup }) => unknown
}>()

const { t } = useI18n()
const { groupsOf, summaryOf, footnoteOf, reviewTitle } = useImportReport()

const groups = computed(() => groupsOf(props.items))

const listRef = ref<{ focus: () => void } | null>(null)

/** Lleva el foco al título del informe. */
function focus() {
  listRef.value?.focus()
}

defineExpose({ focus })
</script>
