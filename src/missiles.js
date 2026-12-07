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
//    strakes along the middle, four lattice (grid) fins at the tail on short stubs.
// The two families: each jet's missiles come from its own side (jet.mslSet 'east': the Su-25 and Su-30).
export const MISSILE = {
  aim9: { length: 2.87, radius: 0.0635 },
  aim120: { length: 3.65, radius: 0.089 },
  r60: { length: 2.09, radius: 0.06 },
  r77: { length: 3.6, radius: 0.1 },
};
export const MSL_SET = { west: { ir: 'aim9', long: 'aim120' }, east: { ir: 'r60', long: 'r77' } };

let mats = null;
const getMats = () => mats ||= {
  grey: new THREE.MeshStandardMaterial({ color: 0xb4b8bb, metalness: 0.35, roughness: 0.5 }),
  white: new THREE.MeshStandardMaterial({ color: 0xdcdedd, metalness: 0.1, roughness: 0.55 }),
  offwhite: new THREE.MeshStandardMaterial({ color: 0xcfd0cb, metalness: 0.05, roughness: 0.6 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x222426, metalness: 0.3, roughness: 0.6, side: THREE.DoubleSide }),
  glass: new THREE.MeshStandardMaterial({ color: 0x1c2328, metalness: 0.6, roughness: 0.08 }),
  red: new THREE.MeshStandardMaterial({ color: 0xa3281f, metalness: 0.1, roughness: 0.45 }),
  yellow: new THREE.MeshStandardMaterial({ color: 0xc9a227, metalness: 0.1, roughness: 0.55 }),
  brown: new THREE.MeshStandardMaterial({ color: 0x5a4130, metalness: 0.1, roughness: 0.6 }),
  metal: new THREE.MeshStandardMaterial({ color: 0x9a9ea2, metalness: 0.7, roughness: 0.38 }),
};

const X4 = [1, 3, 5, 7].map(k => k * Math.PI / 4);   // (the four fins' angles round the body: an X)
// a lathed body: the profile [[r, z]...] tail to nose, turned round the Z axis
const lathe = (pts, seg = 28) => new THREE.LatheGeometry(pts.map(([r, z]) => new THREE.Vector2(Math.max(r, 1e-4), z)), seg).rotateX(Math.PI / 2);
// (an ogive from radius r0 at z0 to r1 at z1, n points)
const ogive = (r0, z0, r1, z1, n = 12, p = 2) => Array.from({ length: n + 1 }, (_, k) => { const t = k / n; return [r1 + (r0 - r1) * (1 - Math.pow(t, p)), z0 + (z1 - z0) * t]; });
// (a round cap from radius r at z0 to a point at z1)
const cap = (r, z0, z1, n = 8) => Array.from({ length: n + 1 }, (_, k) => { const a = k / n * Math.PI / 2; return [r * Math.cos(a), z0 + (z1 - z0) * Math.sin(a)]; });
// a band round the body (markings)
const band = (r, z0, z1) => lathe([[r + 0.0008, z0], [r + 0.0008, z1]]);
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
    bar(len, webT, r0 + um, vm, sgn * Math.PI / 4);
  }
  // (the stub from the body to the frame's root, and a hinge block)
  parts.push(new THREE.BoxGeometry(r0 - rBody + 0.01, 0.012, d * 1.6).translate((r0 + rBody) / 2, 0, z));
  const one = mergeGeometries(parts.map(p => p.toNonIndexed()));
  return angles.map(a => one.clone().rotateZ(a));
};

export function makeMissile(type = 'aim9') {
  const M = getMats(), D = MISSILE[type], L = D.length, R = D.radius, h = L / 2, by = new Map();
  const put = (mat, ...gs) => { if (!by.has(mat)) by.set(mat, []); by.get(mat).push(...gs.flat()); };
  if (type === 'aim9') {
    // body: a short boat-tail at the nozzle, the long tube, the guidance section narrowing slightly to the dome
    put(M.grey, lathe([[0.05, -h], [R - 0.004, -h + 0.03], [R, -h + 0.06], [R, h - 0.17], [R - 0.006, h - 0.07], [0.054, h - 0.06]]));
    put(M.glass, lathe(cap(0.054, h - 0.06, h)));
    put(M.dark, lathe([[0.001, -h + 0.002], [0.05, -h + 0.002]]), lathe([[0.045, -h + 0.002], [0.045, -h + 0.05]]));   // (the nozzle)
    put(M.yellow, band(R, h - 0.62, h - 0.585)); put(M.brown, band(R, h - 1.02, h - 0.985));
    // canards: double-delta, dark
    put(M.dark, fin([[R - 0.002, h - 0.14], [R + 0.045, h - 0.22], [R + 0.14, h - 0.37], [R + 0.14, h - 0.40], [R - 0.002, h - 0.40]], 0.006));
    // rear fins: clipped, swept leading edge; a rolleron wheel in each tip's trailing corner
    const f0 = -h + 0.52, f1 = -h + 0.03, sp = R + 0.25;
    put(M.grey, fin([[R - 0.002, f0], [sp, f1 + 0.17], [sp, f1 + 0.1], [sp - 0.075, f1 + 0.1], [sp - 0.075, f1], [R - 0.002, f1]], 0.007));
    const wheel = new THREE.CylinderGeometry(0.038, 0.038, 0.014, 18);   // (axle across the fin)
    put(M.metal, X4.map(a => wheel.clone().translate(sp - 0.038, 0, f1 + 0.05).rotateZ(a)));
  } else if (type === 'aim120') {
    put(M.white, lathe([[0.06, -h], [R - 0.004, -h + 0.04], [R, -h + 0.08], [R, h - 0.62], ...ogive(R, h - 0.62, 0.012, h - 0.01, 14, 1.9).slice(1), [0.001, h]]));
    put(M.dark, lathe([[0.001, -h + 0.002], [0.06, -h + 0.002]]), lathe([[0.052, -h + 0.002], [0.052, -h + 0.06]]));
    put(M.yellow, band(R, h - 0.98, h - 0.945)); put(M.brown, band(R, -0.32, -0.285));
    // mid wings (clipped deltas) and tail fins
    put(M.white, fin([[R - 0.002, 0.32], [R + 0.13, -0.02], [R + 0.13, -0.08], [R - 0.002, -0.1]], 0.008));
    put(M.white, fin([[R - 0.002, -h + 0.36], [R + 0.135, -h + 0.13], [R + 0.135, -h + 0.06], [R - 0.002, -h + 0.04]], 0.008));
  } else if (type === 'r60') {
    put(M.offwhite, lathe([[0.05, -h], [R, -h + 0.05], [R, h - 0.2], ...ogive(R, h - 0.2, 0.046, h - 0.075, 8, 1.4).slice(1)]));
    put(M.red, lathe(cap(0.046, h - 0.075, h)));
    put(M.dark, lathe([[0.001, -h + 0.002], [0.05, -h + 0.002]]), lathe([[0.042, -h + 0.002], [0.042, -h + 0.045]]));
    // the nose's tiny vanes (ahead of the canards) and the canards
    put(M.offwhite, fin([[0.049, h - 0.09], [0.082, h - 0.125], [0.082, h - 0.135], [0.052, h - 0.14]], 0.004));
    put(M.offwhite, fin([[R - 0.002, h - 0.22], [R + 0.075, h - 0.36], [R + 0.075, h - 0.38], [R - 0.002, h - 0.4]], 0.006));
    // rear fins: big deltas, their tips (ailerons) dark
    const f0 = -h + 0.5, f1 = -h + 0.02, sp = R + 0.135, k = 0.085;
    put(M.offwhite, fin([[R - 0.002, f0], [R + k, f0 - (f0 - f1 - 0.06) * k / (sp - R)], [R + k, f1], [R - 0.002, f1]], 0.007));
    put(M.dark, fin([[R + k, f0 - (f0 - f1 - 0.06) * k / (sp - R)], [sp, f1 + 0.06], [sp, f1], [R + k, f1]], 0.007));
  } else if (type === 'r77') {
    put(M.white, lathe([[0.07, -h], [R - 0.012, -h + 0.12], [R, -h + 0.25], [R, h - 0.58], ...ogive(R, h - 0.58, 0.022, h - 0.012, 14, 1.7).slice(1), [0.001, h]]));
    put(M.dark, lathe([[0.001, -h + 0.002], [0.07, -h + 0.002]]), lathe([[0.06, -h + 0.002], [0.06, -h + 0.07]]));
    // the long low strakes along the middle
    put(M.white, fin([[R - 0.002, 0.62], [R + 0.055, 0.34], [R + 0.055, -0.62], [R - 0.002, -0.7]], 0.007));
    // the grid fins at the tail
    put(M.metal, gridFin(R + 0.035, 0.19, 0.17, 0.04, -h + 0.14, 0.034, 0.007, 0.0028, R - 0.01));
  }
  const g = new THREE.Group();
  for (const [mat, gs] of by) g.add(new THREE.Mesh(mergeGeometries(gs.map(x => (x.index ? x.toNonIndexed() : x))), mat));
  g.name = 'missile:' + type;
  return g;
}
