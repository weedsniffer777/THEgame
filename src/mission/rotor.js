// Slow rotor craft: the tiltrotor (it circles whatever it guards, a ship or a base, low and slow, with one weak gun that
// fires at us when we come near) and the helicopter (unarmed, just there: worth a few points, never needed for a win).
import * as THREE from 'three';
import { loadGltfJson } from '../gltf.js';
import { splitAirframe } from '../damage.js';

const NEVER = { x: 1e9, y: 0, z0: 0, z1: 0 };
export const ROTORS = {
  tilt: { url: 'models/ground/tiltrotor.gltf.json', cg: [0, 2.4, 1.5], role: 'tilt', label: 'Tiltrotor', hitRadius: 8, toughness: 1.5, crippled: 'fighter', speed: [45, 60], radius: [400, 700],
    regions: { jag: 0.2, noseZ: 1e9, tail: { z: -3.6 }, fin: { y: 1e9, z: 0 }, outer: { x: 4.2, y: 1e9, z0: -2, z1: 9 }, inner: { x: 1.4, y: 1e9, z0: 1, z1: 5.2 } },
    nac: 72, rate: 26, V: 48, up: 260, bank: 0.16,
    gun: { reach: 1700, rate: 7, burst: [0.7, 1.3], pause: [2.2, 3.8], speed: 800, spread: 0.02, dmg: 0.45 } },
  heli: { url: 'models/ground/heli.gltf.json', cg: [0, 2.6, 0.6], role: 'heli', label: 'Helicopter', hitRadius: 6, toughness: 0.9, crippled: 'fighter', speed: [30, 45], radius: [300, 600],
    regions: { jag: 0.2, noseZ: 1e9, tail: { z: -3.2 }, fin: { y: 1e9, z: 0 }, outer: NEVER, inner: NEVER },
    rate: 24, V: 36, up: 150, bank: 0.14 },
};

export async function loadRotor(kind) {
  const T = ROTORS[kind], g = await loadGltfJson(T.url), model = g.scene, find = (n) => model.getObjectByName(n);
  model.updateMatrixWorld(true);
  const spin = [];
  // (each rotor on a pivot of its own that turns about its up axis: weapons.js d.spinners)
  const pivot = (n, axisZ, dir, home) => {
    const r = find(n); if (!r) return; const p = new THREE.Object3D(); p.name = 'spin' + n; p.position.copy(r.position); if (axisZ) p.rotation.x = Math.PI / 2;
    home.add(p); if (home !== model) p.position.sub(home.position); p.updateMatrixWorld(true); p.attach(r); p.userData.spinY = T.rate * dir; r.traverse(o => { o.userData.noSplit = true; }); spin.push(p);
  };
  if (kind === 'tilt') {
    for (const [n, r, d] of [['NacL', 'RotL', 1], ['NacR', 'RotR', -1]]) { const N = find(n); if (!N) continue; N.traverse(o => { o.userData.noSplit = true; }); pivot(r, true, d, N); N.rotation.x = -T.nac * Math.PI / 180; }
  } else { pivot('Rot1', false, 1, model); pivot('Rot2', false, -1, model); }
  model.updateMatrixWorld(true);
  splitAirframe(model, {}, T.regions, null, true);
  // (the engines at the wingtips go with their wing; a helicopter's rotors with its fuselage)
  if (kind === 'tilt') for (const [n, s] of [['NacL', 'L'], ['NacR', 'R']]) { const N = find(n); if (N) (find('part:wingOuter' + s) || find('part:wingInner' + s) || model).attach(N); }
  else for (const p of spin) find('part:body')?.attach(p);
  model.userData.toughness = T.toughness; model.position.set(...T.cg).negate();
  model.traverse(o => { if (o.isMesh) o.castShadow = false; });
  const o = new THREE.Group().add(model); o.userData.type = kind; o.userData.def = T; o.userData.role = T.role;
  return o;
}

// d.post: { x, z, r (its circle), a, up, of (what it stays with: () => { x, z }, a ship under way) }
export function rotorAI({ ac, terrain, hostile, weapons }) {
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), O = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1), X = new THREE.Vector3(1, 0, 0), _a = new THREE.Vector3(), _b = new THREE.Vector3();
  const spot = (d, a, v) => { const P = d.post, c = P.of?.() || P; return v.set(c.x + Math.cos(a) * P.r, 0, c.z + Math.sin(a) * P.r); };
  const level = (d, x, z) => terrain.landAt(x, z) + (d.post.up ?? d.def.up);
  return {
    rotor: true,
    place(d) {
      const T = d.def, a = d.post.a ?? Math.random() * Math.PI * 2; d.fs = null; d.rs = { a, t: 1 + Math.random() * 2, on: false, acc: 0, lead: 0.7 };
      spot(d, a, d.pos); d.pos.y = level(d, d.pos.x, d.pos.z); d.vel.set(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(T.V); d.speed = T.V; d.obj.position.copy(d.pos); this.step(d, 0);
    },
    // sent in from somewhere: straight to where its circle meets its way in; launched: up off a ship's deck first
    from(d, x, y, z, launched) {
      const c = d.post.of?.() || d.post, s = d.rs; s.a = Math.atan2(z - c.z, x - c.x) + (launched ? Math.random() * 6 : Math.PI / 2); s.out = true; s.up = !!launched;
      d.pos.set(x, y, z); d.obj.position.copy(d.pos); if (launched) d.vel.set(0, 0, 0);
    },
    step(d, dt) {
      const T = d.def, s = d.rs; if (!s) return this.place(d);
      if (s.out) {
        spot(d, s.a, _a); const x = _a.x - d.pos.x, z = _a.z - d.pos.z, L = Math.hypot(x, z), up = d.pos.y - terrain.heightAt(d.pos.x, d.pos.z);
        const v = T.V * (s.up ? THREE.MathUtils.clamp((up - 12) / 60, 0.12, 1) : 1.25); if (L < v * dt * 2 + 1) s.out = false; else _a.set(d.pos.x + x / L * v * dt, 0, d.pos.z + z / L * v * dt); if (up > 70) s.up = false;
      } else { s.a += dt * T.V / d.post.r; spot(d, s.a, _a); }
      let y = level(d, _a.x, _a.z); spot(d, s.a + 6 * T.V / d.post.r, _b); y = Math.max(y, level(d, _b.x, _b.z));   // (rising ground ahead: up in good time)
      _a.y = d.pos.y + THREE.MathUtils.clamp(y - d.pos.y, -8 * dt, 14 * dt); if (!s.up && _a.y < terrain.heightAt(_a.x, _a.z) + 40) _a.y = terrain.heightAt(_a.x, _a.z) + 40;
      if (dt > 0) { _b.subVectors(_a, d.pos).divideScalar(dt); if (_b.lengthSq() < 4 * T.V * T.V) d.vel.copy(_b); }
      d.pos.copy(_a);
      // (its nose swings round after its way, no faster than it could turn)
      const hd = Math.atan2(d.vel.x, d.vel.z); s.hd ??= hd; const e = Math.atan2(Math.sin(hd - s.hd), Math.cos(hd - s.hd)); s.hd += THREE.MathUtils.clamp(e, -0.6 * dt, 0.6 * dt); _b.set(Math.sin(s.hd), 0, Math.cos(s.hd));
      const w = (d.dmg.effects().wobble || 0) * 0.2 * Math.sin((d.age || 0) * 2);
      _m.lookAt(O, _b.negate(), UP); d.obj.quaternion.setFromRotationMatrix(_m).multiply(_q.setFromAxisAngle(Z, (s.out ? 0 : T.bank) + w)).multiply(_q.setFromAxisAngle(X, 0.05));   // (nose a little down; turning right, banked right)
      d.obj.position.copy(d.pos);
      if (T.gun && hostile && dt > 0) this.gun(d, dt, T.gun);
    },
    // its gun: short slow bursts at us from under its belly, a poor lead
    gun(d, dt, G) {
      const s = d.rs, P = hostile.PLAYER, dist = d.pos.distanceTo(P.pos); s.t -= dt;
      const can = P.alive && !d.calm && dist < G.reach * (P.stealth ?? 1);
      if (s.t <= 0) { s.on = !s.on && can && weapons.clearLine(d.pos, P.pos); const R = s.on ? G.burst : G.pause; s.t = R[0] + Math.random() * (R[1] - R[0]); s.lead = 0.4 + Math.random() * 0.5; }
      if (!s.on || !can) return;
      const m = _a.copy(d.pos); m.y -= 2.4;
      for (s.acc += dt * G.rate; s.acc >= 1; s.acc--) {
        const t = dist / G.speed, dir = _b.copy(P.pos).addScaledVector(P.vel, t * s.lead).sub(m); dir.y += 4.9 * t * t; dir.normalize();
        dir.x += (Math.random() - 0.5) * 2 * G.spread; dir.y += (Math.random() - 0.5) * 2 * G.spread; dir.z += (Math.random() - 0.5) * 2 * G.spread;
        hostile.fire(m.clone(), dir.normalize(), new THREE.Vector3(), G.dmg, G.speed, false, d.def.label);
      }
    },
  };
}
