# El archivo de una clase: formato v1

Esta página describe el archivo que genera **Exportar la clase** (Ajustes →
Gestión, o «Descargar copia» en la papelera) y que lee **Importar** (Mis
clases). Es para quien quiera leerlo o escribirlo desde otra herramienta: un
conversor, una copia de seguridad automática o una migración. Cómo se usa
desde la aplicación lo cuentan las guías de ayuda «Exportar una clase y
guardar una copia» e «Importar o restaurar una clase desde un archivo».

La fuente de verdad es el código, y esta página sale de él:

| Qué | Dónde |
|---|---|
| Esquemas, listas cerradas y topes | [`api/src/modules/portability/format/v1.ts`](../api/src/modules/portability/format/v1.ts) |
| Versiones y actualizadores | [`format/version.ts`](../api/src/modules/portability/format/version.ts) |
| Lectura y comprobaciones | [`format/parse.ts`](../api/src/modules/portability/format/parse.ts) |
| Escritura | [`format/serialize.ts`](../api/src/modules/portability/format/serialize.ts) |
| Lectura segura del ZIP y de sus ficheros | [`import-files.ts`](../api/src/modules/portability/import-files.ts) |
| Códigos del informe y de rechazo | [`report.ts`](../api/src/modules/portability/report.ts) |
| Un archivo real de la v1.0 | [`api/tests/fixtures/portability/v1.0/class.zip`](../api/tests/fixtures/portability/v1.0/class.zip) |

Si esta página y el código no dicen lo mismo, manda el código.

## 1. Qué es

- Un ZIP con **el diseño de una clase**: su historia, su configuración, sus
  misiones con todo lo que cuelga de ellas, su tienda y sus comportamientos.
- **Nada del alumnado** (ni personas, ni entregas, ni progreso, ni saldos, ni
  asistencia), ni el resto del profesorado, ni los equipos, ni el historial,
  ni nada de la instalación (ids, código de invitación, archivado, papelera,
  publicación como plantilla). Lo que no viaja está anotado, columna a
  columna y con su motivo, en
  [`fields.ts`](../api/src/modules/portability/fields.ts).
- Se llama `itakai.class` y va por la **versión 1.0** del formato. La versión
  del formato no es la de la aplicación: es un contrato propio (apartado 7).
- Importarlo **siempre crea una clase nueva**: nunca pisa una que exista.

## 2. Disposición del ZIP

```
manifest.json
data/class.json
data/missions.json
data/enigmas.json
data/hints.json
data/prerequisites.json
data/documents.json
data/badges.json
data/shop.json
data/behaviors.json
files/<sha256>.<ext>        (uno por cada contenido distinto)
```

- **Lista cerrada de nombres.** Solo `manifest.json`, `data/<entidad>.json` y
  `files/<sha256>.<ext>` (64 cifras hexadecimales en minúscula, un punto y una
  extensión de 1 a 10 caracteres `[a-z0-9]`). Cualquier otra entrada rechaza
  el archivo, **también las entradas de carpeta** (`data/`, `files/`) que
  añaden algunos programas: no las escribas.
- Los nombres se comparan byte a byte. Ninguno decide una ruta de disco ni una
  carpeta del almacenamiento: eso lo decide quien importa, por el uso de cada
  fichero.
- **Sin** entradas repetidas, enlaces simbólicos ni entradas cifradas.
- Los JSON van en UTF-8. El exportador de ITAKAI los escribe con sangría de
  dos espacios, pero da igual cómo se formateen.
- El orden de las entradas no importa. El exportador pone primero el
  manifiesto, luego los datos y al final los ficheros; comprime con *deflate*
  y guarda tal cual (*store*) lo que ya va comprimido (imágenes, vídeo, audio,
  ZIP y documentos de Office) y **cualquier fichero de 1 MB o más**: así
  ninguno que escriba ITAKAI tropieza con la regla de compresión al importarlo
  (apartado 8). Un conversor debería hacer lo mismo.
- Un fichero de `files/` que el manifiesto no nombra se ignora.
- Un `data/<nombre>.json` que no es de esta versión del formato **no se lee
  nunca** (ni se descomprime). En la misma versión rechaza el archivo; en una
  menor más nueva solo se avisa de su nombre (apartado 7).

## 3. El manifiesto (`manifest.json`)

| Campo | Tipo | Qué es |
|---|---|---|
| `format` | `"itakai.class"` | Siempre este valor. Si no, el archivo no es de ITAKAI (`EXPORT_NOT_ITAKAI`). |
| `formatVersion` | texto | La versión del formato, `"mayor.menor"`, sin ceros a la izquierda: `"1.0"`. |
| `app.name` | `"itakai"` | Siempre este valor. |
| `app.version` | texto (1–64) | La versión de ITAKAI que lo escribió. Solo informa: la pantalla de importar la enseña («Copia de ITAKAI 0.9.0 · formato 1.0»). |
| `exportedAt` | fecha ISO 8601 en UTC | Cuándo se escribió. |
| `exportId` | UUID | Uno nuevo en cada exportación. Va al historial de la clase de origen y de la importada, para cruzarlas. |
| `locale` | texto | Idioma de la interfaz de quien exportó (`es`, `ca`, `pt-BR`…). |
| `contentLanguage` | texto o `null` | El idioma del contenido (`Class.language`). No se traduce nada. |
| `scope` | `"design"` | Siempre este valor: el archivo lleva el diseño, sin alumnado. |
| `counts` | objeto | Cuántas filas trae cada fichero de datos: `missions`, `enigmas`, `hints`, `prerequisites`, `documents`, `badges`, `shopItems` (de `shop.json`), `behaviors`, y `files` (las entradas de `files` del manifiesto). Tienen que cuadrar (`EXPORT_COUNT_MISMATCH`). |
| `omitted.teachers` | entero | Cuántas personas daban la clase en el origen, la propietaria incluida. Con más de una, el informe lo dice. |
| `omitted.teamMissions` | lista de ids de misión | Las misiones que se hacían por equipos. Los equipos no viajan: llegan como individuales, y el informe lo dice. |
| `files` | lista | Los ficheros que usa la clase (apartado 6). |

## 4. Los ficheros de datos (`data/*.json`)

`class.json` es un objeto; los demás, listas de filas. Los campos se llaman
como en el esquema de Prisma. En la misma versión del formato, o en una más
vieja, **un campo que no está en esta tabla rechaza el archivo**
(`EXPORT_FIELD_UNKNOWN`), y todos los campos son obligatorios salvo los
marcados como opcionales (un valor `null` donde se admite no es lo mismo que
no ponerlo).

Las fechas van en ISO 8601 y en UTC, terminadas en `Z`
(`2027-05-20T10:00:00.000Z`). Los enteros «≥ 0» caben en un `Int` de
PostgreSQL (hasta 2 147 483 647); los «con signo», entre −2 147 483 647 y ese
mismo valor.

### `class.json`

| Campo | Tipo | Notas |
|---|---|---|
| `name` | texto | El nombre de la clase. Llega tal cual, sin «(copia)». |
| `narrative` | texto o `null` | La historia, en Markdown. |
| `schedule` | texto o `null` | El horario en texto de antes del calendario. |
| `backgroundImage` | id de fichero o `null` | La portada. |
| `subject`, `language`, `educationLevel`, `province` | texto o `null` | Los datos generales. Si la asignatura, el nivel o la provincia no están en las listas de la instalación de destino, se quedan en blanco (`class_metadata_unknown`). |
| `settings` | objeto | Las funcionalidades, **con las diez claves**, todas booleanas: `shop`, `coins`, `mana`, `rankings`, `xp`, `behaviors`, `lives`, `visualEffects`, `sounds`, `missionMap`. Se corrigen con las normas de la aplicación (el maná pide la tienda, la vida pide los comportamientos…); si cambian, `setting_adjusted`. |
| `levelConfig` | objeto o `null` | `null`: los niveles de serie de la instalación. Si no: `mode` (`curve` o `custom`), `baseXp`, `exponent`, `cap`, `levelXp` (opcional; lista de números, la XP para pasar de cada nivel al siguiente) y `tiers` (lista de `{ fromLevel, toLevel, title, color }`). Se corrige con `resolveLevelConfig`. |
| `rankingConfig` | objeto o `null` | `null`: el ranking de serie. Si no: `types` (lista de `xp`, `missions`, `teams`), `mode` (`full`, `top` o `position`), `topN` (`3`, `5` o `10`) y `compare` (booleano o `null`). |
| `scheduleConfig` | lista o `null` | Los tramos del calendario, cada uno con `freq` (`none`, `daily`, `weekly`, `monthly`, `yearly`), `interval`, `weekdays` (0 = lunes … 6 = domingo), `start` y `end` (`HH:MM`), `startDate` (`AAAA-MM-DD`), `ends` (`{ type: never \| on \| after, onDate?, afterCount? }`) y `overrides` (`{ "AAAA-MM-DD": "on" \| "off" }`). |
| `guide` | objeto o `null` | La guía de clase: `{ content }`, en Markdown. |

### `missions.json`

| Campo | Tipo | Notas |
|---|---|---|
| `id` | id local | Lo usan las demás filas para apuntar a la misión. |
| `title` | texto | |
| `description` | texto o `null` | Markdown. |
| `status` | `activa` o `bloqueada` | |
| `rarity` | `comun`, `rara`, `epica` o `legendaria` | Decide el bonus de XP al completarla. |
| `deadline` | fecha o `null` | «Como clase nueva» llega siempre sin fecha; «restaurar», con la suya (si ya pasó, `deadline_past`). |
| `backgroundImage` | id de fichero o `null` | La imagen de la misión. |
| `orderIndex` | entero ≥ 0 | El orden de las misiones (a igualdad, el del fichero). La clase importada respeta además el camino del mapa. |

### `enigmas.json`

| Campo | Tipo | Notas |
|---|---|---|
| `id` | id local | |
| `missionId` | id de misión | |
| `title` | texto | |
| `description` | texto o `null` | |
| `objectives` | lista de textos | |
| `isOptional` | booleano | |
| `xpReward`, `coinReward`, `manaReward` | enteros ≥ 0 | |
| `orderIndex` | entero ≥ 0 | El orden dentro de su misión. |

### `hints.json`

| Campo | Tipo | Notas |
|---|---|---|
| `id` | id local | |
| `missionId` | id de misión | Como mucho 10 pistas por misión: con más, el archivo se rechaza (`EXPORT_HINT_LIMIT`). |
| `content` | texto | |
| `orderIndex` | entero ≥ 0 | |
| `costType` | `coins`, `xp` o `percent` | |
| `cost` | número | Se acota como al guardar: un entero de 0 a 10 000, o de 0 a 100 si es un porcentaje (`value_adjusted` si cambia). |

### `prerequisites.json`

Lo que pide cada misión para abrirse en el mapa de misiones.

| Campo | Tipo | Notas |
|---|---|---|
| `id` | id local | |
| `missionId` | id de misión | La que pide. |
| `requiredMissionId` | id de misión | La que hay que completar antes. |

Una misión no puede pedirse a sí misma (`EXPORT_PREREQUISITE_SELF`), ni pedir
la misma dos veces (`EXPORT_PREREQUISITE_DUPLICATE`), ni pedir más de 3
(`EXPORT_PREREQUISITE_LIMIT`), y los requisitos no pueden formar un círculo
(`EXPORT_PREREQUISITE_CYCLE`).

### `documents.json`

| Campo | Tipo | Notas |
|---|---|---|
| `id` | id local | |
| `missionId` | id de misión | |
| `name` | texto | |
| `description` | texto o `null` | |
| `fileUrl` | id de fichero | Obligatorio: un documento sin fichero no llega. |
| `fileName` | texto | El nombre con el que se descarga. |
| `fileSize` | entero ≥ 0 | Al importar se toma el del fichero real (en un enlace, 0). |
| `mimeType` | texto (hasta 255) | Al importar se toma el de la firma del fichero real (en un enlace, `text/html`, o `video/mp4` si lo era). |
| `tags` | lista de textos | |
| `orderIndex` | entero ≥ 0 | |
| `uploadedAt` | fecha | Cuándo se subió el fichero (no es una fecha de la fila). |

### `badges.json`

La insignia de cada misión.

| Campo | Tipo | Notas |
|---|---|---|
| `id` | id local | |
| `missionId` | id de misión | Una por misión: si hay más, se queda la primera del fichero y las demás se descartan (`badge_extra`). |
| `name` | texto | |
| `description` | texto o `null` | |
| `imageUrl` | id de fichero o `null` | |
| `rarity` | `common`, `rare`, `epic` o `legendary` | |
| `category` | `missions`, `streak`, `xp`, `social` o `level` | |

### `shop.json`

| Campo | Tipo | Notas |
|---|---|---|
| `id` | id local | |
| `name` | texto | |
| `description` | texto | |
| `price` | entero ≥ 0 | En monedas. |
| `active` | booleano | Si lo ve el alumnado. |
| `kind` | `reward` o `power` | Recompensa o poder. |
| `manaCost` | entero ≥ 0 | |
| `usage` | `single` o `unlimited` | |
| `lifeRestore` | entero ≥ 0 | |

Llegan en el orden del fichero.

### `behaviors.json`

| Campo | Tipo | Notas |
|---|---|---|
| `id` | id local | |
| `kind` | `positive` o `negative` | |
| `name` | texto | |
| `description` | texto | |
| `xpDelta`, `coinDelta`, `lifeDelta`, `manaDelta` | enteros con signo | |

Llegan en el orden del fichero.

## 5. Ids locales y referencias

- Cada fila lleva un **id local**, que solo vale dentro del archivo:
  `^[A-Za-z0-9_-]{1,64}$`, único en su fichero (`EXPORT_ID_DUPLICATE`).
- Las relaciones van por id local: `missionId` y `requiredMissionId` apuntan a
  `missions.json`; `backgroundImage`, `fileUrl` e `imageUrl`, a
  `manifest.files`; `omitted.teamMissions`, a `missions.json`. Una referencia
  a algo que no está rechaza el archivo (`EXPORT_REFERENCE_BROKEN`).
- El exportador de ITAKAI los pone así: `m1`, `m2`… (misiones), `e1`…
  (enigmas), `h1`… (pistas), `p1`… (requisitos), `d1`… (documentos), `b1`…
  (insignias), `s1`… (tienda), `bh1`… (comportamientos) y `f1`… (ficheros).
  Pero vale cualquiera que cumpla el patrón: el conversor de MyClassGame usa
  los `_id` de la copia de MyClassGame.
- Ningún id del archivo llega a la base: la clase importada tiene ids nuevos.

## 6. Ficheros

Cada entrada de `manifest.files` es de uno de tres tipos (`kind`):

| `kind` | Campos | Qué es |
|---|---|---|
| `file` | `id`, `sha256`, `size`, `ext`, `mimeType`, `originalName`, `missing` | Un fichero que va en el ZIP como `files/<sha256>.<ext>`; `size` no puede pasar de 50 MB (si no, `EXPORT_LIMIT_EXCEEDED`). Si ya faltaba en la clase de origen al exportarla, `missing: true` con `sha256` y `size` a `null`, y no va en el ZIP: al importar, lo que lo usa llega sin él (`file_missing_in_source`). |
| `link` | `id`, `url` | Un documento de tipo enlace: una dirección `http` o `https` que nunca se descarga. Solo vale como documento. |
| `static` | `id`, `path` | Una ruta de la propia aplicación, que no viaja: `/badges/…` (las insignias de serie) o `/app/…` (las ilustraciones). Solo vale como imagen, y se ve si la instalación de destino la tiene. |

Para qué se usa cada fichero lo dice el campo que lo nombra, y eso decide en
qué carpeta se guarda al importar (nunca el archivo):

| Uso | Campos | Qué admite |
|---|---|---|
| Portada | `class.backgroundImage`, `missions[].backgroundImage` | PNG, JPEG, GIF o WebP. |
| Insignia | `badges[].imageUrl` | Lo mismo, o un SVG que pase el filtro de las insignias ([`svg-filter.ts`](../api/src/utils/svg-filter.ts)): solo formas, degradados, grupos y texto, sin nada que ejecute o cargue algo, sin `use`, `clipPath`, máscaras, patrones, marcadores ni filtros, en UTF-8 y hasta 32 KB. Si no lo pasa, la insignia llega sin imagen (`badge_image_rejected`). |
| Documento | `documents[].fileUrl` | Lo que encaje con su extensión (`pdf`, imágenes, `mp4`, `mov`, `webm`, `mp3`, `ogg`, `wav`, `zip`, Office y OpenDocument, `epub`, `txt`, `csv`, `md`…). Con una extensión que no está en la lista, cualquier contenido: se guarda con el tipo de su firma o, si no tiene una conocida, para descargar. |

Al importar, cada fichero se comprueba entero antes de guardarlo: que venga en
el ZIP, su tamaño (hasta 50 MB), que no comprima demasiado (apartado 8), su
huella (`sha256`) y su **firma**, que
tiene que encajar con su extensión y con su uso. El que no pasa no se guarda y
va al informe; la clase llega igual. Además:

- **Cada contenido va una sola vez.** Dos entradas de `manifest.files` con la
  misma huella rechazan el archivo, y un mismo fichero no puede ser a la vez
  documento (privado) e imagen (pública) (`EXPORT_FILE_USE_MIXED`). Si varias
  filas usan el mismo contenido, todas apuntan a la misma entrada.
- **Los ficheros se copian siempre** en la instalación de destino, con un
  nombre nuevo: la clase importada no depende de la de origen ni del archivo.
- **Un enlace que apunta a un fichero de la instalación de destino se quita**
  (`document_link_to_source`): abriría un fichero sin pasar por el acceso a su
  misión. Un `link` usado como imagen, o una dirección que no es `http` ni
  `https`, también se quita (`file_external_removed`), igual que una ruta
  `static` que no es de las conocidas o se usa como documento
  (`file_static_unknown`).

## 7. Versiones

`formatVersion` es `mayor.menor`. Comparada con la versión que sabe leer la
instalación (hoy, la 1.0):

| El archivo es de… | Qué hace la importación |
|---|---|
| La misma mayor y una menor igual o más vieja | Lo lee en modo estricto: un campo, un fichero de datos o un valor que no son del formato lo rechazan. |
| La misma mayor y una menor **más nueva** (una instalación más al día) | Lo importa. Los campos que no conoce se quitan y van al informe (`newer_version_field`, con `field`); los ficheros de datos que no conoce ni se leen, y el informe solo dice su nombre (`newer_version_field`, con `entry`). Un valor fuera de una lista cerrada, en cambio, lo sigue rechazando. |
| Una mayor **más vieja** | Lee todos sus ficheros de datos (el actualizador puede necesitarlos), lo actualiza paso a paso con los actualizadores de `version.ts` y lo importa (`format_upgraded`). Si falta un paso, lo rechaza (`EXPORT_VERSION_UNSUPPORTED`). |
| Una mayor **más nueva** | Lo rechaza (`EXPORT_VERSION_TOO_NEW`, con `version` y `supported`): hay que actualizar ITAKAI. |

Cómo evoluciona el formato:

- **Un campo nuevo y opcional** sube la menor (1.0 → 1.1) y entra en el
  esquema con su valor por defecto: un archivo 1.0 sigue entrando, y uno 1.1
  entra en una instalación 1.0 sin ese campo.
- **Un cambio que rompe** sube la mayor (1 → 2) y lleva su actualizador de la
  anterior a la nueva, que no se borra nunca.
- Cada versión nueva añade su **fichero de referencia** en
  `api/tests/fixtures/portability/v<mayor>.<menor>/`: un ZIP de verdad y lo
  que tiene que dar al importarlo. Los de versiones viejas no se borran ni se
  regeneran nunca, y la prueba `tests/portability/format-golden.db.test.ts`
  los importa todos con el código de hoy.
- Las guardas de `tests/portability/format-guards.test.ts` fallan si la base
  o el código ganan algo que el formato no tiene: una columna, un modelo, una
  clave de la configuración o un valor de una lista cerrada.

## 8. Topes

Cortan un archivo manipulado, no una clase de verdad: llevan mucho margen
sobre una clase grande (50 misiones, 300 enigmas).

Son los mismos al exportar y al importar: una clase que no se podría volver a
importar no se exporta (la tarea falla con `EXPORT_TOO_LARGE`, apartado 10).

**Del ZIP**, mirados antes de descomprimir nada y otra vez al descomprimir:

| Tope | Valor | Si se pasa |
|---|---|---|
| Tamaño del ZIP y de todo lo que lleva descomprimido | 2 GB | Se rechaza (`EXPORT_ZIP_INVALID`, `too_large`). |
| Entradas | 5000: el manifiesto, los 9 ficheros de datos y hasta 4990 ficheros | Se rechaza (`too_many_entries`). |
| Cada JSON que se lee | 16 MB | Se rechaza (`EXPORT_JSON_TOO_LARGE`, con `entry`). |
| Todos los JSON que se leen, juntos | 32 MB, mirado antes de descomprimir ninguno más que el manifiesto | Se rechaza (`EXPORT_JSON_TOO_LARGE`, con `max`). |
| Piezas de cada JSON, contadas antes de leerlo (`JSON.parse`) | 200 000 listas u objetos y 2 millones de valores | Se rechaza (`EXPORT_LIMIT_EXCEEDED`, con `entry` y `max`). |
| Cada fichero de `files/` | 50 MB | Un `size` mayor en el manifiesto rechaza el archivo; una entrada del ZIP mayor, solo ese fichero (`file_too_large`). Al exportar, un fichero mayor va como ausente. |
| Compresión de cada fichero de `files/` | De más de 1 MB descomprimido, no más de 100 veces lo que pesa en el ZIP | Ese fichero se deja fuera (`file_too_large`, con `reason: "compression"`). |
| Compresión de todos los ficheros de `files/` juntos | De más de 16 MB descomprimidos, no más de 100 veces lo que pesan en el ZIP | Se rechaza el ZIP entero (`EXPORT_ZIP_INVALID`, `too_compressed`, con `max`). |

Las piezas se cuentan porque lo que más memoria gasta al leer un JSON es la
cantidad de listas, objetos y valores, no sus bytes (16 MB de `[[],[],…]` son
millones de listas). La clase más grande que admite el formato se queda muy
por debajo. La regla de compresión corta un ZIP de pocos MB que se volvería
gigas en el disco; ni las imágenes, ni el vídeo, ni un texto o un PDF de
verdad se acercan, y el exportador guarda sin comprimir lo de 1 MB o más.

**De filas**, en el manifiesto y en los datos (más, `EXPORT_LIMIT_EXCEEDED`):

| | Máximo |
|---|---|
| Ficheros (`manifest.files`) | 4990 (las 5000 entradas del ZIP menos el manifiesto y los 9 ficheros de datos) |
| Misiones | 1000 |
| Enigmas | 20 000 |
| Pistas | 10 000 (y 10 por misión) |
| Requisitos | 3000 (y 3 por misión) |
| Documentos | 10 000 |
| Insignias | 5000 (y una por misión) |
| Artículos de la tienda | 1000 |
| Comportamientos | 1000 |
| Tramos de niveles (`tiers`) y XP por nivel (`levelXp`) | 200 cada uno |
| Tipos de ranking | 10 |
| Tramos del calendario | 500 (la clase se queda con los 50 primeros) |
| Días de la semana de un tramo | 50 |
| Excepciones de un tramo (`overrides`) | 1000 |

**De texto**, en caracteres. Un texto más largo **no rechaza el archivo**: se
recorta y va al informe (`text_clipped`, con `field` y `max`). Nunca están por
debajo de lo que admite la aplicación al guardar, así que lo que exporta
ITAKAI vuelve a entrar entero.

| Fichero | Campo | Máximo |
|---|---|---|
| `class.json` | `name` | 200 |
| | `narrative`, `schedule`, `guide.content` | 50 000 |
| | `subject`, `language`, `educationLevel`, `province` | 120 |
| `missions.json` | `title` / `description` | 200 / 50 000 |
| `enigmas.json` | `title` / `description` | 200 / 50 000 |
| | `objectives` | 50 objetivos de 500 |
| `hints.json` | `content` | 1000 |
| `documents.json` | `name`, `fileName` / `description` | 1000 / 50 000 |
| | `tags` | 100 etiquetas de 200 |
| `badges.json` | `name` / `description` | 1000 / 50 000 |
| `shop.json`, `behaviors.json` | `name` / `description` | 60 / 200 |

De **todo** texto del archivo, también los de dentro de la configuración, se
quitan nada más leerlo los caracteres de control (salvo el tabulador y los
saltos de línea) y los medios caracteres sueltos (medio emoji, un sustituto de
UTF-16 sin su pareja), que PostgreSQL no puede guardar
([`utils/storable-text.ts`](../api/src/utils/storable-text.ts)). Cada campo
que cambia va al informe (`value_adjusted`). La configuración se vuelve a
limpiar después de corregirla con sus normas, que recortan algunos textos (el
título de un nivel).

## 9. Qué se comprueba, en orden

1. Los nombres del ZIP, sus topes (entradas, bytes y compresión), entradas
   repetidas, enlaces y cifradas.
2. El manifiesto y su versión (apartado 7), que dicen qué ficheros de datos
   se leen; después, el tope de todos los JSON juntos. Cada JSON se lee con su
   tope de bytes y de piezas, se valida y se suelta antes del siguiente.
3. La estructura, con zod: tipos, listas cerradas y campos que sobran. La
   validación para en los primeros fallos y rechaza por el primero.
4. Ids únicos y referencias que existen.
5. Recuentos que cuadran con `manifest.counts`.
6. El mapa de misiones: sin requisitos a sí mismas, repetidos, de más ni en
   círculo.
7. Pistas e insignias por misión.
8. Los valores: textos recortados y configuración corregida por sus normas.
9. Lo que depende de la instalación de destino: los datos generales que no
   están en sus listas y si tiene la IA configurada.
10. Cada fichero, al guardarlo (apartado 6).

Lo que no tiene arreglo (pasos 1 a 7) **rechaza el archivo entero** y no se
crea nada. Lo demás se corrige o se deja fuera y va al informe: un aviso nunca
impide importar. La clase se crea en una sola transacción; si algo falla a
medias, se borra lo que se había escrito.

## 10. El informe

Cada aviso es un objeto así:

```json
{ "code": "deadline_past", "entity": "missions", "ref": "m3", "detail": { "deadline": "2020-05-20T10:00:00.000Z", "title": "La prueba" } }
```

- `code`: qué pasa (abajo).
- `entity`: en qué fichero de datos (`class`, `missions`, `enigmas`,
  `hints`, `prerequisites`, `documents`, `badges`, `shop`, `behaviors`),
  `manifest`, `files` o `null`.
- `ref`: el id local de la fila, o `null`.
- `detail`: cifras, nombres de campo y fechas para el texto, nunca frases.
  Todo aviso que habla de un elemento del diseño (con `entity` y `ref`) lleva
  además **`detail.title`**, para que la pantalla diga de cuál habla: el título
  de la misión o del enigma, el texto de la pista, el nombre del documento, de
  la insignia, del artículo o poder de la tienda o del comportamiento, o el
  nombre original del fichero. Nunca nada de personas. Lo pone el lector al
  acabar el informe, con la misma limpieza y el mismo tope que el resto.

La API solo da códigos: los textos, en los diez idiomas, los pone la
aplicación (`teacher.classes.import.codes.<código>` en `app/i18n/locales`).
Un informe guarda como mucho **500 avisos** con su detalle; los demás solo se
cuentan, por código, en un último aviso `report_truncated`. Cada texto de un
aviso se limpia y se recorta a 200 caracteres.

El informe se ve antes de crear la clase, queda guardado en la tarea de
importación y se enseña en la clase importada a quien la importó, hasta que lo
cierra. El historial de la clase (`class.imported`) guarda solo cuántos avisos
hubo de cada código.

### Avisos del archivo

| Código | Qué quiere decir | `detail` |
|---|---|---|
| `deadline_past` | Una fecha límite que ya ha pasado (solo al restaurar). | `deadline` |
| `text_clipped` | Un texto o una lista más larga que su tope, recortada. | `field`, `max` |
| `setting_adjusted` | Funcionalidades, niveles, ranking u horario corregidos por sus normas. | `field` |
| `value_adjusted` | Un valor de una fila recolocado (el coste de una pista, un carácter de control). | `field` |
| `newer_version_field` | Un campo o un fichero de una versión más nueva del formato, ignorado. | `field` o `entry` |
| `badge_extra` | Una insignia de más en una misión, descartada. | `missionId` |
| `team_mission` | Una misión que se hacía por equipos: llega individual. | |
| `teachers_not_imported` | La daba más de una persona: se la queda quien importa. | `teachers` |
| `schedule_past` | Tramos del horario que ya han terminado. | `slots` |
| `mission_map_on` | El mapa de misiones (beta) llega encendido. | |
| `format_upgraded` | Era de una mayor más vieja y se ha actualizado. | `from` |

### Avisos de los ficheros y de la instalación de destino

| Código | Qué quiere decir |
|---|---|
| `file_missing_in_source` | El fichero ya faltaba en la clase de origen al exportarla. |
| `file_missing_in_archive` | El manifiesto lo nombra, pero no viene en el ZIP. |
| `file_hash_mismatch` | No cuadra con su huella. |
| `file_type_mismatch` | Su firma no es la de su extensión, o no se admite en ese uso. |
| `file_too_large` | Pasa del tope de un fichero. Con `reason: "compression"`, descomprimido ocuparía más de 100 veces lo que pesa en el ZIP (apartado 8). |
| `file_external_removed` | Una dirección de fuera donde solo vale un fichero: se quita. |
| `file_static_unknown` | Una ruta de la aplicación que no es de las conocidas: se quita. |
| `document_link_to_source` | Un enlace a un fichero de la instalación de destino: se quita. |
| `badge_image_rejected` | La imagen de una insignia no pasa el filtro de SVG. |
| `class_metadata_unknown` | Asignatura, nivel o provincia fuera de las listas de la instalación (`field`, `value`). |
| `ai_not_configured` | La instalación de destino no tiene la IA configurada. |

Los de ficheros llevan `entity: "files"`, el id del fichero en `ref` y en
`detail` el uso (`use`: `cover`, `document` o `badge`), su nombre original
(`fileName`, y también `title` si lo tiene) y, si hace falta, por qué
(`reason`).

### Avisos de una copia de MyClassGame

La copia («Backup») de MyClassGame no es un archivo de este formato, pero
pasa por el mismo camino: el conversor
([`myclassgame/convert.ts`](../api/src/modules/portability/myclassgame/convert.ts))
escribe la clase en el formato v1 y la vuelve a leer con el mismo lector. Sus
avisos empiezan por `mcg_`: los que dicen qué regla se ha aplicado y con qué
cálculo (`mcg_completion_bonus`, `mcg_levels_curve`, `mcg_hp_scaled`,
`mcg_coins_from_xp`…) y los que dicen qué no se ha traído y cuántos había
(`mcg_students_not_imported`, `mcg_images_not_imported`,
`mcg_badges_not_imported`…). La lista entera, con su `detail`, está en
`report.ts`. La copia es un solo JSON de hasta 16 MB, y también se cuentan
sus piezas antes de leerla (hasta un millón de listas u objetos y 8 millones
de valores; si no, `MCG_NOT_RECOGNIZED` con `reason: "too_large"`).

### Motivos de rechazo

| Código | Qué quiere decir |
|---|---|
| `EXPORT_ZIP_INVALID` | El ZIP no se puede abrir con seguridad. `detail.reason`: `unreadable`, `too_many_entries`, `too_large`, `too_compressed` (sus ficheros, juntos, ocuparían descomprimidos más de `detail.max` veces lo que pesan), `duplicate_entry`, `symlink` o `encrypted`. |
| `EXPORT_ENTRY_UNEXPECTED` | Una entrada que no es del formato. |
| `EXPORT_ENTRY_MISSING` | Falta el manifiesto o un fichero de datos. |
| `EXPORT_JSON_TOO_LARGE` | Un JSON que pasa de 16 MB (`detail.entry`), o todos los que se leen, juntos, de 32 MB (`detail.max`). |
| `EXPORT_JSON_INVALID` | Un JSON que no se puede leer (o no es UTF-8). |
| `EXPORT_NOT_ITAKAI` | No es un archivo de una clase de ITAKAI. |
| `EXPORT_VERSION_INVALID` | La versión no se entiende. |
| `EXPORT_VERSION_TOO_NEW` | De una mayor más nueva. |
| `EXPORT_VERSION_UNSUPPORTED` | De una mayor más vieja que ya no se sabe actualizar. |
| `EXPORT_STRUCTURE_INVALID` | Un campo con un tipo o una forma que no es la del formato. |
| `EXPORT_FIELD_UNKNOWN` | Un campo que el formato no tiene. |
| `EXPORT_ENUM_UNKNOWN` | Un valor fuera de su lista cerrada. |
| `EXPORT_LIMIT_EXCEEDED` | Más filas o elementos de los que admite el formato, o un JSON con más piezas de las que se leen (`detail.entry` y `detail.max`). |
| `EXPORT_ID_DUPLICATE` | Dos filas con el mismo id en un fichero. |
| `EXPORT_REFERENCE_BROKEN` | Una referencia a algo que no está. |
| `EXPORT_COUNT_MISMATCH` | Los recuentos del manifiesto no cuadran. |
| `EXPORT_PREREQUISITE_SELF`, `_DUPLICATE`, `_LIMIT`, `_CYCLE` | Requisitos del mapa imposibles (apartado 4). |
| `EXPORT_HINT_LIMIT` | Una misión con más de 10 pistas. |
| `EXPORT_FILE_USE_MIXED` | Un mismo contenido como documento y como imagen, o dos veces en el manifiesto. |
| `MCG_NOT_RECOGNIZED`, `MCG_BROKEN` | No es una copia de MyClassGame, o lo es pero está rota. |

Un rechazo lleva el fichero de datos (`entity`), la fila (`ref`) y dónde
(`detail.path`, por ejemplo `missions[3].status`).

### Códigos de las tareas

Exportar e importar van en segundo plano, como tareas. Además de los rechazos
de arriba, una tarea puede acabar con un código propio (el `error` de la tarea,
en `GET /transfers/:id` y `GET /teacher/imports/:id`) o una ruta puede
responder con él. Los que tocan al formato y a sus topes:

| Código | Cuándo |
|---|---|
| `EXPORT_TOO_LARGE` | Al exportar: la clase pasa de lo que admite el formato (misiones, ficheros…), de las entradas o los bytes del ZIP, o de los topes de sus JSON (apartado 8). No se exporta lo que no se podría volver a importar. Se mira antes de escribir el ZIP y, el ZIP entero, al acabar. |
| `IMPORT_ANALYSIS_IN_PROGRESS` | Se pide leer un archivo que ya se está leyendo (409). Nunca hay dos lecturas a la vez del mismo archivo. |
| `IMPORT_ANALYSIS_INTERRUPTED` | La lectura anterior se cortó a mitad (el proceso se reinició, por ejemplo): la tarea se cierra con este código y se borra lo subido (409). Hay que subirlo otra vez. |
| `IMPORT_ANALYSIS_FAILED` | Un fallo de la propia instalación al leerlo, que no es un rechazo del archivo: la tarea se cierra y se borra lo subido. |
| `IMPORT_EXPIRED` | Un archivo ya leído que no se empezó a importar en dos horas: la tarea falla y se borra lo subido (una copia de MyClassGame lleva datos del alumnado). Una subida sin terminar falla a las 24 horas sin trozos nuevos, o a las 24 horas de abrirla (`UPLOAD_ABANDONED`). |

## 11. Si escribes un conversor

- Escribe el formato tal cual lo describe esta página, con `formatVersion`
  `"1.0"` y `app.name` `"itakai"`, y prueba el ZIP con **Importar**: el paso de
  revisar enseña la vista previa y el informe sin crear nada.
- Mira el archivo de referencia
  ([`v1.0/class.zip`](../api/tests/fixtures/portability/v1.0/class.zip)): es
  una clase de prueba con todos los casos, escrita por el exportador.
- No pongas entradas de carpeta en el ZIP, ni ficheros que el manifiesto no
  nombre, ni dos entradas para el mismo contenido.
- Si algo de tu herramienta no tiene sitio en ITAKAI, no lo inventes: déjalo
  fuera. El conversor de MyClassGame es un buen modelo: convierte a la
  instantánea, la escribe con `serializeSnapshot` y la lee con `parseExport`,
  así que pasa por las mismas comprobaciones que un ZIP.
