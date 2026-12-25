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
import { portal } from './portal.js';

const C = 343;   // the speed of sound (m/s): far explosions come late, passing jets drop in pitch
const FILES = ['roar', 'whine', 'start', 'spoolup', 'spooldown', 'fire', 'flyby', 'boom1', 'boom2', 'boom3', 'boom4', 'launch', 'flare', 'clank', 'iron1', 'iron2', 'gun', 'cannon', 'bleep', 'click', 'kaching', 'crash2', 'rifle', 'prop', 'rotor', 'squeal'];
const LOOPS = new Set(['roar', 'whine', 'gun', 'fire', 'prop', 'rotor', 'squeal']);
// what flies on propellers: its own recording in place of the jet roar (tools/sound/prop.py), how fast it's played and how
// loud; none of these ever gets the jet flyby (their own blades carry a pass)
const PROPS = { Bomber: { name: 'prop', rate: 1, gain: 1.6 }, Tiltrotor: { name: 'prop', rate: 0.86, gain: 1.6 }, Helicopter: { name: 'rotor', rate: 1, gain: 1.9 } };
const AC = window.AudioContext || window.webkitAudioContext;
let ctx = null, out = null;
const buf = {};
let noise = null;

// (the site's own mute wins over everything set in the game: portal.js)
function vol() { return portal.muted ? 0 : Math.max(0, Math.min(1, settings.volume ?? 0.8)); }
// three groups under the master volume, each its own slider (settings volFx / volEng / volUi, 0..1): explosions and
// weapons (everything placed in the world but engines), engines (ours, the enemies', flybys, the airflow), UI (menu
// clicks, buying, the lock tone, the missile warning)
const BUS = { fx: 'volFx', eng: 'volEng', ui: 'volUi' }, bus = {};
const busVol = (k) => Math.max(0, Math.min(1, settings[BUS[k]] ?? 1));
const ENG = new Set(['start', 'spoolup', 'spooldown', 'flyby']), UI = new Set(['click', 'kaching', 'bleep']);
const busOf = (name) => ENG.has(name) ? 'eng' : UI.has(name) ? 'ui' : 'fx';
function ensure() {
  if (ctx || !AC) return ctx;
  try { ctx = new AC(); } catch (e) { return null; }
  const comp = ctx.createDynamicsCompressor();       // (many explosions at once never clip)
  comp.threshold.value = -14; comp.knee.value = 12; comp.ratio.value = 6; comp.attack.value = 0.004; comp.release.value = 0.25;
  out = ctx.createGain(); out.gain.value = vol();
  out.connect(comp); comp.connect(ctx.destination);
  for (const k in BUS) { bus[k] = ctx.createGain(); bus[k].gain.value = busVol(k); bus[k].connect(out); }
  onHalt(on => { if (!ctx) return; if (on) ctx.suspend(); else if (started) ctx.resume(); });
  // white noise (the airflow)
  noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const n = noise.getChannelData(0); for (let i = 0; i < n.length; i++) n[i] = Math.random() * 2 - 1;
  for (const f of FILES) fetch(`sounds/${f}.mp3`).then(r => r.ok ? r.arrayBuffer() : Promise.reject(r.status))
    .then(a => new Promise((res, rej) => ctx.decodeAudioData(a, res, rej)))
    .then(b => { buf[f] = LOOPS.has(f) ? loopify(b, f === 'squeal' ? 1.2 : 0.35) : b; }).catch(e => console.warn('sound', f, e));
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
portal.onMute(() => { if (ctx && out) out.gain.setTargetAtTime(vol(), ctx.currentTime, 0.02); });
let started = false;
function unlock() { if (!ensure()) return; started = true; if (!halt.on && ctx.state !== 'running') ctx.resume(); }
ensure();

// ---- placing a sound: the camera hears it
const L = { pos: { x: 0, y: 0, z: 0 }, vel: { x: 0, y: 0, z: 0 }, right: { x: 1, y: 0, z: 0 } };
const _d = { x: 0, y: 0, z: 0 };
function rel(p) { _d.x = p.x - L.pos.x; _d.y = p.y - L.pos.y; _d.z = p.z - L.pos.z; return Math.hypot(_d.x, _d.y, _d.z); }
const distGain = (d, ref, roll = 1) => (ref / Math.max(ref, d)) ** roll;   // (roll < 1: carries further)
const dull = (d, k = 900) => Math.max(260, Math.min(18000, 18000 * Math.exp(-d / k)));    // (the air takes the high end first)
function panOf(d) { return d < 1 ? 0 : Math.max(-0.85, Math.min(0.85, (_d.x * L.right.x + _d.y * L.right.y + _d.z * L.right.z) / d * 0.85)); }

// a chain for one sound: filter -> gain -> pan -> out
function chain(to = 'fx') {
  const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 18000; f.Q.value = 0.5;
  const g = ctx.createGain(), p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  f.connect(g); if (p) { g.connect(p); p.connect(bus[to]); } else g.connect(bus[to]);
  return { f, g, p, in: f };
}
function place(ch, p, ref, gain, t = 0) {
  const d = rel(p), at = ctx.currentTime;
  const set = (prm, v) => t > 0 ? prm.setTargetAtTime(v, at, t) : prm.setValueAtTime(v, at);
  set(ch.g.gain, gain * distGain(d, ref)); set(ch.f.frequency, dull(d)); if (ch.p) set(ch.p.pan, panOf(d));
  return d;
}

// ---- the run's voices
let R = null, clickT = 0;
const live = new Set();   // (every source this run started: stopped when it ends)
const shots = new Set();  // (the one-off sounds placed in the world still to be heard or playing: heard afresh when the camera cuts)
function src(name, rate = 1, loop = false) {
  const b = name === 'noise' ? noise : buf[name]; if (!b) return null;
  const s = ctx.createBufferSource(); s.buffer = b; s.loop = loop; s.playbackRate.value = rate;
  live.add(s); s.onended = () => live.delete(s);
  return s;
}
// how a jet is about to pass us: the speed between us, how long to the closest point and how close, and whether we fly much
// the same way; seen from our own jet while the camera is with it, else from the camera
function passOf(d, ac, cp) {
  const own = ac.pos.distanceTo(cp) < 400, o = own ? ac.pos : cp, v = own ? ac.vel : L.vel;
  const wx = d.vel.x - v.x, wy = d.vel.y - v.y, wz = d.vel.z - v.z, w2 = wx * wx + wy * wy + wz * wz; if (w2 < 1) return null;
  const x = d.pos.x - o.x, y = d.pos.y - o.y, z = d.pos.z - o.z, tca = -(x * wx + y * wy + z * wz) / w2;
  const vl = Math.hypot(v.x, v.y, v.z) * d.vel.length();
  return { w: Math.sqrt(w2), tca, dca: Math.hypot(x + wx * tca, y + wy * tca, z + wz * tca), along: vl > 1 && (d.vel.x * v.x + d.vel.y * v.y + d.vel.z * v.z) / vl > 0.7 };
}
// a sound once, at p (or on us: p null): delayed by its distance, as loud and dull as that distance makes it
function once(name, p, { ref = 40, gain = 1, rate = 1, dur = 0, offset = 0, delay = true, maxD = 9000, roll = 1, air = 900, hp = 0, peak = 0, lp = 0 } = {}) {
  if (!ctx || !R || !buf[name]) return;
  const d = p ? rel(p) : 0; if (d > maxD) return;
  const s = src(name, rate); if (!s) return;
  const ch = chain(busOf(name));
  ch.g.gain.value = gain * (p ? distGain(d, ref, roll) : 1); ch.f.frequency.value = p ? dull(d, air) : 18000; if (ch.p && p) ch.p.pan.value = panOf(d);
  // (hp: a high-pass to dry it up (Hz); peak: a presence lift at 3.2 kHz (dB) for bite)
  let n = s;
  if (hp) { const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp; n.connect(f); n = f; }
  if (lp) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lp; f.Q.value = 0.5; n.connect(f); n = f; }
  if (peak) { const f = ctx.createBiquadFilter(); f.type = 'peaking'; f.frequency.value = 3200; f.Q.value = 0.9; f.gain.value = peak; n.connect(f); n = f; }
  n.connect(ch.in);
  const t0 = ctx.currentTime + (p && delay ? Math.min(5, d / C) : 0);
  s.start(t0, offset);
  if (dur > 0) { ch.g.gain.setValueAtTime(ch.g.gain.value, t0 + dur * 0.6); ch.g.gain.linearRampToValueAtTime(0, t0 + dur); s.stop(t0 + dur + 0.02); }
  const shot = p && { s, ch, t0, d, p: { x: p.x, y: p.y, z: p.z }, again: (q) => once(name, q, arguments[2]), gain: (dd) => { if (dur > 0) return false; ch.g.gain.setTargetAtTime(gain * distGain(dd, ref, roll), ctx.currentTime, 0.03); ch.f.frequency.setTargetAtTime(dull(dd, air), ctx.currentTime, 0.03); if (ch.p) ch.p.pan.setTargetAtTime(panOf(dd), ctx.currentTime, 0.03); return true; } };
  if (shot) shots.add(shot);
  s.addEventListener('ended', () => { shots.delete(shot); try { ch.g.disconnect(); ch.p?.disconnect(); } catch (e) { } });
  return { s, ch };
}
// one low thump: a sine falling 95 -> 38 Hz, a sharp attack and a ~0.45 s decay
function thump(p, ref, gain) {
  if (!ctx || !R) return;
  const d = rel(p); if (d > 9000) return;
  const o = ctx.createOscillator(), ch = chain(); o.type = 'sine'; o.connect(ch.in);
  ch.f.frequency.value = dull(d); if (ch.p) ch.p.pan.value = panOf(d);
  const g = gain * distGain(d, ref), t0 = ctx.currentTime + Math.min(5, d / C);
  o.frequency.setValueAtTime(95, t0); o.frequency.exponentialRampToValueAtTime(38, t0 + 0.35);
  ch.g.gain.setValueAtTime(0, t0); ch.g.gain.linearRampToValueAtTime(g, t0 + 0.012); ch.g.gain.exponentialRampToValueAtTime(Math.max(1e-4, g * 0.002), t0 + 0.5);
  const shot = { s: o, ch, t0, d, p: { x: p.x, y: p.y, z: p.z }, again: (q) => thump(q, ref, gain) }; shots.add(shot);
  o.start(t0); o.stop(t0 + 0.55); live.add(o); o.onended = () => { shots.delete(shot); live.delete(o); try { ch.g.disconnect(); ch.p?.disconnect(); } catch (e) { } };
}
// a rocket motor's burn, dry and low: noise played slower, through a high-pass, a low-mid lift and a low-pass (a roar,
// not a hiss), a quick attack, held, then let go
function motor(p, ref, gain, len, { rate = 0.62, low = 240, mid = 850, top = 2600 } = {}) {
  if (!ctx || !R || !noise) return;
  const d = rel(p); if (d > 9000) return;
  const s = src('noise', rate * (0.92 + Math.random() * 0.16)), ch = chain(), hp = ctx.createBiquadFilter(), pk = ctx.createBiquadFilter(), lo = ctx.createBiquadFilter();
  hp.type = 'highpass'; hp.frequency.value = low; pk.type = 'peaking'; pk.frequency.value = mid; pk.Q.value = 0.7; pk.gain.value = 5;
  lo.type = 'lowshelf'; lo.frequency.value = 220; lo.gain.value = 4;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = top; lp.Q.value = 0.5;   // (the hiss on top taken off)
  s.connect(hp); hp.connect(pk); pk.connect(lp); lp.connect(lo); lo.connect(ch.in);
  ch.f.frequency.value = dull(d); if (ch.p) ch.p.pan.value = panOf(d);
  const g = gain * 0.35 * distGain(d, ref), t0 = ctx.currentTime + Math.min(5, d / C);
  ch.g.gain.setValueAtTime(0, t0); ch.g.gain.linearRampToValueAtTime(g, t0 + 0.02); ch.g.gain.setValueAtTime(g * 0.8, t0 + len * 0.55); ch.g.gain.linearRampToValueAtTime(0, t0 + len);
  s.start(t0); s.stop(t0 + len + 0.05);
  const shot = { s, ch, t0, d, p: { x: p.x, y: p.y, z: p.z }, again: (q) => motor(q, ref, gain, len, arguments[4]) }; shots.add(shot);
  s.addEventListener('ended', () => shots.delete(shot));
}
// a jet's engine, its recordings at their own pitch (only doppler moves it): the roar (the deep 'thoom' of the air,
// always there: most at idle and in burner), the turbine whine (more with power), and in burner a deeper rumble (the
// roar low-passed) with a faint crackle of fire in it
function engine(big = false, own = false, prop = null) {   // (prop: one of PROPS)
  const ch = chain('eng');
  const mk = (name, lp, band) => {
    const s = src(name, 1, true); if (!s) return null;
    const g = ctx.createGain(); g.gain.value = 0;
    if (lp) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lp; s.connect(f); f.connect(g); } else if (band) { band = ctx.createBiquadFilter(); band.type = 'bandpass'; band.Q.value = 4; s.connect(band); band.connect(g); } else s.connect(g);
    g.connect(ch.in); s.start(0, Math.random() * 3); return { s, g, f: band };   // (band: follows the squeal's pitch, so a pitched-down copy has no ghost of itself up high)
  };
  return { ch, big, prop, roar: mk(prop ? prop.name : 'roar'), whine: big || prop || own ? null : mk('whine'), sq: own ? mk('squeal', 0, true) : null, ab: own ? mk('roar', 380) : null, fire: own ? mk('fire') : null, own };
}
// Our turbine's squeal (Hz as heard): idle and full dry power; and where the same line is in the two spool recordings
// (file seconds, file Hz: measured by tools/sound/squeal.py). The spool-up plays at 1.6x and is let go as its line
// reaches the full-power squeal; the spool-down starts at its own pitch (the held squeal's) and quickens to 1.3x.
const SQ_IDLE = 4400, SQ_FULL = 9000;
const UP = [0.75, 2734, 1.75, 3230, 2.75, 3585, 3.75, 3994, 4.75, 4532, 5.25, 4830, 5.75, 5189, 6.25, 5706, 6.75, 6212];
const DOWN = [1, 9030, 1.25, 8548, 1.75, 7504, 2.25, 6675, 2.75, 6180, 3.25, 5663, 3.75, 5318, 4.25, 4941, 4.75, 4651, 5.25, 4371, 5.75, 4112, 6.25, 3908, 7.25, 3509, 8.75, 3046];
const UP_RATE = 1.6, UP_END = 4.3, DOWN_AT = 0.9, DOWN_RATE = 1.3, DOWN_RAMP = 2.5, DOWN_END = 7.2;
function lineAt(T, x) {
  if (x <= T[0]) return T[1];
  for (let i = 2; i < T.length; i += 2) if (x < T[i]) return T[i - 1] + (T[i + 1] - T[i - 1]) * (x - T[i - 2]) / (T[i] - T[i - 2]);
  return T[T.length - 1];
}
// the squeal's pitch this frame: with a spool recording playing, right on its line; else easing to the power's own.
// Returns how much of the recording is to be heard (it hands over to the held squeal), e.duck how far that steps back
function shaft(e, pw, v, dt) {
  const ease = (x, to, k) => x + (to - x) * Math.min(1, dt * k), t = v ? ctx.currentTime - v.t0 : 0;
  let to = SQ_IDLE + (SQ_FULL - SQ_IDLE) * pw ** 0.6, on = 1, duck = 0, k = 1.2;
  if (v && v.up) {
    v.f0 ??= e.tone || SQ_IDLE; to = Math.min(SQ_FULL, Math.max(v.f0, lineAt(UP, t * UP_RATE) * UP_RATE));   // (never down first)
    k = 8;
    on = Math.max(0, Math.min(1, (UP_END - t) / 0.9)); duck = 0.4 * on;
  } else if (v) {
    const u = Math.min(t, DOWN_RAMP), r = 1 + (DOWN_RATE - 1) * u / DOWN_RAMP, x = DOWN_AT + u + (DOWN_RATE - 1) * u * u / (2 * DOWN_RAMP) + Math.max(0, t - DOWN_RAMP) * DOWN_RATE;
    v.f0 ??= e.tone || SQ_FULL; to = Math.max(SQ_IDLE, Math.min(v.f0, lineAt(DOWN, x) * r)); k = 8;
    duck = Math.max(0, Math.min(1, (DOWN_END - 1.2 - t) / 2));
    on = Math.max(0, Math.min(1, (DOWN_END - t) / 1.5));
  }
  e.tone = ease(e.tone ?? to, to, k); e.duck = ease(e.duck || 0, duck, 4);
  return on;
}
// front: 0 heard from behind the jet (the full roar and burner), 1 from ahead of it (more whine, less roar);
// quiet: ahead of a supersonic jet (its engines can't be heard there: only the air's deep rumble)
function engineSet(e, pw, b, dop, t = 0.15, front = 0, quiet = 0) {
  const at = ctx.currentTime, set = (prm, v) => prm.setTargetAtTime(v, at, t);
  const r = (e.prop ? e.prop.rate : e.big ? 0.7 : 1) * dop, eng = (1 - quiet) * (e.prop ? e.prop.gain : 1);
  if (e.roar) { set(e.roar.g.gain, (0.1 + 0.05 * (1 - pw) + 0.04 * pw * pw + 0.16 * b) * (1 - 0.45 * front) * eng); set(e.roar.s.playbackRate, r); }
  // (the whine stays with any power setting: steady under the roar, not only while it spools)
  // (ours: the spool-up's own very high squeal, held: always there, its pitch the shaft's (e.tone, shaft() below), so it
  // carries on from where a spool recording leaves it: tools/sound/squeal.py)
  if (e.whine) { set(e.whine.g.gain, (0.09 + 0.1 * pw) * (1 - 0.25 * b) * (1 + 0.5 * front) * eng); set(e.whine.s.playbackRate, dop); }
  if (e.sq) {
    const f = e.tone || SQ_IDLE, w = Math.max(0, Math.min(1, (f - SQ_IDLE) / (SQ_FULL - SQ_IDLE)));
    set(e.sq.g.gain, (0.17 + 0.17 * w) * (1 - 0.85 * (e.duck || 0)) * (1 - 0.2 * b) * (1 + 0.5 * front) * eng);
    e.sq.s.playbackRate.setTargetAtTime(f / SQ_FULL, at, 0.04); e.sq.f.frequency.setTargetAtTime(f, at, 0.04);
  }
  if (e.ab) { set(e.ab.g.gain, (0.5 * b * (1 - 0.5 * front)) * eng + 0.04 * quiet); set(e.ab.s.playbackRate, dop); }   // (the low rumble: what's left ahead of it, faint)
  if (e.fire) { set(e.fire.g.gain, 0.08 * b * (1 - 0.6 * front) * eng); }
}
function engineStop(e, t = 0.3) {
  const at = ctx.currentTime;
  e.ch.g.gain.setTargetAtTime(0, at, t / 3);
  for (const v of [e.roar, e.whine, e.sq, e.ab, e.fire]) if (v) { try { v.s.stop(at + t); } catch (x) { } }
}

// Start of a run: what it is (the lobby has no engines) and where everything lives.
export const audio = {
  run({ camera, ac, jet, weapons, hostile, cfg, lobby }) {
    addEventListener('pointerdown', unlock, true); addEventListener('keydown', unlock, true); addEventListener('touchend', unlock, true);
    // menu and lobby buttons click (not the flight's touch controls)
    addEventListener('pointerdown', (e) => {
      const b = e.target?.closest?.('button, .tab, .card, .tile, .sp, .mode, .bar, .pk, [data-act], .arrow');
      if (b && !b.closest('#touch') && !b.disabled) audio.click();
    }, true);
    onSetting((k) => { if (!ctx) return; if (k === 'volume' && out) out.gain.setTargetAtTime(vol(), ctx.currentTime, 0.05); for (const b in BUS) if (k === BUS[b] && bus[b]) bus[b].gain.setTargetAtTime(busVol(b), ctx.currentTime, 0.05); });
    R = { camera, ac, jet, weapons, hostile, cfg, lobby, me: null, wind: null, gun: null, foes: new Map(), passes: new Map(), seen: new WeakSet(), foeGuns: [],
      lastPos: null, flareT: new Map(), rocketT: 0, hitT: 0, booms: [], fade: 1, tone: null, warn: null, warnT: 0, gunOn: false };
    onEnd(() => { for (const s of [...live]) { try { s.stop(); } catch (e) { } } live.clear(); R = null; });
  },
  click() { if (!ctx || performance.now() - (clickT || 0) < 60) return; clickT = performance.now(); once('click', null, { gain: 0.5, rate: 0.95 + Math.random() * 0.1, delay: false }); },
  buy() { once('kaching', null, { gain: 0.7, delay: false }); },
  // a ground start: the engine lights and spools up (its loops come in under it)
  // a restart within the run (spawn / revive / respawn): the lock tone, the warning, the guns' and spool's voices
  // cut at once (the engine and the rest follow the new state on the next frame)
  reset() {
    if (!R || !ctx) return; const at = ctx.currentTime;
    if (R.tone) { R.tone.g.gain.setTargetAtTime(0, at, 0.01); try { R.tone.o.stop(at + 0.05); } catch (e) { } R.tone = null; }
    if (R.gun) { R.gun.ch.g.gain.setTargetAtTime(0, at, 0.02); try { R.gun.a.stop(at + 0.1); R.gun.lo.stop(at + 0.1); } catch (e) { } R.gun = null; }
    if (R.spool) { try { R.spool.s.stop(at + 0.1); } catch (e) { } R.spool = null; }
    R.warnT = 0; R.gunOn = false;
  },
  startup() { if (!R || !ctx) return; R.fade = 0; once('start', null, { gain: 0.55, rate: 1.15 }); },
  boom(p, size) {
    if (!ctx || !R) return;
    const now = performance.now(); R.booms = R.booms.filter(t => now - t < 220); if (R.booms.length > 5) return; R.booms.push(now);
    const d = rel(p), s = Math.max(0.2, size), reach = 2500 + 4500 * Math.min(2, s);
    if (d > reach) return;
    const ref = 160 * (0.5 + s), far = { roll: s >= 1 ? 0.5 : 0.6, air: 1600 };   // (explosions carry: a kill 2 km off is still a clear thump)
    once('boom' + (1 + (Math.random() * 4 | 0)), p, { ref, gain: 3.4 * Math.sqrt(s), rate: 1.05 - 0.22 * Math.min(1.5, s) / 1.5 + Math.random() * 0.12, ...far });
    if (s >= 1.4) once('boom' + (1 + (Math.random() * 4 | 0)), p, { ref, gain: 1.6 * Math.sqrt(s), rate: 0.6 + Math.random() * 0.08, ...far });
    if (d < 1200) once('cannon', p, { ref: ref * 0.7, gain: 0.9 * Math.sqrt(s) * (1 - d / 1200), rate: 0.75 + Math.random() * 0.3 });
    if (s >= 0.8 && d < 2500) once(Math.random() < 0.5 ? 'iron1' : 'iron2', p, { ref: ref * 0.6, gain: 1.3, rate: 0.85 + Math.random() * 0.2, ...far });   // (wreckage: metal breaking)
  },
  shot(p) { once('cannon', p, { ref: 80, gain: 0.7, rate: 0.9 + Math.random() * 0.15 }); },   // (a tank's or howitzer's gun)
  hit() {                                                                                       // (rounds or a blast on us: the car crash recording)
    if (!R || performance.now() - R.hitT < 300) return; R.hitT = performance.now();
    once('crash2', null, { gain: 0.75, rate: 0.82 + Math.random() * 0.26 });   // (the impact alone; the other recording had tyres in it)
  },
  // a part torn off an airframe (ours or theirs): the iron smash, where it happened
  tear(p) { if (!R || performance.now() - (R.tearT || 0) < 150) return; R.tearT = performance.now(); once(Math.random() < 0.5 ? 'iron1' : 'iron2', p, { ref: 60, gain: 1.4, rate: 0.85 + Math.random() * 0.2, roll: 0.7, air: 1400 }); },
  sonic(p) { once('boom1', p, { ref: 60, gain: 2.6, rate: 0.85 }); once('boom3', p, { ref: 60, gain: 1.6, rate: 0.7 }); },
  // every frame: dt, whether our jet is still in one piece, and the incoming missiles' nearest distance (or null)
  // the camera cuts to somewhere else (the ending's shots): it hears from there at once. What is on its way is sent off
  // again from its new distance; what is playing takes the loudness of the new distance (or, a short one that was
  // near and now isn't, stops); the jump itself isn't a speed (it would bend every engine's pitch)
  cut() {
    if (!ctx || !R) return;
    R.camera.updateMatrixWorld();
    const cp = R.camera.getWorldPosition(new R.camera.position.constructor()), e = R.camera.matrixWorld.elements, now = ctx.currentTime;
    L.pos = cp; R.lastPos = cp.clone(); L.vel.x = L.vel.y = L.vel.z = 0; L.right = { x: e[0], y: e[1], z: e[2] };
    for (const v of [...shots]) {
      const d = rel(v.p), stop = () => { shots.delete(v); try { v.s.stop(); } catch (err) { } };
      if (v.s === R.spool?.s) continue;                       // (it follows the jet every frame)
      if (v.t0 > now + 0.02) { stop(); v.again(v.p); }
      else if (!v.gain?.(d) && d > v.d * 2) stop();
    }
  },
  // over: the mission is over (no lock tone, no missile warning over the ending's shots)
  frame(dt, { dead = false, threat = null, over = false } = {}) {
    if (!ctx || !R || dt <= 0) return;
    const { camera, ac, weapons, hostile } = R, S = weapons.S;
    camera.updateMatrixWorld();
    const cp = camera.getWorldPosition(new camera.position.constructor());
    if (R.lastPos && R.lastPos.distanceTo(cp) > 60 + 1500 * dt) this.cut();   // (a jump: a cut)
    if (R.lastPos) { const k = Math.min(1, dt * 2); L.vel.x += ((cp.x - R.lastPos.x) / dt - L.vel.x) * k; L.vel.y += ((cp.y - R.lastPos.y) / dt - L.vel.y) * k; L.vel.z += ((cp.z - R.lastPos.z) / dt - L.vel.z) * k; }
    R.lastPos = cp.clone(); L.pos = cp;
    const e = camera.matrixWorld.elements; L.right = { x: e[0], y: e[1], z: e[2] };
    const dop = (p, v) => {                       // (the pitch a moving source is heard at, by the camera's own motion too)
      const d = rel(p); if (d < 1) return 1;
      const ux = -_d.x / d, uy = -_d.y / d, uz = -_d.z / d;          // from the source to us
      const vs = v.x * ux + v.y * uy + v.z * uz, vl = L.vel.x * ux + L.vel.y * uy + L.vel.z * uz;
      const k = (C - vl) / Math.max(40, C - vs);
      return Math.max(0.85, Math.min(1.2, 1 + (k - 1) * 0.5));   // (gentle: half the real shift, never a swoop)
    };
    if (R.lobby) return;

    // our engine (gone with the jet), the airflow over it, our gun
    const alive = !dead;
    if (alive && !R.me && buf.roar) R.me = engine(false, true);
    if (R.me) {
      if (!alive) { engineStop(R.me, 1.2); R.me = null; }
      else {
        R.fade = Math.min(1, R.fade + dt / 7);
        const pw = Math.max(0, Math.min(1, ac.engine ?? ac.throttle ?? 0)), b = Math.max(0, Math.min(1, ((ac.engine ?? 0) - 1) / 0.1));
        // no doppler on our own jet (the camera's every move would bend it): where the camera is decides the mix
        const fx = ac.quat ? (() => { const q = ac.quat, x = 2 * (q.x * q.z + q.w * q.y), y = 2 * (q.y * q.z - q.w * q.x), z = 1 - 2 * (q.x * q.x + q.y * q.y); return { x, y, z }; })() : { x: 0, y: 0, z: 1 };
        const dj = rel(ac.pos), asp = dj < 1 ? -1 : -(_d.x * fx.x + _d.y * fx.y + _d.z * fx.z) / dj;   // (+1: the camera dead ahead)
        const front = Math.max(0, Math.min(1, (asp + 0.2) / 0.8)), mach = ac.t?.mach || 0;
        const quiet = mach > 1 ? Math.max(0, Math.min(1, (asp - Math.cos(Math.asin(1 / mach))) / 0.15 + 0.5)) : 0;   // (ahead of its Mach cone)
        R.quiet = (R.quiet ?? quiet) + (quiet - (R.quiet ?? quiet)) * Math.min(1, dt * 3);
        const heard = shaft(R.me, pw, R.spool, dt);
        engineSet(R.me, pw, b, 1, 0.15, front, R.quiet);
        place(R.me.ch, ac.pos, 30, 0.75 * R.fade, 0.05);
        // the engine's own rise and fall (the start-up recordings' spool), laid over a big throttle move
        const th = Math.min(1, ac.throttle ?? 0), now = ctx.currentTime;
        R.thLo = Math.min(R.thLo ?? th, th); R.thHi = Math.max(R.thHi ?? th, th);
        // (one at a time: a new one, or the throttle going back the other way, fades the one playing out at once)
        const cut = () => { const v = R.spool; if (!v) return; R.spool = null; const at = ctx.currentTime;
          v.ch.g.gain.cancelScheduledValues(at); v.ch.g.gain.setValueAtTime(v.ch.g.gain.value, at); v.ch.g.gain.linearRampToValueAtTime(0, at + 0.25); try { v.s.stop(at + 0.3); } catch (e) { } };
        if (R.spool && ((R.spool.up && th < 0.6) || (!R.spool.up && th > 0.55) || now > R.spool.end)) cut();
        if (th > 0.85 && R.thLo < 0.45 && now > (R.spoolT || 0)) { cut(); const v = once('spoolup', ac.pos, { ref: 30, gain: 0.5, delay: false, rate: UP_RATE }); if (v) R.spool = { ...v, up: true, t0: now, end: now + UP_END }; R.spoolT = now + 1; R.thLo = R.thHi = th; }
        else if (th < 0.35 && R.thHi > 0.8 && now > (R.spoolT || 0)) { cut(); const v = once('spooldown', ac.pos, { ref: 30, gain: 0.45, delay: false, offset: DOWN_AT }); if (v) { R.spool = { ...v, up: false, t0: now, end: now + DOWN_END }; v.s.playbackRate.setValueAtTime(1, now); v.s.playbackRate.linearRampToValueAtTime(DOWN_RATE, now + DOWN_RAMP); } R.spoolT = now + 1; R.thLo = R.thHi = th; }
        if (R.spool) place(R.spool.ch, ac.pos, 30, (R.spool.up ? 0.5 : 0.45) * heard, 0.05);
        R.thLo += (th - R.thLo) * Math.min(1, dt / 3); R.thHi += (th - R.thHi) * Math.min(1, dt / 3);   // (a slow move doesn't count)
      }
    }
    const ias = ac.t?.ias || 0, wd = rel(ac.pos), near = wd < 150;
    if (!R.wind && noise) { const s = src('noise', 1, true), f = ctx.createBiquadFilter(), g = ctx.createGain(); f.type = 'bandpass'; f.Q.value = 0.6; g.gain.value = 0; s.connect(f); f.connect(g); g.connect(bus.eng); s.start(); R.wind = { s, f, g }; }
    if (R.wind) {
      const drag = 0.5 * (ac.airbrake || 0) + 0.3 * (ac.gear || 0), aoa = Math.min(1, Math.abs(ac.t?.aoa || 0) / 25);
      const w = alive && near && !ac.onGround ? Math.min(0.12, 0.08 * (ias / 220) ** 2 * (1 + drag + 0.6 * aoa)) * (1 - 0.9 * (R.quiet || 0)) * distGain(wd, 40) : 0;   // (ahead of a supersonic jet: hushed)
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
      R.gun = { ch, a, lo, gg }; R.rifT = 0;
    }
    if (R.gun) {
      if (R.gunT <= 0) { const at = ctx.currentTime; R.gun.ch.g.gain.setTargetAtTime(0, at, 0.03); R.gun.a.stop(at + 0.15); R.gun.lo.stop(at + 0.15); R.gun = null; }
      else {
        const d = rel(ac.pos); R.gun.ch.g.gain.setTargetAtTime(R.gun.gg * distGain(d, 30), ctx.currentTime, 0.02); R.gun.ch.f.frequency.setTargetAtTime(dull(d), ctx.currentTime, 0.05);
        // a 30 mm gun's edge: a faint rapid crack of single shots under the roar (the rifle recording, lower)
        if ((R.cfg?.gunDamage || 1) >= 2.5 && buf.rifle) {
          R.rifT -= dt;
          if (R.rifT <= 0) { once('rifle', ac.pos, { ref: 30, gain: 0.2, rate: 0.7 + Math.random() * 0.08, delay: false }); R.rifT = Math.max(0, R.rifT) + 1 / Math.min(22, R.cfg?.gunRate || 25); }
        }
      }
    }

    // the enemy jets: the nearest few heard, each where it is, with doppler; a close pass gets the flyby
    const drones = weapons.friends?.length ? weapons.drones.concat(weapons.friends) : weapons.drones || [], want = [];
    for (const d of drones) {
      if (!d.alive || d.falling || d.gone || d.wait || d.parked || !d.obj?.visible) continue;
      const big = /Bomber|Radar/.test(d.def?.label || ''), r = rel(d.pos);
      if (r < (big ? 9000 : 6000)) want.push([d, r, big, PROPS[d.def?.label] || null]);
    }
    want.sort((a, b) => a[1] - b[1]); want.length = Math.min(want.length, 5);
    const keep = new Set(want.map(w => w[0]));
    for (const [d, e2] of R.foes) if (!keep.has(d)) { engineStop(e2); R.foes.delete(d); }
    for (const [d, r, big, prop] of want) {
      let e2 = R.foes.get(d);
      if (!e2) { if (!buf.roar || (prop && !buf[prop.name])) continue; e2 = engine(big, false, prop); R.foes.set(d, e2); }
      const pass = R.passes.get(d), duck = pass && !pass.off && ctx.currentTime < pass.end ? 0.35 : 1;
      engineSet(e2, 0.85, 0, dop(d.pos, d.vel));
      place(e2.ch, d.pos, big ? 260 : 150, (big ? 2 : 1.7) * duck, 0.06);
      // a real pass: it goes by us fast (crossing, head-on, or one overtaking the other with a big difference in speed), its
      // loudest moment timed onto the closest point. Judged by our jet's own way, not the camera's (a view swinging round in a
      // turn read as a jet rushing past), once per pass (again only once it has been well away), and checked every frame until
      // the closest point: a pass that isn't coming any more is dropped (below)
      const P = passOf(d, ac, cp);
      if (P && P.w > (P.along ? 150 : 110) && P.tca > 0 && P.tca < 2.6 && P.dca < 450 && !pass && buf.flyby && !prop) {   // (no jet flyby for anything on propellers)
        // (sped up to the jet's pace, faster the faster the pass; its loudest moment is 3.7 s into the clip)
        const rate = big ? 0.85 : Math.min(1.45, 1.1 + P.w / 1200), s = src('flyby', rate), ch = chain(); s.connect(ch.in);
        const off = Math.max(0, 3.7 - P.tca * rate); s.start(0, off);
        R.passes.set(d, { s, ch, at: ctx.currentTime + P.tca, end: ctx.currentTime + (12.9 - off) / rate - 4, g: (big ? 4 : 3.4) * (P.dca < 250 ? 1 : 0.75) });
        s.onended = () => { live.delete(s); try { ch.g.disconnect(); ch.p?.disconnect(); } catch (x) { } };
      }
    }
    for (const [d, p] of R.passes) {
      const now = ctx.currentTime;
      if (now > p.end && (!d.alive || d.pos.distanceTo(ac.pos) > 1500 || now > p.end + 12)) { R.passes.delete(d); continue; }
      if (p.off) continue;
      if (!p.by) {
        const P = d.alive ? passOf(d, ac, cp) : null, left = p.at - now;
        if (left < 0.12) { p.by = true; if (d.alive && d.vel.length() > 320) once('boom1', d.pos, { ref: 120, gain: 2.4, rate: 0.9, roll: 0.6 }); }   // (a supersonic pass, as it goes by)
        else if (!P || P.w < 90 || P.dca > 700 || P.tca <= 0 || P.tca > left + 1) { p.off = true; p.ch.g.gain.setTargetAtTime(0, now, 0.08); p.s.stop(now + 0.5); p.end = now; continue; }   // (it turned away, or we did: no pass after all)
      }
      if (!d.alive) continue;
      place(p.ch, d.pos, 120, p.g, 0.05);
    }

    // launches, flares, bombs: each new one heard once where it left
    for (const m of S.missiles) {
      if (R.seen.has(m)) continue; R.seen.add(m);
      // (every launch at its own pitch, with a deep thump under it for weight: one of the booms, quieter; a SAM's bigger)
      const big = m.kind === 'sam' || m.kind === 'heavy', at = m.owner === 'enemy' ? { ref: big ? 120 : 70, gain: big ? 1.3 : 0.9 } : { ref: 30, gain: 0.75 };
      // (the recording's first hit only: it has a second ~0.49 s in, so it's cut by 0.45 s and the dry motor carries on;
      // the bass a single synthesised thump: the sonic boom clips are double booms by nature)
      once('launch', m.p, { ...at, dur: 0.45, hp: 200, peak: 4, rate: 0.9 });
      motor(m.p, at.ref, at.gain * (big ? 0.9 : 0.7), big ? 1.6 : 1.1);
      thump(m.p, at.ref, at.gain * (big ? 1.1 : 0.8));
    }
    for (const r of S.rocketsInFlight || []) {
      if (R.seen.has(r)) continue; R.seen.add(r);
      const t = performance.now(); if (!r.foe && t - R.rocketT < 50) continue; if (!r.foe) R.rocketT = t;
      once('launch', r.o || r.p, { ref: r.foe ? 70 : 30, gain: r.foe ? 0.8 : 0.65, dur: 0.75, rate: 0.78 + Math.random() * 0.06, hp: 70, lp: 2200 });   // (lower and softer: no bright click)
    }
    for (const b of S.bombs || []) { if (R.seen.has(b)) continue; R.seen.add(b); once('clank', b.obj?.position || ac.pos, { ref: 30, gain: 0.3, rate: 0.85 + Math.random() * 0.25 }); }
    for (const f of hostile?.flares || []) {
      if (R.seen.has(f)) continue; R.seen.add(f);
      const p = f.pos || f.p; if (!p) continue;
      // (a pair: one pop for both)
      let dup = false; const t = performance.now();
      for (const [q, at] of R.flareT) { if (t - at > 120) R.flareT.delete(q); else if (Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) < 40) dup = true; }
      if (dup) continue; R.flareT.set(p.clone ? p.clone() : p, t);
      // (a sharp crack, the pop, a kick of bass and a short burning fizz after it)
      once('rifle', p, { ref: 30, gain: 0.5, rate: 0.55 + Math.random() * 0.08, hp: 180 });
      once('flare', p, { ref: 30, gain: 0.8, peak: 7 });
      thump(p, 30, 0.4);
      motor(p, 30, 0.4, 0.45, { rate: 1, low: 900, mid: 2200, top: 6000 });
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

    // the lock tone: a steady high tone once a lockable weapon is locked (nothing while it builds)
    const lockable = S.sel && S.sel !== 'gun' && S.sel !== 'rocket' && !(S.sel === 'bomb' && !S.guided);
    const locked = alive && !over && lockable && S.seeker && S.lock >= S.lockTime;
    if (locked && !R.tone) {
      const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'square'; o.frequency.value = 1750; g.gain.value = 0;
      g.gain.setTargetAtTime(0.028, ctx.currentTime, 0.01); o.connect(g); g.connect(bus.ui); o.start(); live.add(o); o.onended = () => live.delete(o); R.tone = { o, g };
    }
    if (R.tone && !locked) { const at = ctx.currentTime; R.tone.g.gain.setTargetAtTime(0, at, 0.015); R.tone.o.stop(at + 0.08); R.tone = null; }
    // (two rhythms: a missile still far off, a faint slow steady beep; inside 2.5 km quick loud beeps, quicker still
    // inside 1 km)
    if (alive && !over && threat != null) {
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
