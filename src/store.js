// Guarda la base de datos fuera del servidor cuando este no tiene disco persistente (Vercel).
// La tablet trabaja con una copia SQLite local; después de cada cambio la copia entera
// (comprimida) se sube a Postgres, Upstash Redis o Vercel Blob. Si otra instancia guardó antes,
// se descarta el cambio, se carga la versión buena y la tablet reintenta la petición.
// Con Vercel Blob (modo ahorro) los cambios se agrupan y se suben unos segundos después.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { settings } from './config.js';
import { waitUntil } from '@vercel/functions';
import { db, replaceDatabase, databaseBytes, totalChanges } from './db.js';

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

let adapterPromise = null;
function adapter() {
  if (!adapterPromise) {
    adapterPromise = (settings.storage === 'postgres' ? postgresAdapter()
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
    return;
  }
  if (!r.changed) return;
  replaceDatabase(r.bytes ? zlib.gunzipSync(r.bytes) : null);
  version = r.version ?? null;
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
    await save();
    flushFailures = 0;
    return false;
  } catch (err) {
    if (err instanceof Conflict) {
      console.error('Otra instancia guardó a la vez: se cargan sus datos y se descartan los cambios sin subir de esta.');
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

/** Middleware para /api y /auth. */
export async function persistence(req, res, next) {
  if (settings.storage === 'file') return next();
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
        await save();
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
      if (pending || Date.now() - lastResync < 30000) return;
      lastResync = Date.now();
      await pull(true);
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
    save().then(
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
