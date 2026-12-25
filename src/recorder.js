// The dev kit's forced game window and video recorder (never in the CrazyGames build). For CrazyGames' preview videos:
// 1920 x 1080 and 1080 x 1620 (2:3), at most 20 s and 50 MB, no sound, no mouse cursor, no black bars.
//  - The window: the whole page, HUD and menus included, laid out and drawn as if the browser's window were that size, and
//    shown shrunk to fit the real one: body is that size and scaled, and everything that asks the browser for sizes gets
//    the forced ones (innerWidth / innerHeight, devicePixelRatio, where elements and the mouse are, and the style sheets'
//    media queries and vw / vh units, rewritten while it's on).
//  - The recorder: a strip over the picture (outside it, so never filmed). HUD on: the browser films this tab and the
//    game's part is cut out of it (only where a page may do that: the copy opened from disk, npm run recorder:zip; not
//    inside claude.ai). HUD off: the 3D picture alone, straight from its canvas, anywhere.
import { rawRaf, rawTimeout } from './realm.js';
// w, h: the page's size in CSS pixels; dpr: drawn pixels per CSS pixel (portrait's words and gauges bigger: read on a small tile)
const SIZES = { landscape: { w: 1920, h: 1080, dpr: 1 }, portrait: { w: 864, h: 1296, dpr: 1.25, wide: 1.25 } };
const STRIP = 34, MAX_S = 20, RATE = 16e6, FPS = 60;
const root = document.documentElement;
export const frame = { size: null, recording: false, get on() { return !!this.size; } };
let k = 1, ox = 0, oy = 0;
const own = (o, p) => { for (; o; o = Object.getPrototypeOf(o)) { const d = Object.getOwnPropertyDescriptor(o, p); if (d) return d; } };
const real = {}; for (const p of ['innerWidth', 'innerHeight', 'devicePixelRatio']) { const d = own(window, p); real[p] = () => d.get ? d.get.call(window) : d.value; }

// --- the style sheets, as the forced window would have them ---
const kept = [];   // [put back]
function sheetsBack() { for (const f of kept.splice(0)) f(); }
function sheets({ w, h }) {
  const px = { w: w / 100, h: h / 100, min: Math.min(w, h) / 100, max: Math.max(w, h) / 100 };
  const num = (s) => { const m = /^\s*(-?[\d.]+)(px|em|rem)?\s*$/.exec(s); return m ? +m[1] * (m[2] && m[2] !== 'px' ? 16 : 1) : NaN; };
  const ratio = (s) => { const [a, b = 1] = s.split('/').map(Number); return a / b; };
  const val = (f, s) => f === 'aspect-ratio' ? ratio(s) : num(s), have = { width: w, height: h, 'aspect-ratio': w / h };
  const cmp = { '<': (a, b) => a < b, '<=': (a, b) => a <= b, '>': (a, b) => a > b, '>=': (a, b) => a >= b, '=': (a, b) => a === b };
  const test = (q) => {
    let m;
    if ((m = /^orientation\s*:\s*(\w+)$/.exec(q))) return (m[1] === 'portrait') === (h >= w);
    if ((m = /^(min-|max-)?(width|height|aspect-ratio)\s*:\s*(.+)$/.exec(q))) { const a = have[m[2]], b = val(m[2], m[3]); return m[1] === 'min-' ? a >= b : m[1] === 'max-' ? a <= b : a === b; }
    if ((m = /^(width|height|aspect-ratio)\s*(<=|>=|<|>|=)\s*(.+)$/.exec(q))) return cmp[m[2]](have[m[1]], val(m[1], m[3]));
    if ((m = /^(.+?)\s*(<=|<)\s*(width|height|aspect-ratio)\s*(<=|<)\s*(.+)$/.exec(q))) return cmp[m[2]](val(m[3], m[1]), have[m[3]]) && cmp[m[4]](have[m[3]], val(m[3], m[5]));
    return null;   // (not about the window's size: left to the browser)
  };
  const walk = (rules) => { for (const r of rules) {
    if (r instanceof CSSMediaRule) {
      const was = r.media.mediaText, to = was.replace(/\(([^()]+)\)/g, (all, q) => { const t = test(q.trim()); return t == null ? all : t ? '(min-width: 0px)' : '(max-width: 0px)'; });
      if (to !== was) { r.media.mediaText = to; kept.push(() => { r.media.mediaText = was; }); }
    }
    if (r.style) {
      const was = r.style.cssText, to = was.replace(/(-?[\d.]+)[dsl]?v(w|h|min|max)\b/g, (_, n, u) => `${+(n * px[u]).toFixed(3)}px`);
      if (to !== was) { r.style.cssText = to; kept.push(() => { r.style.cssText = was; }); }
    }
    if (r.cssRules) walk(r.cssRules);
  } };
  for (const s of document.styleSheets) if (s.ownerNode?.id !== 'recstyle') try { walk(s.cssRules); } catch (e) { console.warn('recorder: a style sheet stays as it is', e.message); }
}

// --- the forced window ---
function fit() {
  const s = frame.size; if (!s) return;
  const W = real.innerWidth(), H = real.innerHeight() - STRIP;
  k = Math.min(W / s.w, H / s.h); ox = (W - s.w * k) / 2; oy = STRIP + (H - s.h * k) / 2;
  for (const [p, v] of [['--fw', s.w + 'px'], ['--fh', s.h + 'px'], ['--fx', ox + 'px'], ['--fy', oy + 'px'], ['--fk', k]]) root.style.setProperty(p, v);
}
export function force(name) {
  if (frame.recording) stop();
  sheetsBack(); frame.size = SIZES[name] || null; frame.name = frame.size ? name : 'auto';
  root.classList.toggle('framed', frame.on);
  if (frame.on) { fit(); sheets(frame.size); } else { k = 1; ox = oy = 0; }
  strip.hidden = !frame.on; paint();
  dispatchEvent(new Event('devframe')); dispatchEvent(new Event('resize'));
}
const inside = (el) => frame.on && el !== document.body && el !== root && document.body.contains(el);
function patch() {
  for (const [p, f] of [['innerWidth', 'w'], ['innerHeight', 'h'], ['devicePixelRatio', 'dpr']]) Object.defineProperty(window, p, { configurable: true, enumerable: true, get: () => frame.size ? frame.size[f] : real[p]() });
  const E = Element.prototype, rect = E.getBoundingClientRect;
  E.getBoundingClientRect = function () { const r = rect.call(this); return inside(this) ? new DOMRect((r.x - ox) / k, (r.y - oy) / k, r.width / k, r.height / k) : r; };
  for (const [p, o] of [['clientX', () => ox], ['clientY', () => oy], ['x', () => ox], ['y', () => oy], ['pageX', () => ox], ['pageY', () => oy]]) {
    const d = Object.getOwnPropertyDescriptor(MouseEvent.prototype, p); if (!d?.get) continue;
    Object.defineProperty(MouseEvent.prototype, p, { ...d, get() { const v = d.get.call(this); return frame.on && !(strip && strip.contains(this.target)) ? (v - o()) / k : v; } });
  }
  addEventListener('resize', fit);   // (the real window's: first of all the page's own listeners)
}

// --- the recorder ---
let strip = null, hud = true, tab = null, busy = false, rec = null, done = null, note = '';
const canFilm = () => !!navigator.mediaDevices?.getDisplayMedia && window.top === window;   // (inside another page's frame, claude.ai's too, a page may not)
const TYPES = ['video/mp4;codecs=avc1.64002A', 'video/mp4;codecs=avc1.640033', 'video/mp4;codecs=avc1.4D402A', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
const typeOf = () => TYPES.find(t => MediaRecorder.isTypeSupported(t));
const videoOf = async (stream) => { const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.srcObject = stream; await v.play(); return v; };
// (the browser asks once which tab to film; it stays shared for the next takes)
async function tabVideo() {
  if (tab?.stream.active) return tab.v;
  const stream = await navigator.mediaDevices.getDisplayMedia({ audio: false, preferCurrentTab: true, selfBrowserSurface: 'include', surfaceSwitching: 'exclude', monitorTypeSurfaces: 'exclude',
    video: { displaySurface: 'browser', cursor: 'never', frameRate: { ideal: FPS, max: FPS }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
  tab = { stream, v: await videoOf(stream) };
  stream.getVideoTracks()[0].onended = () => { tab = null; stop(); paint(); };
  return tab.v;
}
async function ready() {   // (HUD on: ask for the tab before flying, so R starts at once)
  if (!hud || !canFilm() || tab?.stream.active || busy) return; busy = true; note = '';
  try { await tabVideo(); } catch (e) { note = 'NOT ALLOWED TO FILM THE TAB'; console.warn('recorder', e.message); }
  busy = false; paint();
}
async function start() {
  if (frame.recording || busy || !frame.on) return;
  const film = hud && canFilm(); if (film && !tab?.stream.active) { ready(); return; }
  busy = true; note = '';
  const s = frame.size, W = Math.round(s.w * s.dpr), H = Math.round(s.h * s.dpr), cv = document.getElementById('game');
  const v = film ? tab.v : null, out = film ? document.createElement('canvas') : cv; let g = null;   // (HUD off: the game's canvas is drawn at just this size, so it's filmed as it is)
  if (film) { out.width = W; out.height = H; g = out.getContext('2d', { alpha: false }); g.imageSmoothingQuality = 'high'; }
  const r = { stopped: false, chunks: [], t0: performance.now(), n: 0 }; rec = r;
  const draw = () => {
    if (r.stopped) return;
    if (!film && !cv.isConnected) { stop(); return; }   // (another mission or the lobby: that canvas is gone)
    if (film) { if (v.readyState < 2) { v.requestVideoFrameCallback(draw); return; } const q = v.videoWidth / real.innerWidth(), e = 1; g.drawImage(v, ox * q + e, oy * q + e, s.w * k * q - 2 * e, s.h * k * q - 2 * e, 0, 0, W, H); }
    r.n++; film && v.requestVideoFrameCallback ? v.requestVideoFrameCallback(draw) : rawRaf(draw);
  };
  draw();
  const type = typeOf(); const stream = out.captureStream(FPS); r.mr = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: RATE });
  r.mr.ondataavailable = (e) => { if (e.data.size) r.chunks.push(e.data); };
  r.mr.onstop = () => { const blob = new Blob(r.chunks, { type: type.split(';')[0] }), S = r.len;
    stream.getTracks().forEach(t => t.stop());
    done = { blob, s: S, fps: Math.round(r.n / S), name: `video-${frame.name}-${W}x${H}-${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}.${/mp4/.test(type) ? 'mp4' : 'webm'}` };
    window.__rec = done; paint(); if (window.top === window) keep(); };   // (dev tests; opened on its own the page may save by itself)
  r.mr.start(1000); r.t0 = performance.now(); frame.recording = true; root.classList.add('filming'); done = null; busy = false; paint();
  const tick = () => { if (r.stopped) return; if (performance.now() - r.t0 >= MAX_S * 1000 - 60) { stop(); return; } clock(); rawTimeout(tick, 100); }; tick();
}
function stop() {
  const r = rec; if (!r || r.stopped) return;
  r.stopped = true; r.len = (performance.now() - r.t0) / 1000; rec = null; frame.recording = false; root.classList.remove('filming'); r.mr.stop(); paint();
}
async function keep() {
  if (!done) return;
  if (window.top !== window) {   // (in claude.ai: its own way of saving a file, from a click)
    const d = await window.claude?.use?.('downloads').catch(() => null);
    try { if (!d) throw new Error('no downloads here'); await d.save({ filename: done.name, data: done.blob }); done.saved = true; } catch (e) { note = 'NOT SAVED: ' + (e.message || e); }
    paint(); return;
  }
  const a = document.createElement('a'), u = URL.createObjectURL(done.blob); a.href = u; a.download = done.name; a.click(); rawTimeout(() => URL.revokeObjectURL(u), 60000); done.saved = true; paint();
}

// --- the strip ---
const clock = () => { const c = strip.querySelector('.t'); if (c && rec) c.textContent = `${Math.max(0, MAX_S - (performance.now() - rec.t0) / 1000).toFixed(1)} S LEFT`; };
function paint() {
  if (!strip || !frame.on) return;
  const film = canFilm(), b = (id, txt, on, dis) => `<button data-b="${id}" class="${on ? 'on' : ''}"${dis ? ' disabled' : ''}>${txt}</button>`;
  if (frame.recording) { strip.innerHTML = `<b class="dot"></b><span class="t"></span>${b('rec', 'STOP (R)')}`; clock(); return; }
  strip.innerHTML = b('landscape', '1920 x 1080', frame.name === 'landscape') + b('portrait', '1080 x 1620', frame.name === 'portrait') + '<i></i>'
    + b('hud', film ? (hud ? 'HUD IN VIDEO: ON' : 'HUD IN VIDEO: OFF') : 'HUD: ONLY IN THE COPY FROM DISK', film && hud, !film)
    + (film && hud && !tab?.stream.active ? b('ready', 'ALLOW FILMING THIS TAB') : b('rec', '<b class="dot"></b>RECORD (R)'))
    + (done ? b('keep', `${done.saved ? 'SAVED' : 'SAVE'} ${done.s.toFixed(1)} S, ${(done.blob.size / 1e6).toFixed(1)} MB, ${done.fps} FPS`, done.saved) : '') + '<span class="note"></span><i></i>' + b('auto', 'CLOSE');
  strip.querySelector('.note').textContent = note;
}
export function installRecorder() {
  strip = document.createElement('div'); strip.id = 'recstrip'; strip.hidden = true; root.append(strip); patch();
  const st = document.createElement('style'); st.id = 'recstyle'; st.textContent = `
html.framed { background: #000; }
html.framed body { position: fixed; left: 0; top: 0; width: var(--fw); height: var(--fh); overflow: hidden; transform-origin: 0 0; transform: translate(var(--fx), var(--fy)) scale(var(--fk)); }
html.framed #perf { display: none; }
html.filming :is(#devkit, #devmenu, .lil-gui) { visibility: hidden !important; }
#recstrip { position: fixed; left: 0; top: 0; right: 0; height: ${STRIP}px; box-sizing: border-box; padding: 0 8px; display: flex; align-items: center; gap: 6px; z-index: 2000; background: #101317; color: #fff; font: 700 11px/1 ui-monospace, monospace; letter-spacing: 0.04em; white-space: nowrap; overflow: hidden; }
#recstrip[hidden] { display: none; }
#recstrip button { font: inherit; letter-spacing: inherit; color: #fff; background: #2a3038; border: 0; border-radius: 4px; padding: 7px 9px; cursor: pointer; }
#recstrip button.on { background: #fff; color: #101317; } #recstrip button:disabled { opacity: 0.55; cursor: default; }
#recstrip i { flex: 1; } #recstrip .note { color: #ff9a8f; }
#recstrip .dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; background: #ff3b30; margin-right: 6px; }`;
  document.head.append(st);
  strip.onpointerdown = (e) => e.stopPropagation(); strip.onmousedown = (e) => e.stopPropagation();
  strip.onclick = (e) => { e.stopPropagation(); const b = e.target.closest('button')?.dataset.b; if (!b) return; e.target.closest('button').blur();
    if (b === 'hud') { hud = !hud; paint(); } else if (b === 'ready') ready(); else if (b === 'rec') frame.recording ? stop() : start(); else if (b === 'keep') keep(); else force(b); };
  // (R: start and stop, in flight too; not a binding: it works only while the window is forced)
  addEventListener('keydown', (e) => { if (e.code !== 'KeyR' || e.repeat || !frame.on || e.metaKey || e.ctrlKey || e.altKey) return; e.preventDefault(); e.stopImmediatePropagation(); frame.recording ? stop() : start(); }, true);
}
