import { describe, expect, it } from 'vitest'
import { checkBadgeSvg, MAX_BADGE_SVG_BYTES } from '../../src/utils/svg-filter.js'

/**
 * El filtro de los SVG de las insignias: se acepta el dibujo y se rechaza todo
 * lo que pueda ejecutar algo o cargar algo de fuera. No reescribe nada: o pasa
 * entero, o no se guarda.
 */

/** Una insignia como las que genera la IA (copiada de las de desarrollo). */
const BADGE = `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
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
  <g fill="#FFD700"><path d="M50 20 L53 26 L47 26 Z"/></g>
</svg>`

/** La misma insignia con algo añadido dentro, justo antes de cerrar. */
const withInside = (extra: string) => BADGE.replace('</svg>', `${extra}</svg>`)
/** La misma insignia con atributos añadidos al elemento raíz. */
const withRootAttrs = (attrs: string) => BADGE.replace('<svg ', `<svg ${attrs} `)

const reasonOf = (svg: string | Buffer) => {
  const result = checkBadgeSvg(svg)
  return result.ok ? null : result.reason
}

describe('SVG que pasan', () => {
  it('una insignia generada por la IA, también en bytes', () => {
    expect(checkBadgeSvg(BADGE)).toEqual({ ok: true })
    expect(checkBadgeSvg(Buffer.from(BADGE))).toEqual({ ok: true })
  })

  it('con declaración XML, BOM, xlink, referencias internas, texto, filtros y style de dibujo', () => {
    const svg = `﻿<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100">
  <title>Insignia &amp; logro &#x2605;</title>
  <defs>
    <radialGradient id="g1"><stop offset="0" style="stop-color:#FFD700;stop-opacity:1"/></radialGradient>
    <filter id="sombra"><feGaussianBlur in="SourceGraphic" stdDeviation="2" result="b"/>
      <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    <symbol id="estrella"><path d="M0 0L1 1"/></symbol>
    <clipPath id="c"><circle cx="50" cy="50" r="40"/></clipPath>
    <style><![CDATA[ .oro { fill: url(#g1); } ]]></style>
  </defs>
  <use href="#estrella" x="10"/>
  <use xlink:href="#estrella" x="20"/>
  <circle class="oro" cx="50" cy="50" r="45" filter="url(#sombra)" clip-path="url('#c')"/>
  <text x="50" y="55" text-anchor="middle" font-family="Georgia" transform="rotate(10 50 50)">5º</text>
</svg>`
    expect(reasonOf(svg)).toBeNull()
  })
})

describe('SVG que no pasan', () => {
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

  it('con foreignObject, iframe, embed, object, image o animaciones', () => {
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

  it('con un href o xlink:href que no empieza por #', () => {
    expect(reasonOf(withInside('<use href="https://ejemplo.org/x.svg#a"/>'))).toBe('href hacia fuera')
    expect(reasonOf(withInside('<use href="data:image/svg+xml;base64,PHN2Zy8+"/>'))).toBe('href hacia fuera')
    expect(reasonOf(withInside('<use href=" #a"/>'))).toBe('href hacia fuera')
    expect(
      reasonOf(
        BADGE.replace('<svg ', '<svg xmlns:xlink="http://www.w3.org/1999/xlink" ').replace(
          '</svg>',
          '<use xlink:href="javascript:alert(1)"/></svg>'
        )
      )
    ).toBe('href hacia fuera')
    // Con entidades para disfrazarlo, tampoco.
    expect(reasonOf(withInside('<use href="&#106;avascript:alert(1)"/>'))).toBe('href hacia fuera')
  })

  it('con style que carga algo de fuera o trae reglas @', () => {
    expect(reasonOf(withInside('<rect style="fill:url(https://ejemplo.org/a.png)"/>'))).toBe('url hacia fuera')
    expect(reasonOf(withInside('<style>@import url(https://ejemplo.org/a.css);</style>'))).toBe('regla @ en style')
    expect(reasonOf(withInside('<style>.a{background:url(//ejemplo.org/p.gif)}</style>'))).toBe('url hacia fuera')
    expect(reasonOf(withInside('<style>.a{fill:u\\72l(//ejemplo.org)}</style>'))).toBe('escape en style')
    expect(reasonOf(withInside('<style>.a{fill:image-set("//ejemplo.org" 1x)}</style>'))).toBe(
      'función de CSS no permitida'
    )
    // Partido por un comentario o con una entidad, igual.
    expect(reasonOf(withInside('<style>.a{fill:u<!-- -->rl(//ejemplo.org)}</style>'))).toBe(
      'comentario dentro de style'
    )
    expect(reasonOf(withInside('<style>&#64;import "x.css";</style>'))).toBe('regla @ en style')
    // Y en un atributo de dibujo, el url() también tiene que ser interno.
    expect(reasonOf(withInside('<rect fill="url(https://ejemplo.org/#a)"/>'))).toBe('url hacia fuera')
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
  })

  it('con espacios de nombres o atributos que no son de dibujo', () => {
    expect(reasonOf(withRootAttrs('xmlns:ev="http://www.w3.org/2001/xml-events"'))).toBe(
      'espacio de nombres no permitido'
    )
    expect(reasonOf(BADGE.replace('http://www.w3.org/2000/svg', 'http://www.w3.org/1999/xhtml'))).toBe(
      'espacio de nombres no permitido'
    )
    expect(reasonOf(withRootAttrs('xml:base="https://ejemplo.org/"'))).toBe('atributo no permitido')
    expect(reasonOf(withInside('<rect src="x"/>'))).toBe('atributo no permitido')
  })

  it('lo que no es un SVG bien formado', () => {
    expect(reasonOf('<html><svg/></html>')).toBe('no empieza por svg')
    expect(reasonOf('')).toBe('no es un svg')
    expect(reasonOf('texto suelto')).toBe('texto fuera de su sitio')
    expect(reasonOf(BADGE.replace('</svg>', ''))).toBe('etiquetas sin cerrar')
    expect(reasonOf(BADGE.replace('</g>', '</defs>'))).toBe('etiquetas descuadradas')
    expect(reasonOf(`${BADGE}<svg/>`)).toBe('contenido después del svg')
    expect(reasonOf(withInside('<rect width=1/>'))).toBe('atributo sin comillas')
    expect(reasonOf(withInside('<rect width="1" width="2"/>'))).toBe('atributo repetido')
    expect(reasonOf(withInside('<g>texto suelto</g>'))).toBe('texto fuera de su sitio')
    expect(reasonOf(Buffer.from([0x3c, 0x73, 0x76, 0x67, 0xff, 0x3e]))).toBe('no es texto UTF-8')
    expect(reasonOf(withInside('<title>a\0b</title>'))).toBe('bytes nulos')
  })

  it('demasiado grande o demasiado anidado', () => {
    const big = withInside(`<desc>${'a'.repeat(MAX_BADGE_SVG_BYTES)}</desc>`)
    expect(reasonOf(big)).toBe('demasiado grande')
    const deep = withInside('<g>'.repeat(40) + '</g>'.repeat(40))
    expect(reasonOf(deep)).toBe('demasiado anidado')
  })
})
