/**
 * Números en el idioma de la app, nunca en uno fijo: «1.234» en castellano,
 * «1,234» en inglés. Sin Vue, para probarlo en Node (ver `useNumberFormat`).
 *
 * El idioma pasa por `resolveDateLocale`: el valenciano cae al catalán y el
 * asturiano, el gallego y el euskera, al castellano si el navegador no los
 * conoce, en vez de caer en el idioma del navegador.
 */
import { resolveDateLocale } from './notifications'

const formatters = new Map<string, Intl.NumberFormat>()

function formatterFor(language: string, options: Intl.NumberFormatOptions = {}) {
  const key = `${language}|${JSON.stringify(options)}`
  let formatter = formatters.get(key)
  if (!formatter) {
    formatter = new Intl.NumberFormat(resolveDateLocale(language), options)
    formatters.set(key, formatter)
  }
  return formatter
}

/** Un número con los separadores del idioma. */
export function formatNumber(value: number, language: string): string {
  return formatterFor(language).format(value)
}

/** Un número con su signo siempre, salvo el 0: «+925», «−3,5». */
export function formatSignedNumber(value: number, language: string): string {
  return formatterFor(language, { signDisplay: 'exceptZero' }).format(value)
}

/** Un número abreviado (12,3 mil; 12.3K) para las cifras grandes de las tarjetas. */
export function formatCompactNumber(value: number, language: string): string {
  return formatterFor(language, { notation: 'compact', maximumFractionDigits: 1 }).format(value)
}

const KB = 1000
const MB = 1000 * KB
const GB = 1000 * MB

/**
 * El tamaño de un fichero con su unidad, en el idioma de la app: «12,4 MB»,
 * «830 kB», «1,2 GB». En unidades decimales, como las cuentan los sistemas.
 */
export function formatFileSize(bytes: number, language: string): string {
  const [value, unit] =
    bytes >= GB
      ? [bytes / GB, 'gigabyte']
      : bytes >= MB
        ? [bytes / MB, 'megabyte']
        : [Math.max(bytes, 1) / KB, 'kilobyte']
  return formatterFor(language, {
    style: 'unit',
    unit,
    unitDisplay: 'short',
    maximumFractionDigits: value < 10 ? 1 : 0,
  }).format(value)
}

const KiB = 1024
const MiB = 1024 * KiB
const GiB = 1024 * MiB

/**
 * Un tope de tamaño fijado en unidades binarias (2 GiB, 50 MiB), dicho como lo
 * dicen los sistemas que cuentan así: «2 GB», «50 MB». Con `formatFileSize`, el
 * de 2 GiB saldría «2,1 GB» y parecería un número raro.
 */
export function formatSizeLimit(bytes: number, language: string): string {
  const [value, unit] =
    bytes >= GiB
      ? [bytes / GiB, 'gigabyte']
      : bytes >= MiB
        ? [bytes / MiB, 'megabyte']
        : [Math.max(bytes, 1) / KiB, 'kilobyte']
  return formatterFor(language, {
    style: 'unit',
    unit,
    unitDisplay: 'short',
    maximumFractionDigits: value < 10 ? 1 : 0,
  }).format(value)
}
