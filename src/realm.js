// One page, many runs. Each game mode (the lobby, a mission, free flight) is a run of main.js's play() in the same
// page, so going from the lobby into a mission needs no reload (and the click on START keeps the mouse captured).
// While a run is live, whatever it sets up belongs to it: animation frames, timers and event listeners (patched in
// here) all die with it. Ending it (end()) also puts the page's own elements back as they were, removes those it
// added and swaps the canvas for a fresh one (the old GL context, and everything it held, is let go).
// Persistent elements (data-persist: the loading screen, the error box) are left alone.
let keys = null;   // (the page's own globals)
let gen = 0, ctl = new AbortController(), live = false, snap = null;
const ends = [], intervals = new Set();
export const realm = { get gen() { return gen; }, get live() { return live; } };
const guard = (f) => { const g = gen; return function (...a) { if (g === gen) return f.apply(this, a); }; };
export const rawRaf = window.requestAnimationFrame.bind(window), rawTimeout = window.setTimeout.bind(window);
const rawInterval = window.setInterval.bind(window);
window.requestAnimationFrame = (f) => rawRaf(live ? guard(f) : f);
window.setTimeout = (f, ...a) => rawTimeout(live && typeof f === 'function' ? guard(f) : f, ...a);
window.setInterval = (f, ...a) => { const id = rawInterval(live && typeof f === 'function' ? guard(f) : f, ...a); if (live) intervals.add(id); return id; };
const add = EventTarget.prototype.addEventListener;
EventTarget.prototype.addEventListener = function (type, f, o) {
  if (live && f && !(this instanceof HTMLImageElement)) {   // (a picture coming in may be for a cache every run shares: its load is always heard)
    const sig = ctl.signal;
    if (o == null || typeof o === 'boolean') o = { capture: !!o, signal: sig };
    else o = { ...o, signal: o.signal ? (AbortSignal.any ? AbortSignal.any([o.signal, sig]) : o.signal) : sig };
  }
  return add.call(this, type, f, o);
};
const attrs = (el) => [...el.attributes].map(a => [a.name, a.value]);
const setAttrs = (el, list) => { for (const a of [...el.attributes]) el.removeAttribute(a.name); for (const [k, v] of list) el.setAttribute(k, v); };
// a run starts (the first one notes down the page as it is)
export function begin() {
  if (!keys) keys = new Set(Object.keys(window));
  if (!snap) snap = { body: attrs(document.body), els: [...document.body.children].filter(el => el.tagName !== 'SCRIPT').map(el => ({ el, html: el.innerHTML, attrs: attrs(el) })) };
  live = true;
}
// something to do when the run ends (dispose the renderer, take a listener off a shared list...)
export function onEnd(f) { if (live) ends.push(f); }
export function end() {
  if (!live) return;
  for (const f of ends.splice(0)) try { f(); } catch (e) { console.warn('run end', e); }
  gen++; ctl.abort(); ctl = new AbortController();
  for (const id of intervals) clearInterval(id);
  intervals.clear(); live = false;
  // (the run's dev hooks on window: each held the whole run, its world and models, in memory while the next one loaded)
  for (const k of Object.keys(window)) if (k.startsWith('__') && !keys.has(k)) try { delete window[k]; } catch { /* */ }
  const keep = new Set(snap.els.map(s => s.el));
  for (const el of [...document.body.children]) if (!keep.has(el) && el.tagName !== 'SCRIPT') el.remove();
  for (const s of snap.els) {
    if (s.el.hasAttribute('data-persist')) continue;
    if (s.el.tagName === 'CANVAS') { const c = document.createElement('canvas'); setAttrs(c, s.attrs); s.el.replaceWith(c); s.el.width = s.el.height = 1; s.el = c; continue; }   // (shrunk: iPhones keep a dropped canvas's memory for a while)
    setAttrs(s.el, s.attrs); s.el.innerHTML = s.html;
  }
  setAttrs(document.body, snap.body);
}
