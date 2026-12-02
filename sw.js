// Offline cache for the 3D runner. Network first, cache only when offline.
// Bump CACHE whenever the file list changes.
const CACHE = 'runner-v16';
const FILES = [
  './',
  'index.html',
  'manifest.webmanifest',
  'vendor/three.module.min.js',
  'vendor/postprocessing.min.js',
  'vendor/GLTFLoader.js',
  'vendor/BufferGeometryUtils.js',
  'vendor/SkeletonUtils.js',
  'js/main.js',
  'js/config.js',
  'js/patterns.js',
  'js/courier.js',
  'js/courier-placeholder.js',
  'js/input.js',
  'js/v2/gfx.js',
  'js/v2/geo.js',
  'js/v2/mat.js',
  'js/v2/models.js',
  'js/v2/models2.js',
  'js/v2/world.js',
  'js/v2/entities.js',
  'js/v2/crowd.js',
  'js/v2/fx.js',
  'js/v2/powers.js',
  'js/v2/face.js',
  'js/v2/home.js',
  'assets/courier.glb',
  'assets/crowd/crowd-anim.glb',
  'assets/crowd/person-k1.glb',
  'assets/crowd/person-m1.glb',
  'assets/crowd/person-m2.glb',
  'assets/crowd/person-o1.glb',
  'assets/crowd/person-w1.glb',
  'assets/crowd/person-w2.glb',
  'assets/tex/fabric.jpg',
  'assets/tex/floor_color.jpg',
  'assets/tex/marble.jpg',
  'assets/tex/metal.jpg',
  'assets/tex/oak.jpg',
  'assets/tex/plaster.jpg',
  'assets/tex/woodwall.jpg',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png'
];

// The code and the small files are fetched first, all together. The heavy files (models, textures) follow one at a
// time, the courier model last. On a first visit and right after an update the page is downloading the same files
// itself; a second copy of all of them at once took so much of a weak connection that the page's own courier model
// arrived too late.
self.addEventListener('install', (e) => {
  const fresh = (f) => new Request(f, { cache: 'reload' });
  const heavy = (f) => /\.(glb|jpg)$/.test(f);
  const last = 'assets/courier.glb';
  e.waitUntil(caches.open(CACHE).then(async (c) => {
    await c.addAll(FILES.filter((f) => !heavy(f)).map(fresh));
    for (const f of FILES.filter((f) => heavy(f) && f !== last)) await c.add(fresh(f));
    await c.add(fresh(last));
  }).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('runner-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      // Network first (so a new version always shows up at once, never a mix of old and new files),
      // with the cache as the fallback when there is no connection.
      const fresh = await fetch(req, { cache: 'no-store' })
        .then((res) => {
          if (res && res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => null);
      if (fresh) return fresh;
      const cached = await cache.match(req, { ignoreSearch: true });
      if (cached) return cached;
      // only a page falls back to index.html; a missing model or script must fail as such (the game tries the model again)
      return (req.mode === 'navigate' && (await cache.match('index.html'))) || Response.error();
    })
  );
});
