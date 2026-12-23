import * as THREE from 'three';
import { bandArea } from './area.js';
import { fighterAI } from './fighters.js';
import { AIRBATTLE } from './airbattle.js';
import { setBombBay } from '../enemy.js';

// Mission 11 (mode 'mission11'): escort our own bombers over the LAKE (terrain/lucerne) at dusk. Six of them (the
// four-engine bomber without its markings: weapons.friends, never among the enemies in weapons.drones) fly a long curve
// from the north-west across the lakes and down the last arm of the big one, the low sun ahead of them, to an enemy base
// at its end. The enemy comes at them now and then along the way, alone or in small groups, more toward the end:
// fighters, light fighters, heavy fighters, cannon only against the bombers but for the last two waves (one missile
// each). One we hit, or sit on the tail of, turns on us for a while. Won once any bomber gets to the drop point (the
// progress bar full): their bombs go, and the camera cuts to the base as they land. Lost when no bomber is left.
export const ESCORT = {
  map: 'lucerne',
  path: [[-15500, -16500], [-9500, -12200], [-4200, -7000], [-1200, -500], [4300, 4400], [10800, 6800], [13700, 10800], [14900, 14300]],   // (its end: the drop point, just short of the base)
  alt: 8200, speed: 170,                                   // (contrails; ~4.5 min)
  // the formation, two arrowheads: x right, y up, z behind the lead (m)
  slots: [[0, 0, 0], [-135, -25, 150], [135, -25, 150], [45, -90, 560], [-90, -115, 710], [180, -115, 710]],
  start: { side: 420, back: 1100, up: 140, speed: 240 },    // (ours: from the lead)
  base: { x: 15300, z: 15900, heading: 340, aa: 3 },
  area: { from: -3500, to: 52000, half: 10000, lim: 19600 },
  // [progress it comes at, from where (deg off the way the bombers fly, + right), its groups, missiles each may fire at a bomber]
  waves: [
    [0.05, 12, [['fighter', 1]]],
    [0.16, -40, [['fighter', 2]]],
    [0.29, 60, [['light', 2]]],
    [0.40, -15, [['heavy', 1]]],
    [0.50, 85, [['fighter', 3]]],
    [0.62, -75, [['light', 2], ['fighter', 1]]],
    [0.73, 25, [['heavy', 2]], 1],
    [0.84, -45, [['light', 2], ['heavy', 1]], 1],
  ],
  dist: 11000, cap: 6,                                     // (how far off a wave comes in; none while this many are still up)
  hp: 100, roundK: 2.2, missileHit: 55,                                 // (a bomber's strength, what each round takes off it (x its damage), and what a missile takes off it)
  usT: [12, 20],                                           // (how long one that's been hit goes for us)
  shot: 5.4,                                               // (the base's shot at the end, s)
  fighterTune: { react: [0.75, 1.3], g: 6.5, dmg: 0.7, spot: 6000 },
  lightTune: AIRBATTLE.lightTune, heavyTune: AIRBATTLE.heavyTune,
};
export function escortRoster(M) { const n = { fighter: 0, light: 0, heavy: 0 }; for (const [, , G] of M.waves) for (const [t, k] of G) n[t] += k; return n; }
export function escortLayout(M) {
  const A = M.path[0], B = M.path[M.path.length - 1], heading = Math.atan2(B[0] - A[0], -(B[1] - A[1])) * 180 / Math.PI;
  const C = curveOf(M), t = C.getTangentAt(0), sx = A[0] - t.z * M.start.side - t.x * M.start.back, sz = A[1] + t.x * M.start.side - t.z * M.start.back;
  return { area: bandArea(A, heading, M.area.from, M.area.to, M.area.half, M.area.lim), heading, start: [sx, sz], dir: [t.x, t.z], route: C.getSpacedPoints(60).map(p => [p.x, p.z]) };
}
function curveOf(M) { const c = new THREE.CatmullRomCurve3(M.path.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal'); c.arcLengthDivisions = 800; return c; }

const bombGeo = new THREE.CylinderGeometry(0.22, 0.22, 2.2, 8).rotateX(Math.PI / 2);
const bombMat = new THREE.MeshStandardMaterial({ color: 0x3d4238, roughness: 0.7, metalness: 0.2 });
const _p = new THREE.Vector3(), _t = new THREE.Vector3(), _u = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);

export function createEscort({ weapons, ac, rig, terrain, hostile, scene, M }) {
  const S = weapons.S, drones = weapons.drones, friends = weapons.friends, L0 = escortLayout(M);
  const curve = curveOf(M), len = curve.getLength();
  const state = { t: 0, s: 0, u: 0, wave: 0, done: false, escaped: false };
  const up = (d) => d.alive && !d.falling && !d.gone;
  const role = (d) => d.obj.userData.role;
  // where the formation's line is s metres along the way (straight on past either end), and the way it points there
  const at = (s, p, t) => {
    const k = THREE.MathUtils.clamp(s / len, 0, 1); curve.getPointAt(k, p); curve.getTangentAt(k, t).normalize();
    p.addScaledVector(t, s - k * len); p.y = M.alt; return p;
  };
  // our bombers: each in its slot on the line, banked for the turns
  const bomberAI = {
    place(d) { d.fs = { mode: 'track' }; this.step(d, 0); },
    step(d, dt) {
      const [x, y, z] = d.slot, s = state.s - z;
      at(s, _p, _t); const h0 = Math.atan2(_t.x, -_t.z), tx = _t.x, tz = _t.z, px = _p.x - tz * x, pz = _p.z + tx * x;
      at(s + 200, _p, _t); let dh = Math.atan2(_t.x, -_t.z) - h0; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      d.pos.set(px, M.alt + y + 6 * Math.sin((d.age || 0) * 0.23 + x), pz); d.vel.set(tx, 0, tz).multiplyScalar(M.speed);
      const fx = d.dmg.effects();
      _m.lookAt(_p.set(0, 0, 0), _t.set(-tx, 0, -tz), UP);
      d.obj.quaternion.setFromRotationMatrix(_m).multiply(_q.setFromAxisAngle(Z, Math.atan(M.speed * M.speed * dh / 200 / 9.81) + (fx.wobble || 0) * 0.2 * Math.sin((d.age || 0) * 1.8)));
      d.obj.position.copy(d.pos);
    },
  };
  // who a raider goes for: the bomber it's on, else the nearest still flying
  const raid = (d) => {
    if (d.prey && up(d.prey)) return d.prey;
    d.prey = null; let bd = Infinity;
    for (const f of friends) if (up(f)) { const q = f.pos.distanceToSquared(d.pos) * (0.6 + 0.8 * Math.random()); if (q < bd) { bd = q; d.prey = f; } }
    return d.prey;
  };
  const ais = { fighter: fighterAI({ ac, terrain, hostile, area: L0.area, S, tune: M.fighterTune }), light: fighterAI({ ac, terrain, hostile, area: L0.area, S, tune: M.lightTune }), heavy: fighterAI({ ac, terrain, hostile, area: L0.area, S, tune: M.heavyTune }) };
  let pool = {}, sent = [];
  const hide = (d) => { d.wait = true; d.hidden = d.noLock = true; d.obj.visible = false; d.pos.set(M.path[0][0], 15000 + Math.random() * 500, M.path[0][1]); d.obj.position.copy(d.pos); };
  const bombs = [];
  const bomb = (p, v) => { const mesh = new THREE.Mesh(bombGeo, bombMat); mesh.position.copy(p); scene.add(mesh); bombs.push({ p, v, mesh }); };
  let dropT = 0;

  return {
    area: L0.area, state, bases: [], heading: L0.heading, friends, baseSpot: { ...M.base },
    start() {
      pool = { fighter: [], light: [], heavy: [] }; sent = [];
      Object.assign(state, { t: 0, s: 0, u: 0, wave: 0, done: false, escaped: false }); dropT = 0;
      for (const d of drones) { const r = role(d); d.ai = ais[r]; d.guard = d.slot = d.prey = d.post = d.fs = null; d.raid = raid; d.sent = d.gone = false; d.calm = false; d.wait = false; pool[r].push(d); }
      friends.forEach((d, i) => { d.ai = bomberAI; d.slot = M.slots[i % M.slots.length]; d.gone = d.hidden = false; d.noLock = true; d.hp = M.hp; d.roundK = M.roundK; d.missileHit = M.missileHit; d.hitT = -9; d.bay = 0; setBombBay(d.obj, 0); d.prefill = 20; });
      for (const b of bombs) scene.remove(b.mesh); bombs.length = 0;
      for (const b of this.bases) b.reset();
      weapons.placeDrones();
      for (const d of drones) hide(d);
      weapons.resetStats();
      const [x, z] = L0.start, hd = Math.atan2(L0.dir[0], -L0.dir[1]) * 180 / Math.PI;
      ac.reset(new THREE.Vector3(x, M.alt + M.start.up, z), hd, M.start.speed); rig.reset(ac.quat);
    },
    // a wave: from `dist` off, `a` degrees round from the way the bombers fly, spread abreast, at the bombers (the second of
    // a group goes for us first)
    send([, a, groups, msl = 0]) {
      at(state.s, _p, _t); const h = Math.atan2(_t.x, -_t.z) + a * Math.PI / 180, fx = Math.sin(h), fz = -Math.cos(h);
      const list = groups.flatMap(([t, n]) => pool[t].splice(0, n)); let k = 0;
      for (const d of list) {
        const lane = (k - (list.length - 1) / 2) * 420, x = _p.x + fx * M.dist - fz * lane, z = _p.z + fz * M.dist + fx * lane;
        d.wait = false; d.hidden = d.noLock = false; d.obj.visible = true; d.sent = true; d.post = null; d.bmsl = msl;
        d.ai.place(d);
        d.pos.set(x, Math.max(M.alt + 250 + (Math.random() - 0.4) * 700, terrain.heightAt(x, z) + 1200), z);
        d.fs.mode = 'raid'; d.fs.usT = k === 1 ? 30 : 0; d.fs.fwd.set(-fx, 0, -fz); d.fs.speed = 260; d.vel.copy(d.fs.fwd).multiplyScalar(260); d.obj.position.copy(d.pos);
        d.prefill = 15; sent.push(d); k++;
      }
    },
    update(dt) {
      state.t += dt; state.s += dt * M.speed; state.u = Math.min(1, state.s / len);
      const W = M.waves[state.wave];
      if (W && state.u >= W[0] && !state.done && sent.filter(up).length < M.cap) { state.wave++; this.send(W); }
      // the bays open over the last stretch, the bombs go at the end of it
      const open = state.u > 0.955 && !(state.done && state.t > state.doneAt + 12) ? 1 : 0;
      for (const d of friends) if (d.alive && d.bay !== open) { d.bay = THREE.MathUtils.clamp((d.bay || 0) + Math.sign(open - d.bay) * dt * 0.35, 0, 1); setBombBay(d.obj, d.bay); }
      if (state.u > 0.985 && (dropT -= dt) <= 0 && !(state.done && state.t > state.doneAt + 2)) {
        dropT = 0.22; for (const d of friends) if (up(d)) bomb(d.pos.clone().add(_u.set((Math.random() - 0.5) * 1.5, -3, 0)), d.vel.clone());
      }
      this.bombsStep(dt);
      if (!state.done && !state.escaped) {
        if (!friends.some(up)) { state.escaped = true; state.cause = 'Bombers destroyed'; }
        else if (state.u >= 1) { state.done = true; state.doneAt = state.t; }
      }
      return state.done;
    },
    bombsStep(dt) {
      for (let i = bombs.length - 1; i >= 0; i--) {
        const b = bombs[i]; b.v.y -= 9.81 * dt; b.p.addScaledVector(b.v, dt); b.mesh.position.copy(b.p); b.mesh.lookAt(_u.copy(b.p).add(b.v));
        const g = terrain.heightAt(b.p.x, b.p.z); if (b.p.y > g) continue;
        if (b.near || !state.done) { b.p.y = g + 1; weapons.explode(b.p.clone(), new THREE.Vector3(), 2.2 + Math.random() * 1.2, true); }
        scene.remove(b.mesh); bombs.splice(i, 1);
      }
    },
    // the end: the picture is on the base as the bombs come down on it, walking across it along the bombers' way (a cheat:
    // theirs are still falling from 8 km up)
    carpet(b) {
      at(len, _p, _t); const C = b.centre, fx = _t.x, fz = _t.z, V = 190;
      for (let k = 0; k < 16; k++) {
        const T = 0.7 + k * 0.13, a = (k / 15 - 0.5) * 420, c = (Math.random() - 0.5) * 300, x = C.x + fx * a - fz * c, z = C.z + fz * a + fx * c, g = terrain.heightAt(x, z);
        // (from where it was T seconds before it lands there)
        bomb(new THREE.Vector3(x - fx * 60 * T, g + V * T + 0.5 * 9.81 * T * T, z - fz * 60 * T), new THREE.Vector3(fx * 60, -V, fz * 60)); bombs[bombs.length - 1].near = true;
      }
    },
    left: () => friends.filter(up).length,
    stats() { return { kills: S.kills.length, total: sent.length, time: state.t, accuracy: S.shots ? S.hits / S.shots : 0 }; },
  };
}
