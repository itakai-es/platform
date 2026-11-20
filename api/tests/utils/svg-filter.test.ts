import { describe, expect, it } from 'vitest'
import { checkBadgeSvg, MAX_BADGE_SVG_BYTES } from '../../src/utils/svg-filter.js'

/**
 * El filtro de los SVG de las insignias: se acepta el dibujo sencillo y se
 * rechaza todo lo que pueda ejecutar algo, cargar algo de fuera o colgar el
 * navegador al pintarse. No reescribe nada: o pasa entero, o no se guarda.
 */

const NS = 'xmlns="http://www.w3.org/2000/svg"'

/** Una insignia como las que genera la IA (copiada de las de desarrollo). */
const BADGE = `<svg viewBox="0 0 100 100" ${NS}>
  <defs>
    <linearGradient id="orb9912-bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0F4C5C"/>
      <stop offset="100%" stop-color="#1B998B"/>
    </linearGradient>
  </defs>
  <circle cx="50" cy="50" r="45" fill="url(#orb9912-bg)"/>
  <circle cx="50" cy="50" r="40" fill="none" stroke="#fff" stroke-width="2" opacity="0.3"/>
  <!-- estrella -->
  <polygon points="50,58 52,64 58,64 53,68 55,74 50,70 45,74 47,68 42,64 48,64" fill="#fff"/>
  <circle cx="50" cy="51" r="10" fill="none" stroke="#FFD700" stroke-width="4" stroke-dasharray="44 19" transform="rotate(115 50 51)"/>
  <g fill="#FFD700"><path d="M50 20 L53 26 L47 26 Z"/></g>
</svg>`

/** La misma insignia con algo añadido dentro, justo antes de cerrar. */
const withInside = (extra: string) => BADGE.replace('</svg>', `${extra}</svg>`)
/** La misma insignia con atributos añadidos al elemento raíz. */
const withRootAttrs = (attrs: string) => BADGE.replace('<svg ', `<svg ${attrs} `)
/** Un SVG mínimo con esto dentro. */
const wrap = (inner: string) => `<svg ${NS} viewBox="0 0 100 100">${inner}</svg>`

const reasonOf = (svg: string | Uint8Array) => {
  const result = checkBadgeSvg(svg)
  return result.ok ? null : result.reason
}

describe('SVG que pasan', () => {
  it('una insignia generada por la IA, también en bytes y con BOM', () => {
    expect(checkBadgeSvg(BADGE)).toEqual({ ok: true })
    expect(checkBadgeSvg(Buffer.from(BADGE))).toEqual({ ok: true })
    expect(checkBadgeSvg(Buffer.from(`\uFEFF${BADGE}`))).toEqual({ ok: true })
  })

  it('con declaración XML en UTF-8, texto, degradados que heredan y style de dibujo', () => {
    const svg = `<?xml version="1.0" encoding="utf-8" standalone="no"?>
<svg ${NS} xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100">
  <title>Insignia &amp; logro &#x2605;</title>
  <defs>
    <radialGradient id="g1"><stop offset="0" style="stop-color:#FFD700;stop-opacity:1"/></radialGradient>
    <linearGradient id="g2" href="#g1" gradientTransform="rotate(45)"/>
    <linearGradient id="g3" xlink:href="#g1"/>
    <style><![CDATA[ .oro { fill: url(#g2); } ]]></style>
  </defs>
  <circle class="oro" cx="50" cy="50" r="45" stroke="url('#g3')" stroke-dasharray="0 4" stroke-linecap="round"/>
  <text x="50" y="55" text-anchor="middle" font-family="Georgia, 'Times New Roman'" fill="rgb(255, 215, 0)">5º</text>
</svg>`
    expect(reasonOf(svg)).toBeNull()
  })
})

describe('SVG que no pasan: lo que ejecuta o carga algo', () => {
  it('con <script>, aunque esté en mayúsculas o en CDATA', () => {
    expect(reasonOf(withInside('<script>alert(1)</script>'))).toBe('elemento script')
    expect(reasonOf(withInside('<SCRIPT>alert(1)</SCRIPT>'))).toBe('elemento script')
    expect(reasonOf(withInside('<script><![CDATA[alert(1)]]></script>'))).toBe('elemento script')
    expect(reasonOf(withInside('<svg:script xmlns:svg="http://www.w3.org/2000/svg"/>'))).toBe(
      'elemento no permitido'
    )
  })

  it('con onload u otro atributo on*, en la raíz o dentro', () => {
    expect(reasonOf(withRootAttrs('onload="alert(1)"'))).toBe('atributo on*')
    expect(reasonOf(withInside('<rect width="1" height="1" onclick="alert(1)"/>'))).toBe('atributo on*')
    expect(reasonOf(withInside('<rect width="1" OnMouseOver="alert(1)"/>'))).toBe('atributo on*')
  })

  it('con foreignObject, iframe, embed, object, image, enlaces o animaciones', () => {
    expect(
      reasonOf(withInside('<foreignObject width="100" height="100"><div>hola</div></foreignObject>'))
    ).toBe('elemento foreignobject')
    expect(reasonOf(withInside('<iframe src="https://ejemplo.org"/>'))).toBe('elemento iframe')
    expect(reasonOf(withInside('<embed src="x.swf"/>'))).toBe('elemento embed')
    expect(reasonOf(withInside('<object data="x.html"/>'))).toBe('elemento object')
    expect(reasonOf(withInside('<image href="#a"/>'))).toBe('elemento image')
    expect(reasonOf(withInside('<a href="#a"><circle r="1"/></a>'))).toBe('elemento a')
    expect(reasonOf(withInside('<set attributeName="href" to="javascript:alert(1)"/>'))).toBe('elemento set')
  })

  it('con un href que no empieza por #, en un elemento que no es un degradado, o dos a la vez', () => {
    const gradient = (attrs: string) => withInside(`<linearGradient id="z" ${attrs}/>`)
    expect(reasonOf(gradient('href="https://ejemplo.org/x.svg#a"'))).toBe('href hacia fuera')
    expect(reasonOf(gradient('href="data:image/svg+xml;base64,PHN2Zy8+"'))).toBe('href hacia fuera')
    expect(reasonOf(gradient('href=" #a"'))).toBe('href hacia fuera')
    // Con entidades para disfrazarlo, tampoco.
    expect(reasonOf(gradient('href="&#106;avascript:alert(1)"'))).toBe('javascript en un atributo')
    expect(reasonOf(gradient('href="&#10;#a"'))).toBe('href hacia fuera')
    expect(reasonOf(withInside('<rect href="#a"/>'))).toBe('href hacia fuera')
    expect(
      reasonOf(
        BADGE.replace('<svg ', '<svg xmlns:xlink="http://www.w3.org/1999/xlink" ').replace(
          '</svg>',
          '<linearGradient id="z" href="#a" xlink:href="https://ejemplo.org/x.svg#a"/></svg>'
        )
      )
    ).toBe('href repetido')
  })

  it('con style que carga algo de fuera, trae reglas @ o se disfraza', () => {
    expect(reasonOf(withInside('<rect style="fill:url(https://ejemplo.org/a.png)"/>'))).toBe('url hacia fuera')
    expect(reasonOf(withInside(`<rect style="fill:url('https://ejemplo.org/a.png')"/>`))).toBe('url hacia fuera')
    expect(reasonOf(withInside('<style>@import url(https://ejemplo.org/a.css);</style>'))).toBe('regla @ en CSS')
    expect(reasonOf(withInside('<style>.a{fill:url(//ejemplo.org/p.gif)}</style>'))).toBe('url hacia fuera')
    expect(reasonOf(withInside('<style>.a{fill:u\\72l(//ejemplo.org)}</style>'))).toBe('escape en CSS')
    expect(reasonOf(withInside('<style>.a{fill:image-set("//ejemplo.org" 1x)}</style>'))).toBe(
      'función de CSS no permitida'
    )
    expect(reasonOf(withInside('<style>.a{filter:blur(20px)}</style>'))).toBe('función de CSS no permitida')
    // Partido por un comentario, en trozos de CDATA o con una entidad, igual.
    expect(reasonOf(withInside('<style>.a{fill:u<!-- -->rl(//ejemplo.org)}</style>'))).toBe(
      'comentario dentro de style'
    )
    expect(
      reasonOf(withInside('<style><![CDATA[.a{fill:u]]><![CDATA[rl(https://ejemplo.org/x)}]]></style>'))
    ).toBe('url hacia fuera')
    expect(reasonOf(withInside('<style>.a{fill:&#117;rl(https://ejemplo.org/x)}</style>'))).toBe('url hacia fuera')
    expect(reasonOf(withInside('<style>&#64;import "x.css";</style>'))).toBe('regla @ en CSS')
    expect(reasonOf(withInside('<style>＠import "x.css";</style>'))).toBe('carácter no permitido en CSS')
  })

  it('con atributos de dibujo que el navegador lee como CSS: escapes, comentarios y funciones', () => {
    for (const [attrs, reason] of [
      ['fill="u\\72l(https://ejemplo.org/p.svg#g)"', 'escape en CSS'],
      ['stroke="\\75rl(https://ejemplo.org/m.png)"', 'escape en CSS'],
      ['fill="u\\rl(https://ejemplo.org/f.svg#f)"', 'escape en CSS'],
      [`fill="image-set('https://ejemplo.org/m.png' 1x)"`, 'función de CSS no permitida'],
      [`stroke="-webkit-image-set('https://ejemplo.org/m.png' 1x)"`, 'función de CSS no permitida'],
      [`fill="src('https://ejemplo.org/m.png')"`, 'función de CSS no permitida'],
      ['fill="cross-fade(url(#a), url(#b))"', 'función de CSS no permitida'],
      ['fill="url/**/(https://ejemplo.org/x)"', 'comentario en CSS'],
      ['fill="url(data:image/svg+xml,abc)"', 'url hacia fuera'],
      ['fill="&#117;rl(https://ejemplo.org/x)"', 'url hacia fuera'],
      ['fill="url&#40;https://ejemplo.org/x)"', 'url hacia fuera'],
      ['fill="url(https://ejemplo.org/#a)"', 'url hacia fuera'],
      ['transform="url(https://ejemplo.org/x)"', 'url hacia fuera'],
      ['font-family="Ｇeorgia"', 'carácter no permitido en CSS'],
    ]) {
      expect(reasonOf(withInside(`<rect width="10" height="10" ${attrs}/>`)), attrs).toBe(reason)
    }
  })

  it('con DOCTYPE, entidades propias o instrucciones de procesamiento', () => {
    expect(
      reasonOf(`<!DOCTYPE svg [<!ENTITY a "aaaaaaaa">]>${BADGE.replace('</svg>', '<text>&a;</text></svg>')}`)
    ).toBe('declaración DOCTYPE o similar')
    expect(reasonOf(withInside('<text>&a;</text>'))).toBe('entidad desconocida')
    expect(reasonOf(withInside('<text>a & b</text>'))).toBe('entidad mal formada')
    expect(reasonOf(`<?xml-stylesheet href="https://ejemplo.org/a.xsl"?>${BADGE}`)).toBe(
      'instrucción de procesamiento'
    )
    expect(reasonOf(`${BADGE.replace('</svg>', '')}<?xml-stylesheet href="x"?></svg>`)).toBe(
      'instrucción de procesamiento'
    )
  })

  it('con espacios de nombres, ids o atributos que no son de dibujo', () => {
    expect(reasonOf(withRootAttrs('xmlns:ev="http://www.w3.org/2001/xml-events"'))).toBe(
      'espacio de nombres no permitido'
    )
    expect(reasonOf(withInside('<g xmlns="http://www.w3.org/1999/xhtml"><rect/></g>'))).toBe(
      'espacio de nombres no permitido'
    )
    expect(reasonOf('<svg viewBox="0 0 1 1"><rect/></svg>')).toBe('sin el espacio de nombres de SVG')
    expect(reasonOf(withRootAttrs('xml:base="https://ejemplo.org/"'))).toBe('atributo no permitido')
    expect(reasonOf(withInside('<rect src="x"/>'))).toBe('atributo no permitido')
    expect(reasonOf(withInside('<rect id="a&quot; onload=&quot;x"/>'))).toBe('id no válido')
  })
})

describe('SVG que no pasan: otros disfraces', () => {
  it.each([
    ['CSS partido entre texto y CDATA', wrap('<style>.a{fill:u<![CDATA[rl(https://ejemplo.org/x)}]]></style>'), 'url hacia fuera'],
    ['un elemento dentro de style', wrap('<style><svg/></style>'), 'elementos dentro de style'],
    ['el prefijo xlink apuntando al espacio de SVG', wrap('<rect/>').replace('<svg ', '<svg xmlns:xlink="http://www.w3.org/2000/svg" '), 'espacio de nombres no permitido'],
    ['un tabulador al final del href', wrap('<linearGradient id="z" href="#a&#9;"/>'), 'href hacia fuera'],
    ['un salto de página dentro de la etiqueta', wrap('<rect\fwidth="1"/>'), 'caracteres que XML no admite'],
    ['una etiqueta sin cerrar', wrap('<rect width="1" /'), 'atributo mal formado'],
    ['javascript: en fill', wrap('<rect fill="javascript:alert(1)"/>'), 'javascript en un atributo'],
  ])('%s', (_name, svg, reason) => {
    expect(reasonOf(svg)).toBe(reason)
  })
})

describe('SVG que no pasan: codificación y caracteres', () => {
  it('una codificación que no es UTF-8 en la declaración', () => {
    for (const encoding of ['ISO-2022-JP', 'UTF-16', 'ISO-8859-1', 'utf8']) {
      expect(reasonOf(`<?xml version="1.0" encoding="${encoding}"?>${BADGE}`), encoding).toBe(
        'instrucción de procesamiento'
      )
    }
    expect(reasonOf(`<?xml version="1.0" encoding="UTF-8"?>${BADGE}`)).toBeNull()
    // La declaración solo vale al principio del todo.
    expect(reasonOf(` <?xml version="1.0"?>${BADGE}`)).toBe('instrucción de procesamiento')
  })

  it('el truco de ISO-2022-JP: un <script> escondido tras un escape que en UTF-8 es un comentario', () => {
    const ESC = '\x1b'
    const smuggle = `<svg ${NS} viewBox="0 0 100 100"><desc>${ESC}$B<!--${ESC}(B<script>alert(1)</script>--></desc></svg>`
    expect(reasonOf(`<?xml version="1.0" encoding="ISO-2022-JP"?>\n${smuggle}`)).toBe('caracteres que XML no admite')
    expect(reasonOf(smuggle)).toBe('caracteres que XML no admite')
    const hidden = `<svg ${NS} viewBox="0 0 100 100"><rect fill="u${ESC}(Brl(https://ejemplo.org/p.svg#g)"/></svg>`
    expect(reasonOf(hidden)).toBe('caracteres que XML no admite')
  })

  it('controles, U+FFFE, U+FFFF y suplentes sueltos; y bytes que no son UTF-8', () => {
    for (const bad of ['\x01', '\x0b', '\x0c', '\x1f', '\uFFFE', '\uFFFF', '\uD800', '\0']) {
      expect(reasonOf(withInside(`<title>a${bad}b</title>`)), JSON.stringify(bad)).toBe('caracteres que XML no admite')
    }
    expect(reasonOf(withInside('<title>a\tb\r\nc</title>'))).toBeNull()
    expect(reasonOf(Buffer.from([0x3c, 0x73, 0x76, 0x67, 0xff, 0x3e]))).toBe('no es texto UTF-8')
    expect(reasonOf(new Uint8Array(Buffer.from(`\uFEFF${BADGE}`, 'utf16le')))).toBe('no es texto UTF-8')
  })

  it('espacios que XML no considera espacios, fuera de su sitio', () => {
    expect(reasonOf(`\u00A0${BADGE}`)).toBe('texto fuera de su sitio')
    expect(reasonOf(withInside('<g>\u00A0</g>'))).toBe('texto fuera de su sitio')
  })
})

describe('SVG que no pasan: lo que cuelga el navegador al pintarse', () => {
  it('use y symbol: seis niveles de use anidados son un millón de copias', () => {
    let defs = '<g id="l0"><rect width="1" height="1"/></g>'
    for (let l = 1; l <= 6; l++) {
      defs += `<g id="l${l}">${`<use href="#l${l - 1}"/>`.repeat(10)}</g>`
    }
    expect(reasonOf(wrap(`<defs>${defs}</defs><use href="#l6"/>`))).toBe('elemento use')
    expect(reasonOf(wrap('<symbol id="s"><rect/></symbol>'))).toBe('elemento symbol')
  })

  it('máscaras, recortes, patrones, marcadores y filtros, que también se multiplican', () => {
    expect(reasonOf(wrap('<mask id="m"><rect/></mask>'))).toBe('elemento mask')
    expect(reasonOf(wrap('<clipPath id="c"><rect/></clipPath>'))).toBe('elemento clippath')
    expect(reasonOf(wrap('<pattern id="p"><rect/></pattern>'))).toBe('elemento pattern')
    expect(reasonOf(wrap('<marker id="k"><rect/></marker>'))).toBe('elemento marker')
    expect(reasonOf(wrap('<filter id="f"><feGaussianBlur stdDeviation="500"/></filter>'))).toBe(
      'elemento filter'
    )
    expect(reasonOf(wrap('<rect mask="url(#m)"/>'))).toBe('atributo no permitido')
    expect(reasonOf(wrap('<rect filter="url(#f)"/>'))).toBe('atributo no permitido')
    expect(reasonOf(wrap('<rect clip-path="url(#c)"/>'))).toBe('atributo no permitido')
    expect(reasonOf(wrap('<path marker-start="url(#k)"/>'))).toBe('atributo no permitido')
  })

  it('trazos discontinuos con trozos diminutos (millones de trozos), también desde CSS', () => {
    expect(reasonOf(wrap('<path d="M0 0L9 9" stroke-dasharray="0.001"/>'))).toBe('trazo discontinuo no permitido')
    expect(reasonOf(wrap('<path d="M0 0L9 9" stroke-dasharray="0.2 0.2"/>'))).toBe('trazo discontinuo no permitido')
    expect(reasonOf(wrap('<path d="M0 0L9 9" stroke-dasharray="-1 5"/>'))).toBe('trazo discontinuo no permitido')
    expect(reasonOf(wrap(`<path d="M0 0L9 9" stroke-dasharray="${'1 '.repeat(11)}"/>`))).toBe(
      'trazo discontinuo no permitido'
    )
    expect(reasonOf(wrap('<path d="M0 0L9 9" style="stroke-dasharray:0.001"/>'))).toBe('CSS no permitido')
    expect(reasonOf(wrap('<style>*{stroke-dasharray:0.001}</style>'))).toBe('CSS no permitido')
    for (const ok of ['none', '2 3', '1,5', '0 4', '44 19']) {
      expect(reasonOf(wrap(`<path d="M0 0L9 9" stroke-dasharray="${ok}"/>`)), ok).toBeNull()
    }
  })
})

describe('SVG que no pasan: mal formados o demasiado grandes', () => {
  it('lo que no es un SVG bien formado', () => {
    expect(reasonOf('<html><svg/></html>')).toBe('no empieza por svg')
    expect(reasonOf('')).toBe('no es un svg')
    expect(reasonOf('texto suelto')).toBe('texto fuera de su sitio')
    expect(reasonOf(BADGE.replace('</svg>', ''))).toBe('etiquetas sin cerrar')
    expect(reasonOf(BADGE.replace('</g>', '</defs>'))).toBe('etiquetas descuadradas')
    expect(reasonOf(`${BADGE}<svg/>`)).toBe('contenido después del svg')
    expect(reasonOf(withInside('<rect width=1/>'))).toBe('atributo sin comillas')
    expect(reasonOf(withInside('<rect width="1"height="2"/>'))).toBe('etiqueta mal formada')
    expect(reasonOf(withInside('<rect width="1" width="2"/>'))).toBe('atributo repetido')
    expect(reasonOf(withInside('<g>texto suelto</g>'))).toBe('texto fuera de su sitio')
    expect(reasonOf(withInside('<!-- a --->'))).toBe('comentario mal formado')
    expect(reasonOf(withInside('<desc><![CDATA[<script>]]></desc>'))).toBe('CDATA fuera de style')
  })

  it('demasiado grande o demasiado anidado', () => {
    expect(MAX_BADGE_SVG_BYTES).toBe(32 * 1024)
    const big = withInside(`<desc>${'a'.repeat(MAX_BADGE_SVG_BYTES)}</desc>`)
    expect(reasonOf(big)).toBe('demasiado grande')
    expect(reasonOf(Buffer.from(big))).toBe('demasiado grande')
    // En bytes cuenta lo que ocupa en UTF-8, no los caracteres.
    expect(reasonOf(withInside(`<desc>${'ñ'.repeat(MAX_BADGE_SVG_BYTES / 2)}</desc>`))).toBe('demasiado grande')
    const deep = withInside('<g>'.repeat(40) + '</g>'.repeat(40))
    expect(reasonOf(deep)).toBe('demasiado anidado')
  })
})

describe('el filtro no se atasca', () => {
  /** Rellena hasta casi el tope con lo que se pida. */
  const fill = (make: (n: number) => string) => {
    const room = MAX_BADGE_SVG_BYTES - 200
    return make(room)
  }

  it.each([
    ['letras en un <style>', fill(n => wrap(`<style>${'a'.repeat(n)}</style>`))],
    ['letras en un atributo style', fill(n => wrap(`<rect style="${'a'.repeat(n)}"/>`))],
    ['«url(» repetido en fill', fill(n => wrap(`<rect fill="${'url('.repeat(Math.floor(n / 4))}"/>`))],
    ['«url(#» repetido en fill', fill(n => wrap(`<rect fill="${'url(#'.repeat(Math.floor(n / 5))}"/>`))],
    ['«a(» repetido en fill', fill(n => wrap(`<rect fill="${'a('.repeat(Math.floor(n / 2))}"/>`))],
    ['cifras sin fin en un trazo', fill(n => wrap(`<path stroke-dasharray="${'1'.repeat(n)}x"/>`))],
    ['entidades', fill(n => wrap(`<desc>${'&amp;'.repeat(Math.floor(n / 5))}</desc>`))],
    ['comentarios', fill(n => wrap('<!-- a -->'.repeat(Math.floor(n / 10))))],
    ['elementos', fill(n => wrap('<g/>'.repeat(Math.floor(n / 4))))],
    ['atributos', fill(n => wrap(`<rect ${Array.from({ length: Math.floor(n / 12) }, (_, i) => `x${i}="1"`).join(' ')}/>`))],
    ['un atributo sin cerrar', fill(n => wrap(`<rect fill="${'a'.repeat(n)}`))],
    ['una declaración enorme', fill(n => `<?xml version="1.0"${' '.repeat(n)}?>${wrap('')}`)],
  ])('%s: menos de 100 ms', (_name, svg) => {
    const start = performance.now()
    checkBadgeSvg(svg)
    expect(performance.now() - start).toBeLessThan(100)
  })
})
