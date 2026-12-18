// Offline support for the game.
const CACHE = 'bounceblocks-v103';
const FILES = ['./', './index.html', './game.js', './icons.js', './manifest.webmanifest',
  './icon-192.png', './icon-512.png', './apple-touch-icon.png',
  './fonts/russo-one.woff2', './fonts/lilita-one.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Network first (so updates arrive straight away), falling back to the cache when offline
// or when the network takes more than 2.5 seconds.
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  // only the game's own files: same site, inside the game's folder (other projects share the github.io address)
  if (req.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;
  e.respondWith(caches.open(CACHE).then(async cache => {
    // no-cache: always check with the server, so the browser's own cache can't hand back an old page
    const fresh = fetch(req, { cache: 'no-cache' }).then(res => { if (res.ok) cache.put(req, res.clone()); return res; });
    const cached = () => cache.match(req, { ignoreSearch: true })
      .then(r => r || (req.mode === 'navigate' ? cache.match('./index.html') : undefined));
    const timeout = new Promise(r => setTimeout(r, 2500));
    try {
      const res = await Promise.race([fresh, timeout.then(cached)]);
      if (res) return res;
      return await fresh;
    } catch (err) {
      return (await cached()) || Response.error();
    }
  }));
});
