<template>
  <Modal
    :model-value="modelValue"
    :title="t('student.components.submission_modal.title')"
    size="md"
    theme="light"
    persistent
    @update:model-value="handleClose"
  >
    <div class="space-y-4">
      <!-- Enigma info -->
      <div v-if="enigma" class="bg-gray-50 rounded-xl p-4">
        <div class="flex items-center gap-3">
          <div
            class="w-10 h-10 rounded-full bg-navy-700 flex items-center justify-center flex-shrink-0"
          >
            <span class="text-white font-bold text-sm">{{ enigmaNumber }}</span>
          </div>
          <div>
            <h4 class="font-semibold text-navy-700">{{ enigma.title }}</h4>
            <div class="mt-0.5 flex flex-wrap items-center gap-1.5">
              <span
                v-if="showXp"
                class="inline-flex items-center gap-1 text-xs text-navy-700 bg-purple-light px-2 py-0.5 rounded-full"
              >
                <XpIcon class="w-3 h-3" />{{ enigma.xp }} XP
              </span>
              <span
                v-if="enigma.coins && showCoins"
                class="inline-flex items-center gap-1 text-xs text-navy-700 bg-yellow-light px-2 py-0.5 rounded-full"
              >
                <CoinIcon class="w-3 h-3" />{{ enigma.coins }}
              </span>
              <span
                v-if="enigma.mana && showMana"
                class="inline-flex items-center gap-1 text-xs text-navy-700 bg-sky-light px-2 py-0.5 rounded-full"
              >
                <ManaIcon class="w-3 h-3" />{{ enigma.mana }}
              </span>
            </div>
          </div>
        </div>
      </div>

      <!-- El archivo de la entrega: campo con su etiqueta, zona para arrastrar y
           el error anunciado (`FileDropField`) -->
      <FileDropField
        ref="fileField"
        v-model="selectedFile"
        :label="t('student.components.submission_modal.file_label')"
        required
        accept=".zip,.rar,.7z"
        :max-bytes="MAX_BYTES"
        :drop-text="t('student.components.submission_modal.drag_hint')"
        :types-text="t('student.components.submission_modal.file_types')"
        :invalid-type-text="t('student.components.submission_modal.validation.invalid_type')"
        :too-large-text="t('student.components.submission_modal.validation.file_too_large')"
        :error="errors.file"
      />
    </div>

    <template #footer>
      <Button variant="outline" @click="handleClose(false)">
        {{ t('student.components.submission_modal.cancel_button') }}
      </Button>
      <Button variant="primary" :disabled="isSubmitting || !selectedFile" @click="handleSubmit">
        {{
          isSubmitting
            ? t('student.components.submission_modal.submitting_button')
            : t('student.components.submission_modal.submit_button')
        }}
      </Button>
    </template>
  </Modal>
</template>

<script setup lang="ts">
const { t } = useI18n()

interface Enigma {
  id: string
  title: string
  xp: number
  coins?: number
  mana?: number
}

interface Props {
  modelValue: boolean
  enigma?: Enigma | null
  enigmaNumber?: number
  // Hide a reward chip when that resource is disabled for the class.
  showXp?: boolean
  showCoins?: boolean
  showMana?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  enigma: null,
  enigmaNumber: 1,
  showXp: true,
  showCoins: true,
  showMana: true,
})

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  submit: [data: { enigmaId: string; file: File }]
}>()

/** Lo más que puede pesar una entrega. */
const MAX_BYTES = 50 * 1024 * 1024

const isSubmitting = ref(false)
const selectedFile = ref<File | null>(null)
const fileField = ref<{ reset: () => void } | null>(null)

const errors = reactive({
  file: '',
})

// Reset form when modal opens
watch(
  () => props.modelValue,
  isOpen => {
    if (isOpen) {
      resetForm()
    }
  }
)

// Elegido un archivo, el aviso de que faltaba ya no vale.
watch(selectedFile, file => {
  if (file) errors.file = ''
})

const resetForm = () => {
  errors.file = ''
  selectedFile.value = null
  fileField.value?.reset()
}

const validate = (): boolean => {
  errors.file = ''

  if (!selectedFile.value) {
    errors.file = t('student.components.submission_modal.validation.file_required')
    return false
  }

  return true
}

const handleSubmit = async () => {
  if (!validate() || !props.enigma) return

  isSubmitting.value = true

  try {
    emit('submit', {
      enigmaId: props.enigma.id,
      file: selectedFile.value!,
    })

    handleClose(false)
  } finally {
    isSubmitting.value = false
  }
}

const handleClose = (value: boolean) => {
  emit('update:modelValue', value)
}
</script>
