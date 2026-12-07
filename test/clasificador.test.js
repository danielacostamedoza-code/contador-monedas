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

const { Seguimiento } = require('../js/estabilizador.js');
const det = (x, y, id, confianza = 0.9, radio = 20) => ({ x, y, radio, id, confianza });

test('seguimiento: una moneda se cuenta hasta verse en 3 cuadros', () => {
  const s = new Seguimiento();
  assert.equal(s.actualizar([det(100, 100, '5')]).length, 0);
  assert.equal(s.actualizar([det(102, 101, '5')]).length, 0);
  assert.deepEqual(s.actualizar([det(104, 102, '5')]).map((m) => m.id), ['5']);
});

test('seguimiento: una lectura mala no cambia la denominación', () => {
  const s = new Seguimiento();
  for (let i = 0; i < 4; i++) s.actualizar([det(100 + i, 100, '5')]);
  const r = s.actualizar([det(105, 100, '2', 0.95)]);
  assert.equal(r[0].id, '5');
  assert.equal(r[0].x, 105, 'el círculo sigue al cuadro actual');
});

test('seguimiento: algo que aparece en un solo cuadro no se cuenta y una moneda que falta un cuadro sigue contada', () => {
  const s = new Seguimiento();
  for (let i = 0; i < 3; i++) s.actualizar([det(100, 100, '10')]);
  let r = s.actualizar([det(100, 100, '10'), det(400, 50, '2')]);
  assert.equal(r.length, 1);
  r = s.actualizar([]);
  assert.equal(r.length, 1);
  assert.equal(r[0].vistaAhora, false);
  for (let i = 0; i < 3; i++) r = s.actualizar([]);
  assert.equal(r.length, 0, 'tras varios cuadros sin verla se olvida');
});

test('seguimiento: dos monedas juntas no se confunden entre sí', () => {
  const s = new Seguimiento();
  for (let i = 0; i < 4; i++) s.actualizar([det(100, 100, '1'), det(141, 100, '10')]);
  const r = s.actualizar([det(143, 100, '10'), det(102, 100, '1')]);
  assert.deepEqual(r.map((m) => m.id).sort(), ['1', '10']);
  assert.equal(r.find((m) => m.id === '1').x, 102);
});

test('seguimiento: entradas inválidas no rompen nada', () => {
  const s = new Seguimiento();
  assert.deepEqual(s.actualizar(null), []);
  assert.deepEqual(s.actualizar([null, { x: NaN, y: 1, radio: 3 }, { x: 1, y: 1, radio: 0 }]), []);
});
