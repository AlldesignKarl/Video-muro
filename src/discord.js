// Avisos en el Discord del servidor: cuando alguien se saca el DNI en la tablet se publica una
// ficha en un canal de Discord a través de un webhook de ese canal.
// El enlace del webhook lo pone el propietario en el panel (Administración → Discord) o, si se
// prefiere, en la variable de entorno DISCORD_DNI_WEBHOOK (que manda sobre la del panel).
import { db } from './db.js';
import { SERVER_NAME } from './config.js';

const KEY = 'discord_dni_webhook';
const PJ_KEY = 'discord_pj_webhook';
// Solo enlaces de webhook de Discord (discord.com, discordapp.com, ptb. y canary.).
export const WEBHOOK_RE = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks\/(\d{15,22})\/([\w-]{20,100})\/?$/;
const THUMBS_API = process.env.ROBLOX_THUMBS_API || 'https://thumbnails.roblox.com';
const TIMEOUT = 6000;
// Solo para pruebas: manda los mensajes a otro servidor en vez de a discord.com.
const API_ORIGIN = process.env.DISCORD_API_ORIGIN || '';

const envWebhook = () => (process.env.DISCORD_DNI_WEBHOOK || '').trim();

export function getSetting(key) {
  return db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key)?.value ?? null;
}
export function setSetting(key, value, by) {
  if (value == null) db.prepare('DELETE FROM app_settings WHERE key = ?').run(key);
  else db.prepare(`INSERT INTO app_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
    .run(key, value, Date.now(), by || null);
}

/** Webhook en uso y de dónde sale ('env' o 'panel'). */
export function dniWebhook() {
  const env = envWebhook();
  if (env && WEBHOOK_RE.test(env)) return { url: env, source: 'env' };
  const saved = getSetting(KEY);
  return saved ? { url: saved, source: 'panel' } : { url: null, source: null };
}
export const saveDniWebhook = (url, by) => setSetting(KEY, url, by);

/** Canal para los avisos de personajes (PJ). Si no se elige uno aparte, van al mismo canal que los DNI. */
export function pjWebhook() {
  const own = getSetting(PJ_KEY);
  if (own) return { url: own, source: 'panel', own: true };
  return { ...dniWebhook(), own: false };
}
export const savePjWebhook = (url, by) => setSetting(PJ_KEY, url, by);

/** Para enseñarlo en el panel sin mostrar el token secreto del final. */
export function maskWebhook(url) {
  const m = WEBHOOK_RE.exec(url || '');
  return m ? `https://discord.com/api/webhooks/${m[1]}/${'•'.repeat(10)}${m[2].slice(-4)}` : null;
}

/** Foto de Roblox para la ficha: Discord necesita un enlace público, así que se usa el de Roblox. */
async function robloxHeadshot(robloxId) {
  if (!robloxId) return null;
  try {
    const r = await fetch(`${THUMBS_API}/v1/users/avatar-headshot?userIds=${robloxId}&size=150x150&format=Png&isCircular=false`, { signal: AbortSignal.timeout(TIMEOUT) });
    const t = (await r.json())?.data?.[0];
    return t?.state === 'Completed' && /^https:\/\/[a-z0-9.-]+\.rbxcdn\.com\//.test(t.imageUrl || '') ? t.imageUrl : null;
  } catch { return null; }
}

const ddmmyyyy = (iso) => { const [y, m, d] = String(iso).split('-'); return `${d}/${m}/${y}`; };
const ageOf = (iso) => Math.floor((Date.now() - Date.parse(iso)) / (365.25 * 864e5));
const isDiscordId = (id) => /^\d{15,22}$/.test(String(id));

/** Ficha del DNI recién expedido, como «embed» de Discord. */
export async function dniEmbed(u, { completed = false } = {}) {
  const fullName = [u.first_name, u.last_name1, u.last_name2].filter(Boolean).join(' ');
  const photo = await robloxHeadshot(u.roblox_id);
  const fields = [
    { name: 'Nombre', value: fullName, inline: true },
    { name: 'DNI', value: `\`${u.dni}\``, inline: true },
    // DNI automático: sexo y nacimiento son de ejemplo hasta que el jugador complete sus datos.
    { name: 'Sexo', value: u.auto_dni ? 'Por completar' : u.sex === 'F' ? 'Mujer' : 'Hombre', inline: true },
    { name: 'Nacimiento', value: u.auto_dni ? 'Por completar' : `${ddmmyyyy(u.birth_date)} (${ageOf(u.birth_date)} años)`, inline: true },
    { name: 'Lugar de nacimiento', value: u.birth_place || '—', inline: true },
    { name: 'Roblox', value: u.roblox_id ? `[${u.roblox}](https://www.roblox.com/users/${u.roblox_id}/profile)` : (u.roblox || 'Sin poner todavía'), inline: true },
  ];
  const discordId = u.account_id || u.id;
  if (isDiscordId(discordId)) fields.push({ name: 'Discord', value: `<@${discordId}>`, inline: true });
  const slot = u.char_slot || 1;
  if (slot > 1) fields.push({ name: 'Personaje', value: `PJ ${slot} de la cuenta`, inline: true });
  return {
    title: completed ? '🪪 DNI completado' : slot > 1 ? `🪪 Nuevo DNI expedido · PJ ${slot}` : '🪪 Nuevo DNI expedido',
    description: completed ? `**${fullName}** ha completado los datos de su DNI de ${SERVER_NAME}.`
      : u.auto_dni ? `**${fullName}** ha entrado en la tablet de ${SERVER_NAME} y ya tiene su DNI (podrá completar sus datos).`
        : slot > 1 ? `**${fullName}** es un nuevo personaje (PJ ${slot}) y ya tiene su DNI de ${SERVER_NAME}.` : `**${fullName}** ya tiene su DNI de ${SERVER_NAME}.`,
    color: 0x2f6bff,
    fields,
    ...(photo ? { thumbnail: { url: photo } } : {}),
    footer: { text: `${SERVER_NAME} · Tablet` },
    timestamp: new Date(u.issued_at || Date.now()).toISOString(),
  };
}

/** Envía un mensaje al webhook. Devuelve { ok, error }. Nunca lanza. */
export async function sendWebhook(url, payload) {
  try {
    const target = API_ORIGIN ? url.replace(/^https:\/\/[^/]+/, API_ORIGIN) : url;
    const r = await fetch(`${target}${target.includes('?') ? '&' : '?'}wait=true`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // Sin pings: la mención de Discord se ve, pero no molesta a nadie.
      body: JSON.stringify({ allowed_mentions: { parse: [] }, ...payload }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (r.ok) return { ok: true };
    const why = r.status === 404 || r.status === 401 ? 'el webhook ya no existe (¿lo borraron en Discord?)'
      : r.status === 429 ? 'Discord pide esperar un poco (demasiados mensajes seguidos)'
        : `Discord respondió ${r.status}`;
    return { ok: false, error: why };
  } catch (err) {
    return { ok: false, error: err.name === 'TimeoutError' ? 'Discord no respondió a tiempo' : 'no se pudo conectar con Discord' };
  }
}

/** Publica en Discord el DNI de un jugador (si hay webhook). No hace fallar nunca el DNI. */
export async function announceDni(u, opts) {
  const { url } = dniWebhook();
  if (!url) return;
  const out = await sendWebhook(url, { embeds: [await dniEmbed(u, opts)] });
  if (!out.ok) console.error('Aviso de DNI en Discord no enviado:', out.error);
}

const plural = (n) => `${n} ${n === 1 ? 'personaje' : 'personajes'}`;
const who = (u) => (isDiscordId(u.id) ? `<@${u.id}> (@${u.username})` : `@${u.username}`);

/** Ficha del cambio de PJ de una cuenta (lo que decide un moderador). */
export function pjSlotsEmbed(acc, before, slots, by) {
  const more = slots > before;
  const byAcc = by.account_id || by.id;
  return {
    title: more ? '🎟️ Personajes desbloqueados' : '🎟️ Personajes retirados',
    description: more
      ? `${who(acc)} ya puede tener **${plural(slots)}** en la tablet de ${SERVER_NAME}.`
      : `${who(acc)} ahora puede tener **${plural(slots)}** en la tablet.`,
    color: more ? 0x2fbf71 : 0xf2b84b,
    fields: [
      { name: 'Antes', value: plural(before), inline: true },
      { name: 'Ahora', value: plural(slots), inline: true },
      { name: 'Lo ha hecho', value: isDiscordId(byAcc) ? `<@${byAcc}>` : `@${by.username}`, inline: true },
    ],
    footer: { text: `${SERVER_NAME} · Tablet · Moderación` },
    timestamp: new Date().toISOString(),
  };
}

/** Avisa en Discord de que a una cuenta le han dado (o quitado) personajes. No lanza nunca. */
export async function announcePjSlots(acc, before, slots, by) {
  const { url } = pjWebhook();
  if (!url) return;
  const out = await sendWebhook(url, { embeds: [pjSlotsEmbed(acc, before, slots, by)] });
  if (!out.ok) console.error('Aviso de PJ en Discord no enviado:', out.error);
}
