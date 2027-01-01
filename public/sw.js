// Minimal service worker for installability + basic offline shell.
const CACHE = 'newsroom-multiviewer-v2-shell-9';
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './tiles.js',
  './player.js',
  './favicon.svg',
  './manifest.webmanifest',
  './lib/api.js',
  './lib/catalog.js',
  './lib/resolver.js',
  './lib/share.js',
  './lib/state.js',
  './lib/status.js',
  './lib/storage.js',
  './lib/youtube.js',
  './data/channels.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))).catch(() => {});
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // Network-first for API calls.
  if (url.pathname.startsWith('/api/')) {
    event.respondWith((async () => {
      try {
        return await fetch(req);
      } catch {
        const cache = await caches.open(CACHE);
        return (await cache.match(req)) || Response.error();
      }
    })());
    return;
  }

  // Stale-while-revalidate for app shell/static.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req, { ignoreSearch: true });
    const fetchPromise = fetch(req).then((res) => {
      if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
      return res;
    }).catch(() => null);
    return cached || (await fetchPromise) || (await cache.match('./index.html')) || Response.error();
  })());
});
