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
  reload: 35, interval: 0.12, drag: 5e-5, warhead: 700, blast: 75 };
// each kind as a weapon; the big bomb's whole load (the F-16's 4) back in `reload` s too (weapons.js: a whole load at once)
// the guided bomb ('gbomb': the F-35's, one a bay): the big bomb with a guidance tail kit in a grey finish (a fat tail
// cylinder over its cone with four bigger fins) and a band of small strakes round its middle; as a weapon it falls like
// the big bomb but, given a target on the ground, steers its fall onto it (weapons.js), and its whole load of 2 is back
// in `reload` s
export const GBOMB = { ...BOMB, guided: true, reload: 30, interval: 0.6 };
export const BOMB_TYPES = { mk84: BOMB, fab250: FAB250, gbomb: GBOMB };
Object.assign(BOMB, { reload: 30 });

let mats = null, wear = null;
// a worn paint finish, made once in code and shared: a soft mottle, scuffs, grime streaks running aft and a few
// chips; it multiplies the paint's colour (light grey ~0.8-1)
function wearTexture() {
  if (wear) return wear;
  const W = 256, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  x.fillStyle = 'rgb(236,236,236)'; x.fillRect(0, 0, W, H);
  const blob = (cx, cy, r, col) => { for (const ox of [-W, 0, W]) { const gr = x.createRadialGradient(cx + ox, cy, 0, cx + ox, cy, r); gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = gr; x.fillRect(cx + ox - r, cy - r, 2 * r, 2 * r); } };
  for (let k = 0; k < 90; k++) blob(rnd() * W, rnd() * H, 20 + rnd() * 60, rnd() < 0.5 ? `rgba(255,255,255,${0.1 + rnd() * 0.12})` : `rgba(40,38,30,${0.06 + rnd() * 0.1})`);   // (the mottle)
  for (let k = 0; k < 70; k++) {                                   // (grime streaks running aft: v grows toward the tail)
    const sx = rnd() * W, sy = rnd() * H, len = 40 + rnd() * 160, w = 1 + rnd() * 3.5;
    const gr = x.createLinearGradient(0, sy, 0, sy + len); gr.addColorStop(0, `rgba(45,40,30,${0.1 + rnd() * 0.14})`); gr.addColorStop(1, 'rgba(45,40,30,0)');
    x.fillStyle = gr; for (const ox of [-W, 0, W]) x.fillRect(sx + ox, sy, w, len);
  }
  for (let k = 0; k < 90; k++) {                                   // (scuffs and small chips, the metal showing lighter)
    const sx = rnd() * W, sy = rnd() * H, r = 0.6 + rnd() * 2.2;
    x.fillStyle = rnd() < 0.5 ? `rgba(30,28,24,${0.08 + rnd() * 0.12})` : `rgba(255,255,255,${0.18 + rnd() * 0.25})`;
    for (const ox of [-W, 0, W]) { x.beginPath(); x.ellipse(sx + ox, sy, r * (1 + rnd() * 2), r, rnd() * Math.PI, 0, Math.PI * 2); x.fill(); }
  }
  const img = x.getImageData(0, 0, W, H), d = img.data;                // (a fine grain over it all)
  for (let i = 0; i < d.length; i += 4) { const n = (rnd() - 0.5) * 14; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  x.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping; map.anisotropy = 4;
  return wear = { map };
}
const std = (color, metalness, roughness, extra = {}) => new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra });
const worn = (color, metalness, roughness) => { const W = typeof document !== 'undefined' ? wearTexture() : null;
  return std(color, metalness, roughness, W ? { map: W.map } : {}); };
const getMats = () => mats ||= {
  olive: worn(0x63644a, 0.15, 0.7), oliveDark: worn(0x4c4d34, 0.2, 0.68), yellow: worn(0xdcab22, 0.08, 0.6),
  metal: std(0x9fa2a3, 0.75, 0.35), lug: std(0x7d7f7c, 0.7, 0.4), dark: std(0x1d1e1a, 0.3, 0.7),
  grey: worn(0x78807a, 0.2, 0.75), greyDark: worn(0x5e655e, 0.25, 0.72),
};
// texture coordinates for a whole bomb, from where each point lies: round it (u) and along it (v: 1 per 1.6 m), so the
// wear wraps round the body and its fins alike, its streaks running aft
const wrapUV = (geo) => {
  const P = geo.attributes.position, uv = new Float32Array(P.count * 2);
  for (let i = 0; i < P.count; i++) { uv[2 * i] = Math.atan2(P.getY(i), P.getX(i)) / (2 * Math.PI) + 0.5; uv[2 * i + 1] = -P.getZ(i) / 1.6; }
  for (let t = 0; t + 2 < P.count; t += 3) {          // (a face across the seam behind: its small u's moved on a whole turn, no smeared strip)
    const a = uv[2 * t], b = uv[2 * t + 2], c = uv[2 * t + 4];
    if (Math.max(a, b, c) - Math.min(a, b, c) > 0.5) for (const k of [t, t + 1, t + 2]) if (uv[2 * k] < 0.5) uv[2 * k] += 1;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); return geo;
};

// a lathed body: the profile [[r, s]...] (s: metres back from the nose tip), turned round the Z axis (nose +Z)
const S0 = 1.23;   // (the origin: between the lugs, s from the nose)
const lathe = (pts, seg = 24, s0 = S0) => new THREE.LatheGeometry(pts.map(([r, s]) => new THREE.Vector2(Math.max(r, 1e-4), s0 - s)), seg).rotateX(Math.PI / 2);

export function makeBomb(type = 'mk84') {
  if (type === 'fab250') return makeFab250();
  if (type === 'gbomb') return makeGuided();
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
  for (const [mat, gs] of by) { const m = new THREE.Mesh(wrapUV(mergeGeometries(gs.map(x => x.index ? x.toNonIndexed() : x).map(x => { for (const n of Object.keys(x.attributes)) if (n !== 'position' && n !== 'normal') x.deleteAttribute(n); return x; }))), mat); m.castShadow = true; g.add(m); }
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
  const fin = new THREE.Shape([[rc(1.36) - 0.01, 1.36], [0.197, 1.58], [0.197, 1.86], [rc(1.82) - 0.01, 1.86]].map(([r, s]) => new THREE.Vector2(r, F0 - s)));
  const f0 = new THREE.ExtrudeGeometry(fin, { depth: 0.008, bevelEnabled: false }).translate(0, 0, -0.004).rotateX(Math.PI / 2);
  put(M.grey, [1, 3, 5, 7].map(k => f0.clone().rotateZ(k * Math.PI / 4)));
  // the ring round the fins' rear ends (a short open tube joining their tips: the M-62's tail), walled inside and out
  put(M.grey, L([[0.205, 1.88], [0.205, 1.74], [0.199, 1.735], [0.193, 1.74], [0.193, 1.88], [0.205, 1.88]], 32));
  // two lugs on top in square sockets; a lifting strap down each side ahead of the tail
  const lug = new THREE.TorusGeometry(0.02, 0.006, 6, 10, Math.PI).rotateY(Math.PI / 2);
  const sock = new THREE.BoxGeometry(0.06, 0.012, 0.07);
  for (const z of [FAB250.lugs / 2, -FAB250.lugs / 2]) { put(M.lug, lug.clone().translate(0, R + 0.004, z)); put(M.greyDark, sock.clone().translate(0, R - 0.003, z)); }
  for (const x of [1, -1]) put(M.greyDark, new THREE.BoxGeometry(0.018, 0.035, 0.3).translate(x * (R + 0.004), 0.03, F0 - 1.12));
  const g = new THREE.Group(); g.name = 'bomb';
  for (const [mat, gs] of by) { const m = new THREE.Mesh(wrapUV(mergeGeometries(gs.map(x => x.index ? x.toNonIndexed() : x).map(x => { for (const n of Object.keys(x.attributes)) if (n !== 'position' && n !== 'normal') x.deleteAttribute(n); return x; }))), mat); m.castShadow = true; g.add(m); }
  return g;
}

// the guided bomb: the big bomb, its conical tail and fins swapped for the kit's tail section, strakes round its middle
function makeGuided() {
  const g = makeBomb('mk84'), R = BOMB.radius;
  // (the big bomb's own tail cone and fins are hidden under the kit: drop its fins by taking only the body meshes' faces
  // ahead of the tail; simpler: the kit is drawn over them, a little bigger)
  const grey = worn(0x8a9086, 0.25, 0.6);
  const dark = new THREE.MeshStandardMaterial({ color: 0x3c4038, metalness: 0.3, roughness: 0.65 });
  const gs = [], ds = [];
  // the tail section: a cylinder as wide as the body round the cone, closing in a little at its back
  gs.push(lathe([[0.17, 3.34], [R + 0.004, 3.22], [R + 0.004, 2.43], [R - 0.01, 2.40]]));
  ds.push(lathe([[0.001, 3.345], [0.17, 3.34]]));
  // four fins in an X on it, clipped at the back
  const fin = new THREE.Shape([[R, 2.78], [0.44, 3.02], [0.44, 3.30], [R, 3.30]].map(([r, q]) => new THREE.Vector2(r, S0 - q)));
  const f0 = new THREE.ExtrudeGeometry(fin, { depth: 0.014, bevelEnabled: false }).translate(0, 0, -0.007).rotateX(Math.PI / 2);
  for (const k of [1, 3, 5, 7]) gs.push(f0.clone().rotateZ(k * Math.PI / 4));
  // the strake band round the middle: a thin collar and four small strakes along the body
  gs.push(lathe([[R + 0.006, 1.42], [R + 0.006, 1.12]]));
  const st = new THREE.Shape([[R, 1.40], [R + 0.075, 1.30], [R + 0.075, 1.16], [R, 1.13]].map(([r, q]) => new THREE.Vector2(r, S0 - q)));
  const s0 = new THREE.ExtrudeGeometry(st, { depth: 0.01, bevelEnabled: false }).translate(0, 0, -0.005).rotateX(Math.PI / 2);
  for (const k of [1, 3, 5, 7]) gs.push(s0.clone().rotateZ(k * Math.PI / 4));
  const clean = (x) => { x = x.index ? x.toNonIndexed() : x; for (const n of Object.keys(x.attributes)) if (n !== 'position' && n !== 'normal') x.deleteAttribute(n); return x; };
  g.add(new THREE.Mesh(wrapUV(mergeGeometries(gs.map(clean))), grey));
  g.add(new THREE.Mesh(mergeGeometries(ds.map(clean)), dark));
  g.name = 'gbomb';
  return g;
}
