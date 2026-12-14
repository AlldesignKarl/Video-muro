// Vigilancia del servidor de ER:LC para el staff:
//  · Horas jugadas: con las entradas y salidas del servidor (join logs) y la lista de jugadores.
//  · Suplantación: alguien en un equipo de servicio del juego (Policía, Guardia Civil, Bomberos y
//    SEM, Grúa) que en la tablet no tiene ese puesto → aviso a los moderadores.
//  · Rastro: dónde ha estado cada jugador los últimos minutos (para el MDT de los servicios).
// No hay tareas programadas: se pone al día cuando alguien mira el servidor o el mapa en la tablet
// (como mucho una vez por minuto), y lo que se guarda son solo los cambios.
import { db, log } from '../db.js';
import { logs } from '../erlc.js';
import { permsOf } from '../perms.js';
import { accountIdOf, charsOf } from '../characters.js';
import { toStaff } from '../events.js';
import { getSetting, setSetting } from '../discord.js';

const SYNC_MS = 60 * 1000;          // cada cuánto se ponen al día las horas
const DUTY_STEP_MAX = 3 * 60 * 1000; // entre dos vistazos no se cuentan más de 3 min de servicio
const NEW_EPISODE_MS = 30 * 60 * 1000; // una suplantación vuelve a avisar si pasa media hora sin verla
const SERVICE_TEAMS = {
  Police: { need: (p) => p.police, job: 'policía' },
  Sheriff: { need: (p) => p.police, job: 'policía (Guardia Civil)' },
  Fire: { need: (p) => p.emergency || p.hospital, job: 'bombero o sanitario' },
  DOT: { need: (p) => p.tow, job: 'grúa' },
};
export const isServiceTeam = (t) => !!SERVICE_TEAMS[t];

let lastSync = 0;
let syncing = null;

/** ¿Tiene esa cuenta (con cualquiera de sus personajes) el puesto que pide el equipo del juego? */
function allowedFor(u, team) {
  const rule = SERVICE_TEAMS[team];
  if (!rule || !u) return false;
  const chars = charsOf(accountIdOf(u));
  return (chars.length ? chars : [u]).some((c) => c.registered && rule.need(permsOf(c)));
}

/** Pone al día horas y suplantaciones. players: los de ER:LC; links: jugador → ficha de la tablet. */
export async function syncWatch(players, links) {
  const now = Date.now();
  if (now - lastSync < SYNC_MS) return;
  const saved = Number(getSetting('watch_sync_at') || 0);
  if (now - saved < SYNC_MS) { lastSync = saved; return; }
  if (syncing) return syncing;
  lastSync = now;
  syncing = (async () => {
    let joins = [];
    try { joins = (await logs('join')).rows; } catch { /* sin registros: solo con la lista */ }
    playtime(players, joins, saved, now);
    impostors(players, links, now);
    stats(players, now);
    await modcalls(now);
    setSetting('watch_sync_at', String(now), null);
  })().finally(() => { syncing = null; });
  return syncing;
}

function playtime(players, joins, prevSync, now) {
  const get = db.prepare('SELECT * FROM playtime WHERE name = ?');
  const upsert = (name, display, robloxId) => {
    let r = get.get(name);
    if (!r) {
      db.prepare('INSERT INTO playtime (name, display, roblox_id) VALUES (?, ?, ?)').run(name, display, robloxId || null);
      r = get.get(name);
    } else if (robloxId && !r.roblox_id) db.prepare('UPDATE playtime SET roblox_id = ? WHERE name = ?').run(robloxId, name);
    return r;
  };
  // 1) Entradas y salidas nuevas, en orden.
  const lastAt = Number(getSetting('watch_join_at') || 0);
  const fresh = joins.filter((j) => j.at && j.at > lastAt && j.player).sort((a, b) => a.at - b.at);
  for (const j of fresh) {
    const name = j.player.toLowerCase();
    const r = upsert(name, j.player);
    if (j.join) {
      if (!r.online_since) db.prepare('UPDATE playtime SET online_since = ?, last_seen = ? WHERE name = ?').run(j.at, j.at, name);
    } else if (!r.online_since) {
      db.prepare('UPDATE playtime SET last_seen = MAX(COALESCE(last_seen, 0), ?) WHERE name = ?').run(j.at, name);
    } else {
      db.prepare('UPDATE playtime SET seconds = seconds + ?, sessions = sessions + 1, online_since = NULL, last_seen = ? WHERE name = ?')
        .run(Math.max(0, Math.round((j.at - r.online_since) / 1000)), j.at, name);
    }
  }
  if (fresh.length) setSetting('watch_join_at', String(fresh[fresh.length - 1].at), null);
  // 2) Los que están ahora: abiertos, vistos y, si van de servicio, minutos de servicio.
  const online = new Set();
  const step = prevSync ? Math.min(now - prevSync, DUTY_STEP_MAX) : 0;
  for (const p of players) {
    const name = p.name.toLowerCase();
    online.add(name);
    const r = upsert(name, p.name, p.robloxId);
    db.prepare(`UPDATE playtime SET display = ?, last_seen = ?, last_team = ?, online_since = COALESCE(online_since, ?),
      duty_seconds = duty_seconds + ? WHERE name = ?`)
      .run(p.name, now, p.team || null, now, isServiceTeam(p.team) ? Math.round(step / 1000) : 0, name);
    void r;
  }
  // 3) Los que tenían la sesión abierta y ya no están (no se vio su salida): se cierra en su último vistazo.
  for (const r of db.prepare('SELECT * FROM playtime WHERE online_since IS NOT NULL').all()) {
    if (online.has(r.name)) continue;
    const end = Math.max(r.online_since, r.last_seen || r.online_since);
    db.prepare('UPDATE playtime SET seconds = seconds + ?, sessions = sessions + 1, online_since = NULL WHERE name = ?')
      .run(Math.round((end - r.online_since) / 1000), r.name);
  }
}

function impostors(players, links, now) {
  for (const p of players) {
    const rule = SERVICE_TEAMS[p.team];
    if (!rule) continue;
    const u = links.get(p.name.toLowerCase()) || null;
    if (u && allowedFor(u, p.team)) continue;
    const reason = u
      ? `En la tablet no es ${rule.job} (su puesto: ${u.faction || 'civil'}).`
      : 'No tiene cuenta en la tablet (o no ha puesto su usuario de Roblox en el DNI).';
    const open = db.prepare('SELECT * FROM impersonations WHERE name = ? AND team = ? ORDER BY id DESC LIMIT 1').get(p.name.toLowerCase(), p.team);
    if (open && now - open.last_at < NEW_EPISODE_MS) {
      db.prepare('UPDATE impersonations SET last_at = ?, reason = ? WHERE id = ?').run(now, reason, open.id);
      continue;
    }
    const r = db.prepare(`INSERT INTO impersonations (name, roblox_id, team, user_id, reason, first_at, last_at, alerted_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(p.name.toLowerCase(), p.robloxId || null, p.team, u?.id || null, reason, now, now, now);
    log(null, 'erlc_suplantacion', u || null, `${p.name} · ${p.teamName || p.team} · ${reason}`);
    toStaff('erlc:impostor', { id: Number(r.lastInsertRowid), name: p.name, team: p.teamName || p.team, reason });
  }
}

/* ---------- Rastro (en memoria: son solo los últimos minutos) ---------- */
const TRAIL_MS = 10 * 60 * 1000;
const TRAIL_STEP = 4000;
const trails = new Map(); // nombre → [{x, z, at}]

export function recordPositions(players, at = Date.now()) {
  for (const p of players) {
    if (!p.hasLocation) continue;
    const k = p.name.toLowerCase();
    const t = trails.get(k) || [];
    const last = t[t.length - 1];
    if (last && at - last.at < TRAIL_STEP) continue;
    if (last && last.x === p.x && last.z === p.z) { last.at = at; continue; }
    t.push({ x: p.x, z: p.z, at });
    while (t.length && at - t[0].at > TRAIL_MS) t.shift();
    trails.set(k, t);
  }
}
export const trailOf = (name) => (trails.get(String(name || '').toLowerCase()) || []).filter((p) => Date.now() - p.at <= TRAIL_MS);

/** Horas de cada jugador (para el staff). */
export function playtimeList() {
  const now = Date.now();
  return db.prepare('SELECT * FROM playtime ORDER BY seconds DESC LIMIT 300').all().map((r) => {
    const live = r.online_since ? Math.max(0, Math.round((now - r.online_since) / 1000)) : 0;
    return { name: r.display, robloxId: r.roblox_id, seconds: r.seconds + live, dutySeconds: r.duty_seconds, sessions: r.sessions + (r.online_since ? 1 : 0),
      online: !!r.online_since && now - (r.last_seen || 0) < 10 * 60 * 1000, lastSeen: r.last_seen, lastTeam: r.last_team };
  }).sort((a, b) => b.seconds - a.seconds);
}
export function playtimeOf(robloxName) {
  if (!robloxName) return null;
  return playtimeList().find((r) => r.name.toLowerCase() === String(robloxName).toLowerCase()) || null;
}

/* ---------- Estadísticas: gente en el servidor ---------- */
const BUCKET_MS = 5 * 60 * 1000;
const KEEP_STATS_MS = 8 * 24 * 3600 * 1000;
/** Apunta cuánta gente (y cuánto staff) hay. Se guarda el máximo de cada tramo de 5 minutos. */
export function stats(players, now = Date.now()) {
  const n = players.length, staff = players.filter((p) => p.permRank > 0).length;
  db.prepare(`INSERT INTO erlc_stats (bucket, players, staff) VALUES (?, ?, ?)
    ON CONFLICT(bucket) DO UPDATE SET players = MAX(players, excluded.players), staff = MAX(staff, excluded.staff)`)
    .run(Math.floor(now / BUCKET_MS), n, staff);
  db.prepare('DELETE FROM erlc_stats WHERE bucket < ?').run(Math.floor((now - KEEP_STATS_MS) / BUCKET_MS));
}
/** Los últimos 7 días en tramos de 30 minutos (el máximo de cada uno). Las horas punta las calcula la tablet en su hora. */
export function statsSeries(now = Date.now()) {
  const from = Math.floor((now - 7 * 24 * 3600 * 1000) / BUCKET_MS);
  const rows = db.prepare('SELECT bucket, players, staff FROM erlc_stats WHERE bucket >= ? ORDER BY bucket').all(from);
  const by = new Map();
  for (const r of rows) {
    const t = Math.floor((r.bucket * BUCKET_MS) / 1800000) * 1800000;
    const c = by.get(t) || { t, players: 0, staff: 0 };
    c.players = Math.max(c.players, r.players); c.staff = Math.max(c.staff, r.staff);
    by.set(t, c);
  }
  return { points: [...by.values()], since: rows.length ? rows[0].bucket * BUCKET_MS : null, bucketMs: 1800000 };
}

/* ---------- Llamadas al staff (:mod en el juego) sin atender → aviso a los moderadores ---------- */
const MODCALL_FRESH_MS = 10 * 60 * 1000;
async function modcalls(now) {
  let rows;
  try { rows = (await logs('modcalls')).rows; } catch { return; }
  const seen = Number(getSetting('modcall_seen_at') || 0);
  const newest = Math.max(seen, ...rows.map((r) => r.at || 0));
  if (newest > seen) setSetting('modcall_seen_at', String(newest), null);
  const fresh = rows.filter((r) => r.at && r.at > seen && !r.moderator && now - r.at < MODCALL_FRESH_MS);
  for (const r of fresh.slice(0, 3)) toStaff('erlc:modcall', { caller: r.caller, at: r.at });
}
