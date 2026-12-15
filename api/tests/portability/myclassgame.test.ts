import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

/**
 * El conversor de MyClassGame (C3), en memoria: reconocer una copia, leer solo
 * su diseño (nada del alumnado sale del lector), convertirla con las reglas de
 * la decisión 14 (con los números de la copia real, que son configuración) y
 * pasarla por el lector del formato de Itakai, con sus topes.
 *
 * Los ficheros de tests/fixtures/myclassgame son INVENTADOS, con la forma de la
 * copia real; la real nunca entra en el repositorio.
 */

import {
  asNumber,
  cleanBlock,
  cleanLine,
  convertMyClassGame,
  detectMyClassGame,
  MCG_BROKEN_REASONS,
  MCG_LIMITS,
  MCG_NOT_REASONS,
  MCG_PROFILE,
  parseMyClassGame,
  readMyClassGame,
  type ConvertedMyClassGame,
  type McgDetected,
} from '../../src/modules/portability/myclassgame/index.js'
import {
  ImportRejectedError,
  REJECT_CODES,
  REVIEW_CODES,
  REVIEW_ITEMS_LIMIT,
  type ReviewItem,
} from '../../src/modules/portability/report.js'
import type { LevelConfig } from '../../src/utils/level-config.js'
import type { ClassSettings } from '../../src/utils/class-settings.js'

type Json = any // eslint-disable-line @typescript-eslint/no-explicit-any

const NOW = new Date('2027-01-10T12:00:00.000Z')
const fixture = (name: string) => readFileSync(new URL(`../fixtures/myclassgame/${name}`, import.meta.url), 'utf8')
const AS_REAL = fixture('como-el-real.json')
const NOT_IN_REAL = fixture('lo-que-no-trae.json')
const BROKEN = fixture('rota.json')
const STUDENTS_CSV = fixture('alumnado.csv')

// ---- Una copia hecha a mano, con la forma de la real ----

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTWXYZabcdefghijkmnopqrstuvwxyz'
let sequence = 1000
/** Un id de Meteor nuevo (17 caracteres de su alfabeto), siempre el mismo en cada vuelta. */
function meteorId(): string {
  let n = sequence++
  let id = ''
  for (let i = 0; i < 17; i++) {
    id += ALPHABET[n % ALPHABET.length]
    n = Math.floor(n / ALPHABET.length)
  }
  return id
}

interface CopyParts {
  class?: Json
  levels?: Json[]
  challenges?: Json[]
  chalMissions?: Json[]
  store?: Json[]
  cards?: Json[]
  behaviours?: Json[]
  students?: number
}

/** Una copia con las 28 claves; cada documento, con su `_id` y el `classId` (si no los trae). */
function copy(parts: CopyParts = {}): Json {
  const classId = meteorId()
  const root: Json = { classId }
  for (const key of MCG_PROFILE.keys.slice(1)) root[key] = []
  const own = (docs: Json[] = []) => docs.map(d => ({ _id: meteorId(), classId, ...d }))
  root.classes = [
    {
      _id: classId,
      className: 'Clase inventada',
      iniHP: 12,
      levelXP: '200',
      levelXPRatio: '1.2',
      xpChangeLevel: true,
      CoinXP: true,
      CoinsRel: 1,
      XPsRel: 1,
      stored: false,
      backImg: '',
      adventureName: '',
      adventureDesc: '',
      myClassWords: { myMoneyName: '', myXPName: '', myHPName: '' },
      chromeTypes: [],
      ...parts.class,
    },
  ]
  root.levels = own(parts.levels)
  root.challenges = own(parts.challenges)
  root.chalMissions = own(parts.chalMissions)
  root.store = own(parts.store)
  root.cards = own(parts.cards)
  root.behaviours = own(parts.behaviours)
  root.students = own(Array.from({ length: parts.students ?? 0 }, (_, i) => ({ studentName: `Persona ${i}` })))
  return root
}

/** Una copia con un reto y sus tareas (por su XP). */
function withTasks(xps: (number | string)[], extra: CopyParts = {}): Json {
  const challengeId = meteorId()
  return copy({
    challenges: [{ _id: challengeId, chalName: 'Reto', order: 1, missionVisible: true, IoG: 'Individual' }],
    chalMissions: xps.map((xp, i) => ({
      missionId: challengeId,
      chalMissionDesc: `Tarea ${i}`,
      chalMissionXP: xp,
      order: i + 1,
      visible: true,
    })),
    ...extra,
  })
}

const read = (root: Json | string) =>
  readMyClassGame(typeof root === 'string' ? root : JSON.stringify(root), { now: NOW })

const detected = (content: string): McgDetected => {
  const result = detectMyClassGame(content)
  expect(result.verdict).toBe('myclassgame')
  return result as McgDetected
}

const codes = (report: ReviewItem[]) => report.map(item => item.code)
const item = (report: ReviewItem[], code: string) => report.find(i => i.code === code)
const levels = (result: ConvertedMyClassGame) => result.snapshot.class.levelConfig as unknown as LevelConfig
const settings = (result: ConvertedMyClassGame) => result.snapshot.class.settings as unknown as ClassSettings

function rejection(fn: () => unknown) {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(ImportRejectedError)
    const e = error as ImportRejectedError
    return { code: e.code, entity: e.entity, detail: e.detail }
  }
  throw new Error('Se esperaba un rechazo')
}

// ==================== Reconocer ====================

describe('reconocer una copia de MyClassGame', () => {
  it('reconoce las dos copias inventadas, en texto y en bytes', () => {
    for (const content of [AS_REAL, NOT_IN_REAL]) {
      const result = detectMyClassGame(content)
      expect(result).toMatchObject({ verdict: 'myclassgame', profile: '2026-11', missingLists: [], unknownKeys: [] })
      expect(detectMyClassGame(Buffer.from(content, 'utf8')).verdict).toBe('myclassgame')
    }
    // Con la marca de orden de bytes del principio, también.
    expect(detectMyClassGame(`﻿${AS_REAL}`).verdict).toBe('myclassgame')
  })

  it('la copia inventada tiene la forma de la real: las 28 claves, en su orden, e ids de Meteor', () => {
    const root = JSON.parse(AS_REAL)
    expect(Object.keys(root)).toEqual([...MCG_PROFILE.keys])
    expect(MCG_PROFILE.keys).toHaveLength(28)
    expect(root.classes[0].levelXP).toBe('200')
    expect(root.classes[0].levelXPRatio).toBe('1.2')
  })

  it('el CSV del alumnado no es una copia: se dice que es el CSV', () => {
    expect(detectMyClassGame(STUDENTS_CSV)).toEqual({ verdict: 'not_myclassgame', reason: MCG_NOT_REASONS.STUDENTS_CSV })
    // Con punto y coma, comillas y la cabecera en otra caja, también.
    expect(detectMyClassGame('"ID";"Alias";"Name";"Email";"Level";"XP";"HP"\r\n1;a;b;;0;0;0')).toMatchObject({
      reason: MCG_NOT_REASONS.STUDENTS_CSV,
    })
  })

  it('lo que no es una copia, con su motivo', () => {
    const not = (content: string | Uint8Array) => detectMyClassGame(content)
    expect(not(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]))).toMatchObject({ reason: MCG_NOT_REASONS.ZIP })
    expect(not('PK\u0003\u0004resto')).toMatchObject({ reason: MCG_NOT_REASONS.ZIP })
    expect(not('esto no es json')).toMatchObject({ reason: MCG_NOT_REASONS.NOT_JSON })
    expect(not(Buffer.from([0x7b, 0xff, 0xfe, 0x7d]))).toMatchObject({ reason: MCG_NOT_REASONS.NOT_JSON })
    expect(not('[1, 2, 3]')).toMatchObject({ reason: MCG_NOT_REASONS.SHAPE })
    expect(not('{"format":"itakai.class","formatVersion":"1.0"}')).toMatchObject({ reason: MCG_NOT_REASONS.SHAPE })
    expect(not('{"classId":"x"}')).toMatchObject({ reason: MCG_NOT_REASONS.SHAPE })
  })

  it('la copia rota se reconoce como rota, con su motivo', () => {
    expect(detectMyClassGame(BROKEN)).toEqual({
      verdict: 'broken',
      reason: MCG_BROKEN_REASONS.CLASS_ID_MISMATCH,
      list: 'classes',
    })
  })

  it('cada regla de §2.8, rota por separado', () => {
    const broken = (change: (root: Json) => void) => {
      const root = JSON.parse(AS_REAL)
      change(root)
      const result = detectMyClassGame(JSON.stringify(root))
      expect(result.verdict).toBe('broken')
      return result
    }
    expect(broken(r => (r.classId = 42))).toMatchObject({ reason: MCG_BROKEN_REASONS.CLASS_ID })
    expect(broken(r => delete r.chalMissions)).toMatchObject({ reason: MCG_BROKEN_REASONS.LIST_MISSING, list: 'chalMissions' })
    expect(broken(r => delete r.classes)).toMatchObject({ reason: MCG_BROKEN_REASONS.LIST_MISSING, list: 'classes' })
    expect(broken(r => (r.store = { a: 1 }))).toMatchObject({ reason: MCG_BROKEN_REASONS.LIST_NOT_ARRAY, list: 'store' })
    expect(broken(r => r.classes.push({ ...r.classes[0] }))).toMatchObject({ reason: MCG_BROKEN_REASONS.CLASSES_COUNT })
    expect(broken(r => (r.classes = []))).toMatchObject({ reason: MCG_BROKEN_REASONS.CLASSES_COUNT })
    expect(broken(r => r.cards.push('carta'))).toMatchObject({ reason: MCG_BROKEN_REASONS.DOCUMENT_INVALID, list: 'cards' })
    // 16 caracteres; un 0 (fuera del alfabeto); un id de MongoDB.
    expect(broken(r => (r.levels[0]._id = r.levels[0]._id.slice(1)))).toMatchObject({ reason: MCG_BROKEN_REASONS.ID_FORMAT, list: 'levels' })
    expect(broken(r => (r.store[0]._id = `0${r.store[0]._id.slice(1)}`))).toMatchObject({ reason: MCG_BROKEN_REASONS.ID_FORMAT })
    expect(broken(r => (r.diary[0]._id = '5f8d0d55b54764421b7156c9'))).toMatchObject({ reason: MCG_BROKEN_REASONS.ID_FORMAT, list: 'diary' })
    expect(broken(r => r.challenges.push({ ...r.challenges[0] }))).toMatchObject({ reason: MCG_BROKEN_REASONS.ID_DUPLICATE, list: 'challenges' })
    expect(broken(r => (r.chatClass[0].classId = meteorId()))).toMatchObject({ reason: MCG_BROKEN_REASONS.FOREIGN_CLASS, list: 'chatClass' })
    expect(broken(r => delete r.villains[0].classId)).toMatchObject({ reason: MCG_BROKEN_REASONS.FOREIGN_CLASS, list: 'villains' })
  })

  it('una lista que falta cuenta como vacía y una clave de más se ignora: las dos salen en el resumen', () => {
    const root = JSON.parse(AS_REAL)
    delete root.quotes
    delete root.cards
    root.stickersAlbum2027 = [{ any: 'thing' }]
    const result = detectMyClassGame(JSON.stringify(root))
    expect(result).toMatchObject({ verdict: 'myclassgame', missingLists: ['cards', 'quotes'], unknownKeys: ['stickersAlbum2027'] })

    const converted = read(root)
    expect(converted.snapshot.shopItems.filter(s => s.kind === 'power')).toEqual([])
    expect(converted.report).toEqual(
      expect.arrayContaining([
        { code: REVIEW_CODES.MCG_LIST_MISSING, entity: null, ref: null, detail: { list: 'cards', profile: '2026-11' } },
        { code: REVIEW_CODES.MCG_LIST_MISSING, entity: null, ref: null, detail: { list: 'quotes', profile: '2026-11' } },
        { code: REVIEW_CODES.MCG_UNKNOWN_KEY, entity: null, ref: null, detail: { key: 'stickersAlbum2027', profile: '2026-11' } },
      ])
    )
  })

  it('los topes de tamaño van antes de mirar nada', () => {
    expect(detectMyClassGame('x'.repeat(MCG_LIMITS.bytes + 1))).toEqual({
      verdict: 'not_myclassgame',
      reason: MCG_NOT_REASONS.TOO_LARGE,
    })
    expect(detectMyClassGame(new Uint8Array(MCG_LIMITS.bytes + 1)).verdict).toBe('not_myclassgame')
    // Documentos de más en una lista, aunque todo lo demás esté roto (ids que no son de Meteor).
    const root = JSON.parse(AS_REAL)
    root.challengesXP = Array.from({ length: MCG_LIMITS.documentsPerList + 1 }, () => ({ _id: 'x' }))
    expect(detectMyClassGame(JSON.stringify(root))).toMatchObject({ reason: MCG_NOT_REASONS.TOO_LARGE })
    // Y de más en toda la copia, repartidos.
    const spread = JSON.parse(AS_REAL)
    for (const key of ['diary', 'notebook', 'notebookWork', 'chatTeachers', 'quotes']) {
      spread[key] = Array.from({ length: MCG_LIMITS.documents / 5 }, () => 0)
    }
    spread.quizzes = [0]
    expect(detectMyClassGame(JSON.stringify(spread))).toMatchObject({ reason: MCG_NOT_REASONS.TOO_LARGE })
  })

  it('readMyClassGame rechaza con su código lo que no es o está roto', () => {
    expect(rejection(() => read(STUDENTS_CSV))).toEqual({
      code: REJECT_CODES.MCG_NOT_RECOGNIZED,
      entity: null,
      detail: { reason: MCG_NOT_REASONS.STUDENTS_CSV },
    })
    expect(rejection(() => read(BROKEN))).toEqual({
      code: REJECT_CODES.MCG_BROKEN,
      entity: 'classes',
      detail: { reason: MCG_BROKEN_REASONS.CLASS_ID_MISMATCH, list: 'classes' },
    })
  })
})

// ==================== Leer ====================

describe('leer una copia: solo el diseño', () => {
  it('los números en texto se leen como número', () => {
    expect(asNumber('200')).toBe(200)
    expect(asNumber('1.2')).toBe(1.2)
    expect(asNumber('1,2')).toBe(1.2)
    expect(asNumber(' 12.00 ')).toBe(12)
    expect(asNumber('-2')).toBe(-2)
    expect(asNumber(7)).toBe(7)
    for (const bad of ['', 'doce', '1e9', '0x10', null, undefined, NaN, Infinity, true, {}, []]) {
      expect(asNumber(bad)).toBeNull()
    }
    const design = parseMyClassGame(detected(AS_REAL))
    expect(design.class.levelXP).toBe(200)
    expect(design.class.levelXPRatio).toBe(1.2)
    expect(design.levels.map(l => l.level)).toEqual([0, 1, 2, 3])
    const other = parseMyClassGame(detected(NOT_IN_REAL))
    expect(other.class.XPsRel).toBe(2)
    expect(other.store[0]!.price).toBe(30)
    expect(other.cards.map(c => c.cardEnergy)).toEqual([3, 5])
  })

  it('los textos sucios se limpian: espacios, saltos, tabuladores y caracteres de control', () => {
    expect(cleanLine('  Faro\t3ºB  ')).toBe('Faro 3ºB')
    expect(cleanLine('a\u0000b\r\nc')).toBe('ab c')
    expect(cleanBlock(' Una\r\ndos\u0007\ttres  ')).toBe('Una\ndos\ttres')
    expect(cleanLine(12)).toBe('12')
    expect(cleanLine({ a: 1 })).toBe('')
    const design = parseMyClassGame(detected(AS_REAL))
    expect(design.class.className).toBe('Faro 3ºB')
    expect(design.behaviours[0]!.behaviourDescription).toBe('Echa una mano sin que se lo pidan')
    expect(design.tasks[0]!.descTask).toBe('Lee las páginas 1 a 3\ny apunta tres palabras nuevas.')
    expect(design.tasks[2]!.chalMissionDesc).toBe('Junta los trozos')
  })

  it('cada documento se queda con sus campos de diseño, y un campo con otro tipo no rompe nada', () => {
    const root = JSON.parse(AS_REAL)
    root.challenges[0].chalName = 5
    root.chalMissions[0].chalMissionXP = 'mucha'
    root.chalMissions[1].visible = 'false'
    const design = parseMyClassGame(detected(JSON.stringify(root)))
    expect(Object.keys(design.challenges[0]!).sort()).toEqual(
      ['_id', 'chalName', 'chalDesc', 'order', 'missionVisible', 'IoG', 'type', 'missionImg'].sort()
    )
    expect(design.challenges[0]!.chalName).toBe('5')
    expect(design.tasks[0]!.chalMissionXP).toBeNull()
    expect(design.tasks[1]!.visible).toBe(false)
  })

  it('nada del alumnado sale del lector: solo cuántos había', () => {
    const root = JSON.parse(AS_REAL)
    const design = parseMyClassGame(detected(AS_REAL))
    const out = JSON.stringify(design)

    // Los ids de lo que sí es diseño pueden salir (los usan otras listas para apuntar a ellos).
    const designIds = new Set<string>([root.classId])
    for (const key of ['classes', 'levels', 'challenges', 'chalMissions', 'store', 'cards', 'behaviours']) {
      for (const doc of root[key]) designIds.add(doc._id)
    }
    const personal = ['students', 'challengesXP', 'diary', 'chatClass', 'chatStudentTeacher', 'notifications', 'behavioursLog', 'groups', 'images', 'badges', 'villains', 'randomEvents', 'convictions']
    const strings = (value: unknown, into: Set<string> = new Set()): Set<string> => {
      if (typeof value === 'string') into.add(value)
      else if (Array.isArray(value)) value.forEach(v => strings(v, into))
      else if (value && typeof value === 'object') Object.values(value).forEach(v => strings(v, into))
      return into
    }
    const outStrings = strings(design)
    // Los textos de 4 caracteres o más (los cortos, como un nivel «1», están en cualquier parte).
    const leaks = [...strings(personal.map(key => root[key]))].filter(
      value => value.length >= 4 && !designIds.has(value) && [...outStrings].some(o => o.includes(value))
    )
    expect(leaks).toEqual([])
    for (const name of ['Ana Inventada', 'Gaviota', 'He terminado el mapa', 'Leí la bitácora', 'res.cloudinary.com']) {
      expect(out).not.toContain(name)
    }

    // Lo que sale: el diseño, y de lo demás, cuántos.
    expect(Object.keys(design).sort()).toEqual(
      ['profile', 'class', 'levels', 'challenges', 'tasks', 'store', 'cards', 'behaviours', 'counts', 'missingLists', 'unknownKeys'].sort()
    )
    expect(design.counts).toEqual({
      students: 3,
      images: 5,
      badges: 2,
      groups: 1,
      chromes: 0,
      behavioursLog: 0,
      questions: 0,
      quizzes: 0,
      randomEvents: 2,
      convictions: 1,
      quotes: 0,
      challengesXP: 6,
      diary: 1,
      notebook: 0,
      notebookWork: 0,
      chatClass: 1,
      chatStudentTeacher: 2,
      chatTeachers: 0,
      notifications: 1,
      villains: 1,
    })
    // De la clase, nada de la cuenta de MyClassGame ni de las imágenes, salvo si había portada.
    expect(Object.keys(design.class)).not.toEqual(expect.arrayContaining(['teacherId']))
    expect(out).not.toContain(root.classes[0].teacherId)
  })

  it('tampoco sale en el resultado de convertir ni en su informe', () => {
    const result = read(AS_REAL)
    const out = JSON.stringify(result)
    for (const name of ['Ana Inventada', 'Bruno Ficticio', 'Gaviota', 'He terminado el mapa', '¿Mañana hay reto?', 'Leí la bitácora', 'cloudinary', 'Los albatros', 'El Kraken']) {
      expect(out).not.toContain(name)
    }
  })
})

// ==================== Reglas, con los números de la copia real ====================

describe('reglas de la decisión 14, con los números de la copia real', () => {
  it('niveles: la curva de 200 XP y ×1,2 como niveles a medida, hasta el 50', () => {
    const result = read(
      copy({ levels: ['0', '1', '2', '3', '4', '5', '6'].map((level, i) => ({ level, levelDescription: `Nivel ${i}` })) })
    )
    const config = levels(result)
    expect(config.mode).toBe('custom')
    expect(config.cap).toBe(50)
    expect(config.levelXp).toHaveLength(49)
    // round(200 · 1,2^i): para pasar del 1 al 2, 200; del 2 al 3, 240…
    expect(config.levelXp!.slice(0, 7)).toEqual([200, 240, 288, 346, 415, 498, 597])
    expect(config.levelXp![48]).toBe(Math.round(200 * 1.2 ** 48))
    // Un título por nivel; el nivel 0 de MyClassGame es el 1 de Itakai, y el último llega al máximo.
    expect(config.tiers.map(t => [t.fromLevel, t.toLevel, t.title])).toEqual([
      [1, 1, 'Nivel 0'],
      [2, 2, 'Nivel 1'],
      [3, 3, 'Nivel 2'],
      [4, 4, 'Nivel 3'],
      [5, 5, 'Nivel 4'],
      [6, 6, 'Nivel 5'],
      [7, 50, 'Nivel 6'],
    ])
    expect(config.tiers.every(t => /^#[0-9A-F]{6}$/i.test(t.color))).toBe(true)
    expect(item(result.report, REVIEW_CODES.MCG_LEVELS_CURVE)).toEqual({
      code: REVIEW_CODES.MCG_LEVELS_CURVE,
      entity: 'class',
      ref: null,
      detail: { baseXp: 200, ratio: 1.2, cap: 50, tiers: 7 },
    })
    expect(result.counts.levels).toBe(7)
  })

  it('niveles: huecos, repetidos, de más y títulos largos', () => {
    const result = read(
      copy({
        class: { xpChangeLevel: false },
        levels: [
          { level: '3', levelDescription: 'Tres' },
          { level: 0, levelDescription: 'Cero' },
          { level: '3', levelDescription: 'Otra vez tres' },
          { level: '50', levelDescription: 'Pasa del máximo' },
          { level: '1.5', levelDescription: 'Ilegible' },
          { level: '7', levelDescription: 'x'.repeat(45) },
        ],
      })
    )
    expect(levels(result).tiers.map(t => [t.fromLevel, t.toLevel, t.title])).toEqual([
      [1, 3, 'Cero'],
      [4, 7, 'Tres'],
      [8, 50, 'x'.repeat(40)],
    ])
    expect(result.report).toEqual(
      expect.arrayContaining([
        { code: REVIEW_CODES.MCG_LEVELS_DROPPED, entity: 'class', ref: null, detail: { count: 3, cap: 50 } },
        { code: REVIEW_CODES.MCG_LEVELS_MANUAL, entity: 'class', ref: null, detail: null },
        { code: REVIEW_CODES.TEXT_CLIPPED, entity: 'class', ref: null, detail: { field: 'levelConfig.tiers.title', max: 40 } },
      ])
    )
  })

  it('niveles: sin curva legible, los de serie de Itakai, con los títulos de MyClassGame', () => {
    const result = read(copy({ class: { levelXP: 'mucho', levelXPRatio: '1.2' }, levels: [{ level: '0', levelDescription: 'Uno' }] }))
    expect(levels(result)).toMatchObject({ mode: 'curve', baseXp: 50, exponent: 1.3, cap: 50, tiers: [{ fromLevel: 1, toLevel: 50, title: 'Uno' }] })
    expect(codes(result.report)).toContain(REVIEW_CODES.MCG_LEVELS_DEFAULT)
    expect(codes(result.report)).not.toContain(REVIEW_CODES.MCG_LEVELS_CURVE)
  })

  it('vida: lo que resta, escalado a 100 con iniHP 12: −1 → −8 y −2 → −17', () => {
    const result = read(
      copy({
        behaviours: [
          { behaviourName: 'Interrumpe', behaviourDescription: '', positive: false, behaviourType: '', points: 1 },
          { behaviourName: 'Sin material', behaviourDescription: '', positive: false, behaviourType: '', points: 2 },
          // Con signo o en texto, igual.
          { behaviourName: 'Grita', behaviourDescription: '', positive: false, behaviourType: '', points: '-12' },
        ],
      })
    )
    expect(result.snapshot.behaviors.map(b => [b.kind, b.lifeDelta, b.xpDelta, b.coinDelta])).toEqual([
      ['negative', 8, 0, 0],
      ['negative', 17, 0, 0],
      ['negative', 100, 0, 0],
    ])
    const scaled = result.report.filter(i => i.code === REVIEW_CODES.MCG_HP_SCALED).map(i => i.detail)
    expect(scaled).toEqual([
      { points: 1, iniHP: 12, lives: 8 },
      { points: 2, iniHP: 12, lives: 17 },
      { points: 12, iniHP: 12, lives: 100 },
    ])
    expect(settings(result)).toMatchObject({ behaviors: true, lives: true })
  })

  it('vida: sin iniHP legible, sin escalar y con aviso', () => {
    const result = read(
      copy({
        class: { iniHP: 0 },
        behaviours: [{ behaviourName: 'Interrumpe', behaviourDescription: '', positive: false, behaviourType: '', points: 3 }],
      })
    )
    expect(result.snapshot.behaviors[0]).toMatchObject({ kind: 'negative', lifeDelta: 3 })
    expect(item(result.report, REVIEW_CODES.MCG_HP_SCALE_INVALID)?.detail).toEqual({ behaviors: 1 })
  })

  it('XP de las tareas tal cual, de 10 a 300; las que no están en el formulario, con aviso', () => {
    const result = read(withTasks([10, 20, 30, 50, 100, 200, 300]))
    const enigmas = result.snapshot.missions[0]!.enigmas
    expect(enigmas.map(e => e.xpReward)).toEqual([10, 20, 30, 50, 100, 200, 300])
    expect(item(result.report, REVIEW_CODES.MCG_XP_OFF_SCALE)?.detail).toEqual({ enigmas: 5 })
  })

  it('monedas: con CoinXP 1:1, las mismas que la XP en cada recompensa', () => {
    const result = read(
      withTasks([10, 50, 300], {
        behaviours: [
          { behaviourName: 'Ayuda', behaviourDescription: '', positive: true, behaviourType: '', points: 10 },
          { behaviourName: 'Falta', behaviourDescription: '', positive: false, behaviourType: '', points: 1 },
        ],
      })
    )
    expect(result.snapshot.missions[0]!.enigmas.map(e => e.coinReward)).toEqual([10, 50, 300])
    expect(result.snapshot.behaviors.map(b => [b.xpDelta, b.coinDelta])).toEqual([
      [10, 10],
      [0, 0],
    ])
    expect(item(result.report, REVIEW_CODES.MCG_COINS_FROM_XP)?.detail).toEqual({ coins: 1, xp: 1, enigmas: 3, behaviors: 1 })
    // La tienda y las monedas van juntas: encendidas aunque no haya artículos.
    expect(settings(result)).toMatchObject({ shop: true, coins: true, mana: false })
  })

  it('monedas: con otra relación, redondeadas; sin CoinXP, ninguna; y con la relación ilegible, ninguna y con aviso', () => {
    const half = read(withTasks([10, 25, 75], { class: { CoinsRel: '1', XPsRel: '2' } }))
    expect(half.snapshot.missions[0]!.enigmas.map(e => e.coinReward)).toEqual([5, 13, 38])
    expect(item(half.report, REVIEW_CODES.MCG_COINS_FROM_XP)?.detail).toMatchObject({ coins: 1, xp: 2, enigmas: 3 })

    const off = read(withTasks([10, 25], { class: { CoinXP: false } }))
    expect(off.snapshot.missions[0]!.enigmas.map(e => e.coinReward)).toEqual([0, 0])
    expect(codes(off.report)).not.toContain(REVIEW_CODES.MCG_COINS_FROM_XP)
    expect(settings(off)).toMatchObject({ shop: false, coins: false })

    const broken = read(withTasks([10], { class: { XPsRel: 0 } }))
    expect(broken.snapshot.missions[0]!.enigmas[0]!.coinReward).toBe(0)
    expect(codes(broken.report)).toContain(REVIEW_CODES.MCG_COINS_RATIO_INVALID)
  })

  it('ITAKAI da +50 XP al completar cada misión y MyClassGame no: con 7 misiones, hasta 350', () => {
    const result = read(
      copy({
        challenges: Array.from({ length: 7 }, (_, i) => ({ chalName: `Reto ${i + 1}`, order: i + 1, missionVisible: true, IoG: 'Individual' })),
      })
    )
    expect(item(result.report, REVIEW_CODES.MCG_COMPLETION_BONUS)).toEqual({
      code: REVIEW_CODES.MCG_COMPLETION_BONUS,
      entity: 'missions',
      ref: null,
      detail: { xp: 50, missions: 7, total: 350 },
    })
  })

  it('historia: el título va una vez aunque la descripción lo repita en HTML, como en la copia real', () => {
    const name = 'En busca del cofre perdido'
    const html = `<h1 style="text-align: center;"><span style="color: #e03e2d;"><strong>&nbsp;En busca del cofre&nbsp;perdido</strong></span></h1><div>&nbsp;</div>`
    expect(read(copy({ class: { adventureName: name, adventureDesc: html } })).snapshot.class.narrative).toBe(html)
    // Si la descripción empieza por otra cosa, el título va delante.
    const other = '<p>Un mapa viejo señala una isla.</p>'
    expect(read(copy({ class: { adventureName: name, adventureDesc: other } })).snapshot.class.narrative).toBe(`# ${name}\n\n${other}`)
    expect(read(copy({ class: { adventureName: name } })).snapshot.class.narrative).toBe(`# ${name}`)
  })

  it('el alumnado no se trae: el resumen dice cuántas personas había', () => {
    const result = read(copy({ students: 45 }))
    expect(item(result.report, REVIEW_CODES.MCG_STUDENTS_NOT_IMPORTED)?.detail).toEqual({ count: 45 })
    expect(JSON.stringify(result)).not.toContain('Persona 1')
  })

  it('retos en su orden (también con el orden en texto) y tareas en el suyo', () => {
    const [a, b, c] = [meteorId(), meteorId(), meteorId()]
    const result = read(
      copy({
        challenges: [
          { _id: a, chalName: 'Tercero', order: '3', missionVisible: true },
          { _id: b, chalName: 'Primero', order: 1, missionVisible: true },
          { _id: c, chalName: 'Sin orden', missionVisible: true },
          { chalName: 'Segundo', order: '2', missionVisible: true },
        ],
        chalMissions: [
          { missionId: b, chalMissionDesc: 'B2', chalMissionXP: 20, order: 2, visible: true },
          { missionId: b, chalMissionDesc: 'B1', chalMissionXP: 20, order: '1', visible: true },
        ],
      })
    )
    expect(result.snapshot.missions.map(m => [m.title, m.orderIndex, m.id])).toEqual([
      ['Primero', 0, b],
      ['Segundo', 1, expect.any(String)],
      ['Tercero', 2, a],
      ['Sin orden', 3, c],
    ])
    expect(result.snapshot.missions[0]!.enigmas.map(e => [e.title, e.orderIndex])).toEqual([
      ['B1', 0],
      ['B2', 1],
    ])
  })
})

// ==================== Convertir los ficheros inventados ====================

describe('convertir las copias inventadas', () => {
  it('«como el real»: historia, niveles, misiones, enigmas, tienda, poderes y comportamientos', () => {
    const result = read(AS_REAL)
    const root = JSON.parse(AS_REAL)
    expect(result.source).toBe('myclassgame')
    expect(result.profile).toBe('2026-11')
    expect(result.counts).toEqual({ missions: 3, enigmas: 7, rewards: 1, powers: 2, behaviors: 4, levels: 4 })

    const s = result.snapshot
    expect(s.class).toMatchObject({
      name: 'Faro 3ºB',
      narrative:
        '# La expedición del faro perdido\n\nUna tormenta ha apagado el faro de la isla.\nCada reto superado devuelve un poco de luz a la costa.',
      backgroundImage: null,
      subject: null,
      rankingConfig: null,
      scheduleConfig: null,
    })
    expect(settings(result)).toEqual({
      shop: true,
      coins: true,
      mana: false,
      rankings: true,
      xp: true,
      behaviors: true,
      lives: true,
      visualEffects: true,
      sounds: true,
      missionMap: false,
    })
    expect(levels(result).tiers.map(t => [t.fromLevel, t.toLevel, t.title])).toEqual([
      [1, 1, 'Grumete'],
      [2, 2, 'Marinera'],
      [3, 3, 'Contramaestre'],
      [4, 50, 'Capitana del faro'],
    ])
    expect(s.guide).toBeNull()
    expect(s.files).toEqual([])
    expect(s.prerequisites).toEqual([])

    // Misiones con el id de MyClassGame, activas, comunes y sin fecha.
    expect(s.missions.map(m => [m.id, m.title, m.description, m.status, m.rarity, m.deadline, m.orderIndex])).toEqual([
      [root.challenges[0]._id, 'Encender la mecha', 'Primeros pasos en la isla.', 'activa', 'comun', null, 0],
      [root.challenges[1]._id, 'El mapa roto', null, 'activa', 'comun', null, 1],
      [root.challenges[2]._id, 'La luz vuelve', null, 'activa', 'comun', null, 2],
    ])
    expect(s.missions.map(m => m.enigmas.map(e => [e.title, e.xpReward, e.coinReward, e.orderIndex]))).toEqual([
      [
        ['Lee el cuaderno de bitácora', 10, 10, 0],
        ['Dibuja la isla', 20, 20, 1],
      ],
      [
        ['Junta los trozos', 50, 50, 0],
        ['Calcula la ruta', 100, 100, 1],
        ['Explica la ruta', 30, 30, 2],
      ],
      [
        ['Bitácora final', 200, 200, 0],
        ['Prueba final', 300, 300, 1],
      ],
    ])
    expect(s.missions[0]!.enigmas[0]).toMatchObject({
      description: 'Lee las páginas 1 a 3\ny apunta tres palabras nuevas.',
      objectives: [],
      isOptional: false,
      manaReward: 0,
    })
    expect(s.shopItems).toEqual([
      { name: 'Elegir sitio un día', description: 'Te sientas donde quieras durante una sesión.', price: 100, active: true, kind: 'reward', manaCost: 0, usage: 'single', lifeRestore: 0 },
      { name: 'Catalejo', description: 'Ves la primera pista de cualquier reto.', price: 100, active: true, kind: 'power', manaCost: 0, usage: 'single', lifeRestore: 0 },
      { name: 'Bengala', description: 'Pides ayuda a la profesora una vez sin perder vida.', price: 0, active: true, kind: 'power', manaCost: 0, usage: 'single', lifeRestore: 0 },
    ])
    expect(s.behaviors).toEqual([
      { kind: 'positive', name: 'Ayuda a otro', description: 'Actitud: Echa una mano sin que se lo pidan', xpDelta: 10, coinDelta: 10, manaDelta: 0, lifeDelta: 0 },
      { kind: 'negative', name: 'Sin material', description: 'Trabajo: Llega sin el cuaderno ni el libro', xpDelta: 0, coinDelta: 0, manaDelta: 0, lifeDelta: 17 },
      { kind: 'positive', name: 'Gran trabajo', description: 'Actitud: Entrega algo que sorprende a todo el grupo', xpDelta: 50, coinDelta: 50, manaDelta: 0, lifeDelta: 0 },
      { kind: 'negative', name: 'Interrumpe', description: 'Actitud: Corta a quien está hablando', xpDelta: 0, coinDelta: 0, manaDelta: 0, lifeDelta: 8 },
    ])

    // El informe: lo que no llega, las reglas y lo de cada fila, por ese orden.
    expect(codes(result.report)).toEqual([
      REVIEW_CODES.MCG_STUDENTS_NOT_IMPORTED,
      REVIEW_CODES.MCG_IMAGES_NOT_IMPORTED,
      REVIEW_CODES.MCG_BADGES_NOT_IMPORTED,
      REVIEW_CODES.MCG_TEAMS_NOT_IMPORTED,
      REVIEW_CODES.MCG_EVENTS_NOT_IMPORTED,
      REVIEW_CODES.MCG_VILLAIN_NOT_IMPORTED,
      REVIEW_CODES.MCG_CONVICTIONS_NOT_IMPORTED,
      REVIEW_CODES.MCG_STICKERS_NOT_IMPORTED,
      REVIEW_CODES.MCG_GRADES_NOT_IMPORTED,
      REVIEW_CODES.MCG_PERSONAL_DATA_NOT_IMPORTED,
      REVIEW_CODES.MCG_LEVELS_CURVE,
      REVIEW_CODES.MCG_COMPLETION_BONUS,
      REVIEW_CODES.MCG_COINS_FROM_XP,
      REVIEW_CODES.MCG_XP_OFF_SCALE,
      REVIEW_CODES.MCG_MIN_LEVEL_DROPPED,
      REVIEW_CODES.MCG_BEHAVIOR_CATEGORY,
      REVIEW_CODES.MCG_HP_SCALED,
      REVIEW_CODES.MCG_HP_SCALED,
    ])
    expect(result.report.slice(0, 10).map(i => i.detail)).toEqual([
      { count: 3 },
      { count: 5, cover: true, missions: 0 },
      { count: 2 },
      { count: 1 },
      { count: 2 },
      { count: 1 },
      { count: 1 },
      { count: 0, types: 4 },
      { count: 6 },
      { diary: 1, notebook: 0, chats: 3, notifications: 1 },
    ])
    expect(item(result.report, REVIEW_CODES.MCG_XP_OFF_SCALE)?.detail).toEqual({ enigmas: 5 })
    expect(item(result.report, REVIEW_CODES.MCG_MIN_LEVEL_DROPPED)?.detail).toEqual({ items: 3 })
    expect(result.report.filter(i => i.code === REVIEW_CODES.MCG_HP_SCALED)).toEqual([
      { code: REVIEW_CODES.MCG_HP_SCALED, entity: 'behaviors', ref: root.behaviours[1]._id, detail: { points: 2, iniHP: 12, lives: 17 } },
      { code: REVIEW_CODES.MCG_HP_SCALED, entity: 'behaviors', ref: root.behaviours[3]._id, detail: { points: 1, iniHP: 12, lives: 8 } },
    ])
  })

  it('«lo que no trae el real»: grupales, ocultas, rúbricas, imágenes de misión, energía, nombres propios y archivada', () => {
    const result = read(NOT_IN_REAL)
    const root = JSON.parse(NOT_IN_REAL)
    const s = result.snapshot
    const [group, secret, fair] = root.challenges
    const [sketch, hidden] = root.chalMissions

    expect(s.class.name).toBe('Taller de inventos')
    expect(s.class.narrative).toBe('# La fábrica de ideas\n\nCada invento abre una puerta nueva.\n\nhttps://tinyurl.example/inventos')
    // La grupal llega individual (con aviso); la que no veía el alumnado, bloqueada.
    expect(s.missions.map(m => [m.id, m.status])).toEqual([
      [group._id, 'activa'],
      [secret._id, 'bloqueada'],
      [fair._id, 'activa'],
    ])
    // La rúbrica, como objetivos; la XP en texto, como número; monedas a 1 por cada 2 de XP.
    expect(s.missions[0]!.enigmas[0]).toMatchObject({ title: 'Boceto en equipo', objectives: ['El boceto tiene todas las piezas', 'Cada pieza tiene nombre', 'Se explica para qué sirve'], xpReward: 40, coinReward: 20 })
    expect(s.missions[1]!.enigmas[0]).toMatchObject({ title: 'Pieza escondida', xpReward: 60, coinReward: 30 })
    expect(s.missions[2]!.enigmas.map(e => [e.title, e.xpReward, e.coinReward])).toEqual([
      ['Monta el puesto', 20, 10],
      ['Presenta el invento', 75, 38],
    ])
    // Las cartas con energía: poderes con su maná, y el maná encendido.
    expect(s.shopItems.map(i => [i.kind, i.name, i.price, i.manaCost])).toEqual([
      ['reward', 'Herramienta extra', 30, 0],
      ['power', 'Turbo', 50, 3],
      ['power', 'Escudo', 80, 5],
    ])
    expect(settings(result)).toMatchObject({ shop: true, coins: true, mana: true, behaviors: true, lives: true, missionMap: false })
    // Vida inicial 10: 4 puntos son 40 vidas de 100. Monedas de lo positivo: round(7 / 2).
    expect(s.behaviors).toEqual([
      { kind: 'positive', name: 'Idea brillante', description: '', xpDelta: 7, coinDelta: 4, manaDelta: 0, lifeDelta: 0 },
      { kind: 'negative', name: 'Rompe una pieza', description: 'Cuidado: Sin querer', xpDelta: 0, coinDelta: 0, manaDelta: 0, lifeDelta: 40 },
    ])
    // Niveles a medida aunque el nivel se pusiera a mano en MyClassGame: 150 y ×1,5, con tope en la columna.
    const config = levels(result)
    expect(config.levelXp!.slice(0, 4)).toEqual([150, 225, 338, 506])
    expect(Math.max(...config.levelXp!)).toBe(2_147_483_647)
    expect(config.tiers.map(t => [t.fromLevel, t.toLevel, t.title])).toEqual([
      [1, 1, 'Aprendiz'],
      [2, 2, 'Ayudante de taller'],
      [3, 50, 'Inventora con un título larguísimo que n'],
    ])

    const r = result.report
    expect(r).toEqual(
      expect.arrayContaining([
        { code: REVIEW_CODES.MCG_STUDENTS_NOT_IMPORTED, entity: null, ref: null, detail: { count: 1 } },
        { code: REVIEW_CODES.MCG_IMAGES_NOT_IMPORTED, entity: null, ref: null, detail: { count: 0, cover: false, missions: 1 } },
        { code: REVIEW_CODES.MCG_BEHAVIOR_LOG_NOT_IMPORTED, entity: null, ref: null, detail: { count: 2 } },
        { code: REVIEW_CODES.MCG_CUSTOM_WORDS_NOT_IMPORTED, entity: 'class', ref: null, detail: { coins: true, xp: true, hp: false } },
        { code: REVIEW_CODES.MCG_CLASS_WAS_ARCHIVED, entity: 'class', ref: null, detail: null },
        { code: REVIEW_CODES.MCG_TASKS_ORPHANED, entity: 'enigmas', ref: null, detail: { count: 1 } },
        { code: REVIEW_CODES.MCG_LEVELS_DROPPED, entity: 'class', ref: null, detail: { count: 3, cap: 50 } },
        { code: REVIEW_CODES.MCG_LEVELS_MANUAL, entity: 'class', ref: null, detail: null },
        { code: REVIEW_CODES.TEXT_CLIPPED, entity: 'class', ref: null, detail: { field: 'levelConfig.tiers.title', max: 40 } },
        { code: REVIEW_CODES.MCG_LEVELS_CURVE, entity: 'class', ref: null, detail: { baseXp: 150, ratio: 1.5, cap: 50, tiers: 3 } },
        { code: REVIEW_CODES.MCG_COMPLETION_BONUS, entity: 'missions', ref: null, detail: { xp: 50, missions: 3, total: 150 } },
        { code: REVIEW_CODES.MCG_COINS_FROM_XP, entity: 'class', ref: null, detail: { coins: 1, xp: 2, enigmas: 4, behaviors: 1 } },
        { code: REVIEW_CODES.MCG_XP_OFF_SCALE, entity: 'enigmas', ref: null, detail: { enigmas: 1 } },
        { code: REVIEW_CODES.MCG_RUBRIC_AS_OBJECTIVES, entity: 'enigmas', ref: null, detail: { enigmas: 1 } },
        { code: REVIEW_CODES.MCG_MISSIONS_LOCKED, entity: 'missions', ref: null, detail: { missions: 1 } },
        { code: REVIEW_CODES.MCG_ENERGY_AS_MANA, entity: 'shop', ref: null, detail: { powers: 2 } },
        { code: REVIEW_CODES.MCG_MIN_LEVEL_DROPPED, entity: 'shop', ref: null, detail: { items: 1 } },
        { code: REVIEW_CODES.MCG_BEHAVIOR_CATEGORY, entity: 'behaviors', ref: null, detail: { behaviors: 1 } },
        { code: REVIEW_CODES.MCG_TASK_HIDDEN, entity: 'enigmas', ref: hidden._id, detail: { missionId: secret._id } },
        { code: REVIEW_CODES.MCG_HP_SCALED, entity: 'behaviors', ref: root.behaviours[1]._id, detail: { points: 4, iniHP: 10, lives: 40 } },
        // La grupal, con el aviso de siempre de las misiones por equipos (lo pone el lector del formato).
        { code: REVIEW_CODES.TEAM_MISSION, entity: 'missions', ref: group._id, detail: null },
      ])
    )
    expect(r.at(-1)).toEqual({ code: REVIEW_CODES.TEAM_MISSION, entity: 'missions', ref: group._id, detail: null })
    expect(sketch).toBeDefined()
  })
})

// ==================== Topes ====================

describe('topes', () => {
  it('los textos que se pasan se recortan con el lector del formato, y el aviso lleva el id de MyClassGame', () => {
    const challengeId = meteorId()
    const taskId = meteorId()
    const itemId = meteorId()
    const behaviourId = meteorId()
    const result = read(
      copy({
        challenges: [{ _id: challengeId, chalName: 'R'.repeat(250), chalDesc: 'd'.repeat(60_000), order: 1, missionVisible: true }],
        chalMissions: [
          {
            _id: taskId,
            missionId: challengeId,
            chalMissionDesc: 'T'.repeat(201),
            chalMissionXP: 20,
            order: 1,
            visible: true,
            r1: 'o'.repeat(600),
          },
        ],
        store: [{ _id: itemId, itemName: 'N'.repeat(80), itemDescription: 'D'.repeat(300), price: 5, itemLevel: 0 }],
        behaviours: [{ _id: behaviourId, behaviourName: 'B', behaviourDescription: 'x'.repeat(250), behaviourType: 'Cat', positive: true, points: 1 }],
      })
    )
    const s = result.snapshot
    expect(s.missions[0]!.title).toHaveLength(200)
    expect(s.missions[0]!.description).toHaveLength(50_000)
    expect(s.missions[0]!.enigmas[0]!.title).toHaveLength(200)
    expect(s.missions[0]!.enigmas[0]!.objectives[0]).toHaveLength(500)
    expect(s.shopItems[0]!.name).toHaveLength(60)
    expect(s.shopItems[0]!.description).toHaveLength(200)
    expect(s.behaviors[0]!.description).toHaveLength(200)
    expect(s.behaviors[0]!.description.startsWith('Cat: x')).toBe(true)
    expect(result.report.filter(i => i.code === REVIEW_CODES.TEXT_CLIPPED)).toEqual([
      { code: REVIEW_CODES.TEXT_CLIPPED, entity: 'missions', ref: challengeId, detail: { field: 'title', max: 200 } },
      { code: REVIEW_CODES.TEXT_CLIPPED, entity: 'missions', ref: challengeId, detail: { field: 'description', max: 50_000 } },
      { code: REVIEW_CODES.TEXT_CLIPPED, entity: 'enigmas', ref: taskId, detail: { field: 'title', max: 200 } },
      { code: REVIEW_CODES.TEXT_CLIPPED, entity: 'enigmas', ref: taskId, detail: { field: 'objective', max: 500 } },
      { code: REVIEW_CODES.TEXT_CLIPPED, entity: 'shop', ref: itemId, detail: { field: 'name', max: 60 } },
      { code: REVIEW_CODES.TEXT_CLIPPED, entity: 'shop', ref: itemId, detail: { field: 'description', max: 200 } },
      { code: REVIEW_CODES.TEXT_CLIPPED, entity: 'behaviors', ref: behaviourId, detail: { field: 'description', max: 200 } },
    ])
  })

  it('números que no caben o no se leen: corregidos y con aviso', () => {
    const result = read(withTasks([-5, 'mucha', 3_000_000_000, 12.4]))
    expect(result.snapshot.missions[0]!.enigmas.map(e => e.xpReward)).toEqual([0, 0, 2_147_483_647, 12])
    expect(result.report.filter(i => i.code === REVIEW_CODES.VALUE_ADJUSTED)).toHaveLength(4)
  })

  it('más filas de las que admite el formato: se rechaza, como un ZIP', () => {
    const many = copy({
      challenges: Array.from({ length: 1001 }, (_, i) => ({ chalName: `R${i}`, order: i, missionVisible: true })),
    })
    expect(rejection(() => read(many))).toEqual({
      code: REJECT_CODES.LIMIT_EXCEEDED,
      entity: 'missions',
      detail: { max: 1000 },
    })
  })

  it('con cientos de avisos, el informe se queda en su tope y cuenta el resto', () => {
    const titles = Array.from({ length: 700 }, () => 'T'.repeat(250))
    const root = withTasks(titles.map(() => 20), { students: 45 })
    root.chalMissions.forEach((task: Json, i: number) => (task.chalMissionDesc = titles[i]))
    const result = read(root)
    expect(result.snapshot.missions[0]!.enigmas).toHaveLength(700)
    expect(result.report).toHaveLength(REVIEW_ITEMS_LIMIT + 1)
    // Lo de toda la clase va delante: no se pierde entre los avisos de cada fila.
    expect(result.report[0]).toMatchObject({ code: REVIEW_CODES.MCG_STUDENTS_NOT_IMPORTED, detail: { count: 45 } })
    const kept = result.report.slice(0, -1)
    const clipped = kept.filter(i => i.code === REVIEW_CODES.TEXT_CLIPPED).length
    expect(result.report.at(-1)).toEqual({
      code: REVIEW_CODES.REPORT_TRUNCATED,
      entity: null,
      ref: null,
      detail: { omitted: 700 - clipped, text_clipped: 700 - clipped },
    })
  })
})

describe('el resultado, como el de un ZIP', () => {
  it('convertir dos veces da lo mismo', () => {
    const design = parseMyClassGame(detected(AS_REAL))
    expect(convertMyClassGame(design, { now: NOW })).toEqual(convertMyClassGame(design, { now: NOW }))
  })
})
