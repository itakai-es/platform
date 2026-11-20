import { describe, it, expect } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { API_VERSION, readApiVersion } from '../../src/config/version.js'

/**
 * `GET /` dice la versión de la API. Sale del `package.json` de la API, leído
 * relativo a `src/config/version.ts`: si alguien mueve el fichero o cambia la
 * imagen de Docker y deja de encontrarlo, esto lo dice.
 */
describe('versión de la API', () => {
  it('es la del package.json de la API', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
    expect(API_VERSION).toBe(pkg.version)
    expect(API_VERSION).toMatch(/^\d+\.\d+\.\d+/)
  })

  it('sin package.json o sin versión, «unknown» en vez de romper el arranque', () => {
    const dir = mkdtempSync(join(tmpdir(), 'itakai-version-'))
    expect(readApiVersion(pathToFileURL(join(dir, 'no-existe.json')))).toBe('unknown')

    const sinVersion = join(dir, 'package.json')
    writeFileSync(sinVersion, JSON.stringify({ name: 'x' }))
    expect(readApiVersion(pathToFileURL(sinVersion))).toBe('unknown')

    writeFileSync(sinVersion, '{ esto no es JSON')
    expect(readApiVersion(pathToFileURL(sinVersion))).toBe('unknown')
  })
})
