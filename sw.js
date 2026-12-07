/*
 * Service worker: guarda la app en el celular para que funcione sin internet.
 * Estrategia:
 *  - Código y páginas (html, js, css): primero la red, con tiempo límite; si no hay red o tarda,
 *    se usa la copia guardada. Así el celular siempre corre la versión publicada.
 *  - Archivos pesados (modelo, OpenCV, WebAssembly): primero la copia guardada. Se vuelven a bajar
 *    completos cada vez que cambia VERSION (al instalar el service worker nuevo).
 * Al publicar un cambio de modelo o de código, sube VERSION.
 */
const VERSION = 'contador-v11';
const ESPERA_RED_MS = 3500;
const PESADOS = /\.(onnx|wasm|mjs)$|vendor\/opencv\.js$|vendor\/peerjs\.min\.js$/;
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
      await Promise.all(ARCHIVOS.map((a) => cache.add(new Request(a, { cache: 'reload' })).catch((e) => console.warn('[sw] no se guardó', a, e))));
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

self.addEventListener('message', (ev) => {
  const datos = ev.data || {};
  if (datos.tipo === 'version' && ev.source) ev.source.postMessage({ tipo: 'version', version: VERSION });
});

/** Pide a la red con tiempo límite; nunca lanza error (devuelve null si falla). */
function deLaRed(peticion, cache, limiteMs) {
  const descarga = fetch(peticion)
    .then((resp) => {
      if (resp && resp.ok) cache.put(peticion, resp.clone()).catch(() => {});
      return resp && resp.ok ? resp : null;
    })
    .catch(() => null);
  if (!limiteMs) return { rapida: descarga, completa: descarga };
  const rapida = Promise.race([descarga, new Promise((r) => setTimeout(() => r(null), limiteMs))]);
  return { rapida, completa: descarga };
}

const sinConexion = () => new Response('Sin conexión y sin copia guardada.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

self.addEventListener('fetch', (ev) => {
  if (ev.request.method !== 'GET' || new URL(ev.request.url).origin !== self.location.origin) return;
  const pesado = PESADOS.test(new URL(ev.request.url).pathname);
  ev.respondWith(
    caches.open(VERSION).then(async (cache) => {
      const guardada = await cache.match(ev.request, { ignoreSearch: true });
      if (pesado) {
        if (guardada) return guardada;
        return (await deLaRed(ev.request, cache).completa) || sinConexion();
      }
      // Código: red primero. Si la red tarda, se sirve la copia y la descarga sigue para la próxima vez.
      const red = deLaRed(ev.request, cache, guardada ? ESPERA_RED_MS : 0);
      const resp = await red.rapida;
      if (resp) return resp;
      if (guardada) {
        ev.waitUntil(red.completa);
        return guardada;
      }
      return (await red.completa) || sinConexion();
    }),
  );
});
