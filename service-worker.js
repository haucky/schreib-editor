'use strict';
// Offline-Fähigkeit wie in „picker“: App-Shell vorab laden, dann stale-while-revalidate.
// Version erhöhen, wenn sich die App-Shell ändert.
const CACHE = 'schreiben-v6';
const SHELL = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './editor.js',
  './critic.js',
  './vorschlaege.js',
  './links.js',
  './projekt.js',
  './fs.js',
  './demo.js',
  './theme.js',
  './typography.js',
  './vendor/codemirror.js',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  // cache: 'reload' – am HTTP-Cache vorbei (GitHub Pages cacht 10 Min.)
  event.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = req.mode === 'navigate' ? './index.html' : req;
    const cached = await cache.match(key, { ignoreSearch: true });
    const network = fetch(req, { cache: 'no-cache' })
      .then((res) => { if (res.ok) cache.put(key, res.clone()); return res; })
      .catch(() => cached);
    if (cached) { event.waitUntil(network); return cached; }
    return (await network) || Response.error();
  })());
});
