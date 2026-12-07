/*
 * Worker de detección con IA (modelo YOLO entrenado con monedas mexicanas, en ONNX).
 * Reconoce cada moneda por su diseño, así que no depende del tamaño ni de la calibración.
 * Si este worker no logra cargar, app.js cambia solo al modo de respaldo (OpenCV).
 */
/* global ort */
'use strict';

const MODELO = '../modelo/monedas.onnx';
const CLASES = ['1', '2', '5', '10'];   // mismo orden que en el entrenamiento
const LADO = 512;                        // tamaño de entrada del modelo
const CONF_MIN = 0.5;                    // más alto = menos objetos confundidos con monedas
const PROPORCION_MAX = 1.6;              // una moneda (aun inclinada) es casi tan ancha como alta
const TAM_REL_MIN = 0.5, TAM_REL_MAX = 2.0; // tamaño permitido respecto a la mediana de la escena
const IOU_NMS = 0.45;

let sesion = null;

function avisar(tipo, datos) {
  self.postMessage({ tipo, ...(datos || {}) });
}

async function cargar() {
  self.importScripts('../vendor/ort/ort.wasm.min.js');
  ort.env.wasm.wasmPaths = new URL('../vendor/ort/', self.location.href).href;
  ort.env.wasm.numThreads = 1;           // los hilos requieren aislamiento entre orígenes; 1 hilo funciona en todos lados
  let ultimoError = null;
  // Reintento: una red inestable puede cortar la descarga del modelo.
  for (let intento = 0; intento < 3; intento++) {
    try {
      sesion = await ort.InferenceSession.create(MODELO, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
      return;
    } catch (e) {
      ultimoError = e;
      await new Promise((r) => setTimeout(r, 800 * (intento + 1)));
    }
  }
  throw ultimoError || new Error('No se pudo cargar el modelo');
}

cargar()
  .then(() => avisar('listo', { modo: 'ia' }))
  .catch((e) => avisar('error-fatal', { mensaje: 'IA no disponible: ' + (e && e.message ? e.message : e) }));

/** Redimensiona con bandas (letterbox) y convierte a tensor NCHW en 0..1. */
function preparar(pixeles, ancho, alto) {
  const esc = Math.min(LADO / ancho, LADO / alto);
  const nw = Math.round(ancho * esc);
  const nh = Math.round(alto * esc);
  const dx = Math.floor((LADO - nw) / 2);
  const dy = Math.floor((LADO - nh) / 2);
  const datos = new Float32Array(3 * LADO * LADO).fill(114 / 255);
  const plano = LADO * LADO;
  // Muestreo bilineal simple: suficiente y sin depender de canvas en el worker.
  for (let y = 0; y < nh; y++) {
    const sy = Math.min(alto - 1, (y + 0.5) / esc - 0.5);
    const y0 = Math.max(0, Math.floor(sy));
    const y1 = Math.min(alto - 1, y0 + 1);
    const fy = Math.max(0, sy - y0);
    for (let x = 0; x < nw; x++) {
      const sx = Math.min(ancho - 1, (x + 0.5) / esc - 0.5);
      const x0 = Math.max(0, Math.floor(sx));
      const x1 = Math.min(ancho - 1, x0 + 1);
      const fx = Math.max(0, sx - x0);
      const i00 = (y0 * ancho + x0) * 4, i01 = (y0 * ancho + x1) * 4;
      const i10 = (y1 * ancho + x0) * 4, i11 = (y1 * ancho + x1) * 4;
      const o = (y + dy) * LADO + (x + dx);
      for (let c = 0; c < 3; c++) {
        const v = (pixeles[i00 + c] * (1 - fx) + pixeles[i01 + c] * fx) * (1 - fy) +
                  (pixeles[i10 + c] * (1 - fx) + pixeles[i11 + c] * fx) * fy;
        datos[c * plano + o] = v / 255;
      }
    }
  }
  return { tensor: new ort.Tensor('float32', datos, [1, 3, LADO, LADO]), esc, dx, dy };
}

function iou(a, b) {
  const x0 = Math.max(a.x0, b.x0), y0 = Math.max(a.y0, b.y0);
  const x1 = Math.min(a.x1, b.x1), y1 = Math.min(a.y1, b.y1);
  const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  const ua = (a.x1 - a.x0) * (a.y1 - a.y0) + (b.x1 - b.x0) * (b.y1 - b.y0) - inter;
  return ua > 0 ? inter / ua : 0;
}

/** Salida YOLO: [1, 4 + clases, N]. Se filtra por confianza y se aplica NMS. */
function decodificar(salida, prep, ancho, alto) {
  const [, filas, n] = salida.dims;
  const d = salida.data;
  const nc = filas - 4;
  const cajas = [];
  for (let i = 0; i < n; i++) {
    let mejor = 0, clase = -1;
    for (let c = 0; c < nc; c++) {
      const s = d[(4 + c) * n + i];
      if (s > mejor) { mejor = s; clase = c; }
    }
    if (mejor < CONF_MIN || clase < 0 || clase >= CLASES.length) continue;
    const cx = (d[i] - prep.dx) / prep.esc;
    const cy = (d[n + i] - prep.dy) / prep.esc;
    const w = d[2 * n + i] / prep.esc;
    const h = d[3 * n + i] / prep.esc;
    const puntajes = {};
    for (let c = 0; c < CLASES.length; c++) puntajes[CLASES[c]] = d[(4 + c) * n + i];
    cajas.push({ x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2, cx, cy, w, h, conf: mejor, clase, puntajes });
  }
  cajas.sort((a, b) => b.conf - a.conf);
  const elegidas = [];
  for (const c of cajas) {
    // NMS sin distinguir clase: dos monedas no ocupan el mismo lugar.
    if (elegidas.every((e) => iou(e, c) < IOU_NMS)) elegidas.push(c);
    if (elegidas.length >= 200) break;
  }
  const dentro = elegidas.filter((c) => c.cx >= 0 && c.cy >= 0 && c.cx <= ancho && c.cy <= alto &&
    Math.max(c.w, c.h) / Math.max(1e-6, Math.min(c.w, c.h)) <= PROPORCION_MAX);
  return filtrarPorTamano(dentro)
    .map((c) => ({ x: c.cx, y: c.cy, radio: (c.w + c.h) / 4, id: CLASES[c.clase], confianza: c.conf, puntajes: c.puntajes }));
}

/**
 * Las monedas de una misma escena miden parecido (de 21 a 28 mm). Una detección mucho más
 * grande o más chica que la mediana casi siempre es otro objeto redondo y se descarta.
 */
function filtrarPorTamano(cajas) {
  if (cajas.length < 3) return cajas;
  const tams = cajas.map((c) => (c.w + c.h) / 2).sort((a, b) => a - b);
  const mediana = tams[Math.floor(tams.length / 2)];
  return cajas.filter((c) => {
    const rel = (c.w + c.h) / 2 / mediana;
    return rel >= TAM_REL_MIN && rel <= TAM_REL_MAX;
  });
}

self.onmessage = async (ev) => {
  const msg = ev.data || {};
  if (msg.tipo === 'ping') return avisar('pong', { listo: !!sesion });
  if (msg.tipo !== 'detectar') return;
  if (!sesion) return avisar('resultado', { id: msg.id, error: 'aun-no-listo' });
  const t0 = performance.now();
  try {
    const pix = new Uint8ClampedArray(msg.pixeles);
    const prep = preparar(pix, msg.ancho, msg.alto);
    const nombreEntrada = sesion.inputNames[0];
    const res = await sesion.run({ [nombreEntrada]: prep.tensor });
    const salida = res[sesion.outputNames[0]];
    const monedas = decodificar(salida, prep, msg.ancho, msg.alto);
    avisar('resultado', { id: msg.id, monedas, escala: null, calibrada: false, modo: 'ia', ms: performance.now() - t0 });
  } catch (e) {
    avisar('resultado', { id: msg.id, error: String(e && e.message ? e.message : e) });
  }
};
