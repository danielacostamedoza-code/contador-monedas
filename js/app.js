/*
 * Contador de monedas: lógica principal.
 * Principios: nada debe tumbar la app. Cada pieza (cámara, worker, almacenamiento)
 * tiene su propio manejo de errores, reintentos con espera creciente y un plan B.
 */
/* global Clasificador, Estabilizacion */
(function () {
  'use strict';

  const C = Clasificador;
  const LADO_MAX = 640;          // resolución de análisis (equilibrio velocidad/precisión)
  const INTERVALO_MS = 180;      // ~5 análisis por segundo
  const LIMITE_RESPUESTA_MS = 10000;
  const MAX_REINICIOS_WORKER = 5;
  const CLAVE_CALIBRACION = 'contador-monedas:escala';

  const $ = (id) => document.getElementById(id);
  const el = {
    video: $('video'), capa: $('capa'), escenario: $('escenario'),
    total: $('total'), numMonedas: $('num-monedas'), estado: $('estado'),
    lista: $('lista-conteos'), cambio: $('cambio'), pista: $('pista-calibrar'), pistaMover: $('pista-mover'),
    aviso: $('aviso'), avisoTexto: $('aviso-texto'), avisoReintentar: $('aviso-reintentar'), avisoFoto: $('aviso-foto'),
    btnPausa: $('btn-pausa'), btnCalibrar: $('btn-calibrar'), btnFoto: $('btn-foto'), btnCamara: $('btn-camara'), btnLampara: $('btn-lampara'),
    inputFoto: $('input-foto'), dialogo: $('dialogo-calibrar'), opciones: $('opciones-calibrar'),
    btnQuitarCal: $('btn-quitar-calibracion'),
    btnLaptop: $('btn-laptop'), dialogoLaptop: $('dialogo-laptop'), codigoLaptop: $('codigo-laptop'),
    estadoLaptop: $('estado-laptop'), urlVisor: $('url-visor'), btnDetenerLaptop: $('btn-detener-laptop'),
  };

  const estado = {
    modo: 'camara',           // 'camara' | 'foto'
    pausado: false,
    calibrando: false,
    escalaCalibrada: leerCalibracion(),
    escalaPrevia: null,
    ultimas: [],               // monedas del último resultado (coordenadas de análisis)
    fuente: null,              // { ancho, alto, factor } del último cuadro analizado
    imagenFoto: null,
    correccionesFoto: [],       // en modo foto con IA: monedas que el usuario dijo qué son ({ x, y, id })
    totalMostrado: null,
    camaraFrontal: false,
    lampara: false,             // lo que el usuario quiere; se vuelve a aplicar si la cámara se reinicia
  };

  const estabilizador = new Estabilizacion.Estabilizador(7, C.ORDEN);
  // En vivo: cada moneda se sigue entre cuadros y su denominación se decide por votación.
  const seguimiento = new Estabilizacion.Seguimiento({ ventana: 8, minVistas: 3, maxFaltas: 3 });
  function reiniciarLectura() {
    estabilizador.reiniciar();
    seguimiento.reiniciar();
  }
  const lienzoAnalisis = document.createElement('canvas');
  const ctxAnalisis = lienzoAnalisis.getContext('2d', { willReadFrequently: true });
  const ctxCapa = el.capa.getContext('2d');

  // ---------------- Utilidades ----------------
  function dinero(v) {
    return '$' + v.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function ponerEstado(texto, tipo) {
    el.estado.textContent = texto;
    el.estado.dataset.tipo = tipo;
  }

  function mostrarAviso(texto, conReintentar) {
    el.avisoTexto.textContent = texto;
    el.avisoReintentar.hidden = !conReintentar;
    el.aviso.hidden = false;
  }

  function ocultarAviso() {
    el.aviso.hidden = true;
  }

  // localStorage puede fallar (modo privado, almacenamiento lleno): nunca debe romper la app.
  function leerCalibracion() {
    try {
      const v = parseFloat(localStorage.getItem(CLAVE_CALIBRACION));
      return Number.isFinite(v) && v > 0 ? v : null;
    } catch (_) {
      return null;
    }
  }

  function guardarCalibracion(v) {
    try {
      if (v) localStorage.setItem(CLAVE_CALIBRACION, String(v));
      else localStorage.removeItem(CLAVE_CALIBRACION);
    } catch (_) {
      /* sin almacenamiento: la calibración dura solo esta sesión */
    }
  }

  const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
  const espera = (intento) => Math.min(10000, 500 * 2 ** intento); // 0.5s, 1s, 2s… máx 10s

  // ---------------- Conteos en pantalla ----------------
  function construirChips() {
    el.lista.innerHTML = '';
    for (const id of C.ORDEN) {
      const li = document.createElement('li');
      li.className = 'chip';
      li.dataset.id = id;
      li.innerHTML = `<span>${C.POR_ID[id].nombre}</span><strong>0</strong>`;
      el.lista.appendChild(li);
    }
  }

  function actualizarConteos(conteo) {
    let n = 0;
    for (const id of C.ORDEN) {
      const chip = el.lista.querySelector(`[data-id="${CSS.escape(id)}"]`);
      const c = conteo[id] || 0;
      n += c;
      if (chip) {
        chip.querySelector('strong').textContent = c;
        chip.classList.toggle('activo', c > 0);
        chip.setAttribute('aria-label', `${c} de ${C.POR_ID[id].nombre}`);
      }
    }
    const total = C.totalDe(conteo);
    el.total.textContent = dinero(total);
    el.numMonedas.textContent = n === 1 ? '1 moneda' : `${n} monedas`;

    if (estado.totalMostrado !== null && total !== estado.totalMostrado) {
      const dif = Math.round((total - estado.totalMostrado) * 100) / 100;
      el.cambio.textContent = `Cambio: ${dif > 0 ? '+' : '−'}${dinero(Math.abs(dif))}`;
      clearTimeout(actualizarConteos.t);
      actualizarConteos.t = setTimeout(() => (el.cambio.textContent = ''), 2500);
    }
    estado.totalMostrado = total;
  }

  function avisarCambio(texto) {
    el.cambio.textContent = texto;
    clearTimeout(actualizarConteos.t);
    actualizarConteos.t = setTimeout(() => (el.cambio.textContent = ''), 2500);
  }

  // ---------------- Dibujo ----------------
  // Convierte coordenadas de análisis a coordenadas de pantalla según cómo se ve la fuente.
  function transformacion(anchoFuente, altoFuente, modoAjuste) {
    const r = el.capa.getBoundingClientRect();
    const esc = modoAjuste === 'cubrir'
      ? Math.max(r.width / anchoFuente, r.height / altoFuente)
      : Math.min(r.width / anchoFuente, r.height / altoFuente);
    return {
      esc,
      dx: (r.width - anchoFuente * esc) / 2,
      dy: (r.height - altoFuente * esc) / 2,
      ancho: r.width,
      alto: r.height,
    };
  }

  function ajustarCapa() {
    const r = el.capa.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(r.width * dpr);
    const h = Math.round(r.height * dpr);
    if (el.capa.width !== w || el.capa.height !== h) {
      el.capa.width = w;
      el.capa.height = h;
    }
    ctxCapa.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function dibujar(monedas) {
    ajustarCapa();
    const f = estado.fuente;
    const r = el.capa.getBoundingClientRect();
    ctxCapa.clearRect(0, 0, r.width, r.height);
    if (!f) return;
    const ajuste = estado.modo === 'foto' ? 'contener' : 'cubrir';
    const t = transformacion(f.anchoOriginal, f.altoOriginal, ajuste);
    if (estado.modo === 'foto' && estado.imagenFoto) {
      ctxCapa.drawImage(estado.imagenFoto, t.dx, t.dy, f.anchoOriginal * t.esc, f.altoOriginal * t.esc);
    }
    const tamLetra = Math.max(13, Math.min(18, r.width / 30));
    ctxCapa.font = `600 ${tamLetra}px system-ui, sans-serif`;
    ctxCapa.textAlign = 'center';
    ctxCapa.textBaseline = 'middle';
    for (const m of monedas) {
      const x = t.dx + (m.x / f.factor) * t.esc;
      const y = t.dy + (m.y / f.factor) * t.esc;
      const rad = (m.radio / f.factor) * t.esc;
      const segura = m.confianza >= 0.5;
      ctxCapa.lineWidth = 3;
      ctxCapa.strokeStyle = segura ? '#3ecf8e' : '#f5a524';
      ctxCapa.beginPath();
      ctxCapa.arc(x, y, rad, 0, Math.PI * 2);
      ctxCapa.stroke();
      const texto = C.POR_ID[m.id].nombre + (segura ? '' : '?');
      const ancho = ctxCapa.measureText(texto).width + 12;
      const ty = Math.max(tamLetra, y - rad - tamLetra * 0.9);
      ctxCapa.fillStyle = 'rgba(0,0,0,.75)';
      ctxCapa.fillRect(x - ancho / 2, ty - tamLetra * 0.7, ancho, tamLetra * 1.4);
      ctxCapa.fillStyle = '#fff';
      ctxCapa.fillText(texto, x, ty);
    }
  }

  // ---------------- Worker con autorrecuperación ----------------
  const detector = {
    worker: null,
    listo: false,
    pendiente: null,        // { id, inicio, resolver }
    siguienteId: 1,
    reinicios: 0,
    // Redundancia: primero la IA; si no carga (sin WebAssembly, sin modelo, poca memoria),
    // se cambia sola al modo de respaldo con OpenCV, que no depende del modelo.
    modos: [
      { id: 'ia', ruta: 'js/worker-ia.js', nombre: 'IA' },
      { id: 'clasico', ruta: 'js/worker-detector.js', nombre: 'Respaldo' },
    ],
    indiceModo: 0,
    get modo() { return this.modos[this.indiceModo]; },

    iniciar() {
      this.detener();
      this.listo = false;
      this.inicioCarga = performance.now();
      ponerEstado(this.modo.id === 'ia' ? 'Cargando IA…' : 'Cargando modo de respaldo…', 'cargando');
      try {
        this.worker = new Worker(this.modo.ruta);
      } catch (e) {
        return this.fallo('No se pudo iniciar el detector: ' + e.message);
      }
      this.worker.onmessage = (ev) => this.mensaje(ev.data || {});
      this.worker.onerror = (ev) => {
        ev.preventDefault();
        this.fallo('El detector se detuvo: ' + (ev.message || 'error desconocido'));
      };
    },

    detener() {
      if (this.worker) {
        try { this.worker.terminate(); } catch (_) { /* ya detenido */ }
      }
      this.worker = null;
      if (this.pendiente) {
        this.pendiente.resolver(null);
        this.pendiente = null;
      }
    },

    mensaje(m) {
      if (m.tipo === 'listo') {
        this.listo = true;
        this.reinicios = 0;
        actualizarEstadoGeneral();
        if (estado.modo === 'foto' && estado.imagenFoto) analizarFoto(estado.imagenFoto);
      } else if (m.tipo === 'error-fatal') {
        this.fallo(m.mensaje);
      } else if (m.tipo === 'resultado' && this.pendiente && m.id === this.pendiente.id) {
        const p = this.pendiente;
        this.pendiente = null;
        p.resolver(m);
      }
    },

    async fallo(motivo) {
      console.warn('[detector]', motivo);
      this.detener();
      this.listo = false;
      // La IA tiene 2 oportunidades; después se pasa al modo de respaldo sin molestar al usuario.
      if (this.modo.id === 'ia' && this.reinicios >= 1 && this.indiceModo < this.modos.length - 1) {
        this.indiceModo++;
        this.reinicios = 0;
        ponerEstado('IA no disponible · usando respaldo', 'aviso');
        await esperar(300);
        return this.iniciar();
      }
      if (this.reinicios >= MAX_REINICIOS_WORKER) {
        ponerEstado('Detector sin respuesta', 'error');
        mostrarAviso('El detector no logró iniciar. Revisa tu conexión y vuelve a intentarlo.', true);
        return;
      }
      const ms = espera(this.reinicios++);
      ponerEstado(`Reintentando detector (${this.reinicios}/${MAX_REINICIOS_WORKER})…`, 'aviso');
      await esperar(ms);
      this.iniciar();
    },

    analizar(datos) {
      if (!this.worker || !this.listo) return Promise.resolve(null);
      if (this.pendiente) return Promise.resolve(null); // uno a la vez: nunca se acumula trabajo
      const id = this.siguienteId++;
      return new Promise((resolver) => {
        this.pendiente = { id, inicio: performance.now(), resolver };
        try {
          this.worker.postMessage({ tipo: 'detectar', id, ...datos }, [datos.pixeles]);
        } catch (e) {
          this.pendiente = null;
          resolver(null);
          this.fallo('No se pudo enviar el cuadro: ' + e.message);
        }
      });
    },

    // Perro guardián: si el worker se cuelga, se reinicia.
    vigilar() {
      // Si el detector no termina de cargar en un tiempo razonable, también se reinicia.
      if (this.worker && !this.listo && performance.now() - this.inicioCarga > 40000) {
        return this.fallo('El detector tardó demasiado en cargar');
      }
      if (this.pendiente && performance.now() - this.pendiente.inicio > LIMITE_RESPUESTA_MS) {
        this.fallo('Tiempo de respuesta agotado');
      }
    },
  };
  setInterval(() => detector.vigilar(), 1000);

  // ---------------- Cámara con reconexión ----------------
  const camara = {
    flujo: null,
    intentos: 0,
    iniciando: false,

    async iniciar() {
      if (this.iniciando) return;
      this.iniciando = true;
      this.detener();
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        this.iniciando = false;
        ponerEstado('Sin cámara', 'error');
        mostrarAviso(
          window.isSecureContext
            ? 'Este navegador no permite usar la cámara. Puedes analizar una foto.'
            : 'La cámara solo funciona en una página segura (https). Puedes analizar una foto.',
          false,
        );
        return;
      }
      // Plan A: cámara trasera en buena resolución. Plan B: cualquier cámara.
      const opciones = [
        { video: { facingMode: { ideal: estado.camaraFrontal ? 'user' : 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
        { video: true, audio: false },
      ];
      let ultimoError = null;
      for (const op of opciones) {
        try {
          this.flujo = await navigator.mediaDevices.getUserMedia(op);
          break;
        } catch (e) {
          ultimoError = e;
          if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) break;
        }
      }
      this.iniciando = false;
      if (!this.flujo) return this.error(ultimoError);

      this.intentos = 0;
      el.video.srcObject = this.flujo;
      if (enlace.emisor && enlace.emisor.activo) enlace.emisor.cambiarFlujo(this.flujo);
      for (const pista of this.flujo.getVideoTracks()) {
        pista.addEventListener('ended', () => this.reconectar('La cámara se desconectó'));
      }
      try {
        await el.video.play();
      } catch (_) {
        /* algunos navegadores requieren un toque: el siguiente toque la reanuda */
      }
      ocultarAviso();
      actualizarEstadoGeneral();
      lampara.revisar(this.flujo);
    },

    detener() {
      if (this.flujo) {
        for (const p of this.flujo.getTracks()) {
          try { p.stop(); } catch (_) { /* ya detenida */ }
        }
      }
      this.flujo = null;
    },

    error(e) {
      const nombre = e && e.name;
      if (nombre === 'NotAllowedError' || nombre === 'SecurityError') {
        ponerEstado('Permiso de cámara denegado', 'error');
        mostrarAviso('Necesito permiso para usar la cámara. Actívalo en los ajustes del navegador para este sitio y toca Reintentar.', true);
      } else if (nombre === 'NotFoundError' || nombre === 'OverconstrainedError') {
        ponerEstado('Sin cámara', 'error');
        mostrarAviso('No encontré ninguna cámara. Puedes analizar una foto.', true);
      } else {
        this.reconectar('No se pudo abrir la cámara');
      }
    },

    async reconectar(motivo) {
      if (estado.modo !== 'camara' || document.hidden) return;
      const ms = espera(this.intentos++);
      ponerEstado(`${motivo}. Reintentando…`, 'aviso');
      await esperar(ms);
      if (estado.modo === 'camara' && !document.hidden) this.iniciar();
    },

    activa() {
      return !!(this.flujo && this.flujo.active && el.video.readyState >= 2 && el.video.videoWidth > 0);
    },
  };

  // ---------------- Análisis ----------------
  function prepararCuadro(fuente, anchoOriginal, altoOriginal) {
    const factor = Math.min(1, LADO_MAX / Math.max(anchoOriginal, altoOriginal));
    const ancho = Math.max(1, Math.round(anchoOriginal * factor));
    const alto = Math.max(1, Math.round(altoOriginal * factor));
    if (lienzoAnalisis.width !== ancho) lienzoAnalisis.width = ancho;
    if (lienzoAnalisis.height !== alto) lienzoAnalisis.height = alto;
    ctxAnalisis.imageSmoothingEnabled = true; ctxAnalisis.imageSmoothingQuality = 'high';  // se reinicia al cambiar el tamaño
    ctxAnalisis.drawImage(fuente, 0, 0, ancho, alto);
    const img = ctxAnalisis.getImageData(0, 0, ancho, alto);
    return { ancho, alto, factor, anchoOriginal, altoOriginal, pixeles: img.data.buffer };
  }

  /**
   * Solo cuenta lo que el usuario ve: la cámara muestra el video recortado (object-fit: cover), así que
   * una moneda fuera de la parte visible, o cortada por la orilla, no se cuenta (antes salía un "$2"
   * fantasma en la esquina, sin círculo).
   */
  function filtrarVisibles(monedas, cuadro) {
    const t = transformacion(cuadro.anchoOriginal, cuadro.altoOriginal, 'cubrir');
    if (!(t.esc > 0)) return monedas;
    const k = cuadro.factor / t.esc;   // pantalla -> coordenadas de análisis
    const x0 = Math.max(0, -t.dx * k), y0 = Math.max(0, -t.dy * k);
    const x1 = Math.min(cuadro.ancho, (t.ancho - t.dx) * k), y1 = Math.min(cuadro.alto, (t.alto - t.dy) * k);
    return monedas.filter((m) => {
      const margen = m.radio * 0.5;   // al menos tres cuartos de la moneda a la vista
      return m.x - margen >= x0 && m.x + margen <= x1 && m.y - margen >= y0 && m.y + margen <= y1;
    });
  }

  // ---------------- Movimiento ----------------
  // Mientras el celular se mueve, los cuadros salen borrosos (la IA se equivoca) y los círculos se
  // quedarían atrás de las monedas. Se compara la imagen en miniatura cada 100 ms; si se mueve, se
  // ocultan los círculos y no se cuenta. Si el umbral no se ajusta al celular (siempre "moviéndose"),
  // a los 2.5 s se deja de bloquear para que la app nunca se quede sin contar.
  const movimiento = {
    lienzo: document.createElement('canvas'),
    previo: null,
    moviendo: false,
    ultimoMovimiento: 0,
    quietoDesde: 0,
    moviendoDesde: 0,
    enRacha: false,
    ruido: 2,
    medir() {
      try {
        if (estado.modo !== 'camara' || estado.pausado || document.hidden || !camara.activa()) {
          this.previo = null; this.enRacha = false;
          return this.poner(false);
        }
        const w = 32, h = 24;
        const c = this.lienzo; if (c.width !== w) { c.width = w; c.height = h; }
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(el.video, 0, 0, w, h);
        const d = g.getImageData(0, 0, w, h).data;
        const gris = new Float32Array(w * h);
        for (let i = 0; i < w * h; i++) gris[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
        if (this.previo) {
          let suma = 0;
          for (let i = 0; i < gris.length; i++) suma += Math.abs(gris[i] - this.previo[i]);
          const dif = suma / gris.length;
          // El ruido de la cámara se aprende de los momentos quietos.
          if (!this.enRacha) this.ruido = this.ruido * 0.95 + Math.min(dif, 6) * 0.05;
          const umbralMov = Math.max(7, this.ruido * 3), umbralQuieto = Math.max(4, this.ruido * 2);
          const ahora = performance.now();
          if (dif > umbralMov) {
            this.ultimoMovimiento = ahora; this.quietoDesde = 0;
            if (!this.enRacha) { this.enRacha = true; this.moviendoDesde = ahora; }
            this.poner(ahora - this.moviendoDesde < 2500);
          } else if (dif < umbralQuieto) {
            if (!this.quietoDesde) this.quietoDesde = ahora;
            if (ahora - this.quietoDesde > 300) { this.enRacha = false; this.poner(false); }
          }
        }
        this.previo = gris;
      } catch (e) {
        this.poner(false);   // si falla la medición, se cuenta como siempre
      }
    },
    poner(valor) {
      if (valor === this.moviendo) return;
      this.moviendo = valor;
      if (el.pistaMover) el.pistaMover.hidden = !valor || estado.calibrando;
      if (valor) dibujar([]);
    },
    /** true si hubo movimiento desde que se tomó el cuadro (el resultado ya no corresponde). */
    desde(t) {
      return this.moviendo ||
        (this.enRacha && this.ultimoMovimiento >= t - 50 && performance.now() - this.moviendoDesde < 2500);
    },
  };
  setInterval(() => movimiento.medir(), 100);

  function aplicarResultado(res, cuadro, enVivo) {
    if (!res || res.error) {
      if (res && res.error && res.error !== 'aun-no-listo') console.warn('[análisis]', res.error);
      return;
    }
    if (!res.calibrada && res.escala) estado.escalaPrevia = res.escala;
    let monedas = res.monedas, mostrado;
    if (enVivo) {
      // Cuadro tomado con el celular en movimiento: se descarta y se conserva la última lectura.
      if (cuadro.tomado && movimiento.desde(cuadro.tomado)) return;
      let confirmadas = seguimiento.actualizar(filtrarVisibles(monedas, cuadro));
      if (detector.modo.id === 'ia') {
        // Desempate por tamaño con el radio promedio de cada moneda (más estable que el de un cuadro).
        const decididas = C.decidirConTamano(confirmadas.map((m) => ({ ...m, radio: m.radioMedio || m.radio })));
        confirmadas = confirmadas.map((m, i) => ({ ...m, id: decididas[i].id, confianza: decididas[i].confianza }));
      }
      mostrado = C.contar(confirmadas);
      monedas = confirmadas.filter((m) => m.vistaAhora);   // solo se dibuja lo que está en este cuadro
    } else {
      if (detector.modo.id === 'ia') {
        const conCorrecciones = monedas.map((m) => {
          const c = estado.correccionesFoto.find((k) => Math.hypot(k.x - m.x, k.y - m.y) <= m.radio);
          return c ? { ...m, fija: c.id } : m;
        });
        monedas = C.decidirConTamano(conCorrecciones);
      }
      mostrado = C.contar(monedas);
    }
    estado.fuente = cuadro;
    estado.ultimas = monedas;
    actualizarConteos(mostrado);
    enlace.enviar(monedas, mostrado, cuadro);
    dibujar(monedas);
    actualizarEstadoGeneral();
  }

  // Ritmo adaptable: en celulares lentos el análisis tarda más, así que se descansa al menos
  // lo mismo que tardó. Así el procesador nunca va al 100 % y la imagen de la cámara no se traba.
  const ritmo = {
    promedio: 0,
    registrar(ms) { this.promedio = this.promedio ? this.promedio * 0.8 + ms * 0.2 : ms; },
    pausa() { return Math.min(1500, Math.max(INTERVALO_MS, this.promedio)); },
  };

  async function ciclo() {
    try {
      if (estado.modo === 'camara' && !estado.pausado && !document.hidden && camara.activa() && detector.listo) {
        const cuadro = prepararCuadro(el.video, el.video.videoWidth, el.video.videoHeight);
        cuadro.tomado = performance.now();
        const res = await detector.analizar({
          ancho: cuadro.ancho, alto: cuadro.alto, pixeles: cuadro.pixeles,
          escalaCalibrada: estado.escalaCalibrada, escalaPrevia: estado.escalaPrevia,
        });
        if (res && typeof res.ms === 'number') ritmo.registrar(res.ms);
        if (estado.modo === 'camara' && !estado.pausado) aplicarResultado(res, cuadro, true);
      }
    } catch (e) {
      // Un cuadro malo nunca detiene el ciclo.
      console.warn('[ciclo]', e);
    } finally {
      setTimeout(ciclo, ritmo.pausa());
    }
  }

  async function analizarFoto(img, reintento = 0) {
    const cuadro = prepararCuadro(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
    estado.fuente = cuadro;
    dibujar([]);
    if (!detector.listo) {
      ponerEstado('Esperando al detector…', 'cargando');
      return; // se reintenta solo cuando el detector avise que está listo
    }
    // Si el detector todavía está con un cuadro de la cámara, se espera a que se libere en vez de
    // perder la foto (antes se quedaba en $0.00 si el usuario elegía la foto en ese instante).
    for (let intento = 0; intento < 40 && detector.pendiente; intento++) {
      await esperar(150);
      if (estado.imagenFoto !== img) return;   // el usuario ya eligió otra foto o salió del modo foto
    }
    if (!detector.listo) return;              // se reinició: se analiza al avisar que está listo
    const res = await detector.analizar({
      ancho: cuadro.ancho, alto: cuadro.alto, pixeles: cuadro.pixeles,
      escalaCalibrada: estado.escalaCalibrada, escalaPrevia: null,
    });
    if (estado.modo !== 'foto' || estado.imagenFoto !== img) return;
    if (!res) {
      if (reintento >= 3) { ponerEstado('No pude analizar la foto', 'error'); return; }
      ponerEstado('No pude analizar la foto · reintentando', 'aviso');
      setTimeout(() => { if (estado.imagenFoto === img) analizarFoto(img, reintento + 1); }, 1000);
      return;
    }
    aplicarResultado(res, cuadro, false);
  }

  function actualizarEstadoGeneral() {
    if (!detector.listo) return;
    const ia = detector.modo.id === 'ia';
    if (estado.modo === 'foto') {
      if (ia) ponerEstado('Foto · IA', 'ok');
      else ponerEstado(estado.escalaCalibrada ? 'Foto · calibrada' : 'Foto · tamaño estimado', estado.escalaCalibrada ? 'ok' : 'aviso');
    } else if (estado.pausado) {
      ponerEstado('En pausa', 'aviso');
    } else if (!camara.activa()) {
      ponerEstado('Esperando cámara…', 'cargando');
    } else if (ia) {
      ponerEstado('IA activa', 'ok');
    } else if (estado.escalaCalibrada) {
      ponerEstado('Calibrado (OK)', 'ok');
    } else {
      ponerEstado('Sin calibrar · estimando', 'aviso');
    }
  }

  // ---------------- Lámpara (flash) ----------------
  // Solo aparece si el celular y el navegador la permiten (Chrome en Android, sobre todo).
  const lampara = {
    pista: null,
    disponible(p) {
      try { return !!(p && p.getCapabilities && p.getCapabilities().torch); } catch (_) { return false; }
    },
    async revisar(flujo) {
      const p = flujo && flujo.getVideoTracks()[0];
      this.pista = null;
      // Algunos celulares reportan la lámpara un momento después de abrir la cámara.
      for (const ms of [0, 600, 1500]) {
        if (ms) await esperar(ms);
        if (!camara.flujo || camara.flujo !== flujo) return;
        if (this.disponible(p)) { this.pista = p; break; }
      }
      el.btnLampara.hidden = !this.pista;
      if (this.pista && estado.lampara) await this.aplicar(true);
      else this.pintar(false);
    },
    async aplicar(encender) {
      if (!this.pista) return false;
      try {
        await this.pista.applyConstraints({ advanced: [{ torch: encender }] });
        this.pintar(encender);
        return true;
      } catch (e) {
        console.warn('[lámpara]', e);
        this.pintar(false);
        mostrarCambioBreve('No se pudo usar la lámpara');
        return false;
      }
    },
    pintar(encendida) {
      el.btnLampara.setAttribute('aria-pressed', String(encendida));
      const texto = encendida ? 'Apagar lámpara' : 'Encender lámpara';
      el.btnLampara.setAttribute('aria-label', texto);
      el.btnLampara.title = texto;
    },
  };

  function mostrarCambioBreve(texto) {
    el.cambio.textContent = texto;
    clearTimeout(actualizarConteos.t);
    actualizarConteos.t = setTimeout(() => (el.cambio.textContent = ''), 2500);
  }

  el.btnLampara.addEventListener('click', async () => {
    const quiere = el.btnLampara.getAttribute('aria-pressed') !== 'true';
    if (await lampara.aplicar(quiere)) estado.lampara = quiere;
  });

  // ---------------- Modos ----------------
  function volverACamara() {
    estado.modo = 'camara';
    estado.imagenFoto = null;
    estado.fuente = null;
    reiniciarLectura();
    el.video.hidden = false;
    el.btnFoto.querySelector('span').textContent = 'Foto';
    el.btnPausa.disabled = false;
    el.btnCamara.disabled = false;
    dibujar([]);
    camara.iniciar();
  }

  function entrarModoFoto(img) {
    estado.modo = 'foto';
    estado.imagenFoto = img;
    estado.correccionesFoto = [];
    camara.detener();
    el.btnLampara.hidden = true;
    el.video.hidden = true;
    ocultarAviso();
    el.btnFoto.querySelector('span').textContent = 'En vivo';
    el.btnPausa.disabled = true;
    el.btnCamara.disabled = true;
    estado.totalMostrado = null;
    analizarFoto(img);
  }

  function cargarFoto(archivo) {
    if (!archivo || !archivo.type.startsWith('image/')) {
      mostrarAviso('Ese archivo no es una imagen. Elige una foto JPG o PNG.', false);
      return;
    }
    const url = URL.createObjectURL(archivo);
    const img = new Image();
    img.onload = () => {
      entrarModoFoto(img);
      URL.revokeObjectURL(url);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      mostrarAviso('No pude abrir esa foto. Prueba con otra.', false);
    };
    img.src = url;
  }

  // ---------------- Calibración ----------------
  let monedaParaCalibrar = null;

  function construirOpcionesCalibrar() {
    el.opciones.innerHTML = '';
    for (const d of C.DENOMINACIONES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'boton';
      b.textContent = d.nombre;
      b.addEventListener('click', () => {
        if (monedaParaCalibrar && detector.modo.id === 'ia') {
          // Con la IA, calibrar es corregir: esa moneda queda con el valor que dijo el usuario y su
          // tamaño sirve de referencia para desempatar las demás.
          if (estado.modo === 'foto') {
            estado.correccionesFoto = estado.correccionesFoto.filter((k) => Math.hypot(k.x - monedaParaCalibrar.x, k.y - monedaParaCalibrar.y) > monedaParaCalibrar.radio);
            estado.correccionesFoto.push({ x: monedaParaCalibrar.x, y: monedaParaCalibrar.y, id: d.id });
          } else {
            seguimiento.fijar(monedaParaCalibrar.pista, d.id);
          }
          avisarCambio(`Marcada como ${d.nombre}`);
        } else if (monedaParaCalibrar) {
          estado.escalaCalibrada = (monedaParaCalibrar.radio * 2) / d.diametro;
          guardarCalibracion(estado.escalaCalibrada);
          reiniciarLectura();
        }
        cerrarDialogo();
        alternarCalibrar(false);
        if (estado.modo === 'foto' && estado.imagenFoto) analizarFoto(estado.imagenFoto);
        actualizarEstadoGeneral();
      });
      el.opciones.appendChild(b);
    }
  }

  function cerrarDialogo() {
    try { el.dialogo.close(); } catch (_) { el.dialogo.removeAttribute('open'); }
  }

  function alternarCalibrar(activar) {
    estado.calibrando = activar;
    el.btnCalibrar.setAttribute('aria-pressed', String(activar));
    el.escenario.classList.toggle('calibrando', activar);
    el.pista.hidden = !activar;
  }

  function monedaEn(clientX, clientY) {
    const f = estado.fuente;
    if (!f || !estado.ultimas.length) return null;
    const r = el.capa.getBoundingClientRect();
    const t = transformacion(f.anchoOriginal, f.altoOriginal, estado.modo === 'foto' ? 'contener' : 'cubrir');
    const px = ((clientX - r.left - t.dx) / t.esc) * f.factor;
    const py = ((clientY - r.top - t.dy) / t.esc) * f.factor;
    let mejor = null;
    for (const m of estado.ultimas) {
      const d = Math.hypot(m.x - px, m.y - py);
      if (d <= m.radio * 1.6 && (!mejor || d < mejor.d)) mejor = { m, d };
    }
    return mejor ? mejor.m : null;
  }

  // ---------------- Eventos ----------------
  el.btnPausa.addEventListener('click', () => {
    estado.pausado = !estado.pausado;
    el.btnPausa.setAttribute('aria-pressed', String(estado.pausado));
    el.btnPausa.querySelector('span').textContent = estado.pausado ? 'Reanudar' : 'Pausar';
    if (estado.pausado) el.video.pause();
    else el.video.play().catch(() => {});
    actualizarEstadoGeneral();
  });

  el.btnCalibrar.addEventListener('click', () => alternarCalibrar(!estado.calibrando));

  el.btnFoto.addEventListener('click', () => {
    if (estado.modo === 'foto') volverACamara();
    else el.inputFoto.click();
  });
  el.avisoFoto.addEventListener('click', () => el.inputFoto.click());
  el.inputFoto.addEventListener('change', () => {
    cargarFoto(el.inputFoto.files && el.inputFoto.files[0]);
    el.inputFoto.value = '';
  });

  el.btnCamara.addEventListener('click', () => {
    estado.camaraFrontal = !estado.camaraFrontal;
    reiniciarLectura();
    camara.iniciar();
  });

  el.avisoReintentar.addEventListener('click', () => {
    ocultarAviso();
    if (!detector.worker) {
      detector.reinicios = 0;
      detector.iniciar();
    }
    if (estado.modo === 'camara') camara.iniciar();
  });

  el.capa.addEventListener('click', (ev) => {
    if (camara.flujo && el.video.paused && !estado.pausado) el.video.play().catch(() => {});
    if (!estado.calibrando) return;
    const m = monedaEn(ev.clientX, ev.clientY);
    if (!m) {
      el.pista.textContent = 'No encontré una moneda ahí. Toca justo encima de una.';
      return;
    }
    el.pista.textContent = 'Toca una moneda que conozcas para calibrar';
    monedaParaCalibrar = m;
    if (typeof el.dialogo.showModal === 'function') el.dialogo.showModal();
    else el.dialogo.setAttribute('open', '');
  });

  // ---------------- Vista en la laptop ----------------
  const enlace = {
    emisor: null,
    ultimoEnvio: 0,
    enviar(monedas, conteo, cuadro) {
      if (!this.emisor || !this.emisor.activo || !this.emisor.conexiones.size) return;
      const ahora = performance.now();
      if (ahora - this.ultimoEnvio < 150) return;   // ~6 por segundo es suficiente
      this.ultimoEnvio = ahora;
      // Coordenadas normalizadas (0..1) respecto al cuadro original: la laptop las dibuja sobre el video.
      const W = cuadro.anchoOriginal, H = cuadro.altoOriginal, f = cuadro.factor;
      this.emisor.enviar({
        tipo: 'resultado',
        total: C.totalDe(conteo),
        conteo,
        estado: el.estado.textContent,
        modo: detector.modo.id,
        monedas: monedas.map((m) => ({ x: m.x / f / W, y: m.y / f / H, r: m.radio / f / Math.max(W, H), id: m.id, c: Math.round(m.confianza * 100) / 100 })),
        proporcion: W / H,
      });
    },
    alCambiarEstado(tipo, dato) {
      el.btnLaptop.setAttribute('aria-pressed', String(tipo !== 'apagado' && tipo !== 'error'));
      if (tipo === 'esperando' || tipo === 'conectando') {
        el.codigoLaptop.textContent = dato;
        el.estadoLaptop.textContent = tipo === 'esperando' ? 'Esperando a la laptop…' : 'Conectando con el servidor…';
      } else if (tipo === 'conectado') {
        el.estadoLaptop.textContent = dato === 1 ? '✓ Laptop conectada' : `✓ ${dato} pantallas conectadas`;
      } else if (tipo === 'reintentando' || tipo === 'error') {
        el.estadoLaptop.textContent = dato;
      } else if (tipo === 'apagado') {
        el.codigoLaptop.textContent = '····';
        el.estadoLaptop.textContent = 'Transmisión detenida.';
      }
    },
  };

  el.urlVisor.textContent = new URL('visor.html', location.href).href.replace(/^https?:\/\//, '');
  el.btnLaptop.addEventListener('click', () => {
    if (!window.Enlace) {
      mostrarAviso('El enlace con la laptop no está disponible. Revisa tu conexión a internet y recarga la página.', false);
      return;
    }
    if (!enlace.emisor) enlace.emisor = new window.Enlace.Emisor({ alCambiarEstado: (t, d) => enlace.alCambiarEstado(t, d) });
    if (!enlace.emisor.activo) enlace.emisor.iniciar(camara.flujo);
    if (typeof el.dialogoLaptop.showModal === 'function') el.dialogoLaptop.showModal();
    else el.dialogoLaptop.setAttribute('open', '');
  });
  el.btnDetenerLaptop.addEventListener('click', () => {
    if (enlace.emisor) enlace.emisor.detener();
    try { el.dialogoLaptop.close(); } catch (_) { el.dialogoLaptop.removeAttribute('open'); }
  });

  el.btnQuitarCal.addEventListener('click', () => {
    seguimiento.quitarFijas();
    estado.correccionesFoto = [];
    estado.escalaCalibrada = null;
    guardarCalibracion(null);
    reiniciarLectura();
    cerrarDialogo();
    alternarCalibrar(false);
    if (estado.modo === 'foto' && estado.imagenFoto) analizarFoto(estado.imagenFoto);
    actualizarEstadoGeneral();
  });

  // Al salir de la app se libera la cámara (batería y privacidad); al volver, se reabre.
  document.addEventListener('visibilitychange', () => {
    if (estado.modo !== 'camara') return;
    if (document.hidden) camara.detener();
    else camara.iniciar();
  });

  window.addEventListener('resize', () => dibujar(estado.ultimas));

  // Último recurso: un error no previsto se registra y la app sigue.
  window.addEventListener('error', (e) => console.warn('[global]', e.message));
  window.addEventListener('unhandledrejection', (e) => console.warn('[promesa]', e.reason));

  // ---------------- Arranque ----------------
  construirChips();
  construirOpcionesCalibrar();
  actualizarConteos(C.contar([]));
  estado.totalMostrado = null;
  detector.iniciar();
  camara.iniciar();
  ciclo();

  // ---------------- Actualizaciones ----------------
  // El service worker sirve el código desde la red cuando hay internet. Además se busca una versión
  // nueva al volver a la app y cada 30 min; si llega, se recarga sola en modo cámara o se avisa.
  if ('serviceWorker' in navigator && window.isSecureContext) {
    const sw = navigator.serviceWorker;
    const elVersion = $('version');
    const avisoVersion = $('aviso-version');
    const pedirVersion = () => { if (sw.controller) sw.controller.postMessage({ tipo: 'version' }); };
    sw.addEventListener('message', (ev) => {
      const d = ev.data || {};
      if (d.tipo === 'version' && typeof d.version === 'string') elVersion.textContent = d.version.replace('contador-', '');
    });
    const habiaControlador = !!sw.controller;
    let recargando = false;
    sw.addEventListener('controllerchange', () => {
      // Primera instalación: el código ya es el de esta versión. Si no, la etiqueta se queda con la
      // versión que está corriendo hasta recargar.
      if (!habiaControlador) { pedirVersion(); return; }
      if (recargando) return;
      if (estado.modo === 'camara' && !estado.calibrando) {
        recargando = true;
        location.reload();
      } else {
        avisoVersion.hidden = false;
      }
    });
    $('btn-actualizar').addEventListener('click', () => { recargando = true; location.reload(); });
    sw.register('sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        pedirVersion();
        const buscar = () => reg.update().catch(() => {});
        setInterval(buscar, 30 * 60 * 1000);
        document.addEventListener('visibilitychange', () => { if (!document.hidden) buscar(); });
      })
      .catch((e) => console.warn('[sw]', e));
  }

  // Para pruebas automáticas.
  window.__contador = { estado, detector, camara, cargarFoto, enlace, movimiento, seguimiento };
})();
