/**
 * Una clase de prueba para el formato v1, sin base de datos: la instantánea con
 * todo, lo que diría el exportador de cada fichero y ayudantes para escribirla
 * en el formato y retocar sus JSON. La usan las pruebas de tests/portability.
 */

import { exportEntries, serializeSnapshot } from '../../src/modules/portability/format/serialize.js'
import type { ExportFileInfo } from '../../src/modules/portability/format/v1.js'
import type { ClassSnapshot, FileRef } from '../../src/modules/portability/snapshot.js'
import { scheduleConfigSchema } from '../../src/modules/teachers/schedule-config.schema.js'
import { resolveClassSettings } from '../../src/utils/class-settings.js'
import { resolveLevelConfig } from '../../src/utils/level-config.js'
import { resolveRankingConfig } from '../../src/utils/ranking-config.js'

export const NOW = new Date('2027-01-10T12:00:00.000Z')
export const DEADLINE = new Date('2031-05-20T10:00:00.000Z')
export const UPLOADED = new Date('2030-01-15T08:30:00.000Z')
export const LINK = 'https://example.invalid/lectura'
export const EXPORT_ID = '5c1b2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d'

export const FILE_INFO = new Map<FileRef, ExportFileInfo | null>([
  ['f1', { kind: 'file', sha256: 'a'.repeat(64), size: 1234, ext: 'png', mimeType: 'image/png', originalName: null, missing: false }],
  ['f2', { kind: 'file', sha256: 'b'.repeat(64), size: 2048, ext: 'pdf', mimeType: 'application/pdf', originalName: 'apuntes.pdf', missing: false }],
  ['f3', { kind: 'file', sha256: 'c'.repeat(64), size: 300, ext: 'svg', mimeType: 'image/svg+xml', originalName: null, missing: false }],
  ['f4', { kind: 'link', url: LINK }],
  ['f5', { kind: 'static', path: '/app/ayuda/portada.svg' }],
])

export const SCHEDULE = scheduleConfigSchema.parse([
  {
    freq: 'weekly',
    interval: 1,
    weekdays: [1, 3],
    start: '09:00',
    end: '10:00',
    startDate: '2026-09-08',
    ends: { type: 'never' },
    overrides: { '2026-10-12': 'off' },
  },
])

/** Una clase con todo, con la configuración ya como la deja el formato (resuelta). */
export function snapshot(): ClassSnapshot {
  const enigma = (title: string, orderIndex: number, isOptional = false) => ({
    title,
    description: `Descripción de ${title}`,
    objectives: ['Leer', 'Resumir'],
    isOptional,
    xpReward: 30,
    coinReward: 5,
    manaReward: 1,
    orderIndex,
  })
  return {
    class: {
      name: 'Clase de prueba',
      narrative: 'Una historia',
      schedule: 'Lunes y miércoles',
      backgroundImage: 'f1',
      subject: 'Historia',
      language: 'Castellano',
      educationLevel: 'ESO',
      province: 'Madrid',
      settings: resolveClassSettings({ mana: false }) as never,
      levelConfig: resolveLevelConfig({
        mode: 'custom',
        baseXp: 100,
        exponent: 1.2,
        cap: 5,
        levelXp: [100, 200, 300, 400],
        tiers: [{ fromLevel: 1, toLevel: 5, title: 'Aprendiz', color: '#123456' }],
      }) as never,
      rankingConfig: resolveRankingConfig({ types: ['xp', 'missions'], mode: 'top', topN: 3, compare: true }) as never,
      scheduleConfig: SCHEDULE as never,
    },
    guide: { content: 'La guía' },
    shopItems: [
      { name: 'Pluma', description: '', price: 5, active: true, kind: 'reward', manaCost: 0, usage: 'single', lifeRestore: 0 },
      { name: 'Poder', description: 'Vuela', price: 30, active: false, kind: 'power', manaCost: 2, usage: 'single', lifeRestore: 1 },
    ],
    behaviors: [
      { kind: 'negative', name: 'Interrumpe', description: '', xpDelta: 0, coinDelta: 0, manaDelta: 0, lifeDelta: 1 },
    ],
    missions: [
      {
        id: 'm1',
        title: 'Primera',
        description: 'La de entrada',
        status: 'activa',
        rarity: 'epica',
        deadline: null,
        backgroundImage: 'f1',
        orderIndex: 0,
        enigmas: [enigma('A', 0, true), enigma('B', 1)],
        hints: [
          { content: 'Mira el mapa', orderIndex: 0, costType: 'coins', cost: 5 },
          { content: 'Cuenta los pasos', orderIndex: 1, costType: 'xp', cost: 10 },
          { content: 'La respuesta empieza por A', orderIndex: 2, costType: 'percent', cost: 20 },
        ],
        documents: [
          { name: 'Apuntes', description: null, fileUrl: 'f2', fileName: 'apuntes.pdf', fileSize: 2048, mimeType: 'application/pdf', tags: ['lectura'], orderIndex: 0, uploadedAt: UPLOADED },
          { name: 'Lectura', description: 'Fuera', fileUrl: 'f4', fileName: 'Lectura', fileSize: 0, mimeType: 'text/html', tags: [], orderIndex: 1, uploadedAt: UPLOADED },
        ],
        badge: { name: 'Cartógrafa', description: null, imageUrl: 'f3', rarity: 'epic', category: 'missions' },
      },
      {
        id: 'm2',
        title: 'Segunda',
        description: null,
        status: 'bloqueada',
        rarity: 'comun',
        deadline: DEADLINE,
        backgroundImage: 'f5',
        orderIndex: 1,
        enigmas: [enigma('C', 0)],
        hints: [],
        documents: [],
        badge: null,
      },
      {
        id: 'm3',
        title: 'Tercera',
        description: null,
        status: 'activa',
        rarity: 'rara',
        deadline: null,
        backgroundImage: null,
        orderIndex: 2,
        enigmas: [enigma('D', 0)],
        hints: [],
        documents: [],
        badge: null,
      },
    ],
    prerequisites: [
      { missionId: 'm3', requiredMissionId: 'm1' },
      { missionId: 'm3', requiredMissionId: 'm2' },
    ],
    files: [
      { id: 'f1', url: '/uploads/covers/portada.png' },
      { id: 'f2', url: '/uploads/documents/apuntes.pdf' },
      { id: 'f3', url: '/uploads/badges/insignia.svg' },
      { id: 'f4', url: LINK },
      { id: 'f5', url: '/app/ayuda/portada.svg' },
    ],
  }
}

export type Entries = Record<string, string>
export type Json = any // eslint-disable-line @typescript-eslint/no-explicit-any

export function entries(
  snap: ClassSnapshot = snapshot(),
  meta: Partial<Parameters<typeof serializeSnapshot>[1]> = {}
): Entries {
  return exportEntries(
    serializeSnapshot(snap, {
      locale: 'es',
      files: FILE_INFO,
      exportId: EXPORT_ID,
      exportedAt: new Date('2027-01-01T00:00:00.000Z'),
      appVersion: '0.9.0',
      ...meta,
    })
  )
}

/** `files` con el JSON `name` cambiado por `change`. */
export function edit(files: Entries, name: string, change: (json: Json) => Json | void): Entries {
  const json = JSON.parse(files[name]!)
  const replaced = change(json)
  return { ...files, [name]: JSON.stringify(replaced === undefined ? json : replaced) }
}

/** `files` con `rows` más en `entity`, y el recuento del manifiesto al día. */
export function addRows(files: Entries, entity: string, countKey: string, ...rows: Json[]): Entries {
  const withRows = edit(files, `data/${entity}.json`, list => {
    list.push(...rows)
  })
  return edit(withRows, 'manifest.json', m => {
    m.counts[countKey] += rows.length
  })
}

