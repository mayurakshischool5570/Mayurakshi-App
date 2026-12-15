/* Mayurakshi Result Sheet & Report Card Maker - service worker (v120.1) */

// Bump CACHE_NAME together with <meta name="app-version"> on every release.
const CACHE_NAME = 'mayurakshi-pwa-2026.12.15-v120.1';
// Long-lived cache for version-pinned CDN files that came back as verifiable (CORS) responses.
// It is NOT deleted on release, so libraries are not re-downloaded after every update.
const LIB_CACHE = 'mayurakshi-libs-v1';
// Only caches with this prefix are cleaned up on activate (never touch other apps' caches
// when several Mayurakshi apps live on the same origin).
const CACHE_PREFIX = 'mayurakshi-pwa-';
const MAX_LIB_ENTRIES = 160;

const CORE_ASSETS = ['./', './index.html', './styles.css', './school-logo.jpg', './school-banner.jpg', './rc-header-bg.jpg', './manifest.json', './icon-192.png', './icon-512.png', './favicon.ico'];

// Exact URLs used in the <head> of index.html. Precached on install so the first offline start is styled.
const CDN_PRECACHE = [
  'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js',
  'https://unpkg.com/lucide@0.460.0/dist/umd/lucide.min.js',
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap'
];

// Cross-origin hosts we cache at runtime (lazy libraries: Excel, PDF, OCR, fonts).
const CDN_HOSTS = [
  'cdn.jsdelivr.net',
  'unpkg.com',
  'cdnjs.cloudflare.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com'
];
// If a host does not send CORS headers the response is opaque and cannot be checked.
const OPAQUE_ALLOW_HOSTS = [];

const BYPASS_HOSTS = [
  'firebasedatabase.app',
  'firebaseio.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com'
];

const ASSET_TIMEOUT_MS = 8000;   // same-origin assets and precache
const CDN_TIMEOUT_MS = 10000;    // CDN libraries

const ROOT_PATH = new URL('./', self.registration.scope).pathname;
const SHELL_PATH = new URL('./index.html', self.registration.scope).pathname;

function warn(tag, err) {
  console.warn('[SW] ' + tag, err && err.message ? err.message : err);
}

// Re-wrap redirected responses (e.g. GitHub Pages directory redirects) so browsers never reject them.
async function cleanResponse(res) {
  if (!res || !res.redirected) return res;
  try {
    const body = await res.clone().arrayBuffer();
    const headers = new Headers(res.headers);
    return new Response(body, {
      status: res.status,
      statusText: res.statusText,
      headers
    });
  } catch (err) {
    warn('cleanResponse fallback:', err);
    return res;
  }
}

async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length > maxEntries) {
      const excess = keys.length - maxEntries;
      await Promise.all(keys.slice(0, excess).map((k) => cache.delete(k)));
    }
  } catch (err) {
    warn('trimCache skipped:', err);
  }
}

function fetchWithTimeout(req, ms) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), ms) : null;
  return fetch(req, ctrl ? { signal: ctrl.signal } : undefined).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function isShell(u) {
  return u.pathname === ROOT_PATH || u.pathname === SHELL_PATH;
}

// The page's own update check (./index.html?_ver=..., cache: 'no-store') reads only the first bytes
// and cancels. Let it go straight to the network so the worker does not download the whole file.
function isVersionCheck(req, u) {
  return req.mode !== 'navigate' && (req.cache === 'no-store' || u.searchParams.has('_ver'));
}

// Freshest copy first: navigations refresh './index.html', so look there before './'.
async function cachedShell(req) {
  return (
    (await caches.match('./index.html', { ignoreSearch: true })) ||
    (await caches.match(req, { ignoreSearch: true })) ||
    (await caches.match('./', { ignoreSearch: true }))
  );
}

// ---------- CDN helpers ----------

// Try a verifiable CORS request first; fall back to the original (possibly opaque) request.
async function fetchCdn(url, fallbackReq) {
  try {
    return await fetchWithTimeout(new Request(url, { mode: 'cors', credentials: 'omit' }), CDN_TIMEOUT_MS);
  } catch (_) {
    return fetchWithTimeout(fallbackReq || new Request(url, { mode: 'no-cors' }), CDN_TIMEOUT_MS);
  }
}

// `res` must already be a clone that nobody else is reading.
async function storeCdn(url, res) {
  if (res.ok && res.type === 'cors') {
    const lib = await caches.open(LIB_CACHE);
    const cleaned = await cleanResponse(res);
    await lib.put(url, cleaned);
    await trimCache(LIB_CACHE, MAX_LIB_ENTRIES);
  } else if (res.type === 'opaque' && OPAQUE_ALLOW_HOSTS.includes(new URL(url).hostname)) {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(url, res);
  }
  // anything else (404/500, opaque from other hosts) is never cached
}

async function cdnAsset(e) {
  const req = e.request;
  // Exact URL match (no ignoreSearch: Google Fonts css2?family=... must not collide).
  const hit = await caches.match(req, { ignoreVary: true });
  if (hit) return hit;
  try {
    const res = await fetchCdn(req.url, req);
    e.waitUntil(storeCdn(req.url, res.clone()).catch((err) => warn('CDN cache put failed:', err)));
    return res;
  } catch (err) {
    warn('CDN fetch failed offline:', err);
    return new Response('Offline CDN', { status: 503, statusText: 'Service Unavailable' });
  }
}

// ---------- app shell and same-origin assets ----------

function offlineFallbackResponse() {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline - Mayurakshi Result Maker</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;padding:24px;text-align:center}.card{max-width:360px;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:24px;box-shadow:0 8px 24px rgba(15,23,42,.08)}h1{font-size:20px;margin:0 0 8px}p{font-size:14px;color:#475569;margin:0 0 18px;line-height:1.5}button{background:#1e3a8a;color:#fff;border:0;border-radius:10px;padding:10px 18px;font-size:14px;font-weight:700;cursor:pointer}</style></head><body><div class="card"><h1>Offline Mode</h1><p>Internet connect karke app ko ek baar open karein, uske baad ye offline bhi chalega.</p><button onclick="location.reload()">Dobara Try Karein</button></div></body></html>`;
  return new Response(html, {
    status: 503,
    statusText: 'Offline',
    headers: { 'Content-Type': 'text/html; charset=utf-8' }
  });
}

async function shellResponse(e) {
  const req = e.request;
  const u = new URL(req.url);
  const forceFresh = u.searchParams.has('refresh');
  if (forceFresh) {
    try {
      const rawFresh = await fetchWithTimeout(new Request('./index.html', { cache: 'reload' }), ASSET_TIMEOUT_MS);
      const freshRes = await cleanResponse(rawFresh);
      const ct = (freshRes.headers.get('content-type') || '').toLowerCase();
      if (freshRes.ok && freshRes.type !== 'opaque' && (!ct || ct.includes('text/html'))) {
        const copy = freshRes.clone();
        e.waitUntil(caches.open(CACHE_NAME).then((c) => c.put('./index.html', copy)).catch((err) => warn('Fresh cache put failed:', err)));
        return freshRes;
      }
    } catch (err) {
      warn('Forced refresh network fetch failed:', err);
    }
  }
  const cached = await cachedShell(req);

  // Instant-Open Stale-While-Revalidate + Navigation Preload:
  const netTask = (async () => {
    let rawRes = null;
    try {
      if (e.preloadResponse) rawRes = await e.preloadResponse;
    } catch (_) {}
    if (!rawRes) rawRes = await fetchWithTimeout(req, ASSET_TIMEOUT_MS);
    if (rawRes.type === 'opaqueredirect') return rawRes;
    const res = await cleanResponse(rawRes);
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (res.ok && res.type !== 'opaque' && (!ct || ct.includes('text/html'))) {
      const copy = res.clone();
      const putPromise = caches.open(CACHE_NAME)
        .then((c) => c.put('./index.html', copy))
        .catch((err) => warn('Cache put failed:', err));
      e.waitUntil(putPromise);
      return res;
    }
    return cached || res;
  })();

  if (cached) {
    e.waitUntil(netTask.catch(() => {}));
    return cached;
  }

  // First visit / cleared cache: wait for network, or show friendly offline page.
  return netTask.catch(() => offlineFallbackResponse());
}

async function sameOriginAsset(e) {
  const req = e.request;
  const cache = await caches.open(CACHE_NAME);
  const hit = (await cache.match(req)) || (await cache.match(req, { ignoreSearch: true }));

  const revalidate = fetchWithTimeout(req, ASSET_TIMEOUT_MS).then(async (rawRes) => {
    const res = await cleanResponse(rawRes);
    if (res.ok && res.type === 'basic') {
      const copy = res.clone();
      e.waitUntil(cache.put(req, copy).catch((err) => warn('Asset cache put failed:', err)));
    }
    return res;
  });

  if (hit) {
    e.waitUntil(revalidate.catch((err) => warn('Asset background refresh skipped:', err)));
    return hit;
  }
  return revalidate.catch(() => new Response('Offline', { status: 503, statusText: 'Service Unavailable' }));
}

// ---------- lifecycle ----------

async function precacheCore() {
  const cache = await caches.open(CACHE_NAME);
  await Promise.allSettled(
    CORE_ASSETS.map(async (asset) => {
      try {
        const rawRes = await fetchWithTimeout(new Request(asset, { cache: 'reload' }), ASSET_TIMEOUT_MS);
        const res = await cleanResponse(rawRes);
        if (res && res.ok && res.type !== 'opaque') await cache.put(asset, res);
      } catch (err) {
        warn('Precache skipped: ' + asset, err);
      }
    })
  );
}

async function precacheCdn(url) {
  try {
    const lib = await caches.open(LIB_CACHE);
    if (await lib.match(url)) return;
    const res = await fetchCdn(url);
    await storeCdn(url, res);
  } catch (err) {
    warn('CDN precache skipped: ' + url, err);
  }
}

self.addEventListener('message', (e) => {
  if (e && e.data && e.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(Promise.allSettled([precacheCore(), ...CDN_PRECACHE.map(precacheCdn)]));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) =>
        Promise.all(
          ks.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME).map((k) => caches.delete(k))
        )
      )
      .then(async () => {
        if (self.registration && self.registration.navigationPreload) {
          try { await self.registration.navigationPreload.enable(); } catch (_) {}
        }
      })
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  if (req.headers && req.headers.has('range')) return;
  const u = new URL(req.url);
  if (BYPASS_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith('.' + h))) return;

  if (u.origin === self.location.origin) {
    if (isVersionCheck(req, u)) return;
    if (isShell(u)) {
      e.respondWith(shellResponse(e));
      return;
    }
    if (req.mode === 'navigate') return;
    e.respondWith(sameOriginAsset(e));
    return;
  }

  if (CDN_HOSTS.includes(u.hostname)) {
    e.respondWith(cdnAsset(e));
  }
});
