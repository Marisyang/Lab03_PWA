const CACHE = 'qisi-app-v__CACHE_VERSION__';
const ENTRY = '/app/';
const SHELL = [ENTRY, '/app/manifest.webmanifest', ...[192,512,180].map(size => `/app/icons/icon-${size}.png`)];
let currentCache;

async function existingCache() {
  if (!currentCache && await caches.has(CACHE)) currentCache = await caches.open(CACHE);
  return currentCache;
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    currentCache = await caches.open(CACHE);
    await currentCache.addAll(SHELL);
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith('qisi-app-v') && name !== CACHE).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(ENTRY)) return;
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await existingCache();
      try {
        const response = await fetch(req);
        if (url.pathname === ENTRY && response.ok && cache) await cache.put(ENTRY, response.clone());
        return response;
      } catch {
        return (await cache?.match(ENTRY)) ?? Response.error();
      }
    })());
    return;
  }
  if (!url.pathname.startsWith('/app/assets/') && !SHELL.includes(url.pathname)) return;
  event.respondWith((async () => {
    const cache = await existingCache();
    const saved = await cache?.match(req);
    if (saved) return saved;
    const response = await fetch(req);
    if (response.ok && cache) await cache.put(req, response.clone());
    return response;
  })());
});
