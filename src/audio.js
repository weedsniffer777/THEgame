// Sound: one AudioContext for the page (made at load, started by the first click / key / touch, as browsers ask),
// the sound files decoded once (public/sounds/), and per run (audio.run) the voices that follow the game: our engine
// (a roar, a turbine whine and an afterburner rumble, pitched and mixed by the engine's power), the airflow, our gun,
// the enemy jets' engines (the nearest few, by distance, with doppler), close passes (the flyby), explosions,
// launches, flares, bomb releases, hits on us, enemy guns, sonic booms, the lock tone and the missile warning.
// Everything placed in the world is heard from the camera: quieter and duller with distance (the high end goes
// first), panned left / right, and a far event comes as late as sound would (343 m/s). It follows halting
// (halt.js: suspended while the menus are open, the tab hidden or the phone upright); a run's voices stop with it.
import { onHalt, halt } from './halt.js';
import { settings, onSetting } from './settings.js';
import { onEnd } from './realm.js';

const C = 343;   // the speed of sound (m/s): far explosions come late, passing jets drop in pitch
const FILES = ['roar', 'whine', 'start', 'flyby', 'boom1', 'boom2', 'boom3', 'boom4', 'launch', 'clank', 'gun', 'cannon', 'bleep'];
const LOOPS = new Set(['roar', 'whine', 'gun']);
const AC = window.AudioContext || window.webkitAudioContext;
let ctx = null, out = null;
const buf = {};
let noise = null;

function vol() { return Math.max(0, Math.min(1, settings.volume ?? 0.8)); }
function ensure() {
  if (ctx || !AC) return ctx;
  try { ctx = new AC(); } catch (e) { return null; }
  const comp = ctx.createDynamicsCompressor();       // (many explosions at once never clip)
  comp.threshold.value = -14; comp.knee.value = 12; comp.ratio.value = 6; comp.attack.value = 0.004; comp.release.value = 0.25;
  out = ctx.createGain(); out.gain.value = vol();
  out.connect(comp); comp.connect(ctx.destination);
  onHalt(on => { if (!ctx) return; if (on) ctx.suspend(); else if (started) ctx.resume(); });
  // white noise (the airflow)
  noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const n = noise.getChannelData(0); for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
  for (const f of FILES) fetch(`sounds/${f}.mp3`).then(r => r.ok ? r.arrayBuffer() : Promise.reject(r.status))
    .then(a => new Promise((res, rej) => ctx.decodeAudioData(a, res, rej)))
    .then(b => { buf[f] = LOOPS.has(f) ? loopify(b) : b; }).catch(e => console.warn('sound', f, e));
  return ctx;
}
// a loop that never clicks: the encoder's padding trimmed off both ends, and its tail crossfaded into its head
function loopify(b, xf = 0.35) {
  const sr = b.sampleRate, a = b.getChannelData(0), cut = Math.round(0.06 * sr);
  const s = a.subarray(cut, a.length - cut), X = Math.round(xf * sr), L = s.length - X;
  const o = ctx.createBuffer(1, L, sr), d = o.getChannelData(0);
  for (let i = 0; i < L; i++) d[i] = s[i];
  for (let i = 0; i < X; i++) { const k = i / X; d[i] = s[i] * Math.sqrt(k) + s[L + i] * Math.sqrt(1 - k); }
  return o;
}
let started = false;
function unlock() { if (!ensure()) return; started = true; if (!halt.on && ctx.state !== 'running') ctx.resume(); }
ensure();

// ---- placing a sound: the camera hears it
const L = { pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 }, right: { x: 1, y: 0, z: 0 } };
const _d = { x: 0, y: 0, z: 0 };
function rel(p) { _d.x = p.x - L.pos.x; _d.y = p.y - L.pos.y; _d.z = p.z - L.pos.z; return Math.hypot(_d.x, _d.y, _d.z); }
const distGain = (d, ref) => ref / Math.max(ref, d);
const dull = (d) => Math.max(260, Math.min(18000, 18000 * Math.exp(-d / 900)));    // (the air takes the high end first)
function panOf(d) { return d < 1 ? 0 : Math.max(-0.85, Math.min(0.85, (_d.x * L.right.x + _d.y * L.right.y + _d.z * L.right.z) / d * 0.85)); }

// a chain for one sound: filter -> gain -> pan -> out
function chain() {
  const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 18000; f.Q.value = 0.5;
  const g = ctx.createGain(), p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  f.connect(g); if (p) { g.connect(p); p.connect(out); } else g.connect(out);
  return { f, g, p, in: f };
}
function place(ch, p, ref, gain, t = 0) {
  const d = rel(p), at = ctx.currentTime;
  const set = (prm, v) => t > 0 ? prm.setTargetAtTime(v, at, t) : prm.setValueAtTime(v, at);
  set(ch.g.gain, gain * distGain(d, ref)); set(ch.f.frequency, dull(d)); if (ch.p) set(ch.p.pan, panOf(d));
  return d;
}

// ---- the run's voices
let R = null;
const live = new Set();   // (every source this run started: stopped when it ends)
function src(name, rate = 1, loop = false) {
  const b = name === 'noise' ? noise : buf[name]; if (!b) return null;
  const s = ctx.createBufferSource(); s.buffer = b; s.loop = loop; s.playbackRate.value = rate;
  live.add(s); s.onended = () => live.delete(s);
  return s;
}
// a sound once, at p (or on us: p null): delayed by its distance, as loud and dull as that distance makes it
function once(name, p, { ref = 40, gain = 1, rate = 1, dur = 0, offset = 0, delay = true, maxD = 9000 } = {}) {
  if (!ctx || !R || !buf[name]) return;
  const d = p ? rel(p) : 0; if (d > maxD) return;
  const s = src(name, rate); if (!s) return;
  const ch = chain();
  ch.g.gain.value = gain * (p ? distGain(d, ref) : 1); ch.f.frequency.value = p ? dull(d) : 18000; if (ch.p && p) ch.p.pan.value = panOf(d);
  s.connect(ch.in);
  const t0 = ctx.currentTime + (p && delay ? Math.min(5, d / C) : 0);
  s.start(t0, offset);
  if (dur > 0) { ch.g.gain.setValueAtTime(ch.g.gain.value, t0 + dur * 0.6); ch.g.gain.linearRampToValueAtTime(0, t0 + dur); s.stop(t0 + dur + 0.02); }
  s.addEventListener('ended', () => { try { ch.g.disconnect(); ch.p?.disconnect(); } catch (e) { } });
}
// a jet's engine: roar, whine and afterburner rumble through one chain (heard where the jet is)
function engine(big = false) {
  const ch = chain();
  const mk = (name, lp) => {
    const s = src(name, 1, true); if (!s) return null;
    const g = ctx.createGain(); g.gain.value = 0;
    if (lp) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lp; s.connect(f); f.connect(g); } else s.connect(g);
    g.connect(ch.in); s.start(0, Math.random() * 3); return { s, g };
  };
  return { ch, big, roar: mk('roar'), whine: big ? null : mk('whine'), ab: mk('roar', 700) };
}
function engineSet(e, pw, b, dop, t = 0.08) {
  const at = ctx.currentTime, set = (prm, v) => prm.setTargetAtTime(v, at, t);
  const k = e.big ? 0.7 : 1;
  if (e.roar) { set(e.roar.g.gain, 0.05 + 0.2 * pw ** 1.5 + 0.08 * b); set(e.roar.s.playbackRate, (0.72 + 0.3 * pw + 0.05 * b) * k * dop); }
  if (e.whine) { set(e.whine.g.gain, 0.13 * (0.45 + 0.55 * pw) * (1 - 0.5 * b)); set(e.whine.s.playbackRate, (0.8 + 0.32 * pw) * dop); }
  if (e.ab) { set(e.ab.g.gain, 0.45 * b); set(e.ab.s.playbackRate, 0.55 * k * dop); }
}
function engineStop(e, t = 0.3) {
  const at = ctx.currentTime;
  e.ch.g.gain.setTargetAtTime(0, at, t / 3);
  for (const v of [e.roar, e.whine, e.ab]) if (v) { try { v.s.stop(at + t); } catch (x) { } }
}

// Start of a run: what it is (the lobby has no engines) and where everything lives.
export const audio = {
  run({ camera, ac, jet, weapons, hostile, cfg, lobby }) {
    addEventListener('pointerdown', unlock, true); addEventListener('keydown', unlock, true); addEventListener('touchend', unlock, true);
    onSetting((k) => { if (k === 'volume' && out) out.gain.setTargetAtTime(vol(), ctx.currentTime, 0.05); });
    R = { camera, ac, jet, weapons, hostile, cfg, lobby, me: null, wind: null, gun: null, foes: new Map(), passes: new Map(), seen: new WeakSet(), foeGuns: [],
      lastPos: null, flareT: new Map(), rocketT: 0, hitT: 0, booms: [], fade: 1, tone: null, warn: null, warnT: 0, gunOn: false };
    onEnd(() => { for (const s of [...live]) { try { s.stop(); } catch (e) { } } live.clear(); R = null; });
  },
  // a ground start: the engine lights and spools up (its loops come in under it)
  startup() { if (!R || !ctx) return; R.fade = 0; once('start', null, { gain: 0.55, rate: 1.15 }); },
  boom(p, size) {
    if (!ctx || !R) return;
    const now = performance.now(); R.booms = R.booms.filter(t => now - t < 220); if (R.booms.length > 5) return; R.booms.push(now);
    const d = rel(p), s = Math.max(0.2, size), reach = 2500 + 4500 * Math.min(2, s);
    if (d > reach) return;
    const ref = 120 * (0.5 + s);
    once('boom' + (1 + (Math.random() * 4 | 0)), p, { ref, gain: 2.2 * Math.sqrt(s), rate: 1.05 - 0.22 * Math.min(1.5, s) / 1.5 + Math.random() * 0.12 });
    if (s >= 1.4) once('boom' + (1 + (Math.random() * 4 | 0)), p, { ref, gain: 1.4 * Math.sqrt(s), rate: 0.6 + Math.random() * 0.08 });
    if (d < 900) once('cannon', p, { ref: ref * 0.7, gain: 0.8 * Math.sqrt(s) * (1 - d / 900), rate: 0.75 + Math.random() * 0.3 });
  },
  shot(p) { once('cannon', p, { ref: 80, gain: 0.7, rate: 0.9 + Math.random() * 0.15 }); },   // (a tank's or howitzer's gun)
  hit() {                                                                                       // (rounds or a blast on us)
    if (!R || performance.now() - R.hitT < 60) return; R.hitT = performance.now();
    once('clank', null, { gain: 0.9, rate: 0.6 + Math.random() * 0.5 });
  },
  sonic(p) { once('boom1', p, { ref: 60, gain: 1.3, rate: 0.85 }); },
  // every frame: dt, whether our jet is still in one piece, and the incoming missiles' nearest distance (or null)
  frame(dt, { dead = false, threat = null } = {}) {
    if (!ctx || !R || dt <= 0) return;
    const { camera, ac, weapons, hostile } = R, S = weapons.S;
    camera.updateMatrixWorld();
    const cp = camera.getWorldPosition(new camera.position.constructor());
    if (R.lastPos) { const k = Math.min(1, dt * 8); L.vel.x += ((cp.x - R.lastPos.x) / dt - L.vel.x) * k; L.vel.y += ((cp.y - R.lastPos.y) / dt - L.vel.y) * k; L.vel.z += ((cp.z - R.lastPos.z) / dt - L.vel.z) * k; }
    R.lastPos = cp.clone(); L.pos = cp;
    const e = camera.matrixWorld.elements; L.right = { x: e[0], y: e[1], z: e[2] };
    const dop = (p, v) => {                       // (the pitch a moving source is heard at, by the camera's own motion too)
      const d = rel(p); if (d < 1) return 1;
      const ux = -_d.x / d, uy = -_d.y / d, uz = -_d.z / d;          // from the source to us
      const vs = v.x * ux + v.y * uy + v.z * uz, vl = L.vel.x * ux + L.vel.y * uy + L.vel.z * uz;
      return Math.max(0.55, Math.min(1.8, (C - vl) / Math.max(40, C - vs)));
    };
    if (R.lobby) return;

    // our engine (gone with the jet), the airflow over it, our gun
    const alive = !dead;
    if (alive && !R.me && buf.roar) R.me = engine();
    if (R.me) {
      if (!alive) { engineStop(R.me, 1.2); R.me = null; }
      else {
        R.fade = Math.min(1, R.fade + dt / 7);
        const pw = Math.max(0, Math.min(1, ac.engine ?? ac.throttle ?? 0)), b = Math.max(0, Math.min(1, ((ac.engine ?? 0) - 1) / 0.1));
        engineSet(R.me, pw, b, dop(ac.pos, ac.vel));
        place(R.me.ch, ac.pos, 30, R.fade, 0.05);
      }
    }
    const ias = ac.t?.ias || 0, near = rel(ac.pos) < 150;
    if (!R.wind && noise) { const s = src('noise', 1, true), f = ctx.createBiquadFilter(), g = ctx.createGain(); f.type = 'bandpass'; f.Q.value = 0.6; g.gain.value = 0; s.connect(f); f.connect(g); g.connect(out); s.start(); R.wind = { s, f, g }; }
    if (R.wind) {
      const drag = 0.5 * (ac.airbrake || 0) + 0.3 * (ac.gear || 0), aoa = Math.min(1, Math.abs(ac.t?.aoa || 0) / 25);
      const w = alive && near && !ac.onGround ? Math.min(0.32, 0.16 * (ias / 220) ** 2 * (1 + drag + 0.6 * aoa)) : 0;
      R.wind.g.gain.setTargetAtTime(w, ctx.currentTime, 0.12); R.wind.f.frequency.setTargetAtTime(250 + ias * 3.5, ctx.currentTime, 0.2);
    }
    const shots = S.shots || 0, firing = alive && shots > (R.shots0 ?? shots); R.shots0 = shots;
    R.gunT = firing ? 0.09 : Math.max(0, (R.gunT || 0) - dt);
    if (R.gunT > 0 && !R.gun && buf.gun) {
      const rps = R.cfg?.gunRate || 50, rate = Math.max(0.5, Math.min(0.85, 0.5 + 0.35 * rps / 100)), ch = chain();
      const a = src('gun', rate, true), lo = src('gun', rate * 0.6, true), lf = ctx.createBiquadFilter(), lg = ctx.createGain();
      lf.type = 'lowpass'; lf.frequency.value = 500; lg.gain.value = 0.7;
      a.connect(ch.in); lo.connect(lf); lf.connect(lg); lg.connect(ch.in);
      ch.g.gain.value = 0; const at = ctx.currentTime, gg = 0.42 * (R.cfg?.gunPod ? 1.3 : 1);
      ch.g.gain.linearRampToValueAtTime(gg, at + 0.03); a.start(); lo.start(0, 0.2);
      R.gun = { ch, a, lo, gg };
    }
    if (R.gun) {
      if (R.gunT <= 0) { const at = ctx.currentTime; R.gun.ch.g.gain.setTargetAtTime(0, at, 0.03); R.gun.a.stop(at + 0.15); R.gun.lo.stop(at + 0.15); R.gun = null; }
      else { const d = rel(ac.pos); R.gun.ch.g.gain.setTargetAtTime(R.gun.gg * distGain(d, 30), ctx.currentTime, 0.02); R.gun.ch.f.frequency.setTargetAtTime(dull(d), ctx.currentTime, 0.05); }
    }

    // the enemy jets: the nearest few heard, each where it is, with doppler; a close pass gets the flyby
    const drones = weapons.drones || [], want = [];
    for (const d of drones) {
      if (!d.alive || d.falling || d.gone || d.wait || d.parked || !d.obj?.visible) continue;
      const big = /Bomber|Radar/.test(d.def?.label || ''), r = rel(d.pos);
      if (r < (big ? 7000 : 4000)) want.push([d, r, big]);
    }
    want.sort((a, b) => a[1] - b[1]); want.length = Math.min(want.length, 5);
    const keep = new Set(want.map(w => w[0]));
    for (const [d, e2] of R.foes) if (!keep.has(d)) { engineStop(e2); R.foes.delete(d); }
    for (const [d, r, big] of want) {
      let e2 = R.foes.get(d);
      if (!e2) { if (!buf.roar) continue; e2 = engine(big); R.foes.set(d, e2); }
      const pass = R.passes.get(d), duck = pass && ctx.currentTime < pass.end ? 0.35 : 1;
      engineSet(e2, 0.85, 0, dop(d.pos, d.vel));
      place(e2.ch, d.pos, big ? 140 : 70, (big ? 1.4 : 1) * duck, 0.06);
      // closest approach ahead: within ~2.5 s and ~260 m, fast enough: the flyby, timed so its loudest is then
      const wx = d.vel.x - L.vel.x, wy = d.vel.y - L.vel.y, wz = d.vel.z - L.vel.z, w2 = wx * wx + wy * wy + wz * wz;
      if (w2 > 70 * 70 && (!pass || ctx.currentTime > pass.end + 3)) {
        rel(d.pos); const tca = -(_d.x * wx + _d.y * wy + _d.z * wz) / w2;
        const dca = Math.hypot(_d.x + wx * tca, _d.y + wy * tca, _d.z + wz * tca);
        if (tca > 0 && tca < 2.5 && dca < 260 && buf.flyby) {
          const s = src('flyby', big ? 0.8 : 1.05), ch = chain(); s.connect(ch.in);
          const off = Math.max(0, 3.7 - tca); s.start(0, off);
          R.passes.set(d, { s, ch, end: ctx.currentTime + 12.9 - off - 5, g: big ? 2.6 : 2.2 });
          s.onended = () => { live.delete(s); try { ch.g.disconnect(); ch.p?.disconnect(); } catch (x) { } };
          if (d.vel.length() > 320 && dca < 700) once('boom1', d.pos, { ref: 80, gain: 1, rate: 0.9 });   // (a supersonic pass)
        }
      }
    }
    for (const [d, p] of R.passes) {
      if (ctx.currentTime > p.end + 6) { R.passes.delete(d); continue; }
      if (!d.alive) continue;
      place(p.ch, d.pos, 60, p.g, 0.05);
    }

    // launches, flares, bombs: each new one heard once where it left
    for (const m of S.missiles) {
      if (R.seen.has(m)) continue; R.seen.add(m);
      if (m.owner === 'enemy') once('launch', m.p, m.kind === 'sam' ? { ref: 120, gain: 1.4, rate: 0.75 } : { ref: 70, gain: 0.9, rate: 1 });
      else once('launch', m.p, { ref: 30, gain: 0.75, rate: m.kind === 'heavy' ? 0.85 : 1 });
    }
    for (const r of S.rocketsInFlight || []) {
      if (R.seen.has(r)) continue; R.seen.add(r);
      const t = performance.now(); if (!r.foe && t - R.rocketT < 50) continue; if (!r.foe) R.rocketT = t;
      once('launch', r.o || r.p, { ref: r.foe ? 70 : 30, gain: r.foe ? 0.7 : 0.55, rate: 1.25 + Math.random() * 0.1, dur: 0.7 });
    }
    for (const b of S.bombs || []) { if (R.seen.has(b)) continue; R.seen.add(b); once('clank', b.obj?.position || ac.pos, { ref: 30, gain: 1.1, rate: 0.85 + Math.random() * 0.25 }); }
    for (const f of hostile?.flares || []) {
      if (R.seen.has(f)) continue; R.seen.add(f);
      const p = f.pos || f.p; if (!p) continue;
      // (a pair: one pop for both)
      let dup = false; const t = performance.now();
      for (const [q, at] of R.flareT) { if (t - at > 120) R.flareT.delete(q); else if (Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) < 40) dup = true; }
      if (dup) continue; R.flareT.set(p.clone ? p.clone() : p, t);
      once('launch', p, { ref: 30, gain: 0.32, rate: 1.6 + Math.random() * 0.2, dur: 0.45 });
    }

    // enemy guns (and our own anti-aircraft guns): a burst wherever new rounds start, held while they keep coming
    for (const r of hostile?.rounds || []) {
      if (R.seen.has(r)) continue; R.seen.add(r);
      const p = r.start || r.p; if (rel(p) > 3500) continue;
      let g = R.foeGuns.find(g => Math.hypot(g.p.x - p.x, g.p.y - p.y, g.p.z - p.z) < 120);
      if (!g && R.foeGuns.length < 3 && buf.gun) {
        const s = src('gun', 0.5 + Math.random() * 0.08, true), ch = chain(); s.connect(ch.in); ch.g.gain.value = 0; s.start(0, Math.random() * 8);
        g = { s, ch, p: p.clone(), t: 0 }; R.foeGuns.push(g);
      }
      if (g) { g.p.copy(p); g.t = 0.15; }
    }
    R.foeGuns = R.foeGuns.filter(g => {
      g.t -= dt;
      if (g.t <= 0) { g.ch.g.gain.setTargetAtTime(0, ctx.currentTime, 0.04); g.s.stop(ctx.currentTime + 0.2); return false; }
      place(g.ch, g.p, 60, 0.4, 0.02); return true;
    });

    // the lock tone (a growl while the seeker works, a steady tone once locked) and the missile warning's beeps
    const lockable = S.sel && S.sel !== 'gun' && S.sel !== 'rocket' && !(S.sel === 'bomb' && !S.guided);
    const locking = alive && lockable && S.seeker && S.lock > 0, locked = locking && S.lock >= S.lockTime;
    if (locking && !R.tone) {
      const o = ctx.createOscillator(), g = ctx.createGain(), lfo = ctx.createOscillator(), lg = ctx.createGain();
      o.type = 'square'; g.gain.value = 0; lfo.frequency.value = 14; lg.gain.value = 0; lfo.connect(lg); lg.connect(g.gain);
      o.connect(g); g.connect(out); o.start(); lfo.start(); R.tone = { o, g, lfo, lg };
    }
    if (R.tone) {
      const at = ctx.currentTime;
      if (!locking) { R.tone.g.gain.setTargetAtTime(0, at, 0.02); R.tone.lg.gain.setTargetAtTime(0, at, 0.02); R.tone.o.stop(at + 0.1); R.tone.lfo.stop(at + 0.1); R.tone = null; }
      else {
        R.tone.o.frequency.setTargetAtTime(locked ? 1150 : 420, at, 0.02);
        R.tone.g.gain.setTargetAtTime(locked ? 0.035 : 0.022, at, 0.02); R.tone.lg.gain.setTargetAtTime(locked ? 0 : 0.018, at, 0.02);
      }
    }
    // (two rhythms: a missile still far off, a faint slow steady beep; inside 2.5 km quick loud beeps, quicker still
    // inside 1 km)
    if (alive && threat != null) {
      R.warnT -= dt;
      if (R.warnT <= 0 && buf.bleep) {
        const near = threat < 2500;
        R.warnT = near ? (threat < 1000 ? 0.11 : 0.17) : 0.85;
        once('bleep', null, { gain: near ? 0.85 : 0.3 });
      }
    } else R.warnT = 0;
  },
};
// (dev: the context, this run's state and the buffers; tap() records what's played, for checking the mix)
window.__audio = { ctx: () => ctx, R: () => R, buf, out: () => out };
