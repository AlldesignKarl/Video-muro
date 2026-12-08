// Denuncias: cualquier ciudadano con DNI pone una denuncia (con su nombre y apellidos, contra quién
// va y qué ha pasado) y llega al canal de denuncias de la Zona Policial. Allí la policía la marca
// como pendiente, en investigación o cerrada, escribe notas y, si quiere, un mensaje al denunciante.
import express from 'express';
import { COMPLAINTS } from '../config.js';
import { db, q, log, rpName } from '../db.js';
import { requireAuth, requireRegistered, requirePolice } from '../auth.js';
import { sendTo, toPolice } from '../events.js';
import { str, text, bad, HttpError, avatarUrl } from '../util.js';
import { officerLabel } from './common.js';

export const complaints = express.Router();
complaints.use(requireAuth, requireRegistered);

const CATS = COMPLAINTS.categories;
const STATUSES = COMPLAINTS.statuses;
const OPEN = ['pendiente', 'investigando'];
const numberOf = (c) => `DEN-${new Date(c.created_at).getFullYear()}-${String(c.id).padStart(4, '0')}`;
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Busca a la persona denunciada en la tablet (por nombre completo, DNI o usuario de Roblox). */
function findAccused(name) {
  const n = norm(name);
  if (n.length < 3) return null;
  const byDoc = db.prepare('SELECT * FROM users WHERE registered = 1 AND (lower(dni) = ? OR lower(roblox) = ?) LIMIT 1').get(n.toLowerCase(), n);
  if (byDoc) return byDoc;
  const first = n.split(' ')[0];
  const rows = db.prepare('SELECT * FROM users WHERE registered = 1 AND lower(first_name) LIKE ? LIMIT 200').all(`${first.slice(0, 3)}%`);
  const hits = rows.filter((u) => norm(rpName(u)) === n);
  return hits.length === 1 ? hits[0] : null;
}

const personOf = (u) => (u ? { id: u.id, name: rpName(u), dni: u.dni, avatar: avatarUrl(u) } : null);

function serialize(c, { police = false } = {}) {
  const notes = db.prepare(`SELECT * FROM complaint_notes WHERE complaint_id = ? ${police ? '' : 'AND public = 1'} ORDER BY id`).all(c.id);
  const out = {
    id: c.id,
    number: numberOf(c),
    category: c.category,
    categoryName: CATS[c.category]?.name || c.category,
    status: c.status,
    statusName: STATUSES[c.status]?.name || c.status,
    complainantName: c.complainant_name,
    complainantDni: c.complainant_dni,
    accusedName: c.accused_name || '',
    accusedInfo: c.accused_info || '',
    place: c.place,
    happenedAt: c.happened_at || '',
    description: c.description,
    witnesses: c.witnesses || '',
    evidence: c.evidence || '',
    assignedLabel: c.assigned_label || null,
    resolution: c.resolution || '',
    createdAt: c.created_at,
    updatedAt: c.updated_at,
    notes: notes.map((n) => ({ id: n.id, kind: n.kind, status: n.status, body: n.body || '', public: !!n.public, authorLabel: n.author_label, createdAt: n.created_at })),
  };
  if (police) {
    out.phone = c.phone || '';
    out.complainant = personOf(q.user(c.user_id));
    out.accused = personOf(c.accused_id ? q.user(c.accused_id) : null);
    out.assignedId = c.assigned_id || null;
  }
  return out;
}

/* ---------- Ciudadano ---------- */
complaints.get('/mine', (req, res) => {
  const rows = db.prepare('SELECT * FROM complaints WHERE user_id = ? ORDER BY id DESC LIMIT 50').all(req.user.id);
  res.json(rows.map((c) => serialize(c)));
});

complaints.post('/', (req, res) => {
  const b = req.body || {};
  const open = db.prepare(`SELECT COUNT(*) AS n FROM complaints WHERE user_id = ? AND status IN ('pendiente', 'investigando')`).get(req.user.id).n;
  if (open >= COMPLAINTS.maxOpen) throw bad(`Ya tienes ${open} denuncias abiertas. Espera a que la policía cierre alguna antes de poner otra.`);
  const complainantName = str(b.complainantName, { min: 5, max: 70, field: 'Tu nombre y apellidos' });
  if (complainantName.split(' ').length < 2) throw bad('Pon tu nombre y al menos un apellido.');
  const category = String(b.category || '');
  if (!CATS[category]) throw bad('Elige el tipo de denuncia.');
  const unknown = b.unknown === true || b.unknown === 'on' || b.unknown === '1';
  const accusedName = unknown ? '' : str(b.accusedName, { max: 70, field: 'Persona denunciada', required: true });
  const accusedInfo = text(b.accusedInfo, { max: 300, field: 'Datos de la persona denunciada' });
  if (unknown && !accusedInfo) throw bad('Si no sabes quién es, descríbelo (ropa, coche, matrícula...).');
  const place = str(b.place, { max: 80, field: 'Lugar de los hechos' });
  const happenedAt = str(b.happenedAt, { max: 40, field: 'Cuándo pasó', required: false });
  const description = text(b.description, { max: 2500, field: 'Descripción de los hechos', required: true });
  if (description.length < 20) throw bad('Cuenta un poco más lo que ha pasado (mínimo 20 letras).');
  const witnesses = text(b.witnesses, { max: 400, field: 'Testigos' });
  const evidence = text(b.evidence, { max: 600, field: 'Pruebas' });
  const phone = str(b.phone, { max: 20, field: 'Teléfono', required: false });
  if (phone && !/^[0-9 +()-]{3,20}$/.test(phone)) throw bad('Teléfono: solo números.');
  if (!(b.truthful === true || b.truthful === 'on' || b.truthful === '1')) throw bad('Tienes que declarar que lo que cuentas es verdad.');
  const accused = accusedName ? findAccused(accusedName) : null;
  if (accused?.id === req.user.id) throw bad('No puedes denunciarte a ti mismo.');
  const now = Date.now();
  const r = db.prepare(`INSERT INTO complaints (user_id, complainant_name, complainant_dni, phone, category, accused_name, accused_id, accused_info,
    place, happened_at, description, witnesses, evidence, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pendiente', ?, ?)`)
    .run(req.user.id, complainantName, req.user.dni, phone || null, category, (accused ? rpName(accused) : accusedName) || null, accused?.id || null, accusedInfo || null,
      place, happenedAt || null, description, witnesses || null, evidence || null, now, now);
  const c = db.prepare('SELECT * FROM complaints WHERE id = ?').get(Number(r.lastInsertRowid));
  log(req.user, 'denuncia', accused, `${numberOf(c)} · ${CATS[category].name}${accusedName ? ` · contra ${accusedName}` : ''}`);
  toPolice('complaint:new', { id: c.id, number: numberOf(c), category: CATS[category].name, by: complainantName, against: accusedName || 'autor desconocido' });
  res.locals.saveNow = true;
  res.json(serialize(c));
});

/* ---------- Policía: canal de denuncias ---------- */
const pol = express.Router();
pol.use(requirePolice);
complaints.use('/police', pol);

const getComplaint = (id) => {
  const c = db.prepare('SELECT * FROM complaints WHERE id = ?').get(Number(id));
  if (!c) throw new HttpError(404, 'Denuncia no encontrada.');
  return c;
};

pol.get('/', (req, res) => {
  const status = STATUSES[String(req.query.status || '')] ? String(req.query.status) : null;
  const mine = req.query.mine === '1';
  const term = String(req.query.q || '').trim().replace(/[%_]/g, '');
  const where = [], args = [];
  if (status) { where.push('status = ?'); args.push(status); }
  if (mine) { where.push('assigned_id = ?'); args.push(req.user.id); }
  if (term.length >= 2) {
    const like = `%${term}%`;
    where.push('(complainant_name LIKE ? OR accused_name LIKE ? OR description LIKE ? OR place LIKE ? OR complainant_dni LIKE ? OR id = ?)');
    args.push(like, like, like, like, like, Number(term.replace(/\D/g, '')) || -1);
  }
  const rows = db.prepare(`SELECT * FROM complaints ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY CASE status WHEN 'pendiente' THEN 0 WHEN 'investigando' THEN 1 ELSE 2 END, id DESC LIMIT 100`).all(...args);
  const counts = Object.fromEntries(Object.keys(STATUSES).map((k) => [k, db.prepare('SELECT COUNT(*) AS n FROM complaints WHERE status = ?').get(k).n]));
  counts.mine = db.prepare(`SELECT COUNT(*) AS n FROM complaints WHERE assigned_id = ? AND status != 'cerrada'`).get(req.user.id).n;
  res.json({ complaints: rows.map((c) => serialize(c, { police: true })), counts });
});

pol.get('/:id', (req, res) => res.json(serialize(getComplaint(req.params.id), { police: true })));

/** Los 3 botones: pendiente, en investigación o cerrada (al cerrar se puede poner la resolución). */
pol.post('/:id/status', (req, res) => {
  const c = getComplaint(req.params.id);
  const status = String(req.body?.status || '');
  if (!STATUSES[status]) throw bad('Estado no válido.');
  if (status === c.status) throw bad(`La denuncia ya está ${STATUSES[status].name.toLowerCase()}.`);
  const note = text(req.body?.note, { max: 800, field: status === 'cerrada' ? 'Resolución' : 'Nota' });
  const label = officerLabel(req.user);
  const now = Date.now();
  // Al ponerla en investigación, queda a cargo del agente que la coge (si nadie la llevaba).
  const takes = status === 'investigando' && (!c.assigned_id || req.body?.take);
  db.prepare(`UPDATE complaints SET status = ?, updated_at = ?, resolution = ?,
    assigned_id = ?, assigned_label = ? WHERE id = ?`).run(status, now, status === 'cerrada' ? (note || null) : c.resolution,
    takes ? req.user.id : c.assigned_id, takes ? label : c.assigned_label, c.id);
  db.prepare(`INSERT INTO complaint_notes (complaint_id, author_id, author_label, kind, status, body, public, created_at) VALUES (?, ?, ?, 'estado', ?, ?, 1, ?)`)
    .run(c.id, req.user.id, label, status, note || null, now);
  const num = numberOf(c);
  const msg = status === 'investigando' ? `Tu denuncia ${num} está en investigación${takes ? ` (la lleva ${label})` : ''}.`
    : status === 'cerrada' ? `Tu denuncia ${num} se ha cerrado${note ? `: ${note}` : '.'}` : `Tu denuncia ${num} vuelve a estar pendiente.`;
  sendTo(c.user_id, 'complaint:you', { id: c.id, message: msg, kind: status === 'cerrada' ? 'success' : 'info' });
  toPolice('complaint:update', { id: c.id });
  log(req.user, 'denuncia_estado', q.user(c.user_id), `${num} → ${STATUSES[status].name}${note ? ` · ${note.slice(0, 80)}` : ''}`);
  res.locals.saveNow = true;
  res.json(serialize(getComplaint(c.id), { police: true }));
});

/** Coger la denuncia (queda a mi cargo). */
pol.post('/:id/assign', (req, res) => {
  const c = getComplaint(req.params.id);
  const label = officerLabel(req.user);
  db.prepare('UPDATE complaints SET assigned_id = ?, assigned_label = ?, updated_at = ? WHERE id = ?').run(req.user.id, label, Date.now(), c.id);
  db.prepare(`INSERT INTO complaint_notes (complaint_id, author_id, author_label, kind, body, public, created_at) VALUES (?, ?, ?, 'asignada', ?, 0, ?)`)
    .run(c.id, req.user.id, label, `${label} se hace cargo de la denuncia.`, Date.now());
  toPolice('complaint:update', { id: c.id });
  res.json(serialize(getComplaint(c.id), { police: true }));
});

/** Nota de la investigación (interna) o mensaje al denunciante (public). */
pol.post('/:id/notes', (req, res) => {
  const c = getComplaint(req.params.id);
  const body = text(req.body?.body, { max: 1200, field: 'Nota', required: true });
  const isPublic = req.body?.public === true || req.body?.public === 'on' || req.body?.public === '1';
  db.prepare(`INSERT INTO complaint_notes (complaint_id, author_id, author_label, kind, body, public, created_at) VALUES (?, ?, ?, 'nota', ?, ?, ?)`)
    .run(c.id, req.user.id, officerLabel(req.user), body, isPublic ? 1 : 0, Date.now());
  db.prepare('UPDATE complaints SET updated_at = ? WHERE id = ?').run(Date.now(), c.id);
  if (isPublic) sendTo(c.user_id, 'complaint:you', { id: c.id, message: `La policía te ha escrito sobre tu denuncia ${numberOf(c)}: ${body.slice(0, 140)}`, kind: 'info' });
  toPolice('complaint:update', { id: c.id });
  res.locals.saveNow = true;
  res.json(serialize(getComplaint(c.id), { police: true }));
});

/** Vincular a la persona denunciada con su ficha (si no se encontró sola). */
pol.post('/:id/accused', (req, res) => {
  const c = getComplaint(req.params.id);
  const u = req.body?.personId ? q.user(String(req.body.personId)) : null;
  if (req.body?.personId && (!u || !u.registered)) throw new HttpError(404, 'Persona no encontrada.');
  db.prepare('UPDATE complaints SET accused_id = ?, accused_name = COALESCE(accused_name, ?), updated_at = ? WHERE id = ?')
    .run(u?.id || null, u ? rpName(u) : null, Date.now(), c.id);
  toPolice('complaint:update', { id: c.id });
  res.json(serialize(getComplaint(c.id), { police: true }));
});

/** Denuncias contra una persona (para su ficha policial). */
export function complaintsAgainst(userId) {
  return db.prepare('SELECT * FROM complaints WHERE accused_id = ? ORDER BY id DESC LIMIT 50').all(userId).map((c) => serialize(c, { police: true }));
}
export { OPEN as OPEN_COMPLAINTS };
