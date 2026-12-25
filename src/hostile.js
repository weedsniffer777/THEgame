// What the enemy shoots at us, and our flares:
//  - enemy gunfire (the fighters' cannon, the anti-aircraft guns): rounds with green tracers (their own instanced
//    ribbons, drawn like ours), hitting our jet's parts by where they strike (damage.js hit);
//  - enemy heat seekers (an R-60-style missile): flown here, in weapons.S.missiles with owner 'enemy' so the HUD
//    labels them and weapons.js draws their bodies, flames and trails; a blast near our jet breaks what's nearest;
//  - our flares: dispensed in pairs from the jet's own dispensers (jet.flareSpots: model-space spots and the way each
//    throws them), a white-hot burning point falling and slowing in the air, trailing white smoke; an enemy heat
//    seeker that sees one burning ahead of it (inside its seeker's view) may go for it instead (each flare judged once
//    per missile, likelier while it's fresh).
import * as THREE from 'three';
const _tp = new THREE.Vector3();
import { Tracers } from './weapons.js';
import { PART_HP, BODY_HP, FATAL } from './damage.js';
import { makeMissile } from './missiles.js';
import { bakeRigid } from './bake.js';
import { loadGltfJson } from './gltf.js';

const G = 9.81;
export const HOSTILE = {
  round: { speed: 720, life: 2.6, hitR: 5.5, tracerLen: 26, tracerPx: 3.0 },
  // (easy to beat: a hard turn outruns its fins, flying across its line (the beam) loses it, flares fool it; it only
  // surely hits a jet flying straight; and it hurts, it doesn't kill outright: about two to bring a jet down)
  missile: { reach: 9000, thrust: 80, motor: 10, drag: 4.5e-5, maxG: 16, lead: 0.6, life: 20, ignite: 0.15, seeker: 30 * Math.PI / 180, fuse: 8, warhead: 92, blast: 18, miss: 3000 },
  // a surface-to-air missile (base.js SAM): a big, slower-turning missile with a long motor, fired from the ground out
  // to ~20 km; flares decoy it as they do a heat seeker; one never kills a whole jet (playerBlast)
  // (a long-range missile, the light and heavy fighters' (tune mslKind 'long'): fired from ~13 km out, a longer, harder motor,
  // giving up after 22 km of flight; as easy to notch and decoy as the heat seeker)
  long: { reach: 22000, thrust: 55, motor: 18, drag: 4e-5, maxG: 14, lead: 0.6, life: 45, ignite: 0.3, seeker: 30 * Math.PI / 180, fuse: 9, warhead: 92, blast: 18, miss: 3000 },
  // (every launcher's: 10 G, most of the lead, able to lose us after 1.8 s, and slow to read a change of course (vLag): a
  // target flying straight is hit, one that keeps turning is led wrong)
  sam: { reach: 26000, thrust: 75, motor: 16, drag: 3.2e-5, maxG: 10, lead: 0.8, vLag: 1.5, life: 45, ignite: 0.05, seeker: 30 * Math.PI / 180, fuse: 14, warhead: 105, blast: 26, leadV: 800, gate: 1.8, boost: 1.4, boostEl: 0.62, miss: 3000 },
  flare: { reload: 20, wait: 1, eject: 24, life: 4.2, every: 0.35, decoy: 0.85, decoyOld: 0.5, view: 32 * Math.PI / 180 },   // (at any range: a flare in its seeker's view is judged once)
  // the enemy's flares (attackers, bombers, escorts): a missile of ours seen coming (within `notice` m) is weighed once by
  // the plane it's after and by each escort guarding that plane: with a chance of its own (25-50 %, fixed per plane) it
  // pops 2-5 pairs, `every` s apart; each pair each of our heat seekers near and seeing it judges once on its own, taking
  // it at `take` (the same small chance again for every pair: more flares never add up past that per pair); a missile
  // that takes one flies on to it and bursts there, its blast hurting whatever is near
  foeFlare: { notice: 2000, other: 0.35, chance: [1, 1], cap: 16, cool: 8, minFrom: 500, pairs: [5, 10], every: 0.4, take: 0.045, reach: 1800, view: 35 * Math.PI / 180, eject: 18 },
};

// the flare lesson's missile (main.js flareLesson): turns with anything, never loses us, and is a kill: only flares beat it
HOSTILE.lesson = { ...HOSTILE.long, maxG: 70, lead: 1, life: 90, reach: 1e9, motor: 60, sure: true };

export function createHostile({ scene, weapons, ac, jet, terrain, cfg, flares: flares0 }) {
  const S = weapons.S, H = HOSTILE;
  const tracers = new Tracers(500, { core: [0.82, 1.0, 0.72], halo: [0.12, 0.62, 0.16] });   // (theirs green)
  tracers.mesh.frustumCulled = false;
  scene.add(tracers.mesh);
  const rounds = [];
  let proto = makeMissile('r60'); bakeRigid(proto, { palette: true });
  // (the old low-poly heat seeker from the missile pack: far fewer triangles for every enemy missile in the air)
  loadGltfJson('models/weapons/missiles.gltf.json').then(gltf => {
    let src = null; gltf.scene.traverse(o => { if (!src && /Sidewinder/i.test(o.name)) src = o; }); if (!src) return;
    src.updateMatrixWorld(true); const c = new THREE.Box3().setFromObject(src).getCenter(new THREE.Vector3());
    const m = new THREE.Group(), holder = new THREE.Group(); holder.add(src.clone(true)); holder.children[0].position.sub(c); holder.rotation.y = Math.PI / 2; m.add(holder);
    proto = m;
  }).catch(() => {});
  // our jet as a missile's target
  const PLAYER = { player: true, get pos() { return ac.pos; }, get vel() { return ac.vel; }, get alive() { return !!jet.damage && !jet.damage.burning; }, def: { hitRadius: 10 }, stealth: 1 };   // (stealth: how far, as a share, enemies see us and their guns engage: main.js sets it from the jet's config)
  const flares = [];
  S.flaresLeft = flares0 ?? cfg.flares ?? 30; S.flaresMax = S.flaresLeft; S.flareFill = 0;   // (fill: the reload's progress, 0..1)
  let flareT = 0, flareIdle = 0;
  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _q = new THREE.Quaternion();

  // a hit on our jet: what it struck takes the damage (the same model as the enemies')
  // (a round's line through the jet: where it strikes is picked among the airframe's parts by how near the line passes
  // each one's middle, so hits land on the wings, tail and nose as they would, not always at the middle of the
  // fuselage (the point nearest the jet's centre); a round's damage is a little more than it was against every jet,
  // and a tough airframe's toughness counts for less against rounds: Su-25 ~1.4x the F-5's hits, not 2.2x)
  const _pc = new THREE.Vector3(), _pq = new THREE.Vector3();
  // where a round that reached us strikes: its own line traced against the airframe's meshes, and the part that mesh
  // belongs to takes it (the rest of the airframe: 'body'). A line that passes beside the jet (a round counted as reaching
  // us within hitR) is moved in toward the jet's middle a step at a time, and takes whatever it meets first: beside a
  // wing, the wing; above the spine, the fin or the spine.
  const _ray = new THREE.Raycaster(), _o = new THREE.Vector3(), _off = new THREE.Vector3();
  function strikePoint(a0, b0) {
    const D = jet.damage, m = D.model, dir = _pq.subVectors(b0, a0).normalize();
    if (!D._partOf) { D._partOf = new Map(); for (const [n, p] of Object.entries(D.parts)) D._partOf.set(p.obj, n); }
    const meshes = [];
    (function walk(o) {
      if (!o.visible || o.userData.pilot) return;
      if (o.isMesh && o.geometry?.attributes.position && !(o.material?.blending === THREE.AdditiveBlending) && o.material?.depthWrite !== false) meshes.push(o);
      for (const c of o.children) walk(c);
    })(m);
    const a = _o.copy(a0).addScaledVector(dir, -40);
    _off.subVectors(ac.pos, closest(a0, b0, ac.pos));
    for (const f of [0, 0.3, 0.55, 0.75, 0.9, 1]) {
      _ray.set(_a.copy(a).addScaledVector(_off, f), dir); _ray.far = 120;
      const hit = _ray.intersectObjects(meshes, false)[0];
      if (!hit) continue;
      let o = hit.object, part = 'body';
      while (o && o !== m) { const n = D._partOf.get(o); if (n) { part = n; break; } o = o.parent; }
      return { at: hit.point.clone(), part };
    }
    return { at: ac.pos.clone(), part: 'body' };
  }
  function playerHit(at, dmg, a = null, b = null, by = null) {
    if (!PLAYER.alive) return;
    S.hurt = { by, t: S.simT || 0 };   // (the last thing to hurt us: the results' Shot down by)
    let part = null;
    if (a && b) ({ at, part } = strikePoint(a, b));
    // (every enemy round on us; the anti-aircraft guns' and the tiltrotor's a little softer than a fighter's)
    dmg *= (/AA gun|Tiltrotor/.test(by || '') ? 2.3 : 3.2) * Math.pow(jet.model.userData.toughness || 1, 0.4);
    // (the part the round was picked to strike takes it: the point alone, sorted by the regions, nearly always read as fuselage)
    if (part) jet.damage.hitPart(part, ac.vel, dmg); else jet.damage.hit(at, ac.vel, dmg);
    weapons.hitFx(at, ac.vel);
    S.onPlayerHit?.();
  }
  // a blast near our jet (an enemy missile): the nearest parts and the airframe take it, falling off with distance.
  // Softened by how whole we are (h, 0..1: the airframe and the parts): whole, it does 70 % and spares whatever would
  // bring us down (the wing roots, the tail, both stabilisers, the airframe: left at a quarter, the airframe at 30 %), so
  // one missile never kills a whole jet; the more damaged, the less of both: no sparing once h is below 0.7 (a second
  // hit usually is), full damage at h 0
  // how far p is from our airframe's middle line, nose to tail (a jet is ~15-20 m long: something through its nose or tail is a hit)
  const _nf = new THREE.Vector3(), _nd = new THREE.Vector3(), _jp = new THREE.Vector3(), _jq = new THREE.Quaternion(), _iq = new THREE.Quaternion();
  function hullDist(p) {
    const L = 0.42 * (jet.length || 15); _nf.set(0, 0, 1).applyQuaternion(ac.quat); _nd.subVectors(p, ac.pos);
    return _nd.addScaledVector(_nf, -THREE.MathUtils.clamp(_nd.dot(_nf), -L, L)).length();
  }
  // how near a missile comes to our airframe over this step (nose to tail, not only where it is now, so it never steps past
  // us); within its fuse it's moved to where it's nearest, to burst there; still closing at the step's end: not yet (1e9).
  // A missile that has just lost sight of us right beside us still has its fuse: in a hard turn or a pull they lose us in
  // the very step before they hit, and used to fly through us and do nothing (9 of 22)
  function passing(m, tg, M, dt) {
    _b.subVectors(m.v, tg.vel).multiplyScalar(dt); _c.subVectors(tg.pos, m.p);
    const k = THREE.MathUtils.clamp(_c.dot(_b) / (_b.lengthSq() || 1), 0, 1);
    const near = hullDist(_c.copy(m.p).addScaledVector(_b, k));
    if (near < M.fuse) { if (k >= 1 && !M.sure) return 1e9; m.p.addScaledVector(_b, k); }
    return near;
  }
  function playerBlast(p, D, R, by = null) {
    if (!PLAYER.alive) return;
    const dmgr = jet.damage, P = dmgr.parts, d0 = hullDist(p), tough = jet.model.userData.toughness || 1;
    if (d0 > R + 8) return;
    S.hurt = { by, t: S.simT || 0 };
    const max = (n) => (PART_HP[n] || 5) * tough, bodyMax = BODY_HP * tough, names = Object.keys(P);
    const h = 0.5 * THREE.MathUtils.clamp(dmgr.bodyHp / bodyMax, 0, 1) + 0.5 * (names.length ? names.reduce((a, n) => a + (P[n].broken ? 0 : THREE.MathUtils.clamp(P[n].hp / max(n), 0, 1)), 0) / names.length : 1);
    const k = 1 - 0.3 * h, spare = THREE.MathUtils.clamp((h - 0.7) / 0.25, 0, 1);
    const vital = (n) => FATAL.includes(n) || dmgr.fatal(n) || n === 'stabL' || n === 'stabR';
    // (the parts from where the jet IS: its model stands where it was last drawn, up to a frame behind, ~10 m at speed, and
    // the blast used to go off beside it: the faster we flew the less a missile did)
    jet.object.updateMatrixWorld(); jet.object.getWorldPosition(_jp); jet.object.getWorldQuaternion(_jq);
    const q = _a.subVectors(p, ac.pos).applyQuaternion(_iq.copy(ac.quat).invert()).applyQuaternion(_jq).add(_jp).clone();
    const near = names.filter(n => !P[n].broken).map(n => [n, P[n].obj.getWorldPosition(_a).distanceTo(q)]).sort((x, y) => x[1] - y[1]);
    // (what it bursts beside takes the brunt, the next piece half, the rest only splinters: not the whole tail end at once)
    for (const [i, [n, d]] of near.entries()) {
      const hit = k * D * Math.max(0, 1 - d / R) / 10 * (i === 0 ? 1 : i === 1 ? 0.5 : 0.2);
      let hp = P[n].hp - hit;
      if (vital(n) && spare > 0) hp = Math.min(P[n].hp, Math.max(hp, 0.25 * spare * max(n)));
      if ((P[n].hp = hp) <= 0) dmgr.breakPart(n, ac.vel, 6);
    }
    const bhit = k * D * Math.max(0, 1 - Math.max(0, d0 - 3) / R) / 4.6;
    dmgr.bodyHp = spare > 0 ? Math.min(dmgr.bodyHp, Math.max(dmgr.bodyHp - bhit, 0.3 * spare * bodyMax)) : dmgr.bodyHp - bhit;
    for (let i = 0; i < 6; i++) weapons.hitFx(_a.copy(ac.pos).add(_b.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(6)), ac.vel);
    S.onPlayerHit?.();
  }

  // a round fired from p along dir (unit), carried by the shooter's velocity; dmg in our rounds' units
  // (friend: our own side's (the friendly anti-aircraft guns): it hits enemy aircraft, never us)
  function fire(p, dir, carry, dmg = 1.0, speed = H.round.speed, friend = false, by = null) {   // (by: the shooter's plain word, for the results' Shot down by)
    rounds.push({ p: p.clone(), prev: p.clone(), start: p.clone(), v: dir.clone().multiplyScalar(speed).add(carry), t: 0, dmg, dark: Math.random() < 0.35, friend, by });
  }
  // an enemy heat seeker off `from` (a drone: launched from under its nose, along its heading) at our jet
  function launch(from, kind, target = PLAYER) {   // (target: or one of our bombers, Mission 11)
    const cfg = kind === 'long' ? H.long : H.missile;
    const obj = proto.clone(true); scene.add(obj);
    const fwd = _a.set(0, 0, 1).applyQuaternion(from.obj.quaternion).normalize();
    const p = from.pos.clone().addScaledVector(fwd, 3).add(_b.set(0, -1.2, 0));
    const m = { obj, p, prev: p.clone(), v: from.vel.clone(), dir: fwd.clone(), t: 0, target, trail: weapons.trails.start(), owner: 'enemy', kind: 'ir', cfg,
      motor: cfg.motor, life: cfg.life, seen: new Set(), o: p.clone(), flown: 0, by: from.def?.label || 'Fighter' };
    S.missiles.push(m);
    return m;
  }
  // a missile off the ground (base.js: a surface-to-air launcher), at p along dir, its own model (obj, nose +Z) and
  // numbers (cfg, H.sam by default)
  function launchFrom(p, dir, obj, cfg = H.sam, by = 'Missile launcher') {
    if (cfg !== H.sam) cfg = { ...H.sam, ...cfg };   // (a mission's own changes over the launcher's missile: base.js samTune.msl)
    scene.add(obj);
    const m = { obj, p: p.clone(), prev: p.clone(), v: dir.clone().multiplyScalar(40), dir: dir.clone(), t: 0, target: PLAYER, trail: weapons.trails.start(), owner: 'enemy', kind: 'sam', cfg,
      motor: cfg.motor, life: cfg.life, seen: new Set(), o: p.clone(), flown: 0, by };
    S.missiles.push(m);
    return m;
  }

  // flares: a pair (one from each dispenser) now, and another every `every` s while held
  function dispense() {
    const spots = jet.flareSpots || (jet.nozzles || []).filter(n => n.isVector3).map(n => ({ p: [n.x, n.y - 0.4, n.z + 1.5], d: [Math.sign(n.x || 1) * 0.3, -1, 0] }));
    const cg = jet.cg || new THREE.Vector3();
    for (const sp of spots) {
      if (S.flaresLeft <= 0) break;
      S.flaresLeft--;
      const p = _a.set(...sp.p).sub(cg).applyQuaternion(ac.quat).add(ac.pos).clone();
      const d = _b.set(...sp.d).normalize().applyQuaternion(ac.quat);
      const v = ac.vel.clone().addScaledVector(d, H.flare.eject * (0.85 + 0.3 * Math.random())).add(_c.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(4));
      flares.push({ pos: p, vel: v, t: 0, life: H.flare.life * (0.85 + 0.3 * Math.random()), sd: 0, last: p.clone(), get alive() { return this.t < this.life; } });
    }
  }

  // ---- the enemy's flares
  const FF = H.foeFlare, roleOf = (d) => d.obj?.userData?.role || ({ Bomber: 'bomber', Attacker: 'attacker', 'Escort fighter': 'escort', 'Light fighter': 'light', 'Heavy fighter': 'heavy', 'Stealth fighter': 'stealth' })[d.def?.label] || null;
  // (the first tutorial (tutorial / basic): half the flares, half the chance to pop them, half their pull; its two
  // lesson bombers (d.noFlare) none at all)
  let tutK = 1;
  const flarer = (d) => { if (d.noFlare) return false; const r = roleOf(d); return r === 'bomber' || r === 'attacker' || r === 'escort' || r === 'light' || r === 'heavy' || r === 'awacs' || r === 'stealth'; };
  const up = (d) => d.alive && !d.falling && !d.hidden && !d.gone;
  function foePair(d) {
    const right = _a.set(1, 0, 0).applyQuaternion(d.obj.quaternion);
    const pair = [];
    for (const sx of [1, -1]) {
      const p = d.pos.clone().addScaledVector(right, sx * 1.5).add(_b.set(0, -1, 0));
      const v = d.vel.clone().addScaledVector(right, sx * FF.eject * 0.6).add(_b.set((Math.random() - 0.5) * 4, -FF.eject * 0.8, (Math.random() - 0.5) * 4));
      const f = { foe: true, flare: true, def: { hitRadius: 0 }, pos: p, vel: v, t: 0, life: H.flare.life * (0.85 + 0.3 * Math.random()), sd: 0, last: p.clone(), get alive() { return this.t < this.life; } };
      flares.push(f); pair.push(f);
    }
    if (d.friend) return pair[0];   // (our own bombers': only for the missile that's after them)
    // (each of our missiles near and seeing the pair: one roll of its own, any missile: flares and chaff together)
    for (const m of S.missiles) {
      if (m.owner !== 'player' || m.t >= 1e9 || !m.target || m.target.flare || m.ground) continue;
      const f = pair[Math.random() < 0.5 ? 0 : 1];
      _c.subVectors(f.pos, m.p); const r = _c.length();
      if (r > FF.reach || _c.dot(m.dir) < Math.cos(FF.view) * r) continue;
      if (m.o && f.pos.distanceTo(m.o) < FF.minFrom) continue;   // (fired too close: its lock is too strong for flares)
      // (a pair from another plane than the one the missile's after pulls a good deal less (FF.other), unless an escort's)
      const k = d === m.target || roleOf(d) === 'escort' ? 1 : FF.other;
      if (Math.random() < FF.take * tutK * k * (d.def?.flareTake ?? 1)) m.target = f;
    }
  }
  function foeFlares(dt) {
    const drones = weapons.drones;
    for (const m of S.missiles) {
      if (m.owner !== 'player' || m.t >= 1e9 || !m.target || m.target.flare || m.ground || !up(m.target)) continue;
      const tg = m.target, deciders = [tg];
      for (const d of drones) if (d.guard === tg && up(d) && d.pos.distanceTo(tg.pos) < 2500) deciders.push(d);
      for (const d of deciders) {
        if (!flarer(d) || d.pos.distanceTo(m.p) > (d.def?.flareNotice ?? FF.notice)) continue;   // (heavy fighters: from further out)
        m.flareSeen ||= new Set(); if (m.flareSeen.has(d)) continue; m.flareSeen.add(d);
        // (a capacity of its own (FF.cap pairs, half in the tutorial), and once a burst is over a cooldown (FF.cool s)
        // before it answers another missile; a type may carry more and fire more a burst (def.flareCap / flarePairs /
        // flareCool: the radar plane), each pair no better)
        d.flaresLeft ??= Math.round((d.def?.flareCap ?? FF.cap) * tutK);
        if (d.flareQ > 0 || (d.flareCool ?? 0) > S.simT || d.flaresLeft <= 0) continue;
        d.flareP ??= (FF.chance[0] + Math.random() * (FF.chance[1] - FF.chance[0])) * tutK;
        const PR = d.def?.flarePairs || FF.pairs;
        if (Math.random() < d.flareP) { d.flareQ = Math.min(d.flaresLeft, PR[0] + Math.floor(Math.random() * (PR[1] - PR[0] + 1))); d.flareT = 0.1 + Math.random() * 0.3; }
      }
    }
    for (const d of drones) if (d.flareQ > 0) {
      if (!up(d)) { d.flareQ = 0; continue; }
      if ((d.flareT -= dt) <= 0) { foePair(d); d.flareQ--; d.flaresLeft--; d.flareT = FF.every; if (d.flareQ <= 0) d.flareCool = S.simT + (d.def?.flareCool ?? FF.cool); }
    }
  }

  function step(dt, flareHeld) {
    // flares: held, a pair every `every` s
    flareT -= dt;
    if (flareHeld && flareT <= 0 && S.flaresLeft > 0 && PLAYER.alive) { dispense(); flareT = H.flare.every; flareIdle = 0; S.flareFill = 0; }
    // (reloading: once none has gone for `wait` s, the whole load comes back over `reload` s)
    flareIdle += dt;
    if (S.flaresLeft < S.flaresMax && (S.flaresLeft === 0 || flareIdle > H.flare.wait) && PLAYER.alive) { S.flareFill += dt / H.flare.reload; if (S.flareFill >= 1) { S.flaresLeft = S.flaresMax; S.flareFill = 0; } }
    for (const f of flares) {
      f.t += dt;
      f.vel.multiplyScalar(Math.exp(-1.0 * dt)); f.vel.y -= G * 0.55 * dt;   // (slowed hard by the air: the jet's speed falls away behind it)
      f.pos.addScaledVector(f.vel, dt);
      const k = f.t / f.life, op = k < 0.85 ? 1 : (1 - k) / 0.15;
      // (its glow: one effect kept for its whole life, moved with it; the render ages effects by the frame, not the step)
      if (!f.fx) { f.fx = { kind: 'flare', p: f.pos.clone(), v: new THREE.Vector3(), t: 0, life: 1e9, s: 0.9, op }; S.fx.push(f.fx); }
      f.fx.p.copy(f.pos); f.fx.v.copy(f.vel); f.fx.op = op; f.fx.t = 0;
      f.sd += f.pos.distanceTo(f.last); f.last.copy(f.pos);
      if (f.sd > 1.1) {                                           // its smoke, laid by distance: thick white, from small puffs that swell and drift
        f.sd = 0;
        S.fx.push({ kind: 'smoke', p: f.pos.clone(), v: new THREE.Vector3((Math.random() - 0.5) * 0.8, 0.3 + Math.random() * 0.3, (Math.random() - 0.5) * 0.8), t: 0, life: 4 + Math.random() * 2, s: 0.28 + Math.random() * 0.12, seed: Math.random(), spread: 1, fade: 0.9 * op });
      }
      // burning bits shed now and then: short sparks falling away
      if (op > 0.3 && Math.random() < dt * 9) S.fx.push({ kind: 'sparkle', p: f.pos.clone(), v: f.vel.clone().multiplyScalar(0.6).add(_c.set(Math.random() - 0.5, -0.6 - Math.random() * 0.4, Math.random() - 0.5).multiplyScalar(14)), t: 0, life: 0.15 + Math.random() * 0.2, s: 0.05 });
    }
    foeFlares(dt);
    for (let i = flares.length - 1; i >= 0; i--) if (flares[i].t >= flares[i].life || flares[i].pos.y < terrain.heightAt(flares[i].pos.x, flares[i].pos.z)) { if (flares[i].fx) flares[i].fx.life = 0; flares.splice(i, 1); }

    // enemy rounds
    for (const r of rounds) {
      r.prev.copy(r.p); r.v.y -= G * dt; r.p.addScaledVector(r.v, dt); r.t += dt;
      if (r.friend) {
        let hitD = null; for (const d of weapons.drones) if (d.alive && !d.hidden && segDist(r.prev, r.p, d.pos) < (d.def.hitRadius || 7) * 0.8) { hitD = d; break; }
        if (hitD) { r.t = 1e9; weapons.hitDrone(hitD, closest(r.prev, r.p, hitD.pos), r.dmg); continue; }
      } else if (PLAYER.alive && segDist(r.prev, r.p, ac.pos) < H.round.hitR) { r.t = 1e9; playerHit(closest(r.prev, r.p, ac.pos), r.dmg, r.prev, r.p, r.by); continue; }
      else {
        let f = null; for (const d of weapons.friends) if (d.alive && !d.falling && segDist(r.prev, r.p, d.pos) < d.def.hitRadius * 0.55) { f = d; break; }
        if (f) { r.t = 1e9; weapons.hurtFriend(f, closest(r.prev, r.p, f.pos), r.dmg * (f.roundK || 1)); continue; }
      }
      if (r.p.y < terrain.heightAt(r.p.x, r.p.z)) {
        r.t = 1e9;
        if (Math.random() < 0.3) S.fx.push({ kind: 'smoke', dust: 1, p: r.p.clone().setY(terrain.heightAt(r.p.x, r.p.z) + 0.5), v: new THREE.Vector3(0, 3, 0), t: 0, life: 1.4, s: 0.5, seed: Math.random(), spread: 1, fade: 0.5 });
      }
    }
    for (let i = rounds.length - 1; i >= 0; i--) if (rounds[i].t >= H.round.life) rounds.splice(i, 1);

    // enemy heat seekers
    for (const m of S.missiles) {
      if (m.owner !== 'enemy' || m.t >= 1e9) continue;
      const M = m.cfg || H.missile;
      m.t += dt; m.prev.copy(m.p);
      const speed = m.v.length();
      if (m.t > M.ignite && m.t < M.ignite + M.motor) m.v.addScaledVector(m.dir, M.thrust * dt);
      if (m.t > M.ignite) { m.v.y -= G * dt * 0.3; m.v.multiplyScalar(1 - M.drag * speed * dt); }
      // a flare burning ahead of it, inside its seeker's view: it may take it instead (each judged once)
      // (after one of our bombers: it throws out flares as the missile nears, which take it now and then; ours do as well)
      if (m.target?.friend && !m.bf && m.p.distanceToSquared(m.target.pos) < 2200 * 2200) { m.bf = true; const d = m.target; let f = null; for (let k = 0; k < 3; k++) f = foePair(d); if (Math.random() < 0.35) m.target = f; }
      if ((m.target === PLAYER || m.target?.friend) && !M.sure) for (const f of flares) {   // (sure: the flare lesson's: main.js hands it its flare)
        if (f.foe || m.seen.has(f) || !f.alive) continue;
        _a.subVectors(f.pos, m.p); const r = _a.length();
        if (_a.dot(m.dir) < Math.cos(H.flare.view) * r) continue;
        m.seen.add(f);
        if (Math.random() < (f.t < 1.2 ? H.flare.decoy : H.flare.decoyOld)) { m.target = f; break; }
      }
      const tg = m.target;
      // (a launcher's missile first climbs off its rail, up and away from the ground, before it turns onto us)
      if (M.boost && m.t < M.boost) {
        _a.copy(m.dir); const h = Math.hypot(_a.x, _a.z) || 1, el = Math.asin(THREE.MathUtils.clamp(_a.y, -1, 1));
        if (el < M.boostEl) { _a.set(_a.x / h * Math.cos(M.boostEl), Math.sin(M.boostEl), _a.z / h * Math.cos(M.boostEl)); m.dir.lerp(_a, Math.min(1, dt * 4)).normalize(); }
      } else if (tg && tg.alive && m.t > 0.3) {
        const r = m.p.distanceTo(tg.pos);
        // (vLag: the target's velocity as the seeker reads it, catching up over vLag seconds: a target flying straight is
        // read exactly and led well, one that keeps changing its turn is led to where it was going)
        let tv = tg.vel;
        if (M.vLag) { m.tv ??= tg.vel.clone(); m.tv.lerp(tg.vel, 1 - Math.exp(-dt / M.vLag)); tv = m.tv; }
        _a.copy(tg.pos).addScaledVector(tv, (M.lead ?? 1) * r / Math.max(speed, M.leadV ?? 300)).sub(m.p).normalize();   // (a part-lead chase: a target crossing its line is harder to hit than one flying straight at or away from it)
        // (sure: over any ridge between it and us: aimed no lower than clears the ground on the way by 40 m)
        if (M.sure) {
          const h = Math.hypot(_a.x, _a.z) || 1e-6, far = Math.min(r * h, 6000); let up = _a.y / h;
          for (let k = 1; k <= 24; k++) { const q = far * k / 25; up = Math.max(up, (terrain.heightAt(m.p.x + _a.x / h * q, m.p.z + _a.z / h * q) + 40 - m.p.y) / q); }
          if (up > _a.y / h) _a.set(_a.x / h, Math.min(up, 6), _a.z / h).normalize();
        }
        const off = Math.acos(THREE.MathUtils.clamp(m.dir.dot(_a), -1, 1));
        // it keeps its lock unless it truly loses us: we've got past it (well off its nose close in, or behind it), or a
        // ridge has stood between us for a moment (each missile on its own: one being beaten tells the others nothing)
        let lost = !M.sure && m.t > (M.gate ?? 0) && ((off > 1.0 && r < 2500) || off > 1.75);
        if (!lost && !M.sure && tg.player && (m.losT = (m.losT ?? 0) - dt) <= 0) {
          m.losT = 0.25; let blocked = false;
          for (let k = 1; k < 16; k++) { const f = k / 16; _b.lerpVectors(m.p, tg.pos, f); if (_b.y < terrain.heightAt(_b.x, _b.z) + 2) { blocked = true; break; } }
          m.hidden = blocked ? (m.hidden || 0) + 0.25 : 0;
          if (m.hidden >= 0.75) lost = true;
        }
        if (lost) { m.target = null; m.missAt ??= m.flown || 0; if (tg.player) m.by_ = true; }   // (by_: it no longer steers, but its fuse still works: below)
        else { const turn = M.maxG * G / Math.max(speed, 1) * dt; if (off > 1e-4) m.dir.lerp(_a, Math.min(1, turn / off)).normalize(); }
        let near = r;
        if (tg.player) near = passing(m, tg, M, dt);
        if ((m.target || tg.player) && m.t > 0.6 && near < (tg.player ? M.fuse : tg.friend ? M.fuse + 9 : 5)) {
          m.t = 1e9; weapons.explode(m.p, tg.vel, tg.player ? 0.8 : 0.5);
          // (sure: the flare lesson's missile: it never loses us, and brings the jet down)
          if (tg.player && M.sure) { S.hurt = { by: m.by, t: S.simT || 0 }; S.onSure?.(); return; }
          if (tg.friend) weapons.hurtFriend(tg, m.p, tg.missileHit ?? 55);
          if (tg.player) playerBlast(m.p, M.warhead, M.blast, m.by);
        }
      } else {
        if (!tg || !tg.alive) m.missAt ??= m.flown || 0;
        if (m.by_ && !tg && PLAYER.alive && m.t > 0.6 && passing(m, PLAYER, M, dt) < M.fuse) {
          m.t = 1e9; weapons.explode(m.p, PLAYER.vel, 0.8); playerBlast(m.p, M.warhead, M.blast, m.by); continue;
        }
        if (m.v.dot(m.dir) > 30) m.dir.lerp(_b.copy(m.v).normalize(), Math.min(1, dt * 2)).normalize();
      }
      // its path follows where it points by its fins' lift (as ours: weapons.js)
      const along = m.v.dot(m.dir); _c.copy(m.v).addScaledVector(m.dir, -along);
      const pl = _c.length();
      if (along > 0 && pl > 1e-6) m.v.addScaledVector(_c, -Math.min(pl, 1.5 * M.maxG * G * dt * Math.min(1, along / 120)) / pl);
      if (m.t < 1e9) { m.p.addScaledVector(m.v, dt); m.flown = (m.flown || 0) + speed * dt; }
      if (m.t > M.ignite + M.motor && speed < 250) m.t = Math.max(m.t, M.life);
      // (out of reach: past M.reach of flight it gives up, so a long shot can be outrun)
      if (m.t < 1e9 && m.flown > M.reach) m.t = Math.max(m.t, M.life);
      // (a miss: it bursts in the air once it has flown on M.miss m past losing us)
      if (m.t < 1e9 && m.missAt != null && m.flown - m.missAt > (M.miss ?? 3000)) { weapons.explode(m.p, m.v, 0.6); m.t = 1e9; }
      // (the ground: never just off the rail, where it's lifted clear instead; the flare lesson's skims over any ridge in its way)
      if (M.sure && m.t < 1e9) { const gy = terrain.heightAt(m.p.x, m.p.z) + 12; if (m.p.y < gy) { m.v.y = Math.max(m.v.y, (gy - m.p.y) / Math.max(dt, 1e-3)); m.v.setLength(Math.max(speed, 200)); m.p.y = gy; } }   // (sliding up the slope, its speed kept)
      if (m.t < 1e9) { const gy = terrain.heightAt(m.p.x, m.p.z); if (m.p.y < gy) { if (m.t < 1.2) { m.p.y = gy + 1; if (m.v.y < 0) m.v.y = 0; } else { weapons.explode(m.p, _b.set(0, 0, 0), 0.6); m.t = 1e9; } } }
      if (m.t > M.ignite && m.t < M.ignite + M.motor) {
        const last = m.trail.pts[m.trail.pts.length - 1], tp = S.exhaustOf ? S.exhaustOf(m, _tp) : m.p;   // (laid from its exhaust)
        if (!last || last.p.distanceTo(tp) > 6) weapons.trails.add(m.trail, tp, S.simT);
      }
    }
  }

  function render(renderer, camera, alpha) {
    tracers.begin(renderer);
    const px = renderer.getPixelRatio(), cam = camera.position;
    for (const r of rounds) {
      if (r.dark || r.t >= 1e9) continue;
      const head = _a.copy(r.prev).lerp(r.p, alpha);
      const back = Math.min(H.round.tracerLen, head.distanceTo(r.start));
      const tail = _b.copy(r.v).normalize().multiplyScalar(-back).add(head);
      const dist = head.distanceTo(cam);
      const fade = r.t > H.round.life - 0.4 ? (H.round.life - r.t) / 0.4 : 1;
      tracers.push(head, tail, fade * (0.45 + 0.55 / (1 + dist / 900)), THREE.MathUtils.clamp(H.round.tracerPx * 120 / Math.max(dist, 1), cfg.tracerMinPx || 1.2, H.round.tracerPx) * px);
    }
    tracers.end();
  }

  // a fresh start (respawn, restart): nothing of theirs in the air, flares full
  function reset() {
    rounds.length = 0; for (const f of flares) if (f.fx) f.fx.life = 0; flares.length = 0; for (const d of weapons.drones) d.flareQ = 0; S.flaresLeft = S.flaresMax; S.flareFill = 0; flareT = 0; flareIdle = 0;
    for (const m of S.missiles) if (m.owner === 'enemy') m.t = 1e9;
  }

  return { PLAYER, fire, launch, launchFrom, step, render, reset, flares, rounds, playerHit, playerBlast, set tutK(k) { tutK = k; } };
}

function segDist(a, b, p) {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z, apx = p.x - a.x, apy = p.y - a.y, apz = p.z - a.z;
  const t = Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / Math.max(abx * abx + aby * aby + abz * abz, 1e-9)));
  return Math.hypot(apx - abx * t, apy - aby * t, apz - abz * t);
}
function closest(a, b, p) {
  const ab = new THREE.Vector3().subVectors(b, a);
  const t = THREE.MathUtils.clamp(new THREE.Vector3().subVectors(p, a).dot(ab) / Math.max(ab.lengthSq(), 1e-9), 0, 1);
  return a.clone().addScaledVector(ab, t);
}
