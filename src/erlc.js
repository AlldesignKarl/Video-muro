// Conexión con el servidor privado de ER:LC (API oficial de Police Roleplay Community).
//
// Para activarla, el propietario principal pega la clave de su servidor privado en la pantalla
// «Conectar ER:LC» de la tablet (solo la ve él). También vale la variable ERLC_SERVER_KEY; la del panel manda.
// Opcional: ERLC_API_BASE para cambiar la dirección de la API y ERLC_GLOBAL_KEY si tienes clave global.
//
// La clave nunca sale del servidor: el navegador solo ve los datos ya preparados.
// Todo va con caché corta para no pasarse de los límites de la API, y si ER:LC no responde
// se sigue mostrando lo último que se supo (marcado como «sin conexión»).

import { db } from './db.js';

const env = process.env;
const SETTING = 'erlc_server_key';
const panelKey = () => { try { return db.prepare('SELECT value FROM app_settings WHERE key = ?').get(SETTING)?.value || ''; } catch { return ''; } };
const envKey = () => (env.ERLC_SERVER_KEY || env.ERLC_API_KEY || '').trim();
const key = () => panelKey() || envKey();
const globalKey = () => (env.ERLC_GLOBAL_KEY || '').trim();
// La API cambió de dominio (api.erlc.gg); si falla se prueba el antiguo.
const BASES = () => (env.ERLC_API_BASE ? [env.ERLC_API_BASE] : ['https://api.erlc.gg/v1', 'https://api.policeroleplay.community/v1'])
  .map((b) => b.replace(/\/+$/, ''));

export const erlcConfigured = () => !!key();

/** De dónde sale la clave en uso: 'panel', 'env' o null. Nunca se devuelve la clave. */
export function keyInfo() {
  const row = (() => { try { return db.prepare('SELECT value, updated_at, updated_by FROM app_settings WHERE key = ?').get(SETTING); } catch { return null; } })();
  const k = key();
  return {
    source: row?.value ? 'panel' : envKey() ? 'env' : null,
    hint: k ? `••••${k.slice(-4)}` : null,
    updatedAt: row?.updated_at || null, updatedBy: row?.updated_by || null,
  };
}

/** Guarda (o borra con null) la clave del panel y olvida lo que se sabía del servidor anterior. */
export function setPanelKey(value, by) {
  if (value == null) db.prepare('DELETE FROM app_settings WHERE key = ?').run(SETTING);
  else db.prepare(`INSERT INTO app_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
    .run(SETTING, value, Date.now(), by || null);
  cache.clear(); blockedUntil = 0; lastError = null; lastOk = 0;
}

/** Prueba una clave contra ER:LC sin guardarla. Devuelve el servidor o lanza ErlcError. */
export async function testKey(k) {
  const data = await call('/server', { key: k });
  return { name: clean(data?.Name, 80) || 'Servidor privado', current: Number(data?.CurrentPlayers) || 0, max: Number(data?.MaxPlayers) || 0, joinKey: clean(data?.JoinKey, 20) };
}

export class ErlcError extends Error {
  constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra); }
}

const MESSAGES = {
  no_key: 'La tablet todavía no está conectada al servidor de ER:LC.',
  bad_key: 'ER:LC no acepta la clave del servidor. Genera una nueva en los ajustes del servidor privado y cámbiala.',
  offline: 'El servidor privado de ER:LC está apagado o vacío ahora mismo.',
  rate: 'ER:LC pide esperar un momento antes de volver a preguntar.',
  down: 'No se puede contactar con ER:LC ahora mismo.',
};

let baseIdx = 0;
let blockedUntil = 0;
const cache = new Map();
let lastOk = 0, lastError = null;

async function call(path, { method = 'GET', body, key: useKey } = {}) {
  const k = useKey || key();
  if (!k) throw new ErlcError('no_key', MESSAGES.no_key);
  if (Date.now() < blockedUntil) throw new ErlcError('rate', MESSAGES.rate, { retryAt: blockedUntil });
  const bases = BASES();
  let lastNetErr = null;
  for (let n = 0; n < bases.length; n++) {
    const i = (baseIdx + n) % bases.length;
    let res;
    try {
      res = await fetch(`${bases[i]}${path}`, {
        method,
        headers: {
          'Server-Key': k, Accept: 'application/json',
          ...(globalKey() ? { Authorization: globalKey() } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(7000),
      });
    } catch (e) { lastNetErr = e; continue; }
    baseIdx = i;
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (res.status === 429) {
      const wait = Number(data?.retry_after ?? res.headers.get('retry-after') ?? 5);
      blockedUntil = Date.now() + Math.min(Math.max(wait, 1), 120) * 1000;
      throw new ErlcError('rate', MESSAGES.rate, { retryAt: blockedUntil });
    }
    if (res.status === 401 || res.status === 403) throw new ErlcError('bad_key', MESSAGES.bad_key);
    if (res.status === 422) throw new ErlcError('offline', MESSAGES.offline);
    if (!res.ok) throw new ErlcError('down', data?.message ? `ER:LC: ${data.message}` : `${MESSAGES.down} (error ${res.status})`);
    lastOk = Date.now(); lastError = null;
    return data;
  }
  throw new ErlcError('down', MESSAGES.down, { cause: lastNetErr });
}

/** GET con caché. Si falla y hay algo guardado, devuelve lo guardado marcado como viejo. */
async function get(path, ttl = 20000) {
  const c = cache.get(path);
  if (c && Date.now() - c.at < ttl) return { data: c.data, at: c.at, stale: false };
  if (c?.pending) return c.pending;
  const pending = call(path).then((data) => {
    cache.set(path, { data, at: Date.now() });
    return { data, at: Date.now(), stale: false };
  }).catch((e) => {
    lastError = { code: e.code, message: e.message, at: Date.now() };
    if (c?.data !== undefined && e.code !== 'no_key') { cache.set(path, { ...c, pending: null }); return { data: c.data, at: c.at, stale: true, error: e }; }
    cache.delete(path);
    throw e;
  });
  cache.set(path, { ...(c || {}), pending });
  return pending;
}

/* ---------- Formatos de la API ---------- */
/** "Nombre:12345" → { name, robloxId } */
export function parsePlayer(s) {
  if (!s) return { name: '', robloxId: null };
  if (typeof s === 'object') return { name: s.Name || s.name || '', robloxId: Number(s.UserId || s.Id || s.id) || null };
  const str = String(s);
  const i = str.lastIndexOf(':');
  if (i < 0) return { name: str, robloxId: null };
  return { name: str.slice(0, i), robloxId: Number(str.slice(i + 1)) || null };
}

export const TEAMS = {
  Civilian: { name: 'Civil', color: '#94a3b8', icon: 'user' },
  Police: { name: 'Policía', color: '#2f6bff', icon: 'shield' },
  Sheriff: { name: 'Sheriff', color: '#ca8a04', icon: 'star' },
  Fire: { name: 'Bomberos', color: '#ef4444', icon: 'flame' },
  DOT: { name: 'DOT', color: '#f97316', icon: 'wrench' },
  Jail: { name: 'Prisión', color: '#64748b', icon: 'lock' },
};
const PERMS = {
  'Server Owner': { name: 'Dueño', rank: 4 }, 'Server Co-Owner': { name: 'Codueño', rank: 3 },
  'Server Administrator': { name: 'Admin', rank: 2 }, 'Server Moderator': { name: 'Moderador', rank: 1 }, Normal: { name: '', rank: 0 },
};
export const teamOf = (t) => TEAMS[t] || { name: t || 'Desconocido', color: '#94a3b8', icon: 'user' };

const ts = (t) => (t ? (t < 1e12 ? t * 1000 : t) : null);

function players(list) {
  return (Array.isArray(list) ? list : []).map((p) => {
    const { name, robloxId } = parsePlayer(p.Player);
    const perm = PERMS[p.Permission] || { name: p.Permission || '', rank: 0 };
    return {
      name, robloxId, team: p.Team || 'Civilian', teamName: teamOf(p.Team).name, teamColor: teamOf(p.Team).color,
      callsign: p.Callsign || null, permission: perm.name, permRank: perm.rank, wantedStars: Number(p.WantedStars) || 0,
    };
  });
}

/* ---------- Lo que usa la tablet ---------- */
export async function serverStatus() {
  const [info, list, queue] = await Promise.all([
    get('/server', 30000),
    get('/server/players', 15000).catch((e) => ({ data: [], error: e })),
    get('/server/queue', 30000).catch(() => ({ data: [] })),
  ]);
  const s = info.data || {};
  const ps = players(list.data);
  const teams = {};
  for (const p of ps) teams[p.team] = (teams[p.team] || 0) + 1;
  return {
    name: s.Name || 'Servidor privado',
    joinKey: s.JoinKey || null,
    current: Number(s.CurrentPlayers ?? ps.length) || 0,
    max: Number(s.MaxPlayers) || 0,
    queue: Array.isArray(queue.data) ? queue.data.length : 0,
    teamBalance: !!s.TeamBalance,
    verifiedReq: s.AccVerifiedReq || null,
    ownerId: s.OwnerId || null,
    players: ps,
    teams,
    staffOnline: ps.filter((p) => p.permRank > 0).length,
    updatedAt: Math.min(info.at, list.at || info.at),
    stale: !!(info.stale || list.stale),
  };
}

export async function vehicles() {
  const r = await get('/server/vehicles', 20000);
  return (Array.isArray(r.data) ? r.data : []).map((v) => ({ name: v.Name || '', owner: parsePlayer(v.Owner).name, texture: v.Texture || null }));
}

export async function logs(kind) {
  const path = { join: '/server/joinlogs', kill: '/server/killlogs', command: '/server/commandlogs', modcalls: '/server/modcalls' }[kind];
  if (!path) throw new ErlcError('down', 'Registro desconocido.');
  const r = await get(path, 20000);
  const rows = (Array.isArray(r.data) ? r.data : []).map((x) => {
    if (kind === 'join') return { at: ts(x.Timestamp), player: parsePlayer(x.Player).name, join: x.Join !== false };
    if (kind === 'kill') return { at: ts(x.Timestamp), killer: parsePlayer(x.Killer).name, killed: parsePlayer(x.Killed).name };
    if (kind === 'command') return { at: ts(x.Timestamp), player: parsePlayer(x.Player).name, command: x.Command || '' };
    return { at: ts(x.Timestamp), caller: parsePlayer(x.Caller).name, moderator: x.Moderator ? parsePlayer(x.Moderator).name : null };
  });
  rows.sort((a, b) => (b.at || 0) - (a.at || 0));
  return { rows: rows.slice(0, 150), stale: r.stale, updatedAt: r.at };
}

export async function bans() {
  const r = await get('/server/bans', 60000);
  const d = r.data || {};
  return Object.entries(d).map(([id, name]) => ({ robloxId: Number(id) || id, name: String(name) }));
}

// La API admite un comando cada pocos segundos: se espacian solos.
let lastCommand = 0;
const COMMAND_GAP = 5200;
export async function runCommand(command) {
  const cmd = String(command || '').trim();
  if (!cmd.startsWith(':')) throw new ErlcError('invalid', 'Los comandos empiezan por «:» (ej: :h Hola a todos).');
  if (cmd.length > 300) throw new ErlcError('invalid', 'El comando es demasiado largo.');
  const wait = lastCommand + COMMAND_GAP - Date.now();
  if (wait > 0) {
    if (wait > 6000) throw new ErlcError('rate', MESSAGES.rate);
    await new Promise((r) => setTimeout(r, wait));
  }
  lastCommand = Date.now();
  await call('/server/command', { method: 'POST', body: { command: cmd } });
  // Lo que cambia con un comando se vuelve a pedir la próxima vez.
  cache.delete('/server/players'); cache.delete('/server/commandlogs');
  return true;
}

/** Quita lo que podría romper un comando (saltos de línea y espacios de más). */
export const clean = (s, max = 200) => String(s || '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max);

export function health() {
  return { configured: erlcConfigured(), lastOk: lastOk || null, lastError, rateLimitedUntil: blockedUntil > Date.now() ? blockedUntil : null };
}

/** Solo para las pruebas. */
export function _resetErlc() { cache.clear(); blockedUntil = 0; lastCommand = 0; baseIdx = 0; lastOk = 0; lastError = null; }
