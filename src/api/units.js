// Personal de servicio: lista de agentes / bomberos / sanitarios / gruistas de cada zona
// y el estado que cada uno se pone a sí mismo (disponible, ocupado o fuera de servicio).
import express from 'express';
import { FACTIONS } from '../config.js';
import { db, q, rpName } from '../db.js';
import { requireAuth, requireRegistered, needPerm } from '../auth.js';
import { toZone, onlineIds } from '../events.js';
import { bad, HttpError, avatarUrl } from '../util.js';
import { jobOf } from './common.js';

export const DUTY = { disponible: 'Disponible', ocupado: 'Ocupado', fuera: 'Fuera de servicio' };
const ORDER = { disponible: 0, ocupado: 1, fuera: 2 };
const ZONES = ['police', 'emergency', 'tow', 'hospital'];
// Si alguien se va sin ponerse «fuera de servicio», pasado este tiempo sin la tablet abierta se le muestra fuera.
const STALE_MS = 30 * 60 * 1000;

const zoneFactions = (zone) => Object.keys(FACTIONS).filter((k) => FACTIONS[k].zone === zone);

export function dutyOf(u, online) {
  let duty = DUTY[u.duty_status] ? u.duty_status : 'fuera';
  if (duty !== 'fuera' && !online.has(u.id) && Date.now() - (u.duty_at || 0) > STALE_MS) duty = 'fuera';
  return duty;
}

export function unitOf(u, online) {
  return {
    id: u.id,
    name: rpName(u),
    avatar: avatarUrl(u),
    roblox: u.roblox,
    job: jobOf(u),
    duty: dutyOf(u, online),
    dutyAt: u.duty_at || null,
    online: online.has(u.id),
  };
}

export const units = express.Router();

/** GET /units?zone=police -> todo el personal de esa zona con su estado. */
units.get('/units', requireAuth, needPerm((p, req) => !!p[String(req.query.zone)], 'No tienes acceso a esta zona.'), (req, res) => {
  const zone = String(req.query.zone || '');
  if (!ZONES.includes(zone)) throw bad('Zona no válida.');
  if (!req.perms[zone]) throw new HttpError(403, 'No tienes acceso a esta zona.');
  const factions = zoneFactions(zone);
  const online = onlineIds();
  const rows = factions.length
    ? db.prepare(`SELECT * FROM users WHERE registered = 1 AND banned = 0 AND faction IN (${factions.map(() => '?').join(',')})`).all(...factions)
    : [];
  const list = rows.map((u) => unitOf(u, online)).sort((a, b) => (
    (b.online - a.online) || (ORDER[a.duty] - ORDER[b.duty]) || (b.job.rank - a.job.rank) || a.name.localeCompare(b.name, 'es')
  ));
  res.json({ zone, units: list });
});

/** POST /my/duty {status} -> cada uno solo puede cambiar su propio estado. */
units.post('/my/duty', requireAuth, requireRegistered, needPerm((p) => p.joint || p.hospital, 'Solo el personal de servicio tiene estado de servicio.'), (req, res) => {
  const status = String(req.body?.status || '');
  if (!DUTY[status]) throw bad('Estado no válido.');
  const job = jobOf(req.user);
  if (!job.zone) throw new HttpError(403, 'Solo el personal de servicio (policía, emergencias, grúa u hospital) tiene estado de servicio.');
  const now = Date.now();
  db.prepare('UPDATE users SET duty_status = ?, duty_at = ? WHERE id = ?').run(status, now, req.user.id);
  const unit = unitOf(q.user(req.user.id), new Set([req.user.id]));
  toZone(job.zone, 'duty:update', unit);
  res.json(unit);
});
