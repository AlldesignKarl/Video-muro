# Tablet · Castelldefels RP

Tablet web para el servidor privado de rol **Castelldefels RP** (Emergency Response: Liberty County).
Se entra con Discord y cada jugador tiene su DNI con su foto de perfil de Discord.

## Qué incluye

**Novedades 2.0**
- **Pantalla de Inicio** tipo tablet: saludo, saldo, carnet, multas y mensajes de un vistazo, iconos de apps con avisos, nómina, últimos mensajes, anuncios y avisos.
- **Servidor ER:LC en directo**: jugadores conectados, equipos (Civil, Policía, Guardia Civil, Bomberos y SEM, Grúa, Prisión), cola, código para entrar (se copia con un toque) y si tú estás jugando. Cada jugador sale con su nombre de rol si tiene DNI en la tablet. Policía y servicios ven además los coches de cada uno.
- **Ficha policial conectada al juego**: dice si la persona está jugando ahora, en qué equipo y con qué coche, y deja mandarle un **mensaje privado dentro de ER:LC**.
- **Consola de ER:LC** en el Panel de Administración: comandos al servidor (los moderadores solo `:h`, `:m` y `:pm`; el dueño, todos) y registros de entradas, muertes, comandos, llamadas al staff y baneados.
- **MDT · Mapa en directo**: el mapa oficial de ER:LC (otoño, invierno, primavera o verano, con o sin códigos postales; la tablet sirve las imágenes oficiales de api.erlc.gg desde su propia dirección) con cada jugador en su sitio en tiempo real (API v2 de ER:LC), su calle y código postal, indicativo, coche y estrellas de busca. Salen también las **llamadas al 112 del juego**. Zoom, arrastre, buscador y filtros por equipo. Policía, emergencias, grúa, hospital y administración ven a todos; el resto de ciudadanos solo se ven a sí mismos.
- **Botón flotante (Modo juego)**: un botón redondo pequeño **siempre encima** del juego (Chrome y Edge). Al pulsarlo se abre la tablet a **pantalla completa**; al pulsarlo otra vez se cierra y vuelves a ER:LC. Lleva el color de tu equipo y cuántas llamadas al 112 hay. A los servicios de emergencia la tablet se lo ofrece sola cuando entran en ER:LC. También se puede **instalar como app**. ER:LC no deja meter pantallas de fuera dentro del propio juego, así que la tablet va encima, como los CAD/MDT externos.
- **Botón para ER:LC en Windows** (`public/descargas/CastelldefelsRP-Boton.cmd`): archivo que se descarga desde Modo juego. Doble clic y sale un botón redondo encima de Roblox (solo mientras juegas). Clic: abre la PDA (civiles) o la Tablet (servicios) a pantalla completa; otro clic: la cierra. Se arrastra, recuerda el sitio, arranca con Windows y tiene opciones con clic derecho. Usa Windows PowerShell y Edge/Chrome, sin instalar nada. Los administradores pueden copiar el enlace para Discord y avisar a todos dentro de ER:LC.
- **Conectar ER:LC** (solo los que están en Moderadores: moderadores y dueños): el servidor conectado sale como una tarjeta con **Probar**, **Editar clave**, **Aviso en el juego**, **Ver mapa** y **Eliminar**.
- **Mensajes** entre ciudadanos: cada uno tiene su número de teléfono, chat en tiempo real con doble check de leído y búsqueda por nombre, DNI o número.
- **Anuncios**: tablón con categorías (venta, compra, vehículos, inmuebles, empleo, servicios, eventos), precio, me gusta y botón para escribir al anunciante. Duran 7 días; máximo 3 a la vez.
- **Diseño nuevo**: fondo aurora animado, tarjetas, animaciones suaves e **iconos de apps dibujados a mano** (DNI, banco, mensajes, corcho de anuncios, mando de ER:LC, maletín, recibo, coche, diana, sirena...) y los logos de **Cruz Roja** (hospital) y **Mapfre** (grúa).

**Ciudadanos** (menú de 3 rayas)
- **DNI** con el diseño del DNI español actual (anverso y reverso, zona MRZ, chip, CAN). La foto es el **avatar de Roblox** del jugador (se comprueba que el usuario exista al sacarse el DNI); si no tiene, la de Discord. Se gira al pulsarlo.
- **Banco**: saldo, IBAN, movimientos, **nómina cada 24 h** según empleo y rango (desempleado: 500 €) más el sueldo del cargo del servidor si lo tiene (Staff 2.500 €, Cofundador 3.500 €, Fundador 5.000 €), y Bizum entre ciudadanos por DNI.
- **Empleo**: puesto, rango, escalafón y sueldos. Solo lo cambia la administración.
- **Multas y antecedentes**: ver y pagar multas, arrestos e incautaciones.
- **Mis vehículos** (DGT): matricular hasta 6 vehículos con matrícula española aleatoria (250 €) o personalizada (1.500 €). La policía ve de quién es cada matrícula.
- **Licencias de armas**: cada licencia autoriza **un arma concreta** del catálogo (Glock 17, Beretta M9, Remington 870...) y solo esa, con su número de licencia y número de serie. Edad mínima del personaje 21 años; no se puede sacar estando en busca y captura. **No se compran directamente**: se piden con el arma y el motivo, se reserva el precio y la solicitud sale en el canal de Discord de licencias con botones **Aceptar / Rechazar** (abren la tablet, donde el staff confirma con su cuenta; también en *Administración → Licencias de armas*). Al decidirse, el mensaje de Discord cambia de color y al ciudadano le llega el aviso; si se rechaza o la retira, se le devuelve el dinero.
- **Carnet de conducir con examen**: los personajes nuevos se lo sacan en la PDA (app *Carnet*) con un examen tipo test de 10 preguntas al azar (aprueban con 8, 10 minutos, tasa de 150 €; si suspenden, esperan 15 min). Sin carnet no se pueden matricular vehículos y la policía lo ve como «Sin carnet». Los que ya tenían DNI antes del examen lo tienen convalidado.
- **Soporte**: tickets al staff desde la PDA (dudas, reportar a un jugador, apelar una sanción, fallos) y *Mis sanciones* con los avisos y warns que le ha puesto el staff.
- **Emergencias 112**: avisos a Policía, Bomberos o Sanitarios con ubicación y descripción.
- **Llamar a la grúa**: aviso al Taller y Grúa eligiendo uno de tus vehículos, el motivo y la ubicación.
- **Hospital de Viladecans**: tarjeta sanitaria (grupo sanguíneo, alergias, contacto de emergencia, donante), pedir cita por especialidad y ver el historial de informes médicos.
- **Carnet por puntos**: tarjeta del permiso de conducir (como el DNI, con sello de puntos y reverso con categorías). 12 puntos. La policía quita puntos desde la ficha de la persona; al llegar a 0 se retira el carnet y se pone una multa de 1.000 €. Al pagarla (o si un agente-moderador la anula) se recuperan los 12 puntos.
- **Controles de alcoholemia**: la policía hace la prueba con un etilómetro (tasa al azar, tasa del rol o negativa). Si da positivo se pone la multa y se quitan los puntos solos (≥ 0,25: 500 € y −4; ≥ 0,51: 1.000 € y −6; ≥ 0,61 o negarse: delito, con atajo para arrestar).
- **Denuncias**: cualquier ciudadano pone una denuncia con su nombre y apellidos, el tipo (robo, agresión, amenazas...), contra quién va (o «autor desconocido» con su descripción), lugar, cuándo, los hechos, testigos y pruebas. Llega al **canal de denuncias** de la Zona Policial, donde cada denuncia tiene 3 botones: **Pendiente**, **Investigando** y **Cerrada** (con resolución). La policía puede llevarla, escribir notas internas y mandar mensajes al denunciante, que ve el estado y le llega un aviso. Las denuncias contra una persona salen en su ficha policial.
- **Mafia**: rol en rojo y sin sueldo, que se da desde el panel de administración como cualquier empleo.

Las zonas de servicio **van solo por el puesto de trabajo**, también para el propietario y la administración: un agente de la CNP solo ve la Zona Policial (y la Radio conjunta), un sanitario la de Emergencias, un gruista la Zona Grúa; los desempleados, taxistas, etc. no ven ninguna. El panel de administración solo lo ven el propietario y quien él invite. A quien no tiene permiso **ni le sale en el menú**.

En cada zona, **cada miembro se pone a sí mismo Disponible, Ocupado o Fuera de servicio**, y en la pestaña de personal se ven todos los registrados, quién está en línea y su estado.

**Zona Policial** (logo de la Policía Nacional)
- Avisos del 112 en tiempo real (atender, asignarse, cerrar).
- Buscar a cualquier persona registrada (nombre, DNI, **matrícula**, Roblox o Discord) y ver su ficha con su DNI, sus **vehículos** y sus **licencias de armas** (se pueden retirar con motivo).
- **Consultar matrícula** en la DGT: vehículo y titular.
- **Agentes**: todos los policías registrados, en línea y su estado.
- Poner **multas** (máximo 100.000 € cada una), **arrestos** (meses, motivo y descripción) e **incautaciones**. Queda guardado qué agente lo hizo. Hay un código penal rápido que rellena el motivo, el importe y los meses.
- **Busca y captura**: automática con **más de 25.000 €** en multas sin pagar, o por orden manual de un agente. Se avisa a todos los policías.
- **Vehículos buscados** (matrícula, o tipo de coche y color): todos los agentes reciben una notificación.

**Zona de Emergencias** (logos de Bombers y SEM): avisos del 112 de su servicio en tiempo real y su personal.

**Zona Grúa** (Taller y Grúa): avisos de grúa de los ciudadanos y lista de gruistas.

**Panel del hospital** (empleo «Hospital de Viladecans», 7 rangos de Celador/a a Director/a médico/a): pestaña **Informes médicos** con todos los informes guardados en un sitio (motivo, diagnóstico, lo que se le ha hecho —cirugía, sutura...—, medicación y recuperación, y estado al salir), con buscador y filtros; dar fecha y consulta a las citas, atender pacientes con su informe, buscar pacientes por nombre, DNI o tarjeta, y personal de servicio. Desde Enfermero/a se escriben informes; desde Jefe/a de servicio se borran informes y se anulan tarjetas.

**Radio conjunta** (todos los servicios: policía, bomberos, sanitarios y grúa): se piden ayuda entre ellos eligiendo el servicio y el tipo de ayuda (refuerzos, herido grave, incendio, retirar vehículo...), la ubicación y si es urgente. Le suena al servicio al que se pide; sus miembros pulsan «Voy en camino» y a quien la pidió le llega el aviso. La cierra quien la pidió o el servicio que la atiende.

Los logos oficiales se sirven desde Wikimedia Commons a través de `/img/logo/cnp`, `/img/logo/bombers` y `/img/logo/sem` (con un emblema de reserva si no responde).

**Panel de Administración** (solo lo ve el propietario y quien él invite)
- Todos los jugadores, quién está en línea, saldo y empleo.
- Meter a jugadores en Policía Nacional, Mossos, Policía Local, Bomberos, Sanitarios y otros empleos, con su rango.
- Dar o quitar dinero, echar de la tablet, bloquear el acceso y anular el DNI.
- Invitar a otras personas al panel (solo el propietario).
- **Cargo del servidor** (solo el propietario): Staff, Cofundador o Fundador, con su sueldo extra en cada nómina, aparte del empleo.
- **Dar control total** (canal del propietario) a otra persona: puede hacer lo mismo que el propietario. Solo el propietario principal se lo puede quitar y nadie puede actuar sobre él.
- Registro de toda la actividad.

Las notificaciones llegan al momento, con sonido, y también al navegador si la tablet está en segundo plano.

## Puesta en marcha

Necesitas **Node.js 22** (o Docker) y un servidor encendido 24/7 con HTTPS, o una cuenta de **Vercel** (ver más abajo).

1. **Crea la aplicación de Discord** en <https://discord.com/developers/applications> → *New Application*.
   En **OAuth2** copia el *Client ID* y el *Client Secret*, y en *Redirects* añade:
   `https://TU-DOMINIO/auth/discord/callback`
2. **Tu ID de Discord**: en Discord, Ajustes → Avanzado → activa el *Modo desarrollador*. Después, clic derecho en tu perfil → *Copiar ID de usuario*.
3. Copia `.env.example` a `.env` y rellénalo:
   ```
   BASE_URL=https://TU-DOMINIO
   DISCORD_CLIENT_ID=...
   DISCORD_CLIENT_SECRET=...
   OWNER_DISCORD_IDS=tu_id_de_discord
   ```
4. Instala y arranca:
   ```bash
   npm install
   npm start
   ```
   O con Docker (los datos se guardan en el volumen `/app/data`):
   ```bash
   docker build -t crp-tablet .
   docker run -d --env-file .env -p 3000:3000 -v crp-data:/app/data crp-tablet
   ```

La base de datos es un archivo SQLite (`data/tablet.db`). Si lo alojas en Railway, Render o similar, monta un **volumen persistente** en `data/` para no perder los datos al reiniciar.

### En Vercel (un clic)

[![Deploy con Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FAlldesignKarl%2FVideo-muro&project-name=castelldefels-rp&repository-name=castelldefels-rp&stores=%5B%7B%22type%22%3A%22blob%22%2C%22access%22%3A%22private%22%7D%5D)

El botón crea el proyecto y un almacén Vercel Blob privado para los datos. Al terminar, abre tu enlace `*.vercel.app` y **entra tú primero**: la primera cuenta es la del propietario (mientras no pongas `OWNER_DISCORD_IDS`).

Vercel no tiene disco persistente, así que la tablet guarda los datos fuera:

- **Turso** (recomendado, gratis y sin tope de guardados): crea una base de datos gratuita en [turso.tech](https://turso.tech) (entra con GitHub → *Create Database*), copia su URL (`libsql://...`) y crea un token (*Create Token*). Ponlos en Vercel como `TURSO_DATABASE_URL` y `TURSO_AUTH_TOKEN` y vuelve a desplegar. Cada cambio se guarda al momento (solo lo que cambia, no la base de datos entera) y las copias del servidor se ponen al día entre ellas en 1–2 s: no se pierde nada aunque dos guarden a la vez. La primera vez copia sola los datos que hubiera en Vercel Blob. Con las variables de Turso se usa Turso aunque `CRP_STORAGE` diga otra cosa. El plan gratuito de Turso da 500 millones de lecturas y 10 millones de escrituras al mes.
- **Postgres**: en el proyecto de Vercel, *Storage → Create Database → Neon (gratis) → Connect*. Crea `POSTGRES_URL`/`DATABASE_URL` y la tablet la usa sola (si antes usabas Blob, copia los datos automáticamente).
- **Upstash Redis**: si hay `KV_REST_API_URL` y `KV_REST_API_TOKEN` (o `UPSTASH_REDIS_REST_*`), guarda los datos bajo las claves `castelldefels-rp:*`.
- **Vercel Blob**: si no hay Postgres ni Redis pero sí `BLOB_READ_WRITE_TOKEN`, se usa Blob. Funciona sin configurar nada más, pero el plan gratuito solo da 2.000 escrituras y 10.000 lecturas al mes para toda la cuenta (si se pasan, Vercel bloquea el almacén). Por eso con Blob la tablet va en **modo ahorro**: agrupa los cambios y los sube unos segundos después, y tiene un tope mensual (`BLOB_MAX_WRITES`, 1.200; `BLOB_MAX_READS`, 6.000). Al llegar al tope queda en solo lectura hasta el mes siguiente. El propietario ve el consumo en el Panel de Administración.
- `CRP_STORAGE` (`postgres`, `redis`, `blob`...) obliga a usar uno en concreto.

Variables en *Settings → Environment Variables*: `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` (o `CRP_DISCORD_CLIENT_ID` y `CRP_DISCORD_CLIENT_SECRET`, `CRP_BASE_URL`... si el proyecto de Vercel lo compartes con otra web), `OWNER_DISCORD_IDS` y, si quieres, `OWNER_KEY` y `BASE_URL` (si no, se usa el dominio de producción de Vercel). La redirección de Discord es `https://TU-PROYECTO.vercel.app/auth/discord/callback`.

### Servidor siempre encendido (Render, gratis)

Si en Vercel se queda corto el plan gratuito (muchas peticiones), el archivo `render.yaml` monta la tablet en [Render](https://render.com) (plan Free): *New → Blueprint* → elige el repositorio y rellena `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `CRP_DISCORD_CLIENT_SECRET`, `CRP_BASE_URL` (la dirección `https://...onrender.com`) y `OWNER_DISCORD_IDS`. Los datos siguen en Turso, así que se pueden usar las dos a la vez. Añade en Discord la redirección `https://...onrender.com/auth/discord/callback`. En el plan Free el servidor se duerme tras 15 min sin nadie y tarda unos segundos en despertar.

### Conectar tu servidor privado de ER:LC

Lo hace cualquiera de **Moderadores** (moderadores y dueños) desde la propia tablet (nadie más ve esta pantalla): menú → **Conectar ER:LC** (o el icono *Conectar* en Inicio).

1. En ER:LC entra en tu servidor privado → **Settings (Ajustes)** → apartado **API** (hace falta el pack «ER:LC API» del servidor).
2. Copia la **Server Key** entera.
3. Pégala en la tablet y pulsa **Conectar y probar**: la tablet la comprueba con ER:LC al momento.

Desde ahí también puedes probar la conexión, mandar un aviso de prueba al juego, cambiar la clave o desconectar. La clave se guarda en el servidor de la tablet y nunca se envía al navegador (solo se ven sus 4 últimos caracteres). Si prefieres, también vale la variable `ERLC_SERVER_KEY` en Vercel; la que pongas en la tablet manda. Opcional: `ERLC_API_BASE` cambia la dirección de la API (por defecto `https://api.erlc.gg/v1` y, si falla, `https://api.policeroleplay.community/v1`).

### Avisos al móvil

Menú → **Avisos al móvil** (o la app *Avisos* en Inicio): cada persona activa en su móvil u ordenador las notificaciones del navegador (Web Push, gratis) y le llegan aunque tenga la tablet cerrada: **llamadas al 112** de su servicio, **botón de pánico**, **te asignan una llamada**, avisos del trabajo (citas del hospital, denuncias), staff (tickets, suplantaciones, licencias), **mensajes privados** y avisos personales (respuestas del staff, sanciones...). Cada tipo se puede apagar. Las claves VAPID se crean solas y se guardan en la base de datos; solo se aceptan direcciones de los servicios de avisos reales (Google, Apple, Mozilla, Microsoft). En iPhone hay que añadir la tablet a la pantalla de inicio (iOS 16.4 o más nuevo) y activarlos desde el icono.

### Comandos del juego (IP fija de confianza)

ER:LC solo acepta comandos (`:h`, `:pm`, `:kick`...) que lleguen desde una **IP de confianza**, y Vercel no tiene IP fija. Los comandos salen por un **proxy con IP fija** (por ejemplo [Fixie](https://usefixie.com)): pon su dirección en Vercel como `ERLC_PROXY_URL` (también valen `FIXIE_URL` o `QUOTAGUARDSTATIC_URL`) y sus IPs fijas en `api.erlc.gg/server-owners` como IP de confianza. Solo los comandos pasan por el proxy; el mapa y las consultas van directos. En **Conectar ER:LC** se ve si los comandos tienen proxy. La dirección del proxy nunca se enseña (lleva contraseña).

**IP fija gratis con Upstash QStash (recomendado):** en **Conectar ER:LC** (solo el creador) se pega el `QSTASH_TOKEN` de [console.upstash.com/qstash](https://console.upstash.com/qstash) (gratis, 1.000 envíos al día; también vale `QSTASH_TOKEN` en Vercel). La tablet le pasa cada comando a QStash, que lo manda a ER:LC desde sus IPs fijas; esas IPs salen en la misma pantalla para añadirlas en `api.erlc.gg/server-owners` → IPs de confianza. QStash devuelve el resultado a `/api/erlc/relay-cb` (firmado con el token) y la pantalla enseña si ER:LC lo ha aceptado. Si ER:LC rechaza sus IPs, los comandos pasan a copiar y pegar 15 minutos. Sin reintentos: un comando nunca se ejecuta dos veces.

**Radio conectada al juego:** la radio tiene los mismos canales que la del juego (FIRE, POLICÍA, DDT y TODOS). Con el botón del mando activado (por defecto), cada mensaje llega al juego por `:pm` a todos los jugadores del equipo de ese canal que están en el servidor (FIRE → Fire, POLICÍA → Police y Sheriff, DDT → DOT), y debajo se ve si ha llegado. Las llamadas al 911 del juego entran solas en el canal de su equipo. Arriba se ve el estado del enlace y cuánta gente hay de cada canal en el juego. La API de ER:LC no deja escribir ni leer la radio del propio juego: el `:pm` es lo más parecido. Para que llegue hace falta la IP fija (QStash).

**Bot de Discord (solo el creador):** en el menú, «Bot de Discord». El creador crea claves (`crp_…`, se enseñan una sola vez; la tablet guarda solo su huella SHA-256 y se pueden borrar). Un bot externo manda con `Authorization: Bearer <clave>` a `/api/bot/v1`:
- `POST /dni` `{discordId, firstName, lastName1, lastName2?, sex, birthDate, birthPlace?, address?, roblox?, discordName?, update?, announce?}` (también vale en español: nombre, apellido1, sexo, fechaNacimiento…): expide el DNI de esa cuenta de Discord (aunque no haya entrado nunca en la tablet), completa el automático o, con `update: true`, cambia uno existente (mismo número).
- `GET /dni/:discordId`, `POST /mensaje {title, text}` y `GET /ping`.
Todo lo que llega (y lo rechazado, con el motivo) sale en directo en el «Canal del bot», que solo ve el creador. Límite: 60 peticiones por minuto y clave.

**Sin proxy ni QStash no falla nada:** si ER:LC rechaza la IP, la tablet da el comando listo para **copiar y pegar** en el chat del juego (ventana «Pégalo en el juego»), y durante 15 minutos ni lo intenta.

**Conectar ER:LC** y **Discord** solo los ve el creador de la tablet (por su ID de Discord, en `src/config.js` → `creatorIds`); ni los dueños con control total ni los moderadores.

### Novedades del servidor de ER:LC (staff y servicios)

- **Botón de pánico** (policía, bomberos/sanitarios y hospital): en el MDT y en *Modo juego*. Suena en las tablets de todos los servicios con la calle y el código postal del juego, y sale en rojo en el mapa hasta que alguien lo marca como resuelto.
- **Asignar unidades a una llamada al 112 del juego** desde el mapa: se eligen (ordenadas por cercanía) y les llega un `:pm` en el juego y un aviso en la tablet.
- **Rastro en el mapa**: en la ficha de un jugador del MDT, *Ver rastro* dibuja por dónde ha pasado los últimos 10 minutos.
- **Horas jugadas** y **aviso de suplantación** (*Administración → Horas y suplantaciones*): horas de cada jugador en el servidor (y de servicio), y aviso al momento a los moderadores si alguien entra en Policía, Guardia Civil, Bomberos y SEM o Grúa sin ese puesto en la tablet (con botón para avisarle por privado en el juego).
- **Estadísticas del servidor** (*Administración → Servidor ER:LC*): gente jugando las últimas 24 horas, pico de hoy y de la semana, horas punta y staff a la vez (se apunta cada 5 minutos mientras alguien usa la tablet). Los registros tienen buscador por jugador o comando.
- **Llamadas al staff**: cuando alguien pide un moderador en el juego (`:mod`) y nadie la atiende, a los moderadores les salta un aviso en la tablet y en el móvil.
- **Chat de radio** (*Radio conjunta → Chat de radio*): canal para Policía, Bomberos, Sanitarios y Grúa, con códigos rápidos (10-4, 10-8, 10-6, 10-97, 10-20, 10-50, 10-32, 10-7). Los de estado cambian también «Mi estado»; los de ubicación añaden la calle y el código postal del juego; el 10-32 (refuerzos) suena en todos los servicios.
- **Sanciones y tickets** (*Administración → Sanciones / Tickets*): avisos, warns y sanciones graves en la ficha del jugador (le llega a la PDA, opcionalmente también un `:pm`), y contestar los tickets de soporte.

### Avisos en tiempo real

La tablet pide los avisos con una espera larga: la petición se queda abierta hasta 20 s y vuelve en cuanto llega algo. Así los avisos llegan al momento haciendo muchas menos peticiones (importante en el plan gratuito de Vercel).

### Acceso provisional, propietario y moderadores

- Mientras Discord no esté configurado, la pantalla de inicio deja entrar **solo con un nombre** (cada acceso es una cuenta nueva). Se desactiva sola al poner las claves de Discord (o con `GUEST_LOGIN=false`).
- Con `OWNER_KEY` (o `CRP_OWNER_KEY`), el enlace `/auth/owner?key=TU_CLAVE` convierte en propietario la cuenta con la que hayas entrado. Guárdalo en privado.
- `OWNER_DISCORD_IDS` (IDs de Discord separados por comas) hace propietario principal para siempre a esas cuentas, pase lo que pase con los datos. Cada uno ve su ID de Discord en el menú lateral (toca para copiarlo).
- **Moderadores**: en *Panel de Administración → Moderadores* se busca a un jugador y se le añade. Los moderadores también pueden añadir a otros; cada uno solo puede quitar a quien añadió él, y el propietario a cualquiera.
- **Recuperar cuenta**: si alguien entra con otra cuenta de Discord (o la suya era la provisional), el propietario abre la cuenta vieja en *Jugadores → Gestionar → Recuperar cuenta* y la pasa a la nueva: DNI, dinero, empleo, vehículos, licencias, multas y permisos. La vieja se borra.
- Al abrir la tablet sale primero el logo del servidor (`public/img/castelldefels-rp.png`) con el botón **Entrar**: si ya hay sesión entra directo; si no, entra con Discord y recupera su cuenta.

### Probar en local sin Discord

Pon `DEV_LOGIN=true` en `.env` y aparecerá un acceso de pruebas en la pantalla de inicio. **No lo actives nunca en el servidor real.**

## Personalizar

Todo está en [`src/config.js`](src/config.js):
- `FACTIONS`: empleos, rangos y sueldos. `zone: 'police'` da acceso a la Zona Policial y `zone: 'emergency'` a la de Emergencias.
- `rules`: multa máxima (100.000 €), límite de busca y captura (25.000 €), horas entre nóminas (24) y dinero inicial.
- `PENAL_CODE`: el código penal rápido de multas y arrestos.

## Estructura

```
server.js            Servidor Express
src/config.js        Facciones, sueldos, reglas y código penal
src/db.js            Base de datos SQLite
src/auth.js          Login con Discord y sesiones
src/events.js        Notificaciones (la tablet consulta cada 3 s)
src/store.js         Guardado en Turso (registro de cambios), Postgres, Upstash Redis o Vercel Blob
src/api/             Rutas: ciudadano, avisos 112, policía y administración
public/              La tablet (HTML, CSS y JS sin compilar)
```
