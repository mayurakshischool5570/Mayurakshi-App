const CACHE_NAME = 'mayurakshi-pwa-2026.12.10-v82';
const CDN_CACHE_NAME = 'mayurakshi-cdn-v1';
const CORE_ASSETS = ['./index.html', './manifest.json', './icon-192.png', './icon-512.png', './favicon.ico'];
const CORE_CDN_ASSETS = [
  'https://cdn.tailwindcss.com/3.4.17',
  'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js',
  'https://unpkg.com/lucide@0.460.0/dist/umd/lucide.min.js'
];
const NET_TIMEOUT_MS = 3500;
const OPAQUE_ALLOW_HOSTS = ['cdn.tailwindcss.com'];

function fetchWithTimeout(req, ms) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), ms) : null;
  const opts = ctrl ? { signal: ctrl.signal } : undefined;
  return fetch(req, opts).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function isCacheableAssetResponse(res, hostname) {
  if (!res) return false;
  if (res.ok && res.type !== 'opaque') return true;
  if (res.type === 'opaque' && OPAQUE_ALLOW_HOSTS.includes(hostname)) return true;
  return false;
}

function isHtmlNavigation(req, u) {
  return req.mode === 'navigate' || (u.origin === self.location.origin && (u.pathname.endsWith('/') || u.pathname.endsWith('.html')));
}

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(
    Promise.all([
      caches.open(CACHE_NAME).then((cache) =>
        Promise.allSettled(
          CORE_ASSETS.map(async (asset) => {
            try {
              const res = await fetchWithTimeout(new Request(asset, { cache: 'reload' }), 8000);
              if (res && res.ok && res.type !== 'opaque') {
                await cache.put(asset, res);
              }
            } catch (err) {
              console.warn('[SW] Precache skipped:', asset, err && err.message ? err.message : err);
            }
          })
        )
      ),
      caches.open(CDN_CACHE_NAME).then((cdnCache) =>
        Promise.allSettled(
          CORE_CDN_ASSETS.map(async (url) => {
            try {
              const existing = await cdnCache.match(url);
              if (existing) return;
              const u = new URL(url);
              const useNoCors = OPAQUE_ALLOW_HOSTS.includes(u.hostname);
              const req = new Request(url, { mode: useNoCors ? 'no-cors' : 'cors' });
              const res = await fetchWithTimeout(req, 10000);
              if (isCacheableAssetResponse(res, u.hostname)) {
                await cdnCache.put(url, res);
              }
            } catch (err) {
              console.warn('[SW] CDN precache skipped:', url, err && err.message ? err.message : err);
            }
          })
        )
      )
    ])
  );
});

self.addEventListener('activate', (e) => {
  const keep = new Set([CACHE_NAME, CDN_CACHE_NAME]);
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => !keep.has(k)).map((k) => caches.delete(k))))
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

  // 1. HTML Navigation: Network-first with 3.5s timeout + ./index.html canonical cache + slow first-load fallback
  if (isHtmlNavigation(req, u)) {
    e.respondWith(
      fetchWithTimeout(req, NET_TIMEOUT_MS)
        .then((res) => {
          const ct = (res.headers.get('content-type') || '').toLowerCase();
          if (res && res.ok && res.type !== 'opaque' && (!ct || ct.includes('text/html'))) {
            const cp = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put('./index.html', cp)).catch((err) => console.warn('[SW] Cache put failed:', err));
            return res;
          }
          return caches.match('./index.html', { ignoreSearch: true }).then((cached) => cached || res);
        })
        .catch(() =>
          caches.match('./index.html', { ignoreSearch: true })
            .then((cached) => cached || fetch(req))
        )
    );
    return;
  }

  // 2. Static & CDN Assets: ignoreSearch ONLY on same-origin; long-lived CDN_CACHE_NAME for cross-origin
  const isSameOrigin = u.origin === self.location.origin;
  const matchOpts = isSameOrigin ? { ignoreSearch: true } : undefined;
  const targetCacheName = isSameOrigin ? CACHE_NAME : CDN_CACHE_NAME;

  e.respondWith(
    caches.match(req, matchOpts).then((cached) => {
      if (cached) return cached;
      return fetchWithTimeout(req, 10000)
        .then((res) => {
          if (isCacheableAssetResponse(res, u.hostname)) {
            const cp = res.clone();
            caches.open(targetCacheName).then((ca) => ca.put(req, cp)).catch((err) => console.warn('[SW] Asset cache put failed:', err));
          }
          return res;
        })
        .catch(() => fetch(req));
    })
  );
});
