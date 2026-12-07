// Notificaciones en tiempo real (Server-Sent Events).
import { q } from './db.js';
import { permsOf } from './perms.js';

const clients = new Map(); // userId -> Set<res>

export function onlineIds() {
  return new Set(clients.keys());
}

export function subscribe(req, res) {
  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write('retry: 4000\n\n');

  const id = req.user.id;
  if (!clients.has(id)) clients.set(id, new Set());
  clients.get(id).add(res);

  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => {
    clearInterval(ping);
    const set = clients.get(id);
    if (set) {
      set.delete(res);
      if (!set.size) clients.delete(id);
    }
  });
}

function write(res, type, data) {
  res.write(`event: ${type}\ndata: ${JSON.stringify(data ?? {})}\n\n`);
}

/** Envía a un usuario concreto. */
export function sendTo(userId, type, data) {
  const set = clients.get(userId);
  if (!set) return;
  for (const res of set) write(res, type, data);
}

/** Envía a todos los conectados que cumplan filter(user, perms). */
export function broadcast(type, data, filter = () => true) {
  for (const [userId, set] of clients) {
    const user = q.user(userId);
    if (!user || user.banned) continue;
    if (!filter(user, permsOf(user))) continue;
    for (const res of set) write(res, type, data);
  }
}

export const toPolice = (type, data) => broadcast(type, data, (_u, p) => p.police);
export const toService = (service, type, data) => broadcast(type, data, (_u, p) => p.services.includes(service));

/** Cierra las conexiones en tiempo real de un usuario (al expulsarlo). */
export function disconnect(userId) {
  const set = clients.get(userId);
  if (!set) return;
  for (const res of set) {
    write(res, 'kicked', {});
    res.end();
  }
  clients.delete(userId);
}
