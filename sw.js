const CACHE_NAME = 'mayurakshi-pwa-2026.12.05-v27';
const CDN_CACHE = 'mayurakshi-cdn-v1';
const CORE_ASSETS = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png', './favicon.ico'];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE_NAME).then((c) =>
      Promise.allSettled(CORE_ASSETS.map((asset) => c.add(asset)))
    )
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(
        ks.filter((k) => k !== CACHE_NAME && k !== CDN_CACHE).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.hostname.includes('firebasedatabase.app') || u.hostname.includes('firebaseio.com') || u.hostname.includes('identitytoolkit.googleapis.com') || u.hostname.includes('securetoken.googleapis.com')) return;

  // Never cache live version-check or forced-refresh fetches (prevents 1.58 MB cache bloat per launch)
  if (u.searchParams.has('_ver') || u.searchParams.has('refresh')) {
    e.respondWith(fetch(req));
    return;
  }

  // Network-first for navigation / HTML pages; ONLY cache HTTP 200 OK under normalized ./index.html
  if (req.mode === 'navigate' || u.pathname.endsWith('/') || u.pathname.endsWith('.html')) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok && res.status === 200) {
            const cp = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put('./index.html', cp)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match('./index.html').then((r) => r || caches.match('./')))
    );
    return;
  }

  // Cache-first for static & CDN assets (CDN libraries live in persistent CDN_CACHE)
  const targetCache = (u.origin === self.location.origin) ? CACHE_NAME : CDN_CACHE;
  e.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && (res.status === 200 || res.type === 'opaque')) {
          const cp = res.clone();
          caches.open(targetCache).then((c) => c.put(req, cp)).catch(() => {});
        }
        return res;
      });
    })
  );
});
