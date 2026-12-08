// Ground things for the missions to come (an enemy base): buildings and vehicles, each loaded from public/models/ground/
// (tools/model/ground_pack.py), put in the game's frame: metres, standing on y = 0, centred across and along, front +Z.
//  - building: tower (a guard tower), hangar (an arched shelter a jet fits in), tent (a large army tent);
//  - vehicle: car (a small armoured car), truck (a six-wheeled army truck), spaag (a tracked anti-aircraft gun: its turret turns, its twin guns rise and
//    its search radar spins: object.userData.rig, aim(yaw, pitch) in radians, tick(dt) spins the radar).
// Sizes: the source's scale times SCALE, so each is its real size (the tent ~9.8 m long, the car (APC) ~6.1 m, the hangar ~20 m wide and ~36 m
// deep, the tower ~8.5 m tall, the truck ~7.6 m long, the spaag ~7.7 m).
import * as THREE from 'three';
import { loadGltfJson } from './gltf.js';
import { mergeStatic } from './hangar.js';

export const GROUND = {
  tower: { kind: 'building', scale: 1.2 },
  hangar: { kind: 'building', scale: 0.016 },
  tent: { kind: 'building', scale: 0.049 },   // (~9.8 x 4.4 m, 3.4 m high: a large army tent)
  truck: { kind: 'vehicle', scale: 1 },
  spaag: { kind: 'vehicle', scale: 1, turn: Math.PI },   // (modelled facing -Z)
  car: { kind: 'vehicle', scale: 1.45 },      // (the APC: ~6.1 m long, 3.5 m wide, 3.2 m high)
};

const cache = {};
// a fresh copy each call (the source is loaded once)
export async function loadGround(type) {
  const T = GROUND[type]; if (!T) throw new Error('no ground type ' + type);
  cache[type] ||= loadGltfJson(`models/ground/${type}.gltf.json`).then(g => {
    const o = g.scene; o.scale.setScalar(T.scale); if (T.turn) o.rotation.y = T.turn;
    const wrap = new THREE.Group(); wrap.add(o); wrap.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(o), c = b.getCenter(new THREE.Vector3());
    o.position.set(-c.x, -b.min.y, -c.z);
    wrap.traverse(m => { if (m.isMesh) { m.castShadow = m.receiveShadow = true; } });
    // fewer draw calls: the meshes merged per material, each under its nearest pivot (the gun's turret, guns and
    // radar still turn), the rest under the model
    const pivots = [wrap]; wrap.traverse(n => { if (/^PIV_/.test(n.name)) pivots.push(n); });
    const pivotOf = (o) => { for (let n = o.parent; n; n = n.parent) if (pivots.includes(n)) return n; return wrap; };
    for (const P of pivots) mergeStatic(P, { test: o => pivotOf(o) === P });
    wrap.userData.ground = { type, kind: T.kind, size: b.getSize(new THREE.Vector3()) };
    return wrap;
  });
  const proto = await cache[type], o = proto.clone(true);
  o.userData = { ...proto.userData };
  if (type === 'spaag') rigSpaag(o);
  return o;
}

// the anti-aircraft gun's moving parts (the source's own pivots): turret (yaw about its up axis), guns (pitch: + raises
// them), radar (spins)
function rigSpaag(o) {
  const turret = o.getObjectByName('PIV_turret_10'), guns = o.getObjectByName('PIV_cradle_5'), radar = o.getObjectByName('PIV_radar_7');
  const rig = o.userData.rig = {
    turret, guns, radar, spin: 0,
    aim(yaw, pitch) { if (turret) turret.rotation.set(0, yaw, 0); if (guns) guns.rotation.set(THREE.MathUtils.clamp(pitch, -0.1, 1.45), 0, 0); },
    tick(dt) { rig.spin += dt * 2 * Math.PI / 1.5; if (radar) radar.rotation.set(0, rig.spin, 0); },   // (a turn every 1.5 s)
  };
}
