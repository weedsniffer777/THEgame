import * as THREE from 'three';
import { loadGltfJson } from './gltf.js';
import { splitAirframe, REGIONS } from './damage.js';
import { tagTextures, painted } from './paint.js';

// Enemy aircraft types. Each model is cut into breakable parts by its own region table (damage.js).
export const ENEMIES = {
  // early swept-wing jet fighter: the first, easy enemy
  earlyJet: {
    url: 'models/jets/mig15.gltf.json',
    scale: 0.646,                       // the source model is ~1.55x real size (15.6 m long vs 10.1 m)
    cg: new THREE.Vector3(0, 1.9, -2.2),  // model space, before scaling
    regions: REGIONS.earlyJet,
    // the model has its gear down: leave out the main legs, wheels and doors under the wings, and the nose leg
    // (doors are told apart from the skin by being upright panels)
    dropGear: (c, n) => c.y < 0.72
      || (Math.abs(c.x) > 2.4 && Math.abs(c.x) < 3.6 && c.z > -2.1 && c.z < -0.6 && c.y < 1.0)
      || (Math.abs(c.x) > 2.6 && Math.abs(c.x) < 3.4 && c.z > -1.95 && c.z < -0.45 && c.y < 1.3 && Math.abs(n.y) < 0.35)
      || (Math.abs(c.x) < 0.5 && c.z > 2.0 && c.z < 4.0 && c.y < 0.84)
      || (Math.abs(c.x) < 0.2 && c.z > 3.4 && c.z < 4.3 && c.y < 1.2 && Math.abs(n.y) < 0.35)
      || (Math.abs(c.x) > 3.25 && Math.abs(c.x) < 3.45 && c.z > -0.95 && c.z < -0.5 && c.y < 1.42),   // (a leftover scrap of the main-gear door)
    speed: [140, 220], radius: [500, 1400], hitRadius: 7, toughness: 0.8, crippled: 'fighter', label: 'Fighter',
    paints: { standard: {}, unmarked: { mig15_0: 'models/jets/paints/mig15_0.unmarked.webp' } },
  },
  // slow four-engine strategic bomber: big, tough, flies wide steady circles
  bomber: {
    url: 'models/jets/bomber.gltf.json',
    scale: 1,                            // the source model is real size (46 m long, 50 m span)
    turn: Math.PI / 2,                   // its nose points along -X: turn it to +Z
    cg: new THREE.Vector3(0, -2.5, 2),   // model space after the turn
    regions: REGIONS.bomber,
    allMeshes: true,                     // built from many meshes: cut all of them
    dropMeshes: ['Object_11', 'Object_12', 'Object_13', 'Object_14', 'Object_15', 'Object_16'],   // main gear wheels and legs (modelled down)
    // the nose gear's doors, modelled hanging open below the belly (the shut bay is the skin above them)
    dropGear: (c, n, m) => m.name === 'Object_3' && Math.abs(c.x) < 0.9 && c.z > 13.8 && c.z < 17.9 && c.y < -3.5,
    noseBay: { w: 0.84, z0: 13.84, z1: 17.83 },   // shut over it instead (shutBay)
    meta: 'models/jets/bomber.meta.json',   // leftover gear triangles to drop, and the propeller discs (made by an offline pass over the model)
    speed: [120, 150], radius: [3000, 4500], hitRadius: 24, toughness: 2.5, crippled: 'bomber', label: 'Bomber',
    paints: { standard: {}, unmarked: { bomber_0: 'models/jets/paints/bomber_0.unmarked.webp' } },
    // on going down it may blow up (fuel and bombload): chance, blast radius (m), fireball size; any type can have this
    detonate: { chance: 0.35, radius: 90, size: 2.4 },   // (fireball ~3/4 of the airframe)
    // the bomb bay: doors made to fit the belly (model space after the turn: half-width, from z0 to z1)
    bombBay: { w: 0.85, z0: -5.5, z1: 2.5, open: 78 },
  },
  // the radar plane: a four-engine airliner with a radar dish on struts over its back (the dish turns, ~6 rpm);
  // the source sits turned in the ground plane: turned so its nose is on +Z, then moved across so it's centred
  awacs: {
    url: 'models/jets/e3.gltf.json',
    scale: 1.06,                         // (the source ~44 m long; the real thing ~46.6 m)
    turn: 49.568 * Math.PI / 180, offset: [-3.706, 0, 0],
    cg: new THREE.Vector3(0, 2.9, 3),
    regions: REGIONS.awacs,
    allMeshes: true,
    spin: { mesh: 'Sphere01-FACES', rate: 0.63 },   // (rad/s, about its own up axis)
    // where each engine's exhaust is (model space after the turn): its contrail starts there
    engines: [[-15.5, 2.4, 1.0], [-9.8, 1.6, 5.4], [9.8, 1.6, 5.4], [15.5, 2.4, 1.0]],
    speed: [165, 185], radius: [4500, 5500], hitRadius: 24, toughness: 3.5, crippled: 'bomber', label: 'Radar plane',
    gunArmor: 0.65,                      // (that share off every cannon round's damage: weapons.js)
    missileHits: 4,                      // (the first three missiles are spared whatever they'd have done: weapons.js warheadBlast)
    flareCap: 90, flarePairs: [14, 22], flareCool: 3, flareNotice: 3000, flareTake: 1.6,   // (no breaking: it just spams flares, each pair no better than a fighter's)
  },
};

// Leftover gear triangles are removed; each propeller disc's blades become their own mesh on a spinning pivot
// (pivot.userData.prop = spin direction: front and rear discs turn opposite ways).
function applyMeta(root, meta) {
  root.updateMatrixWorld(true);
  const byName = (n) => { let m = null; root.traverse(o => { if (!m && o.name === n && o.isMesh) m = o; else if (!m && o.name === n) o.traverse(c => { if (!m && c.isMesh) m = c; }); }); return m; };
  const take = new Map();   // mesh -> set of triangle numbers removed from it
  const remove = (mesh, tris) => { const s = take.get(mesh) || new Set(); tris.forEach(t => s.add(t)); take.set(mesh, s); };
  for (const [name, tris] of Object.entries(meta.drop)) { const m = byName(name); if (m) remove(m, tris); }
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  meta.discs.forEach((disc, k) => {
    const pivot = new THREE.Object3D();
    pivot.position.set(...disc.centre).applyMatrix4(inv);
    pivot.userData.prop = disc.centre[0] < -11.5 || (disc.centre[0] > -9 && disc.centre[0] < -8.2) ? 1 : -1;
    pivot.name = 'prop' + k;
    root.add(pivot); pivot.updateMatrixWorld(true);
    for (const [name, tris] of Object.entries(disc.tris)) {
      const src = byName(name); if (!src) continue;
      const idx = src.geometry.index.array, list = [];
      for (const t of tris) list.push(idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2]);
      const geo = new THREE.BufferGeometry();
      for (const [a, v] of Object.entries(src.geometry.attributes)) geo.setAttribute(a, v);
      geo.setIndex(list);
      const blades = new THREE.Mesh(geo, src.material);
      blades.userData.noSplit = true;
      blades.matrixAutoUpdate = false;
      blades.matrix.copy(pivot.matrixWorld).invert().multiply(src.matrixWorld);
      pivot.add(blades);
      remove(src, tris);
    }
  });
  for (const [mesh, s] of take) {
    const idx = mesh.geometry.index.array, keep = [];
    for (let t = 0; t < idx.length / 3; t++) if (!s.has(t)) keep.push(idx[t * 3], idx[t * 3 + 1], idx[t * 3 + 2]);
    mesh.geometry = mesh.geometry.clone(); mesh.geometry.setIndex(keep);
  }
}

// A bomb bay cut into the belly: the source model has none, so the doors are built here, shaped to the belly by
// casting rays up at it (two curved panels, each hinged along its outer edge, swinging down and out), with the dark
// bay just inside them. The doors are named 'bayL' / 'bayR' (pivots): setBombBay(object, k) opens them (0 shut, 1 open).
const BAY_DOOR = new THREE.MeshStandardMaterial({ color: 0xaeb3b8, metalness: 0.35, roughness: 0.5 });
const BAY_DARK = new THREE.MeshStandardMaterial({ color: 0x0b0c0e, metalness: 0, roughness: 1, side: THREE.DoubleSide });
function buildBombBay(model, B) {
  model.updateMatrixWorld(true);
  const hull = []; model.traverse(o => { if (o.isMesh && !o.userData.noSplit) hull.push(o); });
  const ray = new THREE.Raycaster(), up = new THREE.Vector3(0, 1, 0), inv = new THREE.Matrix4().copy(model.matrixWorld).invert();
  let skinMat = null, lastUv = null;
  const skinY = (x, z) => { ray.set(new THREE.Vector3(x, -20, z).applyMatrix4(model.matrixWorld), up); const h = ray.intersectObjects(hull, false)[0]; if (h) { lastUv = h.uv || null; skinMat ||= [].concat(h.object.material)[0]; } return h ? h.point.applyMatrix4(inv).y : null; };
  const NX = 6, NZ = 12;
  // a curved strip under the belly from x0 to x1, z0 to z1, offset (m) below the skin
  const strip = (x0, x1, off) => {
    const pos = [], idx = [], uv = [];
    for (let j = 0; j <= NZ; j++) for (let i = 0; i <= NX; i++) {
      const x = x0 + (x1 - x0) * i / NX, z = B.z0 + (B.z1 - B.z0) * j / NZ, y = skinY(x, z) ?? skinY(0, z) ?? -3.8;
      pos.push(x, y - off, z); uv.push(lastUv ? lastUv.x : 0, lastUv ? lastUv.y : 0);   // (the skin's own texture there)
    }
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
      const a = j * (NX + 1) + i, b = a + 1, c = a + NX + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    return g;
  };
  const mark = (m) => { m.userData.noSplit = m.userData.noBulk = true; return m; };
  model.add(mark(new THREE.Mesh(strip(-B.w, B.w, 0.03), BAY_DARK)));                   // the bay (behind the doors)
  for (const [side, sgn] of [['L', 1], ['R', -1]]) {
    const hingeX = sgn * B.w, hy = skinY(hingeX, (B.z0 + B.z1) / 2) ?? -3.8;
    const pivot = new THREE.Object3D(); pivot.name = 'bay' + side; pivot.position.set(hingeX, hy - 0.06, 0);
    pivot.userData.bay = sgn * (B.open * Math.PI / 180);
    const door = mark(new THREE.Mesh(strip(sgn > 0 ? 0 : -B.w, sgn > 0 ? B.w : 0, 0.06), BAY_DOOR));
    door.material = (skinMat || BAY_DOOR).clone(); door.material.side = THREE.DoubleSide;   // (wearing the belly's skin)
    door.position.set(-hingeX, -(hy - 0.06), 0);
    pivot.add(door); model.add(pivot);
  }
}
export function setBombBay(object, k) {
  for (const n of ['bayL', 'bayR']) { const p = object.getObjectByName(n); if (p) p.rotation.z = p.userData.bay * k; }
}

// A gear bay the model leaves open, shut: two doors meeting on the centreline, curved to the belly (its section fitted
// across the bay from the skin just either side of it), wearing the skin's material. Built before the airframe is
// split, so they're cut with it (they go with the nose).
function shutBay(model, B) {
  const hull = []; model.traverse(o => { if (o.isMesh) hull.push(o); });
  const ray = new THREE.Raycaster(), up = new THREE.Vector3(0, 1, 0), inv = new THREE.Matrix4().copy(model.matrixWorld).invert();
  let mat = null, uv0 = null;
  const skinY = (x, z) => { ray.set(new THREE.Vector3(x, -20, z).applyMatrix4(model.matrixWorld), up); const h = ray.intersectObjects(hull, false)[0]; if (!h) return null; if (!mat) { mat = [].concat(h.object.material)[0]; uv0 = h.uv; } return h.point.applyMatrix4(inv).y; };
  const NX = 4, NZ = 10, x1 = B.w + 0.1, x2 = B.w + 0.4;
  const pos = [], uv = [], idx = [];
  for (const sgn of [1, -1]) {
    const base = pos.length / 3;
    for (let j = 0; j <= NZ; j++) {
      const z = B.z0 + (B.z1 - B.z0) * j / NZ;
      // the belly's section there: y = a + b x^2 through the skin at x1 and x2 (both sides averaged)
      const y1 = ((skinY(x1, z) ?? -3.6) + (skinY(-x1, z) ?? -3.6)) / 2, y2 = ((skinY(x2, z) ?? -3.5) + (skinY(-x2, z) ?? -3.5)) / 2;
      const b = (y2 - y1) / (x2 * x2 - x1 * x1), a = y1 - b * x1 * x1;
      for (let i = 0; i <= NX; i++) { const x = sgn * (0.008 + (B.w + 0.04 - 0.008) * i / NX); pos.push(x, a + b * x * x - 0.01, z); uv.push(uv0?.x || 0, uv0?.y || 0); }
    }
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
      const p = base + j * (NX + 1) + i, q = p + 1, r = p + NX + 1, t = r + 1;
      if (sgn > 0) idx.push(p, q, r, q, t, r); else idx.push(p, r, q, q, r, t);
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const door = new THREE.Mesh(g, mat || BAY_DOOR); door.name = 'noseBayDoors';
  door.matrixAutoUpdate = false; door.matrix.copy(inv); model.add(door); door.updateMatrixWorld(true);
}

// Returns a prototype to clone per enemy: Group > scaled model (already split into parts).
export async function loadEnemy(type) {
  const T = ENEMIES[type];
  const gltf = await loadGltfJson(T.url);
  tagTextures(gltf);
  for (const n of T.dropMeshes || []) gltf.scene.getObjectByName(n)?.removeFromParent();
  if (T.meta) applyMeta(gltf.scene, await (await fetch(T.meta)).json());
  let model = gltf.scene;
  if (T.turn) { model.rotation.y = T.turn; if (T.offset) model.position.set(...T.offset); model = new THREE.Group().add(model); }   // damage regions want the nose on +Z
  model.updateMatrixWorld(true);
  // (a part that spins on its own, the radar dish: on a pivot of its own at its middle, never cut)
  let spinner = null;
  if (T.spin) {
    const m = model.getObjectByName(T.spin.mesh);
    if (m) {
      const c = new THREE.Box3().setFromObject(m).getCenter(new THREE.Vector3());
      spinner = new THREE.Object3D(); spinner.name = 'spin'; spinner.position.copy(model.worldToLocal(c)); model.add(spinner); spinner.updateMatrixWorld(true);
      spinner.attach(m); m.traverse(o => { o.userData.noSplit = true; }); spinner.userData.spinY = T.spin.rate;
    }
  }
  if (T.noseBay) shutBay(model, T.noseBay);
  splitAirframe(model, {}, T.regions, T.dropGear, T.allMeshes);
  if (spinner) (model.getObjectByName('part:body') || model).attach(spinner);
  // (engines without propellers: an empty marker at each exhaust, for its contrail (weapons.js: one trail per prop === 1))
  for (const e of T.engines || []) { const o = new THREE.Object3D(); o.position.set(...e); o.userData.prop = 1; o.userData.still = true; model.add(o); }
  // propellers ride on the wing section their engine is on (the outer ones go with the outer wing)
  const props = []; model.traverse(o => { if (o.userData.prop) props.push(o); });
  model.updateMatrixWorld(true);
  for (const p of props) {
    const w = p.getWorldPosition(new THREE.Vector3()), side = w.x > 0 ? 'L' : 'R';
    const outer = T.regions?.outer && Math.abs(w.x) > T.regions.outer.x;
    (model.getObjectByName('part:wing' + (outer ? 'Outer' : 'Inner') + side) || model.getObjectByName('part:wingInner' + side))?.attach(p);
  }
  if (T.bombBay) buildBombBay(model, T.bombBay);
  model.userData.toughness = T.toughness;
  model.traverse(o => { if (o.isMesh && o.material.map) o.material.map.anisotropy = 4; });
  model.scale.setScalar(T.scale);
  model.position.copy(T.cg).multiplyScalar(-T.scale);
  const object = new THREE.Group().add(model);
  object.userData.type = type; object.userData.def = T;
  return object;
}

// the same type in another paint scheme (see paint.js); unknown schemes fall back to the standard paint
export function paintEnemy(proto, scheme = 'standard') {
  const T = proto.userData.def;
  return painted(proto, T.paints?.[scheme]);
}
