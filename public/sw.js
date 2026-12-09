const CACHE_NAME = 'ql-don-dat-hang-v44-qr-model1-auto-google';
const AUTH_SCRIPT_ID = 'AKfycbypko2WKEuawMVzSkSiZy9d2CDrNc6Eq_iUbmfOGxo0NcZESDef9tTG2ZTSuZLD3GJT';
const APP_SHELL_ASSETS = [
  '/manifest.json',
  '/icon.svg',
  '/apple-touch-icon.png',
  '/icons/icon-192x192.png',
  '/icons/icon-512x512.png',
  '/wasm/zxing_reader.wasm',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Never intercept non-GET requests (login, CRUD, Google Apps Script POSTs)
  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);

  // Skip non-http(s) schemes
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return;
  }

  const isSameOrigin = url.origin === self.location.origin;

  // Never cache backend API routes, Firebase Auth/Firestore endpoints, or Vite dev modules
  if (
    isSameOrigin &&
    (url.pathname.startsWith('/api/') ||
      url.pathname.startsWith('/__/auth/') ||
      url.pathname.startsWith('/__/firebase/') ||
      url.pathname === '/firebase-applet-config.json' ||
      url.pathname.startsWith('/src/') ||
      url.pathname.startsWith('/@') ||
      url.pathname.startsWith('/node_modules/') ||
      url.pathname === '/sw.js')
  ) {
    return;
  }

  // Never intercept Firebase Auth / Firestore / Google OAuth domains
  if (
    url.hostname.endsWith('.firebaseapp.com') ||
    url.hostname.endsWith('.googleapis.com') ||
    url.hostname === 'accounts.google.com' ||
    url.hostname === 'apis.google.com'
  ) {
    return;
  }

  // Never cache the Auth Apps Script endpoint so authentication status is always live
  if (url.href.includes(AUTH_SCRIPT_ID)) {
    return;
  }

  // Network-first for Google Apps Script API calls with offline cache fallback
  if (
    url.hostname.includes('script.google.com') ||
    url.hostname.includes('script.googleusercontent.com')
  ) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // Network-first for HTML navigations so mobile PWA always gets latest app & login screen
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request, { cache: 'no-cache' })
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/index.html', copy));
          }
          return response;
        })
        .catch(() =>
          caches.match('/index.html').then((cached) => cached || caches.match('/'))
        )
    );
    return;
  }

  // Network-first for JS/CSS bundles on same origin so updates appear immediately on mobile
  if (
    isSameOrigin &&
    (url.pathname.startsWith('/assets/') ||
      url.pathname.endsWith('.js') ||
      url.pathname.endsWith('.css'))
  ) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // Cache-first for static icons & Google Fonts
  const isGoogleFonts =
    url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';

  if (isSameOrigin || isGoogleFonts) {
    event.respondWith(
      caches.match(request).then((cachedResponse) => {
        const networkFetch = fetch(request)
          .then((networkResponse) => {
            if (
              networkResponse &&
              (networkResponse.ok || networkResponse.type === 'opaque')
            ) {
              const copy = networkResponse.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
            }
            return networkResponse;
          })
          .catch(() => cachedResponse);

        return cachedResponse || networkFetch;
      })
    );
  }
});
