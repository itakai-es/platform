<template>
  <div class="space-y-4 xs:space-y-5 sm:space-y-6">
    <!-- Page Header -->
    <PageHeader
      :title="t('teacher.missions.index.title')"
      :subtitle="t('teacher.missions.index.subtitle')"
    >
      <template v-if="canCreate" #actions>
        <Button v-if="canImport" :id="importButtonId" variant="outline" @click="openImport">
          <ArrowDownTrayIcon class="w-4 h-4 mr-2" />
          {{ t('teacher.missions.import.button') }}
        </Button>
        <Button variant="primary" to="/profesor/misiones/crear">
          <PlusIcon class="w-4 h-4 mr-2" />
          {{ t('teacher.missions.index.new_mission') }}
        </Button>
      </template>
    </PageHeader>

    <!-- Filters Row -->
    <MissionFilterBar
      v-model:search="searchQuery"
      v-model:rarity-filters="activeRarityFilters"
      v-model:sort="sortBy"
      v-model:class-filters="activeFilters"
      v-model:status-filters="activeStatusFilters"
      v-model:view="view"
      :results-count="displayedMissions.length"
      show-class-filter
      show-status-filter
      :class-options="classOptions"
      @reset="resetFilters"
    />

    <!-- Loading State -->
    <CardCollection v-if="loading" :view="view">
      <template v-if="view === 'grid'">
        <MissionCardSkeleton v-for="i in 6" :key="i" />
      </template>
      <template v-else>
        <CardRowSkeleton v-for="i in 6" :key="i" />
      </template>
    </CardCollection>

    <!-- Empty State -->
    <EmptyState
      v-else-if="!displayedMissions.length"
      :icon="RocketLaunchIcon"
      :title="t('teacher.missions.index.empty.title')"
      :description="getEmptyStateMessage()"
    >
      <template v-if="!searchQuery && canCreate" #action>
        <div class="flex flex-wrap justify-center gap-3">
          <Button
            variant="primary"
            :to="
              selectedClassIds?.length === 1
                ? `/profesor/misiones/crear?classId=${selectedClassIds[0]}`
                : '/profesor/misiones/crear'
            "
          >
            {{ t('teacher.missions.index.empty.create_first') }}
          </Button>
          <Button v-if="canImport" variant="outline" @click="openImport">
            <ArrowDownTrayIcon class="w-4 h-4 mr-2" />
            {{ t('teacher.missions.import.button') }}
          </Button>
        </div>
      </template>
    </EmptyState>

    <!-- Missions Grid -->
    <CardCollection v-else :view="view">
      <MissionCardEnhanced
        v-for="mission in displayedMissions"
        :id="mission.id"
        :key="mission.id"
        :title="mission.title"
        :description="mission.description"
        :status="mission.status"
        :rarity="mission.rarity"
        :xp-reward="mission.xpReward"
        :coin-reward="mission.coinReward"
        :mana-reward="mission.manaReward"
        :background-image="mission.backgroundImage"
        :completed-count="mission.completedCount"
        :total-students="mission.totalStudents"
        :deadline="mission.deadline"
        :class-name="mission.className"
        :layout="view"
        compact
        @click="navigateToMission(mission)"
      />
    </CardCollection>

    <!-- Importar una misión de una clase en otra: una copia que llega bloqueada -->
    <ImportMissionModal
      v-if="canImport"
      v-model="importOpen"
      :initial-target-id="selectedClassIds?.length === 1 ? selectedClassIds[0] : undefined"
      :return-focus="headerImportButton"
      @imported="refreshMissions"
    />
  </div>
</template>

<script setup lang="ts">
import { teacherMissionStatus } from '~/utils/mission-teacher-status'
import { PlusIcon, RocketLaunchIcon, ArrowDownTrayIcon } from '@heroicons/vue/24/outline'
import type { MissionStatus, MissionRarity } from '~/types/mission.types'
import { canInClass } from '~/utils/class-access'
import { DEFAULT_MISSION_SORT, sortMissions } from '~/utils/mission-sort'

interface TeacherMission {
  id: string
  classId: string
  className: string
  title: string
  description: string
  status: MissionStatus
  rarity: MissionRarity
  xpReward: number
  coinReward?: number
  manaReward?: number
  completedCount: number
  totalStudents: number
  deadline: string | null
  backgroundImage: string
  /** Posición en el orden de su clase (el de la progresión). */
  orderIndex?: number
}

interface ClassOption {
  id: string
  name: string
}

const { t, locale } = useI18n()
const view = useViewMode('teacher-missions')

useHead({
  title: () => t('teacher.missions.index.meta.title'),
  meta: [{ name: 'description', content: () => t('teacher.missions.index.meta.description') }],
})

definePageMeta({
  layout: 'teacher',
  middleware: ['auth', 'role'],
})

// Store
const teacherStore = useTeacherStore()

// Crear misiones pide edición en alguna clase (lo decide el almacén, igual que en Inicio).
const canCreate = computed(() => teacherStore.canCreateMissions)
// Importar pide un destino: una clase activa en la que editar misiones, como las que
// ofrece «Nueva misión» (las del almacén son las activas). Sin clases no hay nada que importar.
const canImport = computed(() =>
  teacherStore.classes.some(c => canInClass(c.myAccess, 'mission.edit'))
)

// State
const activeFilters = ref<string[]>([])
const activeRarityFilters = ref<string[]>([])
const activeStatusFilters = ref<string[]>([])
const searchQuery = ref('')
const sortBy = ref(DEFAULT_MISSION_SORT)

// Use store data
const missions = computed(() => teacherStore.recentMissions)
const classes = computed(() => teacherStore.classes.map(c => ({ id: c.id, name: c.name })))
// Esqueleto solo mientras no hay nada que enseñar: al volver a pedir (la ventana de
// importar pide las clases al día y, al acabar, se piden las misiones) la lista se
// queda a la vista y se actualiza al llegar.
const loading = computed(
  () =>
    (teacherStore.isLoadingMissions && missions.value.length === 0) ||
    (teacherStore.isLoadingClasses && teacherStore.classes.length === 0)
)

// Computed
const classOptions = computed(() => {
  return classes.value.map(c => ({ value: c.id, label: c.name }))
})

const hasActiveFilters = computed(() => {
  return (
    searchQuery.value.trim() !== '' ||
    activeFilters.value.length > 0 ||
    activeRarityFilters.value.length > 0 ||
    activeStatusFilters.value.length > 0
  )
})

const resetFilters = () => {
  searchQuery.value = ''
  activeFilters.value = []
  activeRarityFilters.value = []
  activeStatusFilters.value = []
}

const selectedClassIds = computed(() => {
  return activeFilters.value.length === 0 ? null : activeFilters.value
})

const selectedRarities = computed(() => {
  return activeRarityFilters.value.length === 0 ? null : activeRarityFilters.value
})

const selectedStatusFilters = computed(() => {
  return activeStatusFilters.value.length === 0 ? null : activeStatusFilters.value
})

const filteredMissions = computed(() => {
  let result = missions.value

  // Filter by class
  if (selectedClassIds.value) {
    result = result.filter(m => selectedClassIds.value!.includes(m.classId))
  }

  // Filter by rarity
  if (selectedRarities.value) {
    result = result.filter(m => selectedRarities.value!.includes(m.rarity))
  }

  // Filter by status (teacher status)
  if (selectedStatusFilters.value) {
    result = result.filter(m => selectedStatusFilters.value!.includes(teacherMissionStatus(m)))
  }

  return result
})

const displayedMissions = computed(() => {
  let result = filteredMissions.value

  // Filter by search
  if (searchQuery.value.trim()) {
    const query = searchQuery.value.toLowerCase().trim()
    result = result.filter(
      m =>
        m.title.toLowerCase().includes(query) ||
        m.description.toLowerCase().includes(query) ||
        m.className.toLowerCase().includes(query)
    )
  }

  return sortMissions(result, sortBy.value, locale.value)
})

// Methods
const getEmptyStateMessage = () => {
  if (searchQuery.value.trim()) {
    return t('teacher.missions.index.empty.search', { query: searchQuery.value.trim() })
  }
  if (selectedClassIds.value) {
    return selectedClassIds.value.length === 1
      ? t('teacher.missions.index.empty.class_single')
      : t('teacher.missions.index.empty.class_multiple')
  }
  if (selectedStatusFilters.value) {
    return t('teacher.missions.index.empty.status')
  }
  if (selectedRarities.value) {
    return t('teacher.missions.index.empty.rarity')
  }
  return t('teacher.missions.index.empty.default')
}

const navigateToMission = (mission: TeacherMission) => {
  navigateTo(`/profesor/clases/${mission.classId}/misiones/${mission.id}`)
}

// Importar una misión de una clase en otra. Si la lista está filtrada por una
// sola clase, se propone esa como destino. La copia llega bloqueada: el listado
// se vuelve a pedir para que aparezca ya, mientras la ventana dice qué ha llegado.
const importOpen = ref(false)
// El botón de importar de la cabecera: si se importa desde el estado vacío, ese
// botón se va con la primera misión y, al cerrar, el foco viene a este.
const importButtonId = useId()
const headerImportButton = () => document.getElementById(importButtonId)

function openImport() {
  importOpen.value = true
}

async function refreshMissions() {
  try {
    await teacherStore.ensureRecentMissions(true)
  } catch (error) {
    console.error('Error refreshing missions:', error)
  }
}

// Load data on mount (use store with cache)
onMounted(async () => {
  await Promise.all([
    teacherStore.ensureRecentMissions(), // Cached: ALL missions
    teacherStore.ensureClasses(), // Cached: ALL classes
  ])
})
</script>
