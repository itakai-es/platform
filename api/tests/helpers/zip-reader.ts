import yauzl from 'yauzl'

/** Una entrada de un ZIP leída entera: su nombre, cómo va comprimida y sus bytes. */
export interface ZipEntryRead {
  name: string
  /** 0, tal cual (*store*); 8, *deflate*. */
  compressionMethod: number
  data: Buffer
}

/**
 * Lee entero un ZIP de las pruebas (el de una exportación) con yauzl, que
 * comprueba el CRC y el tamaño de cada entrada. En el orden en que van.
 */
export async function readZip(path: string): Promise<ZipEntryRead[]> {
  const zip = await yauzl.openPromise(path, { lazyEntries: true, strictFileNames: true })
  const entries: ZipEntryRead[] = []
  try {
    for await (const entry of zip.eachEntry()) {
      const stream = await zip.openReadStreamPromise(entry)
      const chunks: Buffer[] = []
      for await (const chunk of stream) chunks.push(chunk as Buffer)
      entries.push({
        name: entry.fileName,
        compressionMethod: entry.compressionMethod,
        data: Buffer.concat(chunks),
      })
    }
  } finally {
    zip.close()
  }
  return entries
}

/** Los JSON del archivo (`manifest.json` y `data/*.json`) como texto, para `parseExport`. */
export function jsonEntries(entries: ZipEntryRead[]): Record<string, string> {
  return Object.fromEntries(
    entries.filter(e => e.name.endsWith('.json')).map(e => [e.name, e.data.toString('utf8')])
  )
}
