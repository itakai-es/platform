/**
 * Pruebas de utils/import-upload.ts (subir el archivo de una clase por trozos) y
 * de utils/import-report.ts (su informe de revisión). Dentro de itakai-app-dev:
 *   node --experimental-network-imports --test /app/tests/import-upload.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

const {
  IMPORT_MAX_BYTES,
  MCG_MAX_BYTES,
  announcedPercent,
  chunkRange,
  importFileKind,
  importMaxBytes,
  pendingChunks,
  uploadPercent,
} = await import('http://localhost:4000/_nuxt/utils/import-upload.ts')

const { groupReport, noticeCount, omittedCount, reportForMode, reviewCount, reviewGroupOf } =
  await import('http://localhost:4000/_nuxt/utils/import-report.ts')

const MiB = 1024 * 1024

test('el tipo de archivo, por su extensión y sin distinguir mayúsculas', () => {
  assert.equal(importFileKind('itakai-mi-clase-2026-12-14.zip'), 'zip')
  assert.equal(importFileKind('MCG_backup_#Clase_20261020112104.JSON'), 'json')
  assert.equal(importFileKind('alumnado.CSV'), 'csv')
  assert.equal(importFileKind('notas.xlsx'), null)
  assert.equal(importFileKind('sin-extension'), null)
  assert.equal(importFileKind('copia.zip.exe'), null)
})

test('los topes: 2 GiB el ZIP y 16 MiB la copia de MyClassGame', () => {
  assert.equal(IMPORT_MAX_BYTES, 2 * 1024 * MiB)
  assert.equal(MCG_MAX_BYTES, 16 * MiB)
  assert.equal(importMaxBytes('zip'), IMPORT_MAX_BYTES)
  assert.equal(importMaxBytes('json'), MCG_MAX_BYTES)
})

test('cada trozo mide lo que dice la API, salvo el último', () => {
  const size = 45 * MiB
  const chunk = 20 * MiB
  assert.deepEqual(chunkRange(0, chunk, size), [0, 20 * MiB])
  assert.deepEqual(chunkRange(1, chunk, size), [20 * MiB, 40 * MiB])
  assert.deepEqual(chunkRange(2, chunk, size), [40 * MiB, 45 * MiB])
  // Un archivo más pequeño que un trozo va entero en el primero.
  assert.deepEqual(chunkRange(0, chunk, 1234), [0, 1234])
  // Fuera de rango, vacío y sin pasar del final.
  assert.deepEqual(chunkRange(5, chunk, size), [size, size])
})

test('los trozos que faltan, para seguir una subida cortada', () => {
  assert.deepEqual(pendingChunks(4, []), [0, 1, 2, 3])
  assert.deepEqual(pendingChunks(4, [0, 2]), [1, 3])
  assert.deepEqual(pendingChunks(3, [2, 1, 0, 1]), [])
})

test('el avance cuenta los bytes de los trozos recibidos', () => {
  const size = 45 * MiB
  const chunk = 20 * MiB
  assert.equal(uploadPercent([], chunk, size), 0)
  assert.equal(uploadPercent([0], chunk, size), 44)
  // El último trozo es corto: no pesa lo mismo que los demás.
  assert.equal(uploadPercent([2], chunk, size), 11)
  assert.equal(uploadPercent([0, 1, 2, 2], chunk, size), 100)
  assert.equal(uploadPercent([], chunk, 0), 100)
})

test('se anuncia de 10 en 10', () => {
  assert.equal(announcedPercent(0), 0)
  assert.equal(announcedPercent(9), 0)
  assert.equal(announcedPercent(44), 40)
  assert.equal(announcedPercent(100), 100)
  assert.equal(announcedPercent(130), 100)
})

// ---- El informe ----

const item = (code, detail = null, extra = {}) => ({
  code,
  entity: null,
  ref: null,
  detail,
  ...extra,
})

test('cada código en su grupo; uno desconocido, para revisar', () => {
  assert.equal(reviewGroupOf('deadline_past'), 'review')
  assert.equal(reviewGroupOf('file_missing_in_archive'), 'review')
  assert.equal(reviewGroupOf('mcg_completion_bonus'), 'review')
  assert.equal(reviewGroupOf('mcg_hp_scaled'), 'adjusted')
  assert.equal(reviewGroupOf('format_upgraded'), 'adjusted')
  assert.equal(reviewGroupOf('mcg_students_not_imported'), 'skipped')
  assert.equal(reviewGroupOf('newer_version_field'), 'skipped')
  assert.equal(reviewGroupOf('algo_de_una_version_futura'), 'review')
})

test('como clase nueva no cuentan las fechas ya pasadas; al restaurar, sí', () => {
  const report = [
    item('deadline_past', { deadline: '2026-01-10T00:00:00.000Z' }),
    item('team_mission'),
  ]
  assert.deepEqual(
    reportForMode(report, 'new').map(i => i.code),
    ['team_mission']
  )
  assert.deepEqual(
    reportForMode(report, 'restore').map(i => i.code),
    ['deadline_past', 'team_mission']
  )
  assert.equal(reportForMode(report, null).length, 2)
})

test('el recuento suma los avisos que no han cabido en el informe', () => {
  const report = [
    item('text_clipped', { field: 'title', max: 200 }),
    item('team_mission'),
    item('report_truncated', { omitted: 37, text_clipped: 37 }),
  ]
  assert.equal(omittedCount(report), 37)
  assert.equal(noticeCount(report), 39)
  assert.equal(reviewCount(report), 39)
  assert.equal(reviewCount([]), 0)
  assert.equal(omittedCount([item('report_truncated', { omitted: 'x' })]), 0)
})

test('por revisar cuenta solo el grupo «Para revisar», también entre los omitidos', () => {
  const report = [
    item('mcg_completion_bonus', { xp: 50, missions: 3, total: 150 }),
    item('mcg_hp_scaled', { points: 1, iniHP: 12, lives: 8 }),
    item('mcg_students_not_imported', { count: 45 }),
    item('report_truncated', { omitted: 12, mcg_hp_scaled: 10, deadline_past: 2 }),
  ]
  assert.equal(noticeCount(report), 15)
  assert.equal(reviewCount(report), 3)
})

test('se agrupa en orden y se juntan los avisos que solo cambian de fila', () => {
  const report = [
    item('mcg_students_not_imported', { count: 45 }),
    item('mcg_hp_scaled', { points: 1, iniHP: 12, lives: 8 }, { entity: 'behaviors', ref: 'a' }),
    item('text_clipped', { field: 'title', max: 200 }, { entity: 'enigmas', ref: 'e1' }),
    item('text_clipped', { max: 200, field: 'title' }, { entity: 'enigmas', ref: 'e2' }),
    item('text_clipped', { field: 'title', max: 200 }, { entity: 'missions', ref: 'm1' }),
    item('mcg_hp_scaled', { points: 2, iniHP: 12, lives: 17 }, { entity: 'behaviors', ref: 'b' }),
    item('report_truncated', { omitted: 3 }),
  ]
  const groups = groupReport(report)
  assert.deepEqual(
    groups.map(g => g.key),
    ['review', 'adjusted', 'skipped']
  )
  const [review, adjusted, skipped] = groups
  assert.equal(review.count, 3)
  assert.deepEqual(
    review.items.map(e => [e.item.entity, e.times]),
    [
      ['enigmas', 2],
      ['missions', 1],
    ]
  )
  assert.equal(adjusted.items.length, 2)
  assert.equal(skipped.items[0].item.detail.count, 45)
  assert.deepEqual(groupReport([item('report_truncated', { omitted: 3 })]), [])
})
