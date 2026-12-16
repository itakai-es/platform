import { configDefaults, defineConfig } from 'vitest/config'

/**
 * Las pruebas que encolan tareas de exportar o importar clases y ponen a
 * trabajar el ejecutor de verdad: el ejecutor coge cualquier tarea de la base,
 * así que dos de estos ficheros a la vez se quitarían las tareas el uno al
 * otro. Van en su propio grupo, después del resto y de una en una.
 */
const TRANSFER_RUNNER_TESTS = [
  'tests/routes/class-transfers.db.test.ts',
  'tests/routes/class-import.db.test.ts',
  'tests/portability/class-export.db.test.ts',
]

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
      include: ['src/**/*.ts'],
      exclude: [
        'src/generated/**',
        'src/types/**',
        'src/index.ts',
      ],
    },
    setupFiles: ['./tests/setup.ts'],
    projects: [
      {
        extends: true,
        test: {
          name: 'api',
          include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
          exclude: [...configDefaults.exclude, ...TRANSFER_RUNNER_TESTS],
        },
      },
      {
        extends: true,
        test: {
          name: 'transfers',
          include: TRANSFER_RUNNER_TESTS,
          // De uno en uno, y cuando ya han acabado los demás.
          fileParallelism: false,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
})
