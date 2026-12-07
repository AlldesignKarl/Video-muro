import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { settings, rules } from './config.js';

fs.mkdirSync(path.dirname(path.resolve(settings.databaseFile)), { recursive: true });

export const db = new DatabaseSync(settings.databaseFile);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  display_name TEXT,
  avatar TEXT,
  created_at INTEGER NOT NULL,
  last_login INTEGER,
  registered INTEGER NOT NULL DEFAULT 0,
  first_name TEXT, last_name1 TEXT, last_name2 TEXT,
  sex TEXT, birth_date TEXT, birth_place TEXT, address TEXT, roblox TEXT,
  dni TEXT UNIQUE, soporte TEXT, can TEXT, equipo TEXT, iban TEXT,
  issued_at INTEGER, expires_at INTEGER,
  faction TEXT NOT NULL DEFAULT 'civil',
  rank INTEGER NOT NULL DEFAULT 0,
  money INTEGER NOT NULL DEFAULT 0,
  last_salary_at INTEGER NOT NULL DEFAULT 0,
  is_admin INTEGER NOT NULL DEFAULT 0,
  banned INTEGER NOT NULL DEFAULT 0,
  wanted_manual INTEGER NOT NULL DEFAULT 0,
  wanted_reason TEXT, wanted_by TEXT, wanted_at INTEGER
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS fines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  officer_id TEXT, officer_label TEXT,
  amount INTEGER NOT NULL,
  reason TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'pendiente',
  created_at INTEGER NOT NULL,
  paid_at INTEGER
);

CREATE TABLE IF NOT EXISTS arrests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  officer_id TEXT, officer_label TEXT,
  months INTEGER NOT NULL,
  reason TEXT NOT NULL,
  description TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS seizures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  officer_id TEXT, officer_label TEXT,
  item TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  reason TEXT NOT NULL,
  description TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS wanted_vehicles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plate TEXT, model TEXT, color TEXT,
  reason TEXT NOT NULL,
  officer_id TEXT, officer_label TEXT,
  status TEXT NOT NULL DEFAULT 'activo',
  created_at INTEGER NOT NULL,
  resolved_at INTEGER, resolved_by TEXT
);

CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  service TEXT NOT NULL,
  location TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendiente',
  assigned_to TEXT, assigned_label TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL,
  type TEXT NOT NULL,
  description TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id TEXT, actor_label TEXT,
  action TEXT NOT NULL,
  target_id TEXT, target_label TEXT,
  details TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fines_user ON fines(user_id, status);
CREATE INDEX IF NOT EXISTS idx_arrests_user ON arrests(user_id);
CREATE INDEX IF NOT EXISTS idx_seizures_user ON seizures(user_id);
CREATE INDEX IF NOT EXISTS idx_tx_user ON transactions(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_alerts_status ON alerts(status, service);
`);

/** Ejecuta fn dentro de una transacción. */
export function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export const q = {
  user: (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id),
  userByDni: (dni) => db.prepare('SELECT * FROM users WHERE dni = ? AND registered = 1').get(dni),
  unpaid: (id) => db.prepare("SELECT COALESCE(SUM(amount), 0) AS t FROM fines WHERE user_id = ? AND status = 'pendiente'").get(id).t,
};

/** ¿Está en busca y captura? (manual o por multas impagadas). */
export function wantedInfo(user) {
  const unpaid = q.unpaid(user.id);
  const byFines = unpaid > rules.wantedFineThreshold;
  return {
    wanted: !!user.wanted_manual || byFines,
    byFines,
    manual: !!user.wanted_manual,
    reason: user.wanted_manual ? user.wanted_reason : null,
    unpaid,
  };
}

export function addTransaction(userId, amount, type, description) {
  db.prepare('INSERT INTO transactions (user_id, amount, type, description, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(userId, amount, type, description || null, Date.now());
}

export function log(actor, action, target, details) {
  db.prepare('INSERT INTO logs (actor_id, actor_label, action, target_id, target_label, details, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(actor?.id || null, actor ? labelOf(actor) : 'Sistema', action, target?.id || null, target ? labelOf(target) : null, details || null, Date.now());
}

export function rpName(u) {
  if (!u) return '';
  if (!u.registered) return u.display_name || u.username;
  return `${u.first_name} ${u.last_name1}${u.last_name2 ? ' ' + u.last_name2 : ''}`;
}

export function labelOf(u) {
  return u.registered ? `${rpName(u)} (@${u.username})` : `@${u.username}`;
}
