/*
 * Enlace celular ↔ laptop con WebRTC (PeerJS).
 * El celular es el "emisor": manda el video de la cámara y los resultados del conteo.
 * La laptop es el "visor": se conecta con un código de 4 dígitos.
 * Todo con reconexión automática; si el enlace falla, el celular sigue contando solo.
 */
/* global Peer */
(function (raiz) {
  'use strict';

  const PREFIJO = 'contador-monedas-mx-';
  // Servidor de señalización. Por defecto, el público y gratuito de PeerJS; se puede
  // cambiar con ?senal=host:puerto (útil para pruebas o si el público no responde).
  function opcionesPeer() {
    const p = new URLSearchParams(location.search).get('senal');
    if (!p) return { debug: 1 };
    const [host, puerto] = p.split(':');
    return { host, port: Number(puerto) || 443, path: '/', secure: location.protocol === 'https:' && host !== 'localhost', debug: 1 };
  }

  const espera = (intento) => Math.min(15000, 1000 * 2 ** intento);

  function codigoAleatorio() {
    return String(Math.floor(1000 + Math.random() * 9000));
  }

  /** Emisor (celular). */
  /** Limita bitrate y cuadros por segundo del video enviado (si el navegador lo permite). */
  function limitarVideo(pc) {
    if (!pc || typeof pc.getSenders !== 'function') return;
    for (const emisor of pc.getSenders()) {
      if (!emisor.track || emisor.track.kind !== 'video' || !emisor.getParameters) continue;
      try {
        const p = emisor.getParameters();
        if (!p.encodings || !p.encodings.length) continue;   // aún no negociado; se reintenta luego
        p.encodings[0].maxBitrate = 900000;
        p.encodings[0].maxFramerate = 15;
        emisor.setParameters(p).catch(() => { /* no soportado: se queda como estaba */ });
      } catch (_) { /* no soportado */ }
    }
  }

  class Emisor {
    constructor({ alCambiarEstado }) {
      this.alCambiarEstado = alCambiarEstado || (() => {});
      this.peer = null;
      this.conexiones = new Set();
      this.llamadas = new Set();
      this.flujo = null;
      this.codigo = null;
      this.intentos = 0;
      this.activo = false;
    }

    iniciar(flujo) {
      this.activo = true;
      this.flujo = flujo || null;
      this.crearPeer(this.codigo || codigoAleatorio());
    }

    crearPeer(codigo) {
      if (typeof Peer === 'undefined') return this.alCambiarEstado('error', 'No se cargó el módulo de enlace.');
      this.destruirPeer();
      this.codigo = codigo;
      this.alCambiarEstado('conectando', codigo);
      const peer = new Peer(PREFIJO + codigo, opcionesPeer());
      this.peer = peer;
      peer.on('open', () => { this.intentos = 0; this.alCambiarEstado('esperando', codigo); });
      peer.on('connection', (con) => this.aceptar(con));
      peer.on('disconnected', () => {
        // Se perdió el servidor de señalización: las conexiones activas siguen; se reintenta.
        if (!this.activo || peer.destroyed) return;
        setTimeout(() => { try { if (!peer.destroyed) peer.reconnect(); } catch (_) { /* se recrea abajo */ } }, espera(this.intentos++));
      });
      peer.on('error', (e) => {
        if (!this.activo) return;
        if (e.type === 'unavailable-id') return this.crearPeer(codigoAleatorio()); // código ocupado: otro
        if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(e.type)) {
          this.alCambiarEstado('reintentando', 'Sin conexión con el servidor. Reintentando…');
          setTimeout(() => this.activo && this.crearPeer(this.codigo), espera(this.intentos++));
        }
      });
    }

    aceptar(con) {
      con.on('open', () => {
        this.conexiones.add(con);
        this.alCambiarEstado('conectado', this.conexiones.size);
        this.llamar(con.peer);
      });
      con.on('data', (d) => { if (d && d.tipo === 'pedir-video') this.llamar(con.peer); });
      const cerrar = () => {
        this.conexiones.delete(con);
        if (this.activo) this.alCambiarEstado(this.conexiones.size ? 'conectado' : 'esperando', this.conexiones.size || this.codigo);
      };
      con.on('close', cerrar);
      con.on('error', cerrar);
    }

    llamar(idVisor) {
      if (!this.flujo || !this.peer || this.peer.destroyed) return;
      try {
        const llamada = this.peer.call(idVisor, this.flujo);
        if (!llamada) return;
        this.llamadas.add(llamada);
        llamada.on('close', () => this.llamadas.delete(llamada));
        llamada.on('error', () => this.llamadas.delete(llamada));
        // Video más ligero para la laptop: así el celular tiene procesador libre para detectar.
        const aligerar = () => limitarVideo(llamada.peerConnection);
        aligerar(); setTimeout(aligerar, 1500); setTimeout(aligerar, 5000);
      } catch (e) {
        console.warn('[enlace] no se pudo mandar el video', e);
      }
    }

    /** Cuando la cámara se reconecta o cambia, el video nuevo se manda a todos los visores. */
    cambiarFlujo(flujo) {
      this.flujo = flujo;
      for (const l of this.llamadas) { try { l.close(); } catch (_) { /* ya cerrada */ } }
      this.llamadas.clear();
      for (const c of this.conexiones) this.llamar(c.peer);
    }

    enviar(datos) {
      for (const c of this.conexiones) {
        try { if (c.open) c.send(datos); } catch (_) { /* un visor caído no afecta a los demás */ }
      }
    }

    detener() {
      this.activo = false;
      this.destruirPeer();
      this.alCambiarEstado('apagado');
    }

    destruirPeer() {
      for (const l of this.llamadas) { try { l.close(); } catch (_) { /* nada */ } }
      for (const c of this.conexiones) { try { c.close(); } catch (_) { /* nada */ } }
      this.llamadas.clear(); this.conexiones.clear();
      if (this.peer) { try { this.peer.destroy(); } catch (_) { /* nada */ } }
      this.peer = null;
    }
  }

  /** Visor (laptop). */
  class Visor {
    constructor({ alCambiarEstado, alRecibirDatos, alRecibirVideo }) {
      this.alCambiarEstado = alCambiarEstado || (() => {});
      this.alRecibirDatos = alRecibirDatos || (() => {});
      this.alRecibirVideo = alRecibirVideo || (() => {});
      this.peer = null; this.con = null; this.codigo = null; this.intentos = 0; this.activo = false;
      this.ultimoDato = 0;
      this.vigia = null;
    }

    conectar(codigo) {
      this.activo = true;
      this.codigo = codigo;
      this.intentos = 0;
      this.crearPeer();
      clearInterval(this.vigia);
      // Perro guardián: si no llegan datos en 8 s, se reconecta.
      this.vigia = setInterval(() => {
        if (this.activo && this.con && this.con.open && Date.now() - this.ultimoDato > 8000) this.reconectar('Sin datos del celular');
      }, 2000);
    }

    crearPeer() {
      if (typeof Peer === 'undefined') return this.alCambiarEstado('error', 'No se cargó el módulo de enlace.');
      if (this.peer && !this.peer.destroyed) return this.abrirConexion();
      const peer = new Peer(undefined, opcionesPeer());
      this.peer = peer;
      peer.on('open', () => this.abrirConexion());
      peer.on('call', (llamada) => {
        llamada.answer();
        llamada.on('stream', (s) => this.alRecibirVideo(s));
      });
      peer.on('disconnected', () => {
        if (this.activo && !peer.destroyed) setTimeout(() => { try { peer.reconnect(); } catch (_) { /* nada */ } }, espera(this.intentos++));
      });
      peer.on('error', (e) => {
        if (!this.activo) return;
        if (e.type === 'peer-unavailable') {
          this.alCambiarEstado('no-encontrado', 'No encuentro ese código. Revisa que el celular tenga abierta la opción Laptop.');
          return setTimeout(() => this.activo && this.abrirConexion(), espera(this.intentos++));
        }
        this.reconectar('Error de conexión (' + e.type + ')');
      });
    }

    abrirConexion() {
      if (!this.activo || !this.peer || this.peer.destroyed) return;
      this.alCambiarEstado('conectando', this.codigo);
      const con = this.peer.connect(PREFIJO + this.codigo, { reliable: false, serialization: 'json' });
      this.con = con;
      con.on('open', () => { this.intentos = 0; this.ultimoDato = Date.now(); this.alCambiarEstado('conectado', this.codigo); });
      con.on('data', (d) => { this.ultimoDato = Date.now(); this.alRecibirDatos(d); });
      con.on('close', () => this.reconectar('Se cerró la conexión'));
      con.on('error', () => this.reconectar('Falló la conexión'));
    }

    pedirVideo() {
      try { if (this.con && this.con.open) this.con.send({ tipo: 'pedir-video' }); } catch (_) { /* nada */ }
    }

    reconectar(motivo) {
      if (!this.activo) return;
      try { if (this.con) this.con.close(); } catch (_) { /* nada */ }
      this.con = null;
      const ms = espera(this.intentos++);
      this.alCambiarEstado('reintentando', `${motivo}. Reintentando en ${Math.round(ms / 1000)} s…`);
      clearTimeout(this.t);
      this.t = setTimeout(() => this.crearPeer(), ms);
    }

    desconectar() {
      this.activo = false;
      clearInterval(this.vigia); clearTimeout(this.t);
      try { if (this.con) this.con.close(); } catch (_) { /* nada */ }
      try { if (this.peer) this.peer.destroy(); } catch (_) { /* nada */ }
      this.peer = null; this.con = null;
      this.alCambiarEstado('apagado');
    }
  }

  raiz.Enlace = { Emisor, Visor, PREFIJO };
})(window);
