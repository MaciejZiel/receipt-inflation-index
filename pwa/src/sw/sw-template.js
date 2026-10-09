/* Service worker (generated into dist/sw.js by vite.config.ts at build time).
 * Precaches the whole app – shell, OCR engine, Polish model, catalog and CPI data – so the app
 * works offline after the first load. It only ever serves same-origin GET requests.
 * ignoreVary: static hosts (and vite preview) send `Vary: Origin`, while module scripts are
 * requested in CORS mode with an Origin header; without it the precached copy would not match. */
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
// One origin can host several apps (e.g. username.github.io/<repo>/): keep the cache name tied to
// this app's scope so it never touches another app's caches, and vice versa.
const PREFIX = `rii:${new URL(self.registration.scope).pathname}:`;
const CACHE = `${PREFIX}${VERSION}`;
const INDEX = new URL('./index.html', self.registration.scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(PRECACHE.map((p) => new URL(p, self.registration.scope).href))),
    // No skipWaiting(): a new version waits until every tab of the old one is closed, so an open
    // page never loses the hashed assets of its own version when the old cache is deleted.
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        // this app's older versions, and caches of releases before the scope was part of the name
        .filter((k) => (k.startsWith(PREFIX) || /^rii-[0-9a-f]{12}$/.test(k)) && k !== CACHE)
        .map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    event.respondWith(caches.open(CACHE).then((c) => c.match(INDEX, { ignoreVary: true })).then((r) => r || fetch(req)));
    return;
  }
  event.respondWith(
    caches.open(CACHE).then((c) => c.match(req, { ignoreSearch: true, ignoreVary: true })).then((r) => r || fetch(req)),
  );
});
