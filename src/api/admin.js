import express from 'express';
import { FACTIONS, STAFF_ROLES, settings } from '../config.js';
import { db, q, addTransaction, log } from '../db.js';
import { requireAuth, requireAdmin, requireOwner, destroySessions } from '../auth.js';
import { sendTo, disconnect, onlineIds } from '../events.js';
import { str, int, bad, HttpError } from '../util.js';
import { personSummary, jobOf } from './common.js';
import { permsOf } from '../perms.js';
import { storeUsage } from '../store.js';

export const admin = express.Router();
admin.use(requireAuth, requireAdmin, (req, res, next) => {
  // Los cambios del panel (puestos, cargos, permisos...) se guardan al momento para que
  // las demás copias del servidor los vean enseguida.
  if (req.method !== 'GET') res.locals.saveNow = true;
  next();
});

const fmt = (n) => new Intl.NumberFormat('es-ES').format(n) + ' €';

function target(req, { protect = false } = {}) {
  const u = q.user(String(req.params.id));
  if (!u) throw new HttpError(404, 'Jugador no encontrado.');
  if (protect) {
    if (u.id === req.user.id) throw bad('No puedes hacerte esto a ti mismo.');
    const tp = permsOf(u);
    if (tp.mainOwner) throw new HttpError(403, 'No se puede actuar sobre el propietario principal.');
    if (tp.owner && !req.perms.mainOwner) throw new HttpError(403, 'Solo el propietario principal puede actuar sobre otros propietarios.');
    if (u.is_admin && !req.perms.owner) throw new HttpError(403, 'Solo el propietario puede actuar sobre otros administradores.');
  }
  return u;
}

admin.get('/users', (req, res) => {
  const online = onlineIds();
  const rows = db.prepare('SELECT * FROM users ORDER BY registered DESC, last_login DESC').all();
  res.json(rows.map((u) => {
    const p = permsOf(u);
    return personSummary(u, {
      money: u.money,
      isAdmin: !!u.is_admin,
      isOwner: p.owner,
      mainOwner: p.mainOwner,
      banned: !!u.banned,
      online: online.has(u.id),
      lastLogin: u.last_login,
      createdAt: u.created_at,
    });
  }));
});

// Dónde se guardan los datos y, en modo ahorro, cuánto se ha gastado del límite gratuito del mes.
admin.get('/storage', (req, res) => res.json({ mode: settings.storage, usage: storeUsage() }));

admin.post('/users/:id/job', (req, res) => {
  const u = target(req);
  const faction = String(req.body?.faction || '');
  if (!FACTIONS[faction]) throw bad('Facción no válida.');
  const rank = int(req.body?.rank ?? 0, { min: 0, max: FACTIONS[faction].ranks.length - 1, field: 'Rango' });
  // Al cambiar de cuerpo empieza fuera de servicio.
  db.prepare("UPDATE users SET faction = ?, rank = ?, duty_status = CASE WHEN faction = ? THEN duty_status ELSE 'fuera' END WHERE id = ?")
    .run(faction, rank, faction, u.id);
  const fresh = q.user(u.id);
  const job = jobOf(fresh);
  log(req.user, 'cambio_empleo', fresh, `${job.factionName} · ${job.rankName}`);
  sendTo(u.id, 'me:update', { message: `Tu empleo ha cambiado: ${job.rankName} · ${job.factionName}`, kind: 'info', refresh: true });
  res.json({ ok: true, job });
});

admin.post('/users/:id/money', (req, res) => {
  const u = target(req);
  const amount = int(req.body?.amount, { min: -10_000_000, max: 10_000_000, field: 'Importe' });
  if (amount === 0) throw bad('El importe no puede ser 0.');
  const reason = str(req.body?.reason || 'Ajuste de administración', { max: 80, field: 'Motivo' });
  db.prepare('UPDATE users SET money = money + ? WHERE id = ?').run(amount, u.id);
  addTransaction(u.id, amount, 'admin', reason);
  log(req.user, 'ajuste_dinero', u, `${amount > 0 ? '+' : ''}${fmt(amount)} · ${reason}`);
  sendTo(u.id, 'me:update', { message: `${amount > 0 ? 'Ingreso' : 'Cargo'} en tu cuenta: ${fmt(Math.abs(amount))} (${reason})`, kind: amount > 0 ? 'success' : 'warning' });
  res.json({ ok: true, money: q.user(u.id).money });
});

admin.post('/users/:id/kick', (req, res) => {
  const u = target(req, { protect: true });
  destroySessions(u.id);
  disconnect(u.id);
  log(req.user, 'expulsado', u, null);
  res.json({ ok: true });
});

admin.post('/users/:id/ban', (req, res) => {
  const u = target(req, { protect: true });
  const banned = !!req.body?.banned;
  db.prepare('UPDATE users SET banned = ? WHERE id = ?').run(banned ? 1 : 0, u.id);
  if (banned) {
    destroySessions(u.id);
    disconnect(u.id);
  }
  log(req.user, banned ? 'bloqueado' : 'desbloqueado', u, null);
  res.json({ ok: true, banned });
});

admin.post('/users/:id/admin', requireOwner, (req, res) => {
  const u = target(req, { protect: true });
  const isAdmin = !!req.body?.isAdmin;
  db.prepare('UPDATE users SET is_admin = ? WHERE id = ?').run(isAdmin ? 1 : 0, u.id);
  log(req.user, isAdmin ? 'acceso_admin' : 'quitar_admin', u, null);
  sendTo(u.id, 'me:update', {
    message: isAdmin ? 'Te han dado acceso al Panel de Administración.' : 'Ya no tienes acceso al Panel de Administración.',
    kind: 'info', refresh: true,
  });
  res.json({ ok: true, isAdmin });
});

// Control total (acceso de propietario). Lo da cualquier propietario; solo el principal lo quita.
admin.post('/users/:id/owner', requireOwner, (req, res) => {
  const u = target(req, { protect: true });
  const isOwner = !!req.body?.isOwner;
  if (isOwner) {
    db.prepare('UPDATE users SET is_owner = 1, is_admin = 1, owner_by = ? WHERE id = ?').run(req.user.id, u.id);
  } else {
    if (!req.perms.mainOwner) throw new HttpError(403, 'Solo el propietario principal puede quitar el control total.');
    db.prepare('UPDATE users SET is_owner = 0, owner_by = NULL WHERE id = ?').run(u.id);
  }
  log(req.user, isOwner ? 'acceso_propietario' : 'quitar_propietario', u, null);
  sendTo(u.id, 'me:update', {
    message: isOwner ? 'Te han dado el control total de la tablet (acceso de propietario).' : 'Ya no tienes el control total de la tablet.',
    kind: 'info', refresh: true,
  });
  res.json({ ok: true, isOwner });
});

// Cargo del servidor (Staff, Cofundador, Fundador): sueldo extra en cada nómina. Lo asigna un propietario.
admin.post('/users/:id/staff', requireOwner, (req, res) => {
  const u = target(req);
  const role = String(req.body?.role || '');
  if (role && !STAFF_ROLES[role]) throw bad('Cargo no válido.');
  const self = u.id === req.user.id;
  const tp = permsOf(u);
  if (!self && tp.mainOwner && !req.perms.mainOwner) throw new HttpError(403, 'Solo el propietario principal decide su propio cargo.');
  if (!self && tp.owner && !req.perms.mainOwner) throw new HttpError(403, 'Solo el propietario principal puede cambiar el cargo de quien tiene el control total.');
  db.prepare('UPDATE users SET staff_role = ? WHERE id = ?').run(role || null, u.id);
  const r = STAFF_ROLES[role];
  log(req.user, 'cargo_staff', u, r ? `${r.name} · ${r.salary} €` : 'Sin cargo');
  if (!self) sendTo(u.id, 'me:update', { message: r ? `Ahora eres ${r.name} del servidor: cobrarás ${new Intl.NumberFormat('es-ES').format(r.salary)} € extra con cada nómina.` : 'Ya no tienes cargo en el servidor.', kind: 'info', refresh: true });
  res.json({ ok: true, staff: r ? { key: role, ...r } : null });
});

admin.post('/users/:id/reset-dni', (req, res) => {
  const u = target(req, { protect: true });
  if (!u.registered) throw bad('Este jugador no tiene DNI.');
  db.prepare('UPDATE users SET registered = 0, dni = NULL WHERE id = ?').run(u.id);
  log(req.user, 'dni_anulado', u, u.dni);
  sendTo(u.id, 'me:update', { message: 'Tu DNI ha sido anulado. Tienes que volver a sacártelo.', kind: 'warning', refresh: true });
  res.json({ ok: true });
});

admin.get('/logs', (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 150, 500);
  res.json(db.prepare('SELECT * FROM logs ORDER BY id DESC LIMIT ?').all(limit));
});
