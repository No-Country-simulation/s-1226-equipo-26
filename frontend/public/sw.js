// Service Worker básico para soporte PWA de EdiFlow
const CACHE_NAME = 'ediflow-v1';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cacheName) => {
          if (cacheName !== CACHE_NAME) {
            return caches.delete(cacheName);
          }
        }),
      );
    }),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  // Las llamadas a la API se atienden siempre por red
  if (event.request.url.includes('/api') || event.request.url.includes(':3001')) {
    return;
  }

  // Estrategia Network-First con fallback a cache
  event.respondWith(
    fetch(event.request).catch(() => {
      return caches.match(event.request);
    }),
  );
});
