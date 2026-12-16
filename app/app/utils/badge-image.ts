/**
 * Si la imagen de una insignia se puede reutilizar en otra nueva («Crear una
 * parecida»): las subidas a la plataforma (`/uploads/…`) y las del frontend
 * (`/badges/…`, las de las insignias del sistema). La API rechaza cualquier
 * otra al crear una insignia; una de fuera, guardada antes de esa regla, se
 * deja sin poner y hay que elegir otra.
 */
export function isReusableBadgeImage(url?: string | null): boolean {
  return !!url && (url.startsWith('/uploads/') || url.startsWith('/badges/'))
}
