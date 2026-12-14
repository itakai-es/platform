import { describe, it, expect } from 'vitest'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  CLASS_EDUCATION_LEVELS,
  CLASS_SUBJECTS,
  CLASS_SUBJECTS_BY_LEVEL,
  SPANISH_PROVINCES,
  isKnownEducationLevel,
  isKnownProvince,
  isKnownSubject,
} from '../../src/utils/class-metadata.js'

/**
 * Las listas cerradas de los metadatos de una clase, las de la API y las de la
 * pantalla (`app/app/utils/class-metadata.ts`): al importar una clase, la API
 * quita lo que no está en las suyas, así que tienen que ser las mismas que
 * ofrece el selector. Si la app no está al lado (el contenedor de la API solo
 * tiene la API), la comparación se salta.
 */

const APP_FILE = fileURLToPath(new URL('../../../app/app/utils/class-metadata.ts', import.meta.url))
const values = (options: { value: string }[]) => options.map(o => o.value)

describe.skipIf(!existsSync(APP_FILE))('metadatos de clase: paridad entre la API y el navegador', () => {
  it('los mismos niveles, asignaturas y provincias', async () => {
    const app = await import(APP_FILE)
    expect(values(app.CLASS_EDUCATION_LEVELS)).toEqual([...CLASS_EDUCATION_LEVELS])
    expect(values(app.CLASS_SUBJECTS)).toEqual([...CLASS_SUBJECTS])
    expect(values(app.SPANISH_PROVINCES)).toEqual([...SPANISH_PROVINCES])
    expect(Object.keys(app.CLASS_SUBJECTS_BY_LEVEL)).toEqual(Object.keys(CLASS_SUBJECTS_BY_LEVEL))
    for (const [level, subjects] of Object.entries(app.CLASS_SUBJECTS_BY_LEVEL as Record<string, { value: string }[]>)) {
      expect(values(subjects), level).toEqual([...CLASS_SUBJECTS_BY_LEVEL[level]!])
    }
  })
})

describe('metadatos de clase: qué se puede elegir', () => {
  it('un nivel y una provincia, de su lista; la asignatura, de las de su nivel o, sin él, de cualquiera', () => {
    expect(isKnownEducationLevel('Bachillerato')).toBe(true)
    expect(isKnownEducationLevel('ESO')).toBe(false)
    expect(isKnownProvince('Illes Balears')).toBe(true)
    expect(isKnownProvince('Baleares')).toBe(false)
    expect(isKnownSubject('Latín', 'Bachillerato')).toBe(true)
    expect(isKnownSubject('Crecimiento en Armonía', 'Bachillerato')).toBe(false)
    expect(isKnownSubject('Crecimiento en Armonía', null)).toBe(true)
    expect(isKnownSubject('Historia', null)).toBe(false)
    expect(isKnownSubject('Otra', 'FP Básica')).toBe(true)
  })
})
