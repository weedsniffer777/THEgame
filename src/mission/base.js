// An enemy base (for the missions to come): arched hangars in a row with trucks parked on the apron before them, rows
// of tents beside them, a guard tower at each corner and anti-aircraft guns round the edge, laid out in the base's own
// frame (metres, front +Z) and set down on the terrain where it is flattest (findFlat).
//   createBase({ terrain, x, z, heading }) -> { group, items: [{ type, object, x, z }], guns: [the anti-aircraft guns' rigs], tick(dt) }
// Without a terrain it stands on flat ground at y = 0 (the model viewer).
import * as THREE from 'three';
import { loadGround } from '../ground.js';

// the layout: [type, x, z, turn (deg; 0 = facing +Z, the base's front)]
const LAYOUT = [
  // three hangars side by side, doors to the front
  ['hangar', -32, -40, 0], ['hangar', 0, -40, 0], ['hangar', 32, -40, 0],
  // trucks parked in a row on the apron before them, facing out
  ['truck', -24, 6, 0], ['truck', -16, 6, 0], ['truck', -8, 6, 0], ['truck', 18, 8, 15], ['truck', 27, 10, 15],
  // two rows of tents to the right
  ...[0, 1, 2, 3].flatMap(k => [['tent', 70 + k * 9, -20, 90], ['tent', 70 + k * 9, 0, 90]]),
  // a guard tower at each corner
  ['tower', -75, -80, 45], ['tower', 115, -80, -45], ['tower', -75, 45, 135], ['tower', 115, 45, -135],
  // anti-aircraft guns round the edge, facing out
  ['spaag', -95, -10, -90], ['spaag', 40, 60, 0], ['spaag', 135, -30, 90], ['spaag', 20, -105, 180],
];
// how far the layout reaches from its middle (for findFlat)
export const BASE_SIZE = { x0: -100, x1: 140, z0: -110, z1: 65 };

export async function createBase({ terrain = null, x = 0, z = 0, heading = 0 } = {}) {
  const group = new THREE.Group(), hd = heading * Math.PI / 180, c = Math.cos(hd), s = Math.sin(hd);
  group.name = 'base';
  const objs = await Promise.all(LAYOUT.map(([type]) => loadGround(type)));
  const items = [], guns = [];
  LAYOUT.forEach(([type, lx, lz, turn], k) => {
    const o = objs[k], wx = x + lx * c + lz * s, wz = z - lx * s + lz * c, yaw = hd + turn * Math.PI / 180;
    // on the ground: the lowest of its footprint's corners and middle, so a slope buries its uphill side a little
    // rather than leaving the downhill side in the air
    let y = 0;
    if (terrain) {
      const sz = o.userData.ground.size, hx = sz.x / 2, hz = sz.z / 2, cy = Math.cos(yaw), sy = Math.sin(yaw);
      y = Infinity;
      for (const [a, b] of [[0, 0], [-hx, -hz], [hx, -hz], [-hx, hz], [hx, hz]]) y = Math.min(y, terrain.heightAt(wx + a * cy + b * sy, wz - a * sy + b * cy));
    }
    o.position.set(wx, y, wz); o.rotation.y = yaw;
    if (o.userData.rig) { o.userData.rig.aim((Math.random() - 0.5) * 2, 0.3 + Math.random() * 0.5); o.userData.rig.spin = Math.random() * 7; guns.push(o.userData.rig); }
    group.add(o); items.push({ type, object: o, x: wx, z: wz });
  });
  return { group, items, guns, tick(dt) { for (const g of guns) g.tick(dt); } };
}

// the flattest dry spot for a base near (cx, cz): candidate middles every `step` m within `radius`, each scored by the
// spread of the ground's height over the base's footprint (turned by heading); water anywhere in it rules it out
export function findFlat(terrain, cx, cz, { radius = 6000, step = 250, heading = 0 } = {}) {
  const hd = heading * Math.PI / 180, c = Math.cos(hd), s = Math.sin(hd), B = BASE_SIZE;
  let best = null;
  for (let ox = -radius; ox <= radius; ox += step) for (let oz = -radius; oz <= radius; oz += step) {
    if (ox * ox + oz * oz > radius * radius) continue;
    const x = cx + ox, z = cz + oz; let lo = Infinity, hi = -Infinity, wet = false;
    for (let lx = B.x0; lx <= B.x1 && !wet; lx += 30) for (let lz = B.z0; lz <= B.z1; lz += 30) {
      const wx = x + lx * c + lz * s, wz = z - lx * s + lz * c;
      if (terrain.isWater(wx, wz)) { wet = true; break; }
      const h = terrain.heightAt(wx, wz); lo = Math.min(lo, h); hi = Math.max(hi, h);
    }
    if (!wet && (!best || hi - lo < best.spread)) best = { x, z, y: lo, spread: hi - lo };
  }
  return best;
}
