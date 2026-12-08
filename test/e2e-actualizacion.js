// Prueba del service worker: versión visible, uso sin internet, recarga sola al publicar y aviso en modo foto.
// Sirve una copia del sitio en /tmp/sitio en el puerto 8767 (cp -r . /tmp/sitio && python3 -m http.server 8767).
const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await ctx.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const img = new Image(); img.src = '/test/foto-ejemplo.png'; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d'); setInterval(() => g.drawImage(img, 0, 0), 100); g.drawImage(img, 0, 0);
      return c.captureStream(10);
    };
  });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto('http://localhost:8767/');
  await p.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 60000 });
  await p.waitForFunction(() => document.getElementById('version').textContent, null, { timeout: 10000 });
  console.log('1) versión mostrada:', await p.textContent('#version'));
  await p.waitForTimeout(8000); // que termine de guardar todo
  // 2) sin internet
  await ctx.setOffline(true);
  await p.reload();
  await p.waitForFunction(() => window.__contador && window.__contador.detector.listo, null, { timeout: 60000 });
  await p.waitForTimeout(3000);
  console.log('2) sin internet:', await p.textContent('#total'), '|', await p.textContent('#estado'), '| versión', await p.textContent('#version'));
  await ctx.setOffline(false);
  // 3) se publica una versión nueva con un cambio de código
  fs.writeFileSync('/tmp/sitio/sw.js', fs.readFileSync('/tmp/sitio/sw.js', 'utf8').replace("contador-v8", "contador-v9"));
  fs.writeFileSync('/tmp/sitio/index.html', fs.readFileSync('/tmp/sitio/index.html', 'utf8').replace('<title>Contador de monedas</title>', '<title>Contador de monedas NUEVO</title>'));
  const nav = p.waitForNavigation({ timeout: 30000 }).then(() => 'recargó sola').catch(() => 'no recargó');
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  console.log('3) al publicar v9:', await nav);
  await p.waitForFunction(() => document.getElementById('version').textContent === 'v9', null, { timeout: 15000 }).catch(() => {});
  console.log('   versión:', await p.textContent('#version'), '| título:', await p.title());
  await p.screenshot({ path: '/tmp/e2e-local/version.png' });
  // 4) en modo foto: aviso en vez de recargar
  await p.waitForFunction(() => window.__contador && window.__contador.detector.listo, null, { timeout: 60000 });
  await p.setInputFiles('#input-foto', '/home/user/repo/test/mezcla-36.jpg'); await p.waitForTimeout(3000); p.on('framenavigated', f => { if (f === p.mainFrame()) console.log('   [navegó]'); }); console.log('   modo', await p.evaluate(() => window.__contador.estado.modo)); console.log('   foto antes del aviso:', await p.textContent('#total'), await p.textContent('#estado'));
  fs.writeFileSync('/tmp/sitio/sw.js', fs.readFileSync('/tmp/sitio/sw.js', 'utf8').replace("contador-v12", "contador-v13"));
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await p.waitForFunction(() => !document.getElementById('aviso-version').hidden, null, { timeout: 30000 }).catch(() => {});
  console.log('4) en modo foto, aviso visible:', await p.isVisible('#aviso-version'), '| total sigue', await p.textContent('#total'));
  await p.screenshot({ path: '/tmp/e2e-local/aviso-version.png' });
  await p.click('#btn-actualizar'); await p.waitForTimeout(3000);
  console.log('   tras tocar Actualizar:', await p.textContent('#version'));
  console.log('errores:', errs.length ? errs : 'ninguno');
  await b.close();
})().catch(e => { console.error('FALLO', e); process.exit(1); });
