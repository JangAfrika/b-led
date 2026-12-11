// Optional PWA worker: caches static UI assets only. API calls and financial data are never cached.
const CACHE = 'bled-ui-v16';
const ASSETS = ['css/main.css', 'css/responsive.css', 'css/chat.css', 'css/print.css', 'vendor/bootstrap.min.css', 'vendor/bootstrap-icons.min.css', 'vendor/bootstrap.bundle.min.js', 'vendor/fonts/bootstrap-icons.woff2', 'assets/logo.svg', 'assets/favicon.svg', 'assets/bled-logo.jpg', 'assets/icon-192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // POST API calls go straight to the network
  if (!/\.(css|js|woff2|svg|png|jpg)$/.test(url.pathname) || url.pathname.endsWith('config.js')) return;
  // Network first, and ask the server whether the file changed (no-cache), so a new upload shows at once on every computer; the cached copy is only a fallback when offline.
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).catch(() => caches.match(e.request)));
});

// v1.10 Push notifications (Firebase Cloud Messaging sends data-only messages: title, body, link, tag).
self.addEventListener('push', e => {
  let p = {};
  try { p = e.data ? e.data.json() : {}; } catch { p = { body: e.data ? e.data.text() : '' }; }
  const d = (p && p.data) || p || {};
  const title = d.title || 'B-LED';
  const opts = { body: d.body || '', icon: 'assets/icon-192.png', badge: 'assets/icon-192.png', tag: d.tag || undefined, renotify: !!d.tag, data: { link: d.link || 'index.html' } };
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const shown = list.find(c => c.visibilityState === 'visible' && c.focused);
    // B-LED open and in front: the page shows its own pop-up. Safari must always show a notification, so it still does.
    const safari = /Safari/.test(self.navigator.userAgent) && !/Chrome|Chromium|Edg|Android/.test(self.navigator.userAgent);
    if (shown) { shown.postMessage({ type: 'bled-push', data: d }); if (!safari) return; }
    return self.registration.showNotification(title, opts);
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const link = new URL((e.notification.data && e.notification.data.link) || 'index.html', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const same = list.find(c => c.url.split('#')[0] === link.split('#')[0]);
    if (same) return same.focus().then(c => (c && link !== c.url && 'navigate' in c ? c.navigate(link) : c));
    const any = list.find(c => c.url.startsWith(self.registration.scope));
    if (any && 'navigate' in any) return any.navigate(link).then(c => c && c.focus());
    return self.clients.openWindow(link);
  }));
});
