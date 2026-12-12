import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { settings, SERVER_NAME } from './src/config.js';
import './src/db.js';
import { persistence } from './src/store.js';
import { authRouter, loadUser } from './src/auth.js';
import { api } from './src/api/index.js';
import { robloxAvatar } from './src/roblox.js';
import { logo } from './src/logos.js';
import { longPoll } from './src/events.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.set('trust proxy', 1);
app.disable('x-powered-by');

// Las imágenes del mapa oficial de ER:LC se cargan directamente desde su web.
const MAPS_ORIGIN = (() => { try { return new URL(process.env.ERLC_MAPS_BASE || 'https://api.erlc.gg/maps').origin; } catch { return 'https://api.erlc.gg'; } })();
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'X-Frame-Options': 'SAMEORIGIN',
    'Content-Security-Policy': [
      "default-src 'self'",
      `img-src 'self' data: https://cdn.discordapp.com ${MAPS_ORIGIN}`,
      "style-src 'self' 'unsafe-inline'",
      "script-src 'self'",
      "connect-src 'self'",
      "frame-ancestors 'self'",
      "base-uri 'none'",
      "form-action 'self'",
    ].join('; '),
  });
  next();
});

// Las peticiones que cambian datos solo se aceptan desde la propia web.
app.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  const origin = req.headers.origin;
  if (origin && origin !== `${req.protocol}://${req.get('host')}` && origin !== settings.baseUrl) {
    return res.status(403).json({ error: 'Origen no permitido' });
  }
  next();
});

app.use(express.json({ limit: '32kb' }));
app.get('/avatar/roblox/:id', robloxAvatar);
app.get('/img/logo/:name', logo);
// Los avisos van aparte: la petición espera a que llegue algo sin bloquear al resto.
app.get('/api/events', longPoll);
app.use(['/api', '/auth'], persistence, loadUser);
app.use(authRouter);
// TEMPORAL: diagnóstico del mapa de ER:LC (sin datos personales).
app.get('/api/erlc-map-diag', async (_req, res) => { try { const { mapDiag } = await import('./src/erlc.js'); res.set('Cache-Control', 'no-store').json(await mapDiag()); } catch (e) { res.status(500).json({ error: String(e.message || e) }); } });
app.use('/api', api);
// En Vercel la carpeta public/ la sirve directamente su CDN.
app.use(express.static(path.join(root, 'public'), { index: 'index.html' }));
app.get('*', (_req, res) => res.sendFile(path.join(root, 'public', 'index.html')));

export default app;

if (!process.env.VERCEL) {
  app.listen(settings.port, () => {
    console.log(`📱 Tablet de ${SERVER_NAME} en ${settings.baseUrl} (puerto ${settings.port}, datos: ${settings.storage})`);
    if (!settings.discordClientId) console.warn('⚠️  Falta DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET: el login con Discord no funcionará.');
    if (!settings.ownerIds.length) console.warn('👑 Sin OWNER_DISCORD_IDS: la primera cuenta que entre será la del propietario.');
    if (settings.guestLogin) console.warn('👤 Acceso provisional sin Discord activado.');
    if (settings.devLogin) console.warn('🧪 DEV_LOGIN activado: se puede entrar sin Discord. Desactívalo en el servidor real.');
  });
}
