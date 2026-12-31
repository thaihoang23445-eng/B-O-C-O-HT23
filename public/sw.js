const CACHE_NAME = 'ql-don-dat-hang-v127-sync-tiktok-kpi-on-summary';
const ASSET_CACHE_NAME = 'ht23-assets-immutable-v1';
const MAX_IMMUTABLE_ASSETS = 90;
const APP_SHELL_ASSETS = [
  '/manifest.json?v=2',
  '/icon.svg?v=2',
  '/apple-touch-icon.png?v=2',
  '/icons/icon-192x192.png?v=2',
  '/icons/icon-512x512.png?v=2',
];

function extractEntryAssetsFromHtml(html) {
  const urls = new Set();
  const re = /(?:src|href)=["'](\/assets\/[^"']+\.(?:js|css))["']/g;
  let match;
  while ((match = re.exec(html)) !== null) {
    if (match[1]) urls.add(match[1]);
  }
  return Array.from(urls);
}

async function pruneImmutableAssetCache(assetCache) {
  try {
    const keys = await assetCache.keys();
    if (keys.length <= MAX_IMMUTABLE_ASSETS) return;
    const toDelete = keys.slice(0, keys.length - MAX_IMMUTABLE_ASSETS);
    await Promise.all(toDelete.map((req) => assetCache.delete(req)));
  } catch {
    // ignore pruning errors
  }
}

async function areAllEntryAssetsCached(assetCache, html) {
  const assets = extractEntryAssetsFromHtml(html);
  if (assets.length === 0) return false;
  const checks = await Promise.all(
    assets.map(async (assetUrl) => {
      const hit = await assetCache.match(assetUrl);
      if (!hit || !hit.ok) return false;
      const ct = hit.headers.get('content-type') || '';
      return !ct.includes('text/html');
    })
  );
  return checks.every(Boolean);
}

async function atomicallyCacheHtmlAndAssets(html) {
  if (!html || html.includes('/@vite/client') || !html.includes('id="root"')) {
    return false;
  }
  const assets = extractEntryAssetsFromHtml(html);
  if (assets.length === 0) return false;

  const [shellCache, assetCache] = await Promise.all([
    caches.open(CACHE_NAME),
    caches.open(ASSET_CACHE_NAME),
  ]);
  const results = await Promise.all(
    assets.map(async (assetUrl) => {
      const existing = await assetCache.match(assetUrl);
      if (existing && existing.ok && !(existing.headers.get('content-type') || '').includes('text/html')) {
        return true;
      }
      try {
        const res = await fetch(assetUrl, { cache: 'no-cache' });
        const ct = res.headers.get('content-type') || '';
        if (res && res.ok && !ct.includes('text/html')) {
          await assetCache.put(assetUrl, res.clone());
          return true;
        }
        return false;
      } catch {
        return false;
      }
    })
  );

  // Only swap cached /index.html once EVERY single JS/CSS asset it needs is safely in Cache Storage
  if (results.every(Boolean)) {
    await shellCache.put(
      '/index.html',
      new Response(html, {
        status: 200,
        statusText: 'OK',
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      })
    );
    void pruneImmutableAssetCache(assetCache);
    return true;
  }
  return false;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_ASSETS).catch(() => {}))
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
            .filter((key) => key !== CACHE_NAME && key !== ASSET_CACHE_NAME)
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

  // Atomic Verified Cache-First + Background Revalidate for HTML navigations:
  // Serves cached HTML in 0ms ONLY when 100% of its referenced /assets/*.js & *.css are verified cached,
  // while silently pre-downloading any newer build in the background for the next open.
  if (request.mode === 'navigate') {
    const isForceBypass = url.searchParams.has('_r');
    event.respondWith(
      (async () => {
        const [shellCache, assetCache] = await Promise.all([
          caches.open(CACHE_NAME),
          caches.open(ASSET_CACHE_NAME),
        ]);

        if (!isForceBypass) {
          const cachedHtml = await shellCache.match('/index.html');
          if (cachedHtml && cachedHtml.ok) {
            try {
              const cachedText = await cachedHtml.clone().text();
              const isCompletePair = await areAllEntryAssetsCached(assetCache, cachedText);
              if (isCompletePair) {
                // Background silent update: download new HTML + all new assets before atomically swapping
                event.waitUntil(
                  fetch(request, { cache: 'no-store' })
                    .then((netRes) => (netRes && netRes.ok ? netRes.text() : ''))
                    .then((freshHtml) => {
                      if (freshHtml && freshHtml !== cachedText) {
                        return atomicallyCacheHtmlAndAssets(freshHtml);
                      }
                      return false;
                    })
                    .catch(() => false)
                );
                return cachedHtml;
              }
            } catch {
              // Fall through to fresh network fetch
            }
          }
        }

        try {
          const response = await fetch(request, { cache: 'no-store' });
          if (response && response.ok) {
            const copy = response.clone();
            event.waitUntil(
              copy
                .text()
                .then((html) => atomicallyCacheHtmlAndAssets(html))
                .catch(() => false)
            );
          }
          return response;
        } catch {
          const fallbackHtml = await shellCache.match('/index.html');
          return fallbackHtml || Response.error();
        }
      })()
    );
    return;
  }

  // Cache-first for Vite content-hashed immutable bundles in /assets/* (0ms instant load across deploys)
  if (isSameOrigin && url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(ASSET_CACHE_NAME).then(async (assetCache) => {
        const cached = await assetCache.match(request);
        if (cached) {
          const cachedType = cached.headers.get('content-type') || '';
          if (!cachedType.includes('text/html')) {
            return cached;
          }
        }
        try {
          const response = await fetch(request, { cache: 'no-cache' });
          const contentType = response.headers.get('content-type') || '';
          const isValidAsset = response && response.ok && !contentType.includes('text/html');
          if (isValidAsset) {
            const copy = response.clone();
            assetCache.put(request, copy).catch(() => {});
          } else if (response && response.status === 404) {
            caches.open(CACHE_NAME).then((cache) => {
              cache.delete('/index.html').catch(() => {});
              cache.delete('/').catch(() => {});
            });
          }
          return response;
        } catch {
          return cached || Response.error();
        }
      })
    );
    return;
  }

  // Network-first for non-hashed JS/CSS on same origin with validation against stale 404/HTML responses
  if (isSameOrigin && (url.pathname.endsWith('.js') || url.pathname.endsWith('.css'))) {
    event.respondWith(
      fetch(request, { cache: 'no-cache' })
        .then(async (response) => {
          const contentType = response.headers.get('content-type') || '';
          const isValidAsset = response && response.ok && !contentType.includes('text/html');
          if (isValidAsset) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
            return response;
          }
          const cached = await caches.match(request);
          return cached || response;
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

self.addEventListener('push', (event) => {
  let data = {
    title: 'HT23 · Hoạt động mới',
    body: 'Có nhân viên vừa cập nhật dữ liệu trên hệ thống.',
    tag: `ht23-push-${Date.now()}`,
    url: '/',
    module: 'home',
  };

  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        data = {
          title: typeof parsed.title === 'string' && parsed.title ? parsed.title : data.title,
          body: typeof parsed.body === 'string' && parsed.body ? parsed.body : data.body,
          tag: typeof parsed.tag === 'string' && parsed.tag ? parsed.tag : data.tag,
          url: typeof parsed.url === 'string' && parsed.url ? parsed.url : '/',
          module: typeof parsed.module === 'string' && parsed.module ? parsed.module : 'home',
        };
      }
    }
  } catch {
    try {
      const text = event.data ? event.data.text() : '';
      if (text) data.body = text;
    } catch {
      // ignore malformed push payload
    }
  }

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/icons/icon-192x192.png?v=2',
      badge: '/icons/icon-192x192.png?v=2',
      tag: data.tag,
      renotify: true,
      silent: false,
      timestamp: Date.now(),
      vibrate: [180, 80, 180],
      data: {
        url: data.url,
        module: data.module,
      },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = event.notification.data || {};
  const targetUrl = typeof notifData.url === 'string' && notifData.url.startsWith('/')
    ? notifData.url
    : '/';
  const targetModule = typeof notifData.module === 'string' ? notifData.module : 'home';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((windowClients) => {
        for (const client of windowClients) {
          if (client.url.startsWith(self.location.origin) && 'focus' in client) {
            client.postMessage({
              type: 'HT23_NOTIFICATION_CLICK',
              module: targetModule,
              url: targetUrl,
            });
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keyRes = await fetch('/api/push/vapid-public-key', { cache: 'no-store' });
        if (!keyRes.ok) return;
        const keyData = await keyRes.json();
        const publicKey = typeof keyData?.publicKey === 'string' ? keyData.publicKey.trim() : '';
        if (!publicKey) return;

        const padding = '='.repeat((4 - (publicKey.length % 4)) % 4);
        const base64 = (publicKey + padding).replace(/-/g, '+').replace(/_/g, '/');
        const raw = atob(base64);
        const appKey = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) appKey[i] = raw.charCodeAt(i);

        await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: appKey,
        });

        const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const client of clients) {
          client.postMessage({ type: 'HT23_PUSH_SUB_CHANGED' });
        }
      } catch {
        // Client will re-sync on next app open
      }
    })()
  );
});


