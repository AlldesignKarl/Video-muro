// Logos oficiales (Policía Nacional, Guardia Civil, Mossos, Guàrdia Urbana, Bombers, SEM y la grúa)
// sacados de Wikimedia Commons, o de la imagen principal del artículo de Wikipedia si no se encuentra el archivo.
// Se piden una vez y la caché de Vercel los guarda; si Wikimedia no responde se sirve un emblema de reserva.
// Wikimedia solo sirve miniaturas en tamaños estándar (120, 250, 330, 500...).
// Copias de los logos oficiales guardadas en public/img/logos: se sirven primero, sin depender de Wikimedia.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BUNDLED_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'img', 'logos');
const BUNDLED_TYPES = { png: 'image/png', svg: 'image/svg+xml', webp: 'image/webp', jpg: 'image/jpeg' };
function bundled(name) {
  for (const [ext, type] of Object.entries(BUNDLED_TYPES)) {
    const file = path.join(BUNDLED_DIR, `${name}.${ext}`);
    try { return { type, bytes: fs.readFileSync(file), source: `bundled:${name}.${ext}` }; } catch { /* no está */ }
  }
  return null;
}

const UA = 'RPTablet/1.0 (roleplay tablet; logo cache)';
const SIZE = 330;
const TIMEOUT = 7000;

// Por orden (el primero que funcione): archivos de Wikimedia Commons o artículos de Wikipedia (idioma:título).
const SOURCES = {
  cnp: [{ file: 'Logotipo del Cuerpo Nacional de Policía de España.svg' }],
  bombers: [{ file: 'Bombers.svg' }],                // Bombers de la Generalitat de Catalunya
  sem: [{ file: 'Emergències mèdiques.svg' }],      // SEM · Sistema d'Emergències Mèdiques
  mossos: [
    { file: "Mossos d'Esquadra.svg" }, { file: "Logo Mossos d'Esquadra.svg" }, { file: "Logotip dels Mossos d'Esquadra.svg" },
    { article: "ca:Mossos d'Esquadra" }, { article: "es:Mozos de Escuadra" }, { article: "en:Mossos d'Esquadra" },
  ],
  gc: [
    { file: 'Emblem of the Spanish Civil Guard.svg' }, { file: 'Emblema de la Guardia Civil.svg' }, { file: 'Guardia Civil emblem.svg' },
    { article: 'es:Guardia Civil' }, { article: 'en:Civil Guard (Spain)' },
  ],
  gub: [
    { file: 'Escut Guàrdia Urbana de Barcelona.png' },
    { article: 'ca:Guàrdia Urbana de Barcelona' }, { article: 'es:Guardia Urbana de Barcelona' }, { article: 'en:Guàrdia Urbana' },
  ],
  mapfre: [
    { file: 'Mapfre logo.svg' },
    { article: 'es:Mapfre' }, { article: 'en:Mapfre' },
  ],
};

// Emblemas de reserva (por si Wikimedia no responde).
const FALLBACK = {
  cnp: { c: '#1e3a8a', t: 'POLICÍA' },
  bombers: { c: '#b91c1c', t: 'BOMBERS' },
  sem: { c: '#ca8a04', t: 'SEM' },
  mossos: { c: '#1e3a8a', t: 'MOSSOS' },
  gc: { c: '#166534', t: 'GUARDIA CIVIL' },
  gub: { c: '#991b1b', t: 'GUÀRDIA URBANA' },
  mapfre: { c: '#dc2626', t: 'MAPFRE' },
};
const fallbackSvg = ({ c, t }) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M50 4 88 18v30c0 24-17 40-38 48C29 88 12 72 12 48V18z" fill="${c}" stroke="#facc15" stroke-width="4"/><text x="50" y="58" font-family="Arial,sans-serif" font-weight="800" font-size="${t.length > 9 ? 11 : t.length > 5 ? 13 : 20}" fill="#fff" text-anchor="middle">${t.length > 9 ? t.split(' ').map((w, i) => `<tspan x="50" dy="${i ? 14 : -6}">${w}</tspan>`).join('') : t}</text></svg>`;

const json = async (url) => {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT) });
  if (!r.ok) throw new Error(`Wikimedia respondió ${r.status}`);
  return r.json();
};

async function resolve(src) {
  if (src.article) {
    // Imagen principal del artículo (normalmente el escudo o el logotipo de la ficha).
    const [lang, ...rest] = src.article.split(':');
    const u = `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&prop=pageimages&piprop=thumbnail|original&pithumbsize=${SIZE}&titles=${encodeURIComponent(rest.join(':'))}`;
    const page = (await json(u))?.query?.pages?.[0];
    return [page?.thumbnail?.source, page?.original?.source].filter(Boolean);
  }
  const u = `https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&prop=imageinfo&iiprop=url&iiurlwidth=${SIZE}&titles=${encodeURIComponent(`File:${src.file}`)}`;
  const info = (await json(u))?.query?.pages?.[0]?.imageinfo?.[0];
  return [info?.thumburl, info?.url].filter(Boolean);
}

const cache = new Map(); // name -> { type, bytes, source }
const lastTry = new Map(); // name -> { at, attempts } (para no insistir si falla)

async function load(name) {
  if (cache.has(name)) return cache.get(name);
  const local = bundled(name);
  if (local) { cache.set(name, local); return local; }
  const prev = lastTry.get(name);
  if (prev && Date.now() - prev.at < 60e3) return { attempts: prev.attempts };
  const attempts = [];
  for (const src of SOURCES[name]) {
    try {
      const urls = await resolve(src);
      if (!urls.length) { attempts.push({ src, result: 'sin imagen' }); continue; }
      for (const url of urls) {
        if (!/^https:\/\/(upload|thumb)\.wikimedia\.org\//.test(url)) { attempts.push({ url, result: 'url no permitida' }); continue; }
        const img = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(TIMEOUT) });
        const type = (img.headers.get('content-type') || '').toLowerCase();
        if (!img.ok || !type.startsWith('image/')) { attempts.push({ url, result: `HTTP ${img.status} ${type}` }); continue; }
        const out = { type, bytes: Buffer.from(await img.arrayBuffer()), source: url };
        cache.set(name, out);
        return out;
      }
    } catch (err) {
      attempts.push({ src, result: err.message });
    }
  }
  console.error(`Logo ${name}: no se pudo cargar`, JSON.stringify(attempts));
  lastTry.set(name, { at: Date.now(), attempts });
  return { attempts };
}

/** GET /img/logo/:name -> imagen del logo (PNG). Con ?info=1 dice de dónde sale. */
export async function logo(req, res) {
  const name = String(req.params.name || '').replace(/\.(png|svg)$/, '');
  if (name === '_all' && req.query.b64) {
    const all = {};
    for (const k of Object.keys(SOURCES)) { const f = await load(k); all[k] = f?.bytes ? { type: f.type, source: f.source, b64: f.bytes.toString('base64') } : null; }
    return res.set('Cache-Control', 'no-store').json(all);
  }
  if (!SOURCES[name]) return res.status(404).end();
  const found = await load(name);
  if (req.query.info) return res.set('Cache-Control', 'no-store').json({ name, source: found?.source || null, attempts: found?.attempts });
  if (req.query.b64 && found?.bytes) return res.set('Cache-Control', 'no-store').json({ name, type: found.type, source: found.source, b64: found.bytes.toString('base64') });
  if (!found?.bytes) {
    res.set('Cache-Control', 'public, max-age=300, s-maxage=300');
    return res.type('image/svg+xml').send(fallbackSvg(FALLBACK[name]));
  }
  res.set('Cache-Control', 'public, max-age=86400, s-maxage=2592000, stale-while-revalidate=2592000');
  res.type(found.type).send(found.bytes);
}
