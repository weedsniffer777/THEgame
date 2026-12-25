import * as THREE from 'three';
import { bandArea } from './area.js';
import { fighterAI } from './fighters.js';

// Mission 3: the air battle over the GORGE (terrain/ticino): no ground targets, only enemy aircraft. We come in from the
// west along the big valley; ahead, formations patrol over it at 3.5-4.5 km (above every peak): fighters and
// light fighters (the escort's F-5 in its camo, flown as a fighter, with flares) in pairs, each formation circling its
// post with its wingmen in their slots until we come near (tune spot), then breaking to fight. Once enough of them are
// down (wave2.after) a second wave comes in from the far end: three heavy fighters (the Su-30) that
// fire heat seekers at us from any side. Won once the second wave is in and every enemy aircraft is down.
export const AIRBATTLE = {
  map: 'ticino',
  heading: 90,                                             // (east, along the valley)
  start: { x: -13000, z: 2000, alt: 3200, speed: 220 },
  area: { from: -6000, to: 28500, half: 10500, lim: 19600 },
  // the first wave's formations: [type, how many, x, z, height (m), circle radius (m)]; the first of each leads
  wave1: [
    ['fighter', 2, -7000, 1500, 3600, 2200],
    ['light', 2, -2500, -3500, 4200, 2600],
    ['fighter', 2, 1500, 5500, 3900, 2400],
    ['light', 2, 5000, -500, 4500, 2800],
    ['fighter', 2, 9500, 3000, 4100, 2600],
  ],
  // the second wave: once `after` of the first is down, from the far end at `alt`, in pairs straight at us
  wave2: { after: 0.6, gap: 4, from: [13500, 1500], alt: 4800, groups: [['heavy', 3]] },
  // (wingmen: out to the side and a little back and up from their leader, by their place in it)
  slot: (i) => [(i % 2 ? 1 : -1) * (180 + 120 * Math.floor((i - 1) / 2)), 140 + 90 * Math.floor((i - 1) / 2), 25],
  fighterTune: { react: [0.75, 1.3], g: 6.5, dmg: 0.6, spot: 6000 },
  lightTune: { g: 7.5, g0: 9, rollRate: 4.2, accel: 20, vMax: 300, mach: [0.92, 1.2], speed: [220, 285], react: [0.55, 1.0], spot: 6500, dmg: 0.6, evadeRange: 3000,
    missileOn: true, anyAspect: true, missiles: 2, mslRange: [1500, 6000], mslCone: 0.3, mslGap: 10 },   // (heat seekers, the two it carries)
  heavyTune: { g: 8, g0: 9.5, rollRate: 4.4, accel: 22, vMax: 320, mach: [0.95, 1.5], speed: [230, 300], react: [0.55, 1.0], spot: 18000, dmg: 0.7,
    missileOn: true, anyAspect: true, missiles: 4, mslRange: [2500, 14000], mslKind: 'long', mslCone: 0.3, mslGap: 10 },
};

// The fighter sweep (mode 'mission8', Mission 4 in the lobby): plain fighters, cannon only, in pairs over the SUMMIT's
// long valley (terrain/zermatt), the first of them over the valley's head, the last over its mouth, then a last pair in
// from the far end. We come in from the north-east, high over the valley floor. Won once every one is down. A config of
// the air battle's module (the F-16's debut: its first real use of long-range missiles)
export const SWEEP = {
  map: 'zermatt',
  heading: 207,                                            // (down the valley, to the SSW)
  start: { x: 9500, z: -12500, alt: 3600, speed: 230 },
  area: { from: -2000, to: 33000, half: 9000, lim: 19600 },
  wave1: [
    ['fighter', 2, 3800, -4800, 4300, 2200],
    ['fighter', 2, 2200, 1500, 4900, 2400],
    ['fighter', 2, 1400, 7500, 5000, 2400],
    ['fighter', 2, -500, 12500, 4600, 2200],
  ],
  wave2: { after: 0.7, gap: 4, from: [-1500, 16500], alt: 4800, groups: [['fighter', 2]] },
  slot: AIRBATTLE.slot,
  fighterTune: { react: [0.75, 1.3], g: 6.5, dmg: 0.6, spot: 6500 },
  lightTune: AIRBATTLE.lightTune, heavyTune: AIRBATTLE.heavyTune,
};

// Mission 15 (mode 'mission16'): the two stealth fighters over the COAST's open sea at dawn (the F-35 first, the F-22
// further out), dark, quick and full of flares. Past `stealth` metres from us (config of their type, main.js) they're only
// a faint mark that can't be locked (weapons.js d.faint): get close. Won once both are down. The air battle's module again
export const STEALTH = {
  map: 'coast',
  heading: 170,                                            // (out from the shore, to sea)
  start: { x: -3500, z: 2500, alt: 3400, speed: 230 },
  areaPoly: [[-17000, -4000], [15000, -4000], [15000, 28000], [-17000, 28000]],
  wave1: [
    ['stealth', 1, -3500, 13500, 4000, 2000],
    ['stealth', 1, 3500, 16500, 4800, 2400],
  ],
  wave2: null,
  slot: AIRBATTLE.slot,
  fighterTune: AIRBATTLE.fighterTune, lightTune: AIRBATTLE.lightTune, heavyTune: AIRBATTLE.heavyTune,
  // (both come for us from the start, whatever we fly (seesAll), and fight at missile range: standoff)
  stealthTune: { g: 9, g0: 10.5, rollRate: 6, accel: 30, vMax: 360, mach: [1.08, 1.6], speed: [235, 315], react: [0.35, 0.7], loopChance: 0.02, spot: 24000, seesAll: true, dmg: 0.35, evadeRange: 3600,
    standoff: [1800, 6500], turnIn: 4, share: 5, eager: 4, evadeT: 2.5, nerve: 8, corner: 205, dogfight: 185,   // (nerve: s after a break before it breaks from another missile: it trusts its flares and presses on; corner: the speed it turns at)
    missileOn: true, anyAspect: true, missiles: 6, mslRange: [900, 6000], mslKind: 'long', mslCone: 0.4, mslGap: 7 },
};

// Mission 3 (mode 'mission7'): the radar plane over the GLACIER (terrain/jungfrau). It circles high over the
// middle of the map (contrails from all four engines) with two light fighters (the F-16, in its grey, with heat
// seekers it fires at us, and flares) in their slots beside it; they turn on us as we close in. Won once the
// radar plane is down (its escorts needn't be).
export const SURVEIL = {
  map: 'jungfrau',
  heading: 90,
  start: { x: -2500, z: 1000, alt: 3500, speed: 230 },   // (~2.5 km short of the radar plane's circle, well under it; ~1 km over the ridges on the way in (~2.4 km))
  area: { from: -6000, to: 30000, half: 13000, lim: 19600 },
  // [type, how many, x, z, height (m), circle radius (m), its escorts [type, how many]]
  wave1: [['awacs', 1, 5000, 1000, 9200, 5000, ['light', 2]]],
  wave2: null,
  startA: 0,                                               // (the radar plane starts on the east of its circle, as the briefing draws it)
  win: 'awacs',                                            // (won once every one of these is down)
  respawn: { type: 'light', spares: 8, delay: 10, dist: 11000 },   // (an escort down: another in from ~11 km beyond the plane, 10 s on, until it falls)
  slot: (i) => [(i % 2 ? 1 : -1) * 320, 260, 120],
  awacsTune: { speed: 175, bank: 0.3 },
  lightTune: { g: 7.5, g0: 9, rollRate: 4.2, accel: 20, vMax: 330, mach: [0.95, 1.5], speed: [220, 300], react: [0.55, 1.0], spot: 20000, dmg: 0.6, evadeRange: 3000,
    leash: 25000, guardSpot: 20000, missileOn: true, anyAspect: true, missiles: 4, mslRange: [2500, 14000], mslKind: 'long', mslCone: 0.3, mslGap: 10 },   // (after us from ~11 nm out, of themselves or their charge)
};
// the lobby's FLARES TUTORIAL ('basic3'): the flare lesson alone, two light fighters ahead of us on the same map, no radar
// plane; won once it's down
// (the two fighters start where the radar plane's escorts do on Mission 5, at its height on its circle, so the lesson
// plays out at the same distance and on the same track as the first time)
export const SURVEIL_BASIC = { ...SURVEIL, wave1: [['light', 2, 5000, 1000, 9200, 5000]], win: 'light', respawn: null, startA: 0 };

// how many of each it needs (main.js: the roster)
export function airRoster(M) {
  const n = { fighter: 0, light: 0, heavy: 0, awacs: 0, stealth: 0 };
  for (const [t, k, , , , , E] of M.wave1) { n[t] += k; if (E) n[E[0]] += E[1] * k; }
  for (const [t, k] of M.wave2?.groups || []) n[t] += k;
  if (M.respawn) n[M.respawn.type] += M.respawn.spares;   // (kept hidden: the reinforcements, not on the briefing)
  return n;
}

// a big aircraft that only circles its post, level, gently banked (the radar plane): weapons.js drone.ai
export function circleAI(terrain, T) {
  return {
    place(d) {
      const P = d.post, a = P.a ?? Math.random() * Math.PI * 2;
      d.fs = { a, dir: 1 };
      d.pos.set(P.x + Math.cos(a) * P.r, Math.max(P.y, terrain.heightAt(P.x, P.z) + 2500), P.z + Math.sin(a) * P.r);
      d.vel.set(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(T.speed);
      d.obj.position.copy(d.pos);
    },
    step(d, dt) {
      const P = d.post, s = d.fs; if (!s) return this.place(d);
      s.a += dt * T.speed / P.r * s.dir;
      const y = Math.max(P.y, terrain.heightAt(P.x, P.z) + 2500), fwd = new THREE.Vector3(-Math.sin(s.a) * s.dir, 0, Math.cos(s.a) * s.dir);
      const p = new THREE.Vector3(P.x + Math.cos(s.a) * P.r, y, P.z + Math.sin(s.a) * P.r);
      d.vel.subVectors(p, d.pos).divideScalar(Math.max(dt, 1e-3)); if (d.vel.lengthSq() > 4 * T.speed * T.speed) d.vel.copy(fwd).multiplyScalar(T.speed);
      d.pos.copy(p);
      const fx = d.dmg.effects(), m = new THREE.Matrix4().lookAt(new THREE.Vector3(), fwd.clone().negate(), new THREE.Vector3(0, 1, 0));
      d.obj.quaternion.setFromRotationMatrix(m).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -T.bank * s.dir + (fx.wobble || 0) * 0.25 * Math.sin(d.age * 1.8)));
      d.obj.position.copy(d.pos);
    },
  };
}

export function airLayout(M) {
  const area = M.areaPoly || bandArea([M.start.x, M.start.z], M.heading, M.area.from, M.area.to, M.area.half, M.area.lim);
  return { area, start: [M.start.x, M.start.z] };
}

export function createAirBattle({ weapons, ac, rig, terrain, hostile, M }) {
  const { area } = airLayout(M), S = weapons.S, drones = weapons.drones;
  const ais = { fighter: fighterAI({ ac, terrain, hostile, area, S, tune: M.fighterTune }), light: fighterAI({ ac, terrain, hostile, area, S, tune: M.lightTune }), heavy: fighterAI({ ac, terrain, hostile, area, S, tune: M.heavyTune }),
    stealth: M.stealthTune ? fighterAI({ ac, terrain, hostile, area, S, tune: M.stealthTune }) : null, awacs: M.awacsTune ? circleAI(terrain, M.awacsTune) : null };
  const state = { t: 0, sent: false, ready: 0, done: false, doneT: 0, escaped: false };
  const down = (d) => !d.alive || d.falling || d.gone;
  const role = (d) => d.obj.userData.role;
  let first = [], second = [], reserve = [], guards = [];
  const hide = (d) => { d.wait = true; d.hidden = d.noLock = true; d.obj.visible = false; d.pos.set(M.start.x, 15000 + Math.random() * 500, M.start.z); d.obj.position.copy(d.pos); };
  // (a wingman in its slot behind its leader, facing its way)
  const toSlot = (d, L) => {
    const f = L.fs?.fwd || (L.vel.lengthSq() > 1 ? L.vel.clone().setY(0).normalize() : new THREE.Vector3(1, 0, 0)), fx = f.x, fz = f.z, n = Math.hypot(fx, fz) || 1, ux = fx / n, uz = fz / n, [sd, bk, up] = d.slot;
    d.pos.set(L.pos.x - ux * bk - uz * sd, L.pos.y + up, L.pos.z - uz * bk + ux * sd);
    if (d.fs) { d.fs.fwd.copy(f); d.fs.speed = L.fs?.speed ?? Math.max(180, L.vel.length()); d.vel.copy(d.fs.fwd).multiplyScalar(d.fs.speed); d.fs.mode = 'escort'; }
    d.obj.position.copy(d.pos);
  };

  return {
    area, state, bases: [], start: { x: M.start.x, z: M.start.z }, heading: M.heading,
    start() {
      const pool = { fighter: [], light: [], heavy: [], awacs: [], stealth: [] };
      for (const d of drones) { const r = role(d); d.ai = ais[r] || ais.fighter; d.guard = null; d.slot = null; d.pickGuard = null; d.sent = false; d.gone = false; d.fs = null; d.wait = false; d.calm = false; (pool[r] || pool.fighter).push(d); }
      first = []; second = [];
      const forms = [];
      for (const [type, n, x, z, y, r, E] of M.wave1) {
        const a = M.startA ?? Math.random() * Math.PI * 2, post = { x, y, z, r, a }, G = [];   // (startA: where on its circle it starts, as the briefing shows it)
        for (let i = 0; i < n; i++) {
          const d = pool[type].shift(); if (!d) break;
          d.post = post; first.push(d); G.push(d);
          if (i) { d.guard = G[0]; d.slot = M.slot(i); d.pickGuard = () => null; }   // (on their own once their leader is down)
        }
        // (its escorts: in their slots beside it, after us once we come near)
        if (E && G[0]) for (let i = 0; i < E[1]; i++) { const d = pool[E[0]].shift(); if (!d) break; d.post = { ...post }; d.guard = G[0]; d.slot = M.slot(G.length); d.pickGuard = () => null; first.push(d); G.push(d); }
        forms.push(G);
      }
      for (const [type, n] of M.wave2?.groups || []) for (let i = 0; i < n; i++) { const d = pool[type].shift(); if (d) second.push(d); }
      // (the reinforcements: what's left of that type, hidden until an escort of the plane they guard goes down)
      reserve = M.respawn ? pool[M.respawn.type].splice(0) : [];
      guards = M.respawn ? first.filter(d => d.guard && role(d.guard) === M.win).map(d => ({ d, slot: d.slot, t: 0 })) : [];
      weapons.placeDrones();
      for (const G of forms) for (const d of G.slice(1)) toSlot(d, G[0]);
      for (const d of drones) if (!first.includes(d)) hide(d);
      for (const d of first) { d.hidden = d.noLock = false; d.obj.visible = true; }
      weapons.resetStats();
      ac.reset(new THREE.Vector3(M.start.x, M.start.alt, M.start.z), M.heading, M.start.speed);
      rig.reset(ac.quat);
      Object.assign(state, { t: 0, sent: false, ready: 0, done: false, doneT: 0, escaped: false });
    },
    // the second wave: abreast from the far end, ~900 m apart, straight at us
    sendSecond() {
      const W = M.wave2, [ex, ez] = W.from;
      let k = 0;
      for (const d of second) {
        const lane = k - (second.length - 1) / 2, back = 0, x = ex + back, z = ez + lane * 900;
        d.wait = false; d.sent = true; d.hidden = d.noLock = false; d.obj.visible = true;
        d.post = { x, y: W.alt, z, r: 1500, a: 0 };
        d.ai.place(d);
        d.pos.set(x, Math.max(W.alt, terrain.heightAt(x, z) + 1200), z);
        d.fs.mode = 'attack'; d.fs.fwd.set(ac.pos.x - x, 0, ac.pos.z - z).normalize(); d.vel.copy(d.fs.fwd).multiplyScalar(d.fs.speed); d.obj.position.copy(d.pos);
        k++;
      }
      state.sent = true;
    },
    // a reinforcement: from beyond sight on the far side of its charge from us, flying in to its slot
    reinforce(g) {
      const C = g.d.guard || first.find(d => role(d) === M.win), R = M.respawn;
      const d = reserve.shift(); if (!d || !C || down(C)) return false;
      const ax = C.pos.x - ac.pos.x, az = C.pos.z - ac.pos.z, n = Math.hypot(ax, az) || 1, a = Math.atan2(az / n, ax / n) + (Math.random() - 0.5) * 1.2;
      const x = C.pos.x + Math.cos(a) * R.dist, z = C.pos.z + Math.sin(a) * R.dist, y = Math.max(C.pos.y, terrain.heightAt(x, z) + 1200);
      d.wait = false; d.hidden = d.noLock = false; d.obj.visible = true; d.sent = false;
      d.guard = C; d.slot = g.slot; d.pickGuard = () => null; d.post = { ...C.post };
      d.ai.place(d);
      d.pos.set(x, y, z); d.fs.mode = 'escort'; d.fs.fwd.set(C.pos.x - x, 0, C.pos.z - z).normalize(); d.fs.speed = 280; d.vel.copy(d.fs.fwd).multiplyScalar(d.fs.speed); d.obj.position.copy(d.pos);
      g.d = d; g.t = 0;
      return true;
    },
    update(dt) {
      state.t += dt;
      // an escort of the radar plane down: another flies in after a while, for as long as that plane is up
      if (M.respawn) for (const g of guards) if (down(g.d) && (g.t += dt) >= M.respawn.delay) this.reinforce(g);
      if (!M.wave2) state.sent = true;
      if (!state.sent && first.length && first.filter(down).length / first.length >= M.wave2.after - 1e-6) {
        if ((state.ready += dt) >= M.wave2.gap) this.sendSecond();
      }
      // won once the second wave is in and every enemy aircraft of both is down
      const needed = M.win ? first.filter(d => role(d) === M.win) : null;
      if (!state.done && state.sent && !this.holdWin?.() && (needed ? needed.every(down) : first.every(down) && second.every(down))) { state.done = true; state.doneT = 0; }   // (holdWin: the flare lesson's replay waits for its missile to be beaten)
      if (state.done) state.doneT += dt;
      return state.done;   // (at once: the last kill's shot starts on the kill itself)
    },
    // (what the HUD's counter shows: down out of all of them, both waves)
    prog() { const all = first.concat(second); return [all.filter(d => !d.alive || d.falling || d.gone).length, all.length]; },
    stats() { return { kills: S.kills.length, total: first.length + second.length, time: state.t, accuracy: S.shots ? S.hits / S.shots : 0 }; },
  };
}
