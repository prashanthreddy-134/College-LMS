'use strict';
self.addEventListener('push', event => {
  let data = { title: 'Brindavan College LMS', body: 'You have a new notification. Sign in to view it securely.' };
  try { const parsed = event.data ? event.data.json() : {}; data = { title: String(parsed.title || data.title).slice(0, 80), body: String(parsed.body || data.body).slice(0, 180), url: '/student/' }; } catch {}
  event.waitUntil(self.registration.showNotification(data.title, { body: data.body, tag: 'bce-lms-notification', data: { url: '/student/' }, renotify: false }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) { if (new URL(client.url).origin === self.location.origin) { await client.focus(); return; } }
    await self.clients.openWindow('/student/');
  })());
});
