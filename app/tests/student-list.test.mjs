/**
 * Pruebas de utils/student-list.ts (la lista de alumnado de «Crear cuentas»).
 * Dentro de itakai-app-dev:
 *   node --experimental-network-imports --test /app/tests/student-list.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

const { isValidUsername, parseStudentList } = await import(
  'http://localhost:4000/_nuxt/utils/student-list.ts'
)

const HEADERS = {
  headerNames: ['Nombre', 'nombre', 'name'],
  usernameHeaders: ['Usuario', 'usuario', 'username'],
}

/** La lista del alumnado que exporta MyClassGame (como api/tests/fixtures/myclassgame/alumnado.csv). */
const MCG_CSV = [
  'id,alias,name,email,level,XP,HP',
  'JLqFMAr3T4C7WrZYn,Gaviota,Ana Inventada,,2,320,12',
  'DhmPcByNnj84yNg37,Ancla,Bruno Ficticio,,1,220,11',
  '2Nd2v5mCxsHiFCxvL,Brújula,Carla Ejemplo,,0,120,10',
  '',
].join('\n')

test('la lista de MyClassGame: el nombre de su columna y el alias solo si vale como usuario', () => {
  const rows = parseStudentList(MCG_CSV, { fromFile: true, ...HEADERS })
  assert.deepEqual(rows, [
    { name: 'Ana Inventada', username: 'gaviota' },
    { name: 'Bruno Ficticio', username: 'ancla' },
    // «brújula» lleva tilde: no vale, y la API propone uno.
    { name: 'Carla Ejemplo' },
  ])
})

test('la misma lista pegada (sin subirla) también se lee por su cabecera', () => {
  const rows = parseStudentList(MCG_CSV, HEADERS)
  assert.equal(rows.length, 3)
  assert.equal(rows[0].name, 'Ana Inventada')
})

test('la cabecera manda aunque el nombre no vaya en la primera columna', () => {
  const rows = parseStudentList('Usuario;Nombre\nana.g;Ana García\n;Luis Pérez', {
    fromFile: true,
    ...HEADERS,
  })
  assert.deepEqual(rows, [{ name: 'Ana García', username: 'ana.g' }, { name: 'Luis Pérez' }])
})

test('la plantilla de siempre: nombre y usuario', () => {
  const rows = parseStudentList('﻿Nombre;Usuario\r\nAna García;\r\nLuis Pérez;luis.p\r\n', {
    fromFile: true,
    ...HEADERS,
  })
  assert.deepEqual(rows, [{ name: 'Ana García' }, { name: 'Luis Pérez', username: 'luis.p' }])
})

test('sin cabecera, el nombre en la primera columna y el usuario en la segunda', () => {
  assert.deepEqual(parseStudentList('Ana García\tana.g\nLuis Pérez', HEADERS), [
    { name: 'Ana García', username: 'ana.g' },
    { name: 'Luis Pérez' },
  ])
  // Pegado, la coma es parte del nombre.
  assert.deepEqual(parseStudentList('García, Ana', HEADERS), [{ name: 'García, Ana' }])
})

test('el usuario, con la regla de la API', () => {
  assert.equal(isValidUsername('gaviota'), true)
  assert.equal(isValidUsername('ana.g.k7'), true)
  assert.equal(isValidUsername('ab'), false)
  assert.equal(isValidUsername('Gaviota'), false)
  assert.equal(isValidUsername('brújula'), false)
  assert.equal(isValidUsername('.ana'), false)
  assert.equal(isValidUsername('a'.repeat(31)), false)
})
