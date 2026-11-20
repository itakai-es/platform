-- Bloque 7, entrega 4: las tareas en segundo plano de exportar e importar una
-- clase (ver src/modules/transfers/). Solo añade dos enums y una tabla nueva,
-- con sus índices y sus claves ajenas: no toca ninguna fila de ninguna otra
-- tabla.
--
-- - En cascada con la cuenta que la pidió: al borrar la cuenta se van sus
--   tareas (el borrado de cuentas, además, borra antes sus ficheros).
-- - La clase se queda en null si la clase se borra; la purga de la papelera,
--   además, borra las tareas de la clase con sus ficheros.
--
-- Los tres tipos de aviso nuevos van en su propia migración
-- (20261120121000_b7_transfer_notifications): un valor nuevo de un enum no se
-- puede usar en la misma transacción que lo añade.
--
-- Escrita a mano: `migrate dev` propone además borrar el índice GIN y el valor
-- por defecto de `search_vector` de la ayuda, que Prisma no modela. Aquí no se
-- tocan.

-- CreateEnum
CREATE TYPE "ClassTransferKind" AS ENUM ('export', 'import');

-- CreateEnum
CREATE TYPE "ClassTransferStatus" AS ENUM ('uploading', 'queued', 'running', 'done', 'failed', 'expired');

-- CreateTable
CREATE TABLE "class_transfers" (
    "id" TEXT NOT NULL,
    "kind" "ClassTransferKind" NOT NULL,
    "class_id" TEXT,
    "requested_by_id" TEXT NOT NULL,
    "status" "ClassTransferStatus" NOT NULL DEFAULT 'queued',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "file_key" TEXT,
    "size_bytes" BIGINT,
    "options" JSONB,
    "report" JSONB,
    "written_keys" JSONB NOT NULL DEFAULT '[]',
    "error" TEXT,
    "upload_size" BIGINT,
    "upload_chunks" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3),

    CONSTRAINT "class_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "class_transfers_status_created_at_idx" ON "class_transfers"("status", "created_at");

-- CreateIndex
CREATE INDEX "class_transfers_requested_by_id_created_at_idx" ON "class_transfers"("requested_by_id", "created_at");

-- CreateIndex
CREATE INDEX "class_transfers_class_id_created_at_idx" ON "class_transfers"("class_id", "created_at");

-- CreateIndex
CREATE INDEX "class_transfers_expires_at_idx" ON "class_transfers"("expires_at");

-- AddForeignKey
ALTER TABLE "class_transfers" ADD CONSTRAINT "class_transfers_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_transfers" ADD CONSTRAINT "class_transfers_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
