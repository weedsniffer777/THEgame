import * as THREE from 'three';
import { loadGltfJson } from './gltf.js';
import { splitAirframe, REGIONS, classify } from './damage.js';
import { tagTextures } from './paint.js';
import { viewerAnim, clipGeometry, afterburner } from './jet.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { pieces, subset, hingeOf, pivotOn, ragged } from './rig.js';
import { addPilots } from './pilot.js';
import { addStars } from './stars.js';

// The Su-30 (dev kit only for now) from "[PBR] Sukhoi Su-30" by Immersive3D (CC-BY 4.0; converted by
// tools/model/su30_pack.py, its paint toned by tools/paint/su30_tone.py). Same interface as loadJet (jet.js).
// Its meshes: Airframe (one mesh, one material) and Canopy (the glass). The airframe's pieces (welded by position): the
// skin, and pieces of their own: the stabilators, flaperons (inner, with the piece ahead of each under the wing's
// trailing edge, and outer), leading-edge flaps (inner and outer), rudders, the two nozzles, the gear, pylons, rails,
// antennas and the cockpit. Inside the skin, parts of it that are their own runs of vertices (not welded to the rest:
// the texture's seams) are picked out by the box they lie in: the canopy's frame, the dorsal airbrake, the main gear's
// doors and the nose bay's door.
// Model space: +Z nose, +Y up, +X left wing (wheels on y = 0).
const CG = new THREE.Vector3(0, 2.3, -1.9);
const body = (x, y, z) => new THREE.Vector3(x, y, z).sub(CG);
const R_LONG = 0.1, R_IR = 0.06;   // its long-range missile and heat seeker (missiles.js r77 / r60): their bodies' radius (m)
const GUN = { x: -1.1, y: 2.45, z: 3.4 };   // the 30 mm cannon's port, in the right-hand wing root (-X)
// (the twin fins are one part; the outer wing breaks between the outer two pylons, the inner at the nacelle's side)
REGIONS.su30 = { jag: 0.18, jagWings: true, noseZ: 6.3, tail: { z: -8.0 }, fin: { y: 3.05, z: -4.0, twin: true },
  outer: { x: 5.0, y: 2.95, z0: -7.0, z1: 0.6 }, inner: { x: 2.5, y: 2.95, z0: -6.4, z1: 0.6 } };
const DEG = Math.PI / 180;
const _mInv = new THREE.Matrix4(), _e = new THREE.Vector3(), _d = new THREE.Vector3(), _p = new THREE.Vector3(), _k = new THREE.Vector3(), _u = new THREE.Vector3(), _v = new THREE.Vector3(), _w = new THREE.Vector3();
const NOZ = { x: 1.135, y: 2.005, z0: -8.19, z1: -9.45, cant: 32 };   // each nozzle's axis (at |x|), its front and its exit

// a geometry's triangles (a list of them) grouped by runs of shared vertex indices (not welded by position)
function runs(g, tris) {
  const idx = g.index.array, par = new Map();
  const find = (a) => { let r = a; while (par.get(r) !== r) r = par.get(r); while (par.get(a) !== r) { const n = par.get(a); par.set(a, r); a = n; } return r; };
  const join = (a, b) => { if (!par.has(a)) par.set(a, a); if (!par.has(b)) par.set(b, b); const ra = find(a), rb = find(b); if (ra !== rb) par.set(ra, rb); };
  for (const t of tris) { join(idx[3 * t], idx[3 * t + 1]); join(idx[3 * t + 1], idx[3 * t + 2]); }
  const groups = new Map(), pos = g.attributes.position, v = new THREE.Vector3();
  for (const t of tris) { const r = find(idx[3 * t]); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(t); }
  return [...groups.values()].map(tl => { const box = new THREE.Box3(); for (const t of tl) for (let k = 0; k < 3; k++) box.expandByPoint(v.fromBufferAttribute(pos, idx[3 * t + k])); return { tris: tl, box }; });
}
const vertsOf = (g, tris) => { const pos = g.attributes.position, idx = g.index.array, out = []; for (const t of tris) for (let k = 0; k < 3; k++) out.push(new THREE.Vector3().fromBufferAttribute(pos, idx[3 * t + k])); return out; };
// a surface's hinge through the centre of its rounded nose: at each end, the front 0.15 m of it, half way up, as far
// back from the tip as it is half thick
function noseHinge(vs) {
  const xs = vs.map(v => Math.abs(v.x)), lo = Math.min(...xs), hi = Math.max(...xs), band = (hi - lo) * 0.15;
  const end = (near) => { const sel = vs.filter(v => Math.abs(Math.abs(v.x) - near) <= band), zMax = Math.max(...sel.map(v => v.z)), f = sel.filter(v => v.z > zMax - 0.15);
    const y0 = Math.min(...f.map(v => v.y)), y1 = Math.max(...f.map(v => v.y)), x = f.reduce((t, v) => t + v.x, 0) / f.length;
    return new THREE.Vector3(x, (y0 + y1) / 2, zMax - (y1 - y0) / 2); };
  const A = end(lo), axis = end(hi).sub(A).normalize();
  if (axis.x < 0) axis.negate();
  return { at: A, axis };
}
const merge = (list) => { const l = list.filter(x => x.attributes.position.count).map(x => x.index ? x.toNonIndexed() : x); return l.length > 1 ? mergeGeometries(l) : l[0]; };

export async function loadSu30(url, cfg, { stars = false } = {}) {
  const gltf = await loadGltfJson(url);
  tagTextures(gltf);
  const model = new THREE.Group();
  model.add(gltf.scene); model.updateMatrixWorld(true);
  const M = {}, all = [];
  model.traverse(o => { if (o.isMesh) all.push(o); });
  for (const o of all) {
    o.removeFromParent(); o.position.set(0, 0, 0); o.rotation.set(0, 0, 0); o.scale.set(1, 1, 1); model.add(o); M[o.name] = o;
    if (o.material.map) o.material.map.anisotropy = 4;
  }
  model.remove(gltf.scene);
  const hull = M.Airframe, mat = hull.material;
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x0c0f12, metalness: 0, roughness: 0.03, transparent: true, opacity: 0.28, envMapIntensity: 2.2, depthWrite: false });
  M.Canopy.material = glassMat; M.Canopy.userData.noSplit = M.Canopy.userData.noBulk = true;

  const g = hull.geometry, comps = pieces(g).sort((a, b) => b.tris.length - a.tris.length);
  const skin = comps[0], s = {}, extra = [];
  let bits = comps.slice(1);
  const side = (c) => c.center.x > 0 ? 'L' : 'R';
  const size = (c) => c.box.getSize(new THREE.Vector3());
  const ax = (c) => Math.abs(c.center.x);
  const pick = (test) => { const got = bits.filter(test); bits = bits.filter(c => !got.includes(c)); return got; };
  const meshOf = (list, m = mat) => { const ms = new THREE.Mesh(merge(list.map(c => subset(g, c.tris))), m); ms.userData.noSplit = ms.userData.noBulk = true; return ms; };

  // ---- stabilators: turning about a line across the jet near the root's mid-chord, along their anhedral
  for (const c of pick(c => c.tris.length > 100 && ax(c) > 1.8 && c.center.z < -7 && c.center.y < 2.2 && size(c).x > 2.5)) {
    const vs = vertsOf(g, c.tris), sx = Math.sign(c.center.x), x0 = Math.min(Math.abs(c.box.min.x), Math.abs(c.box.max.x));
    const n = vs.length, mx = vs.reduce((t, v) => t + Math.abs(v.x), 0) / n, my = vs.reduce((t, v) => t + v.y, 0) / n;
    const b = vs.reduce((t, v) => t + (Math.abs(v.x) - mx) * (v.y - my), 0) / vs.reduce((t, v) => t + (Math.abs(v.x) - mx) ** 2, 0);
    const root = vs.filter(v => Math.abs(v.x) < x0 + 0.3), zf = Math.max(...root.map(v => v.z)), za = Math.min(...root.map(v => v.z));
    const at = new THREE.Vector3(sx * x0, my + b * (x0 - mx), zf - 0.4 * (zf - za)), axis = new THREE.Vector3(1, sx * b, 0).normalize();
    // (riding it: the static wicks on its trailing edge and the small fence on its root)
    const rides = pick(r => r.tris.length <= 70 && Math.sign(r.center.x) === sx && ax(r) > x0 + 0.1 && ax(r) < Math.max(Math.abs(c.box.min.x), Math.abs(c.box.max.x)) + 0.1 && r.box.min.z > c.box.min.z - 0.2 && r.box.max.z < c.box.max.z + 0.1 && r.center.y > 1.8 && r.center.y < 2.45);
    s['stab' + side(c)] = pivotOn(model, at, axis, meshOf([c, ...rides]));
  }
  // ---- canards: all-moving, turning about a line across the jet at ~half their root chord, along their dihedral
  for (const c of pick(c => c.tris.length >= 30 && c.tris.length <= 45 && ax(c) > 2.3 && ax(c) < 3.0 && c.center.z > 0 && c.center.z < 2.5 && c.center.y > 2.2 && c.center.y < 2.6 && size(c).x > 1.0)) {
    const vs = vertsOf(g, c.tris), sx = Math.sign(c.center.x), x0 = Math.min(Math.abs(c.box.min.x), Math.abs(c.box.max.x));
    const n = vs.length, mx = vs.reduce((t, v) => t + Math.abs(v.x), 0) / n, my = vs.reduce((t, v) => t + v.y, 0) / n;
    const b = vs.reduce((t, v) => t + (Math.abs(v.x) - mx) * (v.y - my), 0) / vs.reduce((t, v) => t + (Math.abs(v.x) - mx) ** 2, 0);
    const root = vs.filter(v => Math.abs(v.x) < x0 + 0.25), zf = Math.max(...root.map(v => v.z)), za = Math.min(...root.map(v => v.z));
    const at = new THREE.Vector3(sx * x0, my + b * (x0 - mx), zf - 0.5 * (zf - za)), axis = new THREE.Vector3(1, sx * b, 0).normalize();
    s['canard' + side(c)] = pivotOn(model, at, axis, meshOf([c]));
  }
  // ---- flaperons: inner (with the piece ahead of it, under the wing's trailing edge) and outer, hung on their front edges
  for (const sd of ['L', 'R']) {
    const mine = (c) => side(c) === sd;
    const inner = pick(c => mine(c) && c.tris.length > 100 && c.tris.length < 135 && ax(c) > 3 && ax(c) < 4.5 && c.center.z < -4.8 && c.center.z > -6 && size(c).x > 2.5)[0];
    const cove = pick(c => mine(c) && c.tris.length > 60 && c.tris.length < 90 && ax(c) > 3 && ax(c) < 4.5 && c.center.z < -4.5 && c.center.z > -5.5 && size(c).x > 2.5);
    const outer = pick(c => mine(c) && c.tris.length > 130 && c.tris.length < 160 && ax(c) > 5.5 && ax(c) < 7 && c.center.z < -5.5 && size(c).y < 0.15)[0];
    // (the inner one turns about the centre of its rounded nose (the cove piece's), which sits in the wing's hollow
    // trailing edge: about its tip, the nose swung out of the wing and opened a gap)
    // (the small hinge fairings standing on each flaperon's top near its front ride it: left on the wing they floated
    // over the gap as it drooped)
    const tabs = (f) => { const x0 = Math.min(Math.abs(f.box.min.x), Math.abs(f.box.max.x)), x1 = Math.max(Math.abs(f.box.min.x), Math.abs(f.box.max.x));
      return pick(r => mine(r) && r.tris.length <= 24 && ax(r) > x0 && ax(r) < x1 + 0.25 && r.center.y > 2.45 && r.center.y < 2.7 && r.center.z > f.box.min.z && r.center.z < f.box.max.z + 0.3 && size(r).x < 0.2); };
    const innerTabs = inner ? tabs(inner) : [], outerTabs = outer ? tabs(outer) : [];
    if (inner) { const h = cove.length ? noseHinge(vertsOf(g, cove.flatMap(c => c.tris))) : hingeOf(g, inner.tris, 'x'); s['flap' + sd] = pivotOn(model, h.at, h.axis, meshOf([inner, ...cove, ...innerTabs])); }
    if (outer) { const h = hingeOf(g, outer.tris, 'x'); s['aileron' + sd] = pivotOn(model, h.at, h.axis, meshOf([outer, ...outerTabs])); }
    // leading-edge flaps: hinged along their back edges, drooping
    for (const [nm, test] of [['leInner', (c) => c.tris.length >= 30 && c.tris.length <= 40 && ax(c) > 3 && ax(c) < 4], ['leOuter', (c) => c.tris.length >= 20 && c.tris.length <= 28 && ax(c) > 5.5 && ax(c) < 6.2 && c.center.z > -4 && size(c).x > 1.2]]) {
      const c = pick(c => mine(c) && c.center.y > 2.3 && test(c))[0]; if (!c) continue;
      const vs = vertsOf(g, c.tris), lo = Math.min(...vs.map(v => Math.abs(v.x))), hi = Math.max(...vs.map(v => Math.abs(v.x))), band = (hi - lo) * 0.12;
      // (on its back edge, half way through its thickness: the inner end is thick, and hinged at its bottom corner the
      // flap's top swung forward as it drooped)
      const end = (near) => { const sel = vs.filter(v => Math.abs(Math.abs(v.x) - near) <= band), zMin = Math.min(...sel.map(v => v.z)), f = sel.filter(v => v.z < zMin + 0.05);
        const ys = f.map(v => v.y), c = f.reduce((t, v) => t.add(v), new THREE.Vector3()).divideScalar(f.length); c.y = (Math.min(...ys) + Math.max(...ys)) / 2; return c; };
      const A = end(lo), B = end(hi), axis = B.clone().sub(A).normalize();
      if (axis.x < 0) axis.negate();
      extra.push([(nm === 'leInner' ? 'wingInner' : 'wingOuter') + sd, pivotOn(model, A, axis, meshOf([c])), nm]);
    }
  }
  // ---- rudders, hinged along their front edges (each on its own fin; the two fins are one part)
  const rudders = pick(c => c.tris.length >= 30 && c.tris.length <= 50 && ax(c) > 2 && ax(c) < 2.3 && c.center.y > 3 && size(c).y > 1.8)
    .map(c => { const h = hingeOf(g, c.tris, 'y'); return pivotOn(model, h.at, h.axis, meshOf([c])); });
  s.rudder = rudders[0];
  // ---- the nozzles: thrust vectoring with the controls, each in its own plane canted outward (NOZ.cant from upright,
  // so differential deflection yaws as well as rolls), and opening and shutting with the throttle. A nozzle doesn't turn
  // as one rigid piece about its front ring (that opened a gap at the joint): it bends, the turn growing from nothing at
  // the ring to the full deflection at the exit, so the joint stays closed. pv carries the full turn (for the flame).
  const nozzles = [];
  for (const c of pick(c => c.tris.length > 200 && c.tris.length < 300 && ax(c) > 0.8 && ax(c) < 1.5 && c.center.z < -8)) {
    const sx = Math.sign(c.center.x), m = meshOf([c]);
    m.geometry = m.geometry.clone(); m.geometry.translate(-sx * NOZ.x, -NOZ.y, -NOZ.z0);
    const hold = new THREE.Object3D(); hold.position.set(sx * NOZ.x, NOZ.y, NOZ.z0); hold.add(m); model.add(hold);
    const pv = new THREE.Object3D(); pv.position.copy(hold.position); model.add(pv);
    const axis = new THREE.Vector3(Math.cos(NOZ.cant * DEG), -sx * Math.sin(NOZ.cant * DEG), 0);   // (its bend axis: across its canted plane)
    nozzles.push({ hold, pv, m, sx, axis, d: 0, p0: m.geometry.attributes.position.array.slice() });
  }
  let nozK = null;
  const _nq = new THREE.Quaternion(), _nqi = new THREE.Quaternion(), _nv = new THREE.Vector3(), _nd = new THREE.Vector3(), _nz = new THREE.Vector3(0, 0, 1);
  const nozzlesTo = (k) => {   // k: how far the exit is opened (+) or closed (-) as a fraction of its radius, nothing at the front
    const moved = nozzles.some(n => Math.abs(n.d - (n.d0 ?? 1e9)) > 0.0005);
    if (!moved && nozK !== null && Math.abs(k - nozK) < 0.002) return;
    nozK = k;
    for (const n of nozzles) {
      n.d0 = n.d;
      const a = n.m.geometry.attributes.position, P = a.array, L = NOZ.z0 - NOZ.z1;
      for (let i = 0; i < P.length; i += 3) {
        const z = -n.p0[i + 2], t = THREE.MathUtils.clamp((z - 0.25) / (L - 0.25), 0, 1), f = 1 + k * t;
        _nv.set(n.p0[i] * f, n.p0[i + 1] * f, n.p0[i + 2]);
        const b = THREE.MathUtils.clamp(z / L, 0, 1);
        if (n.d) _nv.applyQuaternion(_nq.setFromAxisAngle(n.axis, n.d * b * b * (3 - 2 * b) * 0.5 + n.d * b * 0.5));
        P[i] = _nv.x; P[i + 1] = _nv.y; P[i + 2] = _nv.z;
      }
      a.needsUpdate = true;
      n.pv.quaternion.setFromAxisAngle(n.axis, n.d);
      // the flame (disc and liner, 0.05-0.47 m in from the exit) laid along the bent nozzle's own centreline there, not
      // turned rigidly with the exit: turned whole, its deep end slid into the nozzle's wall (the wall showed through it)
      if (n.fg) {
        const ctr = (z, out) => { const b = THREE.MathUtils.clamp(z / L, 0, 1); return out.set(0, 0, -z).applyQuaternion(_nq.setFromAxisAngle(n.axis, n.d * b * b * (3 - 2 * b) * 0.5 + n.d * b * 0.5)); };
        const lip = ctr(L - 0.05, _nv), deep = ctr(L - 0.47, _nd);
        _nd.sub(lip).normalize();                                   // (toward the front: the group's +z)
        _nqi.setFromAxisAngle(n.axis, -n.d);
        n.fg.position.copy(lip).applyQuaternion(_nqi);
        n.fg.quaternion.copy(_nqi).multiply(_nq.setFromUnitVectors(_nz, _nd));
      }
    }
  };

  // ---- the parts of the skin that are their own runs of vertices, picked by the box they lie in
  const skinRuns = runs(g, skin.tris);
  let skinTris = new Set(skin.tris);
  const inBox = (lo, hi) => { const b = new THREE.Box3(new THREE.Vector3(...lo), new THREE.Vector3(...hi)); const got = skinRuns.filter(r => b.containsBox(r.box)); for (const r of got) for (const t of r.tris) skinTris.delete(t); return got; };
  // canopy: the frame (everything of the skin round the glass aft of the windscreen's arch) and the glass behind the
  // arch, hinged at its back end, lifting
  const frame = inBox([-0.53, 2.9, 2.8], [0.53, 4.1, 6.02]);
  const canopyGroup = new THREE.Group();
  {
    const back = clipGeometry(M.Canopy.geometry.index ? M.Canopy.geometry.toNonIndexed() : M.Canopy.geometry, new THREE.Plane(new THREE.Vector3(0, 0, -1), 5.87));
    M.Canopy.geometry = clipGeometry(M.Canopy.geometry.index ? M.Canopy.geometry.toNonIndexed() : M.Canopy.geometry, new THREE.Plane(new THREE.Vector3(0, 0, 1), -5.87));
    const gm = new THREE.Mesh(back, glassMat); gm.userData.noSplit = gm.userData.noBulk = true; canopyGroup.add(gm);
    canopyGroup.add(meshOf(frame));
  }
  const canopy = pivotOn(model, new THREE.Vector3(0, 3.8, 2.86), new THREE.Vector3(1, 0, 0), canopyGroup);
  // the dorsal airbrake behind the cockpit, hinged at its front edge; a dark well under it
  // (the actuator's trough down the spine under it, ending in a box at its aft end, is the fuselage's: it stays; so does
  // the red base under the brake, the one run of the brake's inside painted red (its texture's red, sampled at its
  // corners), left bare when the brake lifts)
  const uvA = g.attributes.uv, img = mat.map?.image;
  let px = null;
  if (img?.width) { const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height; const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(img, 0, 0); px = cx.getImageData(0, 0, img.width, img.height); }
  const base = (r) => {
    if (!px || r.tris.length < 10) return false;
    let R = 0, G = 0, n = 0;
    for (const t of r.tris) for (let j = 0; j < 3; j++) {
      const v = g.index.array[3 * t + j], u = ((uvA.getX(v) % 1) + 1) % 1, w = ((uvA.getY(v) % 1) + 1) % 1;
      const o = 4 * (Math.floor((mat.map.flipY ? 1 - w : w) * (px.height - 1)) * px.width + Math.floor(u * (px.width - 1)));
      R += px.data[o]; G += px.data[o + 1]; n++;
    }
    return R / n > 90 && R > 1.8 * G;
  };
  const brakeRuns = inBox([-0.56, 2.7, -2.1], [0.56, 3.62, 1.23]).filter(r => {
    const trough = (r.box.max.x - r.box.min.x < 0.2 && r.box.min.z < -2 && r.box.max.z > 0.3) || base(r);
    if (trough) for (const t of r.tris) skinTris.add(t);
    return !trough;
  });
  const brakeMesh = meshOf(brakeRuns);
  const airbrake = pivotOn(model, new THREE.Vector3(0, 3.56, 1.2), new THREE.Vector3(1, 0, 0), brakeMesh);
  {
    const wellGeo = brakeMesh.geometry.clone(); wellGeo.translate(0, -0.12, 0);
    const well = new THREE.Mesh(wellGeo, new THREE.MeshBasicMaterial({ color: 0x0b0c0d })); well.userData.noSplit = true; well.name = 'brakeWell'; model.add(well);
  }
  const ends = (list) => {   // a rod's two ends: the means of its vertices near each end of its longest extent
    const vs = list.flatMap(c => vertsOf(g, c.tris)), c0 = vs.reduce((t, v) => t.add(v), new THREE.Vector3()).divideScalar(vs.length);
    const far = (from) => vs.reduce((m, v) => (v.distanceTo(from) > m.distanceTo(from) ? v : m), vs[0]);
    const A = far(c0), B = far(A), near = (P) => { const f = vs.filter(v => v.distanceTo(P) < 0.04); return f.reduce((t, v) => t.add(v), new THREE.Vector3()).divideScalar(f.length); };
    return [near(A), near(B)];
  };
  // its actuator: a telescoping piston from the box at the aft end of its trough on the spine (fixed) to the red
  // fitting under the brake (riding it); the piece at each end keeps to its own end, both turned along the line
  // between them, so it stands up as the brake opens
  const brakeAct = [];
  {
    const act = pick(c => ax(c) < 0.1 && c.tris.length <= 30 && c.center.y > 2.8 && c.center.y < 3.3 && c.center.z < -0.3 && c.center.z > -1.7);
    const mount = act.find(c => c.box.max.z - c.box.min.z < 0.3), tubes = act.filter(c => c !== mount);
    if (mount && tubes.length === 2) {
      const E = mount.box.getCenter(new THREE.Vector3());
      const [e0, e1] = ends(tubes), F = e0.distanceTo(E) > e1.distanceTo(E) ? e0 : e1;
      const mm = meshOf([mount]); model.add(mm); model.updateMatrixWorld(true); airbrake.attach(mm);
      const eL = airbrake.worldToLocal(model.localToWorld(E.clone())), d0 = E.clone().sub(F).normalize();
      for (const c of tubes) {
        const atE = c.center.distanceTo(E) < c.center.distanceTo(F), P = atE ? E : F, m = meshOf([c]);
        m.geometry = m.geometry.clone(); m.geometry.translate(-P.x, -P.y, -P.z); m.position.copy(P); model.add(m);
        brakeAct.push({ m, atE, F, eL, d0 });
      }
    }
  }
  // ---- gear (modelled down, its doors hanging open). Solved offline (tools in the scratch work, not shipped), as the
  // F-16's: each door turns about the line where it meets the skin (the two points of it that lie on the skin), shut
  // when its free edge lies on the nacelle's side (main doors: the fairing between nacelle and wing) or across the bay
  // (the nose's one long door, on the left); each leg folds whole about its solved hinge, twisting along its strut on
  // the way, so that folded everything of it lies inside the shut jet; the main legs' drag braces fold at a knee, the
  // actuators telescope between their ends. The links on the nacelle's lens below each main leg are the nacelle's.
  const gearRig = { legs: [], doors: [], braces: [], rods: [], hide: [] };
  const V3 = (a) => new THREE.Vector3(...a), XA = new THREE.Vector3(1, 0, 0), ZA = new THREE.Vector3(0, 0, 1);
  const mx = (v, sx) => new THREE.Vector3(sx * v.x, v.y, v.z);
  const door = (list, A, B, close) => {
    if (!list.length) return;
    const axis = B.clone().sub(A).normalize();
    const turn = pivotOn(model, A, axis, meshOf(list));
    gearRig.doors.push({ turn, close: close * DEG });
    return turn;
  };
  const inBoxAll = (lo, hi) => { const b = new THREE.Box3(new THREE.Vector3(...lo), new THREE.Vector3(...hi)); return [...inBox(lo, hi), ...pick(c => c.tris.length < 200 && b.containsBox(c.box))]; };
  const boxOf = (sx, lo, hi) => sx > 0 ? [lo, hi] : [[-hi[0], lo[1], lo[2]], [-lo[0], hi[1], hi[2]]];
  // a leg: base > pivot (at P, x along the fold axis) > fold > (the strut's line through P) > twist > the leg's meshes
  const legOf = (list, wheelC, P, axis, fold, tws) => {
    const base = new THREE.Object3D(); model.add(base);
    const pv = new THREE.Object3D(); pv.position.copy(P); pv.quaternion.setFromUnitVectors(XA, axis); base.add(pv);
    const fo = new THREE.Object3D(); pv.add(fo);
    const tw = new THREE.Object3D(); tw.position.copy(P); tw.quaternion.setFromUnitVectors(XA, wheelC.clone().sub(P).normalize()); model.add(tw); model.updateMatrixWorld(true); fo.attach(tw);
    const twist = new THREE.Object3D(); tw.add(twist);
    const lm = meshOf(list); model.add(lm); model.updateMatrixWorld(true); twist.attach(lm);
    const leg = { base, fold: fo, twist, fold0: fold * DEG, tw0: tws * DEG };
    gearRig.legs.push(leg); return leg;
  };
  const atLeg = (leg, P) => { model.updateMatrixWorld(true); return leg.twist.worldToLocal(model.localToWorld(P.clone())); };
  // a rod from a fixed end F to an end E riding a leg: laid along +z from F, turned and stretched to E each frame
  const rod = (list, F, E, leg) => {
    const m = meshOf(list), dir = E.clone().sub(F), len = dir.length();
    m.geometry = m.geometry.clone(); m.geometry.translate(-F.x, -F.y, -F.z);
    m.geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(dir.normalize(), ZA));
    m.position.copy(F); model.add(m);
    gearRig.rods.push({ m, F, len, eL: atLeg(leg, E), leg });
  };
  // a drag brace: its upper half turns about its airframe end F, its lower half rides the leg's end E, the two meeting
  // at a knee found each frame (bending toward pole)
  const brace = (upList, lowList, pole, leg) => {
    const [u0, u1] = ends(upList), [l0, l1] = ends(lowList);
    const pairs = [[u0, l0, u1, l1], [u0, l1, u1, l0], [u1, l0, u0, l1], [u1, l1, u0, l0]];
    const [ku, kl, F, E0] = pairs.reduce((b, q) => (q[0].distanceTo(q[1]) < b[0].distanceTo(b[1]) ? q : b));
    const K0 = ku.clone().add(kl).multiplyScalar(0.5);
    const up = meshOf(upList), low = meshOf(lowList); model.add(up); model.add(low);
    gearRig.braces.push({ up, low, F, E0, K0, a: K0.distanceTo(F), b: K0.distanceTo(E0), pole, eL: atLeg(leg, E0), leg });
  };
  for (const sx of [1, -1]) {
    const mine = (c) => Math.sign(c.center.x) === sx, X = (c) => sx * c.center.x;
    // the main doors: the long aft one (with its actuator link) and the forward one
    let [lo, hi] = boxOf(sx, [2.0, 1.45, -4.55], [2.55, 2.35, -1.85]);
    const aft = inBoxAll(lo, hi); [lo, hi] = boxOf(sx, [1.8, 2.0, -2.25], [2.3, 2.45, -2.05]); aft.push(...pick(c => c.tris.length < 40 && new THREE.Box3(V3(lo), V3(hi)).containsBox(c.box)));
    door(aft, mx(V3([2.195, 2.169, -3.681]), sx), mx(V3([2.053, 2.300, -1.976]), sx), -79.5 * sx);
    // (the forward one's actuator: a piston from its cylinder in the nacelle out to the door, telescoping with it; left
    // as modelled it stuck out of the shut door)
    const fwdAct = pick(c => mine(c) && c.tris.length === 8 && X(c) > 2.05 && X(c) < 2.35 && c.center.y > 2.1 && c.center.y < 2.4 && c.center.z > -1.75 && c.center.z < -1.5);
    [lo, hi] = boxOf(sx, [2.15, 1.35, -1.95], [2.8, 2.4, -0.4]);
    const fwd = door(inBoxAll(lo, hi), mx(V3([2.347, 2.328, -1.645]), sx), mx(V3([2.287, 2.368, -1.146]), sx), -81.5 * sx);
    // (and its cylinder, whose end shows at the shut door's edge: put away with the gear)
    const fwdCyl = pick(c => mine(c) && c.tris.length === 22 && X(c) > 1.85 && X(c) < 2.05 && c.center.y > 2.35 && c.center.y < 2.55 && c.center.z > -1.75 && c.center.z < -1.5);
    if (fwdCyl.length) { const m = meshOf(fwdCyl); model.add(m); gearRig.hide.push(m); }
    if (fwdAct.length && fwd) { const [e0, e1] = ends(fwdAct), F = Math.abs(e0.x) < Math.abs(e1.x) ? e0 : e1, E = F === e0 ? e1 : e0; rod(fwdAct, F, E, { twist: fwd }); }
    // the leg (strut, wheel, fork, links on the strut)
    const braceUp = pick(c => mine(c) && c.tris.length === 16 && X(c) > 1.7 && X(c) < 1.8 && c.center.z < -4.1 && c.center.z > -4.7);
    const braceLow = pick(c => mine(c) && c.tris.length === 28 && X(c) > 1.7 && X(c) < 1.8 && c.center.y > 1.8 && c.center.z < -3.6 && c.center.z > -4.3);
    const act = pick(c => mine(c) && c.tris.length === 10 && sx * c.box[sx > 0 ? 'min' : 'max'].x < 1.6 && c.center.y > 1.9 && c.center.z > -3.4 && c.center.z < -3.0);
    const legList = pick(c => mine(c) && X(c) > 1.68 && X(c) < 2.45 && c.box.max.y < 2.42 && c.center.z > -3.9 && c.center.z < -2.75 && c.tris.length < 400
      && !(sx * c.box[sx > 0 ? 'max' : 'min'].x < 1.85 && c.center.y > 1.1 && c.center.y < 1.4));
    if (!legList.length) continue;
    const wheel = legList.reduce((a, c) => (c.tris.length > a.tris.length ? c : a), legList[0]).center;
    // (solved for the left leg: hinge P, fold axis by azimuth / elevation, fold and twist; the right one its mirror:
    // the axis' x flipped and the turns reversed (a mirrored turn: flipping the whole axis as well would undo it))
    const P = mx(V3([1.8785, 2.2467, -3.4286]), sx), az = 51.0367 * DEG, el = 43.303 * DEG;
    const axis = mx(new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), -Math.cos(el) * Math.sin(az)), sx);
    const leg = legOf(legList, wheel, P, axis, -129.99 * sx, 59.28 * sx);
    if (braceUp.length && braceLow.length) brace(braceUp, braceLow, new THREE.Vector3(sx * 0.3, 1, 0).normalize(), leg);
    if (act.length) { const [e0, e1] = ends(act), F = e0.y > e1.y ? e0 : e1, E = e0.y > e1.y ? e1 : e0; rod(act, F, E, leg); }
  }
  // the nose: one long door on the left closing across the bay (the bay's right side is its wall), with its bump and
  // its actuator; the leg folding forward about its trunnion; its actuators back to the fuselage behind the bay
  const nd = inBox([-0.55, 1.1, 2.4], [-0.2, 2.1, 5.35]);
  nd.push(...pick(c => c.tris.length < 60 && c.center.x < -0.2 && c.center.x > -0.45 && c.center.z > 3.5 && c.center.z < 4.3 && c.center.y > 1.4 && c.box.max.y < 2.6));
  // (its actuator, from the bay's roof down to the bracket on the door, telescopes rather than turning with the door
  // out through the skin)
  const ndAct = nd.filter(c => c.box.min.y > 1.75 && c.box.max.y > 2.1 && c.center.x > -0.3);
  const ndTurn = door(nd.filter(c => !ndAct.includes(c)), V3([-0.394, 2.021, 2.569]), V3([-0.318, 1.842, 5.271]), 88);
  if (ndAct.length && ndTurn) { const [e0, e1] = ends(ndAct), F = e0.y > e1.y ? e0 : e1, E = e0.y > e1.y ? e1 : e0; rod(ndAct, F, E, { twist: ndTurn }); }
  {
    const nActs = pick(c => Math.abs(c.center.x) < 0.1 && (c.tris.length === 20 || c.tris.length === 12) && c.box.min.z < 1.6 && c.box.max.z > 2.4);
    const legList = pick(c => Math.abs(c.center.x) < 0.35 && c.center.z > 2.35 && c.center.z < 3.3 && c.box.max.y < 2.3 && c.box.min.y < 2.25 && c.tris.length < 500);
    if (legList.length) {
      const wheel = legList.reduce((a, c) => (c.tris.length > a.tris.length ? c : a), legList[0]).center;
      const leg = legOf(legList, new THREE.Vector3(0, wheel.y, wheel.z), V3([0, 2.19, 2.642]), XA.clone(), -86.47, 0);
      for (const c of nActs) { const [e0, e1] = ends([c]), F = e0.z < e1.z ? e0 : e1, E = e0.z < e1.z ? e1 : e0; rod([c], F, E, leg); }
    }
  }

  // the skin left: ragged breaks along each damage line (rig.js)
  let skinGeo = subset(g, [...skinTris]).toNonIndexed();
  {
    const R = REGIONS.su30;
    for (const sx of [1, -1]) for (const X of [R.outer.x, R.inner.x]) skinGeo = ragged(skinGeo, 'x', sx * X, [['z', -6.6, 0.6, 0.3]]);
    for (const Z of [R.noseZ, R.tail.z]) skinGeo = ragged(skinGeo, 'z', Z, [['x', -2.4, 2.4, 0.3], ['y', 1.0, 3.6, 0.3]]);
    skinGeo = ragged(skinGeo, 'y', R.fin.y, [['z', -8.2, -4.2, 0.3], ['x', -2.4, 2.4, 0.3]]);
  }
  hull.geometry = skinGeo;

  // ---- damage parts
  model.userData.toughness = 1.8;                   // (a big, sturdy jet: parts and fuselage take 1.8x the F-5's hits)
  splitAirframe(model, s, REGIONS.su30);
  model.updateMatrixWorld(true);
  const partObj = (n) => model.getObjectByName('part:' + n);
  // the small pieces (pylons, rails, antennas, the cockpit...) onto the part each sits on; the pylons and rails kept
  // aside first: the stations hang from them
  const pylons = bits.filter(c => c.tris.length >= 100 && c.tris.length <= 170 && size(c).x < 0.3 && size(c).z > 1.2 && c.box.max.y < 2.7 && c.box.min.y > 0.8);
  {
    const R = REGIONS.su30, byPart = new Map();
    const partOf = (p) => { const n = classify(p, R); return partObj(n) ? n : ''; };
    for (const c of bits) { const k = partOf(c.center); if (!byPart.has(k)) byPart.set(k, []); byPart.get(k).push(subset(g, c.tris).toNonIndexed()); }
    for (const [k, geos] of byPart) {
      const m = new THREE.Mesh(merge(geos), mat); m.userData.noSplit = true; m.name = 'bits' + (k ? ':' + k : '');
      model.add(m); model.updateMatrixWorld(true);
      if (k) partObj(k).attach(m);
    }
  }
  for (const [part, t] of extra) partObj(part)?.attach(t.parent);
  for (const r of rudders) partObj(r.parent.getWorldPosition(new THREE.Vector3()).x > 0 ? 'finL' : 'finR')?.attach(r.parent);   // (each rudder on its own fin)
  model.updateMatrixWorld(true);
  for (const n of nozzles) for (const o of [n.hold, n.pv]) partObj('tail')?.attach(o);
  // afterburners (the F-5's flames, scaled up to these nozzles), riding the nozzles: the glowing disc and liner as
  // wide as the nozzle's inside just in from its exit (~0.46 m), and widening and narrowing with it (see animate)
  const FLAME_R = 0.425 / 0.208;   // (the liner's lip just inside the exit's inner wall, ~0.437 m)
  const flames = nozzles.map(n => {
    const f = afterburner('spray', { width: 2.1, length: 1.3, gain: 1.6, tint: 'blue', diamonds: true });   // (the F-16's long flame, blue, with diamonds in it)
    f.group.position.set(0, 0, NOZ.z1 - NOZ.z0 + 0.05); f.group.scale.set(FLAME_R, FLAME_R, 1.4); n.pv.add(f.group); n.fg = f.group;   // (placed along the bent nozzle: nozzlesTo)
    n.exit = new THREE.Object3D(); n.exit.position.set(0, 0, NOZ.z1 - NOZ.z0); n.pv.add(n.exit);   // (the heat haze rides the nozzle's exit)
    return f;
  });
  nozK = null;   // (lay the flames along the nozzles on the next nozzlesTo)
  model.traverse(o => { if (o.isMesh && !o.material.transparent) o.material.side = THREE.DoubleSide; });

  // (the damage split hangs the surfaces' hinges straight onto their parts, which leaves each with its hinge's tilt as
  // its resting orientation: they're turned from that, about their own hinge axis)
  const moving = [...Object.values(s), ...rudders, ...extra.map(e => e[1])];
  const rest = new Map(moving.map(t => [t, t.quaternion.clone()])), _q = new THREE.Quaternion(), AX = new THREE.Vector3(1, 0, 0);
  const turn = (t, a) => { if (t) t.quaternion.copy(rest.get(t)).multiply(_q.setFromAxisAngle(AX, a)); };
  model.position.copy(CG).negate();
  const object = new THREE.Group().add(model);
  const SFc = cfg.surfaces;
  const stabFullUp = Math.sin(SFc.stabFullAoA * DEG) * cfg.pitchStability / cfg.pitchControl;
  const stabFullDown = Math.sin(SFc.stabFullNegAoA * DEG) * cfg.pitchStability / cfg.pitchControl;
  const flaps = { le: 0, te: 0 };
  // every all-moving surface and nozzle moves at an actuator's pace: eased toward what the controls ask (critically
  // damped at w rad/s) and never faster than rate deg/s, so nothing snaps from one stick input to the next
  const eased = {}; let lastT = null;
  const ease = (k, want, dt, w, rate) => {
    const x = eased[k] ?? want, v = eased[k + 'v'] ?? 0;
    const nv = THREE.MathUtils.clamp(v + (w * w * (want - x) - 2 * w * v) * dt, -rate, rate);
    eased[k + 'v'] = nv; return (eased[k] = x + nv * dt);
  };

  // stations, each a missile hung under its pylon or rail: the wingtip rails and the outermost pylons carry heat
  // seekers (fixed); the six inner pylons (the middle and inner wing pylons, and under the nacelles) take long-range missiles
  // (each pylon or rail slopes ~2 deg nose-down as modelled: its slope from the whole body (y against z over all its
  // vertices: its ends' rounded fairings would skew a fit of the underside alone), the missile hung right up against
  // its lowest point along the middle 70 % of it, pitched with it (a station's .pitch, + nose-down: weapons.js))
  const under = (c, rad) => {
    const vs = vertsOf(g, c.tris), n = vs.length, mz = vs.reduce((t, v) => t + v.z, 0) / n, my = vs.reduce((t, v) => t + v.y, 0) / n;
    const b = vs.reduce((t, v) => t + (v.z - mz) * (v.y - my), 0) / Math.max(vs.reduce((t, v) => t + (v.z - mz) ** 2, 0), 1e-6);
    const z0 = c.box.min.z, L = c.box.max.z - z0, mid = vs.filter(v => v.z > z0 + 0.15 * L && v.z < z0 + 0.85 * L);
    const off = Math.min(...mid.map(v => v.y - b * v.z));   // (the line y = off + b z touches its underside)
    const pitch = -Math.atan(b), z = c.center.z + 0.1, yLine = off + b * z, r = rad + 0.004;
    return Object.assign(body(c.center.x, yLine - r * Math.cos(pitch), z - r * Math.sin(pitch)), { pitch });
  };
  const bx = (lo, hi) => pylons.filter(c => ax(c) > lo && ax(c) < hi).sort((a, b) => b.center.x - a.center.x);
  const tips = bx(7.2, 7.5), outerP = bx(6.0, 6.5), wingP = bx(3.2, 3.6), nacP = bx(1.1, 1.3);   // (nacP: the pylons under the intakes, not the strakes on the nacelles' sides at ~1.45)
  // (the middle wing pylons, ~4.67 m out: low pieces of their own, too small for the filter above; each its long blade)
  const midP = bits.filter(c => ax(c) > 4.55 && ax(c) < 4.8 && size(c).z > 1.5 && size(c).x < 0.3).sort((a, b) => b.center.x - a.center.x);
  const ir = [...tips, ...outerP].map(c => under(c, R_IR)), lng = [...wingP, ...midP, ...nacP].map(c => under(c, R_LONG));
  // the heavy missiles (R-37 style, only with that special): four, two in tandem under the tunnel between the nacelles, each
  // on a launcher built here (a slim beam, its top buried in the belly, its underside level at `bot`), the missile right
  // up under it (missiles.js r37: its upper tail fins folded down clear of the belly)
  const R_HEAVY = 0.19, LAUNCH = [{ z0: -2.6, z1: 0.2, bot: 1.72, top: 1.95, zc: -1.2 }, { z0: -6.9, z1: -4.2, bot: 1.86, top: 2.05, zc: -5.6 }];
  const launchMat = new THREE.MeshStandardMaterial({ color: 0x6f767b, metalness: 0.35, roughness: 0.6 });
  const heavy = LAUNCH.map(L => {
    const len = L.z1 - L.z0, hgt = L.top - L.bot, w = 0.13, sh = new THREE.Shape();
    // (side outline, z along x: its lower edge straight, both ends sloping up into the belly)
    sh.moveTo(0, hgt); sh.lineTo(0.22, 0); sh.lineTo(len - 0.35, 0); sh.lineTo(len, hgt); sh.lineTo(0, hgt);
    const geo = new THREE.ExtrudeGeometry(sh, { depth: w, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 2 })
      .translate(0, 0, -w / 2).rotateY(-Math.PI / 2).translate(0, L.bot, L.z0);
    const m = new THREE.Mesh(geo, launchMat); m.name = 'heavyLauncher'; m.userData.onlyWith = 'heavy'; m.userData.noSplit = true;
    model.add(m);
    return Object.assign(body(0, L.bot - R_HEAVY - 0.006, L.zc), { pitch: 0 });
  });
  heavy.push(...wingP.map(c => under(c, R_HEAVY)));   // (and two more on the inner wing pylons)
  const rails = [...lng, ...ir];
  if (stars) {   // (the player's own wears red stars: on top of and under the wings, on the fins' outer sides)
    const hull = (names) => { const l = []; for (const k of names) partObj(k)?.traverse(o => { if (o.isMesh && o.material === mat && !o.name.startsWith('bits')) l.push(o); }); return l; };
    for (const [sd, sx] of [['L', 1], ['R', -1]]) {
      const w = hull(['wingInner' + sd, 'wingOuter' + sd]);
      addStars(model, w, [{ at: [4.15 * sx, 2.4, -3.95], n: [0, 1, 0], up: [0, 0, 1], r: 0.56 }, { at: [4.15 * sx, 2.4, -3.95], n: [0, -1, 0], up: [0, 0, 1], r: 0.56 }]);
      addStars(model, hull(['fin' + sd]), [{ at: [2.45 * sx, 4.0, -6.15], n: [sx, 0, 0], up: [0, 1, 0], r: 0.44 }]);
    }
  }
  await addPilots(model, [{ at: [0, 2.75, 4.92] }, { at: [0, 2.89, 3.46] }]);   // (the pilot in the seat: pilot.js)
  return { gearRig, surfaces: s, stores: new THREE.Group(), mslSet: 'east',
    object, model, setPaint: async () => {},
    // the flare dispensers: on top of the tail stinger between the nozzles, throwing up and out
    flareSpots: [{ p: [0.12, 2.72, -9.0], d: [0.5, 1, -0.3] }, { p: [-0.12, 2.72, -9.0], d: [-0.5, 1, -0.3] }],
    cg: CG.clone(), nozzles: nozzles.map(n => n.exit), plumeLen: 5.5, hazeBig: 1.4,
    rails, railKinds: [...lng.map(() => 'long'), ...ir.map(() => 'ir')],
    stations: { rails: ir, kinds: ir.map(() => 'ir'), special: { long: lng, heavy } },
    muzzles: [body(GUN.x, GUN.y, GUN.z), body(GUN.x, GUN.y, GUN.z)],
    contacts: {
      wheels: [body(2.14, 0.05, -3.27), body(-2.14, 0.05, -3.27), body(0, 0.05, 2.88)],
      airframe: [[body(0, 2.0, 10.5), 'nose'], [body(0, 1.4, 3.0)], [body(0, 1.2, -1.5)], [body(1.2, 1.1, -4.5)], [body(-1.2, 1.1, -4.5)], [body(0, 2.2, -10.6), 'tail'], [body(0, 3.9, 4.0), 'canopy'],
        [body(2.17, 5.6, -8.0), 'finL'], [body(-2.17, 5.6, -8.0), 'finR'], [body(7.3, 2.45, -5.0), 'wingOuterL'], [body(-7.3, 2.45, -5.0), 'wingOuterR'], [body(4.6, 1.95, -9.5), 'stabL'], [body(-4.6, 1.95, -9.5), 'stabR']],
      wreck: [[body(0, 2.0, 10.5), 'nose'], [body(0, 1.6, 6.0)], [body(0, 1.4, 3.0)], [body(0, 1.2, -1.5)], [body(1.2, 1.1, -4.5)], [body(-1.2, 1.1, -4.5)], [body(0, 2.2, -10.6), 'tail'], [body(0, 3.3, -2.0)],
        [body(0, 3.9, 4.0)], [body(2.17, 5.6, -8.0), 'finL'], [body(-2.17, 5.6, -8.0), 'finR'], [body(7.3, 2.45, -5.0), 'wingOuterL'], [body(-7.3, 2.45, -5.0), 'wingOuterR'],
        [body(3.5, 2.5, -3.0), 'wingInnerL'], [body(-3.5, 2.5, -3.0), 'wingInnerR'], [body(4.6, 1.95, -9.5), 'stabL'], [body(-4.6, 1.95, -9.5), 'stabR']],
    },
    // where the effects come from (model space): wing vapour over the wing, vortices off the wingtip rails, the collar,
    // the contrails (one per engine)
    fx: { wing: { x0: 2.3, x1: 6.8, y: 2.62, le: (x) => 0.9 - 0.75 * (x - 2.0), chord: 2.2, outerX: REGIONS.su30.outer.x, amount: 1.2, span: 0.8, peel: 0.15 },
      lerx: { pts: [[0.9, 2.55, 5.5], [1.2, 2.58, 4.0], [1.6, 2.6, 2.5], [1.95, 2.62, 1.0], [2.1, 2.62, 0.2]], rate: 150, len: 3.5, peel: 0.06 }, tips: [[7.35, 2.45, -6.6], [-7.35, 2.45, -6.6]],
      collar: { y: 2.6, z0: 3.0 }, contrail: [[NOZ.x, NOZ.y, NOZ.z1 - 0.3], [-NOZ.x, NOZ.y, NOZ.z1 - 0.3]] },
    animate(acReal, time = performance.now() / 1000) {
      const V = viewerAnim;
      if (V.active && V.cycle) {
        const t = performance.now() / 1000;
        V.pitch = Math.sin(t * 1.3); V.roll = Math.sin(t * 0.9 + 1); V.yaw = Math.sin(t * 1.1 + 2); V.airbrake = 0.5 + 0.5 * Math.sin(t * 0.5);
      }
      const ac = V.active ? { input: V, airbrake: V.airbrake, t: { aoa: V.aoa, ias: 100 }, gear: V.gear, engine: V.engine ?? acReal.engine } : acReal;
      const i = ac.input, SF = cfg.surfaces;
      const sp = V.active ? i.pitch : i.pitch > 0 ? i.pitch / stabFullUp : i.pitch / stabFullDown;
      const dt = lastT === null ? 1 / 60 : THREE.MathUtils.clamp(time - lastT, 0, 0.05); lastT = time;
      const sv = THREE.MathUtils.clamp(sp, -1, 1) * (sp > 0 ? SF.stabUp : SF.stabDown), sr = (SF.stabRoll ?? 4) * i.roll;
      turn(s.stabL, ease('stabL', THREE.MathUtils.clamp(sv - sr, -SF.stabDown, SF.stabUp), dt, 16, 70) * DEG);
      turn(s.stabR, ease('stabR', THREE.MathUtils.clamp(sv + sr, -SF.stabDown, SF.stabUp), dt, 16, 70) * DEG);
      // canards: leading edge up with the stick (nose up), and down with the angle of attack, staying into the airflow
      const aoaC = V.active ? 0 : (ac.t?.aoa || 0);
      const cn = ease('canard', THREE.MathUtils.clamp(THREE.MathUtils.clamp(sp, -1, 1) * SF.canard - aoaC * 0.6, -SF.canardDown, SF.canard), dt, 12, 60);
      turn(s.canardL, -cn * DEG); turn(s.canardR, -cn * DEG);
      for (const r of rudders) turn(r, i.yaw * SF.rudder * DEG);
      // flaps (the F-5's schedule): out with angle of attack at lower speeds, and to their landing notches with the gear down
      const kt = (ac.t?.ias || 0) * 1.944, aoa = ac.t?.aoa || 0, gear = ac.gear || 0;
      let k = THREE.MathUtils.smoothstep(aoa, SF.flapAoA[0], SF.flapAoA[1]) * (1 - THREE.MathUtils.smoothstep(kt, SF.flapKt[0], SF.flapKt[1]));
      if (gear > 0.5) k = Math.max(k, kt < SF.landFlapKt[0] ? 1 : kt < SF.landFlapKt[1] ? 0.5 : 0);
      if (V.active) k = V.flaps ?? k;
      const rate = SF.flapRate / 60;
      flaps.le += THREE.MathUtils.clamp(SF.leFlap * k - flaps.le, -rate, rate);
      flaps.te += THREE.MathUtils.clamp(SF.teFlap * k - flaps.te, -rate, rate);
      for (const [, t] of extra) turn(t, flaps.le * DEG);
      // flaperons, inner and outer: flap and aileron together
      for (const [sd, sgn] of [['L', -1], ['R', 1]]) {
        const a = THREE.MathUtils.clamp(-flaps.te + sgn * i.roll * SF.aileron, -SF.aileron - 2, SF.teFlap + 2) * DEG;
        turn(s['flap' + sd], a); turn(s['aileron' + sd], sgn * i.roll * SF.aileron * DEG - flaps.te * 0.5 * DEG);
      }
      // the nozzles: thrust vectoring with the controls (pitch together, roll against each other, a little yaw)
      const want = [[sp * SF.vector - i.roll * SF.vectorRoll, sp * SF.vector + i.roll * SF.vectorRoll], [i.yaw * SF.vectorYaw, i.yaw * SF.vectorYaw]];
      nozzles.forEach((n, j) => {
        const sj = n.sx > 0 ? 0 : 1;
        const p = ease('np' + j, THREE.MathUtils.clamp(want[0][sj], -SF.vector, SF.vector), dt, SF.vectorW, SF.vectorRate);
        const y = ease('ny' + j, want[1][sj], dt, SF.vectorW, SF.vectorRate);
        n.d = THREE.MathUtils.clamp(p + n.sx * y, -SF.vector, SF.vector) * DEG;   // (in its canted plane: yaw differential)
      });
      // gear: the doors open first, then the legs come down (the reverse going up)
      const gk = V.active ? (V.gear ?? 1) : (acReal.gear || 0);
      const doorK = THREE.MathUtils.smoothstep(gk, 0, 0.15), legK = THREE.MathUtils.smoothstep(gk, 0.15, 0.85), up = 1 - legK;
      const twK = THREE.MathUtils.smoothstep(up, 0, 0.6);   // (the wheel turns flat ahead of the fold: lagging, it hung out under the nacelle)
      for (const l of gearRig.legs) { l.fold.rotation.x = up * l.fold0; l.twist.rotation.x = twK * l.tw0; l.base.visible = gk > 0.002; }
      for (const d of gearRig.doors) d.turn.rotation.x = d.close * (1 - doorK);
      for (const m of gearRig.hide) m.visible = gk > 0.002;
      model.updateMatrixWorld(true); _mInv.copy(model.matrixWorld).invert();
      for (const r of gearRig.rods) {
        const E = _e.copy(r.eL).applyMatrix4(r.leg.twist.matrixWorld).applyMatrix4(_mInv), d = _d.subVectors(E, r.F), L = d.length();
        r.m.quaternion.setFromUnitVectors(ZA, d.divideScalar(L || 1)); r.m.scale.set(1, 1, L / r.len);
        r.m.visible = r.leg.fold ? gk > 0.16 : gk > 0.002;   // (a leg's actuators only once it moves: folded, they'd poke through the skin)
      }
      for (const br of gearRig.braces) {
        const E = _e.copy(br.eL).applyMatrix4(br.leg.twist.matrixWorld).applyMatrix4(_mInv);
        const d = _d.subVectors(E, br.F), L0 = d.length(), Lk = Math.min(L0, br.a + br.b - 1e-4); d.divideScalar(L0 || 1);
        const pole = _p.copy(br.pole).addScaledVector(d, -br.pole.dot(d)).normalize();
        const x = (br.a * br.a - br.b * br.b + Lk * Lk) / (2 * Lk), h = Math.sqrt(Math.max(br.a * br.a - x * x, 0));
        const K = _k.copy(br.F).addScaledVector(d, x).addScaledVector(pole, h);
        br.up.quaternion.setFromUnitVectors(_u.subVectors(br.K0, br.F).normalize(), _v.subVectors(K, br.F).normalize());
        br.up.position.copy(br.F).sub(_w.copy(br.F).applyQuaternion(br.up.quaternion));
        br.low.quaternion.setFromUnitVectors(_u.subVectors(br.K0, br.E0).normalize(), _v.subVectors(K, E).normalize());
        br.low.position.copy(E).sub(_w.copy(br.E0).applyQuaternion(br.low.quaternion));
        br.up.visible = br.low.visible = gk > 0.002;
      }
      airbrake.rotation.x = (ac.airbrake || 0) * 50 * DEG;
      if (brakeAct.length) {
        // (in the frame of the actuator's own parent, from local matrices only: the world ones are a frame behind)
        for (const a of brakeAct) {
          const E = _e.copy(a.eL);
          for (let o = airbrake; o && o !== a.m.parent; o = o.parent) { o.updateMatrix(); E.applyMatrix4(o.matrix); }
          a.m.quaternion.setFromUnitVectors(a.d0, _d.subVectors(E, a.F).normalize());
          if (a.atE) a.m.position.copy(E);
        }
      }
      canopy.rotation.x = -(V.active ? V.canopy || 0 : acReal.canopy || 0) * 40 * DEG;
      const ab = THREE.MathUtils.clamp(((ac.engine ?? 0) - 1) / 0.1, 0, 1), mil = THREE.MathUtils.clamp(ac.engine ?? 0, 0, 1);
      for (const f of flames) f.update(mil, ab, time);
      // the nozzles' exits: open at idle and in burner, closed down at full dry power
      const nw = 0.04 - 0.22 * mil + 0.32 * ab;
      const cur = nozK ?? 0; nozzlesTo(cur + THREE.MathUtils.clamp(nw - cur, -0.012, 0.012));
      const fr = FLAME_R * (1 + (nozK ?? 0) * 0.9);   // (the exit opens by k of its radius; the liner sits a little in from it)
      for (const f of flames) f.group.scale.set(fr, fr, 1.4);
    },
  };
}
