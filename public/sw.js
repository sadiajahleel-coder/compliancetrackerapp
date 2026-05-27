// ComplianceHQ — Service Worker v4
// Push notifications + offline fallback — landing page cached for offline

const CACHE = 'chq-v4';
const STATIC = ['/manifest.json'];

// Cache the landing page so it works offline too
const LANDING_CACHE_KEY = '/';

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(STATIC))
      .catch(() => {})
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

  // Always go to network for API calls — never intercept
  if (API_PREFIXES.some(p => url.pathname.startsWith(p))) return;

  // For HTML navigation requests: network-first, cache landing page as fallback
  if (e.request.mode === 'navigate' || url.pathname.endsWith('.html')) {
    e.respondWith(
      fetch(e.request)
        .then(res => {
          // Cache the landing page for offline fallback
          if (res.ok && (url.pathname === '/' || url.pathname === '/index.html')) {
            const clone = res.clone();
            caches.open(CACHE).then(c => c.put(LANDING_CACHE_KEY, clone));
          }
          return res;
        })
        .catch(() =>
          // Offline: serve cached landing page, or a simple message
          caches.match(LANDING_CACHE_KEY).then(cached =>
            cached || new Response(
              `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ComplianceHQ</title><style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:'DM Sans',sans-serif;background:#0e0e0c;color:#fff;min-height:100vh;display:flex;align-items:center;justify-content:center;text-align:center;padding:24px}.card{max-width:380px}.icon{font-size:48px;margin-bottom:16px}.title{font-size:24px;font-weight:800;margin-bottom:8px}.sub{color:rgba(255,255,255,.5);font-size:15px;line-height:1.6;margin-bottom:24px}.btn{display:inline-block;padding:12px 28px;background:#1a472a;color:#fff;border-radius:8px;font-size:15px;font-weight:600;cursor:pointer;text-decoration:none}a{color:#6fcf8f}</style></head><body><div class="card"><div class="icon">📋</div><div class="title">ComplianceHQ</div><p class="sub">You appear to be offline. Please check your connection and try again.</p><a href="/" class="btn" onclick="location.reload()">↺ Try Again</a></div></body></html>`,
              { headers: { 'Content-Type': 'text/html' } }
            )
          )
        )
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
