// Service Worker base para soporte PWA e instalación en EdiFlow
// En Sprint 1 no se implementa soporte offline (requerirá estrategia de cache para Next.js en sprints posteriores)

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  // Atender solo las peticiones del mismo origen de la app.
  // Cualquier llamada cross-origin (APIs externas, Supabase, backend en otro dominio o puerto)
  // se deja pasar directamente a la red sin ser interceptada por el Service Worker.
  if (new URL(event.request.url).origin !== self.location.origin) {
    return;
  }

  // En Sprint 1 no se implementa almacenamiento offline; todas las peticiones van directo a la red.
  event.respondWith(fetch(event.request));
});
