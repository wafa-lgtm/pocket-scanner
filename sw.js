// Offline support: keep the app files cached; refresh them in the background.
const CACHE = 'pocket-scanner-v8';
// Large files that never change: kept across updates so they download only once.
const BIG = 'pocket-scanner-mediapipe-0.10.21';
const ASSETS = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest',
  'js/app.js', 'js/store.js', 'js/imaging.js', 'js/pdf.js', 'js/docx.js', 'js/zip.js',
  'js/camera.js', 'js/idphoto.js', 'js/face.js', 'js/link.js', 'js/convert.js', 'js/word2pdf.js', 'vendor/qrcode.mjs', 'vendor/peerjs.min.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'fonts/plus-jakarta-sans-latin-wght-normal.woff2',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== BIG).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (req.url.includes('/vendor/mediapipe/')) {
    e.respondWith(caches.open(BIG).then(async (cache) => {
      const cached = await cache.match(req);
      if (cached) return cached;
      const res = await fetch(req);
      if (res.ok) e.waitUntil(cache.put(req, res.clone()).catch(() => {}));
      return res;
    }));
    return;
  }
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
      const fresh = fetch(req).then((res) => {
        if (res.ok) cache.put(req, res.clone());
        return res;
      }).catch(() => cached);
      return cached || fresh;
    }),
  );
});
