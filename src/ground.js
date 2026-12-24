// Ground things for the missions to come (an enemy base): buildings and vehicles, each loaded from public/models/ground/
// (tools/model/ground_pack.py), put in the game's frame: metres, standing on y = 0, centred across and along, front +Z.
//  - building: tower (a guard tower), hangar (an arched shelter a jet fits in), tent (a large army tent);
//  - vehicle: car (a small armoured car), truck (a six-wheeled army truck), sam (a surface-to-air missile launcher:
//    object.userData.launcher), spaag (a tracked anti-aircraft gun: its turret turns, its twin guns rise and
//    its search radar spins: object.userData.rig, aim(yaw, pitch) in radians, tick(dt) spins the radar).
// Sizes: the source's scale times SCALE, so each is its real size (the tent ~9.8 m long, the car (APC) ~6.1 m, the hangar ~20 m wide and ~36 m
// deep, the tower ~8.5 m tall, the truck ~7.6 m long, the spaag ~7.7 m).
import { lodLevels, lodReady } from './lod.js';
import * as THREE from 'three';
import { loadGltfJson } from './gltf.js';
import { mergeStatic } from './hangar.js';
import { makeMissile, unfoldFins } from './missiles.js';

export const GROUND = {
  tower: { kind: 'building', scale: 1.2 },
  hangar: { kind: 'building', scale: 0.016 },
  tent: { kind: 'building', scale: 0.049 },   // (~9.8 x 4.4 m, 3.4 m high: a large army tent)
  truck: { kind: 'vehicle', scale: 1 },
  spaag: { kind: 'vehicle', scale: 1, turn: Math.PI },   // (modelled facing -Z)
  car: { kind: 'vehicle', scale: 1.45 },      // (the APC: ~6.1 m long, 3.5 m wide, 3.2 m high)
  // the convoys' guns: a main battle tank (plain green in the source: darkened and grimed here) and a self-propelled
  // howitzer, each sized by its length (gun included); turret: the source's pieces that turn with it (gun: those that
  // rise with the gun, about a trunnion that far along the gun's box from its back)
  tank: { kind: 'vehicle', len: 9.7, grime: true,
    turret: ['Plane.003', 'Cube.001', 'Cylinder', 'Cylinder.001', 'Cylinder.002', 'Cylinder.003', 'Cylinder.004', 'Cube.006', 'Plane.004', 'Plane.005', 'Cube.002', 'Cube.005',
      'Plane.010', 'Plane.011', 'Circle.002', 'Cube', 'Cube.007', 'Plane.012', 'Plane.013', 'Plane.014', 'Plane.016', 'Circle.005', 'Circle.006', 'Circle.007', 'Cube.009', 'Cube.010', 'Plane.017'],
    gun: ['Cylinder', 'Cylinder.001', 'Cylinder.002', 'Cylinder.003', 'Cylinder.004'], trunnion: 0.05 },
  // the surface-to-air missile launcher (a towed single-rail launcher, its missile ~10.6 m): the whole top turns on
  // its base, the rail and missile rise with the gun (modelled at ~30 deg); missile: the node that leaves the rail
  // (kept as a mesh of its own), its axis el (rad) above the rail's base line as modelled
  sam: { kind: 'vehicle', len: 13, turn: -Math.PI / 2,
    turret: ['part2', 'detail2 R', 'detail2 L', 'detail3', 'part1', 'part4', 'part5', 'part6', 'part7', 'detail5', 'detail6', 'detail4', 'ruchka1', 'ruchka1.001', 'Cube.001', 'Cube.002', 'nos'],
    gun: ['part1', 'nos'], trunnion: 0.2, missile: 'nos', el: 23.5 * Math.PI / 180 },
  // the ships (mission/ships.js; tools/model/ship_pack.py): kept in their own frame (raw: bow +Z, y 0 the waterline), their
  // pieces that can be shot away (P_...) meshes of their own; and what stands on their decks: a close-in gun and a block
  // of vertical launch cells
  carrier: { kind: 'ship', raw: true }, destroyer: { kind: 'ship', raw: true }, frigate: { kind: 'ship', raw: true },
  ciws: { kind: 'vehicle', scale: 1.4, turret: ['turret', 'gun'], gun: ['gun'], trunnion: 0.37 },
  vls: { kind: 'vehicle', scale: 1 },
  artillery: { kind: 'vehicle', len: 10.2, turn: Math.PI, turret: ['LOD01_g6_turret-1'], gun: ['LOD01_g6_cannon_base-1'], trunnion: 0.12 },
};
// (three's loader drops the dots from node names)
const san = (n) => n.replace(/[\[\]\.:\/]/g, '').replace(/\s/g, '_');
// a tileable grime map made in code (a soft mottle, dark blotches, streaks running down, a fine grain), laid over a
// model's own colours (its palette texture sampled into vertex colours) by box-projected coordinates
let grimeTex = null;
function grimeTexture() {
  if (grimeTex) return grimeTex;
  const N = 256, c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d'), im = g.createImageData(N, N), d = im.data;
  const rnd = (i) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  const vn = (x, y, s) => {   // (tileable value noise, period N / s)
    const P = N / s, xi = Math.floor(x / s), yi = Math.floor(y / s), fx = x / s - xi, fy = y / s - yi, h = (a, b) => rnd(((a % P) + P) % P * 57 + ((b % P) + P) % P * 131);
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    return (h(xi, yi) * (1 - u) + h(xi + 1, yi) * u) * (1 - v) + (h(xi, yi + 1) * (1 - u) + h(xi + 1, yi + 1) * u) * v;
  };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const m = 0.55 * vn(x, y, 64) + 0.3 * vn(x, y, 16) + 0.15 * vn(x, y, 4);
    const streak = vn(x, y * 0.06, 4) * vn(x, y, 32);
    const blot = Math.max(0, vn(x + 91, y + 37, 32) - 0.62) * 2.2;
    let k = 0.86 + 0.22 * (m - 0.5) - 0.3 * streak * 0.6 - 0.35 * blot + (rnd(x * 977 + y) - 0.5) * 0.06;
    k = Math.min(1, Math.max(0.35, k));
    const i = (y * N + x) * 4; d[i] = 255 * k; d[i + 1] = 255 * k * 0.98; d[i + 2] = 255 * k * 0.93; d[i + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  grimeTex = new THREE.CanvasTexture(c); grimeTex.wrapS = grimeTex.wrapT = THREE.RepeatWrapping; grimeTex.colorSpace = THREE.SRGBColorSpace; grimeTex.anisotropy = 4;
  return grimeTex;
}
function grime(wrap) {
  const mat = new THREE.MeshStandardMaterial({ map: grimeTexture(), vertexColors: true, roughness: 0.88, metalness: 0.15 });
  const cv = document.createElement('canvas'), ctx = cv.getContext('2d'), pix = new Map();
  const _p = new THREE.Vector3(), _n = new THREE.Vector3(), nm = new THREE.Matrix3();
  wrap.updateMatrixWorld(true);
  wrap.traverse(m => {
    if (!m.isMesh) return;
    const map = m.material.map, img = map?.image;
    if (img && !pix.has(img)) { cv.width = img.width; cv.height = img.height; ctx.drawImage(img, 0, 0); pix.set(img, ctx.getImageData(0, 0, img.width, img.height)); }
    const P = img && pix.get(img), geo = m.geometry = m.geometry.clone(), pos = geo.attributes.position, uv = geo.attributes.uv, nrm = geo.attributes.normal, n = pos.count;
    const col = new Float32Array(n * 3), uv2 = new Float32Array(n * 2), base = m.material.color || new THREE.Color(1, 1, 1);
    nm.getNormalMatrix(m.matrixWorld);
    for (let i = 0; i < n; i++) {
      let r = base.r, g = base.g, b = base.b;
      if (P && uv) {
        const px = Math.min(P.width - 1, Math.max(0, Math.floor((((uv.getX(i) % 1) + 1) % 1) * P.width))), py = Math.min(P.height - 1, Math.max(0, Math.floor((((uv.getY(i) % 1) + 1) % 1) * P.height))), j = (py * P.width + px) * 4;
        const lin = (v) => Math.pow(v / 255, 2.2);
        r = lin(P.data[j]); g = lin(P.data[j + 1]); b = lin(P.data[j + 2]);
      }
      // (darker, and a little drabber: the other vehicles' worn olive)
      const l = 0.3 * r + 0.55 * g + 0.15 * b;
      col[i * 3] = (r * 0.6 + l * 0.4) * 0.62; col[i * 3 + 1] = (g * 0.6 + l * 0.4) * 0.6; col[i * 3 + 2] = (b * 0.6 + l * 0.4) * 0.52;
      _p.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
      _n.set(0, 1, 0); if (nrm) _n.fromBufferAttribute(nrm, i).applyMatrix3(nm);
      const ax = Math.abs(_n.x), ay = Math.abs(_n.y), az = Math.abs(_n.z), S = 1 / 2.4;
      const [a, c] = ay >= ax && ay >= az ? [_p.x, _p.z] : ax >= az ? [_p.z, _p.y] : [_p.x, _p.y];
      uv2[i * 2] = a * S; uv2[i * 2 + 1] = c * S;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uv2, 2));
    m.material = mat;
  });
}
// a turret (and gun) made to turn: the pieces named moved under pivots of their own (PIV_turret, PIV_gun inside it), at
// the turret's middle (its pieces not counting the gun) and the gun's trunnion
function makePivots(o, wrap, T) {
  wrap.updateMatrixWorld(true);
  const want = new Set(T.turret.map(san)), gunSet = new Set((T.gun || []).map(san));
  const tn = [], gn = []; o.traverse(n => { if (want.has(n.name)) tn.push(n); if (gunSet.has(n.name)) gn.push(n); });
  if (!tn.length) return;
  const under = (n, set) => { for (let p = n; p; p = p.parent) if (set.includes(p)) return true; return false; };
  const tb = new THREE.Box3(), gb = new THREE.Box3();
  for (const t of tn) t.traverse(m => { if (m.isMesh && !under(m, gn)) tb.expandByObject(m); });
  for (const g of gn) gb.expandByObject(g);
  if (tb.isEmpty()) for (const t of tn) tb.expandByObject(t);
  const tc = tb.getCenter(new THREE.Vector3()), piv = new THREE.Group(); piv.name = 'PIV_turret';
  piv.position.set(tc.x, tb.min.y, tc.z); wrap.add(piv); piv.updateMatrixWorld(true);
  for (const t of tn) if (!tn.some(u => u !== t && under(t, [u]))) piv.attach(t);
  if (gn.length && !gb.isEmpty()) {
    const gc = gb.getCenter(new THREE.Vector3()), pg = new THREE.Group(); pg.name = 'PIV_gun';
    const at = new THREE.Vector3(gc.x, gc.y, gb.min.z + (gb.max.z - gb.min.z) * (T.trunnion || 0)); piv.worldToLocal(at);
    pg.position.copy(at); piv.add(pg); pg.updateMatrixWorld(true);
    for (const g of gn) if (!gn.some(u => u !== g && under(g, [u]))) pg.attach(g);
  }
}

const cache = {};
// a fresh copy each call (the source is loaded once)
export async function loadGround(type) {
  const T = GROUND[type]; if (!T) throw new Error('no ground type ' + type);
  cache[type] ||= loadGltfJson(`models/ground/${type}.gltf.json`).then(g => {
    const o = g.scene; o.scale.setScalar(T.scale ?? 1); if (T.turn) o.rotation.y = T.turn;
    const wrap = new THREE.Group(); wrap.add(o); wrap.updateMatrixWorld(true);
    if (T.len) { const s0 = new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3()); o.scale.multiplyScalar(T.len / Math.max(s0.x, s0.z)); wrap.updateMatrixWorld(true); }
    const b = new THREE.Box3().setFromObject(o), c = b.getCenter(new THREE.Vector3());
    if (!T.raw) { o.position.set(-c.x, -b.min.y, -c.z); b.translate(new THREE.Vector3(-c.x, -b.min.y, -c.z)); }
    if (T.grime) grime(wrap);
    if (T.turret) makePivots(o, wrap, T);
    // (a launcher's missile: a pivot of its own (not merged into the rail), and a copy laid nose +Z about its middle for
    // the one that flies)
    if (T.missile) {
      const n = wrap.getObjectByName(san(T.missile));
      if (n) {
        wrap.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(n), ctr = box.getCenter(new THREE.Vector3());
        const fly = new THREE.Group(), inner = n.clone(true);
        inner.matrixAutoUpdate = false;
        inner.matrix.copy(new THREE.Matrix4().makeRotationX(T.el).multiply(new THREE.Matrix4().makeTranslation(-ctr.x, -ctr.y, -ctr.z)).multiply(n.matrixWorld));
        fly.add(inner); wrap.userData.mslProto = fly;
        const pv = new THREE.Group(); pv.name = 'PIV_msl'; n.parent.add(pv); pv.attach(n);
      }
    }
    wrap.traverse(m => { if (m.isMesh) { m.castShadow = m.receiveShadow = true; } });
    // fewer draw calls: the meshes merged per material, each under its nearest pivot (the gun's turret, guns and
    // radar still turn), the rest under the model
    const pivots = [wrap]; wrap.traverse(n => { if (/^(PIV|P)_/.test(n.name)) pivots.push(n); });
    const pivotOf = (o) => { for (let n = o.parent; n; n = n.parent) if (pivots.includes(n)) return n; return wrap; };
    for (const P of pivots) mergeStatic(P, { test: o => pivotOf(o) === P });
    wrap.userData.ground = { type, kind: T.kind, size: b.getSize(new THREE.Vector3()) };
    return wrap;
  });
  const proto = await cache[type], o = proto.clone(true);
  o.userData = { ...proto.userData };
  if (type === 'spaag') rigSpaag(o);
  if (T.turret) rigCannon(o);
  if (type === 'ciws') { const cn = o.userData.cannon; o.userData.cannon = null; o.userData.rig = { spin: 0, aim: cn.aim, tick() {} }; }
  if (type === 'vls') o.userData.launcher = {   // (straight up out of its cells)
    up: true, aim() {}, loaded() {}, muzzle: (v) => o.localToWorld(v.set((Math.random() - 0.5) * 4, 3, (Math.random() - 0.5) * 3)),
    fly() { const f = makeMissile('r37'); unfoldFins(f, 1); f.scale.setScalar(1.35); return f; },
  };
  if (T.missile) rigLauncher(o, T);
  return o;
}

// its low-detail levels (lod.js), with its turning parts; made once a type
export async function groundLod(type) { await lodReady(); return lodLevels(await cache[type], (n) => /^(PIV|P)_/.test(n.name), true); }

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

// the missile launcher: aim(yaw, pitch) turns the top and raises the rail (pitch: the missile's own climb, its
// modelled tilt allowed for), loaded(on) shows or hides the missile on the rail, fly() a fresh copy of it for flight
// (nose +Z), muzzle(v) where it leaves (its middle, world)
function rigLauncher(o, T) {
  const turret = o.getObjectByName('PIV_turret'), gun = o.getObjectByName('PIV_gun'), msl = o.getObjectByName('PIV_msl'), proto = o.userData.mslProto;
  o.userData.cannon = null;
  o.userData.launcher = {
    aim(yaw, pitch) { if (turret) turret.rotation.set(0, yaw, 0); if (gun) gun.rotation.set(-THREE.MathUtils.clamp(pitch - T.el, -0.35, 0.9), 0, 0); },
    loaded(on) { if (msl) msl.visible = on; },
    fly() { const f = proto.clone(true); f.traverse(m => { if (m.isMesh) m.castShadow = false; }); return f; },
    muzzle(v) { if (!msl) return v.copy(o.position).setY(o.position.y + 5); return new THREE.Box3().setFromObject(msl).getCenter(v); },
  };
}

// a tank's or howitzer's turret and gun (pivots above): aim(yaw, pitch) in radians (+ raises the gun); not
// userData.rig, which the bases take for an anti-aircraft gun
function rigCannon(o) {
  const turret = o.getObjectByName('PIV_turret'), gun = o.getObjectByName('PIV_gun');
  o.userData.cannon = { turret, gun, aim(yaw, pitch) { if (turret) turret.rotation.set(0, yaw, 0); if (gun) gun.rotation.set(-THREE.MathUtils.clamp(pitch, -0.05, 1.1), 0, 0); } };
}
