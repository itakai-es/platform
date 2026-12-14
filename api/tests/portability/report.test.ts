import { describe, it, expect } from 'vitest'

/**
 * El informe de importar una clase: lo que entra se limpia (sin caracteres de
 * control ni medios caracteres sueltos, que `jsonb` no admite, y con un tope de
 * largo) y no guarda más de `REVIEW_ITEMS_LIMIT` avisos con su detalle; del
 * resto, solo cuántos hay de cada código.
 */

import {
  cleanReviewText,
  ImportRejectedError,
  REJECT_CODES,
  REVIEW_CODES,
  REVIEW_ITEMS_LIMIT,
  REVIEW_TEXT_LIMIT,
  ReviewReport,
} from '../../src/modules/portability/report.js'
import { exportEntries, serializeSnapshot } from '../../src/modules/portability/format/serialize.js'
import { parseExport } from '../../src/modules/portability/format/parse.js'
import type { ClassSnapshot } from '../../src/modules/portability/snapshot.js'

describe('textos de un aviso', () => {
  it('quita los caracteres de control, el NUL incluido', () => {
    expect(cleanReviewText('ti\u0000tu\u0007lo\n\t\u007F\u009Fx')).toBe('titulox')
  })

  it('quita los medios caracteres sueltos y deja los enteros', () => {
    expect(cleanReviewText('a\uD800b\uDC00c🦊')).toBe('abc🦊')
  })

  it('recorta a su tope sin partir un carácter', () => {
    expect(cleanReviewText('x'.repeat(5000))).toHaveLength(REVIEW_TEXT_LIMIT)
    const emojis = cleanReviewText('🦊'.repeat(300))
    expect(Array.from(emojis)).toHaveLength(REVIEW_TEXT_LIMIT)
    expect(emojis).toBe('🦊'.repeat(REVIEW_TEXT_LIMIT))
  })

  it('el informe limpia entity, ref y cada texto de detail, y se puede guardar en jsonb', () => {
    const report = new ReviewReport()
    report.add(REVIEW_CODES.NEWER_VERSION_FIELD, 'missions\u0000', `m1\u0000${'y'.repeat(400)}`, {
      field: 'a\u0000b',
      max: 200,
      flag: true,
      nothing: null,
    })
    const [item] = report.items
    expect(item).toEqual({
      code: REVIEW_CODES.NEWER_VERSION_FIELD,
      entity: 'missions',
      ref: `m1${'y'.repeat(REVIEW_TEXT_LIMIT - 2)}`,
      detail: { field: 'ab', max: 200, flag: true, nothing: null },
    })
    expect(JSON.stringify(report.items)).not.toMatch(/\\u0000/)
  })

  it('dos avisos que solo se distinguen por caracteres de control cuentan como uno', () => {
    const report = new ReviewReport()
    report.add(REVIEW_CODES.TEXT_CLIPPED, 'class', null, { field: 'name', max: 200 })
    report.add(REVIEW_CODES.TEXT_CLIPPED, 'class', null, { field: 'na\u0000me', max: 200 })
    expect(report.items).toHaveLength(1)
  })

  it('un rechazo también llega limpio', () => {
    const error = new ImportRejectedError(REJECT_CODES.FIELD_UNKNOWN, 'class', 'r\u0000', {
      path: `settings.\u0000${'k'.repeat(500)}`,
    })
    expect(error.ref).toBe('r')
    expect(error.detail?.path).toBe(`settings.${'k'.repeat(REVIEW_TEXT_LIMIT - 'settings.'.length)}`)
    expect(error.message).not.toContain('\u0000')
  })
})

describe('tope de avisos', () => {
  it('guarda los primeros con su detalle y del resto solo cuántos hay de cada código', () => {
    const report = new ReviewReport()
    for (let i = 0; i < REVIEW_ITEMS_LIMIT + 120; i++) {
      report.add(REVIEW_CODES.TEXT_CLIPPED, 'enigmas', `e${i}`, { field: 'title', max: 200 })
    }
    for (let i = 0; i < 30; i++) report.add(REVIEW_CODES.VALUE_ADJUSTED, 'hints', `h${i}`, { field: 'cost' })
    // Repetidos pasado el tope: no cuentan otra vez.
    report.add(REVIEW_CODES.VALUE_ADJUSTED, 'hints', 'h0', { field: 'cost' })
    report.add(REVIEW_CODES.TEXT_CLIPPED, 'enigmas', 'e0', { field: 'title', max: 200 })

    expect(report.items).toHaveLength(REVIEW_ITEMS_LIMIT + 1)
    expect(report.items.slice(0, REVIEW_ITEMS_LIMIT).every(i => i.code === REVIEW_CODES.TEXT_CLIPPED)).toBe(true)
    expect(report.items.at(-1)).toEqual({
      code: REVIEW_CODES.REPORT_TRUNCATED,
      entity: null,
      ref: null,
      detail: { omitted: 150, text_clipped: 120, value_adjusted: 30 },
    })
  })

  it('sin pasar del tope no hay aviso de omitidos', () => {
    const report = new ReviewReport()
    for (let i = 0; i < REVIEW_ITEMS_LIMIT; i++) report.add(REVIEW_CODES.TEXT_CLIPPED, 'enigmas', `e${i}`)
    expect(report.items).toHaveLength(REVIEW_ITEMS_LIMIT)
    expect(report.items.some(i => i.code === REVIEW_CODES.REPORT_TRUNCATED)).toBe(false)
  })

  it('12 000 enigmas recortados dejan un informe pequeño', () => {
    const report = new ReviewReport()
    for (let i = 0; i < 12_000; i++) {
      report.add(REVIEW_CODES.TEXT_CLIPPED, 'enigmas', `e${i}`, { field: 'title', max: 200 })
      report.add(REVIEW_CODES.TEXT_CLIPPED, 'enigmas', `e${i}`, { field: 'description', max: 50_000 })
    }
    expect(report.items).toHaveLength(REVIEW_ITEMS_LIMIT + 1)
    expect(report.items.at(-1)?.detail).toEqual({ omitted: 24_000 - REVIEW_ITEMS_LIMIT, text_clipped: 24_000 - REVIEW_ITEMS_LIMIT })
    expect(JSON.stringify(report.items).length).toBeLessThan(100_000)
  })
})

describe('juntar informes', () => {
  it('addAll añade los avisos de otro informe con el tope de este, y sigue contando sus omitidos', () => {
    const other = new ReviewReport()
    for (let i = 0; i < REVIEW_ITEMS_LIMIT + 40; i++) other.add(REVIEW_CODES.TEXT_CLIPPED, 'enigmas', `e${i}`)
    const report = new ReviewReport()
    for (let i = 0; i < 10; i++) report.add(REVIEW_CODES.VALUE_ADJUSTED, 'shop', `s${i}`, { field: 'price' })
    report.addAll(other.items)
    // Uno más después de juntar: va delante del aviso de omitidos, si aún cabe; si no, se cuenta.
    report.add(REVIEW_CODES.BADGE_EXTRA, 'badges', 'b1')

    expect(report.items).toHaveLength(REVIEW_ITEMS_LIMIT + 1)
    expect(report.items.slice(0, 10).every(i => i.code === REVIEW_CODES.VALUE_ADJUSTED)).toBe(true)
    expect(report.items.at(-1)).toEqual({
      code: REVIEW_CODES.REPORT_TRUNCATED,
      entity: null,
      ref: null,
      // 10 del primero + 500 del otro no caben en 500: 10 del otro se omiten aquí, y 40 ya venían omitidos.
      detail: { omitted: 10 + 40 + 1, text_clipped: 50, badge_extra: 1 },
    })
  })

  it('con sitio de sobra, lo que se añade después sigue delante del aviso de omitidos', () => {
    const other = new ReviewReport()
    for (let i = 0; i < REVIEW_ITEMS_LIMIT + 3; i++) other.add(REVIEW_CODES.TEXT_CLIPPED, 'enigmas', `e${i}`)
    const report = new ReviewReport()
    report.addAll(other.items.slice(-1))
    report.add(REVIEW_CODES.BADGE_EXTRA, 'badges', 'b1')
    expect(report.items.map(i => i.code)).toEqual([REVIEW_CODES.BADGE_EXTRA, REVIEW_CODES.REPORT_TRUNCATED])
    expect(report.items[1]!.detail).toEqual({ omitted: 3, text_clipped: 3 })
  })
})

describe('tope de avisos al leer un archivo', () => {
  it('un archivo con cientos de enigmas recortados da un informe con tope', () => {
    const enigmas = Array.from({ length: 400 }, (_, i) => ({
      title: 't'.repeat(250),
      description: null,
      objectives: [],
      isOptional: false,
      xpReward: 10,
      coinReward: 0,
      manaReward: 0,
      orderIndex: i,
    }))
    const snapshot: ClassSnapshot = {
      class: {
        name: 'Clase',
        narrative: null,
        schedule: null,
        backgroundImage: null,
        subject: null,
        language: null,
        educationLevel: null,
        province: null,
        settings: {},
        levelConfig: null,
        rankingConfig: null,
        scheduleConfig: null,
      },
      guide: null,
      shopItems: [],
      behaviors: [],
      missions: [
        { id: 'm1', title: 'Una', description: null, status: 'activa', rarity: 'comun', deadline: null, backgroundImage: null, orderIndex: 0, enigmas, hints: [], documents: [], badge: null },
        { id: 'm2', title: 'Otra', description: null, status: 'activa', rarity: 'comun', deadline: null, backgroundImage: null, orderIndex: 1, enigmas, hints: [], documents: [], badge: null },
      ],
      prerequisites: [],
      files: [],
    }
    const files = exportEntries(serializeSnapshot(snapshot, { locale: 'es', files: new Map() }))
    const { report, snapshot: read } = parseExport(files, { isPlatformUrl: () => false })
    expect(read.missions.flatMap(m => m.enigmas)).toHaveLength(800)
    expect(report).toHaveLength(REVIEW_ITEMS_LIMIT + 1)
    expect(report.at(-1)).toEqual({
      code: REVIEW_CODES.REPORT_TRUNCATED,
      entity: null,
      ref: null,
      detail: { omitted: 800 - REVIEW_ITEMS_LIMIT, text_clipped: 800 - REVIEW_ITEMS_LIMIT },
    })
  })
})
