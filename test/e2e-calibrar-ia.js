// Calibrar con la IA: tocar una moneda mal leída y elegir su valor la corrige y se mantiene.
// Requiere el sitio en http://localhost:8765.
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await ctx.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const img = new Image(); img.src = '/test/vivo-31.jpg'; await img.decode();
      const c = document.createElement('canvas'); c.width = 1080; c.height = 1358;
      const g = c.getContext('2d'); const pinta = () => g.drawImage(img, 0, 0); pinta(); setInterval(pinta, 100);
      return c.captureStream(10);
    };
  });
  const p = await ctx.newPage();
  p.on('pageerror', e => console.log('PAGEERROR', e.message));
  await p.goto('http://localhost:8765/');
  await p.waitForFunction(() => window.__contador && window.__contador.detector.listo, null, { timeout: 90000 });
  await p.waitForTimeout(5000);
  console.log('antes', await p.textContent('#total'));
  // la moneda más chica que la IA llama $2 (es un $1)
  const m = await p.evaluate(() => { const e = window.__contador.estado; const c = e.ultimas.filter(m => m.id === '2').sort((a, b) => a.radio - b.radio)[0]; return c && { x: c.x, y: c.y }; });
  await p.click('#btn-calibrar');
  const scr = await p.evaluate(([x, y]) => { const f = window.__contador.estado.fuente; const r = document.getElementById('capa').getBoundingClientRect(); const e = Math.max(r.width / f.anchoOriginal, r.height / f.altoOriginal); return [r.left + (r.width - f.anchoOriginal * e) / 2 + x / f.factor * e, r.top + (r.height - f.altoOriginal * e) / 2 + y / f.factor * e]; }, [m.x, m.y]);
  await p.mouse.click(scr[0], scr[1]);
  await p.click('#opciones-calibrar >> text="$1"');
  await p.waitForTimeout(600);
  console.log('aviso:', await p.textContent('#cambio'));
  const ts = [];
  for (let i = 0; i < 5; i++) { await p.waitForTimeout(1000); ts.push(await p.textContent('#total')); }
  console.log('después', ts.join(' '));
  await p.screenshot({ path: '/tmp/fijar.png' });
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
