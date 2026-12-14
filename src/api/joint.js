// Radio conjunta: los servicios (policía, bomberos, sanitarios y grúa) se piden ayuda entre ellos.
// Solo entra quien tiene uno de esos puestos; el resto de jugadores ni la ve.
import express from 'express';
import { FACTIONS, SERVICES, JOINT_HELP } from '../config.js';
import { db, q, rpName } from '../db.js';
import { requireAuth, requireRegistered, requireJoint } from '../auth.js';
import { toJoint, toZone, onlineIds } from '../events.js';
import { erlcConfigured, liveMap, runCommand, clean, ErlcError, commandMode } from '../erlc.js';
import { unitOf } from './units.js';
import { bad, HttpError, avatarUrl, str, text, asyncRoute } from '../util.js';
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
   Radio (como la del juego): canales FIRE, POLICÍA, DDT y uno para todos, con códigos rápidos
   (los de estado cambian también «Mi estado») y la ubicación del juego si se pide.
   Enlace con ER:LC: lo que se manda llega al juego como mensaje privado (:pm) a todos los del equipo
   de ese canal, y las llamadas al 911 del juego entran solas en la radio. (La API de ER:LC no deja
   escribir ni leer la radio del propio juego: el :pm es lo más parecido que hay.)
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
/** Canales, en el orden del juego. teams: equipos de ER:LC que lo oyen. */
export const RADIO_CHANNELS = {
  fire: { name: 'FIRE', label: 'Bomberos y sanitarios', color: '#ef4444', icon: 'flame', teams: ['Fire'] },
  policia: { name: 'POLICÍA', label: 'Policía', color: '#2f80ff', icon: 'shield', teams: ['Police', 'Sheriff'] },
  ddt: { name: 'DDT', label: 'Grúa y carreteras', color: '#f59e0b', icon: 'truck', teams: ['DOT'] },
  conjunta: { name: 'TODOS', label: 'Todos los servicios', color: '#14b8a6', icon: 'radio', teams: ['Police', 'Sheriff', 'Fire', 'DOT'] },
};
const SERVICE_CHANNEL = { policia: 'policia', bomberos: 'fire', sanitarios: 'fire', grua: 'ddt' };
const TEAM_CHANNEL = { Police: 'policia', Sheriff: 'policia', Fire: 'fire', DOT: 'ddt' };
const channelOf = (v) => (RADIO_CHANNELS[v] ? v : 'conjunta');
const KEEP_RADIO = 600;
const RADIO_PAGE = 50;
const lastRadio = new Map(); // anti-spam: un mensaje por segundo y medio, y nada repetido seguido
const jp = (v) => { try { return v ? JSON.parse(v) : null; } catch { return null; } };

function serializeRadio(r) {
  const u = r.user_id ? q.user(r.user_id) : null;
  const f = FACTIONS[r.faction] || FACTIONS.civil;
  const code = r.kind !== 'call' && r.code && RADIO_CODES[r.code] ? { key: r.code, ...RADIO_CODES[r.code] } : null;
  const meta = jp(r.meta);
  return {
    id: r.id, kind: r.kind, channel: channelOf(r.channel), body: r.body, location: r.location || null, createdAt: r.created_at,
    code, urgent: !!code?.urgent, game: jp(r.game), call: r.kind === 'call' ? meta : null,
    author: r.kind === 'call' ? { id: null, name: 'Central 911', avatar: null, short: '911', rankName: 'Llamada del juego', color: '#ef4444', service: null }
      : person(u) || { id: null, name: r.author_label, avatar: null, faction: r.faction, short: f.short, rankName: '', color: f.color, service: f.service || null },
  };
}

/** Unidades de servicio con la tablet abierta, con su estado (para el lateral del chat). */
function radioUnits() {
  const online = onlineIds();
  if (!online.size) return [];
  const facs = Object.entries(FACTIONS).filter(([, f]) => ['police', 'emergency', 'tow'].includes(f.zone)).map(([k]) => k);
  const ids = [...online];
  return db.prepare(`SELECT * FROM users WHERE registered = 1 AND banned = 0 AND id IN (${ids.map(() => '?').join(',')}) AND faction IN (${facs.map(() => '?').join(',')})`)
    .all(...ids, ...facs).map((u) => ({ ...unitOf(u, online), service: serviceOf(u), channel: SERVICE_CHANNEL[serviceOf(u)] || 'conjunta' }))
    .sort((a, b) => (a.duty === 'fuera') - (b.duty === 'fuera') || a.name.localeCompare(b.name, 'es'));
}

/** Estado del enlace con el juego: si los mensajes llegan y cuánta gente hay en cada canal del juego. */
async function radioLink() {
  if (!erlcConfigured()) return { configured: false, mode: 'off', inGame: null, players: [] };
  const mode = commandMode();
  let inGame = null, players = [];
  try {
    const m = await liveMap();
    inGame = Object.fromEntries(Object.entries(RADIO_CHANNELS).map(([k, c]) => [k, m.players.filter((p) => c.teams.includes(p.team)).length]));
    players = m.players.filter((p) => TEAM_CHANNEL[p.team]).map((p) => ({ name: p.name, team: p.team, teamName: p.teamName, color: p.teamColor, callsign: p.callsign || null, channel: TEAM_CHANNEL[p.team], street: p.street, postal: p.postal }))
      .sort((a, b) => a.channel.localeCompare(b.channel) || a.name.localeCompare(b.name));
    await gameFeed(m);
  } catch (e) { if (!(e instanceof ErlcError)) throw e; }
  return { configured: true, mode, sends: mode !== 'manual', inGame, players };
}

/** Las llamadas al 911 del juego entran solas en la radio (en el canal de su equipo). */
async function gameFeed(m) {
  const now = Date.now();
  for (const c of m.calls || []) {
    if (c.number == null) continue;
    if (c.at && now - c.at > 15 * 60000) continue; // las viejas no
    // El número de llamada vuelve a empezar si se reinicia el servidor del juego: se mira solo lo de las últimas 6 h.
    const key = `911:${c.number}`;
    if (db.prepare("SELECT 1 FROM radio_messages WHERE kind = 'call' AND code = ? AND created_at > ?").get(key, now - 6 * 3600e3)) continue;
    const channel = TEAM_CHANNEL[c.team] || 'conjunta';
    const info = db.prepare("INSERT INTO radio_messages (user_id, author_label, faction, kind, code, body, location, created_at, channel, meta) VALUES (NULL, 'Central 911', NULL, 'call', ?, ?, ?, ?, ?, ?)")
      .run(key, c.description || 'Llamada sin descripción', c.where || null, now, channel,
        JSON.stringify({ number: c.number, team: c.team, teamName: c.teamName, x: c.x, z: c.z, units: c.units, at: c.at || null }));
    const msg = serializeRadio(db.prepare('SELECT * FROM radio_messages WHERE id = ?').get(Number(info.lastInsertRowid)));
    toJoint('radio:msg', { message: msg });
  }
}

const channelLasts = () => Object.fromEntries(db.prepare('SELECT channel, MAX(id) AS id FROM radio_messages GROUP BY channel').all().map((r) => [channelOf(r.channel), r.id]));

/** GET /joint/chat?channel=&before=id -> mensajes del canal (del más viejo al más nuevo), canales, códigos, unidades y enlace. */
joint.get('/chat', asyncRoute(async (req, res) => {
  const channel = channelOf(req.query.channel || SERVICE_CHANNEL[serviceOf(req.user)]);
  const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
  // Primero el enlace (mete las llamadas nuevas del 911) y luego los mensajes.
  const link = req.query.before ? null : await radioLink();
  const rows = db.prepare('SELECT * FROM radio_messages WHERE channel = ? AND id < ? ORDER BY id DESC LIMIT ?').all(channel, before, RADIO_PAGE).reverse();
  res.json({ channel, messages: rows.map(serializeRadio), more: rows.length === RADIO_PAGE, codes: RADIO_CODES, channels: RADIO_CHANNELS,
    mine: SERVICE_CHANNEL[serviceOf(req.user)] || 'conjunta', lasts: channelLasts(), units: radioUnits(), erlc: erlcConfigured(), link, creator: !!req.perms.creator });
}));

/** GET /joint/chat/live -> enlace con el juego (y de paso entran las llamadas nuevas al 911). */
joint.get('/chat/live', asyncRoute(async (req, res) => {
  res.json({ link: await radioLink(), lasts: channelLasts(), units: radioUnits() });
}));

/** Dónde está en el juego quien escribe (calle y código postal), si la tablet está conectada a ER:LC. */
async function gamePlace(u) {
  if (!erlcConfigured() || !u.roblox) return null;
  try {
    const p = (await liveMap()).players.find((x) => x.hasLocation && ((u.roblox_id && x.robloxId === u.roblox_id) || x.name.toLowerCase() === u.roblox.toLowerCase()));
    if (!p) return null;
    return [p.street, p.postal ? `CP ${p.postal}` : null].filter(Boolean).join(' · ') || null;
  } catch { return null; }
}

/** Manda el mensaje al juego: un :pm a todos los del equipo de ese canal que están en el servidor
 *  (menos quien lo escribe). Devuelve { status: 'sent'|'none'|'off'|'error', to, error? }. */
async function radioToGame(u, msg) {
  if (!erlcConfigured()) return { status: 'off', to: 0, error: 'La tablet no está conectada a ER:LC.' };
  // Leer quién está en el juego funciona sin IP fija; solo mandar comandos la necesita.
  let players;
  try { players = (await liveMap()).players; } catch (e) { if (!(e instanceof ErlcError)) throw e; return { status: 'error', to: 0, error: e.message }; }
  const ch = RADIO_CHANNELS[msg.channel];
  const me = (p) => (u.roblox_id && String(p.robloxId) === String(u.roblox_id)) || (u.roblox && p.name.toLowerCase() === u.roblox.toLowerCase());
  const names = [...new Set(players.filter((p) => ch.teams.includes(p.team) && !me(p)).map((p) => p.name))];
  if (!names.length) return { status: 'none', to: 0 };
  const what = [msg.code ? `${msg.code.key} ${msg.code.label}` : null, msg.body || null].filter(Boolean).join(' · ');
  const text = clean(`[Radio ${ch.name}] ${msg.author.short} ${msg.author.name}: ${what}${msg.location ? ` (${msg.location})` : ''}`, 180);
  // Un comando no puede pasar de 300 letras: si hay mucha gente, en dos tandas (ER:LC deja uno cada 5 s).
  const batches = [[]];
  for (const n of names) {
    const cur = batches.at(-1);
    if (`:pm ${[...cur, n].join(',')} ${text}`.length > 300) { if (batches.length === 2) break; batches.push([n]); } else cur.push(n);
  }
  const cmds = batches.filter((x) => x.length).map((b) => `:pm ${b.join(',')} ${text}`);
  // Sin IP fija: el staff puede pegarlo a mano en el chat del juego.
  const notSent = (error) => ({ status: 'off', to: 0, total: names.length, error, command: cmds[0] });
  if (commandMode() === 'manual') return notSent('ER:LC no acepta todavía la IP de la tablet (falta activar la IP fija).');
  let to = 0;
  for (let i = 0; i < cmds.length; i++) {
    try {
      const r = await runCommand(cmds[i]);
      if (!r.sent) return to ? { status: 'sent', to, total: names.length } : notSent(r.relayError ? `QStash: ${r.relayError}` : 'ER:LC no acepta todavía la IP de la tablet (falta activar la IP fija).');
      to += batches.filter((x) => x.length)[i].length;
    } catch (e) { if (!(e instanceof ErlcError)) throw e; return to ? { status: 'sent', to, total: names.length } : { ...notSent(e.message), status: 'error' }; }
  }
  return { status: 'sent', to, total: names.length };
}

/** POST /joint/chat {channel, body, code, location, game} -> mensaje al canal (y, si se pide, al juego). */
joint.post('/chat', async (req, res, next) => {
  try {
    const u = req.user;
    const now = Date.now();
    const channel = channelOf(req.body?.channel);
    const last = lastRadio.get(u.id);
    if (last && now - last.at < 1500) throw bad('Espera un momento entre mensajes.');
    const codeKey = req.body?.code ? String(req.body.code) : null;
    const code = codeKey ? RADIO_CODES[codeKey] : null;
    if (codeKey && !code) throw bad('Código de radio no válido.');
    const body = text(req.body?.body, { max: 500, field: 'Mensaje', required: !code }) || '';
    const sig = `${channel}|${codeKey}|${body.toLowerCase()}`;
    if (last && last.sig === sig && now - last.at < 10000) throw bad('Ese mensaje ya lo has mandado.');
    lastRadio.set(u.id, { at: now, sig });
    const wantsPlace = !!(code?.location || req.body?.location);
    const location = wantsPlace ? await gamePlace(u) : null;
    const info = db.prepare('INSERT INTO radio_messages (user_id, author_label, faction, kind, code, body, location, created_at, channel) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(u.id, rpName(u), u.faction, code ? 'code' : 'text', codeKey, body, location, now, channel);
    const id = Number(info.lastInsertRowid);
    db.prepare(`DELETE FROM radio_messages WHERE id NOT IN (SELECT id FROM radio_messages ORDER BY id DESC LIMIT ${KEEP_RADIO})`).run();
    // Los códigos de estado (10-8, 10-6, 10-97, 10-7) cambian también «Mi estado» de servicio.
    let duty = null;
    if (code?.duty && jobOf(u).zone) {
      db.prepare('UPDATE users SET duty_status = ?, duty_at = ? WHERE id = ?').run(code.duty, now, u.id);
      const unit = unitOf(q.user(u.id), new Set([u.id]));
      toZone(jobOf(u).zone, 'duty:update', unit);
      duty = code.duty;
    }
    let msg = serializeRadio(db.prepare('SELECT * FROM radio_messages WHERE id = ?').get(id));
    if (req.body?.game) {
      const game = await radioToGame(u, msg);
      db.prepare('UPDATE radio_messages SET game = ? WHERE id = ?').run(JSON.stringify(game), id);
      msg = { ...msg, game };
    }
    toJoint('radio:msg', { message: msg, duty });
    res.json({ message: msg, duty, located: wantsPlace ? !!location : null, game: msg.game });
  } catch (e) { next(e); }
});

/** DELETE /joint/chat/:id -> borra su mensaje quien lo escribió (o la administración). */
joint.delete('/chat/:id', (req, res) => {
  const r = db.prepare('SELECT * FROM radio_messages WHERE id = ?').get(Number(req.params.id));
  if (!r) throw new HttpError(404, 'Mensaje no encontrado.');
  if (r.user_id !== req.user.id && !req.perms.admin) throw new HttpError(403, 'Solo puedes borrar tus mensajes.');
  db.prepare('DELETE FROM radio_messages WHERE id = ?').run(r.id);
  toJoint('radio:msg', { deleted: r.id, channel: channelOf(r.channel) });
  res.json({ ok: true });
});
