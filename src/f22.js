import * as THREE from 'three';
import { loadGltfJson } from './gltf.js';
import { splitAirframe, REGIONS, classify } from './damage.js';
import { tagTextures } from './paint.js';
import { viewerAnim, afterburner } from './jet.js';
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
  const gunDoor = new THREE.Object3D(); gunDoor.position.set(-1.69, 2.35, 0); model.add(gunDoor); model.updateMatrixWorld(true);
  for (const x of ['', '_bay']) if (M['GunDoor' + x]) gunDoor.attach(M['GunDoor' + x]);
  let gunK = 0;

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
    // (the flame, flattened as the nozzle is: wide and low)
    n.f = afterburner('spray', { width: 1.9, length: 1.3, gain: 1.6 }); n.f.group.position.z = -0.42; n.pv.add(n.f.group);
    n.exit = new THREE.Object3D(); n.exit.position.z = -0.9; n.pv.add(n.exit);
    nozzles.push(n);
  }

  // the canopy, one piece with its frame, on its back edge
  const canopy = new THREE.Object3D(); canopy.position.set(0, 2.76, 3.9); model.add(canopy); model.updateMatrixWorld(true); canopy.attach(M.Canopy_canopy); canopy.attach(M.CanFrame_dark);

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
    cg: CG.clone(), nozzles: nozzles.map(n => n.exit), plumeLen: 5.5, hazeBig: 1.4,
    rails: [...lng, ...ir], railKinds: [...lng.map(() => 'long'), 'ir', 'ir'],
    stations: { rails: ir, kinds: ['ir', 'ir'], special: { long: lng, heavy: lng } },
    helmet: true, bayRig: bays,
    onLaunch(r) { const b = bays[r.bay]; if (b) { b.want = 1; b.until = clockT + 1.95; } },   // (its doors open for each launch, shutting 1.5 s after it)
    bayOpen(i) { return bays[i]?.k > 0.02; },
    bayReady(i) { return !bays[i] || bays[i].k > 0.9; },
    muzzles: [body(-1.57, 2.45, 1.4), body(-1.57, 2.45, 1.4)],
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
      const want = 5 - 6 * SS(mil, 0.15, 1) + 8 * ab; open += C(want - open, -0.35, 0.35);
      for (const n of nozzles) {
        n.d = ease('n' + n.sx, C(sp * SF.vector - n.sx * i.roll * SF.vectorRoll, -SF.vector, SF.vector), dt, SF.vectorW, SF.vectorRate);
        n.up.rotation.x = (n.d + open) * DEG; n.lo.rotation.x = (n.d - open) * DEG; n.pv.rotation.x = n.d * 0.9 * DEG;
        n.f.update(mil, ab, time);
        const h = 1.05 + open * 0.045; n.f.group.scale.set(2.05, h * 0.92, 1.4);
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
      gunK += C((jet.gunFiring ? 1 : 0) - gunK, -0.03, 0.2);
      gunDoor.rotation.z = gunK * 100 * DEG;
      canopy.rotation.x = -(V.active ? V.canopy || 0 : acReal.canopy || 0) * 38 * DEG;
    },
  };
  return jet;
}
