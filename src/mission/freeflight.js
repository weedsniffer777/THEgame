import { AIRBATTLE } from './airbattle.js';
import { MISSION2, convoyRoute } from './mission2.js';
import { findFlat } from './base.js';

// Free flight's settings (save.free, set in the lobby's FREE FLIGHT screen) turned into a config for the ground-attack
// module (mission2.js createMission2, M.free: it never ends, nothing counts as won or failed, no mission area):
//   tod      the hour of day (world/sky.js setTimeOfDay), 0-24
//   air      how many enemy aircraft are up at once (0-8): they come in from beyond sight, one after another, and a
//            new one for each that falls; 0 = none
//   types    which kinds fly: 'fighter' (the early swept-wing jet), 'light' (the camo F-5 flown as a fighter, with
//            heat seekers and flares), 'heavy' (the Su-30 with long-range missiles)
//   bases    how many enemy bases (0-3), spread out over the map 6-12 km from where we start, each flattest dry ground
//   units    what a base has besides its hangars, trucks, tents and towers: 'aa' (anti-aircraft guns), 'sam' (missile
//            launchers), 'tank', 'artillery', and 'convoy' (vehicles driving between the bases (or out and back from
//            the one))
//   respawn  a base that has fallen is back whole 90 s later

export const FREE_TYPES = [['fighter', 'Fighter', 'fighter'], ['light', 'Light fighter', 'escort'], ['heavy', 'Heavy fighter', 'heavy']];   // [id, the plain words, picture]
export const FREE_UNITS = [['aa', 'AA gun', 'aagun'], ['sam', 'Missile launcher', 'sam'], ['tank', 'Tank', 'tank'], ['artillery', 'Artillery', 'artillery'], ['convoy', 'Truck', 'truck']];
export const FREE_DEFAULT = () => ({ tod: 12, air: 2, types: ['fighter'], bases: 0, units: ['aa'], respawn: false });
export const FREE_LIMITS = { air: [0, 8], bases: [0, 3] };

// the settings as the save holds them (anything missing or out of range put right)
export function freeSettings(f) {
  const D = FREE_DEFAULT(), s = { ...D, ...(f || {}) };
  const num = (v, lo, hi, d) => Number.isFinite(+v) ? Math.min(hi, Math.max(lo, Math.round(+v))) : d;
  s.tod = Number.isFinite(+s.tod) ? Math.min(24, Math.max(0, +s.tod)) : 12;
  s.air = num(s.air, ...FREE_LIMITS.air, D.air); s.bases = num(s.bases, ...FREE_LIMITS.bases, D.bases);
  s.types = (Array.isArray(s.types) ? s.types : D.types).filter(t => FREE_TYPES.some(x => x[0] === t));
  s.units = (Array.isArray(s.units) ? s.units : D.units).filter(u => FREE_UNITS.some(x => x[0] === u));
  s.respawn = !!s.respawn;
  return s;
}

// what's known before the terrain is in: the fighters' pool (plain ones first, then light, then heavy: the order the
// roster is built in), the layout, the tunes. freeFill puts the bases and the start in once the map is loaded.
export function freeInit(f, map) {
  const s = freeSettings(f), kinds = s.air > 0 ? FREE_TYPES.map(t => t[0]).filter(t => s.types.includes(t)) : [];
  const pool = kinds.length ? Math.min(30, Math.max(12, s.air * 4)) : 0, each = kinds.length ? Math.ceil(pool / kinds.length) : 0;
  const fighters = [];
  for (const k of kinds) for (let i = 0; i < each; i++) fighters.push({ late: true, from: 'spawn', up: 1500, light: k === 'light', heavy: k === 'heavy' });
  return {
    free: true, s, map, layout: 'plains', heading: 0, start: { x: 0, z: 0, alt: 3000, speed: 230 },
    bases: [], area: { from: 0, to: 0, half: 0, lim: 0 }, route: null, convoys: [], fighters,
    aaTune: MISSION2.aaTune, fighterTune: { ...AIRBATTLE.fighterTune, spot: 6500 }, lightTune: AIRBATTLE.lightTune, heavyTune: AIRBATTLE.heavyTune,
    spawn: { cap: s.air, field: -1, first: 4, every: [5, 11], dist: [5500, 9000] }, lost: 0.2, respawnAfter: s.respawn ? 90 : 0,
  };
}

// once the terrain is in (T) and we know where we start (sp: { x, y, z, heading, speed }): the start, the area (the whole
// map), the bases on flat dry ground ahead of us and their convoys
export function freeFill(M, T, sp) {
  const s = M.s, x0 = T.ox + 800, x1 = T.ox + T.w * T.s - 800, z0 = T.oz + 800, z1 = T.oz + T.h * T.s - 800;
  M.heading = sp.heading; M.start = { x: sp.x, z: sp.z, alt: sp.y, speed: sp.speed };
  M.areaPoly = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  const hd = sp.heading * Math.PI / 180, spots = [];
  for (let i = 0; i < s.bases; i++) {
    for (let tries = 0; tries < 12 && spots.length === i; tries++) {
      const a = hd + (i - (s.bases - 1) / 2) * 0.95 + (Math.random() - 0.5) * 0.5 + (tries ? (Math.random() - 0.5) * 2 : 0), d = 6500 + i * 1500 + Math.random() * 2500 + tries * 400;
      const cx = Math.min(x1 - 2000, Math.max(x0 + 2000, sp.x + Math.sin(a) * d)), cz = Math.min(z1 - 2000, Math.max(z0 + 2000, sp.z - Math.cos(a) * d));
      const f = findFlat(T, cx, cz, { radius: 2500, step: 250 });
      if (f && spots.every(p => Math.hypot(p.x - f.x, p.z - f.z) > 3500) && Math.hypot(f.x - sp.x, f.z - sp.z) > 4000) spots.push({ x: f.x, z: f.z });
    }
  }
  const aa = s.units.includes('aa'), sam = s.units.includes('sam');
  M.bases = spots.map((p, i) => {
    const ex = [];
    // (armour standing about the base: a little way out, spread round it)
    const ring = (type, n, r, a0) => { for (let k = 0; k < n; k++) { const a = a0 + k * 2 * Math.PI / n; ex.push([type, p.x + Math.cos(a) * r, p.z + Math.sin(a) * r]); } };
    if (s.units.includes('tank')) ring('tank', 3, 190, 0.4 + i);
    if (s.units.includes('artillery')) ring('artillery', 2, 230, 2.2 + i);
    return { x: p.x, z: p.z, aa: aa ? 3 : 0, aaPick: [1, 3, 5], sams: sam ? [[-260, -220, 200], [330, 210, 40]] : [], extra: ex };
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
