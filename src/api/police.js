import express from 'express';
import { rules, BREATH } from '../config.js';
import { db, q, wantedInfo, log, rpName } from '../db.js';
import { requireAuth, requirePolice, requireAdmin } from '../auth.js';
import { toPolice, sendTo } from '../events.js';
import { str, text, int, bad, HttpError, avatarUrl } from '../util.js';
import { dniOf, personSummary, officerLabel } from './common.js';
import { notifyWantedChange } from './wanted.js';
import { licenseOf, pointsHistory, removePoints, restoreLicense } from '../license.js';
import { complaintsAgainst } from './complaints.js';
import { serializeVehicle as serializeOwnVehicle, serializeLicense, vehicleByPlate, plateKey } from './assets.js';

export const police = express.Router();
police.use(requireAuth, requirePolice);

const fmt = (n) => new Intl.NumberFormat('es-ES').format(n) + ' €';
const startOfDay = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };

function target(req) {
  const u = q.user(String(req.params.id));
  if (!u || !u.registered) throw new HttpError(404, 'Persona no encontrada.');
  return u;
}

const WANTED_SQL = `SELECT * FROM (
  SELECT u.*, (SELECT COALESCE(SUM(f.amount), 0) FROM fines f WHERE f.user_id = u.id AND f.status = 'pendiente') AS unpaid_total
  FROM users u WHERE u.registered = 1
) WHERE wanted_manual = 1 OR unpaid_total > ?`;

/* ---------- Panel ---------- */
police.get('/stats', (_req, res) => {
  const recent = db.prepare(`
    SELECT 'multa' AS kind, id, user_id, officer_label, reason, amount AS value, created_at FROM fines
    UNION ALL SELECT 'arresto', id, user_id, officer_label, reason, months, created_at FROM arrests
    UNION ALL SELECT 'incautacion', id, user_id, officer_label, item || ' (' || reason || ')', quantity, created_at FROM seizures
    ORDER BY created_at DESC LIMIT 10`).all()
    .map((r) => {
      const u = q.user(r.user_id);
      return { ...r, person: u ? { id: u.id, name: rpName(u), avatar: avatarUrl(u), dni: u.dni } : null };
    });
  const today = startOfDay();
  res.json({
    activeAlerts: db.prepare("SELECT COUNT(*) AS n FROM alerts WHERE service = 'policia' AND status != 'cerrada'").get().n,
    wanted: db.prepare(WANTED_SQL).all(rules.wantedFineThreshold).length,
    vehicles: db.prepare("SELECT COUNT(*) AS n FROM wanted_vehicles WHERE status = 'activo'").get().n,
    citizens: db.prepare('SELECT COUNT(*) AS n FROM users WHERE registered = 1').get().n,
    finesToday: db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS total FROM fines WHERE created_at >= ?').get(today),
    arrestsToday: db.prepare('SELECT COUNT(*) AS n FROM arrests WHERE created_at >= ?').get(today).n,
    recent,
  });
});

/* ---------- Búsqueda de personas ---------- */
police.get('/search', (req, res) => {
  const term = String(req.query.q || '').trim().toLowerCase();
  let rows;
  if (!term) {
    rows = db.prepare('SELECT * FROM users WHERE registered = 1 ORDER BY last_name1, first_name LIMIT 200').all();
  } else {
    const like = `%${term.replace(/[%_]/g, '')}%`;
    rows = db.prepare(`SELECT * FROM users WHERE registered = 1 AND (
      lower(first_name || ' ' || last_name1 || ' ' || COALESCE(last_name2, '')) LIKE ?
      OR lower(dni) LIKE ? OR lower(roblox) LIKE ? OR lower(username) LIKE ? OR lower(display_name) LIKE ?
      OR id IN (SELECT user_id FROM vehicles WHERE plate_key LIKE ?))
      ORDER BY last_name1, first_name LIMIT 100`).all(like, like, like, like, like, `%${plateKey(term)}%`);
  }
  const key = plateKey(term);
  res.json(rows.map((u) => {
    const v = key.length >= 2 ? db.prepare('SELECT plate FROM vehicles WHERE user_id = ? AND plate_key LIKE ? LIMIT 1').get(u.id, `%${key}%`) : null;
    return personSummary(u, v ? { matchedPlate: v.plate } : {});
  }));
});

police.get('/person/:id', (req, res) => {
  const u = target(req);
  const finesQ = db.prepare('SELECT * FROM fines WHERE user_id = ? ORDER BY id DESC').all(u.id);
  const arrestsQ = db.prepare('SELECT * FROM arrests WHERE user_id = ? ORDER BY id DESC').all(u.id);
  const seizuresQ = db.prepare('SELECT * FROM seizures WHERE user_id = ? ORDER BY id DESC').all(u.id);
  const vehiclesQ = db.prepare('SELECT * FROM vehicles WHERE user_id = ? ORDER BY id DESC').all(u.id);
  const licensesQ = db.prepare("SELECT * FROM weapon_licenses WHERE user_id = ? ORDER BY status = 'activa' DESC, id DESC").all(u.id);
  res.json({
    vehicles: vehiclesQ.map((v) => serializeOwnVehicle(v)),
    licenses: licensesQ.map(serializeLicense),
    person: personSummary(u, { dniCard: dniOf(u), wantedBy: u.wanted_by, wantedAt: u.wanted_at }),
    license: licenseOf(u),
    points: pointsHistory(u.id),
    breath: breathHistory(u.id),
    complaints: complaintsAgainst(u.id),
    fines: finesQ,
    arrests: arrestsQ,
    seizures: seizuresQ,
    totals: {
      fines: finesQ.length,
      unpaid: finesQ.filter((f) => f.status === 'pendiente').reduce((s, f) => s + f.amount, 0),
      months: arrestsQ.reduce((s, a) => s + a.months, 0),
      arrests: arrestsQ.length,
      seizures: seizuresQ.length,
      vehicles: vehiclesQ.length,
      licenses: licensesQ.filter((l) => l.status === 'activa').length,
    },
  });
});

/* ---------- Multas, arrestos e incautaciones ---------- */
police.post('/person/:id/fines', (req, res) => {
  const u = target(req);
  if (u.id === req.user.id) throw bad('No puedes multarte a ti mismo.');
  const b = req.body || {};
  const amount = int(b.amount, { min: 1, max: rules.maxFine, field: 'Importe' });
  const reason = str(b.reason, { max: 120, field: 'Motivo' });
  const description = text(b.description, { max: 1000, field: 'Descripción' });
  const wasWanted = wantedInfo(u).wanted;
  const r = db.prepare('INSERT INTO fines (user_id, officer_id, officer_label, amount, reason, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(u.id, req.user.id, officerLabel(req.user), amount, reason, description, Date.now());
  log(req.user, 'multa', u, `${fmt(amount)} · ${reason}`);
  sendTo(u.id, 'me:update', { message: `Has recibido una multa de ${fmt(amount)}: ${reason}`, kind: 'warning' });
  toPolice('record:new', { personId: u.id });
  notifyWantedChange(u.id, wasWanted, req.user);
  res.json({ id: Number(r.lastInsertRowid) });
});

/** Quitar puntos del carnet. Al llegar a 0: carnet retirado y multa para recuperarlo. */
police.post('/person/:id/points', (req, res) => {
  const u = target(req);
  if (u.id === req.user.id) throw bad('No puedes quitarte puntos a ti mismo.');
  const b = req.body || {};
  const points = int(b.points, { min: 1, max: rules.licensePoints, field: 'Puntos' });
  const reason = str(b.reason, { max: 120, field: 'Motivo' });
  const wasWanted = wantedInfo(u).wanted;
  const out = removePoints(req.user, officerLabel(req.user), u, points, reason);
  if (out.fineId) notifyWantedChange(u.id, wasWanted, req.user);
  res.locals.saveNow = true;
  res.json(out);
});

/* ---------- Control de alcoholemia ---------- */
const breathTier = (value) => [...BREATH.tiers].reverse().find((t) => value >= t.from) || BREATH.tiers[0];
const mgl = (v) => `${v.toFixed(2).replace('.', ',')} mg/l`;
/** Tasa «al soplar»: casi siempre baja, a veces positiva. */
function randomBreath() {
  const r = Math.random();
  const [a, b] = r < 0.6 ? [0, 0.14] : r < 0.82 ? [0.15, 0.5] : r < 0.93 ? [0.51, 0.6] : [0.61, 1.1];
  return Math.round((a + Math.random() * (b - a)) * 100) / 100;
}
const serializeBreath = (r) => ({
  id: r.id, value: r.value, refused: !!r.refused, result: r.result, fine: r.fine, points: r.points,
  fineId: r.fine_id, officerLabel: r.officer_label, createdAt: r.created_at,
});
function breathHistory(userId) {
  return db.prepare('SELECT * FROM breath_tests WHERE user_id = ? ORDER BY id DESC LIMIT 50').all(userId).map(serializeBreath);
}

police.post('/person/:id/breath', (req, res) => {
  const u = target(req);
  if (u.id === req.user.id) throw bad('No puedes hacerte la prueba a ti mismo.');
  const b = req.body || {};
  const mode = ['random', 'manual', 'refused'].includes(b.mode) ? b.mode : 'random';
  let value = null;
  if (mode === 'manual') {
    value = Number(String(b.value ?? '').replace(',', '.'));
    if (!Number.isFinite(value) || value < 0 || value > BREATH.max) throw bad(`Pon una tasa entre 0 y ${String(BREATH.max).replace('.', ',')} mg/l.`);
    value = Math.round(value * 100) / 100;
  } else if (mode === 'random') value = randomBreath();
  const tier = mode === 'refused' ? BREATH.refused : breathTier(value);
  const label = officerLabel(req.user);
  const wasWanted = wantedInfo(u).wanted;
  const now = Date.now();
  let fineId = null, removed = 0, license = licenseOf(u);
  if (tier.fine > 0) {
    const reason = mode === 'refused' ? 'Negativa a realizar la prueba de alcoholemia' : `Alcoholemia positiva: ${mgl(value)}`;
    const r = db.prepare("INSERT INTO fines (user_id, officer_id, officer_label, amount, reason, description, created_at, kind) VALUES (?, ?, ?, ?, ?, ?, ?, 'alcohol')")
      .run(u.id, req.user.id, label, tier.fine, reason, `${tier.label}. Control de alcoholemia realizado por ${label}.`, now);
    fineId = Number(r.lastInsertRowid);
    sendTo(u.id, 'me:update', { message: `Multa de ${fmt(tier.fine)}: ${reason}`, kind: 'danger' });
    if (tier.points > 0 && !license.suspended) {
      const out = removePoints(req.user, label, u, tier.points, mode === 'refused' ? 'Negativa a la prueba de alcoholemia' : `Alcoholemia ${mgl(value)}`);
      removed = out.removed; license = out.license;
    }
  } else {
    sendTo(u.id, 'me:update', { message: `Control de alcoholemia: negativo (${mgl(value)}).`, kind: 'success' });
  }
  const r = db.prepare('INSERT INTO breath_tests (user_id, officer_id, officer_label, value, refused, result, fine_id, fine, points, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(u.id, req.user.id, label, value, mode === 'refused' ? 1 : 0, tier.key, fineId, tier.fine, removed, now);
  log(req.user, 'alcoholemia', u, `${mode === 'refused' ? 'Se niega' : mgl(value)} · ${tier.label}${tier.fine ? ` · ${fmt(tier.fine)}` : ''}${removed ? ` · −${removed} pts` : ''}`);
  toPolice('record:new', { personId: u.id });
  if (fineId) notifyWantedChange(u.id, wasWanted, req.user);
  res.locals.saveNow = true;
  res.json({ test: serializeBreath(db.prepare('SELECT * FROM breath_tests WHERE id = ?').get(Number(r.lastInsertRowid))), tier, license, removed });
});

police.post('/person/:id/arrests', (req, res) => {
  const u = target(req);
  if (u.id === req.user.id) throw bad('No puedes arrestarte a ti mismo.');
  const b = req.body || {};
  const months = int(b.months, { min: 1, max: rules.maxArrestMonths, field: 'Meses' });
  const reason = str(b.reason, { max: 160, field: 'Motivo' });
  const description = text(b.description, { max: 1500, field: 'Descripción', required: true });
  const r = db.prepare('INSERT INTO arrests (user_id, officer_id, officer_label, months, reason, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(u.id, req.user.id, officerLabel(req.user), months, reason, description, Date.now());
  log(req.user, 'arresto', u, `${months} meses · ${reason}`);
  sendTo(u.id, 'me:update', { message: `Has sido arrestado: ${months} meses · ${reason}`, kind: 'danger' });
  toPolice('record:new', { personId: u.id });
  res.json({ id: Number(r.lastInsertRowid) });
});

police.post('/person/:id/seizures', (req, res) => {
  const u = target(req);
  const b = req.body || {};
  const item = str(b.item, { max: 80, field: 'Artículo' });
  const quantity = int(b.quantity ?? 1, { min: 1, max: 100000, field: 'Cantidad' });
  const reason = str(b.reason, { max: 120, field: 'Motivo' });
  const description = text(b.description, { max: 1000, field: 'Descripción' });
  const r = db.prepare('INSERT INTO seizures (user_id, officer_id, officer_label, item, quantity, reason, description, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(u.id, req.user.id, officerLabel(req.user), item, quantity, reason, description, Date.now());
  log(req.user, 'incautacion', u, `${quantity}x ${item} · ${reason}`);
  sendTo(u.id, 'me:update', { message: `Se te ha incautado: ${quantity}x ${item}`, kind: 'warning' });
  toPolice('record:new', { personId: u.id });
  res.json({ id: Number(r.lastInsertRowid) });
});

/* ---------- Busca y captura ---------- */
police.get('/wanted', (_req, res) => {
  const rows = db.prepare(WANTED_SQL + ' ORDER BY COALESCE(wanted_at, 0) DESC, unpaid_total DESC').all(rules.wantedFineThreshold);
  res.json(rows.map((u) => personSummary(u, { wantedBy: u.wanted_by, wantedAt: u.wanted_at })));
});

police.post('/person/:id/wanted', (req, res) => {
  const u = target(req);
  const active = !!req.body?.active;
  const wasWanted = wantedInfo(u).wanted;
  if (active) {
    const reason = str(req.body?.reason, { max: 200, field: 'Motivo' });
    db.prepare('UPDATE users SET wanted_manual = 1, wanted_reason = ?, wanted_by = ?, wanted_at = ? WHERE id = ?')
      .run(reason, officerLabel(req.user), Date.now(), u.id);
    if (wasWanted) toPolice('wanted:new', { person: personSummary(q.user(u.id)), reason });
  } else {
    db.prepare('UPDATE users SET wanted_manual = 0, wanted_reason = NULL, wanted_by = NULL, wanted_at = NULL WHERE id = ?').run(u.id);
  }
  log(req.user, active ? 'orden_busca_captura' : 'retirar_busca_captura', u, req.body?.reason || null);
  notifyWantedChange(u.id, wasWanted, req.user);
  res.json({ ok: true, wanted: wantedInfo(q.user(u.id)) });
});

/* ---------- Vehículos buscados ---------- */
const serializeVehicle = (v) => {
  const reg = v.plate ? vehicleByPlate(v.plate) : null;
  return { ...v, registered: reg ? serializeOwnVehicle(reg, { owner: true }) : null };
};

police.get('/vehicles', (req, res) => {
  const resolved = req.query.status === 'localizado';
  const rows = db.prepare(`SELECT * FROM wanted_vehicles WHERE status = ? ORDER BY ${resolved ? 'resolved_at' : 'created_at'} DESC LIMIT 100`)
    .all(resolved ? 'localizado' : 'activo');
  res.json(rows.map(serializeVehicle));
});

police.post('/vehicles', (req, res) => {
  const b = req.body || {};
  const plate = String(b.plate || '').toUpperCase().replace(/[^A-Z0-9 -]/g, '').replace(/\s+/g, ' ').trim().slice(0, 10);
  const model = str(b.model || '', { max: 40, field: 'Modelo / tipo', required: false });
  const color = str(b.color || '', { max: 30, field: 'Color', required: false });
  const reason = str(b.reason, { max: 200, field: 'Motivo' });
  if (!plate && !model) throw bad('Pon al menos la matrícula o el tipo de vehículo.');
  const r = db.prepare('INSERT INTO wanted_vehicles (plate, model, color, reason, officer_id, officer_label, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(plate || null, model || null, color || null, reason, req.user.id, officerLabel(req.user), Date.now());
  const v = serializeVehicle(db.prepare('SELECT * FROM wanted_vehicles WHERE id = ?').get(r.lastInsertRowid));
  toPolice('vehicle:new', v);
  log(req.user, 'vehiculo_buscado', null, [plate, model, color].filter(Boolean).join(' · ') + ` · ${reason}`);
  res.json(v);
});

police.post('/vehicles/:id/resolve', (req, res) => {
  const v = db.prepare('SELECT * FROM wanted_vehicles WHERE id = ?').get(Number(req.params.id));
  if (!v) throw new HttpError(404, 'Vehículo no encontrado.');
  if (v.status !== 'activo') throw bad('Este vehículo ya estaba localizado.');
  db.prepare("UPDATE wanted_vehicles SET status = 'localizado', resolved_at = ?, resolved_by = ? WHERE id = ?")
    .run(Date.now(), officerLabel(req.user), v.id);
  const fresh = serializeVehicle(db.prepare('SELECT * FROM wanted_vehicles WHERE id = ?').get(v.id));
  toPolice('vehicle:update', fresh);
  log(req.user, 'vehiculo_localizado', null, [v.plate, v.model, v.color].filter(Boolean).join(' · '));
  res.json(fresh);
});

/* ---------- Correcciones (solo administración) ---------- */
police.post('/fines/:id/annul', requireAdmin, (req, res) => {
  const f = db.prepare('SELECT * FROM fines WHERE id = ?').get(Number(req.params.id));
  if (!f) throw new HttpError(404, 'Multa no encontrada.');
  if (f.status !== 'pendiente') throw bad('Solo se pueden anular multas pendientes.');
  const u = q.user(f.user_id);
  const wasWanted = wantedInfo(u).wanted;
  db.prepare("UPDATE fines SET status = 'anulada' WHERE id = ?").run(f.id);
  log(req.user, 'multa_anulada', u, `#${f.id} · ${fmt(f.amount)} · ${f.reason}`);
  if (f.kind === 'carnet') restoreLicense(u.id, `Multa #${f.id} anulada por la administración`, req.user);
  sendTo(u.id, 'me:update', { message: `Se ha anulado tu multa de ${fmt(f.amount)}`, kind: 'success' });
  notifyWantedChange(u.id, wasWanted, req.user);
  res.json({ ok: true });
});

for (const [table, label] of [['arrests', 'arresto'], ['seizures', 'incautacion'], ['fines', 'multa']]) {
  police.delete(`/${table}/:id`, requireAdmin, (req, res) => {
    const row = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(Number(req.params.id));
    if (!row) throw new HttpError(404, 'Registro no encontrado.');
    const u = q.user(row.user_id);
    const wasWanted = wantedInfo(u).wanted;
    db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(row.id);
    if (table === 'fines' && row.kind === 'carnet' && row.status === 'pendiente') restoreLicense(u.id, `Multa #${row.id} borrada por la administración`, req.user);
    log(req.user, `${label}_borrado`, u, `#${row.id} · ${row.reason}`);
    if (table === 'fines') notifyWantedChange(u.id, wasWanted, req.user);
    res.json({ ok: true });
  });
}
