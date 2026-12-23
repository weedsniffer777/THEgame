// Mission 3: defend our airfield. We start on its runway (the VALLEY's airfield, by the shelter the lobby stands in)
// and take off to meet waves of attackers coming for it: ground-attack jets (the Su-25s, their rocket pods) running in
// low and making rocket passes on it, high bombers (with contrails) dropping a stick each as they pass over, escort
// fighters (F-5s in dark camo) sticking with the jets they guard, and plain fighters coming for us. The airfield has a
// few anti-aircraft guns of its own (shooting at them, never at us). Complete once every wave is down (shot down, or a
// bomber blown out of the area); failed if the airfield is destroyed (down to `lost`), the player is shot down or stays
// out of the area.
//   createDefence({ weapons, ac, rig, terrain, hostile, scene, M }) -> the mission (main.js builds the airfield: layout)
import * as THREE from 'three';
import { bandArea, edgeDistance } from './area.js';
import { fighterAI } from './fighters.js';
import { setBombBay } from '../enemy.js';
import { turnToward } from './steer.js';

export const DEFEND = {
  map: 'engadin',
  runway: { a: [7160, 2220], b: [7980, 600] },   // the runway's two ends (the middle of each; SW and NE, from the aerial photo)
  startAt: 60,                                   // m in from the NE end: where we stand, ready to roll (facing SW)
  valley: 41,                                    // deg, the valley's heading (up it, to the NE)
  area: { from: -19500, to: 14500, half: 10000, lim: 19600 },   // a band along the valley round the airfield (~34 x 20 km)
  // where the waves come in from: m along the valley from the runway's middle, m to its right
  entries: { sw: [-18000, 0], ne: [13500, 0], nw: [1500, -9500], se: [1500, 9500], wnw: [-11000, -9000], wsw: [-11000, 9000], ene: [9000, -9000], ese: [7500, 7500] },
  // the waves, in turn: each comes in once the one before is down (shot down), 4 s
  // after (WAVE_GAP); a wave with `after` comes once that share of the one before is down instead, overlapping it (the
  // first bomber wave), or with `left` once only that many of it are still up (the last two: when its third last and its
  // second last are down). Each from its own direction, all its groups from there: groups of a type, with
  // escorts (esc: how many F-5s stay with them). Attackers after attackers; the second bomber wave is the last.
  waves: [
    { from: 'sw', groups: [{ type: 'attacker', n: 2, esc: 1 }] },
    { from: 'nw', groups: [{ type: 'attacker', n: 3, esc: 1 }] },
    { from: 'ne', after: 0.5, groups: [{ type: 'bomber', n: 3, esc: 2 }] },
    { from: 'se', groups: [{ type: 'attacker', n: 3, esc: 1 }] },
    { from: 'wnw', groups: [{ type: 'attacker', n: 2, esc: 1 }, { type: 'fighter', n: 2 }] },
    { from: 'ese', groups: [{ type: 'attacker', n: 3, esc: 1 }] },
    { from: 'wsw', left: 2, groups: [{ type: 'attacker', n: 3, esc: 1 }, { type: 'fighter', n: 2 }] },
    { from: 'ene', left: 1, groups: [{ type: 'bomber', n: 3, esc: 2 }] },
  ],
  bomberAlt: 9500,       // m (~31,000 ft: contrails)
  attackerAgl: 260,      // m over the ground, running in
  lost: 0.25,            // the airfield counts as destroyed at this share of its strength
  // the escorts: quicker and better turning than the plain fighters
  escortTune: { g: 8.5, g0: 10, rollRate: 5, accel: 28, vMax: 320, mach: [0.95, 1.4], speed: [235, 300], react: [0.3, 0.6], spot: 5000, evadeRange: 3400,
    missileOn: true, anyAspect: true, missiles: 2, mslRange: [1500, 5500], mslCone: 0.3, mslGap: 12 },   // (vMax under Mach 1 low down)
};
// The night intercept (mode 'mission13', Mission 6 in the lobby): the airfield's defence made short, at night over the LAKE,
// round its lit airport (the one Mission 2 destroys the base by, ours here). We're already in the air north of it; two
// groups of ground-attack jets with light fighter escorts come in low from the far end over the towns, the second from
// the side once half of the first is down or a minute has gone by. Won once all are down, failed when the airfield is down to `lost`
export const INTERCEPT = {
  ...DEFEND,
  map: 'lucerne',
  runway: { a: [-2962, 7362], b: [-1025, 6450] },
  valley: 12,                                              // (our way out to meet them: a little east of north)
  air: { along: 5000, cross: 0, alt: 2500, speed: 230 },   // (where we start: m along `valley` from the runway's middle, m up)
  area: { from: -7500, to: 26500, half: 12500, lim: 19600 },
  entries: { n: [21500, 0], ne: [19000, 9500] },
  waves: [
    { from: 'n', groups: [{ type: 'attacker', n: 4, esc: 1 }] },
    { from: 'ne', after: 0.5, by: 60, groups: [{ type: 'attacker', n: 3, esc: 2 }] },   // (by: at the latest, s into the mission, whatever became of the first)
  ],
  attackBudget: 0.25,                                       // (few of them: each may do more to the airfield than ATTACK.budget)
};
// Mission 3 (mode 'mission5', on the RIDGE): three enemy convoys drive in on our base by the lakeside town and take up
// positions round it, their tanks close and their howitzers on the hills, and shell it (base.js shellAt); now and then
// a ground-attack jet or two makes one rocket pass on it and flies on out of the area. We come in from the north-east,
// over the base. Won once every convoy vehicle but their anti-aircraft guns is destroyed; failed when the base is down
// to `lost`. Each convoy: its road in (path), then each vehicle's own way on to where it stops (in column order)
export const SIEGE = {
  siege: true, map: 'jura',
  base: [9900, -8950], baseHeading: 0,
  baseAA: [[9350, -8500], [10500, -9450]],          // (our anti-aircraft guns, out round the base)
  start: { x: 17000, z: -16000, alt: 1700, speed: 220 }, heading: 180,   // (due south, along the map's east side: the briefing comes out square)
  area: [[1500, -19300], [19600, -19300], [19600, -1500], [1500, -1500]],
  entries: { n: [10000, -18500], nw: [2800, -18000], w: [2500, -10500], sw: [3000, -2800], s: [10500, -2500], se: [18500, -2800], e: [18800, -9500] },
  raids: { first: 45, every: [45, 75], n: [1, 2], pool: 12 },
  passes: 1,          // (one rocket pass each, then on out of the area: gone)
  attackerAgl: 260, lost: 0.25,
  // the three roads in: each driven by several columns (columns: how far along the road each starts, its line beside the
  // road's (m to the right, each point a little off at random too) and its vehicles, front first); at the road's end each
  // vehicle goes on to a place of its own: tanks (by way of `via`) spread along their stretch 1.5-2 km out, howitzers
  // along theirs on a hill 3-4 km out, the rest (AA guns, trucks, APCs) along theirs by the howitzers
  convoys: [
    // from the south-west along the lake: howitzers up on the hill south of the town, tanks on toward it
    { v: 16, path: [[3500, -5000], [4400, -5700], [5200, -6300], [6000, -6800], [6700, -7200]],
      via: { tank: [[7400, -7550]] }, stop: { tank: [[7750, -8100], [8150, -7650]], artillery: [[6750, -7450], [7150, -7280]], other: [[6550, -7350], [6850, -7100]] } },
    // from the south-east: tanks across the flats, howitzers stopping short
    { v: 16, cols: [1, 2], path: [[14000, -3500], [13300, -4700], [12700, -5800], [12200, -6400], [11800, -7000]],
      via: { tank: [[11300, -7500]] }, stop: { tank: [[10800, -7850], [11350, -8350]], artillery: [[12300, -7200], [12750, -7600]], other: [[11900, -6850], [12250, -7150]] } },
    // from the north, out of the hills: howitzers on the low hills, tanks on down toward the canal
    { v: 16, cols: [1, 2], path: [[6100, -14300], [7000, -13300], [8000, -12900], [8500, -12600], [9300, -12250]],
      via: { tank: [[9400, -11500]] }, stop: { tank: [[9000, -10950], [9600, -10850]], artillery: [[9550, -12100], [10050, -11850]], other: [[9050, -12350], [9450, -12200]] } },
  ],
  columns: [
    { at: 2600, side: 0, kinds: ['tank', 'tank', 'car', 'artillery', 'artillery', 'spaag', 'truck', 'truck'] },
    { at: 1300, side: 24, kinds: ['tank', 'car', 'artillery', 'truck', 'tank', 'artillery', 'truck', 'spaag'] },
    { at: 0, side: -24, kinds: ['car', 'tank', 'tank', 'artillery', 'truck', 'artillery', 'spaag', 'truck'] },
  ],
  spacing: 28,        // (m between the vehicles of a column)
};
// a road's columns (c.cols: which of M.columns drive it; all by default)
export const siegeCols = (M, c) => c.cols ? c.cols.map(i => M.columns[i]) : M.columns;
// where it all is (also the lobby's briefing): the base, our start, the area, the raids' ways in, the convoys' vehicles
// as open routes (base.js patrols, q.open), each starting behind the one before
export function siegeLayout(M) {
  const patrols = [], J = () => (Math.random() - 0.5) * 2;
  let colN = 0;   // (each column of every road numbered: the HUD's convoys-destroyed count)
  for (const c of M.convoys) {
    // (each type's places: spread evenly along its stretch, a little off at random)
    const want = {}, slots = {};
    const cols = siegeCols(M, c);
    for (const col of cols) for (const t of col.kinds) { const g = t === 'tank' || t === 'artillery' ? t : 'other'; want[g] = (want[g] || 0) + 1; }
    for (const [g, n] of Object.entries(want)) { const [a, b] = c.stop[g]; slots[g] = Array.from({ length: n }, (_, i) => { const t = n > 1 ? i / (n - 1) : 0.5; return [a[0] + (b[0] - a[0]) * t + J() * 8, a[1] + (b[1] - a[1]) * t + J() * 8]; }); }
    for (const col of cols) {
      const colId = colN++;
      // (the column's own line: the road's moved to one side, each point a little off)
      const P = c.path, line = P.map((p, i) => {
        const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, n = [-(b[1] - a[1]) / L, (b[0] - a[0]) / L], o = col.side + J() * 10;
        return [p[0] + n[0] * o, p[1] + n[1] * o];
      });
      col.kinds.forEach((type, k) => {
        const g = type === 'tank' || type === 'artillery' ? type : 'other';
        patrols.push({ type, route: [...line, ...(c.via[type] || []), slots[g].shift()], v: c.v, d0: col.at - k * M.spacing, open: true, col: colId });
      });
    }
  }
  return { heading: M.heading, start: [M.start.x, M.start.z], layout: 'friendly', area: M.area, entries: M.entries, centre: M.base, mid: M.base, patrols,
    extra: M.baseAA.map(([x, z]) => ['spaag', x, z]) };
}
const WAVE_GAP = 4;   // s between a wave being down (or its share) and the next coming in
export const ATTACK = { g: 7, gEvade: 9, gJink: 6, rollRate: 4.2, speed: 225, vMax: 262, accel: 18, floor: 110, look: 4, passes: Infinity, salvo: 6, every: 0.13,
  ip: 5200, pop: 3200, fire: [2300, 1100], spread: 0.012, seeMsl: 3000, jink: 1200, budget: 0.06 };   // (vMax ~Mach 0.78 low down, the real type's top speed: never supersonic)
export const BOMB = { extend: 3500, n: 5, every: 0.35, warhead: 500, blast: 55, open: 4000, cross: 700, speed: 140, budget: 0.09 };   // (budget: the most one can do to the airfield in all, a share of its strength; ATTACK.budget the same)
// how many of each the waves need (main.js loads them)
export function defendRoster(M) {
  const n = { attacker: 0, bomber: 0, fighter: 0, escort: 0 };
  if (M.siege) { n.attacker = M.raids.pool; return n; }
  for (const w of M.waves) for (const g of w.groups) { n[g.type] += g.n; n.escort += g.esc || 0; }
  return n;
}

// where it all is: the runway's frame (f along it from the SW end, r to its right), our start, the airfield's layout
// (world metres), the area, the entries (also the lobby's briefing map)
export function defendLayout(M) {
  const [ax, az] = M.runway.a, [bx, bz] = M.runway.b, L = Math.hypot(bx - ax, bz - az), f = [(bx - ax) / L, (bz - az) / L], r = [-f[1], f[0]];
  const W = (a, c) => [ax + f[0] * a + r[0] * c, az + f[1] * a + r[1] * c];
  const heading = Math.atan2(f[0], -f[1]) * 180 / Math.PI;
  const face = Math.atan2(r[0], r[1]) * 180 / Math.PI;   // (a thing turned to face the runway, from its west side)
  const centre = W(380, -255);
  const at = (type, a, c, turn = 0, out = 0) => { const [x, z] = W(a, c); return [type, x - centre[0], z - centre[1], face + turn, out]; };   // (from the airfield's middle)
  // the airfield: hangars in a row by the apron west of the runway, doors toward it, trucks and cars before them,
  // tents behind, a tower at each corner; its anti-aircraft guns out round the runway (out: not part of its strength)
  const layout = [
    ...[330, 362, 394, 426].map(a => at('hangar', a, -250)),
    at('truck', 318, -205, 10), at('truck', 342, -205, -10), at('truck', 412, -205, 8), at('truck', 438, -205, -6),
    at('car', 368, -198, 20), at('car', 388, -198, -15),
    ...[300, 330, 360, 390, 420].map(a => at('tent', a, -312)),
    at('tower', 270, -335, 45), at('tower', 490, -335, -45), at('tower', 270, -175, 135), at('tower', 490, -175, -135),
    at('spaag', -180, -140, 0, 1), at('spaag', 950, -270, 0, 1), at('spaag', 1930, 140, 180, 1),
  ];
  const mid = W(L / 2, 0), vh = M.valley * Math.PI / 180, vf = [Math.sin(vh), -Math.cos(vh)], vr = [Math.cos(vh), Math.sin(vh)];
  const area = bandArea(mid, M.valley, M.area.from, M.area.to, M.area.half, M.area.lim);
  const entries = {}; for (const [k, [a, c]] of Object.entries(M.entries)) entries[k] = [mid[0] + vf[0] * a + vr[0] * c, mid[1] + vf[1] * a + vr[1] * c];
  // (we start at the NE end, facing down the runway toward the SW, where the first wave comes from)
  // (or, M.air, already flying out along `valley`)
  const A = M.air;
  return { f, r, W, heading: A ? M.valley : (heading + 180) % 360, start: A ? [mid[0] + vf[0] * A.along + vr[0] * A.cross, mid[1] + vf[1] * A.along + vr[1] * A.cross] : W(L - M.startAt, 0), runway: [M.runway.a, M.runway.b], layout, area, entries, centre, mid };
}

const UP = new THREE.Vector3(0, 1, 0);
const bombGeo = new THREE.CylinderGeometry(0.22, 0.22, 2.2, 8).rotateX(Math.PI / 2);
const bombMat = new THREE.MeshStandardMaterial({ color: 0x3d4238, roughness: 0.7, metalness: 0.2 });

export function createDefence({ weapons, ac, rig, terrain, hostile, scene, M }) {
  const Lay = M.siege ? siegeLayout(M) : defendLayout(M), area = Lay.area, S = weapons.S;
  const state = { t: 0, wave: 0, sent: [], ready: 0, done: false, doneT: 0, escaped: false, raidT: 0 };
  const drones = weapons.drones, bombs = S.foeBombs = [];   // (falling bombs; the maps draw them)
  const pool = { attacker: [], bomber: [], fighter: [], escort: [] };
  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _z = new THREE.Vector3(0, 0, 1);
  const fighters = fighterAI({ ac, terrain, hostile, area, S });
  const escorts = fighterAI({ ac, terrain, hostile, area, S, tune: M.escortTune });
  let mission = null;
  const raidUp = (d) => d.obj.userData.role === 'attacker' && d.alive && !d.falling && !d.gone && !d.wait && !d.hidden;
  const target = () => mission.base;

  // a jet flown as a point with a heading, a speed and a bank: turned toward `want` at most at its G, banked for the
  // turn, kept off the ground (looking ahead, it pulls up to clear `floor`)
  function fly(d, s, want, g, dt, floor, look = 4) {
    for (let k = 1; k <= 4; k++) {
      const t = look * k / 4, x = d.pos.x + d.vel.x * t, z = d.pos.z + d.vel.z * t, y = d.pos.y + d.vel.y * t;
      const clear = y - terrain.heightAt(x, z);
      if (clear < floor) { want.y = Math.max(want.y, 0.25 + (floor - clear) / 250); want.normalize(); break; }
    }
    if (d.pos.y - terrain.heightAt(d.pos.x, d.pos.z) < floor * 0.5) { want.y = Math.max(want.y, 0.5); want.normalize(); }
    const fx = d.dmg.effects(), v = s.speed, maxW = g * 9.81 / Math.max(v, 50) * (1 - 0.4 * (fx.wobble || 0));
    const ang = Math.acos(THREE.MathUtils.clamp(s.fwd.dot(want), -1, 1)), turn = Math.min(ang, maxW * dt);
    const right = _b.crossVectors(s.fwd, UP); if (right.lengthSq() < 1e-6) right.set(1, 0, 0); right.normalize();
    const lat = want.dot(right), wantBank = ang > 1e-3 ? Math.atan2(Math.min(ang / dt, maxW) * v * Math.sign(lat || 1) * Math.min(1, Math.abs(lat) * 3 + 0.05), 9.81) : 0;
    if (ang > 1e-4) turnToward(s.fwd, want, turn);
    s.fwd.y = THREE.MathUtils.clamp(s.fwd.y, -0.6, 0.6); s.fwd.normalize();
    s.bank += THREE.MathUtils.clamp(wantBank - s.bank, -s.roll * dt, s.roll * dt);
    s.speed += THREE.MathUtils.clamp(s.target - s.speed, -s.accel * dt, s.accel * dt) - 9.81 * s.fwd.y * dt * 0.4;
    s.speed = THREE.MathUtils.clamp(s.speed, 100, s.vMax);
    d.vel.copy(s.fwd).multiplyScalar(s.speed); d.pos.addScaledVector(d.vel, dt);
    _m.lookAt(_a.set(0, 0, 0), _c.copy(s.fwd).negate(), UP);
    d.obj.quaternion.setFromRotationMatrix(_m).multiply(_q.setFromAxisAngle(_z, s.bank + (fx.wobble || 0) * 0.25 * Math.sin(d.age * 1.8)));
    d.obj.position.copy(d.pos);
  }
  // a missile of ours coming for it, near enough for it to have seen
  const missileAt = (d, R) => S.missiles.find(m => m.owner === 'player' && m.target === d && m.t < 1e9 && m.p.distanceToSquared(d.pos) < R * R);
  const gone = (d) => { d.gone = d.hidden = d.noLock = true; d.obj.visible = false; };
  const outside = (d) => edgeDistance(area, d.pos.x, d.pos.z) < -500;

  // the ground-attack jets: in low toward a point short of the airfield (its IP, each pass from a new side), then a
  // pop-up and a dive at one of its things, a salvo of rockets, a hard pull off and out, round for the next pass, again
  // and again until it's shot down or the airfield falls (ATTACK.passes: no limit). A missile of ours coming: a hard break, diving; us on its tail close: jinking
  const attacker = {
    place(d) {},
    step(d, dt) {
      const s = d.fs; if (!s || d.wait) return;
      s.t += dt; s.think -= dt;
      const B = target(), C = B.centre, P = hostile.PLAYER;
      const want = _c, agl = d.pos.y - terrain.heightAt(d.pos.x, d.pos.z);
      const toUs = _a.subVectors(ac.pos, d.pos), dUs = toUs.length();
      if (s.think <= 0) {
        s.think = 0.2 + Math.random() * 0.25;
        const msl = missileAt(d, ATTACK.seeMsl);
        const behind = P.alive && dUs < ATTACK.jink && toUs.dot(s.fwd) < -0.5 * dUs && _b.set(0, 0, 1).applyQuaternion(ac.quat).dot(toUs) < -0.8 * dUs;
        if (msl && s.mode !== 'evade') { s.prev = s.prev || s.mode; s.mode = 'evade'; s.mt = 0; s.dir = Math.random() < 0.5 ? -1 : 1; }
        else if (s.mode === 'evade' && (!msl || msl.t >= 1e9) && s.mt > 3) s.mode = s.prev || 'in', s.prev = null;
        else if (behind && s.mode !== 'jink' && s.mode !== 'evade' && s.jinkCool <= 0) { s.prev = s.mode; s.mode = 'jink'; s.mt = 0; s.dir = Math.random() < 0.5 ? -1 : 1; }
        else if (s.mode === 'jink' && (!behind || s.mt > 4)) { s.mode = s.prev || 'in'; s.prev = null; s.jinkCool = 10; }
      }
      s.mt += dt; s.jinkCool -= dt;
      let g = ATTACK.g, floor = ATTACK.floor; s.target = ATTACK.speed;
      const right = _b.crossVectors(s.fwd, UP).normalize();
      if (s.mode === 'evade') {                                // (beaming it, down low)
        want.copy(s.fwd).addScaledVector(right, 3 * s.dir).add(_a.set(0, agl > 200 ? -0.6 : 0, 0)).normalize(); g = ATTACK.gEvade; s.target = ATTACK.vMax; floor = 70;
      } else if (s.mode === 'jink') {                          // (hard turns one way, then the other)
        if (s.mt % 2.2 < dt) s.dir = -s.dir;
        want.copy(s.fwd).addScaledVector(right, 1.5 * s.dir).normalize(); g = ATTACK.gJink; s.target = ATTACK.vMax; floor = 80;
      } else if (s.mode === 'in') {                            // low toward the IP
        const ip = _a.set(C.x + Math.cos(s.side) * ATTACK.ip, 0, C.z + Math.sin(s.side) * ATTACK.ip);
        want.set(ip.x - d.pos.x, 0, ip.z - d.pos.z); const L = want.length(); want.divideScalar(Math.max(L, 1));
        want.y = THREE.MathUtils.clamp((terrain.heightAt(d.pos.x, d.pos.z) + M.attackerAgl - d.pos.y) / 600, -0.25, 0.25); want.normalize();
        const toC = Math.hypot(C.x - d.pos.x, C.z - d.pos.z);
        if (L < 900 || toC < ATTACK.ip * 0.95) { s.mode = 'run'; s.mt = 0; s.fired = 0; s.aim = pickTarget(B, d); }
      } else if (s.mode === 'run') {                           // a pop-up, then down at its target, rockets away
        if (!s.aim?.alive) s.aim = pickTarget(B, d);
        const T = s.aim ? s.aim.pos : C, dx = T.x - d.pos.x, dz = T.z - d.pos.z, dh = Math.hypot(dx, dz);
        if (dh > ATTACK.pop) want.set(dx / dh, 0.35, dz / dh).normalize();       // (climbing a little to see it)
        else {
          // (aimed above it by the rockets' drop on the way there)
          const fl = dh / 560; want.set(dx, T.y + 0.5 * 9.81 * fl * fl - d.pos.y, dz).normalize(); floor = 50; g = ATTACK.gEvade;
          if (dh < ATTACK.fire[0] && dh > ATTACK.fire[1] && s.fired < ATTACK.salvo && s.fwd.dot(want) > 0.985 && (s.gap -= dt) <= 0) {
            s.gap = ATTACK.every; s.fired++;
            const side = s.fired % 2 ? 1 : -1, p = _a.copy(d.pos).addScaledVector(right, 2.6 * side); p.y -= 1;
            const dir = want.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2).multiplyScalar(ATTACK.spread)).normalize();
            weapons.enemyRocket(p, d.vel, dir, d);
            want.copy(dir);
          }
        }
        if (dh < ATTACK.fire[1] * 0.8 || (s.fired >= ATTACK.salvo && dh < ATTACK.fire[1] * 1.3) || s.mt > 40) { s.mode = 'off'; s.mt = 0; s.dir = Math.random() < 0.5 ? -1 : 1; s.passes++; }
      } else if (s.mode === 'off') {                           // pulling off hard to one side, out low
        want.copy(s.fwd).setY(0).normalize().addScaledVector(right.setY(0).normalize(), s.mt < 4 ? 1.6 * s.dir : 0).add(_a.set(0, s.mt < 2 ? 0.25 : 0, 0)).normalize(); g = ATTACK.gEvade;
        if (s.mt > 9) {
          if (s.passes >= (M.passes ?? ATTACK.passes)) s.mode = 'leave';
          else { s.mode = 'in'; s.side += (Math.random() < 0.5 ? -1 : 1) * (0.7 + Math.random() * 0.6); }
          s.mt = 0;
        }
      } else {                                                 // leave: away from the airfield, out of the area
        want.set(d.pos.x - C.x, 0, d.pos.z - C.z).normalize(); want.y = THREE.MathUtils.clamp((terrain.heightAt(d.pos.x, d.pos.z) + 500 - d.pos.y) / 800, -0.2, 0.2); want.normalize();
        if (outside(d)) gone(d);
      }
      fly(d, s, want, g, dt, floor);
    },
  };
  // something of the airfield's still standing to aim at (its hangars first), nearest its way in
  function pickTarget(B, d) {
    const live = B.items.filter(it => it.alive && it.core); if (!live.length) return null;
    const big = live.filter(it => it.type === 'hangar'), L = big.length && Math.random() < 0.7 ? big : live;
    return L[Math.floor(Math.random() * L.length)];
  }
  // the bombers: high and steady, straight at the airfield; their bays open on the run in and each lets go a stick as it
  // passes over (aimed where its bombs fall: its height and speed); then on out a way and round in a wide turn for
  // another run (BOMB.extend). A missile of ours coming: a short, gentle break, then back on its way
  const bomber = {
    place(d) {},
    step(d, dt) {
      const s = d.fs; if (!s || d.wait) return;
      s.t += dt; s.mt += dt;
      const C = target().centre, want = _c;
      const msl = missileAt(d, 1852);
      if (msl && s.mode !== 'evade' && Math.random() < dt * 2) { s.mode = 'evade'; s.mt = 0; s.dir = Math.random() < 0.5 ? -1 : 1; }
      if (s.mode === 'evade' && s.mt > 6 + Math.random() * 3) s.mode = d.bombed ? 'out' : 'in';
      const dx = C.x - d.pos.x, dz = C.z - d.pos.z, dh = Math.hypot(dx, dz);
      if (s.mode === 'evade') { const right = _b.crossVectors(s.fwd, UP).normalize(); want.copy(s.fwd).addScaledVector(right, 0.8 * s.dir).add(_a.set(0, -0.08, 0)).normalize(); }
      else if (s.mode === 'in') want.set(dx / dh, 0, dz / dh);
      else want.copy(s.fwd).setY(0).normalize();
      if (s.mode !== 'evade') { want.y = THREE.MathUtils.clamp((s.alt - d.pos.y) / 1500, -0.08, 0.08); want.normalize(); }
      fly(d, s, want, 1.4, dt, 600, 6);
      // the run: the bay opens over the last few km; once it's where its bombs fall on the airfield, a stick
      if (!d.bombed) {
        const vh = Math.hypot(d.vel.x, d.vel.z) || 1, ux = d.vel.x / vh, uz = d.vel.z / vh;
        const along = dx * ux + dz * uz, cross = -dx * uz + dz * ux;
        const tf = Math.sqrt(2 * Math.max(10, d.pos.y - C.y) / 9.81), R = vh * tf, half = (BOMB.n - 1) / 2 * BOMB.every * vh;
        d.bay = THREE.MathUtils.clamp(d.bay + (along < R + half + BOMB.open && along > R - half - 600 ? 1 : -1) * dt * 0.4, 0, 1); setBombBay(d.obj, d.bay);
        if (Math.abs(cross) < BOMB.cross && along < R + half && along > R - half - 600 && s.mode === 'in' && (d.stickT -= dt) <= 0) {
          d.stickT = BOMB.every; drop(d, C, ux, uz, cross, tf);
          if (++d.stick >= BOMB.n) { d.bombed = true; s.mode = 'out'; }
        }
      } else if (d.bay > 0) { d.bay = Math.max(0, d.bay - dt * 0.4); setBombBay(d.obj, d.bay); }
      // (its stick gone: it flies on out a way, then comes round in a wide turn for another run, again and again until
      // it's shot down or the airfield falls; a bomber spent on the airfield (its budget) still comes round)
      // (out far enough that, once round, it has its whole run in again: its bombs' throw plus BOMB.extend; or nearing
      // the area's edge, which it turns short of)
      if (d.bombed && s.mode === 'out' && (dh > BOMB.extend + Math.hypot(d.vel.x, d.vel.z) * Math.sqrt(2 * Math.max(10, d.pos.y - C.y) / 9.81) || edgeDistance(area, d.pos.x, d.pos.z) < 2500)) { d.bombed = false; d.stick = 0; d.stickT = 0; s.mode = 'in'; }
      if (outside(d)) gone(d);   // (a failsafe: one blown out of the area)
    },
  };
  // one bomb out of the bay, steered to land on its point of the airfield (its k-th of the stick along the run)
  function drop(d, C, fx, fz, cross, tf) {
    const k = d.stick - (BOMB.n - 1) / 2, step = BOMB.every * BOMB.speed * 0.5;
    const side = THREE.MathUtils.clamp(-cross * 0.1, -50, 50) + (Math.random() - 0.5) * 40;
    const tx = C.x + fx * k * step - fz * side + (Math.random() - 0.5) * 30, tz = C.z + fz * k * step + fx * side + (Math.random() - 0.5) * 30;
    const p = d.pos.clone(); p.y -= 2.5;
    const v = new THREE.Vector3((tx - p.x) / tf, d.vel.y, (tz - p.z) / tf);
    const mesh = new THREE.Mesh(bombGeo, bombMat); mesh.position.copy(p); scene.add(mesh);
    bombs.push({ p, v, mesh, owner: d });
  }
  function bombsStep(dt) {
    for (let i = bombs.length - 1; i >= 0; i--) {
      const b = bombs[i];
      b.v.y -= 9.81 * dt; b.p.addScaledVector(b.v, dt);
      b.mesh.position.copy(b.p); b.mesh.lookAt(_a.copy(b.p).add(b.v));
      if (b.p.y > terrain.heightAt(b.p.x, b.p.z)) continue;
      b.p.y = terrain.heightAt(b.p.x, b.p.z) + 1;
      weapons.explode(b.p.clone(), new THREE.Vector3(), 2.4, true);
      weapons.groundBlast(b.p, BOMB.warhead, BOMB.blast, 'friend', 'bomb', b.owner);
      scene.remove(b.mesh); bombs.splice(i, 1);
    }
  }

  // a wave's group sent in from its entry: in a loose vee heading for the airfield, its escorts with it
  function sendGroup(G, sent = []) {
    const E = Lay.entries[G.from], C = Lay.centre, dx = C[0] - E[0], dz = C[1] - E[1], L = Math.hypot(dx, dz), fx = dx / L, fz = dz / L;
    const take = (type) => { const d = pool[type].shift(); if (d) { d.wait = false; sent.push(d); } return d; };
    const charges = [];
    for (let i = 0; i < G.n; i++) {
      const d = take(G.type); if (!d) break;
      const k = i === 0 ? 0 : Math.ceil(i / 2) * (i % 2 ? 1 : -1), back = Math.abs(k) * (G.type === 'bomber' ? 260 : 180), side = k * (G.type === 'bomber' ? 320 : 200);
      const x = E[0] - fx * back - fz * side, z = E[1] - fz * back + fx * side;
      const y = G.type === 'bomber' ? M.bomberAlt + (Math.random() - 0.5) * 200 : terrain.heightAt(x, z) + (G.type === 'fighter' ? 2500 : M.attackerAgl + 150);
      show(d, x, y, z, fx, fz, G.type === 'bomber' ? BOMB.speed : G.type === 'attacker' ? ATTACK.speed : 230);
      if (G.type === 'attacker') Object.assign(d.fs, { mode: 'in', side: Math.atan2(E[1] - C[1], E[0] - C[0]) + (Math.random() - 0.5) * 0.6, passes: 0, gap: 0, jinkCool: 0, think: 0 });
      if (G.type === 'bomber') { Object.assign(d.fs, { mode: 'in', alt: y }); d.bombed = false; d.stick = 0; d.stickT = 0; d.bay = 0; setBombBay(d.obj, 0); }
      if (G.type === 'fighter') { d.sent = true; d.ai.place(d); placeAt(d, x, y, z, fx, fz); d.fs.mode = 'attack'; }
      charges.push(d);
    }
    for (let i = 0; i < (G.esc || 0); i++) {
      const d = take('escort'); if (!d) break;
      // (a bomber group's escorts out to either side of the whole formation, level with its middle, a little above it;
      // an attacker group's each behind and above the one it guards)
      const bomb = G.type === 'bomber', half = Math.ceil((charges.length - 1) / 2), lead = bomb ? charges[0] : charges[i % Math.max(1, charges.length)];
      d.guard = lead || null;
      d.slot = bomb ? [(i % 2 ? -1 : 1) * (half * 320 + 550 + 250 * Math.floor(i / 2)), half * 130, 120] : [(i % 2 ? -1 : 1) * (350 + 150 * Math.floor(i / 2)), 350, 350];
      d.pickGuard = () => charges.find(c => c.alive && !c.falling && !c.gone) || null;
      d.ai.place(d);
      const p = lead ? lead.pos : new THREE.Vector3(E[0], terrain.heightAt(E[0], E[1]) + 1500, E[1]);
      placeAt(d, p.x - fx * d.slot[1] - fz * d.slot[0], p.y + d.slot[2], p.z - fz * d.slot[1] + fx * d.slot[0], fx, fz);
      d.fs.mode = d.guard ? 'escort' : 'attack';
      d.fs.speed = lead ? lead.fs.speed + 10 : 230;
    }
    return sent;
  }
  // out of hiding at (x, y, z), heading (fx, fz)
  function show(d, x, y, z, fx, fz, speed) {
    d.budget = d.def.label === 'Bomber' ? BOMB.budget : M.attackBudget ?? ATTACK.budget;   // (shares of the airfield's strength: base.js strike)
    d.hidden = d.noLock = false; d.gone = false; d.obj.visible = true; d.prefill = 22;   // (already flying: its contrail behind it)
    d.pos.set(x, y, z);
    d.fs = { mode: 'in', t: 0, mt: 0, think: 0, fwd: new THREE.Vector3(fx, 0, fz), speed, target: speed, bank: 0, roll: ATTACK.rollRate, accel: ATTACK.accel, vMax: ATTACK.vMax, dir: 1 };
    if (d.def.label === 'Bomber') Object.assign(d.fs, { roll: 0.5, accel: 3, vMax: BOMB.speed + 20 });
    d.vel.set(fx, 0, fz).multiplyScalar(speed); d.obj.position.copy(d.pos);
  }
  function placeAt(d, x, y, z, fx, fz) {
    d.hidden = d.noLock = false; d.gone = false; d.obj.visible = true; d.prefill = 22;
    d.pos.set(x, y, z); d.fs.fwd.set(fx, 0, fz).normalize(); d.vel.copy(d.fs.fwd).multiplyScalar(d.fs.speed); d.obj.position.copy(d.pos);
  }

  mission = {
    area, state, layout: Lay.layout, centre: Lay.centre, base: null, convoy: null, start: { x: Lay.start[0], z: Lay.start[1] }, heading: Lay.heading, runway: Lay.runway, patrols: Lay.patrols, extra: Lay.extra,
    start() {
      for (const k of Object.keys(pool)) pool[k].length = 0;
      for (const d of drones) {
        const type = d.obj.userData.role;
        d.ai = type === 'attacker' ? attacker : type === 'bomber' ? bomber : type === 'escort' ? escorts : fighters;
        d.post = { x: Lay.centre[0], y: 15000, z: Lay.centre[1], r: 2000, a: 0 };
        d.guard = null; d.sent = false; d.wait = true; d.hidden = d.noLock = true; d.gone = false; d.fs = null;
        pool[type]?.push(d);
      }
      weapons.placeDrones();
      for (const d of drones) { d.wait = true; d.hidden = d.noLock = true; d.obj.visible = false; d.pos.set(Lay.centre[0], 15000 + Math.random() * 500, Lay.centre[1]); d.obj.position.copy(d.pos); d.fs = null; if (d.ai === fighters || d.ai === escorts) d.ai.place(d), d.pos.y = 15000, d.obj.position.copy(d.pos); }
      for (const b of bombs) scene.remove(b.mesh); bombs.length = 0;
      weapons.resetStats();
      this.base?.reset(); this.convoy?.reset();
      Object.assign(state, { t: 0, wave: 0, sent: [], ready: 0, done: false, doneT: 0, escaped: false, raidT: M.raids?.first ?? 0, raid: null });
      // (the siege: in the air, coming in over the base)
      if (M.siege) { ac.reset(new THREE.Vector3(M.start.x, M.start.alt, M.start.z), M.heading, M.start.speed); rig.reset(ac.quat); return; }
      if (M.air) { const [x, z] = Lay.start; ac.reset(new THREE.Vector3(x, M.air.alt, z), Lay.heading, M.air.speed); rig.reset(ac.quat); return; }
      // on the runway, standing: level on its wheels, gear down, the engine at idle (the player opens the throttle)
      const [sx, sz] = Lay.start, gy = terrain.heightAt(sx, sz);
      ac.reset(new THREE.Vector3(sx, gy + (M.cgY ?? 1.9) + 0.05, sz), Lay.heading, 0);
      const hd = Lay.heading * Math.PI / 180;
      ac.quat.setFromUnitVectors(_a.set(0, 0, 1), _b.set(Math.sin(hd), 0, -Math.cos(hd)));
      ac.input.pitch = 0; ac.gear = ac.gearCmd = 1; ac.throttle = 0; ac.engine = 0; ac.vel.set(0, 0, 0);
      rig.reset(ac.quat);
    },
    update(dt) {
      state.t += dt;
      if (M.siege) {
        // raids: one or two attackers now and then from a random way in, one pass each (those gone come round again)
        const groundDown = !this.convoy || this.convoy.items.every(it => !it.alive || (it.type !== 'tank' && it.type !== 'artillery'));
        if (!groundDown && (state.raidT -= dt) <= 0) {
          const R = M.raids; state.raidT = R.every[0] + Math.random() * (R.every[1] - R.every[0]);
          for (const d of drones) if (d.gone && d.alive && !d.falling && d.obj.userData.role === 'attacker' && !pool.attacker.includes(d)) { d.wait = true; pool.attacker.push(d); }
          const ks = Object.keys(Lay.entries), from = ks[Math.floor(Math.random() * ks.length)];
          sendGroup({ from, type: 'attacker', n: R.n[0] + Math.floor(Math.random() * (R.n[1] - R.n[0] + 1)) });
          // (the raid as the HUD counts it: every attacker sent while one of it is still up, main.js PROG raid)
          if (!state.raid || !state.raid.some(raidUp)) state.raid = [];
          for (const d of drones) if (raidUp(d) && !state.raid.includes(d)) state.raid.push(d);
        }
        if (state.raid && !state.raid.some(raidUp)) state.raid = null;
        bombsStep(dt);
        if (this.base && this.base.frac() <= M.lost) state.escaped = true;
        // won once every tank and howitzer of the convoys is down (their trucks, APCs and AA guns needn't be) and no raiding
        // attacker is still in the fight (no more raids are sent once the ground is done)
        const raiding = drones.some(d => d.obj.userData.role === 'attacker' && d.alive && !d.falling && !d.gone && !d.wait && !d.hidden);
        if (!state.done && groundDown && !raiding) { state.done = true; state.doneT = 0; }
        if (state.done) state.doneT += dt;
        return state.done && state.doneT > 1.5;
      }
      // the next wave: once the one before is down (or its `after` share of it), WAVE_GAP s later
      const W = M.waves, down = (d) => !d.alive || d.falling || d.gone;
      const prev = state.sent[state.sent.length - 1];
      const share = prev ? (prev.length ? prev.filter(down).length / prev.length : 1) : 1, left = prev ? prev.length - prev.filter(down).length : 0;
      const Wn = W[state.wave], ready = Wn && (state.t >= (Wn.by ?? Infinity) || (Wn.left != null ? left <= Wn.left : share >= (Wn.after ?? 1) - 1e-6));   // (left: once only that many of the one before are still up)
      if (state.wave < W.length && ready) {
        if ((state.ready += dt) >= (state.wave ? WAVE_GAP : 0)) {
          const sent = [];
          for (const G of W[state.wave].groups) sendGroup({ from: W[state.wave].from, ...G }, sent);
          state.sent.push(sent); state.wave++; state.ready = 0;
        }
      } else state.ready = 0;
      const live = state.sent.some(w => w.some(d => !down(d)));
      bombsStep(dt);
      if (this.base && this.base.frac() <= M.lost) state.escaped = true;
      // won once the last wave is sent and every plane of every wave is down (nothing else is waiting to come)
      if (state.wave >= W.length && !live && !state.done) { state.done = true; state.doneT = 0; }
      if (state.done) state.doneT += dt;
      return state.done;   // (at once: the last kill's shot starts on the kill itself)
    },
    // (what the HUD's counter shows: down out of every plane of every wave)
    prog() { const W = M.waves || []; return [state.sent.flat().filter(d => !d.alive || d.falling || d.gone).length, W.reduce((n, w) => n + w.groups.reduce((a, G) => a + (G.n || 0) + (G.esc || 0), 0), 0)]; },
    // the airfield's strength as shown (its circle): empty at `lost`
    shown(b) { return THREE.MathUtils.clamp((b.frac() - M.lost) / (1 - M.lost), 0, 1); },
    stats() {
      const S2 = weapons.S, n = drones.length;
      return { kills: S2.kills.length, total: n, time: state.t, accuracy: S2.shots ? S2.hits / S2.shots : 0 };
    },
  };
  return mission;
}
