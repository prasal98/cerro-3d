// Guarda la app y los mapas ya vistos para usarlos sin señal.
const APP = ['./', 'index.html', 'style.css', 'geo.js', 'app.js', 'cerros.js', 'offline.js', 'cumbre.js', 'ui.js', 'manifest.webmanifest', 'icon.png', 'logo.png',
  'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css', 'vendor/index.min.js'];
const TILES = /elevation-tiles-prod|opentopomap|demotiles|gibs\.earthdata/;
self.addEventListener('install', e => e.waitUntil(caches.open('app').then(c => c.addAll(APP)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const url = e.request.url;
  if (e.request.method !== 'GET') return;
  if (TILES.test(url)) e.respondWith(caches.open('tiles').then(async c => {
    const hit = await c.match(e.request);
    if (hit) return hit;
    const res = await fetch(e.request);
    if (res.ok) c.put(e.request, res.clone());
    return res;
  }));
  else if (url.startsWith(self.location.origin)) // la app: primero la red, si no, la copia
    e.respondWith(fetch(e.request.url, { cache: 'no-cache' }).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open('app').then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
