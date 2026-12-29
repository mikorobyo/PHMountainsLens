// App files: network first, so updates arrive. Terrain: cache first, so visited areas work offline.
const V = 'phml-2', SHELL = ['./', 'index.html', 'style.css', 'core.js', 'app.js', 'match.js', 'match-worker.js', 'places.js', 'icon.svg', 'manifest.webmanifest', 'tiles/index.json', 'data/peaks.json', 'data/water.json', 'data/seas.json', 'data/places.json'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('phml-') && n !== V).map(n => caches.delete(n)))).then(() => self.clients.claim())));
const put = async (q, r) => { if (r.ok) (await caches.open(V)).put(q, r.clone()); return r; };
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(/\/tiles\/\d/.test(u.pathname) ? caches.match(e.request).then(m => m || fetch(e.request).then(r => put(e.request, r)))
    : fetch(e.request).then(r => put(e.request, r)).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
