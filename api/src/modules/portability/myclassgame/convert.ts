import type { Prisma } from '../../../generated/prisma/client.js'
import { resolveClassSettings } from '../../../utils/class-settings.js'
import { DEFAULT_LEVEL_CONFIG, type LevelConfig, type LevelTier } from '../../../utils/level-config.js'
import { ENIGMA_XP_PRESETS, LEVEL_CAP, MISSION_COMPLETION_BONUS } from '../../../utils/xp-calculator.js'
import { parseExport } from '../format/parse.js'
import { exportEntries, serializeSnapshot } from '../format/serialize.js'
import { FORMAT_LIMITS, INT_MAX, LOCAL_ID } from '../format/v1.js'
import {
  ImportRejectedError,
  REJECT_CODES,
  REVIEW_CODES,
  ReviewReport,
  type ReviewCode,
  type ReviewDetail,
  type ReviewItem,
  type ReviewTitles,
} from '../report.js'
import type {
  ClassSnapshot,
  LocalId,
  SnapshotBehavior,
  SnapshotEnigma,
  SnapshotMission,
  SnapshotShopItem,
} from '../snapshot.js'
import type { McgClass, McgDesign, McgTask } from './parse.js'

/**
 * Del diseño de una copia de MyClassGame (`parseMyClassGame`) a la instantánea
 * de una clase de Itakai, con el informe de lo que se ha convertido con una
 * regla y de lo que no se ha podido convertir (bloque 7, mapa de pantallas y
 * MyClassGame §1.11, y decisiones 14 a 17 del plan).
 *
 * - La historia: el nombre de la aventura como título y su descripción.
 * - Los niveles: la curva de MyClassGame (`levelXP`, `levelXPRatio`) como
 *   niveles a medida, con un título por cada uno de sus niveles.
 * - Retos → misiones, en su orden; tareas → enigmas, con su XP tal cual y las
 *   monedas por XP si la clase las daba (`CoinXP`).
 * - Tienda → recompensas; cartas → poderes, con su energía como maná.
 * - Comportamientos: lo positivo da XP (y monedas); lo negativo resta vida,
 *   escalada a las 100 vidas de Itakai. La categoría va delante de la descripción.
 * - El alumnado, las imágenes, las insignias, los equipos, los eventos… no se
 *   traen: el informe dice cuántos había.
 *
 * Nunca inventa nada: lo que no tiene sitio sale en el informe con su motivo.
 *
 * Lo convertido no se crea a mano: se escribe en el formato del archivo de
 * Itakai (`serializeSnapshot`) y se lee con `parseExport`, el mismo lector de
 * un ZIP, que recorta los textos a sus topes, normaliza la configuración y
 * avisa de las misiones por equipos. La instantánea que sale es la que da ese
 * lector, lista para `createClassFromSnapshot`, sin ficheros: MyClassGame no
 * trae ninguno que se pueda guardar.
 */

/** Largo de un título de nivel, en unidades de UTF-16: el que deja `resolveLevelConfig`. */
const LEVEL_TITLE_MAX = 40
/** Las vidas con las que empieza cada estudiante en Itakai (`ClassEnrollment.lives`). */
const ITAKAI_LIVES = 100
/** Los colores de los títulos de nivel: los de los niveles de serie, por turno. */
const TIER_COLORS = DEFAULT_LEVEL_CONFIG.tiers.map(t => t.color)
/** Cómo dice MyClassGame que un reto es de grupo (`IoG`). */
const GROUP_MISSION = /^(grupal|group|grupo|equipo|team)$/i

export interface ConvertOptions {
  /** Para el lector del formato. Sin ella, ahora. */
  now?: Date
}

export interface ConvertedMyClassGame {
  source: 'myclassgame'
  /** Con qué forma de copia se ha comparado (`MCG_PROFILE.date`). */
  profile: string
  /** Lista para `createClassFromSnapshot`, sin ficheros. */
  snapshot: ClassSnapshot
  report: ReviewItem[]
  /** El título de cada misión, enigma, artículo y comportamiento, por su id (ver `withTitles`). Nada del alumnado. */
  titles: ReviewTitles
  /** Lo que llega, para la vista previa. */
  counts: {
    missions: number
    enigmas: number
    rewards: number
    powers: number
    behaviors: number
    levels: number
  }
}

/** Un entero de la base: redondeado, sin negativos y que quepa en la columna. */
const toInt = (value: number) => Math.min(INT_MAX, Math.max(0, Math.round(value)))

/** Ordena por `order` (los que no lo tienen, al final), y a igualdad, como venían. */
function byOrder<T extends { order: number | null }>(rows: T[]): T[] {
  const key = (row: T) => (row.order === null ? Number.POSITIVE_INFINITY : row.order)
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const diff = key(a.row) - key(b.row)
      return Number.isNaN(diff) || diff === 0 ? a.index - b.index : diff
    })
    .map(({ row }) => row)
}

/** Ids locales únicos de un fichero de datos: el `_id` de MyClassGame; si no vale o se repite, uno nuevo. */
class LocalIds {
  private readonly used = new Set<string>()
  constructor(private readonly prefix: string) {}

  take(id: string): LocalId {
    // Un id de Meteor nunca lleva `-`: los de aquí no chocan con ninguno.
    let local = LOCAL_ID.test(id) && !this.used.has(id) ? id : `${this.prefix}-${this.used.size + 1}`
    while (this.used.has(local)) local = `${local}-`
    this.used.add(local)
    return local
  }
}

/** El texto que se ve de un trozo del editor de MyClassGame, que guarda HTML: sin etiquetas ni espacios de más. */
function visibleText(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;|\u00a0/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('es')
}

function narrative(c: McgClass): string | null {
  const parts: string[] = []
  // El editor de MyClassGame suele repetir el título al principio de la
  // descripción (en un <h1> con estilo): entonces el título va una sola vez.
  const repeated = Boolean(c.adventureName && c.adventureDesc && visibleText(c.adventureDesc).startsWith(visibleText(c.adventureName)))
  if (c.adventureName && !repeated) parts.push(`# ${c.adventureName}`)
  if (c.adventureDesc) parts.push(c.adventureDesc)
  // Los enlaces de la aventura (corto y web), como texto.
  for (const extra of [c.adventureTiny, c.adventureWeb]) if (extra) parts.push(extra)
  return parts.length > 0 ? parts.join('\n\n') : null
}

/**
 * El diseño `design` como instantánea, con su informe; o `ImportRejectedError`
 * si pasa de lo que admite el formato (más de 1000 misiones, por ejemplo).
 */
export function convertMyClassGame(design: McgDesign, options: ConvertOptions = {}): ConvertedMyClassGame {
  const now = options.now ?? new Date()
  const c = design.class
  // En el informe, por este orden: lo que no llega, las reglas aplicadas a
  // toda la clase, lo de cada fila y lo que diga el lector del formato.
  const lost = new ReviewReport()
  const rules = new ReviewReport()
  const rows = new ReviewReport()
  const rowNote = (code: ReviewCode, entity: string, ref: string | null, detail: ReviewDetail | null = null) =>
    rows.add(code, entity, ref, detail)
  const nameEmpty = (value: string, entity: string, ref: string | null, field: string) => {
    if (value === '') rowNote(REVIEW_CODES.MCG_NAME_EMPTY, entity, ref, { field })
  }
  /** Un número de la copia como entero de la base; si no lo era (o faltaba), al informe. */
  const amount = (value: number | null, entity: string, ref: string, field: string) => {
    const fixed = toInt(value ?? 0)
    if (value !== fixed) rowNote(REVIEW_CODES.VALUE_ADJUSTED, entity, ref, { field })
    return fixed
  }

  // Lo que no cabe en el formato se rechaza, como un ZIP que se pasa.
  const limit = (entity: string, count: number, max: number) => {
    if (count > max) throw new ImportRejectedError(REJECT_CODES.LIMIT_EXCEEDED, entity, null, { max })
  }
  limit('missions', design.challenges.length, FORMAT_LIMITS.missions)
  limit('enigmas', design.tasks.length, FORMAT_LIMITS.enigmas)
  limit('shop', design.store.length + design.cards.length, FORMAT_LIMITS.shopItems)
  limit('behaviors', design.behaviours.length, FORMAT_LIMITS.behaviors)

  // ---- Monedas por XP ----

  let coinRate: number | null = null
  if (c.CoinXP === true) {
    if (c.CoinsRel !== null && c.XPsRel !== null && c.CoinsRel >= 0 && c.XPsRel > 0) {
      coinRate = c.CoinsRel / c.XPsRel
    } else {
      rules.add(REVIEW_CODES.MCG_COINS_RATIO_INVALID, 'class')
    }
  }
  const coinsFor = (xp: number) => (coinRate === null ? 0 : toInt(xp * coinRate))
  let enigmasWithCoins = 0
  let behaviorsWithCoins = 0

  // ---- Misiones y enigmas ----

  const missionIds = new LocalIds('m')
  const enigmaIds = new LocalIds('e')
  /** Los ids locales de los enigmas, en el orden en que los escribe `serializeSnapshot`. */
  const enigmaOrder: LocalId[] = []
  const tasksByMission = new Map<string, McgTask[]>()
  for (const task of design.tasks) {
    const list = tasksByMission.get(task.missionId)
    if (list) list.push(task)
    else tasksByMission.set(task.missionId, [task])
  }
  const teamMissions: LocalId[] = []
  let lockedMissions = 0
  let missionImages = 0
  let offScale = 0
  let rubrics = 0
  let placedTasks = 0
  const presets = new Set<number>(ENIGMA_XP_PRESETS)

  const missions = byOrder(design.challenges).map((ch, position): SnapshotMission => {
    const id = missionIds.take(ch._id)
    nameEmpty(ch.chalName, 'missions', id, 'title')
    if (GROUP_MISSION.test(ch.IoG)) teamMissions.push(id)
    if (ch.missionVisible === false) lockedMissions++
    if (ch.missionImg) missionImages++

    const tasks = byOrder(tasksByMission.get(ch._id) ?? [])
    tasksByMission.delete(ch._id)
    placedTasks += tasks.length
    const enigmas = tasks.map((task, index): SnapshotEnigma => {
      const ref = enigmaIds.take(task._id)
      enigmaOrder.push(ref)
      nameEmpty(task.chalMissionDesc, 'enigmas', ref, 'title')
      const xp = amount(task.chalMissionXP, 'enigmas', ref, 'xpReward')
      if (!presets.has(xp)) offScale++
      const coins = coinsFor(xp)
      if (coins > 0) enigmasWithCoins++
      const objectives = [task.r1, task.r2, task.r3, task.r4, task.r5, task.r6].filter(r => r !== '')
      if (objectives.length > 0) rubrics++
      if (task.visible === false) rowNote(REVIEW_CODES.MCG_TASK_HIDDEN, 'enigmas', ref, { missionId: id })
      return {
        title: task.chalMissionDesc,
        description: task.descTask || null,
        objectives,
        isOptional: false,
        xpReward: xp,
        coinReward: coins,
        manaReward: 0,
        orderIndex: index,
      }
    })

    return {
      id,
      title: ch.chalName,
      description: ch.chalDesc || null,
      status: ch.missionVisible === false ? 'bloqueada' : 'activa',
      // MyClassGame no tiene rarezas: todas comunes (y con la XP de completarla, ver abajo).
      rarity: 'comun',
      deadline: null,
      backgroundImage: null,
      orderIndex: position,
      enigmas,
      hints: [],
      documents: [],
      badge: null,
    }
  })
  const orphanTasks = design.tasks.length - placedTasks

  // ---- Tienda y poderes ----

  const shopIds = new LocalIds('s')
  const shopOrder: LocalId[] = []
  let minLevel = 0
  let energyPowers = 0
  const rewards = design.store.map((item): SnapshotShopItem => {
    const ref = shopIds.take(item._id)
    shopOrder.push(ref)
    nameEmpty(item.itemName, 'shop', ref, 'name')
    if ((item.itemLevel ?? 0) > 0) minLevel++
    return {
      name: item.itemName,
      description: item.itemDescription,
      price: amount(item.price, 'shop', ref, 'price'),
      active: true,
      kind: 'reward',
      manaCost: 0,
      usage: 'single',
      lifeRestore: 0,
    }
  })
  const powers = design.cards.map((card): SnapshotShopItem => {
    const ref = shopIds.take(card._id)
    shopOrder.push(ref)
    nameEmpty(card.cardName, 'shop', ref, 'name')
    if ((card.cardLevel ?? 0) > 0) minLevel++
    const mana = amount(card.cardEnergy ?? 0, 'shop', ref, 'manaCost')
    if (mana > 0) energyPowers++
    return {
      name: card.cardName,
      description: card.cardDescription,
      price: amount(card.cardPrice, 'shop', ref, 'price'),
      active: true,
      kind: 'power',
      // La energía de MyClassGame es el maná de Itakai.
      manaCost: mana,
      usage: 'single',
      lifeRestore: 0,
    }
  })

  // ---- Comportamientos ----

  const behaviorIds = new LocalIds('bh')
  const behaviorOrder: LocalId[] = []
  const iniHP = c.iniHP !== null && c.iniHP > 0 ? c.iniHP : null
  let categories = 0
  let unscaled = 0
  const behaviors = design.behaviours.map((b): SnapshotBehavior => {
    const ref = behaviorIds.take(b._id)
    behaviorOrder.push(ref)
    nameEmpty(b.behaviourName, 'behaviors', ref, 'name')
    if (b.behaviourType) categories++
    const description = b.behaviourType
      ? b.behaviourDescription
        ? `${b.behaviourType}: ${b.behaviourDescription}`
        : b.behaviourType
      : b.behaviourDescription
    const negative = b.positive === false || (b.positive === null && (b.points ?? 0) < 0)
    // En Itakai las cantidades van sin signo: el signo lo da el tipo.
    const field = negative ? 'lifeDelta' : 'xpDelta'
    const points = amount(b.points === null ? null : Math.abs(b.points), 'behaviors', ref, field)
    let lives = 0
    if (negative && iniHP !== null) {
      lives = toInt((points * ITAKAI_LIVES) / iniHP)
      rowNote(REVIEW_CODES.MCG_HP_SCALED, 'behaviors', ref, { points, iniHP, lives })
    } else if (negative) {
      lives = points
      unscaled++
    }
    const coins = negative ? 0 : coinsFor(points)
    if (coins > 0) behaviorsWithCoins++
    return {
      kind: negative ? 'negative' : 'positive',
      name: b.behaviourName,
      description,
      xpDelta: negative ? 0 : points,
      coinDelta: coins,
      manaDelta: 0,
      lifeDelta: lives,
    }
  })

  // ---- Niveles ----

  const levelConfig = convertLevels(design, rules)

  // ---- La clase ----

  nameEmpty(c.className, 'class', null, 'name')
  const hasShop = rewards.length + powers.length > 0
  const coins = hasShop || coinRate !== null
  const hasBehaviors = behaviors.length > 0
  const settings = resolveClassSettings({
    // La tienda y las monedas van juntas en Itakai.
    shop: coins,
    coins,
    mana: energyPowers > 0,
    rankings: true,
    xp: true,
    behaviors: hasBehaviors,
    lives: hasBehaviors,
    visualEffects: true,
    sounds: true,
    missionMap: false,
  })

  const snapshot: ClassSnapshot = {
    class: {
      name: c.className,
      narrative: narrative(c),
      schedule: null,
      backgroundImage: null,
      subject: null,
      language: null,
      educationLevel: null,
      province: null,
      settings: settings as unknown as Prisma.JsonValue,
      levelConfig: levelConfig as unknown as Prisma.JsonValue,
      rankingConfig: null,
      scheduleConfig: null,
    },
    guide: null,
    shopItems: [...rewards, ...powers],
    behaviors,
    missions,
    prerequisites: [],
    files: [],
  }

  // ---- Lo que no llega, y las reglas, en el informe ----

  const n = design.counts
  const notImported = (code: ReviewCode, count: number) => {
    if (count > 0) lost.add(code, null, null, { count })
  }
  notImported(REVIEW_CODES.MCG_STUDENTS_NOT_IMPORTED, n.students)
  const cover = c.backImg
  if (n.images > 0 || cover || missionImages > 0) {
    lost.add(REVIEW_CODES.MCG_IMAGES_NOT_IMPORTED, null, null, { count: n.images, cover, missions: missionImages })
  }
  notImported(REVIEW_CODES.MCG_BADGES_NOT_IMPORTED, n.badges)
  notImported(REVIEW_CODES.MCG_TEAMS_NOT_IMPORTED, n.groups)
  notImported(REVIEW_CODES.MCG_EVENTS_NOT_IMPORTED, n.randomEvents)
  notImported(REVIEW_CODES.MCG_VILLAIN_NOT_IMPORTED, n.villains)
  notImported(REVIEW_CODES.MCG_CONVICTIONS_NOT_IMPORTED, n.convictions)
  if (n.chromes > 0 || c.chromeTypes > 0) {
    lost.add(REVIEW_CODES.MCG_STICKERS_NOT_IMPORTED, null, null, { count: n.chromes, types: c.chromeTypes })
  }
  notImported(REVIEW_CODES.MCG_GRADES_NOT_IMPORTED, n.challengesXP)
  notImported(REVIEW_CODES.MCG_BEHAVIOR_LOG_NOT_IMPORTED, n.behavioursLog)
  if (n.questions > 0 || n.quizzes > 0) {
    lost.add(REVIEW_CODES.MCG_QUIZZES_NOT_IMPORTED, null, null, { questions: n.questions, quizzes: n.quizzes })
  }
  notImported(REVIEW_CODES.MCG_QUOTES_NOT_IMPORTED, n.quotes)
  const personal = {
    diary: n.diary,
    notebook: n.notebook + n.notebookWork,
    chats: n.chatClass + n.chatStudentTeacher + n.chatTeachers,
    notifications: n.notifications,
  }
  if (Object.values(personal).some(count => count > 0)) {
    lost.add(REVIEW_CODES.MCG_PERSONAL_DATA_NOT_IMPORTED, null, null, personal)
  }
  if (c.myClassWords.coins || c.myClassWords.xp || c.myClassWords.hp) {
    lost.add(REVIEW_CODES.MCG_CUSTOM_WORDS_NOT_IMPORTED, 'class', null, { ...c.myClassWords })
  }
  if (c.stored === true) lost.add(REVIEW_CODES.MCG_CLASS_WAS_ARCHIVED, 'class')
  if (orphanTasks > 0) lost.add(REVIEW_CODES.MCG_TASKS_ORPHANED, 'enigmas', null, { count: orphanTasks })

  if (missions.length > 0) {
    const xp = MISSION_COMPLETION_BONUS.comun
    rules.add(REVIEW_CODES.MCG_COMPLETION_BONUS, 'missions', null, {
      xp,
      missions: missions.length,
      total: xp * missions.length,
    })
  }
  if (coinRate !== null && enigmasWithCoins + behaviorsWithCoins > 0) {
    rules.add(REVIEW_CODES.MCG_COINS_FROM_XP, 'class', null, {
      coins: c.CoinsRel,
      xp: c.XPsRel,
      enigmas: enigmasWithCoins,
      behaviors: behaviorsWithCoins,
    })
  }
  if (unscaled > 0) rules.add(REVIEW_CODES.MCG_HP_SCALE_INVALID, 'behaviors', null, { behaviors: unscaled })
  if (offScale > 0) rules.add(REVIEW_CODES.MCG_XP_OFF_SCALE, 'enigmas', null, { enigmas: offScale })
  if (rubrics > 0) rules.add(REVIEW_CODES.MCG_RUBRIC_AS_OBJECTIVES, 'enigmas', null, { enigmas: rubrics })
  if (lockedMissions > 0) rules.add(REVIEW_CODES.MCG_MISSIONS_LOCKED, 'missions', null, { missions: lockedMissions })
  if (energyPowers > 0) rules.add(REVIEW_CODES.MCG_ENERGY_AS_MANA, 'shop', null, { powers: energyPowers })
  if (minLevel > 0) rules.add(REVIEW_CODES.MCG_MIN_LEVEL_DROPPED, 'shop', null, { items: minLevel })
  if (categories > 0) rules.add(REVIEW_CODES.MCG_BEHAVIOR_CATEGORY, 'behaviors', null, { behaviors: categories })
  for (const list of design.missingLists) {
    lost.add(REVIEW_CODES.MCG_LIST_MISSING, null, null, { list, profile: design.profile })
  }
  for (const key of design.unknownKeys) {
    lost.add(REVIEW_CODES.MCG_UNKNOWN_KEY, null, null, { key, profile: design.profile })
  }

  // ---- Por el lector del formato, como un ZIP de Itakai ----

  const serialized = serializeSnapshot(snapshot, {
    locale: 'und',
    files: new Map(),
    exportedAt: now,
    omitted: { teachers: 1, teamMissions },
  })
  // `serializeSnapshot` numera los enigmas, la tienda y los comportamientos
  // (`e1`, `s1`, `bh1`…) en el orden de la instantánea: se les devuelve su id
  // de MyClassGame, para que el informe del lector hable de las mismas filas.
  const restoreIds = (rowsOf: { id: string }[], ids: LocalId[]) => {
    if (rowsOf.length !== ids.length) throw new Error('El formato no ha escrito las filas en el orden de la instantánea')
    rowsOf.forEach((row, i) => {
      row.id = ids[i]!
    })
  }
  restoreIds(serialized.data.enigmas, enigmaOrder)
  restoreIds(serialized.data.shop, shopOrder)
  restoreIds(serialized.data.behaviors, behaviorOrder)
  // Sin ficheros ni enlaces (MyClassGame no trae ninguno que se pueda guardar):
  // no hay nada que pueda apuntar a esta instalación.
  const parsed = parseExport(exportEntries(serialized), { now, isPlatformUrl: () => false })

  const report = new ReviewReport()
  report.addAll(lost.items)
  report.addAll(rules.items)
  report.addAll(rows.items)
  report.addAll(parsed.report)

  const read = parsed.snapshot
  const readLevels = read.class.levelConfig as unknown as LevelConfig | null
  return {
    source: 'myclassgame',
    profile: design.profile,
    snapshot: read,
    report: report.items,
    titles: parsed.titles,
    counts: {
      missions: read.missions.length,
      enigmas: read.missions.reduce((sum, m) => sum + m.enigmas.length, 0),
      rewards: read.shopItems.filter(s => s.kind === 'reward').length,
      powers: read.shopItems.filter(s => s.kind === 'power').length,
      behaviors: read.behaviors.length,
      levels: readLevels?.tiers.length ?? 0,
    },
  }
}

/**
 * Los niveles de MyClassGame como niveles a medida de Itakai, hasta el nivel
 * máximo de serie (50). MyClassGame pide `levelXP · ratio^n` XP para pasar del
 * nivel n al siguiente, y su nivel 0 es el 1 de Itakai: `levelXp[i] =
 * round(levelXP · ratio^i)`. Cada nivel de su lista da un título, que llega
 * hasta el siguiente; el último, hasta el máximo.
 */
function convertLevels(design: McgDesign, rules: ReviewReport): LevelConfig {
  const c = design.class
  const cap = LEVEL_CAP

  const seen = new Set<number>()
  const levels: { n: number; title: string }[] = []
  let dropped = 0
  for (const level of design.levels) {
    const n = level.level
    if (n === null || !Number.isInteger(n) || n < 0 || n + 1 > cap || seen.has(n)) {
      dropped++
      continue
    }
    seen.add(n)
    let title = level.levelDescription
    if (title === '') rules.add(REVIEW_CODES.MCG_NAME_EMPTY, 'class', null, { field: 'levelConfig.tiers.title' })
    // `resolveLevelConfig` lo cortaría sin avisar, y en unidades de UTF-16: se
    // recorta aquí igual, sin partir un carácter, y se dice.
    if (title.length > LEVEL_TITLE_MAX) {
      rules.add(REVIEW_CODES.TEXT_CLIPPED, 'class', null, { field: 'levelConfig.tiers.title', max: LEVEL_TITLE_MAX })
      let clipped = ''
      for (const char of title) {
        if (clipped.length + char.length > LEVEL_TITLE_MAX) break
        clipped += char
      }
      title = clipped
    }
    levels.push({ n, title })
  }
  levels.sort((a, b) => a.n - b.n)
  const tiers: LevelTier[] = levels.map((level, i) => ({
    fromLevel: level.n + 1,
    toLevel: i + 1 < levels.length ? levels[i + 1]!.n : cap,
    title: level.title,
    color: TIER_COLORS[i % TIER_COLORS.length]!,
  }))
  if (dropped > 0) rules.add(REVIEW_CODES.MCG_LEVELS_DROPPED, 'class', null, { count: dropped, cap })
  if (c.xpChangeLevel === false) rules.add(REVIEW_CODES.MCG_LEVELS_MANUAL, 'class')

  const base = c.levelXP
  const ratio = c.levelXPRatio
  const finalTiers = tiers.length > 0 ? tiers : DEFAULT_LEVEL_CONFIG.tiers
  if (base === null || ratio === null || base < 1 || ratio <= 0) {
    rules.add(REVIEW_CODES.MCG_LEVELS_DEFAULT, 'class', null, { tiers: tiers.length })
    return { ...DEFAULT_LEVEL_CONFIG, cap, tiers: finalTiers }
  }
  const levelXp = Array.from({ length: cap - 1 }, (_, i) => Math.max(1, toInt(base * ratio ** i)))
  rules.add(REVIEW_CODES.MCG_LEVELS_CURVE, 'class', null, { baseXp: base, ratio, cap, tiers: tiers.length })
  return {
    mode: 'custom',
    // La base y el ritmo de la fórmula solo se usan si se vuelve a la curva en la pantalla de niveles.
    baseXp: Math.min(100_000, Math.max(1, Math.round(base))),
    exponent: DEFAULT_LEVEL_CONFIG.exponent,
    cap,
    levelXp,
    tiers: finalTiers,
  }
}
