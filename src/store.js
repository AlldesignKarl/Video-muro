// Guarda la base de datos fuera del servidor cuando este no tiene disco persistente (Vercel, Render...).
// La tablet trabaja con una copia SQLite local.
//  - Con Turso (recomendado) cada petición que cambia algo manda solo sus cambios (un «changeset» de
//    SQLite) y se apuntan en orden en un registro. Las demás copias del servidor leen ese registro y
//    aplican los cambios que les falten. Si dos copias guardan a la vez, la segunda deshace lo suyo,
//    se pone al día y la tablet reintenta la petición: no se pierde nada.
//  - Con Postgres, Upstash Redis o Vercel Blob se sube la copia entera (comprimida) después de cada
//    cambio. Con Vercel Blob (modo ahorro) los cambios se agrupan y se suben unos segundos después.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { settings } from './config.js';
import { waitUntil } from '@vercel/functions';
import { constants as SQL } from 'node:sqlite';
import { db, replaceDatabase, databaseBytes, totalChanges, startSession, applyChanges } from './db.js';

class Conflict extends Error {}

const BLOB_PATH = 'castelldefels-rp/tablet.db.gz';

async function blobAdapter() {
  const { get, put, BlobPreconditionFailedError } = await import('@vercel/blob');
  const access = process.env.BLOB_ACCESS === 'public' ? 'public' : 'private';
  return {
    async fetch(version) {
      const r = await get(BLOB_PATH, { access, useCache: false, ifNoneMatch: version || undefined });
      if (!r) return { changed: version !== null, version: null, bytes: null };
      if (r.statusCode === 304) return { changed: false };
      return { changed: true, version: r.blob.etag, bytes: Buffer.from(await new Response(r.stream).arrayBuffer()) };
    },
    async save(bytes, version) {
      try {
        const r = await put(BLOB_PATH, bytes, {
          access,
          contentType: 'application/gzip',
          addRandomSuffix: false,
          cacheControlMaxAge: 60,
          ...(version ? { ifMatch: version, allowOverwrite: true } : { allowOverwrite: false }),
        });
        return r.etag;
      } catch (err) {
        if (err instanceof BlobPreconditionFailedError || /already exists/i.test(err.message)) throw new Conflict();
        throw err;
      }
    },
  };
}

async function postgresAdapter() {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: settings.postgresUrl, max: 3, idleTimeoutMillis: 10000 });
  await pool.query(`CREATE TABLE IF NOT EXISTS crp_tablet_store (
    id TEXT PRIMARY KEY, version BIGINT NOT NULL, data BYTEA NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  const adapter = {
    async fetch(version) {
      const { rows } = await pool.query(
        `SELECT version::text AS version, CASE WHEN $1::text IS NULL OR version::text <> $1::text THEN data END AS data
         FROM crp_tablet_store WHERE id = 'main'`, [version]);
      if (!rows.length) return { changed: version !== null, version: null, bytes: null };
      if (rows[0].version === version) return { changed: false };
      return { changed: true, version: rows[0].version, bytes: rows[0].data };
    },
    async save(bytes, version) {
      const r = version === null
        ? await pool.query(`INSERT INTO crp_tablet_store (id, version, data) VALUES ('main', 1, $1) ON CONFLICT (id) DO NOTHING RETURNING version::text AS version`, [bytes])
        : await pool.query(`UPDATE crp_tablet_store SET version = version + 1, data = $1, updated_at = now() WHERE id = 'main' AND version = $2::bigint RETURNING version::text AS version`, [bytes, version]);
      if (!r.rowCount) throw new Conflict();
      return r.rows[0].version;
    },
  };
  // Si antes se usaba Vercel Blob, se copian esos datos la primera vez.
  if (process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID) {
    const current = await adapter.fetch(null);
    if (!current.bytes) {
      try {
        const old = await (await blobAdapter()).fetch(null);
        if (old.bytes) {
          await adapter.save(old.bytes, null);
          console.log('Datos copiados de Vercel Blob a Postgres.');
        }
      } catch (err) {
        if (!(err instanceof Conflict)) console.error('No se pudieron copiar los datos de Vercel Blob:', err.message);
      }
    }
  }
  return adapter;
}

// Upstash Redis por su API REST. La versión y los datos se guardan juntos con un script atómico.
function redisAdapter() {
  const k = (name) => `${settings.redisPrefix}:${name}`;
  const keys = [k('version'), k('db'), k('counter')];
  async function command(args) {
    const res = await fetch(settings.redisUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${settings.redisToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || out.error) throw new Error(`Redis: ${out.error || res.status}`);
    return out.result;
  }
  const FETCH = `local v = redis.call('GET', KEYS[1])
if not v then return {'', ''} end
if v == ARGV[1] then return {v, ''} end
return {v, redis.call('GET', KEYS[2]) or ''}`;
  const SAVE = `local v = redis.call('GET', KEYS[1]) or ''
if v ~= ARGV[1] then return '' end
local n = tostring(redis.call('INCR', KEYS[3]))
redis.call('SET', KEYS[2], ARGV[2])
redis.call('SET', KEYS[1], n)
return n`;
  return {
    async fetch(version) {
      const [v, data] = await command(['EVAL', FETCH, '3', ...keys, version ?? '']);
      if (!v) return { changed: version !== null, version: null, bytes: null };
      if (v === version) return { changed: false };
      return { changed: true, version: v, bytes: data ? Buffer.from(data, 'base64') : null };
    },
    async save(bytes, version) {
      const n = await command(['EVAL', SAVE, '3', ...keys, version ?? '', bytes.toString('base64')]);
      if (!n) throw new Conflict();
      return String(n);
    },
  };
}

// Carpeta compartida entre procesos (solo para probar varias instancias en local).
function dirAdapter() {
  const dir = path.resolve(settings.snapshotDir);
  fs.mkdirSync(dir, { recursive: true });
  const dataFile = path.join(dir, 'tablet.db.gz');
  const versionFile = path.join(dir, 'version');
  const read = () => { try { return fs.readFileSync(versionFile, 'utf8'); } catch { return null; } };
  return {
    async fetch(version) {
      const v = read();
      if (v === null) return { changed: version !== null, version: null, bytes: null };
      if (v === version) return { changed: false };
      return { changed: true, version: v, bytes: fs.readFileSync(dataFile) };
    },
    async save(bytes, version) {
      if (read() !== version) throw new Conflict();
      const next = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      fs.writeFileSync(dataFile, bytes);
      fs.writeFileSync(versionFile, next);
      return next;
    },
  };
}

// ---- Turso: registro de cambios ----
// crp_head guarda el número del último cambio; crp_log, cada cambio; crp_snapshot, una copia entera
// (comprimida) cada cierto número de cambios para que una copia nueva del servidor arranque rápido.
const toBuf = (v) => (v == null ? null : Buffer.from(v instanceof ArrayBuffer ? new Uint8Array(v) : v));

async function tursoAdapter() {
  const url = settings.tursoUrl;
  const { createClient } = url.startsWith('file:') ? await import('@libsql/client') : await import('@libsql/client/web');
  const client = createClient({ url, authToken: settings.tursoToken || undefined });
  // Archivo local (pruebas con varias copias del servidor en el mismo ordenador): esperar si está ocupado.
  if (url.startsWith('file:')) await client.execute('PRAGMA busy_timeout = 5000');
  await client.batch([
    'CREATE TABLE IF NOT EXISTS crp_head (id INTEGER PRIMARY KEY, seq INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS crp_snapshot (id INTEGER PRIMARY KEY, seq INTEGER NOT NULL, data BLOB, updated_at INTEGER)',
    'CREATE TABLE IF NOT EXISTS crp_log (seq INTEGER PRIMARY KEY, data BLOB NOT NULL, created_at INTEGER NOT NULL)',
  ], 'write');
  const head = await client.execute('SELECT seq FROM crp_head WHERE id = 1');
  if (!head.rows.length) {
    // Primera vez: si antes se usaba Vercel Blob, se empieza con esos datos. Si no se pueden leer,
    // no se empieza de cero (se perderían): se reintentará en la siguiente petición.
    let seed = null;
    if (process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID) {
      const old = await (await blobAdapter()).fetch(null);
      seed = old.bytes || null;
    }
    await client.batch([
      { sql: 'INSERT OR IGNORE INTO crp_snapshot (id, seq, data, updated_at) VALUES (1, 0, ?, ?)', args: [seed, Date.now()] },
      'INSERT OR IGNORE INTO crp_head (id, seq) VALUES (1, 0)',
    ], 'write');
    if (seed) console.log('Datos copiados de Vercel Blob a Turso.');
  }
  const rowsOf = (r) => r.rows.map((x) => ({ seq: Number(x.seq), data: toBuf(x.data) }));
  return {
    /** Copia entera + los cambios posteriores. */
    async snapshot() {
      const [snap, log] = await client.batch([
        'SELECT seq, data FROM crp_snapshot WHERE id = 1',
        'SELECT seq, data FROM crp_log WHERE seq > (SELECT seq FROM crp_snapshot WHERE id = 1) ORDER BY seq',
      ], 'read');
      const s0 = snap.rows[0];
      return { seq: Number(s0?.seq ?? 0), data: toBuf(s0?.data), log: rowsOf(log) };
    },
    /** Cambios posteriores a `seq`. */
    async since(seq) {
      return rowsOf(await client.execute({ sql: 'SELECT seq, data FROM crp_log WHERE seq > ? ORDER BY seq LIMIT 500', args: [seq] }));
    },
    /** Apunta un cambio si nadie ha guardado desde `seq`. Devuelve el número nuevo. */
    async append(seq, data) {
      const [, up] = await client.batch([
        { sql: 'INSERT INTO crp_log (seq, data, created_at) SELECT seq + 1, ?, ? FROM crp_head WHERE id = 1 AND seq = ?', args: [data, Date.now(), seq] },
        { sql: 'UPDATE crp_head SET seq = seq + 1 WHERE id = 1 AND seq = ?', args: [seq] },
      ], 'write');
      if (up.rowsAffected !== 1) throw new Conflict();
      return seq + 1;
    },
    /** Guarda una copia entera en el cambio `seq` y borra los cambios viejos que ya incluye. */
    async compact(seq, data) {
      await client.batch([
        { sql: 'UPDATE crp_snapshot SET seq = ?, data = ?, updated_at = ? WHERE id = 1 AND seq < ?', args: [seq, data, Date.now(), seq] },
        // Se deja siempre el último cambio de la copia (y los de los últimos minutos) para que las demás
        // copias del servidor sepan si les falta algo.
        { sql: 'DELETE FROM crp_log WHERE seq < (SELECT seq FROM crp_snapshot WHERE id = 1) AND created_at < ?', args: [Date.now() - 10 * 60 * 1000] },
      ], 'write');
    },
  };
}

let adapterPromise = null;
function adapter() {
  if (!adapterPromise) {
    adapterPromise = (settings.storage === 'turso' ? tursoAdapter()
      : settings.storage === 'postgres' ? postgresAdapter()
      : settings.storage === 'redis' ? Promise.resolve(redisAdapter())
        : settings.storage === 'blob' ? blobAdapter() : Promise.resolve(dirAdapter()));
    adapterPromise.catch(() => { adapterPromise = null; });
  }
  return adapterPromise;
}

const DIRTY = '\u0000sin-guardar';
let version = DIRTY;   // versión guardada que corresponde a la copia local
let checkedAt = 0;
let pending = false;   // modo ahorro: hay cambios locales que aún no se han subido
let unsavedReads = 0;  // modo ahorro: lecturas del almacén aún sin anotar en store_usage

const month = () => new Date().toISOString().slice(0, 7);

/** Operaciones gastadas este mes en el almacén (modo ahorro). */
export function storeUsage() {
  if (!settings.frugal) return null;
  const u = db.prepare('SELECT writes, reads FROM store_usage WHERE month = ?').get(month()) || { writes: 0, reads: 0 };
  return { writes: u.writes, reads: u.reads + unsavedReads, maxWrites: settings.maxWrites, maxReads: settings.maxReads };
}

function syncInterval() {
  if (settings.frugal && storeUsage().reads >= settings.maxReads) return Infinity;
  return settings.syncMs;
}

// Cambios hechos desde el último guardado (o desde que se cargó la copia). Si otra instancia guarda
// a la vez, con esto se juntan sus cambios y los nuestros en vez de perder los nuestros.
let session = null;
function track() {
  try { session?.close(); } catch { /* ya estaba cerrada (se cambió la base de datos) */ }
  session = startSession();
}

/** Qué hacer si un cambio nuestro choca con uno de la otra instancia. */
let applyingTable = '';
function onConflict(type) {
  // La misma fila cambiada por las dos: gana el nuestro (es el más nuevo).
  if (type === SQL.SQLITE_CHANGESET_DATA) return SQL.SQLITE_CHANGESET_REPLACE;
  // La otra la borró, o metió una fila con el mismo número: se deja lo suyo.
  if (type === SQL.SQLITE_CHANGESET_CONFLICT) console.error(`Cambio repetido con el de otra instancia (${applyingTable}): se queda el suyo.`);
  return SQL.SQLITE_CHANGESET_OMIT;
}

/** Otra instancia guardó antes: se cargan sus datos y se vuelven a poner encima nuestros cambios. */
async function rebase() {
  let changes = null;
  try { changes = session?.changeset(); } catch { /* sin cambios apuntados */ }
  pending = false;
  version = DIRTY;
  await pull(true);
  if (changes?.length) {
    applyChanges(changes, { onConflict, filter: (t) => { applyingTable = t; return true; } });
    pending = true;
  }
}

/** Guarda; si otra instancia guardó a la vez, junta los cambios de las dos y vuelve a guardar. */
async function saveMerging() {
  for (let i = 0; ; i++) {
    try {
      await save();
      return;
    } catch (err) {
      if (!(err instanceof Conflict) || i >= 3) throw err;
      console.error('Otra instancia guardó a la vez: se juntan sus cambios con los de esta.');
      await rebase();
    }
  }
}

async function pull(force) {
  // Con cambios propios sin subir, manda la copia local: al guardar se verá si otra instancia guardó antes.
  if (pending) return;
  if (!force && version !== DIRTY && Date.now() - checkedAt < syncInterval()) return;
  const a = await adapter();
  const r = await a.fetch(version === DIRTY ? null : version);
  checkedAt = Date.now();
  if (settings.frugal) unsavedReads++;
  if (version === DIRTY) {
    replaceDatabase(r.bytes ? zlib.gunzipSync(r.bytes) : null);
    version = r.version ?? null;
    track();
    return;
  }
  if (!r.changed) return;
  replaceDatabase(r.bytes ? zlib.gunzipSync(r.bytes) : null);
  version = r.version ?? null;
  track();
}

async function save() {
  const a = await adapter();
  if (settings.frugal) {
    db.prepare(`INSERT INTO store_usage (month, writes, reads) VALUES (?, 1, ?)
      ON CONFLICT(month) DO UPDATE SET writes = writes + 1, reads = reads + excluded.reads`).run(month(), unsavedReads);
    unsavedReads = 0;
  }
  version = await a.save(zlib.gzipSync(databaseBytes()), version);
  pending = false;
  checkedAt = Date.now();
  track();
}

// Las peticiones se atienden de una en una dentro de cada instancia.
let queue = Promise.resolve();
function lock() {
  let release;
  const mine = new Promise((r) => { release = r; });
  const ready = queue.then(() => release);
  queue = queue.then(() => mine);
  return ready;
}

// ---- Modo ahorro: guardado agrupado ----
let flushTimer = null;
let flushPromise = null;
let flushFailures = 0;

function keepAlive(promise) {
  try { waitUntil(promise); } catch { /* fuera de Vercel no hace falta */ }
}

/** Sube los cambios pendientes. Devuelve true si hay que reintentarlo. */
async function flushNow() {
  const release = await lock();
  try {
    if (!pending) return false;
    await saveMerging();
    flushFailures = 0;
    return false;
  } catch (err) {
    if (err instanceof Conflict) {
      console.error('No se ha podido juntar con los cambios de otra instancia: se cargan sus datos.');
      pending = false;
      version = DIRTY;
      try { await pull(true); } catch { /* se recargará en la siguiente petición */ }
      return false;
    }
    console.error('Error al guardar la base de datos (se reintentará):', err);
    return ++flushFailures < 5;
  } finally {
    release();
  }
}

function scheduleFlush() {
  if (!flushTimer) {
    let resolve;
    flushPromise = new Promise((r) => { resolve = r; });
    flushTimer = setTimeout(async () => {
      flushTimer = null; // los cambios que lleguen mientras se sube programan otra subida
      const retry = await flushNow();
      if (retry && !flushTimer) scheduleFlush();
      resolve();
    }, settings.flushMs);
  }
  // Vercel mantiene viva la función hasta que se haya guardado.
  keepAlive(flushPromise);
}

let lastResync = 0;

let lastRecheck = 0;

const BUSY = 'El servidor estaba ocupado guardando otro cambio. Inténtalo otra vez.';
const DOWN = 'No se puede conectar con la base de datos. Inténtalo en unos segundos.';
const LIMIT = 'La tablet ha llegado al límite gratuito de guardado de este mes. Mientras tanto solo se puede consultar. El propietario puede conectar una base de datos gratuita en Vercel para quitar el límite.';

// ---- Turso: ponerse al día y guardar ----
const COMPACT_EVERY = 300; // cambios entre copias enteras
let snapSeq = 0;

async function loadSnapshot(a) {
  const s0 = await a.snapshot();
  replaceDatabase(s0.data ? zlib.gunzipSync(s0.data) : null);
  version = s0.seq;
  snapSeq = s0.seq;
  for (const r of s0.log) {
    if (r.seq !== version + 1 || !applyChanges(r.data)) {
      version = DIRTY;
      throw new Error(`El registro de cambios no encaja (cambio ${r.seq}).`);
    }
    version = r.seq;
  }
  checkedAt = Date.now();
}

async function pullLog(force) {
  if (!force && version !== DIRTY && Date.now() - checkedAt < settings.syncMs) return;
  const a = await adapter();
  if (version === DIRTY) return loadSnapshot(a);
  for (;;) {
    const rows = await a.since(version);
    checkedAt = Date.now();
    if (!rows.length) return;
    for (const r of rows) {
      // Si faltan cambios (ya se borraron porque están en la copia entera) o no encajan, se carga la copia.
      if (r.seq !== version + 1 || !applyChanges(r.data)) {
        version = DIRTY;
        return loadSnapshot(a);
      }
      version = r.seq;
    }
    if (rows.length < 500) return;
  }
}

async function maybeCompact() {
  if (version === DIRTY || version - snapSeq < COMPACT_EVERY) return;
  const seq = version;
  const bytes = zlib.gzipSync(databaseBytes());
  snapSeq = seq;
  try {
    await (await adapter()).compact(seq, bytes);
  } catch (err) {
    console.error('No se pudo guardar la copia entera (se reintentará más adelante):', err.message);
    snapSeq = 0;
  }
}

async function logPersistence(req, res, next) {
  const release = await lock();
  let finished = false;
  let session = null;
  let open = false; // hay un savepoint abierto con los cambios de esta petición
  const closeSession = () => { try { session?.close(); } catch { /* ya cerrada */ } session = null; };
  const discard = () => {
    // Deshace en la copia local lo que no se ha podido guardar.
    if (open) { try { db.exec('ROLLBACK TO req; RELEASE req'); } catch { version = DIRTY; } open = false; }
    closeSession();
  };
  const begin = () => { session = startSession(); db.exec('SAVEPOINT req'); open = true; };
  const done = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    if (open) {
      // La petición no terminó a tiempo: se deshace lo suyo y la siguiente carga los datos de nuevo
      // (por si aún hace algún cambio después).
      discard();
      version = DIRTY;
    }
    release();
  };
  const timer = setTimeout(done, 25000);

  const isAuth = req.originalUrl.startsWith('/auth/');
  const writes = isAuth || !['GET', 'HEAD'].includes(req.method);
  try {
    await pullLog(writes);
    begin();
  } catch (err) {
    console.error('Error al leer la base de datos:', err);
    done();
    if (isAuth) return res.redirect('/?error=busy');
    return res.status(503).json({ error: DOWN, retry: true });
  }

  // Para needPerm: antes de negar un acceso se mira si hay cambios nuevos (por si le acaban de dar el puesto).
  res.locals.recheck = async () => {
    if (!open || session.changeset().length) return false;
    discard();
    await pullLog(true);
    begin();
    return true;
  };

  const end = res.end;
  res.end = function patchedEnd(...args) {
    res.end = end;
    if (finished || !open) return end.apply(res, args);
    let changes;
    try { changes = session.changeset(); } catch { changes = new Uint8Array(0); }
    if (!changes.length) {
      db.exec('RELEASE req'); open = false; closeSession();
      done();
      return end.apply(res, args);
    }
    adapter()
      .then((a) => a.append(version, Buffer.from(changes)))
      .then(async (seq) => {
        db.exec('RELEASE req'); open = false; closeSession();
        version = seq;
        end.apply(res, args);
        const compacting = maybeCompact();
        keepAlive(compacting);
        await compacting;
      }, async (err) => {
        const conflict = err instanceof Conflict;
        if (!conflict) console.error('Error al guardar la base de datos:', err);
        discard();
        // Si falló la conexión no se sabe si llegó a guardarse: se vuelve a cargar todo.
        if (!conflict) version = DIRTY;
        try { await pullLog(true); } catch { version = DIRTY; }
        // Una consulta que solo limpiaba datos viejos responde igual (ya se limpiará en otra).
        if (!writes && conflict) return end.apply(res, args);
        for (const h of ['Set-Cookie', 'Location', 'Content-Length', 'Content-Type', 'ETag']) res.removeHeader(h);
        if (isAuth) {
          res.statusCode = 302;
          res.setHeader('Location', '/?error=busy');
          return end.call(res);
        }
        const body = JSON.stringify({ error: conflict ? BUSY : DOWN, retry: true });
        res.statusCode = conflict ? 409 : 503;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Length', Buffer.byteLength(body));
        return end.call(res, body);
      })
      .finally(done);
    return res;
  };
  next();
}

/**
 * Lectura rápida fuera del middleware (para la espera de avisos): se pone al día con lo que hayan
 * guardado las demás copias del servidor y ejecuta fn sin cambiar nada.
 */
export async function readOnly(fn) {
  if (settings.storage === 'file') return fn();
  const release = await lock();
  try {
    if (settings.storage === 'turso') await pullLog(false);
    else await pull(false);
    return fn();
  } finally {
    release();
  }
}

/** Middleware para /api y /auth. */
export async function persistence(req, res, next) {
  if (settings.storage === 'file') return next();
  if (settings.storage === 'turso') return logPersistence(req, res, next);
  const release = await lock();
  let saving = false;
  let released = false;
  const done = () => {
    if (released) return;
    released = true;
    clearTimeout(timer);
    release();
  };
  const timer = setTimeout(done, 25000);
  res.on('close', () => { if (!saving) done(); });

  const isAuth = req.originalUrl.startsWith('/auth/');
  const writes = isAuth || !['GET', 'HEAD'].includes(req.method);
  try {
    // En modo ahorro no se lee antes de escribir: si otra instancia guardó antes, el guardado lo detecta.
    await pull(writes && !settings.frugal);
  } catch (err) {
    console.error('Error al leer la base de datos:', err);
    done();
    if (isAuth) return res.redirect('/?error=busy');
    return res.status(503).json({ error: DOWN, retry: true });
  }

  if (settings.frugal && writes && storeUsage().writes >= settings.maxWrites) {
    done();
    if (isAuth) return res.redirect('/?error=limit');
    return res.status(503).json({ error: LIMIT });
  }

  let before = totalChanges();
  // Para needPerm: antes de negar un acceso, se recargan los datos por si a esa persona le acaban
  // de dar el puesto (o el permiso) en otra instancia. Como mucho una vez cada 10 s por instancia.
  res.locals.recheck = async () => {
    if (Date.now() - lastRecheck < 10000) return false;
    lastRecheck = Date.now();
    if (pending) {
      // Hay cambios propios sin subir: se suben ya. Si otra instancia guardó antes, se cargan sus
      // datos (lo mismo que pasaría al subirlos unos segundos después).
      try {
        await saveMerging();
      } catch (err) {
        if (!(err instanceof Conflict)) throw err;
        console.error('Otra instancia guardó antes: se cargan sus datos.');
        pending = false;
        version = DIRTY;
      }
    }
    await pull(true);
    before = totalChanges();
    return true;
  };
  if (settings.frugal) {
    // Para loadUser: si no encuentra la sesión, puede que la haya creado otra instancia hace poco.
    res.locals.resync = async () => {
      if (Date.now() - lastResync < 10000) return;
      lastResync = Date.now();
      // Con cambios propios sin subir también se recarga: se traen los datos nuevos y se vuelven a
      // poner encima los cambios de esta instancia (antes no se recargaba y pedía iniciar sesión otra vez).
      if (pending) await rebase();
      else await pull(true);
      before = totalChanges();
    };
  }
  const end = res.end;
  res.end = function patchedEnd(...args) {
    res.end = end;
    if (totalChanges() === before) {
      done();
      return end.apply(res, args);
    }
    // Modo ahorro: se responde ya y el cambio se sube junto con los siguientes. Los inicios de
    // sesión se guardan al momento para que la sesión valga aunque la atienda otra instancia.
    if (settings.frugal && !isAuth && !res.locals.saveNow) {
      pending = true;
      scheduleFlush();
      done();
      return end.apply(res, args);
    }
    if (settings.frugal) pending = true;
    saving = true;
    saveMerging().then(
      () => end.apply(res, args),
      async (err) => {
        const conflict = err instanceof Conflict;
        if (!conflict) console.error('Error al guardar la base de datos:', err);
        pending = false;
        version = DIRTY;
        try { await pull(true); } catch { /* se recargará en la siguiente petición */ }
        for (const h of ['Set-Cookie', 'Location', 'Content-Length', 'Content-Type', 'ETag']) res.removeHeader(h);
        if (isAuth) {
          res.statusCode = 302;
          res.setHeader('Location', '/?error=busy');
          return end.call(res);
        }
        const body = JSON.stringify({ error: conflict ? BUSY : DOWN, retry: true });
        res.statusCode = conflict ? 409 : 503;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Length', Buffer.byteLength(body));
        return end.call(res, body);
      },
    ).finally(done);
    return res;
  };
  next();
}
