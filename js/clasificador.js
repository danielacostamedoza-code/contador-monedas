/*
 * Clasificador de monedas mexicanas (modo clásico, sin IA).
 * Funciones puras: se usan en el worker y en las pruebas de Node.
 *
 * Idea: cada moneda se describe por
 *   - el color del centro y del anillo (dorado o plateado), que da su "familia";
 *   - su diámetro en píxeles, que con una escala (px/mm) da su denominación.
 * La escala sale de una calibración del usuario o se estima buscando la que
 * mejor explica todas las monedas de la escena a la vez.
 */
(function (raiz) {
  'use strict';

  // Diámetros oficiales en mm (Banco de México).
  const DENOMINACIONES = [
    { id: '20', valor: 20, nombre: '$20', diametro: 32.0, familia: 'anillo-dorado' },
    { id: '10', valor: 10, nombre: '$10', diametro: 28.0, familia: 'anillo-dorado' },
    { id: '5', valor: 5, nombre: '$5', diametro: 25.5, familia: 'anillo-plateado' },
    { id: '2', valor: 2, nombre: '$2', diametro: 23.0, familia: 'anillo-plateado' },
    { id: '1', valor: 1, nombre: '$1', diametro: 21.0, familia: 'anillo-plateado' },
    { id: '0.5', valor: 0.5, nombre: '50¢', diametro: 17.0, familia: 'plateada' },
    { id: '0.1', valor: 0.1, nombre: '10¢', diametro: 14.0, familia: 'plateada' },
  ];

  const POR_ID = Object.fromEntries(DENOMINACIONES.map((d) => [d.id, d]));
  const ORDEN = DENOMINACIONES.map((d) => d.id);

  // Umbrales de saturación (escala HSV de OpenCV, S en 0..255).
  const S_DORADO = 55; // por encima: dorado
  const S_PLATEADO = 45; // por debajo: plateado
  const H_DORADO_MIN = 8;
  const H_DORADO_MAX = 40;

  function esDorado(hsv) {
    return hsv.s >= S_DORADO && hsv.h >= H_DORADO_MIN && hsv.h <= H_DORADO_MAX;
  }

  /**
   * Familia por color. Devuelve null si no parece moneda (p. ej. un botón azul).
   * centro y anillo: {h, s, v} promedio.
   */
  function familiaPorColor(centro, anillo) {
    if (!centro || !anillo) return null;
    const cd = esDorado(centro);
    const ad = esDorado(anillo);
    // Comparación relativa: tolera luz cálida o fría que cambia la saturación absoluta.
    const dif = anillo.s - centro.s;
    if (ad && (!cd || dif > 25)) return 'anillo-dorado';
    if (cd && (!ad || dif < -25)) return 'anillo-plateado';
    if (!cd && !ad && centro.s < S_PLATEADO + 25 && anillo.s < S_PLATEADO + 25) return 'plateada';
    if (cd && ad) return 'anillo-plateado'; // reflejo dorado sobre todo: lo más común
    return null;
  }

  function candidatos(familia) {
    return DENOMINACIONES.filter((d) => d.familia === familia);
  }

  /** Costo de explicar un diámetro en px con una escala dada y una familia. */
  function mejorAjuste(diametroPx, familia, escala) {
    let mejor = null;
    for (const d of candidatos(familia)) {
      const err = Math.abs(Math.log(diametroPx / (escala * d.diametro)));
      if (!mejor || err < mejor.err) mejor = { den: d, err };
    }
    return mejor;
  }

  /**
   * Estima la escala px/mm que mejor explica todas las monedas.
   * escalaPrevia: la del cuadro anterior; desempata para que no "brinque".
   */
  function estimarEscala(monedas, escalaPrevia) {
    const validas = monedas.filter((m) => m.familia);
    if (!validas.length) return escalaPrevia || null;
    const probar = new Set();
    for (const m of validas) {
      for (const d of candidatos(m.familia)) probar.add((m.radio * 2) / d.diametro);
    }
    if (escalaPrevia) probar.add(escalaPrevia);
    let mejor = null;
    for (const esc of probar) {
      let costo = 0;
      for (const m of validas) costo += Math.min(0.25, mejorAjuste(m.radio * 2, m.familia, esc).err);
      // Penalización suave por alejarse de la escala previa (estabilidad temporal).
      if (escalaPrevia) costo += 0.15 * Math.abs(Math.log(esc / escalaPrevia));
      if (!mejor || costo < mejor.costo - 1e-9) mejor = { esc, costo };
    }
    return mejor ? mejor.esc : escalaPrevia || null;
  }

  /**
   * Clasifica las monedas detectadas.
   * monedas: [{x, y, radio, centro:{h,s,v}, anillo:{h,s,v}}]
   * opciones: { escalaCalibrada, escalaPrevia }
   */
  function clasificar(monedas, opciones) {
    const op = opciones || {};
    const conFamilia = (monedas || []).map((m) => ({ ...m, familia: familiaPorColor(m.centro, m.anillo) }));
    const calibrada = Number.isFinite(op.escalaCalibrada) && op.escalaCalibrada > 0;
    const escala = calibrada ? op.escalaCalibrada : estimarEscala(conFamilia, op.escalaPrevia);
    const resultado = [];
    for (const m of conFamilia) {
      if (!m.familia || !escala) continue;
      const aj = mejorAjuste(m.radio * 2, m.familia, escala);
      if (!aj) continue;
      // Confianza: 1 si el tamaño cuadra perfecto, baja si se aleja más de ~12 %.
      const confianza = Math.max(0, 1 - aj.err / 0.12);
      resultado.push({ x: m.x, y: m.y, radio: m.radio, id: aj.den.id, confianza });
    }
    return { monedas: resultado, escala, calibrada };
  }

  function contar(monedas) {
    const conteo = Object.fromEntries(ORDEN.map((id) => [id, 0]));
    for (const m of monedas) if (m.id in conteo) conteo[m.id]++;
    return conteo;
  }

  function totalDe(conteo) {
    // Sumar en centavos evita errores de punto flotante (0.1 + 0.2).
    let centavos = 0;
    for (const id of ORDEN) centavos += Math.round(POR_ID[id].valor * 100) * (conteo[id] || 0);
    return centavos / 100;
  }

  const api = { DENOMINACIONES, POR_ID, ORDEN, familiaPorColor, estimarEscala, clasificar, contar, totalDe };
  if (typeof module === 'object' && module.exports) module.exports = api;
  raiz.Clasificador = api;
})(typeof self !== 'undefined' ? self : globalThis);
