// Service worker de la tablet: recibe los avisos al móvil aunque la tablet esté cerrada.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  const urgent = !!d.urgent;
  e.waitUntil(self.registration.showNotification(d.title || 'Castelldefels RP', {
    body: d.body || '',
    icon: '/img/icon-192.png',
    badge: '/img/favicon.png',
    tag: d.tag || undefined,
    renotify: !!d.tag,
    requireInteraction: urgent,
    vibrate: urgent ? [400, 150, 400, 150, 800] : [200],
    data: { url: d.url || '/' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/', self.location.origin).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of wins) {
      if (new URL(c.url).origin !== self.location.origin) continue;
      try { await c.focus(); } catch { /* sin foco */ }
      c.postMessage({ type: 'open', url });
      return;
    }
    await self.clients.openWindow(url);
  })());
});
