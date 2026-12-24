// The loading screen: one of our action shots (ui/load/, the next one each time; black until it's in), a white bar low
// in the middle with LOADING over it. It's in the page from the start
// (index.html), so it's up before anything loads, and it stays until everything is done (every file, texture and
// shader, and a few frames drawn behind it).
// The bar is fair: a load is a row of named steps (mark()), and how long each took last time on this device is kept
// (per kind of load), so each step gets its own share of the bar; within a step it moves with the files it fetched
// (by size) or, failing that, the time it usually takes. It never goes backward.
// Also: blur() for the bar over the blurred scene instead of black (the hangar's jet swap).
import { DefaultLoadingManager as M } from 'three';
import { rawRaf, rawTimeout } from '../realm.js';

import { rawFetch } from '../rawFetch.js';
const el = document.getElementById('loading'), bar = el.querySelector('i s');
const KEY = 'thegame.loadtimes';
// (first time on a device: rough shares from a test machine)
const DEFAULT = { files: 0.34, enemies: 0.42, weapons: 0.5, build: 0.62, quiet: 0.74, shaders: 0.94, frames: 1 };
let run = null, shown = 0, anim = false;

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

// every fetch and texture load, counted by size while one is pending
const net = { pending: new Map(), done: 0, total: 0, last: 0, ops: 0, opsDone: 0 };
let nid = 0;
const start = (w) => { const id = ++nid; net.pending.set(id, w); net.total += w; net.ops++; net.last = performance.now(); return id; };
const finish = (id) => { const w = net.pending.get(id); if (w == null) return; net.pending.delete(id); net.done += w; net.opsDone++; net.last = performance.now(); };
// (a fetch the loading screen doesn't wait for: free flight's map fetched in the lobby's background)
export const uncountedFetch = rawFetch;
// A plain GET (every file the game loads) is fetched whole, body and all, within a time limit, and tried again
// (fresh from the server) if it stalls: right after an update the host can leave a request hanging, and a few hung
// ones hold every connection the browser allows the host, so the whole load (pictures too) stood still
const TRY_MS = 15000, TRIES = 4;
const plainGet = (a) => (typeof a[0] === 'string' || a[0] instanceof URL) && (!a[1] || ((!a[1].method || a[1].method === 'GET') && !a[1].signal));
window.fetch = (...a) => {
  if (plainGet(a)) {
    const id = start(200e3);
    const attempt = async (k) => {
      const ctl = new AbortController();
      rawTimeout(() => ctl.abort(), TRY_MS * (k + 1));
      try {
        const r = await rawFetch(a[0], { ...(a[1] || {}), signal: ctl.signal, ...(k ? { cache: 'reload' } : {}) });
        const n = +r.headers.get('content-length');
        if (n > 0 && net.pending.has(id)) { net.total += n - net.pending.get(id); net.pending.set(id, n); }
        const body = await r.blob();
        return new Response(body, { status: r.status, statusText: r.statusText, headers: r.headers });
      } catch (e) {
        if (k + 1 < TRIES && (e.name === 'AbortError' || e instanceof TypeError)) { console.warn('fetch stalled, trying again: ' + a[0]); return attempt(k + 1); }
        throw e;
      }
    };
    return attempt(0).finally(() => finish(id));
  }
  const id = start(200e3);
  return rawFetch(...a).then(r => {
    const n = +r.headers.get('content-length');
    if (n > 0) { net.total += n - net.pending.get(id); net.pending.set(id, n); }
    for (const k of ['arrayBuffer', 'json', 'text', 'blob']) {   // (done once the body is read)
      const f = r[k].bind(r);
      r[k] = () => f().finally(() => finish(id));
    }
    rawTimeout(() => finish(id), 60000);                       // (a body never read)
    return r;
  }, e => { finish(id); throw e; });
};
{
  const ids = new Map(), s0 = M.itemStart.bind(M), e0 = M.itemEnd.bind(M), r0 = M.itemError.bind(M);
  M.itemStart = (u) => { ids.set(u, start(300e3)); s0(u); };
  M.itemEnd = (u) => { finish(ids.get(u)); ids.delete(u); e0(u); };
  M.itemError = (u) => { finish(ids.get(u)); ids.delete(u); r0(u); };
}

function times() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } }
function target() {
  if (!run) return shown;
  const now = performance.now(), names = run.order, i = run.i;
  const at = (k) => (k < 0 ? 0 : run.share[names[k]] ?? (k + 1) / names.length);
  const a = at(i - 1), b = at(i);
  const step = now - run.stepT, expect = run.expect[names[i]] || 800;
  const byTime = step / expect;
  const byNet = net.total > run.net0 ? (net.done - run.done0) / (net.total - run.net0) : 0;
  // (and by the operations finished in this step: every file, picture and texture done moves it on a little)
  const ops = net.ops - run.ops0, byOps = ops > 1 ? (net.opsDone - run.opsDone0) / ops : 0;
  return a + (b - a) * Math.min(0.96, Math.max(byTime * 0.9, byNet, byOps * 0.95));
}
function paint() {
  const t = Math.max(shown, target());
  shown += (t - shown) * 0.25;
  bar.style.transform = `scaleX(${shown.toFixed(4)})`;
  if (anim) rawRaf(paint);
}
const animate = () => { if (!anim) { anim = true; rawRaf(paint); } };

export const loading = {
  // a load starts (kind: which kind of load, for the timing kept from last time), the screen up at once
  begin(kind, order = Object.keys(DEFAULT)) {
    const T = times()[kind], total = T?.total || 12000;
    const share = {}, expect = {};
    let prev = 0;
    for (const n of order) { share[n] = T?.share?.[n] ?? DEFAULT[n] ?? 1; expect[n] = (share[n] - prev) * total; prev = share[n]; }
    run = { kind, order, i: 0, t0: performance.now(), stepT: performance.now(), share, expect, at: {}, net0: net.total, done0: net.done, ops0: net.ops, opsDone0: net.opsDone };
    shown = 0; bar.style.transform = 'scaleX(0)';
    el.classList.remove('fade', 'quiet', 'blur'); el.classList.add('show', 'bar');
    nextShot(); animate();
  },
  // a step is done (its name in the order given to begin)
  mark(name) {
    if (!run) return;
    const now = performance.now();
    run.at[name] = now - run.t0;
    run.i = Math.min(run.order.length - 1, run.order.indexOf(name) + 1); run.stepT = now;
    run.net0 = net.total; run.done0 = net.done; run.ops0 = net.ops; run.opsDone0 = net.opsDone;
  },
  // nothing being fetched or decoded for a moment (cap: 30 s)
  async quiet(ms = 250) {
    const t0 = performance.now();
    while (performance.now() - t0 < 30000) {
      if (!net.pending.size && performance.now() - net.last > ms) return;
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
      try { const all = times(); all[run.kind] = { total, share }; localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* */ }
      window.__loadTimes = { kind: run.kind, total, share };
    }
    run = null; shown = 1; bar.style.transform = 'scaleX(1)';
    rawTimeout(() => { anim = false; el.classList.add('fade'); rawTimeout(() => { if (!run) { el.classList.remove('show', 'fade', 'bar', 'quiet', 'blur'); if (shotUp) { shotUp = false; lookAhead(); } } }, 300); }, 60);
  },
  get on() { return el.classList.contains('show') && !el.classList.contains('fade'); },
  // up at once, the bar empty (before a load is under way)
  show() { shown = 0; bar.style.transform = 'scaleX(0)'; el.classList.remove('fade', 'quiet', 'blur'); el.classList.add('show', 'bar'); nextShot(); },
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
