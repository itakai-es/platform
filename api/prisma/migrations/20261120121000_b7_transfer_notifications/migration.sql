-- Bloque 7, entrega 4: los avisos de exportar e importar una clase. Le llegan a
-- quien lo pidió al terminar, solo en la aplicación: «la copia está lista»,
-- «clase importada» y «no se ha podido importar».
--
-- Van solos en esta migración: un valor nuevo de un enum no se puede usar en
-- la misma transacción que lo añade.

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'class_export_ready';

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'class_import_done';

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'class_import_failed';
