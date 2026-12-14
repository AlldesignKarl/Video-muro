// Radio conjunta: los servicios (policía, bomberos, sanitarios y grúa) se piden ayuda entre ellos.
// Solo entra quien tiene uno de esos puestos; el resto de jugadores ni la ve.
import express from 'express';
import { FACTIONS, SERVICES, JOINT_HELP } from '../config.js';
import { db, q, rpName } from '../db.js';
import { requireAuth, requireRegistered, requireJoint } from '../auth.js';
import { toJoint, toZone, onlineIds } from '../events.js';
import { erlcConfigured, liveMap, runCommand, clean, ErlcError } from '../erlc.js';
import { unitOf } from './units.js';
import { bad, HttpError, avatarUrl, str, text } from '../util.js';
import { jobOf } from './common.js';

const KEEP_CLOSED_MS = 3 * 24 * 3600 * 1000; // las resueltas se guardan 3 días

const serviceOf = (u) => FACTIONS[u?.faction]?.service || null;
const ids = (r) => { try { return JSON.parse(r.responders) || []; } catch { return []; } };

function person(u) {
  if (!u) return null;
  const job = jobOf(u);
  return { id: u.id, name: rpName(u), avatar: avatarUrl(u), faction: job.faction, short: job.short, rankName: job.rankName, color: job.color, service: serviceOf(u) };
}

export function serializeJoint(r) {
  const from = r.from_id ? q.user(r.from_id) : null;
  const f = FACTIONS[r.from_faction] || FACTIONS.civil;
  return {
    id: r.id,
    target: r.target,
    kind: r.kind,
    urgent: !!r.urgent,
    location: r.location,
    message: r.message || '',
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    closedBy: r.closed_by,
    from: person(from) || { id: null, name: r.from_label, avatar: null, faction: r.from_faction, short: f.short, rankName: '', color: f.color, service: f.service || null },
    fromService: f.service || null,
    responders: ids(r).map((id) => person(q.user(id))).filter(Boolean),
  };
}

export const joint = express.Router();
joint.use(requireAuth, requireRegistered, requireJoint);

const get = (id) => {
  const r = db.prepare('SELECT * FROM joint_requests WHERE id = ?').get(Number(id));
  if (!r) throw new HttpError(404, 'Petición no encontrada.');
  return r;
};

/** GET /joint -> peticiones activas y las resueltas de los últimos días. */
joint.get('/', (_req, res) => {
  db.prepare("DELETE FROM joint_requests WHERE status = 'resuelta' AND updated_at < ?").run(Date.now() - KEEP_CLOSED_MS);
  const rows = db.prepare(`SELECT * FROM joint_requests
    ORDER BY CASE status WHEN 'resuelta' THEN 1 ELSE 0 END, urgent DESC, created_at DESC LIMIT 80`).all();
  res.json({ requests: rows.map(serializeJoint) });
});

/** POST /joint {target, kind, urgent, location, message} -> pide ayuda a otro servicio. */
joint.post('/', (req, res) => {
  const b = req.body || {};
  const target = String(b.target || '');
  if (!JOINT_HELP[target]) throw bad('Elige a qué servicio le pides ayuda.');
  const kind = str(b.kind, { max: 40, field: 'Tipo de ayuda' });
  if (!JOINT_HELP[target].includes(kind)) throw bad('Tipo de ayuda no válido.');
  const location = str(b.location, { max: 60, field: 'Ubicación' });
  const message = text(b.message, { max: 300, field: 'Detalles', required: kind === 'Otro' });
  const now = Date.now();
  const u = req.user;
  const open = db.prepare("SELECT COUNT(*) AS n FROM joint_requests WHERE from_id = ? AND status != 'resuelta'").get(u.id).n;
  if (open >= 5) throw bad('Tienes 5 peticiones abiertas: marca alguna como resuelta antes de pedir más.');
  const info = db.prepare(`INSERT INTO joint_requests (from_id, from_label, from_faction, target, kind, urgent, location, message, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(u.id, rpName(u), u.faction, target, kind, b.urgent ? 1 : 0, location, message || null, now, now);
  const out = serializeJoint(get(info.lastInsertRowid));
  toJoint('joint:new', out);
  res.json(out);
});

/** POST /joint/:id/respond {going} -> «Voy en camino» (solo el servicio al que se le pide). */
joint.post('/:id/respond', (req, res) => {
  const r = get(req.params.id);
  if (r.status === 'resuelta') throw bad('Esta petición ya está resuelta.');
  if (serviceOf(req.user) !== r.target) throw new HttpError(403, `Esta petición es para ${SERVICES[r.target]?.name || r.target}.`);
  const list = ids(r).filter((id) => id !== req.user.id);
  if (req.body?.going !== false) list.push(req.user.id);
  const status = list.length ? 'en_camino' : 'pendiente';
  db.prepare('UPDATE joint_requests SET responders = ?, status = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(list), status, Date.now(), r.id);
  const out = serializeJoint(get(r.id));
  toJoint('joint:update', { ...out, by: person(req.user), going: req.body?.going !== false });
  res.json(out);
});

/** POST /joint/:id/close -> la da por resuelta quien la pidió o el servicio que la atiende. */
joint.post('/:id/close', (req, res) => {
  const r = get(req.params.id);
  if (r.status === 'resuelta') return res.json(serializeJoint(r));
  if (r.from_id !== req.user.id && serviceOf(req.user) !== r.target) throw new HttpError(403, 'Solo puede cerrarla quien la pidió o el servicio que la atiende.');
  db.prepare("UPDATE joint_requests SET status = 'resuelta', closed_by = ?, updated_at = ? WHERE id = ?").run(rpName(req.user), Date.now(), r.id);
  const out = serializeJoint(get(r.id));
  toJoint('joint:update', out);
  res.json(out);
});


/* =========================================================
   Chat de la radio: mensajes entre todos los servicios, con códigos rápidos
   (los de estado cambian también «Mi estado») y la ubicación del juego si se pide.
   ========================================================= */
export const RADIO_CODES = {
  '10-4': { label: 'Recibido', icon: 'check', color: '#22c55e' },
  '10-8': { label: 'Disponible', icon: 'check', color: '#22c55e', duty: 'disponible' },
  '10-6': { label: 'Ocupado', icon: 'clock', color: '#f59e0b', duty: 'ocupado' },
  '10-97': { label: 'Llegando a la escena', icon: 'car', color: '#38bdf8', duty: 'ocupado', location: true },
  '10-20': { label: 'Mi ubicación', icon: 'pin', color: '#a78bfa', location: true },
  '10-50': { label: 'Accidente de tráfico', icon: 'alert', color: '#f97316', location: true },
  '10-32': { label: 'Necesito refuerzos', icon: 'siren', color: '#ef4444', urgent: true, location: true },
  '10-7': { label: 'Fuera de servicio', icon: 'ban', color: '#64748b', duty: 'fuera' },
};
const KEEP_RADIO = 300;
const RADIO_PAGE = 50;
const lastRadio = new Map(); // anti-spam: un mensaje por segundo y medio

function serializeRadio(r) {
  const u = r.user_id ? q.user(r.user_id) : null;
  const f = FACTIONS[r.faction] || FACTIONS.civil;
  const code = r.code && RADIO_CODES[r.code] ? { key: r.code, ...RADIO_CODES[r.code] } : null;
  return {
    id: r.id, kind: r.kind, body: r.body, location: r.location || null, createdAt: r.created_at,
    code, urgent: !!code?.urgent,
    author: person(u) || { id: null, name: r.author_label, avatar: null, faction: r.faction, short: f.short, rankName: '', color: f.color, service: f.service || null },
  };
}

/** Unidades de servicio con la tablet abierta, con su estado (para el lateral del chat). */
function radioUnits() {
  const online = onlineIds();
  if (!online.size) return [];
  const facs = Object.entries(FACTIONS).filter(([, f]) => ['police', 'emergency', 'tow'].includes(f.zone)).map(([k]) => k);
  const ids = [...online];
  return db.prepare(`SELECT * FROM users WHERE registered = 1 AND banned = 0 AND id IN (${ids.map(() => '?').join(',')}) AND faction IN (${facs.map(() => '?').join(',')})`)
    .all(...ids, ...facs).map((u) => ({ ...unitOf(u, online), service: serviceOf(u) }))
    .sort((a, b) => (a.duty === 'fuera') - (b.duty === 'fuera') || a.name.localeCompare(b.name, 'es'));
}

/** GET /joint/chat?before=id -> mensajes (del más viejo al más nuevo), códigos y unidades conectadas. */
joint.get('/chat', (req, res) => {
  const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
  const rows = db.prepare('SELECT * FROM radio_messages WHERE id < ? ORDER BY id DESC LIMIT ?').all(before, RADIO_PAGE).reverse();
  res.json({ messages: rows.map(serializeRadio), more: rows.length === RADIO_PAGE, codes: RADIO_CODES, units: radioUnits(), erlc: erlcConfigured() });
});

/** Dónde está en el juego quien escribe (calle y código postal), si la tablet está conectada a ER:LC. */
async function gamePlace(u) {
  if (!erlcConfigured() || !u.roblox) return null;
  try {
    const p = (await liveMap()).players.find((x) => x.hasLocation && ((u.roblox_id && x.robloxId === u.roblox_id) || x.name.toLowerCase() === u.roblox.toLowerCase()));
    if (!p) return null;
    return [p.street, p.postal ? `CP ${p.postal}` : null].filter(Boolean).join(' · ') || null;
  } catch { return null; }
}

/** Manda el mensaje de radio al juego: un :pm a las unidades de servicio que están dentro del
 *  servidor (con su cuenta de Roblox vinculada en la tablet), menos quien lo escribe. */
async function radioToGame(u, msg) {
  if (!erlcConfigured()) return { error: 'La tablet no está conectada a ER:LC.' };
  let players;
  try { players = (await liveMap()).players; } catch (e) { if (!(e instanceof ErlcError)) throw e; return { error: e.message }; }
  const facs = Object.entries(FACTIONS).filter(([, f]) => ['police', 'emergency', 'tow'].includes(f.zone)).map(([k]) => k);
  const units = db.prepare(`SELECT id, roblox, roblox_id, duty_status FROM users WHERE registered = 1 AND banned = 0 AND roblox IS NOT NULL AND roblox != '' AND id != ? AND faction IN (${facs.map(() => '?').join(',')})`)
    .all(u.id, ...facs).filter((x) => x.duty_status !== 'fuera');
  const byId = new Map(units.filter((x) => x.roblox_id).map((x) => [String(x.roblox_id), x]));
  const byName = new Map(units.map((x) => [x.roblox.toLowerCase(), x]));
  const names = [...new Set(players.filter((p) => (p.robloxId && byId.has(String(p.robloxId))) || byName.has(p.name.toLowerCase())).map((p) => p.name))];
  if (!names.length) return { to: 0, error: 'No hay ninguna unidad de servicio dentro del juego ahora mismo.' };
  const what = [msg.code ? `${msg.code.key} ${msg.code.label}` : null, msg.body || null].filter(Boolean).join(' · ');
  const text = clean(`[Radio] ${msg.author.short} ${msg.author.name}: ${what}${msg.location ? ` (${msg.location})` : ''}`, 180);
  // El comando entero no puede pasar de 300 letras: si hay muchas unidades, a las primeras que quepan.
  const to = [];
  for (const n of names) { if (`:pm ${[...to, n].join(',')} ${text}`.length > 300) break; to.push(n); }
  try {
    const r = await runCommand(`:pm ${to.join(',')} ${text}`);
    return r.sent ? { sent: true, to: to.length } : { manual: r.command, to: to.length };
  } catch (e) { if (!(e instanceof ErlcError)) throw e; return { error: e.message, to: to.length }; }
}

/** POST /joint/chat {body, code, location, game} -> mensaje a toda la radio (y, si se pide, al juego). */
joint.post('/chat', async (req, res, next) => {
  try {
    const u = req.user;
    const now = Date.now();
    if (now - (lastRadio.get(u.id) || 0) < 1500) throw bad('Espera un momento entre mensajes.');
    const codeKey = req.body?.code ? String(req.body.code) : null;
    const code = codeKey ? RADIO_CODES[codeKey] : null;
    if (codeKey && !code) throw bad('Código de radio no válido.');
    const body = text(req.body?.body, { max: 500, field: 'Mensaje', required: !code }) || '';
    lastRadio.set(u.id, now);
    const wantsPlace = !!(code?.location || req.body?.location);
    const location = wantsPlace ? await gamePlace(u) : null;
    const info = db.prepare('INSERT INTO radio_messages (user_id, author_label, faction, kind, code, body, location, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(u.id, rpName(u), u.faction, code ? 'code' : 'text', codeKey, body, location, now);
    db.prepare(`DELETE FROM radio_messages WHERE id NOT IN (SELECT id FROM radio_messages ORDER BY id DESC LIMIT ${KEEP_RADIO})`).run();
    // Los códigos de estado (10-8, 10-6, 10-97, 10-7) cambian también «Mi estado» de servicio.
    let duty = null;
    if (code?.duty && jobOf(u).zone) {
      db.prepare('UPDATE users SET duty_status = ?, duty_at = ? WHERE id = ?').run(code.duty, now, u.id);
      const unit = unitOf(q.user(u.id), new Set([u.id]));
      toZone(jobOf(u).zone, 'duty:update', unit);
      duty = code.duty;
    }
    const msg = serializeRadio(db.prepare('SELECT * FROM radio_messages WHERE id = ?').get(Number(info.lastInsertRowid)));
    toJoint('radio:msg', { message: msg, duty });
    const game = req.body?.game ? await radioToGame(u, msg) : null;
    res.json({ message: msg, duty, located: wantsPlace ? !!location : null, game });
  } catch (e) { next(e); }
});

/** DELETE /joint/chat/:id -> borra su mensaje quien lo escribió (o la administración). */
joint.delete('/chat/:id', (req, res) => {
  const r = db.prepare('SELECT * FROM radio_messages WHERE id = ?').get(Number(req.params.id));
  if (!r) throw new HttpError(404, 'Mensaje no encontrado.');
  if (r.user_id !== req.user.id && !req.perms.admin) throw new HttpError(403, 'Solo puedes borrar tus mensajes.');
  db.prepare('DELETE FROM radio_messages WHERE id = ?').run(r.id);
  toJoint('radio:msg', { deleted: r.id });
  res.json({ ok: true });
});
