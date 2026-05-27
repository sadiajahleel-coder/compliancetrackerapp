// ComplianceHQ — Service Worker v5
// Push notifications ONLY — never blocks page navigation

const CACHE = 'chq-v5';

self.addEventListener('install', e => {
  // Skip waiting immediately so new SW activates right away
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(
    // Delete ALL old caches so stale HTML is never served
    caches.keys()
      .then(keys => Promise.all(keys.map(k => caches.delete(k))))
      .then(() => clients.claim())
  );
});

// DO NOT intercept any navigation/HTML requests
// Let the browser handle them natively — no offline HTML interception
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);

  // Only intercept static asset caching (non-navigate, non-HTML)
  if (
    e.request.method !== 'GET' ||
    e.request.mode === 'navigate' ||
    url.pathname.endsWith('.html') ||
    url.pathname === '/'
  ) {
    // Let browser handle it — no SW interception
    return;
  }

  // Never intercept API calls
  const API = ['/auth','/companies','/org','/push','/share','/activity','/opportunities','/alerts','/webhooks','/paystack','/tier-features'];
  if (API.some(p => url.pathname.startsWith(p))) return;

  // Cache-first for icons/manifest only
  if (url.origin === self.location.origin && (url.pathname.startsWith('/icons/') || url.pathname === '/manifest.json')) {
    e.respondWith(
      caches.match(e.request).then(cached =>
        cached || fetch(e.request).then(res => {
          if (res.ok) caches.open(CACHE).then(c => c.put(e.request, res.clone()));
          return res;
        })
      )
    );
  }
});

self.addEventListener('push', e => {
  let data = { title: 'ComplianceHQ', body: 'You have a compliance alert.', url: '/app' };
  try { if (e.data) data = { ...data, ...e.data.json() }; } catch {}
  e.waitUntil(self.registration.showNotification(data.title, {
    body: data.body, icon: '/icons/icon-192.png', badge: '/icons/badge-72.png',
    tag: data.tag || 'chq-alert', data: { url: data.url || '/app' },
    vibrate: [200, 100, 200], requireInteraction: !!data.urgent,
    actions: [{ action: 'view', title: '📋 View' }, { action: 'dismiss', title: '✕ Dismiss' }]
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  if (e.action === 'dismiss') return;
  const url = e.notification.data?.url || '/app';
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    const win = cs.find(c => c.url.includes(self.location.origin));
    if (win) { win.focus(); win.navigate(url); } else clients.openWindow(url);
  }));
});
