// Servidor privado de ER:LC dentro de la tablet: estado en vivo, quién está jugando, registros
// y comandos para la administración, y mensajes privados en el juego para la policía.
import express from 'express';
import { db, q, log, rpName } from '../db.js';
import { requireAuth, requireRegistered } from '../auth.js';
import { avatarUrl, HttpError } from '../util.js';
import { officerLabel, personSummary } from './common.js';
import { erlcConfigured, serverStatus, vehicles, logs, bans, runCommand, clean, health, ErlcError, teamOf, TEAMS } from '../erlc.js';

export const erlc = express.Router();
erlc.use(requireAuth, requireRegistered);

const fail = (res, e) => {
  if (!(e instanceof ErlcError)) throw e;
  // Las consultas responden 200 con ok:false para que la pantalla muestre el aviso; las órdenes, con su error.
  res.status(e.code === 'no_key' || res.req.method === 'GET' ? 200 : e.code === 'invalid' ? 400 : e.code === 'rate' ? 429 : 503).json({ configured: erlcConfigured(), ok: false, code: e.code, error: e.message, retryAt: e.retryAt || null });
};
const need = (test, msg) => (req, _res, next) => (test(req.perms) ? next() : next(new HttpError(403, msg)));
const serviceOnly = need((p) => p.police || p.emergency || p.tow || p.hospital || p.admin, 'Solo para servicios y administración.');
const policeOrAdmin = need((p) => p.police || p.admin, 'Solo para la policía y la administración.');
const adminOnly = need((p) => p.admin, 'Solo para la administración.');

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
