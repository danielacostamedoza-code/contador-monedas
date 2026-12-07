// Prueba de la lectura en vivo: votación por moneda, solo monedas visibles y pausa al mover el celular.
// Requiere el sitio en http://localhost:8765 (python3 -m http.server 8765 desde la raíz del repo).
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://localhost:8765/';
const OUT = process.argv[3] || '/tmp/e2e-vivo';
(async () => {
  require('fs').mkdirSync(OUT, { recursive: true });
  const b = await chromium.launch();
  async function abrir(foto, ancho, alto) {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    await ctx.addInitScript(([foto, ancho, alto]) => {
      window.__mover = 0;   // desplazamiento por cuadro para simular que el celular se mueve
      navigator.mediaDevices.getUserMedia = async () => {
        const img = new Image(); img.src = foto; await img.decode();
        const c = document.createElement('canvas'); c.width = ancho; c.height = alto;
        const g = c.getContext('2d'); let dx = 0;
        const pinta = () => { dx = window.__mover ? dx + window.__mover : 0; g.fillStyle = '#ccc'; g.fillRect(0, 0, ancho, alto); g.drawImage(img, dx % 120 - 60 * Math.sign(window.__mover), 0, ancho, alto); };
        pinta(); setInterval(pinta, 100);
        return c.captureStream(10);
      };
    }, [foto, ancho, alto]);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => console.log('PAGEERROR', e.message));
    await p.goto(BASE);
    await p.waitForFunction(() => window.__contador && window.__contador.detector.listo, null, { timeout: 90000 });
    return p;
  }
  const lectura = (p) => p.evaluate(() => ({
    total: document.getElementById('total').textContent,
    dibujadas: window.__contador.estado.ultimas.map((m) => m.id),
  }));

  // 1) Escena quieta: el total se estabiliza y no cambia.
  let p = await abrir('/test/vivo-35.jpg', 720, 1600);
  await p.waitForTimeout(5000);
  const totales = [];
  for (let i = 0; i < 6; i++) { totales.push((await lectura(p)).total); await p.waitForTimeout(700); }
  console.log('1) quieta:', totales.join(' '), new Set(totales).size === 1 ? 'ESTABLE' : 'CAMBIA');
  await p.screenshot({ path: OUT + '/quieta.png' });

  // 2) Se mueve el celular: círculos ocultos, aviso visible y el total se conserva.
  const antes = (await lectura(p)).total;
  await p.evaluate(() => { window.__mover = 25; });
  await p.waitForTimeout(1200);
  const mov = await p.evaluate(() => ({ moviendo: window.__contador.movimiento.moviendo, aviso: !document.getElementById('pista-mover').hidden, total: document.getElementById('total').textContent }));
  console.log('2) moviendo:', JSON.stringify(mov), mov.total === antes ? 'conserva total' : 'CAMBIÓ total');
  await p.screenshot({ path: OUT + '/moviendo.png' });
  await p.evaluate(() => { window.__mover = 0; });
  await p.waitForTimeout(4000);
  const desp = await p.evaluate(() => ({ moviendo: window.__contador.movimiento.moviendo, aviso: !document.getElementById('pista-mover').hidden, total: document.getElementById('total').textContent }));
  console.log('   al quedarse quieto:', JSON.stringify(desp));

  // 3) Movimiento continuo (más de 2.5 s): la app no se queda bloqueada para siempre.
  await p.evaluate(() => { window.__mover = 25; });
  await p.waitForTimeout(4000);
  console.log('3) moviendo 4 s, sigue bloqueando:', await p.evaluate(() => window.__contador.movimiento.moviendo));
  await p.evaluate(() => { window.__mover = 0; });
  await p.context().close();

  // 4) Foto ancha en pantalla vertical: solo se cuentan las monedas que se ven.
  p = await abrir('/test/mezcla-36.jpg', 1280, 576);
  await p.waitForTimeout(5000);
  const vis = await p.evaluate(() => {
    const e = window.__contador.estado, f = e.fuente, r = document.getElementById('capa').getBoundingClientRect();
    const esc = Math.max(r.width / f.anchoOriginal, r.height / f.altoOriginal), dx = (r.width - f.anchoOriginal * esc) / 2;
    return { total: document.getElementById('total').textContent, fuera: e.ultimas.filter((m) => { const x = dx + m.x / f.factor * esc; return x < 0 || x > r.width; }).length, n: e.ultimas.length };
  });
  console.log('4) foto ancha:', JSON.stringify(vis), vis.fuera === 0 ? 'nada fuera de pantalla' : 'HAY MONEDAS FUERA');
  await p.screenshot({ path: OUT + '/ancha.png' });
  await b.close();
})().catch((e) => { console.error('FALLO', e); process.exit(1); });
