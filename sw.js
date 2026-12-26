// =============================================================================
// LeadTrack Service Worker (PWA Shell + Safe Updates + Logout Cache Clear)
// Uses relative ./ paths so it works both at domain root (Vercel) and subpaths
// (e.g. GitHub Pages /LeadTrack-Project/ or local subfolder servers).
// Rules:
//   - Caches static app shell for fast installable offline startup
//   - NEVER touches IndexedDB (so unsynced offline leads are ALWAYS preserved!)
//   - NEVER caches cross-origin Supabase API responses or auth tokens
//   - Responds to CLEAR_CUSTOMER_CACHE message on logout
// =============================================================================

const STATIC_CACHE = 'leadtrack-static-v2';

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './dashboard.html',
  './offline.html',
  './manifest.webmanifest',
  './assets/icons/icon.svg',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-512.png',
  './css/variables.css',
  './css/base.css',
  './css/auth.css',
  './css/layout.css',
  './css/components.css',
  './js/file-guard.js',
  './js/config.js',
  './js/constants.js',
  './js/utils.js',
  './js/db-offline.js',
  './js/supabase-client.js',
  './js/auth.js',
  './js/api.js',
  './js/sync.js',
  './js/charts.js',
  './js/ui.js',
  './js/login-page.js',
  './js/app.js',
  './js/views/dashboard-view.js',
  './js/views/leads-view.js',
  './js/views/meetings-view.js',
  './js/views/targets-view.js',
  './js/views/team-view.js',
  './js/views/admin-view.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) =>
      Promise.allSettled(
        APP_SHELL_ASSETS.map((asset) => cache.add(new URL(asset, self.registration.scope).href))
      )
    )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('leadtrack-') && key !== STATIC_CACHE)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const type = event.data?.type;
  if (type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (type === 'CLEAR_CUSTOMER_CACHE') {
    event.waitUntil(
      caches.keys().then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('leadtrack-runtime-') || k.startsWith('leadtrack-api-'))
            .map((k) => caches.delete(k))
        )
      )
    );
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Never intercept Supabase API/Auth/Edge Function calls or third-party requests
  if (url.origin !== self.location.origin) {
    return;
  }

  // Navigation requests: network-first, fallback to cached page or offline.html
  if (req.mode === 'navigate') {
    const dashUrl = new URL('./dashboard.html', self.registration.scope);
    const indexUrl = new URL('./index.html', self.registration.scope);
    const offlineUrl = new URL('./offline.html', self.registration.scope);

    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() =>
          caches.match(req)
            .then((cached) => cached || caches.match(url.pathname === dashUrl.pathname ? dashUrl.href : indexUrl.href))
            .then((fallback) => fallback || caches.match(offlineUrl.href))
        )
    );
    return;
  }

  // Static app shell assets: stale-while-revalidate for speed + fresh updates
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkPromise = fetch(req)
        .then((res) => {
          if (res && res.status === 200 && res.type === 'basic') {
            const copy = res.clone();
            caches.open(STATIC_CACHE).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkPromise;
    })
  );
});
