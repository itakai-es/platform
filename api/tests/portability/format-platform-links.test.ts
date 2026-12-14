import { describe, it, expect, vi } from 'vitest'
import type { StorageSettings } from '../../src/modules/settings/settings.types.js'

/**
 * Un documento de tipo enlace del archivo de una clase que apunta a un fichero
 * de la plataforma de destino no entra: abriría ese fichero sin pasar por el
 * acceso a su misión (los documentos de otra clase, las entregas del
 * alumnado). Con el almacenamiento externo (S3/R2) esas direcciones son
 * absolutas, así que el lector las reconoce con la configuración de la
 * instalación (`platformUrlCheck`), también disfrazadas. Sin esa
 * comprobación, `parseExport` no lee nada.
 */

const settings: StorageSettings = {
  driver: 's3',
  s3: {
    endpoint: 'https://ejemplo.r2.cloudflarestorage.com',
    region: 'auto',
    bucket: 'itakai',
    accessKeyId: 'clave',
    secretAccessKey: 'secreto',
    publicBaseUrl: 'https://ficheros.ejemplo.es',
    forcePathStyle: true,
  },
}

vi.mock('../../src/modules/settings/settings.service.js', () => ({
  getStorageSettings: vi.fn(async () => settings),
}))

const { parseExport, platformUrlCheck } = await import('../../src/modules/portability/format/parse.js')
const { REVIEW_CODES } = await import('../../src/modules/portability/report.js')
const { entries, snapshot, FILE_INFO, LINK, NOW } = await import('./format-fixture.js')

/** El archivo de prueba con su documento de tipo enlace apuntando a `url`. */
const withLink = (url: string) =>
  entries(snapshot(), { files: new Map([...FILE_INFO, ['f4', { kind: 'link', url }]]) })

describe('enlaces de documento a la propia plataforma', () => {
  it('`platformUrlCheck` reconoce cualquier fichero de la plataforma, público o privado', async () => {
    const isPlatformUrl = await platformUrlCheck()
    for (const url of [
      'https://ficheros.ejemplo.es/documents/apuntes.pdf',
      'https://ficheros.ejemplo.es/submissions/trabajo.pdf',
      'https://ficheros.ejemplo.es/covers/portada.png',
      'https://ejemplo.r2.cloudflarestorage.com/itakai/documents/apuntes.pdf',
      '/uploads/documents/apuntes.pdf',
      '/uploads/covers/portada.png',
    ]) {
      expect(isPlatformUrl(url), url).toBe(true)
    }
    for (const url of [LINK, 'https://otro.ejemplo.es/documents/apuntes.pdf']) {
      expect(isPlatformUrl(url), url).toBe(false)
    }
  })

  it('se quitan, también disfrazados, y van al informe', async () => {
    const isPlatformUrl = await platformUrlCheck()
    for (const url of [
      'https://ficheros.ejemplo.es/documents/apuntes.pdf',
      'https://ficheros.ejemplo.es/submissions/trabajo.pdf',
      'https://ficheros.ejemplo.es/covers/portada.png',
      'https://ejemplo.r2.cloudflarestorage.com/itakai/submissions/trabajo.pdf',
      // El servidor en mayúsculas, el camino con `./` o `../`, o codificado.
      'https://FICHEROS.ejemplo.es/documents/apuntes.pdf',
      'https://ficheros.ejemplo.es/./documents/apuntes.pdf',
      'https://ficheros.ejemplo.es/covers/../submissions/trabajo.pdf',
      'https://ficheros.ejemplo.es/docu%6Dents/apuntes.pdf',
      'https://ficheros.ejemplo.es/documents/apuntes.pdf?descarga=1#p2',
    ]) {
      const { snapshot: s, report } = parseExport(withLink(url), { now: NOW, isPlatformUrl })
      expect(s.missions[0]!.documents.map(d => d.name), url).toEqual(['Apuntes'])
      expect(s.files.map(f => f.id), url).toEqual(['f5'])
      expect(report, url).toEqual([
        { code: REVIEW_CODES.DOCUMENT_LINK_TO_SOURCE, entity: 'documents', ref: 'd2', detail: { field: 'fileUrl' } },
      ])
    }

    // Un enlace de fuera sigue entrando.
    const outside = parseExport(withLink(LINK), { now: NOW, isPlatformUrl })
    expect(outside.report).toEqual([])
    expect(outside.snapshot.missions[0]!.documents.map(d => [d.name, d.fileUrl])).toEqual([
      ['Apuntes', 'f2'],
      ['Lectura', 'f4'],
    ])
  })

  it('sin `isPlatformUrl` no se lee nada', () => {
    expect(() => parseExport(withLink(LINK), undefined as never)).toThrow(/isPlatformUrl/)
    expect(() => parseExport(withLink(LINK), { now: NOW } as never)).toThrow(/isPlatformUrl/)
  })
})
