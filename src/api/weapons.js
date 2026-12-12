// Licencias de armas por solicitud: el ciudadano elige el arma y explica para qué la quiere; se le
// reserva el importe y la solicitud sale en el canal de Discord de licencias con botones Aceptar /
// Rechazar. El staff decide (desde ese mensaje o desde Administración → Licencias de armas) y al
// ciudadano le llega el resultado a la tablet. Si se rechaza o la retira, se le devuelve el dinero.
import express from 'express';
import { WEAPONS } from '../config.js';
import { db, q, tx, addTransaction, log } from '../db.js';
import { requireAuth, requireRegistered, requireAdmin } from '../auth.js';
import { sendTo, toStaff } from '../events.js';
import { text, bad, HttpError, asyncRoute } from '../util.js';
import { officerLabel, personSummary } from './common.js';
import { licenseBlock, issueLicense, serializeRequest, serializeLicense } from './assets.js';
import { weaponsWebhook, sendWebhook, editWebhookMessage, weaponRequestMessage } from '../discord.js';
import { accountIdOf } from '../characters.js';

const fmt = (n) => new Intl.NumberFormat('es-ES').format(n) + ' €';
const originOf = (req) => `${process.env.VERCEL ? 'https' : req.protocol}://${req.get('host')}`;
const byId = (id) => db.prepare('SELECT * FROM weapon_requests WHERE id = ?').get(Number(id));

/** Vuelve a pintar el mensaje de Discord (estado nuevo y sin botones). No falla nunca. */
async function refreshDiscord(r, origin, by) {
  const { url } = weaponsWebhook();
  if (!url || !r.discord_message) return;
  const u = q.user(r.user_id); if (!u) return;
  const out = await editWebhookMessage(url, r.discord_message, await weaponRequestMessage(r, u, origin, { by }));
  if (!out.ok) console.error('Solicitud de licencia: no se pudo actualizar el mensaje de Discord:', out.error);
}

/* ---------- Ciudadano ---------- */
export const weapons = express.Router();
weapons.use('/my/weapons', requireAuth, requireRegistered);

weapons.post('/my/weapons', asyncRoute(async (req, res) => {
  const weapon = WEAPONS.find((w) => w.id === String(req.body?.weaponId || ''));
  if (!weapon) throw bad('Elige un arma del catálogo.');
  const reason = text(req.body?.reason, { max: 800, field: 'Motivo', required: true });
  if (reason.length < 15) throw bad('Explica un poco más por qué quieres la licencia (mínimo 15 letras).');
  const r = tx(() => {
    const u = q.user(req.user.id);
    const blocked = licenseBlock(u);
    if (blocked) throw bad(blocked);
    if (db.prepare("SELECT 1 FROM weapon_licenses WHERE user_id = ? AND weapon_id = ? AND status = 'activa'").get(u.id, weapon.id)) {
      throw bad(`Ya tienes una licencia en vigor para la ${weapon.name}.`);
    }
    if (db.prepare("SELECT 1 FROM weapon_requests WHERE user_id = ? AND weapon_id = ? AND status = 'pendiente'").get(u.id, weapon.id)) {
      throw bad(`Ya tienes una solicitud pendiente para la ${weapon.name}: espera a que el staff la revise.`);
    }
    if (u.money < weapon.price) throw bad(`No tienes saldo suficiente: la licencia de la ${weapon.name} cuesta ${fmt(weapon.price)}.`);
    db.prepare('UPDATE users SET money = money - ? WHERE id = ?').run(weapon.price, u.id);
    addTransaction(u.id, -weapon.price, 'licencia', `Intervención de Armas · Solicitud de licencia ${weapon.license} · ${weapon.name} (se devuelve si la rechazan)`);
    const ins = db.prepare(`INSERT INTO weapon_requests (user_id, weapon_id, weapon_name, weapon_type, license_class, price, reason, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(u.id, weapon.id, weapon.name, weapon.type, weapon.license, weapon.price, reason, Date.now());
    return byId(ins.lastInsertRowid);
  });
  log(req.user, 'licencia_solicitada', req.user, `Solicitud nº ${r.id} · ${r.weapon_name}`);
  // Al canal de Discord de licencias, con los botones para el staff.
  const { url } = weaponsWebhook();
  let discord = false;
  if (url) {
    const out = await sendWebhook(url, await weaponRequestMessage(r, q.user(req.user.id), originOf(req)));
    if (out.ok && out.id) { db.prepare('UPDATE weapon_requests SET discord_message = ? WHERE id = ?').run(out.id, r.id); discord = true; }
    else if (!out.ok) console.error('Solicitud de licencia no publicada en Discord:', out.error);
  }
  toStaff('weapons:request', { id: r.id, who: req.user.first_name ? `${req.user.first_name} ${req.user.last_name1 || ''}`.trim() : req.user.username, weapon: r.weapon_name });
  res.json({ request: serializeRequest(r), money: q.user(req.user.id).money, discord });
}));

weapons.post('/my/weapons/requests/:id/cancel', asyncRoute(async (req, res) => {
  const r = tx(() => {
    const cur = byId(req.params.id);
    if (!cur || cur.user_id !== req.user.id) throw new HttpError(404, 'Solicitud no encontrada.');
    if (cur.status !== 'pendiente') throw bad('Esa solicitud ya está decidida.');
    db.prepare("UPDATE weapon_requests SET status = 'cancelada', decided_at = ? WHERE id = ?").run(Date.now(), cur.id);
    db.prepare('UPDATE users SET money = money + ? WHERE id = ?').run(cur.price, cur.user_id);
    addTransaction(cur.user_id, cur.price, 'licencia', `Intervención de Armas · Devolución · solicitud retirada (${cur.weapon_name})`);
    return byId(cur.id);
  });
  log(req.user, 'licencia_solicitud_retirada', req.user, `Solicitud nº ${r.id} · ${r.weapon_name}`);
  await refreshDiscord(r, originOf(req));
  res.json({ request: serializeRequest(r), money: q.user(req.user.id).money });
}));

/* ---------- Staff ---------- */
export const weaponRequests = express.Router();
weaponRequests.use(requireAuth, requireAdmin);

const staffView = (r) => {
  const u = q.user(r.user_id);
  return { ...serializeRequest(r), person: u ? personSummary(u) : null, age: u?.birth_date ? Math.floor((Date.now() - Date.parse(u.birth_date)) / (365.25 * 864e5)) : null,
    licenses: u ? db.prepare("SELECT * FROM weapon_licenses WHERE user_id = ? AND status = 'activa'").all(u.id).map(serializeLicense) : [] };
};

weaponRequests.get('/', (req, res) => {
  const st = ['pendiente', 'aceptada', 'rechazada', 'cancelada'].includes(req.query.status) ? req.query.status : null;
  const rows = st ? db.prepare('SELECT * FROM weapon_requests WHERE status = ? ORDER BY id DESC LIMIT 100').all(st)
    : db.prepare("SELECT * FROM weapon_requests ORDER BY status = 'pendiente' DESC, id DESC LIMIT 100").all();
  const pending = db.prepare("SELECT COUNT(*) AS n FROM weapon_requests WHERE status = 'pendiente'").get().n;
  res.json({ requests: rows.map(staffView), pending });
});

weaponRequests.get('/:id', (req, res) => {
  const r = byId(req.params.id);
  if (!r) throw new HttpError(404, 'Solicitud no encontrada.');
  res.json(staffView(r));
});

weaponRequests.post('/:id/decide', asyncRoute(async (req, res) => {
  const accept = req.body?.accept === true;
  const note = text(req.body?.note, { max: 500, field: 'Motivo' });
  if (!accept && note.length < 3) throw bad('Escribe el motivo del rechazo: se lo enviamos al ciudadano.');
  const me = q.user(req.user.id);
  const { r, license } = tx(() => {
    const cur = byId(req.params.id);
    if (!cur) throw new HttpError(404, 'Solicitud no encontrada.');
    if (cur.status !== 'pendiente') {
      throw bad(cur.status === 'cancelada' ? 'El ciudadano retiró esta solicitud.' : `Esta solicitud ya está ${cur.status} (${cur.decided_label || 'staff'}).`);
    }
    const u = q.user(cur.user_id);
    if (!u) throw bad('El ciudadano ya no existe.');
    if (accountIdOf(u) === accountIdOf(me)) throw bad('No puedes decidir tu propia solicitud: que la revise otro miembro del staff.');
    const label = officerLabel(me);
    let lic = null;
    if (accept) {
      const weapon = WEAPONS.find((w) => w.id === cur.weapon_id) || { id: cur.weapon_id, name: cur.weapon_name, type: cur.weapon_type, license: cur.license_class };
      if (db.prepare("SELECT 1 FROM weapon_licenses WHERE user_id = ? AND weapon_id = ? AND status = 'activa'").get(u.id, weapon.id)) {
        throw bad(`Ya tiene una licencia en vigor para la ${weapon.name}.`);
      }
      lic = issueLicense(u, weapon, cur.price);
    } else {
      db.prepare('UPDATE users SET money = money + ? WHERE id = ?').run(cur.price, u.id);
      addTransaction(u.id, cur.price, 'licencia', `Intervención de Armas · Devolución · solicitud rechazada (${cur.weapon_name})`);
    }
    db.prepare('UPDATE weapon_requests SET status = ?, decided_at = ?, decided_by = ?, decided_label = ?, decision_note = ?, license_id = ? WHERE id = ?')
      .run(accept ? 'aceptada' : 'rechazada', Date.now(), me.id, label, note || null, lic?.id || null, cur.id);
    return { r: byId(cur.id), license: lic };
  });
  const owner = q.user(r.user_id);
  log(req.user, accept ? 'licencia_aceptada' : 'licencia_rechazada', owner, `Solicitud nº ${r.id} · ${r.weapon_name}${note ? ` · ${note}` : ''}`);
  sendTo(r.user_id, 'me:update', accept
    ? { message: `¡Te han aceptado la licencia de la ${r.weapon_name}! Ya la tienes en Licencias de armas (nº ${license.number}).${note ? ` Nota del staff: ${note}` : ''}`, kind: 'success', title: 'Licencia de armas aceptada', link: 'armas' }
    : { message: `Te han rechazado la licencia de la ${r.weapon_name}: ${note}. Se te han devuelto ${fmt(r.price)}.`, kind: 'danger', title: 'Licencia de armas rechazada', link: 'armas' });
  toStaff('weapons:decided', { id: r.id });
  await refreshDiscord(r, originOf(req), me);
  res.json(staffView(r));
}));
