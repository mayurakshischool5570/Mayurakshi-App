const CACHE_NAME = 'mayurakshi-pwa-2026.12.05-v39';
const CDN_CACHE = 'mayurakshi-cdn-v1';
const NAV_TIMEOUT_MS = 4000; // weak/blocked network: after this long show the saved app and keep updating in the background

// './index.html' is the app itself (required: if it can't be saved, install fails and is retried later).
// The rest are nice-to-have, so a missing icon can never block the install.
const REQUIRED_ASSETS = ['./index.html'];
const OPTIONAL_ASSETS = ['./manifest.json', './icon-192.png', './icon-512.png', './favicon.ico'];

// Live data / auth traffic must never be touched by the service worker.
const SKIP_HOSTS = ['firebasedatabase.app', 'firebaseio.com', 'identitytoolkit.googleapis.com', 'securetoken.googleapis.com'];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil((async () => {
    const c = await caches.open(CACHE_NAME);
    // cache:'reload' skips the browser's HTTP cache, so a new version never precaches a stale copy
    const fresh = (u) => new Request(u, { cache: 'reload' });
    await Promise.all(REQUIRED_ASSETS.map((u) => c.add(fresh(u))));
    await Promise.allSettled(OPTIONAL_ASSETS.map((u) => c.add(fresh(u))));
  })());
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

// Network-first for the app page. If the server doesn't answer within NAV_TIMEOUT_MS (or errors out),
// serve the saved copy; the network request keeps running and refreshes the saved copy for next time.
async function htmlNetworkFirst(e) {
  const req = e.request;
  const savedPage = () => caches.match('./index.html').then((r) => r || caches.match('./'));

  let cacheUpdate = null;
  const network = fetch(req).then((res) => {
    // Only a real 200 is ever saved, always under the one normalized key (no per-URL cache bloat).
    if (res && res.ok && res.status === 200) {
      const copy = res.clone();
      cacheUpdate = caches.open(CACHE_NAME).then((c) => c.put('./index.html', copy)).catch(() => {});
    }
    return res;
  });
  e.waitUntil(network.then(() => cacheUpdate, () => {}));

  try {
    const res = await Promise.race([
      network,
      new Promise((_, reject) => setTimeout(() => reject(new Error('slow network')), NAV_TIMEOUT_MS)),
    ]);
    if (res && res.ok) return res;
    return (await savedPage()) || res; // server error page: prefer the saved app if we have one
  } catch (err) {
    return (await savedPage()) || network; // nothing saved yet: wait for the network like a normal request
  }
}

// Cache-first for static files (same origin) and CDN libraries (separate, long-lived cache).
async function staticCacheFirst(e, sameOrigin) {
  const req = e.request;
  // same-origin: ignore ?v=NN so './icon-192.png?v=29' finds the precached './icon-192.png'
  const hit = await caches.match(req, { ignoreSearch: sameOrigin });
  if (hit) return hit;

  const store = (res) => {
    const copy = res.clone();
    caches.open(sameOrigin ? CACHE_NAME : CDN_CACHE).then((c) => c.put(req, copy)).catch(() => {});
  };

  // <script>/<link> tags without crossorigin give an "opaque" response whose status can't be read, so an
  // error page from a CDN would be saved as if it were the library. Ask with CORS first (jsDelivr, cdnjs,
  // unpkg allow it) so the status is checkable; if the CDN refuses CORS, fall back to the normal request.
  if (!sameOrigin && req.mode === 'no-cors') {
    try {
      const res = await fetch(new Request(req.url, { mode: 'cors', credentials: 'omit' }));
      if (res.ok) store(res); // never save an error response
      return res;
    } catch (err) { /* no CORS headers on this CDN: fall through */ }
  }

  const res = await fetch(req);
  if (res && (res.status === 200 || res.type === 'opaque')) store(res);
  return res;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (SKIP_HOSTS.some((h) => u.hostname.includes(h))) return;

  const sameOrigin = u.origin === self.location.origin;
  // Same-origin only: a foreign URL that happens to end in "/" or ".html" must never replace the saved app page.
  const isPage = sameOrigin && (req.mode === 'navigate' || u.pathname.endsWith('/') || u.pathname.endsWith('.html'));

  // The in-app version check is always live and never saved.
  // A forced-refresh NAVIGATION (?refresh=...) goes through the normal page path so the fresh copy is saved offline-ready.
  if (u.searchParams.has('_ver') || (u.searchParams.has('refresh') && !isPage)) {
    e.respondWith(fetch(req));
    return;
  }

  if (isPage) {
    e.respondWith(htmlNetworkFirst(e));
    return;
  }

  e.respondWith(staticCacheFirst(e, sameOrigin));
});
