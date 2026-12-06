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
    const needle = Target.cur ? Target.cur.name : Settings.s.omeTitle;
    try {
      const r = await DESKTOP.clickNext({ ...Target.args(), labels: Settings.s.nextLabel });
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
      const r = await DESKTOP.sendEsc({ ...Target.args(), count, gap: 150 });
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

  /** Prüft am gewählten Fenster: Skip-Knopf und Chatfeld auffindbar? (klickt/tippt nichts) */
  async test() {
    const a = Target.args();
    const [k, c] = await Promise.all([
      DESKTOP.clickNext({ ...a, labels: Settings.s.nextLabel, dry: true }),
      DESKTOP.typeOme({ ...a, text: '', hint: Settings.s.omeChatHint, dry: true }),
    ]);
    const kind = r => (r && r.ok ? r.result.split('|')[0] : 'ERR');
    const title = ((k.ok && k.result.split('|')[1]) || (Target.cur && Target.cur.name) || '').slice(0, 60);
    return {
      win: kind(k) !== 'NOWIN',
      title,
      skip: kind(k) === 'FOUND',
      chat: kind(c) === 'FOUND',
    };
  },
};

/* ---------------------------------------------------------------------
 * Gewähltes Ome-Fenster (HOST, Desktop-App): Skip, Screenshots, Clips und
 * Ome-Chat laufen über dieses Fenster – auch wenn sich sein Titel ändert.
 * ------------------------------------------------------------------- */
const Target = {
  cur: null,       // { id, hwnd, name }

  set(src) {
    this.cur = src ? { id: src.id, hwnd: src.hwnd || 0, name: src.name } : null;
    if (src) Log.ok(`🎯 Ome-Fenster: „${src.name}“`);
    Shot.connect();
    Host.update();
  },

  args() { return { needle: Settings.s.omeTitle, hwnd: this.cur ? this.cur.hwnd : 0 }; },
};

/* Auswahl-Dialog mit Vorschaubildern aller Fenster */
const WinPicker = {
  resolve: null,

  open({ required } = {}) {
    if (!DESKTOP) return Promise.resolve(null);
    $('#winHint').textContent = required
      ? 'Ome-Fenster nicht automatisch gefunden – bitte das Browser-Fenster anklicken, in dem Ome läuft (Ome-Tab vorher öffnen).'
      : 'Klick auf das Browser-Fenster, in dem Ome läuft. Darüber laufen Skip, Screenshots, Clips und der Ome-Chat.';
    const dlg = $('#dlgWin');
    if (!dlg.open) dlg.showModal();
    this.load();
    return new Promise(res => { this.resolve = res; });
  },

  async load() {
    const grid = $('#winGrid');
    grid.replaceChildren(h('div', { class: 'muted small', text: 'Lade Fenster …' }));
    const r = await DESKTOP.listWindows(Settings.s.omeTitle);
    grid.replaceChildren();
    if (!r.ok) { grid.append(h('div', { class: 'muted small', text: 'Fehler: ' + r.error })); return; }
    const list = r.list.slice().sort((a, b) => (b.match - a.match));
    if (!list.length) grid.append(h('div', { class: 'muted small', text: 'Keine Fenster gefunden.' }));
    for (const w of list) {
      grid.append(h('button', { class: 'win-item' + (w.match ? ' match' : ''), type: 'button', title: w.name, onclick: () => this.done(w) },
        w.thumb ? h('img', { src: w.thumb, alt: '' }) : h('div', { class: 'muted small', text: '(kein Bild)' }),
        h('span', { text: (w.match ? '✓ ' : '') + w.name })));
    }
  },

  done(w) {
    const dlg = $('#dlgWin');
    if (dlg.open) dlg.close();
    const r = this.resolve;
    this.resolve = null;
    if (r) r(w || null);
  },
};

/* ---------------------------------------------------------------------
 * Ome-Bild für Zuschauer: HOST ruft jeden angemeldeten Zuschauer per
 * PeerJS-Videoanruf an (nur Bild, auf 720p/24 fps begrenzt).
 * ------------------------------------------------------------------- */
const OmeView = {
  stream: null,
  src: null,

  source() {
    if (!Settings.s.viewerOmeView || !Shot.live()) return null;
    if (this.src !== Shot.stream) {
      this.drop();
      const t = Shot.stream.getVideoTracks()[0].clone();
      t.applyConstraints({ width: { max: 1280 }, height: { max: 720 }, frameRate: { max: 24 } }).catch(() => {});
      t.contentHint = 'detail';
      this.stream = new MediaStream([t]);
      this.src = Shot.stream;
    }
    return this.stream;
  },

  drop() {
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null;
    this.src = null;
  },

  hang(v) {
    if (v && v.call) { try { v.call.close(); } catch { /* egal */ } v.call = null; }
  },

  call(id, v) {
    this.hang(v);
    const s = this.source();
    if (!s || !Host.peer || !Host.peer.open || v.sim || !v.authed) return;
    try {
      v.call = Host.peer.call(id, s, { metadata: { kind: 'omeview' } });
      v.call.on('error', e => Log.warn(`Ome-Bild an ${v.name}: ${(e && e.message) || e}`));
    } catch (e) { Log.warn(`Ome-Bild an ${v.name} fehlgeschlagen: ${e.message}`); }
  },

  /** nach Fenster-/Einstellungswechsel: alle neu anrufen oder auflegen */
  sync() {
    if (App.role !== 'host') return;
    const s = this.source();
    for (const [id, v] of Host.conns) {
      if (s) this.call(id, v); else this.hang(v);
    }
    if (!s) this.drop();
  },
};

/* ZUSCHAUER: Ome-Bild anzeigen */
const OmeViewer = {
  show(stream) {
    const vid = $('#omeView');
    vid.srcObject = stream || null;
    if (stream) vid.play().catch(() => {});
    showEl($('#omeViewEmpty'), !stream);
  },
};

/* Bereich des Gegenübers im Ome-Fenster markieren (für „Spiegel Gegenüber“) */
const OppPicker = {
  rect: null,

  open() {
    if (!Shot.live() || !Shot.video || !Shot.video.videoWidth) { toast('Erst das Ome-Fenster verbinden (🎯 Ome-Fenster wählen)', 'warn', 5000); return; }
    const v = Shot.video, cv = $('#oppCanvas');
    cv.width = v.videoWidth; cv.height = v.videoHeight;
    this.frame = document.createElement('canvas');
    this.frame.width = cv.width; this.frame.height = cv.height;
    this.frame.getContext('2d').drawImage(v, 0, 0);
    this.rect = { ...(Settings.s.oppRect || { x: 0, y: 0, w: 0.5, h: 1 }) };
    this.draw();
    $('#dlgOpp').showModal();
  },

  draw() {
    const cv = $('#oppCanvas'), c = cv.getContext('2d'), W = cv.width, H = cv.height, r = this.rect;
    c.drawImage(this.frame, 0, 0);
    c.fillStyle = 'rgba(0,0,0,.6)';
    c.fillRect(0, 0, W, H);
    c.drawImage(this.frame, r.x * W, r.y * H, r.w * W, r.h * H, r.x * W, r.y * H, r.w * W, r.h * H);
    c.strokeStyle = '#00d1b2';
    c.lineWidth = Math.max(3, W / 300);
    c.strokeRect(r.x * W, r.y * H, r.w * W, r.h * H);
  },

  bind() {
    const cv = $('#oppCanvas');
    let start = null;
    const pos = e => { const b = cv.getBoundingClientRect(); return { x: clamp((e.clientX - b.left) / b.width, 0, 1), y: clamp((e.clientY - b.top) / b.height, 0, 1) }; };
    cv.addEventListener('pointerdown', e => { start = pos(e); cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', e => {
      if (!start) return;
      const p = pos(e);
      this.rect = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) };
      this.draw();
    });
    cv.addEventListener('pointerup', () => { start = null; });
    $('#btnOppSave').addEventListener('click', () => {
      const r = this.rect;
      if (!r || r.w < 0.05 || r.h < 0.05) { toast('Bitte einen größeren Bereich aufziehen', 'warn'); return; }
      Ctl.run('setSettings', { patch: { oppRect: r } });
      $('#dlgOpp').close();
      toast('🪞 Spiegel-Bereich gespeichert', 'ok');
    });
    $('#btnOppArea').addEventListener('click', () => this.open());
  },
};

/* ---------------------------------------------------------------------
 * Einstellungen (liegen beim HOST in localStorage)
 * ------------------------------------------------------------------- */
const HOST_KEYS = ['voteMode', 'voteFixed', 'volume', 'omeTitle', 'escAuto', 'escCount', 'skipMode', 'nextLabel',
  'viewerShots', 'viewerOmeChat', 'omeChatHint', 'clipBuffer', 'shotSave', 'oppRect', 'viewerOmeView', 'camMirror'];   // darf der Host ohne Admin ändern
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
  viewerShots: v => !!v,
  viewerOmeChat: v => !!v,
  omeChatHint: v => String(v || '').trim().slice(0, 80),
  clipBuffer: v => !!v,
  shotSave: v => !!v,
  viewerOmeView: v => !!v,
  camMirror: v => !!v,
  oppRect: v => {
    if (!v || typeof v !== 'object') return undefined;
    const n = k => clamp(Number(v[k]) || 0, 0, 1);
    const r = { x: n('x'), y: n('y'), w: n('w'), h: n('h') };
    if (r.w < 0.05 || r.h < 0.05 || r.x + r.w > 1.001 || r.y + r.h > 1.001) return undefined;
    return r;
  },
};

const Settings = {
  defaults: {
    voteMode: 'majority', voteFixed: 2, volume: 0.8,
    skipSound: true, escSim: false,
    chatOverlay: true, chatOverlayMs: 6000, chatMaxLen: 200, chatCooldownMs: 1500,
    webhookUrl: '', webhookName: 'OmeParty', shotFormat: 'jpeg', shotWithStats: true,
    omeTitle: 'OmeTV,Ome.tv,Ome TV', escAuto: true, escCount: 2, skipMode: 'click', nextLabel: 'Start,Weiter,Next',
    viewerShots: true, viewerOmeChat: false, omeChatHint: '', clipBuffer: true, shotSave: true, oppRect: null, viewerOmeView: true, camMirror: false,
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

  apply() {
    Sfx.setVolume(this.s.volume);
    if (App.role === 'host') { Clip.sync(); OmeView.sync(); }
  },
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
  busy: false,
  lastInfo: '',
  queue: [],
  sending: false,

  validUrl(u) {
    return /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api(?:\/v\d+)?\/webhooks\/\d+\/[\w-]+\/?$/.test(u);
  },

  live() {
    const t = this.stream && this.stream.getVideoTracks()[0];
    return !!(t && t.readyState === 'live');
  },

  ready() { return this.live() || !!(DESKTOP && Target.cur); },

  sourceLabel() {
    if (Target.cur) return Target.cur.name;
    return this.label;
  },

  /** Live-Bild eines Fensters übernehmen (Screenshots = sofort, Clips = Puffer) */
  attach(s, label) {
    this.stop(true);
    this.stream = s;
    const tr = s.getVideoTracks()[0];
    this.label = label || tr.label || 'Fenster';
    tr.onended = () => {
      if (this.stream !== s) return;
      Log.warn('Ome-Fenster-Aufnahme wurde beendet (Fenster geschlossen?)');
      this.stream = null;
      Clip.detach();
      OmeView.sync();
      if (DESKTOP) { Target.cur = null; toast('Ome-Fenster ist weg – bitte „🎯 Ome-Fenster wählen“', 'warn', 6000); }
      Host.update();
    };
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.srcObject = s;
    this.video.play().catch(() => {});
    const st = tr.getSettings();
    Log.ok(`Ome-Fenster live verbunden: "${this.label}" (${st.width || '?'}×${st.height || '?'})`);
    Clip.sync();
    OmeView.sync();
  },

  /** Desktop-App: gewähltes Fenster als Live-Stream öffnen */
  async connect() {
    if (!DESKTOP) return;
    if (!Target.cur) { this.stop(true); Clip.detach(); return; }
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: Target.cur.id, maxWidth: 1920, maxHeight: 1080, maxFrameRate: 30 } },
      });
      this.attach(s, Target.cur.name);
    } catch (e) {
      Log.warn('Live-Aufnahme des Ome-Fensters geht nicht (' + e.message + ') – Screenshots laufen langsamer über Windows, Clips gehen nicht');
    }
    Host.update();
  },

  /** Fenster wählen. Browser: Bildschirmfreigabe · App: eigener Auswahldialog. → true/false */
  async pick() {
    if (DESKTOP) {
      const w = await WinPicker.open();
      if (w) Target.set(w);
      return !!w;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      Log.error('getDisplayMedia() nicht verfügbar – aktuellen Chrome/Edge/Firefox nutzen');
      toast('Fensteraufnahme wird nicht unterstützt', 'err');
      return false;
    }
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 30 }, audio: false, selfBrowserSurface: 'exclude', surfaceSwitching: 'include',
      });
      this.attach(s);
      toast('Ome-Fenster verbunden', 'ok');
      if (App.role === 'host') Host.update();
      return true;
    } catch (e) {
      Log.warn(`Fensterauswahl abgebrochen: ${e.name} – ${e.message}`);
      return false;
    }
  },

  stop(silent) {
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.stream = null;
    this.label = '';
    if (!silent) Log.info('Ome-Fenster getrennt');
  },

  async grab() {
    const fmt = Settings.s.shotFormat === 'png' ? 'png' : 'jpeg';
    const ext = fmt === 'jpeg' ? 'jpg' : 'png';
    const v = this.video;
    if (this.live() && v && !v.videoWidth) {         // gerade verbunden → aufs erste Bild warten
      await new Promise(res => { const tm = setTimeout(res, 2000); v.addEventListener('loadeddata', () => { clearTimeout(tm); res(); }, { once: true }); });
    }
    if (this.live() && v && v.videoWidth) {          // sofort aus dem Live-Bild
      const c = document.createElement('canvas');
      c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext('2d').drawImage(v, 0, 0);
      const blob = await new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('Bild konnte nicht erzeugt werden'))), 'image/' + fmt, 0.9));
      return { blob, w: c.width, h: c.height, ext };
    }
    if (DESKTOP) {                                   // Ersatz: Windows-Fensterbild (langsamer)
      const r = await DESKTOP.captureWindow({ needle: Settings.s.omeTitle, id: Target.cur && Target.cur.id, format: fmt });
      if (!r.ok) throw new Error(r.error);
      return { blob: new Blob([r.data], { type: 'image/' + fmt }), w: r.w, h: r.h, ext };
    }
    throw new Error('Kein Ome-Fenster verbunden');
  },

  /** Screenshot → Galerie, Speichern, Discord. Gibt das Ergebnis zurück. */
  async take(by) {
    if (!this.ready()) throw new Error('Noch kein Ome-Fenster gewählt');
    const t0 = performance.now(), now = new Date();   // Bild wird im selben Moment eingefroren
    const { blob, w, h: hh, ext } = await this.grab();
    const item = { kind: 'shot', blob, name: `omeparty-${stamp(now)}.${ext}`, by, w, h: hh };
    this.lastInfo = `✓ ${shortTime()} Screenshot (${w}×${hh}, ${(blob.size / 1024).toFixed(0)} KB, ${Math.round(performance.now() - t0)} ms)`;
    Log.ok(`📸 Screenshot von ${by}: ${w}×${hh}, ${(blob.size / 1024).toFixed(0)} KB`);
    Media.add(item);
    this.toDiscord(item, `📸 Screenshot von **${by}** · ${now.toLocaleString('de-DE')}`);
    return item;
  },

  /** Discord-Upload läuft im Hintergrund nacheinander (Aufnehmen bleibt sofort) */
  toDiscord(item, content) {
    const url = Settings.s.webhookUrl;
    if (!url) return;
    if (item.blob.size > 9.5 * 1048576) {
      Log.warn(`„${item.name}“ ist ${(item.blob.size / 1048576).toFixed(1)} MB – zu groß für Discord, nur gespeichert`);
      return;
    }
    if (Settings.s.shotWithStats) {
      const s = Stats.snap();
      content += `\n⏱ Gegenüber #${s.skips + 1} · seit ${fmtDur(s.partnerMs)}`;
    }
    this.queue.push({ url, content, item });
    this.pump();
  },

  async pump() {
    if (this.sending) return;
    this.sending = true;
    while (this.queue.length) {
      const j = this.queue.shift();
      try {
        const did = await this.post(j.url, j.content, j.item.blob, j.item.name);
        if (did) { j.item.discordId = did; j.item.discordUrl = j.url; }
        if (j.item.deleted) this.unpost(j.item);           // inzwischen gelöscht → auch bei Discord weg
        Log.ok(`→ Discord: ${j.item.name}`);
      } catch (e) {
        Log.error('Discord-Upload fehlgeschlagen: ' + e.message);
        this.lastInfo = `✗ Discord: ${e.message}`;
        Host.update();
      }
      await sleep(600);                             // Discord-Limit schonen
    }
    this.sending = false;
  },

  async post(url, content, blob, filename) {
    const payload = JSON.stringify({ username: Settings.s.webhookName || 'OmeParty', content, allowed_mentions: { parse: [] } });
    if (DESKTOP) {                                // Upload über den Hauptprozess (kein CORS-Problem)
      const file = blob ? { name: filename, type: blob.type, data: new Uint8Array(await blob.arrayBuffer()) } : null;
      const r = await DESKTOP.postDiscord({ url, payload, file });
      if (!r.ok) throw new Error(r.error);
      return r.id || '';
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
    try { return String((await res.json()).id || ''); } catch { return ''; }
  },

  async unpost(item) {
    if (!item.discordId || !item.discordUrl) return;
    try {
      if (DESKTOP && DESKTOP.deleteDiscord) await DESKTOP.deleteDiscord({ url: item.discordUrl, id: item.discordId });
      else await fetch(item.discordUrl.replace(/\/$/, '') + '/messages/' + item.discordId, { method: 'DELETE' });
      Log.info(`Discord-Nachricht zu „${item.name}“ gelöscht`);
    } catch (e) { Log.warn('Discord löschen: ' + e.message); }
  },

  async test(by) {
    const url = Settings.s.webhookUrl;
    if (!url) throw new Error('Kein Webhook eingetragen');
    await this.post(url, `✅ OmeParty-Webhook funktioniert (Test von ${by}, ${new Date().toLocaleString('de-DE')})`);
    Log.ok('Webhook-Test erfolgreich');
  },
};

const stamp = (d = new Date()) => {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}-${String(d.getMilliseconds()).padStart(3, '0')}`;
};

/* ---------------------------------------------------------------------
 * Clip-Puffer: zwei versetzt laufende Aufnahmen → „Clip“ liefert immer
 * die letzten ~15–30 Sekunden des Ome-Fensters (ohne Ton).
 * ------------------------------------------------------------------- */
const Clip = {
  SEG: 15000,
  recs: [],
  mime: '',
  stream: null,
  timer: null,

  supported() { return typeof MediaRecorder !== 'undefined'; },

  pickMime() {
    for (const m of ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) {
      try { if (MediaRecorder.isTypeSupported(m)) return m; } catch { /* weiter */ }
    }
    return '';
  },

  /** Puffer passend zu Einstellung + Live-Bild starten/stoppen */
  sync() {
    const want = Settings.s && Settings.s.clipBuffer && Shot.live() && this.supported();
    if (want && this.stream !== Shot.stream) this.attach(Shot.stream);
    else if (!want && this.stream) this.detach();
  },

  attach(stream) {
    this.detach();
    this.stream = stream;
    this.mime = this.pickMime();
    this.recs = [this.newRec(), null];
    const s = stream;
    this._stagger = setTimeout(() => { if (this.stream === s) this.recs[1] = this.newRec(); }, this.SEG);
    this.timer = setInterval(() => this.rotate(), 1000);
    Log.info(`🎬 Clip-Puffer läuft (${this.mime || 'Standardformat'})`);
  },

  newRec() {
    let mr;
    try {
      mr = new MediaRecorder(this.stream, { mimeType: this.mime || undefined, videoBitsPerSecond: 1800000 });
    } catch (e) {
      Log.error('Clip-Aufnahme geht nicht: ' + e.message);
      return null;
    }
    const r = { mr, chunks: [], start: Date.now() };
    mr.ondataavailable = e => { if (e.data && e.data.size) r.chunks.push(e.data); };
    mr.start(1000);
    return r;
  },

  rotate() {
    for (let i = 0; i < this.recs.length; i++) {
      const r = this.recs[i];
      if (r && Date.now() - r.start >= 2 * this.SEG) {
        try { r.mr.stop(); } catch { /* egal */ }
        this.recs[i] = this.newRec();
      }
    }
  },

  detach() {
    clearInterval(this.timer);
    clearTimeout(this._stagger);
    for (const r of this.recs) if (r) { try { r.mr.stop(); } catch { /* egal */ } }
    this.recs = [];
    this.stream = null;
  },

  ready() { return this.recs.some(r => r && r.mr.state === 'recording'); },

  async take(by) {
    const list = this.recs.filter(r => r && r.mr.state === 'recording');
    if (!list.length) throw new Error(Shot.live() ? 'Clip-Puffer ist aus (Aufnahme-Karte → „Clip-Puffer“)' : 'Clips gehen nur mit live verbundenem Ome-Fenster');
    const r = list.reduce((a, b) => (a.start < b.start ? a : b));   // längste Aufnahme
    const idx = this.recs.indexOf(r);
    const dur = Date.now() - r.start;
    if (dur < 3000) throw new Error('Clip-Puffer startet gerade – gleich nochmal');
    const type = r.mr.mimeType || this.mime || 'video/webm';
    const blob = await new Promise(res => {
      r.mr.onstop = () => res(new Blob(r.chunks, { type }));
      r.mr.stop();
    });
    this.recs[idx] = this.newRec();
    const now = new Date();
    const item = { kind: 'clip', blob, name: `omeparty-clip-${stamp(now)}.${/mp4/.test(type) ? 'mp4' : 'webm'}`, by, dur };
    Shot.lastInfo = `✓ ${shortTime()} Clip (${Math.round(dur / 1000)} s, ${(blob.size / 1048576).toFixed(1)} MB)`;
    Log.ok(`🎬 Clip von ${by}: ${Math.round(dur / 1000)} s, ${(blob.size / 1048576).toFixed(1)} MB`);
    Media.add(item);
    Shot.toDiscord(item, `🎬 Clip von **${by}** (${Math.round(dur / 1000)} s) · ${now.toLocaleString('de-DE')}`);
    return item;
  },
};

/* ---------------------------------------------------------------------
 * Aufnahmen-Galerie (alle Rollen) + Versand an Zuschauer
 * ------------------------------------------------------------------- */
const MEDIA_CHUNK = 64 * 1024;
const Media = {
  items: [],
  lastInfo: '',
  incoming: new Map(),

  async add(item) {
    item.id = item.id || uid(8);
    item.url = URL.createObjectURL(item.blob);
    item.t = Date.now();
    this.items.unshift(item);
    while (this.items.length > 12) { const old = this.items.pop(); URL.revokeObjectURL(old.url); }
    const save = DESKTOP && (App.role !== 'host' || Settings.s.shotSave);
    if (save) {
      try {
        const r = await DESKTOP.saveFile({ kind: item.kind, name: item.name, data: new Uint8Array(await item.blob.arrayBuffer()) });
        if (r.ok) item.path = r.path; else Log.warn('Speichern fehlgeschlagen: ' + r.error);
      } catch (e) { Log.warn('Speichern fehlgeschlagen: ' + e.message); }
    }
    this.render();
  },

  render() {
    const ul = $('#mediaList');
    ul.replaceChildren(...this.items.slice(0, 8).map(it => {
      const media = it.kind === 'clip'
        ? h('video', { src: it.url, muted: true, preload: 'metadata' })
        : h('img', { src: it.url, alt: '' });
      const li = h('li', { title: `${it.kind === 'clip' ? 'Clip' : 'Screenshot'} von ${it.by || '?'} – ${shortTime(new Date(it.t))}${it.path ? '\n' + it.path : ''}` },
        media,
        h('span', { class: 'mk', text: it.kind === 'clip' ? '🎬' : '📸' }));
      if (it.path) li.append(h('a', { href: '#', onclick: e => { e.preventDefault(); DESKTOP.showFile(it.path); } }));
      else li.append(h('a', { href: it.url, download: it.name }));
      if (Admin.unlocked) li.append(h('button', { class: 'm-del', title: 'Löschen (überall)', text: '🗑', onclick: e => { e.preventDefault(); e.stopPropagation(); this.del(it); } }));
      return li;
    }));
  },

  /** Admin löscht: beim Host (Datei + Discord) und bei allen Zuschauern */
  del(it) {
    if (!confirm(`${it.kind === 'clip' ? 'Clip' : 'Screenshot'} löschen? (Datei kommt in den Papierkorb, Discord-Nachricht wird entfernt)`)) return;
    if (App.role === 'host') Ctl.run('deleteMedia', { id: it.id });
    else { Ctl.run('deleteMedia', { id: it.id }); this.removeLocal(it.id); }
  },

  async removeLocal(id) {
    const i = this.items.findIndex(x => x.id === id);
    if (i < 0) return false;
    const [it] = this.items.splice(i, 1);
    it.deleted = true;
    URL.revokeObjectURL(it.url);
    this.render();
    if (it.path && DESKTOP && DESKTOP.deleteFile) {
      const r = await DESKTOP.deleteFile(it.path);
      if (!r.ok) Log.warn('Datei löschen: ' + r.error);
    }
    Shot.queue = Shot.queue.filter(j => j.item !== it);
    Shot.unpost(it);
    Log.info(`🗑 ${it.name} gelöscht`);
    return true;
  },

  /* HOST → Zuschauer in 64-KB-Stücken */
  async sendTo(v, item) {
    if (!v || v.sim || !v.conn) return;
    const buf = await item.blob.arrayBuffer();
    const mid = uid(8), chunks = Math.ceil(buf.byteLength / MEDIA_CHUNK);
    Host.sendTo(v, { type: 'mediaStart', mid, hid: item.id, kind: item.kind, name: item.name, mime: item.blob.type, size: buf.byteLength, chunks });
    for (let i = 0; i < chunks; i++) {
      const conn = v.conn;
      if (!conn || !conn.open) return;
      while ((conn.dataChannel && conn.dataChannel.bufferedAmount > 1048576) || (conn.bufferSize || 0) > 16) await sleep(20);
      conn.send({ type: 'mediaChunk', mid, i, data: buf.slice(i * MEDIA_CHUNK, (i + 1) * MEDIA_CHUNK) });
    }
    Host.sendTo(v, { type: 'mediaEnd', mid });
  },

  /* ZUSCHAUER empfängt */
  receive(msg) {
    if (msg.type === 'mediaStart') {
      const size = Number(msg.size), chunks = Number(msg.chunks);
      if (!(size > 0) || size > 40 * 1048576 || chunks !== Math.ceil(size / MEDIA_CHUNK)) return;
      this.incoming.set(msg.mid, { ...msg, parts: new Array(chunks), got: 0 });
      return;
    }
    const m = this.incoming.get(msg.mid);
    if (!m) return;
    if (msg.type === 'mediaChunk') {
      const i = Number(msg.i);
      if (Number.isInteger(i) && i >= 0 && i < m.chunks && !m.parts[i] && msg.data) { m.parts[i] = msg.data; m.got++; }
    } else if (msg.type === 'mediaEnd') {
      this.incoming.delete(msg.mid);
      if (m.got !== m.chunks) { toast('Aufnahme kam unvollständig an', 'err'); return; }
      const kind = m.kind === 'clip' ? 'clip' : 'shot';
      const name = String(m.name || 'aufnahme').replace(/[^\w.\-]/g, '_').slice(0, 80);
      this.add({ id: /^[\w-]{4,16}$/.test(String(m.hid || '')) ? String(m.hid) : undefined, kind, blob: new Blob(m.parts, { type: String(m.mime || '') }), name, by: 'dir' });
      this.lastInfo = `✓ ${shortTime()} ${kind === 'clip' ? 'Clip' : 'Screenshot'} erhalten (${(m.size / 1048576).toFixed(1)} MB)`;
      UI.renderShot();
      if (kind === 'clip') toast('🎬 Dein Clip ist da', 'ok');
    }
  },
};

/* ---------------------------------------------------------------------
 * Ome-Chat: Nachrichten, die (über die Desktop-App des Hosts) in den
 * Chat von Ome getippt werden. Getrennt vom internen Chat.
 * ------------------------------------------------------------------- */
const OmeChat = {
  items: [],
  queue: [],
  busy: false,
  info: { open: false, desktop: false },     // beim Zuschauer: vom Host

  /* ---------- HOST ---------- */
  submit(text, actor) {
    const clean = String(text || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200);
    if (!clean) return false;
    if (!DESKTOP) { actor.reply('Der Ome-Chat geht nur, wenn der Host die Desktop-App benutzt', 'err'); return false; }
    const it = { id: uid(8), from: actor.name, text: clean, t: Date.now(), st: 'wait' };
    this.items.push(it);
    if (this.items.length > 100) this.items.shift();
    this.render();
    Host.broadcast({ type: 'omeChat', it });
    Log.ghost(`🌐 ${actor.name} → Ome: ${clean}`);
    this.queue.push(it);
    this.pump();
    return true;
  },

  async pump() {
    if (this.busy) return;
    this.busy = true;
    while (this.queue.length) {
      const it = this.queue.shift();
      try {
        const r = await DESKTOP.typeOme({ ...Target.args(), text: it.text, hint: Settings.s.omeChatHint });
        if (!r.ok) throw new Error(r.error);
        const kind = r.result.split('|')[0];
        it.st = kind === 'SENT' ? 'ok' : 'err';
        it.err = {
          NOWIN: 'Ome-Fenster nicht gefunden', NOFOCUS: 'Ome-Fenster ließ sich nicht aktivieren',
          NOINPUT: 'Chatfeld in Ome nicht gefunden', FOCUSLOST: 'Chatfeld hatte keinen Fokus – nichts getippt',
          PARTIAL: 'Nur teilweise getippt',
        }[kind] || (kind === 'SENT' ? '' : r.result);
      } catch (e) {
        it.st = 'err';
        it.err = e.message;
      }
      if (it.st === 'err') Log.warn(`Ome-Chat: „${it.text}“ – ${it.err}`);
      this.render();
      Host.broadcast({ type: 'omeChatUpd', it });
      await sleep(250);
    }
    this.busy = false;
  },

  clear(by) {
    this.items = [];
    this.render();
    Host.broadcast({ type: 'omeChatAll', items: [] });
    ChatHost.system(`🗑 Ome-Chat-Verlauf geleert (${by})`);
  },

  /* ---------- Anzeige (alle) ---------- */
  setAll(list) { this.items = (list || []).slice(-100); this.render(); },

  upsert(it) {
    const i = this.items.findIndex(x => x.id === it.id);
    if (i >= 0) this.items[i] = it; else { this.items.push(it); if (this.items.length > 100) this.items.shift(); }
    this.render();
  },

  render() {
    const ul = $('#omeChatList');
    const nearBottom = ul.scrollHeight - ul.scrollTop - ul.clientHeight < 60;
    ul.replaceChildren();
    if (!this.items.length) ul.append(h('li', { class: 'chat-empty', text: 'Noch nichts an Ome geschickt.' }));
    for (const m of this.items) {
      const st = m.st === 'ok' ? '✓' : m.st === 'err' ? '✗' : '⏳';
      const li = h('li', {},
        h('span', { class: 't', text: shortTime(new Date(m.t)).slice(0, 5) }),
        h('span', { class: 'who', text: m.from + ':' }),
        m.text,
        h('span', { class: 'st ' + (m.st || ''), text: st, title: m.err || (m.st === 'ok' ? 'in Ome geschrieben' : 'wird getippt …') }));
      li.querySelector('.who').style.color = ChatView.color(m.from);
      ul.append(li);
    }
    if (nearBottom) ul.scrollTop = ul.scrollHeight;
    this.renderInput();
  },

  canWrite() {
    if (App.role === 'host') return !!DESKTOP;
    return this.info.desktop && (this.info.open || Admin.unlocked);
  },

  renderInput() {
    const ok = this.canWrite();
    $('#omeChatInput').disabled = !ok;
    $('#btnOmeChatSend').disabled = !ok;
    let note = '';
    if (App.role === 'host' && !DESKTOP) note = 'Geht nur in der Desktop-App.';
    else if (App.role === 'viewer' && !this.info.desktop) note = 'Der Host benutzt die Webseite – Ome-Chat geht nur mit der Desktop-App.';
    else if (App.role === 'viewer' && !ok) note = '🔒 Der Host hat das Schreiben in den Ome-Chat gerade gesperrt.';
    $('#omeChatNote').textContent = note;
    showEl($('#omeChatNote'), !!note);
  },
};

/* ---------------------------------------------------------------------
 * Konten: accounts.json im GitHub-Repo (nur Salz + Prüfwert, nie Passwörter).
 * Anmeldung = PBKDF2-Schlüssel aus Passwort; der Host prüft den Schlüssel
 * jedes Zuschauers gegen den Prüfwert. Admin legt Konten über die GitHub-API an.
 * ------------------------------------------------------------------- */
const myName = () => (Accounts.me && Accounts.me.name) || 'Host';
const ACC_REPO = 'DevWasserMelone/omeparty';
const ACC_URL = 'https://devwassermelone.github.io/omeparty/accounts.json';
const ACC_ITER = 150000;
const normName = s => String(s || '').trim().toLowerCase();
const bufHex = b => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('');

const Accounts = {
  data: { v: 1, users: [] },
  me: null,                 // { name, key, admin }
  loadedAt: 0,

  async load(force) {
    if (!force && this.loadedAt && Date.now() - this.loadedAt < 60000) return this.data;
    const t = Date.now();
    const tries = [    // 1) direkt aus dem Repo (sofort aktuell), 2) Webseite, 3) mitgelieferte Datei
      [`https://api.github.com/repos/${ACC_REPO}/contents/accounts.json?ref=main&t=${t}`, { Accept: 'application/vnd.github.raw' }],
      [ACC_URL + '?t=' + t, {}],
      ['accounts.json?t=' + t, {}],
    ];
    for (const [url, headers] of tries) {
      try {
        const r = await fetch(url, { cache: 'no-store', headers });
        if (!r.ok) continue;
        const d = await r.json();
        if (d && Array.isArray(d.users)) {
          this.data = d;
          this.loadedAt = Date.now();
          try { localStorage.setItem('omeparty.accCache', JSON.stringify(d)); } catch { /* egal */ }
          return d;
        }
      } catch { /* nächste Quelle */ }
    }
    try {
      const d = JSON.parse(localStorage.getItem('omeparty.accCache') || 'null');
      if (d && Array.isArray(d.users)) { this.data = d; return d; }
    } catch { /* egal */ }
    throw new Error('Kontenliste nicht erreichbar – Internet prüfen');
  },

  find(name) { return this.data.users.find(u => u.name === normName(name)) || null; },

  async derive(pw, salt, iter) {
    const enc = new TextEncoder();
    const k = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: iter }, k, 256);
    return bufHex(bits);
  },

  /** Schlüssel gegen die Liste prüfen → Konto oder null (lädt bei Unbekannt einmal neu) */
  async verify(name, key) {
    if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)) return null;
    let u = this.find(name);
    if (!u || sha256Hex(key) !== u.verifier) { await this.load(true).catch(() => {}); u = this.find(name); }
    return u && sha256Hex(key) === u.verifier ? u : null;
  },

  async login(name, pw) {
    await this.load(true);
    const u = this.find(name);
    if (!u) throw new Error('Benutzername oder Passwort falsch');
    const key = await this.derive(pw, u.salt, u.iter || ACC_ITER);
    if (sha256Hex(key) !== u.verifier) throw new Error('Benutzername oder Passwort falsch');
    return { name: u.name, key, admin: !!u.admin };
  },

  async loginKey(name, key) {
    try { await this.load(true); } catch { /* Cache reicht */ }
    const u = await this.verify(name, key);
    return u ? { name: u.name, key, admin: !!u.admin } : null;
  },

  saved() { try { return JSON.parse(localStorage.getItem('omeparty.acct') || '{}') || {}; } catch { return {}; } },

  setMe(me, { remember, auto } = {}) {
    this.me = me;
    try {
      sessionStorage.setItem('omeparty.session', JSON.stringify({ name: me.name, key: me.key }));
      localStorage.setItem('omeparty.acct', JSON.stringify(remember
        ? { name: me.name, key: me.key, remember: true, auto: !!auto }
        : { name: me.name, remember: false, auto: false }));
    } catch { /* egal */ }
  },

  logout() {
    const s = this.saved();
    try {
      sessionStorage.removeItem('omeparty.session');
      sessionStorage.removeItem('omeparty.adminH');
      localStorage.setItem('omeparty.acct', JSON.stringify({ name: s.name || '', remember: !!s.remember, auto: false }));
    } catch { /* egal */ }
    location.href = location.pathname;
  },

  /* ---------- Verwaltung (Admin) über die GitHub-API ---------- */
  async token() {
    let t = '';
    try { t = localStorage.getItem('omeparty.ghToken') || ''; } catch { /* egal */ }
    if (!t && DESKTOP && DESKTOP.ghToken) t = await DESKTOP.ghToken();
    return t;
  },

  /** Aktuelle Datei von GitHub holen, fn(users) ändern lassen, zurückschreiben */
  async mutate(fn, message) {
    const tok = await this.token();
    if (!tok) throw new Error('Kein GitHub-Zugang (unten „GitHub-Zugang“ einen Token eintragen)');
    const api = `https://api.github.com/repos/${ACC_REPO}/contents/accounts.json`;
    const hdr = { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json' };
    const g = await fetch(api + '?ref=main&t=' + Date.now(), { headers: hdr, cache: 'no-store' });
    let sha, users = [];
    if (g.ok) {
      const j = await g.json();
      sha = j.sha;
      const txt = decodeURIComponent(escape(atob(String(j.content || '').replace(/\s/g, ''))));
      users = (JSON.parse(txt).users || []);
    } else if (g.status !== 404) {
      throw new Error(`GitHub ${g.status}` + (g.status === 401 ? ' – Token ungültig' : ''));
    }
    users = fn(users.slice()) || users;
    if (!users.some(u => u.admin)) throw new Error('Es muss mindestens ein Admin-Konto geben');
    const body = JSON.stringify({ v: 1, users }, null, 2) + '\n';
    const p = await fetch(api, {
      method: 'PUT',
      headers: { ...hdr, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, content: btoa(unescape(encodeURIComponent(body))), sha, branch: 'main' }),
    });
    if (!p.ok) {
      let t = '';
      try { t = (await p.json()).message || ''; } catch { /* egal */ }
      throw new Error(`GitHub ${p.status}${t ? ': ' + t : ''}`);
    }
    this.data = { v: 1, users };
    this.loadedAt = Date.now();
    try { localStorage.setItem('omeparty.accCache', JSON.stringify(this.data)); } catch { /* egal */ }
  },

  async makeUser(name, pw, admin) {
    const salt = bufHex(crypto.getRandomValues(new Uint8Array(16)));
    const key = await this.derive(pw, salt, ACC_ITER);
    return { name, salt, iter: ACC_ITER, verifier: sha256Hex(key), admin: !!admin };
  },
};

/* Konto-Anträge: landen (ohne Passwort, nur Salz + Prüfwert) bei ntfy.sh;
 * der Admin nimmt sie an → Konto kommt in accounts.json. Anträge halten dort ca. 12 h. */
const REQ_URL = 'https://ntfy.sh/omeparty-antrag-NzfP3RXJCJju';
const Requests = {
  list: [],
  timer: null,

  async send(name, pw) {
    const u = await Accounts.makeUser(name, pw, false);
    const r = await fetch(REQ_URL, { method: 'POST', body: JSON.stringify({ t: 'req', at: Date.now(), ...u }) });
    if (!r.ok) throw new Error(`Antrag konnte nicht gesendet werden (${r.status})`);
  },

  handled() { try { return JSON.parse(localStorage.getItem('omeparty.reqDone') || '{}') || {}; } catch { return {}; } },
  markDone(id) {
    const d = this.handled();
    d[id] = Date.now();
    for (const k of Object.keys(d)) if (Date.now() - d[k] > 3 * 86400000) delete d[k];
    try { localStorage.setItem('omeparty.reqDone', JSON.stringify(d)); } catch { /* egal */ }
  },

  async fetch() {
    const r = await fetch(REQ_URL + '/json?poll=1&since=all', { cache: 'no-store' });
    if (!r.ok) throw new Error('Anträge nicht abrufbar (' + r.status + ')');
    const done = this.handled();
    const byName = new Map();
    for (const line of (await r.text()).split('\n')) {
      let m, d;
      try { m = JSON.parse(line); d = JSON.parse(m.message); } catch { continue; }
      if (m.event !== 'message' || !d || d.t !== 'req') continue;
      const name = normName(d.name);
      if (!/^[a-z0-9_.\-]{2,20}$/.test(name) || !/^[0-9a-f]{32}$/.test(d.salt) || !/^[0-9a-f]{64}$/.test(d.verifier)) continue;
      if (done[m.id] || Accounts.find(name)) continue;
      byName.set(name, { id: m.id, name, salt: d.salt, iter: Number(d.iter) || ACC_ITER, verifier: d.verifier, at: m.time * 1000 });
    }
    this.list = Array.from(byName.values()).sort((a, b) => a.at - b.at);
    this.badge();
    return this.list;
  },

  badge() {
    const b = $('#accReqBadge');
    b.textContent = this.list.length;
    showEl(b, this.list.length > 0);
  },

  watch() {
    const tick = () => Accounts.load().then(() => this.fetch()).then(l => {
      if (l.length && !this._told) { this._told = true; toast(`📝 ${l.length} neue${l.length > 1 ? '' : 'r'} Konto-Antrag – oben auf „👥 Konten“`, 'info', 6000); }
    }).catch(e => Log.warn(e.message));
    tick();
    clearInterval(this.timer);
    this.timer = setInterval(tick, 60000);
  },
};

/* Anmeldebildschirm */
/* =====================================================================
 * Anleitung „How to use Kamera“ – für alle lesbar, Admins schreiben sie in der App.
 * Gespeichert als guide.json im Repo (wie die Kontenliste).
 * =================================================================== */
const Guide = {
  data: null,
  onGo: null,

  async load() {
    const t = Date.now();
    const tries = [
      [`https://api.github.com/repos/${ACC_REPO}/contents/guide.json?ref=main&t=${t}`, { Accept: 'application/vnd.github.raw' }],
      [ACC_URL.replace('accounts.json', 'guide.json') + '?t=' + t, {}],
      ['guide.json?t=' + t, {}],
    ];
    for (const [url, headers] of tries) {
      try {
        const r = await fetch(url, { cache: 'no-store', headers });
        if (!r.ok) continue;
        const d = await r.json();
        if (d && typeof d.text === 'string') {
          this.data = d;
          try { localStorage.setItem('omeparty.guideCache', JSON.stringify(d)); } catch { /* egal */ }
          return d;
        }
      } catch { /* nächste Quelle */ }
    }
    try { this.data = JSON.parse(localStorage.getItem('omeparty.guideCache') || 'null'); } catch { /* egal */ }
    return this.data || { title: 'How to use Kamera', text: '' };
  },

  skip() { try { return localStorage.getItem('omeparty.guideSkip') === '1'; } catch { return false; } },

  /** einfache Formatierung: „# “ Überschrift, „- “ Aufzählung, sonst Absatz */
  render(d) {
    const box = $('#guideView');
    box.textContent = '';
    $('#guideTitle').textContent = '📖 ' + (d.title || 'How to use Kamera');
    let ul = null;
    for (const raw of String(d.text || '').split('\n')) {
      const line = raw.trimEnd();
      if (/^\s*[-*•]\s+/.test(line)) {
        if (!ul) { ul = h('ul'); box.appendChild(ul); }
        ul.appendChild(h('li', { text: line.replace(/^\s*[-*•]\s+/, '') }));
        continue;
      }
      ul = null;
      if (!line.trim()) continue;
      if (/^#+\s+/.test(line)) box.appendChild(h('h4', { text: line.replace(/^#+\s+/, '') }));
      else box.appendChild(h('p', { text: line }));
    }
    if (!box.childNodes.length) box.appendChild(h('p', { class: 'muted', text: 'Noch keine Anleitung geschrieben.' }));
    let meta = '';
    if (d.by) meta = 'von ' + d.by;
    if (d.at) meta += (meta ? ' · ' : '') + new Date(d.at).toLocaleDateString('de-DE');
    $('#guideMeta').textContent = meta;
  },

  async open(opts = {}) {
    const dlg = $('#dlgGuide');
    this.onGo = opts.onGo || null;
    dlg.classList.toggle('host-mode', !!this.onGo);
    this.setEditing(false);
    $('#chkGuideSkip').checked = this.skip();
    if (this.data) this.render(this.data);
    else $('#guideView').textContent = 'Lädt …';
    if (!dlg.open) dlg.showModal();
    this.render(await this.load());
  },

  setEditing(on) {
    $('#dlgGuide').classList.toggle('editing', on);
    showEl($('#guideView'), !on);
    showEl($('#guideEdit'), on);
    showEl($('#btnGuideEdit'), !on);
    if (on) {
      const d = this.data || {};
      $('#guideTitleInp').value = d.title || 'How to use Kamera';
      $('#guideText').value = d.text || '';
      $('#guideStatus').textContent = '';
      $('#guideText').focus();
    }
  },

  async save() {
    const st = $('#guideStatus');
    const btn = $('#btnGuideSave');
    const d = {
      v: 1,
      title: $('#guideTitleInp').value.trim().slice(0, 60) || 'How to use Kamera',
      text: $('#guideText').value.replace(/\r/g, '').slice(0, 20000),
      by: myName(),
      at: new Date().toISOString(),
    };
    btn.disabled = true;
    st.textContent = 'Speichert …';
    try {
      const tok = await Accounts.token();
      if (!tok) throw new Error('Kein GitHub-Zugang (unter 👥 Konten → GitHub-Zugang eintragen)');
      const api = `https://api.github.com/repos/${ACC_REPO}/contents/guide.json`;
      const hdr = { Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json' };
      const g = await fetch(api + '?ref=main&t=' + Date.now(), { headers: hdr, cache: 'no-store' });
      let sha;
      if (g.ok) sha = (await g.json()).sha;
      else if (g.status !== 404) throw new Error(`GitHub ${g.status}` + (g.status === 401 ? ' – Token ungültig' : ''));
      const body = JSON.stringify(d, null, 2) + '\n';
      const p = await fetch(api, {
        method: 'PUT',
        headers: { ...hdr, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Anleitung aktualisiert', content: btoa(unescape(encodeURIComponent(body))), sha, branch: 'main' }),
      });
      if (!p.ok) {
        let m = '';
        try { m = (await p.json()).message || ''; } catch { /* egal */ }
        throw new Error(`GitHub ${p.status}${m ? ': ' + m : ''}`);
      }
      this.data = d;
      try { localStorage.setItem('omeparty.guideCache', JSON.stringify(d)); } catch { /* egal */ }
      this.render(d);
      this.setEditing(false);
      toast('Anleitung gespeichert – alle sehen sie jetzt', 'ok');
    } catch (e) {
      st.textContent = '✗ ' + e.message;
    } finally {
      btn.disabled = false;
    }
  },

  bind() {
    $('#btnGuide').addEventListener('click', () => this.open());
    $('#btnGuideEdit').addEventListener('click', () => this.setEditing(true));
    $('#btnGuideCancel').addEventListener('click', () => this.setEditing(false));
    $('#btnGuideSave').addEventListener('click', () => this.save());
    $('#chkGuideSkip').addEventListener('change', e => {
      try { localStorage.setItem('omeparty.guideSkip', e.target.checked ? '1' : '0'); } catch { /* egal */ }
    });
    $('#btnGuideGo').addEventListener('click', () => {
      const go = this.onGo;
      this.onGo = null;
      $('#dlgGuide').close();
      if (go) go();
    });
    $('#dlgGuide').addEventListener('close', () => { this.onGo = null; });
  },
};

const AccUI = {
  async init() {
    const s = Accounts.saved();
    $('#inpAccName').value = s.name || '';
    $('#chkAccRemember').checked = !!s.remember;
    $('#chkAccAuto').checked = !!s.auto;
    $('#chkAccAuto').addEventListener('change', e => { if (e.target.checked) $('#chkAccRemember').checked = true; });
    $('#chkAccRemember').addEventListener('change', e => { if (!e.target.checked) $('#chkAccAuto').checked = false; });
    $('#loginAccForm').addEventListener('submit', e => { e.preventDefault(); this.submit(); });
    $('#btnLogout').addEventListener('click', () => Accounts.logout());
    const swap = reg => { showEl($('#loginAccForm'), !reg); showEl($('#regForm'), reg); (reg ? $('#regName') : $('#inpAccName')).focus(); };
    $('#btnShowReg').addEventListener('click', () => swap(true));
    $('#btnShowLogin').addEventListener('click', () => swap(false));
    $('#regForm').addEventListener('submit', e => { e.preventDefault(); this.register(); });

    let sess = null;
    try { sess = JSON.parse(sessionStorage.getItem('omeparty.session') || 'null'); } catch { /* egal */ }
    const quick = (sess && sess.key && sess) || (s.auto && s.key ? s : null);
    if (quick) {
      this.msg('Melde an …');
      const me = await Accounts.loginKey(quick.name, quick.key);
      if (me) { Accounts.setMe(me, { remember: !!s.key, auto: !!s.auto }); this.done(); return; }
      this.msg('Gespeicherte Anmeldung ist nicht mehr gültig – bitte neu anmelden.');
    } else {
      this.msg('');
    }
    showEl($('#screenLogin'), true);
    ($('#inpAccName').value ? $('#inpAccPw') : $('#inpAccName')).focus();
  },

  msg(t) { $('#accMsg').textContent = t; },

  async register() {
    const out = $('#regMsg');
    const name = normName($('#regName').value), pw = $('#regPw').value;
    if (!/^[a-z0-9_.\-]{2,20}$/.test(name)) { out.textContent = '❌ Name: 2–20 Zeichen, nur a–z, 0–9, _ . -'; return; }
    if (pw.length < 6) { out.textContent = '❌ Passwort: mindestens 6 Zeichen'; return; }
    if (pw !== $('#regPw2').value) { out.textContent = '❌ Passwörter stimmen nicht überein'; return; }
    const btn = $('#btnReg');
    btn.disabled = true;
    out.textContent = 'Sende …';
    try {
      await Accounts.load(true).catch(() => {});
      if (Accounts.find(name)) throw new Error(`„${name}“ gibt es schon – anderen Namen wählen`);
      await Requests.send(name, pw);
      $('#regPw').value = $('#regPw2').value = '';
      out.textContent = `✓ Antrag für „${name}“ gesendet. Sobald der Admin ihn annimmt, kannst du dich anmelden (Antrag gilt ca. 12 Stunden).`;
      $('#inpAccName').value = name;
    } catch (e) {
      out.textContent = '❌ ' + e.message;
    } finally {
      btn.disabled = false;
    }
  },

  async submit() {
    const name = $('#inpAccName').value, pw = $('#inpAccPw').value;
    if (!name.trim() || !pw) { this.msg('Benutzername und Passwort eingeben'); return; }
    const btn = $('#btnAccLogin');
    btn.disabled = true;
    this.msg('Prüfe …');
    try {
      const me = await Accounts.login(name, pw);
      Accounts.setMe(me, { remember: $('#chkAccRemember').checked, auto: $('#chkAccAuto').checked });
      $('#inpAccPw').value = '';
      this.done();
    } catch (e) {
      this.msg('❌ ' + e.message);
      Log.warn('Anmeldung fehlgeschlagen: ' + e.message);
    } finally {
      btn.disabled = false;
    }
  },

  done() {
    const me = Accounts.me;
    Log.ok(`Angemeldet als ${me.name}${me.admin ? ' (Admin)' : ''}`);
    document.body.classList.add('logged-in');
    $('#accName').textContent = me.name;
    $('#roleAccName').textContent = me.name;
    document.body.classList.toggle('acc-admin', !!me.admin);
    if (me.admin) Requests.watch();
    showEl($('#screenLogin'), false);
    App.afterLogin();
  },
};

/* Admin-Menü → Konten */
const AccAdmin = {
  status(t, kind) { const el = $('#accStatus'); el.textContent = t; el.dataset.kind = kind || ''; },

  async render() {
    const ul = $('#accList');
    try { await Accounts.load(true); } catch (e) { this.status(e.message, 'err'); }
    ul.replaceChildren(...Accounts.data.users.map(u => h('li', {},
      h('span', { class: 'm-icon', text: u.admin ? '👑' : '👤' }),
      h('span', { class: 'm-name' }, h('b', { text: u.name }), h('span', { class: 'muted small', text: u.admin ? ' · Admin' : '' })),
      h('button', { class: 'btn small', text: u.admin ? '👤' : '👑', title: u.admin ? 'Admin-Rechte entziehen' : 'Zum Admin machen', onclick: () => this.setAdmin(u.name, !u.admin) }),
      h('button', { class: 'btn small', text: '🔑', title: 'Passwort neu setzen', onclick: () => this.reset(u.name) }),
      h('button', { class: 'btn small danger', text: '🗑', title: 'Konto löschen', onclick: () => this.remove(u.name) }))));
    if (!Accounts.data.users.length) ul.append(h('li', { class: 'muted small', text: 'Noch keine Konten.' }));
    const tok = await Accounts.token().catch(() => '');
    $('#ghTokenState').textContent = tok ? '✓ verbunden' : '✗ fehlt – unten eintragen';
    if (!tok) $('#dlgAcc details').open = true;
    this.renderReqs();
  },

  async renderReqs() {
    const ul = $('#reqList');
    let list = [];
    try { list = await Requests.fetch(); $('#reqInfo').textContent = ''; }
    catch (e) { $('#reqInfo').textContent = e.message; }
    ul.replaceChildren(...list.map(r => h('li', {},
      h('span', { class: 'm-icon', text: '📝' }),
      h('span', { class: 'm-name' }, h('b', { text: r.name }), h('span', { class: 'muted small', text: ' · ' + new Date(r.at).toLocaleString('de-DE') })),
      h('button', { class: 'btn small primary', text: '✓ Annehmen', onclick: () => this.accept(r) }),
      h('button', { class: 'btn small danger', text: '✕', title: 'Ablehnen', onclick: () => this.decline(r) }))));
    if (!list.length) ul.append(h('li', { class: 'muted small', text: 'Keine offenen Anträge.' }));
  },

  async accept(r) {
    await this.run(list => {
      if (list.some(x => x.name === r.name)) throw new Error(`„${r.name}“ gibt es schon`);
      return [...list, { name: r.name, salt: r.salt, iter: r.iter, verifier: r.verifier, admin: false }];
    }, `Antrag ${r.name} angenommen`, `„${r.name}“ freigeschaltet`);
    if (Accounts.find(r.name)) Requests.markDone(r.id);
    this.renderReqs();
  },

  decline(r) {
    if (!confirm(`Antrag von „${r.name}“ ablehnen?`)) return;
    Requests.markDone(r.id);
    this.status(`Antrag von „${r.name}“ abgelehnt`, 'ok');
    this.renderReqs();
  },

  open() {
    this.status('');
    $('#dlgAcc').showModal();
    this.render();
  },

  async run(fn, msg, okText) {
    this.status('Speichere auf GitHub …');
    try {
      await Accounts.mutate(fn, msg);
      this.status('✓ ' + okText + ' – in ca. 1 Minute überall aktiv', 'ok');
      Log.ok('Konten: ' + okText);
    } catch (e) {
      this.status('✗ ' + e.message, 'err');
      Log.error('Konten: ' + e.message);
    }
    this.render();
  },

  async add() {
    const name = normName($('#accNewName').value), pw = $('#accNewPw').value, admin = $('#accNewAdmin').checked;
    if (!/^[a-z0-9_.\-]{2,20}$/.test(name)) { this.status('Name: 2–20 Zeichen, nur a–z, 0–9, _ . -', 'err'); return; }
    if (pw.length < 6) { this.status('Passwort: mindestens 6 Zeichen', 'err'); return; }
    this.status('Erzeuge Prüfwert …');
    const u = await Accounts.makeUser(name, pw, admin);
    $('#accNewPw').value = '';
    await this.run(list => {
      if (list.some(x => x.name === name)) throw new Error(`„${name}“ gibt es schon`);
      return [...list, u];
    }, `Konto ${name} anlegen`, `Konto „${name}“ angelegt`);
    $('#accNewName').value = '';
    $('#accNewAdmin').checked = false;
  },

  async reset(name) {
    const pw = prompt(`Neues Passwort für „${name}“ (mind. 6 Zeichen):`);
    if (pw == null) return;
    if (pw.length < 6) { this.status('Passwort: mindestens 6 Zeichen', 'err'); return; }
    const nu = await Accounts.makeUser(name, pw, false);
    await this.run(list => list.map(x => (x.name === name ? { ...nu, admin: !!x.admin } : x)), `Passwort ${name}`, `Passwort von „${name}“ geändert`);
  },

  async setAdmin(name, on) {
    await this.run(list => list.map(x => (x.name === name ? { ...x, admin: on } : x)), `Admin ${name}`, `„${name}“ ist ${on ? 'jetzt Admin' : 'kein Admin mehr'}`);
  },

  async remove(name) {
    if (Accounts.me && name === Accounts.me.name) { this.status('Du kannst dein eigenes Konto nicht löschen', 'err'); return; }
    if (!confirm(`Konto „${name}“ wirklich löschen?`)) return;
    await this.run(list => list.filter(x => x.name !== name), `Konto ${name} löschen`, `Konto „${name}“ gelöscht`);
  },

  bind() {
    $('#btnAccAdd').addEventListener('click', () => this.add());
    $('#btnAccounts').addEventListener('click', () => this.open());
    $('#ghTokenInp').addEventListener('change', e => {
      const v = e.target.value.trim();
      try { if (v) localStorage.setItem('omeparty.ghToken', v); else localStorage.removeItem('omeparty.ghToken'); } catch { /* egal */ }
      e.target.value = '';
      this.render();
    });
  },
};

/* ---------------------------------------------------------------------
 * Admin (Passwort-Login – lokal beim Host oder per Challenge beim Viewer)
 * ------------------------------------------------------------------- */
const ADMIN_ONLY = new Set(['clearChat', 'clearOmeChat', 'deleteMedia', 'resetStats', 'addSim', 'simAction', 'testWebhook']);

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
    Media.render();
    if (App.role === 'host') Host.update();
    else { UI.refreshCtl(); UI.renderShot(); OmeChat.renderInput(); }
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
    OmeChat.render();
    UI.syncVoteControls();

    let h0 = null;
    try { h0 = sessionStorage.getItem('omeparty.adminH'); } catch { /* egal */ }
    if ((h0 && h0 === CONFIG.adminHash) || (Accounts.me && Accounts.me.admin)) Admin.setUnlocked(true);

    let code = null;
    try { code = sessionStorage.getItem('omeparty.hostCode'); } catch { /* egal */ }
    this.connectPeer(code || this.makeCode());

    bgTimer.every(() => this.heartbeat(), CONFIG.heartbeatMs);
    setInterval(() => this.watchFx(), 250);
    this.update();
  },

  makeCode() { return 'OME-' + String(Math.floor(1000 + Math.random() * 9000)); },

  localActor() {
    return { id: 'host', name: myName(), isHost: true, isAdmin: Admin.unlocked, reply: (m, k) => toast(m, k) };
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
        conn, name, lastSeen: Date.now(), joinedAt: Date.now(), sim: false, isAdmin: false, authed: false,
        nonce: uid(12) + uid(12), lastChat: 0, authFails: 0, authLockUntil: 0, greeted: !!(existing && existing.greeted),
      };
      this.conns.set(conn.peer, v);
      Log.net(`Datenkanal offen: ${name} [${conn.peer}] – warte auf Anmeldung`);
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
    OmeView.hang(v);
    Log.warn(`Zuschauer weg: ${v.name} – ${reason}`);
    if (v.conn) { try { v.conn.close(); } catch { /* egal */ } }
    if (!v.authed) return;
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
    if (!v.authed && !v.sim) {
      if (msg.type === 'hello') this.auth(from, v, msg);
      else if (msg.type === 'ping') this.sendTo(v, { type: 'pong', t: msg.t });
      return;
    }

    switch (msg.type) {
      case 'hello':
        break;
      case 'shotReq': {
        const kind = msg.kind === 'clip' ? 'clip' : 'shot';
        if (!Settings.s.viewerShots && !v.isAdmin) { this.sendTo(v, { type: 'toast', msg: 'Der Host hat Aufnahmen für Zuschauer gerade aus', kind: 'warn' }); return; }
        const key = 'last_' + kind, cd = kind === 'clip' ? 5000 : 800;
        if (Date.now() - (v[key] || 0) < cd) { this.sendTo(v, { type: 'toast', msg: 'Kurz warten 🙂', kind: 'warn' }); return; }
        v[key] = Date.now();
        this.capture(kind, this.remoteActor(from, v));
        break;
      }
      case 'omeChat': {
        if (!Settings.s.viewerOmeChat && !v.isAdmin) { this.sendTo(v, { type: 'toast', msg: 'Der Host hat den Ome-Chat für Zuschauer gesperrt', kind: 'warn' }); return; }
        const wait = 2000 - (Date.now() - (v.lastOme || 0));
        if (wait > 0) { this.sendTo(v, { type: 'toast', msg: `Langsam 🙂 noch ${Math.ceil(wait / 1000)} s`, kind: 'warn' }); return; }
        if (OmeChat.submit(msg.text, this.remoteActor(from, v))) v.lastOme = Date.now();
        break;
      }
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

  /** Anmeldung eines Zuschauers: Konto + Schlüssel gegen accounts.json prüfen */
  async auth(from, v, msg) {
    if (v.authBusy) return;
    v.authBusy = true;
    const u = await Accounts.verify(msg.acct, msg.key);
    v.authBusy = false;
    if (this.conns.get(from) !== v) return;
    if (!u) {
      Log.warn(`Anmeldung abgelehnt: „${String(msg.acct || msg.name || '?').slice(0, 20)}“ [${from}]`);
      this.sendTo(v, { type: 'denied', msg: msg.key ? 'Konto ungültig – bitte neu anmelden' : 'Bitte OmeParty aktualisieren und anmelden' });
      setTimeout(() => this.dropViewer(from, 'nicht angemeldet'), 800);
      return;
    }
    for (const [id, o] of this.conns) {                 // gleiches Konto doppelt? → alte Verbindung weg
      if (id !== from && o.authed && o.name === u.name && !o.sim) this.dropViewer(id, 'neu angemeldet');
    }
    v.authed = true;
    v.name = u.name;
    v.isAdmin = !!u.admin;
    Log.ok(`Zuschauer angemeldet: ${v.name}${v.isAdmin ? ' 👑' : ''} (v${msg.v || '?'})`);
    this.sendTo(v, {
      type: 'welcome', nonce: v.nonce, v: CONFIG.version,
      chat: ChatHost.history.slice(-CONFIG.chatHistory), omeChat: OmeChat.items.slice(-50),
    });
    if (v.isAdmin) this.sendTo(v, { type: 'adminOk' });
    OmeView.call(from, v);
    if (!v.greeted) { v.greeted = true; ChatHost.system(`👋 ${v.name} ist beigetreten`); }
    this.update();
    this.checkSkip('Teilnehmer-Änderung');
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
        if (id === 'oppmirror' && Engine.toggles.has(id)) {
          if (!Shot.live()) actor.reply('🪞 Spiegel braucht das live verbundene Ome-Fenster', 'warn');
          else if (!Settings.s.oppRect && actor.isHost) OppPicker.open();
        }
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
      case 'clip':
        this.capture(action === 'clip' ? 'clip' : 'shot', actor);
        return true;
      case 'findWindow':
        if (!DESKTOP) return deny('Fenster-Test geht nur, wenn der Host die Desktop-App benutzt');
        Desktop.test()
          .then(r => {
            if (!r.win) { actor.reply('Ome-Fenster nicht gefunden – Host muss es neu wählen', 'warn'); return; }
            actor.reply(`„${r.title}“: Skip-Knopf ${r.skip ? '✓' : '✗ nicht gefunden'} · Chatfeld ${r.chat ? '✓' : '✗ nicht gefunden'}`, r.skip && r.chat ? 'ok' : 'warn');
            Log.info('Fenster-Test', r);
          })
          .catch(e => actor.reply('Fenster-Test fehlgeschlagen: ' + e.message, 'err'));
        return true;
      case 'clearOmeChat':
        OmeChat.clear(actor.name);
        break;
      case 'deleteMedia': {
        const id = String(p.id || '');
        Media.removeLocal(id);
        this.broadcast({ type: 'mediaDel', id });
        actor.reply('🗑 Aufnahme gelöscht', 'ok');
        return true;
      }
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

  /** Screenshot/Clip machen; bei Zuschauern/Remote-Admins das Ergebnis zurückschicken */
  capture(kind, actor) {
    const v = actor.isHost ? null : this.conns.get(actor.id);
    const p = kind === 'clip' ? Clip.take(actor.name) : Shot.take(actor.name);
    p.then(item => {
      if (v) Media.sendTo(v, item).catch(e => Log.warn('Aufnahme senden: ' + e.message));
      this.update();
    }).catch(e => {
      actor.reply((kind === 'clip' ? 'Clip' : 'Screenshot') + ' fehlgeschlagen: ' + e.message, 'err');
      Log.error((kind === 'clip' ? 'Clip: ' : 'Screenshot: ') + e.message);
    });
  },

  authed() { return Array.from(this.conns.values()).filter(v => v.authed); },

  participants() { return 1 + this.authed().length; },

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
    const voters = Array.from(this.votes).map(id => (id === 'host' ? myName() : (this.conns.get(id) || {}).name || id));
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

  broadcast(msg) { for (const v of this.conns.values()) if (v.authed) this.sendTo(v, msg); },

  peopleList() {
    return [
      { id: 'host', name: myName(), voted: this.votes.has('host'), admin: Admin.unlocked, sim: false },
      ...Array.from(this.conns).filter(([, v]) => v.authed).map(([id, v]) => ({ id, name: v.name, voted: this.votes.has(id), admin: !!v.isAdmin, sim: v.sim })),
    ];
  },

  adminModel() {
    return {
      effects: FxLib.all(),
      toggles: Array.from(Engine.toggles),
      active: Array.from(Engine.active.keys()),
      customPlaying: Engine.customPlaying,
      settings: { ...Settings.s },
      shot: { ready: Shot.ready(), clip: Clip.ready(), label: Shot.sourceLabel(), info: Shot.lastInfo, hasWebhook: !!Settings.s.webhookUrl },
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
      shots: { allowed: !!Settings.s.viewerShots, ready: Shot.ready(), clip: Clip.ready(), label: Shot.sourceLabel() },
      omeChat: { open: !!Settings.s.viewerOmeChat, desktop: !!DESKTOP },
    };
    for (const [id, v] of this.conns) if (v.authed) this.sendTo(v, { ...base, youVoted: this.votes.has(id) });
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
    const nv = this.authed().length;
    setPill('pillConn', `Zuschauer: ${nv}`, nv ? 'ok' : '');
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
      else if (!v.sim && !v.authed && !v.authBusy && now - v.joinedAt > 20000) this.dropViewer(id, 'keine Anmeldung');
    }
    this.sendState();
  },

  addSim() {
    const id = 'sim-' + uid(4);
    const name = `SimBot ${++this.simCount}`;
    this.conns.set(id, { conn: null, name, lastSeen: Date.now(), sim: true, isAdmin: false, authed: true, lastChat: 0, greeted: true });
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

  start(rawCode) {
    const code = normalizeCode(rawCode);
    if (!/^OME-\d{4}$/.test(code)) {
      toast('Ungültiger Raum-Code – Format: OME-1234', 'err');
      return;
    }
    const name = Accounts.me.name;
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
      peer.on('call', call => {
        if (call.peer !== CONFIG.peerPrefix + this.code) { try { call.close(); } catch { /* egal */ } return; }
        call.answer();
        call.on('stream', s => { Log.ok('📺 Ome-Bild vom Host empfangen'); OmeViewer.show(s); });
        call.on('close', () => OmeViewer.show(null));
        call.on('error', e => Log.warn('Ome-Bild: ' + ((e && e.message) || e)));
      });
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
      this.send({ type: 'hello', name: this.name, acct: Accounts.me.name, key: Accounts.me.key, v: CONFIG.version });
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
    if (this.retryTimer || this.denied) return;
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
        OmeChat.setAll(msg.omeChat || []);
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
        if (msg.omeChat) { OmeChat.info = msg.omeChat; OmeChat.renderInput(); }
        UI.renderShot();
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
        if (this.pendingAdminHash) { try { sessionStorage.setItem('omeparty.adminH', this.pendingAdminHash); } catch { /* egal */ } }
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
      case 'mediaStart':
      case 'mediaChunk':
      case 'mediaEnd':
        Media.receive(msg);
        break;
      case 'omeChat':
      case 'omeChatUpd':
        if (msg.it) OmeChat.upsert(msg.it);
        break;
      case 'mediaDel':
        Media.removeLocal(String(msg.id || ''));
        break;
      case 'omeChatAll':
        OmeChat.setAll(msg.items);
        break;
      case 'denied':
        this.denied = true;
        Log.error('Host lehnt ab: ' + msg.msg);
        this.setConn('error', '⛔ ' + (msg.msg || 'abgelehnt'));
        toast('⛔ ' + (msg.msg || 'Host hat abgelehnt'), 'err', 8000);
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
    $('#skipCount').textContent = `${st.votes} / ${st.needed}`;
    $('#voteFill').style.width = `${Math.min(100, (st.votes / Math.max(1, st.needed)) * 100)}%`;
    $('#skipInfo').textContent = `Stimmen zum Skip · ${st.total} im Raum · ${st.modeLabel}`;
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

  /** Aufnahme-Karte + Ome-Chat-Schalter (Host, Admin und Zuschauer) */
  renderShot() {
    const host = App.role === 'host';
    const vs = Viewer.state && Viewer.state.shots;
    const s = host
      ? { allowed: true, ready: Shot.ready(), clip: Clip.ready(), label: Shot.sourceLabel() }
      : vs ? { ...vs, allowed: vs.allowed || Admin.unlocked } : null;
    showEl($('#shotCard'), host || !!(s && s.allowed));
    const status = $('#shotStatus');
    if (!s) { $('#btnShot').disabled = $('#btnClip').disabled = true; status.textContent = '–'; return; }
    $('#shotSource').textContent = s.ready ? `✓ ${s.label || 'Ome'}` : 'kein Ome-Fenster';
    $('#btnShot').disabled = !s.ready;
    $('#btnClip').disabled = !s.clip;
    let hint;
    if (!s.ready) hint = host ? 'Erst „🎯 Ome-Fenster wählen“.' : 'Der Host hat noch kein Ome-Fenster gewählt.';
    else if (host) hint = Shot.lastInfo || (s.clip ? 'Bereit · Clip = letzte 15–30 s' : 'Bereit · Clip-Puffer aus');
    else hint = Media.lastInfo || 'Aufnahmen kommen hier unten an' + (DESKTOP ? ' (+ Bilder/Videos\\OmeParty)' : '');
    status.textContent = hint;

    const m = Ctl.model();
    if (m && m.settings) {
      $('#chkViewerShots').checked = !!m.settings.viewerShots;
      $('#chkClipBuffer').checked = !!m.settings.clipBuffer;
      $('#chkOmeChatOpen').checked = !!m.settings.viewerOmeChat;
      $('#chkOmeView').checked = !!m.settings.viewerOmeView;
      if ($('#chkCamMirror')) $('#chkCamMirror').checked = !!m.settings.camMirror;
    }
  },

  shoot(kind) {
    if (App.role === 'host') return Ctl.run(kind === 'clip' ? 'clip' : 'screenshot');
    return Viewer.send({ type: 'shotReq', kind });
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
      if (App.role === 'host') Host.setVote('host', !Host.votes.has('host'), myName());
      else Viewer.send({ type: 'vote' });
    });

    $('#chatForm').addEventListener('submit', e => {
      e.preventDefault();
      const inp = $('#chatInput');
      const text = inp.value.trim();
      if (!text) return;
      if (App.role === 'host') {
        ChatHost.post('host', myName(), text.slice(0, Settings.s.chatMaxLen));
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
    $('#btnShot').addEventListener('click', () => this.shoot('shot'));
    $('#btnClip').addEventListener('click', () => this.shoot('clip'));
    $('#chkViewerShots').addEventListener('change', e => Ctl.run('setSettings', { patch: { viewerShots: e.target.checked } }));
    $('#chkClipBuffer').addEventListener('change', e => Ctl.run('setSettings', { patch: { clipBuffer: e.target.checked } }));
    $('#chkOmeChatOpen').addEventListener('change', e => Ctl.run('setSettings', { patch: { viewerOmeChat: e.target.checked } }));
    $('#chkOmeView').addEventListener('change', e => Ctl.run('setSettings', { patch: { viewerOmeView: e.target.checked } }));
    $('#chkCamMirror').addEventListener('change', e => Ctl.run('setSettings', { patch: { camMirror: e.target.checked } }));
    $('#omeChatForm').addEventListener('submit', e => {
      e.preventDefault();
      const inp = $('#omeChatInput');
      const text = inp.value.trim();
      if (!text) return;
      const ok = App.role === 'host' ? OmeChat.submit(text, Host.localActor()) : Viewer.send({ type: 'omeChat', text }, true);
      if (ok) inp.value = '';
    });

    // Nur Host
    $('#btnPickWindow').addEventListener('click', () => Shot.pick());
    $('#btnFindWin').addEventListener('click', () => Ctl.run('findWindow'));
    $('#btnWinRefresh').addEventListener('click', () => WinPicker.load());
    $('#btnWinCancel').addEventListener('click', () => WinPicker.done(null));
    $('#dlgWin').addEventListener('cancel', () => WinPicker.done(null));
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
        Host.setVote('host', !Host.votes.has('host'), myName());
      } else if (e.key === 'p' || e.key === 'P') {
        this.shoot('shot');
      } else if (e.key === 'c' || e.key === 'C') {
        this.shoot('clip');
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
        if (a === 'clearOmeChat' && !confirm('Ome-Chat-Verlauf für alle leeren?')) return;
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
    AccAdmin.bind();
    OppPicker.bind();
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
    Guide.bind();
    $('#btnBecomeHost').addEventListener('click', () => {
      if (Guide.skip()) this.createRoom();
      else Guide.open({ onGo: () => this.createRoom() });
    });
    $('#btnJoin').addEventListener('click', () => Viewer.start($('#inpRoomCode').value));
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

    AccUI.init();
  },

  /** nach der Anmeldung: Rollenwahl (oder direkt per URL ?role=…) */
  afterLogin() {
    const q = new URLSearchParams(location.search);
    if (q.get('role') === 'viewer' && q.get('code')) Viewer.start(q.get('code'));
    else if (q.get('role') === 'host' && DESKTOP) Host.start();
    else showEl($('#screenRole'), true);
  },

  /** Raum erstellen: erst das Ome-Fenster festlegen (automatisch oder per Auswahl) */
  async createRoom() {
    if (!DESKTOP) { toast('Hosten geht nur in der OmeParty-App – im Browser kannst du nur zuschauen', 'warn', 5000); return; }
    const btn = $('#btnBecomeHost');
    btn.disabled = true;
    try {
      Settings.load();
      if (DESKTOP) {
        let w = null;
        try {
          const r = await DESKTOP.listWindows(Settings.s.omeTitle);
          const hits = r.ok ? r.list.filter(x => x.match) : [];
          if (hits.length === 1) w = hits[0];
        } catch (e) { Log.warn('Fenstersuche: ' + e.message); }
        if (!w) w = await WinPicker.open({ required: true });
        if (!w) { toast('Ohne Ome-Fenster kein Raum – Ome im Browser öffnen und nochmal', 'warn', 5000); return; }
        Host.start();
        Target.set(w);
      } else {
        toast('Wähle jetzt das Fenster/den Tab, in dem Ome läuft', 'info', 5000);
        if (!(await Shot.pick())) { toast('Ohne Ome-Fenster kein Raum – nochmal versuchen', 'warn', 5000); return; }
        Host.start();
      }
    } finally {
      btn.disabled = false;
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
 * Virtuelle Kamera (nur Desktop-App): Live-Bild inkl. Effekte → eigener Treiber „OmeTool“
 * ------------------------------------------------------------------- */
/** RGBA (Canvas) → BGR 24 Bit, oberste Zeile zuerst (Format des OmeParty-Treibers) */
function rgbaToBgr(src, out) {
  for (let p = 0, o = 0, n = src.length; p < n; p += 4, o += 3) {
    out[o] = src[p + 2];
    out[o + 1] = src[p + 1];
    out[o + 2] = src[p];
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

  camName: 'OmeTool',
  installed: null,

  async checkInstall() {
    try {
      const st = await this.api.state();
      this.camName = st.name || 'OmeTool';
      this.installed = st.installed && st.named;
    } catch { this.installed = false; }
    showEl($('#btnVcamSetup'), !this.installed);
    return this.installed;
  },

  async setup() {
    const b = $('#btnVcamSetup');
    b.disabled = true;
    this.setStatus('Windows fragt jetzt nach Admin-Rechten (nur einmal) …');
    toast('Bitte die Windows-Abfrage mit „Ja“ bestätigen – die Kamera „OmeTool“ wird eingerichtet.', 'info', 6000);
    let r;
    try { r = await this.api.setup(); } catch (e) { r = { ok: false, error: e.message }; }
    b.disabled = false;
    if (!r.ok) {
      Log.warn('Kamera-Einrichtung: ' + r.error);
      this.setStatus(r.error, 'err');
      showEl(b, true);
      return false;
    }
    Log.ok('Kamera OmeTool eingerichtet');
    if (r.fallback) Log.warn('Windows-11-Kamerageraet ging nicht, Ersatzkamera „OmeTool“ eingerichtet: ' + r.fallback);
    toast('✔ Kamera „OmeTool“ ist eingerichtet! Browser einmal neu starten, dann bei Ome auswählen.', 'ok', 8000);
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
    this.buf = new Uint8Array(W * H * 3);
    this.on = true;
    Log.ok(`Virtuelle Kamera aktiv (${W}×${H})`);
    await this.checkInstall();
    this.refresh();
    if (!this.installed) {
      // einmalig automatisch einrichten (danach nur noch per Knopf)
      let asked = false;
      // v3 = Kamera „OmeTool“ (ab v0.7, unter Windows 11 echtes Kamerageraet) → alle werden einmal neu gefragt
      try { asked = localStorage.getItem('omeparty.vcamSetupAsked3') === '1'; localStorage.setItem('omeparty.vcamSetupAsked3', '1'); } catch { /* egal */ }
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
    rgbaToBgr(this.cx.getImageData(0, 0, W, H).data, this.buf);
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
        if (r.app.canInstall && !App.role) {             // noch in keinem Raum → gleich selbst ersetzen
          Log.info(`App-Update v${r.app.latest} wird automatisch installiert`);
          this.busy = false;
          this.installApp();
          return;
        } else if (r.app.canInstall) {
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
