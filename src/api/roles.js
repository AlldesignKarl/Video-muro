// Roles de Discord automáticos: con un bot en el servidor de Discord, la tablet pone y quita roles
// según el empleo del personaje con el que juega cada uno (Policía Nacional, Bomberos, Grúa...),
// si tiene DNI y si es moderador. Se pone al día al cambiar de empleo, de personaje, al sacarse el
// DNI, al dar o quitar moderador y con el botón «Sincronizar a todos».
// El token del bot lo pone el dueño en Administración → Discord y nunca vuelve al navegador.
import express from 'express';
import { FACTIONS } from '../config.js';
import { db, q, log } from '../db.js';
import { requireAuth, requireOwner } from '../auth.js';
import { bad, asyncRoute } from '../util.js';
import { permsOf } from '../perms.js';
import { loginCharOf, accountIdOf } from '../characters.js';
import { getSetting, setSetting } from '../discord.js';
import { waitUntil } from '@vercel/functions';

const TOKEN_KEY = 'discord_bot_token';
const GUILD_KEY = 'discord_guild_id';
const MAP_KEY = 'discord_role_map';
const API = `${process.env.DISCORD_API_ORIGIN || 'https://discord.com'}/api/v10`;
const ID_RE = /^\d{15,22}$/;
const TIMEOUT = 6000;

const token = () => (process.env.DISCORD_BOT_TOKEN || getSetting(TOKEN_KEY) || '').trim();
const guildId = () => getSetting(GUILD_KEY) || '';
const roleMap = () => { try { return JSON.parse(getSetting(MAP_KEY) || '{}'); } catch { return {}; } };
export const rolesConfigured = () => !!(token() && guildId() && Object.values(roleMap()).some(Boolean));

/** Qué se puede asociar a un rol: tener DNI, ser moderador y cada empleo. */
export const ROLE_KEYS = () => [
  { key: 'dni', label: 'Ciudadano con DNI', color: '#7c9bff', hint: 'Todos los que tienen el DNI en la tablet' },
  { key: 'staff', label: 'Moderadores', color: '#f2b84b', hint: 'Los del Panel de Administración' },
  ...Object.entries(FACTIONS).map(([k, f]) => ({ key: `job:${k}`, label: f.name, color: f.color, hint: k === 'civil' ? 'Sin empleo de servicio' : `Empleo: ${f.name}` })),
];

async function discord(method, path, body) {
  const t = token();
  if (!t) return { ok: false, status: 0, error: 'Falta el token del bot.' };
  try {
    const r = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bot ${t}`, ...(body ? { 'Content-Type': 'application/json' } : {}), 'X-Audit-Log-Reason': 'Tablet Castelldefels RP' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT),
    });
    const data = r.status === 204 ? null : await r.json().catch(() => null);
    if (r.ok) return { ok: true, status: r.status, data };
    const error = r.status === 401 ? 'El token del bot no es válido.'
      : r.status === 403 ? 'El bot no tiene permiso (necesita «Gestionar roles» y estar por encima de esos roles).'
        : r.status === 404 ? 'No encontrado (¿el bot está en el servidor y el ID es correcto?).'
          : r.status === 429 ? 'Discord pide esperar un poco.' : `Discord respondió ${r.status}.`;
    return { ok: false, status: r.status, error, retryAfter: data?.retry_after };
  } catch (e) {
    return { ok: false, status: 0, error: e.name === 'TimeoutError' ? 'Discord no respondió a tiempo.' : 'No se pudo conectar con Discord.' };
  }
}

/** Roles que le tocan a una cuenta (según el personaje con el que juega). */
function desiredRoles(accountId) {
  const map = roleMap();
  const acc = q.user(accountId);
  if (!acc) return { want: new Set(), managed: new Set() };
  const u = q.user(loginCharOf(accountId)) || acc;
  const p = permsOf(u);
  const want = new Set();
  if (u.registered && map.dni) want.add(map.dni);
  if (p.admin && map.staff) want.add(map.staff);
  if (u.registered && map[`job:${u.faction}`]) want.add(map[`job:${u.faction}`]);
  return { want, managed: new Set(Object.values(map).filter(Boolean)) };
}

/** Pone al día los roles de una cuenta. Nunca lanza. */
export async function syncAccountRoles(accountId) {
  if (!rolesConfigured() || !ID_RE.test(String(accountId))) return { ok: false, skipped: true };
  const g = guildId();
  const m = await discord('GET', `/guilds/${g}/members/${accountId}`);
  if (!m.ok) return { ok: false, error: m.status === 404 ? 'No está en el servidor de Discord.' : m.error };
  const have = new Set(m.data?.roles || []);
  const { want, managed } = desiredRoles(accountId);
  const add = [...want].filter((r) => !have.has(r));
  const remove = [...managed].filter((r) => have.has(r) && !want.has(r));
  for (const r of add) { const x = await discord('PUT', `/guilds/${g}/members/${accountId}/roles/${r}`); if (!x.ok) return { ok: false, error: x.error, added: add, removed: remove }; }
  for (const r of remove) { const x = await discord('DELETE', `/guilds/${g}/members/${accountId}/roles/${r}`); if (!x.ok) return { ok: false, error: x.error, added: add, removed: remove }; }
  return { ok: true, added: add, removed: remove };
}

/** Para llamar tras un cambio (empleo, personaje...): espera como mucho 4 s y no hace fallar nada. */
export async function syncRolesFor(u) {
  if (!u || !rolesConfigured()) return;
  const id = accountIdOf(u);
  try {
    const out = await Promise.race([syncAccountRoles(id), new Promise((r) => setTimeout(() => r({ ok: false, error: 'tarda' }), 4000))]);
    if (!out.ok && !out.skipped && out.error !== 'No está en el servidor de Discord.') console.error('Roles de Discord:', out.error);
  } catch (e) { console.error('Roles de Discord:', e.message); }
}

/** Lo mismo sin esperar (la respuesta sale ya; en Vercel se deja terminar con waitUntil). */
export function rolesLater(u) {
  if (!u || !rolesConfigured()) return;
  const p = syncRolesFor(u);
  try { waitUntil(p); } catch { /* fuera de Vercel no hace falta */ }
}

/* ---------- Panel (solo dueños) ---------- */
export const discordRoles = express.Router();
discordRoles.use(requireAuth, requireOwner, (req, res, next) => { if (req.method !== 'GET') res.locals.saveNow = true; next(); });

const info = () => ({
  hasToken: !!token(), tokenFrom: process.env.DISCORD_BOT_TOKEN ? 'env' : getSetting(TOKEN_KEY) ? 'panel' : null,
  guildId: guildId() || null, map: roleMap(), keys: ROLE_KEYS(), configured: rolesConfigured(),
});
discordRoles.get('/', (_req, res) => res.json(info()));

discordRoles.post('/config', asyncRoute(async (req, res) => {
  const b = req.body || {};
  if (b.token != null) {
    const t = String(b.token).trim();
    if (t && !/^[\w-]{20,40}\.[\w-]{4,12}\.[\w-]{20,60}$/.test(t)) throw bad('Eso no parece el token de un bot de Discord (Bot → Reset Token en el Developer Portal).');
    setSetting(TOKEN_KEY, t || null, req.user.id);
  }
  if (b.guildId != null) {
    const g = String(b.guildId).trim();
    if (g && !ID_RE.test(g)) throw bad('El ID del servidor son solo números (clic derecho en el servidor → Copiar ID del servidor).');
    setSetting(GUILD_KEY, g || null, req.user.id);
  }
  let check = null;
  if (token() && guildId()) {
    const r = await discord('GET', `/guilds/${guildId()}`);
    check = r.ok ? { ok: true, name: r.data?.name || 'Servidor de Discord' } : { ok: false, error: r.error };
  }
  log(req.user, 'discord_roles_config', null, check?.ok ? `Bot conectado a ${check.name}` : 'Datos del bot actualizados');
  res.json({ ...info(), check });
}));

discordRoles.get('/guild-roles', asyncRoute(async (_req, res) => {
  if (!token() || !guildId()) throw bad('Primero pon el token del bot y el ID del servidor.');
  const r = await discord('GET', `/guilds/${guildId()}/roles`);
  if (!r.ok) throw bad(r.error);
  const roles = (r.data || []).filter((x) => x.name !== '@everyone' && !x.managed).sort((a, b) => b.position - a.position)
    .map((x) => ({ id: x.id, name: x.name, color: x.color ? `#${x.color.toString(16).padStart(6, '0')}` : null }));
  res.json({ roles });
}));

discordRoles.post('/map', (req, res) => {
  const keys = new Set(ROLE_KEYS().map((k) => k.key));
  const map = {};
  for (const [k, v] of Object.entries(req.body?.map || {})) {
    if (!keys.has(k) || !v) continue;
    if (!ID_RE.test(String(v))) throw bad('Rol no válido.');
    map[k] = String(v);
  }
  setSetting(MAP_KEY, JSON.stringify(map), req.user.id);
  log(req.user, 'discord_roles_mapa', null, `${Object.keys(map).length} roles asociados`);
  res.json(info());
});

/** Sincroniza a todos (por tandas: la tablet va llamando hasta que no queden). */
discordRoles.post('/sync', asyncRoute(async (req, res) => {
  if (!rolesConfigured()) throw bad('Primero conecta el bot y asocia algún rol.');
  const after = String(req.body?.after || '');
  const ids = db.prepare("SELECT id FROM users WHERE account_id IS NULL AND id > ? ORDER BY id").all(after).map((r) => r.id).filter((id) => ID_RE.test(id));
  const batch = ids.slice(0, 15);
  let ok = 0, missing = 0, errors = 0, lastError = null;
  for (const id of batch) {
    const r = await syncAccountRoles(id);
    if (r.ok) ok++; else if (r.error === 'No está en el servidor de Discord.') missing++; else { errors++; lastError = r.error; if (/token|permiso|esperar/.test(r.error || '')) break; }
  }
  res.json({ ok, missing, errors, lastError, next: ids.length > batch.length ? batch[batch.length - 1] : null, remaining: Math.max(0, ids.length - batch.length) });
}));
