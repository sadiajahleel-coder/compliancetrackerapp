// ComplianceHQ — Service Worker v2
// Offline-first app shell + push notifications

const CACHE = 'chq-v2';
const APP_SHELL = ['/', '/manifest.json'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => clients.claim()));
});

const API_PREFIXES = ['/auth','/companies','/org','/push','/share','/activity','/opportunities','/alerts','/webhooks'];

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (API_PREFIXES.some(p => url.pathname.startsWith(p))) return;
  if (url.origin !== self.location.origin) return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match('/')));
    return;
  }
  e.respondWith(
    caches.match(e.request).then(cached => {
      const net = fetch(e.request).then(res => {
        if (res.ok && res.type !== 'opaque') { const c = res.clone(); caches.open(CACHE).then(cache => cache.put(e.request, c)); }
        return res;
      }).catch(() => cached);
      return cached || net;
    })
  );
});

self.addEventListener('push', e => {
  let data = { title: 'ComplianceHQ', body: 'You have a compliance alert.', url: '/' };
  try { if (e.data) data = { ...data, ...e.data.json() }; } catch {}
  e.waitUntil(self.registration.showNotification(data.title, {
    body: data.body, icon: '/icons/icon-192.png', badge: '/icons/badge-72.png',
    tag: data.tag || 'chq-alert', data: { url: data.url || '/' },
    vibrate: [200, 100, 200], requireInteraction: !!data.urgent,
    actions: [{ action: 'view', title: '📋 View' }, { action: 'dismiss', title: '✕ Dismiss' }]
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  if (e.action === 'dismiss') return;
  const url = e.notification.data?.url || '/';
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    const win = cs.find(c => c.url.includes(self.location.origin));
    if (win) { win.focus(); win.navigate(url); } else clients.openWindow(url);
  }));
});
