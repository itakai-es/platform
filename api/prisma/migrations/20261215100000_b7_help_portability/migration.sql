-- Ayuda del bloque 7 (C1, C2 y C3, entrega 10): llevarse una clase en un archivo.
-- Tres guías nuevas del profesorado, en «Clases»: «Exportar una clase y guardar una
-- copia», «Importar o restaurar una clase desde un archivo» y «Pasar una clase desde
-- MyClassGame». Y se corrigen las que el bloque ha dejado cortas: lo que se recupera
-- con una copia descargada, «Descargar copia» en la papelera, el tercer camino para
-- crear una clase, exportar con acceso de lectura, la exportación y la importación en
-- el historial, los avisos de copias e importaciones, y «Documentos e insignias» al
-- duplicar.
--
-- Las correcciones parten del texto vigente, el de la 0.9.0
-- (20261121130000_help_v090_content), con sus imágenes. Como el resto del contenido
-- de serie, el panel de administración manda. Cada INSERT solo crea lo que no exista
-- y va al final de su categoría; cada UPDATE solo cambia un campo si sigue
-- exactamente con el texto de serie, así que lo que alguien haya editado se queda
-- como está. Siempre por slug de categoría y de artículo, nunca por id.

-- clases/exportar-una-clase-y-guardar-una-copia
INSERT INTO "help_articles" ("id", "category_id", "slug", "title", "summary", "cover_image", "body", "locale", "status", "order_index", "featured", "audience", "kind", "published_at", "updated_at")
SELECT gen_random_uuid()::text, c."id", $itakai$exportar-una-clase-y-guardar-una-copia$itakai$, $itakai$Exportar una clase y guardar una copia$itakai$, $itakai$Descarga en un archivo el diseño de tu clase, sin nada del alumnado, para guardarlo, llevarlo a otra instalación o volver a crear la clase.$itakai$, $itakai$/app/ayuda/almacenamiento.svg$itakai$, $itakai$**Exportar la clase** descarga un archivo con el diseño de tu clase: un .zip para guardarlo, llevar la clase a otra instalación de ITAKAI o volver a crearla con **Importar**. Exportar no cambia nada de la clase.

## Qué lleva

- La historia y la portada, la guía de clase, el horario y los datos generales: asignatura, nivel educativo, idioma y provincia.
- Las funcionalidades, los niveles y las opciones del ranking.
- Las misiones, en su orden, con sus enigmas, sus pistas, sus fechas límite, lo que pide cada una para abrirse en el [mapa de misiones](/ayuda/misiones/el-mapa-de-misiones), sus documentos y su insignia.
- La tienda y los comportamientos.

**No lleva nada de tu alumnado**: ni las personas, ni sus entregas, ni su progreso, ni sus saldos, ni la asistencia. Tampoco el resto del profesorado, los equipos, el historial ni el código de invitación.

## Paso a paso

**1.** En la clase, abre **Ajustes** y pulsa **Gestión**.

**2.** En **Exportar la clase**, pulsa **Exportar**. No hay nada que confirmar.

**3.** La copia se prepara en segundo plano, y mientras tanto pone **Preparando la copia…**. En una clase con vídeos puede tardar unos minutos: puedes seguir trabajando o salir de la página.

**4.** Cuando está lista, te llega un aviso en **Avisos**, «La copia de tu clase está lista», que te lleva a **Gestión**. Allí pone **Copia lista**, con la fecha y lo que ocupa. Pulsa **Descargar**.

En el [historial](/ayuda/clases/el-historial-de-la-clase) de la clase queda apuntado quién la exportó.

## Quién puede y durante cuánto tiempo

- Puede exportar cualquier persona del profesorado de la clase, también con acceso de **lectura**, como al duplicarla. Una clase archivada se exporta igual.
- La copia solo la descarga quien la pidió, y mientras siga teniendo acceso a la clase. Si otra persona del profesorado quiere una, que pulse **Exportar** desde su cuenta.
- Se puede descargar durante **48 horas**: junto a **Descargar** pone hasta cuándo. Después se borra, y si la necesitas otra vez, vuelve a exportar.
- Puedes tener en marcha una sola copia o importación a la vez, y pedir hasta cinco al día entre las dos.

## Dónde guardarla

Guárdala donde guardas tus materiales de clase: en tu ordenador, en una memoria USB o en el espacio de tu centro en la nube. Lleva los documentos de tus misiones, así que trátala como a ellos.

No la abras para cambiar nada dentro. Al importarla, ITAKAI comprueba cada parte, y un archivo retocado puede no entrar.

## Desde la papelera

Mientras una clase está en la [papelera](/ayuda/clases/la-papelera-de-clases), quien tiene su propiedad todavía puede guardar su diseño:

**1.** En **Mis clases**, abre **Papelera**.

**2.** En la clase, pulsa **Descargar copia**. La copia se prepara igual, y te llega el aviso.

**3.** Cuando esté lista, pulsa otra vez **Descargar copia** para bajarla.

Las copias que pediste antes de enviar la clase a la papelera ya no se pueden descargar: pide otra desde allí, antes de pulsar **Borrar ya** o de que pasen los 30 días.

## Volver a usarla

Con el archivo puedes crear una clase nueva cuando quieras, en esta instalación o en otra: lo cuenta [importar o restaurar una clase desde un archivo](/ayuda/clases/importar-o-restaurar-una-clase-desde-un-archivo).$itakai$, 'es', 'publicado'::"HelpArticleStatus", (SELECT COALESCE(MAX(a."order_index"), -1) + 1 FROM "help_articles" a WHERE a."category_id" = c."id"), false, 'profesor'::"HelpAudience", 'guia'::"HelpArticleKind", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "help_categories" c WHERE c."slug" = $itakai$clases$itakai$
ON CONFLICT ("category_id", "slug", "locale") DO NOTHING;

-- clases/importar-o-restaurar-una-clase-desde-un-archivo
INSERT INTO "help_articles" ("id", "category_id", "slug", "title", "summary", "cover_image", "body", "locale", "status", "order_index", "featured", "audience", "kind", "published_at", "updated_at")
SELECT gen_random_uuid()::text, c."id", $itakai$importar-o-restaurar-una-clase-desde-un-archivo$itakai$, $itakai$Importar o restaurar una clase desde un archivo$itakai$, $itakai$Crea una clase nueva a partir de un archivo de ITAKAI, de esta instalación o de otra: los dos modos, cómo llega y el informe de lo que hay que revisar.$itakai$, $itakai$/app/ayuda/clase-nueva.svg$itakai$, $itakai$Con **Importar**, en **Mis clases**, creas una clase a partir de un archivo exportado desde ITAKAI: un .zip que puede venir de esta misma instalación o de otra, como la de tu centro. El archivo no cambia y ninguna de tus clases se toca: siempre se crea una nueva. El mismo botón convierte también la copia de una clase de MyClassGame, como cuenta [pasar una clase desde MyClassGame](/ayuda/clases/pasar-una-clase-desde-myclassgame).

Si la clase que quieres recuperar sigue en la [papelera](/ayuda/clases/la-papelera-de-clases), no la importes: **Restaurar** la devuelve con su alumnado y su progreso.

## Paso a paso

**1. Elige el archivo.** En **Mis clases**, pulsa **Importar**. Arrastra el archivo a **Archivo de la clase**, o pulsa para elegirlo, y después **Subir y revisar**. Puede pesar hasta 2 GB. Si se corta la conexión, la retomas con **Continuar la subida**, sin empezar de cero.

**2. Revisa.** En **Lo que trae el archivo** ves la clase como la ficha de una plantilla y, debajo, lo que hay que revisar. En **Cómo quieres traerla**, elige uno de los dos modos y pulsa **Crear la clase**.

**3. Listo.** La clase se crea en segundo plano. Puedes cerrar la ventana: cuando esté, te llega el aviso «Clase importada». Si la dejas abierta, pulsa **Ir a la clase**.

## Los dos modos

- **Como clase nueva**: las misiones llegan sin fecha límite, como desde una plantilla. Es para volver a usar una clase en otro curso o con otro grupo.
- **Restaurar la copia tal cual**: las misiones llegan con sus fechas límite. Es para recuperar una clase tal como la guardaste. Las fechas que ya han pasado salen en el informe, para que las cambies o las quites.

Todo lo demás llega igual en los dos.

## Cómo llega la clase

- **Es tuya**: tienes su propiedad y eres la única persona de su profesorado. Si la daba más gente, el informe lo dice, y puedes [añadir a quien quieras](/ayuda/clases/compartir-una-clase-con-otros-profesores).
- **Con su nombre**, tal cual, **sin archivar**, sin publicar como plantilla y **con un código de invitación nuevo**.
- **Sin alumnado**: [invita a tu alumnado](/ayuda/primeros-pasos/invitar-alumnos-a-una-clase) o crea sus cuentas.
- Con todo lo que lleva el archivo, también la guía de clase, el horario y los datos generales, que duplicar no copia. Si la asignatura, el nivel educativo o la provincia no están en las listas de esta instalación, se quedan en blanco: elígelos en **Ajustes → Datos generales**.
- Con las misiones activas o bloqueadas, como estaban. Revisa las activas antes de dar el código: tu alumnado podrá entregarlas en cuanto entre. Una misión que se hacía por equipos llega como individual, porque los equipos no viajan.

## Las cosas por revisar

El informe dice lo que ha llegado distinto o conviene mirar, en tres grupos: **Para revisar**, **Adaptado a ITAKAI** y **No se ha traído**. Lo ves antes de crear la clase, y después lo tienes en ella: arriba sale el aviso **Viene de un archivo de ITAKAI**, con cuántas cosas hay por revisar y, si hay alguna, **Ver el informe**. Solo lo ves tú, y sigue ahí hasta que pulsas **Cerrar**; una vez cerrado, ya no vuelve.

## Documentos e imágenes

La portada, las imágenes de las misiones, los documentos y las imágenes de las insignias vienen dentro del archivo y se copian en esta instalación: la clase nueva no depende ni de la original ni del archivo.

ITAKAI comprueba cada fichero. Si está dañado, no es del tipo que dice o pasa de 50 MB, la clase llega sin él y el informe lo dice. Una insignia cuya imagen no pasa el control de seguridad llega sin imagen. Los documentos que son un enlace a una página de fuera llegan como enlace, pero un enlace a un fichero guardado en esta instalación se quita: vuelve a subir ese fichero.

## Archivos de otra versión de ITAKAI

- **De una versión anterior**: se importa, y si hace falta ponerlo al día, el informe lo dice.
- **De una versión más nueva**: entra si esta instalación sabe leer su formato. Lo que no entiende se deja fuera y sale en el informe.
- Si esta instalación no sabe leerlo, no se importa, y el aviso dice que hay que actualizar ITAKAI. Pídeselo a quien administra vuestra instalación.

## Si no se puede importar

Si el archivo está dañado, incompleto o no es una clase de ITAKAI, lo ves al subirlo, con el motivo, y no se crea nada. Si algo falla mientras se crea la clase, te llega el aviso «No se ha podido importar la clase»: no se ha creado ninguna clase ni ha cambiado nada, y puedes volver a intentarlo. Si el archivo está dañado, descárgalo o expórtalo otra vez.$itakai$, 'es', 'publicado'::"HelpArticleStatus", (SELECT COALESCE(MAX(a."order_index"), -1) + 1 FROM "help_articles" a WHERE a."category_id" = c."id"), false, 'profesor'::"HelpAudience", 'guia'::"HelpArticleKind", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "help_categories" c WHERE c."slug" = $itakai$clases$itakai$
ON CONFLICT ("category_id", "slug", "locale") DO NOTHING;

-- clases/pasar-una-clase-desde-myclassgame
INSERT INTO "help_articles" ("id", "category_id", "slug", "title", "summary", "cover_image", "body", "locale", "status", "order_index", "featured", "audience", "kind", "published_at", "updated_at")
SELECT gen_random_uuid()::text, c."id", $itakai$pasar-una-clase-desde-myclassgame$itakai$, $itakai$Pasar una clase desde MyClassGame$itakai$, $itakai$Convierte la copia de una clase de MyClassGame en una clase de ITAKAI: qué se convierte, qué no y cómo crear después las cuentas del alumnado.$itakai$, $itakai$/app/ayuda/recorrido.svg$itakai$, $itakai$Si tu clase está en MyClassGame, puedes traer su diseño a ITAKAI sin rehacerlo: la historia, los niveles, los retos con sus tareas, la tienda, las cartas y los comportamientos. Tu alumnado no viene: sus cuentas se crean después, en ITAKAI.

## 1. Descarga la copia en MyClassGame

En MyClassGame, entra en la clase, abre *Configuración → Administración* y pulsa **Backup**. Se descarga un archivo .json con la copia de esa clase. Si tienes varias clases, descarga la copia de cada una.

La lista del alumnado, un .csv, no es la copia de la clase: si la subes, ITAKAI te dice dónde va.

## 2. Impórtala en ITAKAI

**1.** En **Mis clases**, pulsa **Importar**, elige el .json (hasta 16 MB) y pulsa **Subir y revisar**. ITAKAI reconoce que es una copia de MyClassGame.

**2.** Revisa lo que trae y el informe. Llega siempre **Como clase nueva**, así que no hay modo que elegir. Pulsa **Crear la clase**.

**3.** La clase se crea en segundo plano y te llega el aviso «Clase importada». Es tuya, sin archivar y con su propio código de invitación. Lo demás funciona como al [importar una clase desde un archivo](/ayuda/clases/importar-o-restaurar-una-clase-desde-un-archivo).

## Qué se convierte

- **La historia**: el nombre y la descripción de la aventura.
- **Los niveles**: la curva de MyClassGame, como niveles a medida, con sus títulos.
- **Los retos, como misiones**, en su orden, y **sus tareas, como enigmas**, con su XP. Si la clase daba monedas por XP, cada recompensa lleva también sus monedas. La rúbrica de una tarea llega como objetivos del enigma, porque en ITAKAI se aprueba con un porcentaje.
- **La tienda**, como recompensas, y **las cartas, como poderes**: su energía pasa a ser maná, y el maná llega encendido.
- **Los comportamientos**: los positivos dan XP, y monedas si la clase las daba; los negativos restan vida, escalada a las 100 vidas de ITAKAI. Por ejemplo, si en MyClassGame se empezaba con 12 de vida, quitar 1 pasa a quitar 8.

Los retos que tu alumnado no veía llegan bloqueados, las tareas ocultas llegan visibles y los retos de grupo llegan como individuales. Cada regla que se ha aplicado sale en el informe, con su cálculo.

## Qué no se convierte, y por qué

- **El alumnado**: sus cuentas no se pueden pasar de una plataforma a otra, y sus puntos no se entenderían sin su historial. El informe dice cuántas personas había.
- **Las imágenes**: están en un servicio externo, y ITAKAI no las descarga. La portada puedes subirla o crearla con IA en la clase.
- **Las insignias**: en ITAKAI cada insignia es de una misión, y no se da a mano.
- **Los equipos**, **los eventos aleatorios** (la ruleta de ITAKAI elige personas, no eventos), **el villano** y **los cromos**, que ITAKAI no tiene.
- **Las notas de cada tarea**: son progreso del alumnado.

Tampoco vienen los nombres propios de la moneda, la XP o la vida, ni lo personal (diario, cuaderno, chats y avisos), que se descarta al leer la copia y no se guarda.

## Antes de abrir la clase

En ITAKAI, completar una misión da XP extra, y en MyClassGame no: 50 XP por misión, porque todas llegan como misiones comunes. Con 7 misiones, cada estudiante puede sumar hasta 350 XP más que en MyClassGame. No se puede quitar misión a misión: tenlo en cuenta al revisar los [niveles](/ayuda/gamificacion/niveles-y-rangos). El informe hace la cuenta con tus misiones.

Revisa también la tienda, los comportamientos y lo que diga el informe antes de dar el código.

## Crear las cuentas del alumnado

**1.** En la clase nueva, arriba, sale el aviso **Viene de una copia de MyClassGame**. Pulsa **Ver el informe**.

**2.** En la línea del alumnado, pulsa **Crear cuentas**. Se abre **Invitar**, en la pestaña **Crear cuentas**, con **Pegar o subir una lista**.

**3.** Pega los nombres de tu alumnado, uno por línea, revisa la lista y crea las cuentas. Lo cuenta paso a paso [importar una lista de estudiantes](/ayuda/alumnado/importar-una-lista-de-alumnos).

Si tu alumnado tiene correo, también puede unirse con el código de la clase: lo cuenta [invitar al alumnado a una clase](/ayuda/primeros-pasos/invitar-alumnos-a-una-clase).$itakai$, 'es', 'publicado'::"HelpArticleStatus", (SELECT COALESCE(MAX(a."order_index"), -1) + 1 FROM "help_articles" a WHERE a."category_id" = c."id"), false, 'profesor'::"HelpAudience", 'guia'::"HelpArticleKind", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "help_categories" c WHERE c."slug" = $itakai$clases$itakai$
ON CONFLICT ("category_id", "slug", "locale") DO NOTHING;

-- cuando-algo-falla/he-borrado-algo-sin-querer: lo que se recupera con una copia descargada, y exportar antes de reorganizar.
UPDATE "help_articles" a
SET "body" = $itakai$Si una clase que usabas ha desaparecido, busca primero en **Mis clases**. Puede estar archivada o en la papelera.

## Recuperar una clase de la papelera

1. En el menú, entra en **Mis clases**. Abre **Papelera**, junto a **Activas** y **Archivadas**. El botón sale cuando tienes clases propias en la papelera.

   ![El acceso a Papelera junto a Activas y Archivadas](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/cuando-algo-falla__he-borrado-algo-sin-querer/01-papelera.webp)

2. Busca la clase. La tarjeta indica cuándo se envió y cuándo se borrará definitivamente. Durante esos **30 días**, quien tiene su propiedad puede pulsar **Restaurar** para recuperarla con su alumnado, sus misiones y su progreso.

   ![La fecha de borrado y el botón Restaurar de la clase](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/cuando-algo-falla__he-borrado-algo-sin-querer/02-restaurar.webp)

3. Vuelve a **Mis clases** y selecciona **Archivadas**. La clase vuelve a esa lista. Usa **Desarchivar clase** en su tarjeta si quieres volver a abrirla al alumnado.

   ![La clase restaurada aparece en Archivadas con el botón Desarchivar clase](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/cuando-algo-falla__he-borrado-algo-sin-querer/03-archivadas.webp)

Si otra persona tiene la propiedad, pídele que la restaure. Quien administra la instancia también puede restaurarla desde el panel. [La papelera de clases](/ayuda/clases/la-papelera-de-clases) explica el plazo y qué ocurre al pulsar **Borrar ya**.

## Si falta otra cosa

Si compartes la clase, consulta **Historial** para ver quién hizo el cambio y cuándo. Las misiones se conservan y puedes cambiar su estado. Un enigma que ya tiene entregas se conserva para proteger el trabajo del alumnado.

La papelera se aplica a las clases. Si guardaste antes una copia de la clase con **Exportar** (o con **Descargar copia**, en la papelera), [impórtala](/ayuda/clases/importar-o-restaurar-una-clase-desde-un-archivo): vuelve como una clase nueva, con su diseño tal como estaba al exportarla, pero sin el alumnado ni su progreso. Sirve también después del borrado definitivo, y para una misión borrada: importa la copia y tráete la misión con [importar una misión de otra clase](/ayuda/misiones/importar-una-mision-de-otra-clase). Sin una copia tuya, consulta con quien administra vuestra instancia si hay una copia de seguridad del servidor. Si se quitó a alguien de la clase y vuelve a entrar con el código, empieza de cero en esa clase. El XP, las monedas y el maná que el alumnado ya recibió se conservan al eliminar el elemento que los concedió.

Antes de reorganizar un trimestre, guarda una copia: [exporta la clase](/ayuda/clases/exportar-una-clase-y-guardar-una-copia) y guarda el archivo, o [duplícala](/ayuda/clases/duplicar-una-clase-para-el-curso-siguiente).$itakai$, "updated_at" = CURRENT_TIMESTAMP
FROM "help_categories" c
WHERE c."id" = a."category_id" AND c."slug" = $itakai$cuando-algo-falla$itakai$ AND a."locale" = 'es'
  AND a."slug" = $itakai$he-borrado-algo-sin-querer$itakai$
  AND a."body" = $itakai$Si una clase que usabas ha desaparecido, busca primero en **Mis clases**. Puede estar archivada o en la papelera.

## Recuperar una clase de la papelera

1. En el menú, entra en **Mis clases**. Abre **Papelera**, junto a **Activas** y **Archivadas**. El botón sale cuando tienes clases propias en la papelera.

   ![El acceso a Papelera junto a Activas y Archivadas](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/cuando-algo-falla__he-borrado-algo-sin-querer/01-papelera.webp)

2. Busca la clase. La tarjeta indica cuándo se envió y cuándo se borrará definitivamente. Durante esos **30 días**, quien tiene su propiedad puede pulsar **Restaurar** para recuperarla con su alumnado, sus misiones y su progreso.

   ![La fecha de borrado y el botón Restaurar de la clase](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/cuando-algo-falla__he-borrado-algo-sin-querer/02-restaurar.webp)

3. Vuelve a **Mis clases** y selecciona **Archivadas**. La clase vuelve a esa lista. Usa **Desarchivar clase** en su tarjeta si quieres volver a abrirla al alumnado.

   ![La clase restaurada aparece en Archivadas con el botón Desarchivar clase](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/cuando-algo-falla__he-borrado-algo-sin-querer/03-archivadas.webp)

Si otra persona tiene la propiedad, pídele que la restaure. Quien administra la instancia también puede restaurarla desde el panel. [La papelera de clases](/ayuda/clases/la-papelera-de-clases) explica el plazo y qué ocurre al pulsar **Borrar ya**.

## Si falta otra cosa

Si compartes la clase, consulta **Historial** para ver quién hizo el cambio y cuándo. Las misiones se conservan y puedes cambiar su estado. Un enigma que ya tiene entregas se conserva para proteger el trabajo del alumnado.

La papelera se aplica a las clases. Para recuperar otros elementos eliminados o una clase después del borrado definitivo, consulta con quien administra vuestra instancia si hay una copia de seguridad. Si se quitó a alguien de la clase y vuelve a entrar con el código, empieza de cero en esa clase. El XP, las monedas y el maná que el alumnado ya recibió se conservan al eliminar el elemento que los concedió.

Antes de reorganizar un trimestre, puedes guardar una copia con [Duplicar una clase para el curso siguiente](/ayuda/clases/duplicar-una-clase-para-el-curso-siguiente).$itakai$;

-- clases/la-papelera-de-clases: el resumen, con la copia.
UPDATE "help_articles" a
SET "summary" = $itakai$Eliminar una clase, restaurarla durante 30 días, guardar una copia o borrarla ya, y qué se pierde cuando se borra para siempre.$itakai$, "updated_at" = CURRENT_TIMESTAMP
FROM "help_categories" c
WHERE c."id" = a."category_id" AND c."slug" = $itakai$clases$itakai$ AND a."locale" = 'es'
  AND a."slug" = $itakai$la-papelera-de-clases$itakai$
  AND a."summary" = $itakai$Eliminar una clase, restaurarla durante 30 días o borrarla ya, y qué se pierde cuando se borra para siempre.$itakai$;

-- clases/la-papelera-de-clases: «Descargar copia» antes de que se borre, y antes de «Borrar ya».
UPDATE "help_articles" a
SET "body" = $itakai$**Eliminar una clase no la borra en el momento: la envía a la papelera.** Allí pasa 30 días, por si hace falta recuperarla; después se borra para siempre, con todo lo que tiene dentro.

## Enviar una clase a la papelera

**1.** En la clase, abre **Ajustes** y la sección **Gestión**. En **Eliminar clase**, pulsa **Eliminar**.

![Eliminar clase, en la sección Gestión](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__la-papelera-de-clases/01-eliminar.webp)

**2.** Revisa la lista de lo que se borrará pasados los 30 días —la clase, sus misiones, el progreso de su alumnado, las entregas, las compras y las cuentas sin correo que nunca se han usado— y pulsa **Enviar a la papelera**.

![Lo que se borrará pasados los 30 días, antes de enviar la clase a la papelera](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__la-papelera-de-clases/02-confirmar.webp)

Solo puede hacerlo quien tiene la **propiedad** de la clase: al resto del profesorado no le sale el botón. Si lo que quieres es guardarla hasta el curso que viene, no la elimines: archívala desde su tarjeta en **Mis clases**.

## Mientras está en la papelera

- El alumnado deja de verla: no puede entrar, ni entregar, ni mirar la clasificación, la guía o la tienda. Su código de invitación deja de funcionar.
- El resto del profesorado de la clase deja de tenerla en su lista.
- Si estaba publicada como plantilla, sale del catálogo.
- Todavía no se borra nada: misiones, entregas, progreso y saldos siguen ahí.

## Dónde está la papelera

En **Mis clases**, junto a las pestañas **Activas** y **Archivadas**, aparece **Papelera** con cuántas clases tienes en ella; si no hay ninguna, no sale. De cada clase ves quién la envió y cuándo, cuántos días quedan y el día en que se borrará para siempre. Cuando quedan pocos días, la cuenta atrás se destaca en rojo.

![La papelera, con la clase, cuándo se envió y cuándo se borrará](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__la-papelera-de-clases/03-papelera.webp)

## Restaurar una clase

Pulsa **Restaurar**. La clase vuelve a **Mis clases**, en **Archivadas**, tal como estaba: alumnado, misiones, entregas y saldos. Vuelve archivada a propósito, para que el alumnado no entre hasta que tú lo decidas: desarchívala desde su tarjeta cuando quieras volver a usarla. Si era una plantilla, no se publica otra vez sola.

## El aviso antes de que se borre

**Tres días antes** de que se cumpla el plazo te llega un aviso en **Avisos**, y también a tu correo si tu cuenta tiene uno, con la fecha y un enlace a la papelera. Llega una sola vez cada vez que la clase entra en la papelera, y si la restauras, el aviso desaparece.

## Guardar una copia antes de que se borre

En la papelera, cada clase tiene **Descargar copia**: prepara un archivo con su diseño (misiones, documentos, tienda, comportamientos, guía…), sin nada del alumnado. Cuando está lista te llega un aviso, y la bajas pulsando otra vez **Descargar copia**, durante 48 horas. Con ese archivo puedes volver a crear la clase cuando quieras, aunque ya se haya borrado: lo cuentan [exportar una clase y guardar una copia](/ayuda/clases/exportar-una-clase-y-guardar-una-copia) y [importar o restaurar una clase desde un archivo](/ayuda/clases/importar-o-restaurar-una-clase-desde-un-archivo).

Las copias que pediste antes de enviarla a la papelera ya no se pueden descargar: pide otra desde aquí. Y si la clase se borra, la copia que no hayas bajado se borra con ella.

## Borrar ya

Si no quieres esperar a los 30 días, **Borrar ya** la borra en el momento. Si quieres conservar su diseño, descarga antes una copia con **Descargar copia**. Al pulsar **Borrar ya** ves lo que se pierde y tienes que marcar que entiendes que no se puede recuperar; después, pulsa **Borrar para siempre**. **No tiene vuelta atrás**: después nadie puede recuperarla, tampoco la administración de la plataforma. Con una copia descargada puedes crear otra clase con su diseño, pero sin su alumnado ni su progreso.

## Qué se borra para siempre

- La clase, con su historia, su guía, su tienda, sus comportamientos y su [historial](/ayuda/clases/el-historial-de-la-clase).
- Sus misiones, con sus enigmas, sus documentos y sus insignias.
- Lo que el alumnado tenía en ella: el progreso, las entregas con sus archivos, las compras y los saldos.
- Las cuentas sin correo creadas en esta clase que nunca se han usado. Las que sí se han usado se quedan, pero sin clase de origen: desde entonces, solo la administración de la plataforma puede restablecer su contraseña.

Lo que esta clase comparte con otras —la portada o un documento de una copia— no se borra: la otra clase lo sigue usando.

## Si quien tiene la propiedad no puede restaurarla

La administración de vuestra instancia ve la papelera de toda la plataforma en **Panel de administración → Clases**, pestaña **Papelera**, y puede restaurar o borrar ya cualquier clase. Es el respaldo para cuando quien tiene la propiedad no puede hacerlo, por ejemplo porque su cuenta está suspendida. Lo que haga queda apuntado en el historial de la clase y en el registro del sistema.

## Si borras tu cuenta

Las clases que tengas en la papelera no pasan a nadie: se borran para siempre con tu cuenta. El aviso antes de confirmar te dice cuáles son.$itakai$, "updated_at" = CURRENT_TIMESTAMP
FROM "help_categories" c
WHERE c."id" = a."category_id" AND c."slug" = $itakai$clases$itakai$ AND a."locale" = 'es'
  AND a."slug" = $itakai$la-papelera-de-clases$itakai$
  AND a."body" = $itakai$**Eliminar una clase no la borra en el momento: la envía a la papelera.** Allí pasa 30 días, por si hace falta recuperarla; después se borra para siempre, con todo lo que tiene dentro.

## Enviar una clase a la papelera

**1.** En la clase, abre **Ajustes** y la sección **Gestión**. En **Eliminar clase**, pulsa **Eliminar**.

![Eliminar clase, en la sección Gestión](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__la-papelera-de-clases/01-eliminar.webp)

**2.** Revisa la lista de lo que se borrará pasados los 30 días —la clase, sus misiones, el progreso de su alumnado, las entregas, las compras y las cuentas sin correo que nunca se han usado— y pulsa **Enviar a la papelera**.

![Lo que se borrará pasados los 30 días, antes de enviar la clase a la papelera](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__la-papelera-de-clases/02-confirmar.webp)

Solo puede hacerlo quien tiene la **propiedad** de la clase: al resto del profesorado no le sale el botón. Si lo que quieres es guardarla hasta el curso que viene, no la elimines: archívala desde su tarjeta en **Mis clases**.

## Mientras está en la papelera

- El alumnado deja de verla: no puede entrar, ni entregar, ni mirar la clasificación, la guía o la tienda. Su código de invitación deja de funcionar.
- El resto del profesorado de la clase deja de tenerla en su lista.
- Si estaba publicada como plantilla, sale del catálogo.
- Todavía no se borra nada: misiones, entregas, progreso y saldos siguen ahí.

## Dónde está la papelera

En **Mis clases**, junto a las pestañas **Activas** y **Archivadas**, aparece **Papelera** con cuántas clases tienes en ella; si no hay ninguna, no sale. De cada clase ves quién la envió y cuándo, cuántos días quedan y el día en que se borrará para siempre. Cuando quedan pocos días, la cuenta atrás se destaca en rojo.

![La papelera, con la clase, cuándo se envió y cuándo se borrará](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__la-papelera-de-clases/03-papelera.webp)

## Restaurar una clase

Pulsa **Restaurar**. La clase vuelve a **Mis clases**, en **Archivadas**, tal como estaba: alumnado, misiones, entregas y saldos. Vuelve archivada a propósito, para que el alumnado no entre hasta que tú lo decidas: desarchívala desde su tarjeta cuando quieras volver a usarla. Si era una plantilla, no se publica otra vez sola.

## El aviso antes de que se borre

**Tres días antes** de que se cumpla el plazo te llega un aviso en **Avisos**, y también a tu correo si tu cuenta tiene uno, con la fecha y un enlace a la papelera. Llega una sola vez cada vez que la clase entra en la papelera, y si la restauras, el aviso desaparece.

## Borrar ya

Si no quieres esperar a los 30 días, **Borrar ya** la borra en el momento. Antes ves lo que se pierde y tienes que marcar que entiendes que no se puede recuperar; después, pulsa **Borrar para siempre**. **No tiene vuelta atrás**: después nadie puede recuperarla, tampoco la administración de la plataforma.

## Qué se borra para siempre

- La clase, con su historia, su guía, su tienda, sus comportamientos y su [historial](/ayuda/clases/el-historial-de-la-clase).
- Sus misiones, con sus enigmas, sus documentos y sus insignias.
- Lo que el alumnado tenía en ella: el progreso, las entregas con sus archivos, las compras y los saldos.
- Las cuentas sin correo creadas en esta clase que nunca se han usado. Las que sí se han usado se quedan, pero sin clase de origen: desde entonces, solo la administración de la plataforma puede restablecer su contraseña.

Lo que esta clase comparte con otras —la portada o un documento de una copia— no se borra: la otra clase lo sigue usando.

## Si quien tiene la propiedad no puede restaurarla

La administración de vuestra instancia ve la papelera de toda la plataforma en **Panel de administración → Clases**, pestaña **Papelera**, y puede restaurar o borrar ya cualquier clase. Es el respaldo para cuando quien tiene la propiedad no puede hacerlo, por ejemplo porque su cuenta está suspendida. Lo que haga queda apuntado en el historial de la clase y en el registro del sistema.

## Si borras tu cuenta

Las clases que tengas en la papelera no pasan a nadie: se borran para siempre con tu cuenta. El aviso antes de confirmar te dice cuáles son.$itakai$;

-- clases/crear-una-clase-desde-cero-o-desde-una-plantilla: el tercer camino, importar una clase desde un archivo.
UPDATE "help_articles" a
SET "body" = $itakai$Además de crear una clase en blanco con **Nueva clase**, puedes partir de una **plantilla**: una clase que alguien del profesorado ha publicado para que cualquiera la reutilice. Empezar en blanco lo explica [crear tu primera clase](/ayuda/primeros-pasos/crear-tu-primera-clase); aquí va cómo se parte de una plantilla y qué te traes.

Y si tienes la clase en un archivo, exportado desde ITAKAI (aquí o en otra instalación) o una copia de MyClassGame, **Importar**, junto a **Plantillas**, crea la clase a partir de él: lo cuentan [importar o restaurar una clase desde un archivo](/ayuda/clases/importar-o-restaurar-una-clase-desde-un-archivo) y [pasar una clase desde MyClassGame](/ayuda/clases/pasar-una-clase-desde-myclassgame).

## Paso a paso

**1. Abre el catálogo.** En el menú, entra en **Mis clases** y pulsa **Plantillas**.

![Mis clases, con el botón Plantillas junto a Nueva clase](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__crear-una-clase-desde-cero-o-desde-una-plantilla/01-plantillas.webp)

**2. Busca la que te encaje.** El buscador encuentra por nombre y **Filtros** despliega el nivel, la asignatura, el idioma y la provincia (la asignatura se desbloquea al elegir el nivel). Las **recomendadas** salen primero, con su etiqueta. Las mismas plantillas están en el [catálogo público](/ayuda/clases/el-catalogo-publico-de-plantillas), que se abre sin cuenta y sirve para pasarle a alguien el enlace de una.

![El catálogo de plantillas filtrado por nivel](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__crear-una-clase-desde-cero-o-desde-una-plantilla/02-filtros.webp)

**3. Mírala por dentro.** **Previsualizar** abre la plantilla con sus pestañas: **Historia**, **Funcionalidades**, **Misiones**, **Tienda** y **Comportamientos**. En **Misiones** ves cada una con su rareza, sus enigmas y sus recompensas.

![Vista previa de una plantilla, en la pestaña Misiones](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__crear-una-clase-desde-cero-o-desde-una-plantilla/03-vista-previa.webp)

**4. Impórtala.** Si la plantilla tiene misiones, abajo está la casilla **Importar también sus misiones**, con cuántas son, marcada de entrada. Déjala o desmárcala y pulsa **Importar**. En una plantilla con misiones, el botón **Importar** de la tarjeta abre también esta vista previa, para que decidas antes.

![La casilla para importar también las misiones y el botón Importar](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__crear-una-clase-desde-cero-o-desde-una-plantilla/04-importar.webp)

**5. Revisa tu clase nueva.** La plataforma te lleva a ella. Se llama como la plantilla, con «(copia)» detrás, y es tuya: tienes su propiedad y se edita como cualquier otra.

![La clase importada, con sus misiones](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__crear-una-clase-desde-cero-o-desde-una-plantilla/05-clase-copia.webp)

## Qué te traes al importar

- La **narrativa** y la imagen de portada.
- Los **recursos activos** —qué usa esa clase y qué no— y sus niveles. También el [mapa de misiones](/ayuda/misiones/el-mapa-de-misiones), si lo tenía encendido, aunque la ficha no lo enseñe.
- La **tienda**: recompensas y poderes con sus precios.
- Los **comportamientos** configurados.
- Las **misiones**, si dejas marcada la casilla.

Las misiones llegan con sus enigmas enteros, con sus [pistas](/ayuda/misiones/pistas-en-las-misiones), con lo que pide cada una para abrirse en el mapa de misiones y con el estado que tenían en la plantilla, activas o bloqueadas. No traen fecha límite, ni documentos, ni insignias: si los necesitas, se los añades tú.

> **Revisa las que lleguen activas.** Tu alumnado podrá entregarlas en cuanto entre en la clase. Si quieres repasarlas antes, bloquéalas hasta que estén a tu gusto.

Si desmarcas la casilla, la clase llega sin misiones y el contenido lo pones tú. Más adelante también puedes traerte una misión concreta de otra de tus clases: lo explica [importar una misión de otra clase](/ayuda/misiones/importar-una-mision-de-otra-clase).

## Qué no

Nunca viene la **guía de clase**, ni nada del alumnado ni del profesorado de la clase original: ni personas, ni progreso, ni saldos. Una plantilla es una clase vacía de gente.

Tampoco vienen la asignatura, el nivel educativo, el idioma, la provincia ni el horario: ponlos en **Ajustes → Datos generales**, sobre todo si algún día quieres publicarla tú como plantilla.

## Después de importar

Cambia lo que no encaje —precios, nombres, la propia narrativa, las misiones— antes de dar el código a tu alumnado. La clase importada es independiente: si quien publicó la plantilla la cambia o la retira, tu copia sigue igual.$itakai$, "updated_at" = CURRENT_TIMESTAMP
FROM "help_categories" c
WHERE c."id" = a."category_id" AND c."slug" = $itakai$clases$itakai$ AND a."locale" = 'es'
  AND a."slug" = $itakai$crear-una-clase-desde-cero-o-desde-una-plantilla$itakai$
  AND a."body" = $itakai$Además de crear una clase en blanco con **Nueva clase**, puedes partir de una **plantilla**: una clase que alguien del profesorado ha publicado para que cualquiera la reutilice. Empezar en blanco lo explica [crear tu primera clase](/ayuda/primeros-pasos/crear-tu-primera-clase); aquí va cómo se parte de una plantilla y qué te traes.

## Paso a paso

**1. Abre el catálogo.** En el menú, entra en **Mis clases** y pulsa **Plantillas**.

![Mis clases, con el botón Plantillas junto a Nueva clase](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__crear-una-clase-desde-cero-o-desde-una-plantilla/01-plantillas.webp)

**2. Busca la que te encaje.** El buscador encuentra por nombre y **Filtros** despliega el nivel, la asignatura, el idioma y la provincia (la asignatura se desbloquea al elegir el nivel). Las **recomendadas** salen primero, con su etiqueta. Las mismas plantillas están en el [catálogo público](/ayuda/clases/el-catalogo-publico-de-plantillas), que se abre sin cuenta y sirve para pasarle a alguien el enlace de una.

![El catálogo de plantillas filtrado por nivel](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__crear-una-clase-desde-cero-o-desde-una-plantilla/02-filtros.webp)

**3. Mírala por dentro.** **Previsualizar** abre la plantilla con sus pestañas: **Historia**, **Funcionalidades**, **Misiones**, **Tienda** y **Comportamientos**. En **Misiones** ves cada una con su rareza, sus enigmas y sus recompensas.

![Vista previa de una plantilla, en la pestaña Misiones](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__crear-una-clase-desde-cero-o-desde-una-plantilla/03-vista-previa.webp)

**4. Impórtala.** Si la plantilla tiene misiones, abajo está la casilla **Importar también sus misiones**, con cuántas son, marcada de entrada. Déjala o desmárcala y pulsa **Importar**. En una plantilla con misiones, el botón **Importar** de la tarjeta abre también esta vista previa, para que decidas antes.

![La casilla para importar también las misiones y el botón Importar](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__crear-una-clase-desde-cero-o-desde-una-plantilla/04-importar.webp)

**5. Revisa tu clase nueva.** La plataforma te lleva a ella. Se llama como la plantilla, con «(copia)» detrás, y es tuya: tienes su propiedad y se edita como cualquier otra.

![La clase importada, con sus misiones](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__crear-una-clase-desde-cero-o-desde-una-plantilla/05-clase-copia.webp)

## Qué te traes al importar

- La **narrativa** y la imagen de portada.
- Los **recursos activos** —qué usa esa clase y qué no— y sus niveles. También el [mapa de misiones](/ayuda/misiones/el-mapa-de-misiones), si lo tenía encendido, aunque la ficha no lo enseñe.
- La **tienda**: recompensas y poderes con sus precios.
- Los **comportamientos** configurados.
- Las **misiones**, si dejas marcada la casilla.

Las misiones llegan con sus enigmas enteros, con sus [pistas](/ayuda/misiones/pistas-en-las-misiones), con lo que pide cada una para abrirse en el mapa de misiones y con el estado que tenían en la plantilla, activas o bloqueadas. No traen fecha límite, ni documentos, ni insignias: si los necesitas, se los añades tú.

> **Revisa las que lleguen activas.** Tu alumnado podrá entregarlas en cuanto entre en la clase. Si quieres repasarlas antes, bloquéalas hasta que estén a tu gusto.

Si desmarcas la casilla, la clase llega sin misiones y el contenido lo pones tú. Más adelante también puedes traerte una misión concreta de otra de tus clases: lo explica [importar una misión de otra clase](/ayuda/misiones/importar-una-mision-de-otra-clase).

## Qué no

Nunca viene la **guía de clase**, ni nada del alumnado ni del profesorado de la clase original: ni personas, ni progreso, ni saldos. Una plantilla es una clase vacía de gente.

Tampoco vienen la asignatura, el nivel educativo, el idioma, la provincia ni el horario: ponlos en **Ajustes → Datos generales**, sobre todo si algún día quieres publicarla tú como plantilla.

## Después de importar

Cambia lo que no encaje —precios, nombres, la propia narrativa, las misiones— antes de dar el código a tu alumnado. La clase importada es independiente: si quien publicó la plantilla la cambia o la retira, tu copia sigue igual.$itakai$;

-- primeros-pasos/crear-tu-primera-clase: el tercer camino, importar una clase desde un archivo.
UPDATE "help_articles" a
SET "body" = $itakai$Desde **Mis clases**, el botón **Nueva clase** abre un asistente que te va preguntando por partes. Ninguna decisión es definitiva: todo lo que eliges aquí se puede cambiar después desde la propia clase.

## Paso a paso

**1. Abre el asistente.** En el menú, entra en **Mis clases** y pulsa **Nueva clase**.

![Mis clases con el botón Nueva clase resaltado](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/primeros-pasos__crear-tu-primera-clase/01-nueva-clase.webp)

**2. Cuenta la temática.** Elige el idioma, la provincia, el nivel educativo y la asignatura, y escribe en una frase el mundo o la historia que quieres para tu clase. Si tienes apuntes o una programación, puedes adjuntarlos para que el asistente los tenga en cuenta. Estos datos también sirven para que el resto del profesorado encuentre tu clase si algún día la publicas como plantilla.

![Primer paso del asistente con los datos de la clase y la idea](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/primeros-pasos__crear-tu-primera-clase/02-tematica.webp)

**3. Revisa la narrativa.** Pulsa **Siguiente** y el asistente escribe la historia que envuelve la clase. Si te gusta, pulsa **Sí, adelante**; si no, puedes **Editar a mano** o pulsar **Quiero cambiar algo** y decirle qué cambiar. No es decoración: las misiones que escribas después se apoyan en ella.

![La narrativa propuesta, con los botones para editarla, pedir cambios o aceptarla](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/primeros-pasos__crear-tu-primera-clase/03-narrativa.webp)

**4. Elige el título.** El asistente te propone varios títulos a partir de la narrativa. Elige uno y pulsa **Sí, adelante**. Si ninguno te convence, pide otros con **Quiero cambiar algo**.

![Títulos propuestos, con uno elegido](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/primeros-pasos__crear-tu-primera-clase/04-titulo.webp)

**5. Ponle horario (opcional).** Si quieres que la plataforma sepa cuándo tienes esa clase, indica cuándo empieza, la hora y los días con **Elegir días de clase**. Puedes dejarlo para más adelante y pulsar **Siguiente**.

![Paso del horario](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/primeros-pasos__crear-tu-primera-clase/05-horario.webp)

**6. Elige la portada.** El asistente prepara una imagen para la cabecera de la clase. Quédate con ella, pide otra con **Quiero cambiar algo** o sube la tuya con **Subir la mía**.

![Portada propuesta y el botón para subir una propia](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/primeros-pasos__crear-tu-primera-clase/06-portada.webp)

**7. Revisa la guía del alumnado.** Es el texto que tu alumnado verá al entrar: bienvenida, horario, criterios de evaluación, normas y cómo funciona la clase. Acéptala, edítala o sáltala si prefieres escribirla después.

![Guía para el alumnado preparada por el asistente](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/primeros-pasos__crear-tu-primera-clase/07-guia.webp)

**8. Comprueba el resumen y crea la clase.** Antes de crearla ves cómo va a quedar: título, portada, historia y guía, con un botón para editar cada parte. Cuando esté a tu gusto, pulsa **Crear clase**.

![Resumen de la clase antes de crearla](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/primeros-pasos__crear-tu-primera-clase/08-resumen.webp)

## Cuando termina

La clase se crea con un **código de invitación** de seis caracteres. Ese código es lo que le das a tu alumnado para que se una. Puedes copiarlo en ese momento y lo tienes siempre a mano con el botón **Invitar**, en la cabecera de la clase.

![Clase creada con su código de invitación](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/primeros-pasos__crear-tu-primera-clase/09-codigo.webp)

![La clase creada, con el botón Invitar en la cabecera](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/primeros-pasos__crear-tu-primera-clase/10-invitar.webp)

> Con qué juega tu clase (experiencia, monedas, maná, vidas, tienda…) no se elige en el asistente: se activa después en los ajustes de la clase. Mira [Elegir qué recursos usa tu clase](/ayuda/clases/elegir-que-recursos-usa-tu-clase).

## Y ahora

Lo siguiente es [meter a tu alumnado](/ayuda/primeros-pasos/invitar-alumnos-a-una-clase) y [escribir la primera misión](/ayuda/misiones/crear-una-mision). Si prefieres no partir de cero, puedes [empezar desde una plantilla publicada por alguien del profesorado](/ayuda/clases/crear-una-clase-desde-cero-o-desde-una-plantilla). Y si ya tienes la clase en un archivo exportado desde ITAKAI o en MyClassGame, tráetela con **Importar**, en **Mis clases**: lo cuenta [importar o restaurar una clase desde un archivo](/ayuda/clases/importar-o-restaurar-una-clase-desde-un-archivo).$itakai$, "updated_at" = CURRENT_TIMESTAMP
FROM "help_categories" c
WHERE c."id" = a."category_id" AND c."slug" = $itakai$primeros-pasos$itakai$ AND a."locale" = 'es'
  AND a."slug" = $itakai$crear-tu-primera-clase$itakai$
  AND a."body" = $itakai$Desde **Mis clases**, el botón **Nueva clase** abre un asistente que te va preguntando por partes. Ninguna decisión es definitiva: todo lo que eliges aquí se puede cambiar después desde la propia clase.

## Paso a paso

**1. Abre el asistente.** En el menú, entra en **Mis clases** y pulsa **Nueva clase**.

![Mis clases con el botón Nueva clase resaltado](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/primeros-pasos__crear-tu-primera-clase/01-nueva-clase.webp)

**2. Cuenta la temática.** Elige el idioma, la provincia, el nivel educativo y la asignatura, y escribe en una frase el mundo o la historia que quieres para tu clase. Si tienes apuntes o una programación, puedes adjuntarlos para que el asistente los tenga en cuenta. Estos datos también sirven para que el resto del profesorado encuentre tu clase si algún día la publicas como plantilla.

![Primer paso del asistente con los datos de la clase y la idea](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/primeros-pasos__crear-tu-primera-clase/02-tematica.webp)

**3. Revisa la narrativa.** Pulsa **Siguiente** y el asistente escribe la historia que envuelve la clase. Si te gusta, pulsa **Sí, adelante**; si no, puedes **Editar a mano** o pulsar **Quiero cambiar algo** y decirle qué cambiar. No es decoración: las misiones que escribas después se apoyan en ella.

![La narrativa propuesta, con los botones para editarla, pedir cambios o aceptarla](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/primeros-pasos__crear-tu-primera-clase/03-narrativa.webp)

**4. Elige el título.** El asistente te propone varios títulos a partir de la narrativa. Elige uno y pulsa **Sí, adelante**. Si ninguno te convence, pide otros con **Quiero cambiar algo**.

![Títulos propuestos, con uno elegido](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/primeros-pasos__crear-tu-primera-clase/04-titulo.webp)

**5. Ponle horario (opcional).** Si quieres que la plataforma sepa cuándo tienes esa clase, indica cuándo empieza, la hora y los días con **Elegir días de clase**. Puedes dejarlo para más adelante y pulsar **Siguiente**.

![Paso del horario](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/primeros-pasos__crear-tu-primera-clase/05-horario.webp)

**6. Elige la portada.** El asistente prepara una imagen para la cabecera de la clase. Quédate con ella, pide otra con **Quiero cambiar algo** o sube la tuya con **Subir la mía**.

![Portada propuesta y el botón para subir una propia](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/primeros-pasos__crear-tu-primera-clase/06-portada.webp)

**7. Revisa la guía del alumnado.** Es el texto que tu alumnado verá al entrar: bienvenida, horario, criterios de evaluación, normas y cómo funciona la clase. Acéptala, edítala o sáltala si prefieres escribirla después.

![Guía para el alumnado preparada por el asistente](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/primeros-pasos__crear-tu-primera-clase/07-guia.webp)

**8. Comprueba el resumen y crea la clase.** Antes de crearla ves cómo va a quedar: título, portada, historia y guía, con un botón para editar cada parte. Cuando esté a tu gusto, pulsa **Crear clase**.

![Resumen de la clase antes de crearla](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/primeros-pasos__crear-tu-primera-clase/08-resumen.webp)

## Cuando termina

La clase se crea con un **código de invitación** de seis caracteres. Ese código es lo que le das a tu alumnado para que se una. Puedes copiarlo en ese momento y lo tienes siempre a mano con el botón **Invitar**, en la cabecera de la clase.

![Clase creada con su código de invitación](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/primeros-pasos__crear-tu-primera-clase/09-codigo.webp)

![La clase creada, con el botón Invitar en la cabecera](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/primeros-pasos__crear-tu-primera-clase/10-invitar.webp)

> Con qué juega tu clase (experiencia, monedas, maná, vidas, tienda…) no se elige en el asistente: se activa después en los ajustes de la clase. Mira [Elegir qué recursos usa tu clase](/ayuda/clases/elegir-que-recursos-usa-tu-clase).

## Y ahora

Lo siguiente es [meter a tu alumnado](/ayuda/primeros-pasos/invitar-alumnos-a-una-clase) y [escribir la primera misión](/ayuda/misiones/crear-una-mision). Si prefieres no partir de cero, puedes [empezar desde una plantilla publicada por alguien del profesorado](/ayuda/clases/crear-una-clase-desde-cero-o-desde-una-plantilla).$itakai$;

-- clases/niveles-y-perfiles-del-profesorado: exportar la clase, con acceso de lectura.
UPDATE "help_articles" a
SET "body" = $itakai$Cada persona del profesorado de una clase tiene un **perfil** y un **nivel de acceso**. El perfil dice qué papel tiene; el nivel, qué puede hacer. Los ves en **Ajustes → Profesorado**, junto al nombre de cada persona.

![El profesorado de la clase, con el perfil y el nivel de acceso de cada persona](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__niveles-y-perfiles-del-profesorado/01-perfiles.webp)

## Los perfiles

| Perfil | Nivel con el que entra |
|---|---|
| **Titular** | Administración |
| **Sustitución** | Edición |
| **Prácticas** | Lectura |

El perfil es una etiqueta: el nivel se elige aparte y se puede cambiar cuando haga falta. Si alguien en prácticas va a llevar las misiones durante unas semanas, dale edición y déjale el perfil.

## Los niveles

Cada nivel incluye todo lo del anterior.

**Lectura.** Ve la clase entera —misiones, alumnado, asistencia, equipos, entregas, tienda, comportamientos, profesorado e historial— sin cambiar nada. Puede usar la [ruleta](/ayuda/gamificacion/usar-la-ruleta-en-clase), descargar las entregas, duplicar la clase, [exportarla a un archivo](/ayuda/clases/exportar-una-clase-y-guardar-una-copia) y salir de ella. No recibe los avisos de entregas nuevas.

**Edición.** Además, cambia el contenido: la historia, la guía, el nombre, el horario y la portada de la clase; crea y edita misiones, enigmas y documentos; lleva la tienda y los comportamientos, y los aplica; da recompensas libres; [pasa lista](/ayuda/alumnado/pasar-lista-y-consultar-la-asistencia) y descarga la asistencia; forma equipos y los premia; aprueba entregas, gestiona las insignias vinculadas a las misiones de la clase y [devuelve al catálogo](/ayuda/alumnado/avatares-y-alias-por-clase) el avatar de un estudiante que no es adecuado. Le llega un aviso con cada entrega nueva.

**Administración.** Además, cambia los ajustes —funcionalidades, niveles, y la asignatura, el nivel educativo, el idioma y la provincia de *Datos generales*—, invita al alumnado, crea sus cuentas y las gestiona: restablece contraseñas, cambia alias y quita estudiantes de la clase. También lleva el profesorado y archiva la clase.

## Qué ves según tu nivel

Cada pantalla de la clase enseña solo lo que tu nivel permite: sin edición no aparece **Nueva misión**, y sin administración no aparece **Invitar**. Donde puedes mirar pero no cambiar nada, verás el aviso «Tu acceso a esta clase te deja ver esto, pero no cambiarlo».

![La clase vista con acceso de lectura, con su aviso y sin Nueva misión ni Invitar](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__niveles-y-perfiles-del-profesorado/02-lectura.webp)

## Cambiar el perfil o el nivel de alguien

**1.** En **Ajustes → Profesorado**, abre el menú **⋮** de la persona y elige **Cambiar perfil o nivel**.

**2.** Elige el **Perfil** y el **Nivel de acceso** nuevos (debajo del nivel ves qué permite) y pulsa **Guardar**.

![Cambiar el nivel de acceso de una docente a Edición](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__niveles-y-perfiles-del-profesorado/03-cambiar.webp)

Hace falta acceso de administración en la clase. Si te cambias a ti, la plataforma te avisa: si bajas tu propio acceso, puede que no puedas volver a subirlo.

A la otra persona le llega un aviso, y la clase se pone al día en cuanto lo abre: con edición, ya tiene **Nueva misión**.

![Con acceso de edición, aparece Nueva misión](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__niveles-y-perfiles-del-profesorado/04-edicion.webp)

## La propiedad de la clase

Cada clase tiene una persona **propietaria**, al principio quien la creó; en la lista lleva la etiqueta **Propiedad**. Tiene administración y es la única que puede [publicarla como plantilla](/ayuda/clases/publicar-tu-clase-como-plantilla), [enviarla a la papelera](/ayuda/clases/la-papelera-de-clases) y [pasar la propiedad](/ayuda/clases/traspasar-una-clase) a otra persona. Nadie le puede cambiar el nivel ni quitarla de la clase, y no puede salir sin pasarla antes.$itakai$, "updated_at" = CURRENT_TIMESTAMP
FROM "help_categories" c
WHERE c."id" = a."category_id" AND c."slug" = $itakai$clases$itakai$ AND a."locale" = 'es'
  AND a."slug" = $itakai$niveles-y-perfiles-del-profesorado$itakai$
  AND a."body" = $itakai$Cada persona del profesorado de una clase tiene un **perfil** y un **nivel de acceso**. El perfil dice qué papel tiene; el nivel, qué puede hacer. Los ves en **Ajustes → Profesorado**, junto al nombre de cada persona.

![El profesorado de la clase, con el perfil y el nivel de acceso de cada persona](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__niveles-y-perfiles-del-profesorado/01-perfiles.webp)

## Los perfiles

| Perfil | Nivel con el que entra |
|---|---|
| **Titular** | Administración |
| **Sustitución** | Edición |
| **Prácticas** | Lectura |

El perfil es una etiqueta: el nivel se elige aparte y se puede cambiar cuando haga falta. Si alguien en prácticas va a llevar las misiones durante unas semanas, dale edición y déjale el perfil.

## Los niveles

Cada nivel incluye todo lo del anterior.

**Lectura.** Ve la clase entera —misiones, alumnado, asistencia, equipos, entregas, tienda, comportamientos, profesorado e historial— sin cambiar nada. Puede usar la [ruleta](/ayuda/gamificacion/usar-la-ruleta-en-clase), descargar las entregas, duplicar la clase y salir de ella. No recibe los avisos de entregas nuevas.

**Edición.** Además, cambia el contenido: la historia, la guía, el nombre, el horario y la portada de la clase; crea y edita misiones, enigmas y documentos; lleva la tienda y los comportamientos, y los aplica; da recompensas libres; [pasa lista](/ayuda/alumnado/pasar-lista-y-consultar-la-asistencia) y descarga la asistencia; forma equipos y los premia; aprueba entregas, gestiona las insignias vinculadas a las misiones de la clase y [devuelve al catálogo](/ayuda/alumnado/avatares-y-alias-por-clase) el avatar de un estudiante que no es adecuado. Le llega un aviso con cada entrega nueva.

**Administración.** Además, cambia los ajustes —funcionalidades, niveles, y la asignatura, el nivel educativo, el idioma y la provincia de *Datos generales*—, invita al alumnado, crea sus cuentas y las gestiona: restablece contraseñas, cambia alias y quita estudiantes de la clase. También lleva el profesorado y archiva la clase.

## Qué ves según tu nivel

Cada pantalla de la clase enseña solo lo que tu nivel permite: sin edición no aparece **Nueva misión**, y sin administración no aparece **Invitar**. Donde puedes mirar pero no cambiar nada, verás el aviso «Tu acceso a esta clase te deja ver esto, pero no cambiarlo».

![La clase vista con acceso de lectura, con su aviso y sin Nueva misión ni Invitar](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__niveles-y-perfiles-del-profesorado/02-lectura.webp)

## Cambiar el perfil o el nivel de alguien

**1.** En **Ajustes → Profesorado**, abre el menú **⋮** de la persona y elige **Cambiar perfil o nivel**.

**2.** Elige el **Perfil** y el **Nivel de acceso** nuevos (debajo del nivel ves qué permite) y pulsa **Guardar**.

![Cambiar el nivel de acceso de una docente a Edición](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__niveles-y-perfiles-del-profesorado/03-cambiar.webp)

Hace falta acceso de administración en la clase. Si te cambias a ti, la plataforma te avisa: si bajas tu propio acceso, puede que no puedas volver a subirlo.

A la otra persona le llega un aviso, y la clase se pone al día en cuanto lo abre: con edición, ya tiene **Nueva misión**.

![Con acceso de edición, aparece Nueva misión](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__niveles-y-perfiles-del-profesorado/04-edicion.webp)

## La propiedad de la clase

Cada clase tiene una persona **propietaria**, al principio quien la creó; en la lista lleva la etiqueta **Propiedad**. Tiene administración y es la única que puede [publicarla como plantilla](/ayuda/clases/publicar-tu-clase-como-plantilla), [enviarla a la papelera](/ayuda/clases/la-papelera-de-clases) y [pasar la propiedad](/ayuda/clases/traspasar-una-clase) a otra persona. Nadie le puede cambiar el nivel ni quitarla de la clase, y no puede salir sin pasarla antes.$itakai$;

-- clases/el-historial-de-la-clase: exportar la clase, y la importación en una clase que viene de un archivo.
UPDATE "help_articles" a
SET "body" = $itakai$La pestaña **Historial** de la clase cuenta qué ha hecho el profesorado en ella: quién, qué y cuándo. Es lo más útil cuando la clase es compartida y alguien pregunta quién cambió algo. La ve todo el profesorado de la clase, sea cual sea su nivel.

## Paso a paso

**1. Abre el historial.** Entra en la clase y pulsa la pestaña **Historial** (si no la ves, desliza las pestañas con la flecha de la derecha). Lo más reciente sale primero, y la lista va por páginas.

![La pestaña Historial de la clase](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__el-historial-de-la-clase/01-historial.webp)

**2. Despliega lo que se hizo a varios.** Lo aplicado o repartido a varios estudiantes de una vez sale en una sola línea; **Ver a quién** la despliega.

![Una recompensa a varios estudiantes, desplegada](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__el-historial-de-la-clase/02-ver-a-quien.webp)

**3. Filtra.** Arriba tienes dos filtros: el de docente, para ver solo lo de una persona (**Todo el profesorado** lo junta todo), y el de tipo, para quedarte con un tipo de cosa, como **Entregas** o **Alumnado** (**Todos los tipos** vuelve a todo). La **X** quita los filtros, y **Filtros** los muestra u oculta.

![El historial filtrado por docente y por tipo](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__el-historial-de-la-clase/03-filtros.webp)

## Qué aparece

Todo lo relevante que hace el profesorado, con su autoría: cada línea lleva el nombre y el [avatar](/ayuda/tu-cuenta/tu-avatar-de-docente) de quien lo hizo.

- **Entregas**: cada aprobación, con quien entregó, el enigma y el porcentaje.
- **Comportamientos**: los que se aplican, a quién, y los que se crean, se editan o se borran.
- **Recompensas**: las recompensas libres, con su motivo y a quién.
- **Asistencia**: cada lista que se pasa, se corrige o se borra, con la fecha y cuántas personas vinieron y cuántas no.
- **Equipos**: las agrupaciones que se crean, se editan, se archivan o se borran, los cambios de equipo y cada premio a un equipo, con sus puntos y, si se repartió, a quién.
- **Misiones**, **Enigmas**, **Pistas** y **Documentos**: altas, cambios, borrados, bloqueos, cambios de recompensas, cambios de [orden](/ayuda/misiones/el-orden-de-las-misiones) y cambios en el [camino del mapa](/ayuda/misiones/montar-el-camino-del-mapa), y las misiones [importadas de otra clase](/ayuda/misiones/importar-una-mision-de-otra-clase) o copiadas en otra.
- **Tienda**: artículos añadidos, editados o quitados.
- **Alumnado**: cuentas creadas, contraseñas restablecidas, alias cambiados, avatares devueltos al catálogo y bajas de la clase.
- **Profesorado**: altas, cambios de perfil o de nivel, bajas y salidas.
- **Clase**: cambios de datos y de ajustes, la guía, archivar y desarchivar, publicar como plantilla, la recomendación de la plantilla, duplicar, [exportar](/ayuda/clases/exportar-una-clase-y-guardar-una-copia), la papelera y los cambios de propiedad. En una clase [importada desde un archivo](/ayuda/clases/importar-o-restaurar-una-clase-desde-un-archivo), la línea más antigua es la de la importación, con quién la importó.

Lo que hace el alumnado por su cuenta —entregar, usar una pista, comprar en la tienda— no sale aquí: lo ves en la misión y en la tienda.

## Cuentas y estudiantes que ya no están

Si se borró la cuenta de quien hizo algo, la línea conserva el nombre y el avatar que tenía al hacerlo. Si quien aparece ya no está en la clase, no se muestra su nombre: la línea dice que era alguien del alumnado que ya no está en la clase.

## Lo que ve el alumnado

El alumnado no ve el historial, pero en su actividad ve quién le aprobó cada entrega y quién le aplicó cada comportamiento, con su avatar.$itakai$, "updated_at" = CURRENT_TIMESTAMP
FROM "help_categories" c
WHERE c."id" = a."category_id" AND c."slug" = $itakai$clases$itakai$ AND a."locale" = 'es'
  AND a."slug" = $itakai$el-historial-de-la-clase$itakai$
  AND a."body" = $itakai$La pestaña **Historial** de la clase cuenta qué ha hecho el profesorado en ella: quién, qué y cuándo. Es lo más útil cuando la clase es compartida y alguien pregunta quién cambió algo. La ve todo el profesorado de la clase, sea cual sea su nivel.

## Paso a paso

**1. Abre el historial.** Entra en la clase y pulsa la pestaña **Historial** (si no la ves, desliza las pestañas con la flecha de la derecha). Lo más reciente sale primero, y la lista va por páginas.

![La pestaña Historial de la clase](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__el-historial-de-la-clase/01-historial.webp)

**2. Despliega lo que se hizo a varios.** Lo aplicado o repartido a varios estudiantes de una vez sale en una sola línea; **Ver a quién** la despliega.

![Una recompensa a varios estudiantes, desplegada](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__el-historial-de-la-clase/02-ver-a-quien.webp)

**3. Filtra.** Arriba tienes dos filtros: el de docente, para ver solo lo de una persona (**Todo el profesorado** lo junta todo), y el de tipo, para quedarte con un tipo de cosa, como **Entregas** o **Alumnado** (**Todos los tipos** vuelve a todo). La **X** quita los filtros, y **Filtros** los muestra u oculta.

![El historial filtrado por docente y por tipo](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__el-historial-de-la-clase/03-filtros.webp)

## Qué aparece

Todo lo relevante que hace el profesorado, con su autoría: cada línea lleva el nombre y el [avatar](/ayuda/tu-cuenta/tu-avatar-de-docente) de quien lo hizo.

- **Entregas**: cada aprobación, con quien entregó, el enigma y el porcentaje.
- **Comportamientos**: los que se aplican, a quién, y los que se crean, se editan o se borran.
- **Recompensas**: las recompensas libres, con su motivo y a quién.
- **Asistencia**: cada lista que se pasa, se corrige o se borra, con la fecha y cuántas personas vinieron y cuántas no.
- **Equipos**: las agrupaciones que se crean, se editan, se archivan o se borran, los cambios de equipo y cada premio a un equipo, con sus puntos y, si se repartió, a quién.
- **Misiones**, **Enigmas**, **Pistas** y **Documentos**: altas, cambios, borrados, bloqueos, cambios de recompensas, cambios de [orden](/ayuda/misiones/el-orden-de-las-misiones) y cambios en el [camino del mapa](/ayuda/misiones/montar-el-camino-del-mapa), y las misiones [importadas de otra clase](/ayuda/misiones/importar-una-mision-de-otra-clase) o copiadas en otra.
- **Tienda**: artículos añadidos, editados o quitados.
- **Alumnado**: cuentas creadas, contraseñas restablecidas, alias cambiados, avatares devueltos al catálogo y bajas de la clase.
- **Profesorado**: altas, cambios de perfil o de nivel, bajas y salidas.
- **Clase**: cambios de datos y de ajustes, la guía, archivar y desarchivar, publicar como plantilla, la recomendación de la plantilla, duplicar, la papelera y los cambios de propiedad.

Lo que hace el alumnado por su cuenta —entregar, usar una pista, comprar en la tienda— no sale aquí: lo ves en la misión y en la tienda.

## Cuentas y estudiantes que ya no están

Si se borró la cuenta de quien hizo algo, la línea conserva el nombre y el avatar que tenía al hacerlo. Si quien aparece ya no está en la clase, no se muestra su nombre: la línea dice que era alguien del alumnado que ya no está en la clase.

## Lo que ve el alumnado

El alumnado no ve el historial, pero en su actividad ve quién le aprobó cada entrega y quién le aplicó cada comportamiento, con su avatar.$itakai$;

-- tu-cuenta/avisos-y-recordatorios: los avisos de la copia lista y de la clase importada (o no).
UPDATE "help_articles" a
SET "body" = $itakai$Los avisos aparecen **siempre dentro de la plataforma**, en **Avisos**, en el menú de la izquierda. Al lado verás cuántos tienes sin leer; en el móvil, ese número sale también sobre el botón que abre el menú.

En **Avisos** puedes ver **Todos** o solo los **Sin leer**, marcarlos como leídos (uno a uno o con **Marcar todos como leídos**) y eliminarlos con la papelera. Si un aviso lleva a algún sitio, al pulsarlo vas directamente allí.

![Avisos de la docente, con el filtro Sin leer](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/tu-cuenta__avisos-y-recordatorios/01-avisos.webp)

## Qué te avisa

Si eres **docente**:

- Cuando alguien del alumnado hace una entrega en una clase donde tienes acceso de edición o de administración. El aviso te lleva directamente a la misión, con la ventana de entregas de ese enigma abierta para que la revises. En cuanto alguien del profesorado la aprueba, el aviso queda como leído para todo el profesorado.
- Cuando cambia tu sitio en el profesorado de una clase: te añaden, te cambian el perfil o el nivel, te quitan o pasa a ser tuya su propiedad.
- **Tres días antes de que se borre para siempre** una clase tuya que está en la [papelera](/ayuda/clases/la-papelera-de-clases). El aviso lleva a la papelera, por si quieres restaurarla.
- Cuando está lista la copia de una clase que has [exportado](/ayuda/clases/exportar-una-clase-y-guardar-una-copia). El aviso lleva a donde se descarga, en **Gestión** o en la papelera, y desaparece cuando la copia caduca, a las 48 horas.
- Cuando termina de [importarse una clase](/ayuda/clases/importar-o-restaurar-una-clase-desde-un-archivo): «Clase importada», que lleva a la clase nueva, o «No se ha podido importar la clase», que lleva a **Mis clases**.

![Un aviso de entrega nueva, sin leer](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/tu-cuenta__avisos-y-recordatorios/02-aviso.webp)

![La ventana de entregas del enigma, abierta desde el aviso](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/tu-cuenta__avisos-y-recordatorios/03-entregas.webp)

Si eres **estudiante**:

- Cuando tu docente ha revisado una entrega, con el porcentaje que te ha puesto.
- **Cuando faltan menos de 24 horas para el final de una misión** que todavía no has completado.
- Cuando consigues una de las insignias de la plataforma, las que se ganan por misiones completadas, experiencia o nivel. Este aviso solo sale en la plataforma, nunca por correo.

![El menú de la estudiante, con el número de avisos sin leer](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/tu-cuenta__avisos-y-recordatorios/04-alumna.webp)

![Avisos de la estudiante: entregas revisadas e insignia nueva](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/tu-cuenta__avisos-y-recordatorios/05-revisada.webp)

## Los dos interruptores del alumnado

En tu perfil, pestaña **Configuración**, tarjeta **Avisos**:

- **Avisos por correo.** Con él encendido, las entregas revisadas y los recordatorios te llegan también al correo. Si lo apagas, los sigues viendo en la plataforma. Si tu cuenta no tiene correo, este interruptor no aparece: tus avisos se quedan en la plataforma.
- **Recordatorios de entrega.** Si lo apagas, dejas de recibir el aviso de las 24 horas, tanto en la plataforma como por correo. Las entregas revisadas te siguen llegando.

Cada cambio se guarda al momento.

![La tarjeta Avisos del perfil de la estudiante, con sus dos interruptores](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/tu-cuenta__avisos-y-recordatorios/06-interruptores.webp)

## Los correos del profesorado

Los avisos del profesorado —entregas nuevas, cambios en el profesorado de una clase, copias e importaciones— **no se mandan por correo**, y es a propósito: treinta estudiantes entregando la misma misión llenarían el buzón. Se ven en **Avisos** y, clase a clase, en el **Resumen**, que cuenta las entregas por revisar.

La única excepción es el aviso de que una clase de tu papelera se va a borrar: llega una sola vez y lo que anuncia no tiene vuelta atrás, así que te llega también al correo, si tu cuenta tiene uno.

## En qué idioma llegan

En el idioma de tu cuenta, el que eliges en tu perfil. El aviso se escribe en tu idioma en el momento de crearse, así que si lo cambias después, los anteriores se quedan como estaban. La excepción, de momento, es el aviso de insignia nueva, que llega siempre en castellano.$itakai$, "updated_at" = CURRENT_TIMESTAMP
FROM "help_categories" c
WHERE c."id" = a."category_id" AND c."slug" = $itakai$tu-cuenta$itakai$ AND a."locale" = 'es'
  AND a."slug" = $itakai$avisos-y-recordatorios$itakai$
  AND a."body" = $itakai$Los avisos aparecen **siempre dentro de la plataforma**, en **Avisos**, en el menú de la izquierda. Al lado verás cuántos tienes sin leer; en el móvil, ese número sale también sobre el botón que abre el menú.

En **Avisos** puedes ver **Todos** o solo los **Sin leer**, marcarlos como leídos (uno a uno o con **Marcar todos como leídos**) y eliminarlos con la papelera. Si un aviso lleva a algún sitio, al pulsarlo vas directamente allí.

![Avisos de la docente, con el filtro Sin leer](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/tu-cuenta__avisos-y-recordatorios/01-avisos.webp)

## Qué te avisa

Si eres **docente**:

- Cuando alguien del alumnado hace una entrega en una clase donde tienes acceso de edición o de administración. El aviso te lleva directamente a la misión, con la ventana de entregas de ese enigma abierta para que la revises. En cuanto alguien del profesorado la aprueba, el aviso queda como leído para todo el profesorado.
- Cuando cambia tu sitio en el profesorado de una clase: te añaden, te cambian el perfil o el nivel, te quitan o pasa a ser tuya su propiedad.
- **Tres días antes de que se borre para siempre** una clase tuya que está en la [papelera](/ayuda/clases/la-papelera-de-clases). El aviso lleva a la papelera, por si quieres restaurarla.

![Un aviso de entrega nueva, sin leer](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/tu-cuenta__avisos-y-recordatorios/02-aviso.webp)

![La ventana de entregas del enigma, abierta desde el aviso](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/tu-cuenta__avisos-y-recordatorios/03-entregas.webp)

Si eres **estudiante**:

- Cuando tu docente ha revisado una entrega, con el porcentaje que te ha puesto.
- **Cuando faltan menos de 24 horas para el final de una misión** que todavía no has completado.
- Cuando consigues una de las insignias de la plataforma, las que se ganan por misiones completadas, experiencia o nivel. Este aviso solo sale en la plataforma, nunca por correo.

![El menú de la estudiante, con el número de avisos sin leer](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/tu-cuenta__avisos-y-recordatorios/04-alumna.webp)

![Avisos de la estudiante: entregas revisadas e insignia nueva](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/tu-cuenta__avisos-y-recordatorios/05-revisada.webp)

## Los dos interruptores del alumnado

En tu perfil, pestaña **Configuración**, tarjeta **Avisos**:

- **Avisos por correo.** Con él encendido, las entregas revisadas y los recordatorios te llegan también al correo. Si lo apagas, los sigues viendo en la plataforma. Si tu cuenta no tiene correo, este interruptor no aparece: tus avisos se quedan en la plataforma.
- **Recordatorios de entrega.** Si lo apagas, dejas de recibir el aviso de las 24 horas, tanto en la plataforma como por correo. Las entregas revisadas te siguen llegando.

Cada cambio se guarda al momento.

![La tarjeta Avisos del perfil de la estudiante, con sus dos interruptores](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/tu-cuenta__avisos-y-recordatorios/06-interruptores.webp)

## Los correos del profesorado

Los avisos del profesorado —entregas nuevas y cambios en el profesorado de una clase— **no se mandan por correo**, y es a propósito: treinta estudiantes entregando la misma misión llenarían el buzón. Se ven en **Avisos** y, clase a clase, en el **Resumen**, que cuenta las entregas por revisar.

La única excepción es el aviso de que una clase de tu papelera se va a borrar: llega una sola vez y lo que anuncia no tiene vuelta atrás, así que te llega también al correo, si tu cuenta tiene uno.

## En qué idioma llegan

En el idioma de tu cuenta, el que eliges en tu perfil. El aviso se escribe en tu idioma en el momento de crearse, así que si lo cambias después, los anteriores se quedan como estaban. La excepción, de momento, es el aviso de insignia nueva, que llega siempre en castellano.$itakai$;

-- clases/duplicar-una-clase-para-el-curso-siguiente: «Documentos e insignias», y exportar para llevarse lo que duplicar no copia.
UPDATE "help_articles" a
SET "body" = $itakai$Cuando empieza un curso nuevo no hace falta rehacer el trabajo: en los **Ajustes** de la clase, sección **Gestión**, **Duplicar** crea una copia limpia y te deja elegir qué te llevas.

## Paso a paso

**1. Abre la gestión de la clase.** Entra en la clase, abre **Ajustes** y pulsa **Gestión**.

![La sección Gestión de los ajustes, con Duplicar clase](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__duplicar-una-clase-para-el-curso-siguiente/01-gestion.webp)

**2. Pulsa Duplicar.** Se abre una ventana con un interruptor por cada parte que se puede copiar, todos encendidos de entrada.

![La ventana Duplicar clase, con lo que se copia](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__duplicar-una-clase-para-el-curso-siguiente/02-opciones.webp)

**3. Elige y confirma.** Apaga lo que no quieras llevarte y pulsa **Duplicar**. La copia se llama como la original, con «(copia)» detrás, y te lleva directamente a ella.

![La clase copiada, con sus misiones y sin alumnado](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__duplicar-una-clase-para-el-curso-siguiente/03-copia.webp)

## Qué puedes elegir

- **Misiones**: las misiones, en el mismo [orden](/ayuda/misiones/el-orden-de-las-misiones), con todos sus enigmas, sus [pistas](/ayuda/misiones/pistas-en-las-misiones), sus recompensas y lo que pide cada una para abrirse en el [mapa de misiones](/ayuda/misiones/el-mapa-de-misiones).
- **Documentos e insignias**: los documentos de cada misión y su insignia. Van con las misiones: sin **Misiones**, no se pueden elegir.
- **Historia**: la narrativa y la imagen de portada.
- **Funcionalidades**: los recursos activos y los niveles de la clase.
- **Tienda**: los artículos, con sus precios.
- **Comportamientos.**

Lo que apagas se queda en blanco en la copia. Si copias las misiones, sus fechas de entrega vienen tal cual: revísalas antes de abrirlas al grupo.

## Qué no se copia nunca

**Nada del alumnado.** Ni las personas, ni sus entregas, ni la experiencia, ni los saldos, ni las pistas usadas, ni las insignias ganadas. La copia nace vacía de gente, que es justo lo que quieres en septiembre.

Tampoco se copian la **guía de clase**, que tendrás que volver a escribir o pegar, ni el código de clase: la copia tiene el suyo propio. Y la asignatura, el nivel educativo, el idioma, la provincia y el horario se quedan en blanco: ponlos en **Ajustes → Datos generales**. Si quieres llevártelos también, o llevar la clase a otra instalación, [expórtala](/ayuda/clases/exportar-una-clase-y-guardar-una-copia) y después impórtala.

## La copia es tuya

Para duplicar una clase basta con poder verla, así que también puedes duplicar una que alguien del profesorado comparte contigo. La copia nace solo contigo en el profesorado, y su propiedad es tuya: el resto del profesorado de la original no pasa a ella. Si quieres volver a compartirla, [añade en la copia a quien quieras](/ayuda/clases/compartir-una-clase-con-otros-profesores). En el [historial](/ayuda/clases/el-historial-de-la-clase) de la original queda anotado quién sacó una copia.

## Por qué duplicar y no reutilizar

Es tentador borrar al alumnado del año pasado y volver a usar la misma clase, pero pierdes el histórico de un curso que puede que quieras consultar. Duplicando te quedas con las dos cosas: la clase del año pasado, que puedes archivar desde su tarjeta en **Mis clases** tal cual estaba, y una copia nueva lista para empezar.$itakai$, "updated_at" = CURRENT_TIMESTAMP
FROM "help_categories" c
WHERE c."id" = a."category_id" AND c."slug" = $itakai$clases$itakai$ AND a."locale" = 'es'
  AND a."slug" = $itakai$duplicar-una-clase-para-el-curso-siguiente$itakai$
  AND a."body" = $itakai$Cuando empieza un curso nuevo no hace falta rehacer el trabajo: en los **Ajustes** de la clase, sección **Gestión**, **Duplicar** crea una copia limpia y te deja elegir qué te llevas.

## Paso a paso

**1. Abre la gestión de la clase.** Entra en la clase, abre **Ajustes** y pulsa **Gestión**.

![La sección Gestión de los ajustes, con Duplicar clase](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__duplicar-una-clase-para-el-curso-siguiente/01-gestion.webp)

**2. Pulsa Duplicar.** Se abre una ventana con un interruptor por cada parte que se puede copiar, todos encendidos de entrada.

![La ventana Duplicar clase, con lo que se copia](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__duplicar-una-clase-para-el-curso-siguiente/02-opciones.webp)

**3. Elige y confirma.** Apaga lo que no quieras llevarte y pulsa **Duplicar**. La copia se llama como la original, con «(copia)» detrás, y te lleva directamente a ella.

![La clase copiada, con sus misiones y sin alumnado](https://s3.services.devbeply.es/help-media/itakai/v0.9.0-0275028998de/help-media/clases__duplicar-una-clase-para-el-curso-siguiente/03-copia.webp)

## Qué puedes elegir

- **Misiones**: las misiones, en el mismo [orden](/ayuda/misiones/el-orden-de-las-misiones), con todos sus enigmas, sus [pistas](/ayuda/misiones/pistas-en-las-misiones), sus recompensas y lo que pide cada una para abrirse en el [mapa de misiones](/ayuda/misiones/el-mapa-de-misiones).
- **Historia**: la narrativa y la imagen de portada.
- **Funcionalidades**: los recursos activos y los niveles de la clase.
- **Tienda**: los artículos, con sus precios.
- **Comportamientos.**

Lo que apagas se queda en blanco en la copia. Si copias las misiones, sus fechas de entrega vienen tal cual: revísalas antes de abrirlas al grupo.

## Qué no se copia nunca

**Nada del alumnado.** Ni las personas, ni sus entregas, ni la experiencia, ni los saldos, ni las pistas usadas, ni las insignias ganadas. La copia nace vacía de gente, que es justo lo que quieres en septiembre.

Tampoco se copian la **guía de clase**, que tendrás que volver a escribir o pegar, ni el código de clase: la copia tiene el suyo propio. Y la asignatura, el nivel educativo, el idioma, la provincia y el horario se quedan en blanco: ponlos en **Ajustes → Datos generales**.

## La copia es tuya

Para duplicar una clase basta con poder verla, así que también puedes duplicar una que alguien del profesorado comparte contigo. La copia nace solo contigo en el profesorado, y su propiedad es tuya: el resto del profesorado de la original no pasa a ella. Si quieres volver a compartirla, [añade en la copia a quien quieras](/ayuda/clases/compartir-una-clase-con-otros-profesores). En el [historial](/ayuda/clases/el-historial-de-la-clase) de la original queda anotado quién sacó una copia.

## Por qué duplicar y no reutilizar

Es tentador borrar al alumnado del año pasado y volver a usar la misma clase, pero pierdes el histórico de un curso que puede que quieras consultar. Duplicando te quedas con las dos cosas: la clase del año pasado, que puedes archivar desde su tarjeta en **Mis clases** tal cual estaba, y una copia nueva lista para empezar.$itakai$;
