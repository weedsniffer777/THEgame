import { AIRFIELDS } from '../world/airfields.js';
import { AIRBATTLE } from './airbattle.js';
import { MISSION2, convoyRoute } from './mission2.js';
import { findFlat } from './base.js';
import { formation, routeLength } from './ships.js';
import { SHIP_ROUTES } from './shipRoutes.js';

// Free flight's settings (save.free, set in the lobby's FREE FLIGHT screen) turned into a config for the ground-attack
// module (mission2.js createMission2, M.free: it never ends, nothing counts as won or failed, no mission area):
//   tod      the hour of day (world/sky.js setTimeOfDay), 0-24
//   air      how many enemy aircraft are up at once (0-20), spread over the map at the start; 0 = none
//   airRespawn  a new one comes in (from beyond sight round us) for each that falls
//   types    which kinds fly: 'fighter' (the early swept-wing jet), 'light' (the camo F-5 flown as a fighter, with
//            heat seekers and flares), 'heavy' (the Su-30 with long-range missiles), 'attacker' (the Su-25, flown as a
//            fighter), 'bomber' and 'awacs' (the radar plane): those two circle where they are
//   seed     where the bases and the first aircraft go (freeSpots): the lobby's reroll picks a new one
//   bases    how many enemy bases (0-3), spread out over the map 6-12 km from where we start, each flattest dry ground
//   units    what stands round a base's buildings (hangars, tents, towers), 20 slots of the ticked types only: 'aa'
//            (anti-aircraft guns), 'sam' (missile launchers), 'tank', 'artillery', and 'convoy' (trucks at the bases and
//            vehicles driving between them (or out and back from the one))
//   respawn  a base that has fallen is back whole 90 s later

export const FREE_TYPES = [['fighter', 'Fighter', 'fighter'], ['light', 'Light fighter', 'escort'], ['heavy', 'Heavy fighter', 'heavy'], ['attacker', 'Attacker', 'attacker'], ['bomber', 'Bomber', 'bomber'], ['awacs', 'Radar plane', 'awacs'], ['tilt', 'Tiltrotor', 'tiltrotor'], ['heli', 'Helicopter', 'helicopter']];   // [id, the plain words, picture]
export const FREE_UNITS = [['aa', 'AA gun', 'aagun'], ['sam', 'Missile launcher', 'sam'], ['tank', 'Tank', 'tank'], ['artillery', 'Artillery', 'artillery'], ['convoy', 'Truck', 'truck']];
export const FREE_SHIPS = [['frigate', 'Frigate', 'frigate'], ['destroyer', 'Destroyer', 'destroyer'], ['carrier', 'Carrier', 'carrier']];
export const FREE_DEFAULT = () => ({ ships: 0, shipRespawn: true, shipTypes: ['frigate', 'destroyer'], tod: 12, air: 4, airRespawn: true, types: ['fighter'], bases: 0, units: ['aa'], respawn: true, seed: 1 });
export const FREE_LIMITS = { air: [0, 20], bases: [0, 3], ships: [0, 10] };
export const hasSea = (map) => !!SHIP_ROUTES[map];   // (a map with water enough for ships)
// the airfields free flight can start on, per map (world metres: each runway's two ends, from the aerial photos; the
// same runways the missions use): AIRPORT 1, 2... in the lobby; we stand 60 m in from the first end, facing down it
export const FREE_FIELDS = AIRFIELDS;   // (world/airfields.js)
export function fieldStart(F) {
  const dx = F.b[0] - F.a[0], dz = F.b[1] - F.a[1], L = Math.hypot(dx, dz);
  return { x: F.a[0] + dx / L * 60, z: F.a[1] + dz / L * 60, heading: ((Math.atan2(dx, -dz) * 180 / Math.PI) + 360) % 360 };
}
// (the field picked on a map: the settings' spawn[map], an index into FREE_FIELDS; anything else, in the air)
export const fieldOf = (s, map) => { const i = s?.spawn?.[map]; return Number.isInteger(i) ? FREE_FIELDS[map]?.[i] || null : null; };
// (the kinds that circle where they are instead of fighting: weapons.js flies them by mission/airbattle.js circleAI)
export const FREE_CIRCLE = ['bomber', 'awacs'];

// where things go, as fractions of the map (each map 40 km across, start = [x, y] of where we start): the bases (flat
// ground is looked for round each once the map is in) and the aircraft up at the start, spread over the whole map at
// random by the seed (the same seed, the same spread: the lobby's picture shows what the run will have), the bases at
// least ~5.5 km apart and ~6 km from us, the aircraft ~4.5 km from us
export function freeSpots(s, start) {
  let t = (s.seed >>> 0) || 1;
  const rnd = () => { t = (t + 0x6D2B79F5) >>> 0; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
  const pick = (n, lo, hi, fromUs, apart, list = []) => {
    const out = [];
    for (let k = 0; out.length < n && k < n * 300; k++) {
      const p = [lo + rnd() * (hi - lo), lo + rnd() * (hi - lo)], far = k > n * 200 ? 0.5 : 1;   // (crowded: the gaps relax)
      if (Math.hypot(p[0] - start[0], p[1] - start[1]) < fromUs * far) continue;
      if ([...out, ...list].some(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < apart * far)) continue;
      out.push(p);
    }
    return out;
  };
  const bases = pick(s.bases, 0.12, 0.88, 0.15, 0.14);
  const air = pick(s.air, 0.08, 0.92, 0.11, 0.045);
  return { bases, air };
}
// the enemy ships (maps with water enough: shipRoutes.js): up to 10, in groups of 2 to 4 (a lone one if it's the only one),
// each group on a route of its own, by the seed too: { route, at, type, along, side } as ships.js makeShip takes them.
// A carrier leads its group, on a route with room for its turns
export function freeShips(s, map) {
  const R = SHIP_ROUTES[map]; let n = R && s.shipTypes.length ? s.ships : 0; if (!n) return [];
  let t = ((s.seed >>> 0) * 7 + 11) >>> 0; const rnd = () => { t = (t + 0x6D2B79F5) >>> 0; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
  const groups = []; while (n > 0) { let g = Math.min(n, 2 + Math.floor(rnd() * 3)); if (n - g === 1) g += g < 4 ? 1 : -1; groups.push(g); n -= g; }
  while (groups.length > R.length) groups[groups.length - 2] = Math.min(4, groups[groups.length - 2] + groups.pop());
  const left = R.map((r, i) => [rnd() + (r[5] ? 0 : 0.5), i]).sort((a, b) => a[0] - b[0]).map(q => q[1]), out = [], small = s.shipTypes.filter(k => k !== 'carrier');
  let k = Math.floor(rnd() * 9), big = s.shipTypes.includes('carrier') ? (small.length ? Math.ceil(s.ships / 5) : s.ships) : 0;
  for (const g of groups) {
    const wide = left.findIndex(i => R[i][5] >= 200), lead = big > 0 && wide >= 0, route = R[left.splice(lead ? wide : 0, 1)[0]], at = rnd();
    formation(route, g, lead).forEach(([along, side], i) => { const c = lead && (i === 0 || !small.length); if (c) big--; if (!c && !small.length) return; out.push({ route, at, along, side, speed: lead ? 8.5 : 9.5, type: c ? 'carrier' : small[k++ % small.length] }); });
  }
  return out;
}

// the settings as the save holds them (anything missing or out of range put right)
export function freeSettings(f) {
  const D = FREE_DEFAULT(), s = { ...D, ...(f || {}) };
  const num = (v, lo, hi, d) => Number.isFinite(+v) ? Math.min(hi, Math.max(lo, Math.round(+v))) : d;
  s.tod = Number.isFinite(+s.tod) ? Math.min(24, Math.max(0, +s.tod)) : 12;
  s.air = num(s.air, ...FREE_LIMITS.air, D.air); s.bases = num(s.bases, ...FREE_LIMITS.bases, D.bases);
  s.ships = num(s.ships, ...FREE_LIMITS.ships, D.ships);
  s.shipTypes = (Array.isArray(s.shipTypes) ? s.shipTypes : D.shipTypes).filter(t => FREE_SHIPS.some(x => x[0] === t)); if (!s.shipTypes.length) s.shipTypes = D.shipTypes;
  s.types = (Array.isArray(s.types) ? s.types : D.types).filter(t => FREE_TYPES.some(x => x[0] === t));
  s.units = (Array.isArray(s.units) ? s.units : D.units).filter(u => FREE_UNITS.some(x => x[0] === u));
  s.shipRespawn = s.shipRespawn !== false; s.respawn = s.respawn !== false; s.airRespawn = s.airRespawn !== false;
  s.seed = Number.isFinite(+s.seed) ? (+s.seed >>> 0) || 1 : 1;
  s.spawn = s.spawn && typeof s.spawn === 'object' && !Array.isArray(s.spawn) ? { ...s.spawn } : {};
  if (!s.types.length) s.types = ['fighter'];
  return s;
}

// what's known before the terrain is in: the fighters' pool (plain ones first, then light, then heavy: the order the
// roster is built in), the layout, the tunes. freeFill puts the bases and the start in once the map is loaded.
const ORDER = FREE_TYPES.map(t => t[0]), AIR_MAX = 30;
export function freeInit(f, map) {
  const s = freeSettings(f), ships = freeShips(s, map), kinds = s.air > 0 ? FREE_TYPES.map(t => t[0]).filter(t => s.types.includes(t)) : [];
  // (respawning: a pool of each kind to draw from, the one that fell back in the pool; not: just the ones up at the start,
  // shared out between the kinds)
  const fighters = [], add = (k) => fighters.push({ late: true, from: 'spawn', up: k === 'tilt' ? 260 : k === 'heli' ? 150 : 1500, kind: k, light: k === 'light', heavy: k === 'heavy' });
  if (kinds.length && s.airRespawn) { const each = Math.ceil(Math.min(36, Math.max(12, s.air * 2)) / kinds.length); for (const k of kinds) for (let i = 0; i < each; i++) add(k); }
  else if (kinds.length) { const n = kinds.map((k, i) => Math.floor(s.air / kinds.length) + (i < s.air % kinds.length ? 1 : 0)); kinds.forEach((k, i) => { for (let j = 0; j < n[i]; j++) add(k); }); }
  // (the ships' own aircraft, on top of the ones asked for, never more than 30 in all: a helicopter for each destroyer and
  // frigate, a tiltrotor and a helicopter for each carrier, then up to four jets on its deck)
  let room = AIR_MAX - s.air; const own = s.airRespawn ? 99 : 0, put = (F) => { if (room > 0) { room--; fighters.push({ ...F, own }); } }, decks = ships.map((q, i) => i).filter(i => ships[i].type === 'carrier');
  ships.forEach((q, i) => put({ kind: 'heli', ship: i, r: q.type === 'carrier' ? 620 : 420, a: i * 1.9, up: 130 + (i % 4) * 14 }));
  for (const i of decks) put({ kind: 'tilt', ship: i, r: 800, a: i, up: 270 });
  for (let j = 0; j < 4; j++) for (const i of decks) { const k = j % 2 ? 'heavy' : 'light'; put({ kind: k, light: k === 'light', heavy: k === 'heavy', deck: [0, 2, 4, 3][j], ship: i }); }
  fighters.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));   // (in FREE_TYPES order, as the roster is built)
  return {
    free: true, s, map, field: fieldOf(s, map), layout: 'free', heading: 0, start: { x: 0, z: 0, alt: 3000, speed: 230 },
    ships, samTune: { reach: 9000, lock: 4, reload: 34, first: [8, 30] },   // (the ships' launchers)
    bases: [], area: { from: 0, to: 0, half: 0, lim: 0 }, route: null, convoys: [], fighters,
    aaTune: MISSION2.aaTune, fighterTune: { ...AIRBATTLE.fighterTune, spot: 6500 }, lightTune: AIRBATTLE.lightTune, heavyTune: AIRBATTLE.heavyTune,
    attackTune: { ...AIRBATTLE.fighterTune, spot: 6500, vMax: 262, speed: [190, 240], g: 6, g0: 7 }, circleTune: { speed: 170, bank: 0.3 },
    spawn: { cap: s.air, field: -1, first: 4, every: [5, 11], dist: [5500, 9000] }, lost: 0.2, respawnAfter: s.respawn ? 90 : 0, shipAfter: s.shipRespawn ? 120 : 0,   // (a fallen base, a sunk ship: back after so long)
    ends: (!s.airRespawn || !s.air) && (!s.respawn || !s.bases) && (!s.shipRespawn || !ships.length),   // (nothing in it comes back: destroying it all wins; a box over nothing doesn't count)
  };
}

// once the terrain is in (T) and we know where we start (sp: { x, y, z, heading, speed }): the start, the area (the whole
// map), the bases on flat dry ground ahead of us and their convoys
export function freeFill(M, T, sp) {
  const s = M.s, x0 = T.ox + 800, x1 = T.ox + T.w * T.s - 800, z0 = T.oz + 800, z1 = T.oz + T.h * T.s - 800;
  M.heading = sp.heading; M.start = { x: sp.x, z: sp.z, alt: sp.y, speed: sp.speed }; M.ground = sp.ground ? { x: sp.x, z: sp.z, heading: sp.heading } : null;
  M.areaPoly = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  // (the spread the seed gives, the same the lobby's picture shows: map fractions to world metres, each base on the
  // flattest dry ground near its spot)
  const MX0 = T.ox, MZ0 = T.oz, MW = T.w * T.s, MH = T.h * T.s, toW = (f) => [MX0 + f[0] * MW, MZ0 + f[1] * MH];
  const SP = freeSpots(s, [(sp.x - MX0) / MW, (sp.z - MZ0) / MH]), spots = [];
  for (const f of SP.bases) {
    const [cx, cz] = toW(f), g = findFlat(T, cx, cz, { radius: 2000, step: 250 }) || { x: cx, z: cz };
    if (spots.every(p => Math.hypot(p.x - g.x, p.z - g.z) > 3000)) spots.push({ x: g.x, z: g.z });
  }
  M.spots0 = SP.air.map(toW); M.spots = M.spots0.slice();   // (the aircraft up at the start: mission2.js send puts each of the first ones on one)
  // (each base: its buildings and ~20 slots round it, every one filled with a unit type the player ticked, nothing else:
  // only AA guns ticked, a ring of AA guns; trucks only if Truck is ticked. Two rings, the inner ~150 m out, the outer
  // ~280 m; the types dealt out in turn from a shuffled start, so each base mixes them)
  const KIND = { aa: 'spaag', sam: 'sam', tank: 'tank', artillery: 'artillery', convoy: 'truck' };
  const kinds = s.units.map(u => KIND[u]).filter(Boolean), SLOTS = 20;
  let seed = (s.seed || 1) * 9301 + 49297; const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
  M.layout = 'free';
  M.bases = spots.map((p, i) => {
    const ex = [];
    if (kinds.length) {
      const k0 = Math.floor(rnd() * kinds.length);
      for (let k = 0; k < SLOTS; k++) {
        const inner = k < 8, n = inner ? 8 : SLOTS - 8, j = inner ? k : k - 8;
        const a = (j + 0.5 * (inner ? 0 : 1)) * 2 * Math.PI / n + i * 0.7 + (rnd() - 0.5) * 0.25, r = (inner ? 150 : 280) + (rnd() - 0.5) * 50;
        ex.push([kinds[(k0 + k) % kinds.length], p.x + Math.cos(a) * r, p.z + Math.sin(a) * r]);
      }
    }
    return { x: p.x, z: p.z, aa: 0, aaPick: [], sams: [], extra: ex };
  });
  if (s.units.includes('convoy') && spots.length) {
    // (between the bases; with one, out to a spot a few km off and back)
    let pts = spots;
    if (spots.length < 2) {
      const q = findFlat(T, spots[0].x + 3200, spots[0].z + 1800, { radius: 2000, step: 250 });
      pts = [spots[0], q && Math.hypot(q.x - spots[0].x, q.z - spots[0].z) > 1500 ? q : { x: spots[0].x - 3000, z: spots[0].z }];
    }
    M.route = convoyRoute(T, pts);
    M.convoys = [{ at: 0, v: 9, types: ['car', 'truck', 'truck'] }, { at: 0.5, v: 8, types: ['truck', 'car'] }];
  }
  return M;
}
