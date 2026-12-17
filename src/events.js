// Notificaciones en tiempo real. Los avisos se guardan en la tabla `events` y la tablet
// los recoge cada pocos segundos (funciona igual con una o con varias instancias del servidor).
import { db } from './db.js';
import { permsOf } from './perms.js';
import { readOnly } from './store.js';
import { sessionUser } from './auth.js';
import { queuePush } from './push.js';

const KEEP_MS = 15 * 60 * 1000;
// Igual que COMMAND_RANK de los canales de cuerpo: desde el 4.º rango se es mando.
const SECTION_COMMAND_RANK = 3;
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
  // Y al móvil, a quien tenga activados los avisos (aunque tenga la tablet cerrada).
  queuePush(type, data, audience);
}

/** Envía a un usuario concreto. */
export const sendTo = (userId, type, data) => push(type, data, `user:${userId}`);
/** Envía solo al creador de la tablet (con cualquiera de sus personajes). */
export const toCreator = (type, data) => push(type, data, 'creator');
/** Envía a todos los agentes de policía (y administración). */
export const toPolice = (type, data) => push(type, data, 'police');
/** Envía a quien atiende un servicio del 112 (policia, bomberos, sanitarios). */
export const toService = (service, type, data) => push(type, data, `service:${service}`);
/** Envía a quien tiene acceso a una zona (police, emergency o tow). */
export const toZone = (zone, type, data) => push(type, data, `zone:${zone}`);
/** Envía al canal de un cuerpo policial (solo sus agentes). */
export const toCorps = (corps, type, data) => push(type, data, `corps:${corps}`);
/** Envía a una sección de un cuerpo (sus miembros y los mandos del cuerpo). */
export const toSection = (corps, section, type, data) => push(type, data, `section:${corps}:${section}`);
/** Envía a la radio conjunta (todos los servicios). */
export const toJoint = (type, data) => push(type, data, 'joint');
/** A la administración (staff/moderadores y propietarios). */
export const toStaff = (type, data) => push(type, data, 'staff');
/** Botón de pánico: policía, bomberos/sanitarios, hospital y administración. */
export const toPanic = (type, data) => push(type, data, 'panic');
/** Al expulsar a alguien: su tablet lo detecta en la siguiente consulta (sesión cerrada). */
export function disconnect(userId) {
  seen.delete(userId);
}

export function canSee(audience, user, perms) {
  if (audience === 'all') return true;
  if (audience === 'police') return perms.police;
  if (audience === 'joint') return perms.joint;
  if (audience === 'staff') return perms.admin;
  if (audience === 'creator') return perms.creator;
  if (audience === 'panic') return perms.police || perms.emergency || perms.hospital || perms.admin;
  if (audience.startsWith('user:')) return audience.slice(5) === user.id;
  if (audience.startsWith('service:')) return perms.services.includes(audience.slice(8));
  if (audience.startsWith('zone:')) return !!perms[audience.slice(5)];
  if (audience.startsWith('corps:')) return perms.police && user.faction === audience.slice(6);
  if (audience.startsWith('section:')) {
    const [, corps, section] = audience.split(':');
    if (!perms.police || user.faction !== corps) return false;
    if (perms.owner || perms.admin || (user.rank || 0) >= SECTION_COMMAND_RANK) return true;
    return !!db.prepare('SELECT 1 FROM section_members WHERE corps = ? AND section = ? AND user_id = ?').get(corps, section, user.id);
  }
  return false;
}

function collect(user, afterRaw) {
  seen.set(user.id, Date.now());
  const last = db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM events').get().m;
  const after = Number(afterRaw);
  if (!Number.isInteger(after) || after < 0 || after > last) return { last, events: [], reset: true };
  const perms = permsOf(user);
  const rows = db.prepare('SELECT id, type, audience, data FROM events WHERE id > ? ORDER BY id LIMIT 200').all(after);
  const events = [];
  for (const r of rows) {
    if (!canSee(r.audience, user, perms)) continue;
    // Sin DNI no le llega nada de la ciudad, solo los avisos que son para él (p. ej. «te han anulado el DNI»).
    if (!user.registered && r.audience !== `user:${user.id}`) continue;
    let data = {};
    try { data = JSON.parse(r.data); } catch { /* vacío */ }
    events.push({ id: r.id, type: r.type, data });
  }
  return { last: rows.length ? rows[rows.length - 1].id : last, events };
}

/** GET /api/events?after=ID -> avisos nuevos para este usuario. */
export function poll(req, res) {
  res.json(collect(req.user, req.query.after));
}

const WAIT_MS = 20000; // con ?wait=1 la petición espera hasta 20 s a que llegue algún aviso
const STEP_MS = 2000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * GET /api/events?after=ID&wait=1 -> espera a que haya avisos (o 20 s). Así la tablet hace una
 * petición cada 20 s en vez de cada 3 s, y los avisos siguen llegando al momento.
 */
export async function longPoll(req, res) {
  const deadline = Date.now() + (req.query.wait ? WAIT_MS : 0);
  let gone = false;
  req.on('close', () => { gone = true; });
  for (;;) {
    let out;
    try {
      out = await readOnly(() => {
        const user = sessionUser(req);
        return user ? collect(user, req.query.after) : null;
      });
    } catch (err) {
      console.error('Error al leer los avisos:', err.message);
      return res.status(503).json({ error: 'No se puede conectar con la base de datos.', retry: true });
    }
    if (!out) return res.status(401).json({ error: 'Sesión caducada. Vuelve a iniciar sesión.' });
    if (out.events.length || out.reset || gone || Date.now() + STEP_MS > deadline) {
      delete out.reset;
      return res.set('Cache-Control', 'no-store').json(out);
    }
    await sleep(STEP_MS);
  }
}
