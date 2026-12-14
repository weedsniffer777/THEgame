import * as THREE from 'three';
import { loadGltfJson } from './gltf.js';
import { splitAirframe, REGIONS, classify } from './damage.js';
import { tagTextures } from './paint.js';
import { viewerAnim, clipGeometry, afterburner } from './jet.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { pieces, subset, pivotOn, ragged } from './rig.js';
import { addPilots } from './pilot.js';

// The F-35 (the carrier version's airframe: the big wing and tailplanes) from "FREE - Fighter Jet Collection - Low
// Poly" by bohmerang (CC-BY 4.0), converted by tools/model/f35_pack.py, painted by tools/paint/f35_paint.py. Same
// interface as loadJet (jet.js).
// Its meshes: Airframe (one welded skin: fuselage, wings, the twin canted fins, the tailplanes, the nozzle; pieces of
// their own: the weapon bays' insides, antennas, lights), Canopy, Cockpit, InstrGlass, LandingOn (the gear down with
// its doors open), LandingOff (the doors shut). The surfaces are cut out of the skin along the lines below and hung on
// hinges. Nothing hangs under the wings: its long-range missiles ride in the two weapon bays (their doors open for each
// launch: onLaunch), its heat seekers on low faired racks under the wingtips (built here).
// Model space: +Z nose, +Y up, +X left wing (wheels on y = 0).
const CG = new THREE.Vector3(0, 2.4, -1.55);   // (ahead of the main wheels at z -2.07)
const body = (x, y, z) => new THREE.Vector3(x, y, z).sub(CG);
const DEG = Math.PI / 180;
const R_LONG = 0.089, R_IR = 0.0635;

// the lines the surfaces are cut along (model space, |x| for the wing); measured off the mesh
// wing: leading edge z = 1.99 - 0.6875 |x|, trailing edge z = -5.485 + 0.2326 |x| (the tip at 6.57)
// flaperons and ailerons: behind z = -4.885 + 0.2326 |x| (0.6 m ahead of the trailing edge), split at the fold (4.5)
// leading-edge flaps: ahead of z = 1.64 - 0.6875 |x|, split at the fold
// tailplanes (all-moving): outboard of 1.3 m, aft of z -5.0, turning about z -6.35
// rudders: on each canted fin, behind z = -3.81 - 0.596 y, between y 2.95 and 4.7
export const F35_LINES = { WY: 2.6, FLAP0: -4.885, SLANT: 0.2326, FLAP_X0: 1.9, FOLD: 4.5, TIP: 6.6, LEF0: 1.64, LEF_SWEEP: 0.6875, LEF_X0: 1.9,
  STAB_X: 1.7, STAB_Z: -5.0, STAB_PIVOT: -6.35, RUD0: -3.81, RUD_SLANT: 0.596, RUD_Y0: 2.95, RUD_Y1: 4.7, FIN_CANT: 0.431 };
const L = F35_LINES;
REGIONS.f35 = { jag: 0.18, jagWings: true, noseZ: 6.3, tail: { z: -4.6 }, fin: { y: 2.85, z: -4.0, x: 0.95, twin: true },
  outer: { x: L.FOLD, y: 3.0, z0: -5.0, z1: -0.4 }, inner: { x: 1.95, y: 3.0, z0: -5.6, z1: 1.3 } };
const NOZ = { y: 2.48, z: -6.23, r: 0.42 };
// each stab in plan (x outboard, z): the seam across the boom, up the boom's chine to the root's leading edge, round
// the tip and back along the trailing edge to the root's aft corner
const STAB_OUTLINE = [[0.72, -6.38], [1.62, -6.18], [1.665, -6.0], [1.665, -4.7], [4.3, -6.2], [4.3, -7.5], [0.95, -8.0]];
const STAB_PIVOT_Y = 2.4;
const GUN = { x: 0.8, y: 3.15, z0: 0.6, z1: 1.15, slope: 0.72 };   // the cannon's door: on the left shoulder (the skin there, falling 0.72 m a metre outboard)
const BAY = { x0: 0.14, x1: 0.6, z0: -2.35, z1: 1.6, y: 1.9 };   // the two weapon bays (their insides are modelled): doors cut from the belly under them

// a plane keeping v[axis] * sign >= at * sign
const keep = (axis, at, sign = 1) => { const n = new THREE.Vector3(); n[axis] = sign; return new THREE.Plane(n, -sign * at); };
// the walls closing a cut: for each cutting plane, the piece's open edges lying on it, chained into outlines (an outline
// left open where another plane's cut takes over is closed straight across) and each filled by triangulating it in the
// plane (never fanned to a middle: a fan over an outline that isn't convex threw big plates out past the skin)
const capMat = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.26, 0.27, 0.28, THREE.SRGBColorSpace), metalness: 0.3, roughness: 0.7, side: THREE.DoubleSide });
function capsFor(geo, planes) {
  const P = geo.attributes.position; if (!P || !P.count) return [];
  const key = (i) => `${Math.round(P.getX(i) * 1e4)},${Math.round(P.getY(i) * 1e4)},${Math.round(P.getZ(i) * 1e4)}`;
  const edges = new Map();
  for (let t = 0; t < P.count; t += 3) for (let k = 0; k < 3; k++) {
    const a = t + k, b = t + (k + 1) % 3, ka = key(a), kb = key(b); if (ka === kb) continue;
    const id = ka < kb ? ka + '|' + kb : kb + '|' + ka;
    const e = edges.get(id); if (e) e.n++; else edges.set(id, { n: 1, a, b, ka, kb });
  }
  const out = [], va = new THREE.Vector3(), vb = new THREE.Vector3();
  for (const pl of planes) {
    const pts = new Map(), adj = new Map();
    for (const e of edges.values()) {
      if (e.n !== 1) continue;
      va.fromBufferAttribute(P, e.a); vb.fromBufferAttribute(P, e.b);
      if (Math.abs(pl.distanceToPoint(va)) > 3e-3 || Math.abs(pl.distanceToPoint(vb)) > 3e-3) continue;
      pts.set(e.ka, va.clone()); pts.set(e.kb, vb.clone());
      for (const [x, y] of [[e.ka, e.kb], [e.kb, e.ka]]) { if (!adj.has(x)) adj.set(x, []); adj.get(x).push(y); }
    }
    if (pts.size < 3) continue;
    // a basis in the plane
    const n = pl.normal, u = new THREE.Vector3(), v = new THREE.Vector3();
    u.set(Math.abs(n.x) < 0.9 ? 1 : 0, Math.abs(n.x) < 0.9 ? 0 : 1, 0).cross(n).normalize(); v.crossVectors(n, u);
    const used = new Set(), ekey = (a, b) => a < b ? a + '|' + b : b + '|' + a;
    // chains: start from the ends of open ones first, then whatever loops are left
    const starts = [...adj.keys()].sort((a, b) => (adj.get(a).length === 1 ? 0 : 1) - (adj.get(b).length === 1 ? 0 : 1));
    const tri = [];
    for (const s0 of starts) {
      let cur = s0; const chain = [cur];
      for (;;) {
        const nx = (adj.get(cur) || []).find(w => !used.has(ekey(cur, w)));
        if (nx === undefined) break;
        used.add(ekey(cur, nx)); if (nx === s0) break; chain.push(nx); cur = nx;
      }
      if (chain.length < 3) continue;
      const P3 = chain.map(k => pts.get(k)), c2 = P3.map(p => new THREE.Vector2(p.dot(u), p.dot(v)));
      if (Math.abs(THREE.ShapeUtils.area(c2)) < 1e-5) continue;
      for (const f of THREE.ShapeUtils.triangulateShape(c2, [])) for (const k of f) tri.push(P3[k]);
    }
    if (!tri.length) continue;
    const pos = new Float32Array(tri.length * 3); tri.forEach((p, k) => { pos[k * 3] = p.x; pos[k * 3 + 1] = p.y; pos[k * 3 + 2] = p.z; });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.computeVertexNormals();
    out.push(g);
  }
  return out;
}
const merge = (list) => { const l = list.filter(x => x.attributes.position.count); return l.length > 1 ? mergeGeometries(l) : l[0] || list[0]; };
function cutOut(geo, planes) {
  let inside = geo; const rest = [];
  for (const pl of planes) { rest.push(clipGeometry(inside, pl.clone().negate())); inside = clipGeometry(inside, pl); }
  return [inside, merge(rest)];
}

// a slim faired rack under each wingtip for a heat seeker (the real jet has none there: kept low and smooth, its
// edges chamfered, so it reads as part of the airframe): its top against the wing's underside, its front rounded
function tipRack() {
  const len = 2.0, w = 0.09, h = 0.13;
  const sh = new THREE.Shape();
  sh.moveTo(-len / 2, 0); sh.lineTo(len / 2 - 0.45, 0); sh.quadraticCurveTo(len / 2, 0, len / 2, -0.03);
  sh.lineTo(len / 2 - 0.2, -h); sh.lineTo(-len / 2 + 0.25, -h); sh.lineTo(-len / 2, -0.04); sh.lineTo(-len / 2, 0);
  const g = new THREE.ExtrudeGeometry(sh, { depth: w, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2 });
  g.translate(0, 0, -w / 2); g.rotateY(-Math.PI / 2);   // (its length along z, nose +z)
  return g;
}

export async function loadF35(url, cfg) {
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
  for (const o of all) if (o !== hull) o.userData.noSplit = true;
  const under = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.40, 0.41, 0.43, THREE.SRGBColorSpace), metalness: 0.25, roughness: 0.55 });   // (the doors: the skin's grey)
  const gearMat = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.90, 0.90, 0.89, THREE.SRGBColorSpace), metalness: 0.15, roughness: 0.45 });   // (gear legs and hubs: white)
  const tyreMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, metalness: 0, roughness: 0.85 });
  const pitMat = new THREE.MeshStandardMaterial({ color: 0x2a2c2f, metalness: 0.2, roughness: 0.75 });
  // the canopy: a smoky gold tint, no frame bow
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x6e5f3c, metalness: 0.35, roughness: 0.05, transparent: true, opacity: 0.42, envMapIntensity: 2.0, depthWrite: false });
  const lightMat = new THREE.MeshStandardMaterial({ color: 0x9fb3c4, metalness: 0, roughness: 0.1, transparent: true, opacity: 0.6, depthWrite: false });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x0c0d0e, metalness: 0.2, roughness: 0.8 });
  M.Canopy.material = glassMat; M.InstrGlass.material = lightMat; M.Cockpit.material = pitMat; M.LandingOff.material = under;

  const g = hull.geometry, comps = pieces(g).sort((a, b) => b.tris.length - a.tris.length);
  const skin = comps[0];
  let bits = comps.slice(1);
  const size = (c) => c.box.getSize(new THREE.Vector3());
  // (the two hooks hanging under the wings by the fold, the pylons of a store this jet won't carry: dropped)
  bits = bits.filter(c => !(Math.abs(c.center.x) > 4.6 && Math.abs(c.center.x) < 5.2 && c.center.y < 2.6));
  const s = {}, extra = [];

  // ---- the surfaces cut out of the skin
  let skinGeo = subset(g, skin.tris).toNonIndexed();
  const take = (planes) => { const [inside, rest] = cutOut(skinGeo, planes); skinGeo = rest; inside.userData.caps = capsFor(inside, planes); return inside; };
  // (whole triangles, picked by where their middle lies: for a part the model already has its own seams round, so
  // nothing is sliced: fn(x, y, z) of the triangle's middle)
  const _ta = new THREE.Vector3(), _tb = new THREE.Vector3(), _tc = new THREE.Vector3();
  const takeIf = (fn) => {
    const P = skinGeo.attributes.position, A = skinGeo.attributes, inn = [], out = [];
    for (let t = 0; t < P.count; t += 3) {
      const x = (P.getX(t) + P.getX(t + 1) + P.getX(t + 2)) / 3, y = (P.getY(t) + P.getY(t + 1) + P.getY(t + 2)) / 3, z = (P.getZ(t) + P.getZ(t + 1) + P.getZ(t + 2)) / 3;
      _ta.fromBufferAttribute(P, t); _tb.fromBufferAttribute(P, t + 1).sub(_ta); _tc.fromBufferAttribute(P, t + 2).sub(_ta); _tb.cross(_tc).normalize();
      (fn(x, y, z, _tb) ? inn : out).push(t);
    }
    const pick = (list) => { const g = new THREE.BufferGeometry(); for (const k in A) { const a = A[k], n = a.itemSize, arr = new a.array.constructor(list.length * 3 * n);
      list.forEach((t, j) => { for (let v = 0; v < 3; v++) for (let c = 0; c < n; c++) arr[(j * 3 + v) * n + c] = a.array[(t + v) * n + c]; }); g.setAttribute(k, new THREE.BufferAttribute(arr, n, a.normalized)); } return g; };
    const inside = pick(inn); skinGeo = pick(out); return inside;
  };
  const inPoly = (px, pz, poly) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, zi] = poly[i], [xj, zj] = poly[j]; if ((zi > pz) !== (zj > pz) && px < (xj - xi) * (pz - zi) / (zj - zi) + xi) c = !c; } return c; };
  // (a moving surface's cut faces closed, so a deflected surface never shows into the hollow wing or itself: each cut
  // across it gets a wall, one riding the surface and one left on the airframe (split with it into its part))
  const hung = (geo, at, axis) => {
    const m = new THREE.Mesh(geo, mat); m.userData.noSplit = true; const t = pivotOn(model, at, axis, m);
    for (const c of geo.userData.caps || []) {
      const fixed = new THREE.Mesh(c, capMat); model.add(fixed);
      const mv = new THREE.Mesh(c.clone(), capMat); mv.userData.noSplit = true; model.add(mv); model.updateMatrixWorld(true); t.attach(mv);
    }
    return t;
  };
  // (the tailplanes first: the wing's cuts reach back level with their roots' leading edges)
  for (const sx of [1, -1]) {
    const sd = sx > 0 ? 'L' : 'R';
    // the all-moving tailplanes, picked whole along the model's own seams (STAB_OUTLINE): the plate outboard of the
    // boom's chine from its root's leading edge, and the thick root behind the seam across the boom; the boom's chine
    // faces ahead of the seam stay with the fuselage; each turns about a spanwise line through its root
    s['stab' + sd] = hung(takeIf((x, y, z, n) => y > 1.9 && y < 2.8 && inPoly(x * sx, z, STAB_OUTLINE) && !(z > -6.15 && x * sx < 1.75 && n.x * sx > 0.5)),
      new THREE.Vector3(sx * 1.1, STAB_PIVOT_Y, L.STAB_PIVOT), new THREE.Vector3(1, 0, 0));
  }
  const wingBand = [keep('y', L.WY - 0.3), keep('y', L.WY + 0.2, -1)];
  for (const sx of [1, -1]) {
    const sd = sx > 0 ? 'L' : 'R', span = (a, b) => [new THREE.Plane(new THREE.Vector3(sx, 0, 0), -a), new THREE.Plane(new THREE.Vector3(-sx, 0, 0), b)];
    // flaperons (inboard of the fold) and ailerons (outboard), behind their hinge line
    const fz = (x) => L.FLAP0 + L.SLANT * x;
    const flap = [new THREE.Plane(new THREE.Vector3(L.SLANT * sx, 0, -1), L.FLAP0), ...wingBand, keep('z', -5.05)];   // (never behind the wing: the stab sits just aft, in the same band)
    const fAxis = new THREE.Vector3(1, 0, L.SLANT * sx).normalize();
    s['flap' + sd] = hung(take([...span(L.FLAP_X0, L.FOLD), ...flap]), new THREE.Vector3(sx * L.FLAP_X0, L.WY, fz(L.FLAP_X0)), fAxis);
    s['aileron' + sd] = hung(take([...span(L.FOLD, L.TIP + 0.1), ...flap]), new THREE.Vector3(sx * L.FOLD, L.WY, fz(L.FOLD)), fAxis);
    // leading-edge flaps, ahead of their hinge line, in two (inner and outer, at the fold)
    const lz = (x) => L.LEF0 - L.LEF_SWEEP * x;
    const le = [new THREE.Plane(new THREE.Vector3(L.LEF_SWEEP * sx, 0, 1), -L.LEF0), ...wingBand];
    const leAxis = new THREE.Vector3(1, 0, -L.LEF_SWEEP * sx).normalize(), leAt = (x) => new THREE.Vector3(sx * x, L.WY, lz(x));
    extra.push(['wingInner' + sd, hung(take([...span(L.LEF_X0, L.FOLD), ...le]), leAt(3), leAxis)]);
    extra.push(['wingOuter' + sd, hung(take([...span(L.FOLD, L.TIP + 0.1), ...le]), leAt(5.5), leAxis)]);
  }
  // rudders: each canted fin's trailing part, behind its hinge line (both turn together)
  const rudders = [];
  for (const sx of [1, -1]) {
    const zh = (y) => L.RUD0 - L.RUD_SLANT * y, y0 = L.RUD_Y0;
    const geo = take([keep('x', sx * 0.8, sx), keep('y', L.RUD_Y0), keep('y', L.RUD_Y1, -1), new THREE.Plane(new THREE.Vector3(0, -L.RUD_SLANT, -1), L.RUD0)]);
    const at = new THREE.Vector3(sx * (1.2 + L.FIN_CANT * (y0 - 2.75)), y0, zh(y0));
    rudders.push(hung(geo, at, new THREE.Vector3(sx * L.FIN_CANT, 1, -L.RUD_SLANT).normalize()));
  }
  s.rudder = rudders[0];
  // the nozzle's petals: the skin round the exit, opened and closed with the power (wide open at idle, closed at full
  // dry power, opening again in burner), in a burnt-metal finish, darker inside
  // (each petal is a little piece of its own in the model: those, round the exit, with what's left of the skin there)
  const petalBits = bits.filter(c => Math.hypot(c.center.x, c.center.y - NOZ.y) < 0.8 && c.center.z < -5.3 && c.center.z > -6.5);
  bits = bits.filter(c => !petalBits.includes(c));
  const petalGeo = merge([take([keep('x', -0.62), keep('x', 0.62, -1), keep('y', NOZ.y - 0.62), keep('y', NOZ.y + 0.62, -1), keep('z', -5.95, -1)]),
    ...petalBits.map(c => { const q = subset(g, c.tris).toNonIndexed(); for (const k of Object.keys(q.attributes)) if (!skinGeo.attributes[k]) q.deleteAttribute(k); return q; })]);
  // the weapon bays' doors: the belly under each bay, hinged along its outer edge, swinging down and out
  const bays = [];
  for (const sx of [1, -1]) {
    const geo = take([keep('x', sx * BAY.x0, sx), keep('x', sx * BAY.x1, -sx), keep('z', BAY.z0), keep('z', BAY.z1, -1), keep('y', BAY.y, -1)]);
    const t = hung(geo, new THREE.Vector3(sx * BAY.x1, 1.55, (BAY.z0 + BAY.z1) / 2), new THREE.Vector3(0, 0, sx));
    bays.push({ t, k: 0, want: 0, until: 0, sx });
  }
  // ragged breaks along each damage line (rig.js)
  {
    const R = REGIONS.f35;
    for (const sx of [1, -1]) for (const X of [R.outer.x, R.inner.x]) skinGeo = ragged(skinGeo, 'x', sx * X, [['z', -5.2, 1.0, 0.28]]);
    for (const Z of [R.noseZ, R.tail.z]) skinGeo = ragged(skinGeo, 'z', Z, [['x', -1.8, 1.8, 0.25], ['y', 1.2, 3.6, 0.25]]);
  }
  hull.geometry = skinGeo;

  // ---- canopy: the glass, hinged at its front, its back lifting
  const canopyGroup = new THREE.Group(); M.Canopy.removeFromParent(); canopyGroup.add(M.Canopy);
  const canopy = pivotOn(model, new THREE.Vector3(0, 3.1, 6.0), new THREE.Vector3(1, 0, 0), canopyGroup);

  // ---- gear (modelled down, its doors open; the doors shut are a mesh of their own). Each open door turns shut about
  // a hinge fitted offline (its edge, and the angle that lays it onto the shut door); each leg folds whole about the
  // top of its strut (the nose leg forward; the main legs forward, their wheels turning flat as they go). Once the
  // doors are shut, the modelled shut doors take their place.
  const gearRig = { legs: [], doors: [], shut: [], fixed: [] };
  {
    const lg = M.LandingOn.geometry, lc = pieces(lg), lsize = (c) => c.box.getSize(new THREE.Vector3());
    M.LandingOff.removeFromParent(); M.LandingOn.removeFromParent();
    const shut = new THREE.Mesh(M.LandingOff.geometry, under); shut.userData.noSplit = true; model.add(shut); gearRig.shut.push(shut);
    const V3 = (a) => new THREE.Vector3(...a);
    const DOORS = [
      { is: (c) => c.center.x < -0.25 && c.center.z > 3.5 && lsize(c).z > 2, p: [-0.4471, 2.1306, 5.6987], axis: [0, 0, 1], a: 38.8 },
      { is: (c) => c.center.x > 0.25 && c.center.z > 3.5 && lsize(c).z > 2, p: [0.4387, 2.128, 5.7451], axis: [0, 0, 1], a: -37.7 },
      { is: (c) => Math.abs(c.center.x) < 0.1 && c.center.z > 2.4 && c.center.z < 3.5 && lsize(c).x > 0.6, p: [0, 1.6279, 2.5473], axis: [-0.9999, -0.0013, 0.0119], a: 33.2 },
      { is: (c) => c.center.x < -2.1 && lsize(c).z > 1.4 && c.box.min.y > 1.5, p: [-2.2247, 2.29, -1.6902], axis: [-0.0423, 0.032, 0.9986], a: 64.8 },
      { is: (c) => c.center.x > 2.1 && lsize(c).z > 1.4 && c.box.min.y > 1.5, p: [2.2246, 2.29, -1.6902], axis: [0.0422, 0.0318, 0.9986], a: -64.6 },
    ];
    const used = new Set();
    for (const D of DOORS) {
      const list = lc.filter(c => !used.has(c) && D.is(c)); list.forEach(c => used.add(c));
      if (!list.length) continue;
      const geo = merge(list.map(c => subset(lg, c.tris).toNonIndexed())); geo.translate(-D.p[0], -D.p[1], -D.p[2]);
      const m = new THREE.Mesh(geo, under); m.userData.noSplit = m.userData.noBulk = true;
      const turn = new THREE.Group(); turn.position.set(...D.p); turn.add(m); model.add(turn);
      gearRig.doors.push({ turn, axis: V3(D.axis).normalize(), a: D.a * DEG });
    }
    const LEGS = [
      { is: (c) => Math.abs(c.center.x) < 0.7 && c.center.z > 2.3, pivot: [0, 2.05, 3.75], fold: 95, twist: 0 },
      { is: (c) => c.center.x > 1 && c.center.z < 0.3, pivot: [1.87, 2.25, -2.3], fold: -88, twist: 90 },
      { is: (c) => c.center.x < -1 && c.center.z < 0.3, pivot: [-1.87, 2.25, -2.3], fold: -88, twist: -90 },
    ];
    for (const G of LEGS) {
      const list = lc.filter(c => !used.has(c) && G.is(c)); list.forEach(c => used.add(c));
      const P = G.pivot, base = new THREE.Group(), fold = new THREE.Group(), twist = new THREE.Group();
      fold.position.set(...P); base.add(fold); fold.add(twist);
      const sz = (c) => { const v = lsize(c); return [v.x, v.y, v.z].sort((a, b) => a - b); };
      // (on a leg: the plates riding it are doors, in the skin's grey, not the gear's white; the carrier version's launch
      // bar, a long thin rod reaching forward off the nose leg, isn't wanted)
      const plate = (c) => { const [a, b] = sz(c); return a < 0.06 && b > 0.3; };
      const rod = (c) => G === LEGS[0] && c.center.z > G.pivot[2] + 0.4 && c.center.y > 0.95 && c.center.y < 1.45;
      // (a wheel: round across its axle (x), narrow along it; the big strut is no wheel)
      const isWheel = (c) => { const v = lsize(c); return c.tris.length >= 400 && Math.abs(v.y - v.z) < 0.1 * Math.max(v.y, v.z) && v.x < 0.6 * v.y; };
      // (the bay's own fittings up at the roof, and the nose doors' actuators: they stay with the airframe, shown while
      // the gear is out, rather than folding with the leg)
      const bayFit = (c) => { const v = lsize(c); return G === LEGS[0] ? c.center.z > 4.6 && c.center.y > 1.7 : c.center.y > 1.9 && v.y < 0.7; };
      const fitted = list.filter(c => bayFit(c));
      if (fitted.length) { const m = new THREE.Mesh(merge(fitted.map(c => subset(lg, c.tris).toNonIndexed())), gearMat); m.userData.noSplit = m.userData.noBulk = true; model.add(m); gearRig.fixed.push(m); }
      const live = list.filter(c => !bayFit(c));
      const legDoors = live.filter(c => !isWheel(c) && plate(c));
      const wheels = live.filter(isWheel), rest = live.filter(c => !isWheel(c) && !plate(c) && !rod(c));
      // (a wheel: its tyre black, a white hub on each side: a short white drum along its axle (x), a touch wider than the
      // tyre and about half its height across)
      const hubs = [], tyres = [];
      for (const c of wheels) {
        const g = subset(lg, c.tris).toNonIndexed(), A = g.attributes.position;
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (let i = 0; i < A.count; i++) { x0 = Math.min(x0, A.getX(i)); x1 = Math.max(x1, A.getX(i)); y0 = Math.min(y0, A.getY(i)); y1 = Math.max(y1, A.getY(i)); z0 = Math.min(z0, A.getZ(i)); z1 = Math.max(z1, A.getZ(i)); }
        const R = Math.max(y1 - y0, z1 - z0) / 2, hub = new THREE.CylinderGeometry(0.56 * R, 0.56 * R, (x1 - x0) * 1.04, 24).rotateZ(Math.PI / 2).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
        const pick = (src) => { const o = new THREE.BufferGeometry(); for (const nm of Object.keys(g.attributes)) { const at = src.attributes[nm]; if (at) o.setAttribute(nm, at); } return o; };
        tyres.push(g); hubs.push(pick(hub.toNonIndexed()));
      }
      for (const [gs, mm] of [[rest.map(c => subset(lg, c.tris).toNonIndexed()), gearMat], [legDoors.map(c => subset(lg, c.tris).toNonIndexed()), under], [hubs, gearMat], [tyres, tyreMat]]) {
        if (!gs.length) continue;
        const geo = merge(gs); geo.translate(-P[0], -P[1], -P[2]);
        const m = new THREE.Mesh(geo, mm); m.userData.noSplit = m.userData.noBulk = true; twist.add(m);
      }
      model.add(base);
      gearRig.legs.push({ base, fold, twist, fold0: G.fold * DEG, twist0: G.twist * DEG });
    }
  }

  // ---- the cannon's door on the left shoulder: a panel lying on the skin over a dark opening, hinged along its inboard
  // edge, lifting just before the gun fires and shutting a second after
  const gunDoor = new THREE.Group();
  {
    const w = 0.17, len = GUN.z1 - GUN.z0, tilt = -Math.atan(GUN.slope);
    const hole = new THREE.Mesh(new THREE.PlaneGeometry(w, len).rotateX(-Math.PI / 2), darkMat); hole.userData.noSplit = hole.userData.noBulk = true;
    const seat = new THREE.Group(); seat.position.set(GUN.x, GUN.y - 0.003, (GUN.z0 + GUN.z1) / 2); seat.rotation.z = tilt; seat.add(hole);
    const panel = new THREE.Mesh(new THREE.BoxGeometry(w, 0.008, len).translate(w / 2, 0.004, 0), mat); panel.userData.noSplit = true;
    gunDoor.position.set(-w / 2, 0.002, 0); gunDoor.add(panel); seat.add(gunDoor);
    const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.12, 10).rotateX(Math.PI / 2).translate(0, -0.03, len / 2 - 0.08), darkMat); muzzle.userData.noSplit = true;
    seat.add(muzzle); model.add(seat);
  }

  // (the stabs' own separate pieces in the source, their inner panels and root: onto the stab, so all of it turns)
  for (const sx of [1, -1]) {
    const t = s['stab' + (sx > 0 ? 'L' : 'R')];
    bits = bits.filter(c => {
      const inStab = c.center.x * sx > 0.85 && c.center.z < -5.0 && c.center.y > 2.15 && c.center.y < 2.8;
      if (inStab) { const m = new THREE.Mesh(subset(g, c.tris).toNonIndexed(), mat); m.userData.noSplit = true; model.add(m); model.updateMatrixWorld(true); t.attach(m); }
      return !inStab;
    });
  }
  // ---- damage parts
  model.userData.toughness = 1.6;                   // (a touch more than the F-16's 1.4)
  splitAirframe(model, s, REGIONS.f35);
  model.updateMatrixWorld(true);
  const partObj = (n) => model.getObjectByName('part:' + n);
  {
    const R = REGIONS.f35, byPart = new Map();
    const put = (k, geo, material) => { const key = k + '|' + material.uuid; if (!byPart.has(key)) byPart.set(key, { k, material, geos: [] }); byPart.get(key).geos.push(geo); };
    const partOf = (p) => { const n = classify(p, R); return partObj(n) ? n : ''; };
    // (the bays' insides: dark; everything else in the skin's paint)
    for (const c of bits) put(partOf(c.center), subset(g, c.tris).toNonIndexed(), Math.abs(c.center.x) < 0.65 && c.center.y < 2.45 && c.center.z > -2.5 && c.center.z < 1.7 && c.tris.length > 300 ? darkMat : mat);
    for (const name of ['Cockpit', 'InstrGlass']) {
      const o = M[name], og = o.geometry;
      for (const c of pieces(og)) put(partOf(c.center), subset(og, c.tris).toNonIndexed(), o.material);
      o.removeFromParent();
    }
    for (const { k, material, geos } of byPart.values()) {
      const m = new THREE.Mesh(geos.length > 1 ? mergeGeometries(geos) : geos[0], material); m.userData.noSplit = true; m.name = 'bits' + (k ? ':' + k : '');
      if (material.transparent) m.userData.noBulk = true;
      model.add(m); model.updateMatrixWorld(true);
      if (k) partObj(k).attach(m);
    }
    // the wingtip racks, in the skin's paint, each on its outer wing
    for (const sx of [1, -1]) {
      const m = new THREE.Mesh(tipRack(), mat); m.name = 'tipRack'; m.userData.noSplit = true;
      m.position.set(sx * 6.45, 2.605, -3.15);
      model.add(m); model.updateMatrixWorld(true); partObj('wingOuter' + (sx > 0 ? 'L' : 'R'))?.attach(m);
    }
  }
  for (const [part, t] of extra) partObj(part)?.attach(t.parent);
  for (const r of rudders) partObj(r.parent.getWorldPosition(new THREE.Vector3()).x > 0 ? 'finL' : 'finR')?.attach(r.parent);
  for (const b of bays) partObj('body')?.attach(b.t.parent);
  model.updateMatrixWorld(true); partObj('body')?.attach(gunDoor.parent);
  // afterburner (the F-5's flames, scaled up to this nozzle), riding the tail
  const NOZP = new THREE.Vector3(0, NOZ.y, NOZ.z);
  // burnt metal (a warm grey): each triangle a shade by its angle round the axis (bands, a touch warmer or cooler), darker toward
  // the exit where the heat is, the insides darker still (flat colour per triangle: no paint runs across the petals)
  const petalMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, metalness: 0.35, roughness: 0.55, side: THREE.DoubleSide, flatShading: false });
  petalMat.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', 'if (!gl_FrontFacing) outgoingLight *= 0.3;\n#include <opaque_fragment>'); };
  {
    const P = petalGeo.attributes.position, n = P.count; if (n) {
      let zf = -Infinity, zb = Infinity; for (let i = 0; i < n; i++) { zf = Math.max(zf, P.getZ(i)); zb = Math.min(zb, P.getZ(i)); }
      const col = new Float32Array(n * 3), base = new THREE.Color().setRGB(0.42, 0.41, 0.4, THREE.SRGBColorSpace);
      const h = (k) => { const x = Math.sin(k * 127.1 + 3.7) * 43758.5; return x - Math.floor(x); };
      for (let t = 0; t < n; t += 3) {
        let cx = 0, cy = 0, cz = 0; for (let k = 0; k < 3; k++) { cx += P.getX(t + k); cy += P.getY(t + k) - NOZ.y; cz += P.getZ(t + k); }
        const ang = Math.atan2(cy, cx), band = Math.floor((ang + Math.PI) / (Math.PI * 2) * 18);
        const sh = 0.88 + 0.22 * h(band), warm = h(band + 40) < 0.5 ? 1 : -1;
        for (let k = 0; k < 3; k++) {
          const along = (zf - P.getZ(t + k)) / Math.max(1e-6, zf - zb), dk = sh * (1.04 - 0.25 * along);
          col[(t + k) * 3] = base.r * dk * (1 + 0.025 * warm); col[(t + k) * 3 + 1] = base.g * dk; col[(t + k) * 3 + 2] = base.b * dk * (1 - 0.03 * warm);
        }
      }
      petalGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    }
  }
  const petals = new THREE.Group(); petals.name = 'petals'; petals.position.copy(NOZP);
  if (petalGeo.attributes.position.count) { petalGeo.translate(0, -NOZ.y, -NOZ.z); const pm = new THREE.Mesh(petalGeo, petalMat); pm.userData.noSplit = pm.userData.noBulk = true; petals.add(pm); }
  model.add(petals); model.updateMatrixWorld(true); partObj('tail')?.attach(petals);
  // (each vertex drawn in by how far back it is along the petals: the front edge stays on the fuselage)
  let petalK = 1, petalSet = 1;
  const pP = petalGeo.attributes.position, p0 = pP.count ? Float32Array.from(pP.array) : null;
  let zf = -Infinity, zb = Infinity; if (p0) for (let i = 2; i < p0.length; i += 3) { zf = Math.max(zf, p0[i]); zb = Math.min(zb, p0[i]); }
  const dilate = (k) => {
    if (!p0 || Math.abs(k - petalSet) < 2e-4) return; petalSet = k;
    for (let i = 0; i < p0.length; i += 3) { const t = Math.min(1, Math.max(0, (zf - p0[i + 2]) / (zf - zb))), q = 1 + (k - 1) * t; pP.array[i] = p0[i] * q; pP.array[i + 1] = p0[i + 1] * q; }
    pP.needsUpdate = true;
  };
  const flames = [afterburner(cfg.afterburner, { width: 2.1, length: 1.3, gain: 1.6 })];
  for (const f of flames) { f.group.position.copy(NOZP); f.group.scale.set(2.1, 2.1, 1.4); f.group.children[0].position.z = 0.25 / 1.4; f.group.children[0].scale.setScalar(NOZ.r * 0.85 / (0.198 * 2.1)); model.add(f.group); model.updateMatrixWorld(true); partObj('tail')?.attach(f.group); }
  model.traverse(o => { if (o.isMesh && !o.material.transparent) o.material.side = THREE.DoubleSide; });

  // (the damage split hangs the surfaces' hinges straight onto their parts, leaving each with its hinge's tilt as its
  // resting orientation: they're turned from that, about their own hinge axis)
  const moving = [...Object.values(s), ...rudders, ...extra.map(e => e[1]), ...bays.map(b => b.t)];
  const rest = new Map(moving.map(t => [t, t.quaternion.clone()])), _q = new THREE.Quaternion(), AX = new THREE.Vector3(1, 0, 0);
  const turn = (t, a) => { if (t) t.quaternion.copy(rest.get(t)).multiply(_q.setFromAxisAngle(AX, a)); };
  model.position.copy(CG).negate();
  const object = new THREE.Group().add(model);
  const SFc = cfg.surfaces;
  const stabFullUp = Math.sin(SFc.stabFullAoA * DEG) * cfg.pitchStability / cfg.pitchControl;
  const stabFullDown = Math.sin(SFc.stabFullNegAoA * DEG) * cfg.pitchStability / cfg.pitchControl;
  const flaps = { le: 0, te: 0 };
  let gunK = 0, gunLast = -1e9;

  // stations: two heat seekers under the wingtip racks; the long-range missiles in the bays, three a bay (side by
  // side, staggered), out of sight until their door opens (bay: which door, 0 left / 1 right)
  const tip = (sx) => body(sx * 6.45, 2.605 - 0.13 - R_IR - 0.004, -3.0);
  const bayAt = (sx, k) => Object.assign(body(sx * (0.25 + 0.17 * k), 2.08 - 0.04 * k, -0.35 + 0.25 * (k - 1)), { bay: sx > 0 ? 0 : 1 });
  const rails = [bayAt(1, 0), bayAt(-1, 0), bayAt(1, 1), bayAt(-1, 1), bayAt(1, 2), bayAt(-1, 2), tip(1), tip(-1)];
  await addPilots(model, [{ at: [0, 2.83, 4.55], lean: 7 }]);   // (the pilot in the seat: pilot.js)
  const jet = { gearRig, surfaces: s, leFlaps: extra, stores: new THREE.Group(),
    object, model, setPaint: async () => {},
    flareSpots: [{ p: [0.9, 1.9, -4.6], d: [0.3, -1, -0.1] }, { p: [-0.9, 1.9, -4.6], d: [-0.3, -1, -0.1] }],
    cg: CG.clone(), nozzles: [NOZP.clone()], plumeLen: 5.5, hazeBig: 1.35,
    rails, railKinds: ['long', 'long', 'long', 'long', 'long', 'long', 'ir', 'ir'],
    stations: { rails: rails.slice(6), kinds: ['ir', 'ir'], special: { long: rails.slice(0, 6) } },
    // a missile leaving a bay: its door snaps open, stays a moment, shuts
    onLaunch(r) { const b = bays[r.bay]; if (b) { b.want = 1; b.until = performance.now() / 1000 + 1.4; } },
    bayOpen(i) { return bays[i]?.k > 0.5; },
    muzzles: [body(GUN.x, GUN.y, GUN.z1 + 0.05), body(GUN.x, GUN.y, GUN.z1 + 0.05)],   // (one cannon: both 'sides' fire from its door)
    contacts: {
      wheels: [body(2.17, 0.08, -2.07), body(-2.17, 0.08, -2.07), body(0, 0.02, 3.78)],
      airframe: [[body(0, 2.6, 7.8), 'nose'], [body(0, 1.6, 1.0)], [body(0, 1.5, -2.5)], [body(0, 2.1, -5.5)], [body(0, 2.4, -6.2), 'tail'], [body(0, 3.7, 4.5), 'canopy'],
        [body(1.9, 5.2, -6.8), 'finL'], [body(-1.9, 5.2, -6.8), 'finR'], [body(6.3, 2.6, -3.2), 'wingOuterL'], [body(-6.3, 2.6, -3.2), 'wingOuterR'], [body(3.7, 2.55, -7.3), 'stabL'], [body(-3.7, 2.55, -7.3), 'stabR']],
      wreck: [[body(0, 2.6, 7.8), 'nose'], [body(0, 2.2, 5.0)], [body(0, 1.6, 1.0)], [body(0, 1.5, -2.5)], [body(0, 2.1, -5.5)], [body(0, 2.4, -6.2), 'tail'], [body(0, 3.3, -3.0)],
        [body(0, 3.7, 4.5)], [body(1.9, 5.2, -6.8), 'finL'], [body(-1.9, 5.2, -6.8), 'finR'], [body(6.3, 2.6, -3.2), 'wingOuterL'], [body(-6.3, 2.6, -3.2), 'wingOuterR'],
        [body(3.0, 2.6, -2.0), 'wingInnerL'], [body(-3.0, 2.6, -2.0), 'wingInnerR'], [body(3.7, 2.55, -7.3), 'stabL'], [body(-3.7, 2.55, -7.3), 'stabR']],
    },
    fx: { wing: { x0: 2.0, x1: 6.2, y: 2.68, le: (x) => 1.99 - 0.6875 * x, chord: 2.6, outerX: L.FOLD, amount: 1, span: 0.7, peel: 0.16 },
      lerx: { pts: [[1.45, 2.75, 3.4], [1.6, 2.72, 2.4], [1.72, 2.7, 1.4], [1.85, 2.66, 0.6]], rate: 120, len: 3.0, peel: 0.06 }, tips: [[6.55, 2.63, -3.9], [-6.55, 2.63, -3.9]],
      collar: { y: 2.9, z0: 2.4 }, contrail: [0, NOZ.y, -6.6] },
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
      // (the rudders: both together; toed in a little with the airbrake, as the real jet brakes with them)
      const toe = (ac.airbrake || 0) * 20;
      turn(rudders[0], (i.yaw * SF.rudder + toe) * DEG); turn(rudders[1], (i.yaw * SF.rudder - toe) * DEG);
      const kt = (ac.t?.ias || 0) * 1.944, aoa = ac.t?.aoa || 0, gear = ac.gear || 0;
      let k = THREE.MathUtils.smoothstep(aoa, SF.flapAoA[0], SF.flapAoA[1]) * (1 - THREE.MathUtils.smoothstep(kt, SF.flapKt[0], SF.flapKt[1]));
      if (gear > 0.5) k = Math.max(k, kt < SF.landFlapKt[0] ? 1 : kt < SF.landFlapKt[1] ? 0.5 : 0);
      if (V.active) k = V.flaps ?? k;
      const rate = SF.flapRate / 60;
      flaps.le += THREE.MathUtils.clamp(SF.leFlap * k - flaps.le, -rate, rate);
      flaps.te += THREE.MathUtils.clamp(SF.teFlap * k - flaps.te, -rate, rate);
      for (const [, t] of extra) turn(t, -flaps.le * DEG);
      for (const [sd, sgn] of [['L', -1], ['R', 1]]) {
        const a = THREE.MathUtils.clamp(-flaps.te + sgn * i.roll * SF.aileron, -SF.aileron - 2, SF.teFlap + 2) * DEG;
        turn(s['flap' + sd], a); turn(s['aileron' + sd], THREE.MathUtils.clamp(sgn * i.roll * SF.aileron - flaps.te * 0.5, -SF.aileron - 2, SF.aileron + 2) * DEG);
      }
      // gear: the doors open first, then the legs come down (the reverse going up)
      const gk = V.active ? (V.gear ?? 1) : (acReal.gear || 0);
      const doorK = THREE.MathUtils.smoothstep(gk, 0, 0.15), legK = THREE.MathUtils.smoothstep(gk, 0.15, 0.85), up = 1 - legK;
      for (const l of gearRig.legs) { l.fold.rotation.x = up * l.fold0; l.twist.rotation.y = up * l.twist0; l.base.visible = gk > 0.002; }
      const shutNow = doorK < 0.002;
      for (const d of gearRig.doors) { d.turn.quaternion.setFromAxisAngle(d.axis, d.a * (1 - doorK)); d.turn.visible = !shutNow; }
      for (const m of gearRig.shut) m.visible = shutNow;
      for (const m of gearRig.fixed) m.visible = !shutNow;
      // the bay doors: snapping open for a launch (about a quarter second), shutting once it's gone
      const now = performance.now() / 1000;
      for (const b of bays) {
        if (b.want && now > b.until) b.want = 0;
        b.k += THREE.MathUtils.clamp((V.active ? V.bays ?? 0 : b.want) - b.k, -0.05, 0.08);
        turn(b.t, -b.sx * b.k * 100 * DEG);
      }
      // the gun's door: open while firing and a second after
      if (jet.gunFiring) gunLast = time;
      gunK += THREE.MathUtils.clamp((time - gunLast < 1 || V.gunDoor ? 1 : 0) - gunK, -0.08, 0.2);
      gunDoor.rotation.z = gunK * 70 * DEG;
      canopy.rotation.x = (V.active ? V.canopy || 0 : acReal.canopy || 0) * 40 * DEG;
      const ab = THREE.MathUtils.clamp(((ac.engine ?? 0) - 1) / 0.1, 0, 1), mil = THREE.MathUtils.clamp(ac.engine ?? 0, 0, 1);
      for (const f of flames) f.update(mil, ab, time);
      // (the petals: flared wide open at idle (28 % out at the exit), closed down 18 % at full dry power, wide open again
      // in full burner)
      const want = ab > 0 ? 0.82 + 0.46 * ab : 1.28 - 0.46 * THREE.MathUtils.smoothstep(mil, 0.15, 1);
      petalK += (want - petalK) * Math.min(1, 0.06);
      dilate(petalK);
    },
  };
  return jet;
}
