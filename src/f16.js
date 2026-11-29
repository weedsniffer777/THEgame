import * as THREE from 'three';
import { loadGltfJson } from './gltf.js';
import { splitAirframe, REGIONS, classify } from './damage.js';
import { tagTextures } from './paint.js';
import { viewerAnim, clipGeometry, afterburner } from './jet.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { pieces, subset, pivotOn, ragged } from './rig.js';

// The F-16 (third player jet; dev kit only for now). Same interface as loadJet (jet.js).
// The source comes in separate meshes: the airframe (one big skin with every control surface welded into it, plus small
// pieces), the canopy glass, the cockpit, light lenses, the gear (down, and its doors shut as a second mesh) and the
// pylons and launchers. The surfaces are cut out of the skin along measured lines and hung on hinges: flaperons (flaps
// and ailerons in one), leading-edge flaps, the rudder; the all-moving stabilators are pieces of their own.
// The source is at ~1/1.74 scale with its nose toward +X: scaled and turned here.
// Model space: +Z nose, +Y up, +X left wing (wheels on y = 0).
const S = 1.74;
const CG = new THREE.Vector3(0, 2.1, 0.4);
const body = (x, y, z) => new THREE.Vector3(x, y, z).sub(CG);
REGIONS.f16 = { jag: 0.18, jagWings: true, noseZ: 7.6, tail: { z: -3.2 }, stab: { x: 1.05, y: 1.2, z: -2.0, yMax: 2.6 }, fin: { y: 2.65, z: -1.8 },
  outer: { x: 2.9, y: 2.5, z0: -1.6, z1: 2.4 }, inner: { x: 1.15, y: 2.4, z0: -1.6, z1: 3.3 } };
// the wing's leading edge (measured): z = LE0 - LE_SWEEP * |x|
const LE0 = 3.567, LE_SWEEP = 0.839;

// a plane keeping v[axis] * sign >= at * sign
const keep = (axis, at, sign = 1) => { const n = new THREE.Vector3(); n[axis] = sign; return new THREE.Plane(n, -sign * at); };
const merge = (list) => { const l = list.filter(x => x.attributes.position.count); return l.length > 1 ? mergeGeometries(l) : l[0] || list[0]; };
// what of a (non-indexed) geometry lies inside all the planes, and the rest
function cutOut(geo, planes) {
  let inside = geo; const rest = [];
  for (const pl of planes) { rest.push(clipGeometry(inside, pl.clone().negate())); inside = clipGeometry(inside, pl); }
  return [inside, merge(rest)];
}
const vertsOf = (g, tris) => { const pos = g.attributes.position, idx = g.index.array, out = []; for (const t of tris) for (let k = 0; k < 3; k++) out.push(new THREE.Vector3().fromBufferAttribute(pos, idx[3 * t + k])); return out; };
const geoVerts = (geo) => { const p = geo.attributes.position, out = []; for (let i = 0; i < p.count; i++) out.push(new THREE.Vector3().fromBufferAttribute(p, i)); return out; };
// the straight line best fitted through some points (principal axis): { at, dir }
function lineFit(vs, hint) {
  const m = vs.reduce((t, v) => t.add(v), new THREE.Vector3()).divideScalar(vs.length);
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const v of vs) { const d = [v.x - m.x, v.y - m.y, v.z - m.z]; for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) C[r][c] += d[r] * d[c]; }
  let u = hint.clone();
  for (let it = 0; it < 40; it++) u = new THREE.Vector3(C[0][0] * u.x + C[0][1] * u.y + C[0][2] * u.z, C[1][0] * u.x + C[1][1] * u.y + C[1][2] * u.z, C[2][0] * u.x + C[2][1] * u.y + C[2][2] * u.z).normalize();
  if (u.dot(hint) < 0) u.negate();
  return { at: m, dir: u };
}

export async function loadF16(url, cfg) {
  const gltf = await loadGltfJson(url);
  tagTextures(gltf);
  const model = new THREE.Group();
  gltf.scene.rotation.y = -Math.PI / 2; gltf.scene.scale.setScalar(S); gltf.scene.position.y = 1.09 * S;
  model.add(gltf.scene); model.updateMatrixWorld(true);
  // every mesh baked flat into model space, by name
  const M = {}, all = [];
  model.traverse(o => { if (o.isMesh) all.push(o); });
  for (const o of all) {
    const g = o.geometry.clone(); g.applyMatrix4(o.matrixWorld); o.geometry = g;
    o.removeFromParent(); o.position.set(0, 0, 0); o.rotation.set(0, 0, 0); o.scale.set(1, 1, 1); model.add(o); M[o.name] = o;
    if (o.material.map) o.material.map.anisotropy = 4;
  }
  model.remove(gltf.scene);
  const hull = M.Object_0, mat = hull.material;
  for (const o of all) if (o !== hull) o.userData.noSplit = true;
  const glass = M.Object_1;
  glass.material = new THREE.MeshStandardMaterial({ color: 0x14110a, metalness: 0, roughness: 0.03, transparent: true, opacity: 0.3, envMapIntensity: 2.2, depthWrite: false });

  const g = hull.geometry, comps = pieces(g).sort((a, b) => b.tris.length - a.tris.length);
  const skin = comps[0], bits = comps.slice(1), s = {}, extra = [];
  const side = (c) => c.center.x > 0 ? 'L' : 'R';
  const bitMesh = (c) => { const m = new THREE.Mesh(subset(g, c.tris), mat); m.userData.noSplit = m.userData.noBulk = true; return m; };
  const ride = (m, turn) => { model.add(m); model.updateMatrixWorld(true); turn.attach(m); };
  // ---- stabilators (pieces of their own): turning about a line across the jet at the pivot, along their anhedral
  for (const c of bits.filter(c => Math.abs(c.center.x) > 1.3 && c.center.z < -2.5 && c.box.max.x - c.box.min.x > 1.2)) {
    const vs = vertsOf(g, c.tris), sx = Math.sign(c.center.x);
    // (height against span: a line fitted through its vertices)
    const n = vs.length, mx = vs.reduce((t, v) => t + Math.abs(v.x), 0) / n, my = vs.reduce((t, v) => t + v.y, 0) / n;
    const b = vs.reduce((t, v) => t + (Math.abs(v.x) - mx) * (v.y - my), 0) / vs.reduce((t, v) => t + (Math.abs(v.x) - mx) ** 2, 0);
    const x0 = c.box.min.x * sx > 0 ? Math.min(Math.abs(c.box.min.x), Math.abs(c.box.max.x)) : 1.06;
    const at = new THREE.Vector3(sx * x0, my + b * (x0 - mx), -3.6), axis = new THREE.Vector3(1, sx * b, 0).normalize();
    s['stab' + side(c)] = pivotOn(model, at, axis, bitMesh(c));
    bits.splice(bits.indexOf(c), 1);
    // (the static wicks on its trailing edge go with it)
    const near = c.box.clone().expandByScalar(0.08);
    for (const w of bits.slice()) if (w.tris.length < 60 && near.intersectsBox(w.box) && Math.abs(w.center.x) > 1.2) { ride(bitMesh(w), s['stab' + side(c)]); bits.splice(bits.indexOf(w), 1); }
  }

  // ---- the surfaces cut out of the skin
  let skinGeo = subset(g, skin.tris).toNonIndexed();
  const take = (planes) => { const [inside, rest] = cutOut(skinGeo, planes); skinGeo = rest; return inside; };
  const hung = (geo, at, axis) => { const m = new THREE.Mesh(geo, mat); m.userData.noSplit = true; return pivotOn(model, at, axis, m); };
  const OX = REGIONS.f16.outer.x;
  for (const sx of [1, -1]) {
    const sd = sx > 0 ? 'L' : 'R', span = (a, b) => [new THREE.Plane(new THREE.Vector3(sx, 0, 0), -a), new THREE.Plane(new THREE.Vector3(-sx, 0, 0), b)];
    // flaperons: the trailing edge from the root out to 3.55 m, hinged 0.6 m ahead of it; cut at the outer wing's line
    // (the inner piece rides the inner wing as its flap, the outer one the outer wing as its aileron, on the same hinge)
    const flap = [keep('z', -0.36, -1), keep('y', 1.6), keep('y', 2.35, -1)];
    const fin_ = take([...span(1.17, OX), ...flap]), fout = take([...span(OX, 3.55), ...flap]);
    fin_.computeBoundingBox();
    const fy = fin_.boundingBox.isEmpty() ? 1.97 : (fin_.boundingBox.min.y + fin_.boundingBox.max.y) / 2;
    s['flap' + sd] = hung(fin_, new THREE.Vector3(sx * 1.17, fy, -0.36), new THREE.Vector3(1, 0, 0));
    s['aileron' + sd] = hung(fout, new THREE.Vector3(sx * OX, fy, -0.36), new THREE.Vector3(1, 0, 0));
    // leading-edge flaps: the full span, hinged on a line 0.5 m behind the leading edge (along it); cut in two the same way
    const lePl = new THREE.Plane(new THREE.Vector3(LE_SWEEP * sx, 0, 1), -(LE0 - 0.5));
    const le = [lePl, new THREE.Plane(new THREE.Vector3(-LE_SWEEP * sx, 0, -1), LE0 + 0.15), keep('y', 1.6), keep('y', 2.4, -1)];   // (not the strake ahead of the edge)
    const lin = take([...span(1.35, OX), ...le]), lout = take([...span(OX, 4.45), ...le]);
    const leAxis = new THREE.Vector3(1, 0, -LE_SWEEP * sx).normalize(), leAt = (x) => new THREE.Vector3(sx * x, 1.98, LE0 - 0.5 - LE_SWEEP * x);
    extra.push(['wingInner' + sd, hung(lin, leAt(2), leAxis)], ['wingOuter' + sd, hung(lout, leAt(3.5), leAxis)]);
  }
  // rudder: the fin's trailing part from just above the housing at its foot up to 4.5 m, hinged 0.55 m ahead of the
  // (swept) trailing edge, along it
  {
    const zh = (y) => -1.936 - 0.48 * y;
    const rud = take([keep('x', -0.2), keep('x', 0.2, -1), keep('y', 3.12), keep('y', 4.5, -1), new THREE.Plane(new THREE.Vector3(0, -0.48, -1), -1.936)]);
    s.rudder = hung(rud, new THREE.Vector3(0, 3.12, zh(3.12)), new THREE.Vector3(0, 1, -0.48).normalize());
    for (const w of bits.slice()) if (w.tris.length < 60 && Math.abs(w.center.x) < 0.06 && w.center.y > 3.12 && w.center.y < 4.5 && w.center.z < zh(w.center.y)) { ride(bitMesh(w), s.rudder); bits.splice(bits.indexOf(w), 1); }
  }
  // speedbrakes: the back ends of the strakes either side of the nozzle, each split into an upper and a lower petal,
  // hinged at the front (where the strake parts from the fuselage)
  const brakes = [];
  for (const sx of [1, -1]) {
    const box = (y0, y1) => [new THREE.Plane(new THREE.Vector3(sx, 0, 0), -0.62), new THREE.Plane(new THREE.Vector3(-sx, 0, 0), 1.12), keep('z', -3.1, -1), keep('z', -4.7), keep('y', y0), keep('y', y1, -1)];
    const up = take(box(1.705, 2.0)), lo = take(box(1.4, 1.705));
    brakes.push({ t: hung(up, new THREE.Vector3(sx * 0.87, 1.9, -3.1), new THREE.Vector3(1, 0, 0)), up: 1 }, { t: hung(lo, new THREE.Vector3(sx * 0.87, 1.51, -3.1), new THREE.Vector3(1, 0, 0)), up: -1 });
  }
  // ragged breaks along each damage line (rig.js)
  {
    const R = REGIONS.f16;
    for (const sx of [1, -1]) for (const X of [R.outer.x, R.inner.x]) skinGeo = ragged(skinGeo, 'x', sx * X, [['z', -1.6, 3.3, 0.28]]);
    for (const Z of [R.noseZ, R.tail.z]) skinGeo = ragged(skinGeo, 'z', Z, [['x', -1.2, 1.2, 0.25], ['y', 1.0, 3.2, 0.25]]);
    skinGeo = ragged(skinGeo, 'y', R.fin.y, [['z', -5.2, -1.8, 0.28]]);
  }
  hull.geometry = skinGeo;

  // ---- canopy: the glass, hinged at its back end, lifting up
  const canopy = pivotOn(model, new THREE.Vector3(0, 2.55, 4.05), new THREE.Vector3(-1, 0, 0), glass);

  // ---- gear (modelled down, its doors open; a second mesh has the doors shut, shown once they're closed): the main
  // legs fold forward into the fuselage, the nose leg back under the intake; each door swings shut on its top edge
  const gearRig = { legs: [], doors: [], bay: [], shut: M.Object_4_1 };
  {
    const gm = M.Object_5, gg = gm.geometry, gc = pieces(gg);
    gm.removeFromParent();
    const gMesh = (list) => { const m = new THREE.Mesh(subset(gg, list.flatMap(c => c.tris)), gm.material); m.userData.noSplit = m.userData.noBulk = true; return m; };
    const groups = [['L', (c) => c.center.x > 0.05 && c.center.z < 2.6], ['R', (c) => c.center.x < -0.05 && c.center.z < 2.6], ['N', (c) => c.center.z > 3.0]];
    for (const [nm, test] of groups) {
      const mine = gc.filter(test); if (!mine.length) continue;
      const main = nm !== 'N', sx = nm === 'L' ? 1 : nm === 'R' ? -1 : 0;
      // the door: the big curved panel (main: outboard of the bay, nose: on the right) and what sits on it
      const panel = mine.filter(c => c.box.max.z - c.box.min.z > 1.3 && (main ? Math.abs(c.center.x) > 0.6 : c.center.x < -0.15)).sort((a, b) => b.tris.length - a.tris.length);
      if (!panel.length) continue;
      const pb = panel[0].box.clone().expandByScalar(0.05);
      const doorBits = mine.filter(c => panel.includes(c) || (main ? false : c.center.x < -0.17 && c.center.y > 0.85 && pb.containsPoint(c.center)));
      // (the bay's own fittings at its front end stay put: folding with the leg they'd swing up out of the spine)
      const fixed = main ? mine.filter(c => !doorBits.includes(c) && c.center.z > 1.8) : [];
      const legs = mine.filter(c => !doorBits.includes(c) && !fixed.includes(c));
      // the door's hinge: a line through its top edge
      const dv = vertsOf(gg, panel[0].tris), topY = panel[0].box.max.y, edge = dv.filter(v => v.y > topY - 0.04);
      const hl = lineFit(edge, new THREE.Vector3(0, 0, 1));
      const doorMesh = gMesh(doorBits), cen = panel[0].center.clone().sub(hl.at);
      // shut: turned (on the hinge, toward the middle) to lie as flat as it will under the bay
      const q = new THREE.Quaternion(), w = new THREE.Vector3(), r = new THREE.Vector3(), cx = main ? sx * 0.4 : 0;
      let best = 0, bestScore = -1e9;
      for (let a = -170; a <= 170; a += 0.5) {
        q.setFromAxisAngle(hl.dir, a * Math.PI / 180); r.copy(cen).applyQuaternion(q);
        if (r.y > 0.02) continue;
        let lo = 1e9, hi = -1e9;
        for (let k = 0; k < dv.length; k += 3) { const y = w.copy(dv[k]).sub(hl.at).applyQuaternion(q).y; lo = Math.min(lo, y); hi = Math.max(hi, y); }
        const score = -(hi - lo) * 6 - Math.abs(hl.at.x + r.x - cx) * 0.5 - Math.abs(a) * 0.001;
        if (score > bestScore) { bestScore = score; best = a; }
      }
      gearRig.doors.push({ turn: pivotOn(model, hl.at, hl.dir, doorMesh), close: best * Math.PI / 180 });
      // the leg: folds 90 degrees about a hinge chosen (searched) so the wheel comes to rest at a spot inside (main:
      // forward and in, lying flat under the shut door, the lower leg turning about its own axis; nose: back under the
      // intake)
      const wheelC = legs.slice().sort((a, b) => b.tris.length - a.tris.length)[0].center;
      const target = main ? new THREE.Vector3(sx * 0.42, 1.42, 1.7) : new THREE.Vector3(0, 1.32, 3.85);
      const foldSign = main ? -1 : 1, R90 = Math.PI / 2;
      let bestH = null;
      for (let hy = 0.9; hy <= 1.6; hy += 0.05) for (let hz = wheelC.z - 1.0; hz <= wheelC.z + 1.0; hz += 0.05) for (let hx = main ? 0.3 : 0; hx <= (main ? 1.1 : 0); hx += 0.1)
        for (let yaw = main ? -40 : 0; yaw <= (main ? 40 : 0); yaw += 5) for (const sg of main ? [1, -1] : [0]) {
          const H = new THREE.Vector3(sx * hx, hy, hz), legAxis = wheelC.clone().sub(H).normalize(), fold = new THREE.Vector3(Math.cos(yaw * Math.PI / 180), 0, Math.sin(yaw * Math.PI / 180));
          const F = wheelC.clone().sub(H).applyAxisAngle(legAxis, sg * R90).applyAxisAngle(fold, foldSign * R90).add(H), d = F.distanceTo(target);
          if (!bestH || d < bestH.d) bestH = { d, H, legAxis, fold, sg };
        }
      const { H: hinge, legAxis, fold, sg } = bestH, X = new THREE.Vector3(1, 0, 0);
      // (and the struts and fittings that, folded all the way with the leg, would come out through the top of the
      // fuselage: they fold with it for the first part of the swing only, then are hidden)
      const pokers = [];
      if (main) for (const c of legs.slice()) {
        const top = Math.max(...[c.box.min, c.box.max].flatMap(a => [c.box.min, c.box.max].flatMap(b => [c.box.min, c.box.max].map(d => new THREE.Vector3(a.x, b.y, d.z))))
          .map(p => p.sub(hinge).applyAxisAngle(fold, foldSign * R90).add(hinge).y));
        if (top > 1.95) { legs.splice(legs.indexOf(c), 1); pokers.push(c); }
      }
      if (fixed.length) { const fm = gMesh(fixed); model.add(fm); gearRig.bay.push(fm); }
      if (!main) gearRig.legs.push({ turn: pivotOn(model, hinge, fold, gMesh(legs)), max: -90 });
      else {
        const low = legs.filter(c => c.center.y < 0.7), up = legs.filter(c => c.center.y >= 0.7);
        const tw = new THREE.Object3D(); tw.position.copy(hinge); tw.quaternion.setFromUnitVectors(X, legAxis);
        const twist = new THREE.Object3D(); tw.add(twist); const lm = gMesh(low); model.add(tw); model.add(lm); model.updateMatrixWorld(true); twist.attach(lm);
        const turn = pivotOn(model, hinge, fold, tw);
        if (up.length) ride(gMesh(up), turn);
        let early = null;
        if (pokers.length) { early = gMesh(pokers); ride(early, turn); }
        gearRig.legs.push({ turn, max: 90, twist, twistMax: sg * 90, early });
      }
    }
  }

  // ---- damage parts
  splitAirframe(model, s, REGIONS.f16);
  model.updateMatrixWorld(true);
  // the small pieces of the airframe, the pylons and launchers and the light lenses: each onto the part it sits on
  {
    const R = REGIONS.f16, byPart = new Map();
    const put = (k, geo, material) => { const key = k + '|' + material.uuid; if (!byPart.has(key)) byPart.set(key, { k, material, geos: [] }); byPart.get(key).geos.push(geo); };
    const partOf = (p) => { const n = classify(p, R); return model.getObjectByName('part:' + n) ? n : ''; };
    for (const c of bits) put(partOf(c.center), subset(g, c.tris).toNonIndexed(), mat);
    for (const name of ['Object_6_1', 'Object_3']) {
      const o = M[name]; if (!o) continue;
      const og = o.geometry.index ? o.geometry : o.geometry.toNonIndexed();
      if (!og.index) { put(partOf(new THREE.Box3().setFromBufferAttribute(og.attributes.position).getCenter(new THREE.Vector3())), og, o.material); o.removeFromParent(); continue; }
      for (const c of pieces(og)) put(partOf(c.center), subset(og, c.tris).toNonIndexed(), o.material);
      o.removeFromParent();
    }
    for (const { k, material, geos } of byPart.values()) {
      const m = new THREE.Mesh(geos.length > 1 ? mergeGeometries(geos) : geos[0], material); m.userData.noSplit = true; m.name = 'bits' + (k ? ':' + k : '');
      if (material.transparent) m.userData.noBulk = true;
      model.add(m); model.updateMatrixWorld(true);
      if (k) model.getObjectByName('part:' + k).attach(m);
    }
  }
  for (const [part, t] of extra) model.getObjectByName('part:' + part)?.attach(t.parent);
  for (const b of brakes) model.getObjectByName('part:tail')?.attach(b.t.parent);
  // afterburner (the F-5's flames, scaled up to this nozzle), riding the tail
  const NOZ = new THREE.Vector3(0, 1.9, -4.42);
  const flames = [afterburner(cfg.afterburner)];
  for (const f of flames) { f.group.position.copy(NOZ); f.group.scale.set(2.1, 2.1, 1.4); model.add(f.group); model.updateMatrixWorld(true); model.getObjectByName('part:tail')?.attach(f.group); }

  model.position.copy(CG).negate();
  const object = new THREE.Group().add(model);
  const SFc = cfg.surfaces, DEG = Math.PI / 180;
  const stabFullUp = Math.sin(SFc.stabFullAoA * DEG) * cfg.pitchStability / cfg.pitchControl;
  const stabFullDown = Math.sin(SFc.stabFullNegAoA * DEG) * cfg.pitchStability / cfg.pitchControl;
  const flaps = { le: 0, te: 0 };
  // stations: the four underwing pylons carry radar missiles, the wingtip rails heat seekers (fired from the end of the list)
  const pylonY = 1.44, tipY = 1.78;   // (each missile just under its launcher)
  const rails = [body(3.06, pylonY, 1.03), body(-3.06, pylonY, 1.03), body(4.02, pylonY, 0.41), body(-4.02, pylonY, 0.41), body(4.64, tipY, 0.2), body(-4.64, tipY, 0.2)];
  return { gearRig, surfaces: s, leFlaps: extra,   // (surfaces / leFlaps: dev probes)
    object, model, setPaint: async () => {},
    cg: CG.clone(), nozzles: [NOZ.clone()],
    rails, railKinds: ['radar', 'radar', 'radar', 'radar', 'ir', 'ir'],
    muzzles: [body(0.62, 2.22, 4.3), body(0.62, 2.22, 4.3)],                      // the rotary cannon, above the left strake (one port: both 'sides' fire from it)
    contacts: {
      wheels: [body(1.11, 0.05, 0.74), body(-1.11, 0.05, 0.74), body(0, 0.05, 4.82)],
      airframe: [[body(0, 1.8, 10.0), 'nose'], [body(0, 1.05, 4.0)], [body(0, 1.1, 0.5)], [body(0, 1.45, -3.4)], [body(0, 1.9, -4.45), 'tail'], [body(0, 3.1, 5.5), 'canopy'],
        [body(0, 5.1, -4.7), 'fin'], [body(4.6, 1.95, -0.5), 'wingOuterL'], [body(-4.6, 1.95, -0.5), 'wingOuterR'], [body(2.7, 1.5, -4.1), 'stabL'], [body(-2.7, 1.5, -4.1), 'stabR']],
      wreck: [[body(0, 1.8, 10.0), 'nose'], [body(0, 1.3, 6.5)], [body(0, 1.05, 4.0)], [body(0, 1.1, 0.5)], [body(0, 1.45, -3.4)], [body(0, 1.9, -4.45), 'tail'], [body(0, 2.7, -1.0)],
        [body(0, 3.1, 5.5)], [body(0, 5.1, -4.7), 'fin'], [body(4.6, 1.95, -0.5), 'wingOuterL'], [body(-4.6, 1.95, -0.5), 'wingOuterR'],
        [body(2.2, 1.95, 0.2), 'wingInnerL'], [body(-2.2, 1.95, 0.2), 'wingInnerR'], [body(2.7, 1.5, -4.1), 'stabL'], [body(-2.7, 1.5, -4.1), 'stabR']],
    },
    // where the effects come from (model space): wing vapour over the wing, vortices off the wingtip rails, the collar, the contrail
    fx: { wing: { x0: 1.3, x1: 4.3, y: 2.06, le: (x) => LE0 - LE_SWEEP * x, chord: 1.6, outerX: OX }, tips: [[4.66, 1.95, -1.0], [-4.66, 1.95, -1.0]],
      collar: { y: 2.3, z0: 4.5 }, contrail: [0, 1.9, -4.8] },
    animate(acReal, time = performance.now() / 1000) {
      const V = viewerAnim;
      if (V.active && V.cycle) {
        const t = performance.now() / 1000;
        V.pitch = Math.sin(t * 1.3); V.roll = Math.sin(t * 0.9 + 1); V.yaw = Math.sin(t * 1.1 + 2); V.airbrake = 0.5 + 0.5 * Math.sin(t * 0.5);
      }
      const ac = V.active ? { input: V, airbrake: V.airbrake, t: { aoa: V.aoa, ias: 100 }, gear: V.gear, engine: V.engine ?? acReal.engine } : acReal;
      const i = ac.input, SF = cfg.surfaces;
      const sp = V.active ? i.pitch : i.pitch > 0 ? i.pitch / stabFullUp : i.pitch / stabFullDown;
      // the stabilators also roll the jet a little (differential), as the real ones do
      const st = THREE.MathUtils.clamp(sp, -1, 1) * (sp > 0 ? SF.stabUp : SF.stabDown);
      if (s.stabL) s.stabL.rotation.x = (st - i.roll * 4) * DEG;
      if (s.stabR) s.stabR.rotation.x = (st + i.roll * 4) * DEG;
      if (s.rudder) s.rudder.rotation.x = i.yaw * SF.rudder * DEG;
      // flaps (the F-5's schedule): out with angle of attack at lower speeds, and to their landing notches with the gear down
      const kt = (ac.t?.ias || 0) * 1.944, aoa = ac.t?.aoa || 0, gear = ac.gear || 0;
      let k = THREE.MathUtils.smoothstep(aoa, SF.flapAoA[0], SF.flapAoA[1]) * (1 - THREE.MathUtils.smoothstep(kt, SF.flapKt[0], SF.flapKt[1]));
      if (gear > 0.5) k = Math.max(k, kt < SF.landFlapKt[0] ? 1 : kt < SF.landFlapKt[1] ? 0.5 : 0);
      if (V.active) k = V.flaps ?? k;
      const rate = SF.flapRate / 60;
      flaps.le += THREE.MathUtils.clamp(SF.leFlap * k - flaps.le, -rate, rate);
      flaps.te += THREE.MathUtils.clamp(SF.teFlap * k - flaps.te, -rate, rate);
      for (const [, t] of extra) t.rotation.x = flaps.le * DEG;
      // flaperons: flap and aileron together (an aileron going up takes the flap back with it)
      for (const [sd, sgn] of [['L', -1], ['R', 1]]) {
        const a = THREE.MathUtils.clamp(-flaps.te + sgn * i.roll * SF.aileron, -SF.aileron - 2, SF.teFlap + 2) * DEG;
        if (s['flap' + sd]) s['flap' + sd].rotation.x = a;
        if (s['aileron' + sd]) s['aileron' + sd].rotation.x = a;
      }
      // gear: the doors open first, then the legs come down (the reverse going up); fully up, the shut doors as modelled
      const gk = V.active ? (V.gear ?? 1) : (acReal.gear || 0);
      const doorK = THREE.MathUtils.smoothstep(gk, 0, 0.15), legK = THREE.MathUtils.smoothstep(gk, 0.15, 0.85);
      for (const l of gearRig.legs) {
        l.turn.rotation.x = -(1 - legK) * l.max * DEG; l.turn.visible = gk > 0.02;
        if (l.early) l.early.visible = legK > 0.75;
        if (l.twist) l.twist.rotation.x = (1 - THREE.MathUtils.smoothstep(legK, 0.25, 0.9)) * l.twistMax * DEG;
      }
      for (const d of gearRig.doors) { d.turn.rotation.x = d.close * (1 - doorK); d.turn.visible = gk > 0.005; }
      for (const m of gearRig.bay) m.visible = gk > 0.005;
      if (gearRig.shut) gearRig.shut.visible = gk <= 0.005;
      for (const b of brakes) b.t.rotation.x = b.up * (ac.airbrake || 0) * 60 * DEG;
      canopy.rotation.x = (V.active ? V.canopy || 0 : acReal.canopy || 0) * 35 * DEG;
      const ab = THREE.MathUtils.clamp(((ac.engine ?? 0) - 1) / 0.1, 0, 1), mil = THREE.MathUtils.clamp(ac.engine ?? 0, 0, 1);
      for (const f of flames) f.update(mil, ab, time);
    },
  };
}
