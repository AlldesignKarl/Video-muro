// Carnet de conducir por puntos. Cada personaje empieza con rules.licensePoints (12).
// La policía quita puntos; al llegar a 0 el carnet queda retirado y se pone una multa de
// rules.licenseRecoveryFine (1.000 €). Al pagarla (o si la administración la anula) se recuperan todos.
import { rules, DRIVING_EXAM_FROM } from './config.js';
import { db, q, log, tx } from './db.js';
import { sendTo, toPolice } from './events.js';

const fmt = (n) => new Intl.NumberFormat('es-ES').format(n) + ' €';
export const RECOVERY_REASON = 'Pérdida total de puntos del carnet de conducir';

/** Multa pendiente para recuperar el carnet (si la hay). */
const recoveryFine = (userId) => db.prepare("SELECT * FROM fines WHERE user_id = ? AND kind = 'carnet' AND status = 'pendiente' ORDER BY id DESC LIMIT 1").get(userId);

/** ¿Tiene carnet? Aprobó el examen teórico, o su DNI es de antes de que existiera (convalidado). */
export const hasCarnet = (u) => !!u && (!!u.license_since || (!!u.registered && !!u.issued_at && u.issued_at < DRIVING_EXAM_FROM));

/** Estado del carnet de una persona. */
export function licenseOf(u) {
  const points = Math.max(0, Math.min(rules.licensePoints, Number(u.license_points ?? rules.licensePoints)));
  const fine = points <= 0 ? recoveryFine(u.id) : null;
  return {
    has: hasCarnet(u),
    since: u.license_since || (hasCarnet(u) ? u.issued_at : null),
    convalidated: hasCarnet(u) && !u.license_since,
    points,
    max: rules.licensePoints,
    suspended: points <= 0,
    fineId: fine?.id || null,
    fineAmount: fine?.amount || null,
  };
}

/** Historial de puntos (lo último primero). */
export function pointsHistory(userId) {
  return db.prepare('SELECT * FROM license_points WHERE user_id = ? ORDER BY id DESC LIMIT 50').all(userId).map((r) => ({
    id: r.id, points: r.points, reason: r.reason, officerLabel: r.officer_label, createdAt: r.created_at,
  }));
}

/**
 * Quita puntos. Si se queda en 0: carnet retirado y multa de recuperación.
 * Devuelve { removed, license, fineId }.
 */
export function removePoints(officer, officerLabel, u, points, reason) {
  const before = licenseOf(u).points;
  if (before <= 0) {
    const e = new Error('Ya no le quedan puntos: tiene el carnet retirado hasta que pague la multa.');
    e.status = 400;
    throw e;
  }
  const removed = Math.min(points, before);
  const after = before - removed;
  const now = Date.now();
  let fineId = null;
  tx(() => {
    db.prepare('UPDATE users SET license_points = ? WHERE id = ?').run(after, u.id);
    db.prepare('INSERT INTO license_points (user_id, officer_id, officer_label, points, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(u.id, officer.id, officerLabel, -removed, reason, now);
    if (after <= 0) {
      const r = db.prepare("INSERT INTO fines (user_id, officer_id, officer_label, amount, reason, description, created_at, kind) VALUES (?, ?, ?, ?, ?, ?, ?, 'carnet')")
        .run(u.id, officer.id, officerLabel, rules.licenseRecoveryFine, RECOVERY_REASON,
          `Se ha quedado sin puntos (última infracción: ${reason}). No puede conducir hasta pagar esta multa; al pagarla recupera los ${rules.licensePoints} puntos.`, now);
      fineId = Number(r.lastInsertRowid);
    }
  });
  log(officer, 'puntos_quitados', u, `-${removed} · ${reason} · le quedan ${after}`);
  if (after <= 0) {
    log(officer, 'carnet_retirado', u, `Multa de ${fmt(rules.licenseRecoveryFine)}`);
    sendTo(u.id, 'me:update', {
      message: `Te has quedado sin puntos: carnet retirado. No puedes conducir hasta pagar la multa de ${fmt(rules.licenseRecoveryFine)} (Multas y antecedentes).`,
      kind: 'danger',
    });
  } else {
    sendTo(u.id, 'me:update', { message: `Te han quitado ${removed} punto${removed > 1 ? 's' : ''} del carnet: ${reason}. Te quedan ${after}.`, kind: 'warning' });
  }
  toPolice('record:new', { personId: u.id });
  return { removed, license: licenseOf(q.user(u.id)), fineId };
}

/** Devuelve todos los puntos (al pagar o anular la multa de recuperación). */
export function restoreLicense(userId, reason, by = null) {
  const u = q.user(userId);
  if (!u) return;
  const missing = rules.licensePoints - licenseOf(u).points;
  if (missing <= 0) return;
  db.prepare('UPDATE users SET license_points = ? WHERE id = ?').run(rules.licensePoints, u.id);
  db.prepare('INSERT INTO license_points (user_id, officer_id, officer_label, points, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(u.id, by?.id || null, by ? 'Administración' : 'Tráfico', missing, reason, Date.now());
  log(by, 'carnet_recuperado', u, reason);
  sendTo(u.id, 'me:update', { message: `Has recuperado tu carnet de conducir: vuelves a tener ${rules.licensePoints} puntos.`, kind: 'success' });
  toPolice('record:new', { personId: u.id });
}
