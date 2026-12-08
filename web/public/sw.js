/* Agency Care service worker — Web Push */
self.addEventListener('install', (e) => { self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(self.clients.claim()); });

/*
 * How long the phone shakes (2026-12-08). `call` is a follow-up that is due: about half a minute, in the
 * rhythm of a telephone. `bell` is a line in a chat. The sound is the phone's own notification sound: a
 * web page that is closed cannot play one.
 */
const RING = [400, 200, 400, 1500];
const PATTERNS = {
  call: [].concat(...Array.from({ length: 12 }, () => RING)),
  bell: [400, 200, 400, 600, 400, 200, 400],
};

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (_) { data = { title: 'Agency Care', body: event.data ? event.data.text() : '' }; }
  const title = data.title || 'Agency Care';
  const options = {
    body: data.body || '',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: data.tag || undefined,
    data: { link: data.link || '/' },
    vibrate: PATTERNS[data.ring] || [200, 100, 200, 100, 200],
    requireInteraction: data.requireInteraction !== false, // stay until user acts
    renotify: true,
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = (event.notification.data && event.notification.data.link) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ('focus' in client) { client.focus(); client.navigate(link); return; }
      }
      if (self.clients.openWindow) return self.clients.openWindow(link);
    }),
  );
});
