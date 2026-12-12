// Avisos al móvil: activar o quitar en cada dispositivo y elegir qué avisos llegan.
import express from 'express';
import { db } from '../db.js';
import { requireAuth } from '../auth.js';
import { HttpError, bad, asyncRoute } from '../util.js';
import { accountIdOf } from '../characters.js';
import { CATEGORIES, DEFAULT_PREFS, MAX_SUBS, vapidKeys, validEndpoint, sendPush } from '../push.js';

export const push = express.Router();
push.use(requireAuth);

const prefsOf = (raw) => { try { return { ...DEFAULT_PREFS, ...JSON.parse(raw || '{}') }; } catch { return { ...DEFAULT_PREFS }; } };
const cleanPrefs = (p) => Object.fromEntries(Object.keys(CATEGORIES).map((k) => [k, p?.[k] !== false]));
const mine = (req, endpoint) => db.prepare('SELECT * FROM push_subs WHERE endpoint = ? AND account_id = ?').get(String(endpoint || ''), accountIdOf(req.user));
const device = (ua) => {
  const s = String(ua || '');
  const os = /iPhone|iPad/.test(s) ? 'iPhone/iPad' : /Android/.test(s) ? 'Android' : /Windows/.test(s) ? 'Windows' : /Mac OS/.test(s) ? 'Mac' : /Linux/.test(s) ? 'Linux' : 'Dispositivo';
  const br = /Edg\//.test(s) ? 'Edge' : /OPR\//.test(s) ? 'Opera' : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : 'navegador';
  return `${os} · ${br}`;
};

/** Clave pública, qué avisos puede activar esta persona y cómo está este dispositivo (?endpoint=...). */
push.get('/', (req, res) => {
  const p = req.perms;
  const sub = req.query.endpoint ? mine(req, req.query.endpoint) : null;
  const devices = db.prepare('SELECT device, created_at FROM push_subs WHERE account_id = ? ORDER BY created_at DESC').all(accountIdOf(req.user));
  res.json({
    publicKey: vapidKeys().publicKey,
    categories: Object.entries(CATEGORIES).filter(([, c]) => c.for(p)).map(([key, c]) => ({ key, name: c.name, desc: c.desc })),
    subscribed: !!sub,
    prefs: sub ? prefsOf(sub.prefs) : { ...DEFAULT_PREFS },
    devices: devices.map((d) => ({ device: d.device, since: d.created_at })),
  });
});

push.post('/subscribe', (req, res) => {
  const s = req.body?.subscription || {};
  const endpoint = String(s.endpoint || '');
  const p256dh = String(s.keys?.p256dh || ''), auth = String(s.keys?.auth || '');
  if (!validEndpoint(endpoint)) throw bad('Este navegador no da una dirección de avisos válida.');
  if (!/^[A-Za-z0-9_-]{40,200}$/.test(p256dh) || !/^[A-Za-z0-9_-]{8,64}$/.test(auth)) throw bad('Faltan las claves de la suscripción.');
  const acc = accountIdOf(req.user);
  const prefs = JSON.stringify(cleanPrefs(req.body?.prefs));
  db.prepare(`INSERT INTO push_subs (endpoint, account_id, p256dh, auth, prefs, device, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET account_id = excluded.account_id, p256dh = excluded.p256dh, auth = excluded.auth, prefs = excluded.prefs, device = excluded.device`)
    .run(endpoint, acc, p256dh, auth, prefs, device(req.get('user-agent')), Date.now());
  // Como mucho MAX_SUBS dispositivos por cuenta: se quitan los más antiguos.
  db.prepare(`DELETE FROM push_subs WHERE account_id = ? AND endpoint NOT IN
    (SELECT endpoint FROM push_subs WHERE account_id = ? ORDER BY created_at DESC LIMIT ?)`).run(acc, acc, MAX_SUBS);
  res.locals.saveNow = true;
  res.json({ ok: true, subscribed: true, prefs: JSON.parse(prefs) });
});

push.post('/prefs', (req, res) => {
  const sub = mine(req, req.body?.endpoint);
  if (!sub) throw new HttpError(404, 'Este dispositivo no tiene los avisos activados.');
  const prefs = JSON.stringify(cleanPrefs(req.body?.prefs));
  db.prepare('UPDATE push_subs SET prefs = ? WHERE endpoint = ?').run(prefs, sub.endpoint);
  res.locals.saveNow = true;
  res.json({ ok: true, prefs: JSON.parse(prefs) });
});

push.post('/unsubscribe', (req, res) => {
  db.prepare('DELETE FROM push_subs WHERE endpoint = ? AND account_id = ?').run(String(req.body?.endpoint || ''), accountIdOf(req.user));
  res.locals.saveNow = true;
  res.json({ ok: true, subscribed: false });
});

/** Aviso de prueba a este dispositivo. */
push.post('/test', asyncRoute(async (req, res) => {
  const sub = mine(req, req.body?.endpoint);
  if (!sub) throw new HttpError(404, 'Primero activa los avisos en este dispositivo.');
  const ok = await sendPush(sub, { title: '✅ Avisos al móvil activados', body: 'Así te llegarán los avisos de la tablet de Castelldefels RP, aunque la tengas cerrada.', url: '/#/avisos', tag: 'test' });
  if (!ok) throw new HttpError(502, 'No se ha podido mandar el aviso de prueba. Desactiva y vuelve a activar los avisos.');
  res.json({ ok: true });
}));
