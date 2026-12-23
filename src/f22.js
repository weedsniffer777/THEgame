import * as THREE from 'three';
import { loadGltfJson } from './gltf.js';
import { splitAirframe, REGIONS, classify } from './damage.js';
import { tagTextures } from './paint.js';
import { viewerAnim, afterburner } from './jet.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hingeOf, pivotOn, ragged, pieces, subset } from './rig.js';
import { addPilots } from './pilot.js';

// The F-22 from "F22 Raptor" by Aleksander Kähler (CC-BY 4.0; converted, and its bay doors and leading-edge flaps cut, by
// tools/model/f22_pack.py; painted by tools/paint/f22_paint.py). Same interface as loadJet (jet.js).
// The source comes in pieces, so each surface, gear leg, wheel and door is a mesh of its own, named by the converter. Built
// here: the two flat nozzles (upper and lower flaps that turn together with the stick: thrust vectoring), the bays'
// insides, the cockpit's inside, the wheels' rims, the gun behind its door.
// Model space: +Z nose, +Y up, +X left wing (wheels on y = 0); 18.9 m long, 13.6 m span.
const CG = new THREE.Vector3(0, 1.95, -0.6);
const body = (x, y, z) => new THREE.Vector3(x, y, z).sub(CG);
const DEG = Math.PI / 180, XA = new THREE.Vector3(1, 0, 0), ZA = new THREE.Vector3(0, 0, 1);
REGIONS.f22 = { jag: 0.18, jagWings: false, noseZ: 7.55, tail: { z: -4.75 }, fin: { y: 2.62, z: -2.6, x: 1.0, twin: true },
  outer: { x: 4.53, y: 2.6, z0: -5.4, z1: -0.4 }, inner: { x: 2.12, y: 2.6, z0: -5.6, z1: 2.0 } };
// each flat nozzle, about its own centre line (|x| = cx): its half width; the skin's lip it comes out from, above and
// below; the hinge of its upper and of its lower flap; where its tips end (their points further aft at the middle)
const NOZ = { x: 0.665, w: 0.515, y: 2.05, up: { hz: -5.62, hy: 2.2, z: -5.28, edge: 2.185, ridge: 2.392 }, lo: { hz: -5.98, hy: 1.9, z: -5.78, edge: 1.915, ridge: 1.725 }, tip: -6.3, point: -6.78 };
// the gear as the source's own animation folds it: each about a line fore and aft (z) through (x, y), the way to shut (deg)
const GEAR = { MainLegL: [0.998, 1.095, 108], MainLegR: [-1.038, 1.078, -108], MainDoorL: [2.634, 2.025, -107.5], MainDoorR: [-2.661, 2.021, 107.5], NoseDoorL: [0.422, 1.335, -124.5], NoseDoorR: [-0.412, 1.343, 124.5] };
const NOSE = { y: 1.52, z: 4.99, dz: -0.31, fold: -91, slide: 0.3 };   // (the nose leg stood 0.31 m further aft than the source's, folding forward and drawing in as it goes: whole inside its bay)
const R_LONG = 0.1, R_IR = 0.065;

const std = (color, metalness, roughness, more) => new THREE.MeshStandardMaterial({ color, metalness, roughness, ...more });
const nonIndexed = (g) => g.index ? g.toNonIndexed() : g;
const bare = (g) => { const n = nonIndexed(g); for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'color'].includes(k)) n.deleteAttribute(k); return n; };
const box = (w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) => new THREE.BoxGeometry(w, h, d).applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1)));

// one flap of a nozzle, a wedge: its outside from the skin's lip to a pointed tip, roofed (highest at the middle), its inside
// following it, thinner toward the tip; in its hinge's frame. up: the upper one, else the lower
function flapGeo(up) {
  const F = up ? NOZ.up : NOZ.lo, s = up ? 1 : -1, NU = 12, NV = 8, P = [], C = [], I = [];
  const hash = (k) => { const x = Math.sin(k * 127.1 + 3.7) * 43758.5; return x - Math.floor(x); };
  const tipE = up ? 2.13 : 1.965, tipR = up ? 2.275 : 1.815;
  for (const side of [0, 1]) for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) {
    const u = -1 + 2 * i / NU, v = j / NV, a = 1 - Math.abs(u);
    const zr = NOZ.tip + (NOZ.point - NOZ.tip) * a, z = F.z + (zr - F.z) * v;
    let y = THREE.MathUtils.lerp(THREE.MathUtils.lerp(F.edge, F.ridge, a), THREE.MathUtils.lerp(tipE, tipR, a), v);
    if (side) y -= s * (0.05 - 0.03 * v);
    P.push(u * NOZ.w, y - F.hy, z - F.hz);
    // (burnt metal: bands of plates along it, darker and browner toward the tip, the inside darker still)
    const band = Math.floor((u + 1) * 3.999), sh = (0.86 + 0.2 * hash(band + (up ? 0 : 9))) * (1 - 0.3 * v) * (side ? 0.25 : 1), w = 0.02 + 0.05 * v;
    C.push(0.075 * sh * (1 + w), 0.074 * sh, 0.073 * sh * (1 - w));
  }
  const N1 = NU + 1, L = (NV + 1) * N1, q = (a, b, c, d, f) => f ? I.push(a, b, c, a, c, d) : I.push(a, c, b, a, d, c);
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const a = j * N1 + i; q(a, a + 1, a + N1 + 1, a + N1, up); q(L + a, L + a + 1, L + a + N1 + 1, L + a + N1, !up); }
  for (let i = 0; i < NU; i++) { const a = NV * N1 + i; q(a, a + 1, L + a + 1, L + a, up); }
  for (let j = 0; j < NV; j++) for (const i of [0, NU]) { const a = j * N1 + i; q(a, a + N1, L + a + N1, L + a, (i === 0) === up); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(I);
  const n = g.toNonIndexed(); n.computeVertexNormals(); return n;
}
// the duct ahead of the flaps, from the exit's six sides to the engine's round face
function ductGeo() {
  const N = 36, S = [[-5.62, 1], [-5.0, 0.5], [-4.35, 0]], P = [], I = [];
  for (const [z, k] of S) for (let i = 0; i <= N; i++) {
    const a = i / N * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), hx = THREE.MathUtils.clamp(c * 1.25, -1, 1) * NOZ.w, e = 1 - Math.abs(hx) / NOZ.w;
    const hy = s >= 0 ? THREE.MathUtils.lerp(2.09, 2.22, e) - NOZ.y : THREE.MathUtils.lerp(2.0, 1.86, e) - NOZ.y;
    const sq = Math.min(1, Math.abs(s) * 6);
    P.push(THREE.MathUtils.lerp(c * 0.4, hx, k), THREE.MathUtils.lerp(s * 0.4, hy * sq, k), z);
  }
  for (let j = 0; j < S.length - 1; j++) for (let i = 0; i < N; i++) { const a = j * (N + 1) + i; I.push(a, a + 1, a + N + 2, a, a + N + 2, a + N + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I); g.computeVertexNormals(); return g;
}

// the inside of a bay: an open box (its mouth at the skin) with ribs across it. o the mouth's middle, u across it, w out of it
function bayGeo(o, u, w, half, z0, z1, depth) {
  const L = z1 - z0, zc = (z0 + z1) / 2, q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(u, w, new THREE.Vector3().crossVectors(u, w)));
  const parts = [box(half * 2, 0.02, L, 0, -depth, 0), box(0.02, depth, L, -half, -depth / 2, 0), box(0.02, depth, L, half, -depth / 2, 0), box(half * 2, depth, 0.02, 0, -depth / 2, -L / 2), box(half * 2, depth, 0.02, 0, -depth / 2, L / 2)];
  for (let k = 1; k < 7; k++) { const z = -L / 2 + L * k / 7; parts.push(box(half * 2, 0.035, 0.03, 0, -depth + 0.025, z), box(0.03, depth * 0.8, 0.03, -half + 0.02, -depth * 0.58, z), box(0.03, depth * 0.8, 0.03, half - 0.02, -depth * 0.58, z)); }
  const g = mergeGeometries(parts.map(bare)); return g.applyQuaternion(q).translate(o.x, o.y, zc);
}

export async function loadF22(url, cfg) {
  const gltf = await loadGltfJson(url);
  tagTextures(gltf);
  const model = new THREE.Group(); gltf.scene.updateMatrixWorld(true);
  const M = {}, all = [];
  gltf.scene.traverse(o => { if (o.isMesh) all.push(o); });
  for (const o of all) { o.removeFromParent(); model.add(o); M[o.name] = o; }
  const mat = M.Hull.material; if (mat.map) mat.map.anisotropy = 4;
  const mats = { dark: std(0x1a1b1d, 0, 0.85), black: std(0x020202, 0, 1), bay: std(0xa9adad, 0.05, 0.6), edge: std(0x4a4d51, 0.3, 0.55), tub: std(0x2c2f33, 0, 0.85),
    white: std(0xc9cccd, 0.1, 0.45), metal: std(0x8d9093, 0.7, 0.35), rubber: std(0x101011, 0, 0.9), glass: std(0xdfe6ea, 0.1, 0.08),
    // (a gold-tinted canopy, see-through)
    canopy: std(0x7a5a22, 0.55, 0.05, { transparent: true, opacity: 0.4, envMapIntensity: 1.6, depthWrite: false }) };
  for (const o of all) { const k = o.name.split('_')[1]; if (k) o.material = mats[k]; if (o !== M.Hull) o.userData.noSplit = o.userData.noBulk = true; }
  const put = (geo, m, parent = model) => { const ms = new THREE.Mesh(geo, m); ms.userData.noSplit = ms.userData.noBulk = true; parent.add(ms); return ms; };
  const group = (re) => all.filter(o => re.test(o.name));
  const s = {}, extra = [], turnSet = [];

  // ---- flaperons, ailerons, rudders on their front edges; the stabs about the shafts the source shows at their roots
  for (const [nm, key] of [['Flap', 'flap'], ['Aileron', 'aileron']]) for (const sd of ['L', 'R']) {
    const m = M[nm + sd], g = m.geometry, h = hingeOf(g, [...Array(g.index.count / 3).keys()], 'x');
    g.computeBoundingBox(); s[key + sd] = pivotOn(model, h.at, h.axis, m);
  }
  const rudders = ['L', 'R'].map(sd => { const g = M['Rudder' + sd].geometry, h = hingeOf(g, [...Array(g.index.count / 3).keys()], 'y'); return pivotOn(model, h.at, h.axis, M['Rudder' + sd]); });
  s.rudder = rudders[0];
  for (const [sd, sx] of [['L', 1], ['R', -1]]) s['stab' + sd] = pivotOn(model, new THREE.Vector3(sx * 1.9, 2.125, -6.375), XA, M['Stab' + sd]);
  // ---- leading-edge flaps, on the cuts' own lines (f22_pack.py prints them)
  for (const [sd, sx] of [['L', 1], ['R', -1]]) for (const [io, a, b, part] of [['In', [2.85, 2.113, 0.231], [4.53, 1.985, -1.25], 'wingInner'], ['Out', [4.53, 1.985, -1.25], [6.15, 1.858, -2.678], 'wingOuter']]) {
    const A = new THREE.Vector3(sx * a[0], a[1], a[2]), B = new THREE.Vector3(sx * b[0], b[1], b[2]), axis = B.sub(A).normalize(); if (axis.x < 0) axis.negate();
    const t = pivotOn(model, A, axis, M['LeFlap' + io + sd]); model.updateMatrixWorld(true); t.attach(M['LeFlap' + io + sd + '_edge']);
    extra.push([part + sd, t]);
  }

  // ---- weapon bays: two doors each, turning about their outer edges; 0 / 1 the main ones (left, right), 2 / 3 the side ones
  const bays = [];
  for (const kind of ['main', 'side']) for (const [sd, sx] of [['L', 1], ['R', -1]]) {
    const main = kind === 'main', u = main ? new THREE.Vector3(sx, 0, 0) : new THREE.Vector3(sx, 1, 0).normalize(), w = main ? new THREE.Vector3(0, -1, 0) : new THREE.Vector3(sx, -1, 0).normalize();
    const o = main ? new THREE.Vector3(sx * 0.55, 1.1, 0) : new THREE.Vector3(sx * 1.56, 1.45, 0), half = main ? 0.48 : 0.27, z0 = main ? -0.42 : 0.35, z1 = 3.5;
    const inside = put(bayGeo(o.clone().addScaledVector(w, main ? -0.03 : -0.02), u, w, half - 0.004, z0 + 0.004, z1 - 0.004, main ? 0.82 : 0.42), mats.bay); inside.name = 'bayIn';
    const turns = [];
    for (const [nm, e] of main ? [['BayIn', -1], ['BayOut', 1]] : [['SideLo', -1], ['SideHi', 1]]) {
      const at = o.clone().addScaledVector(u, e * half), t = new THREE.Object3D(); at.z = 0; t.position.copy(at); model.add(t); model.updateMatrixWorld(true);
      for (const x of ['', '_bay', '_edge']) t.attach(M[nm + sd + x]);
      // (which way swings its free edge out of the skin: the edge lies at -e u from the hinge, and must go along w)
      const free = u.clone().multiplyScalar(-e), sgn = Math.sign(new THREE.Vector3().crossVectors(ZA, free).dot(w));
      turns.push({ t, sgn, max: main ? (e < 0 ? 88 : 95) : 100 });
    }
    bays.push({ turns, k: 0, want: 0, until: 0, inside });
  }

  // ---- the gun behind its door on the right shoulder: a dark trough, the barrels at its back
  const gunDoor = new THREE.Object3D(); gunDoor.position.set(-1.538, 2.43, 0); model.add(gunDoor); model.updateMatrixWorld(true);
  for (const x of ['', '_bay', '_edge']) gunDoor.attach(M['GunDoor' + x]);
  const gunIn = [put(box(0.23, 0.02, 0.74, -1.42, 2.3, 1.475, 0, 0, 0.2), mats.dark), put(box(0.02, 0.16, 0.74, -1.53, 2.34, 1.475), mats.dark), put(box(0.02, 0.16, 0.74, -1.305, 2.39, 1.475), mats.dark), put(box(0.23, 0.18, 0.02, -1.42, 2.36, 1.11), mats.dark),
    put(mergeGeometries([...Array(6).keys()].map(k => bare(new THREE.CylinderGeometry(0.016, 0.016, 0.5, 8).rotateX(Math.PI / 2).translate(-1.42 + 0.04 * Math.cos(k * Math.PI / 3), 2.375 + 0.04 * Math.sin(k * Math.PI / 3), 1.36)))), mats.metal)];
  let gunK = 0;

  // ---- gear
  const gear = { turns: [], show: [] };
  const fold = (key, re, door) => { const [x, y, a] = GEAR[key], t = new THREE.Object3D(); t.position.set(x, y, 0); model.add(t); model.updateMatrixWorld(true); for (const o of group(re)) t.attach(o); gear.turns.push({ t, a: a * DEG, door }); return t; };
  for (const sd of ['L', 'R']) {
    const leg = fold('MainLeg' + sd, new RegExp('^(MainLeg|MainWheel)' + sd)); fold('MainDoor' + sd, new RegExp('^MainDoor' + sd), true); fold('NoseDoor' + sd, new RegExp('^NoseDoor' + sd), true);
    // (the wheel's rim: a dished white disc with its hub, both sides)
    const b = new THREE.Box3().setFromObject(M[`MainWheel${sd}_rubber`]), c = b.getCenter(new THREE.Vector3());
    const rim = new THREE.LatheGeometry([[0.001, 0.13], [0.07, 0.13], [0.09, 0.07], [0.2, 0.05], [0.25, 0.1], [0.325, 0.12], [0.335, 0], [0.325, -0.12], [0.25, -0.1], [0.2, -0.05], [0.09, -0.07], [0.07, -0.13], [0.001, -0.13]].map(p => new THREE.Vector2(...p)), 28).rotateZ(Math.PI / 2).translate(c.x, c.y, c.z);
    const r = put(rim, mats.white); model.updateMatrixWorld(true); leg.attach(r);
    gear.show.push(leg);
  }
  const nose = new THREE.Object3D(), noseLow = new THREE.Object3D(); nose.position.set(0, NOSE.y, NOSE.z); model.add(nose);
  {
    // (its lower part, fork and wheel, a group of its own: it slides up the strut as the leg folds)
    const low = [], hi = [];
    for (const o of group(/^Nose(Leg|Wheel|Light)_/)) {
      const g = o.geometry, l = [], h = []; for (const p of pieces(g)) (p.center.y < 1.0 ? l : h).push(...p.tris);
      for (const [list, into] of [[l, low], [h, hi]]) if (list.length) into.push(put(subset(g, list).toNonIndexed(), o.material));
      o.removeFromParent();
    }
    for (const m of [...low, ...hi]) { m.position.z = NOSE.dz; }
    // (a drag brace up to the bay's roof, and the trunnion across it)
    hi.push(put(bare(new THREE.CylinderGeometry(0.035, 0.035, 0.62, 10).rotateZ(Math.PI / 2).translate(0, NOSE.y, NOSE.z)), mats.white));
    model.updateMatrixWorld(true); nose.add(noseLow); model.updateMatrixWorld(true);
    for (const m of low) noseLow.attach(m); for (const m of hi) nose.attach(m);
    gear.show.push(nose);
  }

  // ---- the nozzles (the source's flat plates left out): per side an upper and a lower flap on their hinges, the duct inside
  const nozMat = std(0xffffff, 0.5, 0.6, { vertexColors: true }), nozzles = [];
  {
    const g = M.Hull_dark.geometry; M.Hull_dark.geometry = subset(g, pieces(g).filter(p => p.center.z > -5).flatMap(p => p.tris));
    const up = flapGeo(true), lo = flapGeo(false), duct = ductGeo();
    for (const sx of [1, -1]) {
      const n = { sx, d: 0, all: new THREE.Object3D() }; n.all.position.x = sx * NOZ.x; model.add(n.all);
      n.up = new THREE.Object3D(); n.up.position.set(0, NOZ.up.hy, NOZ.up.hz); n.lo = new THREE.Object3D(); n.lo.position.set(0, NOZ.lo.hy, NOZ.lo.hz); n.all.add(n.up, n.lo);
      put(up, nozMat, n.up); put(lo, nozMat, n.lo); const d = put(duct, std(0x17130f, 0.3, 0.7), n.all); d.position.y = NOZ.y;
      n.pv = new THREE.Object3D(); n.pv.position.set(0, NOZ.y, -5.75); n.all.add(n.pv);
      // (the flame, flattened as the nozzle is: wide and low)
      n.f = afterburner('spray', { width: 1.9, length: 1.3, gain: 1.6 }); n.f.group.position.z = -0.42; n.pv.add(n.f.group);
      n.exit = new THREE.Object3D(); n.exit.position.z = -0.9; n.pv.add(n.exit);
      nozzles.push(n);
    }
  }

  // ---- the cockpit: a seat, side consoles, the panel under its glareshield, the screens, the sight glass
  {
    const seat = [box(0.42, 0.1, 0.5, 0, 2.1, 5.45, -0.12), box(0.42, 0.78, 0.1, 0, 2.48, 5.13, -0.22), box(0.3, 0.24, 0.12, 0, 2.93, 5.03, -0.22), box(0.46, 0.2, 0.62, 0, 2.0, 5.37)];
    put(mergeGeometries(seat.map(bare)), std(0x23262a, 0.1, 0.8)).name = 'seat';
    const pan = [box(0.66, 0.42, 0.06, 0, 2.42, 6.18, -0.25), box(0.7, 0.03, 0.5, 0, 2.68, 6.38, 0.1), box(0.15, 0.16, 1.2, 0.33, 2.2, 5.5), box(0.15, 0.16, 1.2, -0.33, 2.2, 5.5)];
    put(mergeGeometries(pan.map(bare)), std(0x141618, 0.05, 0.8)).name = 'panel';
    const scr = [box(0.2, 0.2, 0.01, 0, 2.38, 6.135, -0.25), box(0.15, 0.15, 0.01, 0.21, 2.44, 6.145, -0.25), box(0.15, 0.15, 0.01, -0.21, 2.44, 6.145, -0.25)];
    put(mergeGeometries(scr.map(bare)), std(0x05140f, 0, 0.2, { emissive: 0x1d6b4a, emissiveIntensity: 0.35 })).name = 'screens';
    const sight = put(box(0.24, 0.2, 0.008, 0, 2.8, 6.3, -0.6), std(0xcfe8dc, 0, 0.05, { transparent: true, opacity: 0.16, depthWrite: false })); sight.name = 'sight';
  }
  // the canopy, one piece, on its back edge
  const canopy = new THREE.Object3D(); canopy.position.set(0, 2.76, 3.85); model.add(canopy); model.updateMatrixWorld(true); canopy.attach(M.Hull_canopy);

  // ---- the skin: ragged breaks along the damage lines (rig.js)
  {
    const R = REGIONS.f22; let g = M.Hull.geometry.toNonIndexed();
    for (const sx of [1, -1]) for (const X of [R.outer.x, R.inner.x]) g = ragged(g, 'x', sx * X, [['z', -5.6, 2.0, 0.4]]);
    for (const Z of [R.noseZ, R.tail.z]) g = ragged(g, 'z', Z, [['x', -2.0, 2.0, 0.4], ['y', 1.2, 2.6, 0.35]]);
    g = ragged(g, 'y', R.fin.y, [['z', -7.0, -2.8, 0.4], ['x', -2.4, 2.4, 0.4]]);
    M.Hull.geometry = g;
  }
  model.userData.toughness = 1.7;
  splitAirframe(model, s, REGIONS.f22);
  model.updateMatrixWorld(true);
  const partObj = (n) => model.getObjectByName('part:' + n);
  for (const [part, t] of extra) partObj(part)?.attach(t.parent);
  for (const r of rudders) partObj(r.parent.getWorldPosition(new THREE.Vector3()).x > 0 ? 'finL' : 'finR')?.attach(r.parent);
  for (const sd of ['L', 'R']) for (const [io, part] of [['In', 'wingInner'], ['Out', 'wingOuter']]) partObj(part + sd)?.attach(M['LeWall' + io + sd + '_edge']);
  for (const n of nozzles) partObj('tail')?.attach(n.all);
  partObj('tail')?.attach(M.Hull_metal);   // (the stabs' shafts)
  model.traverse(o => { if (o.isMesh && !o.material.transparent) o.material.side = THREE.DoubleSide; });

  const moving = [...Object.values(s), ...rudders, ...extra.map(e => e[1])];
  const rest = new Map(moving.map(t => [t, t.quaternion.clone()])), _q = new THREE.Quaternion();
  const turn = (t, a) => { if (t) t.quaternion.copy(rest.get(t)).multiply(_q.setFromAxisAngle(XA, a)); };
  model.position.copy(CG).negate();
  const object = new THREE.Group().add(model);
  const SFc = cfg.surfaces;
  const stabFullUp = Math.sin(SFc.stabFullAoA * DEG) * cfg.pitchStability / cfg.pitchControl;
  const stabFullDown = Math.sin(SFc.stabFullNegAoA * DEG) * cfg.pitchStability / cfg.pitchControl;
  const flaps = { le: 0, te: 0 };
  // (the stabs and nozzles at an actuator's pace: critically damped at w rad/s, at most rate deg/s; as the Su-30's)
  const eased = {}; let lastT = null, clockT = 0, open = 0;
  const ease = (k, want, dt, w, rate) => {
    const x = eased[k] ?? want, v = eased[k + 'v'] ?? 0, nv = THREE.MathUtils.clamp(v + (w * w * (want - x) - 2 * w * v) * dt, -rate, rate);
    eased[k + 'v'] = nv; return (eased[k] = x + nv * dt);
  };

  // stations: three long-range missiles abreast in each main bay, a heat seeker in each side bay; or a guided bomb a bay
  const bayAt = (sx, k) => Object.assign(body(sx * (0.27 + 0.28 * k), 1.6 + (k === 1 ? 0.07 : 0), 1.54 + (k === 1 ? 0.06 : -0.03)), { bay: sx > 0 ? 0 : 1 });
  const sideAt = (sx) => Object.assign(body(sx * (1.56 - 0.19 * Math.SQRT1_2), 1.45 + 0.19 * Math.SQRT1_2, 1.9), { bay: sx > 0 ? 2 : 3 });
  const lng = [0, 1, 2].flatMap(k => [bayAt(1, k), bayAt(-1, k)]), ir = [sideAt(1), sideAt(-1)];
  const gb = [1, -1].map(sx => Object.assign(body(sx * 0.55, 1.82, 1.5), { bay: sx > 0 ? 0 : 1 }));
  await addPilots(model, [{ at: [0, 2.17, 5.27], lean: 6 }]);
  const jet = { gearRig: gear, surfaces: s, stores: new THREE.Group(),
    object, model, setPaint: async () => {},
    flareSpots: [{ p: [1.7, 1.75, -2.9], d: [0.35, -1, -0.1] }, { p: [-1.7, 1.75, -2.9], d: [-0.35, -1, -0.1] }],
    cg: CG.clone(), nozzles: nozzles.map(n => n.exit), plumeLen: 5.5, hazeBig: 1.4,
    rails: [...lng, ...ir], railKinds: [...lng.map(() => 'long'), 'ir', 'ir'],
    stations: { rails: ir, kinds: ['ir', 'ir'], special: { long: lng, gbomb: gb } },
    helmet: true, bayRig: bays,
    onLaunch(r) { const b = bays[r.bay]; if (b) { b.want = 1; b.until = clockT + 1.95; } },   // (its doors open for each launch, shutting 1.5 s after it)
    bayOpen(i) { return bays[i]?.k > 0.02; },
    bayReady(i) { return !bays[i] || bays[i].k > 0.9; },
    muzzles: [body(-1.42, 2.44, 1.75), body(-1.42, 2.44, 1.75)],
    contacts: {
      wheels: [body(1.72, 0.02, -1.39), body(-1.78, 0.02, -1.39), body(0, 0.02, 5.04)],
      airframe: [[body(0, 2.05, 9.9), 'nose'], [body(0, 1.08, 3.0)], [body(0, 1.08, 0.5)], [body(0, 1.5, -4.0)], [body(0.7, 1.8, -6.6), 'tail'], [body(-0.7, 1.8, -6.6), 'tail'], [body(0, 3.3, 5.5), 'canopy'],
        [body(2.9, 5.0, -6.0), 'finL'], [body(-2.9, 5.0, -6.0), 'finR'], [body(6.7, 1.8, -3.2), 'wingOuterL'], [body(-6.7, 1.8, -3.2), 'wingOuterR'], [body(4.3, 2.1, -7.8), 'stabL'], [body(-4.3, 2.1, -7.8), 'stabR']],
      wreck: [[body(0, 2.05, 9.9), 'nose'], [body(0, 1.2, 5.5)], [body(0, 1.08, 3.0)], [body(0, 1.08, 0.5)], [body(0, 1.5, -4.0)], [body(0.7, 1.8, -6.6), 'tail'], [body(-0.7, 1.8, -6.6), 'tail'], [body(0, 2.6, 0)],
        [body(0, 3.3, 5.5)], [body(2.9, 5.0, -6.0), 'finL'], [body(-2.9, 5.0, -6.0), 'finR'], [body(6.7, 1.8, -3.2), 'wingOuterL'], [body(-6.7, 1.8, -3.2), 'wingOuterR'],
        [body(3.4, 1.95, -2.0), 'wingInnerL'], [body(-3.4, 1.95, -2.0), 'wingInnerR'], [body(4.3, 2.1, -7.8), 'stabL'], [body(-4.3, 2.1, -7.8), 'stabR']],
    },
    fx: { wing: { x0: 2.2, x1: 6.3, y: 2.3, le: (x) => 3.4 - 0.881 * x, chord: 3.0, outerX: 4.53, amount: 1.15, span: 0.75, peel: 0.16 },
      lerx: { pts: [[1.95, 2.25, 4.4], [2.02, 2.27, 3.3], [2.08, 2.29, 2.4], [2.2, 2.3, 1.7]], rate: 130, len: 3.2, peel: 0.06 }, tips: [[6.75, 1.82, -3.4], [-6.75, 1.82, -3.4]],
      collar: { y: 2.1, z0: 2.6 }, contrail: [[NOZ.x, NOZ.y, -6.7], [-NOZ.x, NOZ.y, -6.7]] },
    animate(acReal, time = performance.now() / 1000) {
      const dt = lastT === null ? 1 / 60 : THREE.MathUtils.clamp(time - lastT, 0, 0.05); lastT = clockT = time;
      const V = viewerAnim, C = THREE.MathUtils.clamp, SS = THREE.MathUtils.smoothstep;
      if (V.active && V.cycle) {
        const t = performance.now() / 1000;
        V.pitch = Math.sin(t * 1.3); V.roll = Math.sin(t * 0.9 + 1); V.yaw = Math.sin(t * 1.1 + 2); V.airbrake = 0.5 + 0.5 * Math.sin(t * 0.5);
      }
      const ac = V.active ? { input: V, airbrake: V.airbrake, t: { aoa: V.aoa, ias: 100 }, gear: V.gear, engine: V.engine ?? acReal.engine } : acReal;
      const i = ac.input, SF = cfg.surfaces;
      const sp = V.active ? i.pitch : i.pitch > 0 ? i.pitch / stabFullUp : i.pitch / stabFullDown;
      const sv = C(sp, -1, 1) * (sp > 0 ? SF.stabUp : SF.stabDown), sr = (SF.stabRoll ?? 4) * i.roll;
      turn(s.stabL, ease('stabL', C(sv - sr, -SF.stabDown, SF.stabUp), dt, 18, 80) * DEG);
      turn(s.stabR, ease('stabR', C(sv + sr, -SF.stabDown, SF.stabUp), dt, 18, 80) * DEG);
      // (no airbrake of its own: the rudders toe in, the ailerons go up and the flaperons down, as on the real jet)
      const brake = ac.airbrake || 0, toe = brake * 24;
      turn(rudders[0], C(i.yaw * SF.rudder + toe, -30, 30) * DEG); turn(rudders[1], C(i.yaw * SF.rudder - toe, -30, 30) * DEG);
      const kt = (ac.t?.ias || 0) * 1.944, aoa = ac.t?.aoa || 0, gearK = ac.gear || 0;
      let k = SS(aoa, SF.flapAoA[0], SF.flapAoA[1]) * (1 - SS(kt, SF.flapKt[0], SF.flapKt[1]));
      if (gearK > 0.5) k = Math.max(k, kt < SF.landFlapKt[0] ? 1 : kt < SF.landFlapKt[1] ? 0.5 : 0);
      if (V.active) k = V.flaps ?? k;
      const rate = SF.flapRate / 60;
      flaps.le += C(SF.leFlap * k - flaps.le, -rate, rate); flaps.te += C(SF.teFlap * k - flaps.te, -rate, rate);
      for (const [, t] of extra) turn(t, flaps.le * DEG);
      for (const [sd, sgn] of [['L', -1], ['R', 1]]) {
        turn(s['flap' + sd], C(-flaps.te - brake * 18 + sgn * i.roll * SF.aileron, -SF.teFlap - 12, SF.teFlap) * DEG);
        turn(s['aileron' + sd], C(-flaps.te * 0.5 + brake * 22 + sgn * i.roll * SF.aileron, -SF.aileron - 5, SF.aileron + 5) * DEG);
      }
      // the nozzles: both flaps of each turn together, up or down (pitch; a little against each other for roll); wide at
      // idle and in burner, closed down at full dry power
      const ab = C(((ac.engine ?? 0) - 1) / 0.1, 0, 1), mil = C(ac.engine ?? 0, 0, 1);
      const want = 5 - 6 * SS(mil, 0.15, 1) + 8 * ab; open += C(want - open, -0.35, 0.35);
      for (const n of nozzles) {
        n.d = ease('n' + n.sx, C(sp * SF.vector - n.sx * i.roll * SF.vectorRoll, -SF.vector, SF.vector), dt, SF.vectorW, SF.vectorRate);
        n.up.rotation.x = (n.d + open) * DEG; n.lo.rotation.x = (n.d - open) * DEG; n.pv.rotation.x = n.d * 0.9 * DEG;
        n.f.update(mil, ab, time);
        const h = 1.05 + open * 0.045; n.f.group.scale.set(2.35, h, 1.4);
      }
      // gear: the doors open first, then the legs come down (the reverse going up)
      const gk = V.active ? (V.gear ?? 1) : (acReal.gear || 0), doorK = SS(gk, 0, 0.18), up = 1 - SS(gk, 0.16, 0.88);
      for (const t of gear.turns) t.t.rotation.z = t.a * (t.door ? 1 - doorK : up);
      nose.rotation.x = up * NOSE.fold * DEG; noseLow.position.y = NOSE.slide * SS(up, 0, 0.7);
      nose.visible = gk > 0.002;
      // the bay doors: snapping open for a launch, shutting after it; open in the shelter (ac.baysOpen)
      for (const b of bays) {
        if (b.want && time > b.until) b.want = 0;
        const w = V.active ? V.bays ?? b.k : Math.max(b.want, acReal.baysOpen ? 1 : 0);
        if (acReal.baysOpen && !V.active) b.k = 1; else if (dt > 0 || V.active) b.k += C(w - b.k, -0.05, 0.08);
        for (const d of b.turns) d.t.rotation.z = d.sgn * b.k * d.max * DEG;
        b.inside.visible = b.k > 0.01;
      }
      gunK += C((jet.gunFiring ? 1 : 0) - gunK, -0.03, 0.2);
      gunDoor.rotation.z = gunK * 100 * DEG; for (const m of gunIn) m.visible = gunK > 0.01;
      canopy.rotation.x = -(V.active ? V.canopy || 0 : acReal.canopy || 0) * 38 * DEG;
    },
  };
  return jet;
}
