/* Mayurakshi Result Sheet & Report Card Maker - service worker (v120.24) */

const CACHE_NAME = 'mayurakshi-pwa-2026.12.25-v120.37';
const LIB_CACHE = 'mayurakshi-libs-v1';
const CACHE_PREFIX = 'mayurakshi-pwa-';
const MAX_LIB_ENTRIES = 160;

const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './school-logo.jpg',
  './school-banner.jpg',
  './rc-header-bg.jpg',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './favicon.ico'
];

const CDN_PRECACHE = [
  'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js',
  'https://unpkg.com/lucide@0.460.0/dist/umd/lucide.min.js',
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap'
];

const CDN_HOSTS = new Set([
  'cdn.jsdelivr.net',
  'unpkg.com',
  'cdnjs.cloudflare.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'tessdata.projectnaptha.com'
]);

const SWR_CDN_HOSTS = new Set(['fonts.googleapis.com']);
const OPAQUE_ALLOW_HOSTS = new Set();

const BYPASS_HOSTS = [
  'firebasedatabase.app',
  'firebaseio.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
  'workers.dev'
];

const ASSET_TIMEOUT_MS = 8000;
const CDN_TIMEOUT_MS = 10000;

const ROOT_PATH = new URL('./', self.registration.scope).pathname;
const SHELL_PATH = new URL('./index.html', self.registration.scope).pathname;

function warn(tag, err) {
  console.warn('[SW] ' + tag, err && err.message ? err.message : err);
}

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
      const excess = keys.slice(0, keys.length - maxEntries);
      await Promise.all(excess.map((k) => cache.delete(k)));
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

function isVersionCheck(req, u) {
  return req.mode !== 'navigate' && (req.cache === 'no-store' || u.searchParams.has('_ver'));
}

async function cachedShell(req) {
  return (
    (await caches.match('./index.html', { ignoreSearch: true })) ||
    (await caches.match(req, { ignoreSearch: true })) ||
    (await caches.match('./', { ignoreSearch: true }))
  );
}

async function fetchCdn(url, fallbackReq) {
  try {
    return await fetchWithTimeout(new Request(url, { mode: 'cors', credentials: 'omit' }), CDN_TIMEOUT_MS);
  } catch (_) {
    return fetchWithTimeout(fallbackReq || new Request(url, { mode: 'no-cors' }), CDN_TIMEOUT_MS);
  }
}

async function storeCdn(url, res) {
  if (res.ok && res.type === 'cors') {
    const lib = await caches.open(LIB_CACHE);
    const cleaned = await cleanResponse(res);
    await lib.put(url, cleaned);
    await trimCache(LIB_CACHE, MAX_LIB_ENTRIES);
  } else if (res.type === 'opaque' && OPAQUE_ALLOW_HOSTS.has(new URL(url).hostname)) {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(url, res);
  }
}

async function cdnAsset(e, hostname) {
  const req = e.request;
  const hit = await caches.match(req, { ignoreVary: true });
  const isSwr = SWR_CDN_HOSTS.has(hostname);

  const netTask = fetchCdn(req.url, req)
    .then((res) => {
      e.waitUntil(storeCdn(req.url, res.clone()).catch((err) => warn('CDN cache put failed:', err)));
      return res;
    })
    .catch((err) => {
      warn('CDN fetch failed offline:', err);
      return null;
    });

  if (hit) {
    if (isSwr) e.waitUntil(netTask);
    return hit;
  }
  const res = await netTask;
  return res || new Response('Offline CDN', { status: 503, statusText: 'Service Unavailable' });
}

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
  if (u.searchParams.has('refresh')) {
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
      e.waitUntil(caches.open(CACHE_NAME).then((c) => c.put('./index.html', copy)).catch((err) => warn('Cache put failed:', err)));
      return res;
    }
    return cached || res;
  })();

  if (cached) {
    e.waitUntil(netTask.catch(() => {}));
    return cached;
  }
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
  if (e && e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('install', (e) => {
  e.waitUntil(Promise.allSettled([precacheCore(), ...CDN_PRECACHE.map(precacheCdn)]));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    Promise.all([
      caches.keys().then((ks) =>
        Promise.all(
          ks.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME && k !== LIB_CACHE).map((k) => caches.delete(k))
        )
      ),
      (self.registration && self.registration.navigationPreload
        ? self.registration.navigationPreload.enable().catch(() => {})
        : Promise.resolve()),
      trimCache(LIB_CACHE, MAX_LIB_ENTRIES)
    ]).then(() => self.clients.claim())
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

  if (CDN_HOSTS.has(u.hostname)) {
    e.respondWith(cdnAsset(e, u.hostname));
  }
});
