/* Trajet's service worker: only for trip alerts. It doesn't cache pages or touch any request.
   An alert arrives with just a short code ("l", "n1", "o3"); its words were written on this phone when you
   turned alerts on, and are read back here, so the sender never knows them. */
const ALERTS = new URL('alerts.json', self.location).href;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = {}; }
  e.waitUntil((async () => {
    let m = null;
    try { const r = await (await caches.open('trajet-alerts')).match(ALERTS); if (r) m = (await r.json())[d.id] || null; } catch { m = null; }
    await self.registration.showNotification(m?.t || 'Trajet', {
      body: m?.b || 'Check your trip in Trajet.', tag: 'trajet-' + (d.id || 'trip'), renotify: true,
      icon: new URL('icons/icon-192.png', self.location).href, data: { url: new URL('./', self.location).href },
    });
  })());
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (all[0]) return all[0].focus();
    return self.clients.openWindow(e.notification.data?.url || './');
  })());
});
