<template>
  <!-- El pie se queda fijo y solo hace scroll el cuerpo: en el móvil, con las
       seis partes, «Duplicar» no se queda fuera de la pantalla. -->
  <Modal
    :model-value="modelValue"
    size="md"
    :title="t('teacher.classes.index.duplicate.title')"
    sticky-chrome
    fit-content
    @update:model-value="emit('update:modelValue', $event)"
  >
    <p class="text-sm text-navy-700/80">
      {{ t('teacher.classes.index.duplicate.subtitle', { name: className }) }}
    </p>

    <!-- Cada parte, con la misma fila que las funcionalidades de la clase (con
         borde, sobre el blanco del diálogo): su nombre y su explicación son el
         nombre y la descripción accesibles del interruptor. -->
    <div class="mt-4 space-y-2">
      <ClassFeatureRow
        v-for="row in rows"
        :key="row.key"
        :icon="row.icon"
        :label="t(`teacher.classes.index.duplicate.items.${row.key}.label`)"
        :description="rowDescription(row.key)"
        :dimmed="isBlocked(row.key)"
        bordered
      >
        <template #action="{ labelId, descriptionId }">
          <!-- Bloqueada, se ve y se anuncia apagada, porque no se copia; la
               elección se guarda para cuando vuelvan las misiones. -->
          <Toggle
            :model-value="selected[row.key] && !isBlocked(row.key)"
            :disabled="isBlocked(row.key)"
            :aria-labelledby="labelId"
            :aria-describedby="descriptionId"
            @update:model-value="setPart(row.key, $event)"
          />
        </template>
      </ClassFeatureRow>
    </div>

    <template #footer>
      <Button variant="outline" :disabled="loading" @click="emit('update:modelValue', false)">
        {{ t('teacher.classes.index.duplicate.cancel') }}
      </Button>
      <Button variant="primary" :loading="loading" @click="confirm">
        {{ t('teacher.classes.index.duplicate.confirm') }}
      </Button>
    </template>
  </Modal>
</template>

<script setup lang="ts">
import {
  BookOpenIcon,
  Cog6ToothIcon,
  DocumentTextIcon,
  ShoppingBagIcon,
  HandRaisedIcon,
  FlagIcon,
} from '@heroicons/vue/24/outline'

export interface DuplicateOptions {
  narrative: boolean
  features: boolean
  shop: boolean
  behaviors: boolean
  missions: boolean
  /** Con las misiones, sus documentos y su insignia. */
  documentsAndBadges: boolean
}

type DuplicatePart = keyof DuplicateOptions

const props = defineProps<{
  modelValue: boolean
  className?: string
  loading?: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  confirm: [options: DuplicateOptions]
}>()

const { t } = useI18n()

// Misiones va primero: es lo que motivó el modal (copiar el contenido de verdad).
// Sus documentos e insignias, justo debajo: van con ellas.
const rows = [
  { key: 'missions', icon: FlagIcon },
  { key: 'documentsAndBadges', icon: DocumentTextIcon },
  { key: 'narrative', icon: BookOpenIcon },
  { key: 'features', icon: Cog6ToothIcon },
  { key: 'shop', icon: ShoppingBagIcon },
  { key: 'behaviors', icon: HandRaisedIcon },
] as const satisfies readonly { key: DuplicatePart; icon: unknown }[]

const fullCopy = (): DuplicateOptions => ({
  narrative: true,
  features: true,
  shop: true,
  behaviors: true,
  missions: true,
  documentsAndBadges: true,
})

const selected = ref<DuplicateOptions>(fullCopy())

function setPart(key: DuplicatePart, value: boolean) {
  selected.value[key] = value
}

/** Los documentos e insignias son de las misiones: sin ellas, no hay qué copiar. */
function isBlocked(key: DuplicatePart): boolean {
  return key === 'documentsAndBadges' && !selected.value.missions
}

/** Bloqueada, dice qué le falta, con palabras y no solo con el tono de la fila. */
function rowDescription(key: DuplicatePart): string {
  if (isBlocked(key)) {
    return t('teacher.classes.detail.settings.requires', {
      feature: t('teacher.classes.index.duplicate.items.missions.label'),
    })
  }
  return t(`teacher.classes.index.duplicate.items.${key}.desc`)
}

// Cada vez que se abre, resetea a copia completa (todo marcado).
watch(
  () => props.modelValue,
  open => {
    if (open) selected.value = fullCopy()
  }
)

function confirm() {
  const options = { ...selected.value }
  options.documentsAndBadges = options.missions && options.documentsAndBadges
  emit('confirm', options)
}
</script>
