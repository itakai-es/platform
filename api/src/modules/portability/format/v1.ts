import { z } from 'zod'
import { HINT_COST_TYPES } from '../../../utils/mission-hints.js'
import { RANKING_MODES, RANKING_TOP_SIZES, RANKING_TYPES } from '../../../utils/ranking-config.js'
import { MAX_SCHEDULE_OVERRIDES } from '../../teachers/schedule-config.schema.js'
import {
  BADGE_CATEGORIES,
  BADGE_RARITIES,
  BEHAVIOR_KINDS,
  SHOP_ITEM_KINDS,
  SHOP_ITEM_USAGES,
} from '../../../utils/design-rules.js'

/**
 * El formato del archivo de una clase, versión 1 (`itakai.class`, `1.0`): un
 * ZIP con
 *
 *   manifest.json            qué es, de qué versión, recuentos y lista de ficheros
 *   data/<entidad>.json      class, missions, enigmas, hints, prerequisites,
 *                            documents, badges, shop y behaviors
 *   files/<sha256>.<ext>     cada fichero, una vez, nombrado por su huella
 *
 * Ningún nombre del ZIP decide una ruta de disco ni una carpeta del
 * almacenamiento: la carpeta de cada fichero la decide quien importa por el
 * campo que lo usa (portada, documento o insignia).
 *
 * Cada fichero de datos es una lista de filas (`class.json`, un objeto) con los
 * campos con el nombre de Prisma; cada fila con un id local (`m1`, `e1`…) único
 * en su fichero, y las claves ajenas con el id local de la fila a la que
 * apuntan. Las fechas, en ISO 8601 y en UTC. La configuración de la clase va
 * ya resuelta por sus normas. Los campos de fichero (`backgroundImage`,
 * `fileUrl`, `imageUrl`) llevan el id de una entrada de `manifest.files`.
 *
 * El formato es un contrato: todo archivo de la 1.0 tiene que poder importarse
 * siempre. Un campo nuevo sube la versión menor y entra aquí con `.default()`;
 * un cambio que rompe sube la mayor y lleva su actualizador (`version.ts`).
 * Las guardas de tests/portability/format-guards.test.ts fallan si la base o
 * el código ganan algo que el formato no tiene.
 *
 * La estructura se valida aquí, en modo estricto: un tipo, un enumerado o un
 * campo que no es del formato rechaza el archivo. El largo de los textos y los
 * valores de la configuración no: los recorta y los corrige el lector
 * (`parse.ts`), que lo apunta en el informe.
 */

export const FORMAT_NAME = 'itakai.class'
export const FORMAT_VERSION = { major: 1, minor: 0 } as const
export const FORMAT_VERSION_STRING = `${FORMAT_VERSION.major}.${FORMAT_VERSION.minor}`
/**
 * Una versión del formato, en su forma única: `mayor.menor`, sin ceros a la
 * izquierda (`1.0`, `1.12`; nunca `01.0` ni `1.00`), para que la cadena del
 * manifiesto diga lo mismo que se entiende de ella.
 */
export const FORMAT_VERSION_PATTERN = /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/

export const MANIFEST_ENTRY = 'manifest.json'

/** Los ficheros de datos, en el orden en que se leen. */
export const DATA_ENTITIES = [
  'class',
  'missions',
  'enigmas',
  'hints',
  'prerequisites',
  'documents',
  'badges',
  'shop',
  'behaviors',
] as const
export type DataEntity = (typeof DATA_ENTITIES)[number]
/** Los que son una lista de filas (todos menos `class`). */
export type RowEntity = Exclude<DataEntity, 'class'>

export const dataEntry = (entity: string) => `data/${entity}.json`
/** Cómo se llama en el ZIP un fichero de `manifest.files`. */
export const fileEntry = (file: { sha256: string; ext: string }) => `files/${file.sha256}.${file.ext}`
/** Un nombre de fichero de datos bien formado, sea o no de esta versión. */
export const DATA_ENTRY_PATTERN = /^data\/([a-z][a-z0-9_-]{0,63})\.json$/

/** Qué clave de `manifest.counts` cuenta cada fichero de datos. */
export const COUNT_KEYS = {
  missions: 'missions',
  enigmas: 'enigmas',
  hints: 'hints',
  prerequisites: 'prerequisites',
  documents: 'documents',
  badges: 'badges',
  shop: 'shopItems',
  behaviors: 'behaviors',
} as const satisfies Record<RowEntity, string>

/**
 * Topes de tamaño y de número (ficheros-y-seguridad.md §5.4). Con margen sobre
 * una clase grande de verdad (50 misiones, 300 enigmas): cortan un archivo
 * manipulado, no una clase.
 */
/** Entradas de un ZIP del formato, como mucho: el manifiesto, los ficheros de datos y cada fichero. */
const ZIP_ENTRIES = 5000

export const FORMAT_LIMITS = {
  /** Entradas del ZIP. */
  zipEntries: ZIP_ENTRIES,
  /** Bytes del ZIP, y de todo lo que lleva descomprimido. */
  zipBytes: 2 * 1024 * 1024 * 1024,
  /** Bytes de cada JSON. */
  jsonBytes: 16 * 1024 * 1024,
  /**
   * Bytes de todos los JSON de un archivo juntos: el más grande que admite, y
   * otro tanto para el resto. Una clase grande de verdad no pasa de unos cientos de KB.
   */
  jsonTotalBytes: 32 * 1024 * 1024,
  /**
   * Listas y objetos de un JSON, y valores (por sus comas), antes de leerlo:
   * lo que más memoria gasta al leer un JSON es la cantidad de piezas, no sus
   * bytes. La clase más grande que admite el formato (20 000 enigmas con 50
   * objetivos cada uno) da unos 40 000 objetos y listas y 1,2 millones de valores.
   */
  jsonContainers: 200_000,
  jsonValues: 2_000_000,
  /**
   * Lo más que puede ocupar descomprimido un fichero del archivo por cada byte
   * que pesa, a partir de `compressionCheckedFrom` bytes (ver `import-files.ts`).
   * El exportador guarda tal cual, sin comprimir, los ficheros de ese tamaño o
   * más: así ninguno que escriba Itakai se queda fuera al importarlo.
   */
  compressionRatio: 100,
  compressionCheckedFrom: 1024 * 1024,
  /** Bytes de cada fichero: el tope de una subida. */
  fileBytes: 50 * 1024 * 1024,
  /** Los ficheros que caben en el ZIP con el manifiesto y los ficheros de datos. */
  files: ZIP_ENTRIES - 1 - DATA_ENTITIES.length,
  missions: 1000,
  enigmas: 20_000,
  /** 10 por misión. */
  hints: 10_000,
  /** 3 por misión. */
  prerequisites: 3000,
  documents: 10_000,
  /** Una por misión, con margen para las de sobra que se descartan con aviso. */
  badges: 5000,
  shopItems: 1000,
  behaviors: 1000,
  levelTiers: 200,
  levelXp: 200,
  rankingTypes: 10,
  /** Tramos del horario; el horario se queda con los 50 primeros. */
  scheduleSlots: 500,
  weekdays: 50,
  /** Excepciones de cada tramo del horario: las que admite al guardarlo. */
  scheduleOverrides: MAX_SCHEDULE_OVERRIDES,
} as const

/**
 * Largo máximo de cada texto al importar, en caracteres: lo que se pase se
 * recorta y sale en el informe, nunca rechaza el archivo. Nunca por debajo de
 * lo que admite la API al guardar (lo comprueba una guarda), para que toda
 * clase exportada vuelva a entrar igual. Donde la API no tiene tope, uno muy
 * holgado: `SHORT` para nombres y `LONG` para textos largos.
 */
const SHORT = 1000
const LONG = 50_000
export const TEXT_LIMITS = {
  class: {
    // Los de CLASS_TEXT_LIMITS (teachers.service.ts).
    name: 200,
    narrative: 50_000,
    schedule: LONG,
    subject: 120,
    language: 120,
    educationLevel: 120,
    province: 120,
    // GUIDE_TEXT_LIMIT
    guide: 50_000,
  },
  // MISSION_TEXT_LIMITS
  missions: { title: 200, description: 50_000 },
  // ENIGMA_TEXT_LIMITS
  enigmas: { title: 200, description: 50_000, objectives: 50, objective: 500 },
  // HINT_LIMITS.content
  hints: { content: 1000 },
  documents: { name: SHORT, description: LONG, fileName: SHORT, tags: 100, tag: 200 },
  badges: { name: SHORT, description: LONG },
  // SHOP_ITEM_TEXT_LIMITS y BEHAVIOR_TEXT_LIMITS
  shop: { name: 60, description: 200 },
  behaviors: { name: 60, description: 200 },
} as const

// ---- Listas cerradas ----

/** Las de Prisma (`MissionStatus`, `MissionRarity`): lo comprueba la guarda de enumerados. */
export const MISSION_STATUSES = ['activa', 'bloqueada'] as const
export const MISSION_RARITIES = ['comun', 'rara', 'epica', 'legendaria'] as const
/** Las de `LevelMode` (level-config.ts). */
export const LEVEL_MODES = ['curve', 'custom'] as const
/** Las de `scheduleConfigSchema` (teachers/schedule-config.schema.ts). */
export const SCHEDULE_FREQS = ['none', 'daily', 'weekly', 'monthly', 'yearly'] as const
export const SCHEDULE_ENDS = ['never', 'on', 'after'] as const
export const SCHEDULE_OVERRIDES = ['on', 'off'] as const

export {
  BADGE_CATEGORIES,
  BADGE_RARITIES,
  BEHAVIOR_KINDS,
  HINT_COST_TYPES,
  RANKING_MODES,
  RANKING_TYPES,
  SHOP_ITEM_KINDS,
  SHOP_ITEM_USAGES,
}

// ---- Piezas ----

/** El mayor entero de una columna `Int` de Postgres. */
export const INT_MAX = 2_147_483_647

/** Un id local del archivo: no sale de él. */
export const LOCAL_ID = /^[A-Za-z0-9_-]{1,64}$/
const localId = z.string().regex(LOCAL_ID)
/** Una fecha en ISO 8601, en UTC (`…Z`). */
const isoDate = z.string().datetime()
/** Un entero que cabe en la columna y no es negativo: recompensas, precios, posiciones. */
const count = z.number().int().min(0).max(INT_MAX)
/** Un entero con signo que cabe en la columna. */
const signedInt = z.number().int().min(-INT_MAX).max(INT_MAX)
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/
const SHA256 = /^[0-9a-f]{64}$/
const EXTENSION = /^[a-z0-9]{1,10}$/

/** Cómo se trata un campo que no es del formato: rechazo (`strict`) o se quita (`strip`). */
type UnknownKeys = 'strict' | 'strip'

/**
 * Los esquemas de la versión 1, con los campos desconocidos rechazados
 * (`strict`, la misma versión o una más vieja) o quitados (`strip`, una menor
 * más nueva: el lector los apunta antes en el informe).
 */
function buildSchemas(unknownKeys: UnknownKeys) {
  const obj = <T extends z.ZodRawShape>(shape: T) =>
    (unknownKeys === 'strict'
      ? z.object(shape).strict()
      : z.object(shape).strip()) as unknown as z.ZodObject<T>

  // ---- manifest.json ----

  /**
   * Un fichero que usa la clase. `file`, un fichero que va en el ZIP
   * (`files/<sha256>.<ext>`), salvo que ya faltara en la clase de origen al
   * exportarla (`missing`: sin huella ni tamaño). `link`, un documento de tipo
   * enlace (una dirección de fuera, que nunca se descarga). `static`, una ruta
   * del propio frontend (`/badges/…`, `/app/…`), que no viaja: vale si la
   * instalación de destino la tiene.
   */
  const manifestFile = z.discriminatedUnion('kind', [
    obj({
      id: localId,
      kind: z.literal('file'),
      sha256: z.string().regex(SHA256).nullable(),
      size: count.max(FORMAT_LIMITS.fileBytes).nullable(),
      ext: z.string().regex(EXTENSION),
      mimeType: z.string().max(255),
      originalName: z.string().max(SHORT).nullable(),
      missing: z.boolean(),
    }),
    obj({ id: localId, kind: z.literal('link'), url: z.string().max(4096) }),
    obj({ id: localId, kind: z.literal('static'), path: z.string().max(1024) }),
  ])

  const manifest = obj({
    format: z.literal(FORMAT_NAME),
    formatVersion: z.string().regex(FORMAT_VERSION_PATTERN),
    app: obj({ name: z.literal('itakai'), version: z.string().min(1).max(64) }),
    exportedAt: isoDate,
    exportId: z.string().uuid(),
    /** Idioma de la interfaz de quien exportó. */
    locale: z
      .string()
      .max(35)
      .regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/),
    /** El idioma del contenido (`Class.language`): no se traduce. */
    contentLanguage: z.string().max(SHORT).nullable(),
    /** Siempre el diseño, sin alumnado (decisión 2). Reservado por si un día hay más. */
    scope: z.literal('design'),
    counts: obj({
      missions: count,
      enigmas: count,
      hints: count,
      prerequisites: count,
      documents: count,
      badges: count,
      shopItems: count,
      behaviors: count,
      files: count,
    }),
    /**
     * Lo que tenía la clase de origen y no viaja, para decirlo en el informe:
     * cuántas personas la daban (la propietaria incluida) y qué misiones se
     * hacían por equipos.
     */
    omitted: obj({
      teachers: count,
      teamMissions: z.array(localId).max(FORMAT_LIMITS.missions),
    }),
    files: z.array(manifestFile).max(FORMAT_LIMITS.files),
  })

  // ---- data/class.json ----

  const settings = obj({
    shop: z.boolean(),
    coins: z.boolean(),
    mana: z.boolean(),
    rankings: z.boolean(),
    xp: z.boolean(),
    behaviors: z.boolean(),
    lives: z.boolean(),
    visualEffects: z.boolean(),
    sounds: z.boolean(),
    missionMap: z.boolean(),
  })

  const levelConfig = obj({
    mode: z.enum(LEVEL_MODES),
    baseXp: z.number(),
    exponent: z.number(),
    cap: z.number(),
    levelXp: z.array(z.number()).max(FORMAT_LIMITS.levelXp).optional(),
    tiers: z
      .array(
        obj({
          fromLevel: z.number(),
          toLevel: z.number(),
          title: z.string().max(SHORT),
          color: z.string().max(64),
        })
      )
      .max(FORMAT_LIMITS.levelTiers),
  })

  const rankingConfig = obj({
    types: z.array(z.enum(RANKING_TYPES)).max(FORMAT_LIMITS.rankingTypes),
    mode: z.enum(RANKING_MODES),
    topN: z.union([
      z.literal(RANKING_TOP_SIZES[0]),
      z.literal(RANKING_TOP_SIZES[1]),
      z.literal(RANKING_TOP_SIZES[2]),
    ]),
    compare: z.boolean().nullable(),
  })

  const scheduleSlot = obj({
    freq: z.enum(SCHEDULE_FREQS),
    interval: z.number(),
    weekdays: z.array(z.number()).max(FORMAT_LIMITS.weekdays),
    start: z.string().max(8),
    end: z.string().max(8),
    startDate: z.string().max(10),
    ends: obj({
      type: z.enum(SCHEDULE_ENDS),
      onDate: z.string().max(10).optional(),
      afterCount: z.number().optional(),
    }),
    overrides: z
      .record(z.string().regex(DATE_ONLY), z.enum(SCHEDULE_OVERRIDES))
      .superRefine((days, ctx) => {
        if (Object.keys(days).length > FORMAT_LIMITS.scheduleOverrides) {
          ctx.addIssue({
            code: z.ZodIssueCode.too_big,
            type: 'array',
            maximum: FORMAT_LIMITS.scheduleOverrides,
            inclusive: true,
            message: 'Demasiadas excepciones en un tramo del horario',
          })
        }
      }),
  })

  const classData = obj({
    name: z.string(),
    narrative: z.string().nullable(),
    schedule: z.string().nullable(),
    backgroundImage: localId.nullable(),
    subject: z.string().nullable(),
    language: z.string().nullable(),
    educationLevel: z.string().nullable(),
    province: z.string().nullable(),
    settings,
    /** Nulo: los niveles de serie de la instalación, como al duplicar. */
    levelConfig: levelConfig.nullable(),
    /** Nulo: el ranking de serie («XP y equipos, completo»). */
    rankingConfig: rankingConfig.nullable(),
    scheduleConfig: z.array(scheduleSlot).max(FORMAT_LIMITS.scheduleSlots).nullable(),
    guide: obj({ content: z.string() }).nullable(),
  })

  // ---- Las listas de filas ----

  const mission = obj({
    id: localId,
    title: z.string(),
    description: z.string().nullable(),
    status: z.enum(MISSION_STATUSES),
    rarity: z.enum(MISSION_RARITIES),
    deadline: isoDate.nullable(),
    backgroundImage: localId.nullable(),
    orderIndex: count,
  })

  const enigma = obj({
    id: localId,
    missionId: localId,
    title: z.string(),
    description: z.string().nullable(),
    objectives: z.array(z.string()),
    isOptional: z.boolean(),
    xpReward: count,
    coinReward: count,
    manaReward: count,
    orderIndex: count,
  })

  const hint = obj({
    id: localId,
    missionId: localId,
    content: z.string(),
    orderIndex: count,
    costType: z.enum(HINT_COST_TYPES),
    /** Lo acota el lector como al guardar (`normalizeHintCost`). */
    cost: z.number(),
  })

  const prerequisite = obj({
    id: localId,
    missionId: localId,
    requiredMissionId: localId,
  })

  const document = obj({
    id: localId,
    missionId: localId,
    name: z.string(),
    description: z.string().nullable(),
    fileUrl: localId,
    fileName: z.string(),
    fileSize: count,
    mimeType: z.string().max(255),
    tags: z.array(z.string()),
    orderIndex: count,
    uploadedAt: isoDate,
  })

  const badge = obj({
    id: localId,
    missionId: localId,
    name: z.string(),
    description: z.string().nullable(),
    imageUrl: localId.nullable(),
    rarity: z.enum(BADGE_RARITIES),
    category: z.enum(BADGE_CATEGORIES),
  })

  const shopItem = obj({
    id: localId,
    name: z.string(),
    description: z.string(),
    price: count,
    active: z.boolean(),
    kind: z.enum(SHOP_ITEM_KINDS),
    manaCost: count,
    usage: z.enum(SHOP_ITEM_USAGES),
    lifeRestore: count,
  })

  const behavior = obj({
    id: localId,
    kind: z.enum(BEHAVIOR_KINDS),
    name: z.string(),
    description: z.string(),
    xpDelta: signedInt,
    coinDelta: signedInt,
    lifeDelta: signedInt,
    manaDelta: signedInt,
  })

  return {
    manifest,
    rows: { mission, enigma, hint, prerequisite, document, badge, shopItem, behavior },
    data: {
      class: classData,
      missions: z.array(mission).max(FORMAT_LIMITS.missions),
      enigmas: z.array(enigma).max(FORMAT_LIMITS.enigmas),
      hints: z.array(hint).max(FORMAT_LIMITS.hints),
      prerequisites: z.array(prerequisite).max(FORMAT_LIMITS.prerequisites),
      documents: z.array(document).max(FORMAT_LIMITS.documents),
      badges: z.array(badge).max(FORMAT_LIMITS.badges),
      shop: z.array(shopItem).max(FORMAT_LIMITS.shopItems),
      behaviors: z.array(behavior).max(FORMAT_LIMITS.behaviors),
    },
  }
}

/** Para la misma versión o una más vieja: un campo desconocido rechaza el archivo. */
export const STRICT_SCHEMAS = buildSchemas('strict')
/** Para una menor más nueva: los campos desconocidos se quitan (el lector los apunta). */
export const LENIENT_SCHEMAS = buildSchemas('strip')

type Schemas = typeof STRICT_SCHEMAS
export type ExportManifest = z.infer<Schemas['manifest']>
export type ManifestFile = ExportManifest['files'][number]
export type ExportData = { [K in DataEntity]: z.infer<Schemas['data'][K]> }
export type ExportClass = ExportData['class']
export type ExportMission = z.infer<Schemas['rows']['mission']>
export type ExportEnigma = z.infer<Schemas['rows']['enigma']>
export type ExportHint = z.infer<Schemas['rows']['hint']>
export type ExportPrerequisite = z.infer<Schemas['rows']['prerequisite']>
export type ExportDocument = z.infer<Schemas['rows']['document']>
export type ExportBadge = z.infer<Schemas['rows']['badge']>
export type ExportShopItem = z.infer<Schemas['rows']['shopItem']>
export type ExportBehavior = z.infer<Schemas['rows']['behavior']>

/** Lo que dice el exportador de cada fichero de la instantánea: una entrada de `manifest.files` sin su id. */
export type ExportFileInfo = ManifestFile extends infer F
  ? F extends ManifestFile
    ? Omit<F, 'id'>
    : never
  : never

/** Una clase en el formato: el manifiesto y cada fichero de datos, aún sin pasar a texto. */
export interface SerializedExport {
  manifest: ExportManifest
  data: ExportData
}
