// Mis personajes (PJ): ver los personajes de la cuenta, crear uno nuevo y cambiar entre ellos.
// Cuántos PJ puede tener cada cuenta lo deciden los moderadores (Administración → Jugadores).
import express from 'express';
import { rolesLater } from './roles.js';
import { q, log, rpName } from '../db.js';
import { requireAuth, switchSession } from '../auth.js';
import { bad, HttpError, avatarUrl } from '../util.js';
import { jobOf } from './common.js';
import { accountOf, charsOf, slotsOf, isLocked, createChar, MAX_SLOTS } from '../characters.js';
import { disconnect } from '../events.js';

export const characters = express.Router();
characters.use(requireAuth, (req, res, next) => {
  // Crear o cambiar de personaje se guarda al momento (si no, otra copia del servidor no lo vería).
  if (req.method !== 'GET') res.locals.saveNow = true;
  next();
});

const summary = (c, activeId) => ({
  id: c.id,
  slot: c.char_slot || 1,
  registered: !!c.registered,
  name: c.registered ? rpName(c) : `PJ ${c.char_slot || 1} (sin DNI)`,
  dni: c.registered ? c.dni : null,
  job: jobOf(c),
  money: c.registered ? c.money : 0,
  avatar: avatarUrl(c),
  locked: isLocked(c),
  active: c.id === activeId,
  lastLogin: c.last_login,
  createdAt: c.created_at,
});

characters.get('/', (req, res) => {
  const acc = accountOf(req.user);
  res.json({ slots: slotsOf(acc), max: MAX_SLOTS, active: req.user.id, chars: charsOf(acc.id).map((c) => summary(c, req.user.id)) });
});

/** Crea el siguiente PJ libre y entra con él (lo siguiente es sacarle el DNI). */
characters.post('/', (req, res) => {
  const acc = accountOf(req.user);
  const chars = charsOf(acc.id);
  // Si ya tiene un PJ a medias (sin DNI), se usa ese en vez de crear otro vacío.
  const pending = chars.find((c) => c.account_id && !c.registered && !isLocked(c));
  const c = pending || createChar(acc);
  if (!c) throw bad(slotsOf(acc) <= 1 ? 'Tu cuenta solo tiene 1 personaje. Pide más PJ a la administración.' : `Ya tienes tus ${slotsOf(acc)} personajes creados.`);
  if (!pending) log(req.user, 'pj_creado', c, `PJ ${c.char_slot} de @${acc.username}`);
  switchSession(req, c.id);
  disconnect(req.user.id);
  res.json({ ok: true, id: c.id, slot: c.char_slot });
});

characters.post('/switch', (req, res) => {
  const acc = accountOf(req.user);
  const c = q.user(String(req.body?.id || ''));
  if (!c || (c.id !== acc.id && c.account_id !== acc.id)) throw new HttpError(404, 'Ese personaje no es tuyo.');
  if (c.id === req.user.id) return res.json({ ok: true, id: c.id });
  if (isLocked(c)) throw new HttpError(403, `El PJ ${c.char_slot} está bloqueado: tu cuenta ahora tiene ${slotsOf(acc)} PJ.`);
  if (c.banned) throw new HttpError(403, 'Ese personaje está bloqueado.');
  switchSession(req, c.id);
  disconnect(req.user.id);
  log(c, 'pj_cambio', c, `Cambia de ${rpName(req.user)} a ${rpName(c)}`);
  rolesLater(c);
  res.json({ ok: true, id: c.id });
});
