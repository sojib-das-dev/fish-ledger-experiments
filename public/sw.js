const scope = new URL('./', self.location.href);
const buildAssets = [];
const cacheName = (buildAssets.length ? 'fish-ledger-shell-v13-' : 'fish-ledger-shell-v12-') + scope.pathname;
const files = ['', 'style.css', 'app.js', 'workspace.js', 'offline.js', 'sync-model.js', 'demo.js', 'ledger-values.js', 'receipt-details.js', 'dues-pdf.js', ...buildAssets];
const assets = new Map(files.map((file) => [new URL(file, scope).pathname, new URL(file, scope).href]));
assets.set(new URL('index.html', scope).pathname, scope.href);

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(files.map((file) => new Request(new URL(file, scope), { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => /^fish-ledger-shell-v\d+-/.test(name) &&
      name.replace(/^fish-ledger-shell-v\d+-/, '') === scope.pathname && name !== cacheName).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  const canonical = assets.get(url.pathname);
  if (request.method !== 'GET' || url.origin !== scope.origin || !canonical) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    try {
      const response = await fetch(request, { signal: AbortSignal.timeout(5000) });
      if (response.ok) await cache.put(canonical, response.clone());
      if (response.ok || response.status < 500) return response;
      return await cache.match(canonical) ?? response;
    } catch {
      return await cache.match(canonical) ?? Response.error();
    }
  })());
});
