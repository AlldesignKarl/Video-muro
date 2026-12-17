import express from 'express';
import { FACTIONS, STAFF_ROLES, settings } from '../config.js';
import { db, q, addTransaction, log, rpName, tx } from '../db.js';
import { requireAuth, requireAdmin, requireOwner, destroySessions } from '../auth.js';
import { sendTo, disconnect, onlineIds } from '../events.js';
import { str, int, bad, HttpError, asyncRoute } from '../util.js';
import { personSummary, jobOf } from './common.js';
import { permsOf } from '../perms.js';
import { storeUsage } from '../store.js';
import { dniWebhook, saveDniWebhook, pjWebhook, savePjWebhook, weaponsWebhook, saveWeaponsWebhook, weaponRequestMessage, getSetting, setSetting, maskWebhook, sendWebhook, dniEmbed, pjSlotsEmbed, WEBHOOK_RE, announcePjSlots } from '../discord.js';
import { botLinkState, newBotLinkKey, removeBotLinkKey } from './botlink.js';
import { accountOf, accountIdOf, charsOf, slotsOf, isLocked, sendToAccount, accountCharIds, MAX_SLOTS } from '../characters.js';

export const admin = express.Router();
admin.use(requireAuth, requireAdmin, (req, res, next) => {
  // Los cambios del panel (puestos, cargos, permisos...) se guardan al momento para que
  // las demás copias del servidor los vean enseguida.
  if (req.method !== 'GET') res.locals.saveNow = true;
  next();
});

const fmt = (n) => new Intl.NumberFormat('es-ES').format(n) + ' €';

// account: true → se actúa sobre la cuenta (permisos, bloqueos, PJ...) aunque se elija uno de sus personajes.
function target(req, { protect = false, account = false } = {}) {
  let u = q.user(String(req.params.id));
  if (!u) throw new HttpError(404, 'Jugador no encontrado.');
  if (account) u = accountOf(u);
  if (protect) {
    if (accountIdOf(u) === accountIdOf(req.user)) throw bad('No puedes hacerte esto a ti mismo.');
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
  const byId = new Map(rows.map((u) => [u.id, u]));
  const charCount = new Map();
  for (const u of rows) if (u.account_id) charCount.set(u.account_id, (charCount.get(u.account_id) || 0) + 1);
  res.json(rows.map((u) => {
    // Permisos, bloqueo y número de PJ son de la cuenta (el PJ 1); lo demás, de cada personaje.
    const acc = (u.account_id && byId.get(u.account_id)) || u;
    const p = permsOf(u);
    return personSummary(u, {
      money: u.money,
      isAdmin: !!acc.is_admin,
      adminById: acc.is_admin ? acc.admin_by || null : null,
      adminBy: acc.is_admin && acc.admin_by ? names.get(acc.admin_by) || null : null,
      isOwner: p.owner,
      mainOwner: p.mainOwner,
      // Propietario fijado en la configuración del servidor (OWNER_DISCORD_IDS): no se puede borrar.
      fixedOwner: settings.ownerIds.includes(u.id),
      banned: !!acc.banned,
      online: online.has(u.id),
      accountId: acc.id,
      accountName: acc.username,
      charSlot: u.char_slot || 1,
      charSlots: Math.max(1, Math.min(MAX_SLOTS, acc.char_slots || 1)),
      charCount: 1 + (charCount.get(acc.id) || 0),
      charLocked: (u.char_slot || 1) > Math.max(1, Math.min(MAX_SLOTS, acc.char_slots || 1)),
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
  // Cualquiera del panel (moderadores y propietarios) puede ingresar o quitar dinero a cualquier jugador.
  // Queda en el registro de actividad quién lo hizo, a quién y por qué.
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
  const u = target(req, { protect: true, account: true });
  const ids = accountCharIds(u);
  destroySessions(u.id);
  for (const id of ids) disconnect(id);
  log(req.user, 'expulsado', u, null);
  res.json({ ok: true });
});

admin.post('/users/:id/ban', (req, res) => {
  const u = target(req, { protect: true, account: true });
  const banned = !!req.body?.banned;
  const ids = accountCharIds(u);
  // Se bloquea la cuenta entera: todos sus personajes.
  db.prepare('UPDATE users SET banned = ? WHERE id = ? OR account_id = ?').run(banned ? 1 : 0, u.id, u.id);
  // Bloquear es echarle del todo: también pierde el acceso al panel y el control total, si los tenía.
  if (banned) db.prepare('UPDATE users SET is_admin = 0, admin_by = NULL, is_owner = 0, owner_by = NULL WHERE id = ?').run(u.id);
  if (banned) {
    destroySessions(u.id);
    for (const id of ids) disconnect(id);
  }
  log(req.user, banned ? 'bloqueado' : 'desbloqueado', u, null);
  res.json({ ok: true, banned });
});

// Moderadores: cualquiera del panel puede añadir a otros. Quitar el acceso: el propietario a cualquiera,
// y un moderador solo a quien haya añadido él.
admin.post('/users/:id/admin', (req, res) => {
  const u = target(req, { account: true });
  const me = accountIdOf(req.user);
  if (u.id === me) throw bad('No puedes cambiar tu propio acceso.');
  if (permsOf(u).owner) throw new HttpError(403, 'Tiene el control total: siempre entra en el panel.');
  const isAdmin = !!req.body?.isAdmin;
  if (isAdmin && u.banned) throw bad('Está bloqueado: desbloquéalo antes de darle acceso.');
  if (!isAdmin && !req.perms.owner && u.admin_by !== me) {
    throw new HttpError(403, 'Solo puedes quitar el acceso a quien hayas añadido tú. A los demás se lo quita el propietario.');
  }
  if (!!u.is_admin === isAdmin) return res.json({ ok: true, isAdmin });
  db.prepare('UPDATE users SET is_admin = ?, admin_by = ? WHERE id = ?').run(isAdmin ? 1 : 0, isAdmin ? me : null, u.id);
  log(req.user, isAdmin ? 'acceso_admin' : 'quitar_admin', u, null);
  sendToAccount(u, 'me:update', {
    message: isAdmin ? 'Te han dado acceso al Panel de Administración.' : 'Ya no tienes acceso al Panel de Administración.',
    kind: 'info', refresh: true,
  });
  res.json({ ok: true, isAdmin });
});

// Control total (acceso de propietario). Lo da cualquier propietario; solo el principal lo quita.
admin.post('/users/:id/owner', requireOwner, (req, res) => {
  const u = target(req, { protect: true, account: true });
  const isOwner = !!req.body?.isOwner;
  if (isOwner) {
    db.prepare('UPDATE users SET is_owner = 1, is_admin = 1, owner_by = ? WHERE id = ?').run(accountIdOf(req.user), u.id);
  } else {
    if (!req.perms.mainOwner) throw new HttpError(403, 'Solo el propietario principal puede quitar el control total.');
    db.prepare('UPDATE users SET is_owner = 0, owner_by = NULL WHERE id = ?').run(u.id);
  }
  log(req.user, isOwner ? 'acceso_propietario' : 'quitar_propietario', u, null);
  sendToAccount(u, 'me:update', {
    message: isOwner ? 'Te han dado el control total de la tablet (acceso de propietario).' : 'Ya no tienes el control total de la tablet.',
    kind: 'info', refresh: true,
  });
  res.json({ ok: true, isOwner });
});

// Cargo del servidor (Staff, Cofundador, Fundador): sueldo extra en cada nómina. Lo asigna un propietario.
admin.post('/users/:id/staff', requireOwner, (req, res) => {
  // El cargo (y su sueldo extra) es de la cuenta: se cobra en el PJ 1.
  const u = target(req, { account: true });
  const role = String(req.body?.role || '');
  if (role && !STAFF_ROLES[role]) throw bad('Cargo no válido.');
  const self = u.id === accountIdOf(req.user);
  const tp = permsOf(u);
  if (!self && tp.mainOwner && !req.perms.mainOwner) throw new HttpError(403, 'Solo el propietario principal decide su propio cargo.');
  if (!self && tp.owner && !req.perms.mainOwner) throw new HttpError(403, 'Solo el propietario principal puede cambiar el cargo de quien tiene el control total.');
  db.prepare('UPDATE users SET staff_role = ? WHERE id = ?').run(role || null, u.id);
  const r = STAFF_ROLES[role];
  log(req.user, 'cargo_staff', u, r ? `${r.name} · ${r.salary} €` : 'Sin cargo');
  if (!self) sendToAccount(u, 'me:update', { message: r ? `Ahora eres ${r.name} del servidor: cobrarás ${new Intl.NumberFormat('es-ES').format(r.salary)} € extra con cada nómina.` : 'Ya no tienes cargo en el servidor.', kind: 'info', refresh: true });
  res.json({ ok: true, staff: r ? { key: role, ...r } : null });
});

// Recuperar cuenta: pasa todo lo de una cuenta (DNI, dinero, empleo, vehículos, licencias, multas...)
// a otra, por ejemplo si alguien entró con otra cuenta de Discord. La cuenta vieja se borra.
const PROFILE = ['registered', 'first_name', 'last_name1', 'last_name2', 'sex', 'birth_date', 'birth_place', 'address',
  'roblox', 'roblox_id', 'dni', 'soporte', 'can', 'equipo', 'iban', 'issued_at', 'expires_at', 'faction', 'rank', 'money',
  'last_salary_at', 'wanted_manual', 'wanted_reason', 'wanted_by', 'wanted_at', 'duty_status', 'duty_at', 'license_points'];
const MOVE = [
  ['fines', 'user_id'], ['fines', 'officer_id'], ['arrests', 'user_id'], ['arrests', 'officer_id'],
  ['seizures', 'user_id'], ['seizures', 'officer_id'], ['wanted_vehicles', 'officer_id'], ['alerts', 'user_id'],
  ['transactions', 'user_id'], ['vehicles', 'user_id'], ['weapon_licenses', 'user_id'], ['joint_requests', 'from_id'],
  ['license_points', 'user_id'], ['breath_tests', 'user_id'], ['messages', 'from_id'], ['messages', 'to_id'], ['ads', 'user_id'], ['complaints', 'user_id'], ['complaints', 'accused_id'], ['complaints', 'assigned_id'], ['health_cards', 'user_id'], ['medical_appointments', 'user_id'], ['medical_reports', 'user_id'], ['medical_reports', 'staff_id'], ['medical_appointments', 'staff_id'],
  ['users', 'admin_by'], ['users', 'owner_by'], ['corps_posts', 'user_id'],
  ['section_members', 'user_id'], ['section_requests', 'user_id'], ['section_messages', 'user_id'],
];

admin.post('/users/:id/merge', requireOwner, (req, res) => {
  const from = q.user(String(req.params.id));
  const to = q.user(String(req.body?.into || ''));
  if (!from || !to) throw new HttpError(404, 'Jugador no encontrado.');
  if (from.id === to.id) throw bad('Elige otra cuenta distinta.');
  if (from.account_id || to.account_id) throw bad('Eso es un personaje (PJ 2, 3...), no una cuenta. Recuperar cuenta solo funciona entre cuentas.');
  if (charsOf(from.id).length > 1) throw bad('La cuenta antigua tiene más personajes: no se puede recuperar así.');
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
  if (u.id === req.user.id || u.id === accountIdOf(req.user)) throw bad('No puedes borrar tu propia cuenta.');
  if (settings.ownerIds.includes(u.id)) throw new HttpError(403, 'Es el propietario fijado en la configuración del servidor: no se puede borrar.');
  const tp = permsOf(u);
  if ((tp.owner || tp.mainOwner) && !req.perms.mainOwner) throw new HttpError(403, 'Solo el propietario principal puede borrar a otro propietario.');
  // Borrar una cuenta borra también sus personajes; borrar un PJ solo borra ese PJ.
  const gone = u.account_id ? [u.id] : accountCharIds(u);
  log(req.user, u.account_id ? 'pj_borrado' : 'cuenta_borrada', u, [u.dni ? `DNI ${u.dni}` : null, u.account_id ? `PJ ${u.char_slot}` : null].filter(Boolean).join(' · ') || null);
  tx(() => {
    for (const id of gone) {
      db.prepare('UPDATE users SET admin_by = NULL WHERE admin_by = ?').run(id);
      db.prepare('UPDATE users SET owner_by = NULL WHERE owner_by = ?').run(id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      db.prepare('DELETE FROM users WHERE id = ?').run(id);
    }
    if (u.account_id) db.prepare('UPDATE users SET active_char = NULL WHERE id = ? AND active_char = ?').run(u.account_id, u.id);
  });
  for (const id of gone) disconnect(id);
  res.json({ ok: true });
});

// Personajes (PJ): cuántos puede tener la cuenta (1 a 5), por ejemplo para quien lo compra en el servidor.
// Si se le quitan, los PJ que sobran no se borran: se quedan bloqueados hasta que se le vuelvan a dar.
admin.post('/users/:id/slots', asyncRoute(async (req, res) => {
  const u = target(req, { account: true });
  const slots = Number(req.body?.slots);
  if (!Number.isInteger(slots) || slots < 1 || slots > MAX_SLOTS) throw bad(`Elige entre 1 y ${MAX_SLOTS} personajes.`);
  if (u.banned && slots > 1) throw bad('Está bloqueado: desbloquéalo antes de darle más PJ.');
  const before = slotsOf(u);
  if (before === slots) return res.json({ ok: true, slots });
  db.prepare('UPDATE users SET char_slots = ? WHERE id = ?').run(slots, u.id);
  const acc = q.user(u.id);
  // Quien estaba jugando con un PJ que ahora queda bloqueado vuelve a su PJ 1.
  const locked = charsOf(acc.id).filter((c) => isLocked(c)).map((c) => c.id);
  for (const id of locked) {
    db.prepare('UPDATE sessions SET user_id = ? WHERE user_id = ?').run(acc.id, id);
    disconnect(id);
  }
  if (locked.includes(acc.active_char)) db.prepare('UPDATE users SET active_char = NULL WHERE id = ?').run(acc.id);
  log(req.user, 'pj_slots', acc, `${before} → ${slots} PJ`);
  sendToAccount(acc, 'me:update', {
    message: slots > before
      ? `¡Ya puedes tener ${slots} personajes! Créalos en «Mis personajes», abajo del todo en el menú.`
      : `Tu cuenta ahora tiene ${slots} ${slots === 1 ? 'personaje' : 'personajes'}.`,
    kind: slots > before ? 'success' : 'info', refresh: true,
  });
  // Aviso en Discord (si está conectado). No hace fallar el cambio.
  await announcePjSlots(acc, before, slots, req.user);
  res.json({ ok: true, slots });
}));

admin.post('/users/:id/reset-dni', (req, res) => {
  const u = target(req, { protect: true });
  if (!u.registered) throw bad('Este jugador no tiene DNI.');
  db.prepare('UPDATE users SET registered = 0, dni = NULL WHERE id = ?').run(u.id);
  log(req.user, 'dni_anulado', u, u.dni);
  sendTo(u.id, 'me:update', { message: 'Tu DNI ha sido anulado. Tienes que volver a sacártelo.', kind: 'warning', refresh: true });
  res.json({ ok: true });
});

/* ---------- Discord: avisos en canales (solo quien tiene el rol de dueño) ----------
   kind 'dni' → DNI nuevos. kind 'pj' → personajes dados o quitados por moderación (si no tiene canal
   propio, salen en el de los DNI). */
// Solo quien tiene el rol de dueño (el propietario o a quien se lo haya dado): los moderadores no lo ven.
const onlyMainOwner = (req) => { if (!req.perms.creator) throw new HttpError(403, 'Solo el creador de la tablet puede ver y conectar Discord.'); };
// Nombre que le pone el dueño a cada canal (p. ej. «#licencias-armas»), para saber a dónde va cada aviso.
const NAME_KEY = (kind) => `discord_${kind}_name`;
const channelName = (kind) => getSetting(NAME_KEY(kind)) || '';
const discordState = () => {
  const w = dniWebhook();
  const p = pjWebhook();
  const a = weaponsWebhook();
  return {
    connected: !!w.url, source: w.source, webhook: maskWebhook(w.url), name: channelName('dni'),
    pj: { own: p.own, connected: !!p.url, webhook: p.own ? maskWebhook(p.url) : null, name: channelName('pj') },
    armas: { connected: !!a.url, webhook: maskWebhook(a.url), name: channelName('armas') },
  };
};
const KINDS = ['dni', 'pj', 'armas'];
const kindOf = (req) => { const k = String(req.body?.kind || req.query.kind || 'dni'); return KINDS.includes(k) ? k : 'dni'; };
const SAVE = { dni: saveDniWebhook, pj: savePjWebhook, armas: saveWeaponsWebhook };
const TITLE = { dni: 'Avisos de DNI', pj: 'Avisos de PJ', armas: 'Licencias de armas' };
const HELLO = {
  dni: '✅ Tablet de **Castelldefels RP** conectada: aquí saldrán los DNI nuevos.',
  pj: '✅ Tablet de **Castelldefels RP** conectada: aquí saldrán los personajes (PJ) que dé la moderación.',
  armas: '✅ Tablet de **Castelldefels RP** conectada: aquí saldrán las solicitudes de licencia de armas, con botones para aceptarlas o rechazarlas.',
};
const cleanName = (v) => String(v || '').trim().replace(/\s+/g, ' ').slice(0, 60);

admin.get('/discord', (req, res) => { onlyMainOwner(req); res.json(discordState()); });

admin.post('/discord', async (req, res, next) => {
  try {
    onlyMainOwner(req);
    const kind = kindOf(req);
    const url = String(req.body?.webhook || '').trim();
    const name = cleanName(req.body?.name);
    // Solo cambiar el nombre del canal (sin tocar el enlace).
    if (!url && req.body?.name !== undefined) {
      setSetting(NAME_KEY(kind), name || null, req.user.id);
      return res.json(discordState());
    }
    if (!WEBHOOK_RE.test(url)) throw bad('Eso no es un enlace de webhook de Discord. Tiene que empezar por https://discord.com/api/webhooks/');
    if (kind === 'dni' && dniWebhook().source === 'env') throw bad('El webhook está puesto en Vercel (DISCORD_DNI_WEBHOOK): cámbialo allí.');
    // Se prueba antes de guardarlo, para no dejar puesto un enlace que no funciona.
    const out = await sendWebhook(url, { content: HELLO[kind] });
    if (!out.ok) throw bad(`No se pudo publicar en ese canal: ${out.error}.`);
    SAVE[kind](url, req.user.id);
    if (req.body?.name !== undefined) setSetting(NAME_KEY(kind), name || null, req.user.id);
    log(req.user, 'discord_conectado', null, `${TITLE[kind]}${name ? ` · ${name}` : ''}`);
    res.json(discordState());
  } catch (err) { next(err); }
});

admin.delete('/discord', (req, res) => {
  onlyMainOwner(req);
  const kind = kindOf(req);
  if (kind === 'dni' && dniWebhook().source === 'env') throw bad('El webhook está puesto en Vercel (DISCORD_DNI_WEBHOOK): quítalo allí.');
  SAVE[kind](null, req.user.id);
  setSetting(NAME_KEY(kind), null, req.user.id);
  log(req.user, 'discord_desconectado', null, TITLE[kind]);
  res.json(discordState());
});

/* Bot de Discord de Castelldefels RP: los DNI hechos con el bot llegan a la tablet (solo el creador). */
const botBase = (req) => `${req.protocol}://${req.get('host')}`;
admin.get('/discord/bot', (req, res) => { onlyMainOwner(req); res.json({ ...botLinkState(), url: botBase(req) }); });
admin.post('/discord/bot', (req, res) => {
  onlyMainOwner(req);
  if (botLinkState().source === 'env') throw bad('La clave está puesta en Vercel (BOT_LINK_KEY): cámbiala allí.');
  res.locals.saveNow = true;
  const key = newBotLinkKey(req.user.id);
  log(req.user, 'discord_conectado', null, 'Bot de Discord (clave nueva)');
  res.json({ ...botLinkState(), url: botBase(req), key });
});
admin.delete('/discord/bot', (req, res) => {
  onlyMainOwner(req);
  if (botLinkState().source === 'env') throw bad('La clave está puesta en Vercel (BOT_LINK_KEY): quítala allí.');
  res.locals.saveNow = true;
  removeBotLinkKey(req.user.id);
  log(req.user, 'discord_desconectado', null, 'Bot de Discord');
  res.json({ ...botLinkState(), url: botBase(req) });
});

/** Mensaje de prueba: la ficha del DNI del propio propietario, un aviso de PJ o una solicitud de licencia de ejemplo. */
admin.post('/discord/test', async (req, res, next) => {
  try {
    onlyMainOwner(req);
    const kind = kindOf(req);
    const { url } = kind === 'pj' ? pjWebhook() : kind === 'armas' ? weaponsWebhook() : dniWebhook();
    if (!url) throw bad('Primero conecta un canal.');
    const me = q.user(req.user.id);
    const acc = accountOf(me);
    let payload;
    if (kind === 'armas') {
      const origin = `${process.env.VERCEL ? 'https' : req.protocol}://${req.get('host')}`;
      const demo = { id: 0, weapon_name: 'Glock 17', weapon_type: 'Pistola', license_class: 'B', price: 2500, reason: 'Mensaje de prueba: así llegarán las solicitudes. Los botones de esta prueba no hacen nada.', status: 'pendiente', created_at: Date.now() };
      payload = { content: '🧪 Mensaje de prueba desde el panel:', ...(await weaponRequestMessage(demo, me, origin)) };
    } else {
      const embed = kind === 'pj' ? pjSlotsEmbed(acc, slotsOf(acc), Math.min(MAX_SLOTS, slotsOf(acc) + 1), me)
        : me.registered ? await dniEmbed(me) : { title: '🪪 Prueba', description: 'Así saldrán los DNI nuevos.', color: 0x2f6bff };
      payload = { content: '🧪 Mensaje de prueba desde el panel:', embeds: [embed] };
    }
    const out = await sendWebhook(url, payload);
    if (!out.ok) throw bad(`No se pudo publicar: ${out.error}.`);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

admin.get('/logs', (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 150, 500);
  res.json(db.prepare('SELECT * FROM logs ORDER BY id DESC LIMIT ?').all(limit));
});
