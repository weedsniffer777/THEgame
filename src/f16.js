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
const CG = new THREE.Vector3(0, 2.1, 1.3);   // (ahead of the main wheels at z 0.74: it sits on its nose wheel, ~14 % of the weight)
const body = (x, y, z) => new THREE.Vector3(x, y, z).sub(CG);
REGIONS.f16 = { jag: 0.18, jagWings: true, noseZ: 7.6, tail: { z: -3.2 }, stab: { x: 1.05, y: 1.2, z: -2.0, yMax: 2.6 }, fin: { y: 2.65, z: -1.8 },
  outer: { x: 2.9, y: 2.5, z0: -1.6, z1: 2.4 }, inner: { x: 1.15, y: 2.4, z0: -1.6, z1: 3.3 } };
// lines measured off the skin (model space, at |x| or y): the wing's leading edge z = LE0 - LE_SWEEP * |x|, the
// leading-edge flaps' hinge z = LEF0 - LEF_SWEEP * |x|, the flaperons' hinge z = FLAP0 - FLAP_SLANT * |x|, the
// rudder's hinge z = RUD0 - RUD_SLANT * y
const BRK_Z = -3.47;   // the speedbrakes' seam across the strake ends (top and bottom skin): their hinge line
const LE0 = 4.10, LE_SWEEP = 0.85, LEF0 = 3.20, LEF_SWEEP = 0.73, FLAP0 = 0.0063, FLAP_SLANT = 0.145, RUD0 = -0.89, RUD_SLANT = 0.747;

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

  // ---- the nozzle's petals (pieces of their own round the exit): they open and close with the throttle (petalsTo)
  const NZ = { y: 1.9, z0: -3.62, z1: -4.42 };
  const petals = bits.filter(c => { const r = Math.hypot(c.center.x, c.center.y - NZ.y); return c.box.min.z > -4.5 && c.box.max.z < -3.55 && r > 0.15 && r < 0.65; });
  for (const c of petals) bits.splice(bits.indexOf(c), 1);
  const petalMesh = new THREE.Mesh(mergeGeometries(petals.map(c => subset(g, c.tris).toNonIndexed())), mat);
  petalMesh.userData.noSplit = petalMesh.userData.noBulk = true; model.add(petalMesh);
  const petal0 = petalMesh.geometry.attributes.position.array.slice();
  let petalK = null;
  // k: how far the exit is opened (+) or closed (-), as a fraction of its radius (0: as modelled); 0 at the petals' roots
  const petalsTo = (k) => {
    if (petalK !== null && Math.abs(k - petalK) < 0.002) return;
    petalK = k;
    const a = petalMesh.geometry.attributes.position, P = a.array;
    for (let i = 0; i < P.length; i += 3) {
      const t = THREE.MathUtils.clamp((NZ.z0 - petal0[i + 2]) / (NZ.z0 - NZ.z1), 0, 1), f = 1 + k * t;
      P[i] = petal0[i] * f; P[i + 1] = NZ.y + (petal0[i + 1] - NZ.y) * f;
    }
    a.needsUpdate = true;
  };

  // ---- the surfaces cut out of the skin
  let skinGeo = subset(g, skin.tris).toNonIndexed();
  const take = (planes) => { const [inside, rest] = cutOut(skinGeo, planes); skinGeo = rest; return inside; };
  const hung = (geo, at, axis) => { const m = new THREE.Mesh(geo, mat); m.userData.noSplit = true; return pivotOn(model, at, axis, m); };
  const OX = REGIONS.f16.outer.x;
  for (const sx of [1, -1]) {
    const sd = sx > 0 ? 'L' : 'R', span = (a, b) => [new THREE.Plane(new THREE.Vector3(sx, 0, 0), -a), new THREE.Plane(new THREE.Vector3(-sx, 0, 0), b)];
    // flaperons: the trailing edge from the root out to 3.49 m, behind their slanted hinge line (as outlined on the
    // skin: 0.78 m of chord at the root, 0.43 m at the outer end); cut at the outer wing's line (the inner piece rides the
    // inner wing as its flap, the outer one the outer wing as its aileron, on the same hinge)
    const fz = (x) => FLAP0 - FLAP_SLANT * x;                        // the hinge line, at |x|
    const flap = [new THREE.Plane(new THREE.Vector3(-FLAP_SLANT * sx, 0, -1), FLAP0), keep('y', 1.6), keep('y', 2.35, -1)];
    const fin_ = take([...span(1.07, OX), ...flap]), fout = take([...span(OX, 3.49), ...flap]);
    const fAxis = new THREE.Vector3(1, 0, -FLAP_SLANT * sx).normalize();
    s['flap' + sd] = hung(fin_, new THREE.Vector3(sx * 1.07, 1.95, fz(1.07)), fAxis);
    s['aileron' + sd] = hung(fout, new THREE.Vector3(sx * OX, 1.95, fz(OX)), fAxis);
    // leading-edge flaps: from the strake out to the tip, ahead of their hinge line (as outlined on the skin: it runs
    // less swept than the edge, 0.73 m of chord at the root, 0.36 m at the tip); cut in two the same way
    const lz = (x) => LEF0 - LEF_SWEEP * x;
    const le = [new THREE.Plane(new THREE.Vector3(LEF_SWEEP * sx, 0, 1), -LEF0), keep('y', 1.6), keep('y', 2.4, -1)];
    const lin = take([...span(1.38, OX), ...le]), lout = take([...span(OX, 4.57), ...le]);
    const leAxis = new THREE.Vector3(1, 0, -LEF_SWEEP * sx).normalize(), leAt = (x) => new THREE.Vector3(sx * x, 1.98, lz(x));
    extra.push(['wingInner' + sd, hung(lin, leAt(2), leAxis)], ['wingOuter' + sd, hung(lout, leAt(3.5), leAxis)]);
  }
  // rudder: the fin's trailing part from just above the housing at its foot up to under the cap, behind its hinge line
  // (as outlined on the skin: 0.77 m of chord at the foot, 0.34 m at the top)
  {
    const zh = (y) => RUD0 - RUD_SLANT * y;
    const rud = take([keep('x', -0.2), keep('x', 0.2, -1), keep('y', 3.12), keep('y', 4.78, -1), new THREE.Plane(new THREE.Vector3(0, -RUD_SLANT, -1), RUD0)]);
    s.rudder = hung(rud, new THREE.Vector3(0, 3.12, zh(3.12)), new THREE.Vector3(0, 1, -RUD_SLANT).normalize());
    for (const w of bits.slice()) if (w.tris.length < 60 && Math.abs(w.center.x) < 0.06 && w.center.y > 3.12 && w.center.y < 4.78 && w.center.z < zh(w.center.y)) { ride(bitMesh(w), s.rudder); bits.splice(bits.indexOf(w), 1); }
  }
  // speedbrakes (x from 0.66: between the nozzle shroud, at most 0.63, and the strake's inner wall at 0.69): the back ends of the (thin) strakes either side of the nozzle, each split along the middle into an upper
  // petal (its top skin) and a lower one (its bottom skin), hinged at the seam across them (BRK_Z, outlined on
  // the skin): they open like a clamshell, the upper up, the lower down
  const brakes = [];
  // a (non-indexed) geometry's triangles: those facing up (or, standing, above y0) and those facing down
  const bySide = (geo, y0) => {
    const P = geo.attributes.position.array, N = geo.attributes.normal?.array, up = [], dn = [];
    for (let t = 0; t < P.length / 9; t++) {
      let ny = 0;
      if (N) ny = (N[t * 9 + 1] + N[t * 9 + 4] + N[t * 9 + 7]) / 3;
      else { const ax = P[t * 9 + 3] - P[t * 9], ay = P[t * 9 + 4] - P[t * 9 + 1], az = P[t * 9 + 5] - P[t * 9 + 2], bx = P[t * 9 + 6] - P[t * 9], by = P[t * 9 + 7] - P[t * 9 + 1], bz = P[t * 9 + 8] - P[t * 9 + 2];
        const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx; ny = cy / (Math.hypot(cx, cy, cz) || 1); }
      const cyM = (P[t * 9 + 1] + P[t * 9 + 4] + P[t * 9 + 7]) / 3;
      (ny > 0.3 || (ny >= -0.3 && cyM >= y0) ? up : dn).push(t);
    }
    const pick = (list) => { const g2 = new THREE.BufferGeometry(); for (const [n, a] of Object.entries(geo.attributes)) { const sz = a.itemSize, arr = new a.array.constructor(list.length * 3 * sz); list.forEach((t, i) => arr.set(a.array.subarray(t * 3 * sz, t * 3 * sz + 3 * sz), i * 3 * sz)); g2.setAttribute(n, new THREE.BufferAttribute(arr, sz)); } return g2; };
    return [pick(up), pick(dn)];
  };
  for (const sx of [1, -1]) {
    const box = (y0, y1) => [new THREE.Plane(new THREE.Vector3(sx, 0, 0), -0.66), new THREE.Plane(new THREE.Vector3(-sx, 0, 0), 1.12), keep('z', BRK_Z, -1), keep('z', -4.7), keep('y', y0), keep('y', y1, -1)];
    // (split by the way each face looks, not by height: the bottom skin rises toward the inner tail corner, above the
    // strake's mid-height, and would go with the upper petal; only the edge walls are split at the mid-height, 1.90)
    const whole = take(box(1.60, 2.12)), [up, lo] = bySide(whole, 1.90);
    brakes.push({ t: hung(up, new THREE.Vector3(sx * 0.87, 1.90, BRK_Z), new THREE.Vector3(1, 0, 0)), up: 1 }, { t: hung(lo, new THREE.Vector3(sx * 0.87, 1.90, BRK_Z), new THREE.Vector3(1, 0, 0)), up: -1 });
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
  const flames = [afterburner(cfg.afterburner, { width: 2.1, length: 1.3, gain: 1.6 })];   // (a plume as broad as the nozzle)
  for (const f of flames) { f.group.position.copy(NOZ); f.group.scale.set(2.1, 2.1, 1.4); model.add(f.group); model.updateMatrixWorld(true); model.getObjectByName('part:tail')?.attach(f.group); }
  model.updateMatrixWorld(true); model.getObjectByName('part:tail')?.attach(petalMesh);
  let nozK = 0;

  // (the damage split hangs the surfaces' hinges straight onto their parts, which leaves each with its hinge's tilt as
  // its resting orientation: they're turned from that, about their own hinge axis)
  const rest = new Map(Object.values(s).map(t => [t, t.quaternion.clone()])), _q = new THREE.Quaternion(), AX = new THREE.Vector3(1, 0, 0);
  const turn = (t, a) => { if (t) t.quaternion.copy(rest.get(t)).multiply(_q.setFromAxisAngle(AX, a)); };
  model.position.copy(CG).negate();
  const object = new THREE.Group().add(model);
  const SFc = cfg.surfaces, DEG = Math.PI / 180;
  const stabFullUp = Math.sin(SFc.stabFullAoA * DEG) * cfg.pitchStability / cfg.pitchControl;
  const stabFullDown = Math.sin(SFc.stabFullNegAoA * DEG) * cfg.pitchStability / cfg.pitchControl;
  const flaps = { le: 0, te: 0 };
  // stations: the four underwing pylons carry long-range missiles, the wingtip rails heat seekers (fired from the end of the list)
  const pylonY = 1.44, tipY = 1.78;   // (each missile just under its launcher)
  const rails = [body(3.06, pylonY, 1.03), body(-3.06, pylonY, 1.03), body(4.02, pylonY, 0.41), body(-4.02, pylonY, 0.41), body(4.64, tipY, 0.2), body(-4.64, tipY, 0.2)];
  return { gearRig, surfaces: s, leFlaps: extra, brakes,   // (surfaces / leFlaps / brakes: dev probes)
    object, model, setPaint: async () => {},
    cg: CG.clone(), nozzles: [NOZ.clone()], plumeLen: 5.5,                     // (full burner: the heat haze starts past the plume)
    rails, railKinds: ['long', 'long', 'long', 'long', 'ir', 'ir'],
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
      const sr = (SF.stabRoll ?? 4) * i.roll;
      turn(s.stabL, THREE.MathUtils.clamp(st - sr, -SF.stabDown, SF.stabUp) * DEG);
      turn(s.stabR, THREE.MathUtils.clamp(st + sr, -SF.stabDown, SF.stabUp) * DEG);
      turn(s.rudder, i.yaw * SF.rudder * DEG);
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
        turn(s['flap' + sd], a); turn(s['aileron' + sd], a);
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
      // the nozzle: wide open at idle and in burner, closed well down at full dry power (moving over about a second)
      const want = (0.03 - 0.25 * mil) + 0.33 * ab;   // (dry full power: closed to ~-22 %; full burner ~+11 %)
      nozK += THREE.MathUtils.clamp(want - nozK, -0.012, 0.012);
      petalsTo(nozK);
      for (const f of flames) { const sc = 2.1 * (1 + 0.85 * nozK); f.group.scale.x = f.group.scale.y = sc; }
    },
  };
}
