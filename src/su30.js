import * as THREE from 'three';
import { loadGltfJson } from './gltf.js';
import { splitAirframe, REGIONS, classify } from './damage.js';
import { tagTextures } from './paint.js';
import { viewerAnim, clipGeometry, afterburner } from './jet.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { pieces, subset, hingeOf, pivotOn, ragged } from './rig.js';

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
const R_LONG = 0.096, R_IR = 0.064;   // the missile set's long-range missile and heat seeker: their bodies' radius (m)
const GUN = { x: -1.1, y: 2.45, z: 3.4 };   // the 30 mm cannon's port, in the right-hand wing root (-X)
// (the twin fins are one part; the outer wing breaks between the outer two pylons, the inner at the nacelle's side)
REGIONS.su30 = { jag: 0.18, jagWings: true, noseZ: 6.3, tail: { z: -8.0 }, fin: { y: 3.05, z: -4.0 },
  outer: { x: 5.0, y: 2.95, z0: -7.0, z1: 0.6 }, inner: { x: 2.5, y: 2.95, z0: -6.4, z1: 0.6 } };
const NOZ = { x: 1.135, y: 2.005, z0: -8.19, z1: -9.45 };   // each nozzle's axis (at |x|), its front and its exit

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
const merge = (list) => { const l = list.filter(x => x.attributes.position.count).map(x => x.index ? x.toNonIndexed() : x); return l.length > 1 ? mergeGeometries(l) : l[0]; };

export async function loadSu30(url, cfg) {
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
    s['stab' + side(c)] = pivotOn(model, at, axis, meshOf([c]));
  }
  // ---- flaperons: inner (with the piece ahead of it, under the wing's trailing edge) and outer, hung on their front edges
  for (const sd of ['L', 'R']) {
    const mine = (c) => side(c) === sd;
    const inner = pick(c => mine(c) && c.tris.length > 100 && c.tris.length < 135 && ax(c) > 3 && ax(c) < 4.5 && c.center.z < -4.8 && c.center.z > -6 && size(c).x > 2.5)[0];
    const cove = pick(c => mine(c) && c.tris.length > 60 && c.tris.length < 90 && ax(c) > 3 && ax(c) < 4.5 && c.center.z < -4.5 && c.center.z > -5.5 && size(c).x > 2.5);
    const outer = pick(c => mine(c) && c.tris.length > 130 && c.tris.length < 160 && ax(c) > 5.5 && ax(c) < 7 && c.center.z < -5.5 && size(c).y < 0.15)[0];
    if (inner) { const h = hingeOf(g, inner.tris, 'x'); s['flap' + sd] = pivotOn(model, h.at, h.axis, meshOf([inner, ...cove])); }
    if (outer) { const h = hingeOf(g, outer.tris, 'x'); s['aileron' + sd] = pivotOn(model, h.at, h.axis, meshOf([outer])); }
    // leading-edge flaps: hinged along their back edges, drooping
    for (const [nm, test] of [['leInner', (c) => c.tris.length >= 30 && c.tris.length <= 40 && ax(c) > 3 && ax(c) < 4], ['leOuter', (c) => c.tris.length >= 20 && c.tris.length <= 28 && ax(c) > 5.5 && ax(c) < 6.2 && c.center.z > -4 && size(c).x > 1.2]]) {
      const c = pick(c => mine(c) && c.center.y > 2.3 && test(c))[0]; if (!c) continue;
      const vs = vertsOf(g, c.tris), lo = Math.min(...vs.map(v => Math.abs(v.x))), hi = Math.max(...vs.map(v => Math.abs(v.x))), band = (hi - lo) * 0.12;
      const end = (near) => { const sel = vs.filter(v => Math.abs(Math.abs(v.x) - near) <= band), zMin = Math.min(...sel.map(v => v.z)), f = sel.filter(v => v.z < zMin + 0.03); return f.reduce((t, v) => t.add(v), new THREE.Vector3()).divideScalar(f.length); };
      const A = end(lo), B = end(hi), axis = B.clone().sub(A).normalize();
      if (axis.x < 0) axis.negate();
      extra.push([(nm === 'leInner' ? 'wingInner' : 'wingOuter') + sd, pivotOn(model, A, axis, meshOf([c])), nm]);
    }
  }
  // ---- rudders, hinged along their front edges (each on its own fin; the two fins are one part)
  const rudders = pick(c => c.tris.length >= 30 && c.tris.length <= 50 && ax(c) > 2 && ax(c) < 2.3 && c.center.y > 3 && size(c).y > 1.8)
    .map(c => { const h = hingeOf(g, c.tris, 'y'); return pivotOn(model, h.at, h.axis, meshOf([c])); });
  s.rudder = rudders[0];
  // ---- the nozzles: each turns about its front (thrust vectoring, with the controls) and opens and shuts with the throttle
  const nozzles = [];
  for (const c of pick(c => c.tris.length > 200 && c.tris.length < 300 && ax(c) > 0.8 && ax(c) < 1.5 && c.center.z < -8)) {
    const sx = Math.sign(c.center.x), m = meshOf([c]);
    m.geometry = m.geometry.clone(); m.geometry.translate(-sx * NOZ.x, -NOZ.y, -NOZ.z0);
    const pv = new THREE.Object3D(); pv.position.set(sx * NOZ.x, NOZ.y, NOZ.z0); pv.add(m); model.add(pv);
    nozzles.push({ pv, m, sx, p0: m.geometry.attributes.position.array.slice() });
  }
  let nozK = null;
  const nozzlesTo = (k) => {   // k: how far the exit is opened (+) or closed (-) as a fraction of its radius, nothing at the front
    if (nozK !== null && Math.abs(k - nozK) < 0.002) return;
    nozK = k;
    for (const n of nozzles) {
      const a = n.m.geometry.attributes.position, P = a.array, L = NOZ.z0 - NOZ.z1;
      for (let i = 0; i < P.length; i += 3) { const t = THREE.MathUtils.clamp((-n.p0[i + 2] - 0.25) / (L - 0.25), 0, 1), f = 1 + k * t; P[i] = n.p0[i] * f; P[i + 1] = n.p0[i + 1] * f; }
      a.needsUpdate = true;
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
  const brakeRuns = inBox([-0.56, 2.7, -2.1], [0.56, 3.62, 1.23]);
  const brakeMesh = meshOf(brakeRuns);
  const airbrake = pivotOn(model, new THREE.Vector3(0, 3.56, 1.2), new THREE.Vector3(1, 0, 0), brakeMesh);
  {
    const wellGeo = brakeMesh.geometry.clone(); wellGeo.translate(0, -0.12, 0);
    const well = new THREE.Mesh(wellGeo, new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.8, metalness: 0.2 })); well.userData.noSplit = true; well.name = 'brakeWell'; model.add(well);
  }
  // ---- gear (modelled down): the legs fold forward into their bays and hide; the doors close over the bays
  const gearRig = { legs: [], doors: [] };
  // a door hangs from its top edge; closed, a main door swings in until its free edge meets the nacelle's side (wall:
  // |x| there), forming the fairing between nacelle and wing; the nose door swings up as flat as it will go
  const door = (runsList, wall) => {
    if (!runsList.length) return;
    const dm = meshOf(runsList), vs = runsList.flatMap(r => vertsOf(g, r.tris));
    // the hinge: a line fitted through the top of each slice along the door
    const z0 = Math.min(...vs.map(v => v.z)), z1 = Math.max(...vs.map(v => v.z)), tops = [];
    for (let k = 0; k < 8; k++) {
      const a = z0 + (z1 - z0) * k / 8, b = z0 + (z1 - z0) * (k + 1) / 8, sl = vs.filter(v => v.z >= a && v.z <= b);
      if (sl.length) tops.push(sl.reduce((m, v) => (v.y > m.y ? v : m)));
    }
    const at = tops.reduce((t, v) => t.add(v), new THREE.Vector3()).divideScalar(tops.length);
    const czz = tops.reduce((t, v) => t + (v.z - at.z) ** 2, 0);
    const axis = new THREE.Vector3(tops.reduce((t, v) => t + (v.x - at.x) * (v.z - at.z), 0) / czz, tops.reduce((t, v) => t + (v.y - at.y) * (v.z - at.z), 0) / czz, 1).normalize();
    const far = vs.map(v => v.clone().sub(at)).sort((a, b) => b.y - a.y).slice(-Math.max(4, vs.length >> 3));   // the free edge
    const q = new THREE.Quaternion(), w = new THREE.Vector3();
    let best = 0, bestScore = -1e9;
    for (let a = -150; a <= 150; a += 0.5) {
      q.setFromAxisAngle(axis, a * Math.PI / 180);
      let sx = 0, sy = 0, lo = 1e9, hi = -1e9;
      for (const f of far) { w.copy(f).applyQuaternion(q); sx += Math.abs(at.x + w.x); sy += w.y; }
      sx /= far.length; sy /= far.length;
      let score;
      if (wall !== undefined) {
        if (sy > -0.05) continue;
        score = -Math.abs(sx - wall) - Math.abs(a) * 0.001;
      } else {
        for (let k = 0; k < vs.length; k += 2) { const y = w.copy(vs[k]).sub(at).applyQuaternion(q).y; lo = Math.min(lo, y); hi = Math.max(hi, y); }
        if (sy > 0.02) continue;
        score = -(hi - lo) * 6 - Math.abs(at.x + sx * Math.sign(at.x)) * 0.5 - Math.abs(a) * 0.002;
      }
      if (score > bestScore) { bestScore = score; best = a; }
    }
    gearRig.doors.push({ turn: pivotOn(model, at, axis, dm), close: best * Math.PI / 180 });
  };
  // (some doors are welded into the skin, some are pieces of their own)
  const inBoxAll = (lo, hi) => { const b = new THREE.Box3(new THREE.Vector3(...lo), new THREE.Vector3(...hi)); return [...inBox(lo, hi), ...pick(c => c.tris.length < 200 && b.containsBox(c.box))]; };
  for (const sx of [1, -1]) {
    const bx = (a, b) => sx > 0 ? [a, b] : [-b, -a];
    door(inBoxAll([bx(2.0, 2.55)[0], 1.45, -4.55], [bx(2.0, 2.55)[1], 2.35, -1.85]), 1.62);   // the long aft door
    door(inBoxAll([bx(2.15, 2.8)[0], 1.35, -1.95], [bx(2.15, 2.8)[1], 2.4, -0.4]), 1.52);    // the forward one
  }
  door(inBox([-0.55, 1.1, 2.4], [-0.2, 2.1, 5.35]));
  door(inBox([0.2, 1.1, 2.4], [0.55, 2.1, 5.35]));
  // the legs: every piece of each leg (wheels, struts, links), folding forward 90 degrees about the top of the strut
  for (const [nm, test] of [['L', (c) => c.center.x > 1.4 && c.center.x < 2.45], ['R', (c) => c.center.x < -1.4 && c.center.x > -2.45], ['N', (c) => ax(c) < 0.35]]) {
    const main = nm !== 'N';
    const leg = pick(c => test(c) && (main ? c.box.max.y < 2.45 && c.center.z > -4 && c.center.z < -2.6 && c.tris.length < 400 && size(c).z < 1.2
      : c.center.z > 2.35 && c.center.z < 3.3 && c.box.max.y < 2.3 && c.box.min.y < 1.2));
    if (!leg.length) continue;
    const lm = meshOf(leg), lb = new THREE.Box3(); for (const c of leg) lb.union(c.box);
    const wheel = leg.reduce((a, c) => (c.tris.length > a.tris.length ? c : a), leg[0]).center;
    const at = new THREE.Vector3(wheel.x, lb.max.y - 0.05, wheel.z);
    gearRig.legs.push({ turn: pivotOn(model, at, new THREE.Vector3(1, 0, 0), lm) });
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
  for (const r of rudders.slice(1)) partObj('fin')?.attach(r.parent);
  model.updateMatrixWorld(true);
  for (const n of nozzles) partObj('tail')?.attach(n.pv) || model.attach(n.pv);
  // afterburners (the F-5's flames, scaled up to these nozzles), riding the nozzles
  const flames = nozzles.map(n => {
    const f = afterburner(cfg.afterburner, { width: 1.6, length: 1.2, gain: 1.5 });
    f.group.position.set(0, 0, NOZ.z1 - NOZ.z0 + 0.05); f.group.scale.set(1.7, 1.7, 1.3); n.pv.add(f.group);
    return f;
  });
  model.traverse(o => { if (o.isMesh && !o.material.transparent) o.material.side = THREE.DoubleSide; });

  // (the damage split hangs the surfaces' hinges straight onto their parts, which leaves each with its hinge's tilt as
  // its resting orientation: they're turned from that, about their own hinge axis)
  const moving = [...Object.values(s), ...rudders, ...extra.map(e => e[1])];
  const rest = new Map(moving.map(t => [t, t.quaternion.clone()])), _q = new THREE.Quaternion(), AX = new THREE.Vector3(1, 0, 0);
  const turn = (t, a) => { if (t) t.quaternion.copy(rest.get(t)).multiply(_q.setFromAxisAngle(AX, a)); };
  model.position.copy(CG).negate();
  const object = new THREE.Group().add(model);
  const SFc = cfg.surfaces, DEG = Math.PI / 180;
  const stabFullUp = Math.sin(SFc.stabFullAoA * DEG) * cfg.pitchStability / cfg.pitchControl;
  const stabFullDown = Math.sin(SFc.stabFullNegAoA * DEG) * cfg.pitchStability / cfg.pitchControl;
  const flaps = { le: 0, te: 0 };
  const vec = { p: [0, 0], y: [0, 0] };   // the nozzles' pitch and yaw now (deg), eased toward what the controls ask

  // stations, each a missile hung under its pylon or rail: the wingtip rails and the outermost pylons carry heat
  // seekers (fixed); the four inner pylons (under the wings and the nacelles) take long-range missiles
  const under = (c, rad) => body(c.center.x, c.box.min.y - rad - 0.01, c.center.z + 0.1);
  const bx = (lo, hi) => pylons.filter(c => ax(c) > lo && ax(c) < hi).sort((a, b) => b.center.x - a.center.x);
  const tips = bx(7.2, 7.5), outerP = bx(6.0, 6.5), wingP = bx(3.2, 3.6), nacP = bx(1.3, 1.6);
  const ir = [...tips, ...outerP].map(c => under(c, R_IR)), lng = [...wingP, ...nacP].map(c => under(c, R_LONG));
  const rails = [...lng, ...ir];
  return { gearRig, surfaces: s, stores: new THREE.Group(),
    object, model, setPaint: async () => {},
    cg: CG.clone(), nozzles: nozzles.map(n => body(n.sx * NOZ.x, NOZ.y, NOZ.z1)), plumeLen: 5.5,
    rails, railKinds: [...lng.map(() => 'long'), ...ir.map(() => 'ir')],
    stations: { rails: ir, kinds: ir.map(() => 'ir'), special: { long: lng } },
    muzzles: [body(GUN.x, GUN.y, GUN.z), body(GUN.x, GUN.y, GUN.z)],
    contacts: {
      wheels: [body(2.14, 0.05, -3.27), body(-2.14, 0.05, -3.27), body(0, 0.05, 2.88)],
      airframe: [[body(0, 2.0, 10.5), 'nose'], [body(0, 1.4, 3.0)], [body(0, 1.2, -1.5)], [body(1.2, 1.1, -4.5)], [body(-1.2, 1.1, -4.5)], [body(0, 2.2, -10.6), 'tail'], [body(0, 3.9, 4.0), 'canopy'],
        [body(2.17, 5.6, -8.0), 'fin'], [body(-2.17, 5.6, -8.0), 'fin'], [body(7.3, 2.45, -5.0), 'wingOuterL'], [body(-7.3, 2.45, -5.0), 'wingOuterR'], [body(4.6, 1.95, -9.5), 'stabL'], [body(-4.6, 1.95, -9.5), 'stabR']],
      wreck: [[body(0, 2.0, 10.5), 'nose'], [body(0, 1.6, 6.0)], [body(0, 1.4, 3.0)], [body(0, 1.2, -1.5)], [body(1.2, 1.1, -4.5)], [body(-1.2, 1.1, -4.5)], [body(0, 2.2, -10.6), 'tail'], [body(0, 3.3, -2.0)],
        [body(0, 3.9, 4.0)], [body(2.17, 5.6, -8.0), 'fin'], [body(7.3, 2.45, -5.0), 'wingOuterL'], [body(-7.3, 2.45, -5.0), 'wingOuterR'],
        [body(3.5, 2.5, -3.0), 'wingInnerL'], [body(-3.5, 2.5, -3.0), 'wingInnerR'], [body(4.6, 1.95, -9.5), 'stabL'], [body(-4.6, 1.95, -9.5), 'stabR']],
    },
    // where the effects come from (model space): wing vapour over the wing, vortices off the wingtip rails, the collar,
    // the contrails (one per engine)
    fx: { wing: { x0: 2.3, x1: 6.8, y: 2.62, le: (x) => 0.9 - 0.75 * (x - 2.0), chord: 2.2, outerX: REGIONS.su30.outer.x, amount: 1.2, span: 0.8, peel: 0.15 },
      lerx: { pts: [[0.9, 2.55, 5.5], [1.2, 2.58, 4.0], [1.6, 2.6, 2.5], [1.95, 2.62, 1.0], [2.1, 2.62, 0.2]], rate: 150, len: 3.5, peel: 0.06 }, tips: [[7.35, 2.45, -6.6], [-7.35, 2.45, -6.6]],
      collar: { y: 2.6, z0: 3.0 }, contrail: [NOZ.x, NOZ.y, NOZ.z1 - 0.3] },
    animate(acReal, time = performance.now() / 1000) {
      const V = viewerAnim;
      if (V.active && V.cycle) {
        const t = performance.now() / 1000;
        V.pitch = Math.sin(t * 1.3); V.roll = Math.sin(t * 0.9 + 1); V.yaw = Math.sin(t * 1.1 + 2); V.airbrake = 0.5 + 0.5 * Math.sin(t * 0.5);
      }
      const ac = V.active ? { input: V, airbrake: V.airbrake, t: { aoa: V.aoa, ias: 100 }, gear: V.gear, engine: V.engine ?? acReal.engine } : acReal;
      const i = ac.input, SF = cfg.surfaces;
      const sp = V.active ? i.pitch : i.pitch > 0 ? i.pitch / stabFullUp : i.pitch / stabFullDown;
      const sv = THREE.MathUtils.clamp(sp, -1, 1) * (sp > 0 ? SF.stabUp : SF.stabDown), sr = (SF.stabRoll ?? 4) * i.roll;
      turn(s.stabL, THREE.MathUtils.clamp(sv - sr, -SF.stabDown, SF.stabUp) * DEG);
      turn(s.stabR, THREE.MathUtils.clamp(sv + sr, -SF.stabDown, SF.stabUp) * DEG);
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
      const vr = SF.vectorRate / 60;
      nozzles.forEach((n, j) => {
        const sj = n.sx > 0 ? 0 : 1;
        vec.p[j] += THREE.MathUtils.clamp(THREE.MathUtils.clamp(want[0][sj], -SF.vector, SF.vector) - vec.p[j], -vr, vr);
        vec.y[j] += THREE.MathUtils.clamp(want[1][sj] - vec.y[j], -vr, vr);
        n.pv.rotation.set(vec.p[j] * DEG, vec.y[j] * DEG, 0, 'YXZ');
      });
      // gear: the doors open first, then the legs come down (the reverse going up)
      const gk = V.active ? (V.gear ?? 1) : (acReal.gear || 0);
      const doorK = THREE.MathUtils.smoothstep(gk, 0, 0.15), legK = THREE.MathUtils.smoothstep(gk, 0.15, 0.85);
      for (const l of gearRig.legs) { l.turn.rotation.x = -(1 - legK) * 90 * DEG; l.turn.visible = gk > 0.02; }
      for (const d of gearRig.doors) d.turn.rotation.x = d.close * (1 - doorK);
      airbrake.rotation.x = (ac.airbrake || 0) * 50 * DEG;
      canopy.rotation.x = -(V.active ? V.canopy || 0 : acReal.canopy || 0) * 40 * DEG;
      const ab = THREE.MathUtils.clamp(((ac.engine ?? 0) - 1) / 0.1, 0, 1), mil = THREE.MathUtils.clamp(ac.engine ?? 0, 0, 1);
      for (const f of flames) f.update(mil, ab, time);
      // the nozzles' exits: open at idle and in burner, closed down at full dry power
      const nw = 0.04 - 0.22 * mil + 0.32 * ab;
      const cur = nozK ?? 0; nozzlesTo(cur + THREE.MathUtils.clamp(nw - cur, -0.012, 0.012));
    },
  };
}
