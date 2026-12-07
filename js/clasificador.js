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

  /**
   * Desempate por tamaño para la IA. Las monedas de anillo plateado ($1, $2, $5) se parecen mucho por
   * el lado del águila; su tamaño real (21, 23 y 25.5 mm) las separa. Con las monedas de la escena se
   * estima la escala (px por mm) y cada moneda de anillo plateado se reasigna combinando lo que dice
   * la IA con qué tan bien encaja su tamaño.
   *   monedas: [{ radio, id, confianza, puntajes?: {'1':p,...}, fija?: id }]
   *   fija: denominación que el usuario indicó al calibrar; manda sobre todo y sirve de referencia.
   * Devuelve copias con id y confianza decididos (e idIA con lo que dijo la IA).
   */
  const PLATEADAS = ['1', '2', '5'];
  const SIGMA_TAMANO = (typeof self !== 'undefined' && self.__SIGMA) || 0.07;   // error típico al medir el diámetro
  const PISO_IA = (typeof self !== 'undefined' && self.__PISO) || 0.1;
  const MAX_DISPERSION = (typeof self !== 'undefined' && self.__DISP) || 0.06;  // más que esto = perspectiva fuerte

  function estimarEscalaIA(monedas) {
    // Referencias: las monedas que marcó el usuario (pesan más) y las que la IA reconoce con seguridad.
    const base = monedas.filter((m) => POR_ID[m.fija || m.id] && (m.fija || (m.confianza || 0) >= 0.6))
      .map((m) => ({ m, id: m.fija || m.id, peso: m.fija ? 3 : m.confianza }));
    if (base.length < 3) return null;   // con pocas monedas no hay escala confiable
    const v = base.map((b) => ({ k: (b.m.radio * 2) / POR_ID[b.id].diametro, peso: b.peso })).sort((a, b) => a.k - b.k);
    const total = v.reduce((s, x) => s + x.peso, 0);
    let acum = 0, k = null;
    for (const x of v) { acum += x.peso; if (acum >= total / 2) { k = x.k; break; } }   // mediana pesada
    if (!k) return null;
    // Foto inclinada (monedas a distintas distancias): los tamaños no se pueden comparar. Se mide qué
    // tanto discrepan las escalas de las referencias; si discrepan mucho, no se usa el tamaño.
    const desv = v.map((x) => Math.abs(Math.log(x.k / k))).sort((a, b) => a - b);
    const mad = desv[Math.floor(desv.length / 2)];
    return mad > MAX_DISPERSION ? null : k;
  }

  function puntajeDe(m, id) {
    if (m.puntajes && typeof m.puntajes[id] === 'number') return m.puntajes[id];
    return m.id === id ? (m.confianza || 0.5) : (1 - (m.confianza || 0.5)) / 3;
  }

  function decidirConTamano(monedas) {
    const lista = (monedas || []).map((m) => ({ ...m, idIA: m.id }));
    // Lo que marcó el usuario manda siempre, haya o no escala.
    for (const m of lista) if (m.fija && POR_ID[m.fija]) { m.id = m.fija; m.confianza = 1; }
    for (let vuelta = 0; vuelta < 2; vuelta++) {
      const k = estimarEscalaIA(lista);
      if (!k || !isFinite(k)) break;
      for (const m of lista) {
        if (m.fija && POR_ID[m.fija]) continue;
        if (!PLATEADAS.includes(m.idIA)) continue;   // el $10 la IA lo reconoce bien por su diseño
        // La IA suele estar demasiado segura (0.95 contra 0.00) aun cuando se equivoca: su opinión se
        // acota con un piso para que una diferencia clara de tamaño pueda corregirla.
        const notas = PLATEADAS.map((id) => {
          const desvio = Math.log((m.radio * 2) / (k * POR_ID[id].diametro));
          return Math.log(Math.max(PISO_IA, puntajeDe(m, id))) - (desvio * desvio) / (2 * SIGMA_TAMANO * SIGMA_TAMANO);
        });
        const max = Math.max(...notas);
        const exps = notas.map((n) => Math.exp(n - max));
        const suma = exps.reduce((a, b) => a + b, 0);
        const i = notas.indexOf(max);
        m.id = PLATEADAS[i];
        m.confianza = exps[i] / suma;
      }
    }
    return lista;
  }

  const api = { DENOMINACIONES, POR_ID, ORDEN, familiaPorColor, estimarEscala, clasificar, contar, totalDe, decidirConTamano, estimarEscalaIA };
  if (typeof module === 'object' && module.exports) module.exports = api;
  raiz.Clasificador = api;
})(typeof self !== 'undefined' ? self : globalThis);
