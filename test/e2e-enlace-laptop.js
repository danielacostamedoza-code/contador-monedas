// Prueba del enlace celular -> laptop con un servidor de señalización local.
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const tel = await b.newContext({ viewport: { width: 390, height: 844 } });
  await tel.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const img = new Image(); img.src = '/test/mezcla-36.jpg'; await img.decode();
      const c = document.createElement('canvas'); c.width = 1280; c.height = 576;
      const g = c.getContext('2d'); const pinta = () => g.drawImage(img, 0, 0, 1280, 576); pinta(); setInterval(pinta, 100);
      return c.captureStream(10);
    };
  });
  const p = await tel.newPage();
  p.on('pageerror', e => console.log('TEL PAGEERROR', e.message));
  await p.goto('http://localhost:8765/?senal=127.0.0.1:9000');
  await p.waitForFunction(() => window.__contador.detector.listo, null, { timeout: 90000 });
  await p.click('#btn-laptop');
  await p.waitForFunction(() => /^\d{4}$/.test(document.getElementById('codigo-laptop').textContent), null, { timeout: 20000 });
  const codigo = await p.textContent('#codigo-laptop');
  console.log('codigo', codigo, '|', await p.textContent('#estado-laptop'), '| url', await p.textContent('#url-visor'));
  await p.screenshot({ path: '/tmp/claude-0/e2e/tel_codigo.png' });

  const lap = await b.newContext({ viewport: { width: 1280, height: 720 } });
  const v = await lap.newPage();
  v.on('pageerror', e => console.log('LAP PAGEERROR', e.message));
  await v.goto('http://localhost:8765/visor.html?senal=127.0.0.1:9000');
  await v.fill('#codigo', codigo);
  await v.click('button[type=submit]');
  await v.waitForFunction(() => document.getElementById('estado').dataset.tipo === 'ok', null, { timeout: 30000 });
  await v.waitForTimeout(6000);
  console.log('LAPTOP', await v.textContent('#total'), await v.textContent('#estado'));
  console.log('dims laptop', await v.evaluate(() => [document.getElementById('video').videoWidth, document.getElementById('video').videoHeight]), 'tel', await p.evaluate(() => [document.getElementById('video').videoWidth, document.getElementById('video').videoHeight]));
  console.log('TEL', await p.textContent('#total'), '|', await p.textContent('#estado-laptop'));
  await v.screenshot({ path: '/tmp/claude-0/e2e/laptop.png' });
  // Corte y reconexión: el celular deja de transmitir y vuelve
  await p.evaluate(() => window.__contador.enlace.emisor.destruirPeer());
  await v.waitForTimeout(3000);
  console.log('tras corte:', await v.textContent('#estado'));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
