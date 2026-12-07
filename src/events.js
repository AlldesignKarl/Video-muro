// Notificaciones en tiempo real. Los avisos se guardan en la tabla `events` y la tablet
// los recoge cada pocos segundos (funciona igual con una o con varias instancias del servidor).
import { db } from './db.js';
import { permsOf } from './perms.js';

const KEEP_MS = 15 * 60 * 1000;
const ONLINE_MS = 45 * 1000;
const seen = new Map(); // userId -> última vez que pidió avisos (en esta instancia)

/** Usuarios que han tenido la tablet abierta hace poco. */
export function onlineIds() {
  const now = Date.now();
  const out = new Set();
  for (const [id, t] of seen) {
    if (now - t < ONLINE_MS) out.add(id);
    else seen.delete(id);
  }
  return out;
}

function push(type, data, audience) {
  const now = Date.now();
  db.prepare('INSERT INTO events (type, audience, data, created_at) VALUES (?, ?, ?, ?)')
    .run(type, audience, JSON.stringify(data ?? {}), now);
  db.prepare('DELETE FROM events WHERE created_at < ?').run(now - KEEP_MS);
}

/** Envía a un usuario concreto. */
export const sendTo = (userId, type, data) => push(type, data, `user:${userId}`);
/** Envía a todos los agentes de policía (y administración). */
export const toPolice = (type, data) => push(type, data, 'police');
/** Envía a quien atiende un servicio del 112 (policia, bomberos, sanitarios). */
export const toService = (service, type, data) => push(type, data, `service:${service}`);
/** Envía a quien tiene acceso a una zona (police, emergency o tow). */
export const toZone = (zone, type, data) => push(type, data, `zone:${zone}`);
/** Envía a la radio conjunta (todos los servicios). */
export const toJoint = (type, data) => push(type, data, 'joint');
/** Al expulsar a alguien: su tablet lo detecta en la siguiente consulta (sesión cerrada). */
export function disconnect(userId) {
  seen.delete(userId);
}

function canSee(audience, user, perms) {
  if (audience === 'all') return true;
  if (audience === 'police') return perms.police;
  if (audience === 'joint') return perms.joint;
  if (audience.startsWith('user:')) return audience.slice(5) === user.id;
  if (audience.startsWith('service:')) return perms.services.includes(audience.slice(8));
  if (audience.startsWith('zone:')) return !!perms[audience.slice(5)];
  return false;
}

/** GET /api/events?after=ID -> avisos nuevos para este usuario. */
export function poll(req, res) {
  seen.set(req.user.id, Date.now());
  const last = db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM events').get().m;
  const after = Number(req.query.after);
  if (!Number.isInteger(after) || after < 0 || after > last) return res.json({ last, events: [] });
  const perms = permsOf(req.user);
  const rows = db.prepare('SELECT id, type, audience, data FROM events WHERE id > ? ORDER BY id LIMIT 200').all(after);
  const events = [];
  for (const r of rows) {
    if (!canSee(r.audience, req.user, perms)) continue;
    let data = {};
    try { data = JSON.parse(r.data); } catch { /* vacío */ }
    events.push({ id: r.id, type: r.type, data });
  }
  res.json({ last: rows.length ? rows[rows.length - 1].id : last, events });
}
