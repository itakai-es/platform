<template>
  <div class="space-y-6">
    <!-- Sub-navegación (pills) -->
    <div class="flex gap-2 overflow-x-auto scrollbar-subtle">
      <button
        v-for="s in sections"
        :key="s.id"
        :class="[
          'px-4 py-2 rounded-full text-sm font-medium whitespace-nowrap transition-colors',
          activeSection === s.id
            ? 'bg-navy-700 text-white'
            : 'bg-surface border border-border-primary text-navy-700 hover:bg-gray-50',
        ]"
        @click="activeSection = s.id"
      >
        {{ s.label }}
      </button>
    </div>

    <!-- Lo que el nivel propio no deja cambiar se ve, pero desactivado -->
    <InfoNote v-if="readOnlyNote">{{ readOnlyNote }}</InfoNote>

    <!-- Section: Datos generales -->
    <div v-if="activeSection === 'general'">
      <form @submit.prevent="saveGeneral">
        <fieldset :disabled="!canEditContent" class="min-w-0 space-y-6">
          <!-- Identidad: nombre + clasificación (los metadatos alimentan los
               filtros del marketplace; obligatorios al publicar como plantilla). -->
          <SettingsSection
            :title="t('teacher.classes.detail.settings.general.identity_title')"
            :hint="t('teacher.classes.detail.settings.general.identity_hint')"
          >
            <FormField
              id="cfg-name"
              v-model="general.name"
              :label="t('teacher.classes.detail.settings.general.name_label')"
              required
            />

            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label class="text-sm font-medium text-text-primary mb-2 block">
                  {{ t('teacher.classes.detail.settings.general.language_label') }}
                </label>
                <SelectDropdown
                  :model-value="general.language"
                  :options="languageOptions"
                  :error="publishErrors.language"
                  :disabled="!canEditSettings"
                  :placeholder="t('teacher.classes.detail.settings.general.metadata_none')"
                  @update:model-value="setLanguage"
                />
              </div>
              <div>
                <label class="text-sm font-medium text-text-primary mb-2 block">
                  {{ t('teacher.classes.detail.settings.general.province_label') }}
                </label>
                <SelectDropdown
                  :model-value="general.province"
                  :options="provinceOptions"
                  :disabled="!canEditSettings"
                  searchable
                  :placeholder="t('teacher.classes.detail.settings.general.metadata_none')"
                  :search-placeholder="t('teacher.classes.detail.settings.general.metadata_search')"
                  @update:model-value="general.province = String($event)"
                />
              </div>
              <div>
                <label class="text-sm font-medium text-text-primary mb-2 block">
                  {{ t('teacher.classes.detail.settings.general.level_label') }}
                </label>
                <SelectDropdown
                  :model-value="general.educationLevel"
                  :options="educationLevelOptions"
                  :error="publishErrors.educationLevel"
                  :disabled="!canEditSettings"
                  :placeholder="t('teacher.classes.detail.settings.general.metadata_none')"
                  @update:model-value="setEducationLevel"
                />
              </div>
              <div>
                <label class="text-sm font-medium text-text-primary mb-2 block">
                  {{ t('teacher.classes.detail.settings.general.subject_label') }}
                </label>
                <SelectDropdown
                  :model-value="general.subject"
                  :disabled="!canEditSettings || !general.educationLevel"
                  :options="subjectOptions"
                  searchable
                  :error="publishErrors.subject"
                  :placeholder="
                    general.educationLevel
                      ? t('teacher.classes.detail.settings.general.metadata_none')
                      : t('teacher.classes.detail.settings.general.subject_needs_level')
                  "
                  :search-placeholder="t('teacher.classes.detail.settings.general.metadata_search')"
                  @update:model-value="setSubject"
                />
              </div>
            </div>
          </SettingsSection>

          <SettingsSection :title="t('teacher.classes.detail.settings.general.schedule_label')">
            <ClassScheduleCalendar v-model="scheduleConfig" />
          </SettingsSection>

          <SettingsSection :title="t('teacher.classes.detail.settings.general.background_label')">
            <CoverImageField
              :image="general.backgroundImage"
              :generating="generatingImage"
              :generate-label="t('teacher.classes.detail.settings.general.background_generate')"
              :regenerate-label="t('teacher.classes.detail.settings.general.background_regenerate')"
              :upload-label="t('teacher.classes.detail.settings.general.background_upload')"
              :clear-label="t('teacher.classes.detail.settings.general.background_clear')"
              @generate="regenerateImage"
              @upload="handleCoverUpload"
              @clear="clearImage"
            />
          </SettingsSection>

          <!-- Guardar o descartar, debajo de las secciones, como en Niveles -->
          <template v-if="canEditContent">
            <div class="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="md"
                :disabled="!generalDirty || savingGeneral"
                @click="resetGeneral"
              >
                {{ t('teacher.classes.detail.settings.general.discard') }}
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="md"
                :disabled="!generalDirty || savingGeneral"
                :loading="savingGeneral"
              >
                {{ t('teacher.classes.detail.settings.general.save') }}
              </Button>
            </div>
          </template>
        </fieldset>
      </form>
    </div>

    <!-- Section: Funcionalidades -->
    <div v-else-if="activeSection === 'features'" class="space-y-6">
      <!-- Archivada o en la papelera: se ven, pero no se cambian (la API lo
           rechaza); el nombre, la portada, el horario y los niveles, sí -->
      <InfoNote v-if="closedNote">{{ closedNote }}</InfoNote>
      <!-- Column-major en sm+ con 5 filas auto: las 5 primeras van a la columna
           izquierda (el ranking, la comparación y los módulos) y las 5 últimas a la
           derecha (los recursos y los sonidos). -->
      <div
        class="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:grid-flow-col sm:grid-rows-[repeat(5,auto)]"
      >
        <template v-for="flag in order" :key="flag">
          <ClassFeatureRow
            :icon="meta[flag].icon"
            :label="featureLabel(flag)"
            :description="featureDescription(flag)"
            :dimmed="isBlocked(flag)"
          >
            <template #action="{ labelId, descriptionId }">
              <Toggle
                :model-value="localSettings[flag]"
                :disabled="!canEditFeatures || isBlocked(flag)"
                :aria-labelledby="labelId"
                :aria-describedby="descriptionId"
                @update:model-value="setFlag(flag, $event)"
              />
            </template>
          </ClassFeatureRow>
          <!-- Junto al ranking, pero fila propia: se puede tener con el ranking apagado -->
          <ClassFeatureRow
            v-if="flag === 'rankings'"
            :icon="ScaleIcon"
            :label="t('teacher.classes.detail.settings.compare.label')"
            :description="t('teacher.classes.detail.settings.compare.desc')"
          >
            <template #action="{ labelId, descriptionId }">
              <Toggle
                :model-value="compareOn"
                :disabled="!canEditFeatures"
                :aria-labelledby="labelId"
                :aria-describedby="descriptionId"
                @update:model-value="setCompare"
              />
            </template>
          </ClassFeatureRow>
        </template>
      </div>

      <!-- Con el ranking encendido se abren sus opciones; apagado, lo ve solo el profesorado -->
      <ClassRankingOptions
        v-if="localSettings.rankings"
        :class-id="classId"
        :settings="localSettings"
        :config="localRanking"
        :can-edit="canEditFeatures"
        @update="onRankingUpdate"
      />

      <!-- En pruebas: funcionalidades nuevas, apagadas de entrada y con su
           etiqueta «Beta». No salen en la ficha pública de una plantilla. -->
      <section aria-labelledby="cfg-beta-title" class="space-y-3">
        <div>
          <h3 id="cfg-beta-title" class="font-semibold text-navy-700">
            {{ t('teacher.classes.detail.settings.beta.title') }}
          </h3>
          <p class="mt-0.5 text-sm text-navy-700/70">
            {{ t('teacher.classes.detail.settings.beta.hint') }}
          </p>
        </div>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <ClassFeatureRow
            v-for="flag in betaOrder"
            :key="flag"
            :icon="meta[flag].icon"
            :label="featureLabel(flag)"
            :description="featureDescription(flag)"
          >
            <template #badge>
              <Badge variant="info" size="sm">{{ t('common.mission_map.beta') }}</Badge>
            </template>
            <template #action="{ labelId, descriptionId }">
              <Toggle
                :model-value="localSettings[flag]"
                :disabled="!canEditFeatures"
                :aria-labelledby="labelId"
                :aria-describedby="descriptionId"
                @update:model-value="setFlag(flag, $event)"
              />
            </template>
          </ClassFeatureRow>
        </div>
      </section>
    </div>

    <!-- Section: Niveles (sistema de niveles configurable de la clase) -->
    <fieldset v-else-if="activeSection === 'levels'" :disabled="!canEditSettings" class="min-w-0">
      <ClassLevelsPanel
        :class-id="classId"
        :level-config="classData?.levelConfig"
        @update="emit('levels-update', $event)"
      />
    </fieldset>

    <!-- Section: Gestión (acciones sobre la clase: publicar como plantilla,
         duplicar, exportar y eliminar). Separada del formulario para que ninguna
         acción cuelgue del botón de "Guardar cambios". -->
    <SettingsSection
      v-else-if="activeSection === 'management'"
      :title="t('teacher.classes.detail.settings.management.title')"
      :hint="t('teacher.classes.detail.settings.management.hint')"
      body-class="space-y-3"
    >
      <!-- Publicar como plantilla en el marketplace (solo el propietario). La
           validación de metadatos (asignatura/nivel/idioma) salta a Datos
           generales y los resalta. -->
      <SettingsActionRow
        v-if="can('class.publishTemplate')"
        :title="t('teacher.classes.detail.settings.general.publish_title')"
        :hint="t('teacher.classes.detail.settings.general.publish_hint')"
      >
        <!-- Publicada, junto al interruptor, el enlace de su ficha pública: el
             que se comparte para que la vean sin cuenta. -->
        <template #action="{ labelId, descriptionId }">
          <div class="flex items-center gap-3">
            <Button
              v-if="isTemplate"
              type="button"
              variant="outline"
              size="sm"
              :icon-left="LinkIcon"
              @click="copyTemplateLink(classId)"
            >
              {{ t('common.templates.copy_link') }}
            </Button>
            <Toggle
              :model-value="isTemplate"
              :disabled="publishing"
              :aria-labelledby="labelId"
              :aria-describedby="descriptionId"
              @update:model-value="togglePublish"
            />
          </div>
        </template>
      </SettingsActionRow>

      <!-- Duplicar clase -->
      <SettingsActionRow
        :title="t('teacher.classes.detail.settings.general.duplicate_title')"
        :hint="t('teacher.classes.detail.settings.general.duplicate_hint')"
      >
        <template #action>
          <Button
            type="button"
            variant="outline"
            size="md"
            :icon-left="DocumentDuplicateIcon"
            :disabled="duplicating"
            @click="duplicateModalOpen = true"
          >
            {{ t('teacher.classes.detail.settings.general.duplicate_cta') }}
          </Button>
        </template>
      </SettingsActionRow>

      <!-- Exportar: una copia del diseño en un archivo, en segundo plano -->
      <ClassExportRow v-if="canExport" :class-id="classId" />

      <!-- Eliminar: a la papelera, con el aviso de lo que se perderá (solo el propietario) -->
      <ClassTrashAction
        v-if="can('class.delete')"
        :class-id="classId"
        :class-name="classData?.name ?? ''"
        @trashed="emit('trashed')"
      />
    </SettingsSection>

    <!-- Section: Profesorado -->
    <ClassTeachersPanel
      v-else-if="activeSection === 'teachers'"
      :class-id="classId"
      :class-name="classData?.name ?? ''"
      :access="access"
      @access-change="emit('access-change', $event)"
      @left="emit('left')"
    />

    <!-- Modal de duplicado: reutiliza el mismo componente/opciones que el listado. -->
    <DuplicateClassModal
      v-model="duplicateModalOpen"
      :class-name="general.name"
      :loading="duplicating"
      @confirm="confirmDuplicate"
    />
  </div>
</template>

<script setup lang="ts">
import {
  ShoppingBagIcon,
  ChartBarIcon,
  ScaleIcon,
  SparklesIcon,
  HandRaisedIcon,
  SpeakerWaveIcon,
  DocumentDuplicateIcon,
  LinkIcon,
  MapIcon,
} from '@heroicons/vue/24/outline'
import type { DuplicateOptions } from '~/components/organisms/DuplicateClassModal.vue'
import CoinIcon from '~/components/atoms/CoinIcon.vue'
import ManaIcon from '~/components/atoms/ManaIcon.vue'
import XpIcon from '~/components/atoms/XpIcon.vue'
import LifeIcon from '~/components/atoms/LifeIcon.vue'
import type { Component } from 'vue'
import type { ClassAccess, ClassSettings, LevelConfig } from '~/types/class.types'
import {
  normalizeScheduleSlots,
  scheduleSlotHasContent,
  type ScheduleConfig,
} from '~/types/schedule.types'
import { scheduleSlotsFromText } from '~/utils/schedule-text'
import {
  resolveClassSettings,
  coerceClassSettings,
  classSettingNeedsResource,
} from '~/utils/class-settings'
import {
  compareEnabled,
  normalizeRankingSwitch,
  rankingTypesToTurnOn,
  resolveRankingConfig,
  type RankingConfig,
} from '~/utils/ranking-config'
import {
  CLASS_LANGUAGES,
  subjectsForLevel,
  CLASS_EDUCATION_LEVELS,
  SPANISH_PROVINCES,
} from '~/utils/class-metadata'

interface GeneralData {
  name: string
  schedule: string
  backgroundImage: string
  subject: string
  language: string
  educationLevel: string
  province: string
}

const props = defineProps<{
  classId: string
  classData?: {
    name?: string
    schedule?: string | null
    narrative?: string | null
    backgroundImage?: string | null
    subject?: string | null
    language?: string | null
    educationLevel?: string | null
    province?: string | null
    isTemplate?: boolean | null
    invitationCode?: string
    settings?: Partial<ClassSettings> | null
    archived?: boolean
    deletedAt?: string | null
    levelConfig?: LevelConfig | null
    rankingConfig?: unknown
    scheduleConfig?: ScheduleConfig | ScheduleConfig[] | null
  } | null
  /** Acceso propio en la clase: lo que su nivel no permite cambiar se ve desactivado. */
  access?: ClassAccess | null
}>()

const emit = defineEmits<{
  update: [settings: ClassSettings]
  'general-update': [data: GeneralData & { scheduleConfig?: ScheduleConfig[] }]
  'levels-update': [levelConfig: LevelConfig]
  'ranking-update': [rankingConfig: RankingConfig]
  'access-change': [access: ClassAccess | null]
  left: []
  trashed: []
}>()

const { t, locale } = useI18n()
const { coinLabel } = useCoinLabel()
const route = useRoute()
const router = useRouter()
const teacherStore = useTeacherStore()
const classesStore = useClassesStore()
const toast = useToast()
const { copyTemplateLink } = useTemplateLink()
const config = useRuntimeConfig()

// --------- Permisos ---------
// El nombre, el horario y la portada son contenido (edición); los metadatos,
// las funcionalidades y los niveles son ajustes (administración).
const { can } = useClassPermissions(() => props.access)
const canEditContent = computed(() => can('class.editContent'))
const canEditSettings = computed(() => can('class.editSettings'))

/**
 * Archivada o en la papelera: sus funcionalidades y su ranking no se cambian (la API
 * responde 409) y se dice por qué. El resto de ajustes sí.
 */
const closedNote = computed(() => {
  if (props.classData?.deletedAt) return t('teacher.classes.detail.settings.features.closed_trash')
  if (props.classData?.archived) return t('teacher.classes.detail.settings.features.closed_archived')
  return ''
})
const canEditFeatures = computed(() => canEditSettings.value && !closedNote.value)
/** Exportar: con lectura; con la clase en la papelera, solo quien tiene la propiedad. */
const canExport = computed(
  () => can('class.export') && (!props.classData?.deletedAt || props.access?.isOwner === true)
)

// --------- Sub-navegación (pills) ---------
type SectionId = 'general' | 'features' | 'levels' | 'management' | 'teachers'
// Va en la URL (`?seccion=gestion`), como la vista de Alumnado (`?vista=`): el
// aviso de «copia lista» lleva a Gestión, y atrás y recargar la conservan. Sin
// `seccion`, Datos generales.
const SECTION_IN_URL: Record<Exclude<SectionId, 'general'>, string> = {
  features: 'funcionalidades',
  levels: 'niveles',
  management: 'gestion',
  teachers: 'profesorado',
}
const activeSection = computed<SectionId>({
  get: () => {
    const found = Object.entries(SECTION_IN_URL).find(([, slug]) => slug === route.query.seccion)
    return found ? (found[0] as SectionId) : 'general'
  },
  set: section => {
    if (section === activeSection.value) return
    const query = { ...route.query }
    if (section === 'general') delete query.seccion
    else query.seccion = SECTION_IN_URL[section]
    void router.replace({ query })
  },
})
const sections = computed<{ id: SectionId; label: string }[]>(() => [
  { id: 'general', label: t('teacher.classes.detail.settings.general.title') },
  { id: 'features', label: t('teacher.classes.detail.settings.features.title') },
  { id: 'levels', label: t('teacher.classes.detail.settings.levels.title') },
  { id: 'management', label: t('teacher.classes.detail.settings.management.title') },
  { id: 'teachers', label: t('teacher.classes.detail.teachers.title') },
])

/** Aviso de solo lectura de la sección abierta, si el nivel propio no llega. */
const readOnlyNote = computed(() => {
  if (activeSection.value === 'teachers' || activeSection.value === 'management') return ''
  if (!props.access || canEditSettings.value) return ''
  if (activeSection.value === 'general' && canEditContent.value) {
    return t('teacher.classes.detail.settings.edit_level_note')
  }
  return t('teacher.classes.detail.read_only_notice')
})

// --------- Datos generales ---------
const buildGeneral = (): GeneralData => ({
  name: props.classData?.name ?? '',
  schedule: props.classData?.schedule ?? '',
  backgroundImage: props.classData?.backgroundImage ?? '',
  subject: props.classData?.subject ?? '',
  language: props.classData?.language ?? '',
  educationLevel: props.classData?.educationLevel ?? '',
  province: props.classData?.province ?? '',
})

const general = ref<GeneralData>(buildGeneral())
const generalSnapshot = ref<GeneralData>(buildGeneral())
const savingGeneral = ref(false)

// Horario: el calendario edita una lista de tramos que se persiste en la
// columna `scheduleConfig` (las clases antiguas guardan un objeto único; se
// normaliza a lista al leer). `scheduleText` deriva el resumen para el campo
// `schedule` (string) que muestran las tarjetas. Si la clase no tiene config
// guardada, el calendario se rellena leyendo ese texto.
const buildScheduleConfig = (): ScheduleConfig[] => {
  const saved = props.classData?.scheduleConfig
  if (saved)
    return normalizeScheduleSlots(
      JSON.parse(JSON.stringify(saved)) as ScheduleConfig | ScheduleConfig[]
    )
  return normalizeScheduleSlots(scheduleSlotsFromText(props.classData?.schedule))
}
const filledSlots = (slots: ScheduleConfig[]) => slots.filter(scheduleSlotHasContent)
const scheduleConfig = ref<ScheduleConfig[]>(buildScheduleConfig())
const scheduleConfigSnapshot = ref<ScheduleConfig[]>(buildScheduleConfig())
const { scheduleText } = useClassCalendar(scheduleConfig)

// Setters de los selects de metadatos. Se extraen a métodos porque Prettier
// expande los handlers inline multi-sentencia a varias líneas y el compilador
// de Vue 3.5 los rechaza (con una sola llamada, ni se expanden ni fallan).
function setSubject(v: string | number) {
  general.value.subject = String(v)
  publishErrors.value.subject = false
}
function setEducationLevel(v: string | number) {
  general.value.educationLevel = String(v)
  publishErrors.value.educationLevel = false
  // La asignatura del nivel anterior deja de ser válida en el nuevo catálogo.
  const subj = general.value.subject
  if (subj && !subjectsForLevel(general.value.educationLevel).some(o => o.value === subj)) {
    general.value.subject = ''
  }
}
function setLanguage(v: string | number) {
  general.value.language = String(v)
  publishErrors.value.language = false
}

watch(
  () => [
    props.classData?.name,
    props.classData?.schedule,
    props.classData?.backgroundImage,
    props.classData?.subject,
    props.classData?.language,
    props.classData?.educationLevel,
    props.classData?.province,
    props.classData?.scheduleConfig,
  ],
  () => {
    // Only sync when the form is clean to avoid clobbering in-progress edits.
    if (!generalDirty.value) {
      general.value = buildGeneral()
      generalSnapshot.value = buildGeneral()
      scheduleConfig.value = buildScheduleConfig()
      scheduleConfigSnapshot.value = buildScheduleConfig()
    }
  }
)

// Solo cuentan los tramos rellenos: añadir uno vacío no es un cambio.
const scheduleConfigDirty = computed(
  () =>
    JSON.stringify(filledSlots(scheduleConfig.value)) !==
    JSON.stringify(filledSlots(scheduleConfigSnapshot.value))
)

const generalDirty = computed(() => {
  const a = general.value
  const b = generalSnapshot.value
  return (
    a.name !== b.name ||
    a.schedule !== b.schedule ||
    a.backgroundImage !== b.backgroundImage ||
    a.subject !== b.subject ||
    a.language !== b.language ||
    a.educationLevel !== b.educationLevel ||
    a.province !== b.province ||
    scheduleConfigDirty.value
  )
})

function resetGeneral() {
  general.value = { ...generalSnapshot.value }
  scheduleConfig.value = JSON.parse(
    JSON.stringify(scheduleConfigSnapshot.value)
  ) as ScheduleConfig[]
}

// --------- Clasificación (asignatura / nivel / idioma / provincia) ---------
// Opciones de cada select con un "sin especificar" delante para poder limpiar.
const noneOption = computed(() => ({
  value: '',
  label: t('teacher.classes.detail.settings.general.metadata_none'),
}))
// La asignatura depende del nivel. Si la clase guarda una asignatura de un
// catálogo anterior (o de otro nivel), se añade al final para no dejar el
// select "vacío" hasta que el profesor elija una del catálogo vigente.
const subjectOptions = computed(() => {
  const options = subjectsForLevel(general.value.educationLevel)
  const current = general.value.subject
  const legacy =
    current && !options.some(o => o.value === current) ? [{ value: current, label: current }] : []
  return [noneOption.value, ...options, ...legacy]
})
const languageOptions = computed(() => [noneOption.value, ...CLASS_LANGUAGES])
const educationLevelOptions = computed(() => [noneOption.value, ...CLASS_EDUCATION_LEVELS])
const provinceOptions = computed(() => [noneOption.value, ...SPANISH_PROVINCES])

// --------- Imagen de fondo ---------
const generatingImage = ref(false)

// El profe puede subir su propia portada en vez de generarla con IA. Se lee
// como data URL y el backend la persiste en /uploads al guardar (updateClass).
function handleCoverUpload(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  const validTypes = ['image/png', 'image/jpeg', 'image/webp']
  if (!validTypes.includes(file.type)) {
    toast.error(t('teacher.classes.detail.settings.general.background_upload_type_error'))
    input.value = ''
    return
  }
  if (file.size > 5 * 1024 * 1024) {
    toast.error(t('teacher.classes.detail.settings.general.background_upload_size_error'))
    input.value = ''
    return
  }
  const reader = new FileReader()
  reader.onload = e => {
    general.value.backgroundImage = e.target?.result as string
  }
  reader.readAsDataURL(file)
  input.value = ''
}

async function regenerateImage() {
  if (generatingImage.value) return
  generatingImage.value = true
  try {
    const res = await $fetch<{ imageUrl: string }>(`${config.public.apiBase}/ai/class-cover`, {
      method: 'POST',
      body: {
        name: general.value.name || props.classData?.name,
        description: props.classData?.narrative || undefined,
        locale: locale.value,
        // Mismo contexto que el asistente de creación, para que regenerar aquí no
        // dé una portada de otro estilo. Solo el nivel, nunca la asignatura.
        audience: general.value.educationLevel || '',
      },
    })
    general.value.backgroundImage = res.imageUrl
  } catch {
    toast.error(t('teacher.classes.detail.settings.general.background_error'))
  } finally {
    generatingImage.value = false
  }
}

function clearImage() {
  general.value.backgroundImage = ''
}

async function saveGeneral() {
  if (!generalDirty.value || savingGeneral.value) return
  if (!general.value.name.trim()) {
    toast.error(t('teacher.classes.detail.settings.general.name_required'))
    return
  }

  // Si la clase está publicada como plantilla, no dejar sin especificar los
  // metadatos que exige el marketplace (asignatura, nivel, idioma): quedaría
  // publicada pero rota en los filtros. Hay que despublicarla primero.
  if (isTemplate.value) {
    const missing = {
      subject: !general.value.subject,
      educationLevel: !general.value.educationLevel,
      language: !general.value.language,
    }
    if (missing.subject || missing.educationLevel || missing.language) {
      publishErrors.value = missing
      toast.error(t('teacher.classes.detail.settings.general.template_metadata_locked'))
      return
    }
  }

  savingGeneral.value = true
  // El horario solo se persiste (config + string derivado) si el profe editó el
  // calendario, o si la clase ya tenía config guardada. Las clases sin config,
  // con el calendario rellenado a partir del texto, conservan su texto intacto
  // mientras no se toque. Vaciar el calendario borra también el texto.
  const persistSchedule = scheduleConfigDirty.value || !!props.classData?.scheduleConfig
  // Copia: el calendario sigue editando los objetos de `scheduleConfig`.
  const savedSlots = JSON.parse(
    JSON.stringify(filledSlots(scheduleConfig.value))
  ) as ScheduleConfig[]
  const scheduleStr = persistSchedule ? scheduleText.value.trim() : general.value.schedule.trim()
  const payload: GeneralData = {
    name: general.value.name.trim(),
    schedule: scheduleStr,
    backgroundImage: general.value.backgroundImage.trim(),
    subject: general.value.subject,
    language: general.value.language,
    educationLevel: general.value.educationLevel,
    province: general.value.province,
  }

  try {
    await teacherStore.updateClass(props.classId, {
      name: payload.name,
      // Cadena vacía solo al vaciar el calendario; si no, se deja como está.
      schedule: persistSchedule ? payload.schedule : payload.schedule || undefined,
      backgroundImage: payload.backgroundImage || undefined,
      // Cadena vacía = "sin especificar" (se envía para poder limpiar el valor).
      subject: payload.subject,
      language: payload.language,
      educationLevel: payload.educationLevel,
      province: payload.province,
      // Solo enviamos la config si corresponde persistir (ver `persistSchedule`).
      // Los tramos vacíos (añadidos y sin rellenar) no se guardan.
      ...(persistSchedule ? { scheduleConfig: savedSlots } : {}),
    })
    generalSnapshot.value = { ...payload }
    general.value = { ...payload }
    scheduleConfigSnapshot.value = JSON.parse(
      JSON.stringify(scheduleConfig.value)
    ) as ScheduleConfig[]
    // Con la config guardada, la página la actualiza junto al texto; si no, al
    // recargarse el formulario volvería a la config anterior.
    emit('general-update', persistSchedule ? { ...payload, scheduleConfig: savedSlots } : payload)
    toast.success(t('teacher.classes.detail.settings.general.toast_saved'))
  } catch (err: unknown) {
    // Surface el mensaje del backend si lo hay (p. ej. plantilla publicada sin
    // metadatos), con el genérico como fallback.
    const message =
      (err as { data?: { message?: string } })?.data?.message ||
      t('teacher.classes.detail.settings.general.toast_error')
    toast.error(message)
  } finally {
    savingGeneral.value = false
  }
}

// --------- Publicar como plantilla en el marketplace ---------
const isTemplate = ref<boolean>(props.classData?.isTemplate ?? false)
const publishing = ref(false)
watch(
  () => props.classData?.isTemplate,
  val => {
    isTemplate.value = val ?? false
  }
)

// Campos de clasificación que deben estar guardados para poder publicar.
// Al intentar activar sin ellos, se resaltan en rojo en el formulario.
const publishErrors = ref({ subject: false, educationLevel: false, language: false })

async function togglePublish(value: boolean) {
  if (publishing.value) return
  if (value) {
    const snap = generalSnapshot.value
    const missing = {
      subject: !snap.subject,
      educationLevel: !snap.educationLevel,
      language: !snap.language,
    }
    if (missing.subject || missing.educationLevel || missing.language) {
      publishErrors.value = missing
      // Los campos que faltan viven en "Datos generales": salta allí para que el
      // profe vea el resaltado en rojo, no solo el toast desde la pestaña Gestión.
      activeSection.value = 'general'
      toast.error(t('teacher.classes.detail.settings.general.publish_missing_metadata'))
      return
    }
  }
  publishErrors.value = { subject: false, educationLevel: false, language: false }
  publishing.value = true
  const previous = isTemplate.value
  isTemplate.value = value // optimista
  try {
    await teacherStore.publishTemplate(props.classId, value)
    toast.success(
      value
        ? t('teacher.classes.detail.settings.general.publish_on')
        : t('teacher.classes.detail.settings.general.publish_off')
    )
  } catch (err: unknown) {
    isTemplate.value = previous // revierte si el backend rechaza (p. ej. faltan metadatos)
    const message =
      (err as { data?: { message?: string } })?.data?.message ||
      t('teacher.classes.detail.settings.general.publish_error')
    toast.error(message)
  } finally {
    publishing.value = false
  }
}

// --------- Funcionalidades (toggles) ---------
const localSettings = ref<ClassSettings>(resolveClassSettings(props.classData?.settings))
watch(
  () => props.classData?.settings,
  val => {
    localSettings.value = resolveClassSettings(val)
  }
)

const localRanking = ref<RankingConfig>(resolveRankingConfig(props.classData?.rankingConfig))
watch(
  () => props.classData?.rankingConfig,
  val => {
    localRanking.value = resolveRankingConfig(val)
  }
)

function onRankingUpdate(next: RankingConfig) {
  localRanking.value = next
  emit('ranking-update', next)
}

const rankingSaveError = useRankingSaveError()

// La comparación con la media: sin tocar, sigue al ranking; al tocarla, va por su cuenta.
const compareOn = computed(() => compareEnabled(localSettings.value, localRanking.value))

async function setCompare(on: boolean) {
  const previous = localRanking.value
  onRankingUpdate({ ...previous, compare: on })
  try {
    await teacherStore.updateClass(props.classId, { rankingConfig: { compare: on } })
  } catch (err: unknown) {
    onRankingUpdate(previous)
    toast.error(rankingSaveError(err))
  }
}

// `requires` aquí solo controla el grisado / hint "Necesita X" del toggle (un
// prerrequisito duro y simple). NO es la fuente de la lógica de cascada: esa vive
// en coerceClassSettings (CLASS_SETTING_DEPENDENCIES / COUPLES / ONE_OF).
//  · Tienda⇆Monedas: acoplamiento, no se grisan (se encienden/apagan juntas).
//  · Vidas: tampoco se grisa; activarla enciende Comportamientos por cascada, así
//    Vidas es un "recurso" válido que el profe puede elegir para Comportamientos.
//  · Comportamientos: se grisa por "necesita al menos un recurso"
//    (classSettingNeedsResource), con su propio mensaje, no con "Necesita X".
const meta: Record<keyof ClassSettings, { icon: Component; requires?: keyof ClassSettings }> = {
  shop: { icon: ShoppingBagIcon },
  coins: { icon: CoinIcon },
  mana: { icon: ManaIcon, requires: 'shop' },
  rankings: { icon: ChartBarIcon },
  xp: { icon: XpIcon },
  behaviors: { icon: HandRaisedIcon },
  lives: { icon: LifeIcon },
  visualEffects: { icon: SparklesIcon },
  sounds: { icon: SpeakerWaveIcon },
  missionMap: { icon: MapIcon },
}

// Column-major en sm+ con 5 filas: la columna izquierda son los módulos / mecánicas
// (Ranking, la comparación con la media, que no es un ajuste de estos, Tienda,
// Comportamientos, Efectos visuales) y la derecha los 4 recursos (XP, Monedas, Maná,
// Vidas) y los Sonidos. Las dependencias se siguen aplicando con `meta[*].requires`,
// pero ya no condicionan el layout.
const order: (keyof ClassSettings)[] = [
  // Izquierda (módulos / mecánicas)
  'rankings',
  'shop',
  'behaviors',
  'visualEffects',
  // Derecha (recursos)
  'xp',
  'coins',
  'mana',
  'lives',
  'sounds',
]

// En pruebas (beta): apagadas de entrada, en su propio grupo.
const betaOrder: (keyof ClassSettings)[] = ['missionMap']

function featureLabel(flag: keyof ClassSettings): string {
  return t(`teacher.classes.detail.settings.items.${flag}.label`, { coins: coinLabel.value })
}

/** La explicación de la funcionalidad o, si no se puede activar, qué le falta. */
function featureDescription(flag: keyof ClassSettings): string {
  const requires = meta[flag].requires
  if (isBlocked(flag) && requires) {
    return t('teacher.classes.detail.settings.requires', { feature: featureLabel(requires) })
  }
  if (isBlocked(flag)) {
    return t('teacher.classes.detail.settings.requires_resource', { coins: coinLabel.value })
  }
  return t(`teacher.classes.detail.settings.items.${flag}.desc`, { coins: coinLabel.value })
}

function isBlocked(flag: keyof ClassSettings): boolean {
  const req = meta[flag].requires
  if (req && !localSettings.value[req]) return true
  return classSettingNeedsResource(flag, localSettings.value)
}

async function setFlag(flag: keyof ClassSettings, value: boolean) {
  // coerceClassSettings resuelve la cascada completa (prerrequisitos hacia arriba,
  // acoplamientos y "al menos un recurso") hasta un estado coherente, igual que
  // normaliza el backend. Así la UI optimista nunca diverge de lo que se persiste.
  const coerced = coerceClassSettings(localSettings.value, flag, value)
  // El ranking y sus tipos, también coherentes: al encenderlo, con alguno que se
  // pueda usar; y apagado si se queda sin ninguno (solo XP y se apaga la XP).
  const previousRanking = localRanking.value
  const turnsRankingOn = flag === 'rankings' && value
  const types = turnsRankingOn ? rankingTypesToTurnOn(previousRanking, coerced) : previousRanking.types
  const changesTypes = types !== previousRanking.types
  const nextRanking = changesTypes ? { ...previousRanking, types } : previousRanking
  const next = normalizeRankingSwitch(coerced, nextRanking)

  const prev = localSettings.value
  localSettings.value = next
  localRanking.value = nextRanking
  try {
    await teacherStore.updateClass(props.classId, {
      settings: { ...next },
      ...(changesTypes ? { rankingConfig: { types } } : {}),
    })
    emit('update', { ...next })
    if (changesTypes) emit('ranking-update', nextRanking)
  } catch (err: unknown) {
    localSettings.value = prev
    localRanking.value = previousRanking
    toast.error(rankingSaveError(err, 'features'))
  }
}

// --------- Duplicar clase ---------
const duplicateModalOpen = ref(false)
const duplicating = ref(false)

async function confirmDuplicate(options: DuplicateOptions) {
  if (duplicating.value) return
  duplicating.value = true
  try {
    const res = await teacherStore.duplicateClass(props.classId, options)
    // Refresca la lista de clases y lleva al profe a la copia recién creada.
    await classesStore.ensureTeacherClasses(true)
    toast.success(t('teacher.classes.index.duplicate_success', { name: res.class.name }))
    duplicateModalOpen.value = false
    await router.push(`/profesor/clases/${res.class.id}`)
  } catch {
    toast.error(t('teacher.classes.index.duplicate_error'))
  } finally {
    duplicating.value = false
  }
}
</script>
