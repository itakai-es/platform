import { describe, it, expect } from 'vitest'

/**
 * El formato v1 del archivo de una clase, en memoria (sin ZIP ni base de
 * datos): una instantánea se escribe (`serializeSnapshot`), se lee
 * (`parseExport`) y vuelve igual; y un archivo roto o manipulado se rechaza con
 * su código, o entra corregido con su aviso en el informe, según el caso
 * (datos-y-formato.md §3.2 y §3.3).
 */

import { REJECT_CODES, REVIEW_CODES, ImportRejectedError } from '../../src/modules/portability/report.js'
import { serializeSnapshot } from '../../src/modules/portability/format/serialize.js'
import { parseExport, type ParseOptions } from '../../src/modules/portability/format/parse.js'
import { FORMAT_LIMITS } from '../../src/modules/portability/format/v1.js'
import type { RawExport, Upgrader } from '../../src/modules/portability/format/version.js'
import { scheduleConfigSchema } from '../../src/modules/teachers/schedule-config.schema.js'
import { resolveClassSettings } from '../../src/utils/class-settings.js'
import {
  addRows,
  DEADLINE,
  edit,
  entries,
  EXPORT_ID,
  FILE_INFO,
  LINK,
  NOW,
  SCHEDULE,
  snapshot,
  type Entries,
  type Json,
} from './format-fixture.js'

/** Lee el archivo; sin decir otra cosa, ningún enlace es de la plataforma. */
const parse = (files: Entries | Record<string, string | Uint8Array>, options: Partial<ParseOptions> = {}) =>
  parseExport(files, { now: NOW, isPlatformUrl: () => false, ...options })

/** El rechazo de `parse(files)`: su código y dónde. */
function rejection(files: Record<string, string | Uint8Array>, options: Partial<ParseOptions> = {}) {
  try {
    parse(files, options)
  } catch (error) {
    expect(error).toBeInstanceOf(ImportRejectedError)
    const e = error as ImportRejectedError
    expect(e.statusCode).toBe(400)
    return { code: e.code, entity: e.entity, ref: e.ref, detail: e.detail }
  }
  throw new Error('Se esperaba que el archivo se rechazara')
}

const codes = (report: { code: string }[]) => report.map(item => item.code)

describe('escribir y leer el formato v1', () => {
  it('ida y vuelta: la misma clase, sin un aviso', () => {
    const original = snapshot()
    const files = entries(original)
    expect(Object.keys(files).sort()).toEqual([
      'data/badges.json',
      'data/behaviors.json',
      'data/class.json',
      'data/documents.json',
      'data/enigmas.json',
      'data/hints.json',
      'data/missions.json',
      'data/prerequisites.json',
      'data/shop.json',
      'manifest.json',
    ])

    const parsed = parse(files)
    expect(parsed.report).toEqual([])
    expect(parsed.sourceVersion).toBe('1.0')
    // Los ficheros del archivo los guarda quien importa: en la instantánea, solo
    // lo que ya tiene dirección (el enlace y la ruta del frontend).
    expect(parsed.snapshot).toEqual({
      ...original,
      files: [
        { id: 'f4', url: LINK },
        { id: 'f5', url: '/app/ayuda/portada.svg' },
      ],
    })
    expect(parsed.files.map(f => [f.id, f.sha256, f.uses])).toEqual([
      ['f1', 'a'.repeat(64), ['cover']],
      ['f2', 'b'.repeat(64), ['document']],
      ['f3', 'c'.repeat(64), ['badge']],
    ])
  })

  it('el manifiesto: versión, recuentos, lo que no viaja y ningún dato de la instalación', () => {
    const files = entries(snapshot(), { omitted: { teachers: 2, teamMissions: ['m2', 'm9'] } })
    const manifest = JSON.parse(files['manifest.json']!)
    expect(manifest).toMatchObject({
      format: 'itakai.class',
      formatVersion: '1.0',
      app: { name: 'itakai', version: '0.9.0' },
      exportedAt: '2027-01-01T00:00:00.000Z',
      exportId: EXPORT_ID,
      locale: 'es',
      contentLanguage: 'Castellano',
      scope: 'design',
      counts: { missions: 3, enigmas: 4, hints: 3, prerequisites: 2, documents: 2, badges: 1, shopItems: 2, behaviors: 1, files: 5 },
      // La misión que no existe no se apunta.
      omitted: { teachers: 2, teamMissions: ['m2'] },
    })
    const all = Object.values(files).join('\n')
    expect(all).not.toContain('/uploads/')
    expect(JSON.parse(files['data/enigmas.json']!).map((e: Json) => [e.id, e.missionId])).toEqual([
      ['e1', 'm1'],
      ['e2', 'm1'],
      ['e3', 'm2'],
      ['e4', 'm3'],
    ])
  })

  it('lee también bytes', () => {
    const files = Object.fromEntries(
      Object.entries(entries()).map(([name, text]) => [name, new TextEncoder().encode(text)])
    )
    expect(parse(files).snapshot.missions).toHaveLength(3)
  })

  it('escribir: un fichero sin describir es un error de quien exporta; uno que no viaja, fuera', () => {
    expect(() => entries(snapshot(), { files: new Map([...FILE_INFO].filter(([id]) => id !== 'f3')) })).toThrow(
      /f3/
    )
    const files = entries(snapshot(), { files: new Map([...FILE_INFO, ['f2', null], ['f3', null]]) })
    const parsed = parse(files)
    expect(parsed.snapshot.missions[0]!.documents.map(d => d.name)).toEqual(['Lectura'])
    expect(parsed.snapshot.missions[0]!.badge?.imageUrl).toBeNull()
    expect(parsed.files.map(f => f.id)).toEqual(['f1'])
  })

  it('escribir: los textos libres de la base con lista cerrada quedan dentro de su lista', () => {
    const snap = snapshot()
    snap.missions[0]!.badge = { ...snap.missions[0]!.badge!, rarity: 'mítica', category: 'otra' }
    snap.shopItems[0] = { ...snap.shopItems[0]!, kind: 'regalo', usage: 'siempre' }
    snap.missions[0]!.hints[0] = { ...snap.missions[0]!.hints[0]!, costType: 'gemas', cost: -3 }
    const data = (name: string) => JSON.parse(entries(snap)[`data/${name}.json`]!)
    expect(data('badges')[0]).toMatchObject({ rarity: 'common', category: 'missions' })
    expect(data('shop')[0]).toMatchObject({ kind: 'reward', usage: 'single' })
    expect(data('hints')[0]).toMatchObject({ costType: 'coins', cost: 0 })
  })
})

describe('archivos que no se pueden importar', () => {
  it('nombres, manifiesto y JSON', () => {
    const files = entries()
    expect(rejection({ ...files, 'files/abc.png': 'x' }).code).toBe(REJECT_CODES.ENTRY_UNEXPECTED)
    expect(rejection({ ...files, '../manifest.json': '{}' }).code).toBe(REJECT_CODES.ENTRY_UNEXPECTED)
    const { 'manifest.json': _m, ...noManifest } = files
    expect(rejection(noManifest).code).toBe(REJECT_CODES.ENTRY_MISSING)
    const { 'data/hints.json': _h, ...noHints } = files
    expect(rejection(noHints)).toMatchObject({ code: REJECT_CODES.ENTRY_MISSING, entity: 'hints' })
    expect(rejection({ ...files, 'data/missions.json': '[{' })).toMatchObject({
      code: REJECT_CODES.JSON_INVALID,
      entity: 'missions',
    })
    expect(rejection({ ...files, 'data/missions.json': new Uint8Array([0xff, 0xfe, 0x5b]) }).code).toBe(
      REJECT_CODES.JSON_INVALID
    )
    expect(rejection({ ...files, 'data/shop.json': ' '.repeat(16 * 1024 * 1024) + '[]' }).code).toBe(
      REJECT_CODES.JSON_TOO_LARGE
    )
    expect(rejection(edit(files, 'manifest.json', m => ({ ...m, format: 'otra.cosa' }))).code).toBe(
      REJECT_CODES.NOT_AN_EXPORT
    )
    expect(rejection(edit(files, 'manifest.json', m => ({ ...m, formatVersion: 'uno' }))).code).toBe(
      REJECT_CODES.VERSION_INVALID
    )
  })

  it('una referencia que no existe: a una misión o a un fichero', () => {
    const files = entries()
    expect(
      rejection(
        edit(files, 'data/enigmas.json', list => {
          list[0].missionId = 'm99'
        })
      )
    ).toEqual({
      code: REJECT_CODES.REFERENCE_BROKEN,
      entity: 'enigmas',
      ref: 'e1',
      detail: { field: 'missionId', target: 'm99' },
    })
    expect(
      rejection(
        edit(files, 'data/badges.json', list => {
          list[0].imageUrl = 'f99'
        })
      )
    ).toMatchObject({ code: REJECT_CODES.REFERENCE_BROKEN, entity: 'badges', ref: 'b1' })
    expect(
      rejection(
        edit(files, 'manifest.json', m => {
          m.omitted.teamMissions = ['m42']
        })
      )
    ).toMatchObject({ code: REJECT_CODES.REFERENCE_BROKEN, entity: 'manifest' })
  })

  it('ids repetidos', () => {
    const files = edit(entries(), 'data/hints.json', list => {
      list[1].id = list[0].id
    })
    expect(rejection(files)).toMatchObject({ code: REJECT_CODES.ID_DUPLICATE, entity: 'hints', ref: 'h1' })
  })

  it('recuentos que no cuadran', () => {
    const files = edit(entries(), 'manifest.json', m => {
      m.counts.enigmas += 1
    })
    expect(rejection(files)).toMatchObject({
      code: REJECT_CODES.COUNT_MISMATCH,
      entity: 'enigmas',
      detail: { expected: 5, actual: 4 },
    })
    expect(
      rejection(
        edit(entries(), 'manifest.json', m => {
          m.counts.files = 2
        })
      ).code
    ).toBe(REJECT_CODES.COUNT_MISMATCH)
  })

  it('el mapa: un círculo, una misión que se pide a sí misma, un requisito repetido o de más', () => {
    const files = entries()
    const loop = addRows(files, 'prerequisites', 'prerequisites', { id: 'p9', missionId: 'm1', requiredMissionId: 'm3' })
    expect(rejection(loop).code).toBe(REJECT_CODES.PREREQUISITE_CYCLE)

    const self = addRows(files, 'prerequisites', 'prerequisites', { id: 'p9', missionId: 'm2', requiredMissionId: 'm2' })
    expect(rejection(self)).toMatchObject({ code: REJECT_CODES.PREREQUISITE_SELF, ref: 'p9' })

    const twice = addRows(files, 'prerequisites', 'prerequisites', { id: 'p9', missionId: 'm3', requiredMissionId: 'm1' })
    expect(rejection(twice)).toMatchObject({ code: REJECT_CODES.PREREQUISITE_DUPLICATE, ref: 'p9' })

    const mission = (id: string, orderIndex: number) => ({
      id,
      title: id,
      description: null,
      status: 'activa',
      rarity: 'comun',
      deadline: null,
      backgroundImage: null,
      orderIndex,
    })
    const more = addRows(
      addRows(files, 'missions', 'missions', mission('m4', 3), mission('m5', 4)),
      'prerequisites',
      'prerequisites',
      { id: 'p8', missionId: 'm3', requiredMissionId: 'm4' },
      { id: 'p9', missionId: 'm3', requiredMissionId: 'm5' }
    )
    expect(rejection(more)).toMatchObject({ code: REJECT_CODES.PREREQUISITE_LIMIT, entity: 'missions', ref: 'm3' })
  })

  it('más de 10 pistas en una misión', () => {
    const hints = Array.from({ length: 8 }, (_, i) => ({
      id: `hx${i}`,
      missionId: 'm1',
      content: 'Otra',
      orderIndex: 3 + i,
      costType: 'coins',
      cost: 1,
    }))
    expect(rejection(addRows(entries(), 'hints', 'hints', ...hints))).toMatchObject({
      code: REJECT_CODES.HINT_LIMIT,
      ref: 'm1',
    })
  })

  it('un valor fuera de su lista, un tipo que no es el suyo, un campo que no existe y demasiadas filas', () => {
    const files = entries()
    expect(
      rejection(
        edit(files, 'data/missions.json', list => {
          list[1].status = 'archivada'
        })
      )
    ).toEqual({
      code: REJECT_CODES.ENUM_UNKNOWN,
      entity: 'missions',
      ref: 'm2',
      detail: { path: '[1].status' },
    })
    expect(
      rejection(
        edit(files, 'manifest.json', m => {
          m.files[3].kind = 'ftp'
        })
      ).code
    ).toBe(REJECT_CODES.ENUM_UNKNOWN)
    expect(
      rejection(
        edit(files, 'data/enigmas.json', list => {
          list[0].xpReward = -10
        })
      ).code
    ).toBe(REJECT_CODES.STRUCTURE_INVALID)
    expect(
      rejection(
        edit(files, 'data/missions.json', list => {
          list[0].deadline = '20 de mayo'
        })
      ).code
    ).toBe(REJECT_CODES.STRUCTURE_INVALID)
    expect(
      rejection(
        edit(files, 'data/missions.json', list => {
          list[0].estimatedMinutes = 30
        })
      )
    ).toMatchObject({ code: REJECT_CODES.FIELD_UNKNOWN, ref: 'm1', detail: { path: '[0].estimatedMinutes' } })
    // Un fichero que faltaba en el origen no puede traer huella.
    expect(
      rejection(
        edit(files, 'manifest.json', m => {
          m.files[0].missing = true
        })
      )
    ).toMatchObject({ code: REJECT_CODES.STRUCTURE_INVALID, ref: 'f1' })
    const many = Array.from({ length: 1001 }, (_, i) => ({
      id: `s${i}`,
      name: 'x',
      description: '',
      price: 1,
      active: true,
      kind: 'reward',
      manaCost: 0,
      usage: 'single',
      lifeRestore: 0,
    }))
    expect(rejection(edit(files, 'data/shop.json', () => many))).toMatchObject({
      code: REJECT_CODES.LIMIT_EXCEEDED,
      entity: 'shop',
    })
  })

  it('JSON con `__proto__`: se rechaza y no contamina nada', () => {
    const files = entries()
    const manifest = files['manifest.json']!.replace('{', '{"__proto__": {"polluted": true},')
    expect(rejection({ ...files, 'manifest.json': manifest })).toMatchObject({
      code: REJECT_CODES.FIELD_UNKNOWN,
      entity: 'manifest',
      detail: { path: '__proto__' },
    })
    const missions = files['data/missions.json']!.replace('{', '{"__proto__": {"polluted": true},')
    expect(rejection({ ...files, 'data/missions.json': missions }).code).toBe(REJECT_CODES.FIELD_UNKNOWN)
    expect(({} as Json).polluted).toBeUndefined()
  })

  it('un fichero usado a la vez como documento y como imagen', () => {
    const files = edit(entries(), 'data/badges.json', list => {
      list[0].imageUrl = 'f2'
    })
    expect(rejection(files)).toMatchObject({ code: REJECT_CODES.FILE_USE_MIXED, ref: 'f2' })
  })
})

describe('versiones del formato', () => {
  it('una mayor más nueva se rechaza, diciendo cuál admite esta', () => {
    const files = edit(entries(), 'manifest.json', m => ({ ...m, formatVersion: '2.0' }))
    expect(rejection(files)).toEqual({
      code: REJECT_CODES.VERSION_TOO_NEW,
      entity: 'manifest',
      ref: null,
      detail: { version: '2.0', supported: '1.0' },
    })
  })

  it('una menor más nueva entra: lo desconocido se quita y sale en el informe', () => {
    let files = edit(entries(), 'manifest.json', m => ({ ...m, formatVersion: '1.7', signature: 'x' }))
    files = edit(files, 'data/missions.json', list => {
      list[0].estimatedMinutes = 30
      list[1].estimatedMinutes = 45
    })
    files = edit(files, 'data/class.json', c => {
      c.settings.newFeature = true
    })
    files = { ...files, 'data/teams.json': '[]' }
    // Un `__proto__` de una versión más nueva se quita como cualquier otro campo.
    files['data/enigmas.json'] = files['data/enigmas.json']!.replace('{', '{"__proto__": {"polluted": true},')

    const parsed = parse(files)
    expect(parsed.sourceVersion).toBe('1.7')
    expect(parsed.report).toEqual(
      expect.arrayContaining([
        { code: REVIEW_CODES.NEWER_VERSION_FIELD, entity: 'manifest', ref: null, detail: { field: 'signature' } },
        { code: REVIEW_CODES.NEWER_VERSION_FIELD, entity: 'missions', ref: null, detail: { field: 'estimatedMinutes' } },
        { code: REVIEW_CODES.NEWER_VERSION_FIELD, entity: 'class', ref: null, detail: { field: 'settings.newFeature' } },
        { code: REVIEW_CODES.NEWER_VERSION_FIELD, entity: 'enigmas', ref: null, detail: { field: '__proto__' } },
        { code: REVIEW_CODES.NEWER_VERSION_FIELD, entity: null, ref: null, detail: { entry: 'data/teams.json' } },
      ])
    )
    // Una vez por campo, no por fila.
    expect(parsed.report.filter(item => item.detail?.field === 'estimatedMinutes')).toHaveLength(1)
    expect(parsed.snapshot.missions[0]).not.toHaveProperty('estimatedMinutes')
    const enigma = parsed.snapshot.missions[0]!.enigmas[0]!
    expect(Object.getPrototypeOf(enigma)).toBe(Object.prototype)
    expect((enigma as Json).polluted).toBeUndefined()
    expect(parsed.snapshot.class.settings).not.toHaveProperty('newFeature')
  })

  it('una menor más nueva con un valor fuera de su lista no entra: eso no se puede ignorar', () => {
    let files = edit(entries(), 'manifest.json', m => ({ ...m, formatVersion: '1.3' }))
    files = edit(files, 'data/missions.json', list => {
      list[0].status = 'archivada'
    })
    expect(rejection(files).code).toBe(REJECT_CODES.ENUM_UNKNOWN)
  })

  it('en la misma versión, un fichero de datos de más no entra', () => {
    expect(rejection({ ...entries(), 'data/teams.json': '[]' }).code).toBe(REJECT_CODES.ENTRY_UNEXPECTED)
  })

  it('una mayor más vieja se actualiza con su cadena de actualizadores (una «v0» inventada)', () => {
    // La «v0»: las misiones se llamaban `quests`, con `name` en vez de `title`, y
    // el manifiesto no decía lo que se quedaba fuera.
    const v1 = entries()
    const toV0 = (files: Entries): Entries => {
      const manifest = JSON.parse(files['manifest.json']!)
      delete manifest.omitted
      manifest.formatVersion = '0.9'
      const quests = JSON.parse(files['data/missions.json']!).map(({ title, ...m }: Json) => ({ ...m, name: title }))
      const { 'data/missions.json': _missions, ...rest } = files
      return { ...rest, 'manifest.json': JSON.stringify(manifest), 'data/quests.json': JSON.stringify(quests) }
    }
    const v0ToV1: Upgrader = (raw: RawExport) => {
      const { quests, ...data } = raw.data
      return {
        manifest: { ...raw.manifest, formatVersion: '1.0', omitted: { teachers: 1, teamMissions: [] } },
        data: {
          ...data,
          missions: (quests as Json[]).map(({ name, ...q }) => ({ ...q, title: name })),
        },
      }
    }

    const v0 = toV0(v1)
    expect(rejection(v0)).toMatchObject({ code: REJECT_CODES.VERSION_UNSUPPORTED, detail: { version: '0.9' } })

    const parsed = parse(v0, { upgraders: new Map([[0, v0ToV1]]) })
    expect(parsed.sourceVersion).toBe('0.9')
    expect(parsed.report).toEqual([
      { code: REVIEW_CODES.FORMAT_UPGRADED, entity: 'manifest', ref: null, detail: { from: '0.9' } },
    ])
    expect(parsed.snapshot).toEqual(parse(v1).snapshot)

    // Un actualizador que no deja la versión al día es un error: no entra a medias.
    const lazy: Upgrader = raw => ({ ...raw, manifest: { ...raw.manifest, formatVersion: '0.9' } })
    expect(rejection(v0, { upgraders: new Map([[0, lazy]]) }).code).toBe(REJECT_CODES.VERSION_UNSUPPORTED)
  })
})

describe('el informe de revisión: entra, corregido y avisando', () => {
  it('textos largos: se recortan a su tope y se dice dónde', () => {
    const emoji = '🦉'.repeat(200)
    let files = edit(entries(), 'data/missions.json', list => {
      list[0].title = 't'.repeat(250)
      list[1].title = emoji
    })
    files = edit(files, 'data/enigmas.json', list => {
      list[0].objectives = Array.from({ length: 60 }, (_, i) => (i === 0 ? 'o'.repeat(600) : `Objetivo ${i}`))
    })
    files = edit(files, 'data/class.json', c => {
      c.guide.content = 'g'.repeat(60_000)
    })
    files = edit(files, 'data/shop.json', list => {
      list[0].name = 'n'.repeat(70)
    })

    const { snapshot: s, report } = parse(files)
    expect(s.missions[0]!.title).toHaveLength(200)
    // Se cuentan caracteres: 200 emojis caben.
    expect(s.missions[1]!.title).toBe(emoji)
    expect(s.missions[0]!.enigmas[0]!.objectives).toHaveLength(50)
    expect(s.missions[0]!.enigmas[0]!.objectives[0]).toHaveLength(500)
    expect(s.guide!.content).toHaveLength(50_000)
    expect(s.shopItems[0]!.name).toHaveLength(60)
    expect(report).toEqual([
      { code: REVIEW_CODES.TEXT_CLIPPED, entity: 'class', ref: null, detail: { field: 'guide', max: 50_000 } },
      { code: REVIEW_CODES.TEXT_CLIPPED, entity: 'missions', ref: 'm1', detail: { field: 'title', max: 200 } },
      { code: REVIEW_CODES.TEXT_CLIPPED, entity: 'enigmas', ref: 'e1', detail: { field: 'objectives', max: 50 } },
      { code: REVIEW_CODES.TEXT_CLIPPED, entity: 'enigmas', ref: 'e1', detail: { field: 'objective', max: 500 } },
      { code: REVIEW_CODES.TEXT_CLIPPED, entity: 'shop', ref: 's1', detail: { field: 'name', max: 60 } },
    ])
  })

  it('ajustes y valores corregidos por sus normas', () => {
    let files = edit(entries(), 'data/class.json', c => {
      // Tienda sin monedas no existe: se apagan las dos.
      c.settings.coins = false
      c.levelConfig.cap = 500
      c.rankingConfig.types = ['missions', 'xp']
    })
    files = edit(files, 'data/hints.json', list => {
      list[2].cost = 150
    })
    const { snapshot: s, report } = parse(files)
    expect(s.class.settings).toMatchObject({ shop: false, coins: false })
    expect((s.class.levelConfig as Json).cap).toBe(200)
    expect((s.class.rankingConfig as Json).types).toEqual(['xp', 'missions'])
    expect(s.missions[0]!.hints[2]).toMatchObject({ costType: 'percent', cost: 100 })
    expect(report).toEqual([
      { code: REVIEW_CODES.SETTING_ADJUSTED, entity: 'class', ref: null, detail: { field: 'settings' } },
      { code: REVIEW_CODES.SETTING_ADJUSTED, entity: 'class', ref: null, detail: { field: 'levelConfig' } },
      { code: REVIEW_CODES.SETTING_ADJUSTED, entity: 'class', ref: null, detail: { field: 'rankingConfig' } },
      { code: REVIEW_CODES.VALUE_ADJUSTED, entity: 'hints', ref: 'h3', detail: { field: 'cost' } },
    ])
  })

  it('una insignia de más: va la primera', () => {
    const files = addRows(entries(), 'badges', 'badges', {
      id: 'b2',
      missionId: 'm1',
      name: 'De sobra',
      description: null,
      imageUrl: null,
      rarity: 'common',
      category: 'missions',
    })
    const { snapshot: s, report } = parse(files)
    expect(s.missions[0]!.badge?.name).toBe('Cartógrafa')
    expect(report).toEqual([{ code: REVIEW_CODES.BADGE_EXTRA, entity: 'badges', ref: 'b2', detail: { missionId: 'm1' } }])
  })

  it('lo que hay que mirar: fechas pasadas, horario acabado, mapa encendido, profesorado y equipos', () => {
    const snap = snapshot()
    snap.class.settings = resolveClassSettings({ missionMap: true }) as never
    snap.class.scheduleConfig = scheduleConfigSchema.parse([
      ...SCHEDULE!,
      { freq: 'weekly', weekdays: [2], startDate: '2026-01-01', ends: { type: 'on', onDate: '2026-06-30' } },
      { freq: 'none', startDate: '2026-12-01' },
    ]) as never
    const files = entries(snap, { omitted: { teachers: 3, teamMissions: ['m3'] } })
    const { report } = parse(files, { now: new Date('2032-01-01T00:00:00.000Z') })
    expect(report).toEqual([
      { code: REVIEW_CODES.DEADLINE_PAST, entity: 'missions', ref: 'm2', detail: { deadline: DEADLINE.toISOString() } },
      { code: REVIEW_CODES.TEAM_MISSION, entity: 'missions', ref: 'm3', detail: null },
      { code: REVIEW_CODES.TEACHERS_NOT_IMPORTED, entity: 'class', ref: null, detail: { teachers: 3 } },
      { code: REVIEW_CODES.MISSION_MAP_ON, entity: 'class', ref: null, detail: null },
      { code: REVIEW_CODES.SCHEDULE_PAST, entity: 'class', ref: null, detail: { slots: 2 } },
    ])
  })

  it('ficheros: el que ya faltaba, enlaces donde no valen, rutas desconocidas y enlaces a la propia instalación', () => {
    const info = new Map(FILE_INFO)
    info.set('f2', { kind: 'file', sha256: null, size: null, ext: 'pdf', mimeType: 'application/pdf', originalName: 'apuntes.pdf', missing: true })
    info.set('f5', { kind: 'static', path: '/uploads/documents/de-otra.pdf' })
    const snap = snapshot()
    // La portada de la clase, una dirección de fuera.
    snap.class.backgroundImage = 'f4'
    const { snapshot: s, files, report } = parse(entries(snap, { files: info }))

    expect(s.class.backgroundImage).toBeNull()
    expect(s.missions[1]!.backgroundImage).toBeNull()
    // El documento sin fichero no llega; el enlace sí, con su dirección.
    expect(s.missions[0]!.documents.map(d => [d.name, d.fileUrl])).toEqual([['Lectura', 'f4']])
    expect(s.files).toEqual([{ id: 'f4', url: LINK }])
    expect(files.map(f => [f.id, f.uses])).toEqual([
      ['f1', ['cover']],
      ['f3', ['badge']],
    ])
    // En el orden de la clase: la portada de la clase, lo de la primera misión y la portada de la segunda.
    expect(codes(report)).toEqual([
      REVIEW_CODES.FILE_EXTERNAL_REMOVED,
      REVIEW_CODES.FILE_MISSING_IN_SOURCE,
      REVIEW_CODES.FILE_STATIC_UNKNOWN,
    ])
    expect(report[1]).toEqual({
      code: REVIEW_CODES.FILE_MISSING_IN_SOURCE,
      entity: 'documents',
      ref: 'd1',
      detail: { field: 'fileUrl' },
    })

    // Un enlace que apunta a un fichero de esta instalación, o que no es http, no vale ni como documento.
    const own = parse(entries(), { isPlatformUrl: url => url === LINK })
    expect(own.snapshot.missions[0]!.documents.map(d => d.name)).toEqual(['Apuntes'])
    expect(own.report).toEqual([
      { code: REVIEW_CODES.DOCUMENT_LINK_TO_SOURCE, entity: 'documents', ref: 'd2', detail: { field: 'fileUrl' } },
    ])
    const script = parse(entries(snapshot(), { files: new Map([...FILE_INFO, ['f4', { kind: 'link', url: 'javascript:alert(1)' }]]) }))
    expect(script.snapshot.files).toEqual([{ id: 'f5', url: '/app/ayuda/portada.svg' }])
    expect(codes(script.report)).toEqual([REVIEW_CODES.FILE_EXTERNAL_REMOVED])
  })
})

/** Cada texto que hay dentro de `value`, por profundo que esté. */
function allStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(allStrings)
  if (value && typeof value === 'object') return Object.values(value).flatMap(allStrings)
  return []
}

/** Un día a partir del 1 de enero de 2026, como clave de las excepciones del horario. */
const day = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 86_400_000).toISOString().slice(0, 10)
const overrides = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [day(i), 'off']))

describe('la revisión de seguridad del lector', () => {
  it('dos entradas con la misma huella no entran, aunque una sea documento y otra imagen', () => {
    // La del documento (f2) con la huella de la portada (f1).
    const files = edit(entries(), 'manifest.json', m => {
      m.files[1].sha256 = m.files[0].sha256
    })
    expect(rejection(files)).toEqual({
      code: REJECT_CODES.FILE_USE_MIXED,
      entity: 'files',
      ref: 'f2',
      detail: { field: 'sha256' },
    })
  })

  it('escribir: cada contenido va una vez, aunque lo usen varias direcciones', () => {
    const snap = snapshot()
    const [first, second] = snap.missions
    // El mismo PDF subido a otra misión y la misma portada en otra misión.
    second!.documents = [{ ...first!.documents[0]!, name: 'Copia', fileUrl: 'f6' }]
    second!.backgroundImage = 'f7'
    snap.files.push(
      { id: 'f6', url: '/uploads/documents/copia.pdf' },
      { id: 'f7', url: '/uploads/covers/la-misma.png' }
    )
    const info = new Map(FILE_INFO)
    info.set('f6', FILE_INFO.get('f2')!)
    info.set('f7', FILE_INFO.get('f1')!)

    const written = serializeSnapshot(snap, { locale: 'es', files: info })
    expect(written.manifest.files.map(f => f.id)).toEqual(['f1', 'f2', 'f3', 'f4', 'f5'])
    expect(written.manifest.counts.files).toBe(5)
    expect(written.data.documents.map(d => [d.missionId, d.name, d.fileUrl])).toEqual([
      ['m1', 'Apuntes', 'f2'],
      ['m1', 'Lectura', 'f4'],
      ['m2', 'Copia', 'f2'],
    ])
    expect(written.data.missions.map(m => m.backgroundImage)).toEqual(['f1', 'f1', null])

    const parsed = parse(entries(snap, { files: info }))
    expect(parsed.report).toEqual([])
    expect(parsed.files.map(f => [f.id, f.uses])).toEqual([
      ['f1', ['cover']],
      ['f2', ['document']],
      ['f3', ['badge']],
    ])
    expect(parsed.snapshot.missions[1]!.documents.map(d => [d.name, d.fileUrl])).toEqual([['Copia', 'f2']])
  })

  it('escribir: un contenido que es imagen y documento a la vez se queda en la imagen; el documento va como ausente', () => {
    const snap = snapshot()
    // La insignia, con los mismos bytes que los apuntes (f2).
    snap.missions[0]!.badge = { ...snap.missions[0]!.badge!, imageUrl: 'f8' }
    snap.files.push({ id: 'f8', url: '/uploads/badges/como-el-pdf.png' })
    const info = new Map(FILE_INFO)
    info.set('f8', { ...FILE_INFO.get('f2')!, ext: 'png', mimeType: 'image/png', originalName: null } as never)

    const written = serializeSnapshot(snap, { locale: 'es', files: info })
    expect(written.manifest.files.find(f => f.id === 'f2')).toEqual({
      id: 'f2',
      kind: 'file',
      sha256: null,
      size: null,
      ext: 'pdf',
      mimeType: 'application/pdf',
      originalName: 'apuntes.pdf',
      missing: true,
    })
    expect(written.manifest.files.find(f => f.id === 'f8')).toMatchObject({ sha256: 'b'.repeat(64), missing: false })
    expect(written.data.badges[0]!.imageUrl).toBe('f8')

    // Al leerlo, el documento no llega y lo dice el informe.
    const parsed = parse(entries(snap, { files: info }))
    expect(parsed.snapshot.missions[0]!.documents.map(d => d.name)).toEqual(['Lectura'])
    expect(parsed.report).toEqual([
      { code: REVIEW_CODES.FILE_MISSING_IN_SOURCE, entity: 'documents', ref: 'd1', detail: { field: 'fileUrl' } },
    ])
    expect(parsed.files.map(f => [f.id, f.uses])).toEqual([
      ['f1', ['cover']],
      ['f8', ['badge']],
    ])

    // Si la misma referencia es a la vez las dos cosas, el documento estrena id.
    const same = snapshot()
    same.missions[0]!.badge = { ...same.missions[0]!.badge!, imageUrl: 'f2' }
    const mixed = serializeSnapshot(same, { locale: 'es', files: FILE_INFO })
    expect(mixed.manifest.files.filter(f => f.id.startsWith('f2')).map(f => [f.id, f.kind === 'file' && f.missing])).toEqual([
      ['f2', false],
      ['f2-d1', true],
    ])
    expect(mixed.data.documents[0]!.fileUrl).toBe('f2-d1')
    expect(mixed.data.badges[0]!.imageUrl).toBe('f2')
    expect(() => parse(entries(same))).not.toThrow()
  })

  it('el peor caso crece en línea: hasta 20 000 enigmas y 10 000 documentos en una sola misión', () => {
    /** El archivo con `share` de los topes de enigmas y documentos, todos en la primera misión. */
    const crowded = (share: number) => {
      const enigmas = Array.from({ length: FORMAT_LIMITS.enigmas * share }, (_, i) => ({
        id: `x${i}`,
        missionId: 'm1',
        title: 'Enigma',
        description: null,
        objectives: ['Leer'],
        isOptional: false,
        xpReward: 1,
        coinReward: 0,
        manaReward: 0,
        orderIndex: FORMAT_LIMITS.enigmas - i,
      }))
      const documents = Array.from({ length: FORMAT_LIMITS.documents * share }, (_, i) => ({
        id: `y${i}`,
        missionId: 'm1',
        name: 'Doc',
        description: null,
        fileUrl: 'f2',
        fileName: 'doc.pdf',
        fileSize: 1,
        mimeType: 'application/pdf',
        tags: [],
        orderIndex: i,
        uploadedAt: '2030-01-15T08:30:00.000Z',
      }))
      let files = edit(entries(), 'data/enigmas.json', () => enigmas)
      files = edit(files, 'data/documents.json', () => documents)
      return edit(files, 'manifest.json', m => {
        m.counts.enigmas = enigmas.length
        m.counts.documents = documents.length
      })
    }
    /** Lo que tarda en leerse, lo mejor de dos veces. */
    const timed = (files: Entries) =>
      Math.min(
        ...[0, 1].map(() => {
          const start = performance.now()
          parse(files)
          return performance.now() - start
        })
      )

    const full = crowded(1)
    const { snapshot: s } = parse(full)
    expect(s.missions[0]!.enigmas).toHaveLength(FORMAT_LIMITS.enigmas)
    expect(s.missions[0]!.documents).toHaveLength(FORMAT_LIMITS.documents)

    // Con cuatro veces más filas, en línea tarda unas cuatro veces más; con el
    // agrupado cuadrático de antes, unas dieciséis (casi 3 s el tope entero).
    const quarter = timed(crowded(0.25))
    const whole = timed(full)
    expect(whole / quarter).toBeLessThan(8)
    expect(whole).toBeLessThan(5000)
  }, 30_000)

  it('ningún texto llega con caracteres de control; el tabulador y los saltos se quedan', () => {
    let files = edit(entries(), 'data/missions.json', list => {
      list[0].title = 'Pri\u0000mera\u0007'
      list[0].description = 'Línea 1\r\nLínea 2\tfin'
    })
    files = edit(files, 'data/enigmas.json', list => {
      list[0].objectives = ['Leer\u0000', 'Res\u001bumir']
    })
    files = edit(files, 'data/class.json', c => {
      c.guide.content = 'Guía\u0000'
      c.levelConfig.tiers[0].title = 'Apren\u0000diz'
      c.scheduleConfig[0].start = '09:00\u0000'
    })
    files = edit(files, 'data/shop.json', list => {
      list[0].description = '\u0085raro'
    })
    files = edit(files, 'manifest.json', m => {
      m.files[1].originalName = 'apun\u0000tes.pdf'
      m.app.version = '0.9.0\u0000'
    })

    const { snapshot: s, files: stored, report } = parse(files)
    const controls = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/
    expect(allStrings({ s, stored }).filter(text => controls.test(text))).toEqual([])
    expect(s.missions[0]!.title).toBe('Primera')
    expect(s.missions[0]!.description).toBe('Línea 1\r\nLínea 2\tfin')
    expect(s.missions[0]!.enigmas[0]!.objectives).toEqual(['Leer', 'Resumir'])
    expect(s.guide!.content).toBe('Guía')
    expect((s.class.levelConfig as Json).tiers[0].title).toBe('Aprendiz')
    expect((s.class.scheduleConfig as Json)[0].start).toBe('09:00')
    expect(s.shopItems[0]!.description).toBe('raro')
    expect(stored.find(f => f.id === 'f2')!.originalName).toBe('apuntes.pdf')
    const adjusted = (entity: string, ref: string | null, field: string) => ({
      code: REVIEW_CODES.VALUE_ADJUSTED,
      entity,
      ref,
      detail: { field },
    })
    expect(report).toEqual([
      adjusted('manifest', null, 'app.version'),
      adjusted('manifest', 'f2', 'files.originalName'),
      adjusted('class', null, 'levelConfig.tiers.title'),
      adjusted('class', null, 'scheduleConfig.start'),
      adjusted('class', null, 'guide.content'),
      adjusted('missions', 'm1', 'title'),
      adjusted('enigmas', 'e1', 'objectives'),
      adjusted('shop', 's1', 'description'),
    ])
  })

  it('los nombres de campo del archivo llegan al informe y a un rechazo en una línea y con tope', () => {
    const long = 'k'.repeat(1_000_000)
    let files = edit(entries(), 'manifest.json', m => ({ ...m, formatVersion: '1.4' }))
    files = edit(files, 'data/missions.json', list => {
      list[0][long] = 1
      list[0]['campo\u0000\nnuevo'] = 2
    })
    const { report } = parse(files)
    expect(
      report.filter(item => item.code === REVIEW_CODES.NEWER_VERSION_FIELD).map(item => item.detail?.field)
    ).toEqual(['k'.repeat(200), 'camponuevo'])

    const same = edit(entries(), 'data/missions.json', list => {
      list[0][long] = 1
    })
    const { code, detail } = rejection(same)
    expect(code).toBe(REJECT_CODES.FIELD_UNKNOWN)
    expect(String(detail?.path).length).toBeLessThanOrEqual(200)
    expect(String(detail?.path)).toMatch(/^\[0\]\.k+$/)

    // Y el nombre de una entrada que no es del formato.
    const entry = rejection({ ...entries(), [`data/${'x'.repeat(5000)}\u0000.json`]: '[]' })
    expect(entry.code).toBe(REJECT_CODES.ENTRY_UNEXPECTED)
    expect(String(entry.detail?.entry)).toMatch(/^data\/x+$/)
    expect(String(entry.detail?.entry).length).toBe(200)
  })

  it('las excepciones de un tramo del horario tienen tope: al guardar, al escribir y al leer', () => {
    // Al guardar (la API) se quedan las primeras.
    const [saved] = scheduleConfigSchema.parse([{ overrides: overrides(3 * FORMAT_LIMITS.scheduleOverrides) }])!
    expect(Object.keys(saved!.overrides)).toHaveLength(FORMAT_LIMITS.scheduleOverrides)

    // Al leer, pasarse rechaza el archivo; justo en el tope, entra.
    const withOverrides = (count: number) =>
      edit(entries(), 'data/class.json', c => {
        c.scheduleConfig[0].overrides = overrides(count)
      })
    expect(rejection(withOverrides(FORMAT_LIMITS.scheduleOverrides + 1))).toMatchObject({
      code: REJECT_CODES.LIMIT_EXCEEDED,
      entity: 'class',
    })
    expect(parse(withOverrides(FORMAT_LIMITS.scheduleOverrides)).report).toEqual([])

    // Al escribir una clase de antes del tope, se queda en él y vuelve a entrar.
    const snap = snapshot()
    snap.class.scheduleConfig = [{ ...SCHEDULE![0], overrides: overrides(1500) }] as never
    const written = serializeSnapshot(snap, { locale: 'es', files: FILE_INFO })
    expect(Object.keys(written.data.class.scheduleConfig![0]!.overrides)).toHaveLength(
      FORMAT_LIMITS.scheduleOverrides
    )
    expect(() => parse(entries(snap))).not.toThrow()
  })

  it('la versión, solo en su forma única', () => {
    for (const version of ['01.0', '1.00', '1.01', '1.0.0', ' 1.0', '1', '1.', '+1.0']) {
      const files = edit(entries(), 'manifest.json', m => ({ ...m, formatVersion: version }))
      expect(rejection(files).code, version).toBe(REJECT_CODES.VERSION_INVALID)
    }
    const minor = edit(entries(), 'manifest.json', m => ({ ...m, formatVersion: '1.10' }))
    expect(parse(minor).sourceVersion).toBe('1.10')
  })
})
