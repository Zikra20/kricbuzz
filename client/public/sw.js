// Caches the app shell so the saved scorecard opens without a network. API calls are never cached here.
const CACHE = 'krikbuzz-v1';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const page = await fetch('/');
    const html = await page.clone().text();
    await cache.put('/', page);
    await cache.addAll(html.match(/\/assets\/[^"']+/g) ?? []);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api')) return;

  // Network first, so a new deploy is picked up; cache only when offline.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = request.mode === 'navigate' ? '/' : request;
    try {
      const response = await fetch(request);
      if (response.ok) cache.put(key, response.clone());
      return response;
    } catch {
      return (await cache.match(key)) ?? Response.error();
    }
  })());
});
