import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'

/**
 * Las dos migraciones de las tareas de exportar e importar clases (bloque 7,
 * entrega 4): la tabla con sus dos enums, y los tres tipos de aviso nuevos,
 * solos en la suya (un valor nuevo de un enum no se puede usar en la misma
 * transacción que lo añade). Escritas a mano para no aceptar lo que
 * `migrate dev` propone siempre sobre el buscador de la ayuda. Sin base de
 * datos: solo lee el SQL y el esquema. Lo que hacen de verdad lo comprueba
 * tests/routes/class-transfers.db.test.ts contra Postgres.
 */

const read = (name: string) => {
  const raw = readFileSync(
    new URL(`../../prisma/migrations/${name}/migration.sql`, import.meta.url),
    'utf8'
  )
  // Sin comentarios: una sentencia llevada a un comentario no debe contar.
  const sql = raw.replace(/--.*$/gm, '')
  const statements = sql
    .split(';')
    .map(s => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  return { sql, statements }
}

const table = read('20261214100000_b7_class_transfers')
const notices = read('20261214101000_b7_transfer_notifications')
const schema = readFileSync(new URL('../../prisma/schema.prisma', import.meta.url), 'utf8')
const model = schema.match(/model ClassTransfer \{[\s\S]*?\n\}/)?.[0] ?? ''

describe('migraciones de las tareas de exportar e importar', () => {
  it('los tipos de aviso nuevos van solos en su migración', () => {
    expect(notices.statements).toEqual([
      `ALTER TYPE "NotificationType" ADD VALUE 'class_export_ready'`,
      `ALTER TYPE "NotificationType" ADD VALUE 'class_import_done'`,
      `ALTER TYPE "NotificationType" ADD VALUE 'class_import_failed'`,
    ])
  })

  it('la tabla: dos enums, la tabla, cuatro índices y dos claves ajenas, sin nada más', () => {
    const kinds = table.statements.map(s => s.split('(')[0]!.split(' "')[0])
    expect(kinds).toEqual([
      'CREATE TYPE',
      'CREATE TYPE',
      'CREATE TABLE',
      'CREATE INDEX',
      'CREATE INDEX',
      'CREATE INDEX',
      'CREATE INDEX',
      'ALTER TABLE',
      'ALTER TABLE',
    ])
    expect(table.sql).toContain(
      `CREATE TYPE "ClassTransferStatus" AS ENUM ('uploading', 'queued', 'running', 'done', 'failed', 'expired')`
    )
  })

  it('en cascada con la cuenta; la clase se queda en null si se borra', () => {
    expect(table.sql).toMatch(
      /FOREIGN KEY \("requested_by_id"\) REFERENCES "users"\("id"\) ON DELETE CASCADE/
    )
    expect(table.sql).toMatch(/FOREIGN KEY \("class_id"\) REFERENCES "classes"\("id"\) ON DELETE SET NULL/)
  })

  it('ninguna borra ni reescribe nada, ni toca el buscador', () => {
    for (const { sql } of [table, notices]) {
      expect(sql).not.toMatch(/DROP|DELETE FROM|TRUNCATE|UPDATE "|INSERT/i)
      expect(sql).not.toMatch(/search_vector|help_articles/)
    }
  })

  it('el esquema lo modela igual', () => {
    expect(schema).toMatch(
      /enum NotificationType \{[^}]*\bclass_export_ready\b[^}]*\bclass_import_done\b[^}]*\bclass_import_failed\b[^}]*\}/
    )
    expect(model).toMatch(/@@map\("class_transfers"\)/)
    expect(model).toMatch(/onDelete: SetNull/)
    expect(model).toMatch(/onDelete: Cascade/)
    for (const index of [
      '@@index([status, createdAt])',
      '@@index([requestedById, createdAt])',
      '@@index([classId, createdAt])',
      '@@index([expiresAt])',
    ]) {
      expect(model).toContain(index)
    }
  })
})
