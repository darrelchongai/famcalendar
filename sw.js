// Receives the morning reminder and shows it, even when the calendar is closed. (No offline caching.)
self.addEventListener('push', (event) => {
  let m = {};
  try { m = event.data.json(); } catch (e) { /* show the default text */ }
  event.waitUntil(self.registration.showNotification(m.title || 'Family calendar', {
    body: m.body || '', icon: '/icons/icon-192.png', badge: '/icons/favicon-32.png',
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(clients.matchAll({ type: 'window' }).then((open) => (open.length ? open[0].focus() : clients.openWindow('/'))));
});
