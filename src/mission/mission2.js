import * as THREE from 'three';
import { bandArea, edgeDistance } from './area.js';
import { fighterAI } from './fighters.js';
import { circleAI, AIRBATTLE } from './airbattle.js';
import { rotorAI } from './rotor.js';
import { SHIPS, formation, sail, routeLength } from './ships.js';
import { SHIP_ROUTES } from './shipRoutes.js';

// The ground-attack missions (one module, a config each): Mission 2 (MISSION2: one small base on the LAKE's shore,
// easy) and Mission 4 (MISSION4, below: the PLAINS' three bases, the hardest so far).
//
// Mission 2: destroy the enemy base: one, spread out (base.js LAYOUTS.lake: two hangars, trucks and APCs, tents, two
// towers, three anti-aircraft guns right next to it) on the flat south shore of the LAKE map's middle basin
// (terrain/lucerne); we start ~10 km short of it. A convoy drives the shore road east of it, there and back (~4 km).
// Five fighters: two circling over the base, one high over it, two more sent in later. The guns and the
// fighters are easier than Mission 3's (aaTune / fighterTune). Same rules otherwise.
export const MISSION2 = {
  map: 'lucerne',
  heading: 115,
  start: { x: -10863, z: 2424, alt: 1500, speed: 210 },        // (~10 km short of the base)
  layout: 'lake',
  // (on the airfield's north side, clear of its runway: nothing of the base is placed on it, base.js keepOut)
  bases: [{ x: -1878, z: 6486, aa: 2 }],
  runway: { a: [-2962, 7362], b: [-1025, 6450], half: 45 },    // (its two ends, from the aerial photo; the fighters take off from it)
  // two more guns on the ridge between our start and the base (its two highest points on our way in)
  hillAA: [[-4573, 5267], [-3100, 5700]],                  // (on the ridge's tops between our start and the base: the front spur on our line in, ~930 m, and the summit, ~990 m)
  area: { from: -3000, to: 16000, half: 8000, lim: 19600 },     // (~19 x 16 km)
  route: null, convoys: [],
  fighters: [
    { base: 0, out: 1200, a: 0.6, r: 1400, up: 1400 },                               // two circling over the base
    { base: 0, out: 1200, a: 0.6 + Math.PI, r: 1400, up: 1700 },
    { mid: true, out: 0, a: 2, r: 2600, up: 2600 },                                   // one high over it and the lake
    // more through the mission (spawn): a pool sent in one at a time
    ...Array.from({ length: 10 }, () => ({ late: true, from: 'spawn', up: 1500 })),
    { kind: 'heli', base: 0, r: 480, a: 1.8, up: 150 },                               // (a helicopter going round it: unarmed, a few extra points)
  ],
  // the fighters sent in: never more than `cap` of ours up at once (the patrols counted), one every `every` s while
  // there's room, turn about off the airfield (its runway) and from beyond the area on a random side; once the base
  // they fly from (`field`) has fallen, only from beyond the area and half as often
  spawn: { cap: 3, field: 0, first: 60, every: [45, 70] },
  // the air-to-ground tutorial (main.js agStep: 'tutorial2', the first Mission 2 after Mission 1, and the lobby's
  // AIR-TO-GROUND TUTORIAL, 'basic2'): we start where the mission does; a tight cluster of three trucks and an
  // anti-aircraft gun stands on a ledge of the ridge's near slope, ~6.5 km ahead on our line in (along our heading
  // from the start, metres to the right; ~630 m up, in sight from the start), the lesson's targets (its gun holds its
  // fire); the ridge's own two guns aren't there; until they're down the base's guns hold their fire, its fighters
  // keep circling and the mission's clock (the late ones) waits
  tut: { along: 0, targets: [['truck', 6470, -60], ['truck', 6505, -35], ['truck', 6440, -95], ['spaag', 6495, -105]] },
  aaTune: { burst: [0.6, 1.1], pause: [2.0, 3.4], lead: [0.3, 0.7], spread: 0.014 },
  fighterTune: { react: [0.8, 1.4], g: 6, dmg: 0.45, spot: 5000 },   // (slower to decide, softer, and only sees us from 5 km)
  lost: 0.2,
};

// Mission 3: destroy the enemy bases: three close together in a rough triangle on the floor of the PLAINS map's wide
// valley (terrain/rhone), up the valley from where we start. Each base's strength is what of its core still stands
// (base.js); its anti-aircraft guns and a supply dump stand off to the side. Convoys drive a loop between them.
// Fighters: patrols circling over the bases and high over the middle from the start; more sent in later from beyond
// the bases and from behind us. Complete once every base is down to `lost`; failed if the player is shot down or
// stays out of the area. Its layout is fixed (world metres; found on that map's heights with probe_m2.html: findFlat
// for the bases, convoyRoute for the loop), so the lobby's briefing needs no terrain but its plain map picture
// (public/ui/maps/rhone_plain.jpg, drawContours of the map).
export const MISSION4 = {
  map: 'rhone',
  layout: 'plains',
  heading: 61,                                     // deg, up the valley
  start: { x: -9900, z: 7000, alt: 2000, speed: 220 },
  // the three enemy bases (flat dry spots: two on the valley floor, the left one staggered ~3 km further up on a terrace), nearest first; each with its own few anti-aircraft
  // guns (aa: how many, aaPick: which of the layout's)
  bases: [{ x: -3350, z: 3400, aa: 2, aaPick: [0, 2] }, { x: 2550, z: -1400, aa: 3, aaPick: [1, 3, 5], sams: [[-260, -220, 200], [330, 210, 40]] }, { x: 1350, z: 2350, aa: 1, aaPick: [3], sams: [[-230, 240, -30], [390, -90, 90]] }],
  area: { from: -3500, to: 17500, half: 9500, lim: 19600 },   // a rough square round it all, from our start (~21 x 19 km)
  // the convoys' loop (convoyRoute: base to base on the low ground, ~260 m beside each)
  route: [[-2898, 3288], [-2790, 3050], [-2432, 2674], [-1988, 2292], [-1535, 1923], [-1081, 1554], [-627, 1185], [-173, 815], [281, 446], [746, 91],
    [1263, -200], [1808, -443], [2250, -719], [2553, -873], [2758, -649], [2751, -154], [2458, 342], [2049, 802], [1725, 1274], [1481, 1726], [1173, 2103],
    [722, 2393], [171, 2597], [-412, 2744], [-1000, 2875], [-1587, 3006], [-2165, 3150], [-2656, 3288]],
  // convoys driving the loop between the bases (along the valley floor between them): each a column of vehicles,
  // its own place round the loop
  convoys: [{ at: 0, v: 9, types: ['car', 'truck', 'truck'] }, { at: 0.34, v: 8, types: ['truck', 'car', 'truck'] }, { at: 0.67, v: 10, types: ['car', 'truck'] }],
  // the fighters: patrols circle a post (over base `base`, or `mid`: over the middle of the three; `out` m from it at
  // angle `a` (rad, from +x toward +z), `r` the circle's radius, `up` m over the ground there); late ones wait at a spot
  // (`along` our heading from the start, `side` m to the right of it) and are sent at us after `after` s, or sooner when `by` happens ('hit': the first
  // thing destroyed; 'base': the first base down)
  fighters: [
    // (every one a heavy fighter, the Su-30 with its missiles: no plain fighters on this one)
    // (just these four, there from the start: one shot down is never replaced)
    { base: 2, out: 1400, a: 0.6, r: 1500, up: 2000, heavy: true },
    { base: 2, out: 1400, a: 0.6 + Math.PI, r: 1500, up: 2250, heavy: true },
    { base: 1, out: 900, a: 2.4, r: 1100, up: 1300, heavy: true },
    { mid: true, out: 600, a: 4.2, r: 2600, up: 3800, heavy: true },                  // high cover over the lot
    { kind: 'heli', base: 0, r: 480, a: 1.2, up: 150 }, { kind: 'heli', base: 2, r: 480, a: 4, up: 170 },   // (helicopters: unarmed, extra points)
  ],
  heavyTune: { g: 8, g0: 9.5, rollRate: 4.4, accel: 22, vMax: 320, mach: [0.95, 1.5], speed: [230, 300], react: [0.6, 1.1], spot: 18000, dmg: 0.6,
    missileOn: true, anyAspect: true, missiles: 4, mslRange: [2500, 14000], mslKind: 'long', mslCone: 0.3, mslGap: 18 },
  battery: { gap: 10, up: 2 },                    // (its bases' four launchers together: a missile every 10 s at most, two in the air)
  lost: 0.2,                                      // a base counts as destroyed at this share of its strength
};

// Mission 3 (mode 'mission9'): destroy every aircraft on the enemy airfield. On the PLAINS (terrain/rhone), on the valley
// floor where Mission 7's nearest base stands: three hangars, trucks, a tent row, a tower at two corners, the guns out
// round it (base.js LAYOUTS.airfield), and ten jets parked on the apron in two rows before the hangars (`parked`:
// local metres from the base's middle; weapons.js d.parked: they stand where they are until hit or sent up). Two fighters
// circle over it from the start; once we come within `range` of it one of the parked jets takes off every `every` s,
// never more than `cap` of them up at once. Won once every aircraft of the airfield is down, on the ground or in
// the air (the base itself needn't fall). Cannon only; the guns and fighters easy, as Mission 2's.
const PARK = [[-90, 55], [-54, 55], [-18, 55], [18, 55], [54, 55], [90, 55], [-54, 95], [-18, 95], [18, 95], [54, 95]];
export const MISSION9 = {
  map: 'rhone',
  layout: 'airfield',
  // (the PLAINS' real airfield, in the valley floor by Sion, its runway ~2.1 km at heading ~73 (WSW to ENE) from the aerial
  // photo: the base stands on the apron by its hangars south of the runway, its front toward the runway; we come in
  // across the valley from the NNW, heading 163, 90 deg off the three bases' run up the valley (MISSION4 heading 61))
  heading: 163,
  start: { x: -989, z: -6150, alt: 3100, speed: 220 },     // (8 km short of the apron, over the ridges: a long dive onto the valley floor)
  bases: [{ x: 1350, z: 1520, heading: 197, aa: 3, aaPick: [0, 2, 4] }],
  runway: { a: [350, 1655], b: [2450, 1015], half: 45 },    // (nothing of the base stands on it, base.js keepOut; no fighter flies from it)
  parkDir: [0.956, -0.292],                                // (the parked jets' noses along the runway, so a take-off climbs up the valley)
  area: { from: -2500, to: 12500, half: 8000, lim: 19600 },
  route: null, convoys: [],
  airfield: true,
  scramble: { range: 7500, first: 4, every: [7, 12], cap: 3 },
  fighters: [
    { base: 0, out: 900, a: 0.6, r: 1300, up: 1500 },
    { base: 0, out: 900, a: 0.6 + Math.PI, r: 1300, up: 1800 },
    ...PARK.map(([lx, lz]) => ({ parked: true, base: 0, lx, lz })),
  ],
  aaTune: { burst: [0.6, 1.1], pause: [2.0, 3.4], lead: [0.3, 0.7], spread: 0.014 },
  fighterTune: { react: [0.8, 1.4], g: 6, dmg: 0.6, spot: 5000 },
  lost: 0.2,
};

// Mission 6 (mode 'mission10'): destroy the enemy base, and keep clear of the missile launchers. On the SUMMIT
// (terrain/zermatt): we come in over the head of its long valley, the base on the flat at its far end ~19 km on, and
// launchers (a few of them each, base.js SAM) sit on the
// ridges either side. A launcher sees us only above 120 m over the ground and with a clear line, so the way through
// is low in the valley (ridges between) or flares. No fighters. Won once the base is down to `lost`.
export const MISSION10 = {
  map: 'zermatt',
  layout: 'plains',
  heading: 193,
  start: { x: 1900, z: 3000, alt: 1465, speed: 220 },   // (low in the valley ~10 km short of the base, just under the height (120 m over the ground) the launchers see from)
  bases: [{ x: -1000, z: 13250, aa: 2, aaPick: [0, 2] }],
  area: { from: -11000, to: 17000, half: 8500, lim: 19600 },
  route: null, convoys: [],
  // the launchers: one cluster each on the ridge tops either side of the valley (world metres), a launcher each
  // (and five low on the valley's sides, ~300-500 m over its floor: in reach of our weapons, and seeing us whenever we
  // climb out of the valley's bottom)
  ridgeSams: [[-600, -1500], [5200, -300], [-1300, 1600], [5100, 4200], [-1700, 4800], [4400, 7500], [-1800, 9000], [3200, 11100],
    [500, 4000], [2000, 6000], [500, 7000], [2000, 8000], [-500, 10000]],
  // (they can't shoot down more than 10 deg below them (SAM.minEl): from a ridge 2 km up, only at us far off)
  fighters: [],
  aaTune: { burst: [0.6, 1.1], pause: [2.0, 3.4], lead: [0.3, 0.7], spread: 0.014 },
  lost: 0.2,
};

// Mission 12 (mode 'mission12'): the night strike, on the PLAINS (terrain/rhone) by moonlight: the enemy base in the dark
// fields between the lit towns at the valley's western end, ~23 km down it from where we come in, over the biggest
// town. Missile launchers stand guard along the way, on the valley floor and on two ledges over it: a jet they see from
// 12 km has to stay low (under 120 m) or flare; a stealthy one is seen from half as far or less, so it can take
// them out one by one from beyond their sight. Two heavy fighters over the base, never replaced. Won once it's down to `lost`.
export const MISSION12 = {
  map: 'rhone',
  layout: 'plains',
  heading: 237.8,
  start: { x: 3800, z: 0, alt: 1100, speed: 220 },
  bases: [{ x: -15400, z: 12100, aa: 4, aaPick: [0, 1, 2, 4] }],
  area: { from: -4500, to: 27000, half: 8000, lim: 19600 },
  route: null, convoys: [],
  ridgeSams: [[-7280, 5180], [-8620, 8400], [-12640, 8620], [-11440, 13080], [-14340, 14960], [-17700, 12440]],
  fighters: [
    { base: 0, out: 1200, a: 0.6, r: 1500, up: 1700, heavy: true },
    { base: 0, out: 1200, a: 0.6 + Math.PI, r: 1500, up: 2000, heavy: true },
    { kind: 'heli', base: 0, r: 460, a: 2, up: 150 },
  ],
  heavyTune: MISSION4.heavyTune,
  aaTune: { burst: [0.6, 1.1], pause: [2.0, 3.4], lead: [0.3, 0.7], spread: 0.014 },
  lost: 0.2,
};

// ---- the sea (the COAST: the GORGE with its southern end under water, world/sea.js; its ships: ships.js, shipRoutes.js) ----
// ships: { route (an oval of the map's), at (0..1 how far round it), type, along, side (its place in company), extra: a
// secondary target, not needed for the win }
const FLEET = (n, types, at, extra = () => false) => { const route = SHIP_ROUTES.coast[n]; return formation(route, types.length, types[0] === 'carrier').map(([along, side], i) => ({ route, at, type: types[i], lead: i === 0, along, side, speed: types[0] === 'carrier' ? 8.5 : 9.5, extra: extra(types[i]) })); };
// Mission 8 (mode 'mission14'): sink the enemy ships: a destroyer leading two frigates, and a lone frigate as their picket,
// 3 km behind them on the same oval (so 2-3 km off, however they turn).
// We come down the fjord out of the mountains. A tiltrotor circles the destroyer, two fighters over the bay.
export const MISSION14 = {
  map: 'coast', heading: 187, start: { x: -7300, z: 1200, alt: 1500, speed: 220 }, bases: [], layout: [], route: null, convoys: [],
  areaPoly: [[-24000, -6000], [10000, -6000], [10000, 28000], [-24000, 28000]],   // (well out over the open sea past the map's south edge: at least ~10 km of room round the ships' course)
  ships: [...FLEET(4, ['destroyer', 'frigate', 'frigate'], 0.02), ...FLEET(4, ['frigate'], 0.02).map(s => ({ ...s, along: -3000 }))],
  fighters: [
    { over: [-6500, 12500], out: 1500, a: 0.4, r: 1800, up: 1500 }, { over: [-6500, 12500], out: 1500, a: 0.4 + Math.PI, r: 1800, up: 1900 },
    { kind: 'tilt', ship: 0, r: 650, a: 1, up: 260 },
    ...[0, 1, 2, 3].map(k => ({ kind: 'heli', ship: k, r: 420, a: k * 1.9, up: 130 + k * 12, own: 2 })),   // (own: a ship's own helicopter, one up at a time, this many more after it)
  ],
  aaTune: { burst: [0.6, 1.1], pause: [2.0, 3.4], lead: [0.3, 0.7], spread: 0.014 }, samTune: { reach: 8000, min: 3000, lock: 4, reload: 40, first: [10, 26] }, battery: { gap: 14, up: 2 },   // (as Mission 12's: the ships are all close together)
  fighterTune: MISSION2.fighterTune, lost: 0.2,
};
// Mission 12 (mode 'mission15'): sink the carrier. Its escort (a destroyer, two frigates) needn't go down; its jets stand on
// the deck and take off over the bow as we come near. We come in from the open sea.
export const MISSION15 = {
  map: 'coast', heading: 283, start: { x: 5200, z: 17200, alt: 1300, speed: 220 }, bases: [], layout: [], route: null, convoys: [],
  areaPoly: [[-24000, -1000], [14000, -1000], [14000, 28000], [-24000, 28000]],
  ships: FLEET(4, ['carrier', 'destroyer', 'frigate', 'frigate'], 0.32, t => t !== 'carrier'),
  fighters: [
    { over: [-8900, 14000], out: 1200, a: 0.5, r: 1800, up: 1700, light: true }, { over: [-8900, 14000], out: 1200, a: 0.5 + Math.PI, r: 1800, up: 2100, light: true },
    { deck: 0, ship: 0, light: true }, { deck: 1, ship: 0, light: true }, { deck: 4, ship: 0, light: true },
    { deck: 2, ship: 0, heavy: true }, { deck: 3, ship: 0, heavy: true }, { deck: 5, ship: 0, heavy: true },
    { kind: 'tilt', ship: 0, r: 800, a: 0, up: 300 }, { kind: 'tilt', ship: 0, r: 800, a: Math.PI, up: 240 },
    ...[1, 2, 3].map(k => ({ kind: 'heli', ship: k, r: 420, a: k * 1.9, up: 130 + k * 12, own: 2 })),
  ],
  scramble: { range: 11500, first: 12, every: [18, 28], cap: 3 },
  aaTune: { burst: [0.6, 1.0], pause: [2.6, 4.2], lead: [0.25, 0.6], spread: 0.016 }, samTune: { reach: 9000, min: 3000, lock: 4, reload: 40, first: [12, 28] }, battery: { gap: 14, up: 2 },   // (the whole fleet's six launchers together: a missile every 14 s at most, two in the air, none at anything inside 3 km)
  lightTune: { ...AIRBATTLE.lightTune, dmg: 0.35, g: 6.5, spot: 3500, missiles: 1, mslRange: [1500, 4500], mslGap: 20, react: [0.9, 1.6] }, heavyTune: { ...MISSION4.heavyTune, dmg: 0.45 }, fighterTune: MISSION2.fighterTune, lost: 0.2,
};

// where it all is (also the lobby's briefing map, without a terrain: the fighters' heights are then left out): our
// start, the bases' spots, the area, the fighters' posts, the convoys' route
export function mission2Layout(M, terrain = null) {
  const hd = M.heading * Math.PI / 180, f = [Math.sin(hd), -Math.cos(hd)], r = [Math.cos(hd), Math.sin(hd)];
  const sx = M.start.x, sz = M.start.z, H = (x, z) => terrain ? terrain.heightAt(x, z) : 0;
  const baseSpots = M.bases.map((b, i) => ({ x: b.x, z: b.z, heading: b.heading ?? M.heading + 180, aa: b.aa, aaPick: b.aaPick, sams: b.sams || [], extra: [...(b.extra || []), ...(i === 0 ? (M.hillAA || []).map(([x, z]) => ['spaag', x, z]) : [])],   /* (b.extra: free flight's units round its bases) */ keepOut: M.runway ? [M.runway] : [] }));   // (their fronts, the hangars' doors, toward where we come from)
  const baseSpot = baseSpots[baseSpots.length - 1];
  const area = M.areaPoly || bandArea([sx, sz], M.heading, M.area.from, M.area.to, M.area.half, M.area.lim);
  // the fighters' posts: { x, y, z, r, a (patrols: where on its circle it starts, flying round it the way the angle
  // grows), late, after, by } and where each faces at the start (dir: [x, z]; the late ones toward where we start)
  const mid = baseSpots.length ? [baseSpots.reduce((n, b) => n + b.x, 0) / baseSpots.length, baseSpots.reduce((n, b) => n + b.z, 0) / baseSpots.length] : [sx, sz];
  const RW = M.runway;
  // (the ships as they start: where each is on its route)
  const ships = (M.ships || []).map(s => { const p = sail(s.route, s.at * routeLength(s.route) + s.along, s.side); const D = s.at * routeLength(s.route) + s.along, pts = (d0, d1, n) => Array.from({ length: n + 1 }, (_, i) => { const q = sail(s.route, D + d0 + (d1 - d0) * i / n, s.side); return [q.x, q.z]; });
    // (for the briefing: the wake it has laid, where its company's leader is heading, and the whole oval it sails, once per company)
    return { ...s, x: p.x, z: p.z, yaw: p.yaw, dir: [Math.sin(p.yaw), Math.cos(p.yaw)], wake: pts(s.lead ? -1300 : -700, 0, 10), course: s.lead ? pts(0, 2400, 14) : null, oval: pts(0, routeLength(s.route), 90) }; });
  const posts = M.fighters.map(F => {
    // (standing on a carrier's deck, carried along with it; a rotor craft circling a ship, a base or a spot, low)
    if (F.deck != null) { const s = ships[F.ship]; return { x: s.x, y: 0, z: s.z, parked: true, deck: F.deck, ship: F.ship, fwd: s.dir, at: null, dir: s.dir, light: F.light, heavy: F.heavy, kind: F.kind, own: F.own }; }
    if (F.kind === 'tilt' || F.kind === 'heli') {
      if (F.late) return { x: sx, z: sz, y: 12000, late: true, spawn: true, at: null, kind: F.kind, r: 600, rotor: true };
      const c = F.ship != null ? ships[F.ship] : F.base != null ? baseSpots[F.base] : { x: F.over[0], z: F.over[1] };
      return { x: c.x, z: c.z, y: 0, r: F.r, a: F.a, up: F.up, kind: F.kind, rotor: true, ship: F.ship, own: F.own, at: [c.x + Math.cos(F.a) * F.r, c.z + Math.sin(F.a) * F.r], dir: [-Math.sin(F.a), Math.cos(F.a)] };
    }
    // (parked on an airfield's apron: local metres from its base's middle, nose toward the base's front)
    if (F.parked) {
      const B = baseSpots[F.base], hb = B.heading * Math.PI / 180, c = Math.cos(hb), sn = Math.sin(hb), x = B.x + F.lx * c + F.lz * sn, z = B.z - F.lx * sn + F.lz * c;
      const pd = M.parkDir || [sn, c];   // (nose along the base's front, or the mission's own direction)
      return { x, y: H(x, z) + 1.15, z, parked: true, at: [x, z], dir: pd, fwd: pd };
    }
    // (these two wait parked high out of sight, never near the ground: placed for real when sent)
    if (F.late && F.from === 'runway') {          // (the runway's ends: which one is picked when it's sent)
      const [a, b] = [RW.a, RW.b], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      return { x: a[0], z: a[1], y: 12000, late: true, after: F.after, from: 'runway', at: a, dir: [(b[0] - a[0]) / L, (b[1] - a[1]) / L] };
    }
    if (F.late && F.from === 'edge') return { x: sx, z: sz, y: 12000, up: F.up, late: true, after: F.after, from: 'edge', at: null };
    if (F.late && F.from === 'spawn') return { x: sx, z: sz, y: 12000, up: F.up, late: true, spawn: true, at: null, heavy: F.heavy, light: F.light, kind: F.kind, r: 3000, a: 0 };
    if (F.late) {
      const x = sx + f[0] * F.along + r[0] * F.side, z = sz + f[1] * F.along + r[1] * F.side, L = Math.hypot(sx - x, sz - z) || 1;
      return { x, z, y: H(x, z) + F.up, late: true, after: F.after, by: F.by, at: [x, z], dir: [(sx - x) / L, (sz - z) / L] };
    }
    const c = F.over || (F.mid) ? F.over || mid : [baseSpots[F.base].x, baseSpots[F.base].z], x = c[0] + Math.cos(F.a) * F.out, z = c[1] + Math.sin(F.a) * F.out;
    const a0 = F.a + 1.2;   // (where on its circle it starts)
    return { x, z, y: H(c[0], c[1]) + F.up, r: F.r, a: a0, at: [x + Math.cos(a0) * F.r, z + Math.sin(a0) * F.r], dir: [-Math.sin(a0), Math.cos(a0)], light: F.light, heavy: F.heavy };
  });
  return { start: [sx, sz], ships, baseSpot, baseSpots, area, posts, route: M.route };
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

const _dq = new THREE.Quaternion(), _dy = new THREE.Vector3(0, 1, 0);
export function createMission2({ weapons, ac, rig, terrain, hostile, M, tut = false }) {
  const { start: [sx, sz], baseSpots, area, posts, route, ships } = mission2Layout(M, terrain);
  // (the tutorial: its own start further in, and its targets, in world metres)
  const hd = M.heading * Math.PI / 180, f = [Math.sin(hd), -Math.cos(hd)], r = [Math.cos(hd), Math.sin(hd)];
  const at = (a, s) => [sx + f[0] * a + r[0] * s, sz + f[1] * a + r[1] * s];
  const [px, pz] = tut && M.tut ? at(M.tut.along, 0) : [sx, sz];
  const practice = tut && M.tut ? M.tut.targets.map(([type, a, s]) => [type, ...at(a, s)]) : null;
  if (tut) for (const b of baseSpots) b.extra = [];   // (the tutorial: no guns on the ridge)
  const fighters = weapons.drones;
  const ai = fighterAI({ ac, terrain, hostile, area, S: weapons.S, tune: M.fighterTune });
  const aiHeavy = M.heavyTune ? fighterAI({ ac, terrain, hostile, area, S: weapons.S, tune: M.heavyTune }) : ai;
  const aiLight = M.lightTune ? fighterAI({ ac, terrain, hostile, area, S: weapons.S, tune: M.lightTune }) : ai;
  // (free flight's other kinds: attackers flown as fighters; bombers and radar planes circling where they are)
  const aiAttack = M.attackTune ? fighterAI({ ac, terrain, hostile, area, S: weapons.S, tune: M.attackTune }) : ai;
  const aiCircle = M.circleTune ? circleAI(terrain, M.circleTune) : null;
  const aiRotor = rotorAI({ ac, terrain, hostile, weapons });
  const aiOf = (P) => P.rotor ? aiRotor : P.kind === 'attacker' ? aiAttack : (P.kind === 'bomber' || P.kind === 'awacs') && aiCircle ? aiCircle : P.heavy ? aiHeavy : P.light ? aiLight : ai;
  const state = { t: 0, done: false, doneT: 0, byAir: false, escaped: false };

  return {
    area: M.free ? null : area, state, baseSpots, ships, fleet: [], route, bases: [],   // (ships: where they start; fleet: the ships themselves, in the same order, bases of their own)
    fighters, start: { x: sx, z: sz }, heading: M.heading, practice,
    // held (the tutorial's lessons): the clock stands, nothing is sent in, the patrols circle without turning on us
    hold: false,
    setHold(on) { this.hold = on; for (const d of fighters) d.calm = on; },
    start() {
      for (const b of this.fleet) b.reset();   // (first: their jets stand on their decks)
      if (M.spots0) M.spots = M.spots0.slice();   // (free flight: the first ones on their spots again)
      fighters.forEach((d, i) => {
        const P = posts[i % posts.length];
        d.ai = aiOf(P); d.post = P; if (P.rotor && P.ship != null) P.of = () => this.fleet[P.ship]?.ship.pose; P.left = P.own ?? 0; P.back = 0; d.sent = false; d.wait = !!P.late || tut; d.calm = this.hold;   // (the tutorial: no fighters at all, every one kept parked out of sight)
        d.hidden = d.noLock = d.wait; d.parked = false;
      });
      weapons.placeDrones();
      // (an airfield's jets stand on its apron, nose out, until hit or sent up)
      fighters.forEach((d, i) => {
        const P = posts[i % posts.length]; if (!P.parked) return;
        if (P.deck != null) { d.parked = true; d.wait = false; d.hidden = d.noLock = false; d.obj.visible = true; this.onDeck(d); return; }
        d.parked = true; d.wait = false; d.hidden = d.noLock = false; d.obj.visible = true;
        d.pos.set(P.x, P.y, P.z); d.vel.set(0, 0, 0);
        const fwd = new THREE.Vector3(P.fwd[0], 0, P.fwd[1]);
        d.obj.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(), fwd.clone().negate(), new THREE.Vector3(0, 1, 0)));
        d.obj.position.copy(d.pos);
      });
      for (const d of fighters) if (d.wait) { d.obj.visible = false; if (tut) { d.pos.y = 12000 + Math.random() * 500; d.obj.position.copy(d.pos); } }   // (the tutorial's parked high out of the way)
      weapons.resetStats();
      this.placePlayer();
      for (const b of this.bases) if (!b.ship) b.reset();
      Object.assign(state, { t: 0, done: false, doneT: 0, byAir: false, escaped: false, spT: M.spawn?.first ?? 0, spN: 0, scT: M.scramble?.first ?? 0 });
    },
    // a jet standing on its carrier's deck: carried along with it
    onDeck(d) {
      const b = this.fleet[d.post.ship]; if (!b) return; const SH = b.ship, [x, z] = SH.T.park[d.post.deck];
      SH.toWorld(x, 14.7 + 1.15, z, d.pos); d.vel.copy(SH.vel);
      d.obj.quaternion.copy(SH.hull.quaternion).multiply(_dq.setFromAxisAngle(_dy, x < 0 ? 0.35 : -0.35)); d.obj.position.copy(d.pos);
    },
    // our jet where the run starts (free flight's RESPAWN puts it back here, the world left as it is)
    placePlayer() {
      ac.reset(new THREE.Vector3(px, M.start.alt, pz), M.heading, M.start.speed);
      // (free flight from an airfield: on its runway, standing, level on the wheels, gear down, the engine at idle)
      if (M.ground) {
        const G = M.ground, gy = terrain.heightAt(G.x, G.z), hd = G.heading * Math.PI / 180;
        ac.reset(new THREE.Vector3(G.x, gy + (M.cgY ?? 1.9) + 0.05, G.z), G.heading, 0);
        ac.quat.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(Math.sin(hd), 0, -Math.cos(hd)));
        ac.input.pitch = 0; ac.gear = ac.gearCmd = 1; ac.throttle = 0; ac.engine = 0; ac.vel.set(0, 0, 0);
      }
      rig.reset(ac.quat);
    },
    // a late one sent in: from its spot, straight at us; off the runway (lifting off over one end or the other, climbing
    // out along it before it turns on us); or from beyond the area on a random side
    send(d, from) {
      d.wait = false; d.sent = true; d.hidden = d.noLock = false; d.obj.visible = true;
      const P = d.post; from ||= P.from;
      if ((aiCircle && d.ai === aiCircle) || P.rotor) d.fs = null;   // (a circling one has no fighter's state to set up)
      if (from === 'field') {   // (beside a base with no runway: lifting off from just outside it, any way)
        const B = baseSpots[M.spawn.field], th = Math.random() * Math.PI * 2, fx = Math.cos(th), fz = Math.sin(th), x = B.x + fx * 350, z = B.z + fz * 350;
        d.pos.set(x, terrain.heightAt(x, z) + 15, z);
        if (d.fs) { d.fs.mode = 'climb'; d.fs.t = 0; d.fs.speed = 110; d.fs.fwd.set(fx, 0.2, fz).normalize(); d.vel.copy(d.fs.fwd).multiplyScalar(d.fs.speed); }
      } else if (from === 'runway') {
        const [a, b] = Math.random() < 0.5 ? [M.runway.a, M.runway.b] : [M.runway.b, M.runway.a], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const fx = (b[0] - a[0]) / L, fz = (b[1] - a[1]) / L, x = a[0] + fx * 150, z = a[1] + fz * 150;
        d.pos.set(x, terrain.heightAt(x, z) + 12, z);
        if (d.fs) { d.fs.mode = 'climb'; d.fs.t = 0; d.fs.speed = 95; d.fs.fwd.set(fx, 0.18, fz).normalize(); d.vel.copy(d.fs.fwd).multiplyScalar(d.fs.speed); }
      } else if (from === 'edge' && M.free && M.spots?.length) {   // (free flight's aircraft up at the start: each on its spot over the map)
        const [x, z] = M.spots.shift(), y = Math.max(terrain.heightAt(x, z) + 900, ac.pos.y + (Math.random() - 0.5) * 1200);
        d.pos.set(x, y, z);
        if (d.fs) { d.fs.mode = 'patrol'; d.fs.t = 0; const a = Math.random() * Math.PI * 2; d.fs.fwd.set(Math.cos(a), 0, Math.sin(a)); d.vel.copy(d.fs.fwd).multiplyScalar(d.fs.speed); }
        d.sent = false;   // (on patrol there until it sees us)
      } else if (from === 'edge') {
        const C = M.free ? ac.pos : baseSpots[0], th = Math.random() * Math.PI * 2, ux = Math.cos(th), uz = Math.sin(th);
        // (free flight: from a ring round wherever we are, kept on the map)
        let R = M.spawn?.dist ? M.spawn.dist[0] + Math.random() * (M.spawn.dist[1] - M.spawn.dist[0]) : 3000;
        if (!M.spawn?.dist) while (R < 16000 && edgeDistance(area, C.x + ux * R, C.z + uz * R) > -600) R += 250;
        const lim = M.free ? 1e9 : M.area.lim;
        let x = THREE.MathUtils.clamp(C.x + ux * R, -lim, lim), z = THREE.MathUtils.clamp(C.z + uz * R, -lim, lim);
        if (M.free) { const [[x0, z0], , [x1, z1]] = M.areaPoly; x = THREE.MathUtils.clamp(x, x0, x1); z = THREE.MathUtils.clamp(z, z0, z1); }
        d.pos.set(x, M.free ? Math.max(terrain.heightAt(x, z) + 700, ac.pos.y + (Math.random() - 0.5) * 900) : Math.max(terrain.heightAt(x, z), terrain.heightAt(C.x, C.z)) + P.up, z);
        if (d.fs) { d.fs.mode = 'attack'; d.fs.t = 0; d.fs.fwd.set(ac.pos.x - x, 0, ac.pos.z - z).normalize(); d.vel.copy(d.fs.fwd).multiplyScalar(d.fs.speed); }
      } else {
        d.pos.set(P.x, P.y, P.z);
        if (d.fs) { d.fs.mode = 'attack'; d.fs.t = 0; d.fs.fwd.set(ac.pos.x - d.pos.x, 0, ac.pos.z - d.pos.z).normalize(); d.vel.copy(d.fs.fwd).multiplyScalar(d.fs.speed); }
      }
      if (aiCircle && d.ai === aiCircle) {   // (a bomber or radar plane: round a circle where it came in, high)
        P.x = d.pos.x; P.z = d.pos.z; P.y = d.pos.y + (P.kind === 'bomber' ? 2500 : 1500); P.r = 2500 + Math.random() * 1500; P.a = Math.random() * Math.PI * 2;
        d.fs = null; d.ai.place(d);
      }
      if (P.rotor) {   // (a tiltrotor or helicopter: round a ship or a base if there is one, else round where it came in, low)
        const up = this.bases.filter(b => b.frac() > M.lost), land = up.filter(b => !b.ship), about = land.length ? land : up, b = about.length ? about[Math.floor(Math.random() * about.length)] : null;   // (the bases first, the ships where there are none)
        const fx = d.pos.x, fz = d.pos.z; P.x = d.pos.x; P.z = d.pos.z; P.r = 450 + Math.random() * 350; P.a = Math.random() * Math.PI * 2; P.up = d.def.up * (0.8 + Math.random() * 0.5); P.of = b ? () => b.centre : null; d.ai.place(d);
        if (b && from === 'edge' && state.t > 6) d.ai.from(d, fx, terrain.heightAt(fx, fz) + P.up, fz);   // (one that comes later flies in)
      }
      d.obj.position.copy(d.pos);
    },
    // a parked jet takes off: up off the apron, nose out, climbing (the runway take-off's 'climb' mode)
    lift(d) {
      const P = d.post;
      if (P.deck != null) {   // (off a carrier: from the back of its take-off run, down the deck and over the bow, at the ship's own speed to begin with)
        const SH = this.fleet[P.ship].ship; d.parked = false; d.sent = true; d.fs.rw = SH.lane; d.fs.deck = true; d.fs.mode = 'roll'; d.fs.t = 0; d.fs.speed = SH.v; d.fs.pit = 0;
        d.fs.fwd.set(SH.lane.u[0], 0, SH.lane.u[1]); SH.toWorld(SH.T.lane.x, 14.7 + 1.15, SH.T.lane.from, d.pos); d.vel.copy(SH.vel); d.obj.position.copy(d.pos); return;
      }
      d.parked = false; d.wait = false; d.sent = true; d.hidden = d.noLock = false;
      if (d.fs && M.runway) {   // (an airfield with a runway: a take-off run, joining it and rolling down its length)
        const [a, b] = [M.runway.a, M.runway.b], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        d.pos.set(P.x, P.y, P.z); d.fs.rw = { a, u: [(b[0] - a[0]) / L, (b[1] - a[1]) / L] };
        d.fs.mode = 'roll'; d.fs.t = 0; d.fs.speed = 2; d.fs.fwd.set(P.fwd[0], 0, P.fwd[1]).normalize(); d.vel.set(0, 0, 0);
        d.obj.position.copy(d.pos); return;
      }
      d.pos.set(P.x, P.y + 11, P.z);
      if (d.fs) { d.fs.mode = 'climb'; d.fs.t = 0; d.fs.speed = 95; d.fs.fwd.set(P.fwd[0], 0.18, P.fwd[1]).normalize(); d.vel.copy(d.fs.fwd).multiplyScalar(d.fs.speed); }
      d.obj.position.copy(d.pos);
    },
    // the ships' own aircraft (posts with `own`: how many more after the first): a helicopter or tiltrotor lost, another
    // lifts off its deck a while later, as long as the ship floats; a carrier's jets in free flight take off one at a
    // time once we're near (two up at most), a fresh one brought up on deck for one lost
    ownStep(dt) {
      state.deckT = (state.deckT ?? 3) - dt; const go = state.deckT <= 0; if (go) state.deckT = 9 + Math.random() * 6;
      const seen = new Set();
      for (const d of fighters) {
        const P = d.post; if (P?.own == null) continue; const b = this.fleet[P.ship]; if (!b || b.ship.sunkT >= 0) { P.back = 0; continue; }
        const up = d.alive && !d.falling && !d.gone;
        if (!up) {
          if (P.left <= 0 || (P.back += dt) < 50) continue;
          P.back = 0; P.left--; weapons.revive(d);
          if (P.rotor) { d.ai.place(d); const v = b.ship.toWorld(0, 0, -b.ship.T.len * 0.4, new THREE.Vector3()); v.y = terrain.heightAt(v.x, v.z) + 6; d.ai.from(d, v.x, v.y, v.z, true); }
          else { d.parked = true; this.onDeck(d); }
        } else if (go && d.parked && !seen.has(b) && Math.hypot(ac.pos.x - b.centre.x, ac.pos.z - b.centre.z) < 10000
          && fighters.filter(q => q.post.own != null && q.post.deck != null && q.post.ship === P.ship && !q.parked && q.alive && !q.falling && !q.gone).length < 2) { seen.add(b); this.lift(d); }
      }
    },
    update(dt) {
      for (const d of fighters) if (d.parked && d.post?.deck != null) { if (this.fleet[d.post.ship]?.ship.sunkT > 1.5) weapons.down(d); else this.onDeck(d); }   // (its ship going down: they go with it)
      if (this.hold) return false;
      state.t += dt; if (!tut) this.ownStep(dt);
      // (the airfield: once we're near, its jets take off one after another, a few at a time)
      if (M.scramble) {
        const SC = M.scramble, B0 = this.fleet[0]?.ship.pose || baseSpots[0], sunk = this.fleet[0]?.ship.sunkT >= 0;
        if ((state.scT -= dt) <= 0) {
          state.scT = SC.every[0] + Math.random() * (SC.every[1] - SC.every[0]);
          if (!sunk && Math.hypot(ac.pos.x - B0.x, ac.pos.z - B0.z) < SC.range) {
            const up = fighters.filter(d => d.post?.parked && !d.parked && d.alive && !d.falling && !d.gone).length;
            const cand = fighters.filter(d => d.parked && d.alive && !d.falling && !d.gone).sort((a, b) => a.pos.distanceToSquared(ac.pos) - b.pos.distanceToSquared(ac.pos))[0];
            if (cand && up < SC.cap) this.lift(cand);
          }
        }
      }
      const hit = this.bases.some(b => b.items.some(it => !it.alive)), baseDown = this.bases.some(b => b.frac() <= M.lost);
      if (!tut) for (const d of fighters) if (d.wait && !d.post.spawn && (state.t > d.post.after || (d.post.by === 'hit' ? hit : d.post.by === 'base' ? baseDown : false))) this.send(d);
      // (the pool: one more whenever there's room under the cap and its time has come)
      if (M.spawn && !tut) {
        const SP = M.spawn, field = this.bases[SP.field], fieldUp = !!field && field.frac() > M.lost;
        if ((state.spT -= dt) <= 0) {
          // (plain and heavy fighters in turn, while both are left)
          const up = fighters.filter(d => !d.wait && !(d.post.rotor && !M.free) && d.post.own == null && d.alive && !d.falling && !d.gone).length, hv = !!(state.spH = !state.spH);
          const d = fighters.find(d => d.wait && d.post.spawn && !!d.post.heavy === hv) || fighters.find(d => d.wait && d.post.spawn);
          if (d && up < SP.cap) this.send(d, fieldUp && state.spN++ % 2 === 0 ? (M.runway ? 'runway' : 'field') : 'edge');
          state.spT = M.spots?.length ? 0.25 : (SP.every[0] + Math.random() * (SP.every[1] - SP.every[0])) * (fieldUp ? 1 : 2);   // (free flight's first ones up at once)
        }
      }
      // (free flight only ends where nothing comes back (M.ends): won once every aircraft is down and every base has
      // fallen, if there was anything at all; its fallen bases come back after a while if asked: M.respawnAfter s)
      if (M.free) {
        for (const b of this.bases) {
          const after = b.ship ? M.shipAfter : M.respawnAfter; if (!after) continue;
          if (b.frac() <= M.lost) { b._downT = (b._downT || 0) + dt; if (b._downT > after) { b.reset(); b._downT = 0; } } else b._downT = 0;
        }
        if (!M.ends || !(fighters.length + this.bases.length)) return false;
        if (!state.done) {
          const air = fighters.some(d => d.wait || (d.alive && !d.falling && !d.gone)), base = this.bases.some(b => b.frac() > M.lost);
          if (state.t > 1 && !air && !base) { state.done = true; state.doneT = 0; } else state.byAir = air;   // (byAir: the last thing standing was an aircraft: its shot ends it)
        } else state.doneT += dt;
        return state.done && state.doneT > (state.byAir ? 0 : 2);
      }
      // (an airfield: won once every one of its aircraft is down, parked, flown or on patrol; the base needn't fall)
      if (M.airfield) { const jets = fighters; if (!state.done && state.t > 1 && jets.length && jets.every(d => !d.alive || d.falling || d.gone)) { state.done = true; state.doneT = 0; } }
      else if (this.bases.length && !state.done && this.bases.every(b => b.frac() <= M.lost)) { state.done = true; state.doneT = 0; }
      if (state.done) state.doneT += dt;
      return state.done && state.doneT > (M.airfield ? 0 : 2);   // (the airfield strike: the last kill's shot starts on the kill itself)
    },
    // the base's strength as shown (its circle): empty at `lost`
    shown(b) { return THREE.MathUtils.clamp((b.frac() - M.lost) / (1 - M.lost), 0, 1); },
    stats() {
      const S = weapons.S, items = this.bases.flatMap(b => b.items);
      return { kills: items.filter(it => !it.alive).length + S.kills.length, total: items.length + (tut ? 0 : weapons.drones.length), time: state.t, accuracy: S.shots ? S.hits / S.shots : 0 };
    },
  };
}
