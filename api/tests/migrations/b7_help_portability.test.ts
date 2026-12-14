import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import {
  OLD_WORDS,
  apply,
  findRow,
  insertAll,
  parseInserts,
  parseUpdates,
  prose,
  readMigration,
  seedThrough,
  type Row,
} from '../helpers/help-migration.js'
import { CLASS_ACTION_LEVEL } from '../../src/utils/class-access.js'
import { MISSION_COMPLETION_BONUS } from '../../src/utils/xp-calculator.js'
import { FORMAT_LIMITS } from '../../src/modules/portability/format/v1.js'
import { IMPORT_LIMITS } from '../../src/modules/portability/import-files.js'
import { MCG_LIMITS } from '../../src/modules/portability/myclassgame/detect.js'
import { EXPORT_TTL_HOURS, TRANSFER_DAILY_LIMIT } from '../../src/modules/transfers/transfer-limits.js'

/**
 * Red para la ayuda del bloque 7 (C1, C2 y C3, entrega 10): tres guías nuevas
 * del profesorado (exportar una clase, importarla o restaurarla desde un
 * archivo y pasarla desde MyClassGame) y las correcciones de lo que el bloque
 * ha dejado corto. Cada INSERT solo crea lo que no existe y cae al final de su
 * categoría; cada UPDATE solo toca un campo que siga con el texto de serie, así
 * que lo editado desde el panel se respeta. Sin base de datos: se leen los SQL
 * y se aplican sobre filas en memoria, con la misma semántica que el SQL.
 *
 * El texto de serie de los artículos que se corrigen es el de la 0.9.0
 * (20261121130000_help_v090_content), que los reescribió con sus imágenes: esa
 * migración cambia el cuerpo solo si sigue como antes (por su md5), y aquí se
 * aplica igual. Las cifras que cuentan las guías (las 48 horas, los topes de
 * tamaño, el bonus de cada misión…) se comprueban contra las constantes del
 * código: si cambian, esta prueba avisa de que la ayuda miente.
 */

const NAME = '20261215100000_b7_help_portability'
const migration = readMigration(NAME)
const inserts = parseInserts(migration)
const updates = parseUpdates(migration)

/** Las de ayuda que van después de la cadena de `seedThrough` y antes de la 0.9.0, en su orden. */
const BEFORE_V090 = [
  '20261024309000_e3_help_mission_order',
  '20261024319000_e3_help_mission_map',
  '20261024329000_e1_help_hints_in_copies',
  '20261024339000_e3_help_map_in_templates',
  '20261024349000_e4_help_avatar_per_class',
  '20261029109000_e3_help_mission_path',
  '20261112109000_f1_help_analytics',
]

/** Lo que la 0.9.0 pone en cada artículo: su portada y su cuerpo, si el de antes tiene este md5. */
const V090 = [
  ...readMigration('20261121130000_help_v090_content').matchAll(
    /\('([a-z-]+)', '([a-z0-9-]+)', '([^']*)', '([^']*)', (\d+), '([0-9a-f]{32})', \$itakai090\$([\s\S]*?)\$itakai090\$\)/g
  ),
].map(([, category, slug, cover, , , previousHash, body]) => ({ category, slug, cover, previousHash, body }))

const md5 = (text: string) => createHash('md5').update(text).digest('hex')

/** La 0.9.0 sobre filas en memoria: la portada siempre; el cuerpo, si sigue como antes. */
function applyV090(rows: Row[]) {
  for (const media of V090) {
    const row = rows.find(r => r.category === media.category && r.slug === media.slug && r.locale === 'es')
    if (!row) continue
    row.cover = media.cover
    if (md5(row.body) === media.previousHash) row.body = media.body
  }
}

/** La ayuda de serie tal como queda justo antes de esta migración. */
function seed() {
  const rows = seedThrough(BEFORE_V090)
  applyV090(rows)
  return rows
}

function migrate(rows: Row[]) {
  return { inserted: insertAll(rows, inserts), updated: apply(rows, updates) }
}

/** La ayuda de serie después de esta migración. */
function after() {
  const rows = seed()
  migrate(rows)
  return rows
}

const EXPORT = '/ayuda/clases/exportar-una-clase-y-guardar-una-copia'
const IMPORT = '/ayuda/clases/importar-o-restaurar-una-clase-desde-un-archivo'
const MCG = '/ayuda/clases/pasar-una-clase-desde-myclassgame'
/** Un enlace en markdown a `target`, con cualquier texto. */
const linkTo = (target: string) => new RegExp(`\\]\\(${target.replace(/\//g, '\\/')}\\)`)

const body = (rows: Row[], category: string, slug: string) => findRow(rows, category, slug).body
const guide = (slug: string) => inserts.find(insert => insert.slug === slug)!.body
const words = (text: string) => text.trim().split(/\s+/).length
/** Un tamaño en bytes como lo escribe la guía: «2 GB», «50 MB». */
const size = (bytes: number) =>
  bytes >= 1024 ** 3 ? `${bytes / 1024 ** 3} GB` : `${bytes / 1024 ** 2} MB`

/** Los artículos que se corrigen, por su categoría y slug. */
const CORRECTED = [
  'cuando-algo-falla/he-borrado-algo-sin-querer',
  'clases/la-papelera-de-clases',
  'clases/crear-una-clase-desde-cero-o-desde-una-plantilla',
  'primeros-pasos/crear-tu-primera-clase',
  'clases/niveles-y-perfiles-del-profesorado',
  'clases/el-historial-de-la-clase',
  'tu-cuenta/avisos-y-recordatorios',
  'clases/duplicar-una-clase-para-el-curso-siguiente',
]

describe('migración b7_help_portability', () => {
  it('va después de las tareas de exportar e importar', () => {
    expect(NAME > '20261214101000_b7_transfer_notifications').toBe(true)
  })

  it('parte del texto vigente: la 0.9.0 reescribió los artículos que se corrigen, y aquí se lee entera', () => {
    const before = seedThrough(BEFORE_V090)
    for (const key of CORRECTED) {
      const [category, slug] = key.split('/')
      const media = V090.find(m => m.category === category && m.slug === slug)
      expect(media, key).toBeDefined()
      // Sin tocar desde el panel, la 0.9.0 cambia su cuerpo...
      expect(md5(findRow(before, category!, slug!).body), key).toBe(media!.previousHash)
      // ...y ese es el de serie del que parte esta migración.
      expect(findRow(seed(), category!, slug!).body, key).toBe(media!.body)
    }
  })

  it('solo son INSERT y UPDATE de artículos con la forma esperada, y nada más', () => {
    expect(inserts).toHaveLength(3)
    let rest = migration
    for (const statement of [...inserts, ...updates]) rest = rest.replace(statement.sql, '')
    expect(rest.replace(/^--.*$/gm, '').trim()).toBe('')
    for (const update of updates) {
      expect(update.guards).toEqual([[update.field, expect.any(String)]])
      expect(update.field).not.toBe('slug')
    }
  })

  it('nunca referencia ids, que cambian en cada instalación', () => {
    expect(migration).not.toMatch(/"id" = '/)
    expect(migration).not.toMatch(/"id" IN/)
    expect(migration).not.toMatch(/'[0-9a-f]{8}-[0-9a-f]{4}-/)
  })

  it('las guías nuevas: tres del profesorado en «Clases», con slugs libres e ilustraciones que ya existen', () => {
    expect(inserts.map(({ category, slug, audience }) => [category, slug, audience])).toEqual([
      ['clases', 'exportar-una-clase-y-guardar-una-copia', 'profesor'],
      ['clases', 'importar-o-restaurar-una-clase-desde-un-archivo', 'profesor'],
      ['clases', 'pasar-una-clase-desde-myclassgame', 'profesor'],
    ])
    expect(inserts.map(insert => insert.title)).toEqual([
      'Exportar una clase y guardar una copia',
      'Importar o restaurar una clase desde un archivo',
      'Pasar una clase desde MyClassGame',
    ])
    // Las ilustraciones de serie (las de antes de la 0.9.0, que pasó las suyas a vídeo).
    const covers = new Set(seedThrough(BEFORE_V090).map(row => row.cover))
    const rows = seed()
    for (const insert of inserts) {
      expect(rows.some(row => row.slug === insert.slug)).toBe(false)
      expect(insert.summary.trim()).not.toBe('')
      expect(covers.has(insert.cover), insert.cover).toBe(true)
    }
  })

  it('las guías nuevas van al final de «Clases», en su orden', () => {
    const rows = after()
    expect(rows.filter(row => row.category === 'clases').map(row => row.slug).slice(-3)).toEqual(
      inserts.map(insert => insert.slug)
    )
  })

  it('una guía que ya exista con ese slug se queda como está', () => {
    inserts.forEach(({ sql: _sql, ...insert }, index) => {
      const rows = seed()
      const existing: Row = { ...insert, body: 'escrito a mano desde el panel' }
      rows.push(existing)
      expect(migrate(rows).inserted[index]).toBe(0)
      expect(rows.filter(row => row.slug === insert.slug)).toEqual([existing])
    })
  })

  it('corrige los artículos previstos, cada uno protegido por su propio valor de serie', () => {
    expect(updates.map(update => `${update.category}/${update.slug}.${update.field}`)).toEqual([
      'cuando-algo-falla/he-borrado-algo-sin-querer.body',
      'clases/la-papelera-de-clases.summary',
      'clases/la-papelera-de-clases.body',
      'clases/crear-una-clase-desde-cero-o-desde-una-plantilla.body',
      'primeros-pasos/crear-tu-primera-clase.body',
      'clases/niveles-y-perfiles-del-profesorado.body',
      'clases/el-historial-de-la-clase.body',
      'tu-cuenta/avisos-y-recordatorios.body',
      'clases/duplicar-una-clase-para-el-curso-siguiente.body',
    ])
    const rows = seed()
    for (const update of updates) {
      const original = findRow(rows, update.category, update.slug)
      expect(original, `${update.category}/${update.slug}`).toBeDefined()
      expect(update.guards).toContainEqual([update.field, original[update.field]])
      expect(update.value).not.toBe(original[update.field])
    }
  })

  it('las correcciones solo añaden: lo que decía cada artículo sigue ahí, con sus imágenes', () => {
    const rows = seed()
    for (const update of updates.filter(u => u.field === 'body')) {
      const original = findRow(rows, update.category, update.slug).body
      const images = original.match(/!\[[^\]]*\]\([^)]*\)/g) ?? []
      for (const image of images) expect(update.value, update.slug).toContain(image)
      for (const heading of original.match(/^## .+$/gm) ?? []) expect(update.value, update.slug).toContain(heading)
    }
  })

  it('sobre la ayuda de serie sin editar, las guías entran y cada corrección toca una fila', () => {
    expect(migrate(seed())).toEqual({ inserted: [1, 1, 1], updated: updates.map(() => 1) })
  })

  it('volver a pasarla no cambia nada', () => {
    const rows = after()
    const snapshot = JSON.stringify(rows)
    expect(migrate(rows)).toEqual({ inserted: [0, 0, 0], updated: updates.map(() => 0) })
    expect(JSON.stringify(rows)).toBe(snapshot)
  })

  it('un artículo editado desde el panel se queda como está', () => {
    for (const update of updates) {
      const rows = seed()
      const row = findRow(rows, update.category, update.slug)
      row[update.field] = `${row[update.field]} (editado)`
      const edited = row[update.field]
      migrate(rows)
      expect(row[update.field], `${update.slug}.${update.field}`).toBe(edited)
    }
  })

  it('los enlaces de lo nuevo llevan a artículos que existen', () => {
    const rows = after()
    const existing = new Set(rows.map(row => `${row.category}/${row.slug}`))
    for (const text of [...inserts.map(i => i.body), ...updates.map(u => u.value)]) {
      for (const [, target] of text.matchAll(/\]\(\/ayuda\/([a-z0-9-]+\/[a-z0-9-]+)\)/g)) {
        expect(existing.has(target!), target).toBe(true)
      }
    }
  })

  it('las guías nuevas tienen un largo de guía, no de manual', () => {
    for (const insert of inserts) {
      const count = words(insert.body)
      expect(count, insert.slug).toBeGreaterThanOrEqual(300)
      expect(count, insert.slug).toBeLessThanOrEqual(800)
    }
  })

  it('exportar: qué lleva y qué no, dónde está el botón y cómo llega la copia', () => {
    const text = guide('exportar-una-clase-y-guardar-una-copia')
    for (const label of [
      'Exportar la clase',
      'Importar',
      'Ajustes',
      'Gestión',
      'Exportar',
      'Preparando la copia…',
      'Avisos',
      'Copia lista',
      'Descargar',
      'Mis clases',
      'Papelera',
      'Descargar copia',
      'Borrar ya',
    ]) {
      expect(text, label).toContain(`**${label}**`)
    }
    // El diseño entero, también lo que duplicar no copia; nada del alumnado.
    expect(text).toMatch(/la guía de clase, el horario y los datos generales: asignatura, nivel educativo, idioma y provincia/)
    expect(text).toMatch(/sus fechas límite, lo que pide cada una para abrirse en el \[mapa de misiones\]/)
    expect(text).toMatch(/sus documentos y su insignia/)
    expect(text).toMatch(/\*\*No lleva nada de tu alumnado\*\*/)
    expect(text).toMatch(/Tampoco el resto del profesorado, los equipos, el historial ni el código de invitación/)
    // Sin confirmar y en segundo plano, con el aviso de la API.
    expect(text).toMatch(/No hay nada que confirmar/)
    expect(text).toMatch(/en segundo plano/)
    expect(text).toMatch(/«La copia de tu clase está lista»/)
    expect(text).toMatch(linkTo('/ayuda/clases/el-historial-de-la-clase'))
    expect(text).toMatch(linkTo(IMPORT))
  })

  it('exportar: quién puede, las 48 horas, los topes, dónde guardarla y la papelera, con las cifras del código', () => {
    const text = guide('exportar-una-clase-y-guardar-una-copia')
    expect(CLASS_ACTION_LEVEL['class.export']).toBe('read')
    expect(CLASS_ACTION_LEVEL['class.export']).toBe(CLASS_ACTION_LEVEL['class.duplicate'])
    expect(text).toMatch(/también con acceso de \*\*lectura\*\*, como al duplicarla/)
    expect(text).toMatch(/Una clase archivada se exporta igual/)
    expect(text).toMatch(/solo la descarga quien la pidió, y mientras siga teniendo acceso a la clase/)
    expect(text).toContain(`**${EXPORT_TTL_HOURS} horas**`)
    expect(TRANSFER_DAILY_LIMIT).toBe(5)
    expect(text).toMatch(/una sola copia o importación a la vez, y pedir hasta cinco al día entre las dos/)
    expect(text).toMatch(/## Dónde guardarla/)
    expect(text).toMatch(/No la abras para cambiar nada dentro/)
    // La papelera: solo quien tiene la propiedad, y las copias de antes caducan.
    expect(text).toMatch(/quien tiene su propiedad todavía puede guardar su diseño/)
    expect(text).toMatch(/pulsa otra vez \*\*Descargar copia\*\* para bajarla/)
    expect(text).toMatch(/Las copias que pediste antes de enviar la clase a la papelera ya no se pueden descargar/)
    expect(text).toMatch(linkTo('/ayuda/clases/la-papelera-de-clases'))
  })

  it('importar: el botón, los tres pasos, el tope y la subida que se retoma', () => {
    const text = guide('importar-o-restaurar-una-clase-desde-un-archivo')
    for (const label of [
      'Importar',
      'Mis clases',
      'Archivo de la clase',
      'Subir y revisar',
      'Continuar la subida',
      'Lo que trae el archivo',
      'Cómo quieres traerla',
      'Crear la clase',
      'Ir a la clase',
      'Restaurar',
    ]) {
      expect(text, label).toContain(`**${label}**`)
    }
    expect(text).toMatch(/de esta misma instalación o de otra/)
    expect(text).toMatch(/ninguna de tus clases se toca: siempre se crea una nueva/)
    expect(text).toContain(`Puede pesar hasta ${size(IMPORT_LIMITS.totalBytes)}.`)
    expect(text).toMatch(/sin empezar de cero/)
    expect(text).toMatch(/«Clase importada»/)
    // La papelera devuelve más que un archivo.
    expect(text).toMatch(/\*\*Restaurar\*\* la devuelve con su alumnado y su progreso/)
    expect(text).toMatch(linkTo(MCG))
  })

  it('importar: los dos modos, cómo llega la clase y el informe', () => {
    const text = guide('importar-o-restaurar-una-clase-desde-un-archivo')
    expect(text).toMatch(/- \*\*Como clase nueva\*\*: las misiones llegan sin fecha límite, como desde una plantilla/)
    expect(text).toMatch(/- \*\*Restaurar la copia tal cual\*\*: las misiones llegan con sus fechas límite/)
    expect(text).toMatch(/Las fechas que ya han pasado salen en el informe/)
    expect(text).toMatch(/\*\*Con su nombre\*\*, tal cual, \*\*sin archivar\*\*, sin publicar como plantilla y \*\*con un código de invitación nuevo\*\*/)
    expect(text).toMatch(/\*\*Sin alumnado\*\*/)
    expect(text).toMatch(/eres la única persona de su profesorado/)
    expect(text).toMatch(/la guía de clase, el horario y los datos generales, que duplicar no copia/)
    expect(text).toMatch(/Una misión que se hacía por equipos llega como individual/)
    for (const label of ['Para revisar', 'Adaptado a ITAKAI', 'No se ha traído', 'Viene de un archivo de ITAKAI', 'Ver el informe', 'Cerrar']) {
      expect(text, label).toContain(`**${label}**`)
    }
    expect(text).toMatch(/Solo lo ves tú, y sigue ahí hasta que pulsas \*\*Cerrar\*\*/)
  })

  it('importar: los ficheros, las versiones y lo que no entra, con los topes del código', () => {
    const text = guide('importar-o-restaurar-una-clase-desde-un-archivo')
    expect(text).toMatch(/se copian en esta instalación: la clase nueva no depende ni de la original ni del archivo/)
    expect(text).toContain(`pasa de ${size(FORMAT_LIMITS.fileBytes)}, la clase llega sin él`)
    expect(text).toMatch(/Una insignia cuya imagen no pasa el control de seguridad llega sin imagen/)
    expect(text).toMatch(/un enlace a un fichero guardado en esta instalación se quita/)
    expect(text).toMatch(/\*\*De una versión anterior\*\*: se importa/)
    expect(text).toMatch(/\*\*De una versión más nueva\*\*: entra si esta instalación sabe leer su formato/)
    expect(text).toMatch(/hay que actualizar ITAKAI/)
    expect(text).toMatch(/«No se ha podido importar la clase»: no se ha creado ninguna clase ni ha cambiado nada/)
  })

  it('MyClassGame: dónde se descarga la copia, el tope y que solo entra como clase nueva', () => {
    const text = guide('pasar-una-clase-desde-myclassgame')
    expect(text).toMatch(/abre \*Configuración → Administración\* y pulsa \*\*Backup\*\*/)
    expect(text).toMatch(/un archivo \.json con la copia de esa clase/)
    expect(text).toMatch(/La lista del alumnado, un \.csv, no es la copia de la clase/)
    expect(text).toContain(`elige el .json (hasta ${size(MCG_LIMITS.bytes)})`)
    expect(text).toMatch(/Llega siempre \*\*Como clase nueva\*\*/)
    expect(text).toMatch(linkTo(IMPORT))
  })

  it('MyClassGame: qué se convierte y qué no, con su porqué', () => {
    const text = guide('pasar-una-clase-desde-myclassgame')
    for (const label of [
      'La historia',
      'Los niveles',
      'Los retos, como misiones',
      'sus tareas, como enigmas',
      'La tienda',
      'las cartas, como poderes',
      'Los comportamientos',
    ]) {
      expect(text, label).toContain(`**${label}**`)
    }
    expect(text).toMatch(/su energía pasa a ser maná, y el maná llega encendido/)
    // La vida, escalada a 100 como en el conversor: 1 de 12 → round(100 / 12).
    expect(Math.round((1 * 100) / 12)).toBe(8)
    expect(text).toMatch(/si en MyClassGame se empezaba con 12 de vida, quitar 1 pasa a quitar 8/)
    expect(text).toMatch(/Los retos que tu alumnado no veía llegan bloqueados, las tareas ocultas llegan visibles y los retos de grupo llegan como individuales/)
    for (const label of ['El alumnado', 'Las imágenes', 'Las insignias', 'Los equipos', 'los eventos aleatorios', 'el villano', 'los cromos', 'Las notas de cada tarea']) {
      expect(text, label).toContain(`**${label}**`)
    }
    expect(text).toMatch(/sus cuentas no se pueden pasar de una plataforma a otra/)
    expect(text).toMatch(/ITAKAI no las descarga/)
    expect(text).toMatch(/se descarta al leer la copia y no se guarda/)
  })

  it('MyClassGame: el bonus de cada misión, con la cifra del código, y cómo crear las cuentas', () => {
    const text = guide('pasar-una-clase-desde-myclassgame')
    const bonus = MISSION_COMPLETION_BONUS.comun
    expect(text).toContain(`${bonus} XP por misión, porque todas llegan como misiones comunes`)
    expect(text).toContain(`Con 7 misiones, cada estudiante puede sumar hasta ${7 * bonus} XP más`)
    expect(text).toMatch(/No se puede quitar misión a misión/)
    for (const label of ['Viene de una copia de MyClassGame', 'Ver el informe', 'Crear cuentas', 'Invitar', 'Pegar o subir una lista']) {
      expect(text, label).toContain(`**${label}**`)
    }
    expect(text).toMatch(linkTo('/ayuda/alumnado/importar-una-lista-de-alumnos'))
    expect(text).toMatch(linkTo('/ayuda/primeros-pasos/invitar-alumnos-a-una-clase'))
  })

  it('las correcciones: la copia descargada, la papelera y los caminos para crear una clase', () => {
    const rows = after()
    const deleted = body(rows, 'cuando-algo-falla', 'he-borrado-algo-sin-querer')
    expect(deleted).not.toMatch(/Para recuperar otros elementos eliminados o una clase después del borrado definitivo, consulta/)
    expect(deleted).toMatch(/Si guardaste antes una copia de la clase con \*\*Exportar\*\* \(o con \*\*Descargar copia\*\*, en la papelera\)/)
    expect(deleted).toMatch(/sin el alumnado ni su progreso/)
    expect(deleted).toMatch(linkTo(IMPORT))
    expect(deleted).toMatch(linkTo('/ayuda/misiones/importar-una-mision-de-otra-clase'))
    expect(deleted).toMatch(new RegExp(`guarda una copia: \\[exporta la clase\\]\\(${EXPORT.replace(/\//g, '\\/')}\\)`))

    const trash = findRow(rows, 'clases', 'la-papelera-de-clases')
    expect(trash.summary).toMatch(/guardar una copia/)
    expect(trash.body).toMatch(/## Guardar una copia antes de que se borre\n/)
    // Antes de «Borrar ya», la copia; y «no tiene vuelta atrás» sigue en negrita.
    expect(trash.body.indexOf('## Guardar una copia')).toBeLessThan(trash.body.indexOf('## Borrar ya'))
    expect(trash.body).toMatch(/descarga antes una copia con \*\*Descargar copia\*\*\. Al pulsar \*\*Borrar ya\*\*/)
    expect(trash.body).toMatch(/\*\*No tiene vuelta atrás\*\*/)
    expect(trash.body).toContain(`durante ${EXPORT_TTL_HOURS} horas`)
    expect(trash.body).toMatch(/la copia que no hayas bajado se borra con ella/)

    const fromTemplate = body(rows, 'clases', 'crear-una-clase-desde-cero-o-desde-una-plantilla')
    expect(fromTemplate).toMatch(/\*\*Importar\*\*, junto a \*\*Plantillas\*\*, crea la clase a partir de él/)
    expect(fromTemplate).toMatch(linkTo(IMPORT))
    expect(fromTemplate).toMatch(linkTo(MCG))
    const first = body(rows, 'primeros-pasos', 'crear-tu-primera-clase')
    expect(first).toMatch(/tráetela con \*\*Importar\*\*, en \*\*Mis clases\*\*/)
    expect(first).toMatch(linkTo(IMPORT))
  })

  it('las correcciones: lectura exporta, el historial, los avisos y «Documentos e insignias» al duplicar', () => {
    const rows = after()
    const access = body(rows, 'clases', 'niveles-y-perfiles-del-profesorado')
    expect(access).toMatch(/\*\*Lectura\.\*\*[^\n]*duplicar la clase, \[exportarla a un archivo\]/)

    const history = body(rows, 'clases', 'el-historial-de-la-clase')
    expect(history).toMatch(/- \*\*Clase\*\*:[^\n]*duplicar, \[exportar\]\([^)]+\), la papelera/)
    expect(history).toMatch(/la línea más antigua es la de la importación, con quién la importó/)

    const notices = body(rows, 'tu-cuenta', 'avisos-y-recordatorios')
    expect(notices).toMatch(/- Cuando está lista la copia de una clase que has \[exportado\]/)
    expect(notices).toContain(`desaparece cuando la copia caduca, a las ${EXPORT_TTL_HOURS} horas`)
    expect(notices).toMatch(/«Clase importada», que lleva a la clase nueva, o «No se ha podido importar la clase», que lleva a \*\*Mis clases\*\*/)
    expect(notices).toMatch(/copias e importaciones— \*\*no se mandan por correo\*\*/)
    // Los avisos nuevos van en la lista del profesorado, antes de sus imágenes y de la del alumnado.
    expect(notices.indexOf('Cuando está lista la copia')).toBeLessThan(notices.indexOf('Si eres **estudiante**'))

    const duplicate = body(rows, 'clases', 'duplicar-una-clase-para-el-curso-siguiente')
    expect(duplicate).toMatch(/- \*\*Misiones\*\*:[^\n]*\n- \*\*Documentos e insignias\*\*: los documentos de cada misión y su insignia/)
    expect(duplicate).toMatch(/sin \*\*Misiones\*\*, no se pueden elegir/)
    expect(duplicate).toMatch(linkTo(EXPORT))
  })

  it('lo nuevo usa un lenguaje que vale para todo el mundo', () => {
    // De cada corrección, solo las líneas que añade: el texto vigente ya pasó su propio barrido.
    const rows = seed()
    const added = updates.map(u => {
      const before = new Set(findRow(rows, u.category, u.slug)[u.field].split('\n'))
      return u.value.split('\n').filter(line => !before.has(line)).join('\n')
    })
    for (const { title, summary, body: text } of [
      ...inserts,
      ...added.map(text => ({ title: '', summary: '', body: text })),
    ]) {
      for (const value of [title, summary, text]) expect(prose(value)).not.toMatch(OLD_WORDS)
    }
  })
})
