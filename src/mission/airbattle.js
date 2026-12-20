import * as THREE from 'three';
import { bandArea } from './area.js';
import { fighterAI } from './fighters.js';

// Mission 3: the air battle over the GORGE (terrain/ticino): no ground targets, only enemy aircraft. We come in from the
// west along the big valley; ahead, formations patrol over it at 3.5-4.5 km (above every peak): fighters in threes and
// light fighters (the escort's F-5 in its camo, flown as a fighter, with flares) in pairs, each formation circling its
// post with its wingmen in their slots until we come near (tune spot), then breaking to fight. Once enough of them are
// down (wave2.after) a second wave comes in from the far end: light fighters and a few heavy fighters (the Su-30) that
// fire heat seekers at us from any side. Won once the second wave is in and every enemy aircraft is down.
export const AIRBATTLE = {
  map: 'ticino',
  heading: 90,                                             // (east, along the valley)
  start: { x: -16500, z: 2000, alt: 3200, speed: 220 },
  area: { from: -2500, to: 32000, half: 10500, lim: 19600 },
  // the first wave's formations: [type, how many, x, z, height (m), circle radius (m)]; the first of each leads
  wave1: [
    ['fighter', 3, -7000, 1500, 3600, 2200],
    ['light', 2, -2500, -3500, 4200, 2600],
    ['fighter', 3, 1500, 5500, 3900, 2400],
    ['light', 2, 5000, -500, 4500, 2800],
    ['fighter', 3, 9500, 3000, 4100, 2600],
  ],
  // the second wave: once `after` of the first is down, from the far end at `alt`, in pairs straight at us
  wave2: { after: 0.6, gap: 4, from: [17500, 1500], alt: 4800, groups: [['light', 2], ['heavy', 1], ['light', 2], ['heavy', 1]] },
  // (wingmen: out to the side and a little back and up from their leader, by their place in it)
  slot: (i) => [(i % 2 ? 1 : -1) * (180 + 120 * Math.floor((i - 1) / 2)), 140 + 90 * Math.floor((i - 1) / 2), 25],
  fighterTune: { react: [0.75, 1.3], g: 6.5, dmg: 0.6, spot: 6000 },
  lightTune: { g: 7.5, g0: 9, rollRate: 4.2, accel: 20, vMax: 300, mach: [0.92, 1.2], speed: [220, 285], react: [0.55, 1.0], spot: 6500, dmg: 0.6, evadeRange: 3000 },
  heavyTune: { g: 7, g0: 8.5, rollRate: 3.6, accel: 22, vMax: 320, mach: [0.95, 1.5], speed: [230, 300], react: [0.55, 1.0], spot: 12000, dmg: 0.7,
    missileOn: true, anyAspect: true, missiles: 4, mslRange: [1500, 5000], mslCone: 0.3, mslGap: 14 },
};

// how many of each it needs (main.js: the roster)
export function airRoster(M) {
  const n = { fighter: 0, light: 0, heavy: 0 };
  for (const [t, k] of M.wave1) n[t] += k;
  for (const [t, k] of M.wave2.groups) n[t] += k;
  return n;
}

export function airLayout(M) {
  const area = bandArea([M.start.x, M.start.z], M.heading, M.area.from, M.area.to, M.area.half, M.area.lim);
  return { area, start: [M.start.x, M.start.z] };
}

export function createAirBattle({ weapons, ac, rig, terrain, hostile, M }) {
  const { area } = airLayout(M), S = weapons.S, drones = weapons.drones;
  const ais = { fighter: fighterAI({ ac, terrain, hostile, area, S, tune: M.fighterTune }), light: fighterAI({ ac, terrain, hostile, area, S, tune: M.lightTune }), heavy: fighterAI({ ac, terrain, hostile, area, S, tune: M.heavyTune }) };
  const state = { t: 0, sent: false, ready: 0, done: false, doneT: 0, escaped: false };
  const down = (d) => !d.alive || d.falling || d.gone;
  const role = (d) => d.obj.userData.role;
  let first = [], second = [];
  const hide = (d) => { d.wait = true; d.hidden = d.noLock = true; d.obj.visible = false; d.pos.set(M.start.x, 15000 + Math.random() * 500, M.start.z); d.obj.position.copy(d.pos); };
  // (a wingman in its slot behind its leader, facing its way)
  const toSlot = (d, L) => {
    const f = L.fs?.fwd || new THREE.Vector3(1, 0, 0), fx = f.x, fz = f.z, n = Math.hypot(fx, fz) || 1, ux = fx / n, uz = fz / n, [sd, bk, up] = d.slot;
    d.pos.set(L.pos.x - ux * bk - uz * sd, L.pos.y + up, L.pos.z - uz * bk + ux * sd);
    if (d.fs) { d.fs.fwd.copy(f); d.fs.speed = L.fs?.speed ?? 220; d.vel.copy(d.fs.fwd).multiplyScalar(d.fs.speed); d.fs.mode = 'escort'; }
    d.obj.position.copy(d.pos);
  };

  return {
    area, state, bases: [], start: { x: M.start.x, z: M.start.z }, heading: M.heading,
    start() {
      const pool = { fighter: [], light: [], heavy: [] };
      for (const d of drones) { const r = role(d); d.ai = ais[r] || ais.fighter; d.guard = null; d.slot = null; d.pickGuard = null; d.sent = false; d.gone = false; d.fs = null; d.wait = false; d.calm = false; (pool[r] || pool.fighter).push(d); }
      first = []; second = [];
      const forms = [];
      for (const [type, n, x, z, y, r] of M.wave1) {
        const a = Math.random() * Math.PI * 2, post = { x, y, z, r, a }, G = [];
        for (let i = 0; i < n; i++) {
          const d = pool[type].shift(); if (!d) break;
          d.post = post; first.push(d); G.push(d);
          if (i) { d.guard = G[0]; d.slot = M.slot(i); d.pickGuard = () => null; }   // (on their own once their leader is down)
        }
        forms.push(G);
      }
      for (const [type, n] of M.wave2.groups) for (let i = 0; i < n; i++) { const d = pool[type].shift(); if (d) second.push(d); }
      weapons.placeDrones();
      for (const G of forms) for (const d of G.slice(1)) toSlot(d, G[0]);
      for (const d of drones) if (!first.includes(d)) hide(d);
      for (const d of first) { d.hidden = d.noLock = false; d.obj.visible = true; }
      weapons.resetStats();
      ac.reset(new THREE.Vector3(M.start.x, M.start.alt, M.start.z), M.heading, M.start.speed);
      rig.reset(ac.quat);
      Object.assign(state, { t: 0, sent: false, ready: 0, done: false, doneT: 0, escaped: false });
    },
    // the second wave: in pairs from the far end, a little apart, straight at us
    sendSecond() {
      const W = M.wave2, [ex, ez] = W.from;
      let k = 0;
      for (const d of second) {
        const lane = (k % 4) - 1.5, back = Math.floor(k / 2) * 350, x = ex + back, z = ez + lane * 900;
        d.wait = false; d.sent = true; d.hidden = d.noLock = false; d.obj.visible = true;
        d.post = { x, y: W.alt, z, r: 1500, a: 0 };
        d.ai.place(d);
        d.pos.set(x, Math.max(W.alt, terrain.heightAt(x, z) + 1200), z);
        d.fs.mode = 'attack'; d.fs.fwd.set(ac.pos.x - x, 0, ac.pos.z - z).normalize(); d.vel.copy(d.fs.fwd).multiplyScalar(d.fs.speed); d.obj.position.copy(d.pos);
        k++;
      }
      state.sent = true;
    },
    update(dt) {
      state.t += dt;
      if (!state.sent && first.length && first.filter(down).length / first.length >= M.wave2.after - 1e-6) {
        if ((state.ready += dt) >= M.wave2.gap) this.sendSecond();
      }
      // won once the second wave is in and every enemy aircraft of both is down
      if (!state.done && state.sent && first.every(down) && second.every(down)) { state.done = true; state.doneT = 0; }
      if (state.done) state.doneT += dt;
      return state.done;   // (at once: the last kill's shot starts on the kill itself)
    },
    stats() { return { kills: S.kills.length, total: first.length + second.length, time: state.t, accuracy: S.shots ? S.hits / S.shots : 0 }; },
  };
}
