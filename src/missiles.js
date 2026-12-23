import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Our own air-to-air missiles (drawn here, no third-party model), each after a real type's photos and figures; nose
// toward +Z, centred on its middle, fins in an X (45 deg off the vertical, clear of the rail above it). One mesh per
// material, so a missile is a handful of draw calls.
//  - 'aim9': the western heat seeker (AIM-9 style: 2.87 m, 127 mm): a glass seeker dome, four dark double-delta canards
//    just behind it, four big clipped rear fins with a rolleron wheel in each tip's trailing corner;
//  - 'aim120': the western long-range missile (AIM-120 style: 3.65 m, 178 mm): a long ogive radome, four small clipped
//    wings at mid-body, four clipped tail fins;
//  - 'r60': the eastern heat seeker (R-60 style: 2.09 m, 120 mm): short, a red seeker cap, tiny vanes on the nose
//    ahead of four small canards, four big delta rear fins with dark tips (their ailerons);
//  - 'r77': the eastern long-range missile (R-77 style: 3.6 m, 200 mm): white, a blunt ogive radome, four long low
//    strakes along the middle, four lattice (grid) fins at the tail on short stubs;
//  - 'r37': the eastern heavy long-range missile (R-37 style: 4.2 m, 380 mm): white with a pale grey ogive radome, four
//    long low strakes along its rear half, four clipped tail fins; the upper two tail fins fold down 90 deg at a hinge
//    near their roots (a gull wing, clear of the jet's belly) and swing out after launch (userData.fold: unfoldFins).
//  - 'aim260': the western heavy long-range missile (AIM-260 style: 3.8 m, 190 mm): a long pointed radome, no wings at
//    all, only four small clipped tail fins; two little windows a side behind the radome, three hanger lugs on its back.
// The two families: each jet's missiles come from its own side (jet.mslSet 'east': the Su-25 and Su-30).
export const MISSILE = {
  aim9: { length: 2.87, radius: 0.0635 },
  aim120: { length: 3.65, radius: 0.089 },
  aim260: { length: 3.8, radius: 0.095 },
  r60: { length: 2.09, radius: 0.06 },
  r77: { length: 3.6, radius: 0.1 },
  r37: { length: 4.2, radius: 0.19 },
  agm: { length: 1.8, radius: 0.09 },   // (our small air-to-ground missile, the F-35's: eight in its bays)
};
export const MSL_SET = { west: { ir: 'aim9', long: 'aim120', heavy: 'aim260' }, east: { ir: 'r60', long: 'r77', heavy: 'r37' } };

let mats = null;
const std = (color, metalness, roughness, extra = {}) => new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra });
const getMats = () => mats ||= {
  // (after the reference pictures: the AIM-120 mid grey with a paler radome and dark grey wings and fins, the AIM-9 light
  // grey with its whole guidance section black, the R-60 and R-77 white)
  grey120: std(0xa3a7aa, 0.25, 0.5), radome120: std(0xd9d8d0, 0.05, 0.6), fin120: std(0x5b5f63, 0.3, 0.55),
  grey9: std(0xc3c5c7, 0.3, 0.5), black: std(0x18191a, 0.25, 0.55),
  white: std(0xe4e5e2, 0.08, 0.55), patch: std(0x8e9296, 0.2, 0.6),
  dark: std(0x222426, 0.3, 0.6, { side: THREE.DoubleSide }),
  grid: std(0x868b90, 0.6, 0.38, { side: THREE.DoubleSide }), strake: std(0xc9cbcb, 0.1, 0.55), line: std(0x6e7276, 0.2, 0.6), roller: std(0x3a3d40, 0.4, 0.5),
  glass: std(0x1c2328, 0.6, 0.08),
  red: std(0xa3281f, 0.1, 0.45), redband: std(0x9a3324, 0.1, 0.5),
  yellow: std(0xd0a21c, 0.1, 0.5), brown: std(0x7a5440, 0.1, 0.6),
  wheel: std(0x3b3e41, 0.6, 0.4), hub: std(0x9a9ea2, 0.7, 0.35),
};

const X4 = [1, 3, 5, 7].map(k => k * Math.PI / 4);   // (the four fins' angles round the body: an X)
// a lathed body: the profile [[r, z]...] tail to nose, turned round the Z axis
const lathe = (pts, seg = 12) => new THREE.LatheGeometry(pts.map(([r, z]) => new THREE.Vector2(Math.max(r, 1e-4), z)), seg).rotateX(Math.PI / 2);
// (an ogive from radius r0 at z0 to r1 at z1, n points)
const ogive = (r0, z0, r1, z1, n = 12, p = 2) => Array.from({ length: n + 1 }, (_, k) => { const t = k / n; return [r1 + (r0 - r1) * (1 - Math.pow(t, p)), z0 + (z1 - z0) * t]; });
// (a round cap from radius r at z0 to a point at z1)
const cap = (r, z0, z1, n = 8) => Array.from({ length: n + 1 }, (_, k) => { const a = k / n * Math.PI / 2; return [r * Math.cos(a), z0 + (z1 - z0) * Math.sin(a)]; });
// a band round the body (markings)
const band = (r, z0, z1) => lathe([[r + 0.0008, z0], [r + 0.0008, z1]], 12);
// a stretch of a joint line, part way round the body (from angle a0, through da)
const arc = (r, z0, z1, a0, da) => new THREE.LatheGeometry([new THREE.Vector2(r + 0.0008, z0), new THREE.Vector2(r + 0.0008, z1)], 3, a0, da).rotateX(Math.PI / 2);
// the motor's nozzle at the tail (z0): a bright lip from the body's end (rOut) in to the nozzle's mouth (rn), then a dark
// hole narrowing inward to its throat, depth d deep
const nozzle = (M, put, rOut, rn, z0, d) => {
  put(M.hub, lathe([[rn, z0], [rOut, z0]], 12));
  put(M.dark, lathe([[rn * 0.62, z0 + d], [rn * 0.9, z0 + d * 0.45], [rn, z0 + 0.003]], 12), lathe([[0.001, z0 + d], [rn * 0.62, z0 + d]], 8));
};
const BELLY = [235, 305].map(d => d * Math.PI / 180);   // (a pair of strakes along the underside, either side of the bottom)
// a flat fin from its planform [[r (from the axis), z]...], thickness t, copied round the body at each angle
const fin = (pts, t, angles = X4) => {
  const sh = new THREE.Shape(pts.map(([r, z]) => new THREE.Vector2(r, z)));
  const g0 = new THREE.ExtrudeGeometry(sh, { depth: t, bevelEnabled: false }).translate(0, 0, -t / 2).rotateX(Math.PI / 2);
  return angles.map(a => g0.clone().rotateZ(a));
};
// a lattice (grid) fin: a frame (radial height h from r0, width w across, depth d along the body, at z) filled with
// diagonal webs s apart, on a short stub down to the body; copied round the body
const gridFin = (r0, h, w, d, z, s, frameT, webT, rBody, angles = X4) => {
  const parts = [];
  const bar = (len, t, cx, cy, rot) => parts.push(new THREE.BoxGeometry(len, t, d).rotateZ(rot).translate(cx, cy, z));
  // (local: x radial out from the axis, y across)
  bar(h, frameT, r0 + h / 2, -w / 2, 0); bar(h, frameT, r0 + h / 2, w / 2, 0);
  bar(w + frameT, frameT, r0, 0, Math.PI / 2); bar(w + frameT, frameT, r0 + h, 0, Math.PI / 2);
  // (the webs: lines at +-45 deg, clipped to the frame)
  for (const sgn of [1, -1]) for (let c = -h - w; c <= h + w; c += s) {
    // points (u, v) = (x - r0, y) with v = sgn * u + c, inside u in [0, h], v in [-w/2, w/2]
    let u0 = 0, u1 = h;
    const uAt = (v) => (v - c) / sgn;
    const ua = uAt(-w / 2), ub = uAt(w / 2);
    u0 = Math.max(u0, Math.min(ua, ub)); u1 = Math.min(u1, Math.max(ua, ub));
    if (u1 - u0 < 0.004) continue;
    const len = (u1 - u0) * Math.SQRT2, um = (u0 + u1) / 2, vm = sgn * um + c;
    parts.push(new THREE.PlaneGeometry(len, d).rotateX(Math.PI / 2).rotateZ(sgn * Math.PI / 4).translate(r0 + um, vm, z));   // (a web: a thin sheet, both faces drawn)
  }
  // (the stub from the body to the frame's root, and a hinge block)
  parts.push(new THREE.BoxGeometry(r0 - rBody + 0.01, 0.012, d * 1.6).translate((r0 + rBody) / 2, 0, z));
  const one = mergeGeometries(parts.map(p => p.toNonIndexed()));
  return angles.map(a => one.clone().rotateZ(a));
};

export function makeMissile(type = 'aim9') {
  if (type === 'agm') return makeAgm();
  const M = getMats(), D = MISSILE[type], L = D.length, R = D.radius, h = L / 2, by = new Map();
  const put = (mat, ...gs) => { if (!by.has(mat)) by.set(mat, []); by.get(mat).push(...gs.flat()); };
  let folds = null;
  if (type === 'aim9') {
    // body: the nozzle's short boat-tail, the light grey tube, then the black guidance section (its front fifth) up to the
    // glass dome; bands: two yellow round the dark joint block behind the guidance section, a yellow one, a brown one
    const gs = h - 0.6;
    put(M.grey9, lathe([[0.05, -h], [R - 0.004, -h + 0.03], [R, -h + 0.06], [R, gs]]));
    put(M.black, lathe([[R, gs], [R, h - 0.17], [R - 0.006, h - 0.07], [0.054, h - 0.06]]));
    put(M.glass, lathe(cap(0.054, h - 0.06, h, 3)));
    nozzle(M, put, 0.05, 0.04, -h, 0.09);   // (the nozzle)
    put(M.yellow, band(R, gs - 0.035, gs - 0.008), band(R, gs - 0.16, gs - 0.133), band(R, gs - 0.42, gs - 0.385));
    put(M.dark, band(R + 0.001, gs - 0.133, gs - 0.035));
    put(M.brown, band(R, gs - 0.83, gs - 0.80));
    // (the hanger collars)
    put(M.grey9, band(R + 0.003, gs - 0.48, gs - 0.46), band(R + 0.003, gs - 1.3, gs - 1.28));
    // canards: big double-deltas, black like the section they ride
    put(M.black, fin([[R - 0.002, h - 0.13], [R + 0.05, h - 0.2], [R + 0.155, h - 0.33], [R + 0.155, h - 0.37], [R - 0.002, h - 0.41]], 0.006));
    // rear fins: swept leading edge to a long tip chord, the trailing edge straight across the tail; a rolleron in
    // each tip's trailing corner: an angular dark casing a little thicker than the fin, its front edge slanted back
    // toward the tip
    const f0 = -h + 0.64, f1 = -h + 0.03, sp = R + 0.235, cw = 0.075, cl = 0.13, cs = 0.035;
    put(M.grey9, fin([[R - 0.002, f0], [sp, f1 + 0.4], [sp, f1 + cl], [sp - cw, f1 + cl + cs], [sp - cw, f1], [R - 0.002, f1]], 0.007));
    put(M.roller, fin([[sp - cw, f1 + cl + cs], [sp, f1 + cl], [sp, f1 - 0.004], [sp - cw, f1 - 0.004]], 0.02));
  } else if (type === 'aim120') {
    // body mid grey; the long radome paler; a yellow band ahead of the wings, two red-brown ones behind them; the
    // small mid wings and the tail fins dark grey
    const rz = h - 0.43;
    put(M.grey120, lathe([[0.06, -h], [R - 0.004, -h + 0.04], [R, -h + 0.08], [R, rz]]));
    put(M.radome120, lathe([[R, rz], ...ogive(R, rz, 0.012, h - 0.01, 6, 1.9).slice(1), [0.001, h]]));
    nozzle(M, put, 0.06, 0.05, -h, 0.11);
    put(M.yellow, band(R, 0.19, 0.225)); put(M.redband, band(R, -0.35, -0.315), band(R, -1.16, -1.125));
    put(M.fin120, fin([[R - 0.002, 0.17], [R + 0.09, -0.04], [R + 0.09, -0.1], [R - 0.002, -0.13]], 0.008));
    put(M.fin120, fin([[R - 0.002, -h + 0.34], [R + 0.12, -h + 0.14], [R + 0.12, -h + 0.03], [R - 0.002, -h + 0.02]], 0.008));
  } else if (type === 'aim260') {
    // body a light blue-grey, the long pointed radome white; behind it two dark-rimmed windows a side, a yellow band, a
    // broad dark grey one, a red-brown one, another ahead of the tail; three lugs along its back
    const rz = h - 0.62, at = (d) => h - d;
    M.blue260 ||= std(0x98a3ae, 0.3, 0.48); M.white260 ||= std(0xe9e8e3, 0.05, 0.5);
    put(M.blue260, lathe([[0.07, -h], [R - 0.004, -h + 0.03], [R, -h + 0.07], [R, rz]], 16));
    put(M.white260, lathe([[R, rz], ...ogive(R, rz, 0.01, h - 0.01, 8, 1.7).slice(1), [0.001, h]], 16));
    nozzle(M, put, 0.07, 0.058, -h, 0.12);
    const b = (z0, z1) => lathe([[R + 0.0012, z0], [R + 0.0012, z1]], 16);
    put(M.patch, b(rz - 0.012, rz)); put(M.yellow, b(at(1.37), at(1.31))); put(M.fin120, b(at(1.6), at(1.49))); put(M.redband, b(at(1.89), at(1.825)), b(at(3.33), at(3.265)));
    put(M.line, b(at(1.47), at(1.464)), b(at(1.7), at(1.694)), b(at(1.78), at(1.774)));
    // (the windows: a dark rounded outline round a pale pane, laid on the body's side)
    for (const a of [0.2, Math.PI - 0.2]) for (const [d, w] of [[0.76, 0.052], [0.9, 0.036]]) for (const [m, k, up] of [[M.dark, 1, 0.0012], [M.radome120, 0.62, 0.0024]]) {
      const g = new THREE.CircleGeometry(1, 14).scale(w * k + (k < 1 ? 0.004 : 0), 0.024 * k, 1).rotateY(Math.PI / 2), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) { const t = a + p.getY(i) / R, z = p.getZ(i); p.setXYZ(i, (R + up) * Math.cos(t), (R + up) * Math.sin(t), z + at(d)); }   // (wrapped round the body)
      const i = g.index; if (a < 1.6) for (let q = 0; q < i.count; q += 3) { const v = i.getX(q); i.setX(q, i.getX(q + 1)); i.setX(q + 1, v); }
      g.computeVertexNormals(); put(m, g);
    }
    for (const d of [1.86, 2.5, 3.3]) put(M.dark, new THREE.BoxGeometry(0.03, 0.03, 0.055).translate(0, R + 0.012, at(d)));
    put(M.blue260, fin([[R - 0.002, -h + 0.36], [R + 0.13, -h + 0.19], [R + 0.13, -h + 0.05], [R + 0.105, -h + 0.015], [R - 0.002, -h + 0.04]], 0.01));
    put(M.fin120, fin([[R + 0.012, -h + 0.352], [R + 0.13, -h + 0.202], [R + 0.13, -h + 0.18], [R + 0.012, -h + 0.33]], 0.012));   // (their dark leading edges)
  } else if (type === 'r60') {
    // white; a red seeker cap with a white ring; two sets of small grey vanes behind the nose; grey hatches; long
    // delta rear fins with black tips (their ailerons)
    put(M.white, lathe([[0.05, -h], [R, -h + 0.05], [R, h - 0.2], ...ogive(R, h - 0.2, 0.048, h - 0.085, 4, 1.4).slice(1)]));
    put(M.red, lathe([[0.048, h - 0.085], [0.047, h - 0.06]]), lathe(cap(0.044, h - 0.04, h, 3)));
    put(M.white, lathe([[0.047, h - 0.06], [0.045, h - 0.04], [0.044, h - 0.04]]));
    nozzle(M, put, 0.05, 0.04, -h, 0.09);   // (the nozzle)
    put(M.patch, band(R, 0.12, 0.17), band(R, -0.55, -0.5), band(R, -0.78, -0.73));
    put(M.patch, fin([[0.05, h - 0.075], [0.085, h - 0.115], [0.085, h - 0.13], [0.053, h - 0.145]], 0.004));
    put(M.patch, fin([[R - 0.002, h - 0.29], [R + 0.07, h - 0.36], [R + 0.07, h - 0.39], [R - 0.002, h - 0.4]], 0.006));
    // the long delta rear fins: the leading edge from mid-body out to a short tip; the aileron at each tip's trailing
    // corner a black box
    const f0 = -0.33, f1 = -h + 0.02, sp = R + 0.13, tipZ = f1 + 0.17, bw = 0.045, bl = 0.1;
    put(M.white, fin([[R - 0.002, f0], [sp, tipZ], [sp, f1 + bl], [sp - bw, f1 + bl], [sp - bw, f1], [R - 0.002, f1]], 0.007));
    put(M.black, fin([[sp - bw, f1 + bl], [sp, f1 + bl], [sp, f1], [sp - bw, f1]], 0.009));
    // the long thin strake pair under the body, from the rear fins' roots forward
    put(M.white, fin([[R - 0.002, -0.26], [R + 0.016, -0.24], [R + 0.016, 0.42], [R - 0.002, 0.46]], 0.008, BELLY));
  } else if (type === 'r77') {
    // white, an ogive radome; the long low strake aft of the middle, its ends rounded; the dark lattice fins at the tail
    put(M.white, lathe([[0.07, -h], [R - 0.012, -h + 0.12], [R, -h + 0.25], [R, h - 0.62], ...ogive(R, h - 0.62, 0.016, h - 0.01, 6, 1.8).slice(1), [0.001, h]]));
    nozzle(M, put, 0.07, 0.058, -h, 0.13);
    // the wings behind the middle: long, low-aspect trapezoids, the leading edge raked, a shade greyer than the body
    const s0 = -0.26, s1 = -0.86, sh = 0.1;
    put(M.strake, fin([[R - 0.002, s0], [R + sh, s0 - 0.1], [R + sh, s1 + 0.05], [R - 0.002, s1]], 0.012));
    // the long thin strake pair under the body, running forward from the wings
    put(M.strake, fin([[R - 0.002, -0.3], [R + 0.02, -0.27], [R + 0.02, 0.42], [R - 0.002, 0.47]], 0.008, BELLY));
    // the joint lines ahead: thin grey strokes part way round, not black rings
    for (const z of [0.885, 0.925]) put(M.line, [0.3, 2.2, 4.0].map(a => arc(R + 0.0005, z, z + 0.004, a, 1.1)));
    // the lattice fins at the tail: a frame with thin, open webs
    put(M.grid, gridFin(R + 0.035, 0.2, 0.16, 0.04, -h + 0.13, 0.046, 0.008, 0.0018, R - 0.01));
  } else if (type === 'r37') {
    // white body; a long pale grey ogive radome; a grey band behind it and two at the tail; the long low strakes along
    // the rear half (grey); the tail fins clipped trapezoids, the lower two fixed, the upper two folding
    const rz = h - 0.95;
    put(M.white, lathe([[0.12, -h], [R - 0.02, -h + 0.1], [R, -h + 0.22], [R, rz]], 16));
    put(M.radome120, lathe([[R, rz], ...ogive(R, rz, 0.02, h - 0.012, 8, 1.8).slice(1), [0.001, h]], 16));
    nozzle(M, put, 0.12, 0.1, -h, 0.18);
    const band16 = (z0, z1) => lathe([[R + 0.002, z0], [R + 0.002, z1]], 16);   // (as many sides as the body, so it shows all round)
    put(M.patch, band16(rz - 0.06, rz - 0.02), band16(-h + 0.55, -h + 0.59), band16(-0.35, -0.31));
    for (const z of [0.55, 0.6]) put(M.line, [0.3, 2.2, 4.0].map(a => arc(R + 0.0005, z, z + 0.005, a, 1.1)));
    put(M.strake, fin([[R - 0.003, 0.25], [R + 0.075, 0.05], [R + 0.075, -h + 0.75], [R - 0.003, -h + 0.68]], 0.014));
    // tail fins: from the body out to the hinge (a short root stub), then the panel beyond it
    const f0 = -h + 0.62, f1 = -h + 0.08, hr = R + 0.06, sp = R + 0.27;
    const panel = [[0, f0 - 0.06], [sp - hr, f1 + 0.22], [sp - hr, f1 + 0.02], [0, f1]];
    put(M.white, fin([[R - 0.003, f0], [hr, f0 - 0.06], [hr, f1], [R - 0.003, f1]], 0.016));   // (all four stubs)
    put(M.white, fin(panel.map(([r, z]) => [hr + r, z]), 0.012, X4.slice(2)));   // (the lower two panels, fixed)
    folds = X4.slice(0, 2).map(a => {   // (the upper two: on a hinge along the body at the stub's end)
      const pv = new THREE.Group(); pv.position.set(Math.cos(a) * hr, Math.sin(a) * hr, 0);
      const open = a, shut = a + (Math.cos(a) > 0 ? -1 : 1) * Math.PI / 2;
      pv.rotation.z = shut; pv.userData.fold = { open, shut };
      pv.add(new THREE.Mesh(fin(panel, 0.012, [0])[0], M.white));
      return pv;
    });
  }
  const g = new THREE.Group();
  for (const [mat, gs] of by) g.add(new THREE.Mesh(mergeGeometries(gs.map(x => (x.index ? x.toNonIndexed() : x))), mat));
  if (folds) for (const pv of folds) g.add(pv);
  g.name = 'missile:' + type;
  return g;
}
// a missile's folded fins (the r37's upper tail fins) toward open (k 1) or shut (0)
export function unfoldFins(obj, k) {
  obj.traverse(o => { const f = o.userData.fold; if (f) o.rotation.z = f.shut + (f.open - f.shut) * k; });
}

// our small air-to-ground missile (the F-35's, four a bay; built here, no third-party model): a short grey body with a
// rounded nose and a dark glass seeker window in its tip, a small air scoop under its belly, two slim wings folded flat
// along its back while carried, four small tail fins in an X and a recessed nozzle. Nose +Z, centred on its middle
function makeAgm() {
  const M = getMats(), L = MISSILE.agm.length, R = MISSILE.agm.radius, h = L / 2;
  const grey = M.agmGrey ||= std(0x8f948f, 0.3, 0.55), by = new Map();
  const put = (mat, ...gs) => { if (!by.has(mat)) by.set(mat, []); by.get(mat).push(...gs.flat()); };
  // (a lathe faces outward with its profile running up: a profile given nose-to-tail is turned round first)
  const lz = (pts, seg = 20) => new THREE.LatheGeometry((pts[0][1] > pts.at(-1)[1] ? [...pts].reverse() : pts).map(([r, z]) => new THREE.Vector2(Math.max(r, 1e-4), z)), seg).rotateX(Math.PI / 2);
  // the body tail to nose (lathe profiles run from the back: z from -h to +h; the lathe's y becomes -z after the turn)
  const prof = [[0.055, h], [R - 0.004, h - 0.02], [R, h - 0.05], [R, -h + 0.42]];
  for (let k = 1; k <= 8; k++) { const t = k / 8; prof.push([R * Math.sqrt(1 - t * t * 0.92), -h + 0.42 - 0.34 * t]); }
  put(grey, lz(prof));
  put(M.glass, lz([[R * 0.3, -h + 0.08], [R * 0.16, -h + 0.04], [0.001, -h + 0.035]]));
  put(M.dark, lz([[0.055, h + 0.002], [0.04, h - 0.04], [0.001, h - 0.05]]));
  // the scoop under the belly: a short box faired into it
  put(grey, new THREE.BoxGeometry(0.07, 0.045, 0.34).translate(0, -R - 0.012, -0.05));
  put(M.dark, new THREE.BoxGeometry(0.055, 0.03, 0.01).translate(0, -R - 0.012, -0.225));   // (its mouth, facing the nose once turned)
  // the wings folded flat along the back (two thin plates, one a side of the spine)
  for (const sx of [1, -1]) put(grey, new THREE.BoxGeometry(0.11, 0.008, 0.62).translate(sx * 0.055, R + 0.005, 0.02));
  // four small tail fins in an X
  const fin = new THREE.Shape([[R, h - 0.04], [R + 0.075, h - 0.08], [R + 0.075, h - 0.17], [R, h - 0.22]].map(([r, z]) => new THREE.Vector2(r, z)));
  const f0 = new THREE.ExtrudeGeometry(fin, { depth: 0.006, bevelEnabled: false }).translate(0, 0, -0.003).rotateX(Math.PI / 2);
  for (const a of X4) put(grey, f0.clone().rotateZ(a));
  const g = new THREE.Group();
  for (const [mat, gs] of by) g.add(new THREE.Mesh(mergeGeometries(gs.map(x => { x = x.index ? x.toNonIndexed() : x; for (const n of Object.keys(x.attributes)) if (n !== 'position' && n !== 'normal') x.deleteAttribute(n); return x; })), mat));
  g.rotation.y = 0; g.name = 'missile:agm';
  // (the lathe runs its profile along -z: turn the whole thing so the nose (the glass) points +Z)
  g.children.forEach(m => m.geometry.rotateY(Math.PI));
  return g;
}
