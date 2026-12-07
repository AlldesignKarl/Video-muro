// Radio conjunta: los servicios (policía, bomberos, sanitarios y grúa) se piden ayuda entre ellos.
// Solo entra quien tiene uno de esos puestos; el resto de jugadores ni la ve.
import express from 'express';
import { FACTIONS, SERVICES, JOINT_HELP } from '../config.js';
import { db, q, rpName } from '../db.js';
import { requireAuth, requireRegistered } from '../auth.js';
import { toJoint } from '../events.js';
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
joint.use(requireAuth, requireRegistered, (req, res, next) => (req.perms?.joint ? next() : res.status(403).json({ error: 'La radio conjunta es solo para los servicios.' })));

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

