// ComplianceHQ — Service Worker v3
// Push notifications + offline fallback only — index.html is NEVER cached

const CACHE = 'chq-v3';
const STATIC = ['/manifest.json', '/icons/icon-192.png', '/icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(STATIC.filter(u => { try { fetch(u); return true; } catch { return false; } })))
      .catch(() => {}) // non-fatal if icons don't exist yet
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => clients.claim())
  );
});

const API_PREFIXES = ['/auth','/companies','/org','/push','/share','/activity','/opportunities','/alerts','/webhooks','/paystack','/tier-features'];

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;

  // Always go to network for API calls
  if (API_PREFIXES.some(p => url.pathname.startsWith(p))) return;

  // ALWAYS fetch index.html fresh from network — never serve cached HTML
  // This ensures users always get the latest app code after deployment
  if (e.request.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('.html')) {
    e.respondWith(
      fetch(e.request).catch(() => caches.match('/manifest.json').then(() =>
        new Response('<h1>You are offline</h1><p>Please reconnect to use ComplianceHQ.</p>', { headers: { 'Content-Type': 'text/html' } })
      ))
    );
    return;
  }

  // Cache-first for truly static assets (icons, manifest)
  if (url.origin !== self.location.origin) return;
  e.respondWith(
    caches.match(e.request).then(cached => {
      const net = fetch(e.request).then(res => {
        if (res.ok) caches.open(CACHE).then(c => c.put(e.request, res.clone()));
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
