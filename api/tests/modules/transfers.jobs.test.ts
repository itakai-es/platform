import { describe, it, expect, vi } from 'vitest'

/**
 * Las tareas del planificador de exportar e importar clases: la cola cada 15 s
 * y la limpieza cada hora, para que un ZIP caducado no siga en el disco mucho
 * más de sus 48 horas (decisión 11 del bloque 7). Lo que hace la limpieza se
 * prueba con la base en tests/routes/class-transfers.db.test.ts.
 */

const registerJob = vi.fn()
vi.mock('../../src/utils/scheduler.js', () => ({ registerJob: (job: unknown) => registerJob(job) }))

import {
  TRANSFER_CLEANUP_EVERY_MS,
  registerClassTransferJobs,
  runTransferCleanup,
} from '../../src/modules/transfers/transfers.jobs.js'
import { EXPORT_TTL_MS } from '../../src/modules/transfers/transfer-limits.js'

const HOUR = 60 * 60 * 1000

describe('tareas del planificador de exportar e importar clases', () => {
  it('la limpieza pasa cada hora: un ZIP caducado sigue en el disco, como mucho, 49 horas desde que se hizo', () => {
    registerClassTransferJobs()
    const cleanup = registerJob.mock.calls.map(([job]) => job).find(job => job.name === 'class-transfers-cleanup')
    expect(cleanup).toMatchObject({ everyMs: HOUR, run: runTransferCleanup })
    expect(TRANSFER_CLEANUP_EVERY_MS).toBe(HOUR)
    expect(EXPORT_TTL_MS + cleanup.everyMs).toBeLessThanOrEqual(49 * HOUR)
    // Y empieza poco después de arrancar, no al día siguiente.
    expect(cleanup.firstRunDelayMs).toBeLessThanOrEqual(HOUR)
  })

  it('la cola se sigue mirando cada 15 segundos', () => {
    registerClassTransferJobs()
    const queue = registerJob.mock.calls.map(([job]) => job).find(job => job.name === 'class-transfers')
    expect(queue).toMatchObject({ everyMs: 15 * 1000 })
  })
})
