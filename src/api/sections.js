// Secciones de cada cuerpo policial (UPR, UIP, GEO, Policía Judicial...). Cada sección tiene su gente
// (con jefe e indicativo), solicitudes de ingreso, un estado operativo y sus propios canales de chat.
// Todo el cuerpo ve qué secciones hay y quién está; los canales solo los ven sus miembros y los mandos.
import express from 'express';
import { FACTIONS, SECTIONS, SECTION_DEFAULT_CHANNELS } from '../config.js';
import { db, q, tx, rpName } from '../db.js';
import { requireAuth, requireRegistered, requirePolice } from '../auth.js';
import { toCorps, toSection, sendTo, onlineIds } from '../events.js';
import { str, text, bad, HttpError } from '../util.js';
import { unitOf } from './units.js';
import { COMMAND_RANK } from './corps.js';

const STATES = { disponible: 'Disponible', operativo: 'En operativo', descanso: 'De descanso', reservada: 'Solo con orden' };
const MAX_CHANNELS = 10;
const KEEP_MESSAGES = 300; // por canal
const PAGE = 80;

export const sections = express.Router();
sections.use(requireAuth, requireRegistered, requirePolice);

const corpsOf = (u) => (FACTIONS[u.faction]?.zone === 'police' ? u.faction : null);
const isCommand = (req) => (req.user.rank || 0) >= COMMAND_RANK || req.perms.owner || req.perms.admin;

function mine(req) {
  const c = corpsOf(req.user);
  if (!c) throw new HttpError(403, 'No perteneces a ningún cuerpo policial.');
  return c;
}

/** La sección pedida (de tu cuerpo) y tu papel en ella. */
function load(req) {
  const corps = mine(req);
  const key = String(req.params.key || '');
  const def = SECTIONS[corps]?.[key];
  if (!def) throw new HttpError(404, 'Esta sección no existe en tu cuerpo.');
  const me = db.prepare('SELECT * FROM section_members WHERE corps = ? AND section = ? AND user_id = ?').get(corps, key, req.user.id);
  const command = isCommand(req);
  const manager = command || me?.role === 'jefe';
  return { corps, key, def, me, command, manager, inside: !!me || command };
}

const needInside = (s) => { if (!s.inside) throw new HttpError(403, 'Solo los miembros de la sección (y los mandos) pueden entrar en sus canales.'); };
const needManager = (s) => { if (!s.manager) throw new HttpError(403, 'Solo el jefe de la sección o un mando pueden hacerlo.'); };

/** Miembros que siguen en el cuerpo (si alguien cambia de cuerpo, deja de contar y se limpia). */
function members(corps, key, online = onlineIds()) {
  const rows = db.prepare(`SELECT m.role, m.callsign, m.created_at AS since, u.* FROM section_members m JOIN users u ON u.id = m.user_id
    WHERE m.corps = ? AND m.section = ?`).all(corps, key);
  const gone = rows.filter((u) => u.faction !== corps || u.banned || !u.registered);
  for (const u of gone) db.prepare('DELETE FROM section_members WHERE corps = ? AND section = ? AND user_id = ?').run(corps, key, u.id);
  return rows.filter((u) => !gone.includes(u))
    .map((u) => ({ ...unitOf(u, online), role: u.role, callsign: u.callsign || '', since: u.since }))
    .sort((a, b) => ((b.role === 'jefe') - (a.role === 'jefe')) || (b.job.rank - a.job.rank) || (b.online - a.online) || a.name.localeCompare(b.name, 'es'));
}

function stateOf(corps, key) {
  const r = db.prepare('SELECT * FROM section_state WHERE corps = ? AND section = ?').get(corps, key);
  const status = r?.status && STATES[r.status] ? r.status : 'disponible';
  return { status, name: STATES[status], note: r?.note || '', by: r?.updated_by || null, at: r?.updated_at || null };
}

/** Los canales de la sección; la primera vez se crean los de serie. */
function channels(corps, key) {
  let list = db.prepare('SELECT * FROM section_channels WHERE corps = ? AND section = ? ORDER BY position, id').all(corps, key);
  if (!list.length) {
    const now = Date.now();
    SECTION_DEFAULT_CHANNELS.forEach((c, i) => db.prepare('INSERT INTO section_channels (corps, section, name, topic, readonly, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(corps, key, c.name, c.topic, c.readonly, i, now));
    list = db.prepare('SELECT * FROM section_channels WHERE corps = ? AND section = ? ORDER BY position, id').all(corps, key);
  }
  return list.map((c) => {
    const last = db.prepare('SELECT MAX(id) AS id, MAX(created_at) AS at FROM section_messages WHERE channel_id = ?').get(c.id);
    return { id: c.id, name: c.name, topic: c.topic || '', readonly: !!c.readonly, lastId: last.id || 0, lastAt: last.at || null };
  });
}

function getChannel(s, id) {
  const c = db.prepare('SELECT * FROM section_channels WHERE id = ? AND corps = ? AND section = ?').get(Number(id), s.corps, s.key);
  if (!c) throw new HttpError(404, 'Canal no encontrado.');
  return c;
}

function serializeMessage(r, memberMap) {
  const u = r.user_id ? q.user(r.user_id) : null;
  const m = u ? memberMap?.get(u.id) : null;
  const unit = u ? unitOf(u, new Set()) : null;
  return {
    id: r.id, channelId: r.channel_id, body: r.body, pinned: !!r.pinned, createdAt: r.created_at,
    author: u ? { id: u.id, name: unit.name, avatar: unit.avatar, rankName: unit.job.rankName, callsign: m?.callsign || '', jefe: m?.role === 'jefe', command: (u.rank || 0) >= COMMAND_RANK }
      : { id: null, name: r.author_label || 'Agente', avatar: null, rankName: '', callsign: '' },
  };
}

const memberMap = (corps, key) => new Map(db.prepare('SELECT user_id, role, callsign FROM section_members WHERE corps = ? AND section = ?').all(corps, key).map((m) => [m.user_id, m]));
const pub = (corps, key, def) => ({ key, corps, short: def.short, name: def.name, color: def.color, icon: def.icon, logo: def.logo, desc: def.desc });
const changed = (s, what, by, extra = {}) => toCorps(s.corps, 'section:update', { section: s.key, sectionName: s.def.short, what, by: rpName(by), byId: by.id, ...extra });

/** Siguiente indicativo libre de la sección: UPR-01, UPR-02... */
function nextCallsign(corps, key, short) {
  const used = new Set(db.prepare('SELECT callsign FROM section_members WHERE corps = ? AND section = ?').all(corps, key).map((r) => r.callsign));
  for (let i = 1; i < 100; i++) { const c = `${short}-${String(i).padStart(2, '0')}`; if (!used.has(c)) return c; }
  return null;
}
const callsignOf = (v) => {
  const c = str(v || '', { max: 14, field: 'Indicativo', required: false }).toUpperCase();
  if (c && !/^[A-ZÀ-Ü0-9][A-ZÀ-Ü0-9 -]*$/.test(c)) throw bad('Indicativo no válido: solo letras, números y guiones (ej: UPR-01).');
  return c || null;
};

/* ---------- Todas las secciones del cuerpo ---------- */
sections.get('/', (req, res) => {
  const corps = mine(req);
  const command = isCommand(req);
  const online = onlineIds();
  const list = Object.entries(SECTIONS[corps] || {}).map(([key, def]) => {
    const mem = members(corps, key, online);
    const me = mem.find((m) => m.id === req.user.id);
    const manager = command || me?.role === 'jefe';
    const requested = !!db.prepare('SELECT 1 FROM section_requests WHERE corps = ? AND section = ? AND user_id = ?').get(corps, key, req.user.id);
    const pending = manager ? db.prepare('SELECT COUNT(*) AS n FROM section_requests WHERE corps = ? AND section = ?').get(corps, key).n : 0;
    const chans = (me || command) ? channels(corps, key) : [];
    return {
      ...pub(corps, key, def), state: stateOf(corps, key),
      members: mem, myRole: me?.role || null, myCallsign: me?.callsign || '', manager, inside: !!me || command, requested, pending,
      channels: chans.map((c) => ({ id: c.id, lastId: c.lastId })),
      lastAt: chans.reduce((m, c) => Math.max(m, c.lastAt || 0), 0) || null,
    };
  });
  res.json({ corps: { key: corps, name: FACTIONS[corps].name, short: FACTIONS[corps].short, color: FACTIONS[corps].color, logo: FACTIONS[corps].logo }, command, sections: list });
});

/* ---------- Una sección ---------- */
sections.get('/:key', (req, res) => {
  const s = load(req);
  const online = onlineIds();
  const mem = members(s.corps, s.key, online);
  const out = {
    section: { ...pub(s.corps, s.key, s.def), state: stateOf(s.corps, s.key) },
    me: { role: s.me?.role || null, callsign: s.me?.callsign || '', manager: s.manager, command: s.command, inside: s.inside },
    members: mem,
    requested: !!db.prepare('SELECT 1 FROM section_requests WHERE corps = ? AND section = ? AND user_id = ?').get(s.corps, s.key, req.user.id),
    channels: s.inside ? channels(s.corps, s.key) : [],
    states: STATES,
  };
  if (s.manager) {
    out.requests = db.prepare('SELECT r.note, r.created_at, u.* FROM section_requests r JOIN users u ON u.id = r.user_id WHERE r.corps = ? AND r.section = ? ORDER BY r.created_at')
      .all(s.corps, s.key).filter((u) => u.faction === s.corps).map((u) => ({ ...unitOf(u, online), note: u.note || '', at: u.created_at }));
    // Agentes del cuerpo que aún no están en la sección (para añadirlos).
    const inIds = new Set(mem.map((m) => m.id));
    out.agents = db.prepare('SELECT * FROM users WHERE registered = 1 AND banned = 0 AND faction = ?').all(s.corps)
      .filter((u) => !inIds.has(u.id)).map((u) => unitOf(u, online)).sort((a, b) => (b.job.rank - a.job.rank) || a.name.localeCompare(b.name, 'es'));
    out.nextCallsign = nextCallsign(s.corps, s.key, s.def.short);
  }
  res.json(out);
});

/* ---------- Mensajes ---------- */
sections.get('/:key/channels/:id/messages', (req, res) => {
  const s = load(req);
  needInside(s);
  const c = getChannel(s, req.params.id);
  const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
  const rows = db.prepare('SELECT * FROM section_messages WHERE channel_id = ? AND id < ? ORDER BY id DESC LIMIT ?').all(c.id, before, PAGE).reverse();
  const mm = memberMap(s.corps, s.key);
  const pinned = db.prepare('SELECT * FROM section_messages WHERE channel_id = ? AND pinned = 1 ORDER BY id DESC LIMIT 10').all(c.id);
  res.json({ messages: rows.map((r) => serializeMessage(r, mm)), pinned: pinned.map((r) => serializeMessage(r, mm)), more: rows.length === PAGE });
});

sections.post('/:key/channels/:id/messages', (req, res) => {
  const s = load(req);
  needInside(s);
  const c = getChannel(s, req.params.id);
  if (c.readonly && !s.manager) throw new HttpError(403, `En #${c.name} solo escriben el jefe de la sección y los mandos.`);
  const body = text(req.body?.body, { max: 800, field: 'Mensaje', required: true });
  const now = Date.now();
  const r = db.prepare('INSERT INTO section_messages (channel_id, user_id, author_label, body, created_at) VALUES (?, ?, ?, ?, ?)').run(c.id, req.user.id, rpName(req.user), body, now);
  db.prepare(`DELETE FROM section_messages WHERE channel_id = ? AND pinned = 0 AND id NOT IN (
    SELECT id FROM section_messages WHERE channel_id = ? ORDER BY id DESC LIMIT ${KEEP_MESSAGES})`).run(c.id, c.id);
  const msg = serializeMessage(db.prepare('SELECT * FROM section_messages WHERE id = ?').get(Number(r.lastInsertRowid)), memberMap(s.corps, s.key));
  toSection(s.corps, s.key, 'section:msg', { section: s.key, sectionName: s.def.short, channel: c.name, readonly: !!c.readonly, message: msg });
  res.json({ ok: true, message: msg });
});

function getMessage(s, id) {
  const m = db.prepare(`SELECT m.* FROM section_messages m JOIN section_channels c ON c.id = m.channel_id
    WHERE m.id = ? AND c.corps = ? AND c.section = ?`).get(Number(id), s.corps, s.key);
  if (!m) throw new HttpError(404, 'Mensaje no encontrado.');
  return m;
}

sections.delete('/:key/messages/:mid', (req, res) => {
  const s = load(req);
  needInside(s);
  const m = getMessage(s, req.params.mid);
  if (m.user_id !== req.user.id && !s.manager) throw new HttpError(403, 'Solo puede borrarlo quien lo escribió, el jefe de la sección o un mando.');
  db.prepare('DELETE FROM section_messages WHERE id = ?').run(m.id);
  toSection(s.corps, s.key, 'section:msg', { section: s.key, deleted: m.id, channelId: m.channel_id });
  res.json({ ok: true });
});

sections.post('/:key/messages/:mid/pin', (req, res) => {
  const s = load(req);
  needManager(s);
  const m = getMessage(s, req.params.mid);
  db.prepare('UPDATE section_messages SET pinned = ? WHERE id = ?').run(req.body?.pinned ? 1 : 0, m.id);
  toSection(s.corps, s.key, 'section:msg', { section: s.key, pinnedChange: m.id, channelId: m.channel_id });
  res.json({ ok: true });
});

/* ---------- Canales ---------- */
const channelName = (v) => {
  const n = str(v, { max: 24, field: 'Nombre del canal' }).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/^#+/, '').replace(/\s+/g, '-').replace(/[^a-z0-9_-]/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '');
  if (!n) throw bad('Nombre del canal no válido: usa letras y números (ej: patrullas-noche).');
  return n;
};

sections.post('/:key/channels', (req, res) => {
  const s = load(req);
  needManager(s);
  const list = channels(s.corps, s.key);
  if (list.length >= MAX_CHANNELS) throw bad(`Como mucho ${MAX_CHANNELS} canales por sección.`);
  const name = channelName(req.body?.name);
  if (list.some((c) => c.name === name)) throw bad(`Ya hay un canal #${name}.`);
  const topic = str(req.body?.topic || '', { max: 80, field: 'Descripción', required: false }) || null;
  const r = db.prepare('INSERT INTO section_channels (corps, section, name, topic, readonly, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(s.corps, s.key, name, topic, req.body?.readonly ? 1 : 0, list.length, Date.now());
  changed(s, `Nuevo canal #${name}`, req.user, { quiet: true });
  res.json({ ok: true, id: Number(r.lastInsertRowid) });
});

sections.post('/:key/channels/:id', (req, res) => {
  const s = load(req);
  needManager(s);
  const c = getChannel(s, req.params.id);
  const name = channelName(req.body?.name ?? c.name);
  if (name !== c.name && db.prepare('SELECT 1 FROM section_channels WHERE corps = ? AND section = ? AND name = ?').get(s.corps, s.key, name)) throw bad(`Ya hay un canal #${name}.`);
  const topic = str(req.body?.topic ?? c.topic ?? '', { max: 80, field: 'Descripción', required: false }) || null;
  db.prepare('UPDATE section_channels SET name = ?, topic = ?, readonly = ? WHERE id = ?').run(name, topic, req.body?.readonly ? 1 : 0, c.id);
  changed(s, null, req.user);
  res.json({ ok: true });
});

sections.delete('/:key/channels/:id', (req, res) => {
  const s = load(req);
  needManager(s);
  const c = getChannel(s, req.params.id);
  if (channels(s.corps, s.key).length <= 1) throw bad('La sección necesita al menos un canal.');
  db.prepare('DELETE FROM section_channels WHERE id = ?').run(c.id);
  changed(s, null, req.user);
  res.json({ ok: true });
});

/* ---------- Miembros ---------- */
function addMember(s, user, by, { role = 'miembro', callsign } = {}) {
  db.prepare(`INSERT INTO section_members (corps, section, user_id, role, callsign, added_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(corps, section, user_id) DO UPDATE SET role = excluded.role, callsign = COALESCE(excluded.callsign, callsign)`)
    .run(s.corps, s.key, user.id, role, callsign || nextCallsign(s.corps, s.key, s.def.short), by.id, Date.now());
  db.prepare('DELETE FROM section_requests WHERE corps = ? AND section = ? AND user_id = ?').run(s.corps, s.key, user.id);
}

function corpsAgent(s, id) {
  const u = q.user(String(id || ''));
  if (!u || !u.registered || u.banned) throw new HttpError(404, 'Agente no encontrado.');
  if (u.faction !== s.corps) throw bad(`${rpName(u)} no es de ${FACTIONS[s.corps].short}.`);
  return u;
}

sections.post('/:key/members', (req, res) => {
  const s = load(req);
  needManager(s);
  const u = corpsAgent(s, req.body?.userId);
  if (db.prepare('SELECT 1 FROM section_members WHERE corps = ? AND section = ? AND user_id = ?').get(s.corps, s.key, u.id)) throw bad(`${rpName(u)} ya está en la sección.`);
  const role = req.body?.role === 'jefe' ? 'jefe' : 'miembro';
  if (role === 'jefe' && !s.command) throw new HttpError(403, 'Solo los mandos nombran jefes de sección.');
  const callsign = callsignOf(req.body?.callsign);
  tx(() => addMember(s, u, req.user, { role, callsign }));
  const m = db.prepare('SELECT callsign FROM section_members WHERE corps = ? AND section = ? AND user_id = ?').get(s.corps, s.key, u.id);
  sendTo(u.id, 'section:you', { section: s.key, sectionName: s.def.name, short: s.def.short, joined: true, callsign: m.callsign, role, by: rpName(req.user) });
  changed(s, `${rpName(u)} entra en ${s.def.short}`, req.user);
  res.json({ ok: true });
});

sections.post('/:key/members/:uid', (req, res) => {
  const s = load(req);
  needManager(s);
  const m = db.prepare('SELECT * FROM section_members WHERE corps = ? AND section = ? AND user_id = ?').get(s.corps, s.key, String(req.params.uid));
  if (!m) throw new HttpError(404, 'No está en la sección.');
  const role = req.body?.role === undefined ? m.role : (req.body.role === 'jefe' ? 'jefe' : 'miembro');
  if (role !== m.role && !s.command) throw new HttpError(403, 'Solo los mandos nombran o quitan jefes de sección.');
  const callsign = req.body?.callsign === undefined ? m.callsign : callsignOf(req.body.callsign);
  if (callsign && callsign !== m.callsign && db.prepare('SELECT 1 FROM section_members WHERE corps = ? AND section = ? AND callsign = ? AND user_id != ?').get(s.corps, s.key, callsign, m.user_id)) {
    throw bad(`El indicativo ${callsign} ya lo tiene otro miembro.`);
  }
  db.prepare('UPDATE section_members SET role = ?, callsign = ? WHERE corps = ? AND section = ? AND user_id = ?').run(role, callsign, s.corps, s.key, m.user_id);
  const u = q.user(m.user_id);
  if (role !== m.role) sendTo(m.user_id, 'section:you', { section: s.key, sectionName: s.def.name, short: s.def.short, role, promoted: role === 'jefe', by: rpName(req.user) });
  changed(s, role !== m.role ? (role === 'jefe' ? `${rpName(u)} es jefe de ${s.def.short}` : `${rpName(u)} deja de ser jefe de ${s.def.short}`) : null, req.user);
  res.json({ ok: true });
});

sections.delete('/:key/members/:uid', (req, res) => {
  const s = load(req);
  const uid = String(req.params.uid);
  const self = uid === req.user.id;
  if (!self) needManager(s);
  const m = db.prepare('SELECT * FROM section_members WHERE corps = ? AND section = ? AND user_id = ?').get(s.corps, s.key, uid);
  if (!m) throw new HttpError(404, 'No está en la sección.');
  if (!self && m.role === 'jefe' && !s.command) throw new HttpError(403, 'Solo un mando puede sacar al jefe de la sección.');
  db.prepare('DELETE FROM section_members WHERE corps = ? AND section = ? AND user_id = ?').run(s.corps, s.key, uid);
  const u = q.user(uid);
  if (!self) sendTo(uid, 'section:you', { section: s.key, sectionName: s.def.name, short: s.def.short, removed: true, by: rpName(req.user) });
  changed(s, self ? `${rpName(u)} deja ${s.def.short}` : `${rpName(u)} sale de ${s.def.short}`, req.user);
  res.json({ ok: true });
});

/* ---------- Solicitudes de ingreso ---------- */
sections.post('/:key/request', (req, res) => {
  const s = load(req);
  if (s.me) throw bad('Ya estás en esta sección.');
  const note = str(req.body?.note || '', { max: 160, field: 'Mensaje', required: false }) || null;
  const open = db.prepare('SELECT COUNT(*) AS n FROM section_requests WHERE corps = ? AND user_id = ?').get(s.corps, req.user.id).n;
  if (open >= 3 && !db.prepare('SELECT 1 FROM section_requests WHERE corps = ? AND section = ? AND user_id = ?').get(s.corps, s.key, req.user.id)) throw bad('Ya tienes 3 solicitudes pendientes: espera a que te respondan.');
  db.prepare(`INSERT INTO section_requests (corps, section, user_id, note, created_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(corps, section, user_id) DO UPDATE SET note = excluded.note`).run(s.corps, s.key, req.user.id, note, Date.now());
  // Aviso solo a quien puede aceptarla: los jefes de la sección y los mandos del cuerpo.
  const managers = db.prepare(`SELECT id FROM users WHERE faction = ? AND registered = 1 AND banned = 0 AND (rank >= ? OR id IN (
    SELECT user_id FROM section_members WHERE corps = ? AND section = ? AND role = 'jefe'))`).all(s.corps, COMMAND_RANK, s.corps, s.key);
  for (const m of managers) if (m.id !== req.user.id) sendTo(m.id, 'section:request', { section: s.key, sectionName: s.def.short, by: rpName(req.user), note });
  changed(s, null, req.user);
  res.json({ ok: true });
});

sections.delete('/:key/request', (req, res) => {
  const s = load(req);
  db.prepare('DELETE FROM section_requests WHERE corps = ? AND section = ? AND user_id = ?').run(s.corps, s.key, req.user.id);
  changed(s, null, req.user);
  res.json({ ok: true });
});

sections.post('/:key/requests/:uid', (req, res) => {
  const s = load(req);
  needManager(s);
  const uid = String(req.params.uid);
  if (!db.prepare('SELECT 1 FROM section_requests WHERE corps = ? AND section = ? AND user_id = ?').get(s.corps, s.key, uid)) throw new HttpError(404, 'Solicitud no encontrada.');
  const accept = req.body?.accept !== false;
  if (accept) {
    const u = corpsAgent(s, uid);
    tx(() => addMember(s, u, req.user));
    const m = db.prepare('SELECT callsign FROM section_members WHERE corps = ? AND section = ? AND user_id = ?').get(s.corps, s.key, uid);
    sendTo(uid, 'section:you', { section: s.key, sectionName: s.def.name, short: s.def.short, joined: true, callsign: m.callsign, role: 'miembro', by: rpName(req.user) });
    changed(s, `${rpName(u)} entra en ${s.def.short}`, req.user);
  } else {
    db.prepare('DELETE FROM section_requests WHERE corps = ? AND section = ? AND user_id = ?').run(s.corps, s.key, uid);
    sendTo(uid, 'section:you', { section: s.key, sectionName: s.def.name, short: s.def.short, rejected: true, by: rpName(req.user) });
    changed(s, null, req.user);
  }
  res.json({ ok: true });
});

/* ---------- Estado operativo ---------- */
sections.post('/:key/state', (req, res) => {
  const s = load(req);
  needManager(s);
  const status = String(req.body?.status || '');
  if (!STATES[status]) throw bad('Estado no válido.');
  const note = str(req.body?.note || '', { max: 80, field: 'Nota', required: false }) || null;
  db.prepare(`INSERT INTO section_state (corps, section, status, note, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(corps, section) DO UPDATE SET status = excluded.status, note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(s.corps, s.key, status, note, rpName(req.user), Date.now());
  changed(s, `${s.def.short}: ${STATES[status].toLowerCase()}${note ? ` · ${note}` : ''}`, req.user);
  res.json({ ok: true });
});
