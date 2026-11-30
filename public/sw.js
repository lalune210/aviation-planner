/* Aviation Planner service worker – precache app shell + airport data, serve cached map tiles offline. */
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const SHELL_CACHE = 'ap-shell-' + VERSION;
const TILE_CACHE = 'ap-tiles-v1';
const TILE_HOSTS = ['tile.openstreetmap.org', 'server.arcgisonline.com', 'tile.opentopomap.org'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(PRECACHE.map((p) => new Request(p, { cache: 'reload' })))));
  // no automatic skipWaiting: the page shows an "update available" banner and posts 'skipWaiting'
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('ap-shell-') && k !== SHELL_CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

function canonicalTile(url) { return url.replace(/\/\/[abc]\.tile\.opentopomap\.org/, '//tile.opentopomap.org'); }

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (TILE_HOSTS.some((h) => url.hostname.endsWith(h))) {
    e.respondWith((async () => {
      const cache = await caches.open(TILE_CACHE);
      const hit = await cache.match(canonicalTile(req.url));
      if (hit) return hit;
      try { return await fetch(req); } catch { return new Response('', { status: 504, statusText: 'offline tile' }); }
    })());
    return;
  }
  if (url.origin !== self.location.origin) return; // APIs (GitHub, Open-Meteo...) go to network
  e.respondWith((async () => {
    const cache = await caches.open(SHELL_CACHE);
    if (req.mode === 'navigate') {
      // network-first for HTML so updates arrive; fall back to cached shell offline
      try { const r = await fetch(req); if (r.ok) cache.put('./index.html', r.clone()); return r; }
      catch { return (await cache.match('./index.html')) || (await cache.match('./')) || Response.error(); }
    }
    if (url.pathname.endsWith('/wx/latest.json')) {
      // weather snapshot: network-first, cached copy offline
      try { const r = await fetch(req, { cache: 'no-store' }); if (r.ok) cache.put('./wx/latest.json', r.clone()); return r; }
      catch { return (await cache.match('./wx/latest.json')) || new Response('{}', { status: 504, headers: { 'content-type': 'application/json' } }); }
    }
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try { const r = await fetch(req); if (r.ok && url.pathname.includes('/assets/')) cache.put(req, r.clone()); return r; }
    catch { return Response.error(); }
  })());
});
self.addEventListener('message', (e) => { if (e.data === 'skipWaiting') self.skipWaiting(); });
