import { FACTIONS, factionOf, rankOf, rules } from '../config.js';
import { wantedInfo, rpName } from '../db.js';
import { avatarUrl } from '../util.js';

/** Datos del DNI (lo que se ve en la tarjeta). */
export function dniOf(u) {
  if (!u.registered) return null;
  return {
    dni: u.dni,
    firstName: u.first_name,
    lastName1: u.last_name1,
    lastName2: u.last_name2 || '',
    sex: u.sex,
    birthDate: u.birth_date,
    birthPlace: u.birth_place,
    address: u.address,
    soporte: u.soporte,
    can: u.can,
    equipo: u.equipo,
    issuedAt: u.issued_at,
    expiresAt: u.expires_at,
  };
}

export function jobOf(u) {
  const f = factionOf(u);
  const r = rankOf(u);
  return { faction: FACTIONS[u.faction] ? u.faction : 'civil', factionName: f.name, short: f.short, color: f.color, zone: f.zone, rank: r.index, rankName: r.name, salary: r.salary };
}

/** Ficha resumida de una persona (para listados). */
export function personSummary(u, extra = {}) {
  const w = wantedInfo(u);
  return {
    id: u.id,
    username: u.username,
    displayName: u.display_name,
    avatar: avatarUrl(u),
    registered: !!u.registered,
    name: rpName(u),
    dni: u.dni || null,
    roblox: u.roblox || null,
    birthDate: u.birth_date || null,
    job: jobOf(u),
    wanted: w.wanted,
    wantedByFines: w.byFines,
    wantedManual: w.manual,
    wantedReason: w.reason,
    unpaid: w.unpaid,
    ...extra,
  };
}

export function salaryStatus(u) {
  const cooldown = rules.salaryCooldownHours * 3600e3;
  const next = (u.last_salary_at || 0) + cooldown;
  return { amount: rankOf(u).salary, lastClaim: u.last_salary_at || null, nextClaim: next, available: Date.now() >= next };
}

export function officerLabel(u) {
  const f = factionOf(u);
  const r = rankOf(u);
  const name = u.registered ? `${u.first_name[0]}. ${u.last_name1}` : u.display_name || u.username;
  return f.zone ? `${r.name} ${name} · ${f.short}` : `${name} · Administración`;
}
