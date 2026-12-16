<template>
  <!-- Pie fijo y cuerpo con scroll: en el móvil, casi a pantalla completa, los
       botones de cada paso se ven siempre. La ventana crece con lo que trae. -->
  <Modal
    :model-value="modelValue"
    :size="step === 'review' ? 'xl' : 'lg'"
    :title="modalTitle"
    :persistent="importer.busy.value"
    sticky-chrome
    fit-content
    @update:model-value="close"
  >
    <p class="mb-4 text-xs font-semibold uppercase tracking-wide text-navy-700/70">
      {{ t(`teacher.classes.import.step`, { n: STEP_NUMBER[step], total: 3, name: t(`teacher.classes.import.steps.${step}`) }) }}
    </p>

    <!-- Paso 1: elegir el archivo y subirlo -->
    <div v-if="step === 'choose'" class="space-y-5">
      <p class="text-sm">
        {{ t(`teacher.classes.import.intro`) }}
        {{ t(`teacher.classes.import.limit_note`) }}
      </p>

      <FileDropField
        ref="fileFieldRef"
        v-model="chosen"
        :label="t(`teacher.classes.import.file_label`)"
        :accept="IMPORT_ACCEPT"
        :max-bytes="IMPORT_MAX_BYTES"
        :types-text="typesText"
        :error="fieldError"
        :disabled="importer.busy.value"
      />

      <!-- Cómo va la subida: la barra con el número exacto y, para el lector de
           pantalla, de 10 en 10. -->
      <div v-if="showProgress" class="space-y-2">
        <p :id="progressLabelId" class="flex items-center gap-2 text-sm text-navy-700">
          <ArrowPathIcon
            v-if="phase === 'uploading' || phase === 'analyzing'"
            class="h-4 w-4 flex-shrink-0 animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
          <span>{{ progressText }}</span>
        </p>
        <div
          role="progressbar"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="importer.percent.value"
          :aria-labelledby="progressLabelId"
        >
          <ProgressBar :percentage="importer.percent.value" :label="percentLabel" />
        </div>
      </div>
      <p class="sr-only" aria-live="polite">{{ announcement }}</p>

      <!-- Lo que no ha ido bien, anunciado. Lo que se puede hacer (seguir la
           subida, volver a leer) es el botón principal del pie. -->
      <div
        v-if="choiceProblem"
        ref="choiceAlertRef"
        role="alert"
        tabindex="-1"
        class="flex items-start gap-2 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-700 focus:outline-none"
      >
        <ExclamationTriangleIcon class="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
        <span>{{ choiceProblem }}</span>
      </div>

      <!-- La lista del alumnado no es una clase: dónde va -->
      <section
        v-if="studentsList"
        :aria-labelledby="studentsTitleId"
        class="space-y-3 rounded-2xl bg-navy-700/5 p-4"
      >
        <h3 :id="studentsTitleId" class="text-sm font-semibold text-navy-700">
          {{ t(`teacher.classes.import.students_list.title`) }}
        </h3>
        <p class="text-sm">{{ t(`teacher.classes.import.students_list.text`) }}</p>
        <template v-if="accountTargets.length > 0">
          <MissionImportClassField
            v-model="accountsClassId"
            :label="t(`teacher.classes.import.students_list.class_label`)"
            :options="accountTargets"
            :empty-text="t(`teacher.classes.import.students_list.no_classes`)"
          />
          <Button
            v-if="accountsClassId"
            variant="outline"
            size="sm"
            :icon-left="UserPlusIcon"
            :to="`/profesor/clases/${accountsClassId}?cuentas=lista`"
          >
            {{ t(`teacher.classes.import.create_accounts`) }}
          </Button>
        </template>
        <InfoNote v-else>{{ t(`teacher.classes.import.students_list.no_classes`) }}</InfoNote>
      </section>
    </div>

    <!-- Paso 2: lo que trae, cómo llega y lo que hay que revisar -->
    <div v-else-if="step === 'review' && analysis">
     <div class="space-y-6">
      <div>
        <h3
          ref="reviewHeadingRef"
          tabindex="-1"
          class="text-base font-semibold text-navy-700 focus:outline-none"
        >
          {{ t(`teacher.classes.import.review_heading`) }}
        </h3>
        <p class="mt-1 text-sm">{{ sourceText }}</p>
      </div>

      <div v-if="analysis.modes.length > 1" class="space-y-2">
        <p class="text-sm font-medium text-navy-700">
          {{ t(`teacher.classes.import.mode_label`) }}
        </p>
        <OptionPillGroup
          v-model="importer.mode.value"
          :options="modeOptions"
          fluid
          min-item-width="11rem"
          :disabled="phase === 'creating'"
          :aria-label="t(`teacher.classes.import.mode_label`)"
        >
          <template #option="{ option, selected }">
            <span class="flex flex-col items-center gap-1 py-1">
              <component :is="MODE_ICONS[option.value]" class="h-6 w-6" aria-hidden="true" />
              <span class="text-base font-semibold">{{ option.label }}</span>
              <span class="text-xs" :class="selected ? 'text-white/80' : 'text-navy-700/70'">
                {{ t(`teacher.classes.import.modes.${option.value}_hint`) }}
              </span>
            </span>
          </template>
        </OptionPillGroup>
      </div>

      <InfoNote>{{ arrivesText }}</InfoNote>

      <!-- La vista previa, como la de una plantilla -->
      <div>
        <TemplateContentTabs
          :key="importer.upload.value?.id"
          :template="analysis.preview.template"
          :features="analysis.preview.features"
        />
        <p v-if="alsoText" class="mt-4 text-sm">{{ alsoText }}</p>
      </div>

      <ImportReport :items="visibleReport" :heading-level="3" open-first-only />

      <!-- Crear la clase: por qué no ha empezado, al final del cuerpo (junto al
           botón) y a la vista. -->
      <div
        v-if="createProblem"
        ref="createAlertRef"
        role="alert"
        class="flex items-start gap-2 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-700"
      >
        <ExclamationTriangleIcon class="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
        <span>{{ createProblem }}</span>
      </div>
     </div>
      <!-- Cómo va la creación. La región viva está siempre (fuera del v-if de su
           contenido) para que se anuncie al empezar; vacía, no ocupa sitio. -->
      <div ref="creatingRef" role="status" aria-live="polite">
        <p
          v-if="phase === 'creating'"
          class="mt-6 flex items-start gap-2 rounded-2xl bg-navy-700/5 px-4 py-3 text-sm text-navy-700"
        >
          <ArrowPathIcon
            class="mt-0.5 h-4 w-4 flex-shrink-0 animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
          <span>{{ t(`teacher.classes.import.creating_status`) }}</span>
        </p>
      </div>
    </div>

    <!-- Paso 3: hecho, o por qué no. Recibe el foco: el botón de crear ya no está. -->
    <div
      v-else-if="step === 'done' && phase === 'done'"
      ref="resultRef"
      role="status"
      tabindex="-1"
      class="text-center focus:outline-none"
    >
      <div class="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-mint/20">
        <CheckCircleIcon class="h-8 w-8 text-mint" aria-hidden="true" />
      </div>
      <p class="text-lg font-bold text-navy-700">{{ t(`teacher.classes.import.done_title`) }}</p>
      <p class="mt-1 text-sm">{{ t(`teacher.classes.import.done_text`, { name: className }) }}</p>
      <p class="mt-1 text-sm">{{ doneReviewText }}</p>
    </div>
    <div
      v-else-if="step === 'done'"
      ref="resultRef"
      role="alert"
      tabindex="-1"
      class="text-center focus:outline-none"
    >
      <div class="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-red-50">
        <ExclamationTriangleIcon class="h-8 w-8 text-red-700" aria-hidden="true" />
      </div>
      <p class="text-lg font-bold text-navy-700">{{ t(`teacher.classes.import.failed_title`) }}</p>
      <p class="mt-1 text-sm">{{ failedReason }}</p>
      <p class="mt-1 text-sm">{{ t(`teacher.classes.import.failed_nothing`) }}</p>
    </div>

    <template #footer>
      <!-- Solo botones, en una fila si caben (si no, se parten de uno en uno):
           los mensajes van en el cuerpo, que en el móvil tiene más sitio. -->
      <div class="flex w-full flex-wrap items-center justify-end gap-2 sm:gap-3">
        <!-- Paso 2: volver a elegir, a la izquierda -->
        <Button
          v-if="step === 'review'"
          variant="outline"
          size="md"
          class="mr-auto"
          :disabled="phase === 'creating'"
          @click="backToChoose"
        >
          {{ t(`teacher.classes.import.back`) }}
        </Button>
        <template v-if="step === 'done'">
          <Button variant="outline" size="md" @click="close">
            {{ t('common.actions.close') }}
          </Button>
          <Button v-if="phase === 'done'" variant="primary" size="md" @click="openClass">
            {{ t(`teacher.classes.import.go_class`) }}
          </Button>
          <Button v-else variant="primary" size="md" @click="startOver">
            {{ t(`teacher.classes.import.choose_another`) }}
          </Button>
        </template>
        <template v-else>
          <!-- Mientras se crea, cerrar no cancela nada: la clase se termina igual -->
          <Button variant="outline" size="md" @click="close">
            {{ phase === 'creating' ? t('common.actions.close') : t('common.actions.cancel') }}
          </Button>
          <!-- Paso 1: subir; con la subida cortada, seguirla; con la lectura
               fallida, volver a leer el mismo archivo ya subido (sin gastar
               otra importación del día). El mismo botón: el foco se queda. -->
          <Button
            v-if="step === 'choose'"
            variant="primary"
            size="md"
            :icon-left="primaryAction.icon"
            :loading="importer.busy.value"
            :disabled="!primaryAction.enabled"
            @click="primaryAction.run"
          >
            {{ primaryAction.label }}
          </Button>
          <Button
            v-else
            variant="primary"
            size="md"
            :loading="phase === 'creating'"
            :disabled="phase !== 'ready' && phase !== 'creating'"
            @click="importer.create()"
          >
            {{ phase === 'creating' ? t(`teacher.classes.import.creating`) : t(`teacher.classes.import.create`) }}
          </Button>
        </template>
      </div>
    </template>
  </Modal>
</template>

<script setup lang="ts">
import type { Component } from 'vue'
import {
  ArrowPathIcon,
  ArrowUpTrayIcon,
  ArrowUturnLeftIcon,
  DocumentPlusIcon,
  ExclamationTriangleIcon,
  UserPlusIcon,
} from '@heroicons/vue/24/outline'
import { CheckCircleIcon } from '@heroicons/vue/24/solid'
import type { ImportMode } from '~/types/transfer.types'
import { canInClass } from '~/utils/class-access'
import { reportForMode, reviewCount } from '~/utils/import-report'
import {
  announcedPercent,
  IMPORT_ACCEPT,
  IMPORT_MAX_BYTES,
  importFileKind,
  MCG_MAX_BYTES,
} from '~/utils/import-upload'
import { formatConjunction } from '~/utils/list-format'
import { formatNumber, formatSizeLimit } from '~/utils/number-format'

/**
 * «Importar una clase», desde Mis clases: un ZIP exportado desde ITAKAI (de esta
 * instalación o de otra) o la copia («Backup») de MyClassGame. En tres pasos:
 *  1. elegir el archivo, que se sube por trozos con su avance (`useClassImport`);
 *  2. revisar lo que trae, con la vista previa de las plantillas, el modo si
 *     hay dos («como clase nueva» o «restaurar la copia tal cual») y el
 *     informe de lo que hay que revisar;
 *  3. hecho, con el foco en el resultado, o por qué no se ha podido.
 * Nunca pisa una clase: siempre crea una nueva, de quien importa. Sin ventana
 * de confirmar: no destruye nada. Si se cierra mientras se crea, la clase se
 * termina en la API y el aviso de la app lleva a ella.
 */
const props = defineProps<{ modelValue: boolean }>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  /** La clase nueva ya está: para volver a pedir Mis clases. */
  imported: [classId: string]
}>()

type Step = 'choose' | 'review' | 'done'
const STEP_NUMBER: Record<Step, number> = { choose: 1, review: 2, done: 3 }
const MODE_ICONS: Record<ImportMode, Component> = {
  new: DocumentPlusIcon,
  restore: ArrowUturnLeftIcon,
}

const { t, locale } = useI18n()
const router = useRouter()
const classesStore = useClassesStore()
const importer = useClassImport()
const { rejectText } = useImportReport()

const phase = importer.phase
const analysis = importer.analysis

const chosen = ref<File | null>(null)
const fieldError = ref('')
const accountsClassId = ref<string | number>('')

const fileFieldRef = ref<{ reset: () => void; focus: () => void } | null>(null)
const reviewHeadingRef = ref<HTMLElement | null>(null)
const resultRef = ref<HTMLElement | null>(null)
const choiceAlertRef = ref<HTMLElement | null>(null)
const createAlertRef = ref<HTMLElement | null>(null)
const creatingRef = ref<HTMLElement | null>(null)

/** La importación que se estaba creando al cerrar la ventana: Mis clases la espera. */
const pendingImport = useState<string | null>('class-import:pending', () => null)

const progressLabelId = `import-progress-${useId()}`.replace(/[^\w-]/g, '-')
const studentsTitleId = `import-students-${useId()}`.replace(/[^\w-]/g, '-')

const step = computed<Step>(() => {
  if (phase.value === 'done' || phase.value === 'failed') return 'done'
  if (phase.value === 'ready' || phase.value === 'creating') return 'review'
  return 'choose'
})

const className = computed(() => analysis.value?.preview.template.name ?? '')

const modalTitle = computed(() =>
  step.value === 'review' && className.value
    ? t(`teacher.classes.import.title_named`, { name: className.value })
    : t(`teacher.classes.import.title`)
)

// ---- Paso 1 ----

const typesText = computed(() =>
  t(`teacher.classes.import.file_types`, { max: formatSizeLimit(IMPORT_MAX_BYTES, locale.value) })
)

const chosenKind = computed(() => (chosen.value ? importFileKind(chosen.value.name) : null))

// Un archivo nuevo deja atrás lo del anterior; la copia de MyClassGame tiene su propio tope.
watch(chosen, file => {
  if (!file) return
  if (phase.value === 'rejected' || phase.value === 'interrupted' || phase.value === 'analyze_failed') {
    importer.cancel()
    importer.reset()
  }
  if (importFileKind(file.name) === 'json' && file.size > MCG_MAX_BYTES) {
    fieldError.value = t(`teacher.classes.import.json_too_large`, {
      max: formatSizeLimit(MCG_MAX_BYTES, locale.value),
    })
    chosen.value = null
    return
  }
  fieldError.value = ''
})

/** Un CSV, o lo que la API ha reconocido como el CSV del alumnado de MyClassGame. */
const studentsList = computed(
  () =>
    (phase.value === 'idle' && chosenKind.value === 'csv') ||
    (phase.value === 'rejected' &&
      importer.rejection.value?.code === 'MCG_NOT_RECOGNIZED' &&
      importer.rejection.value.detail?.reason === 'students_csv')
)

/**
 * El archivo elegido ya se ha leído y no vale por su contenido: subirlo otra
 * vez daría lo mismo. Hay que elegir otro (los topes de hoy o una subida
 * caducada, en cambio, sí se pueden reintentar con el mismo).
 */
const rejectedContent = computed(() => {
  const code = importer.rejection.value?.code ?? ''
  return (
    phase.value === 'rejected' &&
    (code.startsWith('EXPORT_') || code.startsWith('MCG_') || code === 'IMPORT_TOO_LARGE')
  )
})

/** Se puede subir el elegido: no es un CSV ni el que ya se ha rechazado por lo que trae. */
const canUpload = computed(
  () => !!chosen.value && chosenKind.value !== 'csv' && !rejectedContent.value
)

/**
 * El botón principal del paso 1. Subir el archivo; con la subida cortada,
 * seguirla donde se quedó; con la lectura fallida por la red o la API, volver
 * a leer el archivo que ya está subido. Seguir o volver a leer usan la misma
 * importación: no gastan otra de las del día.
 */
const primaryAction = computed(() => {
  if (phase.value === 'interrupted') {
    return {
      label: t(`teacher.classes.import.resume`),
      icon: ArrowPathIcon,
      enabled: true,
      run: () => void importer.resume(),
    }
  }
  if (phase.value === 'analyze_failed') {
    return {
      label: t(`teacher.classes.import.retry_read`),
      icon: ArrowPathIcon,
      enabled: true,
      run: () => void importer.analyze(),
    }
  }
  return {
    label: t(`teacher.classes.import.upload`),
    icon: ArrowUpTrayIcon,
    enabled: canUpload.value,
    run: upload,
  }
})

/** Clases donde se pueden crear cuentas: activas y con administración. */
const accountTargets = computed(() =>
  classesStore.classes
    .filter(c => !c.archived && canInClass(c.myAccess, 'class.inviteCode'))
    .map(c => ({ value: c.id, label: c.name }))
)

function upload() {
  if (!chosen.value || !canUpload.value) return
  void importer.begin(chosen.value)
}

const showProgress = computed(() =>
  ['uploading', 'interrupted', 'analyzing'].includes(phase.value)
)

const percentLabel = computed(() =>
  t(`teacher.classes.import.percent`, { percent: formatNumber(importer.percent.value, locale.value) })
)

const progressText = computed(() => {
  if (phase.value === 'analyzing') return t(`teacher.classes.import.reading`)
  if (importer.retrying.value) return t(`teacher.classes.import.retrying`)
  if (phase.value === 'interrupted') return t(`teacher.classes.import.paused`)
  return t(`teacher.classes.import.uploading`)
})

/** Lo que oye el lector de pantalla: el avance de 10 en 10, los reintentos y la lectura. */
const announcement = computed(() => {
  if (phase.value === 'uploading' && importer.retrying.value) {
    return t(`teacher.classes.import.retrying`)
  }
  if (phase.value === 'uploading') {
    const percent = announcedPercent(importer.percent.value)
    return t(`teacher.classes.import.uploading_announce`, { percent: formatNumber(percent, locale.value) })
  }
  if (phase.value === 'analyzing') return t(`teacher.classes.import.reading`)
  return ''
})

/** Lo que ha fallado en el paso 1, con su motivo. */
const choiceProblem = computed(() => {
  if (phase.value === 'interrupted') return t(`teacher.classes.import.errors.interrupted`)
  if (phase.value === 'analyze_failed') return t(`teacher.classes.import.errors.analyze`)
  if (studentsList.value) {
    return chosenKind.value === 'csv' && phase.value === 'idle'
      ? t(`teacher.classes.import.students_list.csv`)
      : rejectText(importer.rejection.value)
  }
  if (phase.value === 'rejected') return rejectText(importer.rejection.value)
  return ''
})

// ---- Paso 2 ----

const sourceText = computed(() => {
  const current = analysis.value
  if (!current) return ''
  if (current.source === 'myclassgame') return t(`teacher.classes.import.source.myclassgame`)
  if (current.appVersion && current.formatVersion) {
    return t(`teacher.classes.import.source.itakai`, { app: current.appVersion, format: current.formatVersion })
  }
  if (current.formatVersion) return t(`teacher.classes.import.source.itakai_format`, { format: current.formatVersion })
  return t(`teacher.classes.import.source.itakai_plain`)
})

const modeOptions = computed(() =>
  (analysis.value?.modes ?? []).map(value => ({ value, label: t(`teacher.classes.import.modes.${value}`) }))
)

const arrivesText = computed(() =>
  [
    t(`teacher.classes.import.arrives`),
    importer.mode.value === 'restore' ? t(`teacher.classes.import.arrives_restore`) : t(`teacher.classes.import.arrives_new`),
  ].join(' ')
)

/** Lo que trae y no se ve en las pestañas: enigmas, pistas, documentos, insignias y ficheros. */
const alsoText = computed(() => {
  const counts = analysis.value?.preview.counts
  if (!counts) return ''
  const parts = (['enigmas', 'hints', 'documents', 'badges', 'files'] as const)
    .filter(key => counts[key] > 0)
    .map(key =>
      t(`teacher.classes.import.counts.${key}`, { count: formatNumber(counts[key], locale.value) }, counts[key])
    )
  if (parts.length === 0) return ''
  return t(`teacher.classes.import.also`, {
    list: formatConjunction(parts, locale.value, t('common.mission_map.and')),
  })
})

/** El informe que cuenta con el modo elegido (las fechas pasadas, solo al restaurar). */
const visibleReport = computed(() =>
  reportForMode(analysis.value?.report ?? [], importer.mode.value)
)

/** No se ha podido empezar a crear, pero se puede volver a intentar desde aquí. */
const createProblem = computed(() =>
  phase.value === 'ready' && importer.rejection.value
    ? rejectText(importer.rejection.value)
    : ''
)

// ---- Paso 3 ----

/** El informe de la clase creada: el de la tarea, o el leído con el modo elegido. */
const finalReport = computed(() => importer.task.value?.report ?? visibleReport.value)

const doneReviewText = computed(() => {
  const count = reviewCount(finalReport.value)
  return t(`teacher.classes.import.done_review`, { count: formatNumber(count, locale.value) }, count)
})

/** Por qué no se ha creado: el motivo si se sabe; si no, el general de crear. */
const failedReason = computed(() =>
  rejectText(importer.rejection.value, t('teacher.classes.import.errors.create'))
)

// La clase nueva ya cuenta en Mis clases, cierre o no la ventana.
watch(phase, value => {
  const classId = importer.task.value?.classId
  if (value === 'done' && classId) emit('imported', classId)
  if (value === 'done' || value === 'failed') pendingImport.value = null
})

// ---- Foco: cada paso, su encabezado o su resultado ----

watch(step, async (value, previous) => {
  await nextTick()
  if (value === 'review' && previous === 'choose') reviewHeadingRef.value?.focus()
  else if (value === 'done') resultRef.value?.focus()
  else if (value === 'choose' && previous) fileFieldRef.value?.focus()
})

// Un rechazo por lo que trae deja el botón principal desactivado: el foco va al
// motivo, no a la página. Creando, o con un error al crear, se ve lo que pasa
// aunque el informe sea largo.
watch(phase, async value => {
  await nextTick()
  if (value === 'rejected' && rejectedContent.value) choiceAlertRef.value?.focus()
  if (value === 'creating') creatingRef.value?.scrollIntoView({ block: 'nearest' })
})
watch(createProblem, async problem => {
  if (!problem) return
  await nextTick()
  createAlertRef.value?.scrollIntoView({ block: 'nearest' })
})

// ---- Acciones ----

function backToChoose() {
  importer.cancel()
  const file = chosen.value
  importer.reset()
  chosen.value = file
}

function startOver() {
  importer.reset()
  chosen.value = null
  fieldError.value = ''
  fileFieldRef.value?.reset()
}

function openClass() {
  const classId = importer.task.value?.classId
  close()
  if (classId) void router.push(`/profesor/clases/${classId}`)
}

function close() {
  // Cerrada mientras se crea: la clase llegará igual, y Mis clases se pone al día.
  if (phase.value === 'creating') pendingImport.value = importer.upload.value?.id ?? null
  importer.cancel()
  emit('update:modelValue', false)
}

// Cada vez que se abre, desde el principio.
watch(
  () => props.modelValue,
  open => {
    if (!open) return
    startOver()
    accountsClassId.value = ''
    void classesStore.ensureTeacherClasses()
  }
)
</script>
