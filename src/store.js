// Guarda la base de datos fuera del servidor cuando este no tiene disco persistente (Vercel).
// La tablet trabaja con una copia SQLite local; después de cada cambio la copia entera
// (comprimida) se sube a Postgres o a Vercel Blob. Si otra instancia guardó antes, se
// descarta el cambio, se carga la versión buena y la tablet reintenta la petición.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { settings } from './config.js';
import { replaceDatabase, databaseBytes, totalChanges } from './db.js';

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

async function pull(force) {
  if (!force && version !== DIRTY && Date.now() - checkedAt < settings.syncMs) return;
  const a = await adapter();
  const r = await a.fetch(version === DIRTY ? null : version);
  checkedAt = Date.now();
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
  version = await a.save(zlib.gzipSync(databaseBytes()), version);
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

const BUSY = 'El servidor estaba ocupado guardando otro cambio. Inténtalo otra vez.';
const DOWN = 'No se puede conectar con la base de datos. Inténtalo en unos segundos.';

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
    await pull(writes);
  } catch (err) {
    console.error('Error al leer la base de datos:', err);
    done();
    if (isAuth) return res.redirect('/?error=busy');
    return res.status(503).json({ error: DOWN, retry: true });
  }

  const before = totalChanges();
  const end = res.end;
  res.end = function patchedEnd(...args) {
    res.end = end;
    if (totalChanges() === before) {
      done();
      return end.apply(res, args);
    }
    saving = true;
    save().then(
      () => end.apply(res, args),
      async (err) => {
        const conflict = err instanceof Conflict;
        if (!conflict) console.error('Error al guardar la base de datos:', err);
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
