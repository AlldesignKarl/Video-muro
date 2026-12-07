import express from 'express';
import { settings } from './config.js';
import { db, q, log } from './db.js';
import { randomHex, sha256, asyncRoute } from './util.js';
import { permsOf } from './perms.js';

const SESSION_DAYS = 30;
const DISCORD = 'https://discord.com/api/v10';
const secure = settings.baseUrl.startsWith('https://');
const redirectUri = `${settings.baseUrl}/auth/discord/callback`;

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

function createSession(res, userId) {
  const token = randomHex(32);
  const now = Date.now();
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(sha256(token), userId, now, now + SESSION_DAYS * 864e5);
  res.cookie('sid', token, cookieOpts(SESSION_DAYS * 864e5));
}

export function destroySessions(userId) {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

function upsertDiscordUser({ id, username, display_name, avatar }) {
  const now = Date.now();
  const existing = q.user(id);
  if (existing) {
    db.prepare('UPDATE users SET username = ?, display_name = ?, avatar = ?, last_login = ? WHERE id = ?')
      .run(username, display_name, avatar, now, id);
  } else {
    db.prepare('INSERT INTO users (id, username, display_name, avatar, created_at, last_login) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, username, display_name, avatar, now, now);
  }
  return q.user(id);
}

/** Middleware: carga req.user desde la cookie de sesión. */
export function loadUser(req, _res, next) {
  const token = parseCookies(req).sid;
  if (token) {
    const s = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(sha256(token));
    if (s && s.expires_at > Date.now()) {
      const user = q.user(s.user_id);
      if (user && !user.banned) {
        req.user = user;
        req.perms = permsOf(user);
      }
    }
  }
  next();
}

export const requireAuth = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Sesión caducada. Vuelve a iniciar sesión.' }));
export const requireRegistered = (req, res, next) => (req.user?.registered ? next() : res.status(403).json({ error: 'Primero tienes que sacarte el DNI.' }));
export const requirePolice = (req, res, next) => (req.perms?.police ? next() : res.status(403).json({ error: 'Acceso restringido a la Policía.' }));
export const requireEmergency = (req, res, next) => (req.perms?.emergency || req.perms?.police ? next() : res.status(403).json({ error: 'Acceso restringido a los servicios de emergencia.' }));
export const requireAdmin = (req, res, next) => (req.perms?.admin ? next() : res.status(403).json({ error: 'Solo administración.' }));
export const requireOwner = (req, res, next) => (req.perms?.owner ? next() : res.status(403).json({ error: 'Solo el propietario del servidor.' }));

export const authRouter = express.Router();

authRouter.get('/auth/discord', (req, res) => {
  if (!settings.discordClientId || !settings.discordClientSecret) return res.redirect('/?error=config');
  const state = randomHex(16);
  res.cookie('oauth_state', state, cookieOpts(10 * 60 * 1000));
  const params = new URLSearchParams({
    client_id: settings.discordClientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'identify',
    state,
    prompt: 'none',
  });
  res.redirect(`https://discord.com/oauth2/authorize?${params}`);
});

authRouter.get('/auth/discord/callback', asyncRoute(async (req, res) => {
  const { code, state, error } = req.query;
  const expected = parseCookies(req).oauth_state;
  res.clearCookie('oauth_state', { path: '/' });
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
  log(user, 'login', null, 'Inicio de sesión con Discord');
  res.redirect('/');
}));

authRouter.post('/auth/logout', (req, res) => {
  const token = parseCookies(req).sid;
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  res.clearCookie('sid', { path: '/' });
  res.json({ ok: true });
});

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
});
