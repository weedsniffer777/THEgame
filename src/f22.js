import { addStencils } from './stencils.js';
import { canopySeam } from './canopySeam.js';
import * as THREE from 'three';
import { loadGltfJson } from './gltf.js';
import { splitAirframe, REGIONS, classify } from './damage.js';
import { tagTextures } from './paint.js';
import { viewerAnim, clipGeometry, afterburner } from './jet.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { plume } from './plume.js';
import { pivotOn, ragged, pieces, subset } from './rig.js';
import { addPilots } from './pilot.js';

// The F-22 out of "FREE - Fighter Jet Collection - Low Poly" by bohmerang (CC-BY 4.0; converted by tools/model/f22_pack.py,
// painted by tools/paint/f22_paint.py). Same interface as loadJet (jet.js).
// The source models every moving thing as a piece of its own between real seams, named by the converter: flaps,
// tailplanes, rudders, the gear and its doors, the weapon bays with their insides and doors, the flat nozzles' petals
// (they turn together with the stick: thrust vectoring), the gun in its trough behind its door, the cockpit.
// A mesh called Piece_mat isn't painted skin: its plain material is made here.
// Model space: +Z nose, +Y up, +X left wing (wheels on y = 0); 18.9 m long, 13.5 m span.
const CG = new THREE.Vector3(0, 1.95, -0.6);
const body = (x, y, z) => new THREE.Vector3(x, y, z).sub(CG);
const DEG = Math.PI / 180, XA = new THREE.Vector3(1, 0, 0), ZA = new THREE.Vector3(0, 0, 1), V3 = (a, sx = 1) => new THREE.Vector3(a[0] * sx, a[1], a[2]);
REGIONS.f22 = { jag: 0.18, jagWings: false, noseZ: 7.35, tail: { z: -4.7 }, fin: { y: 2.74, z: -3.4, x: 1.0, twin: true },
  outer: { x: 4.49, y: 2.6, z0: -5.6, z1: -0.7 }, inner: { x: 1.95, y: 2.6, z0: -6.1, z1: 1.6 } };
// each flat nozzle, about its own centre line (|x| = cx): its petals' hinges
const NOZ = { x: 0.64, y: 2.04, z: -6.2, hz: -6.49, up: 2.455, lo: 1.625 };
// the hinges, measured off the model's own seams on the left side, a to b (outboard, or up)
const HINGE = {
  flap: [[2.2, 2.015, -5.06], [4.46, 2.063, -4.385]], aileron: [[4.54, 2.06, -4.735], [5.85, 2.01, -4.328]],
  leIn: [[2.475, 2.183, 0.136], [4.49, 2.066, -1.545]], leOut: [[4.49, 2.066, -1.545], [6.5, 1.95, -3.345]], rudder: [[1.655, 2.757, -6.405], [2.935, 5.09, -5.362]],
};
// the gear, solved offline: each door laid onto the modelled shut one (a point, the axis' lean off z, degrees to shut;
// f22_pack.py SHUT); each main leg folds whole about one hinge, turning a little about its own strut on the way, to lie
// inside its bay behind the shut doors; the nose leg folds forward, its lower part drawn up 11 cm
const DOORS = { MainDoor: [[2.505, 2.067, -2.22], [-0.0025, 0.0359], -75], StrutDoor: [[1.039, 1.203, -2.15], [0.0028, -0.0288], 110.4], NoseDoor: [[0.193, 1.408, 4.13], [0.0038, 0.0119], -39.6] };
const LEG = { at: [1.081, 1.218, -2.297], lean: [-0.11, 0.288], fold: 119.1, twist: 6.1, top: [1.22, 1.29, -1.9], foot: [1.35, 0.5, -2.15] };
const NOSE = { y: 1.442, z: 3.579, fold: -85.9, slide: 0.112, top: [0, 1.59, 3.62], foot: [0, 0.73, 3.78] };

const std = (color, metalness, roughness, more) => new THREE.MeshStandardMaterial({ color, metalness, roughness, ...more });

// The 20 mm rotary cannon in the right shoulder: our own, in a long trough under the source's door and a strip of skin
// ahead of it (cut out of the hull, riding the door): six barrels in a turning cluster with a clamp at the muzzle and
// one half way, the drum they turn in behind, tilted 5 deg up and just under the skin, so the rounds pass out over a
// ramp that climbs to the surface ahead of the muzzle. The door, with a thickness, ribs and two arms, flips up on its
// inboard edge.
const GUN = { x: -1.555, y: 2.352, z: 1.02, tilt: 5, x0: -1.69, x1: -1.41, z0: 0.29, z1: 1.16, z2: 2.0, y0: 2.2, hx: -1.4, hy: 2.505 };
const skinAt = (x, z) => 2.366 + (x - GUN.x0) * 0.475 - Math.max(0, z - 1.25) * 0.034;   // (the shoulder's skin, measured)
function cannon(model, M, mats) {
  const steel = std(0x44464a, 0.85, 0.34), dark = std(0x17181a, 0.3, 0.8), wall = std(0x8d9191, 0.15, 0.6, { side: THREE.DoubleSide });
  for (const n of ['Gun_metal', 'GunBay_dark']) if (M[n]) { M[n].removeFromParent(); delete M[n]; }
  const add = (geo, mat, p, to) => { const m = new THREE.Mesh(geo, mat); m.position.set(...p); m.userData.noSplit = true; to.add(m); return m; };
  const bay = new THREE.Group(); bay.name = 'gunBay'; model.add(bay);
  // the skin over the ramp, out of the hull
  const pl = (x, y, z, d) => new THREE.Plane(new THREE.Vector3(x, y, z), d); let lid = M.Hull.geometry.index ? M.Hull.geometry.toNonIndexed() : M.Hull.geometry; const rest = [];
  for (const q of [pl(1, 0, 0, -GUN.x0), pl(-1, 0, 0, GUN.x1), pl(0, 0, 1, -GUN.z1), pl(0, 0, -1, GUN.z2), pl(0, 1, 0, -2.3)]) { rest.push(clipGeometry(lid, q.clone().negate())); lid = clipGeometry(lid, q); }
  M.Hull.geometry = mergeGeometries(rest.filter(g => g.attributes.position.count));
  // (the trough: floor and ramp, two sides up to just under the skin, a back wall)
  const ramp = (z) => { const t = Math.min(1, Math.max(0, (z - 1.12) / (GUN.z2 - 1.12))); return GUN.y0 + (skinAt(GUN.x, GUN.z2) - 0.004 - GUN.y0) * t * (1.5 - 0.5 * t); };
  const quads = (list, mat) => { const P = []; for (const [a, b, c, d] of list) P.push(...a, ...b, ...c, ...a, ...c, ...d); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.computeVertexNormals(); return add(g, mat, [0, 0, 0], bay); };
  const zs = [GUN.z0, 0.7, 1.12, 1.24, 1.36, 1.48, 1.6, 1.72, 1.84, GUN.z2], fl = [], sd = [], { x0, x1 } = GUN;
  for (let k = 0; k + 1 < zs.length; k++) {
    const a = zs[k], b = zs[k + 1]; fl.push([[x0, ramp(a), a], [x0, ramp(b), b], [x1, ramp(b), b], [x1, ramp(a), a]]);
    for (const x of [x0, x1]) sd.push([[x, Math.min(ramp(a), skinAt(x, a)), a], [x, Math.min(ramp(b), skinAt(x, b)), b], [x, skinAt(x, b) - 0.002, b], [x, skinAt(x, a) - 0.002, a]]);
  }
  sd.push([[x0, GUN.y0, GUN.z0], [x1, GUN.y0, GUN.z0], [x1, skinAt(x1, GUN.z0), GUN.z0], [x0, skinAt(x0, GUN.z0), GUN.z0]]);
  quads(fl.slice(0, 2), dark); quads(fl.slice(2), std(0x6d6a66, 0.4, 0.55, { side: THREE.DoubleSide })); quads(sd, wall);   // (the ramp bare metal, browned by the blast)
  for (const z of [0.52, 0.74, 0.96]) for (const x of [x0 + 0.004, x1 - 0.004]) { const h = skinAt(x, z) - 0.02 - GUN.y0; add(new THREE.BoxGeometry(0.012, h, 0.018), wall, [x, GUN.y0 + h / 2, z], bay); }
  // the barrels, from the muzzle back
  const aim = new THREE.Group(); aim.position.set(GUN.x, GUN.y, GUN.z); aim.rotation.x = -GUN.tilt * DEG; bay.add(aim);
  const spin = new THREE.Group(); aim.add(spin);
  const L = GUN.z - GUN.z0 - 0.14, R = 0.036, tube = (r0, r1, len, seg = 12) => new THREE.CylinderGeometry(r1, r0, len, seg, 1).rotateX(Math.PI / 2);
  for (let k = 0; k < 6; k++) {
    const a = k * Math.PI / 3, x = Math.cos(a) * R, y = Math.sin(a) * R;
    add(tube(0.0145, 0.0125, L), steel, [x, y, -L / 2], spin); add(new THREE.CircleGeometry(0.0085, 12), dark, [x, y, 0.0008], spin);
  }
  add(tube(0.057, 0.057, 0.03, 24), steel, [0, 0, -0.05], spin); add(tube(0.055, 0.055, 0.025, 24), steel, [0, 0, -0.34], spin);
  add(tube(0.066, 0.061, 0.09, 24), steel, [0, 0, -L + 0.02], spin); add(tube(0.07, 0.07, 0.1, 24), dark, [0, 0, -L - 0.07], aim);
  // the door, on its inboard edge: the source's own, sunk 3-4 cm into the skin, its corners moved out to lie flush over
  // the whole opening (its paint with them); the strip ahead rides it
  const D = M.GunDoor, door = new THREE.Object3D(); door.position.set(GUN.hx, GUN.hy, 0); model.add(door); model.updateMatrixWorld(true);
  { const g = D.geometry = D.geometry.clone(), P = g.attributes.position = g.attributes.position.clone(), N = g.attributes.normal = g.attributes.normal.clone(), up = new THREE.Vector3(-0.475, 1, 0).normalize();
    for (let i = 0; i < P.count; i++) { const x = P.getX(i) < -1.555 ? -1.705 : GUN.hx, z = P.getZ(i) < 0.75 ? 0.265 : 1.235; P.setXYZ(i, x, skinAt(x, z) + 0.005, z); N.setXYZ(i, up.x, up.y, up.z); } }
  door.attach(D); if (M.GunDoor_bay) M.GunDoor_bay.removeFromParent();
  const lm = new THREE.Mesh(lid, M.Hull.material); lm.userData.noSplit = true; model.add(lm); model.updateMatrixWorld(true); door.attach(lm);
  { const P = [], q = (x, z) => [x - GUN.hx, skinAt(x, z) - 0.016 - GUN.hy, z], a = GUN.x0 + 0.004, b = GUN.x1 - 0.004; for (const [z, w] of [[0.32, 1.2], [1.2, GUN.z2 - 0.02]]) P.push(...q(a, z), ...q(b, z), ...q(b, w), ...q(a, z), ...q(b, w), ...q(a, w));
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.computeVertexNormals(); add(g, wall, [0, 0, 0], door); }
  for (const z of [0.42, 0.75, 1.08, 1.45, 1.85]) add(new THREE.BoxGeometry(0.2, 0.014, 0.02).rotateZ(Math.atan(0.475)), wall, [-1.555 - GUN.hx, skinAt(-1.555, z) - 0.024 - GUN.hy, z], door);
  const arms = [0.36, 1.14].map(z => { const a = new THREE.Group(); a.position.set(x1 - 0.015, GUN.y0 + 0.08, z); add(new THREE.CylinderGeometry(0.008, 0.008, 1, 8).translate(0, 0.5, 0), steel, [0, 0, 0], a); bay.add(a); return a; });
  const _p = new THREE.Vector3(); let sp = 0, an = 0;
  return { turn(k, dt, fire) {
    const e = k * k * (3 - 2 * k); door.rotation.z = -e * 112 * DEG; bay.visible = k > 0.002;
    if (dt > 0) { sp += Math.max(-60 * dt, Math.min(260 * dt, (fire ? 55 : 0) - sp)); an += sp * dt; spin.rotation.z = an; }
    // (each arm from the trough's edge to a lug on the door)
    for (const a of arms) { const c = Math.cos(door.rotation.z), s = Math.sin(door.rotation.z), lx = -0.09, ly = -0.06; _p.set(GUN.hx + lx * c - ly * s - a.position.x, GUN.hy + lx * s + ly * c - a.position.y, 0); a.scale.y = _p.length(); a.rotation.z = Math.atan2(-_p.x, _p.y); }
  } };
}

// where the service markings go: top [kind, x, z, degrees (0 reads from behind the jet, + turned along the left leading
// edge), size], x 0 once, else on both sides; side [kind, x, y, z, size, the way the skin faces]
const STENCILS = {
  top: [
    // (along the wings' leading edges, their flaps, the tailplanes)
    ['nostep', 2.75, -0.1, 42], ['nostep', 3.75, -1.0, 42], ['nostep', 4.75, -1.9, 42], ['nostep', 5.6, -2.65, 42], ['nostep', 2.9, -4.35, 14], ['nostep', 4.1, -4.1, 14], ['nostep', 5.3, -3.85, 14], ['nostep', 3.15, -6.8, 42], ['nostep', 3.6, -8.55, 12],
    ['nopush', 3.4, -4.62, 14], ['nopush', 5.0, -4.3, 14], ['nopush', 3.9, -8.15, 0],
    // (the walkway over the wing roots)
    ['line', 1.62, 0.95, 90], ['line', 1.62, -0.3, 90], ['line', 1.62, -1.55, 90], ['line', 1.62, -2.8, 90], ['line', 2.25, -1.55, 90], ['line', 2.25, -2.8, 90], ['walk', 1.93, -0.6, 90], ['walk', 1.93, -2.35, 90],
    // (the back: round the refuelling door, access panels, vents)
    ['guide', 0.24, -2.35, 90], ['guide', 0.24, -3.35, 90, 0.6], ['yellow', 0.19, -2.78], ['yellow', 0.19, -3.42], ['danger', 0, -3.72, 0, 0.8],
    ['fuel', 0.62, -0.62], ['red', 0.42, -0.6], ['latch', 0.68, 2.66], ['vent', 0.6, -2.0], ['hyd', 1.12, -3.6], ['blue', 0.93, -3.6], ['green', 1.02, 1.02], ['data', 0.98, -4.6], ['yellow', 0.78, -4.55],
    ['hoistpt', 0.95, 0.55], ['hoist', 0.95, 0.43], ['hoistpt', 0.72, -5.2], ['hoist', 0.72, -5.32], ['hyd', 1.2, 0.82], ['white', 0.62, 1.95], ['white', 1.2, 2.3], ['port', 0.45, -1.62], ['port', 1.05, -2.15], ['port', 0.5, 0.75],
    ['rivets', 0.31, 0.7, 90], ['rivets', 0.31, 1.95, 90], ['rivets', 0.31, -1.95, 90], ['rivets', 1.36, 1.1, 90], ['rivets', 1.36, -0.6, 90], ['rivets', 1.36, -2.05, 90], ['rivets', 1.36, -3.6, 90], ['rivets', 0.42, -4.4, 90],
    ['rivets', 0.7, -1.38], ['rivets', 0.7, -2.62], ['rivets', 0.7, 1.46], ['rivets', 0.7, -0.09],
    // (the wings: tank ports, tie-downs, dots by the panels)
    ['fuel', 2.75, -2.35], ['red', 2.52, -2.32], ['port', 3.1, -1.75], ['port', 3.9, -2.3], ['port', 4.8, -3.1], ['yellow', 3.45, -2.95], ['blue', 4.35, -3.55], ['green', 5.45, -3.2], ['red', 4.05, -3.3], ['hyd', 4.62, -3.45], ['data', 3.5, -3.35], ['white', 2.6, -3.7], ['yellow', 5.05, -2.55], ['latch', 2.42, -0.45, 42],
    ['rivets', 3.2, -0.75, 42], ['rivets', 4.1, -1.56, 42], ['rivets', 5.0, -2.37, 42], ['rivets', 3.0, -4.12, 14], ['rivets', 4.2, -3.87, 14], ['rivets', 5.4, -3.62, 14],
    ['green', 3.3, -7.3], ['blue', 4.4, -7.7], ['data', 3.0, -7.75], ['trired', 1.75, 2.75, 0, 1.1], ['danger', 1.72, 2.62, 0, 0.8],
    // (the nose)
    ['port', 0, 7.35], ['white', 0.24, 7.0], ['red', 0.34, 7.62], ['latch', 0.36, 7.22, 0, 0.8],
  ],
  side: [
    ['form', 3, 2.62, 7.45], ['tri', 3, 3.62, 5.95, 1, [1, 0.45, 0]], ['arrow', 3, 3.62, 5.74, 1, [1, 0.45, 0]], ['rescue', 3, 3.62, 5.48, 1, [1, 0.45, 0]], ['trired', 3, 3.62, 4.85, 1, [1, 0.45, 0]], ['data', 3, 3.62, 4.64, 1, [1, 0.45, 0]],
    ['yellow', 3, 2.4, 6.6], ['green', 3, 2.4, 6.45], ['red', 3, 2.45, 5.2], ['latch', 3, 2.45, 5.0], ['intake', 5, 2.4, 2.5], ['trired', 5, 2.55, 2.5], ['danger', 5, 2.28, 2.5],
    // (the fins: a formation strip, small print low down)
['form', 3.7, 3.85, -5.75, 0.95, [1, -0.35, 0]], ['nostep', 3.7, 2.75, -5.1, 1, [1, -0.35, 0]], ['data', 3.7, 2.75, -5.95, 1, [1, -0.35, 0]], ['blue', 3.7, 2.75, -5.7, 1, [1, -0.35, 0]], ['red', 3.7, 2.75, -6.2, 1, [1, -0.35, 0]],
  ],
};
export async function loadF22(url, cfg) {
  const gltf = await loadGltfJson(url);
  tagTextures(gltf);
  const model = new THREE.Group(); gltf.scene.updateMatrixWorld(true);
  const M = {}, all = [];
  gltf.scene.traverse(o => { if (o.isMesh) all.push(o); });
  for (const o of all) { o.removeFromParent(); model.add(o); M[o.name] = o; }
  const mat = M.Hull.material; if (mat.map) mat.map.anisotropy = 4;
  const mats = { dark: std(0x1a1b1d, 0, 0.85), bay: std(0xb4b8b8, 0.05, 0.5), edge: std(0x4a4d51, 0.3, 0.55), pit: std(0x24272a, 0, 0.85), seat: std(0x191b1d, 0, 0.9),
    white: std(0xc9cccd, 0.1, 0.45), metal: std(0x5d6064, 0.75, 0.4), rubber: std(0x101011, 0, 0.9), glass: std(0xcfe8dc, 0, 0.06, { transparent: true, opacity: 0.3, depthWrite: false }),
    // (the engines' insides and the ducts to them)
    hot: std(0x1b1713, 0.4, 0.7), duct: std(0x3a3c3e, 0, 0.75), screen: std(0x05140f, 0, 0.2, { emissive: 0x1d6b4a, emissiveIntensity: 0.35 }),
    // (a gold-tinted canopy, see-through)
    canopy: std(0xa85f1c, 0.75, 0.06, { transparent: true, opacity: 0.46, envMapIntensity: 1.7, depthWrite: false }) };
  for (const o of all) { const k = o.name.split('_')[1]; if (k) o.material = mats[k]; if (o !== M.Hull) o.userData.noSplit = o.userData.noBulk = true; }
  const put = (geo, m, parent = model) => { const ms = new THREE.Mesh(geo, m); ms.userData.noSplit = ms.userData.noBulk = true; parent.add(ms); return ms; };
  const group = (re) => all.filter(o => re.test(o.name));
  const s = {}, extra = [];

  // ---- the surfaces, each on its hinge (an 'edge' mesh, its inner side, rides along)
  const hang = (nm, [a, b], sx) => {
    const A = V3(a, sx), B = V3(b, sx), axis = B.clone().sub(A).normalize(); if (nm !== 'Rudder' && axis.x < 0) axis.negate();
    const full = nm + (sx > 0 ? 'L' : 'R'), t = pivotOn(model, A.lerp(B, 0.5), axis, M[full]); if (M[full + '_edge']) t.attach(M[full + '_edge']); return t;
  };
  for (const [sd, sx] of [['L', 1], ['R', -1]]) {
    s['flap' + sd] = hang('Flap', HINGE.flap, sx); s['aileron' + sd] = hang('Aileron', HINGE.aileron, sx);
    s['stab' + sd] = hang('Stab', [[1.95, 2.107, -6.5], [2.95, 2.107, -6.5]], sx);
    extra.push(['wingInner' + sd, hang('LeFlapIn', HINGE.leIn, sx)], ['wingOuter' + sd, hang('LeFlapOut', HINGE.leOut, sx)]);
  }
  const rudders = [1, -1].map(sx => hang('Rudder', HINGE.rudder, sx));
  s.rudder = rudders[0];

  // ---- weapon bays: two doors each, turning about their outer edges; 0 / 1 the main ones (left, right), 2 / 3 the side
  // ones, whose slope looks out along (0.825, -0.565). Their insides are one mesh, shown while any of them is open
  const bays = [];
  for (const kind of ['main', 'side']) for (const sx of [1, -1]) {
    const main = kind === 'main', sd = sx > 0 ? 'L' : 'R', w = main ? new THREE.Vector3(0, -1, 0) : new THREE.Vector3(0.825 * sx, -0.565, 0), turns = [];
    for (const [nm, x, y, max] of main ? [['BayIn', 0.012, 1.175, 88], ['BayOut', 1.035, 1.175, 95]] : [['SideLo', 1.333, 1.275, 100], ['SideHi', 1.715, 1.835, 100]]) {
      const t = new THREE.Object3D(); t.position.set(x * sx, y, 0); model.add(t); model.updateMatrixWorld(true);
      const free = new THREE.Box3().setFromObject(M[nm + sd]).getCenter(new THREE.Vector3()).sub(t.position).setZ(0);
      for (const k of ['', '_bay']) if (M[nm + sd + k]) t.attach(M[nm + sd + k]);
      turns.push({ t, sgn: Math.sign(new THREE.Vector3().crossVectors(ZA, free).dot(w)), max });   // (the way that swings its free edge out of the skin)
    }
    // (the doors' linings are put away while shut: at the seams they'd show as white slivers)
    bays.push({ turns, lining: (main ? ['BayIn', 'BayOut'] : ['SideLo', 'SideHi']).map(n => M[n + sd + '_bay']).filter(Boolean), k: 0, want: 0, until: 0 });
  }

  // ---- the gun, on the right shoulder, behind a door hinged on its outer edge
  const gun = cannon(model, M, mats);
  let gunK = 0, gunHold = 0;

  // ---- gear
  const gear = { turns: [], show: [] };
  for (const [nm, [at, [lx, ly], deg]] of Object.entries(DOORS)) for (const [sd, sx] of [['L', 1], ['R', -1]]) {
    const t = pivotOn(model, V3(at, sx), new THREE.Vector3(lx * sx, ly, 1).normalize(), M[nm + sd] || M[nm + sd + '_bay']);
    if (M[nm + sd] && M[nm + sd + '_bay']) t.attach(M[nm + sd + '_bay']);
    gear.turns.push({ t, a: deg * sx * DEG, door: true });
  }
  const gearIn = group(/^(GearBay|MainDoor.|StrutDoor.|NoseDoor.)_bay$/);
  const strut = (L, sx = 1) => V3(L.foot, sx).sub(V3(L.top, sx)).normalize();
  for (const [sd, sx] of [['L', 1], ['R', -1]]) {
    const leg = pivotOn(model, V3(LEG.at, sx), new THREE.Vector3(LEG.lean[0] * sx, LEG.lean[1], 1).normalize(), new THREE.Object3D());
    const tw = pivotOn(model, V3(LEG.top, sx), strut(LEG, sx), new THREE.Object3D()); leg.attach(tw.parent);
    for (const o of group(new RegExp('^Main(Leg|Wheel)' + sd))) tw.attach(o);
    gear.turns.push({ t: leg, a: LEG.fold * sx * DEG }, { t: tw, a: LEG.twist * sx * DEG }); gear.show.push(leg);
  }
  const nose = new THREE.Object3D(), noseLow = new THREE.Object3D(); nose.position.set(0, NOSE.y, NOSE.z); model.add(nose); nose.add(noseLow);
  const noseUp = strut(NOSE).multiplyScalar(-NOSE.slide);
  {
    // (its lower part, fork and wheel, a group of its own: it slides up the strut as the leg folds)
    const low = [], hi = [];
    for (const o of group(/^Nose(Leg|Wheel)_/)) {
      const g = o.geometry, l = [], h = []; for (const p of pieces(g)) (p.center.y < 1.08 ? l : h).push(...p.tris);
      for (const [list, into] of [[l, low], [h, hi]]) if (list.length) into.push(put(subset(g, list).toNonIndexed(), o.material));
      o.removeFromParent();
    }
    model.updateMatrixWorld(true); for (const m of low) noseLow.attach(m); for (const m of hi) nose.attach(m);
    gear.show.push(nose);
  }

  // ---- the nozzles: each side's upper and lower petals on their hinges
  const nozzles = [];
  for (const [sd, sx] of [['L', 1], ['R', -1]]) {
    const n = { sx, d: 0, all: new THREE.Object3D() }; n.all.position.x = sx * NOZ.x; model.add(n.all);
    n.up = new THREE.Object3D(); n.up.position.set(0, NOZ.up, NOZ.hz); n.lo = new THREE.Object3D(); n.lo.position.set(0, NOZ.lo, NOZ.hz); n.all.add(n.up, n.lo); model.updateMatrixWorld(true);
    for (const x of ['', '_hot']) { n.up.attach(M['NozUp' + sd + x]); n.lo.attach(M['NozLo' + sd + x]); }
    n.pv = new THREE.Object3D(); n.pv.position.set(0, NOZ.y, NOZ.z); n.all.add(n.pv);
    // (the flame: the burner's glow, flattened as the nozzle's slot is, with faint shock diamonds in it: plume.js)
    n.ab = afterburner('spray', { width: 1.9, length: 1.45, gain: 1.7, tint: 'hot', asp: [1, 0.5] }); for (const c of n.ab.group.children.slice(0, 2)) c.visible = false; n.ab.group.position.z = -0.42; n.pv.add(n.ab.group);
    n.f = plume({ w: 0.47, h: 0.17, len: 7.5, cells: 7, flat: 1, gain: 0.8, core: { w: 0.445, h: 0.2, at: 0.74 } }); n.f.group.position.z = -0.98; n.pv.add(n.f.group);
    n.exit = new THREE.Object3D(); n.exit.position.z = -0.9; n.pv.add(n.exit);
    nozzles.push(n);
  }

  // the canopy, one piece with its frame, on its back edge
  const canopy = new THREE.Object3D(); canopy.position.set(0, 2.76, 3.9); model.add(canopy); model.updateMatrixWorld(true); canopy.attach(M.Canopy_canopy); canopy.attach(M.CanFrame_dark);
  canopySeam(M.Canopy_canopy, { frame: 0x74787b, metal: 0.6, w: 0.058 });

  // ---- the skin: ragged breaks along the damage lines (rig.js)
  {
    const R = REGIONS.f22; let g = M.Hull.geometry.toNonIndexed();
    for (const sx of [1, -1]) for (const X of [R.outer.x, R.inner.x]) g = ragged(g, 'x', sx * X, [['z', -5.6, 2.0, 0.4]]);
    for (const Z of [R.noseZ, R.tail.z]) g = ragged(g, 'z', Z, [['x', -2.0, 2.0, 0.4], ['y', 1.2, 2.6, 0.35]]);
    g = ragged(g, 'y', R.fin.y, [['z', -7.6, -3.4, 0.4], ['x', -2.4, 2.4, 0.4]]);
    M.Hull.geometry = g;
  }
  model.userData.toughness = 1.7;
  splitAirframe(model, s, REGIONS.f22);
  model.updateMatrixWorld(true);
  const partObj = (n) => model.getObjectByName('part:' + n);
  for (const [part, t] of extra) partObj(part)?.attach(t.parent);
  for (const r of rudders) partObj(r.parent.getWorldPosition(new THREE.Vector3()).x > 0 ? 'finL' : 'finR')?.attach(r.parent);
  for (const n of nozzles) partObj('tail')?.attach(n.all);
  partObj('tail')?.attach(M.Hull_hot);
  for (const sd of ['L', 'R']) if (M['Light' + sd + '_glass']) partObj('wingOuter' + sd)?.attach(M['Light' + sd + '_glass']);
  model.traverse(o => { if (o.isMesh && !o.material.transparent) o.material.side = THREE.DoubleSide; });
  // ---- the small service markings (stencils.js), mostly on top, mirrored side to side (the words read the right way on both)
  {
    const skin = []; model.traverse(o => { if (o.isMesh && o.material === mat && o.visible) skin.push(o); });
    const L = [], T = (k, x, z, deg = 0, s = 1) => { const a = deg * DEG; for (const sx of x ? [1, -1] : [1]) L.push({ k, at: [x * sx, 6, z], n: [0, 1, 0], r: [-Math.cos(a), 0, -Math.sin(a) * sx], s }); };   // (deg 0 reads from behind the jet)
    const SD = (k, x, y, z, s = 1, n = [1, 0.25, 0]) => { for (const sx of [1, -1]) L.push({ k, at: [x * sx, y, z], n: [n[0] * sx, n[1], n[2]], r: [0, 0, -sx], s }); };
    for (const m of STENCILS.top) T(...m); for (const m of STENCILS.side) SD(...m);
    addStencils(model, skin, L);
  }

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

  // stations: three long-range missiles abreast in each main bay, a heat seeker in each side bay; or three heavy ones
  const bayAt = (sx, k) => Object.assign(body(sx * (0.25 + 0.29 * k), 1.385 + (k === 1 ? 0.03 : 0), 0.58 + (k === 1 ? 0.09 : -0.09)), { bay: sx > 0 ? 0 : 1 });
  const sideAt = (sx) => Object.assign(body(sx * 1.372, 1.66, 0.65), { bay: sx > 0 ? 2 : 3 });   // (against the bay's own launch rail)
  const lng = [0, 1, 2].flatMap(k => [bayAt(1, k), bayAt(-1, k)]), ir = [sideAt(1), sideAt(-1)];
  await addPilots(model, [{ at: [0, 2.44, 5.3], lean: 12 }]);
  const jet = { gearRig: gear, surfaces: s, stores: new THREE.Group(),
    object, model, setPaint: async () => {},
    flareSpots: [{ p: [1.7, 1.75, -2.9], d: [0.35, -1, -0.1] }, { p: [-1.7, 1.75, -2.9], d: [-0.35, -1, -0.1] }],
    cg: CG.clone(), nozzles: nozzles.map(n => n.exit), plumeLen: 1.5, hazeBig: 1.4,
    rails: [...lng, ...ir], railKinds: [...lng.map(() => 'long'), 'ir', 'ir'],
    stations: { rails: ir, kinds: ['ir', 'ir'], special: { long: lng, heavy: lng } },
    helmet: true, bayRig: bays,
    onLaunch(r) { const b = bays[r.bay]; if (b) { b.want = 1; b.until = clockT + 1.95; } },   // (its doors open for each launch, shutting 1.5 s after it)
    bayOpen(i) { return bays[i]?.k > 0.02; },
    bayReady(i) { return !bays[i] || bays[i].k > 0.9; },
    muzzles: [0, 1].map(() => body(GUN.x, GUN.y + 0.02, GUN.z + 0.12)),
    contacts: {
      wheels: [body(1.58, 0.02, -2.2), body(-1.58, 0.02, -2.2), body(0, 0.02, 3.83)],
      airframe: [[body(0, 1.95, 9.4), 'nose'], [body(0, 1.2, 3.0)], [body(0, 1.12, 0.5)], [body(0, 1.35, -4.0)], [body(0.64, 1.6, -7.0), 'tail'], [body(-0.64, 1.6, -7.0), 'tail'], [body(0, 3.3, 5.5), 'canopy'],
        [body(2.9, 5.1, -5.9), 'finL'], [body(-2.9, 5.1, -5.9), 'finR'], [body(6.7, 1.9, -3.6), 'wingOuterL'], [body(-6.7, 1.9, -3.6), 'wingOuterR'], [body(4.3, 2.1, -8.2), 'stabL'], [body(-4.3, 2.1, -8.2), 'stabR']],
      wreck: [[body(0, 1.95, 9.4), 'nose'], [body(0, 1.2, 5.5)], [body(0, 1.2, 3.0)], [body(0, 1.12, 0.5)], [body(0, 1.35, -4.0)], [body(0.64, 1.6, -7.0), 'tail'], [body(-0.64, 1.6, -7.0), 'tail'], [body(0, 2.6, 0)],
        [body(0, 3.3, 5.5)], [body(2.9, 5.1, -5.9), 'finL'], [body(-2.9, 5.1, -5.9), 'finR'], [body(6.7, 1.9, -3.6), 'wingOuterL'], [body(-6.7, 1.9, -3.6), 'wingOuterR'],
        [body(3.4, 1.95, -2.0), 'wingInnerL'], [body(-3.4, 1.95, -2.0), 'wingInnerR'], [body(4.3, 2.1, -8.2), 'stabL'], [body(-4.3, 2.1, -8.2), 'stabR']],
    },
    fx: { wing: { x0: 2.2, x1: 6.3, y: 2.3, le: (x) => 2.92 - 0.897 * x, chord: 3.0, outerX: 4.49, amount: 1.15, span: 0.75, peel: 0.16 },
      lerx: { pts: [[1.55, 2.2, 4.0], [1.72, 2.24, 2.9], [1.85, 2.27, 1.9], [2.1, 2.27, 1.1]], rate: 130, len: 3.2, peel: 0.06 }, tips: [[6.75, 1.93, -3.7], [-6.75, 1.93, -3.7]],
      collar: { y: 2.1, z0: 2.6 }, contrail: [[NOZ.x, NOZ.y, -7.1], [-NOZ.x, NOZ.y, -7.1]] },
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
      const want = 17 - 18 * SS(mil, 0.12, 0.95) + 14 * ab; open += C(want - open, -0.5, 0.5);   // (standing wide open at idle, closed down at full dry power, open again in burner)
      for (const n of nozzles) {
        n.d = ease('n' + n.sx, C(sp * SF.vector - n.sx * i.roll * SF.vectorRoll, -SF.vector, SF.vector), dt, SF.vectorW, SF.vectorRate);
        n.up.rotation.x = (n.d + open) * DEG; n.lo.rotation.x = (n.d - open) * DEG; n.pv.rotation.x = n.d * 0.9 * DEG;
        n.ab.update(mil, ab, time); n.f.update(mil, ab, time, 0.85 + open * 0.035);
      }
      // gear: the doors open first, then the legs come down (the reverse going up)
      const gk = V.active ? (V.gear ?? 1) : (acReal.gear || 0), doorK = SS(gk, 0, 0.18), up = 1 - SS(gk, 0.16, 0.88);
      for (const t of gear.turns) t.t.rotation.x = t.a * (t.door ? 1 - doorK : up);
      nose.rotation.x = up * NOSE.fold * DEG; noseLow.position.copy(noseUp).multiplyScalar(SS(up, 0, 0.7));
      for (const o of gear.show) o.visible = gk > 0.002; for (const o of gearIn) o.visible = gk > 0.002;
      // the bay doors: snapping open for a launch, shutting after it; open in the shelter (ac.baysOpen)
      for (const b of bays) {
        if (b.want && time > b.until) b.want = 0;
        const w = V.active ? V.bays ?? b.k : Math.max(b.want, acReal.baysOpen ? 1 : 0);
        if (acReal.baysOpen && !V.active) b.k = 1; else if (dt > 0 || V.active) b.k += C(w - b.k, -0.05, 0.08);
        for (const d of b.turns) d.t.rotation.z = d.sgn * b.k * d.max * DEG;
      }
      M.WpnBay_bay.visible = bays.some(b => b.k > 0.01); for (const b of bays) for (const o of b.lining) o.visible = b.k > 0.01;
      // (the gun's door flips up as it starts firing and drops shut half a second after; the barrels spin up and run down)
      if (jet.gunFiring) gunHold = time + 0.5;
      const gw = V.active ? V.gunDoor ?? 0 : time < gunHold ? 1 : 0; if (dt > 0 || V.active) gunK += C(gw - gunK, -7 * dt, V.active ? 1 : 14 * dt);
      gun.turn(gunK, dt, jet.gunFiring || (V.active && gw > 0.5));
      canopy.rotation.x = -(V.active ? V.canopy || 0 : acReal.canopy || 0) * 38 * DEG;
    },
  };
  return jet;
}
