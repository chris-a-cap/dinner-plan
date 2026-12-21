// Keeps the app shell available offline: try the network first, fall back to the last saved copy.
const CACHE = 'dinner-plan-v3';
self.addEventListener('install', (e) => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
));
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith('http')) return;
  const url = new URL(req.url);
  const ok = url.origin === location.origin || url.hostname === 'www.gstatic.com';
  if (!ok) return;
  e.respondWith(
    fetch(req, { cache: 'no-cache' }).then((res) => { // always ask the server if the file changed
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
