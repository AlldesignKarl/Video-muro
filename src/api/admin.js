import express from 'express';
import { FACTIONS, STAFF_ROLES, settings } from '../config.js';
import { db, q, addTransaction, log, rpName, tx } from '../db.js';
import { requireAuth, requireAdmin, requireOwner, destroySessions } from '../auth.js';
import { sendTo, disconnect, onlineIds } from '../events.js';
import { str, int, bad, HttpError } from '../util.js';
import { personSummary, jobOf } from './common.js';
import { permsOf } from '../perms.js';
import { storeUsage } from '../store.js';
import { dniWebhook, saveDniWebhook, maskWebhook, sendWebhook, dniEmbed, WEBHOOK_RE } from '../discord.js';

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
  const names = new Map(rows.map((u) => [u.id, rpName(u)]));
  res.json(rows.map((u) => {
    const p = permsOf(u);
    return personSummary(u, {
      money: u.money,
      isAdmin: !!u.is_admin,
      adminById: u.is_admin ? u.admin_by || null : null,
      adminBy: u.is_admin && u.admin_by ? names.get(u.admin_by) || null : null,
      isOwner: p.owner,
      mainOwner: p.mainOwner,
      // Propietario fijado en la configuración del servidor (OWNER_DISCORD_IDS): no se puede borrar.
      fixedOwner: settings.ownerIds.includes(u.id),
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
  // Solo el propietario principal ingresa o quita dinero: ni moderadores ni quien tiene control total.
  if (!req.perms.mainOwner) throw new HttpError(403, 'Solo el propietario del servidor puede añadir o quitar dinero.');
  const u = target(req);
  const cap = 1_000_000_000;
  const amount = int(req.body?.amount, { min: -cap, max: cap, field: 'Importe' });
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
  // Bloquear es echarle del todo: también pierde el acceso al panel y el control total, si los tenía.
  if (banned) db.prepare('UPDATE users SET is_admin = 0, admin_by = NULL, is_owner = 0, owner_by = NULL WHERE id = ?').run(u.id);
  if (banned) {
    destroySessions(u.id);
    disconnect(u.id);
  }
  log(req.user, banned ? 'bloqueado' : 'desbloqueado', u, null);
  res.json({ ok: true, banned });
});

// Moderadores: cualquiera del panel puede añadir a otros. Quitar el acceso: el propietario a cualquiera,
// y un moderador solo a quien haya añadido él.
admin.post('/users/:id/admin', (req, res) => {
  const u = target(req);
  if (u.id === req.user.id) throw bad('No puedes cambiar tu propio acceso.');
  if (permsOf(u).owner) throw new HttpError(403, 'Tiene el control total: siempre entra en el panel.');
  const isAdmin = !!req.body?.isAdmin;
  if (isAdmin && u.banned) throw bad('Está bloqueado: desbloquéalo antes de darle acceso.');
  if (!isAdmin && !req.perms.owner && u.admin_by !== req.user.id) {
    throw new HttpError(403, 'Solo puedes quitar el acceso a quien hayas añadido tú. A los demás se lo quita el propietario.');
  }
  if (!!u.is_admin === isAdmin) return res.json({ ok: true, isAdmin });
  db.prepare('UPDATE users SET is_admin = ?, admin_by = ? WHERE id = ?').run(isAdmin ? 1 : 0, isAdmin ? req.user.id : null, u.id);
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

// Recuperar cuenta: pasa todo lo de una cuenta (DNI, dinero, empleo, vehículos, licencias, multas...)
// a otra, por ejemplo si alguien entró con otra cuenta de Discord. La cuenta vieja se borra.
const PROFILE = ['registered', 'first_name', 'last_name1', 'last_name2', 'sex', 'birth_date', 'birth_place', 'address',
  'roblox', 'roblox_id', 'dni', 'soporte', 'can', 'equipo', 'iban', 'issued_at', 'expires_at', 'faction', 'rank', 'money',
  'last_salary_at', 'wanted_manual', 'wanted_reason', 'wanted_by', 'wanted_at', 'duty_status', 'duty_at'];
const MOVE = [
  ['fines', 'user_id'], ['fines', 'officer_id'], ['arrests', 'user_id'], ['arrests', 'officer_id'],
  ['seizures', 'user_id'], ['seizures', 'officer_id'], ['wanted_vehicles', 'officer_id'], ['alerts', 'user_id'],
  ['transactions', 'user_id'], ['vehicles', 'user_id'], ['weapon_licenses', 'user_id'], ['joint_requests', 'from_id'],
  ['users', 'admin_by'], ['users', 'owner_by'], ['corps_posts', 'user_id'],
  ['section_members', 'user_id'], ['section_requests', 'user_id'], ['section_messages', 'user_id'],
];

admin.post('/users/:id/merge', requireOwner, (req, res) => {
  const from = q.user(String(req.params.id));
  const to = q.user(String(req.body?.into || ''));
  if (!from || !to) throw new HttpError(404, 'Jugador no encontrado.');
  if (from.id === to.id) throw bad('Elige otra cuenta distinta.');
  const fp = permsOf(from);
  const tp = permsOf(to);
  if ((fp.mainOwner || tp.mainOwner) && !req.perms.mainOwner) throw new HttpError(403, 'Solo el propietario principal puede recuperar la cuenta del propietario.');
  if ((fp.owner || tp.owner) && !req.perms.owner) throw new HttpError(403, 'Solo el propietario.');
  tx(() => {
    if (from.registered) {
      // Los datos de la cuenta vieja (la que se recupera) sustituyen a los de la nueva.
      db.prepare('UPDATE users SET dni = NULL WHERE id = ?').run(from.id);
      db.prepare(`UPDATE users SET ${PROFILE.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...PROFILE.map((c) => from[c] ?? null), to.id);
    }
    // Permisos y cargo: se queda con lo mejor de las dos.
    const ownerFlag = from.is_owner || to.is_owner ? 1 : 0;
    const ownerBy = (from.is_owner && !from.owner_by) || (to.is_owner && !to.owner_by) ? null : (to.owner_by || from.owner_by || null);
    db.prepare('UPDATE users SET is_owner = ?, owner_by = ?, is_admin = ?, admin_by = COALESCE(admin_by, ?), staff_role = COALESCE(staff_role, ?) WHERE id = ?')
      .run(ownerFlag, ownerFlag ? ownerBy : null, from.is_admin || to.is_admin ? 1 : 0, from.admin_by, from.staff_role, to.id);
    // OR IGNORE: si las dos cuentas estaban en la misma sección, se queda la de la cuenta nueva.
    for (const [table, col] of MOVE) db.prepare(`UPDATE OR IGNORE ${table} SET ${col} = ? WHERE ${col} = ?`).run(to.id, from.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(from.id);
    db.prepare('DELETE FROM users WHERE id = ?').run(from.id);
  });
  const after = q.user(to.id);
  log(req.user, 'cuenta_recuperada', after, `Datos de ${rpName(from)} (@${from.username}) pasados a @${to.username}`);
  disconnect(from.id);
  sendTo(to.id, 'me:update', { message: 'Se han recuperado los datos de tu cuenta antigua.', kind: 'info', refresh: true });
  res.json({ ok: true, user: personSummary(after, { money: after.money }) });
});

// Eliminar una cuenta (cuentas repetidas o antiguas): solo el propietario. Se borra con su DNI, dinero,
// vehículos, licencias y antecedentes. El propietario fijado en la configuración no se puede borrar.
admin.post('/users/:id/delete', requireOwner, (req, res) => {
  const u = q.user(String(req.params.id));
  if (!u) throw new HttpError(404, 'Jugador no encontrado.');
  if (u.id === req.user.id) throw bad('No puedes borrar tu propia cuenta.');
  if (settings.ownerIds.includes(u.id)) throw new HttpError(403, 'Es el propietario fijado en la configuración del servidor: no se puede borrar.');
  const tp = permsOf(u);
  if ((tp.owner || tp.mainOwner) && !req.perms.mainOwner) throw new HttpError(403, 'Solo el propietario principal puede borrar a otro propietario.');
  log(req.user, 'cuenta_borrada', u, u.dni ? `DNI ${u.dni}` : null);
  tx(() => {
    db.prepare('UPDATE users SET admin_by = NULL WHERE admin_by = ?').run(u.id);
    db.prepare('UPDATE users SET owner_by = NULL WHERE owner_by = ?').run(u.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
  });
  disconnect(u.id);
  res.json({ ok: true });
});

admin.post('/users/:id/reset-dni', (req, res) => {
  const u = target(req, { protect: true });
  if (!u.registered) throw bad('Este jugador no tiene DNI.');
  db.prepare('UPDATE users SET registered = 0, dni = NULL WHERE id = ?').run(u.id);
  log(req.user, 'dni_anulado', u, u.dni);
  sendTo(u.id, 'me:update', { message: 'Tu DNI ha sido anulado. Tienes que volver a sacártelo.', kind: 'warning', refresh: true });
  res.json({ ok: true });
});

/* ---------- Discord: avisos de DNI en un canal (solo el propietario principal) ---------- */
const onlyMainOwner = (req) => { if (!req.perms.mainOwner) throw new HttpError(403, 'Solo el propietario del servidor puede conectar Discord.'); };
const discordState = () => { const w = dniWebhook(); return { connected: !!w.url, source: w.source, webhook: maskWebhook(w.url) }; };

admin.get('/discord', (req, res) => { onlyMainOwner(req); res.json(discordState()); });

admin.post('/discord', async (req, res, next) => {
  try {
    onlyMainOwner(req);
    const url = String(req.body?.webhook || '').trim();
    if (!WEBHOOK_RE.test(url)) throw bad('Eso no es un enlace de webhook de Discord. Tiene que empezar por https://discord.com/api/webhooks/');
    if (dniWebhook().source === 'env') throw bad('El webhook está puesto en Vercel (DISCORD_DNI_WEBHOOK): cámbialo allí.');
    // Se prueba antes de guardarlo, para no dejar puesto un enlace que no funciona.
    const out = await sendWebhook(url, { content: '✅ Tablet de **Castelldefels RP** conectada: aquí saldrán los DNI nuevos.' });
    if (!out.ok) throw bad(`No se pudo publicar en ese canal: ${out.error}.`);
    saveDniWebhook(url, req.user.id);
    log(req.user, 'discord_conectado', null, 'Avisos de DNI');
    res.json(discordState());
  } catch (err) { next(err); }
});

admin.delete('/discord', (req, res) => {
  onlyMainOwner(req);
  if (dniWebhook().source === 'env') throw bad('El webhook está puesto en Vercel (DISCORD_DNI_WEBHOOK): quítalo allí.');
  saveDniWebhook(null, req.user.id);
  log(req.user, 'discord_desconectado', null, 'Avisos de DNI');
  res.json(discordState());
});

/** Publica de prueba la ficha del DNI del propio propietario. */
admin.post('/discord/test', async (req, res, next) => {
  try {
    onlyMainOwner(req);
    const { url } = dniWebhook();
    if (!url) throw bad('Primero conecta un canal.');
    const me = q.user(req.user.id);
    const embed = me.registered ? await dniEmbed(me) : { title: '🪪 Prueba', description: 'Así saldrán los DNI nuevos.', color: 0x2f6bff };
    const out = await sendWebhook(url, { content: '🧪 Mensaje de prueba desde el panel:', embeds: [embed] });
    if (!out.ok) throw bad(`No se pudo publicar: ${out.error}.`);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

admin.get('/logs', (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 150, 500);
  res.json(db.prepare('SELECT * FROM logs ORDER BY id DESC LIMIT ?').all(limit));
});
