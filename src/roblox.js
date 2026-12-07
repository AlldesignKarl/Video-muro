// Foto de perfil de Roblox: se busca el usuario por su nombre y se sirve su avatar (cabeza)
// desde la propia tablet, así la caché de Vercel la guarda y no hace falta permitir otros dominios.
const USERS_API = process.env.ROBLOX_USERS_API || 'https://users.roblox.com';     // se cambian solo para pruebas
const THUMBS_API = process.env.ROBLOX_THUMBS_API || 'https://thumbnails.roblox.com';
const DEFAULT_AVATAR = 'https://cdn.discordapp.com/embed/avatars/0.png';

export const ROBLOX_NAME_RE = /^[A-Za-z0-9_]{3,20}$/;

async function getJson(url, init) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`Roblox respondió ${res.status}`);
  return res.json();
}

/**
 * Busca un usuario de Roblox por su nombre exacto.
 * @returns {{id: number, name: string, displayName: string} | null} null si no existe. Lanza un error si Roblox no responde.
 */
export async function findRobloxUser(username) {
  if (!ROBLOX_NAME_RE.test(username)) return null;
  const out = await getJson(`${USERS_API}/v1/usernames/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ usernames: [username], excludeBannedUsers: true }),
  });
  const u = out?.data?.[0];
  return u && Number.isSafeInteger(u.id) ? { id: u.id, name: u.name, displayName: u.displayName } : null;
}

/** URL de la tablet que devuelve el avatar de un usuario de Roblox. */
export const robloxAvatarPath = (id) => `/avatar/roblox/${id}`;

/** GET /avatar/roblox/:id -> imagen PNG del avatar (cabeza) de Roblox. */
export async function robloxAvatar(req, res) {
  const id = String(req.params.id);
  const fallback = () => {
    res.set('Cache-Control', 'public, max-age=60, s-maxage=60');
    res.redirect(302, DEFAULT_AVATAR);
  };
  if (!/^\d{1,15}$/.test(id)) return fallback();
  try {
    const out = await getJson(`${THUMBS_API}/v1/users/avatar-headshot?userIds=${id}&size=420x420&format=Png&isCircular=false`);
    const t = out?.data?.[0];
    if (t?.state !== 'Completed' || !/^https:\/\/[a-z0-9.-]+\.rbxcdn\.com\//.test(t.imageUrl || '')) return fallback();
    const img = await fetch(t.imageUrl, { signal: AbortSignal.timeout(8000) });
    const type = (img.headers.get('content-type') || '').toLowerCase();
    if (!img.ok || !type.startsWith('image/')) return fallback();
    const bytes = Buffer.from(await img.arrayBuffer());
    // El navegador la guarda 1 hora y la caché de Vercel 1 día (si cambia de avatar, se ve al día siguiente).
    res.set('Cache-Control', 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
    res.type(type).send(bytes);
  } catch (err) {
    console.error('No se pudo cargar el avatar de Roblox:', err.message);
    fallback();
  }
}
