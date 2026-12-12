// Servidor privado de ER:LC dentro de la tablet: estado en vivo, quién está jugando, registros
// y comandos para la administración, y mensajes privados en el juego para la policía.
import express from 'express';
import { db, q, log, rpName } from '../db.js';
import { requireAuth, requireRegistered } from '../auth.js';
import { avatarUrl, HttpError, asyncRoute } from '../util.js';
import { officerLabel, personSummary } from './common.js';
import { erlcConfigured, serverStatus, vehicles, logs, bans, runCommand, clean, health, ErlcError, teamOf, TEAMS, keyInfo, setPanelKey, testKey, liveMap, clearCache as _resetCache, mapMeta } from '../erlc.js';

export const erlc = express.Router();
erlc.use(requireAuth, requireRegistered);
// Todas las rutas de aquí esperan a ER:LC: los errores de las asíncronas van al manejador de errores
// (con Express 4, un error en una función async tumbaría el servidor).
for (const m of ['get', 'post']) {
  const orig = erlc[m].bind(erlc);
  erlc[m] = (path, ...fns) => orig(path, ...fns.map((f) => (f.constructor.name === 'AsyncFunction' ? asyncRoute(f) : f)));
}

const fail = (res, e) => {
  if (!(e instanceof ErlcError)) throw e;
  // Las consultas responden 200 con ok:false para que la pantalla muestre el aviso; las órdenes, con su error.
  res.status(e.code === 'no_key' || res.req.method === 'GET' ? 200 : e.code === 'invalid' || e.code === 'refused' ? 400 : e.code === 'rate' ? 429 : 503).json({ configured: erlcConfigured(), ok: false, code: e.code, error: e.message, retryAt: e.retryAt || null });
};
const need = (test, msg) => (req, _res, next) => (test(req.perms) ? next() : next(new HttpError(403, msg)));
const serviceOnly = need((p) => p.police || p.emergency || p.tow || p.hospital || p.admin, 'Solo para servicios y administración.');
const policeOrAdmin = need((p) => p.police || p.admin, 'Solo para la policía y la administración.');
const adminOnly = need((p) => p.admin, 'Solo para la administración.');
// Conectar la tablet con el servidor: los que están en Moderadores (moderadores y dueños).
const mainOwnerOnly = need((p) => p.admin, 'Solo los moderadores pueden conectar el servidor de ER:LC.');

/** Une cada jugador del servidor con su ficha de la tablet (por el usuario de Roblox). */
function linkPlayers(players) {
  if (!players.length) return new Map();
  const ids = players.map((p) => p.robloxId).filter(Boolean);
  const names = players.map((p) => p.name.toLowerCase()).filter(Boolean);
  const rows = db.prepare(`SELECT * FROM users WHERE registered = 1 AND (
      roblox_id IN (${ids.map(() => '?').join(',') || 'NULL'}) OR lower(roblox) IN (${names.map(() => '?').join(',') || 'NULL'}))
    ORDER BY COALESCE(last_login, 0) DESC`).all(...ids, ...names);
  const out = new Map();
  for (const p of players) {
    const u = rows.find((r) => (p.robloxId && r.roblox_id === p.robloxId)) || rows.find((r) => r.roblox && r.roblox.toLowerCase() === p.name.toLowerCase());
    if (u) out.set(p.name.toLowerCase(), u);
  }
  return out;
}
const isMe = (p, u) => (u.roblox_id && p.robloxId === u.roblox_id) || (u.roblox && p.name.toLowerCase() === u.roblox.toLowerCase());

/** Estado del servidor para la pantalla de inicio de todos. */
erlc.get('/status', async (req, res) => {
  if (!erlcConfigured()) return res.json({ configured: false, ok: false, code: 'no_key' });
  try {
    const s = await serverStatus();
    const links = linkPlayers(s.players);
    const mine = s.players.find((p) => isMe(p, req.user));
    res.json({
      configured: true, ok: true,
      server: {
        name: s.name, joinKey: s.joinKey, current: s.current, max: s.max, queue: s.queue, staffOnline: s.staffOnline,
        teams: Object.entries(s.teams).map(([k, n]) => ({ key: k, name: teamOf(k).name, color: teamOf(k).color, icon: teamOf(k).icon, n })).sort((a, b) => b.n - a.n),
        players: s.players.map((p) => {
          const u = links.get(p.name.toLowerCase());
          return { name: p.name, team: p.team, teamName: p.teamName, teamColor: p.teamColor, callsign: p.callsign, staff: p.permission || null, rpName: u ? rpName(u) : null, avatar: u ? avatarUrl(u) : null };
        }),
        updatedAt: s.updatedAt, stale: s.stale,
      },
      me: mine ? { inGame: true, team: mine.team, teamName: mine.teamName, teamColor: mine.teamColor, callsign: mine.callsign } : { inGame: false, roblox: req.user.roblox || null },
    });
  } catch (e) { fail(res, e); }
});

/** Mapa en directo: dónde está cada jugador. Las posiciones son delicadas: los servicios y la
 *  administración ven a todos; el resto de ciudadanos solo se ven a sí mismos. */
erlc.get('/map', async (req, res) => {
  const p = req.perms;
  const all = !!(p.police || p.emergency || p.tow || p.hospital || p.joint || p.admin || p.mainOwner);
  const meta = await mapMeta();
  const base = { configured: erlcConfigured(), mapsBase: '/erlc-maps', map: meta, full: all };
  if (!erlcConfigured()) return res.json({ ...base, ok: false, code: 'no_key' });
  try {
    const m = await liveMap();
    const links = linkPlayers(m.players);
    const cars = new Map();
    for (const v of m.vehicles) { const k = v.owner.toLowerCase(); if (!cars.has(k)) cars.set(k, []); cars.get(k).push(v); }
    const shape = (pl) => {
      const u = links.get(pl.name.toLowerCase());
      return {
        name: pl.name, team: pl.team, teamName: pl.teamName, teamColor: pl.teamColor, callsign: pl.callsign, staff: pl.permission || null,
        wantedStars: pl.wantedStars, x: pl.x, z: pl.z, hasLocation: pl.hasLocation, street: pl.street, postal: pl.postal, building: pl.building,
        me: isMe(pl, req.user), rpName: u ? rpName(u) : null, avatar: u ? avatarUrl(u) : null,
        personId: u && (p.police || p.admin) ? u.id : null,
        vehicles: (cars.get(pl.name.toLowerCase()) || []).map((v) => ({ name: v.name, color: v.color, colorName: v.colorName })),
      };
    };
    const list = all ? m.players : m.players.filter((pl) => isMe(pl, req.user));
    res.json({
      ...base, ok: true, updatedAt: m.updatedAt, stale: m.stale,
      server: { name: m.name, current: m.current, max: m.max },
      players: list.map(shape),
      calls: all ? m.calls : [],
      withoutLocation: all ? m.players.filter((pl) => !pl.hasLocation).length : 0,
    });
  } catch (e) { fail(res, e); }
});

/** Jugadores con su ficha y sus coches (servicios y administración). */
erlc.get('/players', serviceOnly, async (req, res) => {
  if (!erlcConfigured()) return res.json({ configured: false, ok: false, code: 'no_key' });
  try {
    const [s, vs] = await Promise.all([serverStatus(), vehicles().catch(() => [])]);
    const links = linkPlayers(s.players);
    const full = req.perms.police || req.perms.admin;
    res.json({
      configured: true, ok: true, updatedAt: s.updatedAt, stale: s.stale,
      server: { name: s.name, current: s.current, max: s.max, queue: s.queue, joinKey: s.joinKey },
      teams: TEAMS,
      players: s.players.map((p) => {
        const u = links.get(p.name.toLowerCase());
        return {
          ...p,
          vehicles: vs.filter((v) => v.owner.toLowerCase() === p.name.toLowerCase()),
          person: u ? (full ? personSummary(u) : { id: u.id, name: rpName(u), avatar: avatarUrl(u), job: personSummary(u).job }) : null,
        };
      }).sort((a, b) => a.team.localeCompare(b.team) || a.name.localeCompare(b.name)),
    });
  } catch (e) { fail(res, e); }
});

/** ¿Está esta persona jugando ahora? (para su ficha policial) */
erlc.get('/person/:id', policeOrAdmin, async (req, res) => {
  const u = q.user(String(req.params.id));
  if (!u) throw new HttpError(404, 'Persona no encontrada.');
  if (!erlcConfigured()) return res.json({ configured: false });
  try {
    const s = await serverStatus();
    const p = s.players.find((x) => isMe(x, u));
    const vs = p ? (await vehicles().catch(() => [])).filter((v) => v.owner.toLowerCase() === p.name.toLowerCase()) : [];
    res.json({ configured: true, ok: true, roblox: u.roblox || null, inGame: !!p, player: p || null, vehicles: vs, updatedAt: s.updatedAt });
  } catch (e) { fail(res, e); }
});

/** Mensaje privado en el juego (:pm) a una persona de la tablet. */
erlc.post('/pm', policeOrAdmin, async (req, res) => {
  const u = q.user(String(req.body?.personId || ''));
  if (!u?.roblox) throw new HttpError(400, 'Esta persona no tiene usuario de Roblox en su DNI.');
  const msg = clean(req.body?.message, 180);
  if (msg.length < 2) throw new HttpError(400, 'Escribe el mensaje.');
  const who = req.perms.police ? `[${officerLabel(req.user).split(' · ').pop()}]` : '[Tablet]';
  try {
    await runCommand(`:pm ${u.roblox} ${who} ${msg}`);
    log(req.user, 'erlc_mensaje', u, msg);
    res.json({ ok: true });
  } catch (e) { fail(res, e); }
});

/* ---------- Conexión (solo moderadores y dueños) ---------- */
const connectionInfo = async (probe = true, fresh = false) => {
  if (fresh) _resetCache();
  const info = keyInfo();
  const by = info.updatedBy ? q.user(info.updatedBy) : null;
  const out = { connected: !!info.source, source: info.source, hint: info.hint, updatedAt: info.updatedAt, updatedBy: by ? rpName(by) : null, health: health() };
  if (probe && info.source) {
    try { const st = await serverStatus(); out.server = { name: st.name, current: st.current, max: st.max, joinKey: st.joinKey, queue: st.queue, staffOnline: st.staffOnline, stale: st.stale }; out.ok = true; }
    catch (e) { if (!(e instanceof ErlcError)) throw e; out.ok = false; out.code = e.code; out.error = e.message; }
    // ¿Llega la v2 con posiciones para el mapa?
    if (out.ok) {
      try { const m = await liveMap(); out.mapOk = true; out.mapPlayers = m.players.filter((x) => x.hasLocation).length; }
      catch (e) { if (!(e instanceof ErlcError)) throw e; out.mapOk = false; out.mapError = e.message; }
    }
  }
  return out;
};

erlc.get('/connection', mainOwnerOnly, async (req, res) => res.json(await connectionInfo(true, req.query.probe === '1')));

erlc.post('/connection', mainOwnerOnly, async (req, res) => {
  const k = String(req.body?.key || '').trim();
  if (!k) throw new HttpError(400, 'Pega la clave del servidor (Server Key).');
  if (k.length < 10 || k.length > 200 || /\s/.test(k)) throw new HttpError(400, 'Esa clave no parece buena: cópiala entera, sin espacios.');
  let server = null, warning = null;
  try { server = await testKey(k); }
  catch (e) {
    if (!(e instanceof ErlcError)) throw e;
    if (e.code === 'bad_key') throw new HttpError(400, 'ER:LC dice que esa clave no es válida. Revisa que sea la «Server Key» de tu servidor privado (o genera una nueva) y pégala otra vez.');
    // Apagado, límite o sin respuesta: la clave se guarda igual y se probará luego.
    warning = e.code === 'offline' ? 'Clave guardada. Tu servidor está apagado ahora mismo: en cuanto lo enciendas aparecerá en directo.' : `Clave guardada, pero ahora mismo no se ha podido comprobar (${e.message}).`;
  }
  setPanelKey(k, req.user.id);
  log(req.user, 'erlc_conectar', null, server ? `Conectada a ${server.name}` : 'Clave guardada sin comprobar');
  res.locals.saveNow = true;
  res.json({ ok: true, server, warning, connection: await connectionInfo(false) });
});

erlc.post('/connection/delete', mainOwnerOnly, (req, res) => {
  if (keyInfo().source !== 'panel') throw new HttpError(400, 'No hay ninguna clave puesta desde la tablet.');
  setPanelKey(null);
  log(req.user, 'erlc_desconectar', null, '');
  res.locals.saveNow = true;
  res.json({ ok: true, connection: keyInfo() });
});

erlc.post('/connection/ping', mainOwnerOnly, async (req, res) => {
  if (!erlcConfigured()) throw new HttpError(400, 'Primero conecta la tablet con tu servidor.');
  try {
    await runCommand(':h La tablet de Castelldefels RP está conectada al servidor.');
    log(req.user, 'erlc_comando', null, 'Aviso de prueba');
    res.json({ ok: true });
  } catch (e) { fail(res, e); }
});

/* ---------- Administración ---------- */
erlc.get('/health', adminOnly, (_req, res) => res.json(health()));

erlc.get('/logs/:kind', adminOnly, async (req, res) => {
  if (!erlcConfigured()) return res.json({ configured: false, ok: false, code: 'no_key' });
  try {
    if (req.params.kind === 'bans') return res.json({ configured: true, ok: true, rows: await bans() });
    res.json({ configured: true, ok: true, ...(await logs(req.params.kind)) });
  } catch (e) { fail(res, e); }
});

// Los moderadores pueden anunciar y mandar mensajes; los dueños, cualquier comando.
const MOD_COMMANDS = [':h ', ':m ', ':pm '];
erlc.post('/command', adminOnly, async (req, res) => {
  const cmd = clean(req.body?.command, 300);
  if (!req.perms.owner && !MOD_COMMANDS.some((c) => cmd.toLowerCase().startsWith(c))) {
    throw new HttpError(403, 'Los moderadores solo pueden usar :h (aviso), :m (mensaje) y :pm (privado). El resto, los dueños.');
  }
  try {
    await runCommand(cmd);
    log(req.user, 'erlc_comando', null, cmd);
    res.locals.saveNow = true;
    res.json({ ok: true });
  } catch (e) { fail(res, e); }
});
