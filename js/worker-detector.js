/*
 * Worker de detección (modo clásico con OpenCV.js).
 * Corre fuera del hilo principal para que la interfaz nunca se congele.
 * Si este worker se cae o se cuelga, app.js lo reinicia solo.
 */
/* global cv, Clasificador */
'use strict';

let listo = false;

function avisar(tipo, datos) {
  self.postMessage({ tipo, ...(datos || {}) });
}

try {
  self.importScripts('clasificador.js');
  self.importScripts('../vendor/opencv.js');
} catch (e) {
  avisar('error-fatal', { mensaje: 'No se pudo cargar OpenCV: ' + (e && e.message ? e.message : e) });
}

// OpenCV.js puede exponerse como objeto ya listo, como promesa o con onRuntimeInitialized,
// según la versión. Se aceptan las tres formas y se vigila con un tiempo límite.
function esperarOpenCV(limiteMs) {
  return new Promise((resolver, rechazar) => {
    const inicio = Date.now();
    let hecho = false;
    const terminar = (m) => {
      if (hecho) return;
      hecho = true;
      // El módulo de Emscripten tiene .then: si se resuelve una promesa con él, la promesa
      // lo "adopta" y entra en un bucle infinito. Se quita .then y se resuelve sin valor.
      try { delete m.then; } catch (_) { /* propiedad fija */ }
      self.cv = m;
      resolver();
    };
    const c = self.cv;
    if (!c) return rechazar(new Error('OpenCV no se definió'));
    if (c.Mat) return terminar(c);
    if (typeof c.then === 'function') {
      // Emscripten devuelve un "thenable" sin .catch: se usa then(ok, error).
      try {
        c.then(
          (m) => {
            // Se quita .then para que el módulo no se resuelva a sí mismo en bucle.
            if (m && m.Mat) {
              try { delete m.then; } catch (_) { /* propiedad fija */ }
              terminar(m);
            }
          },
          () => {},
        );
      } catch (_) {
        /* se cubre con onRuntimeInitialized o el sondeo */
      }
    }
    try {
      c.onRuntimeInitialized = () => terminar(c);
    } catch (_) {
      /* objeto congelado: se cubre con el sondeo */
    }
    const sondeo = setInterval(() => {
      if (hecho) return clearInterval(sondeo);
      if (self.cv && self.cv.Mat) {
        clearInterval(sondeo);
        terminar(self.cv);
      } else if (Date.now() - inicio > limiteMs) {
        clearInterval(sondeo);
        rechazar(new Error('OpenCV tardó demasiado en iniciar'));
      }
    }, 100);
  });
}

if (!self.cv) {
  avisar('error-fatal', { mensaje: 'OpenCV no quedó disponible en el detector' });
} else {
  esperarOpenCV(30000)
    .then(() => {
      listo = true;
      avisar('listo');
    })
    .catch((e) => avisar('error-fatal', { mensaje: e.message }));
}

function colorPromedio(hsv, mascara) {
  const m = cv.mean(hsv, mascara);
  return { h: m[0], s: m[1], v: m[2] };
}

function buscarCirculos(gris, param2, ancho, alto) {
  const corto = Math.min(ancho, alto);
  const minR = Math.max(6, Math.round(corto * 0.018));
  const maxR = Math.round(corto * 0.3);
  const circulos = new cv.Mat();
  try {
    cv.HoughCircles(gris, circulos, cv.HOUGH_GRADIENT, 1.2, minR * 2, 110, param2, minR, maxR);
    const lista = [];
    for (let i = 0; i < circulos.cols; i++) {
      lista.push({ x: circulos.data32F[i * 3], y: circulos.data32F[i * 3 + 1], radio: circulos.data32F[i * 3 + 2] });
    }
    return lista;
  } finally {
    circulos.delete();
  }
}

function detectar(datos) {
  const { ancho, alto, pixeles } = datos;
  // Todo Mat creado se libera en finally: OpenCV.js no tiene recolector de basura
  // y una fuga aquí agotaría la memoria del celular en pocos minutos.
  const mats = [];
  const nuevo = (m) => (mats.push(m), m);
  try {
    const rgba = nuevo(cv.matFromImageData(new ImageData(new Uint8ClampedArray(pixeles), ancho, alto)));
    const gris = nuevo(new cv.Mat());
    cv.cvtColor(rgba, gris, cv.COLOR_RGBA2GRAY);
    cv.medianBlur(gris, gris, 5);
    const rgb = nuevo(new cv.Mat());
    cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
    const hsv = nuevo(new cv.Mat());
    cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV);

    // Redundancia: si la primera pasada no encuentra nada, se intenta con un umbral más permisivo.
    let circulos = buscarCirculos(gris, 32, ancho, alto);
    if (!circulos.length) circulos = buscarCirculos(gris, 24, ancho, alto);

    const mascara = nuevo(cv.Mat.zeros(alto, ancho, cv.CV_8UC1));
    const blanco = new cv.Scalar(255);
    const negro = new cv.Scalar(0);
    const monedas = [];
    for (const c of circulos) {
      const centro = new cv.Point(Math.round(c.x), Math.round(c.y));
      mascara.setTo(negro);
      cv.circle(mascara, centro, Math.max(2, Math.round(c.radio * 0.4)), blanco, -1);
      const colorCentro = colorPromedio(hsv, mascara);
      mascara.setTo(negro);
      cv.circle(mascara, centro, Math.round(c.radio * 0.9), blanco, -1);
      cv.circle(mascara, centro, Math.round(c.radio * 0.72), negro, -1);
      const colorAnillo = colorPromedio(hsv, mascara);
      monedas.push({ ...c, centro: colorCentro, anillo: colorAnillo });
    }
    return monedas;
  } finally {
    for (const m of mats) {
      try {
        m.delete();
      } catch (_) {
        /* ya liberado */
      }
    }
  }
}

self.onmessage = (ev) => {
  const msg = ev.data || {};
  if (msg.tipo === 'ping') return avisar('pong', { listo });
  if (msg.tipo !== 'detectar') return;
  if (!listo) return avisar('resultado', { id: msg.id, error: 'aun-no-listo' });
  const t0 = performance.now();
  try {
    const crudas = detectar(msg);
    const res = Clasificador.clasificar(crudas, {
      escalaCalibrada: msg.escalaCalibrada,
      escalaPrevia: msg.escalaPrevia,
    });
    avisar('resultado', { id: msg.id, ...res, crudas: crudas.length, ms: performance.now() - t0 });
  } catch (e) {
    avisar('resultado', { id: msg.id, error: String(e && e.message ? e.message : e) });
  }
};
