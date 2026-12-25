import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { settings, SERVER_NAME } from './src/config.js';
import './src/db.js';
import { persistence } from './src/store.js';
import { authRouter, loadUser } from './src/auth.js';
import { api } from './src/api/index.js';
import { botApi } from './src/api/bot.js';
import { robloxAvatar } from './src/roblox.js';
import { logo } from './src/logos.js';
import { longPoll } from './src/events.js';
import { LOCK } from './src/lock.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const app = express();

app.set('trust proxy', 1);

// Dirección antigua de la tablet: las páginas pasan a la dirección nueva (CRP_BASE_URL). La API se
// queda contestando en las dos, para que el bot de Discord y lo que ya esté conectado siga igual.
const OLD_HOSTS = ['castelldefels-rp.vercel.app'];
const MAIN_HOST = (() => { try { return new URL(settings.baseUrl).host; } catch { return ''; } })();
app.use((req, res, next) => {
  const host = String(req.headers.host || '').toLowerCase();
  if (MAIN_HOST && host !== MAIN_HOST && OLD_HOSTS.includes(host) && ['GET', 'HEAD'].includes(req.method) && !req.path.startsWith('/api/')) {
    return res.redirect(302, `${settings.baseUrl}${req.originalUrl}`);
  }
  next();
});
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'X-Frame-Options': 'SAMEORIGIN',
    'Content-Security-Policy': [
      "default-src 'self'",
      "img-src 'self' data: https://cdn.discordapp.com",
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

// Tablet bloqueada (src/lock.js): nada de la API responde, así que no se puede usar ni saltar el
// aviso desde el navegador. Los datos quedan intactos.
app.use(['/api', '/auth'], (_req, res, next) => {
  if (!LOCK.on) return next();
  res.set('Cache-Control', 'no-store');
  res.status(423).json({ locked: true, title: LOCK.title, message: LOCK.message, error: LOCK.message });
});
app.use(express.json({ limit: '32kb' }));
app.get('/avatar/roblox/:id', robloxAvatar);
app.get('/img/logo/:name', logo);
// Imágenes oficiales del mapa de ER:LC servidas desde aquí (ER:LC no deja cargarlas desde otra web).
// En Vercel lo hace una reescritura de vercel.json; esto es para el resto (y las pruebas).
app.get('/erlc-maps/:file', async (req, res) => {
  const { MAP_FILE, mapsBase } = await import('./src/erlc.js');
  if (!MAP_FILE.test(req.params.file)) return res.status(404).end();
  try {
    const r = await fetch(`${mapsBase()}/${req.params.file}`, { signal: AbortSignal.timeout(30000) });
    if (!r.ok) return res.status(r.status === 404 ? 404 : 502).end();
    res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=604800, s-maxage=604800' });
    const { Readable } = await import('node:stream');
    Readable.fromWeb(r.body).pipe(res);
  } catch { res.status(502).end(); }
});
// Los avisos van aparte: la petición espera a que llegue algo sin bloquear al resto.
app.get('/api/events', longPoll);
// El mapa en directo se pide cada segundo y medio: se trae de ER:LC antes de entrar en la cola de la base
// de datos, para no tenerla parada mientras ER:LC contesta (luego la ruta lo coge de la caché).
app.get('/api/erlc/map', async (req, _res, next) => {
  if (req.headers.cookie) {
    const { erlcConfigured, liveMap } = await import('./src/erlc.js');
    if (erlcConfigured()) await liveMap().catch(() => {});
  }
  next();
});
app.use(['/api', '/auth'], persistence, loadUser);
// Resultado de un comando mandado por Upstash QStash (IP fija). Sin sesión: lo firma el token.
app.post('/api/erlc/relay-cb', express.text({ type: () => true, limit: '64kb' }), async (req, res) => {
  const { relayCallbackOk, relayResult } = await import('./src/erlc.js');
  if (!relayCallbackOk(req.query.t)) return res.status(403).json({ error: 'Firma no válida' });
  const body = typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body); } catch { return {}; } })() : (req.body || {});
  const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  relayResult(body, process.env.VERCEL ? ip : null);
  res.locals.saveNow = true;
  res.json({ ok: true });
});
// API del bot de Discord del creador: entra con su clave (no con sesión).
app.use('/api/bot/v1', botApi);
app.use(authRouter);
app.use('/api', api);
// En Vercel la carpeta public/ la sirve directamente su CDN.
app.use(express.static(path.join(root, 'public'), {
  index: 'index.html',
  setHeaders: (res, file) => { if (file.includes(`${path.sep}descargas${path.sep}`)) res.set({ 'Content-Disposition': 'attachment', 'Content-Type': 'application/octet-stream' }); },
}));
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
