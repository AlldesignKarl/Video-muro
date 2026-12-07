// Vehículos (matrículas), licencias de armas y grúa.
import crypto from 'node:crypto';
import express from 'express';
import { rules, VEHICLE_TYPES, WEAPONS, LICENSE_CLASSES } from '../config.js';
import { db, q, tx, wantedInfo, addTransaction, log, rpName } from '../db.js';
import { requireAuth, requireRegistered, requirePolice } from '../auth.js';
import { sendTo } from '../events.js';
import { str, text, bad, HttpError, avatarUrl } from '../util.js';
import { officerLabel } from './common.js';

const fmt = (n) => new Intl.NumberFormat('es-ES').format(n) + ' €';

/* ---------- Matrículas ---------- */
const PLATE_LETTERS = 'BCDFGHJKLMNPRSTVWXYZ'; // las de las matrículas españolas (sin vocales, Ñ ni Q)
export const plateKey = (p) => String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function randomPlate() {
  for (;;) {
    const digits = String(crypto.randomInt(0, 10000)).padStart(4, '0');
    const letters = Array.from({ length: 3 }, () => PLATE_LETTERS[crypto.randomInt(PLATE_LETTERS.length)]).join('');
    const plate = `${digits} ${letters}`;
    if (!db.prepare('SELECT 1 FROM vehicles WHERE plate_key = ?').get(plateKey(plate))) return plate;
  }
}

/** Matrícula elegida por el jugador: letras y números (2 a 8), con espacios o guiones opcionales. */
function customPlate(v) {
  const plate = String(v || '').toUpperCase().trim().replace(/\s+/g, ' ');
  const key = plateKey(plate);
  if (!/^[A-Z0-9][A-Z0-9 -]*[A-Z0-9]$/.test(plate) || key.length < 2 || key.length > 8) {
    throw bad('Matrícula personalizada no válida: de 2 a 8 letras o números (puede llevar espacios o guiones).');
  }
  return plate;
}

export function serializeVehicle(v, { owner = false } = {}) {
  const out = { id: v.id, plate: v.plate, type: v.type, model: v.model, color: v.color, custom: !!v.custom, createdAt: v.created_at };
  if (owner) {
    const u = q.user(v.user_id);
    out.owner = u ? { id: u.id, name: rpName(u), dni: u.dni, avatar: avatarUrl(u) } : null;
  }
  return out;
}

/** Vehículo matriculado con esa matrícula (sin importar espacios o guiones). */
export const vehicleByPlate = (plate) => {
  const key = plateKey(plate);
  return key ? db.prepare('SELECT * FROM vehicles WHERE plate_key = ?').get(key) : null;
};

/* ---------- Licencias de armas ---------- */
const characterAge = (u) => {
  const b = Date.parse(u.birth_date || '');
  return Number.isNaN(b) ? 0 : Math.floor((Date.now() - b) / (365.25 * 864e5));
};

function uniqueCode(column, make) {
  for (;;) {
    const code = make();
    if (!db.prepare(`SELECT 1 FROM weapon_licenses WHERE ${column} = ?`).get(code)) return code;
  }
}
const digits = (n) => Array.from({ length: n }, () => crypto.randomInt(10)).join('');
const letters = (n) => Array.from({ length: n }, () => 'ABCDEFGHJKLMNPRSTUVWXYZ'[crypto.randomInt(23)]).join('');

export function serializeLicense(l) {
  return {
    id: l.id,
    weaponId: l.weapon_id,
    weapon: l.weapon_name,
    weaponType: l.weapon_type,
    licenseClass: l.license_class,
    licenseName: LICENSE_CLASSES[l.license_class] || `Licencia ${l.license_class}`,
    number: l.number,
    serial: l.serial,
    price: l.price,
    status: l.status,
    createdAt: l.created_at,
    revokedAt: l.revoked_at,
    revokedLabel: l.revoked_label,
    revokedReason: l.revoked_reason,
  };
}

/** ¿Puede sacarse una licencia? Devuelve el motivo si no. */
function licenseBlock(u) {
  if (wantedInfo(u).wanted) return 'Estás en busca y captura: no puedes sacarte una licencia de armas.';
  if (characterAge(u) < rules.weaponMinAge) return `Tu personaje debe tener al menos ${rules.weaponMinAge} años.`;
  return null;
}

/* =========================================================
   Rutas del ciudadano
   ========================================================= */
export const assets = express.Router();

assets.get('/my/vehicles', requireAuth, requireRegistered, (req, res) => {
  const rows = db.prepare('SELECT * FROM vehicles WHERE user_id = ? ORDER BY id DESC').all(req.user.id);
  res.json({ vehicles: rows.map((v) => serializeVehicle(v)), money: req.user.money });
});

assets.post('/my/vehicles', requireAuth, requireRegistered, (req, res) => {
  const b = req.body || {};
  const type = String(b.type || '');
  if (!VEHICLE_TYPES.includes(type)) throw bad('Elige el tipo de vehículo.');
  const model = str(b.model, { max: 40, field: 'Marca y modelo' });
  const color = str(b.color, { max: 24, field: 'Color' });
  const wantsCustom = !!String(b.plate || '').trim();
  const fee = wantsCustom ? rules.customPlateFee : rules.plateFee;
  const vehicle = tx(() => {
    const u = q.user(req.user.id);
    const count = db.prepare('SELECT COUNT(*) AS n FROM vehicles WHERE user_id = ?').get(u.id).n;
    if (count >= rules.maxVehicles) throw bad(`Puedes tener como máximo ${rules.maxVehicles} vehículos. Da de baja alguno primero.`);
    const plate = wantsCustom ? customPlate(b.plate) : randomPlate();
    if (db.prepare('SELECT 1 FROM vehicles WHERE plate_key = ?').get(plateKey(plate))) throw bad(`La matrícula ${plate} ya está registrada.`);
    if (u.money < fee) throw bad(`No tienes saldo suficiente: la matriculación cuesta ${fmt(fee)}.`);
    db.prepare('UPDATE users SET money = money - ? WHERE id = ?').run(fee, u.id);
    const r = db.prepare('INSERT INTO vehicles (user_id, plate, plate_key, type, model, color, custom, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(u.id, plate, plateKey(plate), type, model, color, wantsCustom ? 1 : 0, Date.now());
    addTransaction(u.id, -fee, 'tasa', `DGT · Matriculación ${plate} · ${model}`);
    return db.prepare('SELECT * FROM vehicles WHERE id = ?').get(r.lastInsertRowid);
  });
  log(req.user, 'vehiculo_matriculado', req.user, `${vehicle.plate} · ${type} · ${model} · ${color}`);
  res.json({ vehicle: serializeVehicle(vehicle), money: q.user(req.user.id).money });
});

assets.post('/my/vehicles/:id/remove', requireAuth, requireRegistered, (req, res) => {
  const v = db.prepare('SELECT * FROM vehicles WHERE id = ? AND user_id = ?').get(Number(req.params.id), req.user.id);
  if (!v) throw new HttpError(404, 'Vehículo no encontrado.');
  db.prepare('DELETE FROM vehicles WHERE id = ?').run(v.id);
  log(req.user, 'vehiculo_baja', req.user, `${v.plate} · ${v.model}`);
  res.json({ ok: true });
});

assets.get('/my/weapons', requireAuth, requireRegistered, (req, res) => {
  const rows = db.prepare('SELECT * FROM weapon_licenses WHERE user_id = ? ORDER BY id DESC').all(req.user.id);
  res.json({
    licenses: rows.map(serializeLicense),
    money: req.user.money,
    age: characterAge(req.user),
    blocked: licenseBlock(req.user),
  });
});

assets.post('/my/weapons', requireAuth, requireRegistered, (req, res) => {
  const weapon = WEAPONS.find((w) => w.id === String(req.body?.weaponId || ''));
  if (!weapon) throw bad('Elige un arma del catálogo.');
  const license = tx(() => {
    const u = q.user(req.user.id);
    const blocked = licenseBlock(u);
    if (blocked) throw bad(blocked);
    if (db.prepare("SELECT 1 FROM weapon_licenses WHERE user_id = ? AND weapon_id = ? AND status = 'activa'").get(u.id, weapon.id)) {
      throw bad(`Ya tienes una licencia en vigor para la ${weapon.name}.`);
    }
    if (u.money < weapon.price) throw bad(`No tienes saldo suficiente: la licencia de la ${weapon.name} cuesta ${fmt(weapon.price)}.`);
    const number = uniqueCode('number', () => `${weapon.license}-${digits(6)}`);
    const serial = uniqueCode('serial', () => `${weapon.id.slice(0, 3).toUpperCase()}${letters(2)}${digits(5)}`);
    db.prepare('UPDATE users SET money = money - ? WHERE id = ?').run(weapon.price, u.id);
    const r = db.prepare(`INSERT INTO weapon_licenses (user_id, weapon_id, weapon_name, weapon_type, license_class, number, serial, price, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(u.id, weapon.id, weapon.name, weapon.type, weapon.license, number, serial, weapon.price, Date.now());
    addTransaction(u.id, -weapon.price, 'licencia', `Intervención de Armas · Licencia ${weapon.license} · ${weapon.name}`);
    return db.prepare('SELECT * FROM weapon_licenses WHERE id = ?').get(r.lastInsertRowid);
  });
  log(req.user, 'licencia_armas', req.user, `${license.number} · ${license.weapon_name} · nº serie ${license.serial}`);
  res.json({ license: serializeLicense(license), money: q.user(req.user.id).money });
});

/* =========================================================
   Rutas de la policía
   ========================================================= */
export const policeAssets = express.Router();
policeAssets.use(requireAuth, requirePolice);

/** Consulta de matrícula: vehículo y titular. */
policeAssets.get('/plate/:plate', (req, res) => {
  const v = vehicleByPlate(req.params.plate);
  if (!v) return res.status(404).json({ error: 'Esa matrícula no está registrada en la DGT.' });
  res.json(serializeVehicle(v, { owner: true }));
});

policeAssets.post('/licenses/:id/revoke', (req, res) => {
  const l = db.prepare('SELECT * FROM weapon_licenses WHERE id = ?').get(Number(req.params.id));
  if (!l) throw new HttpError(404, 'Licencia no encontrada.');
  if (l.status !== 'activa') throw bad('Esta licencia ya estaba retirada.');
  const reason = text(req.body?.reason, { max: 200, field: 'Motivo', required: true });
  db.prepare("UPDATE weapon_licenses SET status = 'retirada', revoked_at = ?, revoked_by = ?, revoked_label = ?, revoked_reason = ? WHERE id = ?")
    .run(Date.now(), req.user.id, officerLabel(req.user), reason, l.id);
  const owner = q.user(l.user_id);
  sendTo(l.user_id, 'me:update', { message: `La policía te ha retirado la licencia de la ${l.weapon_name}: ${reason}`, kind: 'danger' });
  log(req.user, 'licencia_retirada', owner, `${l.number} · ${l.weapon_name} · ${reason}`);
  res.json(serializeLicense(db.prepare('SELECT * FROM weapon_licenses WHERE id = ?').get(l.id)));
});
