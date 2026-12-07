// Canal de cada cuerpo policial (CNP, Guardia Civil, Mossos y Policía Local).
// Cada agente solo entra en el de su cuerpo: tablón de mensajes, planes u operativos y su plantilla.
// Los avisos del 112 no van aquí: siguen siendo conjuntos para todos los cuerpos.
import express from 'express';
import { FACTIONS } from '../config.js';
import { db, q, rpName } from '../db.js';
import { requireAuth, requireRegistered, requirePolice } from '../auth.js';
import { toCorps, onlineIds } from '../events.js';
import { str, text, bad, HttpError, avatarUrl } from '../util.js';
import { jobOf } from './common.js';
import { unitOf } from './units.js';

// A partir de este rango (el 4.º de cada cuerpo: Inspector, Teniente, Sotsinspector...) se es mando.
export const COMMAND_RANK = 3;
const PLAN_STATUS = { planificado: 'Planificado', en_curso: 'En curso', terminado: 'Terminado', cancelado: 'Cancelado' };
const KEEP_POSTS = 150;
const KEEP_DONE_MS = 7 * 24 * 3600 * 1000;

export const corps = express.Router();
corps.use(requireAuth, requireRegistered, requirePolice);

const corpsOf = (u) => (FACTIONS[u.faction]?.zone === 'police' ? u.faction : null);
const isCommand = (req) => (req.user.rank || 0) >= COMMAND_RANK || req.perms.owner || req.perms.admin;
const ids = (r) => { try { return JSON.parse(r.going) || []; } catch { return []; } };

function mine(req) {
  const c = corpsOf(req.user);
  if (!c) throw new HttpError(403, 'No perteneces a ningún cuerpo policial.');
  return c;
}

function getPost(req, kind) {
  const r = db.prepare('SELECT * FROM corps_posts WHERE id = ? AND corps = ? AND kind = ?').get(Number(req.params.id), mine(req), kind);
  if (!r) throw new HttpError(404, kind === 'plan' ? 'Plan no encontrado.' : 'Mensaje no encontrado.');
  return r;
}

const canManage = (req, r) => r.user_id === req.user.id || isCommand(req);

function author(r) {
  const u = r.user_id ? q.user(r.user_id) : null;
  if (!u) return { id: null, name: r.author_label || 'Agente', avatar: null, rankName: '' };
  const j = jobOf(u);
  return { id: u.id, name: rpName(u), avatar: avatarUrl(u), rankName: j.rankName, command: (u.rank || 0) >= COMMAND_RANK };
}

function serialize(r) {
  const out = { id: r.id, kind: r.kind, author: author(r), body: r.body || '', pinned: !!r.pinned, createdAt: r.created_at, updatedAt: r.updated_at };
  if (r.kind === 'plan') {
    Object.assign(out, {
      title: r.title, place: r.place || '', startsAt: r.starts_at, status: r.status, statusName: PLAN_STATUS[r.status] || r.status,
      going: ids(r).map((id) => q.user(id)).filter(Boolean).map((u) => ({ id: u.id, name: rpName(u), avatar: avatarUrl(u), rankName: jobOf(u).rankName })),
    });
  }
  return out;
}

function cleanup(c) {
  const now = Date.now();
  db.prepare("DELETE FROM corps_posts WHERE corps = ? AND kind = 'plan' AND status IN ('terminado', 'cancelado') AND updated_at < ?").run(c, now - KEEP_DONE_MS);
  db.prepare(`DELETE FROM corps_posts WHERE corps = ? AND kind = 'aviso' AND pinned = 0 AND id NOT IN (
    SELECT id FROM corps_posts WHERE corps = ? AND kind = 'aviso' AND pinned = 0 ORDER BY created_at DESC LIMIT ${KEEP_POSTS})`).run(c, c);
}

const changed = (c, what, by) => toCorps(c, 'corps:update', { what, by: rpName(by), byId: by.id });

/** GET /corps -> todo el canal del cuerpo del agente. */
corps.get('/', (req, res) => {
  const c = mine(req);
  cleanup(c);
  const f = FACTIONS[c];
  const online = onlineIds();
  const members = db.prepare('SELECT * FROM users WHERE registered = 1 AND banned = 0 AND faction = ?').all(c)
    .map((u) => unitOf(u, online))
    .sort((a, b) => (b.job.rank - a.job.rank) || (b.online - a.online) || a.name.localeCompare(b.name, 'es'));
  const posts = db.prepare("SELECT * FROM corps_posts WHERE corps = ? AND kind = 'aviso' ORDER BY pinned DESC, created_at DESC LIMIT 60").all(c).map(serialize);
  const plans = db.prepare(`SELECT * FROM corps_posts WHERE corps = ? AND kind = 'plan'
    ORDER BY CASE status WHEN 'en_curso' THEN 0 WHEN 'planificado' THEN 1 ELSE 2 END, COALESCE(starts_at, created_at)`).all(c).map(serialize);
  res.json({
    corps: { key: c, name: f.name, short: f.short, color: f.color, logo: f.logo, ranks: f.ranks.map((r) => r.name), commandRank: COMMAND_RANK },
    command: isCommand(req),
    members, posts, plans,
  });
});

/* ---------- Tablón ---------- */
corps.post('/posts', (req, res) => {
  const c = mine(req);
  const body = text(req.body?.body, { max: 600, field: 'Mensaje', required: true });
  const pinned = req.body?.pinned && isCommand(req) ? 1 : 0;
  const now = Date.now();
  db.prepare(`INSERT INTO corps_posts (corps, kind, user_id, author_label, body, pinned, created_at, updated_at)
    VALUES (?, 'aviso', ?, ?, ?, ?, ?, ?)`).run(c, req.user.id, rpName(req.user), body, pinned, now, now);
  changed(c, pinned ? 'Nuevo aviso fijado en el tablón' : 'Nuevo mensaje en el tablón', req.user);
  res.json({ ok: true });
});

corps.post('/posts/:id/pin', (req, res) => {
  const r = getPost(req, 'aviso');
  if (!isCommand(req)) throw new HttpError(403, 'Solo los mandos pueden fijar mensajes.');
  db.prepare('UPDATE corps_posts SET pinned = ?, updated_at = ? WHERE id = ?').run(req.body?.pinned ? 1 : 0, Date.now(), r.id);
  changed(r.corps, null, req.user);
  res.json({ ok: true });
});

corps.delete('/posts/:id', (req, res) => {
  const r = getPost(req, 'aviso');
  if (!canManage(req, r)) throw new HttpError(403, 'Solo puede borrarlo quien lo escribió o un mando.');
  db.prepare('DELETE FROM corps_posts WHERE id = ?').run(r.id);
  changed(r.corps, null, req.user);
  res.json({ ok: true });
});

/* ---------- Planes y operativos ---------- */
function planFields(b) {
  const title = str(b.title, { max: 70, field: 'Nombre del plan' });
  const place = str(b.place || '', { max: 60, field: 'Lugar', required: false }) || null;
  const body = text(b.body, { max: 800, field: 'Detalles', required: false }) || null;
  let startsAt = null;
  if (b.startsAt) {
    startsAt = Number(b.startsAt);
    if (!Number.isFinite(startsAt) || startsAt < Date.now() - 30 * 24 * 3600 * 1000 || startsAt > Date.now() + 365 * 24 * 3600 * 1000) throw bad('Fecha y hora no válidas.');
  }
  return { title, place, body, startsAt };
}

corps.post('/plans', (req, res) => {
  const c = mine(req);
  const f = planFields(req.body || {});
  const now = Date.now();
  const open = db.prepare("SELECT COUNT(*) AS n FROM corps_posts WHERE corps = ? AND kind = 'plan' AND status IN ('planificado', 'en_curso')").get(c).n;
  if (open >= 30) throw bad('Hay 30 planes abiertos: termina o cancela alguno antes de crear más.');
  db.prepare(`INSERT INTO corps_posts (corps, kind, user_id, author_label, title, body, place, starts_at, status, going, created_at, updated_at)
    VALUES (?, 'plan', ?, ?, ?, ?, ?, ?, 'planificado', ?, ?, ?)`)
    .run(c, req.user.id, rpName(req.user), f.title, f.body, f.place, f.startsAt, JSON.stringify([req.user.id]), now, now);
  changed(c, `Nuevo plan: ${f.title}`, req.user);
  res.json({ ok: true });
});

corps.post('/plans/:id', (req, res) => {
  const r = getPost(req, 'plan');
  if (!canManage(req, r)) throw new HttpError(403, 'Solo puede cambiarlo quien lo creó o un mando.');
  const f = planFields(req.body || {});
  db.prepare('UPDATE corps_posts SET title = ?, body = ?, place = ?, starts_at = ?, updated_at = ? WHERE id = ?').run(f.title, f.body, f.place, f.startsAt, Date.now(), r.id);
  changed(r.corps, `Plan actualizado: ${f.title}`, req.user);
  res.json({ ok: true });
});

corps.post('/plans/:id/going', (req, res) => {
  const r = getPost(req, 'plan');
  if (['terminado', 'cancelado'].includes(r.status)) throw bad('Este plan ya ha terminado.');
  const list = ids(r).filter((id) => id !== req.user.id);
  if (req.body?.going !== false) list.push(req.user.id);
  db.prepare('UPDATE corps_posts SET going = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(list), Date.now(), r.id);
  changed(r.corps, null, req.user);
  res.json({ ok: true });
});

corps.post('/plans/:id/status', (req, res) => {
  const r = getPost(req, 'plan');
  const status = String(req.body?.status || '');
  if (!PLAN_STATUS[status]) throw bad('Estado no válido.');
  if (!canManage(req, r)) throw new HttpError(403, 'Solo puede cambiarlo quien lo creó o un mando.');
  db.prepare('UPDATE corps_posts SET status = ?, updated_at = ? WHERE id = ?').run(status, Date.now(), r.id);
  changed(r.corps, `${r.title}: ${PLAN_STATUS[status].toLowerCase()}`, req.user);
  res.json({ ok: true });
});

corps.delete('/plans/:id', (req, res) => {
  const r = getPost(req, 'plan');
  if (!canManage(req, r)) throw new HttpError(403, 'Solo puede borrarlo quien lo creó o un mando.');
  db.prepare('DELETE FROM corps_posts WHERE id = ?').run(r.id);
  changed(r.corps, null, req.user);
  res.json({ ok: true });
});
