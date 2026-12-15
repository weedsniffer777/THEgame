import * as THREE from 'three';
import { PART_HP } from '../damage.js';

// Ground contact for the player's jet: it can touch down, roll, bounce, scrape and lose parts, and only dies on a
// really hard impact or once the airframe is wrecked. The jet touches the ground at points on its airframe (body
// frame relative to the CG: +x left wing, +y up, +z nose) and, with the gear fully down, on its three wheels.
// Each touching point gets a normal impulse (almost no bounce) and friction, applied at the point, on the flight
// model's own velocity and body rates, so the flight model keeps running throughout (a jet can roll and take off).
//  - wheels: roll freely along the jet's heading (B brakes them at idle throttle), grip sideways (no gear damage:
//    a hard landing just bounces)
//  - nosewheel steering: the rudder input steers the nose wheel below ~100 kt
//  - airframe: tears off the part that hit if the hit is hard (more than ~7 m/s into the ground); softer hits and
//    scraping wear the part down gradually instead: nothing below ~20 kt of sliding, then more and more the faster it
//    slides (from ~40 kt a part goes in a few seconds, at landing speeds in about one), and a hit takes more the nearer
//    it comes to the tearing-off speed; scraping also wears the airframe down
//  - more than ~22 m/s into the ground at any point, or the canopy hitting fast: a crash
let WHEELS = [[1.6, -1.9, -0.6], [-1.6, -1.9, -0.6], [0, -1.9, 5.05]].map(p => new THREE.Vector3(...p));
let AIRFRAME = [
  [[0, -0.2, 7.2], 'nose'], [[0, -1.0, 0.5]], [[0, -0.9, -3.4]], [[0, 0.3, -7], 'tail'], [[0, 1.2, 2.6], 'canopy'],
  [[0, 3.1, -6.4], 'fin'], [[4.0, -0.1, -1.6], 'wingOuterL'], [[-4.0, -0.1, -1.6], 'wingOuterR'],
  [[2.6, 0.2, -5.6], 'stabL'], [[-2.6, 0.2, -5.6], 'stabR'],
].map(([p, part]) => ({ p: new THREE.Vector3(...p), part }));
const INV_I = new THREE.Vector3(1 / 16, 1 / 18, 1 / 4);
// another jet's own points (the F-5's above are the default): { wheels: [Vector3], airframe: [[Vector3, part?]] }
export function setContacts(c) {
  if (c?.wheels) WHEELS = c.wheels;
  if (c?.airframe) AIRFRAME = c.airframe.map(([p, part]) => ({ p, part }));
}   // inverse inertia per unit mass (body x pitch, y yaw, z roll)

const _r = new THREE.Vector3(), _n = new THREE.Vector3(), _vc = new THREE.Vector3(), _t1 = new THREE.Vector3(), _t2 = new THREE.Vector3();
const _w = new THREE.Vector3(), _qi = new THREE.Quaternion(), _fwd = new THREE.Vector3(), _side = new THREE.Vector3();

// water wears the rear fuselage down along with the fuselage (shown on the X-ray); it stays attached
function wearTail(damage, hurt) {
  const t = damage.parts.tail;
  if (t && !t.broken) t.hp = Math.max(0.01, t.hp - hurt * 0.35);
}

export function groundContact(ac, terrain, damage, dt, brake) {
  const q = ac.quat;
  _qi.copy(q).invert();
  const invI = (v, out) => out.copy(v).applyQuaternion(_qi).multiply(INV_I).applyQuaternion(q);
  // body rates -> world angular velocity (the flight model rotates by (-q, -r, p) about body x, y, z)
  _w.set(-ac.q, -ac.r, ac.p).applyQuaternion(q);
  let touching = 0, wheelsDown = 0, lift = 0, crash = false, water = false, noseDown = false, wet = 0;
  const wheels = ac.gear > 0.95;

  // a part worn down by a share of its whole strength (torn off once it's gone)
  const wear = (p, part, share) => { p.hp -= share * (PART_HP[part] || 5) * (damage.model?.userData?.toughness || 1); if (p.hp <= 0) damage.breakPart(part, ac.vel); };
  const contact = (local, kind, part) => {
    _r.copy(local).applyQuaternion(q);
    const x = ac.pos.x + _r.x, z = ac.pos.z + _r.z, ground = terrain.heightAt(x, z);
    const pen = ground - (ac.pos.y + _r.y);
    if (pen <= 0) return;
    const onWater = !!terrain.isWater?.(x, z);
    if (onWater && kind === 'wheel') return;                       // (water: the wheels just dig in; the airframe takes it)
    touching++; lift = Math.max(lift, pen);
    if (kind === 'wheel') { wheelsDown++; if (local.z > 0) noseDown = true; }
    _n.set(terrain.heightAt(x - 2, z) - terrain.heightAt(x + 2, z), 4, terrain.heightAt(x, z - 2) - terrain.heightAt(x, z + 2)).normalize();
    _vc.crossVectors(_w, _r).add(ac.vel);
    const vn = _vc.dot(_n);
    if (vn >= 0) return;
    // water: touching it isn't the end: a graze or a skip at up to ~400 kt is survivable, whatever touches takes damage
    // (more the faster and harder) with heavy drag; it's over once the jet stops in the water (bogged, below) or goes
    // in properly: steeper than ~20 deg, faster than ~400 kt, slamming down, or the canopy going in
    if (onWater) {
      water = true;
      const sp = _vc.length(), angle = Math.asin(Math.min(1, -vn / Math.max(sp, 1)));
      if (angle > 0.35 || sp > 205 || vn < -30 || part === 'canopy') { crash = true; return; }
      // (gentle enough that a skim of a second or two is lived through: a part that touches wears down, an outer wing,
      // the nose or a stabiliser may come off, but nothing whose loss is fatal (a wing root, the tail) is torn off by
      // the water: those wear to a sliver and the rest goes on the fuselage)
      const hurt = ((sp / 50) ** 2 * 0.45 * dt + Math.max(0, -vn - 3) * 0.25) * (0.6 + 0.8 * Math.random());
      const pt = part && part !== 'canopy' && damage.parts[part];
      if (pt && !pt.broken && !damage.fatal(part)) { pt.hp -= hurt; if (pt.hp <= 0) damage.breakPart(part, ac.vel); }
      else if (pt && !pt.broken) { const take = Math.min(hurt, Math.max(0, pt.hp - 0.01)); pt.hp -= take; damage.bodyHp -= (hurt - take) * 0.5; }
      else { damage.bodyHp -= hurt * 0.5; wearTail(damage, hurt); }
      wet++;
    }
    // what the hit does
    const tough = Math.sqrt(damage.model?.userData?.toughness || 1);       // (an armoured airframe takes harder knocks)
    if (!onWater && (vn < -22 * tough || (part === 'canopy' && _vc.length() > 15 * tough))) crash = true;   // (water: judged above)
    if (kind === 'frame' && !onWater) {   // (water: judged above)
      const p = part && part !== 'canopy' ? damage.parts[part] : null;
      if (vn < -7 * tough && p && !p.broken) damage.breakPart(part, ac.vel);
      else {
        damage.bodyHp -= Math.max(0, -vn - 3 * tough) * 0.6;
        const hit = Math.max(0, (-vn - 2) / (7 * tough - 2));          // (0 at a 2 m/s touch, 1 at the tearing-off speed)
        if (p && !p.broken && !onWater && hit > 0) wear(p, part, 0.6 * hit * hit);
      }
    }
    // normal impulse (no bounce to speak of)
    const k = 1 + _n.dot(_t1.crossVectors(invI(_t2.crossVectors(_r, _n), _t2), _r));
    const jn = -vn / k;
    ac.vel.addScaledVector(_n, jn);
    _w.add(invI(_t1.crossVectors(_r, _n).multiplyScalar(jn), _t2));
    // friction: wheels roll along the heading and grip sideways; the airframe just scrapes
    _vc.crossVectors(_w, _r).add(ac.vel);
    const vt = _t1.copy(_vc).addScaledVector(_n, -_vc.dot(_n));
    const fr = (dir, mu) => {
      const s = vt.dot(dir); if (Math.abs(s) < 1e-4) return;
      const kt = 1 + dir.dot(_t2.crossVectors(invI(_t2.crossVectors(_r, dir), _t2), _r));
      const j = Math.sign(s) * Math.min(Math.abs(s) / kt, mu * jn);
      ac.vel.addScaledVector(dir, -j);
      _w.add(invI(_t2.crossVectors(_r, dir).multiplyScalar(-j), _side.clone()));
    };
    if (kind === 'wheel') {
      _fwd.set(0, 0, 1).applyQuaternion(q); _fwd.addScaledVector(_n, -_fwd.dot(_n)).normalize();
      const side = new THREE.Vector3().crossVectors(_n, _fwd).normalize();
      fr(_fwd, brake ? 0.7 : ac.throttle < 0.05 ? 0.12 : 0.07);       // (rolling: tyres, runway and the wheel brakes' drag at idle take the speed off: it never rolls on for ever)
      fr(side, 0.8);
    } else {
      const sp = vt.length();
      if (sp > 1e-4) {
        fr(vt.clone().divideScalar(sp), onWater ? 1.4 : 0.5);                      // grinding along (water: heavy drag)
        if (!onWater) {
          const on = THREE.MathUtils.smoothstep(sp, 10, 20);                       // (from ~20 kt, fully by ~40 kt)
          damage.bodyHp -= sp * dt * 0.04 * on;
          const p = part && part !== 'canopy' ? damage.parts[part] : null;
          if (p && !p.broken && on > 0) wear(p, part, on * (sp / 40) ** 2 * dt);    // (a share of the part per second: 1 at ~78 kt)
        }
      }
    }
  };

  if (wheels) for (const p of WHEELS) contact(p, 'wheel');
  for (const c of AIRFRAME) if (!c.part || c.part === 'canopy' || !damage.parts[c.part]?.broken) contact(c.p, 'frame', c.part);

  if (touching) {
    ac.pos.y += lift * 0.8;                                        // out of the ground
    if (wheelsDown) _w.multiplyScalar(Math.exp(-3 * dt));          // tyres and struts settle it
    // world angular velocity -> body rates
    _t1.copy(_w).applyQuaternion(_qi);
    ac.q = -_t1.x; ac.r = -_t1.y; ac.p = _t1.z;
    // nosewheel steering: with the nose wheel on the ground the rudder input turns it, strongest at taxi speed and
    // fading out by ~100 kt, where the rudder itself has taken over (tightest turn a few metres' radius at a crawl)
    if (noseDown) {
      const ias = ac.t.ias || 0, k = 1 - Math.min(Math.max((ias - 25) / 27, 0), 1);
      // (at a crawl it turns almost on the spot, up to ~1 rad/s: a few metres' radius; faster, held to ~0.6 G sideways)
      const v = ac.vel.length(), want = (ac.input.yaw || 0) * Math.min(1, Math.max(v, 2) / 3, 6 / Math.max(v, 1));
      ac.r += (want - ac.r) * Math.min(1, dt * 10) * k;
    }
  }
  ac.onGround = touching > 0;
  // bogged down: on the water and slowed right down, it's no longer skimming but landing on it: it settles and sinks
  // (main.js calls that a ditching)
  const bogged = water && !crash && ac.vel.length() < 25;
  return { touching, wheelsDown, crash, water, wet, bogged };
}
