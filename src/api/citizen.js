import express from 'express';
import { announceDni } from '../discord.js';
import { rules, SERVICES, SERVER_NAME, publicConfig } from '../config.js';
import { licenseOf, pointsHistory, restoreLicense } from '../license.js';
import { db, q, tx, wantedInfo, addTransaction, log, rpName, phoneOf } from '../db.js';
import { erlcConfigured } from '../erlc.js';
import { unreadMessages } from './social.js';
import { requireAuth, requireRegistered, authInfo } from '../auth.js';
import { toService, sendTo } from '../events.js';
import {
  str, text, int, bad, personName, HttpError,
  generateDni, generateSoporte, generateCan, generateEquipo, generateIban, avatarUrl, asyncRoute,
} from '../util.js';
import { findRobloxUser, robloxAvatarPath, ROBLOX_NAME_RE } from '../roblox.js';
import { permsOf } from '../perms.js';
import { charInfo, accountIdOf } from '../characters.js';
import { dniOf, jobOf, salaryStatus, staffOf } from './common.js';
import { notifyWantedChange } from './wanted.js';
import { serializeAlert } from './alerts.js';

export const citizen = express.Router();

function meOf(u, perms) {
  const w = wantedInfo(u);
  return {
    user: {
      id: u.id,
      username: u.username,
      displayName: u.display_name,
      avatar: avatarUrl(u),
      registered: !!u.registered,
      name: rpName(u),
      roblox: u.roblox,
      iban: u.iban,
      money: u.money,
      dni: dniOf(u),
      job: jobOf(u),
      staff: staffOf(u),
      wanted: w.wanted,
      wantedByFines: w.byFines,
      wantedReason: w.reason,
      unpaid: w.unpaid,
      salary: salaryStatus(u),
      duty: u.duty_status || 'fuera',
      accountId: accountIdOf(u),
      chars: charInfo(u),
      dniAuto: !!u.auto_dni,
      license: licenseOf(u),
      phone: phoneOf(u),
      unreadMessages: unreadMessages(u.id),
      erlc: erlcConfigured(),
    },
    perms,
  };
}

// Quien se sacó el DNI antes de que existiera la foto de Roblox (o cuando Roblox no respondía)
// recibe su foto la próxima vez que abre la tablet. Como mucho un intento cada 10 minutos por persona.
const robloxTried = new Map();
async function linkRobloxLater(u) {
  if (!u.registered || u.roblox_id || !u.roblox) return u;
  if (Date.now() - (robloxTried.get(u.id) || 0) < 10 * 60 * 1000) return u;
  robloxTried.set(u.id, Date.now());
  try {
    const r = await findRobloxUser(u.roblox);
    if (!r) return u;
    db.prepare('UPDATE users SET roblox_id = ?, roblox = ? WHERE id = ?').run(r.id, r.name, u.id);
    return q.user(u.id);
  } catch {
    return u;
  }
}

citizen.get('/me', asyncRoute(async (req, res) => {
  const base = { config: publicConfig(), auth: authInfo() };
  if (!req.user) return res.json({ authenticated: false, ...base });
  // Si esta copia del servidor dice que no tiene DNI, puede que se lo acabe de sacar en otra:
  // se cargan los datos más nuevos antes de volver a pedírselo.
  if (!req.user.registered && res.locals.recheck) {
    try {
      if (await res.locals.recheck()) {
        const fresh = q.user(req.user.id);
        if (fresh) { req.user = fresh; req.perms = permsOf(fresh); }
      }
    } catch (err) { console.error('No se pudo comprobar el DNI en los datos nuevos:', err.message); }
  }
  if (!req.user.registered) await autoDni(req, res);
  const u = await linkRobloxLater(req.user);
  res.json({ authenticated: true, ...base, ...meOf(u, req.perms) });
}));

/* ---------- Usuario de Roblox (vista previa del DNI) ---------- */
const lookups = new Map(); // userId -> [marcas de tiempo]
citizen.get('/roblox/lookup', requireAuth, asyncRoute(async (req, res) => {
  const name = String(req.query.username || '').trim();
  if (!ROBLOX_NAME_RE.test(name)) return res.json({ found: false, invalid: true });
  const now = Date.now();
  const recent = (lookups.get(req.user.id) || []).filter((t) => now - t < 60000);
  if (recent.length >= 20) throw new HttpError(429, 'Demasiadas búsquedas. Espera un momento.');
  recent.push(now);
  lookups.set(req.user.id, recent);
  try {
    const r = await findRobloxUser(name);
    if (!r) return res.json({ found: false });
    res.json({ found: true, id: r.id, name: r.name, displayName: r.displayName, avatar: robloxAvatarPath(r.id) });
  } catch {
    res.json({ found: false, unavailable: true });
  }
}));

/* ---------- Expedición del DNI ---------- */
// Datos del formulario del DNI (los mismos al sacarlo y al completarlo). Comprueba el usuario de Roblox.
export async function readDniForm(b = {}, { robloxOptional = false } = {}) {
  const firstName = personName(b.firstName, 'Nombre');
  const lastName1 = personName(b.lastName1, 'Primer apellido');
  const lastName2 = b.lastName2 ? personName(b.lastName2, 'Segundo apellido') : '';
  const sex = b.sex === 'F' ? 'F' : b.sex === 'M' ? 'M' : null;
  if (!sex) throw bad('Sexo: elige una opción');

  const birth = String(b.birthDate || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birth) || Number.isNaN(Date.parse(birth))) throw bad('Fecha de nacimiento no válida');
  const age = (Date.now() - Date.parse(birth)) / (365.25 * 864e5);
  if (age < 16 || age > 100) throw bad('La edad del personaje debe estar entre 16 y 100 años');

  const birthPlace = str(b.birthPlace || 'Castelldefels', { max: 30, field: 'Lugar de nacimiento' });
  const address = str(b.address || '', { max: 40, field: 'Domicilio', required: false }) || 'C. Major 1';
  if (robloxOptional && !String(b.roblox || '').trim()) return { firstName, lastName1, lastName2, sex, birth, birthPlace, address, roblox: null, robloxId: null };
  let roblox = str(b.roblox, { max: 20, field: 'Usuario de Roblox' });
  if (!ROBLOX_NAME_RE.test(roblox)) throw bad('Usuario de Roblox no válido');
  // Se comprueba que exista para poner su foto en el DNI. Si Roblox no responde, se pone más tarde.
  let robloxId = null;
  try {
    const r = await findRobloxUser(roblox);
    if (!r) throw bad(`No existe ningún usuario de Roblox llamado "${roblox}". Revisa cómo se escribe.`);
    roblox = r.name;
    robloxId = r.id;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    console.error('No se pudo comprobar el usuario de Roblox:', err.message);
  }
  return { firstName, lastName1, lastName2, sex, birth, birthPlace, address, roblox, robloxId };
}

/** Guarda el DNI nuevo (número, soporte, IBAN...) con estos datos. */
export function issueDni(u, f, { auto = false } = {}) {
  const now = Date.now();
  const expires = new Date(now);
  expires.setFullYear(expires.getFullYear() + 10);
  const firstTime = !u.iban;
  db.prepare(`UPDATE users SET registered = 1, first_name = ?, last_name1 = ?, last_name2 = ?, sex = ?, birth_date = ?,
    birth_place = ?, address = ?, roblox = ?, roblox_id = ?, dni = ?, soporte = ?, can = ?, equipo = ?, issued_at = ?, expires_at = ?,
    iban = COALESCE(iban, ?), money = money + ?, auto_dni = ? WHERE id = ?`)
    .run(f.firstName, f.lastName1, f.lastName2, f.sex, f.birth, f.birthPlace, f.address, f.roblox, f.robloxId, generateDni(), generateSoporte(),
      generateCan(), generateEquipo(), now, expires.getTime(), generateIban(), firstTime ? rules.startingMoney : 0, auto ? 1 : 0, u.id);
  if (firstTime) addTransaction(u.id, rules.startingMoney, 'ingreso', 'Ayuda de bienvenida a Castelldefels');
  return q.user(u.id);
}

// Nombre para el DNI automático a partir del nombre de Discord: «carlos garcia_99» → Carlos / Garcia.
const capital = (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
function namesFromDiscord(u) {
  const words = (src) => String(src || '').normalize('NFC').replace(/[^\p{L}\s'-]+/gu, ' ').split(/\s+/).map((w) => w.replace(/^['-]+|['-]+$/g, '')).filter((w) => w.length > 1);
  let w = words(u.display_name);
  if (!w.length) w = words(u.username);
  if (!w.length) w = ['Ciudadano'];
  return { firstName: capital(w[0]).slice(0, 24), lastName1: w.slice(1, 3).map(capital).join(' ').slice(0, 24) };
}

/**
 * DNI automático: quien entra con Discord ya tiene su DNI sin rellenar nada (con su nombre de Discord,
 * 18 años y nacido en Castelldefels). Luego puede completar sus datos una vez desde su DNI.
 * Solo para el PJ 1 de cuentas de Discord; los PJ nuevos se crean con el formulario.
 */
async function autoDni(req, res) {
  const u = req.user;
  if (u.registered || u.account_id || u.guest) return u;
  res.locals.saveNow = true;
  const birth = new Date();
  birth.setFullYear(birth.getFullYear() - 18);
  birth.setDate(birth.getDate() - 1);
  const fresh = issueDni(u, {
    ...namesFromDiscord(u), lastName2: '', sex: 'M', birth: birth.toISOString().slice(0, 10),
    birthPlace: 'Castelldefels', address: 'C. Major 1', roblox: null, robloxId: null,
  }, { auto: true });
  log(fresh, 'dni_expedido', fresh, `${fresh.dni} · automático al entrar con Discord`);
  await announceDni(fresh);
  req.user = fresh;
  req.perms = permsOf(fresh);
  return fresh;
}

citizen.post('/register', requireAuth, asyncRoute(async (req, res) => {
  const u = req.user;
  if (u.registered) throw bad('Ya tienes DNI.');
  const f = await readDniForm(req.body);
  if (q.user(u.id).registered) throw bad('Ya tienes DNI.');
  // El DNI se guarda al momento (no en el guardado agrupado del modo ahorro): si otra copia del
  // servidor guardó a la vez, la petición falla con «reintentar» y la tablet lo repite sola.
  res.locals.saveNow = true;
  const fresh = issueDni(u, f);
  log(fresh, 'dni_expedido', fresh, fresh.dni);
  // Ficha en el canal de Discord del servidor (si el propietario lo ha conectado). Se espera
  // (como mucho unos segundos) porque en Vercel lo que queda pendiente tras responder se corta.
  await announceDni(fresh);
  res.json(meOf(fresh, req.perms));
}));

/** Completar el DNI automático con los datos de verdad del personaje (una sola vez). Mantiene el número. */
citizen.post('/dni/complete', requireAuth, requireRegistered, asyncRoute(async (req, res) => {
  if (!req.user.auto_dni) throw bad('Tu DNI ya está completo. Si hay un error, pide a la moderación que lo anule.');
  const f = await readDniForm(req.body);
  if (!q.user(req.user.id).auto_dni) throw bad('Tu DNI ya está completo.');
  res.locals.saveNow = true;
  db.prepare(`UPDATE users SET first_name = ?, last_name1 = ?, last_name2 = ?, sex = ?, birth_date = ?, birth_place = ?, address = ?,
    roblox = ?, roblox_id = ?, auto_dni = 0 WHERE id = ?`)
    .run(f.firstName, f.lastName1, f.lastName2, f.sex, f.birth, f.birthPlace, f.address, f.roblox, f.robloxId, req.user.id);
  const fresh = q.user(req.user.id);
  log(fresh, 'dni_completado', fresh, fresh.dni);
  await announceDni(fresh, { completed: true });
  res.json(meOf(fresh, req.perms));
}));

/* ---------- Banco ---------- */
citizen.get('/bank', requireAuth, requireRegistered, (req, res) => {
  const u = req.user;
  const txs = db.prepare('SELECT id, amount, type, description, created_at FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT 60').all(u.id);
  res.json({ money: u.money, iban: u.iban, salary: salaryStatus(u), job: jobOf(u), transactions: txs });
});

citizen.post('/bank/salary', requireAuth, requireRegistered, (req, res) => {
  const result = tx(() => {
    const u = q.user(req.user.id);
    const s = salaryStatus(u);
    if (!s.available) throw new HttpError(429, 'Todavía no puedes cobrar el sueldo.');
    if (s.amount <= 0) throw new HttpError(400, 'Tu rol no tiene sueldo.');
    const now = Date.now();
    db.prepare('UPDATE users SET money = money + ?, last_salary_at = ? WHERE id = ?').run(s.amount, now, u.id);
    const job = jobOf(u);
    if (s.job > 0) addTransaction(u.id, s.job, 'nomina', `Nómina · ${job.rankName}${job.zone || job.faction !== 'civil' ? ' · ' + job.factionName : ''}`);
    if (s.staff) addTransaction(u.id, s.staff.salary, 'nomina', `Sueldo de ${s.staff.name} · ${SERVER_NAME}`);
    return s.amount;
  });
  const u = q.user(req.user.id);
  res.json({ amount: result, money: u.money, salary: salaryStatus(u) });
});

citizen.get('/bank/lookup/:dni', requireAuth, requireRegistered, (req, res) => {
  const t = q.userByDni(String(req.params.dni).toUpperCase());
  if (!t) return res.status(404).json({ error: 'No existe ningún ciudadano con ese DNI.' });
  res.json({ name: rpName(t), avatar: avatarUrl(t) });
});

citizen.post('/bank/transfer', requireAuth, requireRegistered, (req, res) => {
  const b = req.body || {};
  const amount = int(b.amount, { min: 1, max: rules.maxTransfer, field: 'Importe' });
  const concept = str(b.concept || 'Bizum', { max: 60, field: 'Concepto' });
  const target = q.userByDni(String(b.dni || '').toUpperCase().trim());
  if (!target) throw bad('No existe ningún ciudadano con ese DNI.');
  if (target.id === req.user.id) throw bad('No puedes enviarte dinero a ti mismo.');
  // Cada PJ tiene su propio dinero: no se puede pasar dinero de un personaje a otro de la misma cuenta.
  if (accountIdOf(target) === accountIdOf(req.user)) throw bad('Es otro de tus personajes: no se puede pasar dinero entre tus PJ.');
  tx(() => {
    const u = q.user(req.user.id);
    if (u.money < amount) throw bad('Saldo insuficiente.');
    db.prepare('UPDATE users SET money = money - ? WHERE id = ?').run(amount, u.id);
    db.prepare('UPDATE users SET money = money + ? WHERE id = ?').run(amount, target.id);
    addTransaction(u.id, -amount, 'bizum', `Bizum a ${rpName(target)} · ${concept}`);
    addTransaction(target.id, amount, 'bizum', `Bizum de ${rpName(u)} · ${concept}`);
  });
  sendTo(target.id, 'me:update', { message: `Has recibido un Bizum de ${amount} € de ${rpName(req.user)}`, kind: 'success' });
  log(req.user, 'bizum', target, `${amount} € · ${concept}`);
  res.json({ ok: true, money: q.user(req.user.id).money });
});

/* ---------- Mis multas y antecedentes ---------- */
citizen.get('/my/record', requireAuth, requireRegistered, (req, res) => {
  const id = req.user.id;
  res.json({
    fines: db.prepare('SELECT * FROM fines WHERE user_id = ? ORDER BY id DESC').all(id),
    arrests: db.prepare('SELECT * FROM arrests WHERE user_id = ? ORDER BY id DESC').all(id),
    seizures: db.prepare('SELECT * FROM seizures WHERE user_id = ? ORDER BY id DESC').all(id),
    wanted: wantedInfo(req.user),
    money: req.user.money,
    threshold: rules.wantedFineThreshold,
    license: licenseOf(req.user),
    points: pointsHistory(id),
  });
});

citizen.post('/my/fines/:id/pay', requireAuth, requireRegistered, (req, res) => {
  const wasWanted = wantedInfo(req.user).wanted;
  const paid = tx(() => {
    const u = q.user(req.user.id);
    const fine = db.prepare('SELECT * FROM fines WHERE id = ? AND user_id = ?').get(Number(req.params.id), u.id);
    if (!fine) throw new HttpError(404, 'Multa no encontrada.');
    if (fine.status !== 'pendiente') throw bad('Esta multa ya no está pendiente.');
    if (u.money < fine.amount) throw bad('No tienes saldo suficiente para pagar esta multa.');
    db.prepare('UPDATE users SET money = money - ? WHERE id = ?').run(fine.amount, u.id);
    db.prepare("UPDATE fines SET status = 'pagada', paid_at = ? WHERE id = ?").run(Date.now(), fine.id);
    addTransaction(u.id, -fine.amount, 'multa', `Pago de multa #${fine.id} · ${fine.reason}`);
    return fine;
  });
  const { amount } = paid;
  // Multa por quedarse sin puntos: al pagarla se recupera el carnet con todos los puntos.
  if (paid.kind === 'carnet') restoreLicense(req.user.id, `Multa #${paid.id} pagada`);
  log(req.user, 'multa_pagada', req.user, `#${req.params.id} · ${amount} €`);
  notifyWantedChange(req.user.id, wasWanted, req.user);
  res.json({ ok: true, money: q.user(req.user.id).money });
});

/* ---------- Avisos al 112 ---------- */
const lastAlert = new Map();

citizen.post('/alerts', requireAuth, requireRegistered, (req, res) => {
  const b = req.body || {};
  const service = String(b.service || '');
  if (!SERVICES[service]) throw bad('Elige a quién avisar.');
  const location = str(b.location, { max: 60, field: 'Ubicación' });
  const message = text(b.message, { max: 500, field: 'Descripción', required: true });
  const last = lastAlert.get(req.user.id) || 0;
  if (Date.now() - last < 30e3) throw new HttpError(429, 'Espera unos segundos antes de enviar otro aviso.');
  lastAlert.set(req.user.id, Date.now());
  const now = Date.now();
  const r = db.prepare('INSERT INTO alerts (user_id, service, location, message, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(req.user.id, service, location, message, now, now);
  const alert = serializeAlert(db.prepare('SELECT * FROM alerts WHERE id = ?').get(r.lastInsertRowid));
  toService(service, 'alert:new', alert);
  log(req.user, 'aviso_112', null, `${SERVICES[service].name} · ${location}`);
  res.json(alert);
});

citizen.get('/my/alerts', requireAuth, requireRegistered, (req, res) => {
  const rows = db.prepare('SELECT * FROM alerts WHERE user_id = ? ORDER BY id DESC LIMIT 20').all(req.user.id);
  res.json(rows.map(serializeAlert));
});

export { meOf };
