// Logos oficiales (Policía Nacional, Bombers de la Generalitat y SEM) sacados de Wikimedia Commons.
// Se piden una vez y la caché de Vercel los guarda; si Wikimedia no responde se sirve un emblema de reserva.
const UA = 'RPTablet/1.0 (logo fetcher)';
const TIMEOUT = 7000;

// Por orden: el primero que funcione. file = archivo de Commons; page = artículo de Wikipedia (imagen del artículo).
const SOURCES = {
  cnp: [
    { file: 'Logotipo del Cuerpo Nacional de Policía de España.svg' },
    { wiki: 'es', page: 'Policía Nacional (España)' },
  ],
  bombers: [
    { wiki: 'ca', page: 'Cos de Bombers de la Generalitat de Catalunya' },
    { wiki: 'es', page: 'Cuerpo de Bomberos de la Generalidad de Cataluña' },
    { wiki: 'en', page: 'Corps of Firefighters of Catalonia' },
  ],
  sem: [
    { wiki: 'ca', page: "Sistema d'Emergències Mèdiques" },
    { wiki: 'es', page: 'Sistema de Emergencias Médicas (Cataluña)' },
  ],
};

// Emblemas de reserva (por si Wikimedia no responde).
const FALLBACK = {
  cnp: { c: '#1e3a8a', t: 'POLICÍA' },
  bombers: { c: '#b91c1c', t: 'BOMBERS' },
  sem: { c: '#ca8a04', t: 'SEM' },
};
const fallbackSvg = ({ c, t }) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M50 4 88 18v30c0 24-17 40-38 48C29 88 12 72 12 48V18z" fill="${c}" stroke="#facc15" stroke-width="4"/><text x="50" y="58" font-family="Arial,sans-serif" font-weight="800" font-size="${t.length > 5 ? 13 : 20}" fill="#fff" text-anchor="middle">${t}</text></svg>`;

const json = async (url) => {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT) });
  if (!r.ok) throw new Error(`Wikimedia respondió ${r.status}`);
  return r.json();
};

async function resolve(src) {
  if (src.file) {
    const u = `https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&prop=imageinfo&iiprop=url&iiurlwidth=256&titles=${encodeURIComponent(`File:${src.file}`)}`;
    const page = (await json(u))?.query?.pages?.[0];
    return page?.imageinfo?.[0]?.thumburl || null;
  }
  const u = `https://${src.wiki}.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&prop=pageimages&piprop=thumbnail&pithumbsize=256&titles=${encodeURIComponent(src.page)}`;
  return (await json(u))?.query?.pages?.[0]?.thumbnail?.source || null;
}

const cache = new Map(); // name -> { type, bytes, source }

async function load(name) {
  if (cache.has(name)) return cache.get(name);
  for (const src of SOURCES[name]) {
    try {
      const url = await resolve(src);
      if (!url || !/^https:\/\/upload\.wikimedia\.org\//.test(url)) continue;
      const img = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(TIMEOUT) });
      const type = (img.headers.get('content-type') || '').toLowerCase();
      if (!img.ok || !type.startsWith('image/')) continue;
      const out = { type, bytes: Buffer.from(await img.arrayBuffer()), source: url };
      cache.set(name, out);
      return out;
    } catch (err) {
      console.error(`Logo ${name}:`, err.message);
    }
  }
  return null;
}

/** GET /img/logo/:name -> imagen del logo (PNG). Con ?info=1 dice de dónde sale. */
export async function logo(req, res) {
  const name = String(req.params.name || '').replace(/\.(png|svg)$/, '');
  if (!SOURCES[name]) return res.status(404).end();
  const found = await load(name);
  if (req.query.info) return res.set('Cache-Control', 'no-store').json({ name, source: found?.source || null });
  if (!found) {
    res.set('Cache-Control', 'public, max-age=300, s-maxage=300');
    return res.type('image/svg+xml').send(fallbackSvg(FALLBACK[name]));
  }
  res.set('Cache-Control', 'public, max-age=86400, s-maxage=2592000, stale-while-revalidate=2592000');
  res.type(found.type).send(found.bytes);
}
