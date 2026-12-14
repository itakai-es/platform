import { describe, it, expect } from 'vitest'
import type { z } from 'zod'

/**
 * Las guardas que mantienen al día el formato del archivo de una clase
 * (datos-y-formato.md §3.4, puntos 1 a 4). Sin base de datos: corren en cada
 * `pnpm test`. Si una falla es porque la base o el código han ganado algo que
 * el formato todavía no sabe llevar: una columna, un modelo, una clave de los
 * ajustes o un valor de una lista. Se arregla decidiendo qué hace el formato
 * con ello (en `portability/fields.ts` y `portability/format/v1.ts`, subiendo la
 * versión menor si viaja), nunca tocando la guarda.
 */

import { Prisma } from '../../src/generated/prisma/client.js'
import { MissionRarity, MissionStatus } from '../../src/generated/prisma/enums.js'
import { DESIGN_MODELS, MODEL_SCOPES } from '../../src/modules/portability/fields.js'
import {
  BADGE_CATEGORIES,
  BADGE_RARITIES,
  BEHAVIOR_KINDS,
  LEVEL_MODES,
  MISSION_RARITIES,
  MISSION_STATUSES,
  SCHEDULE_ENDS,
  SCHEDULE_FREQS,
  SCHEDULE_OVERRIDES,
  SHOP_ITEM_KINDS,
  SHOP_ITEM_USAGES,
  STRICT_SCHEMAS,
  TEXT_LIMITS,
} from '../../src/modules/portability/format/v1.js'
import { scheduleConfigSchema } from '../../src/modules/teachers/schedule-config.schema.js'
import { CLASS_TEXT_LIMITS } from '../../src/modules/teachers/teachers.service.js'
import { DEFAULT_CLASS_SETTINGS } from '../../src/utils/class-settings.js'
import {
  BEHAVIOR_TEXT_LIMITS,
  ENIGMA_TEXT_LIMITS,
  GUIDE_TEXT_LIMIT,
  MISSION_TEXT_LIMITS,
  SHOP_ITEM_TEXT_LIMITS,
} from '../../src/utils/design-rules.js'
import { DEFAULT_LEVEL_CONFIG, resolveLevelConfig, type LevelMode } from '../../src/utils/level-config.js'
import { HINT_COST_TYPES, HINT_LIMITS } from '../../src/utils/mission-hints.js'
import {
  DEFAULT_RANKING_CONFIG,
  RANKING_MODES,
  RANKING_TOP_SIZES,
  RANKING_TYPES,
} from '../../src/utils/ranking-config.js'

const sorted = (list: Iterable<string>) => [...list].sort()
const keysOf = (shape: z.ZodRawShape) => sorted(Object.keys(shape))

const { data, rows } = STRICT_SCHEMAS
const guideShape = data.class.shape.guide.unwrap().shape

/** El esquema de cada modelo del diseño en el formato: sus campos, con el id local y las claves ajenas. */
const FORMAT_SHAPES: Record<keyof typeof DESIGN_MODELS, z.ZodRawShape> = {
  Class: data.class.shape,
  ClassGuide: guideShape,
  ShopItem: rows.shopItem.shape,
  BehaviorTemplate: rows.behavior.shape,
  Mission: rows.mission.shape,
  MissionEnigma: rows.enigma.shape,
  MissionHint: rows.hint.shape,
  MissionPrerequisite: rows.prerequisite.shape,
  MissionDocument: rows.document.shape,
  Badge: rows.badge.shape,
}

/** Lo que el formato lleva además de las columnas: el id local de cada fila, y la guía dentro de la clase. */
const FORMAT_EXTRAS: Record<keyof typeof DESIGN_MODELS, string[]> = {
  Class: ['guide'],
  ClassGuide: [],
  ShopItem: ['id'],
  BehaviorTemplate: ['id'],
  Mission: ['id'],
  MissionEnigma: ['id'],
  MissionHint: ['id'],
  MissionPrerequisite: ['id'],
  MissionDocument: ['id'],
  Badge: ['id'],
}

describe('guarda 1: las columnas de los modelos del diseño', () => {
  for (const [model, rule] of Object.entries(DESIGN_MODELS) as [
    keyof typeof DESIGN_MODELS,
    (typeof DESIGN_MODELS)[keyof typeof DESIGN_MODELS],
  ][]) {
    it(`${model}: cada columna de Prisma viaja, apunta a otra fila o dice por qué no`, () => {
      const columns = (Prisma as unknown as Record<string, Record<string, string> | undefined>)[
        `${model}ScalarFieldEnum`
      ]
      expect(columns, `Prisma.${model}ScalarFieldEnum`).toBeDefined()
      const exported = Object.keys(rule.fields)
      const references = Object.keys(rule.references)
      const omitted = Object.keys(rule.omitted)
      const all = [...exported, ...references, ...omitted]
      // Ninguna en dos sitios a la vez.
      expect(new Set(all).size, 'columna clasificada dos veces').toBe(all.length)
      expect(sorted(all)).toEqual(sorted(Object.keys(columns!)))
      for (const [column, reason] of Object.entries(rule.omitted)) {
        expect(String(reason).length, `motivo de ${column}`).toBeGreaterThan(10)
      }
    })

    it(`${model}: el formato lleva justo lo que viaja`, () => {
      expect(keysOf(FORMAT_SHAPES[model])).toEqual(
        sorted([...Object.keys(rule.fields), ...Object.keys(rule.references), ...FORMAT_EXTRAS[model]])
      )
    })
  }
})

describe('guarda 2: cada modelo de la base tiene alcance', () => {
  it('todos los de Prisma están clasificados', () => {
    const missing = Object.values(Prisma.ModelName).filter(model => !(model in MODEL_SCOPES))
    expect(missing, 'modelos sin decidir si son del diseño de una clase').toEqual([])
  })

  it('los del diseño son justo los que tienen mapa de columnas', () => {
    const design = Object.entries(MODEL_SCOPES)
      .filter(([, scope]) => scope === 'design')
      .map(([model]) => model)
    expect(sorted(design)).toEqual(sorted(Object.keys(DESIGN_MODELS)))
  })
})

describe('guarda 3: las claves de la configuración de la clase', () => {
  it('los ajustes: cada clave de DEFAULT_CLASS_SETTINGS, ni una más', () => {
    expect(keysOf(data.class.shape.settings.shape)).toEqual(sorted(Object.keys(DEFAULT_CLASS_SETTINGS)))
  })

  it('los niveles: las de DEFAULT_LEVEL_CONFIG y las del modo manual, con las de sus tramos', () => {
    const shape = data.class.shape.levelConfig.unwrap().shape
    const custom = resolveLevelConfig({ ...DEFAULT_LEVEL_CONFIG, mode: 'custom' })
    expect(keysOf(shape)).toEqual(sorted(new Set([...Object.keys(DEFAULT_LEVEL_CONFIG), ...Object.keys(custom)])))
    expect(keysOf(shape.tiers.element.shape)).toEqual(sorted(Object.keys(DEFAULT_LEVEL_CONFIG.tiers[0]!)))
  })

  it('el ranking: cada clave de DEFAULT_RANKING_CONFIG, ni una más', () => {
    expect(keysOf(data.class.shape.rankingConfig.unwrap().shape)).toEqual(
      sorted(Object.keys(DEFAULT_RANKING_CONFIG))
    )
  })

  it('el horario: las claves de un tramo como lo deja su esquema', () => {
    const [slot] = scheduleConfigSchema.parse([
      { ends: { type: 'after', onDate: '2030-01-01', afterCount: 3 } },
    ])!
    const shape = data.class.shape.scheduleConfig.unwrap().element.shape
    expect(keysOf(shape)).toEqual(sorted(Object.keys(slot!)))
    expect(keysOf(shape.ends.shape)).toEqual(sorted(Object.keys(slot!.ends)))
  })
})

/** La lista de un `z.enum` (o de un `.catch()` que envuelve uno). */
function enumOptions(schema: unknown): string[] {
  const def = (schema as { _def: { typeName: string; innerType?: unknown; values?: string[] } })._def
  if (def.typeName === 'ZodCatch') return enumOptions(def.innerType)
  return [...(def.values ?? [])]
}

describe('guarda 4: las listas cerradas del formato son las de Prisma y las del código', () => {
  it('las de Prisma: estado y rareza de una misión', () => {
    expect(sorted(MISSION_STATUSES)).toEqual(sorted(Object.values(MissionStatus)))
    expect(sorted(MISSION_RARITIES)).toEqual(sorted(Object.values(MissionRarity)))
    expect(enumOptions(rows.mission.shape.status)).toEqual([...MISSION_STATUSES])
    expect(enumOptions(rows.mission.shape.rarity)).toEqual([...MISSION_RARITIES])
  })

  it('las del código: pistas, tienda, comportamientos, insignias y ranking', () => {
    expect(enumOptions(rows.hint.shape.costType)).toEqual([...HINT_COST_TYPES])
    expect(enumOptions(rows.shopItem.shape.kind)).toEqual([...SHOP_ITEM_KINDS])
    expect(enumOptions(rows.shopItem.shape.usage)).toEqual([...SHOP_ITEM_USAGES])
    expect(enumOptions(rows.behavior.shape.kind)).toEqual([...BEHAVIOR_KINDS])
    expect(enumOptions(rows.badge.shape.rarity)).toEqual([...BADGE_RARITIES])
    expect(enumOptions(rows.badge.shape.category)).toEqual([...BADGE_CATEGORIES])
    const ranking = data.class.shape.rankingConfig.unwrap().shape
    expect(enumOptions(ranking.types.element)).toEqual([...RANKING_TYPES])
    expect(enumOptions(ranking.mode)).toEqual([...RANKING_MODES])
    expect(ranking.topN.options.map(o => o.value)).toEqual([...RANKING_TOP_SIZES])
  })

  it('los modos de los niveles: los de `LevelMode`', () => {
    // Si `LevelMode` gana un modo, esto deja de compilar.
    const all: Record<LevelMode, true> = { curve: true, custom: true }
    const listed: readonly LevelMode[] = LEVEL_MODES
    expect(sorted(listed)).toEqual(sorted(Object.keys(all)))
    expect(enumOptions(data.class.shape.levelConfig.unwrap().shape.mode)).toEqual([...LEVEL_MODES])
  })

  it('las del horario: las de su esquema', () => {
    // El tramo suelto de la unión (el horario antiguo de un solo objeto): el mismo esquema.
    const inner = (scheduleConfigSchema as unknown as {
      _def: { innerType: { _def: { schema: { _def: { options: unknown[] } } } } }
    })._def.innerType._def.schema._def.options[1] as z.AnyZodObject
    const ends = (inner.shape.ends as unknown as { _def: { innerType: z.AnyZodObject } })._def.innerType
    // Las excepciones: `.catch()` sobre el tope (un `transform`) sobre la lista.
    const overrides = (inner.shape.overrides as unknown as {
      _def: { innerType: { _def: { schema: z.ZodRecord } } }
    })._def.innerType._def.schema
    expect(enumOptions(inner.shape.freq)).toEqual([...SCHEDULE_FREQS])
    expect(enumOptions(ends.shape.type)).toEqual([...SCHEDULE_ENDS])
    expect(enumOptions(overrides._def.valueType)).toEqual([...SCHEDULE_OVERRIDES])
  })
})

describe('los topes de texto del formato nunca son más estrictos que los de la API', () => {
  it('la clase, la guía, misiones, enigmas, pistas, tienda y comportamientos', () => {
    expect(TEXT_LIMITS.class.name).toBe(CLASS_TEXT_LIMITS.name.max)
    expect(TEXT_LIMITS.class.narrative).toBe(CLASS_TEXT_LIMITS.narrative.max)
    for (const field of ['subject', 'language', 'educationLevel', 'province'] as const) {
      expect(TEXT_LIMITS.class[field], field).toBe(CLASS_TEXT_LIMITS[field].max)
    }
    expect(TEXT_LIMITS.class.guide).toBe(GUIDE_TEXT_LIMIT)
    expect(TEXT_LIMITS.missions).toEqual(MISSION_TEXT_LIMITS)
    expect(TEXT_LIMITS.enigmas).toEqual(ENIGMA_TEXT_LIMITS)
    expect(TEXT_LIMITS.hints.content).toBe(HINT_LIMITS.content)
    expect(TEXT_LIMITS.shop).toEqual(SHOP_ITEM_TEXT_LIMITS)
    expect(TEXT_LIMITS.behaviors).toEqual(BEHAVIOR_TEXT_LIMITS)
  })

  it('y quedan muy por encima de lo que hay guardado en desarrollo', () => {
    // Lo más largo en desarrollo (20-11-2026): título de misión 98, descripción
    // de misión 1949, de enigma 252, guía 2298, 3 objetivos de 80 como mucho.
    expect(MISSION_TEXT_LIMITS.title).toBeGreaterThanOrEqual(2 * 98)
    expect(MISSION_TEXT_LIMITS.description).toBeGreaterThanOrEqual(10 * 1949)
    expect(GUIDE_TEXT_LIMIT).toBeGreaterThanOrEqual(10 * 2298)
    expect(ENIGMA_TEXT_LIMITS.objectives).toBeGreaterThanOrEqual(10 * 3)
    expect(ENIGMA_TEXT_LIMITS.objective).toBeGreaterThanOrEqual(5 * 80)
  })
})
