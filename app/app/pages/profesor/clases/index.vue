<template>
  <ClassListTemplate
    :title="t('teacher.classes.index.title')"
    :subtitle="t('teacher.classes.index.subtitle')"
    :classes="classes"
    :archived-classes="archivedClasses"
    :loading="isLoading"
    :show-archive-toggle="true"
    :show-archive-action="true"
    :archive-loading-id="archiveLoadingId"
    :empty-description="t('teacher.classes.index.no_classes_description')"
    @class-click="navigateToClass"
    @archive-class="archiveClass"
    @unarchive-class="unarchiveClass"
  >
    <template #header-action>
      <!-- `Button` con `to` es ya el enlace: una sola parada de tabulador, sin
           anidar un botón dentro de un enlace. -->
      <div class="flex flex-wrap items-center gap-2">
        <Button variant="outline" to="/profesor/plantillas">
          <RectangleStackIcon class="w-4 h-4 mr-2" />
          {{ t('teacher.classes.index.templates') }}
        </Button>
        <!-- Un ZIP de ITAKAI o la copia de MyClassGame: el importador los distingue -->
        <Button variant="outline" @click="importOpen = true">
          <ArrowDownTrayIcon class="w-4 h-4 mr-2" aria-hidden="true" />
          {{ t('teacher.classes.import.cta') }}
        </Button>
        <Button variant="primary" to="/profesor/clases/crear">
          <PlusIcon class="w-4 h-4 mr-2" />
          {{ t('teacher.classes.index.new_class') }}
        </Button>
      </div>
    </template>

    <!-- La papelera, solo cuando hay algo en ella -->
    <template v-if="trashCount > 0" #tabs-extra>
      <Button variant="ghost" size="sm" to="/profesor/clases/papelera" :icon-left="TrashIcon">
        {{ t('teacher.classes.trash.link', { count: trashCount }) }}
      </Button>
    </template>

    <!-- Quien llega de otra instalación o de MyClassGame empieza aquí -->
    <template #empty-action>
      <div class="flex flex-col items-center justify-center gap-2 sm:flex-row">
        <Button variant="primary" to="/profesor/clases/crear">
          <PlusIcon class="w-4 h-4 mr-2" />
          {{ t('teacher.classes.index.create_first') }}
        </Button>
        <Button variant="outline" @click="importOpen = true">
          <ArrowDownTrayIcon class="w-4 h-4 mr-2" aria-hidden="true" />
          {{ t('teacher.classes.import.cta') }}
        </Button>
      </div>
    </template>

    <ClassImportModal v-model="importOpen" @imported="onImported" />
  </ClassListTemplate>
</template>

<script setup lang="ts">
import {
  ArrowDownTrayIcon,
  PlusIcon,
  RectangleStackIcon,
  TrashIcon,
} from '@heroicons/vue/24/outline'

const { t } = useI18n()

useHead({
  title: () => t('teacher.classes.index.meta.title'),
  meta: [{ name: 'description', content: () => t('teacher.classes.index.meta.description') }],
})

definePageMeta({
  layout: 'teacher',
  middleware: ['auth', 'role'],
})

const router = useRouter()
const teacherStore = useTeacherStore()
const classesStore = useClassesStore()

const classes = computed(() => classesStore.classes)
const archivedClasses = computed(() => teacherStore.archivedClasses)
// Los esqueletos, solo sin ninguna clase que enseñar: al volver tras un cambio
// en una clase se ven las tarjetas de antes mientras llegan las nuevas.
const isLoading = computed(
  () =>
    (classesStore.isLoadingClasses || teacherStore.isLoadingArchivedClasses) &&
    classes.value.length === 0 &&
    archivedClasses.value.length === 0
)
const archiveLoadingId = ref('')

// Cuántas clases propias hay en la papelera, para el enlace junto a las pestañas.
// Si no se puede saber, el enlace no sale: la papelera sigue en su dirección.
const trashCount = ref(0)
async function loadTrashCount() {
  try {
    trashCount.value = (await teacherStore.fetchClassTrash()).total
  } catch {
    trashCount.value = 0
  }
}

// Importar una clase desde un archivo: la nueva sale en la lista en cuanto está,
// también si se cerró la ventana mientras se creaba: al llegar su aviso («Clase
// importada») o al volver aquí con una importación pendiente.
const importOpen = ref(false)
const notificationsStore = useNotificationsStore()
const pendingImport = useState<string | null>('class-import:pending', () => null)

function onImported() {
  void classesStore.ensureTeacherClasses(true)
}

const importNotices = computed(() =>
  notificationsStore.notifications.filter(
    n => n.type === 'class_import_done' || n.type === 'class_import_failed'
  )
)
watch(
  () => importNotices.value.map(n => n.id),
  (_ids, before) => {
    const fresh = importNotices.value.filter(n => !before.includes(n.id))
    if (fresh.length === 0) return
    if (fresh.some(n => n.type === 'class_import_done')) onImported()
    const pendingId = pendingImport.value
    if (pendingId && fresh.some(n => n.metadata?.transferId === pendingId)) {
      pendingImport.value = null
    }
  }
)

const navigateToClass = (classId: string) => {
  router.push(`/profesor/clases/${classId}`)
}

const setArchived = async (classId: string, archived: boolean) => {
  if (archiveLoadingId.value) return
  archiveLoadingId.value = classId
  try {
    await teacherStore.setClassArchived(classId, archived)
    // Refresca ambas listas (activas + archivadas) tras cambiar el estado.
    await Promise.all([
      classesStore.ensureTeacherClasses(true),
      teacherStore.ensureArchivedClasses(true),
    ])
  } catch {
    // silent — the card confirm state already reset
  } finally {
    archiveLoadingId.value = ''
  }
}

const archiveClass = (classId: string) => setArchived(classId, true)
const unarchiveClass = (classId: string) => setArchived(classId, false)

onMounted(async () => {
  // Si su aviso ya ha llegado, la lista que se pide ahora ya la trae: ya no está pendiente.
  const pendingId = pendingImport.value
  const arrived = importNotices.value.some(n => n.metadata?.transferId === pendingId)
  await Promise.all([
    // Con una importación pendiente, la lista de antes puede no tener la clase nueva.
    classesStore.ensureTeacherClasses(!!pendingImport.value),
    teacherStore.ensureArchivedClasses(),
    loadTrashCount(),
  ])
  if (pendingId && arrived) pendingImport.value = null
})
</script>
