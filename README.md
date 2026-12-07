# Tablet · Castelldefels RP

Tablet web para el servidor privado de rol **Castelldefels RP** (Emergency Response: Liberty County).
Se entra con Discord y cada jugador tiene su DNI con su foto de perfil de Discord.

## Qué incluye

**Ciudadanos** (menú de 3 rayas)
- **DNI** con el diseño del DNI español actual (anverso y reverso, zona MRZ, chip, CAN), con la foto de Discord. Se gira al pulsarlo.
- **Banco**: saldo, IBAN, movimientos, **nómina cada 24 h** según empleo y rango (desempleado: 500 €) y Bizum entre ciudadanos por DNI.
- **Empleo**: puesto, rango, escalafón y sueldos. Solo lo cambia la administración.
- **Multas y antecedentes**: ver y pagar multas, arrestos e incautaciones.
- **Emergencias 112**: avisos a Policía, Bomberos o Sanitarios con ubicación y descripción.

**Zona Policial** (bloqueada salvo para agentes)
- Avisos del 112 en tiempo real (atender, asignarse, cerrar).
- Buscar a cualquier persona registrada (nombre, DNI, Roblox o Discord) y ver su ficha con su DNI.
- Poner **multas** (máximo 25.000 € cada una), **arrestos** (meses, motivo y descripción) e **incautaciones**. Queda guardado qué agente lo hizo. Hay un código penal rápido que rellena el motivo, el importe y los meses.
- **Busca y captura**: automática con **más de 25.000 €** en multas sin pagar, o por orden manual de un agente. Se avisa a todos los policías.
- **Vehículos buscados** (matrícula, o tipo de coche y color): todos los agentes reciben una notificación.

**Zona de Emergencias** (Bomberos y Sanitarios): avisos del 112 de su servicio en tiempo real.

**Panel de Administración** (solo lo ve el propietario y quien él invite)
- Todos los jugadores, quién está en línea, saldo y empleo.
- Meter a jugadores en Policía Nacional, Guardia Civil, Mossos, Policía Local, Bomberos, Sanitarios y otros empleos, con su rango.
- Dar o quitar dinero, echar de la tablet, bloquear el acceso y anular el DNI.
- Invitar a otras personas al panel (solo el propietario).
- Registro de toda la actividad.

Las notificaciones llegan al momento, con sonido, y también al navegador si la tablet está en segundo plano.

## Puesta en marcha

Necesitas **Node.js 22.13 o superior** (o Docker) y un servidor encendido 24/7 con HTTPS.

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

### Probar en local sin Discord

Pon `DEV_LOGIN=true` en `.env` y aparecerá un acceso de pruebas en la pantalla de inicio. **No lo actives nunca en el servidor real.**

## Personalizar

Todo está en [`src/config.js`](src/config.js):
- `FACTIONS`: empleos, rangos y sueldos. `zone: 'police'` da acceso a la Zona Policial y `zone: 'emergency'` a la de Emergencias.
- `rules`: multa máxima (25.000 €), límite de busca y captura (25.000 €), horas entre nóminas (24) y dinero inicial.
- `PENAL_CODE`: el código penal rápido de multas y arrestos.

## Estructura

```
server.js            Servidor Express
src/config.js        Facciones, sueldos, reglas y código penal
src/db.js            Base de datos SQLite
src/auth.js          Login con Discord y sesiones
src/events.js        Notificaciones en tiempo real
src/api/             Rutas: ciudadano, avisos 112, policía y administración
public/              La tablet (HTML, CSS y JS sin compilar)
```
