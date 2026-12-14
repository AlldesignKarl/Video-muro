// Staff: sanciones (avisos y warns en la ficha del jugador), tickets de soporte desde la PDA y la
// vigilancia del servidor de ER:LC (horas jugadas y suplantaciones).
// Las sanciones y los tickets son de la cuenta: los ve con cualquiera de sus personajes (PJ).
import express from 'express';
import { db, q, log, rpName } from '../db.js';
import { requireAuth, requireRegistered, requireAdmin } from '../auth.js';
import { toStaff } from '../events.js';
import { str, text, bad, HttpError, asyncRoute, avatarUrl } from '../util.js';
import { personSummary } from './common.js';
import { accountIdOf, accountOf, sendToAccount } from '../characters.js';
import { erlcConfigured, runCommand, clean, ErlcError, teamOf } from '../erlc.js';
import { playtimeList } from './watch.js';
import { permsOf } from '../perms.js';

export const SANCTION_TYPES = { aviso: 'Aviso', warn: 'Warn', grave: 'Sanción grave' };
export const TICKET_CATEGORIES = { duda: 'Duda', reporte: 'Reportar a un jugador', apelacion: 'Apelar una sanción', error: 'Fallo de la tablet', otro: 'Otro' };
const MAX_OPEN_TICKETS = 3;

const staffLabel = (u) => `${rpName(accountOf(u)) || u.username} · Staff`;
const who = (accountId) => {
  const u = q.user(accountId);
  return u ? { id: u.id, name: rpName(u), username: u.username, avatar: avatarUrl(u), roblox: u.roblox || null } : { id: accountId, name: 'Cuenta borrada' };
};

const serializeSanction = (r, { staff = false } = {}) => ({
  id: r.id, type: r.type, typeName: SANCTION_TYPES[r.type] || r.type, reason: r.reason,
  by: r.by_label, createdAt: r.created_at, target: r.target_label,
  revoked: !!r.revoked_at, revokedAt: r.revoked_at, revokedBy: r.revoked_label,
  ...(staff ? { accountId: r.user_id, person: who(r.user_id) } : {}),
});
export function sanctionsOf(u) {
  return db.prepare('SELECT * FROM sanctions WHERE user_id = ? ORDER BY id DESC').all(accountIdOf(u)).map((r) => serializeSanction(r));
}
/** Resumen para la ficha (staff y policía): warns activos. */
export function sanctionSummary(u) {
  const rows = db.prepare('SELECT type FROM sanctions WHERE user_id = ? AND revoked_at IS NULL').all(accountIdOf(u));
  return { active: rows.length, warns: rows.filter((r) => r.type === 'warn').length, avisos: rows.filter((r) => r.type === 'aviso').length, graves: rows.filter((r) => r.type === 'grave').length };
}

const ticketRow = (id) => db.prepare('SELECT * FROM tickets WHERE id = ?').get(Number(id));
const serializeTicket = (t, { staff = false, messages = false } = {}) => {
  const last = db.prepare('SELECT * FROM ticket_messages WHERE ticket_id = ? ORDER BY id DESC LIMIT 1').get(t.id);
  return {
    id: t.id, subject: t.subject, category: t.category, categoryName: TICKET_CATEGORIES[t.category] || t.category, status: t.status,
    createdAt: t.created_at, updatedAt: t.updated_at, closedAt: t.closed_at,
    lastFromStaff: !!last?.staff, lastText: last ? last.body.slice(0, 120) : '',
    ...(staff ? { person: who(t.user_id) } : {}),
    ...(messages ? { messages: db.prepare('SELECT * FROM ticket_messages WHERE ticket_id = ? ORDER BY id').all(t.id).map((m) => ({ id: m.id, label: m.label, staff: !!m.staff, body: m.body, createdAt: m.created_at, mine: m.user_id === t.user_id })) } : {}),
  };
};
const addMessage = (t, u, body, staff) => {
  const now = Date.now();
  db.prepare('INSERT INTO ticket_messages (ticket_id, user_id, label, staff, body, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(t.id, accountIdOf(u), staff ? staffLabel(u) : rpName(u), staff ? 1 : 0, body, now);
  db.prepare('UPDATE tickets SET updated_at = ? WHERE id = ?').run(now, t.id);
};

/* ---------- Jugador: Soporte (PDA) ---------- */
export const support = express.Router();
support.use('/support', requireAuth, requireRegistered, (req, res, next) => { if (req.method !== 'GET') res.locals.saveNow = true; next(); });

support.get('/support', (req, res) => {
  const acc = accountIdOf(req.user);
  res.json({
    categories: TICKET_CATEGORIES,
    tickets: db.prepare('SELECT * FROM tickets WHERE user_id = ? ORDER BY status = \'abierto\' DESC, updated_at DESC LIMIT 50').all(acc).map((t) => serializeTicket(t)),
    sanctions: sanctionsOf(req.user),
  });
});

support.post('/support/tickets', (req, res) => {
  const acc = accountIdOf(req.user);
  const category = TICKET_CATEGORIES[req.body?.category] ? req.body.category : null;
  if (!category) throw bad('Elige de qué va el ticket.');
  const subject = str(req.body?.subject, { min: 4, max: 80, field: 'Asunto' });
  const body = text(req.body?.body, { max: 1500, field: 'Mensaje', required: true });
  if (body.length < 10) throw bad('Cuéntalo un poco más (mínimo 10 letras).');
  const open = db.prepare("SELECT COUNT(*) AS n FROM tickets WHERE user_id = ? AND status = 'abierto'").get(acc).n;
  if (open >= MAX_OPEN_TICKETS) throw bad(`Ya tienes ${open} tickets abiertos. Espera a que el staff los conteste o cierra alguno.`);
  const now = Date.now();
  const id = Number(db.prepare('INSERT INTO tickets (user_id, subject, category, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(acc, subject, category, now, now).lastInsertRowid);
  const t = ticketRow(id);
  addMessage(t, req.user, body, false);
  log(req.user, 'ticket_abierto', null, `#${id} · ${TICKET_CATEGORIES[category]} · ${subject}`);
  toStaff('ticket:new', { id, subject, category: TICKET_CATEGORIES[category], who: rpName(req.user) });
  res.json(serializeTicket(ticketRow(id), { messages: true }));
});

const myTicket = (req) => {
  const t = ticketRow(req.params.id);
  if (!t || t.user_id !== accountIdOf(req.user)) throw new HttpError(404, 'Ticket no encontrado.');
  return t;
};
support.get('/support/tickets/:id', (req, res) => res.json(serializeTicket(myTicket(req), { messages: true })));

support.post('/support/tickets/:id/messages', (req, res) => {
  const t = myTicket(req);
  if (t.status !== 'abierto') throw bad('Este ticket está cerrado. Abre otro si lo necesitas.');
  const body = text(req.body?.body, { max: 1500, field: 'Mensaje', required: true });
  addMessage(t, req.user, body, false);
  toStaff('ticket:msg', { id: t.id, subject: t.subject, who: rpName(req.user) });
  res.json(serializeTicket(ticketRow(t.id), { messages: true }));
});

support.post('/support/tickets/:id/close', (req, res) => {
  const t = myTicket(req);
  if (t.status === 'abierto') {
    db.prepare("UPDATE tickets SET status = 'cerrado', closed_at = ?, closed_by = ? WHERE id = ?").run(Date.now(), accountIdOf(req.user), t.id);
    toStaff('ticket:msg', { id: t.id, subject: t.subject, who: rpName(req.user), closed: true });
  }
  res.json(serializeTicket(ticketRow(t.id), { messages: true }));
});

/* ---------- Staff ---------- */
export const staff = express.Router();
staff.use(requireAuth, requireAdmin, (req, res, next) => { if (req.method !== 'GET') res.locals.saveNow = true; next(); });

// Tickets
staff.get('/tickets', (req, res) => {
  const rows = db.prepare("SELECT * FROM tickets ORDER BY status = 'abierto' DESC, updated_at DESC LIMIT 200").all();
  res.json({ categories: TICKET_CATEGORIES, open: rows.filter((t) => t.status === 'abierto').length, tickets: rows.map((t) => serializeTicket(t, { staff: true })) });
});
const anyTicket = (req) => { const t = ticketRow(req.params.id); if (!t) throw new HttpError(404, 'Ticket no encontrado.'); return t; };
staff.get('/tickets/:id', (req, res) => {
  const t = anyTicket(req);
  const u = q.user(t.user_id);
  res.json({ ...serializeTicket(t, { staff: true, messages: true }), sanctions: u ? sanctionSummary(u) : null });
});
staff.post('/tickets/:id/messages', (req, res) => {
  const t = anyTicket(req);
  const body = text(req.body?.body, { max: 1500, field: 'Mensaje', required: true });
  if (t.status !== 'abierto') db.prepare("UPDATE tickets SET status = 'abierto', closed_at = NULL, closed_by = NULL WHERE id = ?").run(t.id);
  addMessage(t, req.user, body, true);
  log(req.user, 'ticket_respondido', q.user(t.user_id), `#${t.id} · ${t.subject}`);
  const acc = q.user(t.user_id);
  if (acc) sendToAccount(acc, 'ticket:reply', { id: t.id, subject: t.subject, by: staffLabel(req.user), text: body.slice(0, 140) });
  toStaff('ticket:update', { id: t.id });
  res.json(serializeTicket(ticketRow(t.id), { staff: true, messages: true }));
});
staff.post('/tickets/:id/close', (req, res) => {
  const t = anyTicket(req);
  const reopen = !!req.body?.reopen;
  if (reopen) db.prepare("UPDATE tickets SET status = 'abierto', closed_at = NULL, closed_by = NULL WHERE id = ?").run(t.id);
  else if (t.status === 'abierto') {
    db.prepare("UPDATE tickets SET status = 'cerrado', closed_at = ?, closed_by = ? WHERE id = ?").run(Date.now(), accountIdOf(req.user), t.id);
    const acc = q.user(t.user_id);
    if (acc) sendToAccount(acc, 'ticket:reply', { id: t.id, subject: t.subject, by: staffLabel(req.user), closed: true });
    log(req.user, 'ticket_cerrado', acc, `#${t.id} · ${t.subject}`);
  }
  toStaff('ticket:update', { id: t.id });
  res.json(serializeTicket(ticketRow(t.id), { staff: true, messages: true }));
});

// Sanciones
staff.get('/sanctions', (req, res) => {
  const rows = db.prepare('SELECT * FROM sanctions ORDER BY id DESC LIMIT 200').all();
  res.json({ types: SANCTION_TYPES, sanctions: rows.map((r) => serializeSanction(r, { staff: true })) });
});
staff.get('/sanctions/user/:id', (req, res) => {
  const u = q.user(String(req.params.id));
  if (!u) throw new HttpError(404, 'Jugador no encontrado.');
  res.json({ types: SANCTION_TYPES, summary: sanctionSummary(u), sanctions: db.prepare('SELECT * FROM sanctions WHERE user_id = ? ORDER BY id DESC').all(accountIdOf(u)).map((r) => serializeSanction(r, { staff: true })) });
});
staff.post('/sanctions', asyncRoute(async (req, res) => {
  const u = q.user(String(req.body?.userId || ''));
  if (!u) throw new HttpError(404, 'Jugador no encontrado.');
  if (accountIdOf(u) === accountIdOf(req.user)) throw bad('No puedes sancionarte a ti mismo.');
  const tp = permsOf(u);
  if (tp.mainOwner) throw new HttpError(403, 'No se puede sancionar al propietario principal.');
  if (tp.admin && !req.perms.owner) throw new HttpError(403, 'A otro moderador solo le puede sancionar un dueño.');
  const type = SANCTION_TYPES[req.body?.type] ? req.body.type : null;
  if (!type) throw bad('Elige el tipo de sanción.');
  const reason = text(req.body?.reason, { max: 500, field: 'Motivo', required: true });
  if (reason.length < 5) throw bad('Escribe el motivo de la sanción.');
  const now = Date.now();
  const id = Number(db.prepare('INSERT INTO sanctions (user_id, char_id, target_label, type, reason, by_id, by_label, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(accountIdOf(u), u.id, rpName(u), type, reason, accountIdOf(req.user), staffLabel(req.user), now).lastInsertRowid);
  log(req.user, 'sancion', u, `${SANCTION_TYPES[type]} · ${reason}`);
  sendToAccount(u, 'sanction:new', { id, type, typeName: SANCTION_TYPES[type], reason, by: staffLabel(req.user) });
  // Opcional: también un :pm en el juego.
  let pm = null;
  if (req.body?.pm && u.roblox && erlcConfigured()) {
    try { const rc = await runCommand(`:pm ${u.roblox} ${clean(`[Staff] ${SANCTION_TYPES[type]}: ${reason}`, 180)}`); pm = rc.sent ? true : { manual: rc.command }; } catch (e) { if (!(e instanceof ErlcError)) throw e; pm = e.message; }
  }
  const r = db.prepare('SELECT * FROM sanctions WHERE id = ?').get(id);
  res.json({ sanction: serializeSanction(r, { staff: true }), summary: sanctionSummary(u), pm });
}));
staff.post('/sanctions/:id/revoke', (req, res) => {
  const r = db.prepare('SELECT * FROM sanctions WHERE id = ?').get(Number(req.params.id));
  if (!r) throw new HttpError(404, 'Sanción no encontrada.');
  if (!r.revoked_at) {
    db.prepare('UPDATE sanctions SET revoked_at = ?, revoked_by = ?, revoked_label = ? WHERE id = ?').run(Date.now(), accountIdOf(req.user), staffLabel(req.user), r.id);
    const u = q.user(r.user_id);
    log(req.user, 'sancion_retirada', u, `${SANCTION_TYPES[r.type] || r.type} · ${r.reason}`);
    if (u) sendToAccount(u, 'sanction:new', { id: r.id, revoked: true, typeName: SANCTION_TYPES[r.type] || r.type, reason: r.reason, by: staffLabel(req.user) });
  }
  res.json(serializeSanction(db.prepare('SELECT * FROM sanctions WHERE id = ?').get(r.id), { staff: true }));
});

// Vigilancia de ER:LC: horas jugadas y suplantaciones
staff.get('/watch', (req, res) => {
  const pt = playtimeList();
  const names = pt.map((r) => r.name.toLowerCase());
  const users = names.length ? db.prepare(`SELECT * FROM users WHERE registered = 1 AND lower(roblox) IN (${names.map(() => '?').join(',')})`).all(...names) : [];
  const byName = new Map(users.map((u) => [u.roblox.toLowerCase(), u]));
  const imp = db.prepare('SELECT * FROM impersonations ORDER BY last_at DESC LIMIT 100').all();
  res.json({
    configured: erlcConfigured(),
    playtime: pt.map((r) => { const u = byName.get(r.name.toLowerCase()); return { ...r, teamName: r.lastTeam ? teamOf(r.lastTeam).name : null, person: u ? { id: u.id, name: rpName(u), avatar: avatarUrl(u), job: personSummary(u).job } : null }; }),
    impostors: imp.map((r) => ({
      id: r.id, name: r.name, team: r.team, teamName: teamOf(r.team).name, teamColor: teamOf(r.team).color, reason: r.reason,
      firstAt: r.first_at, lastAt: r.last_at, active: Date.now() - r.last_at < 3 * 60 * 1000,
      handled: !!r.handled_at, handledAt: r.handled_at, handledBy: r.handled_label,
      person: r.user_id && q.user(r.user_id) ? { id: r.user_id, name: rpName(q.user(r.user_id)) } : null,
    })),
  });
});
staff.post('/watch/impostors/:id', asyncRoute(async (req, res) => {
  const r = db.prepare('SELECT * FROM impersonations WHERE id = ?').get(Number(req.params.id));
  if (!r) throw new HttpError(404, 'Aviso no encontrado.');
  const action = req.body?.action === 'warn' ? 'warn' : 'ok';
  let pm = null;
  if (action === 'warn') {
    if (!erlcConfigured()) throw bad('El servidor de ER:LC no está conectado.');
    try {
      const rc = await runCommand(`:pm ${r.name} ${clean(`[Staff] No puedes estar en ${teamOf(r.team).name} sin ese puesto en la tablet. Cámbiate de equipo o habla con un moderador.`, 180)}`);
      pm = rc.sent ? true : { manual: rc.command };
    } catch (e) { if (!(e instanceof ErlcError)) throw e; throw new HttpError(e.code === 'rate' ? 429 : 503, e.message); }
  }
  const label = `${staffLabel(req.user)}${action === 'warn' ? (pm === true ? ' (avisado en el juego)' : ' (aviso para pegar en el juego)') : ''}`;
  db.prepare('UPDATE impersonations SET handled_at = ?, handled_by = ?, handled_label = ? WHERE id = ?').run(Date.now(), accountIdOf(req.user), label, r.id);
  log(req.user, 'suplantacion_revisada', r.user_id ? q.user(r.user_id) : null, `${r.name} · ${teamOf(r.team).name} · ${action === 'warn' ? 'avisado' : 'revisado'}`);
  toStaff('erlc:impostor-update', { id: r.id });
  res.json({ ok: true, pm });
}));

