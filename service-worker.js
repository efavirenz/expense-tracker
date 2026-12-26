// App release and cache revision are independent; increment the cache revision when app-shell assets or SW behavior change.
const CACHE_PREFIX = 'expense-tracker-';
const CACHE_NAME = 'expense-tracker-v48';
const CORE_SHELL = [
  './',
  './index.html',
  './css/style.css',
  './js/theme-boot.js',
  './js/store.js',
  './js/calc.js',
  './js/rules.js',
  './js/nlp.js',
  './js/slip-ocr.js',
  './js/app.js',
  './js/sw-register.js',
  './manifest.json'
];
const OPTIONAL_SHELL = [
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png'
];
const APP_SHELL = CORE_SHELL.concat(OPTIONAL_SHELL);
const SHELL_REQUEST_URLS = new Set(APP_SHELL.map(url => new URL(url, self.location.href).href));

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      const corePromise = Promise.all(CORE_SHELL.map(url => cache.add(url)));
      const optionalPromise = Promise.all(OPTIONAL_SHELL.map(url =>
        cache.add(url).catch(error => {
          console.warn('Service worker failed to pre-cache optional asset:', url, error);
        })
      ));
      return Promise.all([corePromise, optionalPromise]);
    })
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map(key => caches.delete(key))))
  );
});

// Cache-First for immutable versioned APP_SHELL entries; Stale-While-Revalidate for lazy runtime assets.
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (
    event.request.cache === 'no-store' ||
    event.request.cache === 'reload' ||
    url.searchParams.has('probe') ||
    url.searchParams.has('cache-bust')
  ) {
    return;
  }

  const cachePromise = caches.open(CACHE_NAME).catch(error => {
    console.warn('Service worker cache open failed:', error);
    return null;
  });
  const cachedResponsePromise = cachePromise
    .then(cache => cache ? cache.match(event.request) : null)
    .catch(error => {
      console.warn('Service worker cache read failed:', error);
      return null;
    });

  if (SHELL_REQUEST_URLS.has(url.href)) {
    event.respondWith(cachedResponsePromise.then(cached => {
      if (cached) return cached;
      return fetch(event.request).catch(error => {
        console.warn('Service worker shell miss fetch failed:', error);
        return new Response('Offline', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      });
    }).catch(error => {
      console.warn('Service worker response failed:', error);
      return new Response('Offline', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    }));
    return;
  }

  const updatePromise = fetch(event.request)
    .then(networkResponse => {
      if (!(networkResponse && networkResponse.status === 200 && networkResponse.type !== 'opaque')) {
        return networkResponse;
      }
      return cachePromise.then(cache => {
        if (!cache) return networkResponse;
        return cache.put(event.request, networkResponse.clone()).then(
          () => networkResponse,
          cacheError => {
            console.warn('Service worker cache write failed:', cacheError);
            return networkResponse;
          }
        );
      });
    })
    .catch(error => {
      console.warn('Service worker revalidation failed:', error);
      return null;
    });

  event.waitUntil(updatePromise.then(() => undefined));
  event.respondWith(cachedResponsePromise.then(cached => {
    if (cached) return cached;
    return updatePromise.then(response => response || new Response('Offline', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    }));
  }).catch(error => {
    console.warn('Service worker response failed:', error);
    return new Response('Offline', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }));
});
