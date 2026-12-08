// Personajes (PJ): una cuenta de Discord puede tener varios personajes, cada uno con su propio DNI,
// dinero, empleo, multas, vehículos... Cada personaje es una fila de `users`:
//   - el PJ 1 es la propia cuenta (su id es el de Discord) y guarda cuántos PJ puede tener (char_slots)
//     y con cuál jugó por última vez (active_char);
//   - los demás tienen account_id = id de la cuenta y char_slot = 2, 3...
// Los permisos (propietario, moderador, cargo) y los bloqueos son de la cuenta, no del personaje.
// Cambiar de personaje es cambiar a qué fila apunta la sesión.
import { db, q } from './db.js';
import { sendTo } from './events.js';

export const MAX_SLOTS = 5;

export const accountIdOf = (u) => u.account_id || u.id;
export const accountOf = (u) => (u.account_id ? q.user(u.account_id) || u : u);
export const charId = (accountId, slot) => `${accountId}-pj${slot}`;

/** Todos los personajes de una cuenta, por orden (PJ 1 primero). */
export const charsOf = (accountId) =>
  db.prepare('SELECT * FROM users WHERE id = ? OR account_id = ? ORDER BY char_slot, created_at').all(accountId, accountId);

/** Cuántos PJ puede tener la cuenta. */
export const slotsOf = (u) => Math.max(1, Math.min(MAX_SLOTS, accountOf(u).char_slots || 1));

/** Un personaje está bloqueado si su número pasa de los PJ que tiene la cuenta (p. ej. le quitaron PJ). */
export const isLocked = (u) => (u.char_slot || 1) > slotsOf(u);

/** Resumen para la tablet (barra lateral y DNI). */
export function charInfo(u) {
  const acc = accountOf(u);
  const chars = charsOf(acc.id);
  return { slot: u.char_slot || 1, slots: slotsOf(acc), count: chars.length, others: chars.filter((c) => c.id !== u.id && !isLocked(c)).length };
}

/** Personaje con el que entra la cuenta al iniciar sesión: el último que usó (si sigue disponible). */
export function loginCharOf(accountId) {
  const acc = q.user(accountId);
  if (!acc || acc.account_id || !acc.active_char || acc.active_char === acc.id) return accountId;
  const c = q.user(acc.active_char);
  return c && c.account_id === acc.id && !isLocked(c) && !c.banned ? c.id : accountId;
}

/** Ids de todos los personajes de la cuenta de este usuario. */
export const accountCharIds = (u) => charsOf(accountIdOf(u)).map((c) => c.id);

/** Aviso a todos los personajes de la cuenta (cambios de permisos, PJ nuevos...). */
export function sendToAccount(u, type, data) {
  for (const id of accountCharIds(u)) sendTo(id, type, data);
}

/** Crea el siguiente personaje libre de la cuenta (sin DNI todavía). */
export function createChar(account) {
  const chars = charsOf(account.id);
  const used = new Set(chars.map((c) => c.char_slot || 1));
  let slot = 0;
  for (let s = 2; s <= slotsOf(account); s++) if (!used.has(s)) { slot = s; break; }
  if (!slot) return null;
  const id = charId(account.id, slot);
  const now = Date.now();
  db.prepare(`INSERT INTO users (id, username, display_name, avatar, created_at, last_login, guest, account_id, char_slot)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, account.username, account.display_name, account.avatar, now, now, account.guest || 0, account.id, slot);
  return q.user(id);
}
