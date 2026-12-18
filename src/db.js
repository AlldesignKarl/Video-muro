import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { settings, rules } from './config.js';

const file = path.resolve(settings.databaseFile);
const snapshot = settings.storage !== 'file';
fs.mkdirSync(path.dirname(file), { recursive: true });

// La conexión real puede cambiar (al cargar los datos guardados por otra instancia),
// así que el resto del código usa `db`, que siempre apunta a la conexión actual.
let conn = null;
export const db = new Proxy({}, {
  get(_t, prop) {
    const v = conn[prop];
    return typeof v === 'function' ? v.bind(conn) : v;
  },
});

function removeFiles() {
  for (const f of [file, `${file}-journal`, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
}

function open() {
  conn = new DatabaseSync(file);
  conn.exec(`PRAGMA auto_vacuum = FULL; PRAGMA journal_mode = ${snapshot ? 'DELETE' : 'WAL'}; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;`);
  conn.exec(SCHEMA);
  migrate();
}

/** Sustituye la base de datos local por una copia (bytes de un archivo SQLite) o por una vacía (null). */
export function replaceDatabase(bytes) {
  conn?.close();
  removeFiles();
  if (bytes) fs.writeFileSync(file, bytes);
  open();
}

/** Bytes del archivo SQLite actual (para guardarlo fuera). */
export function databaseBytes() {
  return fs.readFileSync(file);
}

/** Número de cambios hechos desde que se abrió la conexión. */
export function totalChanges() {
  return conn.prepare('SELECT total_changes() AS n').get().n;
}

function migrate() {
  const cols = new Set(conn.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
  if (!cols.has('is_owner')) conn.exec('ALTER TABLE users ADD COLUMN is_owner INTEGER NOT NULL DEFAULT 0');
  if (!cols.has('guest')) conn.exec('ALTER TABLE users ADD COLUMN guest INTEGER NOT NULL DEFAULT 0');
  if (!cols.has('roblox_id')) conn.exec('ALTER TABLE users ADD COLUMN roblox_id INTEGER');
  // owner_by: quién le dio el control total (NULL = propietario principal).
  // Carnet por puntos: puntos que le quedan a cada personaje (al llegar a 0, carnet retirado).
  if (!cols.has('license_points')) conn.exec(`ALTER TABLE users ADD COLUMN license_points INTEGER NOT NULL DEFAULT ${rules.licensePoints}`);
  // kind 'carnet': la multa por quedarse sin puntos (al pagarla se devuelven los puntos).
  const fineCols = new Set(conn.prepare('PRAGMA table_info(fines)').all().map((c) => c.name));
  if (!fineCols.has('kind')) conn.exec('ALTER TABLE fines ADD COLUMN kind TEXT');
  // Informes del hospital: motivo, medicación/recuperación y estado al salir.
  const repCols = new Set(conn.prepare('PRAGMA table_info(medical_reports)').all().map((c) => c.name));
  if (!repCols.has('complaint')) conn.exec('ALTER TABLE medical_reports ADD COLUMN complaint TEXT');
  if (!repCols.has('medication')) conn.exec('ALTER TABLE medical_reports ADD COLUMN medication TEXT');
  if (!repCols.has('outcome')) conn.exec('ALTER TABLE medical_reports ADD COLUMN outcome TEXT');
  if (!cols.has('owner_by')) conn.exec('ALTER TABLE users ADD COLUMN owner_by TEXT');
  // Estado de servicio que se pone cada agente: disponible, ocupado o fuera (de servicio).
  if (!cols.has('duty_status')) conn.exec("ALTER TABLE users ADD COLUMN duty_status TEXT NOT NULL DEFAULT 'fuera'");
  if (!cols.has('duty_at')) conn.exec('ALTER TABLE users ADD COLUMN duty_at INTEGER');
  if (!cols.has('staff_role')) conn.exec('ALTER TABLE users ADD COLUMN staff_role TEXT');
  // admin_by: quién le dio acceso al panel (puede quitárselo él o el propietario).
  if (!cols.has('admin_by')) conn.exec('ALTER TABLE users ADD COLUMN admin_by TEXT');
  // Personajes (PJ): account_id = cuenta a la que pertenece (NULL en el PJ 1, que es la cuenta),
  // char_slot = número del PJ, char_slots = cuántos PJ puede tener la cuenta, active_char = el último que usó.
  if (!cols.has('account_id')) conn.exec('ALTER TABLE users ADD COLUMN account_id TEXT');
  if (!cols.has('char_slot')) conn.exec('ALTER TABLE users ADD COLUMN char_slot INTEGER NOT NULL DEFAULT 1');
  if (!cols.has('char_slots')) conn.exec('ALTER TABLE users ADD COLUMN char_slots INTEGER NOT NULL DEFAULT 1');
  if (!cols.has('active_char')) conn.exec('ALTER TABLE users ADD COLUMN active_char TEXT');
  // auto_dni = 1: DNI creado solo al entrar con Discord; el jugador puede completar sus datos una vez.
  // Carnet de conducir: cuándo aprobó el examen. Los personajes de antes del examen lo tienen convalidado.
  if (!cols.has('license_since')) conn.exec('ALTER TABLE users ADD COLUMN license_since INTEGER');
  if (!cols.has('auto_dni')) conn.exec('ALTER TABLE users ADD COLUMN auto_dni INTEGER NOT NULL DEFAULT 0');
  conn.exec('CREATE INDEX IF NOT EXISTS users_account ON users(account_id)');
  // Radio: canal (como los del juego), resultado del envío al juego y datos de las llamadas al 911.
  const radioCols = new Set(conn.prepare('PRAGMA table_info(radio_messages)').all().map((c) => c.name));
  if (!radioCols.has('channel')) conn.exec("ALTER TABLE radio_messages ADD COLUMN channel TEXT NOT NULL DEFAULT 'conjunta'");
  if (!radioCols.has('game')) conn.exec('ALTER TABLE radio_messages ADD COLUMN game TEXT');
  if (!radioCols.has('meta')) conn.exec('ALTER TABLE radio_messages ADD COLUMN meta TEXT');
  conn.exec('CREATE INDEX IF NOT EXISTS radio_channel ON radio_messages(channel, id)');
  // La Guardia Civil ya no existe en el servidor: sus agentes pasan a civiles y se borran sus secciones,
  // canales y mensajes. (No hace nada si ya no queda nada suyo.)
  if (conn.prepare("SELECT 1 FROM users WHERE faction = 'guardia_civil' LIMIT 1").get()) {
    conn.exec("UPDATE users SET faction = 'civil', rank = 0, duty_status = 'fuera' WHERE faction = 'guardia_civil'");
  }
  if (conn.prepare("SELECT 1 FROM section_channels WHERE corps = 'guardia_civil' LIMIT 1").get()) {
    conn.exec("DELETE FROM section_messages WHERE channel_id IN (SELECT id FROM section_channels WHERE corps = 'guardia_civil')");
  }
  for (const t of ['section_members', 'section_requests', 'section_channels', 'section_state', 'corps_posts']) {
    conn.prepare(`DELETE FROM ${t} WHERE corps = 'guardia_civil'`).run();
  }
}

const SCHEMA = `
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
-- Canal de cada cuerpo policial: tablón (kind 'aviso') y planes u operativos (kind 'plan').
CREATE TABLE IF NOT EXISTS corps_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  corps TEXT NOT NULL,
  kind TEXT NOT NULL,
  user_id TEXT,
  author_label TEXT,
  title TEXT,
  body TEXT,
  place TEXT,
  starts_at INTEGER,
  status TEXT NOT NULL DEFAULT 'planificado',
  pinned INTEGER NOT NULL DEFAULT 0,
  going TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_corps_posts ON corps_posts(corps, kind, created_at);
-- Secciones de cada cuerpo (UPR, UIP, GEO...): quién está, solicitudes, canales y mensajes.
CREATE TABLE IF NOT EXISTS section_members (
  corps TEXT NOT NULL,
  section TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'miembro',
  callsign TEXT,
  added_by TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (corps, section, user_id)
);
CREATE TABLE IF NOT EXISTS section_requests (
  corps TEXT NOT NULL,
  section TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  note TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (corps, section, user_id)
);
CREATE TABLE IF NOT EXISTS section_channels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  corps TEXT NOT NULL,
  section TEXT NOT NULL,
  name TEXT NOT NULL,
  topic TEXT,
  readonly INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_section_channels ON section_channels(corps, section, position);
CREATE TABLE IF NOT EXISTS section_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id INTEGER NOT NULL REFERENCES section_channels(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  author_label TEXT,
  body TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_section_messages ON section_messages(channel_id, id);
CREATE TABLE IF NOT EXISTS section_state (
  corps TEXT NOT NULL,
  section TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'disponible',
  note TEXT,
  updated_by TEXT,
  updated_at INTEGER,
  PRIMARY KEY (corps, section)
);
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  prefs TEXT,
  device TEXT,
  created_at INTEGER NOT NULL,
  last_ok INTEGER
);
CREATE INDEX IF NOT EXISTS push_subs_account ON push_subs(account_id);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at INTEGER,
  updated_by TEXT
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  audience TEXT NOT NULL,
  data TEXT,
  created_at INTEGER NOT NULL
);

-- Vehículos matriculados por los ciudadanos. plate_key = matrícula sin espacios ni guiones.
CREATE TABLE IF NOT EXISTS vehicles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plate TEXT NOT NULL,
  plate_key TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL,
  model TEXT NOT NULL,
  color TEXT NOT NULL,
  custom INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

-- Radio conjunta: peticiones de ayuda entre servicios (policía, bomberos, sanitarios, grúa).
CREATE TABLE IF NOT EXISTS joint_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  from_label TEXT NOT NULL,
  from_faction TEXT NOT NULL,
  target TEXT NOT NULL,
  kind TEXT NOT NULL,
  urgent INTEGER NOT NULL DEFAULT 0,
  location TEXT NOT NULL,
  message TEXT,
  status TEXT NOT NULL DEFAULT 'pendiente',
  responders TEXT NOT NULL DEFAULT '[]',
  closed_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Licencias de armas: cada una autoriza un único arma.
CREATE TABLE IF NOT EXISTS weapon_licenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  weapon_id TEXT NOT NULL,
  weapon_name TEXT NOT NULL,
  weapon_type TEXT NOT NULL,
  license_class TEXT NOT NULL,
  number TEXT NOT NULL UNIQUE,
  serial TEXT NOT NULL UNIQUE,
  price INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'activa',
  created_at INTEGER NOT NULL,
  revoked_at INTEGER, revoked_by TEXT, revoked_label TEXT, revoked_reason TEXT
);

-- Solicitudes de licencia de armas: el ciudadano la pide (y se le reserva el importe) y el staff
-- la acepta o la rechaza desde la tablet (o desde los botones del mensaje en Discord).
CREATE TABLE IF NOT EXISTS weapon_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  weapon_id TEXT NOT NULL,
  weapon_name TEXT NOT NULL,
  weapon_type TEXT NOT NULL,
  license_class TEXT NOT NULL,
  price INTEGER NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendiente',
  created_at INTEGER NOT NULL,
  decided_at INTEGER, decided_by TEXT, decided_label TEXT, decision_note TEXT,
  license_id INTEGER, discord_message TEXT
);

-- Horas jugadas en el servidor de ER:LC (por usuario de Roblox), sacadas de las entradas y salidas.
CREATE TABLE IF NOT EXISTS playtime (
  name TEXT PRIMARY KEY,
  display TEXT NOT NULL,
  roblox_id INTEGER,
  seconds INTEGER NOT NULL DEFAULT 0,
  duty_seconds INTEGER NOT NULL DEFAULT 0,
  sessions INTEGER NOT NULL DEFAULT 0,
  online_since INTEGER,
  last_seen INTEGER,
  last_team TEXT
);

-- Gente en el servidor de ER:LC cada 5 minutos (estadísticas para la administración).
CREATE TABLE IF NOT EXISTS erlc_stats (
  bucket INTEGER PRIMARY KEY,
  players INTEGER NOT NULL,
  staff INTEGER NOT NULL DEFAULT 0
);

-- Bot de Discord del creador: claves de la API (solo se guarda su huella) y lo que ha llegado.
CREATE TABLE IF NOT EXISTS bot_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE,
  last4 TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  created_by TEXT,
  last_used_at INTEGER,
  uses INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS bot_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key_name TEXT,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT,
  user_id TEXT,
  data TEXT,
  created_at INTEGER NOT NULL
);

-- Chat de la radio conjunta (policía, bomberos, sanitarios y grúa).
CREATE TABLE IF NOT EXISTS radio_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT,
  author_label TEXT NOT NULL,
  faction TEXT,
  kind TEXT NOT NULL DEFAULT 'text',
  code TEXT,
  body TEXT NOT NULL,
  location TEXT,
  created_at INTEGER NOT NULL
);

-- Alguien en un equipo de servicio del juego (policía, bomberos, grúa) sin ese puesto en la tablet.
CREATE TABLE IF NOT EXISTS impersonations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  roblox_id INTEGER,
  team TEXT NOT NULL,
  user_id TEXT,
  reason TEXT NOT NULL,
  first_at INTEGER NOT NULL,
  last_at INTEGER NOT NULL,
  alerted_at INTEGER NOT NULL,
  handled_at INTEGER, handled_by TEXT, handled_label TEXT
);

-- Botón de pánico de policía y sanitarios.
CREATE TABLE IF NOT EXISTS panics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  label TEXT NOT NULL,
  service TEXT,
  x REAL, z REAL, street TEXT, postal TEXT,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER, resolved_by TEXT, resolved_label TEXT
);

-- Unidades asignadas a las llamadas al 112 del juego (call_key = número + hora de la llamada).
CREATE TABLE IF NOT EXISTS call_assignments (
  call_key TEXT PRIMARY KEY,
  call_number INTEGER NOT NULL,
  units TEXT NOT NULL,
  assigned_by TEXT NOT NULL,
  assigned_label TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Examen teórico del carnet de conducir.
CREATE TABLE IF NOT EXISTS driving_exams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  questions TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  score INTEGER,
  passed INTEGER
);

-- Sanciones del staff (avisos y warns) a una cuenta.
CREATE TABLE IF NOT EXISTS sanctions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  char_id TEXT,
  target_label TEXT,
  type TEXT NOT NULL,
  reason TEXT NOT NULL,
  by_id TEXT NOT NULL,
  by_label TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER, revoked_by TEXT, revoked_label TEXT
);

-- Tickets de soporte: el jugador escribe y el staff contesta.
CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  category TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'abierto',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  closed_at INTEGER, closed_by TEXT
);
CREATE TABLE IF NOT EXISTS ticket_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  label TEXT NOT NULL,
  staff INTEGER NOT NULL DEFAULT 0,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Operaciones gastadas en el almacén externo por mes (modo ahorro con Vercel Blob).
CREATE TABLE IF NOT EXISTS store_usage (
  month TEXT PRIMARY KEY,
  writes INTEGER NOT NULL DEFAULT 0,
  reads INTEGER NOT NULL DEFAULT 0
);

-- Hospital de Viladecans: tarjeta sanitaria (una por personaje), citas médicas e informes (historial).
CREATE TABLE IF NOT EXISTS health_cards (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  number TEXT NOT NULL UNIQUE,
  blood_type TEXT NOT NULL,
  allergies TEXT,
  conditions TEXT,
  medication TEXT,
  contact_name TEXT,
  contact_phone TEXT,
  donor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'activa',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS medical_appointments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  specialty TEXT NOT NULL,
  reason TEXT NOT NULL,
  preferred TEXT,
  status TEXT NOT NULL DEFAULT 'pendiente',
  scheduled_at INTEGER,
  room TEXT,
  staff_id TEXT,
  staff_label TEXT,
  note TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS medical_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  appointment_id INTEGER,
  kind TEXT NOT NULL,
  specialty TEXT,
  diagnosis TEXT NOT NULL,
  treatment TEXT,
  staff_id TEXT,
  staff_label TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Carnet de conducir por puntos: cada quitada (o devolución) de puntos.
-- Denuncias de los ciudadanos (canal de denuncias de la Zona Policial) y sus notas.
CREATE TABLE IF NOT EXISTS complaints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  complainant_name TEXT NOT NULL,
  complainant_dni TEXT,
  phone TEXT,
  category TEXT NOT NULL,
  accused_name TEXT,
  accused_id TEXT,
  accused_info TEXT,
  place TEXT NOT NULL,
  happened_at TEXT,
  description TEXT NOT NULL,
  witnesses TEXT,
  evidence TEXT,
  status TEXT NOT NULL DEFAULT 'pendiente',
  assigned_id TEXT,
  assigned_label TEXT,
  resolution TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_complaints_status ON complaints(status, id);
CREATE INDEX IF NOT EXISTS idx_complaints_user ON complaints(user_id);
CREATE INDEX IF NOT EXISTS idx_complaints_accused ON complaints(accused_id);
CREATE TABLE IF NOT EXISTS complaint_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  complaint_id INTEGER NOT NULL,
  author_id TEXT,
  author_label TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'nota',
  status TEXT,
  body TEXT,
  public INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_complaint_notes ON complaint_notes(complaint_id, id);

-- Mensajes privados entre ciudadanos (cada PJ tiene su propio teléfono).
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  read_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_msg_to ON messages(to_id, read_at);
CREATE INDEX IF NOT EXISTS idx_msg_pair ON messages(from_id, to_id, id);

-- Tablón de anuncios de la ciudad (se vende, se busca, empleo, eventos...).
CREATE TABLE IF NOT EXISTS ads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  price INTEGER,
  show_phone INTEGER NOT NULL DEFAULT 1,
  likes INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ads_exp ON ads(expires_at);
CREATE TABLE IF NOT EXISTS ad_likes (
  ad_id INTEGER NOT NULL REFERENCES ads(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (ad_id, user_id)
);

CREATE TABLE IF NOT EXISTS breath_tests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  officer_id TEXT,
  officer_label TEXT,
  value REAL,
  refused INTEGER NOT NULL DEFAULT 0,
  result TEXT NOT NULL,
  fine_id INTEGER,
  fine INTEGER NOT NULL DEFAULT 0,
  points INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_breath_user ON breath_tests(user_id, id);

CREATE TABLE IF NOT EXISTS license_points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  officer_id TEXT,
  officer_label TEXT,
  points INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_alerts_status ON alerts(status, service);
CREATE INDEX IF NOT EXISTS idx_license_points_user ON license_points(user_id);
CREATE INDEX IF NOT EXISTS idx_appointments_user ON medical_appointments(user_id);
CREATE INDEX IF NOT EXISTS idx_appointments_status ON medical_appointments(status);
CREATE INDEX IF NOT EXISTS idx_reports_user ON medical_reports(user_id);
CREATE INDEX IF NOT EXISTS idx_reports_date ON medical_reports(created_at);
CREATE INDEX IF NOT EXISTS idx_vehicles_user ON vehicles(user_id);
CREATE INDEX IF NOT EXISTS idx_weapons_user ON weapon_licenses(user_id);
CREATE INDEX IF NOT EXISTS idx_weapon_req_user ON weapon_requests(user_id);
CREATE INDEX IF NOT EXISTS idx_weapon_req_status ON weapon_requests(status);
CREATE INDEX IF NOT EXISTS idx_imp_name ON impersonations(name, team);
CREATE INDEX IF NOT EXISTS idx_panics_open ON panics(resolved_at);
CREATE INDEX IF NOT EXISTS idx_exams_user ON driving_exams(user_id);
CREATE INDEX IF NOT EXISTS idx_sanctions_user ON sanctions(user_id);
CREATE INDEX IF NOT EXISTS idx_tickets_user ON tickets(user_id);
CREATE INDEX IF NOT EXISTS idx_ticket_msgs ON ticket_messages(ticket_id);
`;

if (snapshot) removeFiles();
open();

/** Ejecuta fn dentro de una transacción (un savepoint: vale también dentro de otra transacción). */
export function tx(fn) {
  db.exec('SAVEPOINT tx');
  try {
    const out = fn();
    db.exec('RELEASE tx');
    return out;
  } catch (err) {
    db.exec('ROLLBACK TO tx; RELEASE tx');
    throw err;
  }
}

/** Empieza a apuntar los cambios de la base de datos (para mandarlos al almacén). */
export function startSession() {
  return conn.createSession();
}

/** Aplica los cambios que guardó otra copia del servidor. Devuelve false si no encajan. */
export function applyChanges(bytes, options) {
  return conn.applyChangeset(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), options);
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
  db.prepare('DELETE FROM logs WHERE id <= (SELECT MAX(id) FROM logs) - 3000').run();
}

/** Número de teléfono del personaje (siempre el mismo, sacado de su identificador). */
export function phoneOf(u) {
  if (!u?.id) return null;
  let h = 2166136261;
  for (const ch of String(u.id)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  const n = String(h % 100000000).padStart(8, '0');
  return `6${n.slice(0, 2)} ${n.slice(2, 5)} ${n.slice(5)}`;
}

export function rpName(u) {
  if (!u) return '';
  if (!u.registered) return u.display_name || u.username;
  return [u.first_name, u.last_name1, u.last_name2].filter(Boolean).join(' ');
}

export function labelOf(u) {
  return u.registered ? `${rpName(u)} (@${u.username})` : `@${u.username}`;
}
