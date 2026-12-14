import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { open, stat, type FileHandle } from 'node:fs/promises'
import type { WriteStream } from 'node:fs'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { ZipFile } from 'yazl'
import { prisma } from '../../config/database.js'
import { activeTeacherWhere, recordClassAction } from '../../utils/class-access.js'
import { jsonShapeOverflow } from '../../utils/json-shape.js'
import { createTransferFile, deleteTransferFile } from '../storage/transfer-files.js'
import {
  TransferFailure,
  registerTransferHandler,
  type TransferContext,
  type TransferResult,
} from '../transfers/transfer-handlers.js'
import { exportableClass } from '../transfers/export-access.js'
import {
  describeSnapshotFiles,
  openVerifiedSource,
  separateDocumentFiles,
  shouldCompress,
  zipSources,
  type ZipFileSource,
} from './export-files.js'
import { exportEntries, ExportTooLargeError, serializeSnapshot } from './format/serialize.js'
import { FORMAT_LIMITS, type SerializedExport } from './format/v1.js'
import { ALL_SNAPSHOT_PARTS, readClassSnapshot, snapshotTransaction } from './snapshot.js'

/**
 * Exportar una clase (C1, entrega 5 del bloque 7): la tarea en segundo plano
 * que escribe el archivo de una clase en `transfers/<id>.zip`.
 *
 * 1. Comprueba que quien la pidió aún puede exportarla (`export-access.ts`).
 * 2. Lee todo el diseño en una sola foto de la base (`REPEATABLE READ`), con
 *    cuántas personas dan la clase y qué misiones eran por equipos.
 * 3. Describe cada fichero y saca su huella (`export-files.ts`).
 * 4. Escribe el ZIP con yazl, en flujo: `manifest.json`, `data/*.json` y
 *    `files/<sha256>.<ext>`, una vez cada contenido; lo ya comprimido, tal
 *    cual, y el resto con *deflate*. Los ficheros se abren de uno en uno, al
 *    llegarles el turno (`addReadStreamLazy`): ninguno espera abierto.
 * 5. Apunta `class.exported` en el historial de la clase, con el `exportId`.
 *
 * yazl no escucha el `error` de los flujos que recibe: cada fichero entra unido
 * con `pipeline` a una comprobación de su huella, que sí lo escucha, y
 * cualquier fallo (un corte del almacenamiento, un fichero cambiado, el disco
 * lleno) cierra la escritura y hace fallar la tarea, sin tirar el proceso.
 * Con `signal` (el tope de tiempo) se para en el momento; el ZIP a medias lo
 * borra la propia tarea y, por si acaso, el ejecutor.
 */

/**
 * El avance, por tramos: la lectura de la base hasta el 5 %; la primera pasada
 * por los ficheros (su huella), por número de ficheros, hasta el 35 %; y la
 * escritura del ZIP, por bytes, hasta el 99 %. El 100 lo pone el ejecutor.
 */
const PROGRESS_READ = 5
const PROGRESS_DESCRIBED = 35
const PROGRESS_WRITTEN = 99

/** Un idioma que cabe en el manifiesto (`es`, `pt-BR`…). */
const LOCALE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/

const aborted = () => new TransferFailure('ABORTED')

function throwIfAborted(signal: AbortSignal) {
  if (signal.aborted) throw aborted()
}

/** El avance de la tarea, por tramos (ver `PROGRESS_READ`). */
function progressMeter(ctx: TransferContext) {
  // Lo guarda el ejecutor, como mucho una vez por segundo; que falle no para la tarea.
  const save = (percent: number) => ctx.setProgress(percent).catch(() => {})
  const between = (from: number, to: number, share: number) =>
    from + Math.min(1, Math.max(0, share)) * (to - from)
  let bytesTotal = 0
  let bytesDone = 0
  return {
    read: () => save(PROGRESS_READ),
    file: (done: number, total: number) =>
      save(between(PROGRESS_READ, PROGRESS_DESCRIBED, total > 0 ? done / total : 1)),
    startWriting(total: number) {
      bytesTotal = total
      void save(PROGRESS_DESCRIBED)
    },
    written(bytes: number) {
      bytesDone += bytes
      void save(between(PROGRESS_DESCRIBED, PROGRESS_WRITTEN, bytesTotal > 0 ? bytesDone / bytesTotal : 1))
    },
  }
}

/** Lo que se lee de la base para exportar, en una sola foto. */
async function readExportData(classId: string) {
  return snapshotTransaction(async tx => {
    const snapshot = await readClassSnapshot(tx, classId, ALL_SNAPSHOT_PARTS)
    if (!snapshot) return null
    // La propietaria incluida: quien importa será la única (el informe lo dice).
    const teachers = await tx.classTeacher.count({ where: { classId, ...activeTeacherWhere('read') } })
    return { snapshot, teachers }
  })
}

/** El idioma de la interfaz de quien exporta, para el manifiesto. */
async function requesterLocale(userId: string) {
  const settings = await prisma.userSettings.findUnique({
    where: { userId },
    select: { language: true },
  })
  const language = settings?.language
  return language && LOCALE.test(language) ? language : 'es'
}

interface ZipWriteOptions {
  signal: AbortSignal
  onBytes: (bytes: number) => void
}

/**
 * Escribe el ZIP en `output`, en flujo: primero los JSON y después cada
 * fichero, abierto solo al llegarle el turno. Resuelve cuando está entero en
 * disco y cerrado; si algo falla o se aborta, rechaza, deja de escribir y lo
 * cierra igual.
 */
async function writeZip(
  output: WriteStream,
  serialized: SerializedExport,
  sources: ZipFileSource[],
  { signal, onBytes }: ZipWriteOptions
) {
  const zip = new ZipFile()
  // Es un PassThrough de Node, aunque sus tipos digan solo «flujo de lectura».
  const zipOutput = zip.outputStream as unknown as Readable
  const mtime = new Date(serialized.manifest.exportedAt)
  /** El primer fallo, y el fichero que se está metiendo en el ZIP. */
  const state: { failure: Error | null; current: Readable | null } = { failure: null, current: null }

  /** El primer fallo para todo: el fichero en curso, la salida del ZIP y, con ella, la escritura. */
  const fail = (error: Error) => {
    if (state.failure) return
    state.failure = error
    state.current?.destroy()
    zipOutput.destroy(error)
  }
  zip.on('error', (error: Error) =>
    fail(error instanceof TransferFailure ? error : new TransferFailure('EXPORT_ZIP_FAILED', error.message))
  )
  const onAbort = () => fail(aborted())
  signal.addEventListener('abort', onAbort, { once: true })

  try {
    for (const [name, text] of Object.entries(exportEntries(serialized))) {
      zip.addBuffer(Buffer.from(text, 'utf8'), name, { mtime, compress: true })
    }
    for (const source of sources) {
      zip.addReadStreamLazy(source.entry, { mtime, compress: shouldCompress(source) }, callback => {
        if (state.failure) return
        openVerifiedSource(source, fail, onBytes).then(
          stream => {
            state.current = stream
            callback(null, stream)
          },
          (error: unknown) =>
            // yazl lo devuelve como su `error`, que ya se escucha arriba.
            callback(
              error instanceof Error ? error : new TransferFailure('EXPORT_FILE_UNREADABLE', String(error)),
              undefined as never
            )
        )
      })
    }
    zip.end()

    try {
      await pipeline(zipOutput, output)
    } catch (error) {
      throw state.failure ?? error
    }
    if (state.failure) throw state.failure
  } catch (error) {
    // Lo que falle antes de empezar a escribir también cierra el fichero.
    output.destroy()
    throw error
  } finally {
    signal.removeEventListener('abort', onAbort)
    if (state.failure) state.current?.destroy()
  }
}

/**
 * ¿Se podría importar un ZIP con estos JSON y estos ficheros? Los topes del
 * importador (`import-files.ts`, ficheros-y-seguridad.md §5.4): entradas,
 * bytes de cada JSON y de todos juntos, sus piezas y lo que ocupa todo
 * descomprimido. Sin esto, una clase muy grande se exportaba bien y luego no
 * había forma de importarla. La compresión de cada fichero ya la cuida
 * `shouldCompress`.
 */
export function fitsImportLimits(json: Record<string, string>, sources: readonly { size: number }[]): boolean {
  if (Object.keys(json).length + sources.length > FORMAT_LIMITS.zipEntries) return false
  let jsonBytes = 0
  for (const text of Object.values(json)) {
    const bytes = Buffer.byteLength(text, 'utf8')
    if (bytes > FORMAT_LIMITS.jsonBytes) return false
    if (jsonShapeOverflow(text, { containers: FORMAT_LIMITS.jsonContainers, values: FORMAT_LIMITS.jsonValues })) {
      return false
    }
    jsonBytes += bytes
  }
  if (jsonBytes > FORMAT_LIMITS.jsonTotalBytes) return false
  const total = sources.reduce((sum, source) => sum + source.size, jsonBytes)
  return total <= FORMAT_LIMITS.zipBytes
}

/**
 * El manejador de las tareas `export`: escribe el ZIP de la clase de la tarea.
 * Ver el comentario del módulo.
 */
export async function exportClassTask(ctx: TransferContext): Promise<TransferResult> {
  const { task, signal } = ctx
  const classId = task.classId
  if (!classId) throw new TransferFailure('CLASS_NOT_FOUND')

  // Se pidió con acceso; si ya no lo tiene (o la clase ya no está), no se hace.
  if (!(await exportableClass(classId, task.requestedById))) {
    throw new TransferFailure('EXPORT_NOT_ALLOWED')
  }
  throwIfAborted(signal)

  // El fichero se crea y se abre ya, y no se vuelve a abrir por su ruta: si el
  // ejecutor lo borra al abortar, lo que quede por escribir va a un fichero ya
  // borrado, que desaparece al cerrarlo.
  const path = await createTransferFile(task.id, 'export')
  let handle: FileHandle | null = null
  try {
    handle = await open(path, constants.O_WRONLY | constants.O_NOFOLLOW)
    throwIfAborted(signal)

    const read = await readExportData(classId)
    if (!read) throw new TransferFailure('CLASS_NOT_FOUND')
    const snapshot = separateDocumentFiles(read.snapshot)
    throwIfAborted(signal)
    const progress = progressMeter(ctx)
    void progress.read()

    const files = await describeSnapshotFiles(snapshot, { signal, onFile: progress.file })

    const exportId = randomUUID()
    let serialized: SerializedExport
    try {
      serialized = serializeSnapshot(snapshot, {
        locale: await requesterLocale(task.requestedById),
        files: files.meta,
        exportId,
        omitted: { teachers: read.teachers, teamMissions: snapshot.teamMissions ?? [] },
      })
    } catch (error) {
      if (error instanceof ExportTooLargeError) throw new TransferFailure('EXPORT_TOO_LARGE')
      throw error
    }
    const sources = zipSources(serialized.manifest, files)
    // Lo que no se podría volver a importar, no se exporta.
    if (!fitsImportLimits(exportEntries(serialized), sources)) throw new TransferFailure('EXPORT_TOO_LARGE')
    progress.startWriting(sources.reduce((sum, source) => sum + source.size, 0))
    throwIfAborted(signal)

    // El flujo se queda el fichero abierto y lo cierra al acabar o al fallar.
    const output = handle.createWriteStream()
    handle = null
    await writeZip(output, serialized, sources, { signal, onBytes: progress.written })
    throwIfAborted(signal)
    // Y el ZIP entero, con sus cabeceras, tiene que poder subirse.
    if ((await stat(path)).size > FORMAT_LIMITS.zipBytes) throw new TransferFailure('EXPORT_TOO_LARGE')

    // En el historial de la clase: quién y cuándo, con el id del archivo para
    // cruzarlo con la clase que salga de importarlo. Sin nombres de fichero.
    await prisma.$transaction(tx =>
      recordClassAction(tx, {
        classId,
        actorId: task.requestedById,
        action: 'class.exported',
        entityType: 'class',
        entityId: classId,
        metadata: { exportId, transferId: task.id },
      })
    )

    return {
      report: {
        exportId,
        formatVersion: serialized.manifest.formatVersion,
        counts: serialized.manifest.counts,
        missingFiles: serialized.manifest.files.filter(file => file.kind === 'file' && file.missing).length,
      },
    }
  } catch (error) {
    if (handle) await handle.close().catch(() => {})
    handle = null
    await deleteTransferFile(task.id, 'export')
    throw signal.aborted && !(error instanceof TransferFailure) ? aborted() : error
  } finally {
    if (handle) await handle.close().catch(() => {})
  }
}

/** Pone el manejador de exportar en el ejecutor de tareas. Al arrancar la API. */
export function registerClassExportHandler() {
  registerTransferHandler('export', exportClassTask)
}
