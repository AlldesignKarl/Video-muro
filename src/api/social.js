// Teléfono de la tablet: mensajes privados entre ciudadanos y tablón de anuncios de la ciudad.
import express from 'express';
import { ADS } from '../config.js';
import { db, q, log, rpName, phoneOf } from '../db.js';
import { requireAuth, requireRegistered } from '../auth.js';
import { sendTo } from '../events.js';
import { str, text, int, bad, HttpError, avatarUrl } from '../util.js';

export const social = express.Router();
social.use(requireAuth, requireRegistered);

const person = (u) => ({ id: u.id, name: rpName(u), avatar: avatarUrl(u), phone: phoneOf(u), job: u.faction || 'civil' });

export const unreadMessages = (userId) => db.prepare('SELECT COUNT(*) AS n FROM messages WHERE to_id = ? AND read_at IS NULL').get(userId).n;

/* ---------- Mensajes ---------- */
social.get('/messages', (req, res) => {
  const me = req.user.id;
  // Último mensaje de cada conversación.
  const rows = db.prepare(`SELECT m.* FROM messages m JOIN (
      SELECT CASE WHEN from_id = ? THEN to_id ELSE from_id END AS other, MAX(id) AS last
      FROM messages WHERE from_id = ? OR to_id = ? GROUP BY other) t ON m.id = t.last
    ORDER BY m.id DESC LIMIT 60`).all(me, me, me);
  const unread = db.prepare('SELECT from_id, COUNT(*) AS n FROM messages WHERE to_id = ? AND read_at IS NULL GROUP BY from_id').all(me);
  const un = Object.fromEntries(unread.map((r) => [r.from_id, r.n]));
  const conversations = rows.map((m) => {
    const otherId = m.from_id === me ? m.to_id : m.from_id;
    const u = q.user(otherId);
    if (!u) return null;
    return { person: person(u), last: { body: m.body, at: m.created_at, mine: m.from_id === me, read: !!m.read_at }, unread: un[otherId] || 0 };
  }).filter(Boolean);
  res.json({ me: person(req.user), conversations, unread: unreadMessages(me) });
});

/** Buscar a quién escribir: por nombre, DNI o número de teléfono. */
social.get('/messages/search', (req, res) => {
  const term = String(req.query.q || '').trim();
  if (term.length < 2) return res.json([]);
  const digits = term.replace(/\D/g, '');
  const like = `%${term.replace(/[%_]/g, '')}%`;
  const rows = db.prepare(`SELECT * FROM users WHERE registered = 1 AND banned = 0 AND id != ? AND (
      (first_name || ' ' || COALESCE(last_name1, '') || ' ' || COALESCE(last_name2, '')) LIKE ? OR dni LIKE ? OR roblox LIKE ?)
    ORDER BY first_name LIMIT 300`).all(req.user.id, like, like, like);
  let list = rows;
  if (digits.length >= 3) {
    const all = db.prepare('SELECT * FROM users WHERE registered = 1 AND banned = 0 AND id != ? LIMIT 2000').all(req.user.id);
    const byPhone = all.filter((u) => phoneOf(u).replace(/\D/g, '').includes(digits));
    list = [...new Map([...byPhone, ...rows].map((u) => [u.id, u])).values()];
  }
  res.json(list.slice(0, 12).map(person));
});

social.get('/messages/:id', (req, res) => {
  const other = q.user(String(req.params.id));
  if (!other?.registered) throw new HttpError(404, 'Esa persona no existe.');
  const me = req.user.id;
  const before = req.query.before ? int(req.query.before, { min: 0, field: 'before' }) : Number.MAX_SAFE_INTEGER;
  const rows = db.prepare(`SELECT * FROM messages WHERE ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)) AND id < ?
    ORDER BY id DESC LIMIT 80`).all(me, other.id, other.id, me, before).reverse();
  const marked = db.prepare('UPDATE messages SET read_at = ? WHERE to_id = ? AND from_id = ? AND read_at IS NULL').run(Date.now(), me, other.id);
  if (marked.changes) sendTo(other.id, 'msg:read', { by: me });
  res.json({
    person: person(other),
    me: person(req.user),
    messages: rows.map((m) => ({ id: m.id, body: m.body, at: m.created_at, mine: m.from_id === me, read: !!m.read_at })),
  });
});

// Un poco de freno para que nadie inunde a otro de mensajes.
const lastSent = new Map();
social.post('/messages/:id', (req, res) => {
  const other = q.user(String(req.params.id));
  if (!other?.registered || other.banned) throw new HttpError(404, 'Esa persona no existe.');
  if (other.id === req.user.id) throw bad('No puedes escribirte a ti mismo.');
  const body = text(req.body?.body, { max: 1000, field: 'Mensaje', required: true });
  const now = Date.now();
  const recent = lastSent.get(req.user.id) || [];
  const last10s = recent.filter((t) => now - t < 10000);
  if (last10s.length >= 6) throw new HttpError(429, 'Vas muy rápido. Espera unos segundos.');
  lastSent.set(req.user.id, [...last10s, now]);
  const r = db.prepare('INSERT INTO messages (from_id, to_id, body, created_at) VALUES (?, ?, ?, ?)').run(req.user.id, other.id, body, now);
  // Se guardan los últimos 400 de cada conversación.
  db.prepare(`DELETE FROM messages WHERE ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)) AND id <= ? - 400`)
    .run(req.user.id, other.id, other.id, req.user.id, Number(r.lastInsertRowid));
  sendTo(other.id, 'msg:new', { from: person(req.user), body: body.slice(0, 140), id: Number(r.lastInsertRowid) });
  res.locals.saveNow = true;
  res.json({ id: Number(r.lastInsertRowid), body, at: now, mine: true, read: false });
});

/* ---------- Anuncios ---------- */
function serializeAd(a, me, admin) {
  const u = q.user(a.user_id);
  return {
    id: a.id, category: a.category, title: a.title, body: a.body, price: a.price, likes: a.likes,
    createdAt: a.created_at, expiresAt: a.expires_at,
    author: u ? { id: u.id, name: rpName(u), avatar: avatarUrl(u), phone: a.show_phone ? phoneOf(u) : null } : null,
    mine: a.user_id === me.id, canDelete: a.user_id === me.id || admin,
    liked: !!db.prepare('SELECT 1 FROM ad_likes WHERE ad_id = ? AND user_id = ?').get(a.id, me.id),
  };
}

social.get('/ads', (req, res) => {
  const now = Date.now();
  db.prepare('DELETE FROM ads WHERE expires_at < ?').run(now);
  const cat = ADS.categories[String(req.query.cat || '')] ? String(req.query.cat) : null;
  const term = String(req.query.q || '').trim().replace(/[%_]/g, '');
  const where = ['expires_at >= ?'], args = [now];
  if (cat) { where.push('category = ?'); args.push(cat); }
  if (req.query.mine === '1') { where.push('user_id = ?'); args.push(req.user.id); }
  if (term.length >= 2) { where.push('(title LIKE ? OR body LIKE ?)'); args.push(`%${term}%`, `%${term}%`); }
  const rows = db.prepare(`SELECT * FROM ads WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT 100`).all(...args);
  const counts = Object.fromEntries(db.prepare('SELECT category, COUNT(*) AS n FROM ads WHERE expires_at >= ? GROUP BY category').all(now).map((r) => [r.category, r.n]));
  res.json({ ads: rows.map((a) => serializeAd(a, req.user, req.perms.admin)), counts, mine: db.prepare('SELECT COUNT(*) AS n FROM ads WHERE user_id = ? AND expires_at >= ?').get(req.user.id, now).n });
});

social.post('/ads', (req, res) => {
  const b = req.body || {};
  const now = Date.now();
  const active = db.prepare('SELECT COUNT(*) AS n FROM ads WHERE user_id = ? AND expires_at >= ?').get(req.user.id, now).n;
  if (active >= ADS.maxActive) throw bad(`Ya tienes ${active} anuncios publicados. Borra alguno para poner otro.`);
  const category = String(b.category || '');
  if (!ADS.categories[category]) throw bad('Elige una categoría.');
  const title = str(b.title, { max: 70, field: 'Título' });
  const body = text(b.body, { max: 800, field: 'Descripción', required: true });
  const price = b.price === '' || b.price == null ? null : int(b.price, { min: 0, max: 100000000, field: 'Precio' });
  const showPhone = b.showPhone === true || b.showPhone === 'on' || b.showPhone === '1';
  const r = db.prepare('INSERT INTO ads (user_id, category, title, body, price, show_phone, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(req.user.id, category, title, body, price, showPhone ? 1 : 0, now, now + ADS.days * 864e5);
  log(req.user, 'anuncio', null, `${ADS.categories[category].name} · ${title}`);
  res.locals.saveNow = true;
  res.json(serializeAd(db.prepare('SELECT * FROM ads WHERE id = ?').get(Number(r.lastInsertRowid)), req.user, req.perms.admin));
});

const getAd = (id) => {
  const a = db.prepare('SELECT * FROM ads WHERE id = ?').get(Number(id));
  if (!a) throw new HttpError(404, 'El anuncio ya no existe.');
  return a;
};

social.post('/ads/:id/like', (req, res) => {
  const a = getAd(req.params.id);
  const had = db.prepare('SELECT 1 FROM ad_likes WHERE ad_id = ? AND user_id = ?').get(a.id, req.user.id);
  if (had) db.prepare('DELETE FROM ad_likes WHERE ad_id = ? AND user_id = ?').run(a.id, req.user.id);
  else db.prepare('INSERT INTO ad_likes (ad_id, user_id) VALUES (?, ?)').run(a.id, req.user.id);
  db.prepare('UPDATE ads SET likes = (SELECT COUNT(*) FROM ad_likes WHERE ad_id = ?) WHERE id = ?').run(a.id, a.id);
  res.json(serializeAd(getAd(a.id), req.user, req.perms.admin));
});

social.post('/ads/:id/delete', (req, res) => {
  const a = getAd(req.params.id);
  if (a.user_id !== req.user.id && !req.perms.admin) throw new HttpError(403, 'Solo puedes borrar tus anuncios.');
  db.prepare('DELETE FROM ads WHERE id = ?').run(a.id);
  if (a.user_id !== req.user.id) log(req.user, 'anuncio_borrado', q.user(a.user_id), a.title);
  res.locals.saveNow = true;
  res.json({ ok: true });
});
