/**
 * Filtro de los SVG de las insignias. Valida y rechaza; nunca reescribe.
 *
 * Un SVG es un documento XML que puede traer guiones, enlaces y recursos de
 * fuera, y también dibujos que tardan una eternidad en pintarse. Para una
 * insignia solo hace falta dibujo sencillo, así que se acepta un SVG únicamente
 * si todo lo que lleva está en una lista cerrada de elementos y atributos:
 * formas, degradados, grupos y texto.
 *
 * Fuera, entre otros:
 *  - lo que ejecuta o carga algo: `script`, atributos `on*`, `foreignObject`,
 *    `iframe`, `embed`, `object`, `image`, `a`, animaciones, CSS con `url(` que
 *    no sea `#…`, con `@import`, con escapes o con funciones que no son de
 *    dibujo, y cualquier `href` que no empiece por `#`;
 *  - lo que se puede multiplicar o encarecer al pintar hasta colgar el
 *    navegador, aunque el fichero sea pequeño: `use`, `symbol`, `clipPath`,
 *    `mask`, `pattern`, `marker`, los filtros y los trazos discontinuos con
 *    trozos diminutos.
 *
 * El análisis es propio y estricto, sin expresiones que puedan retroceder sin
 * límite: no es un lector de XML general. Ante cualquier cosa que no entienda
 * (un `DOCTYPE`, una codificación que no sea UTF-8, una entidad desconocida,
 * una etiqueta sin cerrar, un espacio de nombres raro…), rechaza.
 */

export type SvgCheck = { ok: true } | { ok: false; reason: string }

/** Tamaño máximo de una insignia en SVG. Las generadas rondan 1-2 KB. */
export const MAX_BADGE_SVG_BYTES = 32 * 1024

const MAX_DEPTH = 32
const MAX_ELEMENTS = 2000

const SVG_NS = 'http://www.w3.org/2000/svg'
const XLINK_NS = 'http://www.w3.org/1999/xlink'

/** Elementos de dibujo que se aceptan. Distingue mayúsculas, como el propio SVG. */
const ELEMENTS = new Set([
  'svg', 'g', 'defs', 'title', 'desc', 'style',
  'path', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'rect',
  'linearGradient', 'radialGradient', 'stop',
  'text', 'tspan',
])

/** Elementos que pueden llevar texto dentro (el resto, solo espacios). */
const TEXT_ELEMENTS = new Set(['title', 'desc', 'text', 'tspan', 'style'])

/** Únicos elementos en los que un `href` sirve de algo: heredar de otro degradado. */
const HREF_ELEMENTS = new Set(['linearGradient', 'radialGradient'])

/** Los que se nombran en el motivo del rechazo, para que el registro se entienda. */
const NAMED_ELEMENTS = new Set([
  'script', 'foreignobject', 'iframe', 'embed', 'object', 'image', 'feimage',
  'a', 'animate', 'set', 'animatemotion', 'animatetransform', 'handler', 'listener',
  'use', 'symbol', 'clippath', 'mask', 'pattern', 'marker', 'filter',
])

/** Atributos de dibujo que se aceptan, en cualquier elemento de la lista. */
const ATTRIBUTES = new Set([
  // Núcleo y accesibilidad
  'id', 'class', 'style', 'lang', 'xml:space', 'xml:lang', 'role', 'aria-label', 'aria-hidden',
  'focusable',
  // Raíz
  'xmlns', 'xmlns:xlink', 'version', 'baseProfile', 'viewBox', 'preserveAspectRatio',
  // Geometría
  'x', 'y', 'width', 'height', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry',
  'fx', 'fy', 'fr', 'd', 'points', 'pathLength', 'transform',
  // Presentación
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-linecap',
  'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-miterlimit',
  'stroke-opacity', 'opacity', 'color', 'display', 'visibility', 'overflow', 'clip-rule',
  'paint-order', 'vector-effect', 'shape-rendering', 'color-interpolation',
  'mix-blend-mode', 'isolation', 'stop-color', 'stop-opacity',
  // Texto
  'font-family', 'font-size', 'font-weight', 'font-style', 'font-variant',
  'text-anchor', 'dominant-baseline', 'alignment-baseline', 'baseline-shift',
  'letter-spacing', 'word-spacing', 'text-decoration', 'text-rendering', 'writing-mode',
  'textLength', 'lengthAdjust', 'rotate', 'dx', 'dy',
  // Degradados
  'offset', 'gradientUnits', 'gradientTransform', 'spreadMethod',
  // Referencias, solo internas y solo en degradados (se comprueban aparte)
  'href', 'xlink:href',
  // De `<style>`
  'type', 'media',
])

/** Atributos de texto libre: no son CSS, pero tampoco pueden cargar nada. */
const TEXT_ATTRIBUTES = new Set(['aria-label', 'lang', 'xml:lang', 'role'])

/** Funciones de CSS que se aceptan, también en los atributos de dibujo. `url()` solo hacia `#…`. */
const CSS_FUNCTIONS = new Set([
  'url', 'rgb', 'rgba', 'hsl', 'hsla', 'calc',
  'translate', 'translatex', 'translatey', 'scale', 'scalex', 'scaley',
  'rotate', 'skewx', 'skewy', 'matrix',
])

/** Palabras que en CSS no tienen nada que hacer en una insignia. */
const CSS_FORBIDDEN_WORDS = ['expression', 'behavior', 'binding', 'javascript:', 'vbscript:', 'dasharray']

/** Una referencia interna: `#` y un nombre corriente. */
const LOCAL_REF = /^#[A-Za-z_][\w.:-]{0,255}$/
const ID = /^[A-Za-z_][\w.:-]{0,255}$/
const CLASS = /^[\w -]{0,256}$/
const NAME = /^[A-Za-z_][\w.:-]*/

/** Caracteres que XML no admite: controles (salvo tabulador y saltos), U+FFFE, U+FFFF y suplentes sueltos. */
const NOT_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|\p{Cs}/u

/** La única declaración XML que se acepta: versión 1.x y, si dice codificación, UTF-8. */
const XML_DECLARATION =
  /^<\?xml[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*(["'])1\.[0-9]\1(?:[ \t\r\n]+encoding[ \t\r\n]*=[ \t\r\n]*(["'])[Uu][Tt][Ff]-8\2)?(?:[ \t\r\n]+standalone[ \t\r\n]*=[ \t\r\n]*(["'])(?:yes|no)\3)?[ \t\r\n]*\?>$/
const MAX_DECLARATION = 100

/** Un trazo discontinuo con trozos más cortos que esto (en total) se pinta a millones de trozos. */
const MIN_DASH_PERIOD = 1
const MAX_DASH_VALUES = 10

class Rejected extends Error {}

const reject = (reason: string): never => {
  throw new Rejected(reason)
}

/**
 * ¿Se puede guardar este SVG como imagen de una insignia? Devuelve el motivo
 * del rechazo, corto y sin copiar el contenido, para apuntarlo en el registro.
 */
export function checkBadgeSvg(input: string | Uint8Array): SvgCheck {
  try {
    if (input.length > MAX_BADGE_SVG_BYTES) reject('demasiado grande')
    const text = typeof input === 'string' ? input : decodeUtf8(input)
    if (Buffer.byteLength(text, 'utf8') > MAX_BADGE_SVG_BYTES) reject('demasiado grande')
    if (NOT_XML.test(text)) reject('caracteres que XML no admite')
    parse(text.startsWith('﻿') ? text.slice(1) : text)
    return { ok: true }
  } catch (error) {
    if (error instanceof Rejected) return { ok: false, reason: error.message }
    throw error
  }
}

function decodeUtf8(bytes: Uint8Array): string {
  try {
    // Con `ignoreBOM` el BOM se queda en el texto y se quita después, igual
    // que cuando llega como cadena.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return reject('no es texto UTF-8')
  }
}

interface Open {
  name: string
  text: string
}

function isSpace(c: string | undefined): boolean {
  return c === ' ' || c === '\t' || c === '\n' || c === '\r'
}

/** ¿Solo espacios de XML? (El espacio duro y demás no lo son.) */
function isBlank(text: string): boolean {
  for (const c of text) if (!isSpace(c)) return false
  return true
}

function parse(src: string) {
  const stack: Open[] = []
  let pos = 0
  let rootSeen = false
  let rootClosed = false
  let elements = 0

  const top = () => stack[stack.length - 1]

  while (pos < src.length) {
    if (src.startsWith('<!--', pos)) {
      const end = src.indexOf('-->', pos + 4)
      if (end < 0) reject('comentario sin cerrar')
      const body = src.slice(pos + 4, end)
      if (body.includes('--') || body.endsWith('-')) reject('comentario mal formado')
      // Dentro de `<style>` un comentario partiría el CSS en trozos que el
      // navegador junta: se rechaza para comprobar el CSS entero.
      if (top()?.name === 'style') reject('comentario dentro de style')
      pos = end + 3
      continue
    }

    if (src.startsWith('<?', pos)) {
      const end = src.indexOf('?>', pos)
      if (end < 0) reject('instrucción sin cerrar')
      // Solo la declaración XML, solo al principio del todo y solo en UTF-8:
      // otra instrucción, como `<?xml-stylesheet?>`, puede cargar cosas de
      // fuera, y otra codificación haría que el navegador leyera otra cosa.
      const declaration = src.slice(pos, end + 2)
      if (pos !== 0 || declaration.length > MAX_DECLARATION || !XML_DECLARATION.test(declaration)) {
        reject('instrucción de procesamiento')
      }
      pos = end + 2
      continue
    }

    if (src.startsWith('<![CDATA[', pos)) {
      const end = src.indexOf(']]>', pos)
      if (end < 0) reject('CDATA sin cerrar')
      const current = top()
      if (!current || current.name !== 'style') reject('CDATA fuera de style')
      current!.text += src.slice(pos + 9, end)
      pos = end + 3
      continue
    }

    if (src.startsWith('<!', pos)) reject('declaración DOCTYPE o similar')

    if (src.startsWith('</', pos)) {
      const name = NAME.exec(src.slice(pos + 2, pos + 200))?.[0]
      if (!name) reject('etiqueta de cierre mal formada')
      let at = pos + 2 + name!.length
      while (isSpace(src[at])) at++
      if (src[at] !== '>') reject('etiqueta de cierre mal formada')
      const closed = stack.pop()
      if (!closed || closed.name !== name) reject('etiquetas descuadradas')
      if (closed!.name === 'style') checkCss(closed!.text)
      if (stack.length === 0) rootClosed = true
      pos = at + 1
      continue
    }

    if (src[pos] === '<') {
      if (rootClosed) reject('contenido después del svg')
      const tag = readStartTag(src, pos)
      if (stack.length === 0) {
        if (tag.name !== 'svg') reject('no empieza por svg')
        // Sin el espacio de nombres de SVG no es un SVG: el navegador lo leería
        // como XML cualquiera.
        if (!tag.attributes.some(([name, value]) => name === 'xmlns' && value === SVG_NS)) {
          reject('sin el espacio de nombres de SVG')
        }
        rootSeen = true
      } else if (top().name === 'style') {
        reject('elementos dentro de style')
      }
      checkElement(tag.name)
      checkAttributes(tag.name, tag.attributes)
      if (++elements > MAX_ELEMENTS) reject('demasiados elementos')
      if (tag.selfClosing) {
        if (stack.length === 0) rootClosed = true
      } else {
        stack.push({ name: tag.name, text: '' })
        if (stack.length > MAX_DEPTH) reject('demasiado anidado')
      }
      pos = tag.end
      continue
    }

    // Texto entre etiquetas.
    const next = src.indexOf('<', pos)
    const end = next < 0 ? src.length : next
    const raw = src.slice(pos, end)
    if (!isBlank(raw)) {
      const current = top()
      if (!current || !TEXT_ELEMENTS.has(current.name)) reject('texto fuera de su sitio')
      current!.text += decodeEntities(raw)
    }
    pos = end
  }

  if (!rootSeen) reject('no es un svg')
  if (stack.length > 0) reject('etiquetas sin cerrar')
}

interface StartTag {
  name: string
  attributes: [string, string][]
  selfClosing: boolean
  end: number
}

/** Lee `<nombre atr="valor" …>` o `<nombre … />` desde `pos`. */
function readStartTag(src: string, pos: number): StartTag {
  const name = NAME.exec(src.slice(pos + 1, pos + 200))?.[0]
  if (!name) reject('etiqueta mal formada')
  let at = pos + 1 + name!.length
  const attributes: [string, string][] = []
  const seen = new Set<string>()

  for (;;) {
    const before = at
    while (isSpace(src[at])) at++
    if (src.startsWith('/>', at)) return { name: name!, attributes, selfClosing: true, end: at + 2 }
    if (src[at] === '>') return { name: name!, attributes, selfClosing: false, end: at + 1 }
    if (at === before) reject('etiqueta mal formada')

    const attr = NAME.exec(src.slice(at, at + 200))?.[0]
    if (!attr) reject('atributo mal formado')
    at += attr!.length
    while (isSpace(src[at])) at++
    if (src[at] !== '=') reject('atributo sin valor')
    at++
    while (isSpace(src[at])) at++
    const quote = src[at]
    if (quote !== '"' && quote !== "'") reject('atributo sin comillas')
    const close = src.indexOf(quote, at + 1)
    if (close < 0) reject('atributo sin cerrar')
    const raw = src.slice(at + 1, close)
    if (raw.includes('<')) reject('atributo mal formado')
    if (seen.has(attr!)) reject('atributo repetido')
    seen.add(attr!)
    attributes.push([attr!, decodeEntities(raw)])
    at = close + 1
  }
}

function checkElement(name: string) {
  if (ELEMENTS.has(name)) return
  const lower = name.toLowerCase()
  reject(NAMED_ELEMENTS.has(lower) ? `elemento ${lower}` : 'elemento no permitido')
}

function checkAttributes(element: string, attributes: [string, string][]) {
  const names = new Set(attributes.map(([name]) => name))
  if (names.has('href') && names.has('xlink:href')) reject('href repetido')

  for (const [name, value] of attributes) {
    if (/^on/i.test(name)) reject('atributo on*')
    if (!ATTRIBUTES.has(name)) {
      reject(name.startsWith('xmlns') ? 'espacio de nombres no permitido' : 'atributo no permitido')
    }
    if (/(java|vb)script:/i.test(value.replace(/[\s\u0000-\u001f]+/g, ''))) {
      reject('javascript en un atributo')
    }

    if (name === 'xmlns') {
      if (value !== SVG_NS) reject('espacio de nombres no permitido')
    } else if (name === 'xmlns:xlink') {
      if (value !== XLINK_NS) reject('espacio de nombres no permitido')
    } else if (name === 'href' || name === 'xlink:href') {
      if (!HREF_ELEMENTS.has(element) || !LOCAL_REF.test(value)) reject('href hacia fuera')
    } else if (name === 'id') {
      if (!ID.test(value)) reject('id no válido')
    } else if (name === 'class') {
      if (!CLASS.test(value)) reject('class no válido')
    } else if (TEXT_ATTRIBUTES.has(name)) {
      // Texto que se lee, no que se pinta: no carga nada.
    } else {
      // El resto son atributos de dibujo, y el navegador los lee como CSS:
      // pasan las mismas comprobaciones que un `style`.
      checkCss(value)
      if (name === 'stroke-dasharray') checkDashArray(value)
    }
  }
}

function isIdentChar(code: number): boolean {
  return (
    (code >= 0x61 && code <= 0x7a) || // a-z
    (code >= 0x41 && code <= 0x5a) || // A-Z
    (code >= 0x30 && code <= 0x39) || // 0-9
    code === 0x2d || // -
    code === 0x5f // _
  )
}

function isCssSpace(c: string | undefined): boolean {
  return c === ' ' || c === '\t' || c === '\n' || c === '\r'
}

/**
 * CSS de un `style` (atributo o elemento) o de un atributo de dibujo: solo
 * ASCII, sin reglas `@`, sin escapes ni comentarios con los que disfrazar un
 * nombre, sin funciones que no sean de dibujo y con `url()` solo hacia `#…`.
 * Se recorre una sola vez, sin expresiones que retrocedan.
 */
function checkCss(css: string) {
  for (let i = 0; i < css.length; i++) {
    const code = css.charCodeAt(i)
    if (code > 0x7e || (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d)) {
      reject('carácter no permitido en CSS')
    }
  }
  if (css.includes('\\')) reject('escape en CSS')
  if (css.includes('@')) reject('regla @ en CSS')
  if (css.includes('/*')) reject('comentario en CSS')
  const lower = css.toLowerCase()
  if (CSS_FORBIDDEN_WORDS.some(word => lower.includes(word))) reject('CSS no permitido')

  // Funciones: un nombre seguido de «(» (con o sin espacios, por si acaso).
  let i = 0
  while (i < lower.length) {
    if (!isIdentChar(lower.charCodeAt(i))) {
      i++
      continue
    }
    const start = i
    while (i < lower.length && isIdentChar(lower.charCodeAt(i))) i++
    let j = i
    while (isCssSpace(lower[j])) j++
    if (lower[j] !== '(') continue
    const name = lower.slice(start, i)
    if (!CSS_FUNCTIONS.has(name)) reject('función de CSS no permitida')
    if (name === 'url') i = checkLocalUrl(css, j + 1)
  }
}

/**
 * Lo de dentro de un `url(`, desde `from`: tiene que ser una referencia
 * interna (`#nombre`), con o sin comillas. Devuelve dónde sigue el CSS.
 */
function checkLocalUrl(css: string, from: number): number {
  let at = from
  while (isCssSpace(css[at])) at++
  const quote = css[at] === '"' || css[at] === "'" ? css[at] : ''
  if (quote) at++
  const start = at
  while (
    at < css.length &&
    at - start <= 257 &&
    css[at] !== ')' &&
    css[at] !== '"' &&
    css[at] !== "'" &&
    !isCssSpace(css[at])
  ) {
    at++
  }
  const ref = css.slice(start, at)
  if (quote) {
    if (css[at] !== quote) reject('url hacia fuera')
    at++
  }
  while (isCssSpace(css[at])) at++
  if (css[at] !== ')' || !LOCAL_REF.test(ref)) reject('url hacia fuera')
  return at + 1
}

/**
 * Un trazo discontinuo: `none` o hasta 10 números no negativos que sumen al
 * menos 1. Con trozos diminutos, un trazo largo son millones de trozos.
 */
function checkDashArray(value: string) {
  const trimmed = value.trim()
  if (trimmed === 'none') return
  const parts = trimmed.split(/[\s,]+/)
  if (parts.length > MAX_DASH_VALUES) reject('trazo discontinuo no permitido')
  let period = 0
  for (const part of parts) {
    const number = /^[0-9.eE+-]{1,32}$/.test(part) ? Number(part) : NaN
    if (!Number.isFinite(number) || number < 0) reject('trazo discontinuo no permitido')
    period += number
  }
  if (period < MIN_DASH_PERIOD) reject('trazo discontinuo no permitido')
}

/**
 * Texto con las entidades de XML ya resueltas. Solo valen las cinco de XML y las
 * numéricas: cualquier otra necesitaría un `DOCTYPE`, que no se acepta.
 */
function decodeEntities(raw: string): string {
  return raw.replace(/&([^;&\s]{0,12});|&/g, (_whole, body: string | undefined) => {
    if (body === undefined) return reject('entidad mal formada')
    switch (body) {
      case 'lt':
        return '<'
      case 'gt':
        return '>'
      case 'amp':
        return '&'
      case 'quot':
        return '"'
      case 'apos':
        return "'"
    }
    const numeric = /^#(?:x([0-9A-Fa-f]{1,6})|([0-9]{1,7}))$/.exec(body)
    if (!numeric) return reject('entidad desconocida')
    const code = numeric[1] ? parseInt(numeric[1], 16) : Number(numeric[2])
    const allowed =
      code === 0x09 || code === 0x0a || code === 0x0d ||
      (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0x10ffff && code !== 0xfffe && code !== 0xffff)
    if (!allowed) return reject('entidad no válida')
    return String.fromCodePoint(code)
  })
}
