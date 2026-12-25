import type { APIRoute } from 'astro';

/**
 * The service worker, for push and nothing else: it caches nothing, since everything here
 * is private and out of date within the hour. Served by the Worker rather than as a file
 * so it can be allowed the scope `/calls`, without the trailing slash.
 */
const SCRIPT = `
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(d.title || 'Paying Calls', {
    body: d.body || '', tag: d.tag, icon: '/calls/icon-192.png', badge: '/calls/badge-96.png', data: { path: d.path || '/calls' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data.path, self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (open) => {
    const here = open.find((c) => new URL(c.url).pathname.startsWith('/calls'));
    if (here) { try { await here.navigate(url); return await here.focus(); } catch {} }
    return self.clients.openWindow(url);
  }));
});
`;
export const GET: APIRoute = () =>
  new Response(SCRIPT, { headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Service-Worker-Allowed': '/calls' } });
