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
REGIONS.f35 = { jag: 0.18, jagWings: false, noseZ: 6.3, tail: { z: -4.6 }, fin: { y: 2.85, z: -4.0, x: 0.95, twin: true },
  outer: { x: L.FOLD, y: 3.0, z0: -5.0, z1: -0.4 }, inner: { x: 1.95, y: 3.0, z0: -5.6, z1: 1.3 } };
const NOZ = { y: 2.48, z: -6.23, r: 0.42 };
const PETAL_Z = -5.95;   // (where the petals come out of the fuselage: they hinge there, nothing ahead of it moves)
// each stab in plan (x outboard, z): the seam across the boom, up the boom's chine to the root's leading edge, round
// the tip and back along the trailing edge to the root's aft corner
const STAB_OUTLINE = [[0.72, -6.38], [1.62, -6.18], [1.665, -6.0], [1.665, -4.7], [4.3, -6.2], [4.3, -7.5], [0.95, -8.0]];
const STAB_PIVOT_Y = 2.4;
// each wing and fin surface: a seed point on it (and which way that face looks) and its hinge from a to b, all on the
// left (x > 0), measured off the model's own seams (the flaperon's nose against the wing's cove, x 1.74-4.5 up to
// the fold; the aileron's, 4.52-6.57; the leading-edge flaps' back edges; the rudder's front edge, the fin's full height)
const SEAMS = {
  flap: { seed: [3.2, 2.62, -4.2], dir: [0, 1, 0], a: [1.75, 2.44, -4.1], b: [4.496, 2.562, -3.36] },
  aileron: { seed: [5.5, 2.62, -3.8], dir: [0, 1, 0], a: [4.6, 2.55, -3.77], b: [6.462, 2.63, -3.29] },
  leIn: { seed: [3.0, 2.6, -0.5], dir: [0, 1, 0], a: [2.284, 2.587, -0.376], b: [4.45, 2.6, -1.71] },
  leOut: { seed: [5.5, 2.62, -2.3], dir: [0, 1, 0], a: [4.72, 2.6, -1.88], b: [6.462, 2.64, -2.955] },
  rudder: { seed: [1.65, 3.8, -6.35], dir: [0.9, 0.4, 0], a: [1.514, 3.02, -5.553], b: [2.35, 5.295, -6.807] },
};
const POD = { y: 1.52, z0: -2.45, tilt: -0.035, len: 3.15, lead: 0.75, depth: 0.74, bubble: 0.26, neck: 0.2, nose: 1.3, tail: 0.6, tipR: 0.11, tipD: 0.4, muzzle: [0, -0.29, 3.15 - 0.02], hood: { r: 0.1, back: 0.3, front: 0.14 } };   // (the gun pod: its axis's height and its tail, nose slightly up, so its top runs along the belly)
// (the two weapon bays: their insides are modelled, their doors the belly inside each bay's own seams)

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
  const takeIf = (fn, byIdx = null) => {
    const P = skinGeo.attributes.position, A = skinGeo.attributes, inn = [], out = [];
    for (let t = 0; t < P.count; t += 3) {
      if (byIdx) { (byIdx.has(t / 3) ? inn : out).push(t); continue; }
      const x = (P.getX(t) + P.getX(t + 1) + P.getX(t + 2)) / 3, y = (P.getY(t) + P.getY(t + 1) + P.getY(t + 2)) / 3, z = (P.getZ(t) + P.getZ(t + 1) + P.getZ(t + 2)) / 3;
      _ta.fromBufferAttribute(P, t); _tb.fromBufferAttribute(P, t + 1).sub(_ta); _tc.fromBufferAttribute(P, t + 2).sub(_ta); _tb.cross(_tc).normalize();
      (fn(x, y, z, _tb) ? inn : out).push(t);
    }
    const pick = (list) => { const g = new THREE.BufferGeometry(); for (const k in A) { const a = A[k], n = a.itemSize, arr = new a.array.constructor(list.length * 3 * n);
      list.forEach((t, j) => { for (let v = 0; v < 3; v++) for (let c = 0; c < n; c++) arr[(j * 3 + v) * n + c] = a.array[(t + v) * n + c]; }); g.setAttribute(k, new THREE.BufferAttribute(arr, n, a.normalized)); } return g; };
    const inside = pick(inn); skinGeo = pick(out); return inside;
  };
  // (regions bounded by the model's own seams: each grown from the face nearest its seed (one facing roughly toward
  // its dir) across every edge two faces share; an edge that's open, or that a third face meets (a cove's or a bay's
  // wall), stops it. All found on one pass over the skin, then taken out together)
  const takeRegions = (list) => {
    const P = skinGeo.attributes.position, n = P.count / 3, key = (i) => `${Math.round(P.getX(i) * 1e4)},${Math.round(P.getY(i) * 1e4)},${Math.round(P.getZ(i) * 1e4)}`;
    const edges = new Map(), nb = Array.from({ length: n }, () => []);
    for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) {
      const a = key(t * 3 + k), b = key(t * 3 + (k + 1) % 3), id = a < b ? a + '|' + b : b + '|' + a;
      if (!edges.has(id)) edges.set(id, []); edges.get(id).push(t);
    }
    for (const ts of edges.values()) if (ts.length === 2) { nb[ts[0]].push(ts[1]); nb[ts[1]].push(ts[0]); }
    const owner = new Int32Array(n).fill(-1);
    list.forEach(([seed, dir], r) => {
      let best = -1, bd = Infinity;
      for (let t = 0; t < n; t++) {
        if (owner[t] >= 0) continue;
        _ta.fromBufferAttribute(P, t * 3); _tb.fromBufferAttribute(P, t * 3 + 1).sub(_ta); _tc.fromBufferAttribute(P, t * 3 + 2).sub(_ta); _tb.cross(_tc).normalize();
        if (_tb.dot(dir) < 0.5) continue;
        const cx = (P.getX(t * 3) + P.getX(t * 3 + 1) + P.getX(t * 3 + 2)) / 3, cy = (P.getY(t * 3) + P.getY(t * 3 + 1) + P.getY(t * 3 + 2)) / 3, cz = (P.getZ(t * 3) + P.getZ(t * 3 + 1) + P.getZ(t * 3 + 2)) / 3;
        const d = (cx - seed.x) ** 2 + (cy - seed.y) ** 2 + (cz - seed.z) ** 2; if (d < bd) { bd = d; best = t; }
      }
      if (best < 0) return;
      const reg = [best], st = [best]; owner[best] = r;
      while (st.length) for (const w of nb[st.pop()]) if (owner[w] < 0) { owner[w] = r; reg.push(w); st.push(w); }
      if (reg.length > 1500) { console.warn('f35: seam region', r, 'leaked', reg.length); for (const t of reg) owner[t] = -1; }   // (a seed off its surface: nothing taken)
    });
    // (each region's triangles, and the rest left as the skin)
    const A = skinGeo.attributes, pick = (ts) => { const q = new THREE.BufferGeometry(); for (const k in A) { const a = A[k], m = a.itemSize, arr = new a.array.constructor(ts.length * 3 * m);
      ts.forEach((t, j) => { for (let c = 0; c < 3 * m; c++) arr[j * 3 * m + c] = a.array[t * 3 * m + c]; }); q.setAttribute(k, new THREE.BufferAttribute(arr, m, a.normalized)); } return q; };
    const by = list.map(() => []), rest = [];
    for (let t = 0; t < n; t++) (owner[t] >= 0 ? by[owner[t]] : rest).push(t);
    const geos = by.map(pick); skinGeo = pick(rest);
    return geos;
  };
  const takeRegion = (seed, dir) => takeRegions([[seed, dir]])[0];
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
  // the wings' and fins' moving surfaces: each the region inside its own seams in the model (SEAMS: a seed on it, and
  // its hinge measured off the seam where its nose meets the wing's cove), so the whole of it turns and nothing of it
  // stays behind; the right side the left's mirror
  const mir = (v, sx) => new THREE.Vector3(v[0] * sx, v[1], v[2]);
  const order = [];
  for (const sx of [1, -1]) for (const k of ['flap', 'aileron', 'leIn', 'leOut', 'rudder']) order.push([k, sx]);
  const geos = takeRegions(order.map(([k, sx]) => { const S = SEAMS[k]; return [mir(S.seed, sx), mir(S.dir, sx)]; }));
  // (each flaperon's inboard end cap: the little wall at the wing root closing the flaperon's end, a piece of its own
  // behind the seam, which stayed behind as a floating sliver when the flap moved: the faces facing in or out along the
  // span within 1.2 cm of the flaperon's root, inside its chord and thickness, go with it)
  order.forEach(([k, sx], n) => {
    if (k !== 'flap') return;
    const bb = new THREE.Box3().setFromBufferAttribute(geos[n].attributes.position), x0 = sx > 0 ? bb.min.x : -bb.max.x;
    const cap = takeIf((x, y, z, nn) => Math.abs(x * sx - x0) < 0.012 && Math.abs(nn.x) > 0.85 && y > bb.min.y && y < bb.max.y && z > bb.min.z && z < bb.max.z);
    if (cap.attributes.position.count) { for (const k2 of Object.keys(cap.attributes)) if (!geos[n].attributes[k2]) cap.deleteAttribute(k2); for (const k2 of Object.keys(geos[n].attributes)) if (!cap.attributes[k2]) geos[n].deleteAttribute(k2); geos[n] = mergeGeometries([geos[n], cap]) || geos[n]; }
  });
  const rudders = [];
  order.forEach(([k, sx], n) => {
    const S = SEAMS[k], sd = sx > 0 ? 'L' : 'R', a = mir(S.a, sx), b = mir(S.b, sx);
    const ax = b.clone().sub(a).normalize(); if (k !== 'rudder' && sx < 0) ax.negate();   // (the wings' hinges point outboard-left on both sides, the fins' up)
    const t = hung(geos[n], a.clone().lerp(b, 0.5), ax);
    if (k === 'flap') s['flap' + sd] = t;
    else if (k === 'aileron') s['aileron' + sd] = t;
    else if (k === 'leIn') extra.push(['wingInner' + sd, t]);
    else if (k === 'leOut') extra.push(['wingOuter' + sd, t]);
    else rudders.push(t);
  });
  s.rudder = rudders[0];
  // the nozzle's petals: the skin round the exit, opened and closed with the power (wide open at idle, closed at full
  // dry power, opening again in burner), in a burnt-metal finish, darker inside
  // (each petal is a little piece of its own in the model: those, round the exit, with what's left of the skin there)
  const petalBits = bits.filter(c => Math.hypot(c.center.x, c.center.y - NOZ.y) < 0.8 && c.center.z < -5.3 && c.center.z > -6.5);
  bits = bits.filter(c => !petalBits.includes(c));
  const petalGeo = merge([take([keep('x', -0.62), keep('x', 0.62, -1), keep('y', NOZ.y - 0.62), keep('y', NOZ.y + 0.62, -1), keep('z', PETAL_Z, -1)]),
    ...petalBits.map(c => { const q = subset(g, c.tris).toNonIndexed(); for (const k of Object.keys(q.attributes)) if (!skinGeo.attributes[k]) q.deleteAttribute(k); return q; })]);
  // the weapon bays' doors: each bay's cover is two panels inside the model's own seams, split down the middle of the
  // bay (x ~0.95): the inner one hinged along its keel edge (x ~0.3-0.45), the outer along its outer edge (x ~1.4-1.55);
  // both swing down, opening the bay from the middle outward both ways, its modelled insides and missiles showing
  const bays = [];
  {
    const seeds = [];
    for (const sx of [1, -1]) seeds.push([new THREE.Vector3(sx * 0.68, 1.8, 0.9), new THREE.Vector3(0, -1, 0)], [new THREE.Vector3(sx * 1.2, 1.55, -0.9), new THREE.Vector3(0, -1, 0)]);
    const geos = takeRegions(seeds);
    // (the rest of each door: its inner face, edges and stiffening ribs, everything of the skin inside the outer panel's own
    // outline (a 4 cm grid over it) and within 16 cm above it, taken with it)
    const C = 0.04, cell = (x, z) => Math.round(x / C) + ',' + Math.round(z / C);
    const grids = geos.map(g => {
      const m = new Map(), P = g.attributes.position, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), q = new THREE.Vector3();
      for (let t = 0; t < P.count; t += 3) {
        a.fromBufferAttribute(P, t); b.fromBufferAttribute(P, t + 1); c.fromBufferAttribute(P, t + 2);
        const n = Math.max(2, Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / (C * 0.5)));
        for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
          q.copy(a).multiplyScalar(1 - (i + j) / n).addScaledVector(b, i / n).addScaledVector(c, j / n);
          const k = cell(q.x, q.z); m.set(k, Math.max(m.get(k) ?? -Infinity, q.y));
        }
      }
      return m;
    });
    const owner = (x, y, z) => { for (let i = 0; i < grids.length; i++) { const h = grids[i].get(cell(x, z)); if (h !== undefined && y < h + 0.16 && y > h - 0.03) return i; } return -1; };
    // (only whole pieces of the model: the triangles near the bays joined into pieces by their shared corners, and a
    // piece goes with a door only if nearly all of it (90 %) lies inside that door's outline; a piece that crosses it (a
    // bay wall, a rib running on into the airframe) stays put, so no edge is sliced into shards)
    const extraOf = geos.map(() => new Set());
    { const P = skinGeo.attributes.position, nT = P.count / 3, own = new Int16Array(nT).fill(-2), par = new Int32Array(nT).map((_, i) => i);
      const find = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
      const vkey = new Map();
      for (let t = 0; t < nT; t++) {
        const x = (P.getX(3 * t) + P.getX(3 * t + 1) + P.getX(3 * t + 2)) / 3, y = (P.getY(3 * t) + P.getY(3 * t + 1) + P.getY(3 * t + 2)) / 3, z = (P.getZ(3 * t) + P.getZ(3 * t + 1) + P.getZ(3 * t + 2)) / 3;
        if (Math.abs(x) > 1.8 || y > 2.7 || z < -3.2 || z > 3.2) continue;
        own[t] = owner(x, y, z);
        for (let k = 0; k < 3; k++) {
          const key = Math.round(P.getX(3 * t + k) * 1000) + ',' + Math.round(P.getY(3 * t + k) * 1000) + ',' + Math.round(P.getZ(3 * t + k) * 1000);
          const o = vkey.get(key); if (o === undefined) vkey.set(key, t); else { const ra = find(o), rb = find(t); if (ra !== rb) par[ra] = rb; }
        }
      }
      const comp = new Map();
      for (let t = 0; t < nT; t++) if (own[t] !== -2) { const r = find(t); let c = comp.get(r); if (!c) comp.set(r, c = { n: 0, by: new Map(), tris: [] }); c.n++; c.tris.push(t); if (own[t] >= 0) c.by.set(own[t], (c.by.get(own[t]) || 0) + 1); }
      for (const c of comp.values()) { let best = -1, bn = 0; for (const [o, n] of c.by) if (n > bn) { bn = n; best = o; } if (best >= 0 && bn >= 0.9 * c.n) for (const t of c.tris) extraOf[best].add(t); }
      // (and the door's own inner skin, a thin layer just behind it, whatever piece it belongs to: every face within 6 cm
      // over the door, inside its outline)
      // (every corner of the face inside the door's outline, not just its middle: a face straddling the door's edge
      // stays put whole, so the edge stays clean instead of ragged)
      for (let t = 0; t < nT; t++) if (own[t] >= 0) {
        const G = grids[own[t]]; let ok = true;
        for (let k = 0; k < 3 && ok; k++) { const h = G.get(cell(P.getX(3 * t + k), P.getZ(3 * t + k))); ok = h !== undefined && P.getY(3 * t + k) < h + 0.06 && P.getY(3 * t + k) > h - 0.03; }
        if (ok) extraOf[own[t]].add(t);
      }
    }
    const all = new Set(), idx = new Map(); extraOf.forEach((st, i) => st.forEach(t => { all.add(t); idx.set(t, i); }));
    if (all.size) {
      const parts = geos.map(() => []);
      const order = [...all].sort((p, q) => p - q);   // (takeIf keeps the skin's order: the j-th taken is order[j])
      const taken = takeIf(null, all);   // (by index: every extra triangle at once)
      // (split what was taken back to its own door by the same test)
      const P = taken.attributes.position;
      for (let t = 0; t < P.count; t += 3) {
        const x = (P.getX(t) + P.getX(t + 1) + P.getX(t + 2)) / 3, y = (P.getY(t) + P.getY(t + 1) + P.getY(t + 2)) / 3, z = (P.getZ(t) + P.getZ(t + 1) + P.getZ(t + 2)) / 3;
        parts[idx.get(order[t / 3])].push(t);
      }
      geos.forEach((g, i) => { if (!parts[i].length) return; const sub = new THREE.BufferGeometry();
        for (const k in taken.attributes) { const at = taken.attributes[k], m = at.itemSize, arr = new at.array.constructor(parts[i].length * 3 * m);
          parts[i].forEach((t, j) => { for (let c2 = 0; c2 < 3 * m; c2++) arr[j * 3 * m + c2] = at.array[t * m + c2]; }); sub.setAttribute(k, new THREE.BufferAttribute(arr, m, at.normalized)); }
        for (const k of Object.keys(sub.attributes)) if (!g.attributes[k]) sub.deleteAttribute(k);
        for (const k of Object.keys(g.attributes)) if (!sub.attributes[k]) g.deleteAttribute(k);
        geos[i] = mergeGeometries([g, sub]) || g; });
    }
    // (each door's hinge first: a line along its own edge on that side, fitted (least squares) to its outermost /
    // innermost vertex in each 0.25 m of its length)
    const H = geos.map((geo, gi) => {
      if (!geo || !geo.attributes.position.count) return null;
      const sx = gi < 2 ? 1 : -1, outer = gi % 2 === 1;
      const P = geo.attributes.position, bins = new Map();
      for (let i = 0; i < P.count; i++) {
        const x = P.getX(i), y = P.getY(i), z = P.getZ(i), k = Math.floor(z / 0.25), e = bins.get(k);
        if (!e || (outer ? x * sx > e[0] * sx : x * sx < e[0] * sx)) bins.set(k, [x, y, z]);
      }
      const E = [...bins.values()], n = E.length, mz = E.reduce((a, q) => a + q[2], 0) / n;
      const fit = (c) => { const m = E.reduce((a, q) => a + q[c], 0) / n; let num = 0, den = 0; for (const q of E) { num += (q[2] - mz) * (q[c] - m); den += (q[2] - mz) ** 2; } return [num / (den || 1), m]; };
      const [ax_, mx] = fit(0), [ay_, my] = fit(1);
      geo.computeBoundingBox();
      return { at: new THREE.Vector3(mx, my, mz), axis: new THREE.Vector3(ax_, ay_, 1).normalize(), sx, outer, z0: geo.boundingBox.min.z, z1: geo.boundingBox.max.z };
    });
    // (the hinge arms and brackets: small pieces of the model (under 0.6 m across) inside the bay, lying along a door's
    // hinge line (within 10 cm of it), swing with that door)
    { const P = skinGeo.attributes.position, nT = P.count / 3, par = new Int32Array(nT).map((_, i) => i), inBay = new Uint8Array(nT);
      const find = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
      const vkey = new Map(), v = new THREE.Vector3(), w = new THREE.Vector3();
      for (let t = 0; t < nT; t++) {
        const x = (P.getX(3 * t) + P.getX(3 * t + 1) + P.getX(3 * t + 2)) / 3, y = (P.getY(3 * t) + P.getY(3 * t + 1) + P.getY(3 * t + 2)) / 3, z = (P.getZ(3 * t) + P.getZ(3 * t + 1) + P.getZ(3 * t + 2)) / 3;
        if (Math.abs(x) > 1.8 || y < 1.3 || y > 2.6 || Math.abs(z) > 3) continue;
        inBay[t] = 1;
        for (let k = 0; k < 3; k++) {
          const key = Math.round(P.getX(3 * t + k) * 1000) + ',' + Math.round(P.getY(3 * t + k) * 1000) + ',' + Math.round(P.getZ(3 * t + k) * 1000);
          const o = vkey.get(key); if (o === undefined) vkey.set(key, t); else { const ra = find(o), rb = find(t); if (ra !== rb) par[ra] = rb; }
        }
      }
      const comp = new Map();
      for (let t = 0; t < nT; t++) if (inBay[t]) { const r = find(t); let c = comp.get(r); if (!c) comp.set(r, c = []); c.push(t); }
      const arms = new Map();
      for (const ts of comp.values()) {
        const box = new THREE.Box3(); for (const t of ts) for (let k = 0; k < 3; k++) box.expandByPoint(v.fromBufferAttribute(P, 3 * t + k));
        const sz = box.getSize(w); if (Math.max(sz.x, sz.y, sz.z) > 0.6) continue;
        const cx = (box.min.x + box.max.x) / 2;
        let best = -1, bd = 0.1;
        H.forEach((h, gi) => { if (!h || Math.sign(cx) !== h.sx || box.max.z < h.z0 - 0.05 || box.min.z > h.z1 + 0.05) return;
          for (const t of ts) for (let k = 0; k < 3; k++) { v.fromBufferAttribute(P, 3 * t + k).sub(h.at); const d = v.clone().cross(h.axis).length(); if (d < bd) { bd = d; best = gi; } } });
        if (best >= 0) for (const t of ts) arms.set(t, best);
      }
      if (arms.size) {
        const order = [...arms.keys()].sort((p, q) => p - q), taken = takeIf(null, new Set(arms.keys())), parts = geos.map(() => []);
        for (let j = 0; j < order.length; j++) parts[arms.get(order[j])].push(j * 3);
        const TA = taken.attributes;
        geos.forEach((g, i) => { if (!g || !parts[i].length) return; const sub = new THREE.BufferGeometry();
          for (const k in TA) { const at = TA[k], m = at.itemSize, arr = new at.array.constructor(parts[i].length * 3 * m);
            parts[i].forEach((t, j) => { for (let c2 = 0; c2 < 3 * m; c2++) arr[j * 3 * m + c2] = at.array[t * m + c2]; }); sub.setAttribute(k, new THREE.BufferAttribute(arr, m, at.normalized)); }
          for (const k of Object.keys(sub.attributes)) if (!g.attributes[k]) sub.deleteAttribute(k);
          for (const k of Object.keys(g.attributes)) if (!sub.attributes[k]) g.deleteAttribute(k);
          geos[i] = mergeGeometries([g, sub]) || g; });
      }
    }
    [1, -1].forEach((sx, b) => {
      const turns = [];
      for (const [k, outer] of [[0, false], [1, true]]) {
        const geo = geos[b * 2 + k], h = H[b * 2 + k]; if (!geo || !h) continue;
        const { at, axis } = h;
        // (which way is down: the way that drops the door's middle, its free edge hanging below its hinge)
        geo.computeBoundingBox(); const mid = geo.boundingBox.getCenter(new THREE.Vector3());
        const sgn = mid.clone().sub(at).applyAxisAngle(axis, Math.PI / 2).y < mid.clone().sub(at).applyAxisAngle(axis, -Math.PI / 2).y ? 1 : -1;
        const t = hung(geo, at, axis);
        // (how far each swings: just short of where it would first touch anything, the gear down included (solved offline
        // by sweeping each door's whole surface past every other part of the airframe): the outer doors meet the main
        // gear's bay at ~56 deg, the inner ones the gun pod at ~93)
        turns.push({ t, sgn, at, axis, outer, max: outer ? 52 : 88 });
      }
      bays.push({ turns, k: 0, want: 0, until: 0, sx });
    });
  }
  // ragged breaks along each damage line (rig.js)
  {
    const R = REGIONS.f35;
    for (const sx of [1, -1]) skinGeo = ragged(skinGeo, 'x', sx * R.inner.x, [['z', -5.2, 1.0, 0.28]]);   // (the outer wing breaks on its fold's own seam, clean)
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
  const gearClip = { model: new THREE.Plane(new THREE.Vector3(0, -1, 0), 2.64), world: new THREE.Plane() };
  {
    const lg = M.LandingOn.geometry, lc = pieces(lg), lsize = (c) => c.box.getSize(new THREE.Vector3());
    M.LandingOff.removeFromParent(); M.LandingOn.removeFromParent();
    // (the modelled shut doors, 1.5 cm in behind ours: shown only once the gear is up and our doors shut, they fill the
    // slivers between our doors and their openings with paint instead of the dark bay; our doors cover the rest, so
    // nothing pops)
    const shutG = M.LandingOff.geometry.clone(); shutG.translate(0, 0.015, 0);
    const shut = new THREE.Mesh(shutG, under); shut.userData.noSplit = true; model.add(shut); gearRig.shut.push(shut);
    const V3 = (a) => new THREE.Vector3(...a);
    const DOORS = [
      // (the nose bay's two long doors and its short aft door: each hinge fitted section by section along the bay (a 2D fit of
      // the open door's cross-section onto the shut one's: the hinge runs along the bay's edge, rising toward the nose), ~79 deg; the small brackets and actuators on each door ride it)
      { is: (c) => c.center.x < -0.2 && c.center.z > 3.5 && (lsize(c).z > 2 || (c.center.y > 1.65 && c.center.x > -0.6 && Math.max(lsize(c).x, lsize(c).y, lsize(c).z) < 0.4)), p: [-0.321, 1.949, 4.76], axis: [0, 0.1551, 0.9879], a: 79.3 },
      { is: (c) => c.center.x > 0.2 && c.center.z > 3.5 && (lsize(c).z > 2 || (c.center.y > 1.65 && c.center.x < 0.6 && Math.max(lsize(c).x, lsize(c).y, lsize(c).z) < 0.4)), p: [0.318, 1.949, 4.76], axis: [0, 0.1551, 0.9879], a: -79.2 },
      { is: (c) => (Math.abs(c.center.x) < 0.1 && c.center.z > 2.4 && c.center.z < 3.5 && lsize(c).x > 0.6) || (Math.abs(c.center.x) < 0.2 && c.center.z > 2.3 && c.center.z < 3.45 && c.center.y > 1.2), p: [0, 1.8605, 2.4698], axis: [0.9997, 0.0228, 0], a: -28.61 },
      { is: (c) => c.center.x < -2.1 && lsize(c).z > 1.4 && c.box.min.y > 1.5, p: [-2.2247, 2.29, -1.6902], axis: [-0.0423, 0.032, 0.9986], a: 64.8 },
      { is: (c) => c.center.x > 2.1 && lsize(c).z > 1.4 && c.box.min.y > 1.5, p: [2.2246, 2.29, -1.6902], axis: [0.0422, 0.0318, 0.9986], a: -64.6 },
      // (each main bay's long forward door: shut in the model with the gear down, as on the real jet; it swings open
      // down and out about its outer edge only while the leg goes up or down: mid)
      { is: (c) => c.center.x > 1.5 && c.center.x < 2.2 && lsize(c).z > 1.4 && c.box.min.y > 1.8, p: [2.15, 2.44, -0.74], axis: [0, 0, 1], a: 0, open: 75, mid: true },
      { is: (c) => c.center.x < -1.5 && c.center.x > -2.2 && lsize(c).z > 1.4 && c.box.min.y > 1.8, p: [-2.15, 2.44, -0.74], axis: [0, 0, 1], a: 0, open: -75, mid: true },
    ];
    const used = new Set();
    for (const D of DOORS) {
      const list = lc.filter(c => !used.has(c) && D.is(c)); list.forEach(c => used.add(c));
      if (!list.length) continue;
      const geo = merge(list.map(c => subset(lg, c.tris).toNonIndexed())); geo.translate(-D.p[0], -D.p[1], -D.p[2]);
      const m = new THREE.Mesh(geo, under); m.userData.noSplit = m.userData.noBulk = true;
      const turn = new THREE.Group(); turn.position.set(...D.p); turn.add(m); model.add(turn);
      gearRig.doors.push({ turn, axis: V3(D.axis).normalize(), a: D.a * DEG, open: (D.open || 0) * DEG, mid: !!D.mid });
    }
    const LEGS = [
      { is: (c) => Math.abs(c.center.x) < 0.7 && c.center.z > 2.3, pivot: [0, 2.05, 3.75], fold: -98, twist: 0 },   // (forward, up into the bay ahead of its trunnion: wholly above the shut doors at 96-100)
      // (the main legs: one hinge each, and a twist along the strut, solved offline so the whole leg, wheel laid over,
      // ends up in the bay above its shut doors, and on the way never inboard of the bay's opening (into the fuselage) nor out through its hanging doors: nearly straight forward and up, the wheel turning a little; axis, fold, the strut's own axis and twist; the right the left's mirror)
      { is: (c) => c.center.x > 1 && c.center.z < 0.3, pivot: [1.87, 2.25, -2.3], axis: [0.8636, 0.4527, -0.2221], fold: -99.23, strut: [0.3, -1.73, 0.23], twist: 110.31, twistAt: 0.526 },
      { is: (c) => c.center.x < -1 && c.center.z < 0.3, pivot: [-1.87, 2.25, -2.3], axis: [0.8636, -0.4527, 0.2221], fold: -99.23, strut: [-0.3, -1.73, 0.23], twist: -110.31, twistAt: 0.526 },
    ];
    for (const G of LEGS) {
      const list = lc.filter(c => !used.has(c) && G.is(c)); list.forEach(c => used.add(c));
      const P = G.pivot, base = new THREE.Group(), fold = new THREE.Group(), twist = new THREE.Group();
      fold.position.set(...P); base.add(fold); fold.add(twist);
      const sz = (c) => { const v = lsize(c); return [v.x, v.y, v.z].sort((a, b) => a - b); };
      // (on a leg: the plates riding it are doors, in the skin's grey, not the gear's white; the carrier version's launch
      // bar, the long thin rod reaching forward off the nose leg, stays on it)
      const plate = (c) => { const [a, b] = sz(c); return a < 0.06 && b > 0.3; };
      // (a wheel: round across its axle (x), narrow along it; the big strut is no wheel)
      const isWheel = (c) => { const v = lsize(c); return c.tris.length >= 400 && Math.abs(v.y - v.z) < 0.1 * Math.max(v.y, v.z) && v.x < 0.6 * v.y; };
      // (the bay's own fittings up at the roof, and the nose doors' actuators: they stay with the airframe, shown while
      // the gear is out, rather than folding with the leg)
      const bayFit = (c) => { const v = lsize(c); return G === LEGS[0] ? c.center.z > 4.6 && c.center.y > 1.7 : c.center.y > 1.9 && v.y < 0.7; };
      const fitted = list.filter(c => bayFit(c));
      if (fitted.length) { const m = new THREE.Mesh(merge(fitted.map(c => subset(lg, c.tris).toNonIndexed())), gearMat); m.userData.noSplit = m.userData.noBulk = true; model.add(m); gearRig.fixed.push(m); }
      const live = list.filter(c => !bayFit(c));
      const legDoors = live.filter(c => !isWheel(c) && plate(c));
      const wheels = live.filter(isWheel), rest = live.filter(c => !isWheel(c) && !plate(c));
      // (a wheel: painted on its own faces, white inside 0.6 of its radius from the axle (x), black tyre beyond; the
      // faces crossing that circle are split, again and again, so the hub's edge comes out round)
      const hubs = [], tyres = [];
      for (const c of wheels) {
        const g = subset(lg, c.tris).toNonIndexed(), A = g.attributes.position;
        let y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (let i = 0; i < A.count; i++) { y0 = Math.min(y0, A.getY(i)); y1 = Math.max(y1, A.getY(i)); z0 = Math.min(z0, A.getZ(i)); z1 = Math.max(z1, A.getZ(i)); }
        const cy = (y0 + y1) / 2, cz = (z0 + z1) / 2, r0 = 0.6 * Math.max(y1 - y0, z1 - z0) / 2;
        // (each corner its position and normal, both carried through the splits: the wheel keeps its smooth shading)
        const Nn = g.attributes.normal, V = (i) => ({ p: new THREE.Vector3().fromBufferAttribute(A, i), n: Nn ? new THREE.Vector3().fromBufferAttribute(Nn, i) : new THREE.Vector3(1, 0, 0) });
        const mid = (a, b) => ({ p: a.p.clone().lerp(b.p, 0.5), n: a.n.clone().lerp(b.n, 0.5).normalize() });
        const rad = (v) => Math.hypot(v.p.y - cy, v.p.z - cz), hubT = [], tyreT = [];
        const split = (a, b, c, d) => {
          const ra = rad(a), rb = rad(b), rc = rad(c);
          if (d >= 5 || (ra <= r0 && rb <= r0 && rc <= r0) || (ra > r0 && rb > r0 && rc > r0)) { ((ra + rb + rc) / 3 < r0 ? hubT : tyreT).push(a, b, c); return; }
          const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
          split(a, ab, ca, d + 1); split(ab, b, bc, d + 1); split(ca, bc, c, d + 1); split(ab, bc, ca, d + 1);
        };
        for (let i = 0; i < A.count; i += 3) split(V(i), V(i + 1), V(i + 2), 0);
        const toGeo = (list) => { const q = new THREE.BufferGeometry(), P = new Float32Array(list.length * 3), N = new Float32Array(list.length * 3);
          list.forEach((v, k) => { v.p.toArray(P, k * 3); v.n.toArray(N, k * 3); });
          q.setAttribute('position', new THREE.BufferAttribute(P, 3)); q.setAttribute('normal', new THREE.BufferAttribute(N, 3)); q.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(list.length * 2), 2)); return q; };
        if (hubT.length) hubs.push(toGeo(hubT)); if (tyreT.length) tyres.push(toGeo(tyreT));
      }
      // (a main leg: cut at a plane just under the wing's upper skin (y 2.64; the skin over the bay is 2.66-2.77), so
      // nothing of it can show above the wing late in the swing, where its top rises past the skin)
      const main = Math.abs(G.pivot[0]) > 1, clipM = (mm) => { if (!main) return mm; const c = mm.clone(); c.clippingPlanes = [gearClip.world]; return c; };
      for (const [gs, mm] of [[rest.map(c => subset(lg, c.tris).toNonIndexed()), gearMat], [legDoors.map(c => subset(lg, c.tris).toNonIndexed()), under], [hubs, gearMat], [tyres, tyreMat]]) {
        if (!gs.length) continue;
        const geo = merge(gs); geo.translate(-P[0], -P[1], -P[2]);
        const m = new THREE.Mesh(geo, clipM(mm)); m.userData.noSplit = m.userData.noBulk = true; twist.add(m);
      }
      model.add(base);
      gearRig.legs.push({ base, fold, twist, fold0: G.fold * DEG, twist0: G.twist * DEG, axis: G.axis ? V3(G.axis).normalize() : null, strut: G.strut ? V3(G.strut).normalize() : null, twistAt: G.twistAt || 0 });
    }
  }

  // ---- the gun pod: the carrier version has no gun of its own; a pod under the belly's centreline between the bays,
  // after photos of the real one: flat on top against the belly, a deep rounded U underneath (near-upright sides into
  // a round bottom), a sloped chisel face at the front with the 25 mm muzzle low in its middle, and a long tail
  // whose belly sweeps up to a point at the top; in the skin's grey (local: top at y 0, the tail's point at z 0)
  const gunPod = new THREE.Group(); gunPod.name = 'gunPod';
  {
    // (after photos of the real one: a narrow keel like a pylon dropping from the belly, a round bubble along its bottom
    // (a keyhole seen from the front), the bubble rounded off at the nose round the gun and tapering to a point at the
    // tail, the keel sweeping up with it; t runs from the tail (0) to the nose (L))
    const L = POD.len, R0 = POD.bubble, N0 = POD.neck / 2, TAIL = POD.tail, NOSE = POD.nose;
    const ease = (x) => { x = THREE.MathUtils.clamp(x, 0, 1); return Math.sin(x * Math.PI / 2); };
    // (the front tapers too, in a straight slope: the bubble's bottom rising and its radius shrinking at a constant rate
    // from the deepest point to a small round tip where the gun comes out)
    const lin = (t) => THREE.MathUtils.clamp((t - (L - NOSE)) / NOSE, 0, 1);
    // (the back a '>' seen from the side: the keel's top slopes down off the belly and the bubble's bottom up, both straight,
    // meeting in a sharp point that juts out aft at about half the pod's depth)
    const tk = (t) => THREE.MathUtils.clamp(t / TAIL, 0, 1), yP = -POD.depth * 0.45;
    const radAt = (t) => t < TAIL ? Math.max(0.012, R0 * tk(t)) : R0 + (POD.tipR - R0) * lin(t);
    // (and the pylon's front its own leading edge: from the belly down to the bubble's top over its last POD.lead m, so
    // the pylon is one piece with a front and a back)
    const topAt = (t) => t < TAIL ? yP * (1 - tk(t)) : t > L - POD.lead ? -(depthAt(t) - 2 * radAt(t)) * ((t - (L - POD.lead)) / POD.lead) ** 1.2 : 0;
    const depthAt = (t) => t < TAIL ? -(yP + (-POD.depth - yP) * tk(t)) : POD.depth + (POD.tipD - POD.depth) * lin(t);   // (the bubble's bottom, below the belly)
    const SEG = 28, NK = 3, NF = 4;
    // (the section: the keel's flat side down from its top, a rounded fillet into the bubble (a curve, no crease), round
    // under the bubble, and up the other side the same way)
    const ring = (t) => {
      const R = radAt(t), cy = -(depthAt(t) - R), n = Math.min(N0, R * 0.8), h = Math.sqrt(R * R - n * n), pts = [];
      const top = cy + h, y0 = Math.max(topAt(t), top), f = Math.min(0.08, Math.max(0, y0 - top) * 0.6);   // (f: the fillet's height up the keel)
      const a0 = Math.atan2(h, -n) + Math.min(0.5, f / Math.max(R, 0.02) * 2.2), a1 = 3 * Math.PI - a0;  // (the arc starts a little round from the junction, both sides alike)
      const P2 = (a) => new THREE.Vector2(R * Math.cos(a), cy + R * Math.sin(a));
      const side = (sx) => {
        const out = [], e = P2(sx < 0 ? a0 : a1), p0 = new THREE.Vector2(sx * n, top + f), c = new THREE.Vector2(sx * n, top);
        for (let k = 0; k < NK; k++) out.push(new THREE.Vector2(sx * n, y0 + (top + f - y0) * k / NK));
        for (let k = 0; k < NF; k++) { const u = k / NF; out.push(new THREE.Vector2((1 - u) ** 2 * p0.x + 2 * u * (1 - u) * c.x + u * u * e.x, (1 - u) ** 2 * p0.y + 2 * u * (1 - u) * c.y + u * u * e.y)); }
        return out; };
      const L2 = side(-1), R2 = side(1).reverse();
      for (const q of L2) pts.push(new THREE.Vector3(q.x, q.y, t));
      for (let k = 0; k <= SEG; k++) { const q = P2(a0 + (a1 - a0) * k / SEG); pts.push(new THREE.Vector3(q.x, q.y, t)); }
      for (const q of R2) pts.push(new THREE.Vector3(q.x, q.y, t));
      return pts; };
    const NP = SEG + 1 + 2 * (NK + NF);
    const sheet = (ts) => { const pos = [], idx = [], rows = ts.map(ring);
      rows.forEach(r => r.forEach(v => pos.push(v.x, v.y, v.z)));
      for (let a = 0; a < rows.length - 1; a++) for (let k = 0; k < NP; k++) {   // (k = NP - 1: the keel's top, closing the ring)
        const p0 = a * NP + k, p1 = a * NP + (k + 1) % NP, q0 = p0 + NP, q1 = p1 + NP;
        idx.push(p0, q0, p1, p1, q0, q1); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
      g.computeVertexNormals(); return g.toNonIndexed(); };
    const span = (a, b, n) => Array.from({ length: n + 1 }, (_, k) => a + (b - a) * k / n);
    const body = sheet([...span(0.002, TAIL, 4), ...span(TAIL, L - NOSE, 6).slice(1), ...span(L - NOSE, L, 6).slice(1)]);
    // (the nose's face: the last ring closed with a fan; the tail's point likewise)
    const cap = (t, flip) => { const r = ring(t), c = r.reduce((a, v) => a.add(v), new THREE.Vector3()).multiplyScalar(1 / r.length), pos = [];
      for (let k = 0; k < r.length - 1; k++) { const A = r[k], B = r[k + 1]; (flip ? [c, B, A] : [c, A, B]).forEach(v => pos.push(v.x, v.y, v.z)); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); return g; };
    const g = mergeGeometries([body, cap(L, false), cap(0.002, true)].map(x => { if (x.attributes.uv) x.deleteAttribute('uv'); return x; }));
    const podMat = under.clone(); podMat.side = THREE.DoubleSide;   // (drawn from both sides: no face of it ever missing)
    const pod = new THREE.Mesh(g, podMat); pod.userData.noSplit = true; gunPod.add(pod);
    // (the gun's front, as on our rotary gun pods: the barrel cluster itself out in the open, four barrels round a hub
    // with a clamp ring near their ends, standing out of the chisel face low in its middle, under a hood over only its
    // top half (a half round shell, like a traffic light's), open below; the shell in the skin's grey, the barrels steel)
    const mz = POD.muzzle, hood = POD.hood, zF = mz[2] + hood.front;
    const hoodMat = under.clone(); hoodMat.side = THREE.DoubleSide;
    const steel = new THREE.MeshStandardMaterial({ color: 0x55585c, metalness: 0.75, roughness: 0.38 });
    const hl = hood.front + hood.back;
    const shell = new THREE.CylinderGeometry(hood.r, hood.r, hl, 24, 1, true, Math.PI / 2, Math.PI).rotateX(Math.PI / 2).translate(mz[0], mz[1], zF - hl / 2);
    const lip = new THREE.TorusGeometry(hood.r, 0.006, 6, 24, Math.PI).translate(mz[0], mz[1], zF);   // (a rolled edge round the hood's mouth)
    const hoodM = new THREE.Mesh(mergeGeometries([shell.toNonIndexed(), lip.toNonIndexed()].map(x => { x.deleteAttribute('uv'); return x; })), hoodMat);
    const gun = new THREE.Group(); gun.position.set(mz[0], mz[1], 0);
    const BL = hood.back + hood.front + 0.02, BR = 0.016, RR = 0.042;
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI / 2 + Math.PI / 4, x = Math.cos(a) * RR, y = Math.sin(a) * RR;
      const b = new THREE.Mesh(new THREE.CylinderGeometry(BR, BR, BL, 12).rotateX(Math.PI / 2), steel); b.position.set(x, y, zF - BL / 2 + 0.01); gun.add(b);
      const bore = new THREE.Mesh(new THREE.CircleGeometry(BR * 0.55, 10), darkMat); bore.position.set(x, y, zF + 0.012); gun.add(bore);
    }
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, BL, 12).rotateX(Math.PI / 2), darkMat); hub.position.z = zF - BL / 2; gun.add(hub);
    for (const dz of [-0.03, -0.2]) { const c = new THREE.Mesh(new THREE.CylinderGeometry(RR + BR + 0.008, RR + BR + 0.008, 0.03, 20).rotateX(Math.PI / 2), steel); c.position.z = zF + dz; gun.add(c); }   // (the muzzle clamp and a mid clamp)
    for (const m of [hoodM, gun]) { m.traverse(o => { if (o.isMesh) o.userData.noSplit = o.userData.noBulk = true; }); m.userData.noSplit = m.userData.noBulk = true; gunPod.add(m); }
    gunPod.position.set(0, POD.y, POD.z0); gunPod.rotation.x = POD.tilt;
    model.add(gunPod);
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
  for (const b of bays) for (const d of b.turns) partObj('body')?.attach(d.t.parent);
  model.updateMatrixWorld(true); partObj('body')?.attach(gunPod);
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
    // (only the petals' free part moves: nothing ahead of where they leave the fuselage (PETAL_Z), opening by
    // how far back toward the exit each point is)
    for (let i = 0; i < p0.length; i += 3) { const t = Math.min(1, Math.max(0, (PETAL_Z - NOZ.z - p0[i + 2]) / (PETAL_Z - NOZ.z - zb))), q = 1 + (k - 1) * t; pP.array[i] = p0[i] * q; pP.array[i + 1] = p0[i + 1] * q; }
    pP.needsUpdate = true;
  };
  const flames = [afterburner(cfg.afterburner, { width: 2.1, length: 1.3, gain: 1.6 })];
  // (the glowing disc and the flame as wide as the nozzle's exit, widening and narrowing with the petals: animate)
  const FLAME_R = 0.95 * NOZ.r / 0.198;
  for (const f of flames) { f.group.position.copy(NOZP); f.group.position.z = zb + NOZ.z + 0.02; f.group.scale.set(FLAME_R, FLAME_R, 1.5); f.group.children[0].position.z = 0.15; model.add(f.group); model.updateMatrixWorld(true); partObj('tail')?.attach(f.group); }
  model.traverse(o => { if (o.isMesh && !o.material.transparent) o.material.side = THREE.DoubleSide; });

  // (the damage split hangs the surfaces' hinges straight onto their parts, leaving each with its hinge's tilt as its
  // resting orientation: they're turned from that, about their own hinge axis)
  const moving = [...Object.values(s), ...rudders, ...extra.map(e => e[1]), ...bays.flatMap(b => b.turns.map(d => d.t))];
  const rest = new Map(moving.map(t => [t, t.quaternion.clone()])), _q = new THREE.Quaternion(), AX = new THREE.Vector3(1, 0, 0);
  const turn = (t, a) => { if (t) t.quaternion.copy(rest.get(t)).multiply(_q.setFromAxisAngle(AX, a)); };
  model.position.copy(CG).negate();
  const object = new THREE.Group().add(model);
  const SFc = cfg.surfaces;
  const stabFullUp = Math.sin(SFc.stabFullAoA * DEG) * cfg.pitchStability / cfg.pitchControl;
  const stabFullDown = Math.sin(SFc.stabFullNegAoA * DEG) * cfg.pitchStability / cfg.pitchControl;
  const flaps = { le: 0, te: 0 };
  // (each outer wing: its part as split, folding about the fold's hinge line (z), the left up one way, the right the other)
  const folds = [1, -1].map(sx => { const o = partObj('wingOuter' + (sx > 0 ? 'L' : 'R')); return o && { o, sx, home: o.parent, q0: o.quaternion.clone(), p0: o.position.clone(), h: new THREE.Vector3(sx * 4.55, 2.67, 0) }; }).filter(Boolean);
  let clockT = 0, lastT = 0;
  let foldSet = 0, foldStores = null; const _fq = new THREE.Quaternion(), _fz = new THREE.Vector3(0, 0, 1);

  // stations: two heat seekers under the wingtip racks; the long-range missiles in the bays, three a bay (side by
  // side, staggered), out of sight until their door opens (bay: which door, 0 left / 1 right)
  const tip = (sx) => body(sx * 6.45, 2.605 - 0.13 - R_IR - 0.004, -3.0);
  const bayAt = (sx, k) => Object.assign(body(sx * (0.58 + 0.29 * k), 2.4, -0.35 + 0.3 * (k - 1)), { bay: sx > 0 ? 0 : 1 });   // (three abreast up under each bay's roof, x 0.58-1.16, staggered fore and aft)
  const rails = [bayAt(1, 0), bayAt(-1, 0), bayAt(1, 1), bayAt(-1, 1), bayAt(1, 2), bayAt(-1, 2), tip(1), tip(-1)];
  // (the ground specials, in the bays too: a guided bomb up under each bay's roof, or four small ground missiles a bay)
  const gbAt = (sx) => Object.assign(body(sx * 0.87, 2.33, -0.35), { bay: sx > 0 ? 0 : 1 });
  // (the ground missiles two abreast and two deep in each bay (2 x 2), low enough that their backs and folded wings
  // stay under the bay's roof)
  const agAt = (sx, k) => Object.assign(body(sx * (k % 2 ? 1.0 : 0.72), 2.33, -0.35 + (k < 2 ? 1.0 : -1.0)), { bay: sx > 0 ? 0 : 1 });
  const agm = [0, 1, 2, 3].flatMap(k => [agAt(1, k), agAt(-1, k)]);
  await addPilots(model, [{ at: [0, 2.83, 4.55], lean: 7 }]);   // (the pilot in the seat: pilot.js)
  const jet = { gearRig, surfaces: s, leFlaps: extra, stores: new THREE.Group(),
    object, model, setPaint: async () => {},
    flareSpots: [{ p: [0.9, 1.9, -4.6], d: [0.3, -1, -0.1] }, { p: [-0.9, 1.9, -4.6], d: [-0.3, -1, -0.1] }],
    cg: CG.clone(), nozzles: [NOZP.clone()], plumeLen: 5.5, hazeBig: 1.35,
    rails, railKinds: ['long', 'long', 'long', 'long', 'long', 'long', 'ir', 'ir'],
    stations: { rails: rails.slice(6), kinds: ['ir', 'ir'], special: { long: rails.slice(0, 6), gbomb: [gbAt(1), gbAt(-1)], agm } },
    helmet: true, bayRig: bays,   // (a helmet sight: its seekers look where the pilot looks (the aim point), not only down the nose)
    // a missile leaving a bay: its door snaps open, stays a moment, shuts
    onLaunch(r) { const b = bays[r.bay]; if (b) { b.want = 1; b.until = clockT + 3; } },   // (open for each launch, staying open 3 s after the last)
    bayOpen(i) { return bays[i]?.k > 0.02; },
    muzzles: [0, 1].map(() => body(POD.muzzle[0], POD.y + POD.muzzle[1], POD.z0 + POD.muzzle[2] + POD.hood.front)),   // (one cannon: both 'sides' fire from the pod's muzzle)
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
      collar: { y: 2.45, z0: 1.8 }, contrail: [0, NOZ.y, -6.6] },   // (the collar on the fuselage's own axis there, just aft of the canopy)
    animate(acReal, time = performance.now() / 1000) {
      const dtT = time - lastT; lastT = time;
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
      for (const [, t] of extra) turn(t, flaps.le * DEG);   // (leading edge down)
      for (const [sd, sgn] of [['L', -1], ['R', 1]]) {
        const a = THREE.MathUtils.clamp(-flaps.te + sgn * i.roll * SF.aileron, -SF.aileron - 2, SF.teFlap + 2) * DEG;
        turn(s['flap' + sd], a); turn(s['aileron' + sd], THREE.MathUtils.clamp(sgn * i.roll * SF.aileron - flaps.te * 0.5, -SF.aileron - 2, SF.aileron + 2) * DEG);
      }
      // gear: the doors open first, then the legs come down (the reverse going up)
      const gk = V.active ? (V.gear ?? 1) : (acReal.gear || 0);
      const doorK = THREE.MathUtils.smoothstep(gk, 0, 0.15), legK = THREE.MathUtils.smoothstep(gk, 0.15, 0.85), up = 1 - legK;
      model.updateMatrixWorld(true); gearClip.world.copy(gearClip.model).applyMatrix4(model.matrixWorld);
      for (const l of gearRig.legs) {
        if (l.axis) { l.fold.quaternion.setFromAxisAngle(l.axis, up * l.fold0); l.twist.quaternion.setFromAxisAngle(l.strut, THREE.MathUtils.smoothstep(up, l.twistAt || 0, 1) * l.twist0); }
        else { l.fold.rotation.x = up * l.fold0; l.twist.rotation.y = up * l.twist0; }
        l.base.visible = gk > 0.002;
      }
      // (the doors are never swapped for the modelled shut ones: they shut flush on their own hinges, so nothing pops)
      const midK = THREE.MathUtils.smoothstep(gk, 0, 0.15) * (1 - THREE.MathUtils.smoothstep(gk, 0.88, 1));
      for (const d of gearRig.doors) d.turn.quaternion.setFromAxisAngle(d.axis, d.mid ? d.open * midK : d.a * (1 - doorK));
      for (const m of gearRig.shut) m.visible = gk < 0.005;
      for (const m of gearRig.fixed) m.visible = gk > 0.002;
      // the bay doors: snapping open for a launch (about a quarter second), shutting once it's gone
      // (on the game's own clock, so the cinematic camera's frozen moment keeps them as they were; posed by hand only
      // once its bays slider is set)
      const now = time; clockT = time;
      for (const b of bays) {
        if (b.want && now > b.until) b.want = 0;
        const want = V.active ? V.bays ?? b.k : Math.max(b.want, jet.bayLock || acReal.baysOpen ? 1 : 0);
        if (acReal.baysOpen && !V.active) b.k = 1;   // (parked in the shelter: open at once, whatever the clock does there)
        else if (dtT > 0 || V.active) b.k += THREE.MathUtils.clamp(want - b.k, -0.05, 0.08);
        for (const d of b.turns) turn(d.t, d.sgn * b.k * d.max * DEG);   // (inner doors toward the keel, outer ones away from it)
      }
      // the outer wings folded (parked in the shelter: ac.wingFold), up about the fold's own seam; only while still on
      const fk = V.active ? (V.fold || 0) : (acReal.wingFold || 0);
      if (fk !== foldSet || jet.storeGroup !== foldStores) {
        foldSet = fk; foldStores = jet.storeGroup;
        for (const f of folds) {
          const a = f.sx * fk * 105 * DEG; _fq.setFromAxisAngle(_fz, a);
          if (f.o.parent === f.home) { f.o.quaternion.copy(f.q0).premultiply(_fq); f.o.position.copy(f.p0).sub(f.h).applyAxisAngle(_fz, a).add(f.h); }
          // (the lobby's stores out on that wing, the wingtip heat seekers, fold with it)
          for (const m of foldStores?.children || []) {
            const u = m.userData; if (!u.home) { u.home = m.position.clone(); u.homeQ = m.quaternion.clone(); }
            if (u.home.x * f.sx < 4.55) continue;
            m.quaternion.copy(u.homeQ).premultiply(_fq); m.position.copy(u.home).sub(f.h).applyAxisAngle(_fz, a).add(f.h);
          }
        }
      }
      canopy.rotation.x = (V.active ? V.canopy || 0 : acReal.canopy || 0) * 40 * DEG;
      const ab = THREE.MathUtils.clamp(((ac.engine ?? 0) - 1) / 0.1, 0, 1), mil = THREE.MathUtils.clamp(ac.engine ?? 0, 0, 1);
      for (const f of flames) f.update(mil, ab, time);
      // (the petals: flared wide open at idle (28 % out at the exit), closed down 18 % at full dry power, wide open again
      // in full burner)
      const want = ab > 0 ? 0.82 + 0.46 * ab : 1.28 - 0.46 * THREE.MathUtils.smoothstep(mil, 0.15, 1);
      petalK += (want - petalK) * Math.min(1, 0.06);
      dilate(petalK);
      for (const f of flames) f.group.scale.set(FLAME_R * petalK, FLAME_R * petalK, 1.5);
    },
  };
  return jet;
}
