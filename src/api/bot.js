// Bot de Discord del creador: claves de la API, lo que manda el bot (DNI hechos desde Discord y
// mensajes) y el «canal» donde el creador ve todo lo que llega. Solo el creador ve y crea claves.
import crypto from 'node:crypto';
import express from 'express';
import { db, q, log } from '../db.js';
import { settings, SERVER_NAME } from '../config.js';
import { requireAuth } from '../auth.js';
import { HttpError, asyncRoute, bad, str, text } from '../util.js';
import { toCreator } from '../events.js';
import { announceDni, setSetting } from '../discord.js';
import { readDniForm, issueDni } from './citizen.js';
import { botLinkState, newBotLinkKey, removeBotLinkKey } from './botlink.js';

const KEEP_EVENTS = 300;
const MAX_KEYS = 10;
const hashKey = (k) => crypto.createHash('sha256').update(`crp-bot:${k}`).digest('hex');
const KEY_RE = /^crp_[A-Za-z0-9]{40}$/;
const B62 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
function newKey() {
  let s = '';
  for (const b of crypto.randomBytes(40)) s += B62[b % 62];
  return `crp_${s}`;
}
const jparse = (v) => { try { return JSON.parse(v); } catch { return null; } };

/* ---------- Canal del bot ---------- */
const serializeEvent = (e) => ({
  id: e.id, kind: e.kind, status: e.status, title: e.title, detail: e.detail, key: e.key_name,
  user: e.user_id ? (() => { const u = q.user(e.user_id); return u ? { id: u.id, dni: u.dni, name: [u.first_name, u.last_name1, u.last_name2].filter(Boolean).join(' ') || u.display_name || u.username } : null; })() : null,
  data: jparse(e.data), createdAt: e.created_at,
});
export function addEvent({ key, kind, status, title, detail = null, userId = null, data = null }) {
  const info = db.prepare('INSERT INTO bot_events (key_name, kind, status, title, detail, user_id, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(key?.name || null, kind, status, String(title).slice(0, 140), detail ? String(detail).slice(0, 600) : null, userId, data ? JSON.stringify(data).slice(0, 4000) : null, Date.now());
  db.prepare(`DELETE FROM bot_events WHERE id NOT IN (SELECT id FROM bot_events ORDER BY id DESC LIMIT ${KEEP_EVENTS})`).run();
  const ev = serializeEvent(db.prepare('SELECT * FROM bot_events WHERE id = ?').get(Number(info.lastInsertRowid)));
  toCreator('bot:event', ev);
  return ev;
}

/* ---------- Pantalla del creador (con sesión) ---------- */
export const botAdmin = express.Router();
botAdmin.use(requireAuth, (req, _res, next) => (req.perms?.creator ? next() : next(new HttpError(403, 'Solo el creador de la tablet puede ver la conexión con el bot.'))));

const keysOf = () => db.prepare('SELECT * FROM bot_keys ORDER BY id DESC').all()
  .map((k) => ({ id: k.id, name: k.name, hint: `crp_••••${k.last4}`, createdAt: k.created_at, lastUsedAt: k.last_used_at, uses: k.uses }));
const baseUrl = (req) => `${(settings.baseUrl || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '')}/api/bot/v1`;

botAdmin.get('/', (req, res) => {
  const before = Number(req.query.before) || null;
  const rows = db.prepare(`SELECT * FROM bot_events ${before ? 'WHERE id < ?' : ''} ORDER BY id DESC LIMIT 60`).all(...(before ? [before] : []));
  res.json({ keys: keysOf(), events: rows.map(serializeEvent), more: rows.length === 60, base: baseUrl(req), origin: origin(req), official: botLinkState() });
});

/* ---------- La clave (una sola) que une la tablet con el panel del bot ---------- */
const origin = (req) => (settings.baseUrl || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
botAdmin.post('/link', (req, res) => {
  if (botLinkState().source === 'env') throw bad('La clave está puesta en Vercel (BOT_LINK_KEY): cámbiala allí.');
  const key = newBotLinkKey(req.user.id);
  setSetting('botlink_seen', null, req.user.id); // con la clave nueva, se espera a que el bot vuelva a llamar
  log(req.user, 'discord_conectado', null, 'Bot de Discord (clave nueva)');
  res.locals.saveNow = true;
  res.json({ key, origin: origin(req), official: botLinkState() });
});
botAdmin.post('/link/delete', (req, res) => {
  if (botLinkState().source === 'env') throw bad('La clave está puesta en Vercel (BOT_LINK_KEY): quítala allí.');
  removeBotLinkKey(req.user.id);
  setSetting('botlink_seen', null, req.user.id);
  log(req.user, 'discord_desconectado', null, 'Bot de Discord');
  res.locals.saveNow = true;
  res.json({ official: botLinkState() });
});

botAdmin.post('/keys', (req, res) => {
  const name = str(req.body?.name || 'Bot de Discord', { max: 40, field: 'Nombre' });
  if (db.prepare('SELECT COUNT(*) AS n FROM bot_keys').get().n >= MAX_KEYS) throw bad(`Como mucho ${MAX_KEYS} claves: borra alguna que no uses.`);
  const key = newKey();
  db.prepare('INSERT INTO bot_keys (name, hash, last4, created_at, created_by) VALUES (?, ?, ?, ?, ?)').run(name, hashKey(key), key.slice(-4), Date.now(), req.user.id);
  log(req.user, 'bot_clave', null, `Clave del bot creada: ${name}`);
  res.locals.saveNow = true;
  // La clave entera solo sale esta vez: se guarda su huella, no la clave.
  res.json({ key, keys: keysOf() });
});

botAdmin.post('/keys/:id/delete', (req, res) => {
  const k = db.prepare('SELECT * FROM bot_keys WHERE id = ?').get(Number(req.params.id));
  if (!k) throw new HttpError(404, 'Esa clave ya no existe.');
  db.prepare('DELETE FROM bot_keys WHERE id = ?').run(k.id);
  log(req.user, 'bot_clave', null, `Clave del bot borrada: ${k.name}`);
  res.locals.saveNow = true;
  res.json({ keys: keysOf() });
});

botAdmin.post('/events/clear', (req, res) => {
  db.prepare('DELETE FROM bot_events').run();
  res.locals.saveNow = true;
  res.json({ ok: true });
});

/* ---------- API para el bot (con la clave) ---------- */
export const botApi = express.Router();
const hits = new Map(); // límite: 60 peticiones por minuto y clave

botApi.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const auth = String(req.headers.authorization || '');
  const raw = (auth.match(/^Bearer\s+(\S+)$/i) || [])[1] || String(req.headers['x-api-key'] || '').trim();
  if (!raw) return res.status(401).json({ ok: false, error: 'Falta la clave: manda la cabecera «Authorization: Bearer crp_...».' });
  const k = KEY_RE.test(raw) ? db.prepare('SELECT * FROM bot_keys WHERE hash = ?').get(hashKey(raw)) : null;
  if (!k) return res.status(401).json({ ok: false, error: 'Clave no válida o borrada.' });
  const now = Date.now();
  const h = (hits.get(k.id) || []).filter((t) => now - t < 60000);
  if (h.length >= 60) return res.status(429).json({ ok: false, error: 'Demasiadas peticiones: como mucho 60 por minuto.' });
  h.push(now); hits.set(k.id, h);
  db.prepare('UPDATE bot_keys SET last_used_at = ?, uses = uses + 1 WHERE id = ?').run(now, k.id);
  req.botKey = k;
  res.locals.saveNow = true;
  next();
});

/** GET /ping -> comprueba la clave. */
botApi.get('/ping', (req, res) => {
  addEvent({ key: req.botKey, kind: 'test', status: 'ok', title: 'Prueba de conexión', detail: 'El bot se ha conectado con su clave.' });
  res.json({ ok: true, server: SERVER_NAME, key: req.botKey.name });
});

// Acepta los nombres en inglés o en español.
const pick = (b, ...names) => { for (const n of names) if (b[n] != null && b[n] !== '') return b[n]; return undefined; };
function normSex(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (['m', 'h', 'hombre', 'masculino', 'male', 'man'].includes(s)) return 'M';
  if (['f', 'mujer', 'femenino', 'female', 'woman'].includes(s)) return 'F';
  return null;
}
function normDate(v) {
  const s = String(v ?? '').trim();
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : s;
}
const DISCORD_ID = /^\d{17,20}$/;
function dniOut(u) {
  return {
    discordId: u.account_id || u.id, dni: u.dni, firstName: u.first_name, lastName1: u.last_name1, lastName2: u.last_name2 || '',
    sex: u.sex, birthDate: u.birth_date, birthPlace: u.birth_place, address: u.address, roblox: u.roblox || null,
    issuedAt: u.issued_at, expiresAt: u.expires_at, complete: !u.auto_dni,
  };
}

/**
 * POST /dni -> DNI hecho en Discord. Si esa cuenta no tiene DNI se le expide; si tiene el automático
 * se completa (mismo número); si ya tiene uno completo, solo se cambia con "update": true.
 */
botApi.post('/dni', asyncRoute(async (req, res) => {
  const b = req.body || {};
  const discordId = String(pick(b, 'discordId', 'discord_id', 'userId', 'user_id', 'discord') ?? '').trim();
  const who = String(pick(b, 'discordName', 'discord_name', 'username') ?? '').trim().slice(0, 32);
  const fail = (status, msg) => {
    addEvent({ key: req.botKey, kind: 'dni', status: 'error', title: `DNI rechazado${who ? ` · ${who}` : ''}`, detail: msg, userId: q.user(discordId) ? discordId : null, data: b });
    res.status(status).json({ ok: false, error: msg });
  };
  if (!DISCORD_ID.test(discordId)) return fail(400, 'Falta «discordId»: el ID de Discord de la persona (solo números).');
  let f;
  try {
    f = await readDniForm({
      firstName: pick(b, 'firstName', 'nombre'), lastName1: pick(b, 'lastName1', 'apellido1', 'primerApellido'),
      lastName2: pick(b, 'lastName2', 'apellido2', 'segundoApellido'), sex: normSex(pick(b, 'sex', 'sexo')),
      birthDate: normDate(pick(b, 'birthDate', 'birth', 'fechaNacimiento', 'nacimiento')),
      birthPlace: pick(b, 'birthPlace', 'lugarNacimiento'), address: pick(b, 'address', 'domicilio'), roblox: pick(b, 'roblox', 'robloxUser', 'usuarioRoblox'),
    }, { robloxOptional: true });
  } catch (e) { if (e instanceof HttpError) return fail(400, e.message); throw e; }

  let u = q.user(discordId);
  if (u?.banned) return fail(403, 'Esa cuenta está bloqueada en la tablet.');
  let action;
  if (!u) {
    // Aún no ha entrado nunca en la tablet: se le crea la cuenta y, cuando entre con Discord, ya tiene el DNI.
    const now = Date.now();
    const uname = (who || `discord_${discordId.slice(-4)}`).replace(/[^\w.-]/g, '').slice(0, 32) || `discord_${discordId.slice(-4)}`;
    db.prepare('INSERT INTO users (id, username, display_name, avatar, created_at, last_login) VALUES (?, ?, ?, NULL, ?, NULL)').run(discordId, uname, who || null, now);
    u = q.user(discordId);
  }
  if (!u.registered) { u = issueDni(u, f); action = 'expedido'; }
  else if (u.auto_dni || b.update === true) {
    db.prepare(`UPDATE users SET first_name = ?, last_name1 = ?, last_name2 = ?, sex = ?, birth_date = ?, birth_place = ?, address = ?,
      roblox = COALESCE(?, roblox), roblox_id = COALESCE(?, roblox_id), auto_dni = 0 WHERE id = ?`)
      .run(f.firstName, f.lastName1, f.lastName2, f.sex, f.birth, f.birthPlace, f.address, f.roblox, f.robloxId, u.id);
    action = u.auto_dni ? 'completado' : 'actualizado';
    u = q.user(u.id);
  } else {
    addEvent({ key: req.botKey, kind: 'dni', status: 'error', title: `Ya tenía DNI · ${u.first_name} ${u.last_name1}`, detail: `Tiene el DNI ${u.dni}. Para cambiar los datos, manda "update": true.`, userId: u.id, data: b });
    return res.status(409).json({ ok: false, error: `Esa persona ya tiene DNI (${u.dni}). Para cambiar sus datos manda "update": true.`, dni: dniOut(u) });
  }
  log(null, 'dni_bot', u, `${u.dni} · ${action} desde el bot de Discord (${req.botKey.name})`);
  if (b.announce === true) await announceDni(u, action === 'expedido' ? {} : { completed: true });
  const ev = addEvent({ key: req.botKey, kind: 'dni', status: 'ok', title: `DNI ${action} · ${u.first_name} ${u.last_name1}${u.last_name2 ? ` ${u.last_name2}` : ''}`, detail: `${u.dni}${u.roblox ? ` · Roblox ${u.roblox}` : ''}${who ? ` · Discord ${who}` : ''}`, userId: u.id, data: b });
  res.status(action === 'expedido' ? 201 : 200).json({ ok: true, action, dni: dniOut(u), event: ev.id });
}));

/** GET /dni/:discordId -> el DNI de esa persona (o 404). */
botApi.get('/dni/:discordId', (req, res) => {
  const id = String(req.params.discordId);
  const u = DISCORD_ID.test(id) ? q.user(id) : null;
  if (!u?.registered) return res.status(404).json({ ok: false, error: 'Esa persona no tiene DNI en la tablet.' });
  res.json({ ok: true, dni: dniOut(u) });
});

/** POST /mensaje {title, text} -> cualquier otra cosa que quiera avisar el bot: sale en el canal. */
botApi.post('/mensaje', (req, res) => {
  const b = req.body || {};
  let title, body;
  try {
    title = str(pick(b, 'title', 'titulo') || 'Mensaje del bot', { max: 120, field: 'Título' });
    body = text(pick(b, 'text', 'texto', 'message', 'mensaje'), { max: 600, field: 'Texto' });
  } catch (e) { if (e instanceof HttpError) return res.status(400).json({ ok: false, error: e.message }); throw e; }
  const ev = addEvent({ key: req.botKey, kind: 'mensaje', status: 'ok', title, detail: body || null });
  res.status(201).json({ ok: true, event: ev.id });
});

botApi.use((req, res) => res.status(404).json({ ok: false, error: 'No existe esa ruta. Usa /ping, /dni, /dni/:discordId o /mensaje.' }));
botApi.use((err, _req, res, _next) => {
  const status = err instanceof HttpError ? err.status : err.type === 'entity.parse.failed' ? 400 : 500;
  if (status === 500) console.error('API del bot:', err);
  res.status(status).json({ ok: false, error: status === 500 ? 'Error interno de la tablet.' : err.type === 'entity.parse.failed' ? 'El cuerpo no es JSON válido.' : err.message });
});
