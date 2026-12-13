import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Our own general-purpose bomb (drawn here, no third-party model), after the 2,000 lb low-drag bomb's photos and
// figures (3.28 m with its conical tail, 0.458 m across, ~925 kg): olive drab, one yellow band round the nose (a live
// high-explosive one), a metal fuze in its tip, a long ogive body tapering into a conical tail with four swept fins in
// an X, two suspension lugs on top 14" (0.356 m) apart. Nose toward +Z; its origin between the lugs, the body's top at
// y = BOMB.radius (where a pylon's rack holds it). One mesh per material.
export const BOMB = { length: 3.28, radius: 0.229, lugs: 0.356, mass: 925,
  // as a weapon (weapons.js): each empty station reloads in `reload` s, one at a time; one let go per press, another
  // every `interval` s while held; drag per m/s of speed (falls at up to ~500 m/s); ground damage at the burst
  // (weapons.js groundBlast: worth 1/8 of it in the things' hit points) falling off to nothing at `blast` m
  reload: 18, interval: 0.35, drag: 4e-5, warhead: 1200, blast: 100 };

// the eastern 250 kg class bomb (FAB-250 M-62 style, 'fab250': the Su-25's, 24 on triple racks): 1.92 m, 0.325 m
// across, grey; a rounded nose with a ring behind it, a straight body, a tail cone with four plate fins in an X kept
// within the body's width (racks hang them side by side), two lugs on top 0.25 m apart, a lifting strap on each side.
// As a weapon: a smaller blast than the big bomb's, dropped as a long stick while held (interval)
export const FAB250 = { length: 1.92, radius: 0.1625, lugs: 0.25, mass: 250,
  reload: 35, interval: 0.12, drag: 5e-5, warhead: 450, blast: 55 };
// each kind as a weapon; the big bomb's whole load (the F-16's 4) back in `reload` s too (weapons.js: a whole load at once)
export const BOMB_TYPES = { mk84: BOMB, fab250: FAB250 };
Object.assign(BOMB, { reload: 30 });

let mats = null;
const std = (color, metalness, roughness, extra = {}) => new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra });
const getMats = () => mats ||= {
  olive: std(0x5a5b3c, 0.15, 0.62), oliveDark: std(0x46472f, 0.2, 0.6), yellow: std(0xd6a51c, 0.08, 0.5),
  metal: std(0x9fa2a3, 0.75, 0.35), lug: std(0x7d7f7c, 0.7, 0.4), dark: std(0x1d1e1a, 0.3, 0.7),
  grey: std(0x6d746d, 0.2, 0.7), greyDark: std(0x565c56, 0.25, 0.68),
};

// a lathed body: the profile [[r, s]...] (s: metres back from the nose tip), turned round the Z axis (nose +Z)
const S0 = 1.23;   // (the origin: between the lugs, s from the nose)
const lathe = (pts, seg = 24, s0 = S0) => new THREE.LatheGeometry(pts.map(([r, s]) => new THREE.Vector2(Math.max(r, 1e-4), s0 - s)), seg).rotateX(Math.PI / 2);

export function makeBomb(type = 'mk84') {
  if (type === 'fab250') return makeFab250();
  const M = getMats(), R = BOMB.radius, by = new Map();
  const put = (mat, ...gs) => { if (!by.has(mat)) by.set(mat, []); by.get(mat).push(...gs.flat()); };
  // the body: an ogive nose from the fuze's collar out to full width, a long straight-ish middle, a gentle taper aft
  const prof = [];
  for (let k = 0; k <= 14; k++) { const t = k / 14; prof.push([0.05 + (R - 0.05) * (1 - Math.pow(1 - t, 2.1)), 0.07 + 0.98 * t]); }
  prof.push([R, 1.75]);
  for (let k = 1; k <= 6; k++) { const t = k / 6; prof.push([R - 0.058 * t * t, 1.75 + 0.7 * t]); }
  // (drawn tail first, so the lathe's faces point out)
  const body = prof.slice().reverse();
  put(M.olive, lathe(body));
  // the yellow band round the nose, and the joint where the tail assembly meets the body
  const rAt = (s) => { const t = (s - 0.07) / 0.98; return 0.05 + (R - 0.05) * (1 - Math.pow(1 - t, 2.1)); };
  put(M.yellow, lathe([0.47, 0.455, 0.44, 0.425, 0.41, 0.395].map(s => [rAt(s) + 0.0015, s])));
  put(M.oliveDark, lathe([[R - 0.058 + 0.002, 2.45], [R - 0.056 + 0.002, 2.43]]));
  // the fuze: a short metal cylinder with a rounded tip, set into the nose
  put(M.metal, lathe([[0.05, 0.075], [0.036, 0.06], [0.034, 0.02], [0.02, 0.003], [0.001, 0]]));
  // the conical tail: from the body's end down to its flat back, the back plate darker
  put(M.olive, lathe([[0.092, 3.25], [0.105, 3.15], [0.171, 2.45]]));
  put(M.oliveDark, lathe([[0.001, 3.255], [0.092, 3.25]]));
  // four swept fins in an X off the cone: their roots along the cone, a swept leading edge out to a short tip chord
  const fin = new THREE.Shape([[0.15, 2.62], [0.33, 2.98], [0.33, 3.26], [0.095, 3.24]].map(([r, s]) => new THREE.Vector2(r, S0 - s)));
  const f0 = new THREE.ExtrudeGeometry(fin, { depth: 0.012, bevelEnabled: false }).translate(0, 0, -0.006).rotateX(Math.PI / 2);
  put(M.olive, [1, 3, 5, 7].map(k => f0.clone().rotateZ(k * Math.PI / 4)));
  // two suspension lugs on top, 14" apart round the origin: small loops standing up off the body
  const lug = new THREE.TorusGeometry(0.024, 0.0075, 6, 10, Math.PI).rotateY(Math.PI / 2);
  put(M.lug, lug.clone().translate(0, R - 0.004, BOMB.lugs / 2), lug.clone().translate(0, R - 0.004, -BOMB.lugs / 2));
  const g = new THREE.Group(); g.name = 'bomb';
  for (const [mat, gs] of by) { const m = new THREE.Mesh(mergeGeometries(gs.map(x => x.index ? x.toNonIndexed() : x)), mat); m.castShadow = true; g.add(m); }
  return g;
}

function makeFab250() {
  const M = getMats(), R = FAB250.radius, F0 = 0.78, by = new Map();   // (F0: the origin, between the lugs, s from the nose)
  const put = (mat, ...gs) => { if (!by.has(mat)) by.set(mat, []); by.get(mat).push(...gs.flat()); };
  const L = (pts, seg = 24) => lathe(pts, seg, F0);
  // the nose: a round cap a little narrower than the body, a short neck, then a ring stepping out to full width
  const cap = []; for (let k = 0; k <= 8; k++) { const a = k / 8 * Math.PI / 2; cap.push([0.128 * Math.sin(a), 0.128 * (1 - Math.cos(a))]); }
  const body = [...cap, [0.128, 0.16], [0.15, 0.165], [R, 0.18], [R, 1.3]];
  // the tail cone down to a short fuze stub
  for (let k = 1; k <= 6; k++) { const t = k / 6; body.push([R - (R - 0.07) * t, 1.3 + 0.52 * t]); }
  body.push([0.045, 1.84], [0.03, 1.86], [0.03, 1.91], [0.001, 1.92]);
  put(M.grey, L(body.slice().reverse()));
  put(M.greyDark, L([[R + 0.004, 0.2], [R + 0.004, 0.17], [0.152, 0.166]]));   // (the ring behind the nose)
  put(M.greyDark, L([[R + 0.002, 1.31], [R + 0.002, 1.29]]));               // (the joint where the tail cone starts)
  // four plate fins in an X off the cone: root along it, a slanted leading edge, the trailing edge straight across
  const rc = (s) => R - (R - 0.07) * (s - 1.3) / 0.52;
  const fin = new THREE.Shape([[rc(1.36) - 0.01, 1.36], [0.215, 1.56], [0.215, 1.86], [rc(1.82) - 0.01, 1.86]].map(([r, s]) => new THREE.Vector2(r, F0 - s)));
  const f0 = new THREE.ExtrudeGeometry(fin, { depth: 0.008, bevelEnabled: false }).translate(0, 0, -0.004).rotateX(Math.PI / 2);
  put(M.grey, [1, 3, 5, 7].map(k => f0.clone().rotateZ(k * Math.PI / 4)));
  // two lugs on top in square sockets; a lifting strap down each side ahead of the tail
  const lug = new THREE.TorusGeometry(0.02, 0.006, 6, 10, Math.PI).rotateY(Math.PI / 2);
  const sock = new THREE.BoxGeometry(0.06, 0.012, 0.07);
  for (const z of [FAB250.lugs / 2, -FAB250.lugs / 2]) { put(M.lug, lug.clone().translate(0, R + 0.004, z)); put(M.greyDark, sock.clone().translate(0, R - 0.003, z)); }
  for (const x of [1, -1]) put(M.greyDark, new THREE.BoxGeometry(0.018, 0.035, 0.3).translate(x * (R + 0.004), 0.03, F0 - 1.12));
  const g = new THREE.Group(); g.name = 'bomb';
  for (const [mat, gs] of by) { const m = new THREE.Mesh(mergeGeometries(gs.map(x => x.index ? x.toNonIndexed() : x)), mat); m.castShadow = true; g.add(m); }
  return g;
}
