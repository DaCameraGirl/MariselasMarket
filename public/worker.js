const cacheName = 'mariselas-market-shell-v10';
const shell = ['/', '/styles.css', '/app.mjs', '/recipes.mjs', '/state.mjs', '/views.mjs', '/domain.mjs',
  '/pricing.mjs', '/price-notes.mjs', '/household.mjs', '/receipt.mjs', '/meal-tools.mjs', '/pantry-tools.mjs', '/media.mjs', '/savings.mjs',
  '/route-tools.mjs', '/recall-match.mjs', '/expansion-view.mjs', '/offline.mjs', '/cook-order.mjs', '/restaurant-view.mjs', '/market.webp', '/display.woff2', '/body.woff2',
  '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell)));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith('mariselas-market-shell-') && key !== cacheName)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !shell.includes(url.pathname)) return;
  event.respondWith(fetch(event.request).catch(async () => {
    const cache = await caches.open(cacheName);
    return await cache.match(url.pathname) ?? Response.error();
  }));
});
