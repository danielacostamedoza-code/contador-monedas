/*
 * Service worker: guarda la app y OpenCV en el celular para que funcione sin internet
 * y cargue al instante. Estrategia: primero caché, y en segundo plano se actualiza.
 */
const VERSION = 'contador-v4';
const ARCHIVOS = [
  './',
  'index.html',
  'css/estilos.css',
  'js/app.js',
  'js/clasificador.js',
  'js/estabilizador.js',
  'js/worker-detector.js',
  'js/worker-ia.js',
  'vendor/ort/ort.wasm.min.js',
  'vendor/ort/ort-wasm-simd-threaded.mjs',
  'vendor/ort/ort-wasm-simd-threaded.wasm',
  'modelo/monedas.onnx',
  'vendor/opencv.js',
  'visor.html',
  'css/visor.css',
  'js/visor.js',
  'js/enlace.js',
  'vendor/peerjs.min.js',
  'manifest.webmanifest',
  'icons/icono.svg',
];

self.addEventListener('install', (ev) => {
  ev.waitUntil(
    caches.open(VERSION).then(async (cache) => {
      // Uno por uno: si un archivo falla, los demás igual quedan guardados.
      await Promise.all(ARCHIVOS.map((a) => cache.add(a).catch((e) => console.warn('[sw] no se guardó', a, e))));
      await self.skipWaiting();
    }),
  );
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil(
    caches.keys()
      .then((claves) => Promise.all(claves.filter((c) => c !== VERSION).map((c) => caches.delete(c))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (ev) => {
  if (ev.request.method !== 'GET' || new URL(ev.request.url).origin !== self.location.origin) return;
  ev.respondWith(
    caches.open(VERSION).then(async (cache) => {
      const guardada = await cache.match(ev.request, { ignoreSearch: true });
      const deRed = fetch(ev.request)
        .then((resp) => {
          if (resp && resp.ok) cache.put(ev.request, resp.clone()).catch(() => {});
          return resp;
        })
        .catch(() => null);
      if (guardada) {
        ev.waitUntil(deRed);
        return guardada;
      }
      const resp = await deRed;
      return resp || new Response('Sin conexión y sin copia guardada.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }),
  );
});
