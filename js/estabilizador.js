/*
 * Estabilizador temporal: el total no debe "brincar" por un cuadro malo.
 * Guarda los últimos N conteos y usa la mediana de cada denominación.
 */
(function (raiz) {
  'use strict';

  function mediana(valores) {
    const v = [...valores].sort((a, b) => a - b);
    const n = v.length;
    if (!n) return 0;
    return n % 2 ? v[(n - 1) / 2] : Math.round((v[n / 2 - 1] + v[n / 2]) / 2);
  }

  function medianaExacta(valores) {
    const v = valores.filter((x) => isFinite(x)).sort((a, b) => a - b);
    const n = v.length;
    if (!n) return 0;
    return n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
  }

  class Estabilizador {
    constructor(ventana, ids) {
      this.ventana = Math.max(1, ventana || 7);
      this.ids = ids;
      this.historial = [];
    }

    agregar(conteo) {
      this.historial.push(conteo);
      if (this.historial.length > this.ventana) this.historial.shift();
      return this.actual();
    }

    actual() {
      const res = {};
      for (const id of this.ids) res[id] = mediana(this.historial.map((c) => c[id] || 0));
      return res;
    }

    reiniciar() {
      this.historial = [];
    }

    /** true si ya hay suficientes cuadros para confiar en el resultado. */
    estable() {
      return this.historial.length >= Math.ceil(this.ventana / 2);
    }
  }

  /**
   * Seguimiento por moneda: une cada detección con la misma moneda del cuadro anterior (por cercanía)
   * y decide su denominación por votación de los últimos cuadros, pesada por la confianza.
   * Así una lectura mala en un cuadro no cambia la moneda, y una detección que aparece en un solo
   * cuadro (reflejo, objeto en la orilla) no se cuenta.
   */
  class Seguimiento {
    constructor(op) {
      const o = op || {};
      this.ventana = o.ventana || 8;        // votos que se recuerdan por moneda
      this.minVistas = o.minVistas || 3;    // cuadros en que debe aparecer antes de contarse
      this.maxFaltas = o.maxFaltas || 3;    // cuadros seguidos sin verla antes de olvidarla
      this.distancia = o.distancia || 1.0;  // radios máximos de desplazamiento entre cuadros
      this.pistas = [];
      this.siguiente = 1;
    }

    reiniciar() { this.pistas = []; }

    /** El usuario dijo qué moneda es (al calibrar): se respeta mientras se siga viendo. */
    fijar(nPista, id) {
      const p = this.pistas.find((x) => x.n === nPista);
      if (p) p.fija = id;
      return !!p;
    }

    quitarFijas() { for (const p of this.pistas) p.fija = null; }

    /** Promedio de los puntajes de la IA por denominación (null si la IA no los dio). */
    static promedioPuntajes(votos) {
      const con = votos.filter((v) => v.puntajes);
      if (!con.length) return null;
      const r = {};
      for (const v of con) for (const id in v.puntajes) r[id] = (r[id] || 0) + v.puntajes[id] / con.length;
      return r;
    }

    static denominacion(votos) {
      const suma = {};
      for (const v of votos) suma[v.id] = (suma[v.id] || 0) + Math.max(0.05, v.confianza || 0);
      let mejor = null, max = -1, total = 0;
      for (const id in suma) { total += suma[id]; if (suma[id] > max) { max = suma[id]; mejor = id; } }
      return { id: mejor, acuerdo: total ? max / total : 0 };
    }

    /** Recibe las monedas de un cuadro y devuelve las monedas confirmadas, con su denominación votada. */
    actualizar(monedas) {
      const det = (monedas || []).filter((m) => m && isFinite(m.x) && isFinite(m.y) && m.radio > 0);
      // Pares posibles ordenados por distancia: se asigna primero lo más cercano (codicioso).
      const pares = [];
      this.pistas.forEach((p, i) => det.forEach((m, j) => {
        const d = Math.hypot(p.x - m.x, p.y - m.y);
        if (d <= this.distancia * Math.max(p.radio, m.radio)) pares.push([d, i, j]);
      }));
      pares.sort((a, b) => a[0] - b[0]);
      const pistaUsada = new Set(), detUsada = new Set();
      for (const [, i, j] of pares) {
        if (pistaUsada.has(i) || detUsada.has(j)) continue;
        pistaUsada.add(i); detUsada.add(j);
        const p = this.pistas[i], m = det[j];
        p.x = m.x; p.y = m.y; p.radio = m.radio;   // el círculo sigue al cuadro actual
        p.votos.push({ id: m.id, confianza: m.confianza, puntajes: m.puntajes, radio: m.radio });
        if (p.votos.length > this.ventana) p.votos.shift();
        p.vistas++; p.faltas = 0; p.vistaAhora = true;
      }
      this.pistas.forEach((p, i) => { if (!pistaUsada.has(i)) { p.faltas++; p.vistaAhora = false; } });
      this.pistas = this.pistas.filter((p) => p.faltas <= this.maxFaltas);
      det.forEach((m, j) => {
        if (detUsada.has(j)) return;
        this.pistas.push({ n: this.siguiente++, x: m.x, y: m.y, radio: m.radio, votos: [{ id: m.id, confianza: m.confianza, puntajes: m.puntajes, radio: m.radio }], vistas: 1, faltas: 0, vistaAhora: true, fija: null });
      });
      return this.confirmadas();
    }

    confirmadas() {
      return this.pistas
        .filter((p) => p.vistas >= this.minVistas)
        .map((p) => {
          const d = Seguimiento.denominacion(p.votos);
          return {
            x: p.x, y: p.y, radio: p.radio, id: d.id, confianza: d.acuerdo, vistaAhora: p.vistaAhora, pista: p.n,
            fija: p.fija, puntajes: Seguimiento.promedioPuntajes(p.votos), radioMedio: medianaExacta(p.votos.map((v) => v.radio || p.radio)),
          };
        });
    }
  }

  const api = { Estabilizador, Seguimiento, mediana };
  if (typeof module === 'object' && module.exports) module.exports = api;
  raiz.Estabilizacion = api;
})(typeof self !== 'undefined' ? self : globalThis);
