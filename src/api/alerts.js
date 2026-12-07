import express from 'express';
import { SERVICES } from '../config.js';
import { db, q, log, rpName } from '../db.js';
import { requireAuth } from '../auth.js';
import { toService, sendTo } from '../events.js';
import { bad, HttpError, avatarUrl } from '../util.js';
import { officerLabel } from './common.js';

export function serializeAlert(a) {
  const caller = a.user_id ? q.user(a.user_id) : null;
  return {
    id: a.id,
    service: a.service,
    location: a.location,
    message: a.message,
    status: a.status,
    createdAt: a.created_at,
    updatedAt: a.updated_at,
    assignedTo: a.assigned_to,
    assignedLabel: a.assigned_label,
    caller: caller ? { id: caller.id, name: rpName(caller), avatar: avatarUrl(caller), dni: caller.dni, roblox: caller.roblox } : null,
  };
}

export const alerts = express.Router();
alerts.use(requireAuth, (req, res, next) => (req.perms?.services?.length ? next() : res.status(403).json({ error: 'Acceso restringido a los servicios.' })));

alerts.get('/', (req, res) => {
  let services = req.perms.services;
  // ?service=bomberos o ?service=bomberos,sanitarios (solo los que puede ver).
  if (req.query.service) services = String(req.query.service).split(',').filter((k) => services.includes(k));
  if (!services.length) return res.json([]);
  const closed = req.query.status === 'closed';
  const marks = services.map(() => '?').join(',');
  const rows = db.prepare(
    `SELECT * FROM alerts WHERE service IN (${marks}) AND status ${closed ? "= 'cerrada'" : "!= 'cerrada'"}
     ORDER BY ${closed ? 'updated_at DESC' : "CASE status WHEN 'pendiente' THEN 0 ELSE 1 END, created_at DESC"} LIMIT 100`,
  ).all(...services);
  res.json(rows.map(serializeAlert));
});

alerts.post('/:id/status', (req, res) => {
  const a = db.prepare('SELECT * FROM alerts WHERE id = ?').get(Number(req.params.id));
  if (!a) throw new HttpError(404, 'Aviso no encontrado.');
  if (!req.perms.services.includes(a.service)) throw new HttpError(403, 'Este aviso no es de tu servicio.');
  const status = String(req.body?.status || '');
  if (!['pendiente', 'en_curso', 'cerrada'].includes(status)) throw bad('Estado no válido.');
  const now = Date.now();
  if (status === 'en_curso') {
    db.prepare('UPDATE alerts SET status = ?, assigned_to = ?, assigned_label = ?, updated_at = ? WHERE id = ?')
      .run(status, req.user.id, officerLabel(req.user), now, a.id);
  } else if (status === 'pendiente') {
    db.prepare('UPDATE alerts SET status = ?, assigned_to = NULL, assigned_label = NULL, updated_at = ? WHERE id = ?').run(status, now, a.id);
  } else {
    db.prepare('UPDATE alerts SET status = ?, updated_at = ? WHERE id = ?').run(status, now, a.id);
  }
  const fresh = serializeAlert(db.prepare('SELECT * FROM alerts WHERE id = ?').get(a.id));
  toService(a.service, 'alert:update', fresh);
  if (a.user_id && status !== a.status) {
    const msg = status === 'en_curso'
      ? `${SERVICES[a.service].name}: una unidad va en camino a tu aviso.`
      : status === 'cerrada' ? `${SERVICES[a.service].name}: tu aviso se ha cerrado.` : null;
    if (msg) sendTo(a.user_id, 'me:update', { message: msg, kind: 'info' });
  }
  log(req.user, `aviso_${status}`, null, `#${a.id} · ${a.location}`);
  res.json(fresh);
});
