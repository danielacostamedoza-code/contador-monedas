// Prueba de extremo a extremo de la app con una cámara simulada (archivo de video de prueba).
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=/tmp/claude-0/cam.mjpeg'] });
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.grantPermissions(['camera'], { origin: 'http://localhost:8765' });
  // Cámara simulada: getUserMedia devuelve un video hecho con la foto de prueba.
  await ctx.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const img = new Image(); img.src = '/test/foto-ejemplo.png'; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d'); setInterval(() => g.drawImage(img, 0, 0), 100); g.drawImage(img, 0, 0);
      return c.captureStream(10);
    };
  });
  const p = await ctx.newPage();
  p.on('console', m => console.log('console:', m.text()));
  p.on('pageerror', e => console.log('PAGEERROR', e.message));
  await p.goto('http://localhost:8765/');
  await p.waitForFunction(() => window.__contador.detector.listo, null, { timeout: 60000 });
  await p.waitForTimeout(4000);
  console.log('CAMARA', await p.textContent('#total'), '|', await p.textContent('#estado'), '|', await p.textContent('#num-monedas'));
  await p.screenshot({ path: '/tmp/claude-0/e2e/cam.png' });
  // Calibración: tocar la moneda dudosa y decir que es de $10.
  await p.click('#btn-calibrar');
  const pos = await p.evaluate(() => { const m = window.__contador.estado.ultimas.find(x => x.confianza < .5); return m ? [m.x, m.y] : null; });
  const box = await p.locator('#capa').boundingBox();
  // Coordenadas de análisis -> pantalla (object-fit: cover)
  const scr = await p.evaluate(([x, y]) => { const f = window.__contador.estado.fuente; const r = document.getElementById('capa').getBoundingClientRect(); const e = Math.max(r.width / f.anchoOriginal, r.height / f.altoOriginal); return [(r.width - f.anchoOriginal * e) / 2 + x / f.factor * e, (r.height - f.altoOriginal * e) / 2 + y / f.factor * e]; }, pos);
  await p.mouse.click(box.x + scr[0], box.y + scr[1]);
  await p.click('#opciones-calibrar >> text="$10"');
  await p.waitForTimeout(3000);
  console.log('CALIBRADO', await p.textContent('#total'), '|', await p.textContent('#estado'));
  console.log(JSON.stringify(await p.evaluate(() => window.__contador.estado.ultimas.map(m => [m.id, +m.confianza.toFixed(2)]))));
  await p.setInputFiles('#input-foto', 'test/foto-ejemplo.png');
  await p.waitForTimeout(2500);
  console.log('FOTO', await p.textContent('#total'), '|', await p.textContent('#estado'));
  console.log(JSON.stringify(await p.evaluate(() => window.__contador.estado.ultimas.map(m => [m.id, Math.round(m.radio), +m.confianza.toFixed(2)]))));
  await p.screenshot({ path: '/tmp/claude-0/e2e/foto.png' });
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
