import * as THREE from 'three';
import { bandArea } from './area.js';
import { findFlat } from './base.js';
import { MISSION1 } from './mission1.js';
import { fighterAI } from './fighters.js';

// Mission 2: destroy the enemy bases (three, one after another down the valley). The same map as Mission 1 (the Engadin: its files are already in, and its
// valley is long enough to fly down), the other way round: the player starts high over our own base's end of the valley
// (Mission 1's base is up there) heading down it; the enemy base sits on the valley floor ~22 km down, by the
// valley's lower bend, with anti-aircraft guns round it (mission/base.js 'enemy'). Two fighters circle over it from the
// start; two more are sent up the valley once the first thing on the base is destroyed (or after a minute). Complete
// once the base is destroyed (its strength down to `lost`); failed if the player is shot down or stays out of the area.
export const MISSION2 = {
  heading: 221,                                   // deg, down the valley
  start: { s: 27500, alt: 3600, speed: 220 },     // where we start: this far along Mission 1's line (m), height, speed
  // the three enemy bases, close together and not in a line: the flattest spots near these (Mission 1's line, m;
  // side + right), nearest first; each with its own few anti-aircraft guns (aa: how many, aaPick: which of the layout's)
  bases: [{ s: 23500, side: 900, aa: 2, aaPick: [0, 2] }, { s: 20500, side: -1500, aa: 3, aaPick: [1, 3, 5] }, { s: 18000, side: 1300, aa: 2, aaPick: [4, 2] }],
  radius: 1400,
  area: { from: -2500, to: 13500, half: 7000, lim: 19600 },   // a rough square round them, from our start
  // convoys driving the loop between the bases (along the valley floor between them): each a column of vehicles,
  // its own place round the loop
  convoys: [{ at: 0, v: 9, types: ['car', 'truck', 'truck'] }, { at: 0.34, v: 8, types: ['truck', 'car', 'truck'] }, { at: 0.67, v: 10, types: ['car', 'truck'] }],
  patrol: { up: 2000, out: 1400 },                // the first two fighters: over the furthest base, this high, this far out
  late: { after: 75, back: 7000, up: 2400 },      // the third: sent in after this many s (or the first thing destroyed), from this far beyond the base
  lost: 0.1,                                      // the base counts as destroyed at this share of its strength
};

// where it all is (also the lobby's briefing map): our start, the enemy base's spot, the area
export function mission2Layout(terrain) {
  const M = MISSION2, M1 = MISSION1;
  const h1 = M1.heading * Math.PI / 180, f1 = [Math.sin(h1), -Math.cos(h1)], r1 = [Math.cos(h1), Math.sin(h1)];
  const on1 = (s, o = 0) => [M1.start.x + f1[0] * s + r1[0] * o, M1.start.z + f1[1] * s + r1[1] * o];
  const [sx, sz] = on1(M.start.s);
  const baseSpots = M.bases.map(({ s, side }) => {
    const [bx, bz] = on1(s, side);
    const b = findFlat(terrain, bx, bz, { radius: M.radius, heading: M.heading + 180 }) || { x: bx, z: bz };
    b.heading = M.heading + 180;          // (its front, the hangars' doors, toward where we come from)
    return b;
  });
  const baseSpot = baseSpots[baseSpots.length - 1];   // (the last, furthest down: where the fighters are)
  baseSpots.forEach((b, i) => { b.aa = M.bases[i].aa; b.aaPick = M.bases[i].aaPick; });
  const area = bandArea([sx, sz], M.heading, M.area.from, M.area.to, M.area.half, M.area.lim);
  return { start: [sx, sz], baseSpot, baseSpots, area, route: convoyRoute(terrain, baseSpots) };
}

// the convoys' loop: base to base and back to the first, each leg kept to the low ground (every ~600 m along it, the
// lowest point within 700 m either side: the valley floor, where the roads are), smoothed, passing ~260 m beside each base
export function convoyRoute(terrain, spots) {
  const pts = [];
  for (let i = 0; i < spots.length; i++) {
    const a = spots[i], b = spots[(i + 1) % spots.length], dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz), n = Math.max(2, Math.round(L / 600));
    const ux = dx / L, uz = dz / L, px = -uz, pz = ux;
    pts.push([a.x + px * 260, a.z + pz * 260]);
    for (let k = 1; k < n; k++) {
      const cx = a.x + dx * k / n, cz = a.z + dz * k / n;
      let best = [cx, cz], low = terrain.heightAt(cx, cz) - 30;   // (a slight pull to the straight line)
      for (let o = -700; o <= 700; o += 100) { const x = cx + px * o, z = cz + pz * o, h = terrain.heightAt(x, z) + Math.abs(o) * 0.02; if (h < low) { low = h; best = [x, z]; } }
      pts.push(best);
    }
  }
  // (smoothed twice: no zigzags)
  let P = pts;
  for (let it = 0; it < 2; it++) P = P.map((p, i) => { const a = P[(i - 1 + P.length) % P.length], b = P[(i + 1) % P.length]; return [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4]; });
  return P;
}

export function createMission2({ weapons, ac, rig, terrain, hostile }) {
  const M = MISSION2;
  const { start: [sx, sz], baseSpot, baseSpots, area, route } = mission2Layout(terrain);
  const fighters = weapons.drones;
  const ai = fighterAI({ ac, terrain, hostile, area, S: weapons.S });
  const state = { t: 0, done: false, doneT: 0, escaped: false, sent: false };
  const down = new THREE.Vector3(Math.sin(M.heading * Math.PI / 180), 0, -Math.cos(M.heading * Math.PI / 180));

  return {
    area, state, baseSpots, route, bases: [], fighters, start: { x: sx, z: sz }, heading: M.heading,
    start() {
      const gy = terrain.heightAt(baseSpot.x, baseSpot.z);
      fighters.forEach((d, i) => {
        d.ai = ai;
        const late = i >= 2;   // (the third: sent in later)
        if (!late) {
          const a = i * Math.PI + 0.6;
          d.post = { x: baseSpot.x + Math.cos(a) * M.patrol.out, y: gy + M.patrol.up + i * 250, z: baseSpot.z + Math.sin(a) * M.patrol.out };
          d.sent = false; d.wait = false;
        } else {
          // (beyond the base, down the valley: they come up it toward us when sent)
          const off = (i % 2 ? 1 : -1) * 500;
          d.post = { x: baseSpot.x + down.x * M.late.back + down.z * off, y: gy + M.late.up, z: baseSpot.z + down.z * M.late.back - down.x * off };
          d.sent = false; d.wait = true;
        }
        d.hidden = d.wait; d.noLock = d.wait;
      });
      weapons.placeDrones();
      for (const d of fighters) if (d.wait) d.obj.visible = false;
      weapons.resetStats();
      ac.reset(new THREE.Vector3(sx, M.start.alt, sz), M.heading, M.start.speed);
      rig.reset(ac.quat);
      for (const b of this.bases) b.reset();
      Object.assign(state, { t: 0, done: false, doneT: 0, escaped: false, sent: false });
    },
    // the late pair sent in (from beyond the base, straight at us)
    send() {
      if (state.sent) return;
      state.sent = true;
      for (const d of fighters) if (d.wait) {
        d.wait = false; d.sent = true; d.hidden = d.noLock = false; d.obj.visible = true;
        if (d.fs) { d.fs.mode = 'attack'; d.fs.fwd.copy(down).negate(); d.vel.copy(d.fs.fwd).multiplyScalar(d.fs.speed); d.pos.set(d.post.x, d.post.y, d.post.z); }
      }
    },
    update(dt) {
      state.t += dt;
      if (!state.sent && (state.t > M.late.after || this.bases.some(b => b.items.some(it => !it.alive)))) this.send();
      if (this.bases.length && !state.done && this.bases.every(b => b.frac() <= M.lost)) { state.done = true; state.doneT = 0; }
      if (state.done) state.doneT += dt;
      return state.done && state.doneT > 2;
    },
    // the base's strength as shown (its circle): empty at `lost`
    shown(b) { return THREE.MathUtils.clamp((b.frac() - M.lost) / (1 - M.lost), 0, 1); },
    stats() {
      const S = weapons.S, items = this.bases.flatMap(b => b.items);
      return { kills: items.filter(it => !it.alive).length + S.kills.length, total: items.length + weapons.drones.length, time: state.t, accuracy: S.shots ? S.hits / S.shots : 0 };
    },
  };
}
