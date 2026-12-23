import { canopySeam } from './canopySeam.js';
import * as THREE from 'three';
import { loadGltfJson } from './gltf.js';
import { splitAirframe, REGIONS, classify } from './damage.js';
import { tagTextures } from './paint.js';
import { viewerAnim, clipGeometry, afterburner } from './jet.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { pieces, subset, pivotOn, ragged } from './rig.js';
import { addPilots } from './pilot.js';
import { BOMB } from './bomb.js';

// The F-16 (from "FREE - Fighter Jet Collection - Low Poly" by bohmerang, CC-BY 4.0; converted by
// tools/model/f16_pack.py, painted by tools/paint/f16n_paint.py). Same interface as loadJet (jet.js).
// Its meshes: Airframe (one welded skin: fuselage, wings, fin with the rudder, and pieces of their own: the
// stabilators, the nozzle's petals, the wingtip rails, antennas, lights, static wicks), Canopy (the glass), Cockpit,
// InstrGlass (the lights' and instruments' glass), LandingOn (the gear down: legs, wheels, struts, the bays' walls and
// the doors hanging open), LandingOff (the doors shut) and WeaponRails (the four underwing pylons with their launch
// rails). The surfaces are cut out of the skin along lines set here (the mesh has edges along every one of them; the
// paint tool draws its panel lines from the same numbers) and hung on hinges.
// Model space: +Z nose, +Y up, +X left wing (wheels on y = 0).
const CG = new THREE.Vector3(0, 2.0, -1.29);   // (ahead of the main wheels at z -1.87: it sits on its nose wheel)
const body = (x, y, z) => new THREE.Vector3(x, y, z).sub(CG);
const R_LONG = 0.089, R_IR = 0.0635;   // its long-range missile and heat seeker (missiles.js aim120 / aim9): their bodies' radius (m)
const GUN = { x: 0.74, y: 2.1, z: 2.3 };
// the inner pylons (built: the model has none): at x 2.08 (as on the real jet), the wing's underside there (y at z,
// measured off the skin), their front and back, the flat bottom, their thickness
const PYL_IN = { x: 2.08, under: [[-3.2, 1.927], [-2.8, 1.913], [-2.4, 1.901], [-2.0, 1.897], [-1.6, 1.895], [-1.2, 1.898], [-0.8, 1.909], [-0.4, 1.927]], z0: -0.5, z1: -3.05, bottom: 1.55, t: 0.1, hang: -1.72 };
const MID_PYL = { x: 3.026, bottom: 1.708, z: -1.95 };   // (the middle pylon as modelled: its underside, where a bomb's lugs go)
function innerPylon() {
  const U = PYL_IN.under, wy = (z) => { if (z >= U[U.length - 1][0]) return U[U.length - 1][1]; if (z <= U[0][0]) return U[0][1];
    for (let i = 1; i < U.length; i++) if (z <= U[i][0]) { const t = (z - U[i - 1][0]) / (U[i][0] - U[i - 1][0]); return U[i - 1][1] + t * (U[i][1] - U[i - 1][1]); } };
  const yb = PYL_IN.bottom, pts = [];
  for (let k = 0; k <= 12; k++) { const z = PYL_IN.z0 + (PYL_IN.z1 - PYL_IN.z0) * k / 12; pts.push([z, wy(z) + 0.02]); }   // (the top, front to back)
  pts.length = 0;   // (after the old F-16's: a long blade, attached from ~1.3 m back, its leading edge swept down to a point at the bottom front)
  for (let k = 0; k <= 8; k++) { const z = -1.3 + (-2.85 + 1.3) * k / 8; pts.push([z, wy(z) + 0.02]); }
  pts.push([-2.88, yb + 0.06], [-2.8, yb], [-0.66, yb], [-0.47, yb + 0.005], [-0.6, yb + 0.06], [-0.92, wy(-0.92) - 0.02], [-1.12, wy(-1.12) + 0.0]);
  const sh = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(-z, y)));
  // (shape x is -z: turned a quarter about y, it lies along the jet with its thickness across)
  return new THREE.ExtrudeGeometry(sh, { depth: PYL_IN.t, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 2, curveSegments: 4 }).rotateY(Math.PI / 2).translate(0, 0, 0);
}
// a bomb rack (an ejector rack's slim body under a pylon, its two pairs of sway braces reaching down onto the bomb's
// shoulders): origin at its top middle, +Z forward; RACK.h deep, the bomb's top RACK.gap under it
const RACK = { len: 1.25, h: 0.1, w: 0.09, gap: 0.006 };
function bombRack() {
  const L = RACK.len / 2, h = RACK.h, sh = new THREE.Shape([[L, 0], [L - 0.05, -h * 0.75], [L - 0.14, -h], [-L + 0.1, -h], [-L + 0.02, -h * 0.6], [-L, 0]].map(([z, y]) => new THREE.Vector2(z, y)));
  const g = [new THREE.ExtrudeGeometry(sh, { depth: RACK.w, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 1 }).rotateY(-Math.PI / 2).translate(RACK.w / 2, 0, 0)];
  // (the braces: a strut from the rack's lower edge out and down to a pad on the bomb's shoulder)
  const r = BOMB.radius, top = -h - RACK.gap, px = 0.13, py = top - (r - Math.sqrt(r * r - px * px));
  for (const z of [-0.36, 0.36]) for (const sx of [1, -1]) {
    const a = new THREE.Vector3(sx * RACK.w * 0.45, -h * 0.85, z), b = new THREE.Vector3(sx * px, py + 0.012, z), d = b.clone().sub(a);
    const st = new THREE.CylinderGeometry(0.012, 0.012, d.length(), 6); st.translate(0, d.length() / 2, 0);
    st.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize())); st.translate(a.x, a.y, a.z); g.push(st.toNonIndexed());
    const pad = new THREE.BoxGeometry(0.05, 0.014, 0.06); pad.rotateZ(sx * Math.atan2(px, r)); pad.translate(b.x, b.y - 0.004, b.z); g.push(pad.toNonIndexed());
  }
  return mergeGeometries(g.map(x => { x = x.index ? x.toNonIndexed() : x; for (const k of Object.keys(x.attributes)) if (k !== 'position' && k !== 'normal') x.deleteAttribute(k); return x; }));
}   // the cannon's port, above the left strake (modelled)
// (no stab region: the stabilators are pieces of their own and come off alone, no fuselage with them; the outer wing
// breaks off outboard of the middle pylon, so losing it takes only the outer pylon's missile and the wingtip one)
REGIONS.f16n = { bulkheads: true, wingCaps: { y: 1.96 }, jag: 0.18, jagWings: true, noseZ: 4.8, tail: { z: -6.25 }, fin: { y: 2.98, z: -3.9 },
  outer: { x: 3.3, y: 2.3, z0: -3.8, z1: 0.6 }, inner: { x: 1.36, y: 2.3, z0: -3.8, z1: 0.6 } };
// the lines the surfaces are cut along (model space, at |x| or y); the paint tool draws its panel lines from these too
// wing: leading edge z = LE0 - LE_SWEEP * |x|, trailing edge z = TE (unswept)
// leading-edge flaps: hinge z = LEF0 - LEF_SWEEP * |x|, from LEF_X0 out to the tip
// flaperons: hinge z = FLAP0 - FLAP_SLANT * |x|, from FLAP_X0 out to FLAP_X1
// rudder: hinge z = RUD0 - RUD_SLANT * y, between RUD_Y0 and RUD_Y1
// speedbrakes: the strakes' back ends beside the nozzle, aft of BRK_Z, between BRK_X0 and BRK_X1
export const F16N_LINES = { LE0: 1.464, LE_SWEEP: 0.857, TE: -3.52, LEF0: 0.552, LEF_SWEEP: 0.731, LEF_X0: 1.37, LEF_X1: 4.51,
  FLAP0: -2.570, FLAP_SLANT: 0.1618, FLAP_X0: 1.36, FLAP_X1: 3.46, RUD0: -3.679, RUD_SLANT: 0.6925, RUD_Y0: 3.02, RUD_Y1: 4.92,
  BRK_Z: -6.02, BRK_X0: 0.66, BRK_X1: 1.08 };
const L = F16N_LINES;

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
// a (non-indexed) geometry's triangles: those facing up (or, standing, above y0) and those facing down
function bySide(geo, y0) {
  const P = geo.attributes.position.array, up = [], dn = [];
  for (let t = 0; t < P.length / 9; t++) {
    const ax = P[t * 9 + 3] - P[t * 9], ay = P[t * 9 + 4] - P[t * 9 + 1], az = P[t * 9 + 5] - P[t * 9 + 2], bx = P[t * 9 + 6] - P[t * 9], by = P[t * 9 + 7] - P[t * 9 + 1], bz = P[t * 9 + 8] - P[t * 9 + 2];
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx, ny = cy / (Math.hypot(cx, cy, cz) || 1);
    const cyM = (P[t * 9 + 1] + P[t * 9 + 4] + P[t * 9 + 7]) / 3;
    (ny > 0.3 || (ny >= -0.3 && cyM >= y0) ? up : dn).push(t);
  }
  const pick = (list) => { const g2 = new THREE.BufferGeometry(); for (const [n, a] of Object.entries(geo.attributes)) { const sz = a.itemSize, arr = new a.array.constructor(list.length * 3 * sz); list.forEach((t, i) => arr.set(a.array.subarray(t * 3 * sz, t * 3 * sz + 3 * sz), i * 3 * sz)); g2.setAttribute(n, new THREE.BufferAttribute(arr, sz)); } return g2; };
  return [pick(up), pick(dn)];
}

// a speedbrake rebuilt as two clean solids (the source's strake ends are a tangle of faces at odd heights): over a grid
// on its planform (front edge z0, trailing edge from (x0, za0) to (x1, za1)) the envelope of the cut-out skin (`whole`:
// highest and lowest face over each point) gives its top and bottom; split halfway between them, so the upper and
// lower petals are equal, each walled all round. Paint: every vertex takes the texture coordinates of the strake's
// skin just ahead of the cut (`skin`, at za) at its own x, its top for the upper petal's outside, its underside for the
// lower one's and for both insides (one texel each, from its middle): plain dark grey above, light grey below and inside
function brakeSolids(whole, skin, sx, x0, x1, z0, za0, za1, zs) {
  const hits = (geo, x, z, sign) => {   // [y, u, v] of every face over (x, z) facing up (sign 1) / down (-1) / either (0)
    const P = geo.attributes.position.array, U = geo.attributes.uv.array, out = [];
    for (let f = 0; f < P.length / 9; f++) {
      const i = 9 * f, ax = P[i], az = P[i + 2], bx = P[i + 3], bz = P[i + 5], cx = P[i + 6], cz = P[i + 8];
      const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz); if (Math.abs(d) < 1e-12) continue;
      const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d, l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d, l3 = 1 - l1 - l2;
      if (l1 < 0 || l2 < 0 || l3 < 0) continue;
      const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);   // (y of the face normal, up to scale)
      if (sign && ny * sign <= 0) continue;
      const j = 6 * f;
      out.push([l1 * P[i + 1] + l2 * P[i + 4] + l3 * P[i + 7], l1 * U[j] + l2 * U[j + 2] + l3 * U[j + 4], l1 * U[j + 1] + l2 * U[j + 3] + l3 * U[j + 5]]);
    }
    return out;
  };
  const NX = 7, NZ = 11, top = [], bot = [], uvT = [], uvB = [];
  for (let i = 0; i <= NX; i++) {
    const xa = x0 + (x1 - x0) * i / NX, x = sx * xa, ze = za0 + (za1 - za0) * i / NX;
    const up = hits(skin, x, zs, 1).sort((p, q) => q[0] - p[0])[0], dn = hits(skin, x, zs, -1).sort((p, q) => p[0] - q[0])[0];
    for (let k = 0; k <= NZ; k++) {
      const z = z0 + (ze - z0) * k / NZ, h = hits(whole, x, z, 0).map(q => q[0]);
      top.push(h.length ? Math.max(...h) : NaN); bot.push(h.length ? Math.min(...h) : NaN);
      uvT.push(up ? [up[1], up[2]] : null); uvB.push(dn ? [dn[1], dn[2]] : null);
    }
  }
  const id = (i, k) => i * (NZ + 1) + k;
  // the samples are noisy (the source's stray faces stick up and down by centimetres): each side is replaced by a smooth
  // surface fitted to them (flat across, curving gently along the chord: 1, s, t, t^2, st over the grid's own s, t in
  // 0..1), the worst outliers dropped and fitted again, so the petals come out clean slabs, square at every edge
  const smooth = (arr) => {
    const basis = (s, t) => [1, s, t, t * t, s * t], m = basis(0, 0).length;
    let use = arr.map(v => !isNaN(v)), co = null;
    for (let pass = 0; pass < 4; pass++) {
      const A = Array.from({ length: m }, () => new Array(m + 1).fill(0));
      for (let i = 0; i <= NX; i++) for (let k = 0; k <= NZ; k++) {
        const j = id(i, k); if (!use[j]) continue;
        const b = basis(i / NX, k / NZ); for (let r = 0; r < m; r++) { for (let c = 0; c < m; c++) A[r][c] += b[r] * b[c]; A[r][m] += b[r] * arr[j]; }
      }
      for (let r = 0; r < m; r++) A[r][r] += 1e-9;
      for (let c = 0; c < m; c++) {   // (Gauss-Jordan)
        let p = c; for (let r = c + 1; r < m; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r; [A[c], A[p]] = [A[p], A[c]];
        for (let r = 0; r < m; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let cc = c; cc <= m; cc++) A[r][cc] -= f * A[c][cc]; }
      }
      co = A.map((row, r) => row[m] / row[r]);
      const fit = (j) => basis(Math.floor(j / (NZ + 1)) / NX, (j % (NZ + 1)) / NZ).reduce((a, b, r) => a + b * co[r], 0);
      const res = arr.map((v, j) => use[j] ? Math.abs(v - fit(j)) : 0), lim = Math.max(0.006, 2.5 * Math.sqrt(res.reduce((a, b) => a + b * b, 0) / Math.max(1, use.filter(Boolean).length)));
      use = use.map((u, j) => u && res[j] <= lim);
    }
    for (let j = 0; j < arr.length; j++) arr[j] = basis(Math.floor(j / (NZ + 1)) / NX, (j % (NZ + 1)) / NZ).reduce((a, b, r) => a + b * co[r], 0);
  };
  smooth(top); smooth(bot);
  const fill = (arr) => {   // (one texel for the whole petal, from the middle column: plain paint, no lines dragged along)
    const c = arr.slice(Math.floor(NX / 2) * (NZ + 1)).find(v => v) || arr.find(v => v) || [0, 0]; for (let j = 0; j < arr.length; j++) arr[j] = c; };
  fill(uvT); fill(uvB);
  // (at least ~12 mm thick, eased in: a hard clamp per point kinked the thin trailing edge into a sawtooth)
  const mid = top.map((t, j) => { const m = (t + bot[j]) / 2, h = Math.hypot(Math.max(0, t - bot[j]) / 2, 0.006); top[j] = m + h; bot[j] = m - h; return m; });
  const xyz = (j, y) => { const i = Math.floor(j / (NZ + 1)), k = j % (NZ + 1), xa = x0 + (x1 - x0) * i / NX, ze = za0 + (za1 - za0) * i / NX; return [sx * xa, y, z0 + (ze - z0) * k / NZ]; };
  const solid = (outY, outUV, inUV, dir) => {   // dir 1: the upper petal (outside up), -1: the lower
    const pos = [], uv = [], nrm = [];
    const tri = (A, B, C, want) => {   // (wound to face `want`; smooth normals where the vertices bring them, else the face's)
      const e1 = [B.p[0] - A.p[0], B.p[1] - A.p[1], B.p[2] - A.p[2]], e2 = [C.p[0] - A.p[0], C.p[1] - A.p[1], C.p[2] - A.p[2]];
      const nn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      if (nn[0] * want[0] + nn[1] * want[1] + nn[2] * want[2] < 0) { [B, C] = [C, B]; nn[0] = -nn[0]; nn[1] = -nn[1]; nn[2] = -nn[2]; }
      const l = Math.hypot(...nn) || 1;
      for (const V of [A, B, C]) { pos.push(...V.p); uv.push(...V.uv); nrm.push(...(V.n && !want[0] && !want[2] ? V.n : nn.map(v => v / l))); }
    };
    // a surface's normal at a grid point (the grid's own slopes, so the curved top and bottom shade smoothly: flat faces
    // on the glossy paint showed every triangle, a sawtooth)
    const normal = (Y, j, sgn) => {
      const i = Math.floor(j / (NZ + 1)), k = j % (NZ + 1), P = (a, b) => xyz(id(a, b), Y[id(a, b)]);
      const a = P(Math.min(NX, i + 1), k), b = P(Math.max(0, i - 1), k), c = P(i, Math.min(NZ, k + 1)), d = P(i, Math.max(0, k - 1));
      const ti = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], tk = [c[0] - d[0], c[1] - d[1], c[2] - d[2]];
      let n = [ti[1] * tk[2] - ti[2] * tk[1], ti[2] * tk[0] - ti[0] * tk[2], ti[0] * tk[1] - ti[1] * tk[0]];
      if (n[1] * sgn < 0) n = n.map(v => -v);
      const l = Math.hypot(...n) || 1; return n.map(v => v / l);
    };
    const O = (j) => ({ p: xyz(j, outY[j]), uv: outUV[j], n: normal(outY, j, dir) }), Iv = (j) => ({ p: xyz(j, mid[j]), uv: inUV[j], n: normal(mid, j, -dir) });
    for (let i = 0; i < NX; i++) for (let k = 0; k < NZ; k++) {
      const a = id(i, k), b = id(i + 1, k), c = id(i + 1, k + 1), d = id(i, k + 1);
      tri(O(a), O(b), O(c), [0, dir, 0]); tri(O(a), O(c), O(d), [0, dir, 0]);
      tri(Iv(a), Iv(b), Iv(c), [0, -dir, 0]); tri(Iv(a), Iv(c), Iv(d), [0, -dir, 0]);
    }
    const rim = [];   // (round the outline: front edge, outboard side, trailing edge, inboard side)
    for (let i = 0; i <= NX; i++) rim.push(id(i, 0));
    for (let k = 1; k <= NZ; k++) rim.push(id(NX, k));
    for (let i = NX - 1; i >= 0; i--) rim.push(id(i, NZ));
    for (let k = NZ - 1; k >= 1; k--) rim.push(id(0, k));
    const cx = sx * (x0 + x1) / 2, cz = (z0 + (za0 + za1) / 2) / 2;
    for (let r = 0; r < rim.length; r++) {
      const a = rim[r], b = rim[(r + 1) % rim.length], pa = xyz(a, 0), pb = xyz(b, 0);
      const want = [(pa[0] + pb[0]) / 2 - cx, 0, (pa[2] + pb[2]) / 2 - cz];
      tri(O(a), O(b), { p: xyz(b, mid[b]), uv: outUV[b] }, want); tri(O(a), { p: xyz(b, mid[b]), uv: outUV[b] }, { p: xyz(a, mid[a]), uv: outUV[a] }, want);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); return g;
  };
  return { up: solid(top, uvT, uvB, 1), lo: solid(bot, uvB, uvB, -1), hingeY: mid[id(Math.round(NX / 2), 0)] };
}

// the cockpit's colours (the source has it all in one flat grey), as vertex colours on its one material: by piece (where
// each lies: the tub and consoles a gull grey, the instrument panel, glareshield and consoles' panels black, the
// displays a dark glass, the stick black, the canopy's frame and the bulkhead behind the seat dark), and on the seat by
// face (an ejection seat after photos: a near-black frame, olive cushions on the pan and back, a dark headrest, the
// two loop handles at the front of the pan yellow with black stripes)
const PIT = Object.fromEntries(Object.entries({ tub: [92, 96, 100], panel: [36, 37, 39], screen: [18, 24, 22], frame: [44, 45, 47],
  seat: [34, 34, 36], cushion: [84, 88, 58], head: [48, 49, 46], yellow: [222, 176, 30], black: [22, 22, 22] })
  .map(([k, [r, g, b]]) => [k, new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace)]));
function pitColours(c, geo) {
  const P = geo.attributes.position, n = P.count, col = new Float32Array(n * 3);
  const { x, y, z } = c.center, b = c.box, ax = Math.abs(x), tall = b.max.y - b.min.y;
  const inSeat = Math.abs(b.min.x + b.max.x) / 2 < 0.27 && z > 2.66 && z < 3.5 && b.min.y > 1.6 && b.max.x - b.min.x < 0.5;
  let each = null, one;
  if (inSeat && c.tris.length >= 200) each = 'seat';
  else if (inSeat && ax > 0.17 && ax < 0.24 && tall > 0.4 && c.tris.length > 80) each = 'handle';
  else if (inSeat) one = y > 2.65 ? PIT.head : PIT.seat;
  else if (x < -0.24 && x > -0.35 && z > 3.45 && z < 3.62) one = PIT.black;                             // (the side stick)
  else if (z > 3.75 && z < 3.95 && y > 2.6 && y < 2.68 && ax > 0.09 && ax < 0.3 && c.tris.length <= 22) one = PIT.screen;
  else if (z > 3.6 && y > 2.0 && ax < 0.4 || (ax > 0.3 && ax < 0.37 && y > 2.39 && y < 2.53)) one = PIT.panel;   // (the panel, glareshield, consoles' tops)
  else if (z < 2.8 || c.tris.length > 300) one = PIT.frame;                                             // (the bulkhead, what's on it, the canopy's frame)
  else one = PIT.tub;
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), N = new THREE.Vector3();
  for (let t = 0; t < n / 3; t++) {
    let k = one;
    if (each) {
      A.fromBufferAttribute(P, 3 * t); B.fromBufferAttribute(P, 3 * t + 1); C.fromBufferAttribute(P, 3 * t + 2);
      N.subVectors(C, B).cross(A.clone().sub(B)).normalize();
      const cx = (A.x + B.x + C.x) / 3, cy = (A.y + B.y + C.y) / 3, cz = (A.z + B.z + C.z) / 3;
      if (each === 'handle') k = Math.floor((cy + cz) / 0.03) % 2 ? PIT.yellow : PIT.black;
      else k = Math.abs(cx) < 0.165 && ((Math.abs(N.y) > 0.6 && cy < 2.25) || (Math.abs(N.z) > 0.55 && cy > 2.15 && cy < 2.78)) ? PIT.cushion
        : cy > 2.78 ? PIT.head : PIT.seat;
    }
    for (let j = 0; j < 3; j++) col.set([k.r, k.g, k.b], (3 * t + j) * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

export async function loadF16New(url, cfg) {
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
  // the other meshes' own materials (their atlas places are colour swatches, shared between pieces: flat colours)
  const under = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(168 / 255, 172 / 255, 175 / 255, THREE.SRGBColorSpace), metalness: 0.29, roughness: 0.41 });   // (the paint's light underside grey and finish)
  const gearMat = new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(0.72, 0.73, 0.74, THREE.SRGBColorSpace), metalness: 0.35, roughness: 0.5 });
  const tyreMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, metalness: 0, roughness: 0.85 });
  const pitMat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.2, roughness: 0.7 });   // (its colours per piece: pitColours)
  // the canopy's gold tint (its coating): a smoky, muted gold, its reflections gilded (a touch of metal tints them with the colour)
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x7a6a42, metalness: 0.3, roughness: 0.05, transparent: true, opacity: 0.34, envMapIntensity: 2.0, depthWrite: false });
  const lightMat = new THREE.MeshStandardMaterial({ color: 0x9fb3c4, metalness: 0, roughness: 0.1, transparent: true, opacity: 0.6, depthWrite: false });
  // the HUD's combiner: clear glass with a faint green cast, mostly reflection
  const hudMat = new THREE.MeshStandardMaterial({ color: 0xa8d8b4, metalness: 0, roughness: 0.03, transparent: true, opacity: 0.2, envMapIntensity: 1.6, depthWrite: false });
  M.Canopy.material = glassMat; M.InstrGlass.material = lightMat; M.Cockpit.material = pitMat;
  M.WeaponRails.material = under; M.LandingOff.material = under;

  const g = hull.geometry, comps = pieces(g).sort((a, b) => b.tris.length - a.tris.length);
  const skin = comps[0], s = {}, extra = [];
  let bits = comps.slice(1);
  const side = (c) => c.center.x > 0 ? 'L' : 'R';
  const size = (c) => c.box.getSize(new THREE.Vector3());
  const bitMesh = (c, m = mat) => { const ms = new THREE.Mesh(subset(g, c.tris), m); ms.userData.noSplit = ms.userData.noBulk = true; return ms; };
  const drop = (list) => { bits = bits.filter(c => !list.includes(c)); };
  const stores = new THREE.Group(); stores.name = 'stores';   // (the source carried none)

  // ---- stabilators (pieces of their own): turning about a line across the jet at the pivot, along their anhedral
  for (const c of bits.filter(c => Math.abs(c.center.x) > 1.3 && c.center.z < -4.5 && c.center.y > 1.5 && c.center.y < 2.0 && size(c).x > 1.2)) {
    const vs = vertsOf(g, c.tris), sx = Math.sign(c.center.x);
    // (height against span: a line fitted through its vertices)
    const n = vs.length, mx = vs.reduce((t, v) => t + Math.abs(v.x), 0) / n, my = vs.reduce((t, v) => t + v.y, 0) / n;
    const b = vs.reduce((t, v) => t + (Math.abs(v.x) - mx) * (v.y - my), 0) / vs.reduce((t, v) => t + (Math.abs(v.x) - mx) ** 2, 0);
    const x0 = Math.min(Math.abs(c.box.min.x), Math.abs(c.box.max.x));
    const at = new THREE.Vector3(sx * x0, my + b * (x0 - mx), -6.0), axis = new THREE.Vector3(1, sx * b, 0).normalize();
    s['stab' + side(c)] = pivotOn(model, at, axis, bitMesh(c));
    drop([c]);
  }

  // ---- the nozzle's petals (pieces of their own round the exit): they open and close with the throttle (petalsTo)
  const NZ = { y: 1.88, z0: -6.27, z1: -6.97 };
  const petals = bits.filter(c => { const r = Math.hypot(c.center.x, c.center.y - NZ.y); return c.box.min.z > -7.05 && c.box.max.z < -6.1 && c.box.min.z < -6.8 && r > 0.2 && r < 0.7 && c.tris.length < 300; });
  drop(petals);
  // (their own material: whatever faces into the engine, the inner strips and the petals' insides seen through the
  // exit, drawn much darker, reflections and all: a face turned toward the axis seen from its front, or one turned
  // outward seen from behind)
  const petalGeo = mergeGeometries(petals.map(c => { const s = subset(g, c.tris).toNonIndexed(), p = s.attributes.position, n = p.count, inner = new Float32Array(n);
    const a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3();
    for (let i = 0; i < n; i += 3) {
      a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1).sub(a); d.fromBufferAttribute(p, i + 2).sub(a); b.cross(d);
      const cx = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3, cy = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3 - NZ.y;
      inner[i] = inner[i + 1] = inner[i + 2] = (c.tris.length < 20 || b.x * cx + b.y * cy < 0) ? 1 : 0;
    }
    s.setAttribute('inner', new THREE.BufferAttribute(inner, 1)); return s; }));
  const petalMat = mat.clone();
  petalMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float inner;\nvarying float vInner;').replace('#include <begin_vertex>', '#include <begin_vertex>\n  vInner = inner;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vInner;')
      .replace('#include <opaque_fragment>', '  if ((vInner > 0.5) == gl_FrontFacing) outgoingLight *= 0.3;\n#include <opaque_fragment>');
  };
  petalMat.customProgramCacheKey = () => 'petalInner';
  const petalMesh = new THREE.Mesh(petalGeo, petalMat);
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
  const OX = REGIONS.f16n.outer.x, WY = 1.96;   // (the wing's mid-plane)
  for (const sx of [1, -1]) {
    const sd = sx > 0 ? 'L' : 'R', span = (a, b) => [new THREE.Plane(new THREE.Vector3(sx, 0, 0), -a), new THREE.Plane(new THREE.Vector3(-sx, 0, 0), b)];
    // flaperons: the trailing edge from the root out to FLAP_X1, behind their slanted hinge line: one piece each,
    // riding the inner wing (the outer wing's line is just short of their outer end)
    const fz = (x) => L.FLAP0 - L.FLAP_SLANT * x;
    const flap = [new THREE.Plane(new THREE.Vector3(-L.FLAP_SLANT * sx, 0, -1), L.FLAP0), keep('y', 1.8), keep('y', 2.2, -1)];
    const fAxis = new THREE.Vector3(1, 0, -L.FLAP_SLANT * sx).normalize();
    s['flap' + sd] = hung(take([...span(L.FLAP_X0 - 0.01, L.FLAP_X1 + 0.005), ...flap]), new THREE.Vector3(sx * L.FLAP_X0, WY, fz(L.FLAP_X0)), fAxis);
    // leading-edge flaps: from the root out to the tip, ahead of their hinge line; cut in two the same way
    const lz = (x) => L.LEF0 - L.LEF_SWEEP * x;
    const le = [new THREE.Plane(new THREE.Vector3(L.LEF_SWEEP * sx, 0, 1), -L.LEF0), keep('y', 1.8), keep('y', 2.2, -1)];
    let lin = take([...span(L.LEF_X0 - 0.01, OX), ...le]), lout = take([...span(OX, L.LEF_X1 + 0.05), ...le]);
    // (the small fairing under each leading edge, ~3.85 m out, a piece of its own lying wholly on the flap: it droops with it)
    const onFlap = bits.filter(c => { const x = Math.abs(c.center.x); return x > L.LEF_X0 && x < L.LEF_X1 - 0.1 && Math.sign(c.center.x) === sx && c.tris.length < 1000 && size(c).z < 1 && c.box.min.y > 1.8 && c.box.max.y < 2.1 && c.box.min.z > lz(x) - 0.05; });
    drop(onFlap);
    const add = (geo, list) => list.length ? merge([geo.index ? geo.toNonIndexed() : geo, ...list.map(c => subset(g, c.tris).toNonIndexed())]) : geo;
    lin = add(lin, onFlap.filter(c => Math.abs(c.center.x) < OX)); lout = add(lout, onFlap.filter(c => Math.abs(c.center.x) >= OX));
    const leAxis = new THREE.Vector3(1, 0, -L.LEF_SWEEP * sx).normalize(), leAt = (x) => new THREE.Vector3(sx * x, WY, lz(x));
    extra.push(['wingInner' + sd, hung(lin, leAt(2), leAxis)], ['wingOuter' + sd, hung(lout, leAt(3.5), leAxis)]);
  }
  // speedbrakes: the back ends of the strakes either side of the nozzle, aft of the seam across them (BRK_Z), cut
  // out and rebuilt as an upper and a lower petal of equal thickness (brakeSolids): they open like a clamshell
  const brakes = [];
  for (const sx of [1, -1]) {
    const box = [new THREE.Plane(new THREE.Vector3(sx, 0, 0), -L.BRK_X0), new THREE.Plane(new THREE.Vector3(-sx, 0, 0), L.BRK_X1), keep('z', L.BRK_Z, -1), keep('z', -7.15), keep('y', 1.6), keep('y', 2.2, -1)];
    const whole = take(box);
    // (their aft edge straight across, square to the fuselage: rectangles, not trapezoids, seen open from behind)
    const B = brakeSolids(whole, skinGeo, sx, L.BRK_X0 + 0.005, L.BRK_X1 - 0.005, L.BRK_Z, -6.95, -6.95, L.BRK_Z + 0.14);
    const at = new THREE.Vector3(sx * (L.BRK_X0 + L.BRK_X1) / 2, B.hingeY, L.BRK_Z);
    brakes.push({ t: hung(B.up, at, new THREE.Vector3(1, 0, 0)), up: 1 }, { t: hung(B.lo, at, new THREE.Vector3(1, 0, 0)), up: -1 });
  }
  // rudder: cut out of the fin, behind its hinge line, between the root and the cap
  {
    const zh = (y) => L.RUD0 - L.RUD_SLANT * y;
    const rud = take([keep('y', L.RUD_Y0), keep('y', L.RUD_Y1, -1), keep('x', -0.3), keep('x', 0.3, -1), new THREE.Plane(new THREE.Vector3(0, -L.RUD_SLANT, -1), L.RUD0)]);
    s.rudder = hung(rud, new THREE.Vector3(0, L.RUD_Y0, zh(L.RUD_Y0)), new THREE.Vector3(0, 1, -L.RUD_SLANT).normalize());
  }
  // ragged breaks along each damage line (rig.js)
  {
    const R = REGIONS.f16n;
    for (const sx of [1, -1]) for (const X of [R.outer.x, R.inner.x]) skinGeo = ragged(skinGeo, 'x', sx * X, [['z', -3.8, 0.6, 0.28]]);
    for (const Z of [R.noseZ, R.tail.z]) skinGeo = ragged(skinGeo, 'z', Z, [['x', -1.4, 1.4, 0.25], ['y', 0.6, 3.2, 0.25]]);
    skinGeo = ragged(skinGeo, 'y', R.fin.y, [['z', -7.6, -3.9, 0.28]]);
  }
  hull.geometry = skinGeo;

  // ---- canopy: the glass, hinged at its back end, lifting up
  const canopyGroup = new THREE.Group(); M.Canopy.removeFromParent(); canopyGroup.add(M.Canopy); canopySeam(M.Canopy, { frame: 0x6b7074, metal: 0.4, w: 0.045 });
  const canopy = pivotOn(model, new THREE.Vector3(0, 2.62, 1.38), new THREE.Vector3(-1, 0, 0), canopyGroup);

  // ---- gear (modelled down, its doors open; the doors shut are a mesh of their own). Every piece of it is sorted
  // first: each door with its hinges and actuators (they swing with it), each leg with its wheel, strut, links and
  // lines (one rigid fold), each drag brace (two halves folding at a knee between the fuselage and the leg). The
  // legs' hinges were solved for (GEAR: tools in the scratch work, not shipped): folded, everything lies behind its
  // shut door inside the bay, and on the way no piece passes through the skin outside the bay's opening
  const gearRig = { legs: [], doors: [], bay: [], shut: [], braces: [] };
  {
    const lg = M.LandingOn.geometry, lc = pieces(lg), lsize = (c) => c.box.getSize(new THREE.Vector3());
    const geoOf = (list) => merge(list.map(c => subset(lg, c.tris).toNonIndexed()));
    const gMesh = (list, material) => { const m = new THREE.Mesh(geoOf(list), material); m.userData.noSplit = m.userData.noBulk = true; return m; };
    const og = M.LandingOff.geometry, oc = pieces(og);
    // (the shut doors as modelled face inward: each face turned to face down and out, its own flat normal)
    const outward = (geo) => {
      const p = geo.attributes.position, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
      for (let t = 0; t < p.count; t += 3) {
        a.fromBufferAttribute(p, t); b.fromBufferAttribute(p, t + 1); c.fromBufferAttribute(p, t + 2);
        if (b.clone().sub(a).cross(c.clone().sub(a)).y > 0) for (const [k, at] of Object.entries(geo.attributes)) {
          const n = at.itemSize; for (let j = 0; j < n; j++) { const x = at.array[(t + 1) * n + j]; at.array[(t + 1) * n + j] = at.array[(t + 2) * n + j]; at.array[(t + 2) * n + j] = x; }
        }
      }
      geo.deleteAttribute('normal'); geo.computeVertexNormals(); return geo;
    };
    const shutMesh = (c) => { const m = new THREE.Mesh(outward(subset(og, c.tris).toNonIndexed()), under); m.userData.noSplit = true; model.add(m); gearRig.shut.push(m); return m; };
    M.LandingOff.removeFromParent(); M.LandingOn.removeFromParent();
    const wheels = lc.filter(c => c.tris.length >= 400);
    const X = new THREE.Vector3(1, 0, 0), V3 = (a) => new THREE.Vector3(...a);
    const GEAR = {
      main: { P: [0.4642, 1.3945, -1.8125], axis: [0.7887, 0.6012, -0.1287], fold: -101.29, twist: -12.47, lift: 0, wheel: [1.10, 0.32, -1.87],
        braceF: [-0.016, 1.236, -0.993], braceE: [0.759, 0.549, -1.798], pole: [0.6, 0.4, -0.7] },
      nose: { P: [0, 1.1611, 1.8989], axis: [0.9926, -0.0845, -0.0875], fold: 134.97, twist: 94.94, lift: 0.07, wheel: [0, 0.22, 2.16],
        braceF: [0.224, 1.064, 0.957], braceE: [0.012, 0.807, 1.923], pole: [0, 1, 0] },
    };
    for (const nm of ['L', 'R', 'N']) {
      const main = nm !== 'N', sx = nm === 'R' ? -1 : 1, G = main ? GEAR.main : GEAR.nose;
      const mine = lc.filter(c => main ? (sx * c.center.x > 0.1 && c.center.z < 0.3) : c.center.z >= 0.3);
      const isDoorGroup = (c) => main ? (c.center.z > -1.2 && Math.abs(c.center.x) > 0.45) : (Math.abs(c.center.x + 0.21) < 0.075 && c.center.x < -0.13);
      const isPanel = (c) => main ? (lsize(c).z > 1.3 && lsize(c).y > 0.4) : (lsize(c).z > 1.0 && lsize(c).x < 0.16);
      const isBrace = (c) => !isDoorGroup(c) && (main ? (c.center.z > -1.62 || (Math.abs(c.center.x) < 0.45 && c.center.z > -1.7)) : (c.center.z < 1.85 && c.center.x > 0.02));
      const doorGroup = mine.filter(isDoorGroup), panels = doorGroup.filter(isPanel), brace = mine.filter(isBrace);
      const leg = mine.filter(c => !isDoorGroup(c) && !isBrace(c));
      // the door: hinged along its top edge, swung down to hang open; shut, it lies where the modelled shut door is
      const shutC = oc.find(c => main ? Math.sign(c.center.x) === sx && Math.abs(c.center.x) > 0.1 : Math.abs(c.center.x) < 0.1);
      if (panels.length && shutC) {
        const dv = panels.flatMap(c => vertsOf(lg, c.tris)), sv = vertsOf(og, shutC.tris);
        const top = dv.reduce((b, v) => (v.y > b.y ? v : b), dv[0]).y;
        const hv = dv.filter(v => v.y > top - 0.03), zs = hv.map(v => v.z);
        const A = hv[zs.indexOf(Math.min(...zs))], B = hv[zs.indexOf(Math.max(...zs))];
        const at = A.clone().add(B).multiplyScalar(0.5), dir = B.clone().sub(A).normalize();
        const far = (vs) => { const r = vs.map(v => v.clone().sub(at).addScaledVector(dir, -v.clone().sub(at).dot(dir))); return r.reduce((b, v) => (v.length() > b.length() ? v : b), r[0]); };
        const fo = far(dv), fs = far(sv);
        let ang = Math.acos(THREE.MathUtils.clamp(fo.clone().normalize().dot(fs.clone().normalize()), -1, 1));
        if (new THREE.Vector3().crossVectors(fo, fs).dot(dir) < 0) ang = -ang;
        const grp = new THREE.Group(); grp.add(gMesh(panels, under)); const fit = doorGroup.filter(c => !panels.includes(c)); if (fit.length) grp.add(gMesh(fit, gearMat));
        const turn = pivotOn(model, at, dir, grp);
        gearRig.doors.push({ name: main ? `main door ${nm === 'L' ? 'left' : 'right'}` : 'nose door', turn, close: ang, shut: shutMesh(shutC), open: grp });
      }
      // the leg: one rigid fold about its solved hinge (mirrored for the right: the axis' x flipped, the turns reversed),
      // the wheel and strut twisting about the strut's own line on the way
      const m = (v) => new THREE.Vector3(sx * v[0], v[1], v[2]), sg = sx;
      const P = m(G.P), la = m(G.wheel).sub(P).normalize(), ax = m(G.axis).normalize();
      const base = new THREE.Object3D(); model.add(base);
      const pv = new THREE.Object3D(); pv.position.copy(P); pv.quaternion.setFromUnitVectors(X, ax); base.add(pv);
      const fold = new THREE.Object3D(); pv.add(fold);
      const tw = new THREE.Object3D(); tw.position.copy(P); tw.quaternion.setFromUnitVectors(X, la); model.add(tw); model.updateMatrixWorld(true); fold.attach(tw);
      const twist = new THREE.Object3D(); tw.add(twist);
      const legGrp = new THREE.Group(); const lw = leg.filter(c => wheels.includes(c)), lo = leg.filter(c => !wheels.includes(c));
      if (lo.length) legGrp.add(gMesh(lo, gearMat));
      // each wheel: a metal hub in a black tyre (the hub's vertices lie within 0.6 of its radius, the tyre's from 0.8 out)
      for (const c of lw) {
        const ax = ['x', 'y', 'z'].reduce((a, k) => (lsize(c)[k] < lsize(c)[a] ? k : a), 'x'), [k1, k2] = ['x', 'y', 'z'].filter(k => k !== ax);
        const vs = vertsOf(lg, c.tris), rr = (v) => Math.hypot(v[k1] - c.center[k1], v[k2] - c.center[k2]), R = Math.max(...vs.map(rr));
        const hub = c.tris.filter((t, i) => [0, 1, 2].every(j => rr(vs[3 * i + j]) < 0.7 * R));
        const tyre = c.tris.filter(t => !hub.includes(t));
        legGrp.add(gMesh([{ tris: tyre }], tyreMat)); if (hub.length) legGrp.add(gMesh([{ tris: hub }], gearMat));
      }
      model.add(legGrp); model.updateMatrixWorld(true); twist.attach(legGrp);
      gearRig.legs.push({ base, fold, twist, grp: legGrp, fold0: sg * G.fold * Math.PI / 180, twist0: sg * G.twist * Math.PI / 180, lift: G.lift });
      // the drag brace: cut in two at its middle; the upper half turns about its fuselage end, the lower rides the leg's
      // end, and the two meet at a knee found each frame (bending toward `pole`)
      if (brace.length) {
        const F = m(G.braceF), E0 = m(G.braceE), K0 = F.clone().add(E0).multiplyScalar(0.5), n = F.clone().sub(E0).normalize();
        const geo = geoOf(brace), pl = new THREE.Plane().setFromNormalAndCoplanarPoint(n, K0);
        const upGeo = clipGeometry(geo, pl), loGeo = clipGeometry(geo, pl.clone().negate());
        const up = new THREE.Mesh(upGeo, gearMat), low = new THREE.Mesh(loGeo, gearMat);
        for (const x of [up, low]) { x.userData.noSplit = x.userData.noBulk = true; x.matrixAutoUpdate = true; model.add(x); }
        const eL = twist.worldToLocal(model.localToWorld(E0.clone()));
        gearRig.braces.push({ up, low, F, E0, K0, a: K0.distanceTo(F), b: K0.distanceTo(E0), pole: m(G.pole).normalize(), twist, eL });
      }
    }
  }
  // ---- damage parts
  model.userData.toughness = 1.4;                   // (parts and fuselage take 1.4x the F-5's hits: weapons.js, ground.js)
  splitAirframe(model, s, REGIONS.f16n);
  model.updateMatrixWorld(true);
  // the small pieces of the airframe (rails, antennas, lights, wicks...), the pylons, the cockpit, the lights' glass:
  // each onto the part it sits on
  {
    const R = REGIONS.f16n, byPart = new Map(), midRails = {};
    const put = (k, geo, material) => { const key = k + '|' + material.uuid; if (!byPart.has(key)) byPart.set(key, { k, material, geos: [] }); byPart.get(key).geos.push(geo); };
    const partOf = (p) => { const n = classify(p, R); return model.getObjectByName('part:' + n) ? n : ''; };
    // (the static wicks off the stabilators' and the rudder's trailing edges ride their surface: they turn with it)
    const zh = (y) => L.RUD0 - L.RUD_SLANT * y, onSurf = new Map();
    for (const c of bits) {
      const { x, y, z } = c.center, t = c.tris.length < 100 && (Math.abs(x) > 1.9 && z < -6.6 && y < 1.8 ? s['stab' + side(c)]
        : Math.abs(x) < 0.05 && y > L.RUD_Y0 && y < L.RUD_Y1 && z < zh(y) - 0.2 ? s.rudder : null);
      if (t) { if (!onSurf.has(t)) onSurf.set(t, []); onSurf.get(t).push(subset(g, c.tris).toNonIndexed()); }
      else put(partOf(c.center), subset(g, c.tris).toNonIndexed(), mat);
    }
    for (const [t, geos] of onSurf) { const m = new THREE.Mesh(merge(geos), mat); m.userData.noSplit = m.userData.noBulk = true; m.name = 'wicks'; model.add(m); model.updateMatrixWorld(true); t.attach(m); }
    for (const name of ['WeaponRails', 'Cockpit', 'InstrGlass']) {
      const o = M[name], og = o.geometry;
      for (const c of pieces(og)) {
        const geo = subset(og, c.tris).toNonIndexed(), hud = name === 'InstrGlass' && Math.abs(c.center.x) < 0.1 && c.center.z > 3.6 && c.center.z < 4;
        if (name === 'Cockpit') pitColours(c, geo);
        // (the middle pylons' launch rails, under the pylons themselves: a mesh of their own a side, off with bombs, which
        // hang straight under the pylon)
        if (name === 'WeaponRails' && Math.abs(c.center.x) > 2.85 && Math.abs(c.center.x) < 3.2 && c.center.y < 1.78) { (midRails[partOf(c.center)] ||= []).push(geo); continue; }
        put(partOf(c.center), geo, hud ? hudMat : o.material);
      }
      o.removeFromParent();
    }
    for (const [k, geos] of Object.entries(midRails)) {
      const m = new THREE.Mesh(mergeGeometries(geos), under); m.name = 'midrail'; m.userData.offWith = 'bomb'; m.userData.noSplit = true;
      model.add(m); model.updateMatrixWorld(true); if (k) model.getObjectByName('part:' + k).attach(m);
    }
    // the inner (heavy) pylons, which the model doesn't have: built here, in the underside grey, only with bombs on.
    // Their top follows the wing's underside at 2.08 m out (measured from the skin, sunk 2 cm into it); a flat bottom
    // 0.28 m under the wing, a rounded front, the back tapering up to the trailing edge
    for (const sx of [1, -1]) {
      const m = new THREE.Mesh(innerPylon(), under); m.name = 'innerPylon'; m.userData.onlyWith = 'bomb'; m.userData.noSplit = true;
      m.position.x = sx * PYL_IN.x - PYL_IN.t / 2;
      model.add(m); model.updateMatrixWorld(true); model.getObjectByName('part:' + partOf(new THREE.Vector3(sx * PYL_IN.x, 1.85, -1.6)))?.attach(m);
    }
    // a bomb rack under each pylon that carries one (middle and inner), only with bombs on
    for (const [x, y, z] of [[MID_PYL.x, MID_PYL.bottom, MID_PYL.z], [PYL_IN.x, PYL_IN.bottom, PYL_IN.hang]]) for (const sx of [1, -1]) {
      const m = new THREE.Mesh(bombRack(), under); m.name = 'bombRack'; m.userData.onlyWith = 'bomb'; m.userData.noSplit = true;
      m.position.set(sx * x, y + 0.005, z);
      model.add(m); model.updateMatrixWorld(true); model.getObjectByName('part:' + partOf(new THREE.Vector3(sx * x, 1.85, z)))?.attach(m);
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
  const NOZ = new THREE.Vector3(0, NZ.y, NZ.z1);
  const CORE = { z: -6.62, r: 0.42 };    // the glowing disc: inside the petals, where the flame's liner starts; as wide as the petals there
  const CORE_T = (NZ.z0 - CORE.z) / (NZ.z0 - NZ.z1);   // (how far along the petals it sits: they narrow it with the nozzle)
  const flames = [afterburner(cfg.afterburner, { width: 2.1, length: 1.3, gain: 1.6 })];   // (a plume as broad as the nozzle)
  for (const f of flames) { f.group.position.copy(NOZ); f.group.scale.set(2.1, 2.1, 1.4); f.group.children[0].position.z = (CORE.z - NOZ.z) / 1.4; model.add(f.group); model.updateMatrixWorld(true); model.getObjectByName('part:tail')?.attach(f.group); }
  model.updateMatrixWorld(true); model.getObjectByName('part:tail')?.attach(petalMesh);
  // every surface drawn from both sides (the source is a shell of single-sided pieces: thin edges, the speedbrakes'
  // insides, the bays): back faces lit with their normal turned toward the viewer
  model.traverse(o => { if (o.isMesh && !o.material.transparent) o.material.side = THREE.DoubleSide; });
  let nozK = 0;

  // (the damage split hangs the surfaces' hinges straight onto their parts, which leaves each with its hinge's tilt as
  // its resting orientation: they're turned from that, about their own hinge axis)
  const rest = new Map(Object.values(s).map(t => [t, t.quaternion.clone()])), _q = new THREE.Quaternion(), AX = new THREE.Vector3(1, 0, 0);
  const _mInv = new THREE.Matrix4(), _e = new THREE.Vector3(), _d = new THREE.Vector3(), _p = new THREE.Vector3(), _k = new THREE.Vector3(), _u = new THREE.Vector3(), _v = new THREE.Vector3(), _w = new THREE.Vector3();
  const turn = (t, a) => { if (t) t.quaternion.copy(rest.get(t)).multiply(_q.setFromAxisAngle(AX, a)); };
  model.position.copy(CG).negate();
  const object = new THREE.Group().add(model);
  const SFc = cfg.surfaces, DEG = Math.PI / 180;
  const stabFullUp = Math.sin(SFc.stabFullAoA * DEG) * cfg.pitchStability / cfg.pitchControl;
  const stabFullDown = Math.sin(SFc.stabFullNegAoA * DEG) * cfg.pitchStability / cfg.pitchControl;
  const flaps = { le: 0, te: 0 };
  // stations: the four underwing pylons' launch rails carry long-range missiles, the wingtip rails heat seekers (fired
  // from the end of the list). Every rail slopes nose-down 3 deg (as modelled); each missile is pitched with it: under
  // a pylon right up under the rail's two bars (their underside: yF at zF, the front end), on a wingtip rail beside its
  // outer face, where the rail's two runners are (the axis between them: yAx at z 0)
  const SLOPE = 0.127 / 2.415, pitch = Math.atan(SLOPE);
  const below = (sx, x, yF, zF, z, rad) => Object.assign(body(sx * x, yF + (zF - z) * SLOPE - rad * Math.cos(pitch) - 0.003, z - rad * Math.sin(pitch)), { pitch });
  const beside = (sx, z) => Object.assign(body(sx * (4.678 + R_IR + 0.003), 1.803 - SLOPE * z, z), { pitch });
  const rails = [below(1, 3.026, 1.493, -0.454, -1.58, R_LONG), below(-1, 3.026, 1.493, -0.454, -1.58, R_LONG),
    below(1, 3.968, 1.5, -1.063, -2.19, R_LONG), below(-1, 3.968, 1.5, -1.063, -2.19, R_LONG), beside(1, -2.4), beside(-1, -2.4)];
  await addPilots(model, [{ at: [0, 2.03, 3.3], lean: 7 }]);   // (the pilot in the seat: pilot.js)
  return { gearRig, surfaces: s, leFlaps: extra, brakes, stores,   // (surfaces / leFlaps / brakes: dev probes; stores: none)
    object, model, setPaint: async () => {},
    // the flare dispensers: under the strake ends beside the nozzle, either side, throwing down and out
    flareSpots: [{ p: [0.85, 1.74, -5.3], d: [0.3, -1, -0.1] }, { p: [-0.85, 1.74, -5.3], d: [-0.3, -1, -0.1] }],
    cg: CG.clone(), nozzles: [NOZ.clone()], plumeLen: 5.5, hazeBig: 1.3,                     // (full burner: the heat haze starts past the plume)
    rails, railKinds: ['long', 'long', 'long', 'long', 'ir', 'ir'],
    // what it carries (loadout.js arm): its fixed heat seekers on the wingtip rails; a special on the four underwing
    // pylons: long-range missiles
    stations: { rails: rails.slice(4), kinds: ['ir', 'ir'],
      // (bombs: the middle pylons (their launch rails off) and the built inner ones, each hung by its lugs right under
      // the pylon: bomb.js puts its origin between the lugs, the body's top BOMB.radius above it)
      special: { long: rails.slice(0, 4),
        bomb: [[MID_PYL.x, MID_PYL.bottom, MID_PYL.z], [-MID_PYL.x, MID_PYL.bottom, MID_PYL.z], [PYL_IN.x, PYL_IN.bottom, PYL_IN.hang], [-PYL_IN.x, PYL_IN.bottom, PYL_IN.hang]]
          .map(([x, y, z]) => body(x, y + 0.005 - RACK.h - RACK.gap - BOMB.radius, z)) } },
    muzzles: [body(GUN.x, GUN.y, GUN.z), body(GUN.x, GUN.y, GUN.z)],                      // the rotary cannon, above the left strake (one port: both 'sides' fire from it)
    contacts: {
      wheels: [body(1.10, 0.05, -1.87), body(-1.10, 0.05, -1.87), body(0, 0.05, 2.16)],
      airframe: [[body(0, 1.95, 7.3), 'nose'], [body(0, 0.85, 1.0)], [body(0, 0.75, -2.5)], [body(0, 1.5, -6.2)], [body(0, 1.88, -7.0), 'tail'], [body(0, 3.0, 3.0), 'canopy'],
        [body(0, 5.0, -7.3), 'fin'], [body(4.5, 1.95, -3.0), 'wingOuterL'], [body(-4.5, 1.95, -3.0), 'wingOuterR'], [body(2.6, 1.7, -6.6), 'stabL'], [body(-2.6, 1.7, -6.6), 'stabR']],
      wreck: [[body(0, 1.95, 7.3), 'nose'], [body(0, 1.4, 4.0)], [body(0, 0.85, 1.0)], [body(0, 0.75, -2.5)], [body(0, 1.5, -6.2)], [body(0, 1.88, -7.0), 'tail'], [body(0, 2.8, -4.0)],
        [body(0, 3.0, 3.0)], [body(0, 5.0, -7.3), 'fin'], [body(4.5, 1.95, -3.0), 'wingOuterL'], [body(-4.5, 1.95, -3.0), 'wingOuterR'],
        [body(2.2, 1.96, -2.0), 'wingInnerL'], [body(-2.2, 1.96, -2.0), 'wingInnerR'], [body(2.6, 1.7, -6.6), 'stabL'], [body(-2.6, 1.7, -6.6), 'stabR']],
    },
    // where the effects come from (model space): wing vapour over the wing, vortices off the wingtip rails, the collar, the contrail
    fx: { wing: { x0: 1.5, x1: 4.3, y: 2.02, le: (x) => L.LE0 - L.LE_SWEEP * x, chord: 1.6, outerX: OX, amount: 1, span: 0.6, peel: 0.16 },
      // (the forebody strakes' outer edge, front to back: their own dense stream, back over the wing root)
      lerx: { pts: [[0.68, 1.96, 4.0], [0.79, 1.97, 3.0], [0.98, 1.98, 2.0], [1.12, 1.98, 1.5], [1.3, 1.99, 1.0], [1.37, 2.0, 0.5]], rate: 150, len: 3.0, peel: 0.06 }, tips: [[4.6, 1.93, -3.6], [-4.6, 1.93, -3.6]],
      collar: { y: 2.2, z0: 1.8 }, contrail: [0, NZ.y, -7.3] },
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
      const sv = THREE.MathUtils.clamp(sp, -1, 1) * (sp > 0 ? SF.stabUp : SF.stabDown);
      const sr = (SF.stabRoll ?? 4) * i.roll;
      turn(s.stabL, THREE.MathUtils.clamp(sv - sr, -SF.stabDown, SF.stabUp) * DEG);
      turn(s.stabR, THREE.MathUtils.clamp(sv + sr, -SF.stabDown, SF.stabUp) * DEG);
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
      // gear: the doors open first, then the legs come down (the reverse going up)
      const gk = V.active ? (V.gear ?? 1) : (acReal.gear || 0);
      const doorK = THREE.MathUtils.smoothstep(gk, 0, 0.15), legK = THREE.MathUtils.smoothstep(gk, 0.15, 0.85), up = 1 - legK;
      for (const l of gearRig.legs) {
        l.fold.rotation.x = up * l.fold0; l.twist.rotation.x = up * l.twist0; l.base.position.y = up * l.lift;
        l.base.visible = gk > 0.002;
      }
      if (gearRig.braces.length) {
        model.updateMatrixWorld(true); _mInv.copy(model.matrixWorld).invert();
        for (const br of gearRig.braces) {
          const E = _e.copy(br.eL).applyMatrix4(br.twist.matrixWorld).applyMatrix4(_mInv);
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
      }
      for (const d of gearRig.doors) {
        d.turn.rotation.x = d.close * (1 - doorK);
        const shut = doorK < 0.002; d.open.visible = !shut; d.shut.visible = shut;   // (shut: the modelled shut door)
      }
      for (const b of brakes) b.t.rotation.x = b.up * (ac.airbrake || 0) * 60 * DEG;
      canopy.rotation.x = (V.active ? V.canopy || 0 : acReal.canopy || 0) * 35 * DEG;
      const ab = THREE.MathUtils.clamp(((ac.engine ?? 0) - 1) / 0.1, 0, 1), mil = THREE.MathUtils.clamp(ac.engine ?? 0, 0, 1);
      for (const f of flames) f.update(mil, ab, time);
      // the nozzle: wide open at idle and in burner, closed well down at full dry power (moving over about a second)
      const want = 0.06 - 0.38 * mil + 0.50 * ab;   // (idle ~+6 %: wide open, as on the real engine; dry full power ~-32 %, full burner ~+18 %: opened past the exit as modelled)
      nozK += THREE.MathUtils.clamp(want - nozK, -0.012, 0.012);
      petalsTo(nozK);
      for (const f of flames) { const sc = 2.1 * (1 + 0.85 * nozK); f.group.scale.x = f.group.scale.y = sc; f.group.children[0].scale.setScalar(CORE.r * (1 + nozK * CORE_T) / (0.198 * sc)); }   // (the disc as wide as the petals round it)
    },
  };
}
