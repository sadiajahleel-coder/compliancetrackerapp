// ComplianceHQ — Service Worker v1
// Handles Web Push notifications on Android Chrome & iOS Safari 16.4+ (PWA mode)

const CACHE_NAME = 'compliancehq-v1';

// ── Install ──────────────────────────────────────────────
self.addEventListener('install', e => {
  self.skipWaiting();
});

// ── Activate ─────────────────────────────────────────────
self.addEventListener('activate', e => {
  e.waitUntil(clients.claim());
});

// ── Push received ─────────────────────────────────────────
self.addEventListener('push', e => {
  let data = { title: 'ComplianceHQ', body: 'You have a compliance alert.', url: '/' };
  try { if (e.data) data = { ...data, ...e.data.json() }; } catch {}

  const options = {
    body:    data.body,
    icon:    '/icons/icon-192.png',
    badge:   '/icons/badge-72.png',
    tag:     data.tag || 'compliancehq-alert',
    data:    { url: data.url || '/' },
    requireInteraction: data.urgent || false,
    vibrate: [200, 100, 200],
    actions: [
      { action: 'view',    title: '📋 View',   icon: '/icons/icon-192.png' },
      { action: 'dismiss', title: '✕ Dismiss' }
    ]
  };

  e.waitUntil(self.registration.showNotification(data.title, options));
});

// ── Notification click ────────────────────────────────────
self.addEventListener('notificationclick', e => {
  e.notification.close();
  if (e.action === 'dismiss') return;
  const url = e.notification.data?.url || '/';
  e.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
      const existing = cs.find(c => c.url.includes(self.location.origin));
      if (existing) { existing.focus(); existing.navigate(url); }
      else clients.openWindow(url);
    })
  );
});
