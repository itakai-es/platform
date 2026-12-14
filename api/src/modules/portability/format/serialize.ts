import { randomUUID } from 'node:crypto'
import { API_VERSION } from '../../../config/version.js'
import { resolveClassSettings } from '../../../utils/class-settings.js'
import { resolveLevelConfig } from '../../../utils/level-config.js'
import { normalizeHintCost } from '../../../utils/mission-hints.js'
import { resolveRankingConfig } from '../../../utils/ranking-config.js'
import { scheduleConfigSchema } from '../../teachers/schedule-config.schema.js'
import type { ClassSnapshot, FileRef, LocalId } from '../snapshot.js'
import {
  BADGE_CATEGORIES,
  BADGE_RARITIES,
  BEHAVIOR_KINDS,
  DATA_ENTITIES,
  dataEntry,
  FORMAT_NAME,
  FORMAT_VERSION_STRING,
  INT_MAX,
  MANIFEST_ENTRY,
  SHOP_ITEM_KINDS,
  SHOP_ITEM_USAGES,
  STRICT_SCHEMAS,
  type ExportBadge,
  type ExportClass,
  type ExportData,
  type ExportDocument,
  type ExportEnigma,
  type ExportFileInfo,
  type ExportHint,
  type ExportManifest,
  type ExportMission,
  type ManifestFile,
  type SerializedExport,
} from './v1.js'

/**
 * De la instantánea de una clase (`readClassSnapshot`) al formato del archivo:
 * el manifiesto y cada fichero de datos. Es puro: los ficheros los lee y los
 * describe quien exporta (entrega 5), que pasa aquí lo que sabe de cada uno.
 */

export interface SerializeMeta {
  /** Idioma de la interfaz de quien exporta. */
  locale: string
  /**
   * Qué es cada fichero de la instantánea (`snapshot.files`), por su
   * referencia: un fichero que va en el ZIP (con su huella), uno que ya
   * faltaba, un enlace o una ruta del frontend. Con null, no viaja: lo que lo
   * usa se queda sin fichero (y un documento, fuera). Tiene que estar cada uno.
   */
  files: ReadonlyMap<FileRef, ExportFileInfo | null>
  /** Uno nuevo en cada exportación. Sin él, se pone aquí. */
  exportId?: string
  /** Sin ella, ahora. */
  exportedAt?: Date
  /** Sin ella, la de la API (`package.json`). */
  appVersion?: string
  /** Lo que la clase de origen tenía y no viaja (ver `manifest.omitted`). */
  omitted?: { teachers?: number; teamMissions?: LocalId[] }
}

/** `value` si es de `list`; si no, `fallback`. Para los textos libres de la base con lista cerrada. */
function oneOf<T extends string>(value: string, list: readonly T[], fallback: T): T {
  return (list as readonly string[]).includes(value) ? (value as T) : fallback
}

/** Un entero de la base que en el formato no puede ser negativo (la API nunca lo guarda así). */
const nonNegative = (value: number) => Math.min(INT_MAX, Math.max(0, Math.trunc(value)))

/** Para qué usa la clase un fichero: un documento es privado; una portada o una insignia, una imagen pública. */
type FileClass = 'document' | 'image'

/** Cómo usa la instantánea cada uno de sus ficheros. */
function fileClasses(snapshot: ClassSnapshot): Map<FileRef, Set<FileClass>> {
  const classes = new Map<FileRef, Set<FileClass>>()
  const add = (ref: FileRef | null, how: FileClass) => {
    if (ref) classes.set(ref, (classes.get(ref) ?? new Set()).add(how))
  }
  add(snapshot.class.backgroundImage, 'image')
  for (const m of snapshot.missions) {
    add(m.backgroundImage, 'image')
    for (const d of m.documents) add(d.fileUrl, 'document')
    if (m.badge) add(m.badge.imageUrl, 'image')
  }
  return classes
}

/**
 * Las entradas de `manifest.files` y a cuál va cada referencia de la
 * instantánea según para qué la use (`target(ref, cómo)`, null si no viaja).
 *
 * Cada contenido va una sola vez, aunque lo usen varias direcciones (el mismo
 * PDF subido a dos misiones): una entrada por huella y las demás referencias
 * apuntan a ella. El lector rechaza dos entradas con la misma huella, porque el
 * mismo fichero del ZIP podría guardarse a la vez como documento privado y como
 * imagen pública. Si un mismo contenido es imagen en un sitio y documento en
 * otro (la plataforma no lo genera al subir), la imagen se queda el fichero y
 * cada documento va como ausente, que al importar sale en el informe.
 */
function manifestFiles(snapshot: ClassSnapshot, described: SerializeMeta['files']) {
  const classes = fileClasses(snapshot)
  const targets = new Map<string, FileRef>()
  const at = (ref: FileRef, how: FileClass) => `${how} ${ref}`

  // Lo que dice quien exporta de cada una, y las de cada huella, en orden.
  const infos = new Map<FileRef, ExportFileInfo>()
  const byHash = new Map<string, FileRef[]>()
  for (const file of snapshot.files) {
    const info = described.get(file.id)
    if (info === undefined) {
      throw new Error(`Falta la descripción del fichero ${file.id} de la instantánea`)
    }
    if (info === null) continue
    infos.set(file.id, info)
    if (info.kind === 'file' && !info.missing && info.sha256) {
      const refs = byHash.get(info.sha256)
      if (refs) refs.push(file.id)
      else byHash.set(info.sha256, [file.id])
    }
  }

  // Las entradas de cada contenido, en el sitio de la referencia que las da.
  const taken = new Set(snapshot.files.map(file => file.id))
  const entriesAt = new Map<FileRef, ManifestFile[]>()
  const add = (ref: FileRef, entry: ManifestFile) => {
    const list = entriesAt.get(ref)
    if (list) list.push(entry)
    else entriesAt.set(ref, [entry])
  }
  for (const refs of byHash.values()) {
    const images = refs.filter(ref => classes.get(ref)?.has('image'))
    const documents = refs.filter(ref => classes.get(ref)?.has('document'))
    const keeper = images[0] ?? documents[0] ?? refs[0]!
    add(keeper, { id: keeper, ...infos.get(keeper)! } as ManifestFile)
    for (const ref of images) targets.set(at(ref, 'image'), keeper)
    for (const ref of documents) {
      if (images.length === 0) {
        targets.set(at(ref, 'document'), keeper)
        continue
      }
      // Con el contenido de una imagen: ausente, con su propia entrada (un id
      // nuevo si la suya ya es la de la imagen).
      let id = ref
      for (let n = 1; id === keeper || (id !== ref && taken.has(id)); n++) id = `${ref}-d${n}`
      taken.add(id)
      const info = infos.get(ref) as Extract<ExportFileInfo, { kind: 'file' }>
      add(ref, {
        id,
        kind: 'file',
        sha256: null,
        size: null,
        ext: info.ext,
        mimeType: info.mimeType,
        originalName: info.originalName,
        missing: true,
      })
      targets.set(at(ref, 'document'), id)
    }
  }

  const files: ManifestFile[] = []
  for (const file of snapshot.files) {
    const info = infos.get(file.id)
    if (!info) continue
    if (info.kind === 'file' && !info.missing && info.sha256) {
      files.push(...(entriesAt.get(file.id) ?? []))
      continue
    }
    files.push({ id: file.id, ...info } as ManifestFile)
    targets.set(at(file.id, 'document'), file.id)
    targets.set(at(file.id, 'image'), file.id)
  }

  const target = (ref: FileRef | null, how: FileClass) => (ref ? (targets.get(at(ref, how)) ?? null) : null)
  return { files, target }
}

/** El horario, normalizado como al guardarlo; lo que no sea un horario, sin horario. */
function resolveSchedule(raw: unknown): ExportClass['scheduleConfig'] {
  if (raw === null || raw === undefined) return null
  const parsed = scheduleConfigSchema.safeParse(raw)
  return parsed.success ? parsed.data : null
}

/**
 * La clase `snapshot` en el formato v1. Los textos van tal cual (los recorta,
 * si hace falta, quien importa); la configuración, ya resuelta por sus normas
 * (sin claves de versiones anteriores); los textos libres con lista cerrada,
 * dentro de su lista. Lo que sale siempre pasa la validación estricta del
 * formato: si no, lanza, porque el error es de quien llama (un fichero sin
 * describir, un id que no es un id local).
 */
/**
 * La clase pasa de lo que admite el formato (más misiones, ficheros… de los que
 * un archivo puede llevar): no se puede exportar, porque no se podría importar.
 */
export class ExportTooLargeError extends Error {
  constructor(readonly entity: string) {
    super(`La clase pasa de lo que admite el formato en ${entity}`)
    this.name = 'ExportTooLargeError'
  }
}

export function serializeSnapshot(snapshot: ClassSnapshot, meta: SerializeMeta): SerializedExport {
  // Cada fichero, con lo que dice de él quien exporta: los que no viajan,
  // fuera, y cada contenido, una vez.
  const { files, target } = manifestFiles(snapshot, meta.files)
  const image = (value: FileRef | null) => target(value, 'image')

  const cls = snapshot.class
  const classData: ExportClass = {
    name: cls.name,
    narrative: cls.narrative,
    schedule: cls.schedule,
    backgroundImage: image(cls.backgroundImage),
    subject: cls.subject,
    language: cls.language,
    educationLevel: cls.educationLevel,
    province: cls.province,
    // Todas las claves, explícitas: no depende de los valores por defecto del destino.
    settings: resolveClassSettings(cls.settings),
    // Sin configurar, sin configurar: los de serie de la instalación que la importe.
    levelConfig: cls.levelConfig === null ? null : resolveLevelConfig(cls.levelConfig),
    rankingConfig: cls.rankingConfig === null ? null : resolveRankingConfig(cls.rankingConfig),
    scheduleConfig: resolveSchedule(cls.scheduleConfig),
    guide: snapshot.guide ? { content: snapshot.guide.content } : null,
  }

  const missions: ExportMission[] = []
  const enigmas: ExportEnigma[] = []
  const hints: ExportHint[] = []
  const documents: ExportDocument[] = []
  const badges: ExportBadge[] = []
  for (const m of snapshot.missions) {
    missions.push({
      id: m.id,
      title: m.title,
      description: m.description,
      status: m.status,
      rarity: m.rarity,
      deadline: m.deadline ? m.deadline.toISOString() : null,
      backgroundImage: image(m.backgroundImage),
      orderIndex: nonNegative(m.orderIndex),
    })
    for (const e of m.enigmas) {
      enigmas.push({
        id: `e${enigmas.length + 1}`,
        missionId: m.id,
        title: e.title,
        description: e.description,
        objectives: e.objectives,
        isOptional: e.isOptional,
        xpReward: nonNegative(e.xpReward),
        coinReward: nonNegative(e.coinReward),
        manaReward: nonNegative(e.manaReward),
        orderIndex: nonNegative(e.orderIndex),
      })
    }
    for (const h of m.hints) {
      hints.push({
        id: `h${hints.length + 1}`,
        missionId: m.id,
        content: h.content,
        orderIndex: nonNegative(h.orderIndex),
        ...normalizeHintCost(h.costType, h.cost),
      })
    }
    for (const d of m.documents) {
      const fileUrl = target(d.fileUrl, 'document')
      if (!fileUrl) continue
      documents.push({
        id: `d${documents.length + 1}`,
        missionId: m.id,
        name: d.name,
        description: d.description,
        fileUrl,
        fileName: d.fileName,
        fileSize: nonNegative(d.fileSize),
        mimeType: d.mimeType,
        tags: d.tags,
        orderIndex: nonNegative(d.orderIndex),
        uploadedAt: d.uploadedAt.toISOString(),
      })
    }
    if (m.badge) {
      badges.push({
        id: `b${badges.length + 1}`,
        missionId: m.id,
        name: m.badge.name,
        description: m.badge.description,
        imageUrl: image(m.badge.imageUrl),
        rarity: oneOf(m.badge.rarity, BADGE_RARITIES, 'common'),
        category: oneOf(m.badge.category, BADGE_CATEGORIES, 'missions'),
      })
    }
  }

  const data: ExportData = {
    class: classData,
    missions,
    enigmas,
    hints,
    prerequisites: snapshot.prerequisites.map((p, i) => ({
      id: `p${i + 1}`,
      missionId: p.missionId,
      requiredMissionId: p.requiredMissionId,
    })),
    documents,
    badges,
    shop: snapshot.shopItems.map((s, i) => ({
      id: `s${i + 1}`,
      name: s.name,
      description: s.description,
      price: nonNegative(s.price),
      active: s.active,
      kind: oneOf(s.kind, SHOP_ITEM_KINDS, 'reward'),
      manaCost: nonNegative(s.manaCost),
      usage: oneOf(s.usage, SHOP_ITEM_USAGES, 'single'),
      lifeRestore: nonNegative(s.lifeRestore),
    })),
    behaviors: snapshot.behaviors.map((b, i) => ({
      id: `bh${i + 1}`,
      kind: oneOf(b.kind, BEHAVIOR_KINDS, 'positive'),
      name: b.name,
      description: b.description,
      xpDelta: b.xpDelta,
      coinDelta: b.coinDelta,
      lifeDelta: b.lifeDelta,
      manaDelta: b.manaDelta,
    })),
  }

  const missionIds = new Set(missions.map(m => m.id))
  const manifest: ExportManifest = {
    format: FORMAT_NAME,
    formatVersion: FORMAT_VERSION_STRING,
    app: { name: 'itakai', version: meta.appVersion ?? API_VERSION },
    exportedAt: (meta.exportedAt ?? new Date()).toISOString(),
    exportId: meta.exportId ?? randomUUID(),
    locale: meta.locale,
    contentLanguage: cls.language,
    scope: 'design',
    counts: {
      missions: data.missions.length,
      enigmas: data.enigmas.length,
      hints: data.hints.length,
      prerequisites: data.prerequisites.length,
      documents: data.documents.length,
      badges: data.badges.length,
      shopItems: data.shop.length,
      behaviors: data.behaviors.length,
      files: files.length,
    },
    omitted: {
      teachers: nonNegative(meta.omitted?.teachers ?? 1),
      teamMissions: [...new Set(meta.omitted?.teamMissions ?? [])].filter(id => missionIds.has(id)),
    },
    files,
  }

  // Lo que se escribe tiene que poder leerse: si no, el error es de quien llama,
  // salvo que la clase pase de lo que admite el formato (`ExportTooLargeError`).
  const checked = STRICT_SCHEMAS.manifest.safeParse(manifest)
  if (!checked.success) {
    if (checked.error.issues.some(issue => issue.code === 'too_big')) throw new ExportTooLargeError('manifest')
    throw new Error(`El manifiesto no cumple el formato: ${checked.error.issues[0]?.message}`)
  }
  for (const entity of DATA_ENTITIES) {
    const result = STRICT_SCHEMAS.data[entity].safeParse(data[entity])
    if (!result.success) {
      if (result.error.issues.some(issue => issue.code === 'too_big')) throw new ExportTooLargeError(entity)
      const issue = result.error.issues[0]
      throw new Error(`${dataEntry(entity)} no cumple el formato en ${issue?.path.join('.')}: ${issue?.message}`)
    }
  }

  return { manifest, data }
}

/** Los JSON del archivo, por su nombre en el ZIP: lo que escribe el exportador y lee `parseExport`. */
export function exportEntries({ manifest, data }: SerializedExport): Record<string, string> {
  const entries: Record<string, string> = { [MANIFEST_ENTRY]: JSON.stringify(manifest, null, 2) }
  for (const entity of DATA_ENTITIES) entries[dataEntry(entity)] = JSON.stringify(data[entity], null, 2)
  return entries
}
