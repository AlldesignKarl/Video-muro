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

/** Canal de las solicitudes de licencia de armas (con botones para que el staff decida). */
const WEAPONS_KEY = 'discord_weapons_webhook';
export function weaponsWebhook() {
  const url = getSetting(WEAPONS_KEY);
  return url ? { url, source: 'panel' } : { url: null, source: null };
}
export const saveWeaponsWebhook = (url, by) => setSetting(WEAPONS_KEY, url, by);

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

const webhookError = (status) => (status === 404 || status === 401 ? 'el webhook ya no existe (¿lo borraron en Discord?)'
  : status === 429 ? 'Discord pide esperar un poco (demasiados mensajes seguidos)'
    : `Discord respondió ${status}`);
const target = (url) => (API_ORIGIN ? url.replace(/^https:\/\/[^/]+/, API_ORIGIN) : url);

/** Envía un mensaje al webhook. Devuelve { ok, id, error }. Nunca lanza.
 *  Con botones (components) se pide with_components: un webhook normal puede llevar botones de enlace. */
export async function sendWebhook(url, payload) {
  try {
    const t = target(url);
    const extra = payload.components ? '&with_components=true' : '';
    const r = await fetch(`${t}${t.includes('?') ? '&' : '?'}wait=true${extra}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // Sin pings: la mención de Discord se ve, pero no molesta a nadie.
      body: JSON.stringify({ allowed_mentions: { parse: [] }, ...payload }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (r.ok) { const m = await r.json().catch(() => null); return { ok: true, id: m?.id || null }; }
    return { ok: false, error: webhookError(r.status) };
  } catch (err) {
    return { ok: false, error: err.name === 'TimeoutError' ? 'Discord no respondió a tiempo' : 'no se pudo conectar con Discord' };
  }
}

/** Cambia un mensaje que publicó el webhook (p. ej. para quitarle los botones). Nunca lanza. */
export async function editWebhookMessage(url, messageId, payload) {
  if (!url || !/^\d{15,22}$/.test(String(messageId || ''))) return { ok: false, error: 'sin mensaje' };
  try {
    const r = await fetch(`${target(url).replace(/\/+$/, '')}/messages/${messageId}?with_components=true`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ allowed_mentions: { parse: [] }, ...payload }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    return r.ok ? { ok: true } : { ok: false, error: webhookError(r.status) };
  } catch { return { ok: false, error: 'no se pudo conectar con Discord' }; }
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

/* ---------- Solicitudes de licencia de armas ---------- */
const STATUS = {
  pendiente: { color: 0xf2b84b, label: '⏳ Pendiente de revisar' },
  aceptada: { color: 0x2fbf71, label: '✅ Aceptada' },
  rechazada: { color: 0xef4444, label: '❌ Rechazada' },
  cancelada: { color: 0x94a3b8, label: '↩️ Retirada por el ciudadano' },
};
const money = (n) => `${new Intl.NumberFormat('es-ES').format(n)} €`;

/** Mensaje de la solicitud: ficha con el motivo y, mientras está pendiente, botones Aceptar / Rechazar
 *  (abren la tablet en la solicitud: allí el staff confirma con su cuenta). */
export async function weaponRequestMessage(r, u, origin, { by } = {}) {
  const st = STATUS[r.status] || STATUS.pendiente;
  const fullName = [u.first_name, u.last_name1, u.last_name2].filter(Boolean).join(' ') || u.username;
  const photo = await robloxHeadshot(u.roblox_id);
  const discordId = u.account_id || u.id;
  const fields = [
    { name: 'Solicitante', value: fullName, inline: true },
    { name: 'DNI', value: u.dni ? `\`${u.dni}\`` : '—', inline: true },
    { name: 'Edad', value: u.birth_date ? `${ageOf(u.birth_date)} años` : '—', inline: true },
    { name: 'Arma', value: `**${r.weapon_name}** · ${r.weapon_type}`, inline: true },
    { name: 'Licencia', value: `Clase ${r.license_class}`, inline: true },
    { name: 'Precio', value: money(r.price), inline: true },
    { name: 'Roblox', value: u.roblox_id ? `[${u.roblox}](https://www.roblox.com/users/${u.roblox_id}/profile)` : (u.roblox || '—'), inline: true },
  ];
  if (isDiscordId(discordId)) fields.push({ name: 'Discord', value: `<@${discordId}>`, inline: true });
  fields.push({ name: '¿Por qué la quiere?', value: String(r.reason).slice(0, 1000) });
  if (r.status !== 'pendiente') {
    const who = by && isDiscordId(by.account_id || by.id) ? `<@${by.account_id || by.id}>` : (r.decided_label || '—');
    fields.push({ name: 'Estado', value: `${st.label}${r.status === 'cancelada' ? '' : ` por ${who}`}`, inline: false });
    if (r.decision_note) fields.push({ name: r.status === 'rechazada' ? 'Motivo del rechazo' : 'Nota del staff', value: r.decision_note.slice(0, 1000) });
  }
  const link = (action) => `${origin}/#/admin/licencias/${r.id}${action ? `/${action}` : ''}`;
  return {
    embeds: [{
      title: `🔫 Solicitud de licencia de armas · nº ${r.id}`,
      description: r.status === 'pendiente'
        ? `**${fullName}** pide la licencia de la **${r.weapon_name}**. Un miembro del staff tiene que aceptarla o rechazarla.`
        : `${st.label}: licencia de la **${r.weapon_name}** para **${fullName}**.`,
      color: st.color,
      fields,
      ...(photo ? { thumbnail: { url: photo } } : {}),
      footer: { text: `${SERVER_NAME} · Tablet · Intervención de Armas` },
      timestamp: new Date(r.decided_at || r.created_at).toISOString(),
    }],
    components: r.status === 'pendiente' ? [{
      type: 1,
      components: [
        { type: 2, style: 5, label: 'Aceptar', emoji: { name: '✅' }, url: link('aceptar') },
        { type: 2, style: 5, label: 'Rechazar', emoji: { name: '❌' }, url: link('rechazar') },
        { type: 2, style: 5, label: 'Ver en la tablet', emoji: { name: '📋' }, url: link('') },
      ],
    }] : [],
  };
}
