/* Visor para la laptop: recibe el video y los resultados del celular. */
/* global Clasificador, Enlace */
(function () {
  'use strict';

  const C = Clasificador;
  const CLAVE = 'contador-monedas:ultimo-codigo';
  const $ = (id) => document.getElementById(id);
  const el = {
    video: $('video'), capa: $('capa'), sinVideo: $('sin-video'),
    panelConectar: $('panel-conectar'), panelResultado: $('panel-resultado'),
    form: $('form-codigo'), codigo: $('codigo'), errorCodigo: $('error-codigo'),
    total: $('total'), numMonedas: $('num-monedas'), lista: $('lista-conteos'), cambio: $('cambio'),
    estado: $('estado'), modo: $('modo'), btnDesconectar: $('btn-desconectar'),
  };
  const ctx = el.capa.getContext('2d');
  let ultimo = null;
  let totalMostrado = null;

  function ponerEstado(texto, tipo) { el.estado.textContent = texto; el.estado.dataset.tipo = tipo; }
  const dinero = (v) => '$' + v.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function leerCodigo() { try { return localStorage.getItem(CLAVE) || ''; } catch (_) { return ''; } }
  function guardarCodigo(c) { try { localStorage.setItem(CLAVE, c); } catch (_) { /* sin almacenamiento */ } }

  // ----- Conteos -----
  for (const id of C.ORDEN) {
    const li = document.createElement('li');
    li.className = 'chip'; li.dataset.id = id;
    li.innerHTML = `<span>${C.POR_ID[id].nombre}</span><strong>0</strong>`;
    el.lista.appendChild(li);
  }

  function mostrarResultado(d) {
    const conteo = d.conteo || {};
    let n = 0;
    for (const id of C.ORDEN) {
      const c = conteo[id] || 0; n += c;
      const chip = el.lista.querySelector(`[data-id="${CSS.escape(id)}"]`);
      chip.querySelector('strong').textContent = c;
      chip.classList.toggle('activo', c > 0);
    }
    const total = Number(d.total) || 0;
    el.total.textContent = dinero(total);
    el.numMonedas.textContent = n === 1 ? '1 moneda' : `${n} monedas`;
    if (totalMostrado !== null && total !== totalMostrado) {
      const dif = Math.round((total - totalMostrado) * 100) / 100;
      el.cambio.textContent = `Cambio: ${dif > 0 ? '+' : '−'}${dinero(Math.abs(dif))}`;
      clearTimeout(mostrarResultado.t);
      mostrarResultado.t = setTimeout(() => (el.cambio.textContent = ''), 2500);
    }
    totalMostrado = total;
    el.modo.textContent = d.modo === 'ia' ? 'Detector: IA' : 'Detector: modo de respaldo';
    ultimo = d;
    dibujar();
  }

  // ----- Dibujo sobre el video (object-fit: contain) -----
  function dibujar() {
    const r = el.capa.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (el.capa.width !== Math.round(r.width * dpr)) { el.capa.width = Math.round(r.width * dpr); el.capa.height = Math.round(r.height * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, r.width, r.height);
    if (!ultimo || !ultimo.monedas) return;
    const vw = el.video.videoWidth || (ultimo.proporcion || 16 / 9) * 1000;
    const vh = el.video.videoHeight || 1000;
    const esc = Math.min(r.width / vw, r.height / vh);
    const dx = (r.width - vw * esc) / 2, dy = (r.height - vh * esc) / 2;
    const tam = Math.max(14, Math.min(22, r.width / 50));
    ctx.font = `600 ${tam}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const m of ultimo.monedas) {
      if (!C.POR_ID[m.id]) continue;
      const x = dx + m.x * vw * esc, y = dy + m.y * vh * esc, rad = m.r * Math.max(vw, vh) * esc;
      const segura = m.c >= 0.5;
      ctx.lineWidth = 3; ctx.strokeStyle = segura ? '#3ecf8e' : '#f5a524';
      ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.stroke();
      const texto = C.POR_ID[m.id].nombre + (segura ? '' : '?');
      const w = ctx.measureText(texto).width + 14;
      const ty = Math.max(tam, y - rad - tam * 0.9);
      ctx.fillStyle = 'rgba(0,0,0,.75)'; ctx.fillRect(x - w / 2, ty - tam * 0.7, w, tam * 1.4);
      ctx.fillStyle = '#fff'; ctx.fillText(texto, x, ty);
    }
  }
  window.addEventListener('resize', dibujar);

  // ----- Enlace -----
  const visor = new Enlace.Visor({
    alCambiarEstado(tipo, dato) {
      if (tipo === 'conectando') ponerEstado('Conectando…', 'cargando');
      else if (tipo === 'conectado') {
        ponerEstado('Conectado al celular', 'ok');
        el.panelConectar.hidden = true; el.panelResultado.hidden = false; el.btnDesconectar.hidden = false;
        el.errorCodigo.hidden = true;
        if (!el.video.srcObject) visor.pedirVideo();
      } else if (tipo === 'no-encontrado') {
        ponerEstado('Buscando el celular…', 'aviso');
        el.errorCodigo.textContent = dato; el.errorCodigo.hidden = false;
      } else if (tipo === 'reintentando') ponerEstado(dato, 'aviso');
      else if (tipo === 'error') ponerEstado(dato, 'error');
      else if (tipo === 'apagado') {
        ponerEstado('Sin conectar', 'cargando');
        el.panelConectar.hidden = false; el.panelResultado.hidden = true; el.btnDesconectar.hidden = true;
        el.video.srcObject = null; el.sinVideo.hidden = false; ultimo = null; dibujar();
      }
    },
    alRecibirDatos(d) { if (d && d.tipo === 'resultado') mostrarResultado(d); },
    alRecibirVideo(flujo) {
      el.video.srcObject = flujo;
      el.sinVideo.hidden = true;
      el.video.play().catch(() => {});
    },
  });

  el.codigo.value = leerCodigo();
  el.codigo.addEventListener('input', () => {
    el.codigo.value = el.codigo.value.replace(/\D/g, '').slice(0, 4);
    el.errorCodigo.hidden = true;   // el error se quita en cuanto el usuario corrige
  });
  el.codigo.addEventListener('blur', () => {
    if (el.codigo.value && el.codigo.value.length !== 4) {
      el.errorCodigo.textContent = 'El código tiene 4 dígitos.'; el.errorCodigo.hidden = false;
    }
  });
  el.form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const c = el.codigo.value.trim();
    if (!/^\d{4}$/.test(c)) {
      el.errorCodigo.textContent = 'Escribe los 4 dígitos que aparecen en el celular.'; el.errorCodigo.hidden = false;
      el.codigo.focus(); return;
    }
    guardarCodigo(c);
    visor.conectar(c);
  });
  el.btnDesconectar.addEventListener('click', () => visor.desconectar());

  // Si el video se congela (red mala), se pide de nuevo.
  el.video.addEventListener('emptied', () => { if (visor.activo) setTimeout(() => visor.pedirVideo(), 1000); });
  el.codigo.focus();
  window.__visor = { visor };
})();
