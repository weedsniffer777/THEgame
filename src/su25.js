import * as THREE from 'three';
import { loadGltfJson } from './gltf.js';
import { splitAirframe, REGIONS, classify } from './damage.js';
import { tagTextures } from './paint.js';
import { viewerAnim } from './jet.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { pivotOn, ragged, pieces, subset } from './rig.js';
import { addPilots } from './pilot.js';

// The Su-25 ("SU-25" by manilov.ap, converted by tools/model/su25_pack.py: every moving thing a piece of its own, named),
// painted by tools/paint/su25_paint.py; no afterburner (it has none). Same interface as loadJet (jet.js).
// The stabilisers are fixed, the elevators hinge on them; the airbrakes are the rears of the wingtip pods, split into an
// upper and a lower petal; ten stations under the wing. Also the enemy's Attacker (main.js foeJet).
// Model space: +Z nose, +Y up, +X left wing (wheels on y = 0).
const CG = new THREE.Vector3(0, 1.85, -0.2), DEG = Math.PI / 180;
const body = (x, y, z) => new THREE.Vector3(x, y, z).sub(CG);
const V3 = (a, sx = 1) => new THREE.Vector3(a[0] * sx, a[1], a[2]);
REGIONS.su25 = { jag: 0.18, jagWings: true, noseZ: 5.0, tail: { z: -4.4 }, fin: { y: 2.95, z: -3.2 },
  outer: { x: 4.4, y: 2.6, z0: -4.2, z1: 1.4 }, inner: { x: 1.32, y: 2.6, z0: -3.2, z1: 1.4 } };

// the hinges, left side (two points along each; the right mirrored)
const HINGE = { FlapIn: [[1.194, 2.18, -1.593], [2.883, 2.09, -1.62]], FlapOut: [[2.888, 2.09, -1.62], [4.398, 2.011, -1.64]], Aileron: [[4.403, 2.02, -1.83], [6.464, 1.92, -1.956]],
  Elev: [[0.298, 2.482, -6.258], [2.367, 2.68, -6.255]], BrakeUp: [[6.702, 1.958, -2.057], [7.123, 1.958, -2.057]], BrakeLo: [[6.707, 1.925, -2.057], [7.122, 1.925, -2.057]] };
// the gear: each main leg folds forward about one hinge (at, its axis leant `yaw` off x) while the lower leg turns the
// wheel flat (twist about the leg's own line); the nose leg folds back into the bay behind it
const LEG = { at: [1.02, 1.13, -0.34], yaw: 15, twist: 90, wheel: [1.26, 0.405, -0.62] }, NOSE = { at: [0, 1.12, 3.1], fold: 90 };
// (the doors: a point on the hinge, its direction, degrees; `shut`: hanging open with the gear down, turned that far to
// close; `open`: shut whenever the gear is still, open only while it moves)
const DOORS = { MainDoorL: { at: [0.3343, 1.1059, -0.1088], ax: [0.0013, -0.0268, 0.9998], shut: 37.21 }, MainDoorR: { at: [-0.332, 1.1043, -0.1088], ax: [0.0034, -0.0413, 0.9998], shut: -36.94 },
  NoseDoor: { at: [0.2189, 0.8616, 3.0473], ax: [0.0067, -0.0219, 0.9998], shut: -104.74 }, NoseBay: { at: [0.19, 0.88, 2.3], ax: [0, 0, 1], open: 88 },
  BayDoorL: { at: [0.44, 0.945, 0.2], ax: [0, 0, 1], open: -78 }, BayDoorR: { at: [-0.44, 0.945, 0.2], ax: [0, 0, 1], open: 78 } };
// the nozzles: the middle of the left nacelle's open end
const NOZ = [0.82, 1.594, -4.0];
// the pylons, innermost first: x, underside, middle
const PYL = [[2.01, 1.86, 0.225], [2.96, 1.81, -0.12], [3.91, 1.78, -0.46], [4.86, 1.73, -0.795], [5.815, 1.77, -1.155]];
const std = (color, metalness, roughness, more) => new THREE.MeshStandardMaterial({ color, metalness, roughness, ...more });

export async function loadSu25(url, cfg) {
  const gltf = await loadGltfJson(url);
  tagTextures(gltf);
  const model = new THREE.Group(); gltf.scene.updateMatrixWorld(true);
  const M = {}, all = []; gltf.scene.traverse(o => { if (o.isMesh) all.push(o); });
  for (const o of all) { o.removeFromParent(); model.add(o); M[o.name] = o; }
  const skin = M.Hull.material; if (skin.map) skin.map.anisotropy = 4;
  // (the skin's back, seen inside the exhausts and through broken edges, is bare and dark)
  skin.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n if (!gl_FrontFacing) diffuseColor.rgb = vec3(0.012);'); };
  const two = { side: THREE.DoubleSide };
  const mats = { dark: std(0x17191a, 0.1, 0.8, two), hot: std(0x57504a, 0.75, 0.5, two), duct: std(0x5f686c, 0.1, 0.7, two), gear: std(0x9aa3a6, 0.25, 0.5, two), metal: std(0x3b3d40, 0.8, 0.42, two),
    pit: std(0x22272a, 0.1, 0.8, two), pitgrey: std(0x4d716c, 0.05, 0.75, two), red: std(0x7c2a22, 0.05, 0.6, two), rubber: std(0x131314, 0, 0.92), hub: std(0x2f6a45, 0.2, 0.55, two), green: std(0x3a6b4a, 0.1, 0.6, two),
    glass: std(0xb9cfd2, 0, 0.08, { transparent: true, opacity: 0.4, depthWrite: false }), lens: std(0x2b1a18, 0.2, 0.1), liner: std(0x6d8591, 0.04, 0.8, two),
    canopy: std(0x0b1012, 0, 0.03, { transparent: true, opacity: 0.26, envMapIntensity: 2, depthWrite: false }) };
  for (const n of ['BrakeUp2L_dark', 'BrakeUp2R_dark', 'BrakeLo2L_dark', 'BrakeLo2R_dark']) if (M[n]) { M[n].removeFromParent(); all.splice(all.indexOf(M[n]), 1); delete M[n]; }
  for (const o of all) { const k = o.name.split('_')[1]; if (k) o.material = mats[k]; if (o !== M.Hull) o.userData.noSplit = o.userData.noBulk = true; }

  // ---- the surfaces, each on its hinge
  const hang = (nm, sd, sx) => { const [a, b] = HINGE[nm].map(p => V3(p, sx)), ax = b.clone().sub(a).normalize(); if (ax.x < 0) ax.negate(); const t = pivotOn(model, a.lerp(b, 0.5), ax, M[nm + sd]); if (M[nm + sd + '_dark']) t.attach(M[nm + sd + '_dark']); return t; };
  const s = {}, extra = [], brakes = [], elev = {};
  for (const [sd, sx] of [['L', 1], ['R', -1]]) {
    s['flap' + sd] = hang('FlapIn', sd, sx); s['aileron' + sd] = hang('Aileron', sd, sx); extra.push(['wingInner' + sd, hang('FlapOut', sd, sx)]); elev[sd] = hang('Elev', sd, sx);
    brakes.push({ side: sd, up: 1, t: hang('BrakeUp', sd, sx) }, { side: sd, up: -1, t: hang('BrakeLo', sd, sx) });
    // (a stabiliser part: the fixed plate and its elevator)
    const P = new THREE.Group(); P.position.set(sx * 1.2, 2.5, -5.8); model.add(P); model.updateMatrixWorld(true); P.attach(M['Tail' + sd]); P.attach(elev[sd].parent); s['stab' + sd] = P;
  }
  // (the rudder in two: the small upper segment turns the other way, less far, against the roll the lower one's push up
  // there on the fin gives)
  const rp = pieces(M.Rudder.geometry), top = new THREE.Mesh(subset(M.Rudder.geometry, rp.filter(c => c.center.y > 4.36).flatMap(c => c.tris)), skin); top.userData.noSplit = top.userData.noBulk = true;
  M.Rudder.geometry = subset(M.Rudder.geometry, rp.filter(c => c.center.y <= 4.36).flatMap(c => c.tris));
  const rudderTop = pivotOn(model, new THREE.Vector3(0.002, 4.58, -5.645), new THREE.Vector3(0, 1, 0), top); extra.push(['fin', rudderTop]);
  s.rudder = pivotOn(model, new THREE.Vector3(0.002, 4, -5.645), new THREE.Vector3(0, 1, 0), M.Rudder); if (M.Rudder_dark) s.rudder.attach(M.Rudder_dark);

  // ---- canopy: hinged along the right-hand sill, it tilts over to the right
  const canopy = pivotOn(model, new THREE.Vector3(-0.54, 1.99, 3.3), new THREE.Vector3(0, 0, 1), M.CanFrame); canopy.attach(M.Canopy_canopy);

  // ---- the engines' nozzles, built in code (the source has bare tubes): a dark ring standing out of the nacelle, a
  // brighter lip and liner narrowing to it, and deep inside the turbine's face with the hollow exhaust cone on six struts
  M.Nozzle_hot.removeFromParent(); all.splice(all.indexOf(M.Nozzle_hot), 1);
  { const seg = 40, burnt = std(0x2b2725, 0.75, 0.5, two), lip = std(0x9b9186, 0.85, 0.34, two), soot = std(0x13110f, 0.5, 0.62, two);
    // (profiles: radius, metres aft of the nacelle's end)
    const lathe = (pts, mat, p) => { const g = new THREE.LatheGeometry(pts.map(([r, z]) => new THREE.Vector2(r, z)), seg); g.rotateX(-Math.PI / 2); const m = new THREE.Mesh(g, mat); m.userData.noSplit = m.userData.noBulk = true; p.add(m); };
    for (const sx of [1, -1]) {
      const n = new THREE.Group(); n.position.set(NOZ[0] * sx, NOZ[1], NOZ[2]);
      lathe([[0.346, -0.02], [0.331, -0.004], [0.331, 0.012], [0.341, 0.016], [0.336, 0.09], [0.322, 0.165], [0.315, 0.172]], burnt, n);   // the ring, a groove where it leaves the nacelle
      lathe([[0.315, 0.172], [0.303, 0.17], [0.297, 0.155], [0.298, 0.05], [0.306, -0.06]], lip, n);
      lathe([[0.306, -0.06], [0.322, -0.2], [0.326, -0.6], [0.1, -0.62]], soot, n);
      lathe([[0.185, -0.6], [0.178, -0.42], [0.14, -0.16], [0.104, -0.02]], burnt, n);
      lathe([[0.104, -0.02], [0.098, -0.012], [0.09, -0.02]], lip, n); lathe([[0.09, -0.02], [0.095, -0.2], [0, -0.22]], soot, n);
      const vanes = [], blades = [];
      for (let k = 0; k < 6; k++) { const g = new THREE.BoxGeometry(0.018, 0.17, 0.16); g.translate(0, 0.245, 0.36); g.rotateZ(k * Math.PI / 3 + 0.26); vanes.push(g); }
      for (let k = 0; k < 36; k++) { const g = new THREE.BoxGeometry(0.004, 0.14, 0.05); g.rotateY(0.6); g.translate(0, 0.255, 0.56); g.rotateZ(k * Math.PI / 18); blades.push(g); }
      for (const [g, m] of [[vanes, burnt], [blades, soot]]) { const o = new THREE.Mesh(mergeGeometries(g), m); o.userData.noSplit = o.userData.noBulk = true; n.add(o); }
      model.add(n);
    } }

  // ---- gear
  const gear = { doors: [], legs: [] }, plain = new THREE.MeshStandardMaterial().copy(skin); plain.onBeforeCompile = () => {}; plain.side = THREE.DoubleSide;   // (the doors: single sheets, painted both sides)
  for (const n in DOORS) if (M[n]) M[n].material = plain;
  for (const [n, d] of Object.entries(DOORS)) if (M[n]) gear.doors.push({ ...d, t: pivotOn(model, V3(d.at), V3(d.ax).normalize(), M[n]) });
  const X = new THREE.Vector3(1, 0, 0);
  for (const [sd, sx] of [['L', 1], ['R', -1]]) {
    const H = V3(LEG.at, sx), wheel = V3(LEG.wheel, sx), axis = new THREE.Vector3(Math.cos(LEG.yaw * DEG), 0, Math.sin(LEG.yaw * DEG) * sx), line = wheel.clone().setX(H.x).sub(H).normalize();
    const tw = new THREE.Object3D(); tw.position.copy(H); tw.quaternion.setFromUnitVectors(X, line); const twist = new THREE.Object3D(); tw.add(twist); model.add(tw); model.updateMatrixWorld(true);
    const upper = new THREE.Group(); model.add(upper);
    for (const o of all) { if (o.name.startsWith('MainLow' + sd)) twist.attach(o); else if (o.name.startsWith('MainLeg' + sd)) upper.add(o); }
    const turn = pivotOn(model, H, axis, tw); model.updateMatrixWorld(true); turn.attach(upper);
    gear.legs.push({ turn, max: 90, twist, twistMax: LEG.twist * sx, upper });
  }
  { const g = new THREE.Group(); model.add(g); for (const o of all) if (o.name.startsWith('NoseLeg_')) g.add(o); gear.legs.push({ turn: pivotOn(model, V3(NOSE.at), X, g), max: -NOSE.fold }); }

  // ---- the damage parts (ragged breaks: su25's damage lines cut into small cells the split hands to either side)
  { const R = REGIONS.su25; let g = M.Hull.geometry.index ? M.Hull.geometry.toNonIndexed() : M.Hull.geometry;
    for (const sx of [1, -1]) for (const x of [R.outer.x, R.inner.x]) g = ragged(g, 'x', sx * x, [['z', -3.2, 1.4, 0.28]]);
    for (const z of [R.noseZ, R.tail.z]) g = ragged(g, 'z', z, [['x', -1.0, 1.0, 0.25], ['y', 0.8, 3.0, 0.25]]);
    M.Hull.geometry = ragged(g, 'y', R.fin.y, [['z', -7.2, -3.0, 0.28]]); }
  model.userData.toughness = 2.2;                   // (armoured: parts and fuselage take ~2.2x the hits; collisions and hard
                                                    // landings it can survive scale with it too: weapons.js, ground.js)
  // (each surface goes onto its part with its hinge, the turning piece's parent: hung there by itself it would lose its
  // axis and swing about the jet's own x: the lower rudder used to)
  splitAirframe(model, { ...s, ...Object.fromEntries(['flapL', 'flapR', 'aileronL', 'aileronR', 'rudder'].map(k => [k, s[k].parent])) }, REGIONS.su25);
  model.updateMatrixWorld(true);
  const partObj = (n) => model.getObjectByName('part:' + n), on = (n, o) => { if (o) partObj(n)?.attach(o); };
  for (const [n, t] of extra) on(n, t.parent);
  for (const b of brakes) on('wingOuter' + b.side, b.t.parent);
  for (const sd of ['L', 'R']) {
    PYL.forEach(([x], k) => on((x > REGIONS.su25.outer.x ? 'wingOuter' : 'wingInner') + sd, M[`Pylon${k + 1}${sd}`])); on('wingOuter' + sd, M[`Lamp${sd}_glass`]);
    const r = M[`Rods${sd}_dark`]; if (r) for (const c of pieces(r.geometry)) { const m = new THREE.Mesh(subset(r.geometry, c.tris), r.material); m.userData.noSplit = m.userData.noBulk = true; model.add(m); on((Math.abs(c.center.x) > REGIONS.su25.outer.x ? 'wingOuter' : 'wingInner') + sd, m); } r?.removeFromParent();
  }
  on('fin', M.Damper_dark); on('nose', M.Laser_lens); on('nose', M.Guns_metal);
  model.traverse(o => { if (o.isMesh && o.material === skin) skin.side = THREE.DoubleSide; });

  // ---- the stations, ten in all: heat seekers on the outermost pylons (5) under a launch rail adapter; rocket pods on the
  // next three in (4-2), drop tanks on the innermost (1), only there to fill them; gun pods on the inner two (2, 1)
  const ADAPTER = { h: 0.11, len: 1.5 }, sides = (k, y = 0, z = 0) => [1, -1].map(sx => new THREE.Vector3(PYL[k][0] * sx, PYL[k][1] + y, PYL[k][2] + z));
  const railPts = sides(4, -ADAPTER.h - 0.065, 0.05), podPts = [3, 2, 1].flatMap(k => sides(k, -0.075)), gunPts = [1, 0].flatMap(k => sides(k, -0.075));
  // bombs (FAB-250 style, 24): a triple rack under each of the eight deep pylons (the drop tanks off), two bombs side by
  // side under its crossbar and one under them on its middle beam; dropped bottom ones first, outer pylons first,
  // alternating sides (weapons.js takes the stations in this order)
  const TRI = { r: 0.1625, dx: 0.21, bar: 0.06, gap: 0.008, dy: 0.34, aft: 0.17 };   // (aft: the lower bomb sits that much further back, and every other rack that much further forward, so the ringed tails clear each other)
  const triPylons = [3, 2, 1, 0].flatMap((p, k) => sides(p).map(at => ({ at, k })));
  const triAt = ({ at, k }) => { const y0 = at.y, yu = y0 + 0.01 - TRI.bar - TRI.gap - TRI.r, z = at.z + 0.05 + (k % 2 ? TRI.aft : 0); return { x: at.x, y0, yu, yl: yu - TRI.dy, z, zl: z - TRI.aft }; };
  const bombPts = [];
  for (const k of [0, 1, 2]) for (const c of triPylons) {
    const t = triAt(c), sx = Math.sign(c.at.x);
    bombPts.push(k === 0 ? new THREE.Vector3(t.x, t.yl, t.zl) : new THREE.Vector3(t.x + sx * (k === 1 ? 1 : -1) * TRI.dx, t.yu, t.z));
  }
  {
    const grey = std(0x7f9299, 0.15, 0.65), put = (m) => { model.add(m); model.updateMatrixWorld(true); on(classify(m.position, REGIONS.su25), m); };
    // (each adapter: a slim beam, its ends slanted, a rail along its foot for the missile's hooks)
    for (const at of sides(4, 0.005, 0.05)) {
      const L = ADAPTER.len, H = ADAPTER.h, sh = new THREE.Shape();   // the side profile (z along, y up), nose forward
      sh.moveTo(-L / 2, 0); sh.lineTo(L / 2 - 0.22, 0); sh.lineTo(L / 2, -H * 0.45); sh.lineTo(L / 2 - 0.05, -H); sh.lineTo(-L / 2 + 0.12, -H); sh.lineTo(-L / 2, -H * 0.4); sh.closePath();
      const geo = new THREE.ExtrudeGeometry(sh, { depth: 0.07, bevelEnabled: false }); geo.translate(0, 0, -0.035); geo.rotateY(-Math.PI / 2);   // (profile x -> z, extrusion -> x)
      const beam = new THREE.Mesh(geo, grey); beam.position.copy(at); beam.name = 'adapter';
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.025, L - 0.3), grey); rail.position.set(0, -H - 0.012, -0.05); beam.add(rail); put(beam);
    }
    // the triple bomb racks (only with bombs on): a crossbar under the pylon, a beam down its middle to the bottom bomb,
    // sway braces from the crossbar's ends onto the upper bombs' shoulders and from the beam's foot onto the bottom one's
    triPylons.forEach((c, j) => {
      const t = triAt(c), parts = [], R = TRI.r;
      const strut = (a, b) => { const d = new THREE.Vector3().subVectors(b, a), g = new THREE.CylinderGeometry(0.011, 0.011, d.length(), 6);
        g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize())); g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2); return g; };
      const top = 0.01, barY = top - TRI.bar / 2, yu = t.yu - t.y0, yl = t.yl - t.y0;
      parts.push(new THREE.BoxGeometry(2 * TRI.dx + 0.1, TRI.bar, 0.85).translate(0, barY, 0));
      parts.push(new THREE.BoxGeometry(0.06, (top - TRI.bar) - (yl + R + 0.006), 0.7).translate(0, ((top - TRI.bar) + (yl + R + 0.006)) / 2, -TRI.aft / 2));
      for (const z of [-0.22, 0.22]) for (const sx of [1, -1]) {
        const a = Math.PI * 40 / 180;
        parts.push(strut(new THREE.Vector3(sx * (TRI.dx + 0.05), top - TRI.bar, z), new THREE.Vector3(sx * (TRI.dx + R * Math.sin(a)), yu + R * Math.cos(a), z)));
        parts.push(strut(new THREE.Vector3(sx * 0.03, yl + R + 0.01, z - TRI.aft), new THREE.Vector3(sx * R * Math.sin(Math.PI / 4), yl + R * Math.cos(Math.PI / 4), z - TRI.aft)));
      }
      const m = new THREE.Mesh(mergeGeometries(parts.map(g => g.index ? g.toNonIndexed() : g).map(g => { for (const n of Object.keys(g.attributes)) if (n !== 'position' && n !== 'normal') g.deleteAttribute(n); return g; })), grey);
      // (in a group of its own, so the bake leaves it whole: emptied, the rack lets go of the pylon (weapons.js), and its
      // three bombs' stations say which: rackBombs, in bombPts' order)
      const r = new THREE.Group(); r.add(m); m.userData.noSplit = true;
      r.position.set(t.x, t.y0, t.z); r.name = 'bombRack'; r.userData.onlyWith = 'bomb250'; r.userData.noSplit = true; r.userData.rackBombs = [j, j + triPylons.length, j + 2 * triPylons.length];
      put(r);
    });
    const prof = []; const TL = 3.3, TR = 0.27;
    for (let k = 0; k <= 24; k++) { const t = k / 24, z = -TL / 2 + TL * t; const e = Math.min(t / 0.32, (1 - t) / 0.22, 1); prof.push(new THREE.Vector2(TR * Math.sqrt(Math.max(0, 1 - (1 - e) ** 2)) + 0.002, z)); }
    const tankGeo = new THREE.LatheGeometry(prof, 20); tankGeo.rotateX(Math.PI / 2); tankGeo.rotateY(Math.PI);   // (lathe's y -> the tank's length, along z)
    for (const at of sides(0, -TR + 0.02, -0.15)) {
      const t = new THREE.Mesh(tankGeo, grey); t.position.copy(at); t.name = 'droptank'; t.userData.droptank = true;
      for (const zb of [-0.45, 0.6]) { const band = new THREE.Mesh(new THREE.TorusGeometry(TR + 0.004, 0.008, 4, 24), grey); band.position.z = zb; t.add(band); }
      put(t);
    }
  }

  model.position.copy(CG).negate();
  const object = new THREE.Group().add(model), SFc = cfg.surfaces, rel = (l) => l.map(p => p.clone().sub(CG));
  const stabFullUp = Math.sin(SFc.stabFullAoA * DEG) * cfg.pitchStability / cfg.pitchControl;
  const stabFullDown = Math.sin(SFc.stabFullNegAoA * DEG) * cfg.pitchStability / cfg.pitchControl;
  let flapDeg = 0;
  await addPilots(model, [{ at: [0, 1.60, 3.34], lean: 8 }]);   // (the pilot in the seat: pilot.js)
  return { gearRig: gear, mslSet: 'east',
    object, model, setPaint: async () => {},
    cg: CG.clone(), nozzles: [body(NOZ[0], NOZ[1], -4.17), body(-NOZ[0], NOZ[1], -4.17)],
    // the flare dispensers: on top of the engine nacelles toward their aft end, throwing up and out
    flareSpots: [{ p: [0.85, 2.05, -3.0], d: [0.45, 1, -0.2] }, { p: [-0.85, 2.05, -3.0], d: [-0.45, 1, -0.2] }],
    rails: rel(railPts), podStations: rel(podPts),
    // what it carries (loadout.js arm): its fixed heat seekers; a special on the deep pylons (the drop tanks off for some)
    stations: { rails: rel(railPts), kinds: railPts.map(() => 'ir'), special: { rocket: rel(podPts), 'gunpod-twin': rel(gunPts), bomb250: rel(bombPts) },
      noTanks: ['gunpod-twin', 'bomb250'], bombType: 'fab250' },
    muzzles: [body(0.40, 0.95, 5.72), body(0.43, 0.95, 5.72)],                   // the twin 30 mm, low on the left of the nose
    contacts: {
      wheels: [body(1.26, 0.02, -0.62), body(-1.26, 0.02, -0.62), body(0, 0.02, 2.9)],
      airframe: [[body(0, 1.3, 6.8), 'nose'], [body(0, 0.86, 2.5)], [body(0, 0.86, 0.5)], [body(0, 1.1, -2.8)], [body(0, 2.1, -7.6), 'tail'], [body(0, 2.7, 3.4), 'canopy'],
        [body(0, 5.6, -6.4), 'fin'], [body(7.0, 1.85, -1.6), 'wingOuterL'], [body(-7.0, 1.85, -1.6), 'wingOuterR'], [body(2.4, 2.6, -6.2), 'stabL'], [body(-2.4, 2.6, -6.2), 'stabR']],
      wreck: [[body(0, 1.3, 6.8), 'nose'], [body(0, 0.86, 3.5)], [body(0, 2.1, -7.6), 'tail'], [body(0, 1.7, -5.2), 'tail'], [body(0, 0.86, 0.5)], [body(0, 1.0, -2.2)], [body(0, 2.75, -1.5)],
        [body(0, 2.7, 3.4)], [body(0, 5.6, -6.4), 'fin'], [body(7.0, 1.85, -1.6), 'wingOuterL'], [body(-7.0, 1.85, -1.6), 'wingOuterR'],
        [body(2.8, 1.95, -0.8), 'wingInnerL'], [body(-2.8, 1.95, -0.8), 'wingInnerR'], [body(2.4, 2.6, -6.2), 'stabL'], [body(-2.4, 2.6, -6.2), 'stabR']],
    },
    // where the effects come from (model space): wing vapour over the wing, vortices off the wingtip pods, the collar, the contrails
    fx: { wing: { x0: 1.45, x1: 6.4, y: 2.22, le: (x) => 0.78 - 0.337 * (x - 1.25), chord: 1.6, outerX: 4.4, amount: 1.4, span: 2.0, peel: 0.12, lead: 2.8 }, lerx: null, tips: [[7.0, 1.93, -2.7], [-7.0, 1.93, -2.7]],
      collar: { y: 1.9, z0: 2.4 }, contrail: [[0.82, 1.6, -4.4], [-0.82, 1.6, -4.4]] },
    animate(acReal, time = performance.now() / 1000) {
      const V = viewerAnim, SS = THREE.MathUtils.smoothstep, C = THREE.MathUtils.clamp;
      if (V.active && V.cycle) {
        const t = performance.now() / 1000;
        V.pitch = Math.sin(t * 1.3); V.roll = Math.sin(t * 0.9 + 1); V.yaw = Math.sin(t * 1.1 + 2); V.airbrake = 0.5 + 0.5 * Math.sin(t * 0.5);
      }
      const ac = V.active ? { input: V, airbrake: V.airbrake, t: { aoa: V.aoa, ias: 100 }, gear: V.gear } : acReal;
      const i = ac.input, SF = cfg.surfaces;
      s.aileronL.rotation.x = -i.roll * SF.aileron * DEG; s.aileronR.rotation.x = i.roll * SF.aileron * DEG;
      const sp = V.active ? i.pitch : i.pitch > 0 ? i.pitch / stabFullUp : i.pitch / stabFullDown;
      for (const e of [elev.L, elev.R]) e.rotation.x = C(sp, -1, 1) * (sp > 0 ? SF.stabUp : SF.stabDown) * DEG;
      s.rudder.rotation.x = i.yaw * SF.rudder * DEG; rudderTop.rotation.x = -i.yaw * SF.rudder * 0.7 * DEG;
      // flaps: out with angle of attack at lower speeds, and to their landing notches with the gear down (as the F-5's)
      const kt = (ac.t?.ias || 0) * 1.944, aoa = ac.t?.aoa || 0, gk = V.active ? (V.gear ?? 1) : (acReal.gear || 0);
      let k = SS(aoa, SF.flapAoA[0], SF.flapAoA[1]) * (1 - SS(kt, SF.flapKt[0], SF.flapKt[1]));
      if (gk > 0.5) k = Math.max(k, kt < SF.landFlapKt[0] ? 1 : kt < SF.landFlapKt[1] ? 0.5 : 0);
      if (V.active) k = V.flaps ?? k;
      flapDeg += C(SF.teFlap * k - flapDeg, -SF.flapRate / 60, SF.flapRate / 60);
      for (const f of [s.flapL, s.flapR, extra[0][1], extra[1][1]]) f.rotation.x = -flapDeg * DEG;
      // gear: the doors open first, then the legs come down (the reverse going up); the legs only move once the doors that
      // are open just for that are fully open, and are locked before those close
      const doorK = SS(gk, 0, 0.15), legK = SS(gk, 0.15, 0.85), transitK = SS(gk, 0.02, 0.14) * (1 - SS(gk, 0.86, 0.98));
      for (const l of gear.legs) {
        l.turn.rotation.x = -(1 - legK) * l.max * DEG; l.turn.visible = gk > 0.02;
        if (l.upper) l.upper.visible = legK > 0.25;   // (folded that far, the braces are inside the nacelle)
        if (l.twist) l.twist.rotation.x = (1 - SS(legK, 0.25, 0.9)) * l.twistMax * DEG;   // (turned flat early in the fold)
      }
      for (const d of gear.doors) d.t.rotation.x = (d.open ? d.open * transitK : d.shut * (1 - doorK)) * DEG;
      // (the wells' dark floors, seen through the shut doors' edges: skin-coloured once the gear is away)
      { const m = gk > 0.02 ? mats.dark : mats.liner; if (M.NoseWell_dark.material !== m) M.NoseWell_dark.material = M.Well_dark.material = m; }
      canopy.rotation.x = (V.active ? V.canopy || 0 : acReal.canopy || 0) * 70 * DEG;
      for (const b of brakes) b.t.rotation.x = b.up * (ac.airbrake || 0) * 52 * DEG;   // (the petals split, upper up and lower down)
    },
  };
}
