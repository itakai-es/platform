/**
 * Filtro de los SVG de las insignias. Valida y rechaza; nunca reescribe.
 *
 * Un SVG es un documento XML que puede traer guiones, enlaces y recursos de
 * fuera. Para una insignia solo hace falta dibujo, así que se acepta un SVG
 * únicamente si todo lo que lleva está en una lista cerrada de elementos y
 * atributos de dibujo. Se rechaza, entre otros, si trae `script`, atributos
 * `on*`, `foreignObject`, `iframe`, `embed` u `object`, CSS con recursos de
 * fuera (`url(` que no sea `#…`, `@import`), o un `href` que no empiece por `#`.
 *
 * El análisis es propio y estricto: no es un lector de XML general. Ante
 * cualquier cosa que no entienda (un `DOCTYPE`, una entidad desconocida, una
 * etiqueta sin cerrar, un espacio de nombres raro…), rechaza.
 */

export type SvgCheck = { ok: true } | { ok: false; reason: string }

/** Tamaño máximo de una insignia en SVG. Las generadas rondan 1-2 KB. */
export const MAX_BADGE_SVG_BYTES = 128 * 1024

const MAX_DEPTH = 32
const MAX_ELEMENTS = 4000

const SVG_NS = 'http://www.w3.org/2000/svg'
const XLINK_NS = 'http://www.w3.org/1999/xlink'

/** Elementos de dibujo que se aceptan. Distingue mayúsculas, como el propio SVG. */
const ELEMENTS = new Set([
  'svg', 'g', 'defs', 'title', 'desc', 'symbol', 'use', 'style',
  'path', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'rect',
  'linearGradient', 'radialGradient', 'stop',
  'clipPath', 'mask', 'pattern', 'marker',
  'text', 'tspan',
  'filter', 'feGaussianBlur', 'feOffset', 'feBlend', 'feColorMatrix', 'feComposite',
  'feFlood', 'feMerge', 'feMergeNode', 'feDropShadow', 'feMorphology',
  'feComponentTransfer', 'feFuncR', 'feFuncG', 'feFuncB', 'feFuncA',
])

/** Elementos que pueden llevar texto dentro (el resto, solo espacios). */
const TEXT_ELEMENTS = new Set(['title', 'desc', 'text', 'tspan', 'style'])

/** Los que se nombran en el motivo del rechazo, para que el registro se entienda. */
const DANGEROUS_ELEMENTS = new Set([
  'script', 'foreignobject', 'iframe', 'embed', 'object', 'image', 'feimage',
  'a', 'animate', 'set', 'animatemotion', 'animatetransform', 'handler', 'listener',
])

/** Atributos de dibujo que se aceptan, en cualquier elemento de la lista. */
const ATTRIBUTES = new Set([
  // Núcleo y accesibilidad
  'id', 'class', 'style', 'lang', 'xml:space', 'xml:lang',
  'role', 'aria-label', 'aria-hidden', 'aria-labelledby', 'aria-describedby', 'focusable',
  // Raíz
  'xmlns', 'xmlns:xlink', 'version', 'baseProfile', 'viewBox', 'preserveAspectRatio',
  // Geometría
  'x', 'y', 'width', 'height', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry',
  'fx', 'fy', 'fr', 'd', 'points', 'pathLength', 'transform',
  // Presentación
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-linecap',
  'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-miterlimit',
  'stroke-opacity', 'opacity', 'color', 'display', 'visibility', 'overflow',
  'clip-path', 'clip-rule', 'mask', 'filter', 'marker-start', 'marker-mid', 'marker-end',
  'paint-order', 'vector-effect', 'shape-rendering', 'color-interpolation',
  'color-interpolation-filters', 'mix-blend-mode', 'isolation',
  'stop-color', 'stop-opacity', 'flood-color', 'flood-opacity', 'lighting-color',
  // Texto
  'font-family', 'font-size', 'font-weight', 'font-style', 'font-variant',
  'text-anchor', 'dominant-baseline', 'alignment-baseline', 'baseline-shift',
  'letter-spacing', 'word-spacing', 'text-decoration', 'text-rendering', 'writing-mode',
  'textLength', 'lengthAdjust', 'rotate', 'dx', 'dy',
  // Degradados, recortes, máscaras, patrones y marcadores
  'offset', 'gradientUnits', 'gradientTransform', 'spreadMethod',
  'clipPathUnits', 'maskUnits', 'maskContentUnits',
  'patternUnits', 'patternContentUnits', 'patternTransform',
  'markerWidth', 'markerHeight', 'markerUnits', 'refX', 'refY', 'orient',
  // Filtros
  'filterUnits', 'primitiveUnits', 'in', 'in2', 'result', 'stdDeviation', 'mode',
  'operator', 'k1', 'k2', 'k3', 'k4', 'type', 'values', 'radius',
  'tableValues', 'slope', 'intercept', 'amplitude', 'exponent',
  // Referencias, solo internas (se comprueban aparte)
  'href', 'xlink:href',
  // De `<style>`
  'media',
])

/** Funciones de CSS que se aceptan en `style`. `url()` solo hacia `#…`. */
const CSS_FUNCTIONS = new Set([
  'url', 'rgb', 'rgba', 'hsl', 'hsla', 'calc',
  'translate', 'translatex', 'translatey', 'scale', 'scalex', 'scaley',
  'rotate', 'skewx', 'skewy', 'matrix', 'blur', 'drop-shadow',
])

/** Una referencia interna: `#` y un nombre corriente. */
const LOCAL_REF = /^#[A-Za-z_][\w.:-]*$/
const NAME = /^[A-Za-z_][\w.:-]*/
const URL_FUNCTION = /url\s*\(\s*(['"]?)(.*?)\1\s*\)/gi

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
    const text = typeof input === 'string' ? input : decodeUtf8(input)
    if (Buffer.byteLength(text, 'utf8') > MAX_BADGE_SVG_BYTES) reject('demasiado grande')
    parse(text.replace(/^﻿/, ''))
    return { ok: true }
  } catch (error) {
    if (error instanceof Rejected) return { ok: false, reason: error.message }
    throw error
  }
}

function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return reject('no es texto UTF-8')
  }
}

interface Open {
  name: string
  text: string
}

function parse(src: string) {
  if (src.includes('\0')) reject('bytes nulos')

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
      if (src.slice(pos + 4, end).includes('--')) reject('comentario mal formado')
      // Dentro de `<style>` un comentario partiría el CSS en trozos que el
      // navegador junta: se rechaza para comprobar el CSS entero.
      if (top()?.name === 'style') reject('comentario dentro de style')
      pos = end + 3
      continue
    }

    if (src.startsWith('<?', pos)) {
      const end = src.indexOf('?>', pos)
      if (end < 0) reject('instrucción sin cerrar')
      const declaration = src.slice(pos, end + 2)
      // Solo la declaración XML y solo al principio: otra instrucción, como
      // `<?xml-stylesheet?>`, puede cargar cosas de fuera.
      if (pos !== src.length - src.trimStart().length || !isXmlDeclaration(declaration)) {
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
      const name = NAME.exec(src.slice(pos + 2))?.[0]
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
        rootSeen = true
      } else if (top().name === 'style') {
        reject('elementos dentro de style')
      }
      checkElement(tag.name)
      checkAttributes(tag.attributes)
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
    if (raw.trim() !== '') {
      const current = top()
      if (!current || !TEXT_ELEMENTS.has(current.name)) reject('texto fuera de su sitio')
      current!.text += decodeEntities(raw)
    }
    pos = end
  }

  if (!rootSeen) reject('no es un svg')
  if (stack.length > 0) reject('etiquetas sin cerrar')
}

function isSpace(c: string | undefined): boolean {
  return c === ' ' || c === '\t' || c === '\n' || c === '\r'
}

function isXmlDeclaration(text: string): boolean {
  return /^<\?xml\s+version\s*=\s*(["'])1\.\d\1(\s+encoding\s*=\s*(["'])[A-Za-z][\w.-]*\3)?(\s+standalone\s*=\s*(["'])(yes|no)\5)?\s*\?>$/.test(
    text
  )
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
  reject(DANGEROUS_ELEMENTS.has(lower) ? `elemento ${lower}` : 'elemento no permitido')
}

function checkAttributes(attributes: [string, string][]) {
  for (const [name, value] of attributes) {
    if (/^on/i.test(name)) reject('atributo on*')
    if (!ATTRIBUTES.has(name)) {
      reject(name.startsWith('xmlns') ? 'espacio de nombres no permitido' : 'atributo no permitido')
    }
    if (name === 'xmlns' && value !== SVG_NS) reject('espacio de nombres no permitido')
    if (name === 'xmlns:xlink' && value !== XLINK_NS) reject('espacio de nombres no permitido')
    if ((name === 'href' || name === 'xlink:href') && !LOCAL_REF.test(value)) {
      reject('href hacia fuera')
    }
    if (name === 'style') checkCss(value)
    else checkUrls(value)
    if (/(java|vb)script:/i.test(value.replace(/[\s\u0000-\u001f]+/g, ''))) {
      reject('javascript en un atributo')
    }
  }
}

/** Todo `url(…)` del valor tiene que apuntar dentro del propio SVG (`#…`). */
function checkUrls(value: string) {
  const all = value.match(/url\s*\(/gi)?.length ?? 0
  if (all === 0) return
  let good = 0
  for (const match of value.matchAll(URL_FUNCTION)) {
    if (!LOCAL_REF.test(match[2].trim())) reject('url hacia fuera')
    good++
  }
  if (good !== all) reject('url hacia fuera')
}

/**
 * CSS de un `style` (atributo o elemento): sin reglas `@` (`@import`,
 * `@font-face`…), sin escapes con los que disfrazar un nombre, sin funciones
 * que no sean de dibujo y con `url()` solo hacia `#…`.
 */
function checkCss(css: string) {
  if (css.includes('@')) reject('regla @ en style')
  if (css.includes('\\')) reject('escape en style')
  if (/expression|behavior|-moz-binding|javascript:|vbscript:/i.test(css)) {
    reject('style no permitido')
  }
  for (const match of css.matchAll(/([A-Za-z-]+)\s*\(/g)) {
    if (!CSS_FUNCTIONS.has(match[1].toLowerCase())) reject('función de CSS no permitida')
  }
  checkUrls(css)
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
