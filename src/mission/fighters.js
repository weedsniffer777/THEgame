// Enemy fighters (the early swept-wing jet): each flown step by step as a point with a heading, a climb and a speed,
// turning at most at its G (ENEMY_FIGHTER.g), banked for the turn it's making. What it does:
//  - patrol: circling its post (a point and height) until our jet comes within `spot` m, or it's sent in;
//  - attack: lead pursuit on our jet; its cannon in short bursts when we're within ~900 m and inside a few degrees of
//    its nose; a heat seeker (two each) when it's behind us within 1-3 km with us near its nose, now and then;
//  - defend: our jet on its tail close in and pointing at it: a hard break turn one way, then the other, for a few s;
//  - extend: overshot (closer than ~250 m), or just fired a missile: straight out for a few s, then back in;
// always: clear of the ground (looking 4 s ahead it pulls up), and inside the mission area (it turns back in).
// fighterAI(opts) -> { place(d), step(d, dt) } for weapons.js (drone.ai); d.post = { x, y, z } its patrol point.
import * as THREE from 'three';
import { edgeDistance } from './area.js';
import { FEATURES } from '../config.js';
import { turnToward } from './steer.js';

export const ENEMY_FIGHTER = { g: 7, rollRate: 3.2, react: [0.45, 0.9], loopChance: 0.05, evadeRange: 2600, g0: 8, vMax: 270, mach: [0.86, 0.92], speed: [190, 250], accel: 12, spot: 9000, gunRange: 900, gunCone: 0.06, rate: 11, mv: 700, dmg: 0.8,
  burst: [0.5, 1.1], burstGap: [0.6, 1.4], missiles: 2, mslRange: [1500, 5500], mslCone: 0.2, mslGap: 12, floor: 220, look: 4, lay: 0.8, scatter: 0.016,
  leash: 4630, guardSpot: 6000, cool: 8 };   // (escorts: back to their charge past 2.5 nm from it; they turn on us within guardSpot of it, not again for `cool` s after breaking off)

const UP = new THREE.Vector3(0, 1, 0);
export function fighterAI({ ac, terrain, hostile, area = null, S = null, tune = null }) {
  const F = { ...ENEMY_FIGHTER, ...tune };   // (a mission may make them easier: slower decisions, a weaker gun)
  const mid = area ? [area.reduce((n, p) => n + p[0], 0) / area.length, area.reduce((n, p) => n + p[1], 0) / area.length] : null;   // (the area's middle)
  const _to = new THREE.Vector3(), _of = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _z = new THREE.Vector3(0, 0, 1);
  let lastShot = -1e9;   // (F.share: the group's missiles come one after another, never all at once)
  let inClose = null;   // (F.dogfight: the one of the group fighting us close in)
  return {
    place(d) {
      const P = d.post || { x: d.pos.x, y: d.pos.y, z: d.pos.z };
      const a = P.a ?? Math.random() * Math.PI * 2, R = P.r || 1500;
      d.pos.set(P.x + Math.cos(a) * R, P.y, P.z + Math.sin(a) * R);
      d.fs = { mode: d.guard ? 'escort' : d.sent ? 'attack' : 'patrol', cool: 0, t: 0, think: 1, loopR: new THREE.Vector3(), seen: null, fwd: new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)), speed: 220, bank: 0, burst: 0, gap: 1, msl: F.missiles, mslT: 4 + Math.random() * 6, breakDir: 1, acc: 0 };
      d.vel.copy(d.fs.fwd).multiplyScalar(220);
      d.obj.position.copy(d.pos);
    },
    step(d, dt) {
      // (a loop: only with room under it, not high up where the thin air won't carry it round, and not straight after one)
      const canLoop = (d, s) => d.pos.y - terrain.heightAt(d.pos.x, d.pos.z) > 900 && d.pos.y < 6000 && !(s.loopCool > 0);
      const s = d.fs; if (!s) return this.place(d);
      const onNose = () => -_a.set(0, 0, 1).applyQuaternion(ac.quat).dot(_to) > Math.cos(0.3);
      if (d.wait) return;                                                  // (held back until the mission sends it)
      s.t += dt; s.mslT -= dt; s.cool -= dt; s.nerve = (s.nerve || 0) - dt; s.loopCool = (s.loopCool || 0) - dt;
      // a take-off run (mission2.js lift): along the ground, joining the runway's line if it has one (s.rw) and rolling down
      // its length, quickening until it rotates and climbs away ('climb' from there)
      if (s.mode === 'roll') {
        s.speed = Math.min(s.speed + (s.deck ? 17 : 12) * dt, 76);   // (deck: off a carrier, harder)
        const rot = s.speed >= 72;                                          // (flying speed: the nose comes up and it leaves the ground)
        s.fwd.y = 0; if (s.fwd.lengthSq() < 1e-6) s.fwd.set(1, 0, 0); s.fwd.normalize();
        if (s.rw) {
          const e = (d.pos.x - s.rw.a[0]) * -s.rw.u[1] + (d.pos.z - s.rw.a[1]) * s.rw.u[0], k = THREE.MathUtils.clamp(-e / 150, -0.7, 0.7);
          _c.set(s.rw.u[0] - s.rw.u[1] * k, 0, s.rw.u[1] + s.rw.u[0] * k).normalize();
          s.fwd.lerp(_c, Math.min(1, 1.2 * dt)).setY(0).normalize();
        }
        s.pit = rot ? Math.min((s.pit || 0) + 0.45 * dt, 0.2) : 0;
        const cp = Math.cos(s.pit); s.fwd.set(s.fwd.x * cp, Math.sin(s.pit), s.fwd.z * cp).normalize();
        const gy = terrain.heightAt(d.pos.x + s.fwd.x * s.speed * dt, d.pos.z + s.fwd.z * s.speed * dt);
        d.pos.x += s.fwd.x * s.speed * dt; d.pos.z += s.fwd.z * s.speed * dt;
        if (rot) d.pos.y = Math.max(d.pos.y + s.fwd.y * s.speed * dt, gy + 1.15); else d.pos.y += (gy + 1.15 - d.pos.y) * Math.min(1, 6 * dt);
        d.vel.copy(s.fwd).multiplyScalar(s.speed);
        _m.lookAt(_a.set(0, 0, 0), _b.copy(s.fwd).negate(), UP); d.obj.quaternion.setFromRotationMatrix(_m); d.obj.position.copy(d.pos);
        if (rot && d.pos.y - gy > 14) { s.mode = 'climb'; s.t = 0; s.up = 0; s.fwd.y = 0.2; s.fwd.normalize(); d.vel.copy(s.fwd).multiplyScalar(s.speed); }
        return;
      }
      const P = hostile.PLAYER, live = P.alive;
      const to = _to.subVectors(ac.pos, d.pos), dist = to.length(); to.divideScalar(Math.max(dist, 1));
      // an escort: the jet it guards (another of its group once that one's down; none left: it fights on its own)
      if (d.guard && (!d.guard.alive || d.guard.falling || d.guard.gone)) { d.guard = d.pickGuard?.(d) || null; if (!d.guard && s.mode === 'escort') { s.mode = live ? 'attack' : 'patrol'; s.t = 0; } }
      // a raider (d.raid: Mission 11): after our bombers, not us, but for a while (s.usT) once we've hit it, had it break from a
      // missile of ours, or sat on its tail
      const prey = d.raid?.(d) || null;
      if (prey) {
        s.usT = (s.usT || 0) - dt;
        const hp = d.dmg.bodyHp; if (hp < (s.hpWas ?? hp) - 0.01 || s.mode === 'evade') s.usT = Math.max(s.usT, 12 + Math.random() * 8); s.hpWas = hp;
        if (s.think - dt <= 0 && dist < 1300 && live && onNose(dist) && Math.random() < 0.35) s.usT = Math.max(s.usT, 9);
        if (s.usT <= 0 && (s.mode === 'attack' || s.mode === 'patrol')) { s.mode = 'raid'; s.t = 0; s.outT = 0; }
        else if (s.usT > 0 && s.mode === 'raid') { s.mode = 'attack'; s.t = 0; }
      } else if (s.mode === 'raid') { s.mode = live ? 'attack' : 'patrol'; s.t = 0; }
      const G = d.guard, gDist = G ? G.pos.distanceTo(d.pos) : 0;
      const ourFwd = _of.set(0, 0, 1).applyQuaternion(ac.quat);
      const onOurNose = -ourFwd.dot(to) > Math.cos(0.35);                 // (we point at it)
      // what to do: decided only every so often (slow reactions: it takes a moment to see and act on what's happening)
      s.think -= dt;
      const right0 = _b.crossVectors(s.fwd, UP); if (right0.lengthSq() < 1e-6) right0.set(1, 0, 0); right0.normalize();
      if (s.think <= 0) {
        s.think = F.react[0] + Math.random() * (F.react[1] - F.react[0]);
        // a missile of ours coming at it, near enough: it breaks (beaming it, diving) once it has noticed
        const msl = S && S.missiles.find(m => m.owner === 'player' && m.target === d && m.t < 1e9 && m.p.distanceToSquared(d.pos) < F.evadeRange * F.evadeRange);
        if (msl && s.mode !== 'evade' && !(s.nerve > 0)) { s.mode = 'evade'; s.t = 0; s.seen = msl; s.breakDir = right0.dot(_a.subVectors(msl.p, d.pos)) > 0 ? -1 : 1; }
        else if (s.mode === 'evade' && (!s.seen || s.seen.t >= 1e9 || s.t > (F.evadeT || 6))) { s.mode = live ? 'attack' : 'patrol'; s.t = 0; s.seen = null; s.nerve = F.nerve || 0; }
        const stl = F.seesAll ? 1 : hostile?.PLAYER?.stealth ?? 1;   // (a stealthy jet: seen only from nearer; not by a stealth fighter, F.seesAll)
        if (s.mode === 'patrol' && live && !d.calm && (d.sent || s.aggro || d.lastHit || dist < F.spot * stl)) { s.mode = 'attack'; s.t = 0; }   // (once it has gone for us, or we've hit it, it stays after us: s.aggro)   // (calm: held back by a tutorial, circling on)
        // an escort turns on us once we come near it or its charge, and breaks off back to its charge once it has
        // strayed too far from it (F.leash), not turning on us again for a while unless we're right there
        if (G && s.mode === 'escort' && live && (s.cool <= 0 || dist < 1500) && (dist < F.spot * stl || ac.pos.distanceTo(G.pos) < F.guardSpot * stl)) { s.mode = 'attack'; s.t = 0; }
        if (G && s.mode !== 'escort' && s.mode !== 'evade' && (gDist > F.leash || !live)) { s.mode = 'escort'; s.t = 0; s.cool = F.cool; }
        if (s.mode === 'attack' && live && dist < 1600 && onOurNose && ourFwd.dot(d.fs.fwd) > 0.3 && Math.random() < (F.corner ? 0.15 : 0.5)) {
          // we're on its tail: a break turn, or now and then up into a loop (over the top and back down on us)
          s.t = 0; s.breakDir = Math.random() < 0.5 ? -1 : 1;
          if (Math.random() < 0.35 && canLoop(d, s) && s.speed > 200) { s.mode = 'loop'; s.loopR.copy(right0); s.loopCool = 15; } else s.mode = 'defend';
        }
        // a loop or an over-the-top now and then just to fly at us from above (BFM: trading speed for height)
        else if (s.mode === 'attack' && live && dist > 900 && dist < 3500 && s.speed > 230 && ac.pos.y > d.pos.y + 200 && Math.random() < F.loopChance && canLoop(d, s)) { s.mode = 'loop'; s.t = 0; s.loopR.copy(right0); s.loopCool = 15; }
        if ((s.mode === 'defend' && s.t > 3 + Math.random() * 3) || (s.mode === 'extend' && s.t > 2.5 && (dist > (F.standoff?.[0] ?? 900) || s.t > 6))) { s.mode = live ? 'attack' : 'patrol'; s.t = 0; }
        if (!live && s.mode !== 'patrol' && s.mode !== 'evade' && s.mode !== 'escort') s.mode = G ? 'escort' : 'patrol';
        if (s.mode === 'evade' && !s.seen && G && gDist > F.leash) s.mode = 'escort';
        // an escort whose charge (or itself) is fired on: a missile of ours after the charge, or our gun firing at either
        // with us near: it cuts across just ahead of its charge (from the threat's side over to the other), a few s
        if (G && s.mode !== 'evade' && s.mode !== 'cover' && live) {
          const mslG = S && S.missiles.find(m => m.owner === 'player' && m.target === G && m.t < 1e9 && m.p.distanceToSquared(G.pos) < 16e6);
          const gunned = S && S.firing && S.sel === 'gun' && (S.target === G || S.target === d) && ac.pos.distanceTo(S.target.pos) < 1800;
          if (mslG || gunned) {
            s.mode = 'cover'; s.t = 0; s.crossed = false;
            const T = mslG ? mslG.p : ac.pos, gf = _a.copy(G.vel).setY(0).normalize();
            s.coverSide = (T.x - G.pos.x) * -gf.z + (T.z - G.pos.z) * gf.x > 0 ? 1 : -1;
          }
        } else if (s.mode === 'cover' && (s.t > 6 || !G)) { s.mode = G ? 'escort' : live ? 'attack' : 'patrol'; s.t = 0; s.cool = Math.max(s.cool, 2); }
      }
      // F.dogfight (the stealth fighters): with us on its tail it breaks hard into us, braking, and keeps the turn on (now and
      // then tipping it over the top or under) until our nose is well off it or we've slid out in front; then it goes for our tail
      if (F.dogfight && live && s.mode !== 'evade') {
        // (one of them in close at a time, the other holding off at missile range; and one that has sat on our tail for a few
        // seconds overcooks it and slides off wide, so we always get our turn)
        if (inClose && (inClose === d ? dist > 2600 : !inClose.alive || inClose.falling || inClose.gone)) inClose = null;
        if (!inClose && dist < 1900) inClose = d;
        s.sat = s.fwd.dot(to) > 0.85 && ourFwd.dot(s.fwd) > 0.3 && dist < 1200 ? (s.sat || 0) + dt : Math.max(0, (s.sat || 0) - dt * 0.5);
        if (s.sat > 6 && s.mode === 'attack') { s.sat = 0; s.mode = 'wide'; s.t = 0; s.breakDir = Math.random() < 0.5 ? -1 : 1; }
        if (s.mode === 'wide' && s.t > 4.5) { s.mode = 'attack'; s.t = 0; }
        const saddled = dist < 2200 && onOurNose && ourFwd.dot(s.fwd) > 0.2;
        if (saddled && s.mode !== 'break' && s.mode !== 'wide') { s.mode = 'break'; s.t = 0; s.tip = 0; s.flipT = 3.5 + Math.random() * 2; s.breakDir = right0.dot(to) > 0 ? 1 : -1; }
        else if (s.mode === 'break') {
          if (saddled) s.free = 0; else s.free = (s.free || 0) + dt;
          if (s.free > 0.6) { s.mode = 'attack'; s.t = 0; s.free = 0; }
          else if ((s.flipT -= dt) < 0) { s.flipT = 3 + Math.random() * 2.5; s.tip = [0.75, -0.35, 0][Math.floor(Math.random() * 3)]; if (Math.random() < 0.4) s.breakDir = -s.breakDir; }   // (we're still there: another plane, or the other way)
        }
      }
      // not ramming us (head-on above all): checked every frame, from where the two paths pass closest. Closing to pass
      // within ~300 m in the next 3.5 s (so from ~700-1000 m head-on), it breaks off along the side it would pass on,
      // then extends away before coming round again
      if (live && s.mode !== 'avoid' && s.mode !== 'evade' && s.mode !== 'break' && !(F.dogfight && ourFwd.dot(s.fwd) > 0 && (s.fwd.dot(to) < 0 || dist > 160))) {   // (nor when it's us coming up behind it)
        const rx = d.pos.x - ac.pos.x, ry = d.pos.y - ac.pos.y, rz = d.pos.z - ac.pos.z, vx = d.vel.x - ac.vel.x, vy = d.vel.y - ac.vel.y, vz = d.vel.z - ac.vel.z;
        const vv = vx * vx + vy * vy + vz * vz, tc = vv > 1 ? -(rx * vx + ry * vy + rz * vz) / vv : -1;
        if (tc > 0 && tc < 3.5 && dist < 1400) {
          const mx = rx + vx * tc, my = ry + vy * tc, mz = rz + vz * tc, miss = Math.hypot(mx, my, mz);
          if (miss < 300) {
            s.mode = 'avoid'; s.t = 0;
            if (miss > 5) s.avoidDir = new THREE.Vector3(mx, my * 0.5, mz).normalize(); else s.avoidDir = right0.clone().multiplyScalar(Math.random() < 0.5 ? -1 : 1);
          }
        }
      }
      if (s.mode === 'avoid' && s.t > 1.5) {
        const away = _a.subVectors(d.pos, ac.pos), opening = away.dot(_b.subVectors(d.vel, ac.vel)) > 0;
        if (opening || s.t > 4) { s.mode = F.dogfight ? 'attack' : 'extend'; s.t = 0; }   // (a dogfighter turns straight back in)
      }
      // a loop ends once it's come round and down to level flight heading back (or it's slow at the top: it gives up)
      if (s.mode === 'loop' && ((s.t > 4 && s.fwd.y < 0.1 && s.fwd.y > -0.5 && _c.crossVectors(s.loopR, UP).dot(s.fwd) > 0.2) || s.t > 10 || (s.speed < (s.minV ?? 150) + 25 && s.fwd.y > 0))) { s.mode = live ? 'attack' : 'patrol'; s.t = 0; }
      // just off a runway: climbing out straight ahead until it's well up (or a while has passed), then after us
      if (s.mode === 'climb' && (s.t > 12 || d.pos.y - terrain.heightAt(d.pos.x, d.pos.z) > 700)) { s.mode = live ? 'attack' : 'patrol'; s.t = 0; }
      if ((s.mode === 'cover' || s.mode === 'escort') && !G) { s.mode = live ? 'attack' : 'patrol'; s.t = 0; }   // (its charge gone between decisions)
      if (s.mode === 'attack') s.aggro = true;
      // where it wants to go
      const want = _c;
      if (s.mode === 'attack') {
        const lead = dist / (F.mv + 100);
        want.copy(ac.pos).addScaledVector(ac.vel, lead).sub(d.pos).normalize();
        // F.standoff [near, far] (the stealth fighters): it fights at missile range. In to shoot, then, while the next one
        // gets ready, across our nose at that distance, edging away when we're nearer (its side, so it can turn straight back
        // in); inside `near` it doesn't run (a straight line away is a gift): it turns and fights
        s.stand = false;
        const off2 = F.dogfight && inClose && inClose !== d && dist < 3200;   // (the other one's in there: this one stays out)
        if (off2 || (F.standoff && s.msl > 0 && s.mslT > F.turnIn && dist > F.standoff[0] && dist < F.standoff[1])) {
          if (!s.side || (s.sideT = (s.sideT || 0) - dt) < 0) { s.side = right0.dot(to) > 0 ? -1 : 1; s.sideT = 6; }
          const k = THREE.MathUtils.clamp((F.standoff[0] * 1.8 - dist) / F.standoff[0], -0.25, 0.7);
          want.set(to.z * s.side, 0, -to.x * s.side).normalize().addScaledVector(to, -k).setY(THREE.MathUtils.clamp((ac.pos.y + 500 - d.pos.y) / 2500, -0.25, 0.25)).normalize();
          s.stand = true;
        }
      } else if (s.mode === 'raid') {                                       // a pass at a bomber: in with lead, past it, out and round again
        const pp = _a.subVectors(prey.pos, d.pos), pr = pp.length(); s.preyR = pr;
        if (!(s.outT > 0) && (pr < 200 || (pr < 1000 && s.fwd.dot(pp) < 0))) { s.outT = 6 + Math.random() * 4; s.outY = Math.random() < 0.5 ? 0.3 : -0.2; s.outS = Math.random() < 0.5 ? -1 : 1; }
        if (s.outT > 0) { s.outT -= dt; want.copy(s.fwd).setY(s.outY).addScaledVector(_b.set(-s.fwd.z, 0, s.fwd.x), 0.35 * s.outS).normalize(); if (pr > 3500) s.outT = 0; }
        else {
          want.copy(prey.pos).addScaledVector(prey.vel, pr < 1500 ? pr / (F.mv + s.speed * 0.5) : Math.min(20, pr / (s.speed + 60))).sub(d.pos);
          if (pr < 420) want.y += 60;                                       // (over the top of it, never into it)
          want.normalize();
        }
      } else if (s.mode === 'wide') {
        const right = _b.crossVectors(s.fwd, UP).normalize();
        want.copy(s.fwd).addScaledVector(right, 0.22 * s.breakDir).setY(0.12).normalize();
      } else if (s.mode === 'break') {
        const right = _b.crossVectors(s.fwd, UP).normalize();
        want.copy(s.fwd).setY(s.fwd.y * 0.6).addScaledVector(right, 3 * s.breakDir); want.y += 3 * (s.tip || 0) * (d.pos.y > 9000 && s.tip > 0 ? 0 : 1); want.normalize();
      } else if (s.mode === 'defend') {
        const right = _b.crossVectors(s.fwd, UP).normalize();
        if (s.t > 1.8 && s.t < 2.1) s.breakDir = -s.breakDir;               // (a reversal)
        want.copy(s.fwd).addScaledVector(right, 2.5 * s.breakDir).add(_a.set(0, -0.3, 0)).normalize();
      } else if (s.mode === 'loop') {                                       // pulling straight up its own lift line, over the top
        const up = _a.crossVectors(s.loopR, s.fwd).normalize();
        want.copy(s.fwd).addScaledVector(up, 3).normalize();
      } else if (s.mode === 'evade') {                                      // beam the missile, hard, and down
        const right = _b.crossVectors(s.fwd, UP).normalize();
        want.copy(s.fwd).addScaledVector(right, 3 * s.breakDir).add(_a.set(0, -0.5, 0)).normalize();
      } else if (s.mode === 'escort') {                                     // with its charge: a little behind, above and to one side of it
        const gf = _b.copy(G.vel).setY(0); if (gf.lengthSq() < 1) gf.set(0, 0, 1); gf.normalize();
        const slot = _a.copy(G.pos).addScaledVector(gf, -(d.slot?.[1] ?? 300)).add(_c.set(-gf.z, 0, gf.x).multiplyScalar(d.slot?.[0] ?? 250)); slot.y += d.slot?.[2] ?? 250;
        slot.addScaledVector(G.vel, 3);                                       // (where it will be in a few s)
        want.subVectors(slot, d.pos); const gap = want.length(); want.divideScalar(Math.max(gap, 1));
        if (gap < 300) want.lerp(gf, 1 - gap / 300).normalize();             // (there: fly along with it)
        s.gap2 = gap;
      } else if (s.mode === 'cover') {                                      // across its charge's nose: the threat's side first, then over
        const gf = _b.copy(G.vel).setY(0); if (gf.lengthSq() < 1) gf.set(0, 0, 1); gf.normalize();
        const side = s.crossed ? -s.coverSide : s.coverSide;
        const pt = _a.copy(G.pos).addScaledVector(G.vel, 2).addScaledVector(gf, 260).add(_c.set(-gf.z, 0, gf.x).multiplyScalar(140 * side)); pt.y = G.pos.y + 30;
        want.subVectors(pt, d.pos); const gap = want.length(); want.divideScalar(Math.max(gap, 1));
        if (!s.crossed && gap < 220) s.crossed = true;
      } else if (s.mode === 'climb') {
        want.set(s.fwd.x, 0, s.fwd.z).normalize().setY(0.32).normalize();
      } else if (s.mode === 'avoid') {                                      // breaking off our line: hard toward the side it would pass on
        want.copy(s.fwd).addScaledVector(s.avoidDir, 3).normalize();
      } else if (s.mode === 'extend') {
        want.copy(s.fwd).setY(THREE.MathUtils.clamp(s.fwd.y, -0.1, 0.1)).normalize();
      } else {                                                                  // patrol: a wide circle round its post
        // (no post of its own (one sent in, one whose charge is down): it loiters in a circle where it is, never flying straight on)
        if (!d.post) { const r0 = _b.crossVectors(s.fwd, UP).normalize(); d.post = { x: d.pos.x + r0.x * 2000, y: Math.max(d.pos.y, terrain.heightAt(d.pos.x, d.pos.z) + 1500), z: d.pos.z + r0.z * 2000, r: 2000 }; }
        const P0 = d.post;
        const off = _b.set(d.pos.x - P0.x, 0, d.pos.z - P0.z), r = off.length() || 1;
        want.set(-off.z, 0, off.x).divideScalar(r).addScaledVector(off, -(r - (P0.r || 1500)) / (r * 1200)).setY(THREE.MathUtils.clamp((P0.y - d.pos.y) / 800, -0.25, 0.25)).normalize();
      }
      // the ground: looking ahead, pull up hard enough to clear it; the area: turn back in
      const g0 = terrain.heightAt(d.pos.x, d.pos.z);
      for (let k = 1; k <= 4; k++) {
        const t = F.look * k / 4, x = d.pos.x + d.vel.x * t, z = d.pos.z + d.vel.z * t, y = d.pos.y + d.vel.y * t;
        const clear = y - terrain.heightAt(x, z);
        if (clear < F.floor) { want.y = Math.max(want.y, 0.35 + (F.floor - clear) / 300); want.normalize(); break; }
      }
      if (d.pos.y - g0 < F.floor * 0.6) { want.y = Math.max(want.y, 0.6); want.normalize(); }
      // the area: only once it has crossed the edge, turned back in toward the middle (inside, it flies as it likes)
      if (area && edgeDistance(area, d.pos.x, d.pos.z) < 0) {
        _b.set(mid[0] - d.pos.x, 0, mid[1] - d.pos.z).normalize();
        if (_b.dot(want) < 0.6) want.lerp(_b, 0.7).normalize();
      }
      // turn toward it at most at its G (less what gravity takes), banked for the turn
      const fx = d.dmg.effects();
      // (high up the thin air takes some of it: ~0.8x at the bombers' 9.5 km, ~0.65x by 13 km, as on our own jets)
      const hiK = 1 - 0.35 * THREE.MathUtils.smoothstep(d.pos.y, 6000, 13000);
      const v = s.speed, maxW = (s.mode === 'loop' || s.mode === 'evade' || s.mode === 'avoid' || s.mode === 'break' || (F.dogfight && s.mode === 'attack' && dist < 1800) ? F.g0 : F.g) * hiK * 9.81 / Math.max(v, 50) * (1 - 0.4 * (fx.wobble || 0));
      const ang = Math.acos(THREE.MathUtils.clamp(s.fwd.dot(want), -1, 1));
      const turn = Math.min(ang, maxW * dt);
      const right = _b.crossVectors(s.fwd, UP); if (right.lengthSq() < 1e-6) right.set(1, 0, 0); right.normalize();
      const lat = want.dot(right), wantBank = ang > 1e-3 ? Math.atan2(Math.min(ang / dt, maxW) * v * Math.sign(lat || 1) * Math.min(1, Math.abs(lat) * 3 + 0.05), 9.81) : 0;
      if (ang > 1e-4) turnToward(s.fwd, want, turn);
      if (s.mode !== 'loop') { s.fwd.y = THREE.MathUtils.clamp(s.fwd.y, -0.6, 0.75); s.fwd.normalize(); }
      s.bank += THREE.MathUtils.clamp((s.mode === 'loop' ? 0 : wantBank) - s.bank, -F.rollRate * dt, F.rollRate * dt);
      // its speed: faster in a dive, slower climbing, toward its fighting speed
      const target = s.mode === 'break' ? F.dogfight : F.dogfight && s.mode === 'attack' && dist < 900 && s.fwd.dot(to) > 0.8 && ourFwd.dot(s.fwd) > 0.3 ? THREE.MathUtils.clamp(ac.vel.length() + (dist - 380) / 5, 150, F.speed[1]) : s.mode === 'escort' ? THREE.MathUtils.clamp(G.vel.length() + (s.gap2 || 0) / 15, 120, F.vMax) : s.mode === 'patrol' ? F.speed[0] + 20 : s.mode === 'raid' ? (s.preyR > 2500 || s.outT > 0 ? F.vMax : prey.vel.length() + 85) : s.mode === 'attack' && s.stand ? F.speed[1] : F.corner && (s.mode === 'attack' || s.mode === 'defend') && dist < 3000 && s.fwd.dot(to) < 0.6 ? F.corner : s.mode === 'extend' && F.standoff ? F.vMax : s.mode === 'attack' && dist > 2500 ? F.vMax : s.mode === 'attack' ? Math.min(F.speed[1], Math.max(F.speed[0], ac.vel.length() + 15)) : F.speed[1];   // (running in: fast; closing in: just faster than us, so it turns tight enough to stay on us)
      s.speed += THREE.MathUtils.clamp(target - s.speed, -F.accel * dt, F.accel * dt) - 9.81 * s.fwd.y * dt * 0.5;
      s.minV = s.mode === 'escort' ? 140 : 140 + 60 * (1 - hiK) / 0.35;
      if (s.up != null) { s.up += dt; const v = 72 + 11 * s.up; if (v < s.minV) s.minV = v; else s.up = null; }   // (just off the ground: gathering speed)
      // (and never past the type's real top speed, a Mach number that rises with height: F.mach [low, high], the speed of
      // sound falling ~4 m/s a km up to 11 km: the early swept-wing fighter never supersonic, the escort only high up)
      const snd = Math.max(295, 340.3 - 0.0041 * d.pos.y), M = F.mach || [0.86, 0.92];
      const mCap = snd * THREE.MathUtils.lerp(M[0], M[1], THREE.MathUtils.smoothstep(d.pos.y, 3000, 11000));
      s.speed = THREE.MathUtils.clamp(s.speed, Math.min(s.minV, mCap - 20), Math.min(mCap, (F.vMax + (s.fwd.y < -0.2 ? 30 : 0)) * (1 + 0.25 * (1 - hiK) / 0.35)));   // (high up: never as slow, a little faster at the top)
      d.vel.copy(s.fwd).multiplyScalar(s.speed);
      d.pos.addScaledVector(d.vel, dt);
      // facing its way, banked (+ right)
      if (s.mode === 'loop') { const x = _a.copy(s.loopR).negate(), y = _b.crossVectors(s.fwd, x).normalize(); _m.makeBasis(x, y, s.fwd); }
      else _m.lookAt(_a.set(0, 0, 0), _b.copy(s.fwd).negate(), UP);
      d.obj.quaternion.setFromRotationMatrix(_m).multiply(_q.setFromAxisAngle(_z, s.bank + (fx.wobble || 0) * 0.25 * Math.sin(d.age * 1.8)));
      d.obj.position.copy(d.pos);
      // its weapons
      if (s.mode === 'raid') {                                             // the bomber it's on: cannon in bursts, and where the mission lets it, a missile
        const pr = prey.pos.distanceTo(d.pos), lead = _a.copy(prey.pos).addScaledVector(prey.vel, pr / F.mv).sub(d.pos).normalize();
        const on = s.fwd.dot(lead); s.gap -= dt;
        if (s.burst > 0) {
          s.burst -= dt; s.acc += dt * F.rate;
          while (s.acc >= 1) { s.acc -= 1;
            const dir = _b.copy(s.fwd).lerp(lead, on > Math.cos(F.gunCone * 2) ? F.lay : 0).add(_c.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(F.scatter)).normalize();
            hostile.fire(_c.copy(d.pos).addScaledVector(s.fwd, 6), dir, d.vel, F.dmg, F.mv, false, d.def?.label || 'Fighter'); }
          if (s.burst <= 0) s.gap = F.burstGap[0] + Math.random() * (F.burstGap[1] - F.burstGap[0]);
        } else if (on > Math.cos(F.gunCone * 1.6) && pr < F.gunRange * 1.15 && s.gap <= 0) { s.burst = F.burst[0] + Math.random() * (F.burst[1] - F.burst[0]); s.acc = 1; }
        if (d.bmsl > 0 && pr > 1800 && pr < 6500 && on > Math.cos(0.2) && Math.random() < dt * 0.6) { d.bmsl--; hostile.launch(d, F.mslKind, prey); }
        return;
      }
      if (!live) return;
      const nose = s.fwd.dot(to);
      // cannon: short bursts, our jet close and near its nose (the lead: its rounds go where it points)
      const leadDir = _a.copy(ac.pos).addScaledVector(ac.vel, dist / F.mv).sub(d.pos).normalize();
      const aimOk = s.fwd.dot(leadDir) > Math.cos(F.gunCone) && dist < F.gunRange;
      s.gap -= dt;
      if (s.burst > 0) {
        s.burst -= dt; s.acc += dt * F.rate;
        while (s.acc >= 1) {
          s.acc -= 1;
          // (the gun laid near the lead, not dead on it: within its cone it points most of the way there, plus scatter)
          const lead = _a.copy(ac.pos).addScaledVector(ac.vel, dist / F.mv).sub(d.pos).normalize();
          const dir = _b.copy(s.fwd).lerp(lead, s.fwd.dot(lead) > Math.cos(F.gunCone * 1.5) ? F.lay : 0).add(_c.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(F.scatter)).normalize();
          hostile.fire(_c.copy(d.pos).addScaledVector(s.fwd, 6), dir, d.vel, F.dmg, F.mv, false, d.def?.label || 'Fighter');
        }
        if (s.burst <= 0) s.gap = F.burstGap[0] + Math.random() * (F.burstGap[1] - F.burstGap[0]);
      } else if (aimOk && s.gap <= 0 && s.mode === 'attack') { s.burst = F.burst[0] + Math.random() * (F.burst[1] - F.burst[0]); s.acc = 1; }
      // a heat seeker: behind us (our tail toward it; a heavy fighter from any side: tune anyAspect), near its nose, in its
      // range, now and then (only where the mission's tune lets them, missileOn, or FEATURES.enemyMissiles)
      const behind = ourFwd.dot(to) > 0.5;
      if ((F.missileOn ?? FEATURES.enemyMissiles) && s.mode === 'attack' && s.msl > 0 && s.mslT <= 0 && (behind || F.anyAspect) && nose > Math.cos(F.mslCone) && dist > F.mslRange[0] && dist < F.mslRange[1] && !(F.share && S.simT - lastShot < F.share) && Math.random() < dt * (F.eager || 2)) {
        lastShot = S?.simT ?? 0;
        s.msl--; s.mslT = F.mslGap + Math.random() * 4;
        hostile.launch(d, F.mslKind);
      }
    },
  };
}
