const CACHE_NAME = 'mayurakshi-pwa-2026.12.09-v63';
const CORE_ASSETS = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png', './favicon.ico'];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(CORE_ASSETS)).catch(() => {}));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (
    u.hostname.includes('firebasedatabase.app') ||
    u.hostname.includes('firebaseio.com') ||
    u.hostname.includes('identitytoolkit.googleapis.com') ||
    u.hostname.includes('securetoken.googleapis.com')
  ) return;

  if (req.mode === 'navigate' || url_check(u)) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          const cp = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, cp)).catch(() => {});
          return res;
        })
        .catch(() => caches.match(req).then((r) => r || caches.match('./index.html')))
    );
    return;
  }

  e.respondWith(
    caches.match(req).then((c) => c || fetch(req).then((res) => {
      if (res && (res.status === 200 || res.type === 'opaque')) {
        const cp = res.clone();
        caches.open(CACHE_NAME).then((ca) => ca.put(req, cp)).catch(() => {});
      }
      return res;
    }))
  );
});

function url_check(u) {
  return u.pathname.endsWith('/') || u.pathname.endsWith('.html');
}
