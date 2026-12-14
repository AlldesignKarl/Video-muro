// Servidor privado de ER:LC dentro de la tablet: estado en vivo, quién está jugando, registros
// y comandos para la administración, y mensajes privados en el juego para la policía.
import express from 'express';
import { db, q, log, rpName } from '../db.js';
import { requireAuth, requireRegistered } from '../auth.js';
import { avatarUrl, HttpError, asyncRoute, bad } from '../util.js';
import { officerLabel, personSummary } from './common.js';
import { syncWatch, recordPositions, trailOf, statsSeries } from './watch.js';
import { sendTo, toPanic } from '../events.js';
import { erlcConfigured, serverStatus, vehicles, logs, bans, runCommand, clean, health, ErlcError, teamOf, TEAMS, keyInfo, setPanelKey, testKey, liveMap, clearCache as _resetCache, mapMeta, commandProxyOn, commandMode, relayInfo, relayIps, setRelayToken, parseRelayInput } from '../erlc.js';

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
  res.status(e.code === 'no_key' || res.req.method === 'GET' ? 200 : e.code === 'invalid' || e.code === 'refused' || e.code === 'ip' ? 400 : e.code === 'rate' ? 429 : 503).json({ configured: erlcConfigured(), ok: false, code: e.code, error: e.message, retryAt: e.retryAt || null });
};
const need = (test, msg) => (req, _res, next) => (test(req.perms) ? next() : next(new HttpError(403, msg)));
const serviceOnly = need((p) => p.police || p.emergency || p.tow || p.hospital || p.admin, 'Solo para servicios y administración.');
const policeOrAdmin = need((p) => p.police || p.admin, 'Solo para la policía y la administración.');
const adminOnly = need((p) => p.admin, 'Solo para la administración.');
// Conectar la tablet con el servidor: solo el creador de la tablet (por su ID de Discord).
const mainOwnerOnly = need((p) => p.creator, 'Solo el creador de la tablet puede ver y cambiar la conexión con ER:LC.');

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
/** Horas jugadas y suplantaciones: como mucho una vez por minuto, y nunca hace fallar la pantalla. */
async function watch(players, links) {
  try { await syncWatch(players, links); } catch (e) { console.error('Vigilancia ER:LC:', e.message); }
}

/* ---------- Botón de pánico ---------- */
const PANIC_MS = 20 * 60 * 1000; // un pánico sin resolver se deja de ver a los 20 minutos
const canPanic = (p) => !!(p.police || p.emergency || p.hospital);
const canPanicSee = (p) => !!(p.police || p.emergency || p.hospital || p.admin);
const serializePanic = (r) => ({ id: r.id, userId: r.user_id, label: r.label, service: r.service, x: r.x, z: r.z, street: r.street, postal: r.postal,
  createdAt: r.created_at, resolvedAt: r.resolved_at, resolvedLabel: r.resolved_label });
const activePanics = () => db.prepare('SELECT * FROM panics WHERE resolved_at IS NULL AND created_at > ? ORDER BY id DESC').all(Date.now() - PANIC_MS).map(serializePanic);

/* ---------- Unidades asignadas a las llamadas del juego ---------- */
// Por número de llamada. Si el servidor se reinicia y los números vuelven a empezar, una asignación
// hecha antes de que empezara la llamada es de otra y no se enseña.
const callKey = (c) => String(c.number ?? '');
function withAssignments(calls) {
  if (!calls.length) return calls;
  const keys = calls.map(callKey);
  const rows = db.prepare(`SELECT * FROM call_assignments WHERE call_key IN (${keys.map(() => '?').join(',')})`).all(...keys);
  const by = new Map(rows.map((r) => [r.call_key, r]));
  return calls.map((c) => {
    const a = by.get(callKey(c));
    const fresh = a && (!c.at || a.updated_at >= c.at - 60 * 1000);
    return { ...c, key: callKey(c), assigned: fresh ? { units: JSON.parse(a.units), by: a.assigned_label, at: a.updated_at } : null };
  });
}

const isMe = (p, u) => (u.roblox_id && p.robloxId === u.roblox_id) || (u.roblox && p.name.toLowerCase() === u.roblox.toLowerCase());

/** Estado del servidor para la pantalla de inicio de todos. */
erlc.get('/status', async (req, res) => {
  if (!erlcConfigured()) return res.json({ configured: false, ok: false, code: 'no_key' });
  try {
    const s = await serverStatus();
    const links = linkPlayers(s.players);
    await watch(s.players, links);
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
    recordPositions(m.players);
    await watch(m.players, links);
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
      calls: all ? withAssignments(m.calls) : [],
      panics: canPanicSee(p) ? activePanics() : [],
      canPanic: canPanic(p),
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
    const r = await runCommand(`:pm ${u.roblox} ${who} ${msg}`);
    log(req.user, 'erlc_mensaje', u, `${msg}${r.sent ? '' : ' (para pegar en el juego)'}`);
    res.json({ ok: true, manual: r.sent ? null : r.command });
  } catch (e) { fail(res, e); }
});

/** Botón de pánico: avisa al momento a policía, bomberos/sanitarios y hospital con tu posición del juego. */
erlc.post('/panic', need(canPanic, 'El botón de pánico es para la policía y los sanitarios.'), async (req, res) => {
  const now = Date.now();
  const open = db.prepare('SELECT * FROM panics WHERE user_id = ? AND resolved_at IS NULL AND created_at > ? ORDER BY id DESC LIMIT 1').get(req.user.id, now - PANIC_MS);
  let pos = null;
  if (erlcConfigured()) {
    try { pos = (await liveMap()).players.find((x) => isMe(x, req.user) && x.hasLocation) || null; } catch { /* sin posición */ }
  }
  const label = officerLabel(req.user);
  const service = req.perms.police ? 'policia' : req.perms.hospital ? 'hospital' : 'emergencias';
  let id;
  if (open) {
    // Volver a pulsarlo actualiza la posición y vuelve a sonar.
    db.prepare('UPDATE panics SET x = COALESCE(?, x), z = COALESCE(?, z), street = COALESCE(?, street), postal = COALESCE(?, postal), created_at = ? WHERE id = ?')
      .run(pos?.x ?? null, pos?.z ?? null, pos?.street ?? null, pos?.postal ?? null, now, open.id);
    id = open.id;
  } else {
    id = Number(db.prepare('INSERT INTO panics (user_id, label, service, x, z, street, postal, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(req.user.id, label, service, pos?.x ?? null, pos?.z ?? null, pos?.street ?? null, pos?.postal ?? null, now).lastInsertRowid);
    log(req.user, 'boton_panico', null, pos ? `${pos.street || 'Sin calle'}${pos.postal ? ` · CP ${pos.postal}` : ''}` : 'Sin posición del juego');
  }
  const panic = serializePanic(db.prepare('SELECT * FROM panics WHERE id = ?').get(id));
  toPanic('panic:new', panic);
  res.locals.saveNow = true;
  res.json({ ok: true, panic, located: !!pos });
});

erlc.post('/panic/:id/resolve', need(canPanicSee, 'Solo para los servicios.'), (req, res) => {
  const r = db.prepare('SELECT * FROM panics WHERE id = ?').get(Number(req.params.id));
  if (!r) throw new HttpError(404, 'Aviso no encontrado.');
  if (r.resolved_at) return res.json({ ok: true, panic: serializePanic(r) });
  const label = officerLabel(req.user);
  db.prepare('UPDATE panics SET resolved_at = ?, resolved_by = ?, resolved_label = ? WHERE id = ?').run(Date.now(), req.user.id, label, r.id);
  const panic = serializePanic(db.prepare('SELECT * FROM panics WHERE id = ?').get(r.id));
  log(req.user, 'panico_resuelto', null, `Aviso de ${r.label}`);
  toPanic('panic:resolved', panic);
  res.locals.saveNow = true;
  res.json({ ok: true, panic });
});

erlc.get('/panics', need(canPanicSee, 'Solo para los servicios.'), (_req, res) => res.json({ panics: activePanics() }));

/** Asignar unidades a una llamada al 112 del juego (desde el mapa). Les llega un :pm en el juego
 *  y, si tienen la tablet, un aviso. */
erlc.post('/calls/assign', serviceOnly, async (req, res) => {
  if (!erlcConfigured()) throw new HttpError(400, 'El servidor de ER:LC no está conectado.');
  const number = Number(req.body?.number);
  const units = [...new Set((Array.isArray(req.body?.units) ? req.body.units : []).map((x) => String(x || '').trim()).filter(Boolean))].slice(0, 12);
  let m;
  try { m = await liveMap(); } catch (e) { return fail(res, e); }
  const call = m.calls.find((c) => Number(c.number) === number);
  if (!call) throw new HttpError(404, 'Esa llamada ya no está en el juego.');
  const online = new Map(m.players.map((p) => [p.name.toLowerCase(), p]));
  const picked = units.map((n) => online.get(n.toLowerCase())).filter(Boolean);
  if (units.length && !picked.length) throw bad('Esas unidades ya no están en el servidor.');
  const key = callKey(call);
  const label = officerLabel(req.user);
  const names = picked.map((p) => p.name);
  if (!names.length) db.prepare('DELETE FROM call_assignments WHERE call_key = ?').run(key);
  else {
    db.prepare(`INSERT INTO call_assignments (call_key, call_number, units, assigned_by, assigned_label, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(call_key) DO UPDATE SET units = excluded.units, assigned_by = excluded.assigned_by, assigned_label = excluded.assigned_label, updated_at = excluded.updated_at`)
      .run(key, number, JSON.stringify(names), req.user.id, label, Date.now());
  }
  // A los nuevos: :pm en el juego (uno solo para todos: ER:LC deja un comando cada 5 s) y aviso en la tablet.
  const before = new Set((req.body?.previous || []).map((x) => String(x).toLowerCase()));
  const fresh = picked.filter((p) => !before.has(p.name.toLowerCase()));
  let pm = null;
  if (fresh.length) {
    const where = call.where ? ` · ${call.where}` : '';
    const msg = clean(`[112] Te asignan la llamada ${number}: ${call.description || 'sin descripción'}${where}`, 180);
    try { const r = await runCommand(`:pm ${fresh.map((p) => p.name).join(',')} ${msg}`); pm = r.sent ? true : { manual: r.command }; } catch (e) { if (!(e instanceof ErlcError)) throw e; pm = e.message; }
    const links = linkPlayers(fresh);
    for (const p of fresh) {
      const u = links.get(p.name.toLowerCase());
      if (u) sendTo(u.id, 'erlc:assigned', { number, description: call.description, where: call.where, by: label, x: call.x, z: call.z });
    }
  }
  log(req.user, 'llamada_asignada', null, `Llamada ${number} → ${names.join(', ') || 'nadie'}`);
  res.locals.saveNow = true;
  res.json({ ok: true, assigned: names.length ? { units: names, by: label, at: Date.now() } : null, pm });
});

/** Rastro de un jugador: por dónde ha pasado los últimos 10 minutos (servicios y administración). */
erlc.get('/trail/:name', serviceOnly, (req, res) => res.json({ name: req.params.name, points: trailOf(req.params.name) }));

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

const relayState = async () => ({ ...relayInfo(), ips: await relayIps() });
erlc.get('/connection', mainOwnerOnly, async (req, res) => res.json({ ...(await connectionInfo(true, req.query.probe === '1')), proxy: commandProxyOn(), commands: commandMode(), relay: await relayState() }));

/** Token de Upstash QStash: con él los comandos salen desde IPs fijas (gratis). */
erlc.post('/connection/relay', mainOwnerOnly, async (req, res) => {
  const raw = String(req.body?.token || '').slice(0, 2000);
  const { token: t, url } = parseRelayInput(raw);
  if (!t) throw new HttpError(400, 'Pega el token de QStash (QSTASH_TOKEN).');
  if (/^\*+$/.test(t)) throw new HttpError(400, 'Se ha copiado con asteriscos: usa el botón de copiar del recuadro «.env» (el de los dos cuadrados).');
  if (t.length < 20 || t.length > 400 || /\s/.test(t)) throw new HttpError(400, 'Ese token no parece bueno: cópialo entero, sin espacios.');
  try { await setRelayToken(t, req.user.id, url); } catch (e) { if (!(e instanceof ErlcError)) throw e; throw new HttpError(400, e.message); }
  log(req.user, 'erlc_qstash', null, 'Token de QStash guardado');
  res.locals.saveNow = true;
  res.json({ ok: true, commands: commandMode(), relay: await relayState() });
});
erlc.post('/connection/relay/delete', mainOwnerOnly, async (req, res) => {
  if (relayInfo().source !== 'panel') throw new HttpError(400, 'No hay ningún token de QStash puesto desde la tablet.');
  await setRelayToken(null);
  log(req.user, 'erlc_qstash', null, 'Token de QStash quitado');
  res.locals.saveNow = true;
  res.json({ ok: true, commands: commandMode(), relay: await relayState() });
});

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
    const r = await runCommand(':h La tablet de Castelldefels RP está conectada al servidor.');
    log(req.user, 'erlc_comando', null, 'Aviso de prueba');
    res.json({ ok: true, manual: r.sent ? null : r.command, relay: !!r.relay, relayError: r.relayError || null, commands: commandMode() });
  } catch (e) { fail(res, e); }
});

/* ---------- Administración ---------- */
erlc.get('/health', adminOnly, (_req, res) => res.json(health()));

/** Estadísticas: gente en el servidor los últimos 7 días (se apunta mientras alguien usa la tablet). */
erlc.get('/stats', adminOnly, (_req, res) => res.json({ configured: erlcConfigured(), ...statsSeries() }));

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
    const r = await runCommand(cmd);
    log(req.user, 'erlc_comando', null, `${cmd}${r.sent ? '' : ' (para pegar en el juego)'}`);
    res.locals.saveNow = true;
    res.json({ ok: true, manual: r.sent ? null : r.command });
  } catch (e) { fail(res, e); }
});
