/* OmeParty – Effekt-Katalog, Web-Audio, Canvas-Engine, Kamera, Output, IndexedDB */
'use strict';

/* ---------------------------------------------------------------------
 * Effekt-Katalog (geteilt zwischen Host & Viewer)
 * ------------------------------------------------------------------- */
const EFFECTS = [
  { id: 'flashbang', name: 'Flashbang', icon: '⚪', key: '1' },
  { id: 'oppmirror', name: 'Spiegel Gegenüber', icon: '🪞', key: '2', toggle: true },
];
const EFFECT_BY_ID = Object.fromEntries(EFFECTS.map(e => [e.id, e]));

/* ---------------------------------------------------------------------
 * Web-Audio-Engine (nur HOST spielt Sounds)
 *  fxBus      → Lautsprecher + Output-Stream (Effekt-Sounds, MP4-Audio)
 *  monitorBus → nur Lautsprecher (Skip-Ping, Toggle-Klick)
 * ------------------------------------------------------------------- */
const Sfx = {
  ctx: null,
  fxBus: null,
  comp: null,
  monitorBus: null,
  streamDest: null,
  live: new Set(),
  _noise: null,
  _curves: {},
  _warned: false,

  init() {
    if (this.ctx) return this.ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { Log.error('Web Audio API wird von diesem Browser nicht unterstützt'); return null; }
    const c = this.ctx = new AC();
    this.fxBus = c.createGain();
    this.fxBus.gain.value = 0.8;
    this.comp = c.createDynamicsCompressor();          // schützt vor Clipping bei Nuke & Co.
    this.comp.threshold.value = -10;
    this.comp.ratio.value = 8;
    this.fxBus.connect(this.comp);
    this.comp.connect(c.destination);
    this.streamDest = c.createMediaStreamDestination();
    this.comp.connect(this.streamDest);
    this.monitorBus = c.createGain();
    this.monitorBus.gain.value = 0.6;
    this.monitorBus.connect(c.destination);
    c.onstatechange = () => { this.updatePill(); Log.info(`AudioContext-Status: ${c.state}`); };
    this.updatePill();
    Log.ok(`AudioContext erstellt (${c.sampleRate} Hz, Status: ${c.state})`);
    return c;
  },

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(e => Log.warn('AudioContext.resume() fehlgeschlagen: ' + e.message));
    }
  },

  ready() {
    if (!this.ctx) this.init();
    if (!this.ctx) return false;
    if (this.ctx.state === 'suspended') {
      this.resume();
      if (!this._warned) {
        this._warned = true;
        Log.warn('AudioContext ist "suspended" – einmal in den Host-Tab klicken, damit Sounds hörbar sind (Autoplay-Policy).');
      }
    }
    return true;
  },

  updatePill() {
    const s = this.ctx ? this.ctx.state : '–';
    setPill('pillAudio', `Audio: ${s}`, s === 'running' ? 'ok' : this.ctx ? 'warn' : '');
  },

  setVolume(v) { if (this.fxBus) this.fxBus.gain.value = v; },

  stopAll() {
    for (const n of this.live) { try { n.stop(); } catch { /* bereits gestoppt */ } }
    this.live.clear();
  },

  track(node) {
    this.live.add(node);
    node.onended = () => this.live.delete(node);
  },

  noiseBuffer() {
    if (!this._noise) {
      const c = this.ctx, len = c.sampleRate * 2;
      const b = c.createBuffer(1, len, c.sampleRate);
      const d = b.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this._noise = b;
    }
    return this._noise;
  },

  curve(amount) {
    if (!this._curves[amount]) {
      const n = 2048, k = amount, curve = new Float32Array(n), deg = Math.PI / 180;
      for (let i = 0; i < n; i++) {
        const x = (i * 2) / n - 1;
        curve[i] = ((3 + k) * x * 20 * deg) / (Math.PI + k * Math.abs(x));
      }
      this._curves[amount] = curve;
    }
    return this._curves[amount];
  },

  env(param, now, vol, attack, hold, dur) {
    const v = Math.max(vol, 0.0002);
    param.setValueAtTime(0.0001, now);
    param.exponentialRampToValueAtTime(v, now + attack);
    if (hold > 0) param.setValueAtTime(v, now + attack + hold);
    param.exponentialRampToValueAtTime(0.0001, now + Math.max(dur, attack + hold + 0.02));
  },

  chain(src, { dist = 0, dest }) {
    let node = src;
    if (dist) {
      const ws = this.ctx.createWaveShaper();
      ws.curve = this.curve(dist);
      ws.oversample = '2x';
      node.connect(ws);
      node = ws;
    }
    const g = this.ctx.createGain();
    node.connect(g);
    g.connect(dest || this.fxBus);
    return g;
  },

  tone({ type = 'sine', f = 440, f2 = null, t = 0, dur = 0.5, vol = 0.3, attack = 0.005, hold = 0, dist = 0, dest = null } = {}) {
    const c = this.ctx, now = c.currentTime + t;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f, now);
    if (f2) o.frequency.exponentialRampToValueAtTime(Math.max(1, f2), now + dur);
    const g = this.chain(o, { dist, dest });
    this.env(g.gain, now, vol, attack, hold, dur);
    o.start(now);
    o.stop(now + dur + 0.05);
    this.track(o);
  },

  noise({ t = 0, dur = 1, vol = 0.5, type = 'lowpass', f = 1200, f2 = null, q = 0.7, attack = 0.005, hold = 0, dist = 0, dest = null } = {}) {
    const c = this.ctx, now = c.currentTime + t;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuffer();
    src.loop = true;
    const filt = c.createBiquadFilter();
    filt.type = type;
    filt.Q.value = q;
    filt.frequency.setValueAtTime(f, now);
    if (f2) filt.frequency.exponentialRampToValueAtTime(Math.max(10, f2), now + dur);
    src.connect(filt);
    const g = this.chain(filt, { dist, dest });
    this.env(g.gain, now, vol, attack, hold, dur);
    src.start(now);
    src.stop(now + dur + 0.05);
    this.track(src);
  },

  siren(t0, dur) {
    const c = this.ctx, now = c.currentTime + t0;
    const o = c.createOscillator();
    o.type = 'sawtooth';
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2400;
    const g = c.createGain();
    o.connect(lp); lp.connect(g); g.connect(this.fxBus);
    this.env(g.gain, now, 0.22, 0.05, dur - 0.4, dur);
    o.frequency.setValueAtTime(650, now);
    for (let s = 0; s < dur; s += 1) {
      o.frequency.linearRampToValueAtTime(1350, now + s + 0.5);
      o.frequency.linearRampToValueAtTime(650, now + s + 1);
    }
    o.start(now);
    o.stop(now + dur + 0.05);
    this.track(o);
  },
};

const SOUNDS = {
  flashbang() {
    Sfx.noise({ dur: 0.7, vol: 1, type: 'lowpass', f: 7000, f2: 250 });
    Sfx.tone({ type: 'sine', f: 120, f2: 35, dur: 0.6, vol: 0.9 });
    Sfx.tone({ type: 'sine', f: 4100, dur: 4.4, vol: 0.16, attack: 0.08, hold: 1.4 }); // Tinnitus
  },
  toggle() {
    Sfx.tone({ type: 'sine', f: 880, f2: 1320, dur: 0.08, vol: 0.08, dest: Sfx.monitorBus });
  },
  skip() {
    Sfx.tone({ type: 'sine', f: 660, dur: 0.18, vol: 0.25, dest: Sfx.monitorBus });
    Sfx.tone({ t: 0.15, type: 'sine', f: 990, dur: 0.32, vol: 0.25, dest: Sfx.monitorBus });
  },
};

/* ---------------------------------------------------------------------
 * Canvas-Effekte
 *  modify(st, p, el)  → verändert Zeichen-Parameter (Zoom, Shake, Filter …)
 *  overlay(ctx, p, el, st, E) → zeichnet über das Kamerabild
 *  p = Fortschritt 0..1, el = vergangene ms
 * ------------------------------------------------------------------- */
const FX = {
  flashbang: {
    dur: 4500,
    modify(st, p, el) {
      if (el < 1500) st.filters.push(`blur(${((1 - el / 1500) * 8).toFixed(2)}px)`);
      st.filters.push(`brightness(${(1 + (1 - p) * 1.5).toFixed(2)})`);
      st.shakeX += rand(-3, 3) * (1 - p);
    },
    overlay(ctx, p, el, st, E) {
      const a = el < 400 ? 1 : Math.max(0, 1 - (el - 400) / (this.dur - 400));
      ctx.globalAlpha = Math.pow(a, 0.7);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, E.W, E.H);
    },
  },


};

/* ---------------------------------------------------------------------
 * Render-Engine (HOST)
 * ------------------------------------------------------------------- */
const Engine = {
  W: CONFIG.width,
  H: CONFIG.height,
  canvas: null,
  ctx: null,
  video: null,
  outStream: null,
  active: new Map(),        // effectId → { start, dur, by }
  toggles: new Set(),       // oppmirror
  custom: new Map(),        // mp4Id → { id, name, url, video, srcNode, size, duration }
  customPlaying: null,
  frameNo: 0,
  fps: 0,
  _fpsFrames: 0,
  _fpsT: 0,
  _errLogged: false,
  started: false,

  init() {
    if (this.started) return;
    this.started = true;
    this.canvas = $('#stageCanvas');
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    this.video = h('video', { playsinline: true });
    this.video.muted = true;
    this.video.autoplay = true;

    const mk = (w, hh) => { const c = document.createElement('canvas'); c.width = w; c.height = hh; return c; };
    this.bufA = mk(this.W, this.H); this.actxA = this.bufA.getContext('2d');
    this.bufB = mk(this.W, this.H); this.actxB = this.bufB.getContext('2d');
    this.small = mk(64, 36); this.smallCtx = this.small.getContext('2d');

    this.noiseFrames = [];
    for (let i = 0; i < 4; i++) {
      const c = mk(320, 180), x = c.getContext('2d');
      const img = x.createImageData(320, 180);
      for (let j = 0; j < img.data.length; j += 4) {
        const v = (Math.random() * 255) | 0;
        img.data[j] = img.data[j + 1] = img.data[j + 2] = v;
        img.data[j + 3] = 255;
      }
      x.putImageData(img, 0, 0);
      this.noiseFrames.push(c);
    }
    const sl = mk(2, 4), slx = sl.getContext('2d');
    slx.fillStyle = 'rgba(0,0,0,0.45)';
    slx.fillRect(0, 0, 2, 2);
    this.scanPattern = this.ctx.createPattern(sl, 'repeat');

    this.startTicker();

    try {
      this.outStream = this.canvas.captureStream(CONFIG.fps);
      // bewusst KEIN Audio: Ton läuft über Discord, die App teilt nur Bild
      Log.ok(`Output-Stream erstellt: ${this.outStream.getVideoTracks().length} Video-Track (ohne Audio)`);
    } catch (e) {
      Log.error('canvas.captureStream() fehlgeschlagen: ' + e.message);
    }
  },

  startTicker() {
    // Worker-Timer statt requestAnimationFrame: rAF pausiert in Hintergrund-Tabs,
    // der Host-Tab liegt aber meist hinter Ome.tv → Worker tickt weiter.
    try {
      const src = 'let id=null;onmessage=e=>{clearInterval(id);if(e.data>0)id=setInterval(()=>postMessage(0),e.data);};';
      const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      w.onmessage = () => this.frame();
      w.postMessage(1000 / CONFIG.fps);
      this.ticker = w;
      Log.info(`Render-Loop gestartet (Worker-Timer, ${CONFIG.fps} FPS – läuft auch im Hintergrund-Tab)`);
    } catch (e) {
      this.ticker = setInterval(() => this.frame(), 1000 / CONFIG.fps);
      Log.warn('Worker-Timer nicht verfügbar → setInterval-Fallback (im Hintergrund-Tab gedrosselt!)', e.message);
    }
  },

  frame() {
    try {
      this.render(performance.now());
    } catch (e) {
      if (!this._errLogged) { this._errLogged = true; Log.error('Render-Fehler (weitere werden unterdrückt): ' + e.message); }
    }
    if (this.onFrame) { try { this.onFrame(); } catch (e) { /* VCam-Fehler stören den Render-Loop nicht */ } }
    this.frameNo++;
    this._fpsFrames++;
    const now = performance.now();
    if (now - this._fpsT >= 1000) {
      this.fps = Math.round((this._fpsFrames * 1000) / (now - this._fpsT));
      this._fpsFrames = 0;
      this._fpsT = now;
      setPill('pillFps', `FPS: ${this.fps}`, this.fps >= 25 ? 'ok' : 'warn');
    }
  },

  render(now) {
    const { ctx, W, H } = this;
    const st = {
      shakeX: 0, shakeY: 0, zoom: 1, filters: [],
      mirror: false,
      pixel: 0,
      rgb: 0,
      opp: this.toggles.has('oppmirror') ? this.oppSource() : null,
    };
    // Spiegel: Gegenüber immer seitenverkehrt, eigene Kamera nur wenn der Host „Spiegeln“ an hat
    if (st.opp) st.mirror = true;
    else if (typeof Settings !== 'undefined' && Settings.s && Settings.s.camMirror) st.mirror = true;

    const list = [];
    for (const [id, a] of this.active) {
      const el = now - a.start;
      const p = el / a.dur;
      if (p >= 1) { this.active.delete(id); continue; }
      const d = FX[id];
      if (d.modify) d.modify(st, p, el);
      list.push([d, p, el]);
    }

    // 1) Quelle zeichnen (mit Zoom/Shake/Spiegel/Filter/Pixel)
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'none';
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    ctx.filter = st.filters.length ? st.filters.join(' ') : 'none';
    ctx.translate(W / 2 + st.shakeX, H / 2 + st.shakeY);
    ctx.scale(st.zoom * (st.mirror ? -1 : 1), st.zoom);
    ctx.translate(-W / 2, -H / 2);
    if (st.pixel) {
      const sw = Math.round(W / st.pixel), sh = Math.round(H / st.pixel);
      if (this.small.width !== sw) { this.small.width = sw; this.small.height = sh; }
      this.drawSource(this.smallCtx, sw, sh, now, st.opp);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(this.small, 0, 0, W, H);
      ctx.imageSmoothingEnabled = true;
    } else {
      this.drawSource(ctx, W, H, now, st.opp);
    }
    ctx.restore();
    if (this.toggles.has('oppmirror') && !st.opp) this.oppHint();

    // 2) RGB-Split (VHS)
    if (st.rgb) this.rgbSplit(Math.round(st.rgb));

    // 3) Eigenes MP4 (Vollbild)
    this.drawCustom();

    // 4) Effekt-Overlays
    for (const [d, p, el] of list) {
      if (!d.overlay) continue;
      ctx.save();
      d.overlay(ctx, p, el, st, this);
      ctx.restore();
    }
  },

  /** Gegenüber aus dem live aufgenommenen Ome-Fenster (Bereich aus den Einstellungen) */
  oppSource() {
    if (typeof Shot === 'undefined' || !Shot.live()) return null;
    const v = Shot.video;
    if (!v || v.readyState < 2 || !v.videoWidth) return null;
    const r = (Settings.s && Settings.s.oppRect) || { x: 0, y: 0, w: 0.5, h: 1 };
    return { v, sx: r.x * v.videoWidth, sy: r.y * v.videoHeight, sw: Math.max(8, r.w * v.videoWidth), sh: Math.max(8, r.h * v.videoHeight) };
  },

  oppHint() {
    const { ctx, W } = this;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,.6)';
    ctx.fillRect(0, 0, W, 44);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('🪞 Spiegel: erst das Ome-Fenster verbinden', W / 2, 22);
    ctx.restore();
  },

  drawSource(c, w, hh, now, opp) {
    if (opp) {                                 // Bereich füllend (cover) zeichnen
      const s = Math.max(w / opp.sw, hh / opp.sh);
      const dw = opp.sw * s, dh = opp.sh * s;
      c.drawImage(opp.v, opp.sx, opp.sy, opp.sw, opp.sh, (w - dw) / 2, (hh - dh) / 2, dw, dh);
      return;
    }
    const v = this.video;
    if (v && v.readyState >= 2 && v.videoWidth) {
      const s = Math.max(w / v.videoWidth, hh / v.videoHeight);
      const dw = v.videoWidth * s, dh = v.videoHeight * s;
      c.drawImage(v, (w - dw) / 2, (hh - dh) / 2, dw, dh);
    } else {
      this.testPattern(c, w, hh, now);
    }
  },

  testPattern(c, w, hh, now) {
    const s = w / 1280, t = now / 1000;
    const g = c.createLinearGradient(0, 0, w, hh);
    g.addColorStop(0, `hsl(${(t * 20) % 360},60%,25%)`);
    g.addColorStop(1, `hsl(${(t * 20 + 140) % 360},60%,14%)`);
    c.fillStyle = g;
    c.fillRect(0, 0, w, hh);
    // Raster
    c.strokeStyle = 'rgba(255,255,255,0.07)';
    c.lineWidth = Math.max(1, s);
    c.beginPath();
    for (let x = 0; x < w; x += 80 * s) { c.moveTo(x, 0); c.lineTo(x, hh); }
    for (let y = 0; y < hh; y += 80 * s) { c.moveTo(0, y); c.lineTo(w, y); }
    c.stroke();
    // Farbbalken
    const bars = ['#fff', '#ff0', '#0ff', '#0f0', '#f0f', '#f00', '#00f'];
    bars.forEach((col, i) => { c.fillStyle = col; c.fillRect((i * w) / 7, 0, w / 7 + 1, 26 * s); });
    // bewegter Ball
    c.fillStyle = `hsl(${(t * 90) % 360},90%,60%)`;
    c.beginPath();
    c.arc(w / 2 + Math.cos(t) * w * 0.32, hh / 2 + Math.sin(t * 1.3) * hh * 0.28, 46 * s, 0, Math.PI * 2);
    c.fill();
    // Smiley in der Mitte (für Face-Zoom)
    const cx = w / 2, cy = hh / 2, r = 120 * s;
    c.fillStyle = '#ffd23f';
    c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#222';
    c.beginPath(); c.arc(cx - r * 0.35, cy - r * 0.25, r * 0.12, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.arc(cx + r * 0.35, cy - r * 0.25, r * 0.12, 0, Math.PI * 2); c.fill();
    c.strokeStyle = '#222';
    c.lineWidth = Math.max(1, 10 * s);
    c.beginPath(); c.arc(cx, cy + r * 0.05, r * 0.55, 0.15 * Math.PI, 0.85 * Math.PI); c.stroke();
    // Text
    c.fillStyle = '#fff';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `bold ${Math.max(6, 40 * s)}px system-ui, sans-serif`;
    c.fillText('TESTBILD – keine Kamera aktiv', w / 2, hh * 0.8);
    c.font = `${Math.max(5, 28 * s)}px ui-monospace, Consolas, monospace`;
    c.fillText(timeStr(), w / 2, hh * 0.88);
  },

  rgbSplit(off) {
    const { W, H, ctx } = this;
    for (const [cx, col] of [[this.actxA, '#f00'], [this.actxB, '#0ff']]) {
      cx.globalCompositeOperation = 'source-over';
      cx.drawImage(this.canvas, 0, 0);
      cx.globalCompositeOperation = 'multiply';
      cx.fillStyle = col;
      cx.fillRect(0, 0, W, H);
      cx.globalCompositeOperation = 'source-over';
    }
    ctx.save();
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(this.bufA, -off, 0);
    ctx.drawImage(this.bufB, off, 0);
    ctx.restore();
  },

  drawCustom() {
    if (!this.customPlaying) return;
    const c = this.custom.get(this.customPlaying);
    if (!c) { this.customPlaying = null; return; }
    const v = c.video;
    if (v.readyState < 2 || !v.videoWidth) return;
    // ganzes Video sichtbar (contain), Rand schwarz – nichts wird abgeschnitten
    const s = Math.min(this.W / v.videoWidth, this.H / v.videoHeight);
    const dw = v.videoWidth * s, dh = v.videoHeight * s;
    this.ctx.fillStyle = '#000';
    this.ctx.fillRect(0, 0, this.W, this.H);
    this.ctx.drawImage(v, (this.W - dw) / 2, (this.H - dh) / 2, dw, dh);
  },

  trigger(id, by = 'Host') {
    if (typeof id !== 'string') return false;
    if (id.startsWith('mp4-')) return this.playCustom(id, by);
    const meta = EFFECT_BY_ID[id];
    if (!meta) { Log.warn(`Unbekannter Effekt: "${id}"`); return false; }
    Sfx.ready();
    if (meta.toggle) {
      const on = !this.toggles.has(id);
      if (on) this.toggles.add(id); else this.toggles.delete(id);
      try { if (Sfx.ctx) SOUNDS.toggle(); } catch (e) { Log.warn('Toggle-Sound: ' + e.message); }
      Log.fx(`${meta.icon} ${meta.name} ${on ? 'AN' : 'AUS'} (von ${by})`);
      return true;
    }
    this.active.set(id, { start: performance.now(), dur: FX[id].dur, by });
    try { if (Sfx.ctx) SOUNDS[id](); } catch (e) { Log.error(`Sound für ${id} fehlgeschlagen: ${e.message}`); }
    Log.fx(`▶ ${meta.icon} ${meta.name} ausgelöst von ${by}`);
    return true;
  },

  playCustom(id, by) {
    const c = this.custom.get(id);
    if (!c) {
      Log.warn(`MP4-Effekt "${id}" ist beim Host nicht (mehr) hinterlegt`);
      return false;
    }
    Sfx.ready();
    if (!c.srcNode && Sfx.ctx) {
      try {
        c.srcNode = Sfx.ctx.createMediaElementSource(c.video);  // Audio → fxBus → Lautsprecher + Output-Stream
        c.srcNode.connect(Sfx.fxBus);
      } catch (e) {
        Log.warn(`Audio-Routing für "${c.name}" fehlgeschlagen (Video spielt trotzdem): ${e.message}`);
      }
    }
    if (this.customPlaying && this.customPlaying !== id) {
      const prev = this.custom.get(this.customPlaying);
      if (prev) prev.video.pause();
    }
    c.video.currentTime = 0;
    this.customPlaying = id;
    c.video.play()
      .then(() => Log.fx(`🎬 MP4 "${c.name}" gestartet (von ${by})`))
      .catch(e => { Log.error(`MP4 play() fehlgeschlagen: ${e.name} – ${e.message}`); if (this.customPlaying === id) this.customPlaying = null; });
    return true;
  },

  stopAll() {
    this.active.clear();
    this.toggles.clear();
    for (const c of this.custom.values()) c.video.pause();
    this.customPlaying = null;
    Sfx.stopAll();
    Log.fx('⛔ Alle Effekte, Toggles, MP4s und Sounds gestoppt');
  },
};

/* ---------------------------------------------------------------------
 * Kamera (HOST)
 * ------------------------------------------------------------------- */
const VIRTUAL_CAM_RE = /virtual|obs|omeparty|ometool|manycam|xsplit|snap camera|splitcam|vcam/i;

const Camera = {
  stream: null,
  cams: [],
  retryTimer: null,
  wanted: false,           // soll laufen → bei „belegt“ automatisch neu versuchen
  starting: false,

  isVirtual(label) { return VIRTUAL_CAM_RE.test(label || ''); },

  status(text, kind) {
    const el = $('#camStatus');
    if (!el) return;
    el.textContent = text || '';
    el.dataset.kind = kind || '';
    showEl(el, !!text);
  },

  async list() {
    const sel = $('#selCamera');
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
      Log.error('navigator.mediaDevices fehlt – Seite über http://localhost bzw. HTTPS öffnen (nicht file://).');
      sel.replaceChildren(h('option', { value: '', text: '(mediaDevices nicht verfügbar)' }));
      return;
    }
    try {
      const prev = sel.value;
      const devs = await navigator.mediaDevices.enumerateDevices();
      const cams = devs.filter(d => d.kind === 'videoinput');
      // echte Kameras zuerst, virtuelle (OBS …) ans Ende
      cams.sort((a, b) => this.isVirtual(a.label) - this.isVirtual(b.label));
      this.cams = cams;
      sel.replaceChildren();
      if (!cams.length) {
        sel.append(h('option', { value: '', text: '(keine Kamera gefunden)' }));
        Log.warn('Keine Videoeingänge gefunden');
        return;
      }
      cams.forEach((d, i) => sel.append(h('option', {
        value: d.deviceId,
        text: (d.label || `Kamera ${i + 1}`) + (this.isVirtual(d.label) ? '  (virtuell)' : ''),
      })));
      let saved = '';
      try { saved = localStorage.getItem('omeparty.camLabel') || ''; } catch { /* egal */ }
      const pick = (prev && cams.find(d => d.deviceId === prev))
        || (saved && cams.find(d => d.label === saved))
        || cams.find(d => d.label && !this.isVirtual(d.label))
        || cams[0];
      sel.value = pick.deviceId;
      const noLabels = cams.every(d => !d.label);
      Log.info(`${cams.length} Kamera(s) gefunden${noLabels ? ' – Namen erscheinen erst nach Kamera-Freigabe' : ''}`,
        cams.map(d => d.label || '(ohne Label)'));
    } catch (e) {
      Log.error('enumerateDevices() fehlgeschlagen: ' + e.message);
    }
  },

  /** Automatisch die echte Kamera holen – bei „belegt“ alle 3 s neu versuchen */
  async auto() {
    this.wanted = true;
    await this.list();
    if (this.cams.length && this.cams.every(d => !d.label)) {
      // Ohne Freigabe kennen wir die Namen nicht → kurz anfragen, dann echte Kamera wählen
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        s.getTracks().forEach(t => t.stop());
      } catch { /* Fehler meldet start() gleich ausführlich */ }
      await this.list();
    }
    return this.start({ auto: true });
  },

  scheduleRetry() {
    clearTimeout(this.retryTimer);
    if (!this.wanted || this.stream) return;
    this.retryTimer = setTimeout(() => { if (this.wanted && !this.stream) this.start({ auto: true, retry: true }); }, 3000);
  },

  async start(opts = {}) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      Log.error('getUserMedia nicht verfügbar (unsicherer Kontext?). Über http://localhost öffnen.');
      toast('Kamera-API nicht verfügbar – siehe Debug-Log', 'err');
      return;
    }
    if (this.starting) return;
    this.wanted = true;
    clearTimeout(this.retryTimer);
    const id = $('#selCamera').value;
    const chosen = this.cams.find(d => d.deviceId === id);
    if (chosen && this.isVirtual(chosen.label) && typeof VCam !== 'undefined' && VCam.on && /obs|omeparty/i.test(chosen.label)) {
      toast(`„${chosen.label}“ ist dein eigenes Ausgabebild – bitte die echte Kamera wählen.`, 'warn', 5000);
      this.status('Bitte die echte Kamera auswählen (nicht die virtuelle).', 'warn');
      return;
    }
    this.stop(true);
    this.wanted = true;
    this.starting = true;
    const constraints = {
      video: {
        deviceId: id ? { exact: id } : undefined,
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30 },
      },
      audio: false,
    };
    if (!opts.retry) Log.info('getUserMedia() angefragt …', { deviceId: id || '(Standard)' });
    try {
      this.stream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (e) {
      this.starting = false;
      const busy = e.name === 'NotReadableError' || e.name === 'AbortError';
      const hints = {
        NotAllowedError: 'Berechtigung verweigert – Kamera-Symbol in der Adressleiste prüfen.',
        NotReadableError: 'Kamera ist belegt – meist hat Ome.tv im Browser sie offen.',
        AbortError: 'Kamera ist belegt – meist hat Ome.tv im Browser sie offen.',
        OverconstrainedError: 'Gewählte Kamera nicht mehr verfügbar – Liste neu laden (↻).',
        NotFoundError: 'Keine passende Kamera gefunden.',
      };
      if (busy) {
        // nur beim ersten Mal melden, dann still weiter probieren
        if (!opts.retry) {
          Log.warn(`Kamera belegt (${e.name}) → neuer Versuch alle 3 s`);
          toast('Kamera ist belegt – ich versuche es automatisch weiter. Im Browser bei Ome „OmeTool“ wählen!', 'warn', 7000);
        }
        this.status('⏳ Kamera belegt – wähle bei Ome im Browser „OmeTool“ (oder schließe den Ome-Tab kurz). Neuer Versuch läuft automatisch …', 'warn');
        this.scheduleRetry();
      } else {
        this.wanted = false;
        Log.error(`getUserMedia fehlgeschlagen: ${e.name} – ${e.message}`, hints[e.name] || '');
        toast(`Kamera-Fehler: ${hints[e.name] || e.name}`, 'err', 5000);
        this.status('Kamera-Fehler: ' + (hints[e.name] || e.name), 'err');
      }
      return;
    }
    this.starting = false;
    const track = this.stream.getVideoTracks()[0];
    try { localStorage.setItem('omeparty.camLabel', track.label); } catch { /* egal */ }
    this.status('');
    track.onended = () => {
      Log.warn('Kamera-Track wurde beendet (Gerät getrennt?) → neuer Versuch');
      this.stream = null;
      if (Engine.video) Engine.video.srcObject = null;
      this.scheduleRetry();
    };
    Engine.video.srcObject = this.stream;
    try { await Engine.video.play(); } catch (e) { Log.warn('video.play(): ' + e.message); }
    const s = track.getSettings();
    Log.ok(`Kamera aktiv: ${track.label} – ${s.width}×${s.height} @ ${Math.round(s.frameRate || 0)} fps`);
    toast('Kamera aktiv', 'ok');
    await this.list();                       // jetzt mit Gerätenamen
    if (s.deviceId) $('#selCamera').value = s.deviceId;
  },

  stop(silent) {
    if (!silent) { this.wanted = false; clearTimeout(this.retryTimer); this.status(''); }
    if (!this.stream) return;
    for (const t of this.stream.getTracks()) t.stop();
    this.stream = null;
    if (Engine.video) Engine.video.srcObject = null;
    if (!silent) Log.info('Kamera gestoppt → Testbild aktiv');
  },
};

/* ---------------------------------------------------------------------
 * Output-Preview & Popout (HOST)
 * ------------------------------------------------------------------- */
const Output = {
  init() {
    $('#chkPreview').addEventListener('change', () => this.apply());
    $('#btnPopout').addEventListener('click', () => this.popout());
    this.apply();
  },

  apply() {
    const v = $('#outputPreview');
    if ($('#chkPreview').checked && Engine.outStream) {
      v.srcObject = Engine.outStream;
      v.play().catch(e => Log.warn('Preview play(): ' + e.message));
      showEl(v, true);
      Log.info('Output-Preview AN (zeigt exakt den captureStream, inkl. Effekte)');
    } else {
      v.srcObject = null;
      showEl(v, false);
      Log.info('Output-Preview AUS');
    }
  },

  popout() {
    if (!Engine.outStream) { Log.error('Kein Output-Stream vorhanden'); return; }
    const w = window.open('', 'omeparty-output', 'width=1280,height=760');
    if (!w) { Log.warn('Popup wurde blockiert – Popups für diese Seite erlauben'); toast('Popup blockiert', 'warn'); return; }
    const d = w.document;
    d.title = 'OmeParty Output';
    d.body.style.cssText = 'margin:0;background:#000;overflow:hidden';
    d.body.replaceChildren();
    const v = d.createElement('video');
    v.autoplay = true;
    v.muted = true;
    v.playsInline = true;
    v.style.cssText = 'width:100vw;height:100vh;object-fit:contain;display:block';
    v.srcObject = Engine.outStream;
    d.body.append(v);
    v.play().catch(e => Log.warn('Popout play(): ' + e.message));
    Log.ok('Output-Fenster geöffnet → in OBS per Fensteraufnahme „OmeParty Output“ einfangen');
  },
};

/* ---------------------------------------------------------------------
 * IndexedDB für MP4-Dateien (HOST)
 * ------------------------------------------------------------------- */
const Store = {
  db: null,
  open() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) { reject(new Error('IndexedDB nicht verfügbar')); return; }
      const r = indexedDB.open('omeparty', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('mp4', { keyPath: 'id' });
      r.onsuccess = () => { this.db = r.result; resolve(this.db); };
      r.onerror = () => reject(r.error);
    });
  },
  async tx(mode, fn) {
    const db = this.db || await this.open();
    return new Promise((resolve, reject) => {
      const t = db.transaction('mp4', mode);
      const req = fn(t.objectStore('mp4'));
      t.oncomplete = () => resolve(req ? req.result : undefined);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('Transaktion abgebrochen'));
    });
  },
  put(rec) { return this.tx('readwrite', s => s.put(rec)); },
  del(id) { return this.tx('readwrite', s => s.delete(id)); },
  all() { return this.tx('readonly', s => s.getAll()); },
};

