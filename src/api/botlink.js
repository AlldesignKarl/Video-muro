// Conexión con el bot de Discord de Castelldefels RP: cuando alguien se hace el DNI con el bot
// (/dni crear), el bot lo manda aquí y la persona ya lo tiene en la tablet al entrar con Discord.
//
// Solo el bot puede usar esta entrada: firma cada petición con la clave que el creador de la tablet
// genera en Administración → Discord (aquí solo se guarda su huella, nunca la clave).
import crypto from 'node:crypto';
import express from 'express';
import { db, q, log, addTransaction } from '../db.js';
import { rules } from '../config.js';
import { getSetting, setSetting } from '../discord.js';
import { generateDni, generateSoporte, generateCan, generateEquipo, generateIban } from '../util.js';
import { addEvent } from './bot.js';

// En el «Canal del bot» del creador sale como este nombre.
const OFFICIAL = { name: 'Bot de Castelldefels RP' };
const HASH_KEY = 'botlink_key_hash';
const HINT_KEY = 'botlink_key_hint';
const LAST_KEY = 'botlink_last';
const SNOWFLAKE = /^\d{16,21}$/;
const DNI_RE = /^\d{8}[A-Z]$/;
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

/* ---------- Clave ---------- */
// Si la clave se pone en Vercel (BOT_LINK_KEY), manda sobre la del panel.
const envKey = () => (process.env.BOT_LINK_KEY || '').trim();

export function botLinkState() {
  const last = (() => { try { return JSON.parse(getSetting(LAST_KEY) || 'null'); } catch { return null; } })();
  const seenNow = (() => { try { return JSON.parse(getSetting('botlink_seen') || 'null'); } catch { return null; } })();
  if (envKey()) return { connected: true, source: 'env', hint: envKey().slice(-4), last, seen: seenNow };
  const hash = getSetting(HASH_KEY);
  return { connected: !!hash, source: hash ? 'panel' : null, hint: getSetting(HINT_KEY) || null, last, seen: seenNow };
}

/** Genera una clave nueva (la anterior deja de valer). Devuelve la clave: solo se enseña esta vez. */
export function newBotLinkKey(by) {
  const key = `crp_${crypto.randomBytes(24).toString('base64url')}`;
  setSetting(HASH_KEY, sha256(key), by);
  setSetting(HINT_KEY, key.slice(-4), by);
  return key;
}
export function removeBotLinkKey(by) {
  setSetting(HASH_KEY, null, by);
  setSetting(HINT_KEY, null, by);
}

function keyOk(req) {
  const given = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!given || given.length > 200) return false;
  const want = envKey() ? sha256(envKey()) : getSetting(HASH_KEY);
  if (!want) return false;
  const a = Buffer.from(sha256(given));
  const b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* ---------- Límite de peticiones (por si alguien prueba claves) ---------- */
const hits = new Map();
function limited(req) {
  const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 2000) hits.clear();
  return list.length > 30;
}

export const botlink = express.Router();

// Cada vez que el bot llama a la tablet se apunta (para saber si está conectado y con qué clave).
const SEEN_KEY = 'botlink_seen';
function seen(req, res, status) {
  // Sin clave = alguien abriendo la dirección en el navegador, no el bot: no se apunta.
  if (!String(req.get('authorization') || '').trim()) return;
  const now = Date.now();
  let prev = null;
  try { prev = JSON.parse(getSetting(SEEN_KEY) || 'null'); } catch { /* nada */ }
  console.log(`[bot] ${req.method} /api/bot${req.path} -> ${status}`);
  setSetting(SEEN_KEY, JSON.stringify({ at: now, path: req.path, method: req.method, status }), null);
  res.locals.saveNow = true;
  // Al canal del creador: las claves malas como mucho una vez por minuto.
  if (status === 401 && !(prev?.status === 401 && now - prev.at < 60000)) {
    addEvent({ key: OFFICIAL, kind: 'test', status: 'error', title: 'El bot ha llamado con una clave que no vale',
      detail: getSetting(HASH_KEY) || envKey() ? 'La clave pegada en el panel del bot no es la de la tablet. Genera otra en Administración → Discord y pégala entera en el panel del bot (PDA).' : 'La tablet aún no tiene clave del bot: genérala en Administración → Discord y pégala en el panel del bot (PDA).' });
  }
}
export const botLinkSeen = () => { try { return JSON.parse(getSetting(SEEN_KEY) || 'null'); } catch { return null; } };

botlink.use((req, res, next) => {
  if (limited(req)) { seen(req, res, 429); return res.status(429).json({ error: 'Demasiadas peticiones' }); }
  if (!keyOk(req)) { seen(req, res, 401); return res.status(401).json({ error: 'Clave del bot no válida. Genera una en la tablet (Administración → Discord) y pégala en el panel del bot.' }); }
  seen(req, res, 200);
  next();
});

/** Para el botón «Probar conexión» del panel del bot. */
botlink.get('/ping', (_req, res) => {
  const users = db.prepare('SELECT COUNT(*) AS n FROM users WHERE registered = 1').get().n;
  addEvent({ key: OFFICIAL, kind: 'test', status: 'ok', title: 'Prueba de conexión', detail: 'El bot de Castelldefels RP ha probado la conexión.' });
  res.locals.saveNow = true;
  res.json({ ok: true, name: 'Tablet · Castelldefels RP', citizens: users });
});

/* ---------- DNI ---------- */
const clean = (v, max) => String(v ?? '').normalize('NFC').replace(/[^\p{L}\p{M}' -]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanText = (v, max) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
const isoDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)) ? String(v) : null);

/** Datos del DNI del bot → columnas de la tablet. */
function readItem(it) {
  const id = String(it?.discordId || '');
  if (!SNOWFLAKE.test(id)) return { error: 'discordId no válido' };
  const d = it.dni || {};
  const firstName = clean(d.nombre, 24);
  const surnames = clean(d.apellidos, 48).split(' ').filter(Boolean);
  if (!firstName || !surnames.length) return { error: 'Faltan el nombre o los apellidos' };
  const birth = isoDate(d.nacimiento);
  if (!birth) return { error: 'Fecha de nacimiento no válida' };
  const sex = ['M', 'F'].includes(d.sexo) ? d.sexo : 'X';
  const issued = isoDate(d.expedicion);
  const expires = isoDate(d.validez);
  return {
    id,
    user: {
      username: cleanText(it.username, 40) || 'usuario',
      displayName: cleanText(it.displayName, 40) || null,
      avatar: /^(a_)?[0-9a-f]{32}$/.test(String(it.avatar || '')) ? it.avatar : null,
    },
    f: {
      firstName,
      lastName1: surnames[0].slice(0, 24),
      lastName2: surnames.slice(1).join(' ').slice(0, 24),
      sex,
      birth,
      birthPlace: cleanText(d.lugarNacimiento, 30) || 'Castelldefels',
      address: cleanText(d.domicilio, 40) || 'C. Major 1',
      number: DNI_RE.test(String(d.numero || '')) ? String(d.numero) : null,
      soporte: /^[A-Z0-9]{6,12}$/.test(String(d.soporte || '')) ? String(d.soporte) : null,
      can: /^\d{6}$/.test(String(d.can || '')) ? String(d.can) : null,
      issuedAt: issued ? Date.parse(`${issued}T12:00:00Z`) : null,
      expiresAt: expires ? Date.parse(`${expires}T12:00:00Z`) : null,
    },
  };
}

/** Pone (o completa) el DNI de una persona. Devuelve qué ha pasado. */
function applyDni({ id, user, f }) {
  const now = Date.now();
  let u = q.user(id);
  if (!u) {
    // Aún no ha entrado nunca en la tablet: se le crea la cuenta (con su Discord) para que al entrar ya lo tenga
    db.prepare('INSERT INTO users (id, username, display_name, avatar, created_at, last_login) VALUES (?, ?, ?, ?, ?, NULL)')
      .run(id, user.username, user.displayName, user.avatar, now);
    u = q.user(id);
  }
  if (u.banned) return { status: 'bloqueado' };
  // El número del bot si está libre (así es el mismo DNI en el bot y en la tablet); si no, uno nuevo
  const numberFree = (n) => n && !db.prepare('SELECT 1 FROM users WHERE dni = ? AND id <> ?').get(n, id);

  if (!u.registered) {
    const firstTime = !u.iban;
    const issued = f.issuedAt || now;
    const expires = f.expiresAt || new Date(issued).setFullYear(new Date(issued).getFullYear() + 10);
    // auto_dni = 1: sin usuario de Roblox. Al entrar, la tablet le deja completarlo una vez (y poner su Roblox).
    db.prepare(`UPDATE users SET registered = 1, first_name = ?, last_name1 = ?, last_name2 = ?, sex = ?, birth_date = ?,
      birth_place = ?, address = ?, roblox = NULL, roblox_id = NULL, dni = ?, soporte = ?, can = ?, equipo = ?, issued_at = ?, expires_at = ?,
      iban = COALESCE(iban, ?), money = money + ?, auto_dni = 1 WHERE id = ?`)
      .run(f.firstName, f.lastName1, f.lastName2, f.sex, f.birth, f.birthPlace, f.address,
        numberFree(f.number) ? f.number : generateDni(), f.soporte || generateSoporte(), f.can || generateCan(), generateEquipo(),
        issued, expires, generateIban(), firstTime ? rules.startingMoney : 0, id);
    if (firstTime) addTransaction(id, rules.startingMoney, 'ingreso', 'Ayuda de bienvenida a Castelldefels');
    const fresh = q.user(id);
    log(null, 'dni_expedido', fresh, `${fresh.dni} · desde el bot de Discord`);
    return { status: 'creado', dni: fresh.dni };
  }
  if (u.auto_dni) {
    // Tenía el DNI automático (con su nombre de Discord): se pone el del bot y se mantiene su número
    db.prepare(`UPDATE users SET first_name = ?, last_name1 = ?, last_name2 = ?, sex = ?, birth_date = ?, birth_place = ?, address = ?
      WHERE id = ?`).run(f.firstName, f.lastName1, f.lastName2, f.sex, f.birth, f.birthPlace, f.address, id);
    const fresh = q.user(id);
    log(null, 'dni_completado', fresh, `${fresh.dni} · datos del bot de Discord`);
    return { status: 'actualizado', dni: fresh.dni };
  }
  // Ya tenía un DNI completo en la tablet: no se toca
  return { status: 'ya-tenia', dni: u.dni };
}

botlink.post('/dni', (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 100) : (req.body?.discordId ? [req.body] : []);
  if (!items.length) return res.status(400).json({ error: 'No hay ningún DNI' });
  res.locals.saveNow = true;
  const results = [];
  const count = { creado: 0, actualizado: 0, 'ya-tenia': 0, bloqueado: 0, error: 0 };
  for (const raw of items) {
    const it = readItem(raw);
    if (it.error) { results.push({ discordId: String(raw?.discordId || ''), status: 'error', error: it.error }); count.error++; continue; }
    try {
      const r = applyDni(it);
      results.push({ discordId: it.id, ...r });
      count[r.status]++;
    } catch (err) {
      console.error('[bot] DNI', it.id, err.message);
      results.push({ discordId: it.id, status: 'error', error: 'No se pudo guardar' });
      count.error++;
    }
  }
  setSetting(LAST_KEY, JSON.stringify({ at: Date.now(), ...count }), null);
  // Cada DNI, también al «Canal del bot» del creador.
  const TXT = { creado: 'DNI expedido', actualizado: 'DNI completado', 'ya-tenia': 'Ya tenía DNI', bloqueado: 'Cuenta bloqueada', error: 'DNI rechazado' };
  for (const r of results.slice(0, 30)) {
    const u = r.discordId && SNOWFLAKE.test(r.discordId) ? q.user(r.discordId) : null;
    const name = u?.first_name ? `${u.first_name} ${u.last_name1 || ''}`.trim() : r.discordId || '¿?';
    addEvent({ key: OFFICIAL, kind: 'dni', status: ['creado', 'actualizado'].includes(r.status) ? 'ok' : 'error', title: `${TXT[r.status] || r.status} · ${name}`,
      detail: r.error || (r.status === 'ya-tenia' ? `Ya tenía el DNI ${r.dni} completo en la tablet: no se ha tocado.` : r.dni || null), userId: u ? u.id : null });
  }
  res.json({ ok: true, results, count });
});
