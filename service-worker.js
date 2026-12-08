// Optional PWA worker: caches static UI assets only. API calls and financial data are never cached.
const CACHE = 'bled-ui-v12';
const ASSETS = ['css/main.css', 'css/responsive.css', 'css/print.css', 'vendor/bootstrap.min.css', 'vendor/bootstrap-icons.min.css', 'vendor/bootstrap.bundle.min.js', 'vendor/fonts/bootstrap-icons.woff2', 'assets/logo.svg', 'assets/favicon.svg', 'assets/bled-logo.jpg'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // POST API calls go straight to the network
  if (!/\.(css|js|woff2|svg|png|jpg)$/.test(url.pathname) || url.pathname.endsWith('config.js')) return;
  // Network first, and ask the server whether the file changed (no-cache), so a new upload shows at once on every computer; the cached copy is only a fallback when offline.
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).catch(() => caches.match(e.request)));
});
