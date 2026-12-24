// Bases: laid out from a layout (a list of things in the base's own frame: metres, front +Z) and set down on the
// terrain at a spot and heading. Every building and vehicle is a target with hit points (in the units of a round's
// damage: weapons.js S.ground); the base's strength is what of it still stands, its anti-aircraft guns aside (each by its full hit points;
// anti-aircraft guns and a supply dump stand out to the side, targets but not counted). A thing destroyed burns and
// smokes, blackened, with a blast; an anti-aircraft gun of an enemy base (side 'foe') turns on our jet when it's in
// reach and in sight, and fires leading bursts (hostile.js fire).
//   createBase({ terrain, x, z, heading, layout, side, weapons, hostile }) ->
//     { group, items, guns, centre, hp(), hpMax, frac(), side, tick(dt), reset(), aimAt }
// Without a terrain it stands on flat ground at y = 0 (the model viewer).
// LAYOUTS: 'enemy' (Mission 2's: hangars, trucks, tents, towers, anti-aircraft guns), 'friendly' (Mission 1's, at the
// valley's far end: what the bombers are coming for). findFlat finds a spot for one.
import * as THREE from 'three';
import { makeShip } from './ships.js';
import { loadGround, groundLod } from '../ground.js';
import { lodOf, LOD_MIN_PX } from '../lod.js';

// [type, x, z, turn (deg; 0 = facing +Z, the base's front), out (1: off to the side, not counted in the base's strength)]
export const LAYOUTS = {
  enemy: [
    // two hangars side by side, doors to the front
    ['hangar', -26, -50, 0], ['hangar', 26, -50, 0],
    // two trucks parked on the apron before them, facing out
    ['truck', -18, 12, 0], ['truck', 20, 16, 15],
    // a row of tents to the right
    ['tent', 100, -20, 90], ['tent', 115, -20, 90], ['tent', 130, -20, 90],
    // guard towers at two opposite corners
    ['tower', -90, -100, 45], ['tower', 160, 60, -135],
    // (out: off to the side, not part of the base's strength) anti-aircraft guns well out round it, facing out
    ['spaag', -300, -40, -90, 1], ['spaag', 110, 290, 0, 1], ['spaag', 390, -90, 90, 1], ['spaag', 30, -340, 180, 1],
    ['spaag', -230, 240, -30, 1], ['spaag', 340, 240, 30, 1],
    // a supply dump off to one side: a truck and a tent
    ['truck', -250, -190, 30, 1], ['tent', -270, -215, 120, 1],
  ],
  // Mission 4's bases on the PLAINS: the enemy layout (its guns the same, so a mission's aaPick holds) with groups round
  // it ~150-230 m out, as Mission 2's base has, so each covers ground: a vehicle park, a tent camp with its tower, a fuel
  // dump, a forward post
  plains: [
    ['hangar', -26, -50, 0], ['hangar', 26, -50, 0],
    ['truck', -18, 12, 0], ['truck', 20, 16, 15], ['car', 45, 30, -20],
    ['tent', 100, -20, 90], ['tent', 115, -20, 90], ['tent', 130, -20, 90],
    ['tower', -90, -100, 45], ['tower', 160, 60, -135],
    ['spaag', -300, -40, -90, 1], ['spaag', 110, 290, 0, 1], ['spaag', 390, -90, 90, 1], ['spaag', 30, -340, 180, 1],
    ['spaag', -230, 240, -30, 1], ['spaag', 340, 240, 30, 1],
    ['truck', -250, -190, 30], ['tent', -270, -215, 120],
    ['truck', 170, 160, 30], ['truck', 185, 178, 30], ['car', 210, 150, 120], ['tent', 150, 195, 30],
    ['tent', 170, -170, 0], ['tent', 190, -170, 0], ['tower', 215, -200, 45],
    ['truck', -185, 110, -40], ['truck', -170, 130, -40], ['car', -205, 100, 10],
    ['tent', -10, -220, 0], ['tent', 10, -220, 0], ['truck', 32, -205, 90],
    ['car', 5, 175, 90], ['truck', -25, 190, 90],
  ],
  // free flight's bases: buildings only (hangars, tents, towers); every unit round them is what the player picked
  // (freeflight.js freeInit: ~20 slots a base, filled only with the ticked types)
  free: [
    ['hangar', -26, -50, 0], ['hangar', 26, -50, 0],
    // (all within ~105 m of the middle: the units' inner ring starts at 125)
    ['tent', 70, -15, 90], ['tent', 85, -15, 90], ['tent', 100, -15, 90], ['tent', -10, -98, 0], ['tent', 10, -98, 0],
    ['tower', -70, -76, 45], ['tower', 84, 62, -135],
  ],
  // Mission 3's enemy airfield on the PLAINS: three hangars in a row, doors to the front, trucks and an APC before them, a
  // tent row, a tower at two corners, the usual guns out round it; the jets stand on the apron before the hangars (the
  // mission's own: mission2.js AIRFIELD parked)
  airfield: [
    ['hangar', -70, -50, 0], ['hangar', 0, -50, 0], ['hangar', 70, -50, 0],
    ['truck', -50, 16, 0], ['truck', 52, 20, 15], ['car', 100, 26, -20],
    ['tent', 135, -40, 90], ['tent', 150, -40, 90], ['tent', 165, -40, 90],
    ['tower', -125, -95, 45], ['tower', 160, 85, -135],
    ['spaag', -300, -40, -90, 1], ['spaag', 110, 290, 0, 1], ['spaag', 390, -90, 90, 1], ['spaag', 30, -340, 180, 1],
    ['spaag', -230, 240, -30, 1], ['spaag', 340, 240, 30, 1],
    ['truck', -250, -190, 30, 1], ['tent', -270, -215, 120, 1],
  ],
  // Mission 2's base on the LAKE: spread out over ~350 x 270 m, two hangars, trucks and APCs parked about, tents in
  // pairs, a tower at two corners; its three anti-aircraft guns right next to it (out: not counted in its strength)
  lake: [
    ['hangar', -25, -37, 0], ['hangar', 25, -37, 0],
    ['truck', -19, 12, 0], ['truck', 6, 19, 15], ['truck', 74, 37, 80], ['truck', -87, 25, -30],
    ['car', 37, 12, -20], ['car', -62, -12, 60],
    ['tent', 68, -25, 90], ['tent', 78, -25, 90], ['tent', -81, -56, 0], ['tent', -81, -43, 0],
    ['tower', -105, -93, 45], ['tower', 105, 68, -135],
    ['spaag', 0, 84, 0, 1], ['spaag', -121, 12, -90, 1], ['spaag', 118, -62, 90, 1],
    // (outlying groups round it, ~110-170 m out (packed in tight: the whole base ~0.62 of its first spread), so the base covers ground: a vehicle park, a tent camp with its tower,
    // a fuel dump, a hangar with its trucks, a forward post)
    ['truck', 128, 93, 30], ['truck', 137, 104, 30], ['car', 153, 87, 120], ['tent', 115, 115, 30],
    ['tent', 130, -110, 0], ['tent', 143, -110, 0], ['tent', 155, -110, 0], ['tower', 170, -131, 45],
    ['truck', -133, 74, -40], ['truck', -124, 87, -40], ['truck', -144, 88, -40], ['car', -158, 68, 10],
    ['hangar', -152, -110, 30], ['truck', -121, -89, 60],
    ['tent', -14, -161, 0], ['tent', -2, -161, 0], ['truck', 14, -152, 90], ['tower', 23, -174, 0],
    ['car', 7, 146, 90], ['truck', -12, 155, 90],
  ],
  friendly: [
    // four hangars in a row, an apron of trucks and cars before them, tents behind, towers at the corners
    ['hangar', -48, -40, 0], ['hangar', -16, -40, 0], ['hangar', 16, -40, 0], ['hangar', 48, -40, 0],
    ['truck', -30, 8, 0], ['truck', -20, 8, 0], ['truck', 20, 10, -10], ['truck', 30, 10, -10],
    ['car', -6, 14, 20], ['car', 6, 14, -20],
    ...[0, 1, 2, 3, 4].flatMap(k => [['tent', -40 + k * 20, -82, 0]]),
    ['tower', -80, -95, 45], ['tower', 80, -95, -45], ['tower', -80, 35, 135], ['tower', 80, 35, -135],
  ],
};
// hit points per kind (a round of ours does 0.9-3; a rocket's or missile's burst ~27 at the middle: weapons.js groundBlast)
export const BASE_HP = { sam: 22, hangar: 50, tower: 12, tent: 8, truck: 12, car: 9, spaag: 16, tank: 40, artillery: 34 };
// the anti-aircraft guns: reach, rounds a second (both barrels), bursts on and off, their scatter
export const AA0 = { reach: 2800, rate: 16, burst: [1.0, 1.8], pause: [1.4, 2.6], spread: 0.011, walk: 0.05, speed: 1000, dmg: 0.55, lead: [0.5, 0.95], friendDmg: 0.5 };   // (lead: the share of the lead it takes, per burst)
// a surface-to-air missile launcher: sees us out to reach (times our stealth) while we're more than low m over the
// ground under us and in its line of sight, swings onto us (yaw / pitch rad/s), fires once it has held us for lock s,
// one missile of a base's in the air at a time, its rail reloaded every reload s
// (minEl: it can't fire at anything more than this far below its own level, rad: a launcher on a ridge can't shoot
// down into the valley under it)
// (min: a mission's launchers can't fire at anything nearer than this; battery: { gap, up } launchers that share it, a
// whole fleet's, take turns: at least gap s between two launches, at most up missiles of theirs in the air)
export const SAM = { reach: 12000, min: 0, low: 120, minEl: -10 * Math.PI / 180, yaw: 0.6, pitch: 0.4, lock: 3.4, reload: 22, first: [8, 18] };
// how far the enemy layout's core reaches from its middle (for findFlat)
export const BASE_SIZE = { x0: -120, x1: 175, z0: -120, z1: 80 };   // (its core: the guns and dump outside may stand on slopes)
const SIZE = { 0: 26, sam: 12, hangar: 26, tower: 9, tent: 10, truck: 11, car: 10, spaag: 11, tank: 11, artillery: 12 };   // (a target's reach: its sphere's radius; generous, so hits count)

// where a base's anti-aircraft guns (sq false) and patrol vehicles (at their start, sq true) stand, without building it
// (the lobby's briefing map): [x, z, sq]
export function baseMarkers(x, z, heading = 0, layout = 'enemy', { aa = null, aaPick = null, patrols = null, extra = [], sams = [] } = {}) {
  const hd = heading * Math.PI / 180, c = Math.cos(hd), s = Math.sin(hd);
  let guns = LAYOUTS[layout].filter(t => t[0] === 'spaag');
  if (aa != null) guns = (aaPick || guns.map((_, k) => k)).slice(0, aa).map(k => guns[k]);
  return [...[...guns.map(t => t.slice(1, 3)), ...sams].map(([lx, lz]) => [x + lx * c + lz * s, z - lx * s + lz * c, false]), ...extra.map(([, wx, wz]) => [wx, wz, false]),
    ...(patrols ?? PATROLS[layout] ?? []).map(([, R, , a0]) => [x + Math.cos(a0) * R, z + Math.sin(a0) * R, true])];
}
// patrols: vehicles driving round the base (an APC and a truck on an enemy base): [type, loop radius (m), speed (m/s), start angle]
export const PATROLS = { enemy: [['car', 230, 9, 0], ['truck', 300, 7, Math.PI]] };
// patrols may also be routes: { type, route: [[x, z], ...] (a closed loop, world metres), v (m/s), at (0..1 of the way
// round to start) } (Mission 2's convoys driving between the bases). aa: how many of the layout's anti-aircraft guns
// to keep (taken from `aaPick`, else the first ones)
// extra: things of the base's standing apart from it, in world metres ([type, x, z]: guns on a ridge); keepOut: strips
// nothing may stand on (an airfield's runway: { a: [x, z], b: [x, z], half (m) }): anything of the layout that would,
// moved straight out to the side it's on, clear of it
// never on water: a spot wet anywhere within r of it moves to the nearest dry one (rings out to 600 m)
const wetAt = (T, x, z, r) => { if (T.isWater(x, z)) return true; for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; if (T.isWater(x + Math.cos(a) * r, z + Math.sin(a) * r)) return true; } return false; };
function dryAt(T, x, z, r) {
  if (!T?.isWater || !wetAt(T, x, z, r)) return [x, z];
  for (let R = 15; R <= 600; R += 15) for (let k = 0, n = Math.max(8, Math.round(R / 10)); k < n; k++) {
    const a = k / n * Math.PI * 2, px = x + Math.cos(a) * R, pz = z + Math.sin(a) * R;
    if (!wetAt(T, px, pz, r)) return [px, pz];
  }
  return [x, z];
}
// a route kept on dry land: every stretch that would cross water goes round it instead, by the shortest way over a
// 25 m grid of the ground near the route (the water kept ~15 m off), drawn as few straight lines as see each other
const dried = new WeakMap();   // (worked out once per route: a convoy's vehicles share theirs)
export function dryRoute(T, pts) {
  if (!T?.isWater) return pts;
  if (!dried.has(pts)) dried.set(pts, dryRoute0(T, pts));
  return dried.get(pts);
}
function dryRoute0(T, pts) {
  const N = pts.length, C = 25, M = 900;
  const clear = (a, b) => { const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 12); for (let k = 0; k <= n; k++) if (wetAt(T, a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, 8)) return false; return true; };
  const P = pts.map(([x, z]) => dryAt(T, x, z, 8));
  if (P.every((a, i) => clear(a, P[(i + 1) % N]))) return P;
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of P) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
  x0 -= M; z0 -= M; const W = Math.ceil((x1 + M - x0) / C) + 1, H = Math.ceil((z1 + M - z0) / C) + 1;
  const wet = new Uint8Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) wet[j * W + i] = wetAt(T, x0 + i * C, z0 + j * C, 15) ? 1 : 0;
  const cell = ([x, z]) => [Math.max(0, Math.min(W - 1, Math.round((x - x0) / C))), Math.max(0, Math.min(H - 1, Math.round((z - z0) / C)))];
  // (the dry land the route mostly lies on, as one connected piece: a point on an island or a spit cut off by water is
  // moved to the nearest of it, so the route never has to wade out to it)
  const comp = new Int32Array(W * H).fill(-1), sizes = [];
  for (let k0 = 0; k0 < W * H; k0++) {
    if (wet[k0] || comp[k0] >= 0) continue;
    const id = sizes.length, st = [k0]; comp[k0] = id; let n = 0;
    while (st.length) { const k = st.pop(); n++; const ci = k % W, cj = (k / W) | 0;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const ni = ci + di, nj = cj + dj; if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue; const m = nj * W + ni; if (!wet[m] && comp[m] < 0) { comp[m] = id; st.push(m); } } }
    sizes.push(n);
  }
  const votes = new Map();
  for (const p of P) { const [i, j] = cell(p), c = comp[j * W + i]; if (c >= 0) votes.set(c, (votes.get(c) || 0) + 1); }
  const main = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (main != null) for (let q = 0; q < N; q++) {
    const [i, j] = cell(P[q]); if (comp[j * W + i] === main) continue;
    let best = null, bd = Infinity;
    for (let k = 0; k < W * H; k++) if (comp[k] === main) { const d = (k % W - i) ** 2 + (((k / W) | 0) - j) ** 2; if (d < bd) { bd = d; best = k; } }
    if (best != null) P[q] = [x0 + (best % W) * C, z0 + ((best / W) | 0) * C];
  }
  const path = (a, b) => {   // (A* from a to b over the dry cells, 8 ways round)
    const [ai, aj] = cell(a), [bi, bj] = cell(b), s0 = aj * W + ai, goal = bj * W + bi;
    const g = new Float32Array(W * H).fill(Infinity), from = new Int32Array(W * H).fill(-1), done = new Uint8Array(W * H);
    g[s0] = 0;
    const h = (k) => Math.hypot(k % W - bi, ((k / W) | 0) - bj);
    // (a binary heap of [f, cell])
    const Q = [];
    const push = (f, k) => { Q.push([f, k]); let i = Q.length - 1; while (i) { const p = (i - 1) >> 1; if (Q[p][0] <= Q[i][0]) break; [Q[p], Q[i]] = [Q[i], Q[p]]; i = p; } };
    const pop = () => { const top = Q[0], last = Q.pop(); if (Q.length) { Q[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < Q.length && Q[l][0] < Q[m][0]) m = l; if (r < Q.length && Q[r][0] < Q[m][0]) m = r; if (m === i) break; [Q[m], Q[i]] = [Q[i], Q[m]]; i = m; } } return top; };
    push(0, s0);
    while (Q.length) {
      const [, k] = pop();
      if (done[k]) continue; done[k] = 1;
      if (k === goal) break;
      const ci = k % W, cj = (k / W) | 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const ni = ci + di, nj = cj + dj; if (ni < 0 || nj < 0 || ni >= W || nj >= H) continue;
        const n = nj * W + ni;
        const ng = g[k] + (di && dj ? 1.414 : 1) * (wet[n] && n !== goal ? 60 : 1);   // (water only where there's no way round it: a river, crossed where it's narrowest)
        if (ng < g[n]) { g[n] = ng; from[n] = k; push(ng + h(n), n); }
      }
    }
    if (from[goal] < 0) return null;
    const out = []; for (let k = goal; k !== s0 && k >= 0; k = from[k]) out.push([x0 + (k % W) * C, z0 + ((k / W) | 0) * C]);
    out.reverse(); out.pop();   // (the cells between: the end is the next route point itself)
    // (as few straight lines as see each other)
    const L = [a, ...out, b], keep = [];
    for (let i = 0; i < L.length - 1;) { let j = L.length - 1; while (j > i + 1 && !clear(L[i], L[j])) j--; if (i) keep.push(L[i]); i = j; }
    return keep;
  };
  const R = [];
  for (let i = 0; i < N; i++) { const a = P[i], b = P[(i + 1) % N]; R.push(a); if (!clear(a, b)) R.push(...(path(a, b) || [])); }
  return R;
}

export async function createBase({ terrain = null, x = 0, z = 0, heading = 0, layout = 'enemy', side = 'foe', weapons = null, hostile = null, patrols = null, aa = null, aaPick = null, aaTune = null, sams = [], extra = [], keepOut = [], samTune = null, battery = null, shellAt = null, hard = false, ship = null } = {}) {
  // (ship: a ship under way, mission/ships.js: its parts are the items, placed on it and carried along)
  const SH = ship ? await makeShip(ship, terrain) : null; if (SH) { x = SH.pose.x; z = SH.pose.z; layout = SH.parts.map(p => [p.kind, p.x, p.z, p.turn]); }
  const AA = { ...AA0, ...aaTune };
  const SAMX = { ...SAM, ...samTune };   // (a mission may make its launchers easier: shorter reach, slower to fire)   // (a mission may make its guns easier: shorter bursts, a worse lead)
  let L0 = typeof layout === 'string' ? LAYOUTS[layout] : layout;
  if (aa != null) { const gi = L0.map((t, i) => t[0] === 'spaag' ? i : -1).filter(i => i >= 0), keep = new Set((aaPick || gi.map((_, k) => k)).slice(0, aa).map(k => gi[k])); L0 = L0.filter((t, i) => t[0] !== 'spaag' || keep.has(i)); }
  if (sams.length) L0 = [...L0, ...sams.map(([lx, lz, turn]) => ['sam', lx, lz, turn ?? 0, 1])];
  const P = patrols ?? (typeof layout === 'string' ? PATROLS[layout] || [] : []);
  const hd = heading * Math.PI / 180, c = Math.cos(hd), s = Math.sin(hd);
  const local = (wx, wz) => { const dx = wx - x, dz = wz - z; return [dx * c - dz * s, dx * s + dz * c]; };
  L0 = [...L0, ...extra.map(([type, wx, wz]) => [type, ...local(wx, wz), Math.random() * 360, 1])];
  if (keepOut.length) L0 = L0.map(t => {
    let [type, lx, lz] = t, wx = x + lx * c + lz * s, wz = z - lx * s + lz * c;
    for (const K of keepOut) {
      const ax = K.b[0] - K.a[0], az = K.b[1] - K.a[1], L = Math.hypot(ax, az), ux = ax / L, uz = az / L;
      const along = (wx - K.a[0]) * ux + (wz - K.a[1]) * uz; if (along < -60 || along > L + 60) continue;
      const side = (wx - K.a[0]) * -uz + (wz - K.a[1]) * ux, need = K.half + (SIZE[type] || 15) + 10;
      if (Math.abs(side) < need) { const sg = side < 0 ? -1 : 1, push = sg * need - side; wx += -uz * push; wz += ux * push; }
    }
    return [type, ...local(wx, wz), ...t.slice(3)];
  });
  // (nothing on water: anything whose footprint would be moves to the nearest dry spot)
  if (terrain?.isWater && !SH) L0 = L0.map(t => {
    const [type, lx, lz] = t, wx = x + lx * c + lz * s, wz = z - lx * s + lz * c, [dx, dz] = dryAt(terrain, wx, wz, (SIZE[type] || 10) * 0.6);
    return dx === wx && dz === wz ? t : [type, ...local(dx, dz), ...t.slice(3)];
  });
  const L = [...L0, ...P.map(q => [q.type || q[0], 0, 0, 0])];   // (the patrols' vehicles, placed on their loops below)
  const group = new THREE.Group();
  group.name = 'base';
  const objs = await Promise.all(L.map(([type], k) => { if (!SH) return loadGround(type); if (SH.parts[k].model) return loadGround(SH.parts[k].model); const g = new THREE.Group(); g.userData.ground = { type, kind: 'part', size: new THREE.Vector3(1, 1, 1) }; return g; }));
  const lods = {}; for (let k = 0; k < L.length; k++) { const m = SH ? SH.parts[k].model : L[k][0]; if (m) lods[L[k][0]] ??= await groundLod(m); }
  if (SH) group.add(SH.group);
  const items = [], guns = [], launchers = [];
  L.forEach(([type, lx, lz, turn, out], k) => {
    if (lods[type]) lodOf(objs[k], lods[type], { min: LOD_MIN_PX });   // (few pixels wide it's drawn in low detail, under about one not at all; the HUD's boxes still show it)
    const o = objs[k], wx = x + lx * c + lz * s, wz = z - lx * s + lz * c, yaw = hd + turn * Math.PI / 180;
    // on the ground: the lowest of its footprint's corners and middle, so a slope buries its uphill side a little
    // rather than leaving the downhill side in the air
    let y = 0;
    if (terrain && !SH) {
      const sz = o.userData.ground.size, hx = sz.x / 2, hz = sz.z / 2, cy = Math.cos(yaw), sy = Math.sin(yaw);
      y = Infinity;
      for (const [a, b] of [[0, 0], [-hx, -hz], [hx, -hz], [-hx, hz], [hx, hz]]) y = Math.min(y, terrain.heightAt(wx + a * cy + b * sy, wz - a * sy + b * cy));
    }
    o.position.set(wx, y, wz); o.rotation.y = yaw;
    const sz = o.userData.ground.size;
    const it = { type, object: o, x: wx, z: wz, hp: BASE_HP[type] || 20, hp0: BASE_HP[type] || 20, alive: true, side,
      pos: new THREE.Vector3(wx, y + Math.min(sz.y * 0.45, 6), wz), r: SIZE[type] || Math.max(sz.x, sz.z) * 0.5 };
    if (SH) { const p = SH.parts[k]; Object.assign(it, { part: p, vital: !!p.vital, r: p.r, hp: p.hp, hp0: p.hp, ship: SH, fire: 0, key: { scale: p.vital ? 2.2 : 1 } }); }
    it.core = SH ? it.vital : type !== 'spaag' && type !== 'sam' && k < L0.length;   // (the base's strength: everything of it, supply dump included, but its anti-aircraft guns and its patrols)
    it.hard = hard;   // (nothing of ours hurts it (Mission 11's: only our bombers bring it down): never boxed, locked or aimed at)
    it.hit = hard ? () => {} : (dmg, at, by) => hitItem(it, dmg, at, by);
    it.obj = { position: it.pos };   // (what the camera's tracking looks at, as for an aircraft)
    if (o.userData.rig) {
      o.userData.rig.aim((Math.random() - 0.5) * 2, 0.3 + Math.random() * 0.5); o.userData.rig.spin = Math.random() * 7;
      guns.push({ it, rig: o.userData.rig, t: Math.random() * 2, on: false, yaw: 0, pitch: 0.3, acc: 0, bias: new THREE.Vector2() });
    }
    if (o.userData.launcher) launchers.push({ it, L: o.userData.launcher, yaw: 0, pitch: 0.4, held: 0, wait: SAMX.first[0] + Math.random() * (SAMX.first[1] - SAMX.first[0]), msl: null });
    group.add(o); items.push(it);
  });
  // the patrols: each the last items, driving its loop round the middle (a wobbly circle, so it doesn't look drawn
  // with compasses), on the ground, facing its way
  // (a ship: every part carried along on its deck)
  const seat = () => { for (const it of items) { const p = it.part, o = it.object; SH.toWorld(p.x, p.y, p.z, o.position); o.quaternion.copy(SH.hull.quaternion).multiply(_sq.setFromAxisAngle(_sy, p.turn * Math.PI / 180)); it.pos.copy(o.position); if (!p.vital) it.pos.y += 1.6; it.x = it.pos.x; it.z = it.pos.z; } };
  const _sq = new THREE.Quaternion(), _sy = new THREE.Vector3(0, 1, 0), _sv = new THREE.Vector3(); if (SH) seat();
  const movers = P.map((q, k) => {
    const it = items[L0.length + k];
    if (!q.route) {
      let [, R, v, a0] = q; const w = 0.15 + Math.random() * 0.1;
      // (a loop that would cross water drawn in tighter, until it's dry all round)
      const wet = (R) => terrain?.isWater && Array.from({ length: 48 }, (_, j) => j / 48 * Math.PI * 2).some(a => { const r = R * (1 + w * Math.sin(3 * a + a0)); return terrain.isWater(x + Math.cos(a) * r, z + Math.sin(a) * r); });
      for (let n = 0; n < 8 && wet(R); n++) R *= 0.85;
      return { it, R, v, a: a0, a0, w };
    }
    // an open route (q.open: a convoy on its way somewhere): driven once to its end, where it stops and stays (m.done);
    // q.d0 metres along it to start (behind its first point: still coming up the road), laid by hand round water
    if (q.open) {
      const pts = q.route, cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      return { it, route: pts, cum, len: cum[pts.length - 1], v: q.v, d: q.d0 || 0, d0: q.d0 || 0, open: true, done: false, fire: q.fire ?? null };
    }
    // a route: its length so far at each point (closed: back to the first)
    const pts = dryRoute(terrain, q.route), cum = [0];
    for (let i = 1; i <= pts.length; i++) { const a = pts[i - 1], b = pts[i % pts.length]; cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
    const len = cum[pts.length], d0 = (q.at || 0) * len;
    return { it, route: pts, cum, len, v: q.v, d: d0, d0 };
  });
  const along = (m, d) => {   // (a point on a route, d metres round it)
    if (m.open) {   // (before its start: back along the first stretch; past its end: on along the last)
      const R = m.route, n = R.length;
      const [a, b, d0, L] = d < 0 ? [R[0], R[1], 0, m.cum[1]] : d >= m.len ? [R[n - 2], R[n - 1], m.cum[n - 2], m.cum[n - 1] - m.cum[n - 2]] : (() => { let i = 1; while (m.cum[i] < d) i++; return [R[i - 1], R[i], m.cum[i - 1], m.cum[i] - m.cum[i - 1]]; })();
      const t = (d - d0) / Math.max(1e-6, L);
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    d = ((d % m.len) + m.len) % m.len;
    let i = 1; while (m.cum[i] < d) i++;
    const a = m.route[i - 1], b = m.route[i % m.route.length], t = (d - m.cum[i - 1]) / Math.max(1e-6, m.cum[i] - m.cum[i - 1]);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const drive = (m, dt) => {
    let px, pz, qx, qz;
    if (m.open) {
      m.d = Math.min(m.len, m.d + m.v * dt); if (m.d >= m.len) m.done = true;
      [px, pz] = along(m, m.d); [qx, qz] = along(m, m.d + 6);
    }
    else if (m.route) { m.d += m.v * dt; [px, pz] = along(m, m.d); [qx, qz] = along(m, m.d + 6); }
    else {
      m.a += m.v / m.R * dt;
      const r = (a) => m.R * (1 + m.w * Math.sin(3 * a + m.a0));
      px = x + Math.cos(m.a) * r(m.a); pz = z + Math.sin(m.a) * r(m.a); const a2 = m.a + 0.02; qx = x + Math.cos(a2) * r(a2); qz = z + Math.sin(a2) * r(a2);
    }
    const it = m.it, o = it.object, y = terrain ? terrain.heightAt(px, pz) : 0;
    it.x = px; it.z = pz; o.position.set(px, y, pz); o.rotation.y = Math.atan2(qx - px, qz - pz);
    it.pos.set(px, y + Math.min(o.userData.ground.size.y * 0.45, 6), pz);
  };
  for (const m of movers) drive(m, 0);
  // (a stopped convoy's turret keeps the way it was last aimed: its drive no longer turns the hull)
  const hpMax = items.reduce((n, it) => n + it.hp0, 0);
  // its strength: what's still standing of its core, each thing by its size (a hangar counts for more than a tent)
  const core = items.some(it => it.core) ? items.filter(it => it.core) : items, coreW = core.reduce((n, it) => n + it.hp0, 0);
  const standing = () => core.reduce((n, it) => n + (it.alive ? it.hp0 : 0), 0) / coreW;
  // one of ours (side 'friend'): its strength a pool of its own, a set share of it gone with every enemy hit on it
  // (weapons.js groundBlast STRIKE), whatever the hit happens to break; as it drains, whatever of the base still stands
  // beyond it goes up, a building at a time, the one nearest where the hit came in (so the ring and the base agree)
  let pool = 1;
  // (a ship: its vital parts' strength, never down to a mission's `lost` until the last of them is gone)
  const frac = () => SH ? (core.some(it => it.alive) ? 0.22 + 0.78 * core.reduce((n, it) => n + Math.max(0, it.hp), 0) / coreW : 0) : side === 'friend' ? pool : standing();
  const radius = Math.max(150, ...items.filter(it => it.core).map(it => Math.hypot(it.x - x, it.z - z) + it.r + 40));
  const near = (p) => Math.hypot(p.x - x, p.z - z) < radius;
  function strike(a, p) {
    pool = Math.max(0, pool - a);
    for (let n = 0; n < 40 && standing() > pool + 0.04; n++) {
      let best = null, bd = Infinity;
      for (const it of core) if (it.alive) { const d = Math.hypot(it.x - p.x, it.z - p.z); if (d < bd) { bd = d; best = it; } }
      if (!best) break;
      hitItem(best, 1e9, best.pos, 'strike');
    }
  }
  const centre = new THREE.Vector3(x, 0, z);
  if (terrain) centre.y = terrain.landAt(x, z);
  if (weapons) weapons.S.ground.push(...items);
  if (weapons && side === 'friend') (weapons.S.friendBases ||= []).push({ near: (p) => near(p), strike: (a, p) => strike(a, p) });
  const darkMats = new Map();

  // hit: its hit points go; at none it's destroyed (a blast, blackened, settling a little, burning and smoking)
  function hitItem(it, dmg, at, by) {
    if (!it.alive) return;
    it.hp -= dmg; it.lastBy = by;
    if (it.hp > 0) return;
    it.hp = 0; it.alive = false;
    const big = SH ? (it.vital ? 3.4 : 1.6) : it.type === 'hangar' ? 2.6 : it.type === 'tent' || it.type === 'car' ? 1.2 : 1.6;
    weapons?.explode(it.pos.clone(), new THREE.Vector3(), big, true);
    const black = (root) => root.traverse(o => {
      if (!o.isMesh) return;
      const ms = [].concat(o.material).map(m => { if (!darkMats.has(m)) { const d = m.clone(); d.color?.multiplyScalar(0.16); if (d.emissive) d.emissive.setScalar(0); darkMats.set(m, d); } return darkMats.get(m); });
      o.userData.mat0 ??= o.material; o.material = Array.isArray(o.material) ? ms : ms[0];
    });
    black(it.object); if (SH) { for (const n of SH.pieces(it.part)) black(n); if (it.vital) for (let k = 0; k < 3; k++) weapons?.explode(it.pos.clone().add(_sv.set((Math.random() - 0.5) * 14, Math.random() * 6, (Math.random() - 0.5) * 14)), new THREE.Vector3(), 2, true); it.fire = it.vital ? 1e9 : 9; onDestroyed?.(it); if (it.vital && !core.some(q => q.alive)) fall(); return; }
    it.object.rotation.x = (Math.random() - 0.5) * 0.08; it.object.rotation.z = (Math.random() - 0.5) * 0.08;
    it.object.position.y -= it.type === 'tent' ? 1.2 : it.type === 'hangar' ? 1.5 : 0.4;
    if (it.type === 'tent') it.object.scale.y = 0.4;
    weapons?.emit('groundfire', new THREE.Vector3(it.x, it.pos.y - 2, it.z), new THREE.Vector3(1, 0, 0));
    onDestroyed?.(it);
  }
  let onDestroyed = null;

  // the guns: when our jet is within reach and in sight, the turret swings onto where it will be (its lead, and the
  // drop of the rounds) and fires bursts, each starting off a little wide and walking in
  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _m = new THREE.Vector3(), _up = new THREE.Vector3();
  let hold = false;
  // fallen (its strength down to where the mission counts it destroyed): the base shot's blasts (one huge one in its
  // middle, then more across it over the next second: blast) and everything of it still standing goes up, one after
  // another over ~1.5 s; its anti-aircraft guns stay (they fight on)
  let fallQ = null, boomQ = [], onBoom = null, onSink = null;
  function blast(t0 = 0) {
    boomQ.push({ t: t0, big: true });
    for (let k = 1; k < 9; k++) boomQ.push({ t: t0 + k * 0.13 });
  }
  function fall() {
    if (fallQ) return;
    blast(0);
    if (SH) { SH.sink(); onSink?.(SH); }
    fallQ = items.filter(it => it.alive && (SH || (it.type !== 'spaag' && it.type !== 'sam'))).map(it => ({ it, t: 0.2 + Math.random() * 1.5 })).sort((a, b) => a.t - b.t);
  }
  function tick(dt) {
    if (boomQ.length) for (let i = boomQ.length - 1; i >= 0; i--) {
      const q = boomQ[i]; if ((q.t -= dt) > 0) continue; boomQ.splice(i, 1);
      if (SH) weapons?.explode(SH.point(new THREE.Vector3()), new THREE.Vector3(), q.big ? 5.5 : 2.6 + Math.random() * 1.8, true);
      else if (q.big) weapons?.explode(new THREE.Vector3(centre.x, centre.y + 8, centre.z), new THREE.Vector3(), 6, true);
      else { const its = items.filter(it => it.core); const it = its[Math.floor(Math.random() * its.length)]; if (it) weapons?.explode(it.pos.clone(), new THREE.Vector3(), 2.6 + Math.random() * 1.6, true); }
      onBoom?.(q.big);
    }
    if (fallQ?.length) { for (const q of fallQ) q.t -= dt; while (fallQ.length && fallQ[0].t <= 0) { const { it } = fallQ.shift(); hitItem(it, 1e9, it.pos, 'fall'); } }
    if (SH && !SH.gone) {
      SH.tick(dt); seat(); centre.set(SH.pose.x, SH.sea, SH.pose.z);
      const near = !hostile || Math.hypot(hostile.PLAYER.pos.x - centre.x, hostile.PLAYER.pos.z - centre.z) < 9000;
      for (const it of items) if (it.fire > 0) { it.fire -= dt; if (near && it.object.position.y > SH.sea - 2) weapons?.burn(it.pos.clone(), SH.vel, it.key); }
      if (SH.gone) for (const it of items) it.object.visible = false;
    }
    for (const m of movers) if (m.it.alive && !(m.open && m.done)) drive(m, dt);
    if (shellAt) siege(dt);
    if (launchers.length) samStep(dt);
    for (const g of guns) {
      g.rig.tick(dt);
      if (!g.it.alive || !hostile || hold || (side === 'foe' && !hostile.PLAYER.alive)) { g.on = false; continue; }   // (hold: a tutorial's lesson, its guns quiet)
      const o = g.it.object;
      _m.copy(o.position).add(_a.set(0, 2.6, 0));
      // what it shoots at: an enemy gun at us; one of ours at the nearest enemy aircraft in reach (looked for again every ~1 s)
      let ac = hostile.PLAYER;
      if (side !== 'foe') {
        if ((g.pick = (g.pick || 0) - dt) <= 0 || !g.foe?.alive || g.foe.falling || g.foe.hidden) {
          g.pick = 0.8 + Math.random() * 0.4; g.foe = null; let best = AA.reach * AA.reach * 1.44;
          for (const d of weapons?.drones || []) { if (!d.alive || d.falling || d.hidden) continue; const q = d.pos.distanceToSquared(_m); if (q < best) { best = q; g.foe = d; } }
          if (g.foe !== g.was) { g.was = g.foe; g.v = null; }
        }
        if (!g.foe) { g.on = false; continue; }
        ac = g.foe;
      }
      const dist = _m.distanceTo(ac.pos);
      if (dist > AA.reach * 1.2) { g.on = false; continue; }
      // lead: where it will be when the rounds get there (twice round), and their drop; a poor gunner: our velocity as it
      // saw it a while ago (slow to catch a turn), and only part of the lead (each burst its own)
      if (!g.v) { g.v = ac.vel.clone(); g.lead = 0.7; }
      g.v.lerp(ac.vel, Math.min(1, dt * 0.6));
      let t = dist / AA.speed;
      for (let i = 0; i < 2; i++) { _a.copy(ac.pos).addScaledVector(g.v, t * g.lead); t = _a.distanceTo(_m) / AA.speed; }
      _a.y += 0.5 * 9.81 * t * t;
      const dir = _b.subVectors(_a, _m).normalize();
      const want = Math.atan2(dir.x, dir.z) - o.rotation.y, wp = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
      // the turret swings at its pace (~70 deg/s, the guns ~50)
      const dy = Math.atan2(Math.sin(want - g.yaw), Math.cos(want - g.yaw));
      g.yaw += THREE.MathUtils.clamp(dy, -1.2 * dt, 1.2 * dt); g.pitch += THREE.MathUtils.clamp(wp - g.pitch, -0.9 * dt, 0.9 * dt);
      g.rig.aim(g.yaw, g.pitch);
      const onTarget = Math.abs(dy) < 0.08 && Math.abs(wp - g.pitch) < 0.08;
      const sight = dist < AA.reach * (side === 'foe' ? hostile.PLAYER.stealth ?? 1 : 1) && wp > 0.02 && (!weapons || weapons.clearLine(_m, ac.pos));
      g.t -= dt;
      if (g.t <= 0) {
        g.on = !g.on && sight && onTarget;
        g.t = g.on ? AA.burst[0] + Math.random() * (AA.burst[1] - AA.burst[0]) : AA.pause[0] + Math.random() * (AA.pause[1] - AA.pause[0]);
        if (g.on) { g.lead = AA.lead[0] + Math.random() * (AA.lead[1] - AA.lead[0]); g.walk = 1; g.bias.set(Math.random() - 0.5, Math.random() - 0.5).normalize(); }
      }
      if (!g.on || !sight) continue;
      g.walk = Math.max(0, g.walk - dt * 1.4);
      // where the guns point now (their own yaw and pitch), plus scatter and the burst's walk-in
      const ay = o.rotation.y + g.yaw, cp = Math.cos(g.pitch);
      const shoot = _a.set(Math.sin(ay) * cp, Math.sin(g.pitch), Math.cos(ay) * cp);
      const lat = _b.set(Math.cos(ay), 0, -Math.sin(ay));
      const up = _up.crossVectors(shoot, lat).normalize();
      shoot.addScaledVector(lat, (g.bias.x * g.walk * AA.walk) + (Math.random() - 0.5) * 2 * AA.spread).addScaledVector(up, (g.bias.y * g.walk * AA.walk) + (Math.random() - 0.5) * 2 * AA.spread).normalize();
      g.acc += dt * AA.rate;
      while (g.acc >= 1) { g.acc -= 1; hostile.fire(_m.clone().addScaledVector(shoot, 3), shoot, new THREE.Vector3(), side === 'foe' ? AA.dmg : AA.friendDmg, AA.speed, side !== 'foe', SH ? `${SH.T.word} AA gun` : 'AA gun'); }
    }
  }
  // the surface-to-air missile launchers (SAM): swing onto us, hold us, fire; one of this base's missiles up at a time
  const _l = new THREE.Vector3(), _ld = new THREE.Vector3();
  let batN = 0, batT = 0;
  function samStep(dt) {
    const P0 = hostile?.PLAYER;
    // (a missile spent: burst, or burnt out and gone from the sky (its clock left at its life, never 1e9))
    for (const l of launchers) if (l.msl && (l.msl.t >= (l.msl.life ?? 1e9) || !weapons?.S.missiles.includes(l.msl))) l.msl = null;
    // (one in the air per launcher, the base's launchers taking turns: never two let go at once)
    let up = launchers.some(l => l.msl && l.msl.t < 0.8);
    // (sharing a battery with other ships: its last launch long enough ago, by this one's own clock, and few enough still in the air)
    if (battery) {
      battery.live = (battery.live || []).filter(m => m.t < (m.life ?? 1e9) && weapons?.S.missiles.includes(m));
      if (batN !== (battery.n || 0)) { batN = battery.n || 0; batT = 0; } else batT += dt;
      if (battery.live.length >= battery.up || (batN && batT < battery.gap)) up = true;
    }
    for (const l of launchers) {
      if (!l.it.alive) { l.L.loaded(false); continue; }
      if (l.wait > 0) { l.wait -= dt; if (l.wait <= 0 && !l.ready) { l.ready = true; l.L.loaded(true); } }
      if (!P0 || hold || side !== 'foe' || !P0.alive) { l.held = 0; continue; }
      const o = l.it.object; _l.copy(o.position).setY(o.position.y + 5);
      const dist = _l.distanceTo(P0.pos), agl = P0.pos.y - (terrain ? terrain.heightAt(P0.pos.x, P0.pos.z) : 0);
      // (sees us: in reach, not hugging the ground, in its line of sight; checked again every ~0.5 s)
      if ((l.look = (l.look ?? 0) - dt) <= 0) { l.look = 0.4 + Math.random() * 0.2; l.sees = dist < SAMX.reach * (P0.stealth ?? 1) && agl > SAMX.low && Math.asin(THREE.MathUtils.clamp((P0.pos.y - _l.y) / Math.max(dist, 1), -1, 1)) > SAMX.minEl && (!weapons || weapons.clearLine(_l, P0.pos)); }
      if (!l.sees || dist < SAMX.min) { l.held = Math.max(0, l.held - dt); continue; }
      _ld.subVectors(P0.pos, _l).normalize();
      if (Math.asin(THREE.MathUtils.clamp(_ld.y, -1, 1)) < SAMX.minEl) { l.held = Math.max(0, l.held - dt); continue; }   // (dropped below its level since the last look)
      const want = Math.atan2(_ld.x, _ld.z) - o.rotation.y, wp = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(_ld.y, -1, 1)) + 0.12, 0.15, 1.2);
      const dy = Math.atan2(Math.sin(want - l.yaw), Math.cos(want - l.yaw));
      l.yaw += THREE.MathUtils.clamp(dy, -SAMX.yaw * dt, SAMX.yaw * dt); l.pitch += THREE.MathUtils.clamp(wp - l.pitch, -SAMX.pitch * dt, SAMX.pitch * dt);
      l.L.aim(l.yaw, l.pitch);
      const on = l.L.up || (Math.abs(dy) < 0.06 && Math.abs(wp - l.pitch) < 0.06);   // (up: a ship's cells, fired straight up)
      l.held = on ? l.held + dt : Math.max(0, l.held - dt);
      if (l.ready && !up && !l.msl && l.held > SAMX.lock) {
        const ay = o.rotation.y + l.yaw, cp = Math.cos(l.pitch), dir = l.L.up ? new THREE.Vector3(_ld.x * 0.3, 1, _ld.z * 0.3).normalize() : new THREE.Vector3(Math.sin(ay) * cp, Math.sin(l.pitch), Math.cos(ay) * cp);
        l.msl = hostile.launchFrom(l.L.muzzle(new THREE.Vector3()), dir, l.L.fly(), SAMX.msl || undefined, SH ? `${SH.T.word} missile launcher` : undefined);
        if (battery) { battery.live.push(l.msl); battery.n = (battery.n || 0) + 1; }
        l.L.loaded(false); l.ready = false; l.wait = SAMX.reload; l.held = 0; up = true;
        weapons?.S.fx?.push({ kind: 'smoke', p: o.position.clone().setY(o.position.y + 2), v: new THREE.Vector3(0, 2, 0), t: 0, life: 3, s: 6, seed: Math.random(), spread: 4, fade: 0.6 });
        break;
      }
    }
  }
  // the siege (shellAt: the base they're after): a convoy's tanks and howitzers, once at the end of their route,
  // swing their turrets onto something of it still standing and fire, tanks flat and often, howitzers lobbed and
  // slower; each round a glowing slug flying a real arc, bursting where it lands (weapons.groundBlast on our side's
  // things: the base's pool takes STRIKE.tank / .shell for every one that lands inside it)
  const SIEGE = { tank: { every: [9, 12], T: (d) => 0.4 + d / 1100, spread: 14, D: 10, R: 15, by: 'tank', size: 0.9 },
    artillery: { every: [12, 16], T: (d) => 9 + d / 700, spread: 40, D: 20, R: 25, by: 'shell', size: 1.5 } };
  const shells = [], shellGeo = new THREE.CylinderGeometry(0.25, 0.25, 3, 6).rotateX(Math.PI / 2);
  const shellMat = new THREE.MeshBasicMaterial({ color: 0xffd27a, fog: false });
  const _g = new THREE.Vector3(0, -9.81, 0), _s = new THREE.Vector3(), _t = new THREE.Vector3();
  function siege(dt) {
    const B = hold ? null : shellAt();
    for (const m of movers) {
      const o = m.it.object, cn = o.userData.cannon, S0 = SIEGE[m.it.type];
      m.it.shelling = !!(m.open && m.done && m.it.alive && cn && S0 && B);   // (main.js: the ring's pointer to whoever is attacking our base)
      if (!m.it.shelling) continue;
      // (a target: something of the base still standing, picked again now and then)
      if (!m.tgt?.alive || (m.retgt = (m.retgt ?? 0) - dt) <= 0) {
        // (nothing left standing: the base's middle, its strength still draining)
        const left = B.items.filter(it => it.alive && it.core);
        m.tgt = left.length ? left[Math.floor(Math.random() * left.length)] : { alive: true, x: B.centre.x + (Math.random() - 0.5) * 120, z: B.centre.z + (Math.random() - 0.5) * 120, pos: new THREE.Vector3(B.centre.x, B.centre.y + 2, B.centre.z) };
        m.retgt = left.length ? 20 + Math.random() * 20 : 8;
        m.t ??= 2 + Math.random() * 6;
      }
      if (!m.tgt) continue;
      // (where to aim: a round flying T seconds to land on it, a little off each time)
      if (!m.aimAt) m.aimAt = new THREE.Vector3();
      _s.set(o.position.x, o.position.y + 2.6, o.position.z);
      const dist = Math.hypot(m.tgt.x - _s.x, m.tgt.z - _s.z), T = S0.T(dist);
      _t.set(m.tgt.x, m.tgt.pos.y - 2, m.tgt.z);
      const v = _t.clone().sub(_s).addScaledVector(_g, -0.5 * T * T).divideScalar(T);
      const yaw = Math.atan2(v.x, v.z) - o.rotation.y, pitch = Math.atan2(v.y, Math.hypot(v.x, v.z));
      m.yaw = m.yaw ?? 0; m.pitch = m.pitch ?? 0;
      const dy = Math.atan2(Math.sin(yaw - m.yaw), Math.cos(yaw - m.yaw));
      m.yaw += THREE.MathUtils.clamp(dy, -0.5 * dt, 0.5 * dt); m.pitch += THREE.MathUtils.clamp(pitch - m.pitch, -0.25 * dt, 0.25 * dt);
      cn.aim(m.yaw, m.pitch);
      if ((m.t -= dt) > 0 || Math.abs(dy) > 0.05) continue;
      m.t = S0.every[0] + Math.random() * (S0.every[1] - S0.every[0]);
      // fire: off a little (spread at the far end), a flash and a puff at the muzzle
      const off = new THREE.Vector3((Math.random() - 0.5) * 2, 0, (Math.random() - 0.5) * 2).multiplyScalar(S0.spread);
      const v2 = _t.clone().add(off).sub(_s).addScaledVector(_g, -0.5 * T * T).divideScalar(T);
      const dir = v2.clone().normalize(), mz = _s.clone().addScaledVector(dir, m.it.type === 'tank' ? 6 : 8);
      weapons?.explode(mz, new THREE.Vector3(), S0.size * 0.35);
      weapons?.S.onShot?.(mz);
      const mesh = new THREE.Mesh(shellGeo, shellMat); mesh.scale.setScalar(S0.size); mesh.position.copy(mz); group.add(mesh);
      shells.push({ p: mz, v: v2, t: 0, mesh, S: S0 });
    }
    for (let i = shells.length - 1; i >= 0; i--) {
      const q = shells[i];
      q.v.addScaledVector(_g, dt); q.p.addScaledVector(q.v, dt); q.t += dt;
      q.mesh.position.copy(q.p); q.mesh.lookAt(_s.copy(q.p).add(q.v));
      const gy = terrain ? terrain.heightAt(q.p.x, q.p.z) : 0;
      if (q.p.y > gy && q.t < 60) continue;
      q.p.y = Math.max(q.p.y, gy);
      weapons?.explode(q.p.clone(), new THREE.Vector3(), q.S.size * 1.3, true);
      weapons?.groundBlast(q.p.clone(), q.S.D, q.S.R, 'friend', q.S.by);
      group.remove(q.mesh); shells.splice(i, 1);
    }
  }
  // everything whole again (a restart)
  function reset() {
    fallQ = null; boomQ = []; pool = 1;
    for (const q of shells) group.remove(q.mesh); shells.length = 0;
    for (const it of items) {
      it.hp = it.hp0; it.alive = true;
      it.object.traverse(o => { if (o.isMesh && o.userData.mat0) { o.material = o.userData.mat0; delete o.userData.mat0; } });
      if (SH) { it.fire = 0; it.object.visible = true; continue; }
      it.object.rotation.x = it.object.rotation.z = 0; it.object.scale.y = 1;
      it.object.position.y = it.pos.y - Math.min(it.object.userData.ground.size.y * 0.45, 6);
    }
    if (SH) { SH.hull.traverse(o => { if (o.isMesh && o.userData.mat0) { o.material = o.userData.mat0; delete o.userData.mat0; } }); SH.reset(); seat(); centre.set(SH.pose.x, SH.sea, SH.pose.z); }
    for (const g of guns) { g.on = false; g.t = Math.random() * 2; }
    if (battery) { battery.n = 0; battery.live = []; }
    for (const l of launchers) { l.msl = null; l.ready = false; l.held = 0; l.wait = SAMX.first[0] + Math.random() * (SAMX.first[1] - SAMX.first[0]); l.L.loaded(false); }
    for (const m of movers) { m.a = m.a0; m.d = m.d0; m.done = false; m.tgt = null; m.t = undefined; m.yaw = m.pitch = 0; m.it.object.userData.cannon?.aim(0, 0); drive(m, 0); }
  }
  const hp = () => items.reduce((n, it) => n + Math.max(0, it.hp), 0);
  return { group, items, guns, launchers, movers, centre, side, hpMax, hp, frac, tick, reset, fall, get fallen() { return !!fallQ; }, get hold() { return hold; }, set hold(v) { hold = v; }, blast, set onBoom(f) { onBoom = f; }, set onDestroyed(f) { onDestroyed = f; }, ship: SH, set onSink(f) { onSink = f; } };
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
