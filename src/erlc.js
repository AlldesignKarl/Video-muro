// Conexión con el servidor privado de ER:LC (API oficial de Police Roleplay Community).
//
// Para activarla, el propietario principal pega la clave de su servidor privado en la pantalla
// «Conectar ER:LC» de la tablet (solo la ve él). También vale la variable ERLC_SERVER_KEY; la del panel manda.
// Opcional: ERLC_API_BASE para cambiar la dirección de la API y ERLC_GLOBAL_KEY si tienes clave global.
// ERLC_PROXY_URL (o FIXIE_URL / QUOTAGUARDSTATIC_URL): proxy con IP fija por el que salen los comandos.
// ER:LC solo acepta comandos (:h, :pm, :kick...) desde una IP de confianza y Vercel no tiene IP fija.
// Sin proxy, los comandos pueden salir por Upstash QStash (gratis, 1.000 al día): QStash los manda a
// ER:LC desde sus IPs fijas. Su token se pega en «Conectar ER:LC» (o QSTASH_TOKEN en Vercel).
//
// La clave nunca sale del servidor: el navegador solo ve los datos ya preparados.
// Todo va con caché corta para no pasarse de los límites de la API, y si ER:LC no responde
// se sigue mostrando lo último que se supo (marcado como «sin conexión»).

import crypto from 'node:crypto';
import { db } from './db.js';
import { SERVER_NAME } from './config.js';

// En la tablet el servidor siempre se llama como la tablet (Madrid Life), aunque en ER:LC tenga otro
// nombre. Se mantiene lo que vaya detrás de « | » (por ejemplo «Serio»).
function serverName(raw) {
  const extra = String(raw || '').split('|').slice(1).join('|').trim();
  return extra ? `${SERVER_NAME} | ${extra}` : SERVER_NAME;
}

const env = process.env;
const SETTING = 'erlc_server_key';
const panelKey = () => { try { return db.prepare('SELECT value FROM app_settings WHERE key = ?').get(SETTING)?.value || ''; } catch { return ''; } };
const envKey = () => (env.ERLC_SERVER_KEY || env.ERLC_API_KEY || '').trim();
const key = () => panelKey() || envKey();
const globalKey = () => (env.ERLC_GLOBAL_KEY || '').trim();
const proxyUrl = () => (env.ERLC_PROXY_URL || env.FIXIE_URL || env.QUOTAGUARDSTATIC_URL || '').trim();
/** ¿Los comandos salen por un proxy con IP fija? (nunca se devuelve la dirección: lleva contraseña) */
export const commandProxyOn = () => !!proxyUrl();
let proxy = null; // { url, agent, fetch }
async function proxyFetch() {
  const url = proxyUrl();
  if (!url) return null;
  if (proxy?.url !== url) {
    const { ProxyAgent, fetch: ufetch } = await import('undici');
    proxy = { url, agent: new ProxyAgent(url), fetch: ufetch };
  }
  return (u, opts) => proxy.fetch(u, { ...opts, dispatcher: proxy.agent });
}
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
  return { name: serverName(clean(data?.Name, 80)), current: Number(data?.CurrentPlayers) || 0, max: Number(data?.MaxPlayers) || 0, joinKey: clean(data?.JoinKey, 20) };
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

/** Códigos de error de la API de ER:LC → [tipo, mensaje para la tablet]. */
const API_CODES = {
  2000: ['bad_key', MESSAGES.bad_key], 2001: ['bad_key', MESSAGES.bad_key], 2002: ['bad_key', MESSAGES.bad_key],
  2003: ['bad_key', 'ER:LC no acepta la clave global de la API.'], 2004: ['bad_key', 'ER:LC ha bloqueado esta clave del servidor. Genera una nueva.'],
  3001: ['invalid', 'ER:LC no entiende ese comando. Revisa cómo está escrito (ej: :h Hola a todos).'],
  3002: ['offline', 'El servidor de ER:LC está vacío o apagado: los comandos solo funcionan con alguien dentro.'],
  4000: ['ip', 'ER:LC solo acepta comandos desde una IP de confianza. El creador de la tablet puede poner la IP fija gratis (QStash) en «Conectar ER:LC».'],
  4001: ['rate', MESSAGES.rate],
  4002: ['refused', 'ER:LC no deja usar ese comando desde fuera del juego.'],
  4003: ['refused', 'ER:LC ha bloqueado el mensaje por su texto (palabras no permitidas o enlaces).'],
  9998: ['refused', 'ER:LC no deja usar esto ahora mismo (acceso restringido).'],
  9999: ['refused', 'El servidor de ER:LC necesita reiniciarse para actualizarse. Reinícialo y vuelve a probar.'],
};

let baseIdx = 0;
let blockedUntil = 0;
const cache = new Map();
const pauseUntil = new Map(); // ruta → hasta cuándo no preguntar (sin peticiones de sobra en ER:LC)
let lastOk = 0, lastError = null;

async function call(path, { method = 'GET', body, key: useKey, version = 1, viaProxy = false } = {}) {
  const k = useKey || key();
  if (!k) throw new ErlcError('no_key', MESSAGES.no_key);
  if (Date.now() < blockedUntil) throw new ErlcError('rate', MESSAGES.rate, { retryAt: blockedUntil });
  const bases = BASES();
  let lastNetErr = null;
  for (let n = 0; n < bases.length; n++) {
    const i = (baseIdx + n) % bases.length;
    let res;
    try {
      // La v2 (con posiciones en el mapa) vive al lado de la v1: /v1 → /v2.
      const base = version === 2 ? bases[i].replace(/\/v1$/, '/v2') : bases[i];
      // Los comandos salen por el proxy con IP fija (si hay); las consultas, directas.
      const doFetch = (viaProxy && await proxyFetch()) || fetch;
      res = await doFetch(`${base}${path}`, {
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
    // ER:LC dice cuántas peticiones quedan: si se acaban, esa ruta espera hasta que se recarguen
    // (mientras, se enseña lo último que se tiene) en vez de comerse un 429.
    if (method === 'GET' && res.headers.get('x-ratelimit-remaining') === '0') {
      const r = Number(res.headers.get('x-ratelimit-reset'));
      const at = r > 1e12 ? r : r > 1e9 ? r * 1000 : r > 0 ? Date.now() + r * 1000 : 0;
      if (at) pauseUntil.set(path, Math.min(at, Date.now() + 60000));
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (method !== 'GET') return outcome(res.status, data, `${method} ${path}`, res.headers.get('retry-after'));
    if (res.status === 429) {
      const wait = Number(data?.retry_after ?? res.headers.get('retry-after') ?? 5);
      blockedUntil = Date.now() + Math.min(Math.max(wait, 1), 120) * 1000;
      throw new ErlcError('rate', MESSAGES.rate, { retryAt: blockedUntil });
    }
    // ER:LC dice el motivo con un número (code). Solo los 2000-2004 son de la clave: el resto (comando
    // restringido, texto prohibido, servidor vacío...) no tienen nada que ver con ella.
    const ec = Number(data?.code);
    if (ec && API_CODES[ec]) {
      const [kind, msg] = API_CODES[ec];
      if (kind !== 'bad_key') console.warn(`ER:LC ${method} ${path}: ${res.status} code ${ec} ${data?.message || ''}`);
      throw new ErlcError(kind, msg);
    }
    if ((res.status === 401 || res.status === 403) && method === 'GET') throw new ErlcError('bad_key', MESSAGES.bad_key);
    if (res.status === 401 || res.status === 403) {
      console.warn(`ER:LC ${method} ${path}: ${res.status} ${typeof data === 'string' ? data.slice(0, 200) : JSON.stringify(data)}`);
      throw new ErlcError('refused', `ER:LC no ha dejado hacerlo${data?.message ? `: ${data.message}` : ` (error ${res.status})`}.`);
    }
    if (res.status === 422) throw new ErlcError('offline', MESSAGES.offline);
    if (!res.ok) throw new ErlcError('down', data?.message ? `ER:LC: ${data.message}` : `${MESSAGES.down} (error ${res.status})`);
    lastOk = Date.now(); lastError = null;
    return data;
  }
  throw new ErlcError('down', MESSAGES.down, { cause: lastNetErr });
}

/** GET con caché. Si falla y hay algo guardado, devuelve lo guardado marcado como viejo. */
async function get(path, ttl = 20000, version = 1) {
  const c = cache.get(path);
  if (c && Date.now() - c.at < ttl) return { data: c.data, at: c.at, stale: false };
  if (c?.data !== undefined && Date.now() < (pauseUntil.get(path.replace(/^v2:/, '')) || 0)) return { data: c.data, at: c.at, stale: false };
  if (c?.pending) return c.pending;
  const pending = call(version === 2 ? path.replace(/^v2:/, '') : path, { version }).then((data) => {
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
  Sheriff: { name: 'Guardia Civil', color: '#15803d', icon: 'star' },
  Fire: { name: 'Bomberos y SEM', color: '#ef4444', icon: 'flame' },
  DOT: { name: 'Grúa (DOT)', color: '#f97316', icon: 'wrench' },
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
    name: serverName(s.Name),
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

/** Lo que contesta ER:LC a una orden: devuelve los datos o lanza ErlcError. */
function outcome(status, data, what, retryAfter) {
  if (status === 429) {
    const wait = Number(data?.retry_after ?? retryAfter ?? 5);
    blockedUntil = Date.now() + Math.min(Math.max(wait, 1), 120) * 1000;
    throw new ErlcError('rate', MESSAGES.rate, { retryAt: blockedUntil });
  }
  let ec = Number(data?.code);
  if (!API_CODES[ec] && /allowlist|trusted ip/i.test(String(data?.message || ''))) ec = 4000;
  if (ec && API_CODES[ec]) {
    const [kind, msg] = API_CODES[ec];
    if (kind !== 'bad_key') console.warn(`ER:LC ${what}: ${status} code ${ec} ${data?.message || ''}`);
    if (kind === 'ip' && commandProxyOn()) throw new ErlcError('ip', 'ER:LC no acepta la IP del proxy: hay que poner sus IPs fijas como IP de confianza en api.erlc.gg/server-owners.');
    throw new ErlcError(kind, msg);
  }
  if (status === 401 || status === 403) {
    console.warn(`ER:LC ${what}: ${status} ${typeof data === 'string' ? data.slice(0, 200) : JSON.stringify(data)}`);
    throw new ErlcError('refused', `ER:LC no ha dejado hacerlo${data?.message ? `: ${data.message}` : ` (error ${status})`}.`);
  }
  if (status === 422) throw new ErlcError('offline', MESSAGES.offline);
  if (status < 200 || status >= 300) throw new ErlcError('down', data?.message ? `ER:LC: ${data.message}` : `${MESSAGES.down} (error ${status || 'sin conexión'})`);
  lastOk = Date.now(); lastError = null;
  return data;
}

// La API admite un comando cada pocos segundos: se espacian solos.
let lastCommand = 0;
const COMMAND_GAP = 5200;
// ER:LC solo acepta comandos desde una IP de confianza. Sin proxy con IP fija, cuando la rechaza
// el comando se devuelve para que alguien lo pegue en el chat del juego (no falla nada), y durante
// un rato ni se intenta (luego se vuelve a probar por si ER:LC lo permite).
let directRefusedUntil = 0;
const MANUAL_MS = 15 * 60 * 1000;
/** Manda un comando al juego. Devuelve { sent: true } o, si ER:LC no deja, { sent: false, command }
 *  con el comando listo para copiar y pegar en el juego. */
export async function runCommand(command) {
  const cmd = String(command || '').trim();
  if (!cmd.startsWith(':')) throw new ErlcError('invalid', 'Los comandos empiezan por «:» (ej: :h Hola a todos).');
  if (cmd.length > 300) throw new ErlcError('invalid', 'El comando es demasiado largo.');
  const relay = relayOn();
  if (relay && Date.now() < relayRefusedUntil()) return { sent: false, command: cmd };
  if (!commandProxyOn() && !relay && Date.now() < directRefusedUntil) return { sent: false, command: cmd };
  const wait = lastCommand + COMMAND_GAP - Date.now();
  if (wait > 0) {
    if (wait > 6000) throw new ErlcError('rate', MESSAGES.rate);
    await new Promise((r) => setTimeout(r, wait));
  }
  lastCommand = Date.now();
  if (relay) {
    if (!key()) throw new ErlcError('no_key', MESSAGES.no_key);
    try { await relayCommand(cmd); } catch (e) {
      // Si QStash falla, que no se pierda: se da para pegar en el juego.
      if (e.code === 'relay' || e.code === 'relay_key' || e.code === 'rate') { console.warn(`QStash: ${e.message}`); return { sent: false, command: cmd, relayError: e.message }; }
      throw e;
    }
    cache.delete('/server/players'); cache.delete('/server/commandlogs');
    return { sent: true, command: cmd, relay: true };
  }
  try {
    await call('/server/command', { method: 'POST', body: { command: cmd }, viaProxy: true });
  } catch (e) {
    if (e.code === 'ip' && !commandProxyOn()) { directRefusedUntil = Date.now() + MANUAL_MS; return { sent: false, command: cmd }; }
    throw e;
  }
  directRefusedUntil = 0;
  // Lo que cambia con un comando se vuelve a pedir la próxima vez.
  cache.delete('/server/players'); cache.delete('/server/commandlogs');
  return { sent: true, command: cmd };
}
/** ¿Los comandos se mandan solos ahora mismo? 'proxy' | 'relay' (QStash) | 'direct' | 'manual' (copiar y pegar). */
export const commandMode = () => (commandProxyOn() ? 'proxy'
  : relayOn() ? (Date.now() < relayRefusedUntil() ? 'manual' : 'relay')
    : Date.now() < directRefusedUntil ? 'manual' : 'direct');

/* ---------- Comandos por Upstash QStash (IP fija gratis) ----------
   La tablet le pide a QStash que haga el POST a ER:LC; QStash lo hace desde sus IPs fijas, que el
   dueño pone como IPs de confianza en ER:LC. Es asíncrono: QStash avisa del resultado en
   /api/erlc/relay-cb (con una firma sacada del token). Si ER:LC lo rechaza por la IP, durante un
   rato los comandos vuelven a darse para copiar y pegar, y la pantalla de conexión lo explica. */
const getSetting = (k) => { try { return db.prepare('SELECT value FROM app_settings WHERE key = ?').get(k)?.value || ''; } catch { return ''; } };
const putSetting = (k, v, by = null) => {
  if (v == null) db.prepare('DELETE FROM app_settings WHERE key = ?').run(k);
  else db.prepare(`INSERT INTO app_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`).run(k, String(v), Date.now(), by);
};
const RELAY_TOKEN = 'erlc_relay_token', RELAY_URL = 'erlc_relay_url', RELAY_LAST = 'erlc_relay_last', RELAY_REFUSED = 'erlc_relay_refused_until', RELAY_SEEN = 'erlc_relay_seen';
const relayEnvToken = () => (env.QSTASH_TOKEN || '').trim();
const relayToken = () => getSetting(RELAY_TOKEN) || relayEnvToken();
const RELAY_URL_OK = /^https:\/\/qstash(-[a-z0-9-]+)?\.upstash\.io$/;
const relayBase = () => (getSetting(RELAY_URL) || env.QSTASH_URL || 'https://qstash.upstash.io').replace(/\/+$/, '');
export const relayOn = () => !commandProxyOn() && !!relayToken();
const relayRefusedUntil = () => Number(getSetting(RELAY_REFUSED)) || 0;
const relaySig = (token = relayToken()) => crypto.createHash('sha256').update(`crp-relay:${token}`).digest('hex').slice(0, 40);
export const relayCallbackOk = (t) => {
  const token = relayToken();
  if (!token || typeof t !== 'string') return false;
  const a = Buffer.from(relaySig(token)), b = Buffer.from(t);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};
const jparse = (v, d) => { try { return JSON.parse(v); } catch { return d; } };

/** Estado para la pantalla de conexión (sin el token: solo de dónde sale y sus 4 últimas letras). */
export function relayInfo() {
  const panel = getSetting(RELAY_TOKEN);
  const t = relayToken();
  return {
    on: relayOn(), source: panel ? 'panel' : relayEnvToken() ? 'env' : null, hint: t ? `••••${t.slice(-4)}` : null,
    last: jparse(getSetting(RELAY_LAST), null), refusedUntil: relayRefusedUntil() > Date.now() ? relayRefusedUntil() : null,
    seen: jparse(getSetting(RELAY_SEEN), []),
  };
}

async function qstash(path, { method = 'GET', token = relayToken(), headers = {}, body, base = relayBase() } = {}) {
  let res;
  try {
    res = await fetch(`${base}${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...headers }, body, signal: AbortSignal.timeout(7000) });
  } catch { throw new ErlcError('relay', 'No se puede contactar con QStash ahora mismo.'); }
  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw new ErlcError('relay_key', 'QStash no acepta ese token. Pulsa el botón de copiar del recuadro «.env» de console.upstash.com/qstash y pégalo entero.');
  if (res.status === 429) throw new ErlcError('rate', 'Se han gastado los envíos gratis de QStash de hoy. Mañana vuelven.');
  if (!res.ok) throw new ErlcError('relay', `QStash ha dado un error (${res.status}).`);
  return jparse(text, text);
}

/** Saca token y dirección de lo pegado: el token solo o el bloque «.env» entero de Upstash. */
export function parseRelayInput(raw) {
  const s = String(raw || '').trim();
  const pick = (k) => (s.match(new RegExp(`${k}\\s*=\\s*["']?([^"'\\s]+)`)) || [])[1] || null;
  const token = /QSTASH_TOKEN/.test(s) ? pick('QSTASH_TOKEN') : s;
  const url = (pick('QSTASH_URL') || '').replace(/\/+$/, '');
  return { token: token || '', url: RELAY_URL_OK.test(url) ? url : null };
}

/** Comprueba y guarda (o borra con null) el token de QStash. Si no se sabe la región, se prueban las conocidas. */
export async function setRelayToken(token, by, url = null) {
  if (token == null) { [RELAY_TOKEN, RELAY_URL, RELAY_REFUSED, RELAY_LAST].forEach((k) => putSetting(k, null)); return; }
  const def = (env.QSTASH_URL || 'https://qstash.upstash.io').replace(/\/+$/, '');
  const bases = url ? [url] : [...new Set([def, 'https://qstash-eu-central-1.upstash.io', 'https://qstash-us-east-1.upstash.io'])];
  let ok = null, keyErr = null, netErr = null;
  for (const base of bases) {
    try { await qstash('/v2/schedules', { token, base }); ok = base; break; } catch (e) { if (e.code === 'relay_key') keyErr ||= e; else netErr ||= e; }
  }
  if (!ok) throw keyErr || netErr;
  putSetting(RELAY_TOKEN, token, by); putSetting(RELAY_URL, ok === def ? null : ok, by); putSetting(RELAY_REFUSED, null); putSetting(RELAY_LAST, null);
}

let ipsCache = null;
/** IPs desde las que QStash manda las peticiones (lista oficial de Upstash, guardada 6 h). */
export async function relayIps() {
  if (ipsCache && Date.now() - ipsCache.at < 6 * 3600e3) return ipsCache.ips;
  let ips = [];
  try {
    const r = await fetch(env.QSTASH_IPS_URL || 'https://api.upstash.com/v2/qstash/ipv4', { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
    const j = await r.json();
    const list = Array.isArray(j) ? j : Array.isArray(j?.ipv4) ? j.ipv4 : Array.isArray(j?.addresses) ? j.addresses : [];
    ips = [...new Set(list.map((x) => String(x).trim().replace(/\/32$/, '')).filter((x) => /^[0-9a-f.:/]+$/i.test(x)))].slice(0, 64);
  } catch { /* se queda vacía: la pantalla enseña las vistas en los avisos */ }
  ipsCache = { at: Date.now(), ips };
  return ips;
}

async function relayCommand(cmd) {
  const target = `${BASES()[baseIdx] || BASES()[0]}/server/command`;
  const cb = `${env.CRP_RELAY_CALLBACK_BASE || env.CRP_BASE_URL || env.BASE_URL || ''}`.replace(/\/+$/, '');
  const headers = {
    'Content-Type': 'application/json', 'Upstash-Method': 'POST', 'Upstash-Retries': '0',
    'Upstash-Forward-Server-Key': key(), 'Upstash-Forward-Accept': 'application/json',
    ...(globalKey() ? { 'Upstash-Forward-Authorization': globalKey() } : {}),
    ...(/^https?:\/\//.test(cb) ? { 'Upstash-Callback': `${cb}/api/erlc/relay-cb?t=${relaySig()}`, 'Upstash-Failure-Callback': `${cb}/api/erlc/relay-cb?t=${relaySig()}` } : {}),
  };
  await qstash(`/v2/publish/${target}`, { method: 'POST', headers, body: JSON.stringify({ command: cmd }) });
}

/** Lo que QStash cuenta de un comando (callback). Devuelve { ok, kind, message }. */
export function relayResult(payload, fromIp) {
  const status = Number(payload?.status) || 0;
  let data = null;
  try { const raw = Buffer.from(String(payload?.body || ''), 'base64').toString('utf8'); data = jparse(raw, raw); } catch { /* sin cuerpo */ }
  const sent = jparse(Buffer.from(String(payload?.sourceBody || ''), 'base64').toString('utf8'), {})?.command || null;
  let out;
  if (status >= 200 && status < 300) { out = { ok: true }; putSetting(RELAY_REFUSED, null); }
  else {
    const ec = Number(data?.code);
    const [kind, msg] = API_CODES[ec] || [status === 422 ? 'offline' : status === 429 ? 'rate' : 'down', data?.message ? `ER:LC: ${data.message}` : `ER:LC ha contestado con error ${status || 'sin respuesta'}.`];
    const ipRefused = kind === 'ip' || (status === 403 && /allowlist|ip address/i.test(String(data?.message || data || '')));
    out = { ok: false, kind: ipRefused ? 'ip' : kind, message: ipRefused ? 'ER:LC no acepta todavía las IPs de QStash: añádelas como IPs de confianza.' : msg };
    if (ipRefused) putSetting(RELAY_REFUSED, Date.now() + MANUAL_MS);
  }
  putSetting(RELAY_LAST, JSON.stringify({ at: Date.now(), command: sent ? String(sent).slice(0, 120) : null, ...out }));
  // IPs vistas de QStash (las de los avisos salen del mismo sitio): ayudan si la lista oficial no carga.
  if (fromIp && /^[0-9a-f.:]{3,45}$/i.test(fromIp)) {
    const seen = jparse(getSetting(RELAY_SEEN), []);
    if (!seen.includes(fromIp)) putSetting(RELAY_SEEN, JSON.stringify([fromIp, ...seen].slice(0, 20)));
  }
  return out;
}

/* ---------- Mapa en directo (API v2) ----------
   Las imágenes oficiales del mapa están en api.erlc.gg/maps (una por estación, con o sin códigos
   postales). Cada jugador va en el píxel (LocationX, LocationZ) de la imagen, contando desde la
   esquina de arriba a la izquierda (1 unidad del juego = 1 píxel), igual que las herramientas oficiales.
   ER:LC no deja usar esas imágenes desde otra web (Cross-Origin-Resource-Policy), así que la tablet
   las sirve desde su propia dirección: /erlc-maps/... */
export const MAP_FILE = /^(fall|snow|spring|summer)_(blank|postals)\.png$/;
export const mapsBase = () => (env.ERLC_MAPS_BASE || 'https://api.erlc.gg/maps').replace(/\/+$/, '');
let mapMetaCache = null;
/** Estaciones publicadas y tamaño real de la imagen (leído de la cabecera del PNG). Se guarda 6 h. */
export async function mapMeta() {
  if (mapMetaCache && Date.now() - mapMetaCache.at < 6 * 3600e3) return mapMetaCache.data;
  const data = { seasons: ['fall', 'snow', 'spring', 'summer'], width: 4096, height: 4096, known: false };
  try {
    const r = await fetch(mapsBase(), { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
    const j = await r.json();
    const found = [...new Set((j?.maps || []).map((u) => String(u).split('/').pop().match(MAP_FILE)?.[1]).filter(Boolean))];
    if (found.length) data.seasons = ['fall', 'snow', 'spring', 'summer'].filter((x) => found.includes(x));
  } catch { /* lista por defecto */ }
  try {
    const r = await fetch(`${mapsBase()}/${data.seasons[0]}_blank.png`, { headers: { Range: 'bytes=0-63' }, signal: AbortSignal.timeout(8000) });
    const reader = r.body.getReader(); let buf = new Uint8Array(0);
    while (buf.length < 24) { const { done, value } = await reader.read(); if (done) break; const n = new Uint8Array(buf.length + value.length); n.set(buf); n.set(value, buf.length); buf = n; }
    reader.cancel().catch(() => {});
    const dv = new DataView(buf.buffer);
    if (buf.length >= 24 && dv.getUint32(12) === 0x49484452) { data.width = dv.getUint32(16); data.height = dv.getUint32(20); data.known = true; }
  } catch { /* tamaño por defecto */ }
  mapMetaCache = { at: Date.now(), data };
  return data;
}
const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

/** Cada cuánto se pregunta a ER:LC por las posiciones (lo comparten todas las tablets). */
export const LIVE_MS = 1000;
export async function liveMap() {
  const r = await get('v2:/server?Players=true&EmergencyCalls=true&Vehicles=true', LIVE_MS, 2);
  const d = r.data || {};
  const ps = (Array.isArray(d.Players) ? d.Players : []).map((p) => {
    const base = players([p])[0];
    const L = p.Location || {};
    const x = num(L.LocationX), z = num(L.LocationZ);
    return { ...base, x, z, hasLocation: x != null && z != null, street: clean(L.StreetName, 60) || null, postal: L.PostalCode != null ? clean(String(L.PostalCode), 12) : null, building: L.BuildingNumber != null ? clean(String(L.BuildingNumber), 12) : null };
  });
  const calls = (Array.isArray(d.EmergencyCalls) ? d.EmergencyCalls : []).map((c) => {
    const pos = Array.isArray(c.Position) ? c.Position : [];
    return { number: c.CallNumber ?? null, team: c.Team || null, teamName: c.Team ? teamOf(c.Team).name : null, teamColor: c.Team ? teamOf(c.Team).color : '#ef4444',
      x: num(pos[0]), z: num(pos[1]), description: clean(c.Description, 160), where: clean(c.PositionDescriptor, 80), at: ts(c.StartedAt), callerId: Number(c.Caller) || null, units: Array.isArray(c.Players) ? c.Players.length : 0 };
  }).filter((c) => c.x != null && c.z != null);
  const vs = (Array.isArray(d.Vehicles) ? d.Vehicles : []).map((v) => ({ name: v.Name || '', owner: parsePlayer(v.Owner).name, color: /^#[0-9a-f]{6}$/i.test(v.ColorHex || '') ? v.ColorHex : null, colorName: v.ColorName || null }));
  return {
    name: serverName(d.Name), current: Number(d.CurrentPlayers ?? ps.length) || 0, max: Number(d.MaxPlayers) || 0,
    players: ps, calls, vehicles: vs, updatedAt: r.at, stale: !!r.stale,
  };
}

/** Quita lo que podría romper un comando (saltos de línea y espacios de más). */
export const clean = (s, max = 200) => String(s || '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max);

export function health() {
  return { configured: erlcConfigured(), lastOk: lastOk || null, lastError, rateLimitedUntil: blockedUntil > Date.now() ? blockedUntil : null };
}

/** Olvida lo guardado para preguntar de nuevo a ER:LC (botón «Probar»). Respeta la espera si ER:LC la pidió. */
export function clearCache() { cache.clear(); pauseUntil.clear(); }

/** Solo para las pruebas. */
export function _resetErlc() { cache.clear(); pauseUntil.clear(); blockedUntil = 0; lastCommand = 0; directRefusedUntil = 0; ipsCache = null; baseIdx = 0; lastOk = 0; lastError = null; }
