/**
 * Listas de alumnado para dar de alta de una vez: lo que se pega desde una hoja
 * de cálculo (una línea por alumno) o un CSV. Se lee todo en el navegador; a la
 * API solo llegan las filas ya separadas.
 *
 * Cada línea es un alumno: su nombre y, si se quiere elegir, su usuario en la
 * segunda columna. Al copiar dos columnas de una hoja de cálculo se separan con
 * un tabulador; en un CSV, con punto y coma (lo que guarda una hoja en español)
 * o con coma.
 */

import { toCsv } from '~/utils/csv'

export interface StudentListRow {
  name: string
  username?: string
}

/** Máximo de alumnos por lista: el mismo que acepta la API. */
export const STUDENT_LIST_MAX = 50

/** Campos de una línea separada por `separator`, respetando las comillas de CSV. */
function splitLine(line: string, separator: string): string[] {
  const fields: string[] = []
  let current = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const char = line[i]
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        current += '"'
        i++
      } else if (char === '"') {
        quoted = false
      } else {
        current += char
      }
    } else if (char === '"' && current.trim() === '') {
      quoted = true
      current = ''
    } else if (char === separator) {
      fields.push(current)
      current = ''
    } else {
      current += char
    }
  }
  fields.push(current)
  return fields.map(field => field.trim())
}

/**
 * Separador de la lista. Un texto pegado solo se parte por tabuladores o por
 * punto y coma: «García, Ana» es un nombre, no dos columnas. Un fichero CSV
 * admite además la coma.
 */
function detectSeparator(lines: string[], fromFile: boolean): string | null {
  if (lines.some(line => line.includes('\t'))) return '\t'
  if (lines.some(line => line.includes(';'))) return ';'
  if (fromFile && lines.some(line => line.includes(','))) return ','
  return null
}

/** Para comparar cabeceras: sin tildes, sin mayúsculas y sin espacios alrededor. */
function plain(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .toLowerCase()
}

/** Lo que admite la API como usuario: 3 a 30 letras sin tilde, números, `.`, `_` o `-`, sin separador en los bordes. */
const USERNAME = /^[a-z0-9](?:[a-z0-9._-]{1,28})[a-z0-9]$/

/** ¿Sirve como usuario tal cual? La misma regla que la API (`isValidUsername`). */
export function isValidUsername(username: string): boolean {
  return USERNAME.test(username)
}

/**
 * La columna del alias en la lista del alumnado que exporta MyClassGame
 * (`id,alias,name,email,level,XP,HP`). No es un usuario de ITAKAI: solo se
 * propone como tal si ya cumple sus reglas (en minúsculas); si no, se deja
 * que la API proponga uno.
 */
const MCG_ALIAS_HEADER = 'alias'

export interface StudentListOptions {
  /** Viene de un fichero CSV: la coma también separa columnas. */
  fromFile?: boolean
  /** Cabeceras de la columna del nombre («Nombre», «name»…), en cualquier columna. */
  headerNames?: string[]
  /** Cabeceras de la columna del usuario («Usuario», «username»…). */
  usernameHeaders?: string[]
}

/**
 * El separador de una primera línea que es una cabecera: el que la parte en
 * columnas con una de nombre. Así un CSV con cabecera se lee bien aunque se
 * pegue en vez de subirse (la coma de «García, Ana» no cuenta: no es cabecera).
 */
function headerSeparator(line: string | undefined, nameHeaders: Set<string>): string | null {
  if (!line) return null
  for (const separator of ['\t', ';', ',']) {
    if (!line.includes(separator)) continue
    if (splitLine(line, separator).some(cell => nameHeaders.has(plain(cell)))) return separator
  }
  return null
}

/**
 * Filas de una lista pegada o de un CSV. Las líneas en blanco no cuentan.
 *
 * Si la primera línea es una cabecera (una de sus columnas es de
 * `headerNames`, esté donde esté), se descarta y manda: el nombre sale de esa
 * columna y el usuario, de la de `usernameHeaders` si la hay. Es lo que lee bien
 * la lista del alumnado de MyClassGame (`id,alias,name,…`), adonde manda el
 * importador de clases: su `alias` solo se propone como usuario si es válido.
 * Sin cabecera, el nombre va en la primera columna y el usuario en la segunda.
 */
export function parseStudentList(text: string, options: StudentListOptions = {}): StudentListRow[] {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\n|\r/)
    .filter(line => line.trim() !== '')
  const nameHeaders = new Set((options.headerNames ?? []).map(plain))
  const userHeaders = new Set((options.usernameHeaders ?? []).map(plain))
  const separator =
    headerSeparator(lines[0], nameHeaders) ?? detectSeparator(lines, options.fromFile ?? false)

  const rows = lines
    .map(line => (separator ? splitLine(line, separator) : [line.trim()]))
    .filter(fields => fields.some(field => field !== ''))

  let nameCol = 0
  let userCol = 1
  let aliasCol = -1
  const header = (rows[0] ?? []).map(plain)
  const headerNameCol = header.findIndex(cell => nameHeaders.has(cell))
  if (headerNameCol >= 0) {
    rows.shift()
    nameCol = headerNameCol
    userCol = header.findIndex(cell => userHeaders.has(cell))
    if (userCol < 0) aliasCol = header.indexOf(MCG_ALIAS_HEADER)
  }

  return rows.map(fields => {
    const name = fields[nameCol] ?? ''
    let username = userCol >= 0 ? (fields[userCol] ?? '') : ''
    if (!username && aliasCol >= 0) {
      const alias = (fields[aliasCol] ?? '').toLowerCase()
      if (isValidUsername(alias)) username = alias
    }
    return { name, ...(username ? { username } : {}) }
  })
}

/**
 * Plantilla CSV con cabecera y ejemplos, separada por punto y coma y lista para
 * abrirse en una hoja de cálculo.
 */
export function studentListTemplate(
  header: [string, string],
  examples: [string, string][]
): string {
  return toCsv([header, ...examples])
}
