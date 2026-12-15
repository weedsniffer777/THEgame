import * as THREE from 'three';
import { bandArea, edgeDistance, distanceToEdge } from './area.js';
import { findFlat } from './base.js';
import { setBombBay } from '../enemy.js';

// Mission 1: intercept a bomber formation running up the big valley (the Engadin, from its foot by the south edge of
// the map) to bomb our base at its far end. Ten bombers in three boxes (no escorts: the fighter slots below are kept
// for a later mission); the player starts at the foot of the valley, behind and a little above, closing. The bombers
// fly straight over the base, each dropping one stick of bombs as it passes (bay doors opening on the run in), then fly
// on and are gone at the area's edge. Complete once none is left in the air; failed if the base is destroyed (or the
// player stays out of the area). The tutorial run has no bombing: its formation flies the rounded square.
export const MISSION1 = {
  heading: 41,            // deg, up the valley (its floor measured from the terrain)
  start: { x: -6200, z: 16400 },   // the foot of the valley
  // the mission area: a band along the valley, from 1.5 km behind the start to past the map edge, 8 km either side
  // of its middle, clipped to the map (the real terrain data, 20 km each way from the centre)
  area: { from: -1500, to: 45000, half: 8000, lim: 19600 },
  formationAlt: 4800,     // m (~15,700 ft)
  playerAlt: 5000,
  speed: 125,             // m/s, the formation (~4.4 min from the start to the far edge of the area)
  playerSpeed: 230,
  startBack: 6800,        // m from the player's start to the lead bomber, tutorial (the first straggler ~3.1 km ahead)
  formationBack: 5300,    // m to the lead bomber after the tutorial (the formation's tail ~2.5 nm ahead)
  base: { s: 35000, radius: 2500 },   // our base: the flattest spot within `radius` of this far up the valley
};
// the bombing run: bombs a stick, s between them, how far ahead of the release the bays start opening (m), each bomb's
// warhead and blast radius (weapons.js groundBlast), the most a bomber may be off to the side and still drop, the base
// lost at this share of its strength
export const BOMBING = { n: 6, every: 0.3, open: 3500, warhead: 900, blast: 55, cross: 800, lost: 0.05, budget: 0.17 };   // (budget: the most one bomber can do to our base in all, a share of its strength)
const bombGeo = new THREE.CylinderGeometry(0.22, 0.22, 2.2, 8).rotateX(Math.PI / 2);
const bombMat = new THREE.MeshStandardMaterial({ color: 0x3d4238, roughness: 0.7, metalness: 0.2 });

// slots: x right, y up, z behind the lead point (m)
const BOMBER_SLOTS = [
  [0, 0, 0], [-110, -30, 120], [110, -30, 120], [0, -60, 240],                  // lead box
  [-380, 60, 520], [-490, 30, 640], [-270, 30, 640],                             // left trailing box
  [380, -60, 880],                                                               // right (further back than the left)
];
// breaking away from a missile: how close it is seen (aimed at this bomber / at another), turn rate, angle, sink
const EVADE = { seeAt: 1852, nearMiss: 600, ignore: 0.25, away: 0.7, climb: 0.3, rate: [5, 8], ang: [25, 60], sink: [6, 12], climbRate: [3, 6] };   // (a short, sharp break: ~4-10 s, then back)
const _r = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _m = new THREE.Vector3();
// a hit bomber's peel-off: chance per hit taken, turn rate (deg/s), how far it turns (deg), how fast it sinks (m/s)
const PEEL = { chance: 0.07, rate: [2.5, 4], ang: [15, 40], sink: [1.5, 4] };   // (a brief lurch off course, ~5-15 s, then back)
// the whole formation of ten (no stragglers), for the mission after the tutorial
export const FULL_SLOTS = [...BOMBER_SLOTS, [490, -90, 1000], [270, -90, 1000]];   // (staggered: the middle box out in front, the left behind it, the right further back)
// two stragglers behind the main group, close together (the first one meets the player first): the second ~0.85 nm
// behind the main group's tail and off to the right, the first ~0.9 nm behind the second
const STRAGGLER_SLOTS = [[60, -120, 3700], [700, 40, 2200]];
// once the first one is engaged, the second breaks off into a steady 65 deg turn to the right (a crossing gun shot)
const STRAGGLER_TURN = { rate: 2.5 * Math.PI / 180, ang: 65 * Math.PI / 180 };   // (~32 deg of bank, 26 s)
// the first straggler (the guns lesson) jinks from side to side, banking into each turn: something to practise the lead on
const STRAGGLER_WEAVE = { a: 150, w: 0.26, ph: 0, phys: true };   // (~150 m each way, up to ~45 deg of bank, a reversal every ~12 s)
const FIGHTER_SLOTS = [[-260, 420, -150], [0, 470, -250], [260, 420, -150]];   // escorts above the main group

export function createMission1({ weapons, ac, rig, terrain, scene }) {
  const M = MISSION1;
  const bombers = weapons.drones.filter(d => d.def.label === 'Bomber');
  const fighters = weapons.drones.filter(d => d.def.label !== 'Bomber');
  const h = M.heading * Math.PI / 180, dir = new THREE.Vector3(Math.sin(h), 0, -Math.cos(h));
  const state = { t: 0, done: false, doneT: 0 };
  // our base: far up the valley on the formation's line; the formation (after the tutorial) flies straight at it
  const B0 = new THREE.Vector3(M.start.x, 0, M.start.z).addScaledVector(dir, M.base.s);
  const baseSpot = findFlat(terrain, B0.x, B0.z, { radius: M.base.radius, heading: M.heading }) || { x: B0.x, z: B0.z };
  baseSpot.heading = M.heading;
  const runDir = new THREE.Vector3(baseSpot.x - M.start.x, 0, baseSpot.z - M.start.z).normalize();
  const bombs = weapons.S.foeBombs = [];   // (falling; the maps draw them)

  return {
    noBreak: false,
    baseSpot, base: null,    // (main.js builds the base and hands it over)          // (the tutorial keeps the second straggler on its track: it's the missile target)
    area: null,
    state, bombers, fighters, stragglers: bombers.slice(0, 2),
    // puts everyone in place (call on mission start and replay)
    // tutorial: the two stragglers behind the group (the lessons); otherwise all ten in formation, the nearest about
    // 2.5 nm ahead: a straight shoot
    start(simT, tutorial = false) {
      const D = tutorial ? dir : runDir;
      const origin = new THREE.Vector3(M.start.x, M.formationAlt, M.start.z).addScaledVector(D, tutorial ? M.startBack : M.formationBack);
      const track = (off, weave) => ({ origin, dir: D, speed: M.speed, off: new THREE.Vector3(...off), t0: simT, w0: simT, weave });
      if (tutorial) bombers.forEach((d, i) => { d.track = track(i < 2 ? STRAGGLER_SLOTS[i] : BOMBER_SLOTS[(i - 2) % BOMBER_SLOTS.length], i === 0 ? STRAGGLER_WEAVE : undefined); });
      else bombers.forEach((d, i) => { d.track = track(FULL_SLOTS[i % FULL_SLOTS.length]); });
      this.noBreak = true;
      // AI (every bomber but the tutorial's two lesson stragglers): each is on its own and on alert; one that is hit but still flying may peel
      // off: a slow banked turn away from the formation, sinking as it goes (no orders, no word to the others)
      this.tutorial = tutorial; this.raid = false;
      for (const d of bombers) d.budget = undefined;
      const A = M.area; this.area = bandArea([M.start.x, M.start.z], M.heading, A.from, A.to, A.half, A.lim);
      weapons.S.onHit = (d) => {
        if (!this.thinks(d) || d.track.free || Math.random() > PEEL.chance) return;
        const out = d.track.off.x === 0 ? (Math.random() < 0.5 ? -1 : 1) : Math.sign(d.track.off.x);
        const side = Math.random() < 0.7 ? out : -out;                // (mostly away from the middle, not always)
        const deg = Math.PI / 180;
        weapons.breakOff(d, side * (PEEL.rate[0] + Math.random() * (PEEL.rate[1] - PEEL.rate[0])) * deg,
          (PEEL.ang[0] + Math.random() * (PEEL.ang[1] - PEEL.ang[0])) * deg, PEEL.sink[0] + Math.random() * (PEEL.sink[1] - PEEL.sink[0]));
        d.track.peeled = true;
      };   // (the second straggler's break-away turn is kept for later missions, not used now)
      bombers.forEach(d => { d.hidden = false; d.noLock = false; d.gone = false; d.obj.visible = true; d.bombed = false; d.bay = 0; d.stick = 0; setBombBay(d.obj, 0); });
      for (const b of bombs) scene?.remove(b.mesh);
      bombs.length = 0;
      this.base?.reset();
      fighters.forEach(d => { d.hidden = false; d.noLock = false; });
      fighters.forEach((d, i) => { d.track = track(FIGHTER_SLOTS[i % FIGHTER_SLOTS.length], { a: 160, w: 0.22 + 0.05 * i, ph: i * 2.1 }); });
      weapons.placeDrones();
      weapons.resetStats();
      ac.reset(new THREE.Vector3(M.start.x, M.playerAlt, M.start.z), M.heading, M.playerSpeed);
      rig.reset(ac.quat);
      state.t = 0; state.done = false; state.doneT = 0; state.escaped = false;
    },
    // true once everything is down (and a few seconds have passed to watch the last one go)
    // does this bomber think for itself? (not the tutorial's two lesson stragglers: they fly the lessons)
    thinks(d) { return !!d.track && d.alive && !d.falling && d.def.label === 'Bomber' && !(this.tutorial && (d === bombers[0] || d === bombers[1])); },
    update(dt) {
      state.t += dt;
      // missile warning: a bomber sees a missile coming at it inside 1 nm (or one going for another aircraft passing
      // within ~600 m) and breaks hard: a steep diving turn away from it (it won't outrun it, but the formation breaks up)
      // the missile is gone (or long past): a bomber that broke away heads back to its place, as does one that peeled off hurt
      for (const d of bombers) {
        const F = d.track?.free;
        const threat = d.track && weapons.S.missiles.some(m => m.owner === 'player' && m.p.distanceTo(d.pos) < 2500);
        if (d.track?.evading && !F && !threat) d.track.evading = false;   // (one that chose to sit tight can react next time)
        if (!F || F.rejoin || !this.thinks(d)) continue;
        if (!threat && F.rateT === 0) { F.rejoin = true; d.track.peeled = false; }   // (once its break is done)
      }
      for (const m of weapons.S.missiles) {
        if (m.owner !== 'player') continue;
        for (const d of bombers) {
          if (!this.thinks(d) || d.track.evading) continue;
          const r = m.p.distanceTo(d.pos);
          if (r > (m.target === d ? EVADE.seeAt : EVADE.nearMiss)) continue;
          d.track.evading = true;                                // (decided once, whatever it decides)
          if (Math.random() < EVADE.ignore) continue;           // some just hold on and hope
          // which way: mostly away from the missile's side, sometimes into it; mostly diving, sometimes climbing
          const right = _r.crossVectors(d.track.free ? d.track.free.dir : d.track.dir, _up).normalize();
          const away = _m.subVectors(m.p, d.pos).dot(right) > 0 ? -1 : 1, side = Math.random() < EVADE.away ? away : -away;
          const deg = Math.PI / 180, climb = Math.random() < EVADE.climb;
          const sink = climb ? -(EVADE.climbRate[0] + Math.random() * (EVADE.climbRate[1] - EVADE.climbRate[0])) : EVADE.sink[0] + Math.random() * (EVADE.sink[1] - EVADE.sink[0]);
          weapons.breakOff(d, side * (EVADE.rate[0] + Math.random() * (EVADE.rate[1] - EVADE.rate[0])) * deg,
            (EVADE.ang[0] + Math.random() * (EVADE.ang[1] - EVADE.ang[0])) * deg, sink);
        }
      }
      // the second straggler breaks away once the player closes on the first (the tutorial calls breakAway itself)
      const [A, B] = bombers;
      if (!this.noBreak && B.track && !B.track.turn && (A.pos.distanceTo(ac.pos) < 3000 || !A.alive || A.falling)) this.breakAway();
      // the bombing (not in the tutorial run): the base destroyed, the mission is lost; a bomber past it that gets out of
      // the area is gone
      if ((!this.tutorial || this.raid) && this.base) {
        this.bombing(dt);
        if (this.base.frac() <= BOMBING.lost) state.escaped = true;
        // the base still standing: a bomber well past it comes round for another go (turns about and runs in again)
        else for (const d of bombers) {
          if (!d.alive || d.falling || d.gone || !d.track || d.track.free) continue;
          const C = this.base.centre, vh = Math.hypot(d.vel.x, d.vel.z); if (vh < 1) continue;
          if ((C.x - d.pos.x) * d.vel.x / vh + (C.z - d.pos.z) * d.vel.z / vh < -2500) this.runIn([d]);
        }
        for (const d of bombers) if (d.alive && !d.falling && !d.gone && d.bombed && edgeDistance(this.area, d.pos.x, d.pos.z) < 0) { d.gone = d.hidden = d.noLock = true; d.obj.visible = false; }
      }
      const left = weapons.drones.filter(d => d.alive && !d.falling && !d.gone).length;
      if (!left && !state.done) { state.done = true; state.doneT = 0; }
      if (state.done) state.doneT += dt;
      return state.done && state.doneT > 3;
    },
    // each bomber's run over the base: its bay opens over the last few km, and once it's where a bomb falls onto the
    // base (the drop's time from its height times its speed short of it) and near enough its line, it lets go a stick
    // (each bomb steered onto a point of the base: along its run, and a little to the side it passes on); bombs fall
    // freely and burst on the ground (weapons.js explode, groundBlast on our side's things)
    bombing(dt) {
      const C = this.base.centre, g = 9.81;
      for (const d of bombers) {
        if (!d.alive || d.falling || d.gone) { if (d.bay > 0) { d.bay = Math.max(0, d.bay - dt * 0.3); setBombBay(d.obj, d.bay); } continue; }
        const vh = Math.hypot(d.vel.x, d.vel.z); if (vh < 1) continue;
        const fx = d.vel.x / vh, fz = d.vel.z / vh;
        const along = (C.x - d.pos.x) * fx + (C.z - d.pos.z) * fz, cross = (C.x - d.pos.x) * fz - (C.z - d.pos.z) * fx;
        const tf = Math.sqrt(2 * Math.max(10, d.pos.y - C.y) / g), R = vh * tf, half = (BOMBING.n - 1) / 2 * BOMBING.every * vh;
        const want = !d.bombed && along > R - half - 400 && along < R + half + BOMBING.open ? 1 : 0;
        if (d.bay !== want) { d.bay = THREE.MathUtils.clamp(d.bay + Math.sign(want - d.bay) * dt * 0.35, 0, 1); setBombBay(d.obj, d.bay); }
        if (d.bombed || Math.abs(cross) > BOMBING.cross) continue;
        if (along > R + half) continue;
        if (along < R - half - 400) { if (!d.track?.free) d.bombed = true; continue; }        // (too late: past it; not while still turning about for another go)
        d.stickT = (d.stickT ?? 0) - dt;
        if (d.stickT > 0) continue;
        this.drop(d, C, fx, fz, cross, tf);
        d.stickT = BOMBING.every;
        if (++d.stick >= BOMBING.n) d.bombed = true;
      }
      for (let i = bombs.length - 1; i >= 0; i--) {
        const b = bombs[i];
        b.v.y -= g * dt; b.p.addScaledVector(b.v, dt);
        b.mesh.position.copy(b.p); b.mesh.lookAt(_m.copy(b.p).add(b.v));
        if (b.p.y > terrain.heightAt(b.p.x, b.p.z)) continue;
        b.p.y = terrain.heightAt(b.p.x, b.p.z) + 1;
        weapons.explode(b.p.clone(), new THREE.Vector3(), 2.4, true);
        weapons.groundBlast(b.p, BOMBING.warhead, BOMBING.blast, 'friend', 'bomb', b.owner);
        scene?.remove(b.mesh); bombs.splice(i, 1);
      }
    },
    // one bomb out of d's bay, steered to land on its point of the base (its k-th of the stick along the run)
    drop(d, C, fx, fz, cross, tf) {
      d.budget ??= BOMBING.budget;   // (a share of the base's strength: base.js strike)
      const k = d.stick - (BOMBING.n - 1) / 2, step = BOMBING.every * M.speed * 0.55;
      const side = THREE.MathUtils.clamp(-cross * 0.12, -45, 45) + (Math.random() - 0.5) * 20;
      const tx = C.x + fx * k * step + fz * side + (Math.random() - 0.5) * 15, tz = C.z + fz * k * step - fx * side + (Math.random() - 0.5) * 15;
      const p = d.pos.clone(); p.y -= 2.5;
      const v = new THREE.Vector3((tx - p.x) / tf, d.vel.y, (tz - p.z) / tf);
      const mesh = new THREE.Mesh(bombGeo, bombMat); mesh.position.copy(p);
      scene?.add(mesh);
      bombs.push({ p, v, mesh, owner: d });
    },
    // move the whole formation along its track by d metres (the tutorial keeps it just ahead while you learn to fly)
    shift(d) { for (const b of bombers) if (b.track) { b.track.t0 -= d / b.track.speed; if (b.track.turn) b.track.turn.t0 -= d / b.track.speed; } },
    // tutorial: put a lesson's straggler on the formation's track (the valley's line, never wherever the player happens
    // to be looking): `dist` m further up the track than the player is along it (kept on the map, well short of its far
    // edge), `side` m to the right of the line, flying up it at the formation's speed, high enough to clear the ground
    // ahead for 15 km; the main formation (the rest of the bombers) is first pushed well clear ahead of it
    place(d, dist, side = 0, weave) {
      const simT = weapons.S.simT || 0, o = new THREE.Vector3(M.start.x, 0, M.start.z);
      const right = new THREE.Vector3().crossVectors(dir, _up).normalize();
      let sMax = 0; while (sMax < 60000) { const x = o.x + dir.x * sMax, z = o.z + dir.z * sMax; if (Math.abs(x) > 18500 || Math.abs(z) > 18500) break; sMax += 250; }
      const along = new THREE.Vector3().subVectors(ac.pos, o).dot(dir);
      const s = Math.max(1500, Math.min(sMax - 12000, along + dist));
      const pos = o.clone().addScaledVector(dir, s).addScaledVector(right, side);
      let top = -Infinity;
      for (let k = -1000; k <= 15000; k += 250) top = Math.max(top, terrain.heightAt(pos.x + dir.x * k, pos.z + dir.z * k));
      pos.y = Math.max(top + 600, Math.min(ac.pos.y + 60, top + 2500));
      d.track = { origin: pos, dir: dir.clone(), speed: M.speed, off: new THREE.Vector3(), t0: simT, w0: simT, weave };
      d.pos.copy(pos); d.vel.copy(dir).multiplyScalar(M.speed); d.obj.position.copy(pos);
      this.clearAhead(8000);
    },
    // the main formation (not the lesson stragglers) at least `min` metres ahead of the player along its track
    clearAhead(min) {
      const lead = bombers[2]; if (!lead?.track || lead.track.loop) return;
      const ahead = new THREE.Vector3().subVectors(lead.pos, ac.pos).dot(lead.track.dir);
      if (ahead < min) for (const b of bombers.slice(2)) this.shiftOne(b, min - ahead);
    },
    shiftOne(b, d) { if (b.track) { b.track.t0 -= d / b.track.speed; if (b.track.turn) b.track.turn.t0 -= d / b.track.speed; } },
    // the first run's tutorial is over: whoever is left of the formation turns for our base and bombs it, as in the
    // mission (it can be lost): a new straight track from about where they are, at the base, each flying back into its
    // slot on it (the rejoin of a broken-off bomber: flown, never snapped)
    toBase() {
      const live = bombers.filter(d => d.alive && !d.falling && d.track);
      if (!this.base?.centre || !live.length) return this.toLoop();
      this.runIn(live); this.raid = true;
    },
    // these bombers: a new straight track at the base from about where they are, each flown back into its slot on it
    runIn(live) {
      const C = this.base.centre;
      const simT = weapons.S.simT || 0, P = new THREE.Vector3();
      for (const d of live) P.add(d.pos); P.divideScalar(live.length);
      const D = new THREE.Vector3(C.x - P.x, 0, C.z - P.z).normalize();
      const origin = new THREE.Vector3(P.x, M.formationAlt, P.z).addScaledVector(D, 1500);
      for (const d of live) {
        const T = d.track, F = T.free, H = Math.hypot(d.vel.x, d.vel.z) || 1, V = F?.V ?? M.speed;   // (its speed from its own flight, never the velocity: x5 enemies inflate that)
        d.track = { origin, dir: D.clone(), speed: M.speed, off: T.off.clone(), t0: simT, w0: simT };
        d.track.free = { dir: F ? F.dir.clone() : new THREE.Vector3(d.vel.x / H, 0, d.vel.z / H), rate: F ? F.rate : 0, rateT: 0, ang: 0, turned: 0, sink: 0, sinkT: 0, V, rejoin: true };
        d.bombed = false; d.stick = 0;
      }
    },
    // whoever is left flies the rounded square
    toLoop() { weapons.toLoop(bombers.filter(d => d.alive && !d.falling), weapons.S.simT || 0, (x, z) => edgeDistance(this.area, x, z) > 1200); },
    breakAway() { const B = bombers[1]; if (B.track && !B.track.turn) B.track.turn = { ...STRAGGLER_TURN, t0: weapons.S.simT || 0 }; },
    // seconds until the formation's foremost bomber leaves the area at its speed (Infinity in the tutorial run)
    timeLeft() {
      if (this.tutorial || !this.area) return Infinity;
      let t = Infinity;
      for (const d of bombers) {
        if (!d.alive || d.falling || !d.track) continue;
        const v = Math.hypot(d.vel.x, d.vel.z); if (v < 1) continue;
        t = Math.min(t, distanceToEdge(this.area, d.pos.x, d.pos.z, d.vel.x / v, d.vel.z / v) / v);
      }
      return t;
    },
    stats() {
      const S = weapons.S;
      return { kills: S.kills.length, total: weapons.drones.length, time: state.t, accuracy: S.shots ? S.hits / S.shots : 0 };
    },
  };
}
