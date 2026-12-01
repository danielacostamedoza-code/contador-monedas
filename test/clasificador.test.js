const assert = require('node:assert');
const test = require('node:test');
const C = require('../js/clasificador.js');
const { Estabilizador } = require('../js/estabilizador.js');

const oro = { h: 18, s: 90, v: 190 }, plata = { h: 110, s: 15, v: 175 };
const moneda = (radio, centro, anillo) => ({ x: 0, y: 0, radio, centro, anillo });

test('familias por color', () => {
  assert.equal(C.familiaPorColor(oro, plata), 'anillo-plateado');
  assert.equal(C.familiaPorColor({ h: 18, s: 38, v: 174 }, { h: 19, s: 101, v: 182 }), 'anillo-dorado');
  assert.equal(C.familiaPorColor(plata, plata), 'plateada');
  assert.equal(C.familiaPorColor({ h: 100, s: 200, v: 150 }, { h: 100, s: 200, v: 150 }), null);
});

test('con calibración clasifica por tamaño', () => {
  const esc = 2; // px por mm
  const r = (mm) => (mm * esc) / 2;
  const res = C.clasificar([
    moneda(r(21), oro, plata), moneda(r(23), oro, plata), moneda(r(25.5), oro, plata),
    moneda(r(28), plata, oro), moneda(r(17), plata, plata),
  ], { escalaCalibrada: esc });
  assert.deepEqual(res.monedas.map((m) => m.id), ['1', '2', '5', '10', '0.5']);
  assert.equal(C.totalDe(C.contar(res.monedas)), 18.5);
});

test('sin calibración estima la escala con varias monedas', () => {
  const esc = 3.1, r = (mm) => (mm * esc) / 2;
  const res = C.clasificar([moneda(r(21), oro, plata), moneda(r(25.5), oro, plata), moneda(r(28), plata, oro)], {});
  assert.deepEqual(res.monedas.map((m) => m.id).sort(), ['1', '10', '5']);
});

test('suma sin errores de punto flotante', () => {
  assert.equal(C.totalDe({ '0.1': 3, '0.5': 1 }), 0.8);
});

test('entradas vacías o inválidas no rompen', () => {
  assert.deepEqual(C.clasificar(null, {}).monedas, []);
  assert.deepEqual(C.clasificar([moneda(10, null, null)], {}).monedas, []);
});

test('estabilizador usa la mediana', () => {
  const e = new Estabilizador(5, ['1']);
  [3, 3, 9, 3, 2].forEach((n) => e.agregar({ '1': n }));
  assert.equal(e.actual()['1'], 3);
});
