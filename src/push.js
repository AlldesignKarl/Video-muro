// Avisos al móvil (notificaciones push del navegador, gratis con Web Push y claves VAPID).
//
// Cada móvil u ordenador que los activa guarda aquí su «suscripción» (una dirección del servicio de
// notificaciones de Google, Apple, Mozilla o Microsoft). Cuando pasa algo (112, botón de pánico,
// te asignan una llamada, mensaje privado...) se le manda el aviso aunque la tablet esté cerrada.
// Las claves VAPID se crean solas la primera vez y se guardan en la base de datos.
import webpush from 'web-push';
import { waitUntil } from '@vercel/functions';
import { db, q } from './db.js';
import { settings } from './config.js';
import { permsOf } from './perms.js';
import { canSee } from './events.js';
import { loginCharOf } from './characters.js';

const KEYS = 'push_vapid';
export const MAX_SUBS = 10; // por cuenta

/** Tipos de aviso que se pueden activar (cada uno solo se ofrece a quien le puede llegar). */
export const CATEGORIES = {
  s112: { name: 'Llamadas al 112', desc: 'Cuando alguien pide ayuda a tu servicio.', for: (p) => p.services.length > 0 },
  panic: { name: 'Botón de pánico', desc: 'Cuando un compañero pulsa el botón de pánico.', for: (p) => p.police || p.emergency || p.hospital || p.admin },
  assigned: { name: 'Te asignan una llamada', desc: 'Cuando te mandan a una llamada del 112 desde el mapa.', for: (p) => p.police || p.emergency || p.tow || p.hospital || p.admin },
  work: { name: 'Avisos del trabajo', desc: 'Citas nuevas del hospital y denuncias nuevas (policía).', for: (p) => p.police || p.hospital },
  staff: { name: 'Staff', desc: 'Tickets, suplantaciones y solicitudes de licencias.', for: (p) => p.admin },
  msgs: { name: 'Mensajes privados', desc: 'Cuando alguien te escribe.', for: () => true },
  personal: { name: 'Avisos para ti', desc: 'Respuestas del staff, sanciones, tus denuncias y el hospital.', for: () => true },
};
export const DEFAULT_PREFS = Object.fromEntries(Object.keys(CATEGORIES).map((k) => [k, true]));

const cut = (s, n = 140) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const SERVICE_NAME = { policia: 'Policía', bomberos: 'Bomberos', sanitarios: 'Sanitarios', grua: 'Grúa' };

/** Qué avisos de la tablet van también al móvil, y cómo se ven. */
const TYPES = {
  'alert:new': { cat: 's112', urgent: true, build: (a) => ({
    title: `🚨 Aviso 112 · ${SERVICE_NAME[a.service] || a.service}`, body: cut(`${a.location || 'Sin ubicación'} — ${a.message}`),
    url: a.service === 'policia' ? 'policia/avisos' : a.service === 'grua' ? 'taller' : 'emergencias', tag: `alert-${a.id}` }) },
  'panic:new': { cat: 'panic', urgent: true, skip: (d, u) => d.userId === u.id, build: (d) => ({
    title: '🆘 ¡BOTÓN DE PÁNICO!', body: cut(`${d.label} necesita ayuda urgente${d.street ? ` · ${d.street}${d.postal ? ` (CP ${d.postal})` : ''}` : ''}`),
    url: `erlc/mapa?panic=${d.id}`, tag: `panic-${d.id}` }) },
  'erlc:assigned': { cat: 'assigned', urgent: true, build: (d) => ({
    title: `📍 Te asignan la llamada 112 · ${d.number}`, body: cut(`${d.description || 'Sin descripción'}${d.where ? ` · ${d.where}` : ''} (${d.by})`),
    url: `erlc/mapa?call=${d.number}`, tag: `call-${d.number}` }) },
  'hospital:new': { cat: 'work', build: (d) => ({ title: 'Hospital · Nueva cita', body: cut(`${d.patient} pide cita de ${d.specialty}`), url: 'hv' }) },
  'complaint:new': { cat: 'work', build: (d) => ({ title: `Nueva denuncia · ${d.number}`, body: cut(`${d.by} denuncia a ${d.against} (${d.category})`), url: 'policia/denuncias' }) },
  'ticket:new': { cat: 'staff', build: (d) => ({ title: `Ticket de soporte #${d.id}`, body: cut(`${d.who} · ${d.category}: ${d.subject}`), url: `admin/tickets/${d.id}` }) },
  'radio:msg': { cat: 'panic', urgent: true, skip: (d, u) => !d.message?.urgent || d.message.author?.id === u.id, build: (d) => ({ title: `📻 Radio · ${d.message.code?.key || ''} ${d.message.code?.label || ''}`.trim(), body: cut(`${d.message.author?.name || ''}${d.message.location ? ` · ${d.message.location}` : ''}${d.message.body ? ` — ${d.message.body}` : ''}`), url: 'conjunta?tab=chat', tag: 'radio' }) },
  'erlc:modcall': { cat: 'staff', build: (d) => ({ title: 'Llamada al staff en ER:LC', body: cut(`@${d.caller} pide un moderador en el juego.`), url: 'admin/erlc' }) },
  'erlc:impostor': { cat: 'staff', build: (d) => ({ title: 'Posible suplantación en ER:LC', body: cut(`@${d.name} está en ${d.team}. ${d.reason}`), url: 'admin/vigilancia' }) },
  'weapons:request': { cat: 'staff', build: (d) => ({ title: 'Licencias de armas · Nueva solicitud', body: cut(`${d.who} pide la licencia de la ${d.weapon}`), url: `admin/licencias/${d.id}` }) },
  'msg:new': { cat: 'msgs', build: (d) => ({ title: `💬 ${d.from?.name || 'Mensaje nuevo'}`, body: cut(d.body), url: `mensajes/${d.from?.id || ''}`, tag: `msg-${d.from?.id || ''}` }) },
  'ticket:reply': { cat: 'personal', build: (d) => ({ title: `Soporte · ${d.subject}`, body: cut(d.closed ? `${d.by} ha cerrado tu ticket.` : `${d.by}: ${d.text}`), url: `soporte/${d.id}` }) },
  'sanction:new': { cat: 'personal', build: (d) => ({ title: d.revoked ? 'Sanción retirada' : `Has recibido un ${String(d.typeName || 'aviso').toLowerCase()} del staff`, body: cut(`«${d.reason}» · ${d.by}`), url: 'soporte' }) },
  'complaint:you': { cat: 'personal', build: (d) => ({ title: 'Tu denuncia', body: cut(d.message), url: 'denuncias' }) },
  'hospital:you': { cat: 'personal', build: (d) => ({ title: 'Hospital de Viladecans', body: cut(d.message), url: 'hospital' }) },
};

/* ---------- Claves VAPID ---------- */
// Se leen cada vez de la base de datos (si otra copia del servidor guardó otras antes, mandan esas).
export function vapidKeys() {
  const read = () => { try { return JSON.parse(db.prepare('SELECT value FROM app_settings WHERE key = ?').get(KEYS)?.value || 'null'); } catch { return null; } };
  const have = read();
  if (have?.publicKey && have?.privateKey) return have;
  const k = webpush.generateVAPIDKeys();
  db.prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).run(KEYS, JSON.stringify(k), Date.now());
  return k;
}

const subject = () => (/^https:\/\//.test(settings.baseUrl) ? settings.baseUrl : 'https://castelldefels-rp.vercel.app');

/* ---------- Direcciones permitidas (solo los servicios de notificaciones de verdad) ---------- */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];
export function validEndpoint(endpoint) {
  try {
    const u = new URL(endpoint);
    if (process.env.PUSH_TEST_ENDPOINTS === '1' && u.hostname === 'localhost') return true;
    return u.protocol === 'https:' && PUSH_HOSTS.some((re) => re.test(u.hostname)) && endpoint.length < 1000;
  } catch { return false; }
}

/* ---------- Envío ---------- */
const dead = new Set(); // suscripciones que el servicio dice que ya no existen (se borran en la siguiente petición)

function cleanup() {
  if (!dead.size) return;
  const del = db.prepare('DELETE FROM push_subs WHERE endpoint = ?');
  for (const e of dead) del.run(e);
  dead.clear();
}

/** Manda un aviso a una suscripción. Devuelve true si ha ido bien. */
export async function sendPush(sub, payload, { urgent = false } = {}) {
  const k = vapidKeys();
  try {
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(payload),
      { vapidDetails: { subject: subject(), publicKey: k.publicKey, privateKey: k.privateKey }, TTL: urgent ? 600 : 3600, urgency: urgent ? 'high' : 'normal', timeout: 8000 },
    );
    return true;
  } catch (err) {
    if (err?.statusCode === 404 || err?.statusCode === 410) dead.add(sub.endpoint);
    else console.warn('Aviso al móvil no enviado:', err?.statusCode || '', err?.body || err?.message || err);
    return false;
  }
}

/** ¿A esta suscripción le toca este aviso? Devuelve el personaje que lo recibe o null. */
function receiver(sub, audience) {
  const acc = q.user(sub.account_id);
  if (!acc || acc.banned) return null;
  // Avisos para un personaje concreto: le llegan a su cuenta aunque esté jugando con otro.
  if (audience.startsWith('user:')) {
    const target = q.user(audience.slice(5));
    return target && (target.id === acc.id || target.account_id === acc.id) ? target : null;
  }
  const u = q.user(loginCharOf(acc.id));
  if (!u || !u.registered) return null;
  return canSee(audience, u, permsOf(u)) ? u : null;
}

/**
 * Lo llama events.push justo después de guardar un aviso (dentro de la petición): mira a quién le toca
 * y lo manda en segundo plano (Vercel mantiene viva la función hasta que termina).
 */
export function queuePush(type, data, audience) {
  const t = TYPES[type];
  if (!t) return;
  try {
    cleanup();
    const subs = db.prepare('SELECT * FROM push_subs').all();
    if (!subs.length) return;
    const jobs = [];
    for (const sub of subs) {
      let prefs = DEFAULT_PREFS;
      try { prefs = { ...DEFAULT_PREFS, ...JSON.parse(sub.prefs || '{}') }; } catch { /* por defecto */ }
      if (!prefs[t.cat]) continue;
      const u = receiver(sub, audience);
      if (!u || t.skip?.(data, u)) continue;
      const p = t.build(data);
      jobs.push([sub, { ...p, url: `/#/${p.url}`, urgent: !!t.urgent }]);
    }
    if (!jobs.length) return;
    const all = Promise.allSettled(jobs.map(([sub, payload]) => sendPush(sub, payload, { urgent: t.urgent })));
    try { waitUntil(all); } catch { /* fuera de Vercel no hace falta */ }
  } catch (err) {
    console.error('Error preparando avisos al móvil:', err);
  }
}
