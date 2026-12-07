import crypto from 'node:crypto';
import { db } from './db.js';

const DNI_LETTERS = 'TRWAGMYFPDXBNJZSQVHLCKE';
const UPPER = 'ABCDEFGHJKLMNPRSTUVWXYZ';

export const randomInt = (min, max) => crypto.randomInt(min, max + 1);
export const randomHex = (bytes = 32) => crypto.randomBytes(bytes).toString('hex');
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function dniLetter(num) {
  return DNI_LETTERS[Number(num) % 23];
}

/** Genera un número de DNI (8 cifras + letra de control) que no exista ya. */
export function generateDni() {
  for (;;) {
    const num = String(randomInt(10000000, 79999999));
    const dni = num + dniLetter(num);
    if (!db.prepare('SELECT 1 FROM users WHERE dni = ?').get(dni)) return dni;
  }
}

export function generateSoporte() {
  const l = () => UPPER[randomInt(0, UPPER.length - 1)];
  return `C${l()}${l()}${String(randomInt(0, 999999)).padStart(6, '0')}`;
}

export function generateCan() {
  return String(randomInt(100000, 999999));
}

export function generateEquipo() {
  const l = () => UPPER[randomInt(0, UPPER.length - 1)];
  return `08${String(randomInt(10, 99))}${String(randomInt(0, 9))}${l()}${randomInt(1, 9)}${l()}${randomInt(1, 9)}`;
}

export function generateIban() {
  const digits = (n) => Array.from({ length: n }, () => randomInt(0, 9)).join('');
  return `ES${digits(2)} 2100 ${digits(4)} ${digits(2)}${digits(2)} ${digits(4)} ${digits(4)}`;
}

export function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** Foto de perfil: el avatar de Roblox si lo tiene vinculado; si no, el de Discord (o uno por defecto). */
export function avatarUrl(user) {
  if (user.roblox_id) return `/avatar/roblox/${user.roblox_id}`;
  if (user.avatar && /^(a_)?[0-9a-f]{32}$/.test(user.avatar) && /^\d+$/.test(user.id)) {
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=256`;
  }
  let idx = 0;
  try { idx = Number((BigInt(user.id) >> 22n) % 6n); } catch { idx = [...String(user.id)].reduce((a, c) => a + c.charCodeAt(0), 0) % 6; }
  return `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
}

/* ---------- Validación ---------- */

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const bad = (msg) => new HttpError(400, msg);

export function str(v, { min = 0, max = 200, field = 'Campo', required = true } = {}) {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if (!s && !required) return '';
  if (s.length < Math.max(min, required ? 1 : 0)) throw bad(`${field}: obligatorio`);
  if (s.length > max) throw bad(`${field}: máximo ${max} caracteres`);
  return s;
}

export function text(v, { max = 1000, field = 'Campo', required = false } = {}) {
  const s = typeof v === 'string' ? v.trim().replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n') : '';
  if (!s && required) throw bad(`${field}: obligatorio`);
  if (s.length > max) throw bad(`${field}: máximo ${max} caracteres`);
  return s;
}

export function int(v, { min, max, field = 'Valor' } = {}) {
  const n = Number(v);
  if (!Number.isInteger(n)) throw bad(`${field}: debe ser un número entero`);
  if (min !== undefined && n < min) throw bad(`${field}: mínimo ${min}`);
  if (max !== undefined && n > max) throw bad(`${field}: máximo ${max}`);
  return n;
}

const NAME_RE = /^[A-Za-zÀ-ÖØ-öø-ÿÑñÇç' -]+$/;
export function personName(v, field) {
  const s = str(v, { max: 24, field });
  if (!NAME_RE.test(s)) throw bad(`${field}: solo letras`);
  return s.split(/([ -])/).map((p) => (p.length > 1 ? p[0].toUpperCase() + p.slice(1).toLowerCase() : p)).join('');
}

export function asyncRoute(fn) {
  return (req, res, next) => {
    try {
      const r = fn(req, res, next);
      if (r && typeof r.catch === 'function') r.catch(next);
    } catch (err) { next(err); }
  };
}
