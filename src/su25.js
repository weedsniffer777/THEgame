import * as THREE from 'three';
import { loadGltfJson } from './gltf.js';
import { splitAirframe, REGIONS, classify } from './damage.js';
import { tagTextures } from './paint.js';
import { viewerAnim, clipGeometry } from './jet.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { pieces, subset, hingeOf, pivotOn, ragged } from './rig.js';
import { addPilots } from './pilot.js';

// The Su-25 (second player jet; dev kit only for now): the airframe as modelled (gear down for now), split into damage
// parts, no afterburner (it has none). Same interface as loadJet (jet.js).
// The model's surfaces are separate pieces of its one mesh: they're picked out by where they sit and hung on hinges
// along their own front edges: ailerons, inner and outer flaps, elevators (the stabilisers are fixed), the lower rudder,
// and the airbrakes (the rear of each wingtip pod splits into an upper and a lower petal).
// The source is built at about twice real size with its nose toward -Z: scaled and turned round here.
// Model space: +Z nose, +Y up, +X left wing (wheels on y = 0).
const CG = new THREE.Vector3(0, 1.9, -0.7);
const body = (x, y, z) => new THREE.Vector3(x, y, z).sub(CG);
REGIONS.su25 = { jag: 0.18, jagWings: true, noseZ: 4.0, tail: { z: -4.7 }, stab: { x: 0.45, y: 1.7, z: -5.2, yMax: 3.0 }, fin: { y: 3.0, z: -4.6 },
  outer: { x: 3.6, y: 2.6, z0: -4.2, z1: 1.4 }, inner: { x: 1.65, y: 2.6, z0: -4.2, z1: 1.4 } };   // (wing regions reach the pods' tails and the pylons' fronts)

export async function loadSu25(url, cfg) {
  const gltf = await loadGltfJson(url);
  tagTextures(gltf);
  const model = new THREE.Group();
  gltf.scene.rotation.y = Math.PI; gltf.scene.scale.setScalar(0.484);
  model.add(gltf.scene); model.updateMatrixWorld(true);
  model.traverse(o => {
    if (!o.isMesh) return;
    if (o.material.map) o.material.map.anisotropy = 4;
    if (o.material.name === 'Glass') { o.material = new THREE.MeshStandardMaterial({ color: 0x0a0c0e, metalness: 0, roughness: 0.03, transparent: true, opacity: 0.28, envMapIntensity: 2.2, depthWrite: false }); o.userData.noSplit = true; }
  });
  // into model space: the airframe mesh baked flat under the model
  let hull = null; model.traverse(o => { if (o.isMesh && o.material.name !== 'Glass' && (!hull || o.geometry.index.count > hull.geometry.index.count)) hull = o; });
  { const g = hull.geometry.clone(); g.applyMatrix4(hull.matrixWorld); hull.geometry = g; hull.removeFromParent(); hull.position.set(0, 0, 0); hull.rotation.set(0, 0, 0); hull.scale.set(1, 1, 1); model.add(hull); }
  let glassMesh = null; model.traverse(o => { if (o.isMesh && o !== hull && o.userData.noSplit) glassMesh = o; });
  if (glassMesh) { const gg = glassMesh.geometry.clone(); gg.applyMatrix4(glassMesh.matrixWorld); glassMesh.geometry = gg; glassMesh.removeFromParent(); glassMesh.position.set(0, 0, 0); glassMesh.rotation.set(0, 0, 0); glassMesh.scale.set(1, 1, 1); model.add(glassMesh); }
  // the surfaces: pieces of the mesh picked out by size and place (measured), each taken out of the skin onto its hinge
  const g = hull.geometry, comps = pieces(g), taken = new Set(), s = {}, extra = [];
  const pick = (test) => comps.filter(c => !taken.has(c) && test(c, Math.abs(c.center.x), c.box.max.x - c.box.min.x));
  const take = (name, c, along = 'x') => {
    taken.add(c);
    const mesh = new THREE.Mesh(subset(g, c.tris), hull.material); mesh.userData.noSplit = true; mesh.name = name;
    const h = hingeOf(g, c.tris, along);
    return pivotOn(model, h.at, h.axis, mesh);
  };
  const side = (c) => c.center.x > 0 ? 'L' : 'R', elevComps = {}, brakeComps = [];
  for (const c of pick((c, ax, w) => c.tris.length > 90 && ax > 4.3 && ax < 6.6 && c.center.z < -2.3 && c.center.z > -3.1 && w > 1.5)) s['aileron' + side(c)] = take('aileron', c);
  for (const c of pick((c, ax, w) => c.tris.length > 40 && ax > 2.8 && ax < 4.4 && c.center.z < -2.3 && c.center.z > -3.1 && w > 1.3)) extra.push(['flapOuter' + side(c), take('flapOuter', c)]);
  for (const c of pick((c, ax, w) => c.tris.length > 20 && ax > 1.3 && ax < 2.8 && c.center.z < -2.3 && c.center.z > -3.1 && w > 1.2)) s['flap' + side(c)] = take('flap', c);
  for (const c of pick((c, ax, w) => c.tris.length > 150 && ax > 0.25 && ax < 2.4 && c.center.z < -6.5 && w > 1.8)) { elevComps[side(c)] = c; s['stab' + side(c)] = take('elevator', c); }
  for (const c of pick((c, ax) => c.tris.length > 140 && c.tris.length < 175 && ax < 0.06 && c.center.z < -6 && c.center.y > 2.5 && c.center.y < 3.3)) s.rudder = take('rudder', c, 'y');
  const brakes = [];
  for (const sd of ['L', 'R']) {
    const pair = pick((c, ax) => c.tris.length > 90 && c.tris.length < 115 && ax > 6.7 && c.center.z < -2.7 && c.center.z > -3.5 && side(c) === sd).sort((a, b) => b.center.y - a.center.y);
    pair.forEach((c, k) => { const t = take('airbrake', c); brakes.push({ t, up: k === 0 ? 1 : -1, side: sd }); brakeComps.push([c, t]); });
  }
  // what's left: the skin (by far the biggest piece) is cut up for the damage parts; everything else (pylons, fairings,
  // the fixed stabilisers, pod and gear bits) stays whole and rides whichever part it sits on
  const rest = comps.filter(c => !taken.has(c)).sort((a, b) => b.tris.length - a.tris.length);
  const skin = rest[0], bits = rest.slice(1);
  // small pieces that belong to a moving surface ride its hinge: each elevator's trim tab and tip fairing (on its
  // trailing edge / outer end), and the rods at the back of each airbrake petal (with the petal at the same height)
  {
    const ride = (c, turn) => { const m = new THREE.Mesh(subset(g, c.tris), hull.material); m.userData.noSplit = m.userData.noBulk = true; model.add(m); model.updateMatrixWorld(true); turn.attach(m); bits.splice(bits.indexOf(c), 1); };
    for (const sd of ['L', 'R']) {
      const e = elevComps[sd]; if (!e) continue;
      const near = e.box.clone().expandByScalar(0.06);
      for (const c of bits.slice()) if (c.tris.length < 60 && side(c) === sd && near.intersectsBox(c.box) && c.center.z < e.box.max.z - 0.1) ride(c, s['stab' + sd]);
    }
    if (s.rudder) for (const c of bits.slice()) {
      const w = c.box.max.x - c.box.min.x;
      if (c.tris.length < 100 && w < 0.1 && Math.abs(c.center.x) < 0.06 && c.center.z > -7.05 && c.center.z < -6.2 && c.center.y > 2.4 && c.center.y < 3.9) ride(c, s.rudder);   // (upper segment, cap, trim tabs)
    }
    for (const c of bits.slice()) {
      if (c.tris.length >= 30 || Math.abs(c.center.x) < 6.7 || c.box.max.z > -3.35 || c.box.min.z < -3.9) continue;
      const mine = brakeComps.filter(([b]) => side(b) === side(c)).sort((a, b) => Math.abs(a[0].center.y - c.center.y) - Math.abs(b[0].center.y - c.center.y))[0];
      if (mine) ride(c, mine[1]);
    }
  }
  // the stations, ten in all (1 outermost on the left wing ... 10 on the right): 1 / 10 the short semi-rails out at ~5.1 m,
  // each with a launch rail adapter under it carrying a missile; 2-4 / 7-9 the outer three deep pylons a side, rocket
  // pods; 5 / 6 the innermost, drop tanks (only there to fill them: they don't drop, and aren't part of the loadout)
  // the pylons (thin vertical blades under the wing)
  const pylons = bits.filter(c => c.tris.length >= 50 && c.tris.length <= 70 && c.box.max.x - c.box.min.x < 0.12 && Math.abs(c.center.x) > 1.9 && c.box.max.y - c.box.min.y > 0.25 && c.box.max.y - c.box.min.y < 0.45)   // (deep blades: not the short rail out at ~5.1 m)
    .sort((a, b) => Math.abs(b.center.x) - Math.abs(a.center.x));
  const station = (c) => new THREE.Vector3(c.center.x, c.box.min.y - 0.075, c.center.z);     // hung just under the pylon
  const bySide = (sx) => pylons.filter(c => Math.sign(c.center.x) === sx);
  const semis = bits.filter(c => c.tris.length >= 45 && c.tris.length <= 75 && Math.abs(c.center.x) > 4.8 && Math.abs(c.center.x) < 5.5 && c.box.max.y - c.box.min.y < 0.2 && c.box.max.z - c.box.min.z > 1.0);
  const ADAPTER = { h: 0.11, len: 1.5 };   // the launch rail adapter under each semi-rail: its depth and length (m)
  const railPts = semis.map(c => new THREE.Vector3(c.center.x, c.box.min.y - ADAPTER.h - 0.065, c.center.z + 0.05));   // (its heat seeker, 0.06 m in radius, just under the adapter)
  const tankPts = [3].flatMap(k => [bySide(1)[k], bySide(-1)[k]]).filter(Boolean);
  const podPts = [0, 1, 2].flatMap(k => [bySide(1)[k], bySide(-1)[k]]).filter(Boolean).map(station);
  const gunPts = [2, 3].flatMap(k => [bySide(1)[k], bySide(-1)[k]]).filter(Boolean).map(station);   // (gun pods: the two inner pairs, 4-5 / 6-7, in the tanks' place)
  // bombs (FAB-250 style, 24): a triple rack under each of the eight deep pylons (the drop tanks off), two bombs side by
  // side under its crossbar and one under them on its middle beam; dropped bottom ones first, outer pylons first,
  // alternating sides (weapons.js takes the stations in this order)
  const TRI = { r: 0.1625, dx: 0.21, bar: 0.06, gap: 0.008, dy: 0.34, aft: 0.17 };   // (aft: the lower bomb sits that much further back, and every other rack that much further forward, so the ringed tails clear each other)
  const triPylons = [0, 1, 2, 3].flatMap(k => [bySide(1)[k], bySide(-1)[k]].filter(Boolean).map(c => ({ c, k })));
  const triAt = ({ c, k }) => { const y0 = c.box.min.y, yu = y0 + 0.01 - TRI.bar - TRI.gap - TRI.r, z = c.center.z + 0.05 + (k % 2 ? TRI.aft : 0); return { x: c.center.x, y0, yu, yl: yu - TRI.dy, z, zl: z - TRI.aft }; };
  const bombPts = [];
  for (const k of [0, 1, 2]) for (const c of triPylons) {
    const t = triAt(c), sx = Math.sign(c.c.center.x);
    bombPts.push(k === 0 ? new THREE.Vector3(t.x, t.yl, t.zl) : new THREE.Vector3(t.x + sx * (k === 1 ? 1 : -1) * TRI.dx, t.yu, t.z));
  }
  // ---- canopy: its frame pieces and the glass aft of the windscreen, hinged along the right-hand sill (the pilot's
  // right, -X): it tilts over to the right, the way in being from the left
  // (the moving canopy is placed from its glass, which is always there: the glass aft of the windscreen, and whatever
  // frame pieces sit right round it)
  const canopyMeshes = [];
  const cbox = new THREE.Box3();
  if (glassMesh) {
    const cut = clipGeometry(glassMesh.geometry, new THREE.Plane(new THREE.Vector3(0, 0, -1), 3.12));   // (z <= 3.12)
    glassMesh.geometry = clipGeometry(glassMesh.geometry, new THREE.Plane(new THREE.Vector3(0, 0, 1), -3.12));
    cut.computeBoundingBox(); cbox.copy(cut.boundingBox);
    canopyMeshes.push(new THREE.Mesh(cut, glassMesh.material));
  }
  const near = cbox.clone().expandByScalar(0.06);
  const canopyFrame = cbox.isEmpty() ? [] : bits.filter(c => c.tris.length <= 120 && c.center.y > 2.3 && near.containsPoint(c.center) && near.intersectsBox(c.box) && c.box.min.z > cbox.min.z - 0.06 && c.box.max.z < cbox.max.z + 0.06);
  for (const c of canopyFrame) canopyMeshes.push(new THREE.Mesh(subset(g, c.tris), hull.material));
  const canopy = pivotOn(model, cbox.isEmpty() ? new THREE.Vector3(-0.45, 2.4, 2.7) : new THREE.Vector3(cbox.min.x, cbox.min.y, (cbox.min.z + cbox.max.z) / 2), new THREE.Vector3(0, 0, 1), canopyMeshes[0] || new THREE.Object3D());
  for (const m of canopyMeshes.slice(1)) { model.add(m); model.updateMatrixWorld(true); canopy.attach(m); }
  for (const m of canopyMeshes) m.userData.noSplit = m.userData.noBulk = true;

  // ---- gear (modelled down): the main legs fold forward into the nacelles, the nose leg forward into the nose; the
  // doors hanging beside them close flush once the legs are up; the big forward nose door (closed in the skin when the
  // gear is down) is cut out of the skin and swings open only while the gear is moving
  const inGear = (c) => (c.box.max.y < 1.5 && Math.abs(c.center.x) > 0.25 && Math.abs(c.center.x) < 1.5 && c.center.z > -1.7 && c.center.z < 0.35) || (c.box.max.y < 1.8 && c.box.min.y < 1.2 && Math.abs(c.center.x) < 0.3 && c.center.z > 1.6 && c.center.z < 3.2)
    || (c.tris.length < 20 && c.box.max.x - c.box.min.x > 0.5 && Math.abs(c.center.x) < 0.05 && Math.abs(c.center.z - 2.39) < 0.1 && c.center.y > 1.5 && c.center.y < 1.75);   // (and the cross bar at the top of the nose strut)   // (the nose leg's upper strut reaches up into the nose)
  const gearComps = bits.filter(c => inGear(c) && !pylons.includes(c));
  const isDoor = (c) => { const sz = c.box.getSize(new THREE.Vector3()); return c.tris.length < 130 && Math.min(sz.x, sz.y, sz.z) < 0.06 && Math.max(sz.x, sz.y, sz.z) > 0.45; };
  const vertsOf = (c) => { const pos = g.attributes.position, idx = g.index.array, out = []; for (const t of c.tris) for (let k = 0; k < 3; k++) out.push(new THREE.Vector3().fromBufferAttribute(pos, idx[3 * t + k])); return out; };
  const gearRig = { legs: [], doors: [], noseDoor: null };
  // the main bays' doors (hanging open as modelled, curved so no simple thinness test finds them): per bay a long
  // outboard one and two inboard ones (front and rear), picked by size
  const isPlate = (c) => [92, 88, 72].includes(c.tris.length) && c.box.max.z - c.box.min.z > 0.7;
  const groups = [['L', (c) => c.center.x > 0.25 && c.center.z < 0.35, 0.78, isPlate], ['R', (c) => c.center.x < -0.25 && c.center.z < 0.35, -0.78, isPlate], ['N', (c) => Math.abs(c.center.x) < 0.3 && c.center.z > 1.8, 0, isDoor]];
  for (const [nm, test, cx, doorTest] of groups) {
    const mine = gearComps.filter(test); if (!mine.length) continue;
    const legs = mine.filter(c => !doorTest(c)), doors = mine.filter(doorTest);
    // folding: the leg swings forward 90 degrees about a hinge chosen (searched) so the wheel comes to rest at a
    // measured spot inside: the main wheels lying flat in their bays (the leg also turns 90 degrees about its own
    // axis), the nose wheel under the cockpit floor
    const strut = legs.slice().sort((a, b) => (b.box.max.y - b.box.min.y) - (a.box.max.y - a.box.min.y))[0];
    const topVs = vertsOf(strut).filter(v => v.y > strut.box.max.y - 0.04), top = topVs.reduce((s, v) => s.add(v), new THREE.Vector3()).divideScalar(topVs.length);
    const legMesh = new THREE.Mesh(subset(g, legs.flatMap(c => c.tris)), hull.material); legMesh.userData.noSplit = legMesh.userData.noBulk = true;
    const wheel = legs.slice().sort((a, b) => b.tris.length - a.tris.length)[0].center;
    const main = nm !== 'N', sx = Math.sign(cx) || 1, R90 = Math.PI / 2;
    const target = main ? new THREE.Vector3(sx * 0.6, 1.45, -0.5) : new THREE.Vector3(0, 1.38, 1.3);   // (nose: back into its bay under the cockpit)
    const foldSign = main ? -1 : 1;   // main legs fold forward, the nose leg backward
    const foot = wheel.clone().setX(top.x);
    let best = null;
    for (let hy = 0.9; hy <= 1.9; hy += 0.05) for (let hz = wheel.z - 1.2; hz <= wheel.z + 0.6; hz += 0.05) for (let yaw = main ? -30 : 0; yaw <= (main ? 30 : 0); yaw += 5) for (const sg of main ? [1, -1] : [0]) {
      const H = new THREE.Vector3(top.x, hy, hz), legAxis = foot.clone().sub(H).normalize(), fold = new THREE.Vector3(Math.cos(yaw * Math.PI / 180), 0, Math.sin(yaw * Math.PI / 180));
      const F = wheel.clone().sub(H).applyAxisAngle(legAxis, sg * R90).applyAxisAngle(fold, foldSign * R90).add(H), d = F.distanceTo(target);
      if (!best || d < best.d) best = { d, H, legAxis, fold, sg };
    }
    const { H: hinge, legAxis, fold, sg } = best, X = new THREE.Vector3(1, 0, 0);
    if (!main) gearRig.legs.push({ turn: pivotOn(model, hinge, fold, legMesh), max: -90 });   // (rotation -(1-k)*max: backward)
    else {
      // (only the lower leg, the wheel and its fork, turns; the upper strut and the braces just fold)
      const low = legs.filter(c => c.center.y < 0.7), up = legs.filter(c => c.center.y >= 0.7);
      legMesh.geometry = subset(g, low.flatMap(c => c.tris));
      const tw = new THREE.Object3D(); tw.position.copy(hinge); tw.quaternion.setFromUnitVectors(X, legAxis);
      const twist = new THREE.Object3D(); tw.add(twist); model.add(tw); model.add(legMesh); model.updateMatrixWorld(true); twist.attach(legMesh);
      const turn = pivotOn(model, hinge, fold, tw);
      let um = null;
      if (up.length) { um = new THREE.Mesh(subset(g, up.flatMap(c => c.tris)), hull.material); um.userData.noSplit = um.userData.noBulk = true; model.add(um); model.updateMatrixWorld(true); turn.attach(um); }
      gearRig.legs.push({ turn, max: 90, twist, twistMax: sg * 90, upper: um });
    }
    // each door: hinged along its top edge, closing to lie flat toward the middle of its bay
    for (const c of doors) {
      const vs = vertsOf(c), innerFront = nm !== 'N' && c.tris.length === 72;
      // the hinge: its top edge, or (the inboard front door of a main bay) its inboard long edge, along the jet
      const edge = innerFront ? (() => { const m = Math.min(...vs.map(v => Math.abs(v.x))); return vs.filter(v => Math.abs(v.x) < m + 0.04); })() : vs.filter(v => v.y > c.box.max.y - 0.03);
      const at = edge.reduce((s, v) => s.add(v), new THREE.Vector3()).divideScalar(edge.length);
      const ex = Math.max(...edge.map(v => v.x)) - Math.min(...edge.map(v => v.x)), ez = Math.max(...edge.map(v => v.z)) - Math.min(...edge.map(v => v.z));
      let axis = innerFront || ez >= ex ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
      if (!innerFront && edge.length > 3) {
        // (along the door's own top edge as it really runs, a straight line fitted through all of it, so it closes flush)
        const m = edge.reduce((t, v) => t.add(v), new THREE.Vector3()).divideScalar(edge.length);
        const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
        for (const v of edge) { const d = [v.x - m.x, v.y - m.y, v.z - m.z]; for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) C[r][c] += d[r] * d[c]; }
        let u = axis.clone();
        for (let it = 0; it < 30; it++) u = new THREE.Vector3(C[0][0] * u.x + C[0][1] * u.y + C[0][2] * u.z, C[1][0] * u.x + C[1][1] * u.y + C[1][2] * u.z, C[2][0] * u.x + C[2][1] * u.y + C[2][2] * u.z).normalize();
        if (u.dot(axis) < 0) u.negate();
        axis = u; at.copy(m);
      }
      const cen = c.center.clone().sub(at), q = new THREE.Quaternion(), r = new THREE.Vector3(), w = new THREE.Vector3();
      // closed: as flat as it will lie (its vertices' height spread smallest), below the hinge, toward the bay's middle
      let best = 0, bestScore = -1e9;
      for (let a = -150; a <= 150; a += 0.5) {
        q.setFromAxisAngle(axis, a * Math.PI / 180);
        r.copy(cen).applyQuaternion(q);
        if (r.y > 0.02) continue;                                    // (never up into the airframe)
        let lo = 1e9, hi = -1e9;
        for (let k = 0; k < vs.length; k += 3) { const y = w.copy(vs[k]).sub(at).applyQuaternion(q).y; lo = Math.min(lo, y); hi = Math.max(hi, y); }
        const score = -(hi - lo) * 6 - Math.abs(at.x + r.x - cx) * 0.5 - Math.abs(a) * 0.002;
        if (score > bestScore) { bestScore = score; best = a; }
      }
      const dm = new THREE.Mesh(subset(g, c.tris), hull.material); dm.userData.noSplit = dm.userData.noBulk = true;
      const turn = pivotOn(model, at, axis, dm);
      if (nm !== 'N' && (c.tris.length === 92 || c.tris.length === 72)) {
        // (shut as modelled, gear up or down: they swing open, down and away from the bay, only while the gear moves)
        const lowY = (a) => r.copy(cen).applyQuaternion(q.setFromAxisAngle(axis, a)).y;
        const open = lowY(80 * Math.PI / 180) < lowY(-80 * Math.PI / 180) ? 80 : -80;
        gearRig.doors.push({ turn, transit: open * Math.PI / 180 });
      } else gearRig.doors.push({ turn, close: best * Math.PI / 180 });
    }
  }
  // the nose bay's door: the long flat panel behind the leg (shut with the gear down, as modelled); hinged along one
  // long edge, it swings down and out only while the gear moves
  let skinGeo = subset(g, skin.tris).toNonIndexed();
  // (the rectangle outlined in the skin's texture behind the nose leg, measured: it is part of the skin itself)
  {
    const B = { x0: -0.235, x1: 0.25, z0: 0.86, z1: 2.16, y1: 1.3 };
    const cut = [new THREE.Plane(new THREE.Vector3(1, 0, 0), -B.x0), new THREE.Plane(new THREE.Vector3(-1, 0, 0), B.x1),
      new THREE.Plane(new THREE.Vector3(0, 0, 1), -B.z0), new THREE.Plane(new THREE.Vector3(0, 0, -1), B.z1), new THREE.Plane(new THREE.Vector3(0, -1, 0), B.y1)];
    let face = skinGeo; const rest = [];
    for (const pl of cut) { rest.push(clipGeometry(face, pl.clone().negate())); face = clipGeometry(face, pl); }
    if (face.attributes.position.count) {
      skinGeo = mergeGeometries(rest.filter(x => x.attributes.position.count));
      face.computeBoundingBox(); const fb = face.boundingBox;
      const fm = new THREE.Mesh(face, hull.material); fm.userData.noSplit = fm.userData.noBulk = true;
      gearRig.noseDoor = pivotOn(model, new THREE.Vector3(B.x1, fb.min.y, (B.z0 + B.z1) / 2), new THREE.Vector3(0, 0, 1), fm);   // hinged on its left edge
    }
  }
  const usedGear = new Set([...gearComps, ...canopyFrame]);
  for (let k = bits.length - 1; k >= 0; k--) if (usedGear.has(bits[k])) bits.splice(k, 1);
  hull.geometry = skinGeo;
  // ragged breaks: along each damage line, a narrow band of the skin is cut into small cells which the split assigns to
  // one side or the other with a blocky jitter (REGIONS.su25.jag / jagWings), so a break tears instead of slicing
  // (the skin's long thin wing triangles would otherwise leave slivers, or a ruler-straight edge)
  {
    const R = REGIONS.su25;
    let geo = hull.geometry.index ? hull.geometry.toNonIndexed() : hull.geometry;
    for (const sx of [1, -1]) for (const X of [R.outer.x, R.inner.x]) geo = ragged(geo, 'x', sx * X, [['z', -4.2, 1.4, 0.28]]);
    for (const Z of [R.noseZ, R.tail.z]) geo = ragged(geo, 'z', Z, [['x', -1.0, 1.0, 0.25], ['y', 0.8, 3.4, 0.25]]);
    geo = ragged(geo, 'y', R.fin.y, [['z', -7.6, -4.0, 0.28]]);
    hull.geometry = geo;
  }
  model.userData.toughness = 2.2;                   // (armoured: parts and fuselage take ~2.2x the hits; collisions and hard
                                                    // landings it can survive scale with it too: weapons.js, ground.js)
  splitAirframe(model, s, REGIONS.su25);
  model.updateMatrixWorld(true);
  // the stabilisers are fixed (separate pieces) and the elevators hinge on them: a stabiliser part holds both
  for (const sd of ['L', 'R']) {
    const e = s['stab' + sd]; if (!e || !e.userData.part) continue;
    delete e.userData.part; e.name = 'elevator' + sd;
    const P = new THREE.Group(); P.name = 'part:stab' + sd; P.userData.part = 'stab' + sd;
    P.position.copy(e.parent.getWorldPosition(new THREE.Vector3())); model.add(P); model.updateMatrixWorld(true); P.attach(e.parent);
  }
  // the whole pieces onto the parts they sit on (one mesh per part)
  {
    const R = REGIONS.su25, byPart = new Map();
    // (whatever hangs on a pylon (its four claws, ...) goes with that pylon: one straddling a break line would otherwise
    // leave half of them floating)
    const pyBoxes = pylons.map(py => [py.box.clone().expandByScalar(0.12), classify(py.center, R)]);
    const partOf = (c) => { for (const [b, n] of pyBoxes) if (b.intersectsBox(c.box)) return n; return classify(c.center, R); };
    for (const c of bits) { const n = partOf(c); const k = model.getObjectByName('part:' + n) ? n : ''; if (!byPart.has(k)) byPart.set(k, []); byPart.get(k).push(subset(g, c.tris).toNonIndexed()); }
    for (const [k, geos] of byPart) {
      const m = new THREE.Mesh(geos.length > 1 ? mergeGeometries(geos) : geos[0], hull.material); m.userData.noSplit = true; m.name = 'bits' + (k ? ':' + k : '');
      model.add(m); model.updateMatrixWorld(true);
      if (k) model.getObjectByName('part:' + k).attach(m);
    }
  }
  // the stores that belong to the jet itself: a launch rail adapter under each semi-rail (a slim beam, its ends
  // slanted, a rail along its foot for the missile's hooks) and a drop tank under each innermost pylon (an ogive at both
  // ends, a band at each third); plain grey, riding the wing part they hang on
  {
    const grey = new THREE.MeshStandardMaterial({ color: 0x6d7378, roughness: 0.55, metalness: 0.35 });
    const hang = (m) => { model.add(m); model.updateMatrixWorld(true); const n = classify(m.position, REGIONS.su25); model.getObjectByName('part:' + n)?.attach(m); };
    for (const c of semis) {
      const L = ADAPTER.len, H = ADAPTER.h, sh = new THREE.Shape();   // the side profile (z along, y up), nose forward
      sh.moveTo(-L / 2, 0); sh.lineTo(L / 2 - 0.22, 0); sh.lineTo(L / 2, -H * 0.45); sh.lineTo(L / 2 - 0.05, -H); sh.lineTo(-L / 2 + 0.12, -H); sh.lineTo(-L / 2, -H * 0.4); sh.closePath();
      const geo = new THREE.ExtrudeGeometry(sh, { depth: 0.07, bevelEnabled: false }); geo.translate(0, 0, -0.035); geo.rotateY(-Math.PI / 2);   // (profile x -> z, extrusion -> x)
      const beam = new THREE.Mesh(geo, grey); beam.position.set(c.center.x, c.box.min.y + 0.005, c.center.z + 0.05); beam.name = 'adapter';
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.025, L - 0.3), grey); rail.position.set(0, -H - 0.012, -0.05); beam.add(rail);
      hang(beam);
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
      hang(r);
    });
    const prof = []; const TL = 3.3, TR = 0.27;
    for (let k = 0; k <= 24; k++) { const t = k / 24, z = -TL / 2 + TL * t; const e = Math.min(t / 0.32, (1 - t) / 0.22, 1); prof.push(new THREE.Vector2(TR * Math.sqrt(Math.max(0, 1 - (1 - e) ** 2)) + 0.002, z)); }
    const tankGeo = new THREE.LatheGeometry(prof, 20); tankGeo.rotateX(Math.PI / 2); tankGeo.rotateY(Math.PI);   // (lathe's y -> the tank's length, along z)
    for (const py of tankPts) {
      const t = new THREE.Mesh(tankGeo, grey); t.position.set(py.center.x, py.box.min.y - TR + 0.02, py.center.z - 0.15); t.name = 'droptank'; t.userData.droptank = true;
      for (const zb of [-0.45, 0.6]) { const band = new THREE.Mesh(new THREE.TorusGeometry(TR + 0.004, 0.008, 4, 24), grey); band.position.z = zb; t.add(band); }
      hang(t);
    }
  }
  // what splitAirframe doesn't hang by itself: the outer flaps and the airbrakes ride their wing parts
  // the outer flaps straddle the outer wing's break line: cut there, the outer end rides the outer wing (on the same
  // hinge), so a lost outer wing doesn't leave a stub of flap hanging past the break
  for (const [n, t] of extra.slice()) {
    const sd = n.slice(-1), sx = sd === 'L' ? 1 : -1, X = REGIONS.su25.outer.x, mesh = t.children[0], geo = mesh.geometry.toNonIndexed();
    const outerGeo = clipGeometry(geo, new THREE.Plane(new THREE.Vector3(sx, 0, 0), -X)), innerGeo = clipGeometry(geo, new THREE.Plane(new THREE.Vector3(-sx, 0, 0), X));
    mesh.geometry = innerGeo;
    if (outerGeo.attributes.position.count) {
      const pv = t.parent.clone(true), ot = pv.children[0]; ot.children[0].geometry = outerGeo;
      model.add(pv); model.updateMatrixWorld(true);
      model.getObjectByName('part:wingOuter' + sd)?.attach(pv); extra.push([n + 'tip', ot]);
    }
    model.getObjectByName('part:wingInner' + sd)?.attach(t.parent);
  }
  for (const b of brakes) model.getObjectByName('part:wingOuter' + b.side)?.attach(b.t.parent);
  model.position.copy(CG).negate();
  const object = new THREE.Group().add(model);
  const SFc = cfg.surfaces, DEG = Math.PI / 180;
  const stabFullUp = Math.sin(SFc.stabFullAoA * DEG) * cfg.pitchStability / cfg.pitchControl;
  const stabFullDown = Math.sin(SFc.stabFullNegAoA * DEG) * cfg.pitchStability / cfg.pitchControl;
  let flapDeg = 0;
  const nozzles = [new THREE.Vector3(0.8, 1.3, -4.5), new THREE.Vector3(-0.8, 1.3, -4.5)];
  await addPilots(model, [{ at: [0, 2.0, 2.42], lean: 1 }]);   // (the pilot in the seat: pilot.js)
  return { gearRig, _bits: bits, mslSet: 'east',   // (_bits: dev probes)
    object, model, setPaint: async () => {},
    cg: CG.clone(), nozzles,
    // the flare dispensers: on top of the engine nacelles toward their aft end, throwing up and out
    flareSpots: [{ p: [0.9, 1.97, -3.6], d: [0.45, 1, -0.2] }, { p: [-0.9, 1.97, -3.6], d: [-0.45, 1, -0.2] }],
    rails: railPts.map(p => p.clone().sub(CG)),                                  // stations 1 / 10: under the adapters on the semi-rails
    podStations: podPts.map(p => p.clone().sub(CG)),                             // 2-4 / 7-9: the outer three deep pylons a side, rocket pods
    // what it carries (loadout.js arm): its fixed heat seekers on the semi-rails; a special on the deep pylons: rocket
    // pods on the outer three a side, gun pods on the inner two a side (the drop tanks off: jet.tanks)
    stations: { rails: railPts.map(p => p.clone().sub(CG)), kinds: railPts.map(() => 'ir'),
      special: { rocket: podPts.map(p => p.clone().sub(CG)), 'gunpod-twin': gunPts.map(p => p.clone().sub(CG)), bomb250: bombPts.map(p => p.clone().sub(CG)) },
      noTanks: ['gunpod-twin', 'bomb250'], bombType: 'fab250' },
    muzzles: [body(0.35, 1.45, 4.3), body(0.25, 1.45, 4.3)],                     // the twin 30 mm, low on the left of the nose
    contacts: {
      wheels: [body(1.26, 0.05, -1.14), body(-1.26, 0.05, -1.14), body(0, 0.05, 2.3)],
      airframe: [[body(0, 1.8, 6.0), 'nose'], [body(0, 1.0, 0.5)], [body(0, 1.3, -4.0)], [body(0, 2.0, -8.0), 'tail'], [body(0, 2.9, 3.0), 'canopy'],
        [body(0, 4.6, -7.1), 'fin'], [body(7.0, 1.9, -2.0), 'wingOuterL'], [body(-7.0, 1.9, -2.0), 'wingOuterR'], [body(2.3, 2.3, -6.3), 'stabL'], [body(-2.3, 2.3, -6.3), 'stabR']],
      wreck: [[body(0, 1.8, 6.0), 'nose'], [body(0, 1.2, 3.5)], [body(0, 2.0, -8.0), 'tail'], [body(0, 1.3, -5.5), 'tail'], [body(0, 1.0, 0.5)], [body(0, 1.1, -2.5)], [body(0, 2.9, -2.0)],
        [body(0, 2.9, 3.0)], [body(0, 4.6, -7.1), 'fin'], [body(7.0, 1.9, -2.0), 'wingOuterL'], [body(-7.0, 1.9, -2.0), 'wingOuterR'],
        [body(2.6, 1.9, -1.5), 'wingInnerL'], [body(-2.6, 1.9, -1.5), 'wingInnerR'], [body(2.3, 2.3, -6.3), 'stabL'], [body(-2.3, 2.3, -6.3), 'stabR']],
    },
    // where the effects come from (model space): wing vapour over the wing, vortices off the wingtip pods, the collar, the contrail
    fx: { wing: { x0: 1.7, x1: 6.5, y: 2.04, le: (x) => 0.25 - 0.3 * (x - 1.6), chord: 1.5, outerX: 3.6, amount: 1.4, span: 2.0, peel: 0.12, lead: 2.8 }, lerx: null, tips: [[7.0, 1.87, -3.1], [-7.0, 1.87, -3.1]],
      collar: { y: 2.0, z0: 3.0 }, contrail: [0, 1.3, -4.8] },
    animate(acReal, time = performance.now() / 1000) {
      const V = viewerAnim;
      if (V.active && V.cycle) {
        const t = performance.now() / 1000;
        V.pitch = Math.sin(t * 1.3); V.roll = Math.sin(t * 0.9 + 1); V.yaw = Math.sin(t * 1.1 + 2); V.airbrake = 0.5 + 0.5 * Math.sin(t * 0.5);
      }
      const ac = V.active ? { input: V, airbrake: V.airbrake, t: { aoa: V.aoa, ias: 100 }, gear: V.gear } : acReal;
      const i = ac.input, SF = cfg.surfaces;
      s.aileronL && (s.aileronL.rotation.x = -i.roll * SF.aileron * DEG);
      s.aileronR && (s.aileronR.rotation.x = i.roll * SF.aileron * DEG);
      const sp = V.active ? i.pitch : i.pitch > 0 ? i.pitch / stabFullUp : i.pitch / stabFullDown;
      for (const e of [s.stabL, s.stabR]) if (e) e.rotation.x = THREE.MathUtils.clamp(sp, -1, 1) * (sp > 0 ? SF.stabUp : SF.stabDown) * DEG;
      if (s.rudder) s.rudder.rotation.x = i.yaw * SF.rudder * DEG;
      // flaps: out with angle of attack at lower speeds, and to their landing notches with the gear down (as the F-5's)
      const kt = (ac.t?.ias || 0) * 1.944, aoa = ac.t?.aoa || 0, gear = ac.gear || 0;
      let k = THREE.MathUtils.smoothstep(aoa, SF.flapAoA[0], SF.flapAoA[1]) * (1 - THREE.MathUtils.smoothstep(kt, SF.flapKt[0], SF.flapKt[1]));
      if (gear > 0.5) k = Math.max(k, kt < SF.landFlapKt[0] ? 1 : kt < SF.landFlapKt[1] ? 0.5 : 0);
      flapDeg += THREE.MathUtils.clamp(SF.teFlap * k - flapDeg, -SF.flapRate / 60, SF.flapRate / 60);
      for (const f of [s.flapL, s.flapR, ...extra.map(e => e[1])]) if (f) f.rotation.x = -flapDeg * DEG;
      // gear: the doors open first, then the legs come down (the reverse going up); the forward nose door only while
      // the gear is moving
      const gk = V.active ? (V.gear ?? 1) : (acReal.gear || 0);
      // (the legs only move once the transit doors are fully open, and are locked before those close)
      const doorK = THREE.MathUtils.smoothstep(gk, 0, 0.15), legK = THREE.MathUtils.smoothstep(gk, 0.15, 0.85);
      for (const l of gearRig.legs) {
        l.turn.rotation.x = -(1 - legK) * l.max * DEG; l.turn.visible = gk > 0.02;
        if (l.upper) l.upper.visible = legK > 0.35;   // (folded that far, the upper strut is buried in the nacelle but for its tip)
        if (l.twist) l.twist.rotation.x = (1 - THREE.MathUtils.smoothstep(legK, 0.25, 0.9)) * l.twistMax * DEG;   // (turned flat early in the fold)
      }
      const transitK = THREE.MathUtils.smoothstep(gk, 0.02, 0.14) * (1 - THREE.MathUtils.smoothstep(gk, 0.86, 0.98));   // (open only while it moves)
      for (const d of gearRig.doors) d.turn.rotation.x = d.transit ? d.transit * transitK : d.close * (1 - doorK);
      if (gearRig.noseDoor) gearRig.noseDoor.rotation.x = 85 * DEG * transitK;   // (swings out, not into the nose)
      canopy.rotation.x = (V.active ? V.canopy || 0 : acReal.canopy || 0) * 70 * DEG;
      // airbrakes: the petals split, upper up and lower down
      for (const b of brakes) b.t.rotation.x = b.up * (ac.airbrake || 0) * 55 * DEG;
    },
  };
}
