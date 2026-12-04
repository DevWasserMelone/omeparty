/* =====================================================================
 * OmeParty – App: Rollen, Netzwerk, Chat, Skip-Vote, Admin, Screenshot,
 * Statistik, Effekt-Verwaltung.   (braucht core.js + effects.js)
 * ===================================================================== */
'use strict';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const UPLOAD_CHUNK = 64 * 1024;

/* Desktop-App (Electron) stellt window.omeDesktop bereit – im Browser ist das null */
const DESKTOP = window.omeDesktop && window.omeDesktop.isDesktop ? window.omeDesktop : null;

const Desktop = {
  /** Bei erfolgreicher Abstimmung: zu Ome wechseln und skippen (Start-Knopf klicken oder ESC) */
  async skip() {
    if (Settings.s.skipMode === 'esc' || !DESKTOP.clickNext) return this.esc();
    const needle = Settings.s.omeTitle;
    try {
      const r = await DESKTOP.clickNext({ needle, labels: Settings.s.nextLabel });
      if (!r.ok) throw new Error(r.error);
      const [kind, title] = r.result.split('|');
      if (kind === 'CLICK' || kind === 'CLICKACT') {
        Log.ok(`🖱 „Start“ in „${title}“ geklickt${kind === 'CLICKACT' ? ' (Fenster nach vorne geholt)' : ''}`);
        toast('⏭ Ome geskippt', 'ok');
      } else if (kind === 'NOWIN') {
        Log.warn(`Kein Fenster mit „${needle}“ im Titel – Ome-Tab muss im Browser der aktive Tab sein`);
        toast('Ome-Fenster nicht gefunden – ist der Ome-Tab im Browser aktiv?', 'warn', 5000);
      } else if (kind === 'NOFOCUS') {
        Log.warn(`Windows hat „${title}“ nicht nach vorne gelassen – nicht geklickt`);
        toast('Ome-Fenster ließ sich nicht aktivieren – bitte selbst skippen', 'warn', 5000);
      } else if (kind === 'NOBTN') {
        Log.warn(`Knopf „${Settings.s.nextLabel}“ in „${title}“ nicht gefunden (Admin → Ome-Fenster → Beschriftung prüfen)`);
        toast('„Start“-Knopf in Ome nicht gefunden – bitte selbst skippen', 'warn', 5000);
      } else {
        Log.warn('Skip-Helfer: ' + r.result);
      }
    } catch (e) {
      Log.error('Ome-Skip fehlgeschlagen: ' + e.message);
      toast('Ome-Skip fehlgeschlagen – siehe Debug-Log', 'err');
    }
  },

  async esc() {
    const needle = Settings.s.omeTitle, count = Settings.s.escCount;
    try {
      const r = await DESKTOP.sendEsc({ needle, count, gap: 150 });
      if (!r.ok) throw new Error(r.error);
      const sep = r.result.indexOf('|');
      const kind = r.result.slice(0, sep), title = r.result.slice(sep + 1);
      if (kind === 'OK' || kind === 'ACT') {
        Log.ok(`⌨ ${count}× ESC an „${title}“ gesendet${kind === 'ACT' ? ' (Fenster nach vorne geholt)' : ''}`);
        toast(`⏭ ${count}× ESC an Ome gesendet`, 'ok');
      } else if (kind === 'NOWIN') {
        Log.warn(`Kein Fenster mit „${needle}“ im Titel gefunden – ESC NICHT gesendet. Ist der Ome-Tab im Browser der aktive Tab?`);
        toast('Ome-Fenster nicht gefunden – bitte selbst ESC drücken', 'warn', 5000);
      } else if (kind === 'NOFOCUS') {
        Log.warn(`Windows hat das Fenster „${title}“ nicht nach vorne gelassen – ESC NICHT gesendet`);
        toast('Ome-Fenster ließ sich nicht aktivieren – bitte selbst ESC drücken', 'warn', 5000);
      } else {
        Log.warn('ESC-Helfer: ' + r.result);
      }
    } catch (e) {
      Log.error('ESC senden fehlgeschlagen: ' + e.message);
      toast('ESC senden fehlgeschlagen – siehe Debug-Log', 'err');
    }
  },

  async find() {
    const r = await DESKTOP.findWindows(Settings.s.omeTitle);
    if (!r.ok) throw new Error(r.error);
    return r;
  },
};

/* ---------------------------------------------------------------------
 * Einstellungen (liegen beim HOST in localStorage)
 * ------------------------------------------------------------------- */
const HOST_KEYS = ['voteMode', 'voteFixed', 'volume', 'omeTitle', 'escAuto', 'escCount', 'skipMode', 'nextLabel'];   // darf der Host ohne Admin ändern
const numIn = (lo, hi, round = true) => v => {
  const n = Number(v);
  if (!Number.isFinite(n)) return undefined;
  return clamp(round ? Math.round(n) : n, lo, hi);
};
const SETTINGS_SCHEMA = {
  voteMode: v => (['majority', 'all', 'fixed'].includes(v) ? v : undefined),
  voteFixed: numIn(1, 50),
  volume: numIn(0, 1, false),
  skipSound: v => !!v,
  escSim: v => !!v,
  chatOverlay: v => !!v,
  chatOverlayMs: numIn(1000, 30000),
  chatMaxLen: numIn(20, 500),
  chatCooldownMs: numIn(0, 30000),
  webhookUrl: v => { const s = String(v || '').trim(); return s === '' || Shot.validUrl(s) ? s : undefined; },
  webhookName: v => String(v || '').trim().slice(0, 32) || 'OmeParty',
  shotFormat: v => (['png', 'jpeg'].includes(v) ? v : undefined),
  shotWithStats: v => !!v,
  omeTitle: v => String(v || '').trim().slice(0, 80) || undefined,
  escAuto: v => !!v,
  escCount: numIn(1, 5),
  skipMode: v => (['click', 'esc'].includes(v) ? v : undefined),
  nextLabel: v => String(v || '').trim().slice(0, 80) || undefined,
};

const Settings = {
  defaults: {
    voteMode: 'majority', voteFixed: 2, volume: 0.8,
    skipSound: true, escSim: false,
    chatOverlay: true, chatOverlayMs: 6000, chatMaxLen: 200, chatCooldownMs: 1500,
    webhookUrl: '', webhookName: 'OmeParty', shotFormat: 'png', shotWithStats: true,
    omeTitle: 'OmeTV,Ome.tv,Ome TV', escAuto: true, escCount: 2, skipMode: 'click', nextLabel: 'Start,Weiter,Next',
    disabled: [],
  },
  s: null,

  load() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem('omeparty.settings') || '{}') || {}; } catch { /* kaputt → Standard */ }
    this.s = { ...this.defaults, ...saved };
    if (!Array.isArray(this.s.disabled)) this.s.disabled = [];
  },

  save() {
    try { localStorage.setItem('omeparty.settings', JSON.stringify(this.s)); }
    catch (e) { Log.warn('Einstellungen konnten nicht gespeichert werden: ' + e.message); }
  },

  patch(p, isAdmin) {
    const changed = [], denied = [], invalid = [];
    for (const [k, v] of Object.entries(p || {})) {
      if (!SETTINGS_SCHEMA[k]) { invalid.push(k); continue; }
      if (!isAdmin && !HOST_KEYS.includes(k)) { denied.push(k); continue; }
      const val = SETTINGS_SCHEMA[k](v);
      if (val === undefined) { invalid.push(k); continue; }
      if (this.s[k] !== val) { this.s[k] = val; changed.push(k); }
    }
    if (changed.length) { this.save(); this.apply(); }
    return { changed, denied, invalid };
  },

  apply() { Sfx.setVolume(this.s.volume); },
};

/* ---------------------------------------------------------------------
 * Effekt-Bibliothek (eingebaut + eigene MP4, an/aus)
 * ------------------------------------------------------------------- */
const FxLib = {
  all() {
    const builtin = EFFECTS.map(e => ({ id: e.id, name: e.name, icon: e.icon, toggle: !!e.toggle, custom: false }));
    const custom = Array.from(Engine.custom.values()).map(c => ({
      id: c.id, name: c.name, icon: '🎬', toggle: false, custom: true,
      dur: c.duration ? Math.round(c.duration) : null, size: c.size,
    }));
    return [...builtin, ...custom].map(e => ({ ...e, enabled: !Settings.s.disabled.includes(e.id) }));
  },
  enabled() { return this.all().filter(e => e.enabled); },
  exists(id) { return !!EFFECT_BY_ID[id] || Engine.custom.has(id); },
  isEnabled(id) { return this.exists(id) && !Settings.s.disabled.includes(id); },
  setEnabled(id, on) {
    const d = new Set(Settings.s.disabled);
    if (on) d.delete(id); else d.add(id);
    Settings.s.disabled = Array.from(d);
    Settings.save();
    if (!on) {                                      // laufenden Effekt sofort beenden
      Engine.active.delete(id);
      Engine.toggles.delete(id);
      if (Engine.customPlaying === id) {
        const c = Engine.custom.get(id);
        if (c) c.video.pause();
        Engine.customPlaying = null;
      }
    }
  },
};

/* ---------------------------------------------------------------------
 * Eigene MP4-Effekte (HOST, IndexedDB)
 * ------------------------------------------------------------------- */
const Custom = {
  async restore() {
    try {
      const recs = await Store.all();
      recs.sort((a, b) => (a.added || 0) - (b.added || 0));
      for (const r of recs) this.register(r.id, r.name, r.blob);
      Log.ok(`${recs.length} MP4-Effekt(e) aus IndexedDB geladen`);
    } catch (e) {
      Log.warn('MP4-Wiederherstellung aus IndexedDB fehlgeschlagen: ' + e.message);
    }
    Host.update();
  },

  async addFiles(files) {
    for (const f of files) {
      if (f.type !== 'video/mp4' && !/\.mp4$/i.test(f.name)) { Log.warn(`Übersprungen (kein MP4): ${f.name}`); continue; }
      const mb = f.size / 1048576;
      if (mb > 300) Log.warn(`"${f.name}" ist ${mb.toFixed(0)} MB groß – kann den Speicher sprengen.`);
      const id = 'mp4-' + uid(8);
      const name = f.name.replace(/\.mp4$/i, '').slice(0, 28) || 'Video';
      this.register(id, name, f);
      Log.ok(`MP4-Effekt hinzugefügt: "${name}" (${mb.toFixed(1)} MB)`);
      try { await Store.put({ id, name, blob: f, added: Date.now() }); }
      catch (e) { Log.warn(`"${name}" nur für diese Session verfügbar (IndexedDB: ${e.message})`); }
    }
    Host.update();
  },

  register(id, name, blob) {
    const url = URL.createObjectURL(blob);
    const v = document.createElement('video');
    v.preload = 'auto';
    v.playsInline = true;
    v.src = url;
    const entry = { id, name, url, video: v, srcNode: null, size: blob.size, duration: null };
    v.onloadedmetadata = () => {
      entry.duration = v.duration;
      Log.info(`MP4 bereit: "${name}" ${v.videoWidth}×${v.videoHeight}, ${v.duration.toFixed(1)} s`);
      Host.update();
    };
    v.onerror = () => Log.error(`MP4 "${name}" kann nicht abgespielt werden (Codec? H.264/AAC verwenden)`);
    v.onended = () => { if (Engine.customPlaying === id) Engine.customPlaying = null; };
    Engine.custom.set(id, entry);
  },

  async remove(id) {
    const c = Engine.custom.get(id);
    if (!c) return;
    c.video.pause();
    if (Engine.customPlaying === id) Engine.customPlaying = null;
    try { if (c.srcNode) c.srcNode.disconnect(); } catch { /* egal */ }
    URL.revokeObjectURL(c.url);
    Engine.custom.delete(id);
    Settings.s.disabled = Settings.s.disabled.filter(x => x !== id);
    Settings.save();
    try { await Store.del(id); } catch (e) { Log.warn('IndexedDB-Löschen fehlgeschlagen: ' + e.message); }
    Log.info(`MP4-Effekt gelöscht: "${c.name}"`);
    Host.update();
  },
};

/* MP4-Upload vom Remote-Admin → Host (in 64-KB-Stücken über den Datenkanal) */
const Uploads = {
  map: new Map(),

  handle(action, p, actor) {
    const key = `${actor.id}:${p.uid}`;
    if (action === 'uploadStart') {
      const size = Number(p.size), chunks = Number(p.chunks);
      const name = String(p.name || 'video.mp4').slice(0, 80);
      if (!(size > 0) || size > CONFIG.maxUploadMb * 1048576) { actor.reply(`Datei zu groß (max. ${CONFIG.maxUploadMb} MB)`, 'err'); return false; }
      if (chunks !== Math.ceil(size / UPLOAD_CHUNK)) { actor.reply('Ungültiger Upload', 'err'); return false; }
      this.map.set(key, { name, size, chunks, parts: new Array(chunks), got: 0, bytes: 0 });
      Log.info(`MP4-Upload von ${actor.name}: "${name}" (${(size / 1048576).toFixed(1)} MB, ${chunks} Teile)`);
      return true;
    }
    const u = this.map.get(key);
    if (!u) return false;
    if (action === 'uploadChunk') {
      const i = Number(p.i);
      const data = p.data;
      const bytes = data && data.byteLength;
      if (!Number.isInteger(i) || i < 0 || i >= u.chunks || u.parts[i] || !bytes) return false;
      u.parts[i] = data;
      u.got++;
      u.bytes += bytes;
      if (u.bytes > u.size) { this.map.delete(key); actor.reply('Upload abgebrochen (Größe stimmt nicht)', 'err'); }
      return true;
    }
    if (action === 'uploadEnd') {
      this.map.delete(key);
      if (u.got !== u.chunks || u.bytes !== u.size) {
        Log.error(`Upload "${u.name}" unvollständig (${u.got}/${u.chunks} Teile)`);
        actor.reply('Upload unvollständig – bitte nochmal versuchen', 'err');
        return false;
      }
      const file = new File(u.parts, u.name, { type: 'video/mp4' });
      Custom.addFiles([file]).then(() => actor.reply(`✓ "${u.name}" ist beim Host angekommen`, 'ok'));
      return true;
    }
    return false;
  },

  dropActor(id) {
    for (const k of Array.from(this.map.keys())) if (k.startsWith(id + ':')) this.map.delete(k);
  },
};

/* ---------------------------------------------------------------------
 * Statistik: Gesprächs-Timer & Skips (HOST rechnet, alle sehen es)
 * ------------------------------------------------------------------- */
const Stats = {
  sessionStart: Date.now(),
  partnerStart: Date.now(),
  skips: 0,
  durations: [],

  next(reason) {
    const d = Date.now() - this.partnerStart;
    this.durations.push(d);
    this.partnerStart = Date.now();
    this.skips++;
    Log.vote(`🔄 Neues Gegenüber (${reason}) – letztes Gespräch dauerte ${fmtDur(d)}`);
  },

  reset() {
    this.sessionStart = this.partnerStart = Date.now();
    this.skips = 0;
    this.durations = [];
    Log.info('Statistik zurückgesetzt');
  },

  snap() {
    const now = Date.now(), n = this.durations.length;
    return {
      partnerMs: now - this.partnerStart,
      sessionMs: now - this.sessionStart,
      skips: this.skips,
      avgMs: n ? this.durations.reduce((a, b) => a + b, 0) / n : null,
      longestMs: n ? Math.max(...this.durations) : null,
    };
  },
};

const StatsView = {
  base: null,
  set(snap) {
    if (!snap) return;
    const now = Date.now();
    this.base = {
      partnerAt: now - snap.partnerMs, sessionAt: now - snap.sessionMs,
      skips: snap.skips, avgMs: snap.avgMs, longestMs: snap.longestMs,
    };
    this.render();
  },
  render() {
    const b = this.base;
    if (!b) return;
    const now = Date.now();
    $('#statPartner').textContent = fmtDur(now - b.partnerAt);
    $('#statSession').textContent = fmtDur(now - b.sessionAt);
    $('#statSkips').textContent = b.skips;
    $('#statAvg').textContent = b.avgMs == null ? '–' : fmtDur(b.avgMs);
    $('#statLongest').textContent = b.longestMs == null ? '–' : fmtDur(b.longestMs);
  },
};

/* ---------------------------------------------------------------------
 * Chat (Anzeige für alle) + Overlay beim Host
 * ------------------------------------------------------------------- */
const ChatView = {
  items: [],
  myId: null,

  color(name) {
    let hsh = 0;
    for (const ch of String(name)) hsh = (hsh * 31 + ch.codePointAt(0)) >>> 0;
    return `hsl(${hsh % 360},75%,68%)`;
  },

  setAll(list) {
    this.items = (list || []).slice(-200);
    const ul = $('#chatList');
    ul.replaceChildren();
    if (!this.items.length) ul.append(h('li', { class: 'chat-empty', text: 'Noch keine Nachrichten.' }));
    for (const m of this.items) this.append(m, false);
    ul.scrollTop = ul.scrollHeight;
  },

  add(m) {
    this.items.push(m);
    if (this.items.length > 200) this.items.shift();
    this.append(m, true);
  },

  append(m, smart) {
    const ul = $('#chatList');
    const empty = ul.querySelector('.chat-empty');
    if (empty) empty.remove();
    const nearBottom = ul.scrollHeight - ul.scrollTop - ul.clientHeight < 60;
    const t = shortTime(new Date(m.t)).slice(0, 5);
    let li;
    if (m.kind === 'system') {
      li = h('li', { class: 'system', text: `${t} · ${m.text}` });
    } else {
      li = h('li', { class: m.fromId === this.myId ? 'me' : '' },
        h('span', { class: 't', text: t }),
        h('span', { class: 'who', text: m.from + ':' }),
        m.text);
      li.querySelector('.who').style.color = this.color(m.from);
    }
    ul.append(li);
    while (ul.children.length > 200) ul.firstChild.remove();
    if (!smart || nearBottom || m.fromId === this.myId) ul.scrollTop = ul.scrollHeight;
  },
};

const ChatHost = {
  history: [],

  post(fromId, from, text, kind = 'user') {
    const m = { id: uid(8), fromId, from, text, t: Date.now(), kind };
    this.history.push(m);
    if (this.history.length > CONFIG.chatHistory * 3) this.history.shift();
    ChatView.add(m);
    Host.broadcast({ type: 'chat', m });
    if (kind === 'system') { Log.info('💬 ' + text); return; }
    Log.ghost(`💬 ${from}: ${text}`);
    if (fromId !== 'host' && Settings.s.chatOverlay) ChatOverlay.show(from, text);
  },

  system(text) { this.post('system', '', text, 'system'); },

  clear(by) {
    this.history = [];
    ChatView.setAll([]);
    Host.broadcast({ type: 'chatClear' });
    this.system(`🗑 Chat geleert (${by})`);
  },
};

const ChatOverlay = {
  timer: null,
  show(from, text) {
    const ov = $('#chatOverlay');
    ov.replaceChildren(h('div', { class: 'co-from', text: `💬 ${from}` }), h('div', { class: 'co-text', text }));
    showEl(ov, true);
    ov.classList.remove('pop');
    void ov.offsetWidth;
    ov.classList.add('pop');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => showEl(ov, false), Settings.s.chatOverlayMs);
  },
};

const SkipUI = {
  fire() {
    const b = $('#skipBanner');
    showEl(b, true);
    b.classList.remove('fire');
    void b.offsetWidth;
    b.classList.add('fire');
    clearTimeout(this._hide);
    this._hide = setTimeout(() => { showEl(b, false); b.classList.remove('fire'); }, 1900);
    document.title = '⏭ SKIP! – OmeParty';
    clearTimeout(this._title);
    this._title = setTimeout(() => { document.title = 'OmeParty'; }, 3000);
  },
};

/* ---------------------------------------------------------------------
 * Screenshot vom Ome-Fenster → Discord-Webhook (HOST)
 * ------------------------------------------------------------------- */
const Shot = {
  stream: null,
  video: null,
  label: '',
  last: 0,
  busy: false,
  lastInfo: '',

  validUrl(u) {
    return /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks\/\d+\/[\w-]+\/?$/.test(u);
  },

  ready() {
    if (DESKTOP) return true;                     // App findet das Ome-Fenster selbst
    const t = this.stream && this.stream.getVideoTracks()[0];
    return !!(t && t.readyState === 'live');
  },

  sourceLabel() {
    if (DESKTOP) return `automatisch: Fenster mit „${Settings.s.omeTitle}“`;
    return this.label;
  },

  async pick() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      Log.error('getDisplayMedia() nicht verfügbar – aktuellen Chrome/Edge/Firefox über localhost/HTTPS nutzen');
      toast('Fensteraufnahme wird nicht unterstützt', 'err');
      return;
    }
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 5 }, audio: false, selfBrowserSurface: 'exclude', surfaceSwitching: 'include',
      });
      this.stop(true);
      this.stream = s;
      const tr = s.getVideoTracks()[0];
      this.label = tr.label || 'Fenster';
      tr.onended = () => {
        if (this.stream !== s) return;
        Log.warn('Screenshot-Quelle wurde beendet (Freigabe gestoppt)');
        this.stream = null;
        this.label = '';
        Host.update();
      };
      this.video = document.createElement('video');
      this.video.muted = true;
      this.video.playsInline = true;
      this.video.srcObject = s;
      await this.video.play().catch(() => {});
      const st = tr.getSettings();
      Log.ok(`Screenshot-Quelle: "${this.label}" (${st.width}×${st.height})`);
      toast('Ome-Fenster verbunden', 'ok');
    } catch (e) {
      Log.warn(`Fensterauswahl abgebrochen: ${e.name} – ${e.message}`);
    }
    Host.update();
  },

  stop(silent) {
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null;
    this.label = '';
    if (!silent) Log.info('Screenshot-Quelle getrennt');
  },

  async grab() {
    if (DESKTOP) {
      const fmt = Settings.s.shotFormat === 'jpeg' ? 'jpeg' : 'png';
      const r = await DESKTOP.captureWindow({ needle: Settings.s.omeTitle, format: fmt });
      if (!r.ok) throw new Error(r.error);
      Log.info(`Fenster aufgenommen: „${r.title}“`);
      return { blob: new Blob([r.data], { type: `image/${fmt}` }), w: r.w, h: r.h, ext: fmt === 'jpeg' ? 'jpg' : 'png' };
    }
    const tr = this.stream.getVideoTracks()[0];
    let src = null, w = 0, hh = 0;
    if (window.ImageCapture) {
      try {
        src = await new ImageCapture(tr).grabFrame();
        w = src.width; hh = src.height;
      } catch (e) {
        Log.warn('ImageCapture.grabFrame() fehlgeschlagen → nutze Video-Frame: ' + e.message);
        src = null;
      }
    }
    if (!src) {
      const v = this.video;
      if (!v.videoWidth) await sleep(400);
      src = v; w = v.videoWidth; hh = v.videoHeight;
    }
    if (!w || !hh) throw new Error('Kein Bild von der Quelle (Fenster minimiert?)');
    const c = document.createElement('canvas');
    c.width = w; c.height = hh;
    c.getContext('2d').drawImage(src, 0, 0, w, hh);
    if (src.close) src.close();
    const mime = Settings.s.shotFormat === 'jpeg' ? 'image/jpeg' : 'image/png';
    const blob = await new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('Bild konnte nicht erzeugt werden'))), mime, 0.9));
    return { blob, w, h: hh, ext: mime === 'image/jpeg' ? 'jpg' : 'png' };
  },

  async post(url, content, blob, filename) {
    const payload = JSON.stringify({ username: Settings.s.webhookName || 'OmeParty', content, allowed_mentions: { parse: [] } });
    if (DESKTOP) {                                // Upload über den Hauptprozess (kein CORS-Problem)
      const file = blob ? { name: filename, type: blob.type, data: new Uint8Array(await blob.arrayBuffer()) } : null;
      const r = await DESKTOP.postDiscord({ url, payload, file });
      if (!r.ok) throw new Error(r.error);
      return;
    }
    const fd = new FormData();
    fd.append('payload_json', payload);
    if (blob) fd.append('files[0]', blob, filename);
    let res;
    try {
      res = await fetch(url + (url.includes('?') ? '&' : '?') + 'wait=true', { method: 'POST', body: fd });
    } catch (e) {
      throw new Error('Netzwerkfehler beim Senden an Discord: ' + e.message);
    }
    if (!res.ok) {
      let t = '';
      try { t = (await res.text()).slice(0, 160); } catch { /* egal */ }
      throw new Error(`Discord antwortet ${res.status}${t ? ': ' + t : ''}`);
    }
  },

  async take(by) {
    if (this.busy) throw new Error('Screenshot läuft bereits');
    if (!this.ready()) throw new Error('Host hat noch kein Ome-Fenster gewählt (oder nutzt die Desktop-App nicht)');
    const url = Settings.s.webhookUrl;
    if (!url) throw new Error('Kein Discord-Webhook eingetragen (Admin-Menü → Discord)');
    const wait = 3000 - (Date.now() - this.last);
    if (wait > 0) throw new Error(`Bitte ${Math.ceil(wait / 1000)} s warten`);
    this.busy = true;
    this.last = Date.now();
    Host.update();
    try {
      const { blob, w, h: hh, ext } = await this.grab();
      if (blob.size > 24 * 1048576) throw new Error(`Bild zu groß (${(blob.size / 1048576).toFixed(1)} MB) – im Admin-Menü JPG wählen`);
      const now = new Date();
      let content = `📸 Screenshot von **${by}** · ${now.toLocaleString('de-DE')}`;
      if (Settings.s.shotWithStats) {
        const s = Stats.snap();
        content += `\n⏱ Gegenüber #${s.skips + 1} · seit ${fmtDur(s.partnerMs)}`;
      }
      const stamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
      await this.post(url, content, blob, `omeparty-${stamp}.${ext}`);
      this.lastInfo = `✓ ${shortTime()} gesendet (${w}×${hh}, ${(blob.size / 1024).toFixed(0)} KB)`;
      Log.ok(`📸 Screenshot an Discord gesendet (${w}×${hh}, ${(blob.size / 1024).toFixed(0)} KB) – von ${by}`);
    } catch (e) {
      this.lastInfo = `✗ ${shortTime()} ${e.message}`;
      throw e;
    } finally {
      this.busy = false;
      Host.update();
    }
  },

  async test(by) {
    const url = Settings.s.webhookUrl;
    if (!url) throw new Error('Kein Webhook eingetragen');
    await this.post(url, `✅ OmeParty-Webhook funktioniert (Test von ${by}, ${new Date().toLocaleString('de-DE')})`);
    Log.ok('Webhook-Test erfolgreich');
  },
};

/* ---------------------------------------------------------------------
 * Admin (Passwort-Login – lokal beim Host oder per Challenge beim Viewer)
 * ------------------------------------------------------------------- */
const ADMIN_ONLY = new Set(['clearChat', 'resetStats', 'addSim', 'simAction', 'testWebhook']);

const Admin = {
  unlocked: false,

  openLogin() {
    if (this.unlocked) { AdminUI.open(); return; }
    $('#loginMsg').textContent = App.role === 'viewer' ? 'Das Passwort wird nicht übertragen – der Host prüft nur einen Nachweis.' : '';
    $('#inpAdminPw').value = '';
    $('#dlgLogin').showModal();
    $('#inpAdminPw').focus();
  },

  submit(pw) {
    if (!pw) return;
    const hash = adminHashOf(pw);
    if (App.role === 'host') {
      if (hash === CONFIG.adminHash) {
        try { sessionStorage.setItem('omeparty.adminH', hash); } catch { /* egal */ }
        $('#dlgLogin').close();
        this.setUnlocked(true);
      } else {
        $('#loginMsg').textContent = '❌ Falsches Passwort';
        Log.warn('Falsches Admin-Passwort (lokal)');
      }
    } else {
      $('#loginMsg').textContent = 'Prüfe …';
      Viewer.adminLogin(hash);
    }
  },

  setUnlocked(on) {
    if (this.unlocked === on) { App.updateClasses(); return; }
    this.unlocked = on;
    App.updateClasses();
    const b = $('#btnAdmin');
    b.textContent = on ? '👑 Admin-Menü' : '🔒 Admin';
    b.classList.toggle('unlocked', on);
    if (on) { Log.ok('👑 Admin-Modus aktiv'); toast('Admin-Modus aktiv', 'ok'); }
    else Log.info('Admin-Modus beendet');
    if (App.role === 'host') Host.update();
    else UI.refreshCtl();
  },

  logout() {
    try { sessionStorage.removeItem('omeparty.adminH'); } catch { /* egal */ }
    if (App.role === 'viewer') Viewer.send({ type: 'adminLogout' });
    $('#dlgAdmin').close();
    this.setUnlocked(false);
  },
};

/* Ctl: eine Schnittstelle für Host (lokal) und Remote-Admin (über Datenkanal) */
const Ctl = {
  run(action, p = {}) {
    if (App.role === 'host') return Host.exec(action, p, Host.localActor());
    if (!Admin.unlocked) { toast('Nur für Admins', 'err'); return false; }
    return Viewer.send({ type: 'admin', action, ...p });
  },
  model() { return App.role === 'host' ? Host.adminModel() : Viewer.adminState; },
};

/* ---------------------------------------------------------------------
 * HOST
 * ------------------------------------------------------------------- */
const Host = {
  active: false,
  peer: null,
  code: null,
  conns: new Map(),        // peerId → { conn, name, lastSeen, sim, isAdmin, nonce, lastChat, ... }
  votes: new Set(),        // 'host' oder peerId
  attempts: 0,
  simCount: 0,
  _fxSig: '',

  start() {
    this.active = true;
    App.role = 'host';
    ChatView.myId = 'host';
    Settings.load();
    App.enterRoom();
    setPill('pillRole', 'Rolle: HOST', 'ok');
    Log.info('Rolle gewählt: HOST');

    Sfx.init();
    Sfx.resume();
    Settings.apply();
    Engine.init();
    Output.init();
    VCam.init();
    Camera.auto();                           // echte Kamera automatisch holen (bei „belegt“: weiter versuchen)
    Custom.restore();
    ChatView.setAll([]);
    UI.syncVoteControls();

    let h0 = null;
    try { h0 = sessionStorage.getItem('omeparty.adminH'); } catch { /* egal */ }
    if (h0 && h0 === CONFIG.adminHash) Admin.setUnlocked(true);

    let code = null;
    try { code = sessionStorage.getItem('omeparty.hostCode'); } catch { /* egal */ }
    this.connectPeer(code || this.makeCode());

    bgTimer.every(() => this.heartbeat(), CONFIG.heartbeatMs);
    setInterval(() => this.watchFx(), 250);
    this.update();
  },

  makeCode() { return 'OME-' + String(Math.floor(1000 + Math.random() * 9000)); },

  localActor() {
    return { id: 'host', name: 'Host', isHost: true, isAdmin: Admin.unlocked, reply: (m, k) => toast(m, k) };
  },

  remoteActor(id, v) {
    return { id, name: v.name, isHost: false, isAdmin: !!v.isAdmin, reply: (m, k) => this.sendTo(v, { type: 'toast', msg: m, kind: k }) };
  },

  connectPeer(code) {
    if (typeof Peer === 'undefined') {
      Log.error('PeerJS wurde nicht geladen (CDN blockiert / offline?) – nur Sim-Zuschauer möglich.');
      setPill('pillPeer', 'Peer: PeerJS fehlt', 'err');
      $('#roomCode').textContent = 'OFFLINE';
      return;
    }
    this.code = code;
    $('#roomCode').textContent = code;
    setPill('pillPeer', 'Peer: verbinde …', 'warn');
    const id = CONFIG.peerPrefix + code;
    Log.net(`Registriere Host-Peer "${id}" …`);
    const peer = new Peer(id, { debug: 1 });
    this.peer = peer;

    peer.on('open', pid => {
      this.attempts = 0;
      try { sessionStorage.setItem('omeparty.hostCode', code); } catch { /* egal */ }
      setPill('pillPeer', 'Online', 'ok');
      Log.ok(`Host online. Peer-ID: ${pid} → Raum-Code ${code}`);
      toast(`Raum ${code} ist offen`, 'ok');
    });
    peer.on('connection', conn => this.onConnection(conn));
    peer.on('disconnected', () => {
      if (peer !== this.peer) return;
      setPill('pillPeer', 'Signaling getrennt', 'warn');
      Log.warn('Verbindung zum Signaling-Server verloren → reconnect in 2 s');
      setTimeout(() => {
        if (peer === this.peer && !peer.destroyed && peer.disconnected) {
          try { peer.reconnect(); } catch (e) { Log.error('peer.reconnect(): ' + e.message); }
        }
      }, 2000);
    });
    peer.on('error', err => {
      Log.error(`PeerJS-Fehler [${err.type}]: ${err.message}`);
      if (err.type === 'unavailable-id') {
        try { sessionStorage.removeItem('omeparty.hostCode'); } catch { /* egal */ }
        if (++this.attempts <= 3) {
          Log.warn(`Raum-Code ${code} ist (noch) belegt → neuer Code`);
          peer.destroy();
          this.connectPeer(this.makeCode());
        }
      } else if (['network', 'server-error', 'socket-error', 'socket-closed', 'browser-incompatible'].includes(err.type)) {
        setPill('pillPeer', `Fehler (${err.type})`, 'err');
      }
    });
  },

  onConnection(conn) {
    const name = String((conn.metadata && conn.metadata.name) || 'Zuschauer').slice(0, 20);
    Log.net(`Eingehende Verbindung: ${conn.peer} („${name}“)`);
    conn.on('open', () => {
      const existing = this.conns.get(conn.peer);
      if (existing && existing.conn && existing.conn !== conn) {
        try { existing.conn.close(); } catch { /* egal */ }
      }
      const v = {
        conn, name, lastSeen: Date.now(), sim: false, isAdmin: false,
        nonce: uid(12) + uid(12), lastChat: 0, authFails: 0, authLockUntil: 0, greeted: !!existing,
      };
      this.conns.set(conn.peer, v);
      Log.ok(`Zuschauer verbunden: ${name} [${conn.peer}]`);
      this.sendTo(v, { type: 'welcome', nonce: v.nonce, chat: ChatHost.history.slice(-CONFIG.chatHistory), v: CONFIG.version });
      this.update();
    });
    conn.on('data', d => this.handle(conn.peer, d, conn));
    conn.on('close', () => {
      const v = this.conns.get(conn.peer);
      if (v && v.conn === conn) this.dropViewer(conn.peer, 'Verbindung geschlossen');
    });
    conn.on('error', e => Log.error(`Datenkanal-Fehler (${name}): ${(e && e.message) || e}`));
  },

  dropViewer(id, reason) {
    const v = this.conns.get(id);
    if (!v) return;
    this.conns.delete(id);
    this.votes.delete(id);
    Uploads.dropActor(id);
    Log.warn(`Zuschauer weg: ${v.name} – ${reason}`);
    if (v.conn) { try { v.conn.close(); } catch { /* egal */ } }
    ChatHost.system(`🚪 ${v.name} hat den Raum verlassen`);
    this.update();
    this.checkSkip('Teilnehmer-Änderung');
  },

  handle(from, raw, conn) {
    const msg = safeParse(raw);
    if (!msg || typeof msg.type !== 'string') { Log.warn(`Ungültige Nachricht von ${from}`); return; }
    const v = this.conns.get(from);
    if (!v || (conn && v.conn !== conn)) return;
    v.lastSeen = Date.now();

    switch (msg.type) {
      case 'hello':
        v.name = String(msg.name || v.name).trim().slice(0, 20) || v.name;
        Log.net(`← ${v.name}: hello (v${msg.v || '?'})`);
        if (!v.greeted) { v.greeted = true; ChatHost.system(`👋 ${v.name} ist beigetreten`); }
        this.update();
        break;
      case 'ping':
        this.sendTo(v, { type: 'pong', t: msg.t });
        break;
      case 'vote':
        this.setVote(from, !this.votes.has(from), v.name);
        break;
      case 'chat': {
        const text = String(msg.text || '').trim().slice(0, Settings.s.chatMaxLen);
        if (!text) return;
        const wait = Settings.s.chatCooldownMs - (Date.now() - v.lastChat);
        if (wait > 0) { this.sendTo(v, { type: 'toast', msg: `Langsam 🙂 noch ${Math.ceil(wait / 1000)} s`, kind: 'warn' }); return; }
        v.lastChat = Date.now();
        ChatHost.post(from, v.name, text);
        break;
      }
      case 'adminAuth': {
        if (v.sim) return;
        if (v.authLockUntil > Date.now()) { this.sendTo(v, { type: 'adminFail', msg: 'Zu viele Versuche – 30 s warten' }); return; }
        const expected = sha256Hex(`${v.nonce}:${CONFIG.adminHash}`);
        if (msg.proof === expected) {
          v.isAdmin = true;
          v.authFails = 0;
          Log.ok(`👑 ${v.name} ist jetzt Admin`);
          this.sendTo(v, { type: 'adminOk' });
          this.update();
        } else {
          v.authFails++;
          if (v.authFails >= 5) { v.authFails = 0; v.authLockUntil = Date.now() + 30000; }
          Log.warn(`Falsches Admin-Passwort von ${v.name}`);
          this.sendTo(v, { type: 'adminFail', msg: 'Falsches Passwort' });
        }
        break;
      }
      case 'adminLogout':
        v.isAdmin = false;
        Log.info(`${v.name} hat sich als Admin abgemeldet`);
        this.update();
        break;
      case 'admin': {
        const { type, action, ...p } = msg;
        if (!v.isAdmin) { this.sendTo(v, { type: 'toast', msg: 'Keine Admin-Rechte', kind: 'err' }); return; }
        if (typeof action !== 'string') return;
        if (!action.startsWith('upload')) Log.net(`← ${v.name} [Admin]: ${action}`);
        this.exec(action, p, this.remoteActor(from, v));
        break;
      }
      default:
        Log.warn(`Unbekannter Nachrichtentyp "${msg.type}" von ${v.name}`);
    }
  },

  /* Alle Steueraktionen (Host lokal ODER Remote-Admin) laufen hier durch */
  exec(action, p, actor) {
    const deny = text => { actor.reply(text, 'err'); Log.warn(`Aktion "${action}" von ${actor.name} abgelehnt: ${text}`); return false; };
    if (!actor.isHost && !actor.isAdmin) return deny('Keine Berechtigung');
    if (ADMIN_ONLY.has(action) && !actor.isAdmin) return deny('Nur für Admins – oben rechts als Admin anmelden');

    switch (action) {
      case 'fx': {
        const id = String(p.id || '');
        if (!FxLib.isEnabled(id)) return deny('Effekt ist ausgeschaltet oder existiert nicht');
        if (!Engine.trigger(id, actor.name)) return deny('Effekt konnte nicht gestartet werden');
        break;
      }
      case 'stopAll':
        Engine.stopAll();
        break;
      case 'setEnabled': {
        const id = String(p.id || '');
        if (!FxLib.exists(id)) return deny('Unbekannter Effekt');
        FxLib.setEnabled(id, !!p.on);
        Log.fx(`${actor.name}: Effekt "${id}" ${p.on ? 'hinzugefügt' : 'entfernt'}`);
        break;
      }
      case 'deleteMp4':
        if (!Engine.custom.has(String(p.id || ''))) return deny('MP4 nicht gefunden');
        Custom.remove(String(p.id));
        return true;
      case 'uploadStart':
      case 'uploadChunk':
      case 'uploadEnd':
        if (actor.isHost) return deny('Host lädt direkt hoch');
        return Uploads.handle(action, p, actor);
      case 'screenshot':
        Shot.take(actor.name)
          .then(() => {
            actor.reply('📸 Screenshot an Discord gesendet', 'ok');
            ChatHost.system(`📸 ${actor.name} hat einen Screenshot an Discord geschickt`);
          })
          .catch(e => { actor.reply('Screenshot fehlgeschlagen: ' + e.message, 'err'); Log.error('Screenshot: ' + e.message); });
        return true;
      case 'findWindow':
        if (!DESKTOP) return deny('Fenstersuche geht nur, wenn der Host die Desktop-App benutzt');
        Desktop.find()
          .then(r => {
            if (r.matches.length) actor.reply(`✓ Gefunden: „${r.matches[0]}“`, 'ok');
            else actor.reply(`Kein Fenster mit „${Settings.s.omeTitle}“. Offen sind u. a.: ${r.all.slice(0, 5).join(' · ') || '–'}`, 'warn');
            Log.info('Fenstersuche', r.matches.length ? r.matches : r.all.slice(0, 10));
          })
          .catch(e => actor.reply('Fenstersuche fehlgeschlagen: ' + e.message, 'err'));
        return true;
      case 'testWebhook':
        Shot.test(actor.name)
          .then(() => actor.reply('Test-Nachricht an Discord gesendet ✓', 'ok'))
          .catch(e => { actor.reply('Webhook-Fehler: ' + e.message, 'err'); Log.error('Webhook: ' + e.message); });
        return true;
      case 'nextPartner':
        Stats.next(`manuell (${actor.name})`);
        this.votes.clear();
        ChatHost.system(`🔄 Neues Gegenüber (${actor.name})`);
        break;
      case 'setSettings': {
        const r = Settings.patch(p.patch, actor.isAdmin);
        if (r.denied.length) actor.reply(`Nur Admins dürfen: ${r.denied.join(', ')}`, 'err');
        if (r.invalid.length) actor.reply(`Ungültiger Wert: ${r.invalid.join(', ')}`, 'err');
        if (r.changed.length) {
          Log.info(`${actor.name} ändert Einstellungen: ${r.changed.join(', ')}`);
          if (r.changed.includes('voteMode') || r.changed.includes('voteFixed')) {
            UI.syncVoteControls();
            this.update();
            this.checkSkip('Regeländerung');
          }
        }
        break;
      }
      case 'clearChat':
        ChatHost.clear(actor.name);
        break;
      case 'resetStats':
        Stats.reset();
        ChatHost.system(`↺ Statistik zurückgesetzt (${actor.name})`);
        break;
      case 'addSim':
        this.addSim();
        return true;
      case 'simAction':
        this.simAction(String(p.id || ''), String(p.what || ''));
        return true;
      default:
        return deny(`Unbekannte Aktion "${action}"`);
    }
    this.update();
    return true;
  },

  participants() { return 1 + this.conns.size; },

  needed() {
    const n = this.participants();
    if (Settings.s.voteMode === 'all') return n;
    if (Settings.s.voteMode === 'fixed') return clamp(Settings.s.voteFixed, 1, n);
    return Math.floor(n / 2) + 1;
  },

  modeLabel() {
    if (Settings.s.voteMode === 'all') return 'Alle';
    if (Settings.s.voteMode === 'fixed') return `Feste Anzahl (${Settings.s.voteFixed})`;
    return 'Mehrheit';
  },

  setVote(id, on, name) {
    if (on === this.votes.has(id)) return;
    if (on) this.votes.add(id); else this.votes.delete(id);
    Log.vote(`${name} ${on ? 'will skippen' : 'zieht Stimme zurück'} → ${this.votes.size}/${this.participants()} (nötig: ${this.needed()})`);
    this.update();
    this.checkSkip(name);
  },

  checkSkip(trigger) {
    if (this.votes.size > 0 && this.votes.size >= this.needed()) this.triggerSkip(trigger);
  },

  triggerSkip(trigger) {
    const voters = Array.from(this.votes).map(id => (id === 'host' ? 'Host' : (this.conns.get(id) || {}).name || id));
    this.votes.clear();
    Stats.next('Skip-Vote');
    Log.vote(`⏭ SKIP AUSGELÖST – Auslöser: ${trigger} – Stimmen: ${voters.join(', ')}`);
    SkipUI.fire();
    if (DESKTOP && Settings.s.escAuto) {
      Desktop.skip();
    } else {
      if (!DESKTOP) Log.info('Im Browser kann nicht automatisch geskippt werden – die Desktop-App macht das automatisch.');
      toast('⏭ SKIP! Jetzt in Ome.tv auf „Start“ drücken', 'warn', 4000);
    }
    if (Settings.s.skipSound && Sfx.ready()) {
      try { SOUNDS.skip(); } catch (e) { Log.warn('Skip-Sound: ' + e.message); }
    }
    if (Settings.s.escSim) {
      for (let i = 0; i < 2; i++) {
        setTimeout(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })), i * 150);
      }
    }
    ChatHost.system(`⏭ Geskippt! (${voters.join(', ')})`);
    this.broadcast({ type: 'skip', voters });
    this.update();
  },

  sendTo(v, msg) {
    if (v.sim) {
      if (!['state', 'pong', 'adminState', 'chat', 'welcome'].includes(msg.type)) Log.net(`→ [Sim] ${v.name}: ${msg.type}`);
      return;
    }
    try {
      if (v.conn && v.conn.open) v.conn.send(msg);
    } catch (e) {
      Log.error(`Senden an ${v.name} fehlgeschlagen: ${e.message}`);
    }
  },

  broadcast(msg) { for (const v of this.conns.values()) this.sendTo(v, msg); },

  peopleList() {
    return [
      { id: 'host', name: 'Host', voted: this.votes.has('host'), admin: Admin.unlocked, sim: false },
      ...Array.from(this.conns).map(([id, v]) => ({ id, name: v.name, voted: this.votes.has(id), admin: !!v.isAdmin, sim: v.sim })),
    ];
  },

  adminModel() {
    return {
      effects: FxLib.all(),
      toggles: Array.from(Engine.toggles),
      active: Array.from(Engine.active.keys()),
      customPlaying: Engine.customPlaying,
      settings: { ...Settings.s },
      shot: { ready: Shot.ready(), label: Shot.sourceLabel(), info: Shot.lastInfo, busy: Shot.busy, hasWebhook: !!Settings.s.webhookUrl },
      desktop: !!DESKTOP,
      defaultPw: CONFIG.adminHash === CONFIG.defaultAdminHash,
      people: this.peopleList(),
      stats: Stats.snap(),
    };
  },

  skipState() {
    return { votes: this.votes.size, needed: this.needed(), total: this.participants(), modeLabel: this.modeLabel() };
  },

  sendState() {
    const base = {
      type: 'state', ...this.skipState(),
      people: this.peopleList().map(p => p.name),
      stats: Stats.snap(),
      chatMaxLen: Settings.s.chatMaxLen,
    };
    for (const [id, v] of this.conns) this.sendTo(v, { ...base, youVoted: this.votes.has(id) });
  },

  sendAdminState() {
    let model = null;
    for (const v of this.conns.values()) {
      if (!v.isAdmin || v.sim) continue;
      model = model || this.adminModel();
      this.sendTo(v, { type: 'adminState', model });
    }
  },

  update() {
    if (!this.active) return;
    setPill('pillConn', `Zuschauer: ${this.conns.size}`, this.conns.size ? 'ok' : '');
    UI.renderSkip({ ...this.skipState(), youVoted: this.votes.has('host') });
    StatsView.set(Stats.snap());
    UI.refreshCtl();
    this.sendState();
    this.sendAdminState();
  },

  watchFx() {
    const sig = [Array.from(Engine.active.keys()).join(), Array.from(Engine.toggles).join(), Engine.customPlaying].join('|');
    if (sig === this._fxSig) return;
    this._fxSig = sig;
    UI.renderFx();
    this.sendAdminState();
  },

  heartbeat() {
    const now = Date.now();
    for (const [id, v] of Array.from(this.conns)) {
      if (!v.sim && now - v.lastSeen > CONFIG.viewerTimeoutMs) this.dropViewer(id, 'Timeout');
    }
    this.sendState();
  },

  addSim() {
    const id = 'sim-' + uid(4);
    const name = `SimBot ${++this.simCount}`;
    this.conns.set(id, { conn: null, name, lastSeen: Date.now(), sim: true, isAdmin: false, lastChat: 0, greeted: true });
    Log.ok(`Sim-Zuschauer hinzugefügt: ${name}`);
    ChatHost.system(`👋 ${name} ist beigetreten (Simulation)`);
    this.update();
  },

  simAction(id, what) {
    const v = this.conns.get(id);
    if (!v || !v.sim) return;
    if (what === 'vote') this.handle(id, { type: 'vote' });
    else if (what === 'chat') {
      const msgs = ['Frag nach seinem Haustier 🐶', 'Bruder WAS 😂', 'Der sieht aus wie unser Mathelehrer', 'Skip, langweilig', 'Frag woher er kommt', 'LOL'];
      v.lastChat = 0;
      this.handle(id, { type: 'chat', text: msgs[Math.floor(Math.random() * msgs.length)] });
    } else if (what === 'remove') this.dropViewer(id, 'Simulation entfernt');
  },
};

/* ---------------------------------------------------------------------
 * VIEWER
 * ------------------------------------------------------------------- */
const Viewer = {
  peer: null,
  conn: null,
  code: null,
  name: null,
  nonce: null,
  state: null,
  adminState: null,
  lastMsg: 0,
  retryTimer: null,
  retries: 0,
  pendingAdminHash: null,

  start(rawCode, rawName) {
    const code = normalizeCode(rawCode);
    if (!/^OME-\d{4}$/.test(code)) {
      toast('Ungültiger Raum-Code – Format: OME-1234', 'err');
      return;
    }
    const name = String(rawName || '').trim().slice(0, 20) || 'Gast-' + uid(3);
    try { sessionStorage.setItem('omeparty.viewerName', name); } catch { /* egal */ }
    this.code = code;
    this.name = name;
    App.role = 'viewer';
    App.enterRoom();
    $('#roomCode').textContent = code;
    setPill('pillRole', `Rolle: ${name}`, 'ok');
    ChatView.setAll([]);
    Log.info(`Rolle: Zuschauer „${name}“ → Raum ${code}`);
    this.connect();
    bgTimer.every(() => this.heartbeat(), CONFIG.heartbeatMs);
  },

  setConn(state, text) {
    $('#vConnDot').dataset.state = state;
    $('#vConnText').textContent = text;
    setPill('pillConn', state === 'ok' ? 'Host verbunden' : state === 'connecting' ? 'verbinde …' : 'getrennt',
      state === 'ok' ? 'ok' : state === 'connecting' ? 'warn' : 'err');
  },

  connect() {
    if (typeof Peer === 'undefined') {
      Log.error('PeerJS wurde nicht geladen (CDN blockiert / offline?)');
      this.setConn('error', 'PeerJS fehlt – Internet prüfen');
      return;
    }
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (!this.peer || this.peer.destroyed) {
      this.setConn('connecting', 'Verbinde mit Server …');
      const peer = new Peer({ debug: 1 });
      this.peer = peer;
      peer.on('open', id => {
        ChatView.myId = id;
        setPill('pillPeer', 'Online', 'ok');
        Log.ok(`Peer online: ${id}`);
        this.openConn();
      });
      peer.on('disconnected', () => {
        setPill('pillPeer', 'Signaling getrennt', 'warn');
        setTimeout(() => {
          if (peer === this.peer && !peer.destroyed && peer.disconnected) {
            try { peer.reconnect(); } catch (e) { Log.error('peer.reconnect(): ' + e.message); }
          }
        }, 2000);
      });
      peer.on('error', err => {
        Log.error(`PeerJS-Fehler [${err.type}]: ${err.message}`);
        if (err.type === 'peer-unavailable') {
          this.setConn('error', `Raum ${this.code} nicht gefunden – läuft der Host?`);
          this.scheduleRetry();
        } else if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) {
          this.setConn('error', `Netzwerkfehler (${err.type})`);
          this.scheduleRetry();
        }
      });
    } else if (this.peer.open) {
      this.openConn();
    } else if (this.peer.disconnected) {
      try { this.peer.reconnect(); } catch (e) { Log.error('peer.reconnect(): ' + e.message); }
    }
  },

  openConn() {
    if (this.conn) { const old = this.conn; this.conn = null; try { old.close(); } catch { /* egal */ } }
    const hostId = CONFIG.peerPrefix + this.code;
    Log.net(`Öffne Datenkanal → ${hostId}`);
    this.setConn('connecting', `Verbinde mit ${this.code} …`);
    const conn = this.peer.connect(hostId, { reliable: true, metadata: { name: this.name } });
    this.conn = conn;

    const timeout = setTimeout(() => {
      if (conn === this.conn && !conn.open) {
        Log.warn('Verbindungs-Timeout');
        this.setConn('error', 'Timeout – Host nicht erreichbar');
        this.conn = null;
        try { conn.close(); } catch { /* egal */ }
        this.scheduleRetry();
      }
    }, CONFIG.connectTimeoutMs);

    conn.on('open', () => {
      clearTimeout(timeout);
      if (conn !== this.conn) return;
      this.retries = 0;
      this.lastMsg = Date.now();
      this.setConn('ok', `Verbunden mit ${this.code}`);
      Log.ok('Datenkanal offen');
      this.send({ type: 'hello', name: this.name, v: CONFIG.version });
    });
    conn.on('data', d => { if (conn === this.conn) this.handle(d); });
    conn.on('close', () => {
      clearTimeout(timeout);
      if (conn !== this.conn) return;
      this.conn = null;
      Log.warn('Verbindung zum Host geschlossen');
      this.setConn('error', 'Verbindung getrennt');
      this.scheduleRetry();
    });
    conn.on('error', e => Log.error('Datenkanal-Fehler: ' + ((e && e.message) || e)));
  },

  scheduleRetry() {
    if (this.retryTimer) return;
    const delay = Math.min(15000, 2000 * Math.pow(1.5, this.retries++));
    Log.info(`Neuer Versuch in ${(delay / 1000).toFixed(1)} s`);
    this.retryTimer = setTimeout(() => { this.retryTimer = null; this.connect(); }, delay);
  },

  manualReconnect() {
    this.retries = 0;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.conn) { const old = this.conn; this.conn = null; try { old.close(); } catch { /* egal */ } }
    this.connect();
  },

  heartbeat() {
    if (!this.conn || !this.conn.open) return;
    if (Date.now() - this.lastMsg > CONFIG.hostTimeoutMs) {
      Log.warn('Host antwortet nicht → Reconnect');
      const old = this.conn;
      this.conn = null;
      try { old.close(); } catch { /* egal */ }
      this.setConn('error', 'Host antwortet nicht');
      this.scheduleRetry();
      return;
    }
    this.send({ type: 'ping', t: Date.now() });
  },

  send(msg, quiet) {
    if (!this.conn || !this.conn.open) {
      if (msg.type !== 'ping' && !quiet) toast('Nicht mit dem Host verbunden', 'err');
      return false;
    }
    try {
      this.conn.send(msg);
      if (msg.type !== 'ping' && !quiet) Log.net(`→ Host: ${msg.type}${msg.action ? ' / ' + msg.action : ''}`);
      return true;
    } catch (e) {
      Log.error('Senden fehlgeschlagen: ' + e.message);
      return false;
    }
  },

  adminLogin(hash) {
    if (!this.nonce || !this.conn || !this.conn.open) {
      $('#loginMsg').textContent = '❌ Nicht mit dem Host verbunden';
      return;
    }
    this.pendingAdminHash = hash;
    this.send({ type: 'adminAuth', proof: sha256Hex(`${this.nonce}:${hash}`) });
  },

  async upload(files) {
    for (const f of files) {
      if (f.type !== 'video/mp4' && !/\.mp4$/i.test(f.name)) { toast(`${f.name} ist kein MP4`, 'err'); continue; }
      if (f.size > CONFIG.maxUploadMb * 1048576) { toast(`${f.name} ist zu groß (max. ${CONFIG.maxUploadMb} MB)`, 'err'); continue; }
      const id = uid(8), chunks = Math.ceil(f.size / UPLOAD_CHUNK);
      const status = $('#uploadStatus');
      Log.info(`Lade "${f.name}" zum Host hoch (${(f.size / 1048576).toFixed(1)} MB)`);
      if (!this.send({ type: 'admin', action: 'uploadStart', uid: id, name: f.name, size: f.size, chunks })) return;
      try {
        for (let i = 0; i < chunks; i++) {
          const conn = this.conn;
          if (!conn || !conn.open) throw new Error('Verbindung verloren');
          const buf = await f.slice(i * UPLOAD_CHUNK, (i + 1) * UPLOAD_CHUNK).arrayBuffer();
          while ((conn.dataChannel && conn.dataChannel.bufferedAmount > 1048576) || (conn.bufferSize || 0) > 16) await sleep(20);
          conn.send({ type: 'admin', action: 'uploadChunk', uid: id, i, data: buf });
          if (i % 8 === 0 || i === chunks - 1) status.textContent = `⬆ ${f.name}: ${Math.round(((i + 1) / chunks) * 100)} %`;
        }
        this.send({ type: 'admin', action: 'uploadEnd', uid: id });
        status.textContent = `✓ ${f.name} gesendet – Host verarbeitet …`;
      } catch (e) {
        status.textContent = `✗ ${f.name}: ${e.message}`;
        Log.error('Upload fehlgeschlagen: ' + e.message);
      }
    }
  },

  handle(raw) {
    const msg = safeParse(raw);
    if (!msg || typeof msg.type !== 'string') return;
    this.lastMsg = Date.now();
    switch (msg.type) {
      case 'welcome': {
        this.nonce = msg.nonce;
        ChatView.setAll(msg.chat || []);
        let hsh = null;
        try { hsh = sessionStorage.getItem('omeparty.adminH'); } catch { /* egal */ }
        if (hsh) this.adminLogin(hsh);              // nach Reconnect automatisch wieder Admin
        break;
      }
      case 'state':
        this.state = msg;
        UI.renderSkip(msg);
        StatsView.set(msg.stats);
        $('#chatInput').maxLength = msg.chatMaxLen || 200;
        $('#vConnText').textContent = `Verbunden mit ${this.code} · ${msg.total} im Raum`;
        break;
      case 'pong':
        $('#viewerPing').textContent = `${Date.now() - msg.t} ms`;
        break;
      case 'chat':
        ChatView.add(msg.m);
        break;
      case 'chatClear':
        ChatView.setAll([]);
        break;
      case 'skip':
        Log.vote(`⏭ SKIP (${(msg.voters || []).join(', ')})`);
        SkipUI.fire();
        break;
      case 'adminOk':
        try { sessionStorage.setItem('omeparty.adminH', this.pendingAdminHash); } catch { /* egal */ }
        if ($('#dlgLogin').open) $('#dlgLogin').close();
        Admin.setUnlocked(true);
        break;
      case 'adminFail':
        try { sessionStorage.removeItem('omeparty.adminH'); } catch { /* egal */ }
        $('#loginMsg').textContent = '❌ ' + (msg.msg || 'Falsches Passwort');
        Log.warn('Admin-Login abgelehnt: ' + msg.msg);
        if (Admin.unlocked) Admin.setUnlocked(false);
        break;
      case 'adminState':
        this.adminState = msg.model;
        UI.refreshCtl();
        break;
      case 'toast':
        toast(msg.msg, msg.kind || 'info');
        Log.info('Host: ' + msg.msg);
        break;
      default:
        Log.warn(`Unbekannter Nachrichtentyp vom Host: ${msg.type}`);
    }
  },
};

/* ---------------------------------------------------------------------
 * UI
 * ------------------------------------------------------------------- */
const UI = {
  _fxListSig: '',

  flash(btn) {
    btn.classList.remove('fired');
    void btn.offsetWidth;
    btn.classList.add('fired');
  },

  refreshCtl() {
    if (!document.body.classList.contains('is-ctl')) return;
    this.renderFx();
    this.renderShot();
    this.renderPeople();
    if ($('#dlgFx').open) this.renderManage();
    if ($('#dlgAdmin').open) AdminUI.fill();
  },

  renderSkip(st) {
    $('#skipCount').textContent = `${st.votes} / ${st.total} Stimmen`;
    $('#voteFill').style.width = `${Math.min(100, (st.votes / Math.max(1, st.needed)) * 100)}%`;
    $('#skipInfo').textContent = `Nötig: ${st.needed} · Regel: ${st.modeLabel}`;
    $('#btnSkip').classList.toggle('voted', !!st.youVoted);
  },

  syncVoteControls() {
    if (!Settings.s) return;
    $('#selVoteMode').value = Settings.s.voteMode;
    $('#inpVoteFixed').value = Settings.s.voteFixed;
    showEl($('#inpVoteFixed'), Settings.s.voteMode === 'fixed');
  },

  renderFx() {
    const grid = $('#fxGrid');
    const m = Ctl.model();
    if (!m) { grid.replaceChildren(h('div', { class: 'muted small fx-empty', text: 'Lade …' })); this._fxListSig = ''; return; }
    const list = m.effects.filter(e => e.enabled);
    const sig = list.map(e => e.id + e.name).join('|');
    if (sig !== this._fxListSig) {
      this._fxListSig = sig;
      grid.replaceChildren();
      if (!list.length) grid.append(h('div', { class: 'muted small fx-empty', text: 'Keine Effekte aktiv – über „⚙ Verwalten“ hinzufügen.' }));
      list.forEach((e, i) => {
        const key = App.role === 'host' && i < 10 ? '1234567890'[i] : '';
        const btn = h('button', { class: 'fx-btn' + (e.custom ? ' custom' : ''), dataset: { id: e.id }, title: e.toggle ? 'an/aus' : e.name },
          key ? h('span', { class: 'fx-key', text: key }) : null,
          h('span', { class: 'fx-icon', text: e.icon }),
          h('span', { text: e.name }));
        btn.addEventListener('click', () => { if (Ctl.run('fx', { id: e.id })) this.flash(btn); });
        grid.append(btn);
      });
    }
    const toggles = new Set(m.toggles), active = new Set(m.active);
    for (const b of $$('#fxGrid .fx-btn')) {
      const id = b.dataset.id;
      b.classList.toggle('active', toggles.has(id));
      b.classList.toggle('running', active.has(id) || m.customPlaying === id);
    }
  },

  renderManage() {
    const m = Ctl.model();
    const ul = $('#fxManageList');
    ul.replaceChildren();
    if (!m) { ul.append(h('li', { text: 'Lade …' })); return; }
    for (const e of m.effects) {
      const sw = h('label', { class: 'switch', title: e.enabled ? 'Entfernen' : 'Hinzufügen' },
        h('input', { type: 'checkbox' }), h('span'));
      const inp = sw.querySelector('input');
      inp.checked = e.enabled;
      inp.addEventListener('change', () => Ctl.run('setEnabled', { id: e.id, on: inp.checked }));
      const info = e.custom
        ? `${e.dur ? e.dur + ' s · ' : ''}${(e.size / 1048576).toFixed(1)} MB`
        : (e.toggle ? 'an/aus' : 'Einmal-Effekt');
      ul.append(h('li', { class: e.enabled ? '' : 'off' },
        h('span', { class: 'm-icon', text: e.icon }),
        h('span', { class: 'm-name' }, h('b', { text: e.name }), h('span', { class: 'muted small', text: ' · ' + info })),
        e.custom ? h('button', {
          class: 'btn small danger', text: '🗑', title: 'MP4 löschen',
          onclick: () => { if (confirm(`"${e.name}" wirklich löschen?`)) Ctl.run('deleteMp4', { id: e.id }); },
        }) : null,
        sw));
    }
  },

  renderShot() {
    const m = Ctl.model();
    const btn = $('#btnShot'), status = $('#shotStatus');
    if (!m) { btn.disabled = true; status.textContent = '–'; return; }
    const s = m.shot;
    $('#shotSource').textContent = s.ready ? `✓ ${s.label}` : 'kein Fenster gewählt';
    const ti = $('#inpOmeTitle');
    if (ti !== document.activeElement) ti.value = m.settings.omeTitle || '';
    btn.disabled = !s.ready || !s.hasWebhook || s.busy;
    btn.textContent = s.busy ? '⏳ Sende …' : '📸 Screenshot senden';
    let hint = s.info || '';
    if (!s.hasWebhook) hint = 'Erst im Admin-Menü → Discord einen Webhook eintragen.';
    else if (!s.ready) hint = App.role === 'host' ? 'Erst „Ome-Fenster wählen“ klicken.' : 'Der Host muss erst das Ome-Fenster wählen.';
    status.textContent = hint || 'Bereit.';
  },

  renderPeople() {
    const m = Ctl.model();
    const ul = $('#peopleList');
    ul.replaceChildren();
    if (!m) return;
    for (const p of m.people) {
      const li = h('li', { class: p.sim ? 'sim' : '' },
        h('span', { class: 'pname', text: (p.id === 'host' ? '🎥 ' : p.sim ? '🤖 ' : '👤 ') + p.name }),
        p.admin ? h('span', { class: 'badge admin', text: 'ADMIN' }) : null,
        p.voted ? h('span', { class: 'badge vote', text: 'SKIP' }) : null);
      if (p.sim) {
        li.append(h('span', { class: 'sim-actions' },
          h('button', { class: 'btn small', text: '⏭', title: 'Stimme', onclick: () => Ctl.run('simAction', { id: p.id, what: 'vote' }) }),
          h('button', { class: 'btn small', text: '💬', title: 'Chat', onclick: () => Ctl.run('simAction', { id: p.id, what: 'chat' }) }),
          h('button', { class: 'btn small danger', text: '✕', title: 'Entfernen', onclick: () => Ctl.run('simAction', { id: p.id, what: 'remove' }) })));
      }
      ul.append(li);
    }
    if (m.people.length === 1) ul.append(h('li', { class: 'muted small', text: 'Noch keine Zuschauer – Raum-Code teilen.' }));
  },

  bind() {
    // Allgemein
    $('#btnAdmin').addEventListener('click', () => Admin.openLogin());
    $('#btnLeave').addEventListener('click', () => { location.href = location.pathname; });
    $('#loginForm').addEventListener('submit', e => { e.preventDefault(); Admin.submit($('#inpAdminPw').value); });
    document.addEventListener('click', e => {
      const c = e.target.closest('[data-close]');
      if (c) c.closest('dialog').close();
    });

    $('#btnSkip').addEventListener('click', () => {
      if (App.role === 'host') Host.setVote('host', !Host.votes.has('host'), 'Host');
      else Viewer.send({ type: 'vote' });
    });

    $('#chatForm').addEventListener('submit', e => {
      e.preventDefault();
      const inp = $('#chatInput');
      const text = inp.value.trim();
      if (!text) return;
      if (App.role === 'host') {
        ChatHost.post('host', 'Host', text.slice(0, Settings.s.chatMaxLen));
        inp.value = '';
      } else if (Viewer.send({ type: 'chat', text }, true)) {
        inp.value = '';
      }
    });

    // Steuerung (Host & Admin)
    $('#btnNextPartner').addEventListener('click', () => Ctl.run('nextPartner'));
    $('#btnStopAll').addEventListener('click', () => Ctl.run('stopAll'));
    $('#btnManageFx').addEventListener('click', () => { this.renderManage(); $('#uploadStatus').textContent = ''; $('#dlgFx').showModal(); });
    $('#inpMp4').addEventListener('change', e => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      if (App.role === 'host') Custom.addFiles(files);
      else Viewer.upload(files);
    });
    $('#btnShot').addEventListener('click', () => Ctl.run('screenshot'));

    // Nur Host
    $('#btnPickWindow').addEventListener('click', () => Shot.pick());
    $('#inpOmeTitle').addEventListener('change', e => Ctl.run('setSettings', { patch: { omeTitle: e.target.value } }));
    $('#btnFindWin').addEventListener('click', () => Ctl.run('findWindow'));
    $('#btnCopyCode').addEventListener('click', () => {
      if (Host.code && navigator.clipboard) navigator.clipboard.writeText(Host.code).then(() => toast(`${Host.code} kopiert`, 'ok'));
    });
    const openViewerTab = () => {
      if (!Host.code) return;
      window.open(`${location.pathname}?role=viewer&code=${encodeURIComponent(Host.code)}&name=TestTab`, '_blank');
    };
    $('#btnOpenViewerTab').addEventListener('click', openViewerTab);
    $('#btnOpenViewerTab2').addEventListener('click', openViewerTab);
    $('#btnRefreshCams').addEventListener('click', () => Camera.list());
    $('#btnStartCam').addEventListener('click', () => Camera.start());
    $('#selCamera').addEventListener('change', () => { if (Camera.wanted || Camera.stream) Camera.start(); });
    if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', async () => {
        if (App.role !== 'host') return;
        await Camera.list();
        VCam.refresh();
        if (Camera.wanted && !Camera.stream) Camera.start({ auto: true, retry: true });
      });
    }
    $('#btnStopCam').addEventListener('click', () => Camera.stop());
    $('#selVoteMode').addEventListener('change', e => Ctl.run('setSettings', { patch: { voteMode: e.target.value } }));
    $('#inpVoteFixed').addEventListener('change', e => Ctl.run('setSettings', { patch: { voteFixed: e.target.value } }));

    // Tastatur (Host)
    document.addEventListener('keydown', e => {
      if (App.role !== 'host') return;
      if (e.key === 'Escape' && !e.isTrusted) { Log.info('ESC-Event (simuliert) empfangen – wirkt nur in diesem Tab'); return; }
      if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
      if (document.querySelector('dialog[open]')) return;
      if (e.target.closest && e.target.closest('input, textarea, select')) return;
      const idx = '1234567890'.indexOf(e.key);
      if (idx >= 0) {
        const fx = FxLib.enabled()[idx];
        if (fx) Ctl.run('fx', { id: fx.id });
      } else if (e.key === 's' || e.key === 'S') {
        Host.setVote('host', !Host.votes.has('host'), 'Host');
      }
    });

    $('#chatOverlay').addEventListener('click', () => showEl($('#chatOverlay'), false));
    AdminUI.bind();
  },
};

/* ---------------------------------------------------------------------
 * Admin-Menü (Dialog)
 * ------------------------------------------------------------------- */
const AdminUI = {
  open() {
    this.fill();
    $('#dlgAdmin').showModal();
  },

  bind() {
    for (const t of $$('#adminTabs .tab')) {
      t.addEventListener('click', () => {
        for (const x of $$('#adminTabs .tab')) x.classList.toggle('active', x === t);
        for (const p of $$('#dlgAdmin .tab-panel')) showEl(p, p.dataset.panel === t.dataset.tab);
        this.fill();
      });
    }
    for (const el of $$('#dlgAdmin [data-set]')) {
      el.addEventListener('change', () => {
        const key = el.dataset.set;
        const scale = parseFloat(el.dataset.scale || '1');
        let val;
        if (el.type === 'checkbox') val = el.checked;
        else if (el.type === 'number' || el.type === 'range') val = parseFloat(el.value) / scale;
        else val = el.value;
        if (key === 'webhookUrl' && val.trim() && !Shot.validUrl(val.trim())) {
          toast('Das ist keine gültige Discord-Webhook-URL', 'err');
          return;
        }
        Ctl.run('setSettings', { patch: { [key]: val } });
      });
    }
    for (const b of $$('#dlgAdmin [data-action]')) {
      b.addEventListener('click', () => {
        const a = b.dataset.action;
        if (a === 'clearChat' && !confirm('Chat für alle leeren?')) return;
        if (a === 'resetStats' && !confirm('Statistik zurücksetzen?')) return;
        Ctl.run(a);
      });
    }
    $('#btnToggleWebhook').addEventListener('click', () => {
      const i = $('#dlgAdmin [data-set="webhookUrl"]');
      i.type = i.type === 'password' ? 'text' : 'password';
    });
    $('#btnGenHash').addEventListener('click', () => {
      const a = $('#inpNewPw').value, b = $('#inpNewPw2').value;
      const out = $('#pwHashOut');
      if (a.length < 6) { toast('Mindestens 6 Zeichen', 'err'); return; }
      if (a !== b) { toast('Passwörter stimmen nicht überein', 'err'); return; }
      out.textContent = `adminHash: '${adminHashOf(a)}',`;
      showEl(out, true);
      $('#inpNewPw').value = $('#inpNewPw2').value = '';
      Log.info('Neuer Admin-Hash erzeugt – in core.js eintragen');
    });
    $('#btnAdminLogout').addEventListener('click', () => Admin.logout());
  },

  fill() {
    const m = Ctl.model();
    if (!m) return;
    for (const el of $$('#dlgAdmin [data-set]')) {
      if (el === document.activeElement) continue;
      const val = m.settings[el.dataset.set];
      const scale = parseFloat(el.dataset.scale || '1');
      if (el.type === 'checkbox') el.checked = !!val;
      else if (el.type === 'number' || el.type === 'range') el.value = Math.round(val * scale * 100) / 100;
      else el.value = val == null ? '' : val;
    }
    const s = m.stats;
    $('#adminStats').replaceChildren(
      ...[['Aktuelles Gegenüber', fmtDur(s.partnerMs)], ['Skips', s.skips],
        ['Ø Gesprächsdauer', s.avgMs == null ? '–' : fmtDur(s.avgMs)],
        ['Längstes Gespräch', s.longestMs == null ? '–' : fmtDur(s.longestMs)],
        ['Session', fmtDur(s.sessionMs)], ['Im Raum', m.people.length]]
        .map(([k, v]) => h('div', {}, h('span', { class: 'muted small', text: k }), h('b', { text: String(v) }))));
    showEl($('#pwDefaultWarn'), !!m.defaultPw);
    showEl($('#desktopNote'), !m.desktop);
  },
};

/* ---------------------------------------------------------------------
 * App-Start
 * ------------------------------------------------------------------- */
const App = {
  role: null,

  updateClasses() {
    const b = document.body.classList;
    b.toggle('role-host', this.role === 'host');
    b.toggle('role-viewer', this.role === 'viewer');
    b.toggle('in-room', !!this.role);
    b.toggle('is-ctl', this.role === 'host' || Admin.unlocked);
    b.toggle('is-admin', Admin.unlocked);
    b.toggle('desktop', !!DESKTOP);
  },

  enterRoom() {
    showEl($('#screenRole'), false);
    showEl($('#screenRoom'), true);
    this.updateClasses();
  },

  init() {
    Log.init();
    Log.info(`OmeParty v${CONFIG.version} geladen`);

    const warnings = [];
    if (location.protocol === 'file:') warnings.push('Seite läuft über file:// – bitte über einen lokalen Server öffnen (z. B. npx serve).');
    if (typeof Peer === 'undefined') warnings.push('PeerJS konnte nicht geladen werden → keine Verbindungen (Internet/Adblocker prüfen).');
    if (warnings.length) {
      const box = $('#envWarning');
      box.replaceChildren(...warnings.map(w => h('div', { text: '⚠ ' + w })));
      showEl(box, true);
      warnings.forEach(w => Log.warn(w));
    }
    if (CONFIG.adminHash === CONFIG.defaultAdminHash) Log.warn('Admin-Passwort ist noch "admin" – im Admin-Menü → Passwort ändern!');

    try { $('#inpViewerName').value = sessionStorage.getItem('omeparty.viewerName') || ''; } catch { /* egal */ }

    // Download-Knopf für die Windows-App (nur auf der Webseite, nicht in der App selbst)
    this.updateClasses();
    let dl = CONFIG.downloadUrl;
    const gh = location.hostname.match(/^([\w-]+)\.github\.io$/i);
    if (!dl && gh) {
      const repo = location.pathname.split('/').filter(Boolean)[0];
      if (repo) dl = `https://github.com/${gh[1]}/${repo}/releases/latest/download/OmeParty.exe`;
    }
    if (dl && !DESKTOP) {
      $('#downloadLink').href = dl;
      showEl($('#downloadCard'), true);
    }

    UI.bind();
    $('#btnBecomeHost').addEventListener('click', () => Host.start());
    $('#btnJoin').addEventListener('click', () => Viewer.start($('#inpRoomCode').value, $('#inpViewerName').value));
    $('#inpRoomCode').addEventListener('keydown', e => { if (e.key === 'Enter') $('#btnJoin').click(); });
    $('#btnReconnect').addEventListener('click', () => Viewer.manualReconnect());
    document.addEventListener('pointerdown', () => Sfx.resume(), { passive: true });
    window.addEventListener('beforeunload', () => {
      try { if (Host.peer) Host.peer.destroy(); } catch { /* egal */ }
      try { if (Viewer.peer) Viewer.peer.destroy(); } catch { /* egal */ }
    });

    bgTimer.every(() => {
      if (this.role === 'host') StatsView.set(Stats.snap());
      else StatsView.render();
      if ($('#dlgAdmin').open) AdminUI.fill();
    }, 1000);

    const q = new URLSearchParams(location.search);
    if (q.get('role') === 'viewer' && q.get('code')) {
      if (q.get('name')) $('#inpViewerName').value = q.get('name');
      Viewer.start(q.get('code'), $('#inpViewerName').value);
    } else if (q.get('role') === 'host') {
      Host.start();
    }
  },

  dump() {
    const s = { role: this.role, admin: Admin.unlocked, audio: Sfx.ctx ? Sfx.ctx.state : null };
    if (this.role === 'host') {
      Object.assign(s, {
        peerId: Host.peer && Host.peer.id, peerOpen: !!(Host.peer && Host.peer.open), code: Host.code,
        fps: Engine.fps, camera: Camera.stream ? Camera.stream.getVideoTracks()[0].label : null,
        shot: { ready: Shot.ready(), label: Shot.label, webhook: Settings.s.webhookUrl ? '(gesetzt)' : '(leer)' },
        effects: FxLib.all().map(e => `${e.id}:${e.enabled ? 'an' : 'aus'}`),
        votes: Array.from(Host.votes), needed: Host.needed(), stats: Stats.snap(),
        conns: Array.from(Host.conns).map(([id, v]) => ({ id, name: v.name, sim: v.sim, admin: v.isAdmin, lastSeenMsAgo: Date.now() - v.lastSeen })),
      });
    } else if (this.role === 'viewer') {
      Object.assign(s, {
        peerId: Viewer.peer && Viewer.peer.id, code: Viewer.code, name: Viewer.name,
        connOpen: !!(Viewer.conn && Viewer.conn.open), state: Viewer.state,
      });
    }
    Log.info('Status-Dump:\n' + JSON.stringify(s, null, 2));
    Log.setOpen(true);
  },
};

/* ---------------------------------------------------------------------
 * Virtuelle Kamera (nur Desktop-App): Live-Bild inkl. Effekte → „OBS Virtual Camera“
 * ------------------------------------------------------------------- */
function rgbaToNv12(src, W, H, out) {
  const ySize = W * H;
  for (let i = 0, p = 0; i < ySize; i++, p += 4) {
    out[i] = ((66 * src[p] + 129 * src[p + 1] + 25 * src[p + 2] + 128) >> 8) + 16;
  }
  const row = W * 4;
  let o = ySize;
  for (let y = 0; y < H; y += 2) {
    for (let x = 0; x < W; x += 2) {
      const p = y * row + x * 4, q = p + row;
      const r = (src[p] + src[p + 4] + src[q] + src[q + 4]) >> 2;
      const g = (src[p + 1] + src[p + 5] + src[q + 1] + src[q + 5]) >> 2;
      const b = (src[p + 2] + src[p + 6] + src[q + 2] + src[q + 6]) >> 2;
      out[o++] = ((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128;
      out[o++] = ((112 * r - 94 * g - 18 * b + 128) >> 8) + 128;
    }
  }
}

const VCam = {
  api: DESKTOP && DESKTOP.vcam,
  on: false,
  busy: false,
  cv: null, cx: null, buf: null,
  inited: false,

  pref() { try { return localStorage.getItem('omeparty.vcam') !== '0'; } catch { return true; } },
  setStatus(text, kind) { const el = $('#vcamStatus'); el.textContent = text; el.dataset.kind = kind || ''; },

  init() {
    if (!this.api || this.inited) return;
    this.inited = true;
    const chk = $('#chkVcam');
    chk.checked = this.pref();
    chk.addEventListener('change', () => {
      try { localStorage.setItem('omeparty.vcam', chk.checked ? '1' : '0'); } catch { /* egal */ }
      if (chk.checked) this.start(); else this.stop();
    });
    Engine.onFrame = () => this.push();
    $('#btnVcamSetup').addEventListener('click', () => this.setup());
    if (chk.checked) this.start();
  },

  camName: 'OmeParty Kamera',
  installed: null,

  async checkInstall() {
    try {
      const st = await this.api.state();
      this.camName = st.named ? st.name : (st.name || 'OBS Virtual Camera');
      this.installed = st.installed && st.named;
    } catch { this.installed = false; }
    showEl($('#btnVcamSetup'), !this.installed);
    return this.installed;
  },

  async setup() {
    const b = $('#btnVcamSetup');
    b.disabled = true;
    this.setStatus('Windows fragt jetzt nach Admin-Rechten (nur einmal) …');
    toast('Bitte die Windows-Abfrage mit „Ja“ bestätigen – die OmeParty Kamera wird eingerichtet.', 'info', 6000);
    let r;
    try { r = await this.api.setup(); } catch (e) { r = { ok: false, error: e.message }; }
    b.disabled = false;
    if (!r.ok) {
      Log.warn('Kamera-Einrichtung: ' + r.error);
      this.setStatus(r.error, 'err');
      showEl(b, true);
      return false;
    }
    Log.ok('OmeParty Kamera eingerichtet');
    toast('✔ OmeParty Kamera ist eingerichtet! Browser einmal neu starten, dann bei Ome auswählen.', 'ok', 8000);
    await this.checkInstall();
    await Camera.list();
    this.refresh();
    return true;
  },

  refresh() {
    if (this.installed === false) {
      this.setStatus(this.on ? 'läuft – Kamera noch nicht eingerichtet →' : 'Kamera noch nicht eingerichtet →', 'err');
      return;
    }
    if (!this.on) return;
    this.setStatus(`✔ läuft → bei Ome im Browser die Kamera „${this.camName}“ wählen`, 'ok');
  },

  async start() {
    if (!this.api || this.on || this.busy) return;
    this.busy = true;
    this.setStatus('startet …');
    const { W, H } = Engine;
    let r;
    try { r = await this.api.start({ w: W, h: H, fps: CONFIG.fps }); } catch (e) { r = { ok: false, error: e.message }; }
    this.busy = false;
    if (!r.ok) {
      this.setStatus(r.error, 'err');
      Log.error('Virtuelle Kamera: ' + r.error);
      toast('Virtuelle Kamera: ' + r.error, 'err', 7000);
      return;
    }
    this.cv = document.createElement('canvas');
    this.cv.width = W; this.cv.height = H;
    this.cx = this.cv.getContext('2d', { willReadFrequently: true, alpha: false });
    this.buf = new Uint8Array(W * H * 3 / 2);
    this.on = true;
    Log.ok(`Virtuelle Kamera aktiv (${W}×${H})`);
    await this.checkInstall();
    this.refresh();
    if (!this.installed) {
      // einmalig automatisch einrichten (danach nur noch per Knopf)
      let asked = false;
      try { asked = localStorage.getItem('omeparty.vcamSetupAsked') === '1'; localStorage.setItem('omeparty.vcamSetupAsked', '1'); } catch { /* egal */ }
      if (!asked) this.setup();
    }
  },

  async stop() {
    if (!this.on) return;
    this.on = false;
    try { await this.api.stop(); } catch { /* egal */ }
    this.setStatus('aus');
    Log.info('Virtuelle Kamera gestoppt');
  },

  push() {
    if (!this.on || !Engine.canvas) return;
    const { W, H } = Engine;
    this.cx.drawImage(Engine.canvas, 0, 0, W, H);
    rgbaToNv12(this.cx.getImageData(0, 0, W, H).data, W, H, this.buf);
    this.api.frame(this.buf);
  },
};

/* ---------------------------------------------------------------------
 * Updater (nur Desktop-App): Web-Updates + App-Updates per Knopfdruck
 * ------------------------------------------------------------------- */
const Updater = {
  api: DESKTOP && DESKTOP.updates,
  busy: false,
  webPending: null,

  bar(text, btnText, onClick) {
    $('#updateText').textContent = text;
    const b = $('#updateBtn');
    b.textContent = btnText || '';
    b.onclick = onClick || null;
    b.disabled = false;
    showEl(b, !!btnText);
    showEl($('#updateBar'), true);
  },

  init() {
    if (!this.api) return;
    $('#btnUpdate').textContent = '⟳ v' + CONFIG.version;
    $('#btnUpdate').addEventListener('click', () => this.check(true));
    $('#updateClose').addEventListener('click', () => showEl($('#updateBar'), false));
    this.api.onProgress(p => {
      showEl($('#updateProgress'), true);
      $('#updateProgressFill').style.width = p.pct + '%';
      $('#updateText').textContent = `App-Update wird geladen … ${p.pct}% (${p.mb} MB)`;
    });
    setTimeout(() => this.check(false), 3000);
    bgTimer.every(() => this.check(false), 30 * 60 * 1000);
  },

  async check(manual) {
    if (!this.api || this.busy) return;
    this.busy = true;
    if (manual) this.bar('Suche nach Updates …');
    try {
      const r = await this.api.check();
      Log.info(`Update-Check: App v${r.appVersion}, Web v${r.webVersion}` +
        (r.app && r.app.latest ? `, neueste App v${r.app.latest}` : '') +
        (r.web && r.web.error ? ` (Web-Fehler: ${r.web.error})` : '') +
        (r.app && r.app.error ? ` (App-Fehler: ${r.app.error})` : ''));
      if (r.web && r.web.changed) this.webPending = r.web.version;

      if (r.app && r.app.available) {
        if (r.app.canInstall) {
          this.bar(`App-Update v${r.app.latest} verfügbar (${r.app.sizeMb} MB). Die App startet danach neu.`, '⬇ Jetzt updaten', () => this.installApp());
        } else {
          this.bar(`App-Update v${r.app.latest} verfügbar – bitte neue OmeParty.exe von der Webseite laden.`);
        }
      } else if (this.webPending) {
        if (!App.role) { location.reload(); return; }       // noch in keinem Raum → direkt neu laden
        this.bar(`Update v${this.webPending} ist bereit.`, '⟳ Neu laden', () => location.reload());
      } else if (manual) {
        const err = (r.web && r.web.error) || (r.app && r.app.error);
        this.bar(err ? `Update-Prüfung fehlgeschlagen: ${err}` : `Alles aktuell (v${r.appVersion}).`);
      }
    } catch (e) {
      Log.warn('Update-Check fehlgeschlagen: ' + e.message);
      if (manual) this.bar('Update-Prüfung fehlgeschlagen: ' + e.message);
    } finally { this.busy = false; }
  },

  async installApp() {
    if (App.role === 'host' && !confirm('Die App wird für das Update neu gestartet – der Raum wird geschlossen. Fortfahren?')) return;
    $('#updateBtn').disabled = true;
    this.bar('App-Update wird geladen …');
    const r = await this.api.installApp();
    if (r.ok) this.bar(`Update v${r.version} wird installiert – OmeParty startet gleich neu …`);
    else { showEl($('#updateProgress'), false); this.bar('Update fehlgeschlagen: ' + r.error, 'Nochmal versuchen', () => this.installApp()); }
  },
};

App.init();
Updater.init();
