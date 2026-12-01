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

  const api = { Estabilizador, mediana };
  if (typeof module === 'object' && module.exports) module.exports = api;
  raiz.Estabilizacion = api;
})(typeof self !== 'undefined' ? self : globalThis);
