/* =====================================================================
 * OmeParty – Kern: Konfiguration, Helfer, Debug-Log, SHA-256
 * Ladereihenfolge: core.js → effects.js → app.js
 * ===================================================================== */
'use strict';

const CONFIG = {
  version: '0.8.3',
  peerPrefix: 'omeparty-v2-',   // wird vor den Raum-Code gesetzt → Peer-ID des Hosts
  width: 1280,
  height: 720,
  fps: 30,
  heartbeatMs: 4000,            // Viewer → Host Ping / Host → Viewer State
  viewerTimeoutMs: 30000,       // Host wirft Viewer ohne Ping raus
  hostTimeoutMs: 25000,         // Viewer reconnectet, wenn Host stumm ist
  connectTimeoutMs: 10000,
  chatHistory: 60,              // so viele Nachrichten bekommt ein neuer Viewer
  maxUploadMb: 60,              // MP4-Upload vom Remote-Admin zum Host
  // Download der Windows-App. Leer = automatisch aus der GitHub-Pages-Adresse
  // (https://NAME.github.io/REPO/ → github.com/NAME/REPO/releases/latest/download/OmeParty.exe)
  downloadUrl: '',

  // ---- ADMIN-PASSWORT -------------------------------------------------
  // Gespeichert wird nur der Hash von  adminSalt + ':' + Passwort  (SHA-256),
  // das Passwort selbst steht nirgends im Code.
  adminSalt: 'omeparty-admin-v2',
  adminHash: '5f947f81a8ea6b69f88eea64e53b943699f4e84e300b76b9b939c992526eba35',
  defaultAdminHash: '89251f2c36c80b774acdbbb2d3c709b2a8fcff0edd5ddf01516de534619c4273',
};

/* ---------------------------------------------------------------------
 * SHA-256 (pure JS – funktioniert auch ohne HTTPS, anders als crypto.subtle)
 * ------------------------------------------------------------------- */
const sha256Hex = (() => {
  const K = new Uint32Array(64);
  const primes = [];
  for (let n = 2; primes.length < 64; n++) if (primes.every(p => n % p)) primes.push(n);
  primes.forEach((p, i) => { K[i] = (Math.cbrt(p) % 1) * 2 ** 32; });
  const ror = (x, n) => (x >>> n) | (x << (32 - n));
  return function sha256Hex(str) {
    const bytes = new TextEncoder().encode(String(str));
    const len = bytes.length;
    const buf = new Uint8Array(((len + 9 + 63) >> 6) << 6);
    buf.set(bytes);
    buf[len] = 0x80;
    const dv = new DataView(buf.buffer);
    const bits = len * 8;
    dv.setUint32(buf.length - 8, Math.floor(bits / 2 ** 32));
    dv.setUint32(buf.length - 4, bits >>> 0);
    let H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const W = new Uint32Array(64);
    for (let off = 0; off < buf.length; off += 64) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
      for (let i = 16; i < 64; i++) {
        const a = W[i - 15], b = W[i - 2];
        const s0 = ror(a, 7) ^ ror(a, 18) ^ (a >>> 3);
        const s1 = ror(b, 17) ^ ror(b, 19) ^ (b >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      let [a, b, c, d, e, f, g, hh] = H;
      for (let i = 0; i < 64; i++) {
        const S1 = ror(e, 6) ^ ror(e, 11) ^ ror(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (hh + S1 + ch + K[i] + W[i]) >>> 0;
        const S0 = ror(a, 2) ^ ror(a, 13) ^ ror(a, 22);
        const mj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + mj) >>> 0;
        hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H = [H[0] + a, H[1] + b, H[2] + c, H[3] + d, H[4] + e, H[5] + f, H[6] + g, H[7] + hh].map(x => x >>> 0);
    }
    return H.map(x => x.toString(16).padStart(8, '0')).join('');
  };
})();
const adminHashOf = pw => sha256Hex(`${CONFIG.adminSalt}:${pw}`);

const fmtDur = ms => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return hrs ? `${hrs}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
};

/* ---------------------------------------------------------------------
 * Helpers
 * ------------------------------------------------------------------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    e.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return e;
}

const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const easeOut = p => 1 - Math.pow(1 - p, 3);
const uid = (n = 6) => Math.random().toString(36).slice(2, 2 + n).padEnd(n, '0');
const timeStr = (d = new Date()) =>
  d.toLocaleTimeString('de-DE', { hour12: false }) + '.' + String(d.getMilliseconds()).padStart(3, '0');
const shortTime = (d = new Date()) => d.toLocaleTimeString('de-DE', { hour12: false });
const showEl = (el, on = true) => el && el.classList.toggle('hidden', !on);

function setPill(id, text, kind = '') {
  const p = document.getElementById(id);
  if (!p) return;
  p.textContent = text;
  p.dataset.kind = kind;
}

function toast(msg, kind = 'info', ms = 3200) {
  const box = $('#toasts');
  if (!box) return;
  // gleiche Meldung schon sichtbar → nicht stapeln, nur länger anzeigen
  const same = Array.from(box.children).find(el => el.textContent === msg && !el.classList.contains('out'));
  if (same) { clearTimeout(same._t); same._t = setTimeout(() => { same.classList.add('out'); setTimeout(() => same.remove(), 300); }, ms); return; }
  const t = h('div', { class: `toast ${kind}`, text: msg });
  box.append(t);
  t._t = setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, ms);
}

function normalizeCode(raw) {
  let c = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
  if (/^\d{4}$/.test(c)) c = 'OME-' + c;
  if (/^OME\d{4}$/.test(c)) c = 'OME-' + c.slice(3);
  return c;
}

function safeParse(raw) {
  if (typeof raw !== 'string') return raw;
  try { return JSON.parse(raw); } catch { return null; }
}

/* ---------------------------------------------------------------------
 * Debug-Log
 * ------------------------------------------------------------------- */
const Log = {
  entries: [],
  max: 800,
  body: null,
  countEl: null,
  autoscroll: true,
  errCount: 0,

  init() {
    this.body = $('#debugBody');
    this.countEl = $('#debugCount');
    for (const e of this.entries) this.body.append(this.row(e));
    this.updateCount();
    $('#btnDebugToggle').addEventListener('click', () => this.setOpen($('#debugPanel').classList.contains('collapsed')));
    $('#selDebugFilter').addEventListener('change', e => { this.body.dataset.filter = e.target.value; this.scroll(true); });
    $('#chkAutoscroll').addEventListener('change', e => { this.autoscroll = e.target.checked; });
    $('#btnDebugClear').addEventListener('click', () => {
      this.entries = []; this.errCount = 0; this.body.replaceChildren(); this.updateCount();
    });
    $('#btnDebugCopy').addEventListener('click', () => this.copy());
    $('#btnDebugDump').addEventListener('click', () => App.dump());
    let open = false;
    try { open = localStorage.getItem('omeparty.debugOpen') === '1'; } catch { /* privater Modus */ }
    this.setOpen(open);
  },

  setOpen(open) {
    $('#debugPanel').classList.toggle('collapsed', !open);
    document.body.classList.toggle('debug-open', open);
    try { localStorage.setItem('omeparty.debugOpen', open ? '1' : '0'); } catch { /* egal */ }
    if (open) this.scroll(true);
  },

  fmt(d) {
    try {
      const s = typeof d === 'string' ? d : JSON.stringify(d);
      return s.length > 3000 ? s.slice(0, 3000) + '…' : s;
    } catch { return String(d); }
  },

  row(e) {
    const r = h('div', { class: 'log-row', dataset: { level: e.level } },
      h('span', { class: 'log-t', text: e.t }),
      h('span', { class: 'log-l', text: e.level.toUpperCase() }),
      h('span', { class: 'log-m', text: e.msg }));
    if (e.data !== undefined) r.append(h('span', { class: 'log-d', text: this.fmt(e.data) }));
    return r;
  },

  add(level, msg, data) {
    const e = { t: timeStr(), level, msg: String(msg), data };
    this.entries.push(e);
    if (level === 'error') this.errCount++;
    const cfn = level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'log';
    // eslint-disable-next-line no-console
    console[cfn](`[OmeParty ${e.t}] [${level.toUpperCase()}] ${e.msg}`, data !== undefined ? data : '');
    if (!this.body) return;
    if (this.entries.length > this.max) {
      const old = this.entries.shift();
      if (old.level === 'error') this.errCount = Math.max(0, this.errCount - 1);
      this.body.firstChild && this.body.firstChild.remove();
    }
    this.body.append(this.row(e));
    this.updateCount();
    this.scroll();
  },

  updateCount() {
    if (!this.countEl) return;
    this.countEl.textContent = this.errCount ? `${this.entries.length} · ${this.errCount} Fehler` : String(this.entries.length);
    $('#btnDebugToggle').classList.toggle('has-error', this.errCount > 0);
  },

  scroll(force) {
    if (this.body && (this.autoscroll || force)) this.body.scrollTop = this.body.scrollHeight;
  },

  copy() {
    const txt = this.entries
      .map(e => `[${e.t}] ${e.level.toUpperCase().padEnd(5)} ${e.msg}${e.data !== undefined ? ' ' + this.fmt(e.data) : ''}`)
      .join('\n');
    if (!navigator.clipboard) { toast('Clipboard-API nicht verfügbar', 'err'); return; }
    navigator.clipboard.writeText(txt).then(
      () => toast('Debug-Log kopiert', 'ok'),
      err => toast('Kopieren fehlgeschlagen: ' + err.message, 'err'));
  },
};
for (const lvl of ['info', 'ok', 'warn', 'error', 'net', 'fx', 'vote', 'ghost']) {
  Log[lvl] = (m, d) => Log.add(lvl, m, d);
}

window.addEventListener('error', e => {
  Log.error(`Uncaught Error: ${e.message}`, { file: e.filename, line: e.lineno, col: e.colno });
});
window.addEventListener('unhandledrejection', e => {
  const r = e.reason;
  Log.error(`Unhandled Promise Rejection: ${(r && (r.message || r.name)) || r}`);
});

/* ---------------------------------------------------------------------
 * Hintergrund-feste Intervalle
 * Browser drosseln setInterval in Hintergrund-Tabs auf ~1×/Minute.
 * Timer aus einem Worker werden nicht gedrosselt → Heartbeats bleiben stabil.
 * ------------------------------------------------------------------- */
const bgTimer = (() => {
  const cbs = new Map();
  let worker = null;
  let seq = 0;
  try {
    const src = 'const t={};onmessage=e=>{const[c,id,ms]=e.data;if(c==="set")t[id]=setInterval(()=>postMessage(id),ms);else{clearInterval(t[id]);delete t[id];}};';
    worker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    worker.onmessage = e => {
      const fn = cbs.get(e.data);
      if (!fn) return;
      try { fn(); } catch (err) { Log.error('Timer-Fehler: ' + err.message); }
    };
  } catch (e) {
    worker = null;
  }
  return {
    every(fn, ms) {
      if (!worker) return setInterval(fn, ms);
      const id = ++seq;
      cbs.set(id, fn);
      worker.postMessage(['set', id, ms]);
      return id;
    },
  };
})();

