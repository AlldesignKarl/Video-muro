import express from 'express';
import { settings } from './config.js';
import { db, q, log } from './db.js';
import { randomHex, sha256, asyncRoute, safeEqual } from './util.js';
import { permsOf } from './perms.js';
import { loginCharOf, accountIdOf, isLocked } from './characters.js';

const SESSION_DAYS = 30;
const DEVICE_DAYS = 365;
const BUTTON_URL_LINE = "$global:URL = 'https://castelldefels-rp.vercel.app/?full=1'";
const DISCORD = 'https://discord.com/api/v10';
const secure = settings.baseUrl.startsWith('https://');
const redirectUri = `${settings.baseUrl}/auth/discord/callback`;
const MAIN_HOST = (() => { try { return new URL(settings.baseUrl).host; } catch { return ''; } })();
// Direcciones de la tablet (todas llevan a la misma tablet).
const TABLET_HOSTS = ['valencia-rp.vercel.app', 'madrid-life-rp.vercel.app', 'castelldefels-rp.vercel.app'];

export function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* cookie rota */ }
  }
  return out;
}

const cookieOpts = (maxAgeMs) => ({ httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: maxAgeMs });

function createSession(res, accountId) {
  // Se entra con el último personaje (PJ) que usó la cuenta.
  const userId = loginCharOf(accountId);
  const token = randomHex(32);
  const now = Date.now();
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(sha256(token), userId, now, now + SESSION_DAYS * 864e5);
  res.cookie('sid', token, cookieOpts(SESSION_DAYS * 864e5));
}

/** Cierra la tablet a la cuenta entera (todos sus personajes). */
export function destroySessions(userId) {
  const u = q.user(userId);
  const acc = u ? accountIdOf(u) : userId;
  db.prepare('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE id = ? OR account_id = ?)').run(acc, acc);
}

/** Cambia el personaje con el que juega esta sesión (y lo recuerda para la próxima vez). */
export function switchSession(req, charId) {
  const token = parseCookies(req).sid;
  if (!token) return false;
  db.prepare('UPDATE sessions SET user_id = ? WHERE token_hash = ?').run(charId, sha256(token));
  const c = q.user(charId);
  db.prepare('UPDATE users SET active_char = ?, last_login = ? WHERE id = ?').run(charId, Date.now(), accountIdOf(c));
  if (c.account_id) db.prepare('UPDATE users SET last_login = ? WHERE id = ?').run(Date.now(), charId);
  return true;
}

/** ¿Puede jugar este personaje? (ni él ni su cuenta bloqueados, y no le han quitado ese PJ) */
const usable = (u) => {
  if (!u || u.banned) return false;
  if (!u.account_id) return true;
  const acc = q.user(u.account_id);
  return !!acc && !acc.banned && !isLocked(u);
};

/** Si no hay ningún propietario configurado, la primera cuenta que entra pasa a serlo. */
function maybeFirstOwner(userId) {
  if (settings.ownerIds.length) return;
  const owners = db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_owner = 1').get().n;
  if (owners) return;
  db.prepare('UPDATE users SET is_owner = 1, is_admin = 1, owner_by = NULL WHERE id = ?').run(userId);
  log(q.user(userId), 'propietario', q.user(userId), 'Primera cuenta de la tablet: propietario automático');
}

function upsertDiscordUser({ id, username, display_name, avatar }) {
  const now = Date.now();
  const existing = q.user(id);
  if (existing) {
    db.prepare('UPDATE users SET username = ?, display_name = ?, avatar = ?, last_login = ? WHERE id = ?')
      .run(username, display_name, avatar, now, id);
    // Los demás personajes de la cuenta llevan el mismo usuario y foto de Discord.
    db.prepare('UPDATE users SET username = ?, display_name = ?, avatar = ? WHERE account_id = ?').run(username, display_name, avatar, id);
  } else {
    db.prepare('INSERT INTO users (id, username, display_name, avatar, created_at, last_login) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, username, display_name, avatar, now, now);
    maybeFirstOwner(id);
  }
  return q.user(id);
}

/** Usuario de la cookie de sesión (o null), sin recargar nada. */
export function sessionUser(req) {
  const token = parseCookies(req).sid;
  if (!token) return null;
  const s = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(sha256(token));
  if (!s || s.expires_at <= Date.now()) return null;
  const user = q.user(s.user_id);
  return usable(user) ? user : null;
}

/** Middleware: carga req.user desde la cookie de sesión. */
export async function loadUser(req, res, next) {
  const token = parseCookies(req).sid;
  if (token) {
    const find = () => db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(sha256(token));
    let s = find();
    if (!s && res.locals.resync) {
      // Puede que la sesión la acabe de crear otra instancia del servidor.
      try { await res.locals.resync(); s = find(); } catch (err) { console.error('No se pudo recargar la base de datos:', err.message); }
    }
    if (s && s.expires_at > Date.now()) {
      let user = q.user(s.user_id);
      // Si le han quitado ese PJ, vuelve a su PJ 1 en vez de echarle.
      if (user?.account_id && !usable(user)) {
        const acc = q.user(user.account_id);
        if (usable(acc)) {
          db.prepare('UPDATE sessions SET user_id = ? WHERE token_hash = ?').run(acc.id, s.token_hash);
          user = acc;
        }
      }
      if (usable(user)) {
        req.user = user;
        req.perms = permsOf(user);
      }
    }
  }
  next();
}

export const requireAuth = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Sesión caducada. Vuelve a iniciar sesión.' }));
export const requireRegistered = (req, res, next) => (req.user?.registered ? next() : res.status(403).json({ error: 'Primero tienes que sacarte el DNI.' }));
/**
 * Comprueba un permiso. En Vercel hay varias copias del servidor y cada una refresca los datos
 * cada pocos minutos: si a alguien le acaban de dar el puesto en otra copia, antes de negarle
 * el acceso se recargan los datos y se vuelve a comprobar.
 */
export function needPerm(test, message) {
  return async (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Sesión caducada. Vuelve a iniciar sesión.' });
    if (test(req.perms, req)) return next();
    if (res.locals.recheck) {
      try {
        if (await res.locals.recheck()) {
          const user = q.user(req.user.id);
          if (!usable(user)) return res.status(401).json({ error: 'Sesión caducada. Vuelve a iniciar sesión.' });
          req.user = user;
          req.perms = permsOf(user);
          if (test(req.perms, req)) return next();
        }
      } catch (err) {
        console.error('No se pudo recargar la base de datos:', err.message);
      }
    }
    return res.status(403).json({ error: message });
  };
}

export const requirePolice = needPerm((p) => p.police, 'Acceso restringido a la Policía.');
export const requireEmergency = needPerm((p) => p.emergency, 'Acceso restringido a los servicios de emergencia.');
export const requireAdmin = needPerm((p) => p.admin, 'Solo administración.');
export const requireOwner = needPerm((p) => p.owner, 'Solo el propietario del servidor.');
export const requireJoint = needPerm((p) => p.joint, 'La radio conjunta es solo para los servicios (policía, bomberos, sanitarios y grúa).');
export const requireService = needPerm((p) => p.services.length > 0, 'Acceso restringido a los servicios.');

export const authRouter = express.Router();

authRouter.get('/auth/discord', (req, res) => {
  if (!settings.discordClientId || !settings.discordClientSecret) return res.redirect('/?error=config');
  // Discord solo vuelve a la dirección principal: el inicio de sesión empieza siempre allí, y al
  // acabar se vuelve a la dirección desde la que se entró (con la sesión ya iniciada también allí).
  const host = String(req.get('host') || '').toLowerCase();
  if (MAIN_HOST && host && host !== MAIN_HOST) {
    const from = TABLET_HOSTS.includes(host) ? `?from=${encodeURIComponent(host)}` : '';
    return res.redirect(`${settings.baseUrl}/auth/discord${from}`);
  }
  const from = String(req.query.from || '').toLowerCase();
  if (TABLET_HOSTS.includes(from) && from !== MAIN_HOST) res.cookie('oauth_from', from, cookieOpts(10 * 60 * 1000));
  else if (!req.query.again) res.clearCookie('oauth_from', { path: '/' });
  const state = randomHex(16);
  res.cookie('oauth_state', state, cookieOpts(10 * 60 * 1000));
  const params = new URLSearchParams({
    client_id: settings.discordClientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'identify',
    state,
    prompt: req.query.again ? 'consent' : 'none', // si ya se autorizó una vez, Discord no vuelve a preguntar
  });
  res.redirect(`https://discord.com/oauth2/authorize?${params}`);
});

authRouter.get('/auth/discord/callback', asyncRoute(async (req, res) => {
  const { code, state, error } = req.query;
  const expected = parseCookies(req).oauth_state;
  res.clearCookie('oauth_state', { path: '/' });
  // Si Discord no ha podido saltarse la pantalla de autorizar, se pide otra vez enseñándola.
  if (error && error !== 'access_denied' && !parseCookies(req).oauth_again) {
    res.cookie('oauth_again', '1', cookieOpts(60 * 1000));
    return res.redirect('/auth/discord?again=1');
  }
  if (error) return res.redirect('/?error=cancelled');
  if (!code || !state || state !== expected) return res.redirect('/?error=state');

  const tokenRes = await fetch(`${DISCORD}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: settings.discordClientId,
      client_secret: settings.discordClientSecret,
      grant_type: 'authorization_code',
      code: String(code),
      redirect_uri: redirectUri,
    }),
  });
  if (!tokenRes.ok) {
    console.error('Discord token error', tokenRes.status, await tokenRes.text().catch(() => ''));
    return res.redirect('/?error=discord');
  }
  const token = await tokenRes.json();
  const meRes = await fetch(`${DISCORD}/users/@me`, { headers: { Authorization: `Bearer ${token.access_token}` } });
  if (!meRes.ok) return res.redirect('/?error=discord');
  const me = await meRes.json();

  const user = upsertDiscordUser({
    id: String(me.id),
    username: me.username,
    display_name: me.global_name || me.username,
    avatar: me.avatar || null,
  });
  if (user.banned) return res.redirect('/?error=banned');
  createSession(res, user.id);
  claimPendingOwner(req, res, user);
  log(user, 'login', null, 'Inicio de sesión con Discord');
  const from = String(parseCookies(req).oauth_from || '').toLowerCase();
  res.clearCookie('oauth_from', { path: '/' });
  if (TABLET_HOSTS.includes(from) && from !== MAIN_HOST) {
    // Pase de un solo uso (2 minutos) para dejar la sesión iniciada en la otra dirección.
    const pass = randomHex(32);
    const now = Date.now();
    db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(sha256(pass), user.id, now, now + 2 * 60 * 1000);
    return res.redirect(`https://${from}/auth/pase?t=${pass}`);
  }
  res.redirect('/');
}));

/** Llegada desde la dirección principal después de entrar con Discord. */
authRouter.get('/auth/pase', asyncRoute(async (req, res) => {
  const t = String(req.query.t || '');
  if (!/^[0-9a-f]{64}$/.test(t)) return res.redirect('/?error=state');
  const find = () => db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(sha256(t));
  let s = find();
  if (!s && res.locals.resync) { try { await res.locals.resync(); s = find(); } catch { /* se queda sin */ } }
  if (!s || s.expires_at <= Date.now()) return res.redirect('/?error=state');
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(t));
  const u = q.user(s.user_id);
  if (!usable(u)) return res.redirect('/?error=banned');
  createSession(res, u.id);
  res.redirect('/');
}));

authRouter.post('/auth/logout', (req, res) => {
  const token = parseCookies(req).sid;
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  res.clearCookie('sid', { path: '/' });
  res.json({ ok: true });
});

// Botón de Windows personal: lleva una llave de acceso de la cuenta para que la tablet se abra
// ya con la sesión iniciada, en cualquier navegador. La llave se guarda como una sesión larga, así que
// se anula igual que las demás (al echar o bloquear a alguien).
authRouter.get('/auth/boton', asyncRoute(async (req, res) => {
  if (!req.user) return res.redirect('/?error=state');
  const origin = `${process.env.VERCEL ? 'https' : req.protocol}://${req.get('host')}`;
  const r = await fetch(`${origin}/descargas/CastelldefelsRP-Boton.cmd`);
  if (!r.ok) return res.status(502).send('No se pudo preparar el botón. Prueba otra vez.');
  const text = await r.text();
  if (!text.includes(BUTTON_URL_LINE)) return res.status(500).send('No se pudo preparar el botón.');
  const token = randomHex(32);
  const now = Date.now();
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(sha256(token), accountIdOf(req.user), now, now + DEVICE_DAYS * 864e5);
  log(req.user, 'boton_windows', null, 'Descarga del botón de Windows con acceso directo');
  res.set({
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': 'attachment; filename="CastelldefelsRP-Boton.cmd"',
    'Cache-Control': 'no-store',
  });
  res.send(text.replace(BUTTON_URL_LINE, `$global:URL = '${origin}/auth/device?t=${token}'`));
}));

/** Entrada desde el botón de Windows: abre la tablet con la cuenta del botón, sin pedir Discord. */
authRouter.get('/auth/device', asyncRoute(async (req, res) => {
  const t = String(req.query.t || '');
  if (!/^[0-9a-f]{64}$/.test(t)) return res.redirect('/?full=1&error=device');
  const find = () => db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(sha256(t));
  let s = find();
  if (!s && res.locals.resync) { try { await res.locals.resync(); s = find(); } catch { /* se queda sin */ } }
  if (!s || s.expires_at <= Date.now()) return res.redirect('/?full=1&error=device');
  const u = q.user(s.user_id);
  if (!usable(u)) return res.redirect('/?full=1&error=banned');
  if (!req.user) createSession(res, accountIdOf(u));
  res.redirect('/?full=1');
}));

// Acceso provisional sin Discord: solo con un nombre. Cada acceso crea una cuenta nueva
// (no se puede entrar en la cuenta de otro). Se desactiva solo al configurar Discord.
authRouter.post('/auth/guest', (req, res) => {
  if (!settings.guestLogin) return res.status(404).json({ error: 'No disponible' });
  const name = String(req.body?.name || '').trim().replace(/[^\p{L}\p{N}_ .-]/gu, '').slice(0, 24);
  if (name.length < 2) return res.status(400).json({ error: 'Escribe un nombre de al menos 2 letras.' });
  const id = `g_${randomHex(8)}`;
  const now = Date.now();
  db.prepare('INSERT INTO users (id, username, display_name, avatar, created_at, last_login, guest) VALUES (?, ?, ?, NULL, ?, ?, 1)')
    .run(id, name.toLowerCase().replace(/\s+/g, '_'), name, now, now);
  maybeFirstOwner(id);
  const user = q.user(id);
  createSession(res, id);
  claimPendingOwner(req, res, user);
  log(user, 'login', null, 'Acceso provisional sin Discord');
  res.json({ ok: true });
});

// Convertirse en propietario con la clave secreta (OWNER_KEY): /auth/owner?key=...
authRouter.get('/auth/owner', (req, res) => {
  if (!settings.ownerKey || !safeEqual(String(req.query.key || ''), settings.ownerKey)) return res.redirect('/?error=owner');
  if (!req.user) {
    res.cookie('owner_key', String(req.query.key), cookieOpts(30 * 60 * 1000));
    return res.redirect('/?error=owner_login');
  }
  db.prepare('UPDATE users SET is_owner = 1, is_admin = 1, owner_by = NULL WHERE id = ?').run(accountIdOf(req.user));
  log(req.user, 'propietario', req.user, 'Acceso de propietario con la clave secreta');
  res.clearCookie('owner_key', { path: '/' });
  res.redirect('/#/admin');
});

/** Si entró con el enlace de propietario antes de iniciar sesión, se aplica ahora. */
export function claimPendingOwner(req, res, user) {
  const key = parseCookies(req).owner_key;
  if (!key || !settings.ownerKey || !safeEqual(key, settings.ownerKey)) return;
  db.prepare('UPDATE users SET is_owner = 1, is_admin = 1, owner_by = NULL WHERE id = ?').run(accountIdOf(user));
  log(user, 'propietario', user, 'Acceso de propietario con la clave secreta');
  res.clearCookie('owner_key', { path: '/' });
}

// Login de pruebas sin Discord (solo si DEV_LOGIN=true y no es producción).
authRouter.get('/auth/dev', (req, res) => {
  if (!settings.devLogin) return res.status(404).send('No disponible');
  const name = String(req.query.name || 'tester').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20) || 'tester';
  const user = upsertDiscordUser({ id: String(req.query.id || `dev_${name}`), username: name, display_name: name, avatar: null });
  if (user.banned) return res.redirect('/?error=banned');
  createSession(res, user.id);
  res.redirect('/');
});

export const authInfo = () => ({
  discordConfigured: !!(settings.discordClientId && settings.discordClientSecret),
  devLogin: settings.devLogin,
  guestLogin: settings.guestLogin,
});
