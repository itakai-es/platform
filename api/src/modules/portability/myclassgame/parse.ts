import { z } from 'zod'
import { MCG_LISTS, type McgDetected, type McgList } from './detect.js'

/**
 * Lee una copia de MyClassGame ya reconocida (`detectMyClassGame`) y se queda
 * solo con el diseño de la clase: la clase, sus niveles, los retos y sus
 * tareas, la tienda, las cartas y los comportamientos. Lo demás (alumnado,
 * notas, diario, chats, avisos, insignias, equipos…) se descarta al leer: de
 * esas listas solo sale cuántos documentos traían (bloque 7, mapa de pantallas
 * y MyClassGame §2.9). Nada del alumnado sale de aquí.
 *
 * Es tolerante, como pide una copia sin versión que escribe el navegador: la
 * raíz deja pasar claves de más (`.passthrough()`) y cada documento se queda
 * con los campos que conocemos (`.strip()`). Un campo que falta o no tiene el
 * tipo esperado no rompe nada: queda vacío (o sin valor, `null`) y quien
 * convierte decide. Los números que MyClassGame guarda a veces como texto
 * (`levelXP`, `levelXPRatio`, `level`, `price`…) se leen como número.
 */

// ---- Valores tolerantes ----

/** Caracteres de control, menos el tabulador y el salto de línea: no caben en Postgres (`\u0000`) ni pintan nada. */
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g

/** Un valor como texto: el texto tal cual; un número o un sí/no, escrito; lo demás, vacío. */
function asText(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'boolean') return String(value)
  return ''
}

/** Un texto de una línea (un nombre, un título): sin saltos ni caracteres de control, y sin espacios de más. */
export function cleanLine(value: unknown): string {
  return asText(value)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(CONTROL_CHARS, '')
    .replace(/ {2,}/g, ' ')
    .trim()
}

/** Un texto largo (una descripción): con sus saltos de línea (`\n`), sin caracteres de control. */
export function cleanBlock(value: unknown): string {
  return asText(value).replace(/\r\n?/g, '\n').replace(CONTROL_CHARS, '').trim()
}

/** Un número escrito como número o como texto (`"200"`, `"1.2"`, `"1,2"`, `"12.00"`); si no, null. */
export function asNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string') return null
  const text = value.trim().replace(',', '.')
  if (!/^[-+]?(\d+(\.\d*)?|\.\d+)$/.test(text)) return null
  const n = Number(text)
  return Number.isFinite(n) ? n : null
}

/** Un sí/no, también escrito (`"true"`); si no, null. */
function asBoolean(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value
  if (value === 'true') return true
  if (value === 'false') return false
  return null
}

const line = z.unknown().transform(cleanLine)
/** Una imagen (un id de la lista de imágenes o una dirección): solo si la hay. Nunca se descarga. */
const hasImage = z.unknown().transform(value => cleanLine(value) !== '')
const block = z.unknown().transform(cleanBlock)
const number = z.unknown().transform(asNumber)
const boolean = z.unknown().transform(asBoolean)
/** Un `_id`: ya comprobado al reconocer la copia. */
const id = z.string()

/** Un documento: solo los campos de `shape`; lo demás se quita. */
const doc = <T extends z.ZodRawShape>(shape: T) => z.object({ _id: id, ...shape }).strip()

// ---- Los documentos de diseño ----

const classDoc = doc({
  className: line,
  adventureName: line,
  adventureDesc: block,
  adventureTiny: line,
  adventureWeb: line,
  iniHP: number,
  levelXP: number,
  levelXPRatio: number,
  xpChangeLevel: boolean,
  CoinXP: boolean,
  CoinsRel: number,
  XPsRel: number,
  stored: boolean,
  backImg: hasImage,
  // Los nombres propios de moneda, XP y vida: solo si los hay (no se convierten).
  myClassWords: z
    .unknown()
    .transform(words => {
      const w = typeof words === 'object' && words !== null ? (words as Record<string, unknown>) : {}
      return {
        coins: cleanLine(w.myMoneyName) !== '',
        xp: cleanLine(w.myXPName) !== '',
        hp: cleanLine(w.myHPName) !== '',
      }
    }),
  // Los tipos de cromo: solo cuántos (no se convierten).
  chromeTypes: z.unknown().transform(types => (Array.isArray(types) ? types.length : 0)),
})

const levelDoc = doc({ level: number, levelDescription: line })

const challengeDoc = doc({
  chalName: line,
  chalDesc: block,
  order: number,
  missionVisible: boolean,
  IoG: line,
  type: line,
  missionImg: hasImage,
})

const taskDoc = doc({
  missionId: line,
  chalMissionDesc: line,
  descTask: block,
  chalMissionXP: number,
  order: number,
  visible: boolean,
  r1: block,
  r2: block,
  r3: block,
  r4: block,
  r5: block,
  r6: block,
})

const storeDoc = doc({ itemName: line, itemDescription: block, price: number, itemLevel: number })

const cardDoc = doc({
  cardName: line,
  cardDescription: block,
  cardPrice: number,
  cardEnergy: number,
  cardLevel: number,
})

const behaviourDoc = doc({
  behaviourName: line,
  behaviourDescription: block,
  behaviourType: line,
  positive: boolean,
  points: number,
})

/** Una lista que falta cuenta como vacía. */
const list = <T extends z.ZodTypeAny>(item: T) => z.array(item).optional().default([])

/**
 * La raíz: las listas de diseño, leídas; el resto pasa sin leer
 * (`.passthrough()`) y solo se cuenta.
 */
const rootSchema = z
  .object({
    classes: z.array(classDoc).length(1),
    levels: list(levelDoc),
    challenges: list(challengeDoc),
    chalMissions: list(taskDoc),
    store: list(storeDoc),
    cards: list(cardDoc),
    behaviours: list(behaviourDoc),
  })
  .passthrough()

export type McgClass = Omit<z.infer<typeof classDoc>, '_id'>
export type McgLevel = z.infer<typeof levelDoc>
export type McgChallenge = z.infer<typeof challengeDoc>
export type McgTask = z.infer<typeof taskDoc>
export type McgStoreItem = z.infer<typeof storeDoc>
export type McgCard = z.infer<typeof cardDoc>
export type McgBehaviour = z.infer<typeof behaviourDoc>

/** Las listas que no son diseño: de ellas solo sale cuántos documentos traían. */
export type McgCountedList = Exclude<
  McgList,
  'classes' | 'levels' | 'challenges' | 'chalMissions' | 'store' | 'cards' | 'behaviours'
>

/** El diseño de una copia de MyClassGame, y cuánto traía de lo demás. */
export interface McgDesign {
  /** Con qué forma se comparó al reconocerla (`MCG_PROFILE.date`). */
  profile: string
  class: McgClass
  levels: McgLevel[]
  challenges: McgChallenge[]
  tasks: McgTask[]
  store: McgStoreItem[]
  cards: McgCard[]
  behaviours: McgBehaviour[]
  /** Cuántos documentos traía cada lista que no es diseño. */
  counts: Record<McgCountedList, number>
  /** Las listas que no traía (cuentan como vacías). */
  missingLists: McgList[]
  /** Las claves de la raíz que no conocemos (se ignoran). */
  unknownKeys: string[]
}

const DESIGN_LISTS = new Set<McgList>(['classes', 'levels', 'challenges', 'chalMissions', 'store', 'cards', 'behaviours'])
const COUNTED_LISTS = MCG_LISTS.filter((l): l is McgCountedList => !DESIGN_LISTS.has(l))

/**
 * El diseño de la copia `detected`. No lanza: lo reconocido ya tiene la forma
 * que hace falta (una clase, listas de objetos con su `_id`).
 */
export function parseMyClassGame(detected: McgDetected): McgDesign {
  const root = detected.root
  // Lo que sale de `rootSchema` trae también las listas sin leer (`.passthrough()`):
  // de aquí solo se copia el diseño, nunca el objeto entero.
  const read = rootSchema.parse(root)
  const { _id: _classId, ...cls } = read.classes[0]!

  const counts = {} as Record<McgCountedList, number>
  for (const key of COUNTED_LISTS) {
    const value = root[key]
    counts[key] = Array.isArray(value) ? value.length : 0
  }

  return {
    profile: detected.profile,
    class: cls,
    levels: read.levels,
    challenges: read.challenges,
    tasks: read.chalMissions,
    store: read.store,
    cards: read.cards,
    behaviours: read.behaviours,
    counts,
    missingLists: [...detected.missingLists],
    unknownKeys: [...detected.unknownKeys],
  }
}
