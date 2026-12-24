// The loading screen: one of our action shots (ui/load/, the next one each time; black until it's in), a white bar low
// in the middle with LOADING over it. It's in the page from the start
// (index.html), so it's up before anything loads, and it stays until everything is done (every file, texture and
// shader, and a few frames drawn behind it).
// The bar is fair: a load is a row of named steps (mark()), and how long each took last time on this device is kept
// (per kind of load), so each step gets its own share of the bar; within a step it moves with the files it fetches
// (by size as they come in) or, with none coming in, at the pace that step usually takes. It never goes backward.
// Also: blur() for the bar over the blurred scene instead of black (the hangar's jet swap).
import { DefaultLoadingManager as M, ImageLoader } from 'three';
import { rawRaf, rawTimeout } from '../realm.js';

import { rawFetch } from '../rawFetch.js';
const el = document.getElementById('loading'), bar = el.querySelector('i s');
const KEY = 'thegame.loadtimes';
// (first time on a device: rough shares from a test machine)
const DEFAULT = { files: 0.34, enemies: 0.42, weapons: 0.5, build: 0.62, quiet: 0.74, shaders: 0.94, frames: 1 };
// (and roughly what each step downloads)
const BYTES = { files: 12e6, enemies: 2.5e6, weapons: 1e6 };
let run = null, anim = false;

// the shots: each load shows the next one (kept over visits). The page's first is asked for by index.html itself, before
// the game's script (window.__shot); each later one is fetched as soon as the load before it is over and kept here, so
// it's up at once. A load only starts once its picture is up (picture()). Not counted by the bar.
const FIRST = window.__shot, SHOTS = FIRST?.n || 11, SHOT_KEY = 'thegame.loadshot';
let pic = FIRST?.img || null, up = FIRST?.ready || Promise.resolve(), shot = FIRST?.next || 0, ahead = null, shotUp = !!FIRST;
const fetchShot = (i) => { const im = new Image(); im.alt = ''; im.draggable = false; im.fetchPriority = 'high'; im.src = `ui/load/${(i % SHOTS) + 1}.jpg`; return im; };
const lookAhead = () => { ahead ??= fetchShot(shot); };
function nextShot() {
  if (shotUp) return;   // (this load's is already up)
  shotUp = true; pic?.remove();
  const im = pic = ahead || fetchShot(shot); ahead = null; shot = (shot + 1) % SHOTS;
  try { localStorage.setItem(SHOT_KEY, shot); } catch { /* */ }
  if (im.complete && im.naturalWidth) im.classList.add('in');   // (already here: up at once, no fade)
  el.prepend(im);
  up = new Promise(r => { rawTimeout(r, 8000); im.decode().then(() => { im.classList.add('in'); rawRaf(() => r()); rawTimeout(r, 100); }, r); });
}

// every fetch and texture load, counted by size while one is pending ({ w: its size, got: what's in so far })
const net = { pending: new Map(), done: 0, total: 0, last: 0, ops: 0, opsDone: 0 };
let nid = 0, runId = 0;   // (runId: the first one of the load under way: what an earlier run left coming in isn't waited for)
const start = (w) => { const id = ++nid; net.pending.set(id, { w, got: 0 }); net.total += w; net.ops++; net.last = performance.now(); return id; };
const resize = (id, w) => { const q = net.pending.get(id); if (q) { net.total += w - q.w; q.w = w; } };
const progress = (id, got) => { const q = net.pending.get(id); if (!q) return; got = Math.min(got, q.w); net.done += got - q.got; q.got = got; };
const finish = (id) => { const q = net.pending.get(id); if (!q) return; net.pending.delete(id); net.done += q.w - q.got; net.opsDone++; if (id >= runId) net.last = performance.now(); };
const waiting = () => { for (const id of net.pending.keys()) if (id >= runId) return true; return false; };
// (a fetch the loading screen doesn't wait for: free flight's map fetched in the lobby's background)
export const uncountedFetch = rawFetch;
// Every GET the game makes (three's own loaders' too, which hand in a signal of theirs) is fetched whole, body and all,
// and tried again fresh from the server if nothing of it has come in for a while: right after an update the host can
// leave a request hanging, and a phone's connection drops one now and then; one hung request held the whole load for
// ever. Only a standstill counts, never how long a big file takes on a slow line.
const STALL_MS = 12000, TRIES = 5;
const isGet = (a) => (typeof a[0] === 'string' || a[0] instanceof URL) && (!a[1]?.method || a[1].method === 'GET');
const wait = (ms) => new Promise(r => rawTimeout(r, ms));
window.fetch = (...a) => {
  if (!isGet(a)) return rawFetch(...a);
  const id = start(200e3), theirs = a[1]?.signal;
  const attempt = async (k) => {
    const ctl = new AbortController(); let beat = performance.now(), over = false;
    const stop = () => ctl.abort(theirs?.reason);
    if (theirs?.aborted) stop(); else theirs?.addEventListener('abort', stop, { once: true });
    const watch = () => { if (over) return; if (performance.now() - beat > STALL_MS) ctl.abort(); else rawTimeout(watch, 1000); };
    watch(); progress(id, 0);
    try {
      const r = await rawFetch(a[0], { ...(a[1] || {}), signal: ctl.signal, ...(k ? { cache: 'reload' } : {}) });
      beat = performance.now();
      if (r.status >= 500) throw new TypeError('status ' + r.status);
      const n = +r.headers.get('content-length'); if (n > 0) resize(id, n);
      let body;
      if (r.body?.getReader) {
        const rd = r.body.getReader(), parts = []; let got = 0;
        for (;;) { const { done, value } = await rd.read(); if (done) break; beat = performance.now(); parts.push(value); got += value.length; progress(id, got); }
        body = new Blob(parts, { type: r.headers.get('content-type') || '' });
      } else body = await r.blob();
      return new Response(r.status === 204 ? null : body, { status: r.status, statusText: r.statusText, headers: r.headers });
    } catch (e) {
      if (k + 1 < TRIES && !theirs?.aborted && (e.name === 'AbortError' || e instanceof TypeError)) { console.warn('fetch stalled, trying again: ' + a[0]); await wait(300 * 2 ** k); return attempt(k + 1); }
      throw e;
    } finally { over = true; theirs?.removeEventListener('abort', stop); }
  };
  return attempt(0).finally(() => finish(id));
};
// (textures that come in as pictures: the same, tried again when one hangs or fails; by properties, not listeners, which
// die with the run that added them (realm.js) and left the picture coming in for ever)
ImageLoader.prototype.load = function (url, onLoad, _, onError) {
  const M = this.manager; url = M.resolveURL((this.path || '') + url);
  const im = new Image(); let k = 0, n = 0;
  if (!url.startsWith('data:') && this.crossOrigin !== undefined) im.crossOrigin = this.crossOrigin;
  const end = () => { n++; im.onload = im.onerror = null; };
  const go = () => {
    const my = ++n;
    im.onload = () => { end(); onLoad?.(im); M.itemEnd(url); };
    im.onerror = () => { if (my === n) again(); };
    rawTimeout(() => { if (my === n) again(); }, 20000 * (k + 1));
    im.src = k ? `${url}${url.includes('?') ? '&' : '?'}r=${k}` : url;
  };
  const again = () => { end(); if (++k < TRIES) { console.warn('picture stalled, trying again: ' + url); rawTimeout(go, 300 * 2 ** k); } else { onError?.(new Error('failed to load ' + url)); M.itemError(url); M.itemEnd(url); } };
  M.itemStart(url); go();
  return im;
};
{
  // (the same address can be under way twice at once: each start has its own end)
  const ids = new Map(), s0 = M.itemStart.bind(M), e0 = M.itemEnd.bind(M);
  M.itemStart = (u) => { if (!ids.has(u)) ids.set(u, []); ids.get(u).push(start(100e3)); s0(u); };
  M.itemEnd = (u) => { const l = ids.get(u); if (l) { finish(l.shift()); if (!l.length) ids.delete(u); } e0(u); };
}

function times() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } }
// The bar moves by CSS transitions, which the browser runs on its own even while the page is held (parsing a model,
// compiling shaders): on a phone those holds last seconds, and a bar moved frame by frame stood still through them.
// While files are coming in it follows them (what's in of what's asked for; time may carry it at most a little ahead);
// with nothing coming in it glides through the step at the pace the step took last time, then ever slower: never
// stopped, never back.
let goal = 0, till = 0, mode = '';
const where = () => { const m = /matrix\(([-\d.e]+)/.exec(getComputedStyle(bar).transform); return m ? +m[1] : goal; };
function glide(to, ms, how) {
  const at = where(); goal = Math.min(1, Math.max(at, to)); mode = how; till = performance.now() + ms;
  bar.style.transition = `transform ${Math.round(ms)}ms ${how === 'time' ? 'linear' : 'ease-out'}`;
  bar.style.transform = `scaleX(${goal.toFixed(4)})`;
}
const empty = () => { goal = till = 0; mode = ''; bar.style.transition = 'none'; bar.style.transform = 'scaleX(0)'; void bar.offsetWidth; };
// (how far along: the time spent so far over all the time it looks like taking: this step's by how fast its bytes are
// coming in, the ones to come by last time; so on a slow line the downloads get most of the bar, on a fast one the work)
function step() {
  if (!run) return;
  const now = performance.now(), names = run.order, i = run.i, prev = run.stepT - run.t0;
  let rest = 0; for (let k = i + 1; k < names.length; k++) rest += run.expect[names[k]] || 0;
  const expect = Math.max(300, run.expect[names[i]] || 800), gone = now - run.stepT;
  const P = (f, E) => (prev + f * E) / Math.max(1, prev + E + rest);
  if (waiting()) {
    // (what's asked for so far isn't all that's coming: a model names its textures only once it's in: at least what the step brought last time)
    const all = Math.max(net.total - run.net0, run.bytes[names[i]] || 0, 1), f = Math.min(0.97, (net.done - run.done0) / all);
    const E = f > 0.03 ? Math.max(gone / f, gone) : Math.max(expect, gone * 1.3), to = P(Math.min(0.97, Math.max(f, Math.min(0.03, gone / E))), E);
    if (to > goal + 0.002 || mode === 'time') glide(to, 300, 'net');
  } else if (mode !== 'time' || now >= till) {
    if (gone < expect * 0.8 && mode !== 'time') glide(P(0.9, expect), expect - gone, 'time');
    else { const w = where(); glide(w + Math.max(0, P(1, Math.max(expect, gone)) - w) * 0.4, Math.max(700, expect * 0.6), 'time'); }
  }
}
function tick() { step(); if (anim) rawRaf(tick); }
const animate = () => { if (!anim) { anim = true; rawRaf(tick); } };

export const loading = {
  // a load starts (kind: which kind of load, for the timing kept from last time), the screen up at once
  // (kind never loaded on this device: the last load of the same steps stands in for its timing)
  begin(kind, order = Object.keys(DEFAULT)) {
    const all = times(), T = all[kind] || all['~' + order.join()], total = T?.total || 12000;
    const share = {}, expect = {};
    let prev = 0;
    for (const n of order) { share[n] = T?.share?.[n] ?? DEFAULT[n] ?? 1; expect[n] = (share[n] - prev) * total; prev = share[n]; }
    run = { kind, order, i: 0, bytes: T?.bytes || BYTES, got: {}, t0: performance.now(), stepT: performance.now(), expect, at: {}, net0: net.total, done0: net.done, ops0: net.ops, opsDone0: net.opsDone };
    empty();
    el.classList.remove('fade', 'quiet', 'blur'); el.classList.add('show', 'bar');
    nextShot(); step(); animate();
  },
  // a step is done (its name in the order given to begin)
  mark(name) {
    if (!run) return;
    const now = performance.now();
    run.at[name] = now - run.t0; run.got[name] = net.done - run.done0;
    run.i = Math.min(run.order.length - 1, run.order.indexOf(name) + 1); run.stepT = now;
    run.net0 = net.total; run.done0 = net.done; run.ops0 = net.ops; run.opsDone0 = net.opsDone;
    mode = ''; step();   // (at once: what comes next may hold the page)
  },
  // nothing being fetched or decoded for a moment (cap: 30 s)
  async quiet(ms = 250) {
    const t0 = performance.now();
    while (performance.now() - t0 < 30000) {
      if (!waiting() && performance.now() - net.last > ms) return;
      await new Promise(r => rawTimeout(r, 50));
    }
  },
  // let the bar paint (before a long piece of work that holds the page)
  frame: () => new Promise(r => { let d = false; const go = () => { if (!d) { d = true; r(); } }; rawRaf(() => rawTimeout(go, 0)); rawTimeout(go, 60); }),
  // done: the timings kept for next time, the bar full, the screen gone
  end() {
    if (run) {
      const total = performance.now() - run.t0, share = {};
      for (const n of run.order) share[n] = Math.min(1, (run.at[n] ?? total) / total);
      try { const all = times(); all[run.kind] = all['~' + run.order.join()] = { total, share, bytes: run.got }; localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* */ }
      window.__loadTimes = { kind: run.kind, total, share };
    }
    run = null; glide(1, 200, 'net');
    rawTimeout(() => { if (run) return; anim = false; el.classList.add('fade'); rawTimeout(() => { if (!run) { el.classList.remove('show', 'fade', 'bar', 'quiet', 'blur'); if (shotUp) { shotUp = false; lookAhead(); } } }, 300); }, 160);
  },
  get pending() { return net.pending.size; },   // (dev)
  get on() { return el.classList.contains('show') && !el.classList.contains('fade'); },
  // up at once, the bar empty (before a load is under way)
  show() { run = null; runId = nid + 1; empty(); el.classList.remove('fade', 'quiet', 'blur'); el.classList.add('show', 'bar'); nextShot(); },
  // this load's picture is up (or failed, or took over 8 s): nothing else is fetched before that
  picture: () => up,
  // over the scene instead of black: the picture blurred behind the bar (the hangar's jet swap), timed like any load
  // (end() clears it again); resolves once the blur is up
  blur(kind, order) {
    const s = shotUp; shotUp = true; this.begin(kind, order); shotUp = s;   // (no picture there)
    el.classList.add('blur', 'quiet');
    return new Promise(res => rawTimeout(res, 260));
  },
};
window.__loading = loading;
nextShot();   // (a page without index.html's own)
