const CACHE_NAME = 'mayurakshi-pwa-2026.12.10-v81';
const CORE_ASSETS = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png', './favicon.ico'];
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
  // cdn.tailwindcss.com does not send CORS headers; allow caching it for offline UI styling
  if (res.type === 'opaque' && OPAQUE_ALLOW_HOSTS.includes(hostname)) return true;
  return false;
}

function isHtmlNavigation(req, u) {
  return req.mode === 'navigate' || u.pathname.endsWith('/') || u.pathname.endsWith('.html');
}

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(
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
    )
  );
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

  // 1. HTML Navigation: Network-first with 3.5s timeout + res.ok + text/html guard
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
          caches.match(req, { ignoreSearch: true })
            .then((r) => r || caches.match('./index.html', { ignoreSearch: true }))
        )
    );
    return;
  }

  // 2. Static & CDN Assets: Cache-first (ignoreSearch for ?v=XX) + verified ok/CORS caching
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetchWithTimeout(req, 8000).then((res) => {
        if (isCacheableAssetResponse(res, u.hostname)) {
          const cp = res.clone();
          caches.open(CACHE_NAME).then((ca) => ca.put(req, cp)).catch((err) => console.warn('[SW] Asset cache put failed:', err));
        }
        return res;
      });
    })
  );
});
