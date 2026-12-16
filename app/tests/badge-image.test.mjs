/**
 * Pruebas de utils/badge-image.ts: qué imagen se lleva «Crear una parecida».
 * Solo las de la plataforma y las del frontend; una de fuera (guardada antes
 * de que la API las rechazara) haría fallar la insignia nueva, así que se deja
 * sin poner.
 *
 * El front no tiene un ejecutor de pruebas: los módulos son puros y se importan ya
 * compilados del servidor de desarrollo. Dentro de itakai-app-dev:
 *   node --experimental-network-imports --test /app/tests/badge-image.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { isReusableBadgeImage } = await import('http://localhost:4000/_nuxt/utils/badge-image.ts')

test('las subidas a la plataforma y las del frontend se reutilizan', () => {
  for (const url of [
    '/uploads/badges/insignia.png',
    '/uploads/ai-generated/imagen.svg',
    '/badges/trono-olimpo.svg',
  ]) {
    assert.equal(isReusableBadgeImage(url), true, url)
  }
})

test('una de fuera, o ninguna, no', () => {
  for (const url of [
    'http://192.0.2.10:3003/uploads/badges/vieja.png',
    'https://otro.invalid/insignia.png',
    '//otro.invalid/uploads/x.png',
    'data:image/png;base64,AAAA',
    'uploads/badges/sin-barra.png',
    '',
    null,
    undefined,
  ]) {
    assert.equal(isReusableBadgeImage(url), false, String(url))
  }
})
