// Hospital de Viladecans: tarjeta sanitaria, citas médicas e historial (informes).
// Los ciudadanos se sacan la tarjeta y piden cita; el personal del hospital las confirma,
// atiende a los pacientes y escribe los informes.
import express from 'express';
import { HOSPITAL, FACTIONS } from '../config.js';
import { db, q, tx, log, rpName } from '../db.js';
import { requireAuth, requireRegistered, needPerm } from '../auth.js';
import { sendTo, toZone } from '../events.js';
import { str, text, bad, HttpError, avatarUrl, randomInt } from '../util.js';
import { jobOf, officerLabel } from './common.js';

export const hospital = express.Router();

const SPECIALTIES = Object.fromEntries(HOSPITAL.specialties.map((s) => [s.id, s]));
const OPEN = ['pendiente', 'confirmada'];
const requireHospital = needPerm((p) => p.hospital, 'Acceso restringido al personal del Hospital de Viladecans.');
const rankOfStaff = (u) => jobOf(u).rank;
const rankName = (i) => FACTIONS.hospital?.ranks[i]?.name || 'de más rango';
function requireRank(req, min, what) {
  if (rankOfStaff(req.user) < min) throw new HttpError(403, `${what}: hace falta ser ${rankName(min)} o superior.`);
}

/* ---------- Tarjeta sanitaria ---------- */
const strip = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z]/g, '');
const two = (s) => (strip(s) + 'XX').slice(0, 2);

/** Código de la tarjeta, al estilo del CIP: letras de los apellidos, sexo, nacimiento y control. */
function cardNumber(u) {
  const b = new Date(u.birth_date || '');
  const ymd = Number.isNaN(b.getTime()) ? '000000'
    : String(b.getFullYear()).slice(2) + String(b.getMonth() + 1).padStart(2, '0') + String(b.getDate()).padStart(2, '0');
  const head = `${two(u.last_name1)}${two(u.last_name2 || u.first_name)}`;
  const sex = u.sex === 'F' ? '1' : '0';
  for (;;) {
    const n = `${head} ${sex} ${ymd} ${String(randomInt(0, 99)).padStart(2, '0')}${randomInt(0, 9)}`;
    if (!db.prepare('SELECT 1 FROM health_cards WHERE number = ?').get(n)) return n;
  }
}

function serializeCard(c) {
  if (!c) return null;
  return {
    number: c.number,
    bloodType: c.blood_type,
    allergies: c.allergies || '',
    conditions: c.conditions || '',
    medication: c.medication || '',
    contactName: c.contact_name || '',
    contactPhone: c.contact_phone || '',
    donor: !!c.donor,
    status: c.status,
    createdAt: c.created_at,
    updatedAt: c.updated_at,
  };
}
const cardOf = (userId) => db.prepare('SELECT * FROM health_cards WHERE user_id = ?').get(userId);

/** Datos médicos que se pueden escribir en la tarjeta (los envía el paciente o el hospital). */
function readCardForm(b, { blood = true } = {}) {
  const out = {
    allergies: str(b.allergies, { max: 120, field: 'Alergias', required: false }),
    conditions: str(b.conditions, { max: 160, field: 'Enfermedades', required: false }),
    medication: str(b.medication, { max: 160, field: 'Medicación', required: false }),
    contactName: str(b.contactName, { max: 40, field: 'Contacto de emergencia', required: false }),
    contactPhone: str(b.contactPhone, { max: 20, field: 'Teléfono de contacto', required: false }),
    donor: b.donor === true || b.donor === 'on' || b.donor === '1' || b.donor === 1,
  };
  if (out.contactPhone && !/^[0-9 +()-]{3,20}$/.test(out.contactPhone)) throw bad('Teléfono de contacto: solo números.');
  if (blood) {
    const bt = String(b.bloodType || '');
    if (!HOSPITAL.bloodTypes.includes(bt)) throw bad('Elige tu grupo sanguíneo.');
    out.bloodType = bt;
  }
  return out;
}

/* ---------- Citas e informes ---------- */
function patientOf(u) {
  if (!u) return null;
  return { id: u.id, name: rpName(u), dni: u.dni, avatar: avatarUrl(u), birthDate: u.birth_date, sex: u.sex, roblox: u.roblox || null };
}

function serializeAppointment(a, { patient = false } = {}) {
  const out = {
    id: a.id,
    specialty: a.specialty,
    specialtyName: SPECIALTIES[a.specialty]?.name || a.specialty,
    reason: a.reason,
    preferred: a.preferred || '',
    status: a.status,
    scheduledAt: a.scheduled_at || null,
    room: a.room || '',
    staffLabel: a.staff_label || null,
    staffId: a.staff_id || null,
    note: a.note || '',
    createdAt: a.created_at,
    updatedAt: a.updated_at,
  };
  if (patient) {
    const u = q.user(a.user_id);
    out.patient = patientOf(u);
    const c = cardOf(a.user_id);
    out.card = c ? { number: c.number, bloodType: c.blood_type, allergies: c.allergies || '', status: c.status } : null;
  }
  return out;
}

function serializeReport(r) {
  return {
    id: r.id,
    kind: r.kind,
    kindName: HOSPITAL.reportKinds[r.kind] || r.kind,
    specialty: r.specialty || null,
    specialtyName: SPECIALTIES[r.specialty]?.name || null,
    complaint: r.complaint || '',
    diagnosis: r.diagnosis,
    treatment: r.treatment || '',
    medication: r.medication || '',
    outcome: r.outcome || null,
    outcomeName: HOSPITAL.outcomes[r.outcome]?.name || null,
    staffLabel: r.staff_label,
    staffId: r.staff_id,
    appointmentId: r.appointment_id,
    createdAt: r.created_at,
  };
}

const appointmentsOf = (userId) => db.prepare('SELECT * FROM medical_appointments WHERE user_id = ? ORDER BY id DESC LIMIT 50').all(userId);
const reportsOf = (userId) => db.prepare('SELECT * FROM medical_reports WHERE user_id = ? ORDER BY id DESC LIMIT 100').all(userId);

/** Personal del hospital que se ha puesto disponible u ocupado. */
function onDuty() {
  return db.prepare(`SELECT COUNT(*) AS n FROM users WHERE registered = 1 AND banned = 0 AND faction = 'hospital' AND duty_status != 'fuera'`).get().n;
}

const fmtWhen = (ts) => new Date(ts).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/* =========================================================
   Ciudadano
   ========================================================= */
hospital.get('/me', requireAuth, requireRegistered, (req, res) => {
  const u = req.user;
  res.json({
    card: serializeCard(cardOf(u.id)),
    appointments: appointmentsOf(u.id).map((a) => serializeAppointment(a)),
    reports: reportsOf(u.id).map(serializeReport),
    onDuty: onDuty(),
  });
});

hospital.post('/card', requireAuth, requireRegistered, (req, res) => {
  const u = req.user;
  const f = readCardForm(req.body || {});
  const old = cardOf(u.id);
  if (old?.status === 'activa') throw bad('Ya tienes tarjeta sanitaria.');
  const now = Date.now();
  const number = old?.number || cardNumber(u);
  db.prepare(`INSERT INTO health_cards (user_id, number, blood_type, allergies, conditions, medication, contact_name, contact_phone, donor, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'activa', ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET blood_type = excluded.blood_type, allergies = excluded.allergies, conditions = excluded.conditions,
      medication = excluded.medication, contact_name = excluded.contact_name, contact_phone = excluded.contact_phone, donor = excluded.donor,
      status = 'activa', created_at = excluded.created_at, updated_at = excluded.updated_at`)
    .run(u.id, number, f.bloodType, f.allergies || null, f.conditions || null, f.medication || null, f.contactName || null, f.contactPhone || null, f.donor ? 1 : 0, now, now);
  log(u, 'tarjeta_sanitaria', u, number);
  res.locals.saveNow = true;
  res.json({ card: serializeCard(cardOf(u.id)) });
});

/** El paciente actualiza sus datos (el grupo sanguíneo solo lo cambia el hospital). */
hospital.post('/card/update', requireAuth, requireRegistered, (req, res) => {
  const u = req.user;
  const c = cardOf(u.id);
  if (!c || c.status !== 'activa') throw bad('Primero tienes que sacarte la tarjeta sanitaria.');
  const f = readCardForm(req.body || {}, { blood: false });
  db.prepare(`UPDATE health_cards SET allergies = ?, conditions = ?, medication = ?, contact_name = ?, contact_phone = ?, donor = ?, updated_at = ? WHERE user_id = ?`)
    .run(f.allergies || null, f.conditions || null, f.medication || null, f.contactName || null, f.contactPhone || null, f.donor ? 1 : 0, Date.now(), u.id);
  res.json({ card: serializeCard(cardOf(u.id)) });
});

hospital.post('/appointments', requireAuth, requireRegistered, (req, res) => {
  const u = req.user;
  const c = cardOf(u.id);
  if (!c || c.status !== 'activa') throw bad('Para pedir cita necesitas la tarjeta sanitaria.');
  const b = req.body || {};
  const sp = SPECIALTIES[String(b.specialty || '')];
  if (!sp) throw bad('Elige la especialidad.');
  const reason = text(b.reason, { max: 400, field: 'Motivo de la consulta', required: true });
  const preferred = str(b.preferred, { max: 60, field: 'Cuándo te va bien', required: false });
  const open = db.prepare(`SELECT COUNT(*) AS n FROM medical_appointments WHERE user_id = ? AND status IN ('pendiente', 'confirmada')`).get(u.id).n;
  if (open >= HOSPITAL.maxOpenAppointments) throw bad(`Ya tienes ${open} citas abiertas. Espera a que te atiendan o anula alguna.`);
  if (db.prepare(`SELECT 1 FROM medical_appointments WHERE user_id = ? AND specialty = ? AND status IN ('pendiente', 'confirmada')`).get(u.id, sp.id)) {
    throw bad(`Ya tienes una cita abierta de ${sp.name}.`);
  }
  const now = Date.now();
  const r = db.prepare(`INSERT INTO medical_appointments (user_id, specialty, reason, preferred, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'pendiente', ?, ?)`)
    .run(u.id, sp.id, reason, preferred || null, now, now);
  const a = db.prepare('SELECT * FROM medical_appointments WHERE id = ?').get(Number(r.lastInsertRowid));
  toZone('hospital', 'hospital:new', { id: a.id, patient: rpName(u), specialty: sp.name });
  res.locals.saveNow = true;
  res.json({ appointment: serializeAppointment(a) });
});

hospital.post('/appointments/:id/cancel', requireAuth, requireRegistered, (req, res) => {
  const a = db.prepare('SELECT * FROM medical_appointments WHERE id = ? AND user_id = ?').get(Number(req.params.id), req.user.id);
  if (!a) throw new HttpError(404, 'Cita no encontrada.');
  if (!OPEN.includes(a.status)) throw bad('Esta cita ya no se puede anular.');
  db.prepare(`UPDATE medical_appointments SET status = 'cancelada', note = ?, updated_at = ? WHERE id = ?`).run('Anulada por el paciente.', Date.now(), a.id);
  toZone('hospital', 'hospital:update', { id: a.id });
  res.json({ ok: true });
});

/* =========================================================
   Personal del hospital
   ========================================================= */
const staff = express.Router();
hospital.use('/staff', requireAuth, requireRegistered, requireHospital, staff);

const getAppointment = (id) => {
  const a = db.prepare('SELECT * FROM medical_appointments WHERE id = ?').get(Number(id));
  if (!a) throw new HttpError(404, 'Cita no encontrada.');
  return a;
};

/** GET /hospital/staff/appointments -> citas abiertas y las últimas cerradas. */
staff.get('/appointments', (req, res) => {
  const open = db.prepare(`SELECT * FROM medical_appointments WHERE status IN ('pendiente', 'confirmada')
    ORDER BY CASE status WHEN 'pendiente' THEN 0 ELSE 1 END, COALESCE(scheduled_at, created_at)`).all();
  const closed = db.prepare(`SELECT * FROM medical_appointments WHERE status NOT IN ('pendiente', 'confirmada') ORDER BY updated_at DESC LIMIT 40`).all();
  const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
  const stats = {
    pending: open.filter((a) => a.status === 'pendiente').length,
    confirmed: open.filter((a) => a.status === 'confirmada').length,
    attendedToday: db.prepare(`SELECT COUNT(*) AS n FROM medical_appointments WHERE status = 'atendida' AND updated_at >= ?`).get(dayStart.getTime()).n,
    cards: db.prepare(`SELECT COUNT(*) AS n FROM health_cards WHERE status = 'activa'`).get().n,
  };
  res.json({
    open: open.map((a) => serializeAppointment(a, { patient: true })),
    closed: closed.map((a) => serializeAppointment(a, { patient: true })),
    stats,
    onDuty: onDuty(),
  });
});

/** Confirmar (o cambiar) día, hora y consulta de una cita. */
staff.post('/appointments/:id/confirm', (req, res) => {
  const a = getAppointment(req.params.id);
  if (!OPEN.includes(a.status)) throw bad('Esta cita ya está cerrada.');
  const when = Number(req.body?.when);
  const now = Date.now();
  if (!Number.isFinite(when) || when < now - 3600e3 || when > now + 60 * 864e5) throw bad('Elige un día y una hora (como mucho dentro de 60 días).');
  const room = str(req.body?.room, { max: 30, field: 'Consulta', required: false });
  const note = str(req.body?.note, { max: 200, field: 'Nota', required: false });
  db.prepare(`UPDATE medical_appointments SET status = 'confirmada', scheduled_at = ?, room = ?, note = ?, staff_id = ?, staff_label = ?, updated_at = ? WHERE id = ?`)
    .run(Math.round(when), room || null, note || null, req.user.id, officerLabel(req.user), now, a.id);
  const sp = SPECIALTIES[a.specialty]?.name || a.specialty;
  sendTo(a.user_id, 'hospital:you', {
    message: `Cita de ${sp} ${a.status === 'confirmada' ? 'cambiada' : 'confirmada'}: ${fmtWhen(when)}${room ? ` · ${room}` : ''}.`, kind: 'success',
  });
  toZone('hospital', 'hospital:update', { id: a.id });
  res.locals.saveNow = true;
  res.json({ appointment: serializeAppointment(getAppointment(a.id), { patient: true }) });
});

staff.post('/appointments/:id/reject', (req, res) => {
  const a = getAppointment(req.params.id);
  if (!OPEN.includes(a.status)) throw bad('Esta cita ya está cerrada.');
  const note = str(req.body?.note, { max: 200, field: 'Motivo', required: true });
  db.prepare(`UPDATE medical_appointments SET status = 'rechazada', note = ?, staff_id = ?, staff_label = ?, updated_at = ? WHERE id = ?`)
    .run(note, req.user.id, officerLabel(req.user), Date.now(), a.id);
  sendTo(a.user_id, 'hospital:you', { message: `Tu cita de ${SPECIALTIES[a.specialty]?.name || a.specialty} no se ha podido dar: ${note}`, kind: 'warning' });
  toZone('hospital', 'hospital:update', { id: a.id });
  res.json({ ok: true });
});

function readReport(b) {
  const kind = String(b.kind || '');
  if (!HOSPITAL.reportKinds[kind]) throw bad('Elige el tipo de informe.');
  const specialty = SPECIALTIES[String(b.specialty || '')] ? String(b.specialty) : null;
  return {
    kind,
    specialty,
    complaint: text(b.complaint, { max: 400, field: 'Motivo', required: false }),
    diagnosis: text(b.diagnosis, { max: 800, field: 'Diagnóstico', required: true }),
    treatment: text(b.treatment, { max: 1000, field: 'Tratamiento', required: false }),
    medication: text(b.medication, { max: 800, field: 'Medicación', required: false }),
    outcome: HOSPITAL.outcomes[String(b.outcome || '')] ? String(b.outcome) : null,
  };
}

function addReport(req, userId, f, appointmentId = null) {
  const r = db.prepare(`INSERT INTO medical_reports (user_id, appointment_id, kind, specialty, complaint, diagnosis, treatment, medication, outcome, staff_id, staff_label, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(userId, appointmentId, f.kind, f.specialty, f.complaint || null, f.diagnosis, f.treatment || null, f.medication || null, f.outcome,
    req.user.id, officerLabel(req.user), Date.now());
  return Number(r.lastInsertRowid);
}

/** Dar por atendida una cita con su informe (desde Enfermero/a). */
staff.post('/appointments/:id/attend', (req, res) => {
  requireRank(req, HOSPITAL.reportRank, 'Escribir informes');
  const a = getAppointment(req.params.id);
  if (!OPEN.includes(a.status)) throw bad('Esta cita ya está cerrada.');
  const f = readReport({ specialty: a.specialty, ...req.body });
  tx(() => {
    addReport(req, a.user_id, f, a.id);
    db.prepare(`UPDATE medical_appointments SET status = 'atendida', staff_id = ?, staff_label = ?, updated_at = ? WHERE id = ?`)
      .run(req.user.id, officerLabel(req.user), Date.now(), a.id);
  });
  sendTo(a.user_id, 'hospital:you', { message: `Ya tienes el informe de tu cita de ${SPECIALTIES[a.specialty]?.name || a.specialty} en tu historial.`, kind: 'info' });
  toZone('hospital', 'hospital:update', { id: a.id });
  res.locals.saveNow = true;
  res.json({ ok: true });
});

/** Buscar pacientes por nombre, DNI o número de tarjeta. */
staff.get('/patients', (req, res) => {
  const term = String(req.query.q || '').trim();
  if (term.length < 2) {
    // Sin búsqueda: los últimos pacientes con tarjeta.
    const rows = db.prepare(`SELECT u.* FROM health_cards c JOIN users u ON u.id = c.user_id WHERE u.registered = 1 ORDER BY c.updated_at DESC LIMIT 24`).all();
    return res.json(rows.map((u) => ({ ...patientOf(u), card: serializeCard(cardOf(u.id)) })));
  }
  const like = `%${term.replace(/[%_]/g, '')}%`;
  const rows = db.prepare(`SELECT u.* FROM users u LEFT JOIN health_cards c ON c.user_id = u.id
    WHERE u.registered = 1 AND (u.dni LIKE ? OR c.number LIKE ? OR (u.first_name || ' ' || u.last_name1 || ' ' || COALESCE(u.last_name2, '')) LIKE ? OR u.roblox LIKE ?)
    ORDER BY u.first_name LIMIT 30`).all(like, like, like, like);
  res.json(rows.map((u) => ({ ...patientOf(u), card: serializeCard(cardOf(u.id)) })));
});

staff.get('/patients/:id', (req, res) => {
  const u = q.user(String(req.params.id));
  if (!u || !u.registered) throw new HttpError(404, 'Paciente no encontrado.');
  res.json({
    patient: patientOf(u),
    card: serializeCard(cardOf(u.id)),
    appointments: appointmentsOf(u.id).map((a) => serializeAppointment(a)),
    reports: reportsOf(u.id).map(serializeReport),
  });
});

/** Todos los informes del hospital en un sitio (con buscador y filtros). */
staff.get('/reports', (req, res) => {
  const term = String(req.query.q || '').trim().replace(/[%_]/g, '');
  const kind = HOSPITAL.reportKinds[String(req.query.kind || '')] ? String(req.query.kind) : null;
  const mine = req.query.mine === '1';
  const where = [], args = [];
  if (kind) { where.push('r.kind = ?'); args.push(kind); }
  if (mine) { where.push('r.staff_id = ?'); args.push(req.user.id); }
  if (term.length >= 2) {
    const like = `%${term}%`;
    where.push(`((u.first_name || ' ' || u.last_name1 || ' ' || COALESCE(u.last_name2, '')) LIKE ? OR u.dni LIKE ? OR r.diagnosis LIKE ?
      OR COALESCE(r.treatment, '') LIKE ? OR COALESCE(r.medication, '') LIKE ? OR r.staff_label LIKE ?)`);
    args.push(like, like, like, like, like, like);
  }
  const rows = db.prepare(`SELECT r.* FROM medical_reports r JOIN users u ON u.id = r.user_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY r.id DESC LIMIT 80`).all(...args);
  const day = new Date(); day.setHours(0, 0, 0, 0);
  const count = (sql, ...a) => db.prepare(`SELECT COUNT(*) AS n FROM medical_reports ${sql}`).get(...a).n;
  res.json({
    reports: rows.map((r) => ({ ...serializeReport(r), patient: patientOf(q.user(r.user_id)) })),
    totals: {
      all: count(''),
      today: count('WHERE created_at >= ?', day.getTime()),
      mine: count('WHERE staff_id = ?', req.user.id),
      surgeries: count("WHERE kind = 'cirugia'"),
    },
  });
});

/** Informe sin cita (urgencias, ingreso, receta...). Desde Enfermero/a. */
staff.post('/patients/:id/reports', (req, res) => {
  requireRank(req, HOSPITAL.reportRank, 'Escribir informes');
  const u = q.user(String(req.params.id));
  if (!u || !u.registered) throw new HttpError(404, 'Paciente no encontrado.');
  const f = readReport(req.body || {});
  const id = addReport(req, u.id, f);
  sendTo(u.id, 'hospital:you', { message: `El Hospital de Viladecans ha añadido un informe (${HOSPITAL.reportKinds[f.kind]}) a tu historial.`, kind: 'info' });
  res.locals.saveNow = true;
  res.json({ report: serializeReport(db.prepare('SELECT * FROM medical_reports WHERE id = ?').get(id)) });
});

/** El hospital corrige los datos médicos de la tarjeta (también el grupo sanguíneo). Desde Enfermero/a. */
staff.post('/patients/:id/card', (req, res) => {
  requireRank(req, HOSPITAL.reportRank, 'Cambiar datos médicos');
  const u = q.user(String(req.params.id));
  if (!u || !u.registered) throw new HttpError(404, 'Paciente no encontrado.');
  const c = cardOf(u.id);
  if (!c || c.status !== 'activa') throw bad('Este paciente no tiene tarjeta sanitaria.');
  const f = readCardForm({ ...serializeCard(c), ...req.body });
  db.prepare(`UPDATE health_cards SET blood_type = ?, allergies = ?, conditions = ?, medication = ?, contact_name = ?, contact_phone = ?, donor = ?, updated_at = ? WHERE user_id = ?`)
    .run(f.bloodType, f.allergies || null, f.conditions || null, f.medication || null, f.contactName || null, f.contactPhone || null, f.donor ? 1 : 0, Date.now(), u.id);
  res.json({ card: serializeCard(cardOf(u.id)) });
});

/** Anular una tarjeta (Jefe/a de servicio o más). El paciente puede volver a sacarla. */
staff.post('/patients/:id/card/revoke', (req, res) => {
  requireRank(req, HOSPITAL.chiefRank, 'Anular tarjetas');
  const u = q.user(String(req.params.id));
  const c = u && cardOf(u.id);
  if (!c || c.status !== 'activa') throw bad('Este paciente no tiene tarjeta en vigor.');
  db.prepare(`UPDATE health_cards SET status = 'anulada', updated_at = ? WHERE user_id = ?`).run(Date.now(), u.id);
  log(req.user, 'tarjeta_anulada', u, c.number);
  sendTo(u.id, 'hospital:you', { message: 'Tu tarjeta sanitaria ha sido anulada. Puedes volver a sacártela en el hospital.', kind: 'warning' });
  res.json({ ok: true });
});

staff.post('/reports/:id/delete', (req, res) => {
  requireRank(req, HOSPITAL.chiefRank, 'Borrar informes');
  const r = db.prepare('SELECT * FROM medical_reports WHERE id = ?').get(Number(req.params.id));
  if (!r) throw new HttpError(404, 'Informe no encontrado.');
  db.prepare('DELETE FROM medical_reports WHERE id = ?').run(r.id);
  log(req.user, 'informe_borrado', q.user(r.user_id), `${HOSPITAL.reportKinds[r.kind] || r.kind}: ${r.diagnosis.slice(0, 80)}`);
  res.json({ ok: true });
});
