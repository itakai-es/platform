# Auto-hospedaje de ITAKAI

Despliega tu propia instancia de ITAKAI con Docker. **Arranca con un solo comando
y sin configurar nada**: trae defaults sensatos y autogenera los secretos. Los
servicios (IA, generación de imágenes, almacenamiento, dominio…) se conectan
después desde el panel de administración.

## Requisitos

- Docker y Docker Compose (v2 reciente).

## 1. Arranque (un comando)

```bash
docker compose -f docker-compose.selfhost.yml up -d --build
```

Levanta Postgres + API + la web + nginx, aplica las migraciones y crea el
administrador automáticamente. Cuando termine, tienes ITAKAI en **http://localhost**.

**Credenciales del admin**: si no definiste una contraseña, se genera y se imprime
en los logs. Míralas con:

```bash
docker compose -f docker-compose.selfhost.yml logs api | grep -A4 "Administrador creado"
```

(email por defecto `admin@itakai.local`). Entra y **cambia la contraseña** desde tu
perfil.

## 2. Configurar los servicios (desde el panel)

Entra como admin → **Configuración**:

- **Inteligencia artificial** — dos endpoints compatibles con la API de OpenAI (uno
  para texto y otro para imágenes): URL base, clave y modelo. Apunta a lo que
  quieras: OpenAI, tu propio Spark, vLLM, Groq, Together, OpenRouter, o Gemini vía
  su endpoint OpenAI. *(Hasta que lo configures la app funciona, pero las funciones
  de IA no.)*
- **Almacenamiento** — local por defecto (volumen Docker); para escalar, S3 /
  Cloudflare R2.
- **Dominio** — URL pública de la instancia (enlaces de los emails) y orígenes CORS.
- **General** — nombre de la plataforma, idioma por defecto, registro abierto/
  cerrado y modo mantenimiento.

Las API keys y las claves de R2 se guardan **cifradas** (AES-256-GCM) en la base de
datos; en el panel se muestran para que puedas revisarlas.

## 3. Cambiar los defaults (opcional)

¿Quieres tu dominio, otro puerto, tu propia contraseña de admin o credenciales de
BD? Copia el ejemplo, edita **solo lo que quieras** y pásalo al arrancar:

```bash
cp .env.selfhost.example .env.selfhost
# edita .env.selfhost (todo está comentado; descomenta lo que cambies)
docker compose -f docker-compose.selfhost.yml --env-file .env.selfhost up -d --build
```

**Para servir en tu dominio** (por ejemplo el del instituto, resuelto por la DNS de
tu red): en `.env.selfhost` defines el dominio y nginx se configura con él (como el
"site URL" de WordPress):
```bash
SERVER_NAME=itakai.miinstituto.es          # el dominio (nginx server_name)
CORS_ORIGIN=https://itakai.miinstituto.es  # (o http:// si sin TLS)
APP_URL=https://itakai.miinstituto.es
```
Que ese dominio apunte al servidor (DNS del router/WiFi del instituto) es un paso
aparte de tu red — ITAKAI solo necesita saber su dominio con esas variables.

> **HTTPS / producción**: el stack sirve HTTP en el puerto 80, apto para local o red
> interna. Para una instancia accesible desde internet, pon TLS delante (Caddy,
> Traefik, Cloudflare) y en `.env.selfhost` define `COOKIE_SECURE=true` y tu
> `CORS_ORIGIN` / `APP_URL` con `https://`. Servir la autenticación por HTTP plano
> solo es aceptable en redes internas de confianza.

## 4. Llevar tus clases a otra instalación

Una clase pasa de una instalación de ITAKAI a otra (de itakai.es a la de tu
centro, de la de tu centro a otra o al revés) **solo con su archivo**: en la de
origen, *Ajustes → Gestión → Exportar la clase* (o «Descargar copia» en la
papelera); en la de destino, *Mis clases → Importar*. Las dos instalaciones no se
conectan entre sí ni tienen que verse: la de un instituto puede estar en una red
privada. El archivo lleva el diseño de la clase, sin nada del alumnado, y
importarlo siempre crea una clase nueva. El mismo botón convierte la copia de una
clase de MyClassGame.

Cómo se hace desde la aplicación lo cuenta la guía de ayuda «Importar o restaurar
una clase desde un archivo», en `/ayuda/clases/importar-o-restaurar-una-clase-desde-un-archivo`
de tu instalación. El formato del archivo, para quien quiera leerlo o escribir un
conversor, está en [docs/formato-clase.md](docs/formato-clase.md).

Lo que conviene saber para operarla:

- **Topes.** Hasta 2 GB por archivo y 50 MB por cada fichero que lleva dentro (el
  mismo tope que una subida normal). La copia de MyClassGame, un JSON, hasta 16 MB.
  Cada docente puede tener una copia o una importación en marcha a la vez y pedir
  hasta cinco al día, y cada tarea tiene un tope de 10 minutos.
- **No hace falta tocar el proxy.** El navegador sube el archivo por trozos de 20
  MB, por debajo del `client_max_body_size 50m` del nginx de este compose. Si pones
  otro proxy delante, basta con que admita peticiones de algo más de 20 MB. Si la
  conexión se corta, la subida sigue donde se quedó.
- **En segundo plano.** La API prepara las copias e importa las clases de una en
  una, y avisa en la aplicación al terminar (sin correo). Una importación que falla
  no deja nada a medias: se borra lo que se había escrito.
- **La carpeta privada `transfers/`.** Los ZIP que se generan al exportar y los que
  se suben al importar van en `transfers/`, dentro del volumen de subidas
  (`api_uploads`), **siempre en disco, aunque uses S3/R2**: nunca en el bucket, que
  puede ser público. La API no la sirve en `/uploads`. Cuenta con el espacio: una
  clase con vídeos puede ocupar cientos de MB mientras dura su copia.
- **La limpieza a las 48 horas.** El ZIP de una exportación se puede descargar
  durante 48 horas, solo por quien lo pidió. Una tarea del planificador pasa cada
  hora y borra los caducados, las subidas abandonadas (sin trozos nuevos en 24
  horas) y cualquier fichero de `transfers/` que no sea de ninguna tarea. Las
  copias de una clase también se borran al enviarla a la papelera y con la cuenta
  que las pidió. No hay que hacer nada a mano.
- **Lo que depende de la instalación.** Los ficheros (portadas, documentos,
  insignias) se copian en la de destino, en su almacenamiento. Si la asignatura,
  el nivel o la provincia de la clase no están en sus listas, o si no tiene la IA
  configurada, el informe de la clase importada lo dice.
- **Versiones.** Una instalación que va por detrás lee los archivos de una más
  nueva mientras sean de la misma versión mayor del formato; si no, pide
  actualizar ITAKAI. Mantén la tuya al día (abajo, *Actualizar*).
- **El registro.** Las importaciones hechas (solo con cifras, nunca con el
  contenido) y las tareas que fallan o se interrumpen quedan en el panel de
  administración, *Registros del sistema*, categoría «Copias de seguridad».

## Notas de operación

- **Backups**: los volúmenes `postgres_data` (base de datos), `api_uploads`
  (ficheros subidos en modo local, y la carpeta `transfers/` de las copias de
  clases) y `api_data` (los secretos autogenerados — si lo borras, rotarían las
  claves y habría que reintroducir los secretos del panel). El archivo de una clase
  no sustituye a un backup: no lleva al alumnado ni su progreso.
- **Dirección de la API** (`LISTEN_HOST`): por defecto escucha en todas las
  direcciones (`0.0.0.0`) dentro de su contenedor, y este compose no publica su
  puerto: solo llega a ella el nginx. Si la sacas de docker o publicas su puerto,
  ponla en `.env.selfhost` en la dirección por la que llega tu proxy (`127.0.0.1`,
  o la puerta de enlace de su red de Docker), para que nadie entre saltándoselo.
- **Actualizar**: `git pull` y repite el `up -d --build`; las migraciones se aplican
  solas al arrancar.
- **Prioridad de configuración**: los valores del panel (en base de datos) tienen
  prioridad sobre el `.env`, que solo aporta los defaults de arranque.
- **Permisos, cuentas y privacidad**: cómo se reparte el acceso del profesorado a
  cada clase, las cuentas de alumnado sin correo, los límites de intentos, la
  variable `TRUST_PROXY` si hay más proxies delante de nginx, qué carpetas del
  almacenamiento deben ser privadas y qué revisar (textos legales, responsable
  del tratamiento) están en [docs/permisos-y-cuentas.md](docs/permisos-y-cuentas.md).
