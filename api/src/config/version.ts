import { readFileSync } from 'node:fs'

/**
 * La versión de la API, la del `package.json` de la API, para `GET /`. Se lee
 * al arrancar relativa a este fichero, así que vale igual
 * con `tsx src/index.ts` (la imagen de Docker: /app/src/config → /app/package.json)
 * que compilada en `dist/config`. Si no se puede leer, «unknown»: es un dato
 * para diagnosticar, nunca motivo para que la API no arranque.
 */
export function readApiVersion(packageUrl = new URL('../../package.json', import.meta.url)): string {
  try {
    const pkg = JSON.parse(readFileSync(packageUrl, 'utf8')) as { version?: unknown }
    return typeof pkg.version === 'string' && pkg.version ? pkg.version : 'unknown'
  } catch {
    return 'unknown'
  }
}

export const API_VERSION = readApiVersion()
