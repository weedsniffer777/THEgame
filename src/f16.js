import * as THREE from 'three';
import { loadGltfJson } from './gltf.js';
import { splitAirframe, REGIONS, classify } from './damage.js';
import { tagTextures } from './paint.js';
import { viewerAnim, clipGeometry, afterburner } from './jet.js';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { pieces, subset, pivotOn, ragged } from './rig.js';

// The F-16 ("F16 UAE" by Vojkan, CC-BY 4.0; converted and repainted by tools/model/f16_uae.py and
// tools/paint/f16_paint.py, already in metres and in real proportions). Same interface as loadJet (jet.js).
// The source's exterior is one mesh of many pieces: the skin (fuselage and wings, every control surface welded in),
// the fin (the rudder welded in), the stabilators, the nozzle's petals, the gear (down, its doors open), pylons and
// rails, and the stores it was shown with (missiles, wing and centreline tanks: taken off here, kept aside in
// jet.stores). The surfaces are cut out along lines set here (and painted as panel lines on the skin by the paint
// tool, from the same numbers) and hung on hinges. Separate meshes: the canopy (glass fore and aft, its frame), the
// cockpit, static wicks on the stabilators.
// Model space: +Z nose, +Y up, +X left wing (wheels on y = 0).
const CG = new THREE.Vector3(0, 2.1, -1.15);   // (ahead of the main wheels at z -1.73: it sits on its nose wheel)
const body = (x, y, z) => new THREE.Vector3(x, y, z).sub(CG);
const R_LONG = 0.089;   // its long-range missile (missiles.js aim120): its body's radius (m)
const GUN = { x: 0.72, y: 2.28, z: 1.7 };
// The receptacle's guide marking (the T and the oval behind it on the spine) is cut into the source mesh like a panel
// line; on the real jet it's paint. Every vertex there lying below the spine's surface (a smooth fit through the ones
// that aren't: groove floors are ~2-4 cm down) is lifted onto it, with the surface's normal: flat, and painted white
// by tools/paint/f16_paint.py (the same box: MARK there).
const MARK = { x: 0.24, z0: -1.37, z1: -0.235, y: 2.4 };
function flattenMarking(geo) {
  const P = geo.attributes.position, N = geo.attributes.normal, idx = [];
  for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), z = P.getZ(i); if (Math.abs(x) < MARK.x && z > MARK.z0 && z < MARK.z1 && y > MARK.y) idx.push(i); }
  if (idx.length < 10) return;
  // y = c0 + c1 x + c2 z + c3 x^2 + c4 z^2 + c5 xz, refitted on the points at or above it
  const row = (i) => { const x = P.getX(i), z = P.getZ(i); return [1, x, z, x * x, z * z, x * z]; };
  let keep = idx, c = null;
  for (let it = 0; it < 8; it++) {
    const A = Array.from({ length: 6 }, () => new Float64Array(6)), bv = new Float64Array(6);
    for (const i of keep) { const r = row(i), y = P.getY(i); for (let a = 0; a < 6; a++) { bv[a] += r[a] * y; for (let b = 0; b < 6; b++) A[a][b] += r[a] * r[b]; } }
    c = solve6(A, bv); if (!c) return;
    keep = idx.filter(i => P.getY(i) - row(i).reduce((s, v, k) => s + v * c[k], 0) > -0.002);
  }
  const n = new THREE.Vector3();
  for (const i of idx) {
    const x = P.getX(i), z = P.getZ(i), f = row(i).reduce((s, v, k) => s + v * c[k], 0);
    if (P.getY(i) - f > -0.008) continue;
    P.setY(i, f);
    n.set(-(c[1] + 2 * c[3] * x + c[5] * z), 1, -(c[2] + 2 * c[4] * z + c[5] * x)).normalize(); N?.setXYZ(i, n.x, n.y, n.z);
  }
  P.needsUpdate = true; if (N) N.needsUpdate = true; geo.computeBoundingBox(); geo.computeBoundingSphere();
}
function solve6(A, b) {   // (Gaussian elimination with partial pivoting)
  const n = 6, M = A.map((r, i) => [...r, b[i]]);
  for (let k = 0; k < n; k++) {
    let p = k; for (let i = k + 1; i < n; i++) if (Math.abs(M[i][k]) > Math.abs(M[p][k])) p = i;
    if (Math.abs(M[p][k]) < 1e-12) return null; [M[k], M[p]] = [M[p], M[k]];
    for (let i = k + 1; i < n; i++) { const f = M[i][k] / M[k][k]; for (let j = k; j <= n; j++) M[i][j] -= f * M[k][j]; }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) { let s = M[i][n]; for (let j = i + 1; j < n; j++) s -= M[i][j] * x[j]; x[i] = s / M[i][i]; }
  return x;
}   // the cannon's muzzle, above the left strake (the paint's port is drawn there too)
REGIONS.f16 = { jag: 0.18, jagWings: true, noseZ: 4.9, tail: { z: -6.2 }, stab: { x: 0.98, y: 1.5, z: -4.7, yMax: 2.4 }, fin: { y: 2.62, z: -4.6 },
  outer: { x: 3.0, y: 2.45, z0: -4.4, z1: 1.2 }, inner: { x: 1.36, y: 2.4, z0: -4.4, z1: 1.4 } };
// the lines the surfaces are cut along (model space, at |x| or y); the paint tool draws its panel lines from these too
// wing: leading edge z = LE0 - LE_SWEEP * |x| (straight, root to tip; measured off the mesh), trailing edge z = TE (unswept)
// leading-edge flaps: hinge z = LEF0 - LEF_SWEEP * |x|, on the source's own flap line (0.86 m of chord at the root, 0.29 m at the tip)
// flaperons: hinge z = FLAP0 - FLAP_SLANT * |x|, from the root out to FLAP_X1 (0.80 m of chord at the root, 0.45 at the end)
// rudder: hinge z = RUD0 - RUD_SLANT * y, between RUD_Y0 and RUD_Y1
export const F16_LINES = { LE0: 1.566, LE_SWEEP: 0.871, TE: -3.78, LEF0: 0.461, LEF_SWEEP: 0.696, LEF_X0: 1.41, LEF_X1: 4.69,
  FLAP0: -2.764, FLAP_SLANT: 0.154, FLAP_X0: 1.40, FLAP_X1: 3.67, RUD0: -3.982, RUD_SLANT: 0.678, RUD_Y0: 3.05, RUD_Y1: 4.82,
  BRK_Z: -6.06, BRK_X0: 0.62, BRK_X1: 1.08 };
const L = F16_LINES;

// a plane keeping v[axis] * sign >= at * sign
// the doors' shut poses set by hand (the cinematic camera's door box; a door not listed keeps its fitted pose)
const DOOR_TUNE = {
  'nose door': { angle: 88.58, x: 9, y: 0, z: 1, rx: 2, ry: -0.9, rz: 1 },
  'main door left': { angle: 88.58, x: -0.3, y: -0.3, z: 2.5, rx: 2.5, ry: -0.5, rz: -0.5 },
  'main door right': { angle: 88.58, x: 1.6, y: 1.6, z: 2.1, rx: 0, ry: 1, rz: 0 },
};
const DOOR_KEY = 'thegame.doortune.f16';
const _dq = new THREE.Quaternion(), _de = new THREE.Euler(), _dv = new THREE.Vector3();
const keep = (axis, at, sign = 1) => { const n = new THREE.Vector3(); n[axis] = sign; return new THREE.Plane(n, -sign * at); };
const merge = (list) => { const l = list.filter(x => x.attributes.position.count); return l.length > 1 ? mergeGeometries(l) : l[0] || list[0]; };
// what of a (non-indexed) geometry lies inside all the planes, and the rest
function cutOut(geo, planes) {
  let inside = geo; const rest = [];
  for (const pl of planes) { rest.push(clipGeometry(inside, pl.clone().negate())); inside = clipGeometry(inside, pl); }
  return [inside, merge(rest)];
}
const _fa = new THREE.Vector3();
const normsOf = (g, tris) => { const n = g.attributes.normal, idx = g.index.array, out = []; for (const t of tris) for (let k = 0; k < 3; k++) out.push(new THREE.Vector3().fromBufferAttribute(n, idx[3 * t + k])); return out; };
const vertsOf = (g, tris) => { const pos = g.attributes.position, idx = g.index.array, out = []; for (const t of tris) for (let k = 0; k < 3; k++) out.push(new THREE.Vector3().fromBufferAttribute(pos, idx[3 * t + k])); return out; };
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
// a (non-indexed) geometry's triangles: those facing up (or, standing, above y0) and those facing down
function bySide(geo, y0) {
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
}

export async function loadF16(url, cfg) {
  const gltf = await loadGltfJson(url);
  tagTextures(gltf);
  const model = new THREE.Group();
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
  const hull = M.Exterior_ExteriorShader_0, mat = hull.material;
  for (const o of all) if (o !== hull) o.userData.noSplit = true;
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x14110a, metalness: 0, roughness: 0.03, transparent: true, opacity: 0.3, envMapIntensity: 2.2, depthWrite: false });
  for (const n of ['Screen_GlassShader_0', 'Exterior_GlassShader_0']) if (M[n]) M[n].material = glassMat;

  flattenMarking(hull.geometry);
  const g = hull.geometry, comps = pieces(g).sort((a, b) => b.tris.length - a.tris.length);
  const skin = comps[0], s = {}, extra = [];
  let bits = comps.slice(1);
  const side = (c) => c.center.x > 0 ? 'L' : 'R';
  const size = (c) => c.box.getSize(new THREE.Vector3());
  const bitMesh = (c, m = mat) => { const ms = new THREE.Mesh(subset(g, c.tris), m); ms.userData.noSplit = ms.userData.noBulk = true; return ms; };
  const ride = (m, turn) => { model.add(m); model.updateMatrixWorld(true); turn.attach(m); };
  const drop = (list) => { bits = bits.filter(c => !list.includes(c)); };

  // ---- the stores it came with (missiles with their fins, the wing and centreline tanks): off, kept aside. Each
  // store's body is a long piece hanging clear of the airframe; whatever lies wholly within its reach goes with it,
  // except the pylons and rails it hangs from
  const stores = new THREE.Group(); stores.name = 'stores';
  const addBits = [], longAt = {};   // (airframe pieces made here, onto their parts with the rest; the long-range missiles' stations)
  {
    const bodies = bits.filter(c => { const d = size(c); return c.tris.length >= 200 && ((d.z > 2.4 && d.x >= 0.08 && d.x < 0.3 && Math.abs(c.center.x) > 2) || (d.z > 3 && d.x >= 0.45 && d.x < 1.0 && c.box.max.y < 1.8)); });   // (solid: not the rails, long and thin too)
    const gone = new Set(bodies);
    for (const b of bodies) {
      const tank = size(b).x >= 0.45, zone = b.box.clone();
      zone.min.x -= tank ? 0.15 : 0.32; zone.max.x += tank ? 0.15 : 0.32; zone.min.y -= tank ? 0.05 : 0.32; zone.max.y += tank ? 0.05 : 0.32; zone.min.z -= tank ? 0.12 : 0.6; zone.max.z += tank ? 0.12 : 0.6;   // (a missile's tail and nozzle reach past its body)
      for (const c of bits) {
        if (gone.has(c) || c.tris.length > 3000 || !zone.containsBox(c.box)) continue;
        const d = size(c), pylon = (d.x < 0.25 && d.z > 0.8 && c.box.max.y > b.box.max.y - 0.1) || c.box.max.y >= b.box.max.y + 0.3;   // (pylons, launch rails, the wingtip rails: long, thin, up at the store's top or above)
        if (!pylon) gone.add(c);
      }
    }
    // the long-range missiles' stations, from how the source hung its own: on each outer pylon its missile lay along
    // the launch rail under it (pitched nose-down with the rail); ours takes that line, its top where the source's top
    // was. The middle pylons had no rail (the source hung a bigger store there): each gets a copy of its side's outer
    // rail, turned level with the pylon's underside and pressed into it (its front just ahead of the pylon's nose), and its missile hangs from the copy as the
    // outer one hangs from the original
    const fit = (vs) => { const n = vs.length, mz = vs.reduce((a, v) => a + v.z, 0) / n, my = vs.reduce((a, v) => a + v.y, 0) / n; let sz = 0, szy = 0; for (const v of vs) { sz += (v.z - mz) ** 2; szy += (v.z - mz) * (v.y - my); } const b = szy / sz; return { b, a: my - b * mz, at: (z) => my + b * (z - mz) }; };   // (y along z: least squares)
    const halves = (vs) => { const m = fit(vs); return { top: vs.filter(v => v.y > m.at(v.z)), bot: vs.filter(v => v.y <= m.at(v.z)) }; };
    for (const sx of [1, -1]) {
      const near = (x, c) => Math.abs(c.center.x - sx * x) < 0.15;
      const srcM = bodies.find(c => near(4.0, c) && size(c).x < 0.3);
      const rail = bits.find(c => !gone.has(c) && near(4.0, c) && size(c).z > 2 && c.box.max.y < 1.9);
      const pyl = bits.find(c => !gone.has(c) && near(2.95, c) && size(c).z > 1.5 && c.box.min.y < 1.75);
      if (!srcM || !rail || !pyl) { console.warn('f16: long-range stations not found', sx); continue; }
      const zc = srcM.center.z;   // (the missile's middle: where the source's was, along the jet)
      // the copy of the rail, turned (about x, at its top's front end) from its top's slope onto the pylon's underside's
      const rv = vertsOf(g, rail.tris), rTop = fit(halves(rv).top), pBot = fit(halves(vertsOf(g, pyl.tris)).bot);
      const turn = Math.atan(rTop.b) - Math.atan(pBot.b);
      const z0 = rail.box.max.z, pivot = new THREE.Vector3(rail.center.x, rTop.at(z0), z0);
      // (it's longer than the pylon: its front tucked in just ahead of the foot of the pylon's sloped nose, the rest
      // overhanging behind, under the missile's tail fins; centred, its nose stood out alone ahead of the pylon)
      const pv = vertsOf(g, pyl.tris), foot = Math.max(...pv.filter(v => v.y < pBot.at(v.z) + 0.02).map(v => v.z));
      const dz = foot + 0.12 - rail.box.max.z;
      const T = new THREE.Matrix4().makeTranslation(pyl.center.x - pivot.x, pBot.at(z0 + dz) + 0.006 - pivot.y, dz)   // (6 mm up into the pylon: no seam)
        .multiply(new THREE.Matrix4().makeTranslation(pivot.x, pivot.y, pivot.z)).multiply(new THREE.Matrix4().makeRotationX(turn)).multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
      const copy = subset(g, rail.tris).toNonIndexed().applyMatrix4(T);
      addBits.push({ center: pyl.center.clone(), geo: copy });
      // each missile right up under its rail, nose-down with it: along the rail's long straight underside (the longest
      // edge of the underside's lower hull; the short, deeper shoe at the rail's front sinks into the missile's top, out of sight)
      const under = (vs, z) => {
        const pts = vs.map(v => [v.z, v.y]).sort((a, b) => a[0] - b[0]), h = [];
        for (const q of pts) { while (h.length > 1 && (h[h.length - 1][0] - h[h.length - 2][0]) * (q[1] - h[h.length - 2][1]) - (h[h.length - 1][1] - h[h.length - 2][1]) * (q[0] - h[h.length - 2][0]) <= 0) h.pop(); h.push(q); }
        let k = 1; for (let i = 2; i < h.length; i++) if (h[i][0] - h[i - 1][0] > h[k][0] - h[k - 1][0]) k = i;   // (its longest edge: the rail's long straight underside)
        const [p0, p1] = [h[k - 1], h[k]], b = (p1[1] - p0[1]) / (p1[0] - p0[0]);
        const c = new THREE.Vector3(0, p0[1] + b * (z - p0[0]), z).addScaledVector(new THREE.Vector3(0, -1, b).normalize(), R_LONG + 0.004);
        return Object.assign(c.sub(CG), { pitch: Math.atan2(-b, 1) });
      };
      longAt['out' + sx] = Object.assign(under(halves(rv).bot, zc), { x: rail.center.x });
      longAt['mid' + sx] = Object.assign(under(halves(rv).bot.map(v => v.clone().applyMatrix4(T)), zc + dz), { x: pyl.center.x });
      for (const k of ['out' + sx, 'mid' + sx]) longAt[k].x = longAt[k].x - CG.x;
    }
    for (const c of gone) stores.add(bitMesh(c));
    drop([...gone]);
  }
  // ---- stabilators (pieces of their own): turning about a line across the jet at the pivot, along their anhedral;
  // the static wicks on their trailing edges (their own mesh) go with them
  const wicks = M.Exterior_lambert2_0 ? pieces(M.Exterior_lambert2_0.geometry.index ? M.Exterior_lambert2_0.geometry : M.Exterior_lambert2_0.geometry.toNonIndexed()) : [];
  for (const c of bits.filter(c => Math.abs(c.center.x) > 1.3 && c.center.z < -4.5 && c.center.y > 1.6 && c.center.y < 2.3 && size(c).x > 1.2)) {
    const vs = vertsOf(g, c.tris), sx = Math.sign(c.center.x);
    // (height against span: a line fitted through its vertices)
    const n = vs.length, mx = vs.reduce((t, v) => t + Math.abs(v.x), 0) / n, my = vs.reduce((t, v) => t + v.y, 0) / n;
    const b = vs.reduce((t, v) => t + (Math.abs(v.x) - mx) * (v.y - my), 0) / vs.reduce((t, v) => t + (Math.abs(v.x) - mx) ** 2, 0);
    const x0 = Math.min(Math.abs(c.box.min.x), Math.abs(c.box.max.x));
    const at = new THREE.Vector3(sx * x0, my + b * (x0 - mx), -5.9), axis = new THREE.Vector3(1, sx * b, 0).normalize();
    s['stab' + side(c)] = pivotOn(model, at, axis, bitMesh(c));
    drop([c]);
    const wg = M.Exterior_lambert2_0?.geometry;
    for (const w of wicks) if (Math.sign(w.center.x) === sx) { const wm = new THREE.Mesh(subset(wg.index ? wg : wg.toNonIndexed(), w.tris), M.Exterior_lambert2_0.material); wm.userData.noSplit = wm.userData.noBulk = true; ride(wm, s['stab' + side(c)]); }
  }
  M.Exterior_lambert2_0?.removeFromParent();

  // ---- the nozzle's petals (pieces of their own round the exit): they open and close with the throttle (petalsTo)
  const NZ = { y: 2.0, z0: -6.64, z1: -7.43 };
  const petals = bits.filter(c => { const r = Math.hypot(c.center.x, c.center.y - NZ.y); return c.box.min.z > -7.5 && c.box.max.z < -6.55 && c.box.min.z < -7.2 && r > 0.2 && r < 0.7 && c.tris.length < 300; });
  drop(petals);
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
  // a door's shut angle about its hinge: the one that brings its free edge (the vertices furthest from the hinge) onto
  // the skin round its opening, so it closes flush (searched coarse, then fine; the door's own place in the skin,
  // where it hangs open, doesn't count)
  const skinAll = vertsOf(g, skin.tris), skinN = normsOf(g, skin.tris);
  const flushAngle = (verts, at, dir, norms = null) => {
    const rad = (v) => _fa.copy(v).sub(at).addScaledVector(dir, -_fa.copy(v).sub(at).dot(dir)).length();
    const rMax = Math.max(...verts.map(rad));
    // its outline (the edges only one triangle uses: verts come three to a triangle), away from the hinge: all of it
    // should lie on the opening's rim when shut, not just the far edge
    const key = (v) => `${Math.round(v.x * 500)},${Math.round(v.y * 500)},${Math.round(v.z * 500)}`, cnt = new Map();
    for (let t = 0; t + 2 < verts.length; t += 3) for (let e = 0; e < 3; e++) { const a = key(verts[t + e]), b = key(verts[t + (e + 1) % 3]), k = a < b ? a + '|' + b : b + '|' + a; cnt.set(k, (cnt.get(k) || 0) + 1); }
    const edgeV = new Map();
    for (let t = 0; t + 2 < verts.length; t += 3) for (let e = 0; e < 3; e++) { const A = verts[t + e], B = verts[t + (e + 1) % 3], a = key(A), b = key(B); if (cnt.get(a < b ? a + '|' + b : b + '|' + a) === 1) { edgeV.set(a, A); edgeV.set(b, B); } }
    const nOf = new Map(); if (norms) verts.forEach((v, i) => nOf.set(v, norms[i]));
    let free = [...edgeV.values()].filter(v => rad(v) > Math.min(0.04, rMax * 0.2));
    if (free.length < 6) free = verts.filter(v => rad(v) > rMax * 0.85);   // (a closed shell: its far edge)
    const box = new THREE.Box3().setFromPoints(verts).expandByScalar(rMax + 0.1);
    const keep = skinAll.map((p, i) => i).filter(i => box.containsPoint(skinAll[i]) && !verts.some(v => v.distanceToSquared(skinAll[i]) < 1e-4));
    const pts = keep.map(i => skinAll[i]), pn = keep.map(i => skinN[i]);
    // (scored by how far its outline lies from the skin, and, where it meets it, how differently the two face: a door
    // tipped in or out of line with the skin round it reads as a dent)
    // (each angle also gets the small shift (a few cm at most) that best lays the turned outline onto the rim: the
    // hinge line taken from the door's top edge needn't be exactly where it pivots)
    const q = new THREE.Quaternion(), w = new THREE.Vector3(), wn = new THREE.Vector3(), sh = new THREE.Vector3(), acc = new THREE.Vector3();
    const near = (p) => { let m = 1e9, mi = 0; for (let k = 0; k < pts.length; k++) { const d = p.distanceToSquared(pts[k]); if (d < m) { m = d; mi = k; } } return [Math.sqrt(m), mi]; };
    const score = (a, out) => { q.setFromAxisAngle(dir, a * Math.PI / 180); sh.set(0, 0, 0);
      for (let it = 0; it < 3; it++) {
        acc.set(0, 0, 0);
        for (const v of free) { w.copy(v).sub(at).applyQuaternion(q).add(at).add(sh); const [, mi] = near(w); acc.add(pts[mi]).sub(w); }
        sh.addScaledVector(acc, 1 / free.length); if (sh.length() > 0.06) sh.setLength(0.06);
      }
      let s = 0;
      for (const v of free) { w.copy(v).sub(at).applyQuaternion(q).add(at).add(sh); const [d, mi] = near(w);
        s += d; const vn = nOf.get(v); if (vn) s += 0.04 * (1 - Math.abs(wn.copy(vn).applyQuaternion(q).dot(pn[mi]))); }
      if (out) out.copy(sh);
      // (a door shuts inward, over its bay: its free edge ends up nearer the centreline than its hinge; anything else
      // is a false fit on some other edge nearby, like the intake's lip)
      let fx = 0; for (const v of free) fx += Math.abs(w.copy(v).sub(at).applyQuaternion(q).add(at).x); fx /= free.length;
      if (fx > Math.abs(at.x) - 0.02) s += 1e3 * free.length;
      return s / free.length; };
    let best = 0, bs = 1e9;
    for (let a = -178; a <= 178; a += 2) { const sc = score(a); if (sc < bs) { bs = sc; best = a; } }
    for (let a = best - 2; a <= best + 2; a += 0.25) { const sc = score(a); if (sc < bs) { bs = sc; best = a; } }
    const shift = new THREE.Vector3(); score(best, shift);
    return { close: best * Math.PI / 180, shift };
  };
  // a door's last fit, as a shape it takes on as it shuts (a morph target, full when shut): shut, every point of its
  // outline is moved onto the nearest skin (closing any gap, in or out), and the inside follows smoothly (each point by
  // the outline's moves, weighted by nearness), so it lies flush with the skin all round
  const fitMorph = (mesh, at, dir, fit) => {
    if (mesh.geometry.index) mesh.geometry = mesh.geometry.toNonIndexed();
    const geo = mesh.geometry, pa = geo.attributes.position, n = pa.count;
    const q = new THREE.Quaternion().setFromAxisAngle(dir, fit.close), qi = q.clone().invert();
    const V = [], C = [];
    for (let i = 0; i < n; i++) { const v = new THREE.Vector3().fromBufferAttribute(pa, i); V.push(v); C.push(v.clone().sub(at).applyQuaternion(q).add(at).add(fit.shift)); }
    const key = (v) => `${Math.round(v.x * 500)},${Math.round(v.y * 500)},${Math.round(v.z * 500)}`, cnt = new Map();
    for (let t = 0; t + 2 < n; t += 3) for (let e = 0; e < 3; e++) { const a = key(V[t + e]), b = key(V[t + (e + 1) % 3]), k = a < b ? a + '|' + b : b + '|' + a; cnt.set(k, (cnt.get(k) || 0) + 1); }
    const edge = new Set();
    for (let t = 0; t + 2 < n; t += 3) for (let e = 0; e < 3; e++) { const a = key(V[t + e]), b = key(V[t + (e + 1) % 3]); if (cnt.get(a < b ? a + '|' + b : b + '|' + a) === 1) { edge.add(t + e); edge.add(t + (e + 1) % 3); } }
    const solid = !edge.size;   // (a closed panel, a solid door: its rim is whatever of it lands near the skin, below)
    // the skin round it: its triangles near the shut door (not the door's own place in the skin, if it was welded in)
    const box = new THREE.Box3().setFromPoints(C).expandByScalar(0.12), own = new Set(V.map(key)), tris = [], idx = g.index.array, gp = g.attributes.position;
    for (const t of skin.tris) {
      const a = new THREE.Vector3().fromBufferAttribute(gp, idx[3 * t]), b = new THREE.Vector3().fromBufferAttribute(gp, idx[3 * t + 1]), c = new THREE.Vector3().fromBufferAttribute(gp, idx[3 * t + 2]);
      if (!box.containsPoint(a) && !box.containsPoint(b) && !box.containsPoint(c)) continue;
      if (own.has(key(a)) && own.has(key(b)) && own.has(key(c))) continue;
      tris.push(new THREE.Triangle(a, b, c));
    }
    if (!tris.length) return null;
    const cp = new THREE.Vector3(), best = new THREE.Vector3(), moves = [];
    const rim = solid ? [...Array(n).keys()] : [...edge], reach = solid ? 0.05 : 0.08;
    for (const i of rim) { let m = 1e9; for (const T of tris) { T.closestPointToPoint(C[i], cp); const d = cp.distanceToSquared(C[i]); if (d < m) { m = d; best.copy(cp); } } if (m < reach * reach) moves.push([C[i], best.clone().sub(C[i])]); }
    if (!moves.length) return null;
    const delta = new Float32Array(n * 3), mv = new THREE.Vector3(), w = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      mv.set(0, 0, 0); let ws = 0;
      for (const [p, d] of moves) { const k = 1 / (p.distanceToSquared(C[i]) + 1e-5); mv.addScaledVector(d, k); ws += k; }
      mv.divideScalar(ws);
      // (back into the door's own, open-pose space: what it must be so that, turned shut, it lands there)
      w.copy(C[i]).add(mv).sub(fit.shift).sub(at).applyQuaternion(qi).add(at).sub(V[i]);
      delta[3 * i] = w.x; delta[3 * i + 1] = w.y; delta[3 * i + 2] = w.z;
    }
    geo.morphAttributes.position = [new THREE.BufferAttribute(delta, 3)]; geo.morphTargetsRelative = true; mesh.updateMorphTargets();
    return Math.max(...moves.map(([, d]) => d.length()));
  };
  // a door's shut pose, fitted exactly: its outline (the edges only one of its triangles uses) brought onto the rim of
  // its hole in the skin (the skin's own open edges round there) by a rigid fit (ICP: nearest rim point for each
  // outline point, best rotation and shift for those, repeated), started from the hinge search above; the fit's
  // screw axis is then the real hinge (where the door meets the hull), its angle the shut angle, and what's left
  // along the axis a slide. Returns null when there's no rim to fit to (the hinge search stands).
  const skinRim = (() => {
    const pa = g.attributes.position, idx = g.index.array, key = (i) => { const v = new THREE.Vector3().fromBufferAttribute(pa, i); return `${Math.round(v.x * 500)},${Math.round(v.y * 500)},${Math.round(v.z * 500)}`; };
    const cnt = new Map(), first = new Map();
    for (const t of skin.tris) for (let e = 0; e < 3; e++) { const a = idx[3 * t + e], b = idx[3 * t + (e + 1) % 3], ka = key(a), kb = key(b), k = ka < kb ? ka + '|' + kb : kb + '|' + ka; cnt.set(k, (cnt.get(k) || 0) + 1); if (!first.has(k)) first.set(k, [a, b]); }
    const pts = [];
    for (const [k, n] of cnt) if (n === 1) { const [a, b] = first.get(k), A = new THREE.Vector3().fromBufferAttribute(pa, a), B = new THREE.Vector3().fromBufferAttribute(pa, b); for (let s2 = 0; s2 <= 4; s2++) pts.push(A.clone().lerp(B, s2 / 4)); }
    return pts;
  })();
  const fitHinge = (verts0, at, dir, fit, dbg = {}) => {
    // (a closed door (an outer and an inner skin): its outer face alone, the side facing away from the fuselage)
    const c0 = verts0.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(verts0.length), awayV = new THREE.Vector3(c0.x, c0.y - 1.9, 0).normalize();
    let verts = [];
    for (let t = 0; t + 2 < verts0.length; t += 3) { const n = new THREE.Vector3().crossVectors(verts0[t + 1].clone().sub(verts0[t]), verts0[t + 2].clone().sub(verts0[t])); if (n.dot(awayV) > 0) verts.push(verts0[t], verts0[t + 1], verts0[t + 2]); }
    const key = (v) => `${Math.round(v.x * 500)},${Math.round(v.y * 500)},${Math.round(v.z * 500)}`, cnt = new Map();
    for (let t = 0; t + 2 < verts.length; t += 3) for (let e = 0; e < 3; e++) { const a = key(verts[t + e]), b = key(verts[t + (e + 1) % 3]), k = a < b ? a + '|' + b : b + '|' + a; cnt.set(k, (cnt.get(k) || 0) + 1); }
    const outline = [];
    for (let t = 0; t + 2 < verts.length; t += 3) for (let e = 0; e < 3; e++) { const A = verts[t + e], B = verts[t + (e + 1) % 3], a = key(A), b = key(B); if (cnt.get(a < b ? a + '|' + b : b + '|' + a) === 1) for (let s2 = 0; s2 < 3; s2++) outline.push(A.clone().lerp(B, s2 / 3)); }
    dbg.outline = outline.length; if (outline.length < 12) return null;
    // start: the hinge search's pose
    const q0 = new THREE.Quaternion().setFromAxisAngle(dir, fit.close);
    const M = new THREE.Matrix4().makeTranslation(-at.x, -at.y, -at.z).premultiply(new THREE.Matrix4().makeRotationFromQuaternion(q0)).premultiply(new THREE.Matrix4().makeTranslation(at.x + fit.shift.x, at.y + fit.shift.y, at.z + fit.shift.z));
    const start = outline.map(v => v.clone().applyMatrix4(M)), box = new THREE.Box3().setFromPoints(start).expandByScalar(0.35);
    const rim = skinRim.filter(p => box.containsPoint(p));
    dbg.rim = rim.length; dbg.rimAll = skinRim.length;
    let near;
    if (rim.length >= 12) near = (p) => { let m = 1e9, b = null; for (const r of rim) { const d = r.distanceToSquared(p); if (d < m) { m = d; b = r; } } return [b, Math.sqrt(m)]; };
    else {
      // no hole to fit to (a door cut out of the skin): its whole outer face laid onto the skin surface round it
      const own = new Set(verts0.map(key)), idx = g.index.array, gp = g.attributes.position, tris = [];
      for (const t of skin.tris) {
        const A = new THREE.Vector3().fromBufferAttribute(gp, idx[3 * t]), B = new THREE.Vector3().fromBufferAttribute(gp, idx[3 * t + 1]), C = new THREE.Vector3().fromBufferAttribute(gp, idx[3 * t + 2]);
        if (!box.containsPoint(A) && !box.containsPoint(B) && !box.containsPoint(C)) continue;
        if (own.has(key(A)) || own.has(key(B)) || own.has(key(C))) continue;
        tris.push(new THREE.Triangle(A, B, C));
      }
      dbg.tris = tris.length; if (tris.length < 6) return null;
      outline.length = 0; for (const v of verts) outline.push(v);
      const cp = new THREE.Vector3();
      near = (p) => { let m = 1e9, b = new THREE.Vector3(); for (const T of tris) { T.closestPointToPoint(p, cp); const d = cp.distanceToSquared(p); if (d < m) { m = d; b.copy(cp); } } return [b, Math.sqrt(m)]; };
    }
    let T = M.clone(), err = 0;
    for (let it = 0; it < 50; it++) {
      const P0 = outline.map(v => v.clone().applyMatrix4(T)), pairs0 = P0.map(p => near(p));
      // (trimmed: the worst fifth of the pairs left out, so stray rim edges nearby don't pull it)
      const order = pairs0.map((x, i) => i).sort((a, b) => pairs0[a][1] - pairs0[b][1]).slice(0, Math.ceil(P0.length * 0.8));
      const P = order.map(i => P0[i]), pairs = order.map(i => pairs0[i]), Q = pairs.map(x => x[0]);
      err = pairs.reduce((s2, x) => s2 + x[1], 0) / pairs.length;
      // best rigid transform P -> Q (Horn's quaternion method; its largest eigenvector by power iteration)
      const cp = P.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(P.length), cq = Q.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(Q.length);
      let Sxx = 0, Sxy = 0, Sxz = 0, Syx = 0, Syy = 0, Syz = 0, Szx = 0, Szy = 0, Szz = 0;
      for (let i = 0; i < P.length; i++) { const a = P[i].clone().sub(cp), b = Q[i].clone().sub(cq); Sxx += a.x * b.x; Sxy += a.x * b.y; Sxz += a.x * b.z; Syx += a.y * b.x; Syy += a.y * b.y; Syz += a.y * b.z; Szx += a.z * b.x; Szy += a.z * b.y; Szz += a.z * b.z; }
      const N = [[Sxx + Syy + Szz, Syz - Szy, Szx - Sxz, Sxy - Syx], [Syz - Szy, Sxx - Syy - Szz, Sxy + Syx, Szx + Sxz], [Szx - Sxz, Sxy + Syx, -Sxx + Syy - Szz, Syz + Szy], [Sxy - Syx, Szx + Sxz, Syz + Szy, -Sxx - Syy + Szz]];
      const tr = Math.abs(Sxx) + Math.abs(Syy) + Math.abs(Szz) + 1e-9;
      let v = [1, 0, 0, 0];
      for (let k = 0; k < 60; k++) { const w = [0, 1, 2, 3].map(r => N[r][0] * v[0] + N[r][1] * v[1] + N[r][2] * v[2] + N[r][3] * v[3] + 3 * tr * v[r]); const l = Math.hypot(...w); v = w.map(x => x / l); }
      const qd = new THREE.Quaternion(v[1], v[2], v[3], v[0]).normalize();
      const D = new THREE.Matrix4().makeTranslation(-cp.x, -cp.y, -cp.z).premultiply(new THREE.Matrix4().makeRotationFromQuaternion(qd)).premultiply(new THREE.Matrix4().makeTranslation(cq.x, cq.y, cq.z));
      T = D.multiply(T);
    }
    // the screw axis of T (rotation R, translation t): the hinge
    const R = new THREE.Quaternion().setFromRotationMatrix(T), tv = new THREE.Vector3().setFromMatrixPosition(T);
    const ang = 2 * Math.acos(Math.min(1, Math.abs(R.w))), sgn = R.w < 0 ? -1 : 1;
    const ax = new THREE.Vector3(R.x, R.y, R.z).multiplyScalar(sgn); if (ax.lengthSq() < 1e-10) return null; ax.normalize();
    const slide = tv.dot(ax), tp = tv.clone().addScaledVector(ax, -slide);
    const pAxis = tp.clone().multiplyScalar(0.5).add(new THREE.Vector3().crossVectors(ax, tp).multiplyScalar(0.5 / Math.tan(ang / 2)));
    return { at: pAxis, dir: ax, close: ang, shift: ax.clone().multiplyScalar(slide), err };
  };
  // the surface a door shuts into, as a plane facing out (model space): where the bay's opening is. The legs are
  // clipped by it (gearRig.clips): whatever of them has swung up past it is inside the bay, unseen
  const closedPlane = (verts, at, dir, fit) => {
    const q = new THREE.Quaternion().setFromAxisAngle(dir, fit.close), P = verts.map(v => v.clone().sub(at).applyQuaternion(q).add(at).add(fit.shift));
    const c = P.reduce((a, v) => a.add(v), new THREE.Vector3()).divideScalar(P.length), out = new THREE.Vector3(c.x, c.y - 1.9, 0).normalize();
    const n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), f = new THREE.Vector3();
    for (let t = 0; t + 2 < P.length; t += 3) { f.crossVectors(e1.subVectors(P[t + 1], P[t]), e2.subVectors(P[t + 2], P[t])); if (f.dot(out) > 0) n.add(f); }   // (its outer face)
    if (n.lengthSq() < 1e-12) n.copy(out);
    n.normalize(); if (n.dot(out) < 0) n.negate();
    return new THREE.Plane().setFromNormalAndCoplanarPoint(n, c);
  };
  const OX = REGIONS.f16.outer.x, WY = 2.06;   // (the wing's mid-plane)
  for (const sx of [1, -1]) {
    const sd = sx > 0 ? 'L' : 'R', span = (a, b) => [new THREE.Plane(new THREE.Vector3(sx, 0, 0), -a), new THREE.Plane(new THREE.Vector3(-sx, 0, 0), b)];
    // flaperons: the trailing edge from the root out to FLAP_X1, behind their slanted hinge line; cut at the outer
    // wing's line (the inner piece rides the inner wing as its flap, the outer one the outer wing as its aileron, on the same hinge)
    const fz = (x) => L.FLAP0 - L.FLAP_SLANT * x;
    const flap = [new THREE.Plane(new THREE.Vector3(-L.FLAP_SLANT * sx, 0, -1), L.FLAP0), keep('y', 1.85), keep('y', 2.3, -1)];
    const fin_ = take([...span(L.FLAP_X0, OX), ...flap]), fout = take([...span(OX, L.FLAP_X1), ...flap]);
    const fAxis = new THREE.Vector3(1, 0, -L.FLAP_SLANT * sx).normalize();
    s['flap' + sd] = hung(fin_, new THREE.Vector3(sx * L.FLAP_X0, WY, fz(L.FLAP_X0)), fAxis);
    s['aileron' + sd] = hung(fout, new THREE.Vector3(sx * OX, WY, fz(OX)), fAxis);
    // leading-edge flaps: from the strake out to the tip, ahead of their hinge line; cut in two the same way
    const lz = (x) => L.LEF0 - L.LEF_SWEEP * x;
    const le = [new THREE.Plane(new THREE.Vector3(L.LEF_SWEEP * sx, 0, 1), -L.LEF0), keep('y', 1.85), keep('y', 2.3, -1)];
    let lin = take([...span(L.LEF_X0, OX), ...le]), lout = take([...span(OX, L.LEF_X1 + 0.05), ...le]);
    // (the small rounded fairing under each leading edge, ~3.8 m out, a piece of its own lying wholly on the flap: it droops with it)
    const onFlap = bits.filter(c => { const x = Math.abs(c.center.x); return x > L.LEF_X0 && x < L.LEF_X1 && Math.sign(c.center.x) === sx && c.tris.length < 1000 && size(c).z < 1 && c.box.min.y > 1.9 && c.box.max.y < 2.1 && c.box.min.z > lz(x) - 0.05; });
    drop(onFlap);
    const add = (geo, list) => list.length ? merge([geo.index ? geo.toNonIndexed() : geo, ...list.map(c => subset(g, c.tris).toNonIndexed())]) : geo;
    lin = add(lin, onFlap.filter(c => Math.abs(c.center.x) < OX)); lout = add(lout, onFlap.filter(c => Math.abs(c.center.x) >= OX));
    const leAxis = new THREE.Vector3(1, 0, -L.LEF_SWEEP * sx).normalize(), leAt = (x) => new THREE.Vector3(sx * x, WY, lz(x));
    extra.push(['wingInner' + sd, hung(lin, leAt(2), leAxis)], ['wingOuter' + sd, hung(lout, leAt(3.5), leAxis)]);
  }
  // speedbrakes: the back ends of the strakes either side of the nozzle, aft of the seam across them (BRK_Z), each
  // split into an upper petal (its top skin) and a lower one (its bottom skin): they open like a clamshell
  const brakes = [];
  for (const sx of [1, -1]) {
    const box = [new THREE.Plane(new THREE.Vector3(sx, 0, 0), -L.BRK_X0), new THREE.Plane(new THREE.Vector3(-sx, 0, 0), L.BRK_X1), keep('z', L.BRK_Z, -1), keep('z', -7.2), keep('y', 1.85), keep('y', 2.3, -1)];
    const whole = take(box), [up, lo] = bySide(whole, 2.05);
    const at = new THREE.Vector3(sx * (L.BRK_X0 + L.BRK_X1) / 2, 2.05, L.BRK_Z);
    brakes.push({ t: hung(up, at, new THREE.Vector3(1, 0, 0)), up: 1 }, { t: hung(lo, at, new THREE.Vector3(1, 0, 0)), up: -1 });
  }
  // rudder: cut out of the fin (a piece of its own), behind its hinge line, between the housing at its foot and the cap
  {
    const finC = bits.find(c => Math.abs(c.center.x) < 0.3 && c.center.y > 3 && c.center.z < -2 && size(c).y > 1.5);
    if (finC) {
      drop([finC]);
      let finGeo = subset(g, finC.tris).toNonIndexed();
      const zh = (y) => L.RUD0 - L.RUD_SLANT * y;
      const planes = [keep('y', L.RUD_Y0), keep('y', L.RUD_Y1, -1), new THREE.Plane(new THREE.Vector3(0, -L.RUD_SLANT, -1), L.RUD0)];
      const [rud, rest] = cutOut(finGeo, planes); finGeo = rest;
      s.rudder = hung(rud, new THREE.Vector3(0, L.RUD_Y0, zh(L.RUD_Y0)), new THREE.Vector3(0, 1, -L.RUD_SLANT).normalize());
      // (the rest of the fin goes back into the skin: it breaks off as the fin part)
      skinGeo = merge([skinGeo, finGeo]);
    }
  }
  // the nose gear's door: hanging open on the right of the nose wheel, welded into the skin; cut out, hinged on its
  // top edge (it closes up under the bay with the gear: gearRig)
  let noseGeo = take([keep('x', -0.28), keep('x', -0.14, -1), keep('y', 1.035, -1), keep('z', 0.84), keep('z', 2.58, -1)]);
  // (the rest of the door: its upper strip, up to where it meets the hull at ~1.12 m, and its top edge: whole triangles
  // in the door's thin band (x -0.235..-0.18), never the hull's underside round it, which faces down)
  {
    const sg = skinGeo.index ? skinGeo.toNonIndexed() : skinGeo, pa = sg.attributes.position, inD = [], rest = [];
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), e = new THREE.Vector3();
    for (let i = 0; i < pa.count; i += 3) {
      a.fromBufferAttribute(pa, i); b.fromBufferAttribute(pa, i + 1); c.fromBufferAttribute(pa, i + 2);
      n.subVectors(b, a).cross(e.subVectors(c, a)).normalize();
      const ok = [a, b, c].every(v => v.x > -0.235 && v.x < -0.18 && v.y > 0.6 && v.y < 1.125 && v.z > 0.85 && v.z < 2.6) && n.y > -0.9;
      (ok ? inD : rest).push(i);
    }
    if (inD.length) {
      const pick = (list) => { const out = new THREE.BufferGeometry(); for (const k of Object.keys(sg.attributes)) { const at = sg.attributes[k], sz = at.itemSize, arr = new at.array.constructor(list.length * 3 * sz); list.forEach((i, j) => arr.set(at.array.subarray(i * sz, (i + 3) * sz), j * 3 * sz)); out.setAttribute(k, new THREE.BufferAttribute(arr, sz, at.normalized)); } return out; };
      noseGeo = merge([noseGeo.index ? noseGeo.toNonIndexed() : noseGeo, pick(inD)]); skinGeo = pick(rest);
    }
  }
  const NOSE_HINGE = { at: new THREE.Vector3(-0.21, 1.025, 1.7), dir: new THREE.Vector3(0, 0, 1) };   // (a first guess: refined by fitHinge)
  const noseVerts = (() => { const ng = noseGeo.index ? noseGeo.toNonIndexed() : noseGeo, pa = ng.attributes.position, vs = []; for (let i = 0; i < pa.count; i++) vs.push(new THREE.Vector3().fromBufferAttribute(pa, i)); return vs; })();
  let noseFit = flushAngle(noseVerts, NOSE_HINGE.at, NOSE_HINGE.dir);
  const noseDbg = {}, noseExact = fitHinge(noseVerts, NOSE_HINGE.at, NOSE_HINGE.dir, noseFit, noseDbg);
  if (noseExact && noseExact.err < 0.03) { NOSE_HINGE.at = noseExact.at; NOSE_HINGE.dir = noseExact.dir; noseFit = noseExact; }
  const bayPlanes = { N: closedPlane(noseVerts, NOSE_HINGE.at, NOSE_HINGE.dir, noseFit) };
  const noseDoor = hung(noseGeo, NOSE_HINGE.at, NOSE_HINGE.dir);
  const noseGap = noseExact && noseExact.err < 0.03 ? null : fitMorph(noseDoor.children[0], NOSE_HINGE.at, NOSE_HINGE.dir, noseFit);   // (only when the exact fit failed)
  noseDoor.children[0].userData.noBulk = true;
  // ragged breaks along each damage line (rig.js)
  {
    const R = REGIONS.f16;
    for (const sx of [1, -1]) for (const X of [R.outer.x, R.inner.x]) skinGeo = ragged(skinGeo, 'x', sx * X, [['z', -4.4, 1.4, 0.28]]);
    for (const Z of [R.noseZ, R.tail.z]) skinGeo = ragged(skinGeo, 'z', Z, [['x', -1.4, 1.4, 0.25], ['y', 0.8, 3.2, 0.25]]);
    skinGeo = ragged(skinGeo, 'y', R.fin.y, [['z', -7.9, -4.6, 0.28]]);
  }
  hull.geometry = skinGeo;

  // ---- canopy: the glass (fore and aft), its frame, hinged at its back end, lifting up
  const canopyParts = [M.Screen_GlassShader_0, M.Exterior_GlassShader_0, M.Screen_ExteriorShader_0].filter(Boolean);
  for (const c of bits.filter(c => Math.abs(c.center.x) < 0.1 && c.box.min.y > 2.5 && c.center.z > 2.3 && c.center.z < 3.0 && size(c).x > 0.6)) { canopyParts.push(bitMesh(c)); drop([c]); }
  const canopyGroup = new THREE.Group(); for (const p of canopyParts) { p.removeFromParent(); canopyGroup.add(p); }
  const canopy = pivotOn(model, new THREE.Vector3(0, 2.6, 1.5), new THREE.Vector3(-1, 0, 0), canopyGroup);

  // ---- gear (modelled down, its doors open): the main legs fold forward into the fuselage, the nose leg back under
  // the intake; each main door swings shut on its top edge
  // (a door's shift, in its hinge's own frame: what it moves by as it shuts)
  const doorOf = (turn, fit) => ({ turn, close: fit.close, home: turn.position.clone(), shift: fit.shift.clone().applyQuaternion(turn.parent.quaternion.clone().invert()) });
  const mainFits = {};   // (per main door: its exact fit, for the mirror fix-up below)
  const gearRig = { legs: [], doors: [{ name: 'nose door', ...doorOf(noseDoor, noseFit), morph: null, gap: noseGap }], bay: [], clips: [] };
  {
    const gearBits = bits.filter(c => c.box.max.y < 1.95 && Math.abs(c.center.x) < 1.45 && c.center.z > -2.3 && c.center.z < 3.2 && c.tris.length < 2000
      && !(size(c).x > 1.05) && !(Math.abs(c.center.x) < 0.1 && c.center.z < 0.5));   // (not the intake lip or the centreline pylon)
    const gMesh = (list, material = mat) => { const m = new THREE.Mesh(merge(list.map(c => subset(g, c.tris).toNonIndexed())), material); m.userData.noSplit = m.userData.noBulk = true; return m; };
    const groups = [['L', (c) => c.center.x > 0.15 && c.center.z < 0.2 && c.center.z > -2.3], ['R', (c) => c.center.x < -0.15 && c.center.z < 0.2 && c.center.z > -2.3],
      ['N', (c) => Math.abs(c.center.x) < 0.2 && c.center.z > 0.6 && c.center.z < 3.1 && c.box.max.y < 1.7 && !(size(c).x < 0.03 && size(c).y > 0.3 && c.center.z > 2.6)]];   // (not the thin bar in the intake's mouth)
    for (const [nm, test] of groups) {
      const mine = gearBits.filter(test); if (!mine.length) continue;
      const main = nm !== 'N', sx = nm === 'L' ? 1 : nm === 'R' ? -1 : 0;
      drop(mine);
      let doorBits = [];
      if (main) {
        // the door: the big curved panel outboard of the bay
        const panel = mine.filter(c => size(c).z > 1.3 && Math.abs(c.center.x) > 0.6 && size(c).y > 0.4).sort((a, b) => b.tris.length - a.tris.length);
        if (panel.length) {
          doorBits = [panel[0]];
          // the hinge: along its top edge (the highest point at each end: the edge slopes), inboard, high in the bay
          const dv = vertsOf(g, panel[0].tris), zs = dv.map(v => v.z), z0 = Math.min(...zs), z1 = Math.max(...zs);
          const top = (zz) => dv.filter(v => Math.abs(v.z - zz) < 0.03).reduce((b, v) => (!b || v.y > b.y ? v : b), null);
          const A = top(z0), B = top(z1), hl = { at: A.clone().add(B).multiplyScalar(0.5), dir: B.clone().sub(A).normalize() };
          // shut: swung up until its free edge lies on the skin round the bay: flush
          // (its shading from its own surface: the source's normals on the doors lean well aft)
          const dm = gMesh(doorBits), uvA = dm.geometry.attributes.uv;
          { const sm = mergeVertices(dm.geometry.clone().deleteAttribute('normal'), 1e-4); sm.computeVertexNormals(); const ng = sm.toNonIndexed(); if (ng.attributes.position.count === dm.geometry.attributes.position.count) dm.geometry.setAttribute('normal', ng.attributes.normal); }
          let fit = flushAngle(dv, hl.at, hl.dir, normsOf(g, panel[0].tris));
          const dbg = {}, exact = fitHinge(dv, hl.at, hl.dir, fit, dbg);
          gearRig.fits = gearRig.fits || []; gearRig.fits.push(dbg, exact && { err: +exact.err.toFixed(4), at: exact.at.toArray().map(v => +v.toFixed(3)), dir: exact.dir.toArray().map(v => +v.toFixed(3)), close: +(exact.close * 180 / Math.PI).toFixed(1), slide: +exact.shift.length().toFixed(3) });
          if (exact && exact.err < 0.03) {
            hl.at = exact.at; hl.dir = exact.dir; fit = exact;
            // (set in by what's left of the fit, plus a touch: shut, it sits a hair inside the skin rather than proud)
            const n = closedPlane(dv, hl.at, hl.dir, fit).normal; fit.shift.addScaledVector(n, -(exact.err + 0.004));
          }
          const dt = pivotOn(model, hl.at, hl.dir, dm);
          const entry = { name: `main door ${nm === 'L' ? 'left' : 'right'}`, ...doorOf(dt, fit), morph: null, gap: null };
          gearRig.doors.push(entry); bayPlanes[nm] = closedPlane(dv, hl.at, hl.dir, fit);
          mainFits[nm] = { dm, dv, entry, err: exact ? exact.err : 1, fit: exact && exact.err < 0.03 ? exact : null };
        }
      }
      // (the bay's own fittings at its front end stay put)
      const fixed = main ? mine.filter(c => !doorBits.includes(c) && c.center.z > -0.4) : [];
      const legs = mine.filter(c => !doorBits.includes(c) && !fixed.includes(c));
      if (!legs.length) continue;
      // the leg: folds 90 degrees about a hinge chosen (searched) so the wheel comes to rest at a spot inside (main:
      // forward and in, lying flat, the lower leg turning about its own axis; nose: back under the intake)
      const wheelC = legs.slice().sort((a, b) => b.tris.length - a.tris.length)[0].center;
      const target = main ? new THREE.Vector3(sx * 0.42, 1.75, -0.75) : new THREE.Vector3(0.03, 1.42, 1.55);   // (deep inside: the cuts at the bay hide it there)
      const foldSign = main ? -1 : 1, R90 = Math.PI / 2;
      let bestH = null;
      for (let hy = 1.0; hy <= 2.0; hy += 0.05) for (let hz = wheelC.z - 1.0; hz <= wheelC.z + 1.0; hz += 0.05) for (let hx = main ? 0.3 : 0; hx <= (main ? 1.1 : 0); hx += 0.1)
        for (let yaw = main ? -40 : 0; yaw <= (main ? 40 : 0); yaw += 5) for (const sg of main ? [1, -1] : [0]) {
          const H = new THREE.Vector3(sx * hx, hy, hz), legAxis = wheelC.clone().sub(H).normalize(), fold = new THREE.Vector3(Math.cos(yaw * Math.PI / 180), 0, Math.sin(yaw * Math.PI / 180));
          const F = wheelC.clone().sub(H).applyAxisAngle(legAxis, sg * R90).applyAxisAngle(fold, foldSign * R90).add(H), d = F.distanceTo(target);
          if (!bestH || d < bestH.d) bestH = { d, H, legAxis, fold, sg };
        }
      const { H: hinge, legAxis, fold, sg } = bestH, X = new THREE.Vector3(1, 0, 0);
      // (and the struts that, folded all the way with the leg, would come out through the top of the fuselage: they
      // fold with it for the first part of the swing only, then are hidden)
      const pokers = [];
      if (false) for (const c of legs.slice()) {   // (no more: the whole leg folds, its struts too; the bay's cut hides them)
        const top = Math.max(...[c.box.min, c.box.max].flatMap(a => [c.box.min, c.box.max].flatMap(b => [c.box.min, c.box.max].map(d => new THREE.Vector3(a.x, b.y, d.z))))
          .map(p => p.sub(hinge).applyAxisAngle(fold, foldSign * R90).add(hinge).y));
        if (top > 2.3) { legs.splice(legs.indexOf(c), 1); pokers.push(c); }
      }
      if (fixed.length) { const fm = gMesh(fixed); model.add(fm); gearRig.bay.push(fm); }
      // (the legs' own material, clipped at the bay's opening: what has swung up past it is inside, unseen)
      let legMat = mat;
      if (bayPlanes[nm]) {
        // (and a level cut at the top of the bay's opening: what folds up past it, beside the bay under the strake, is
        // inside the airframe there; the legs hanging down never reach it)
        const top = main ? new THREE.Plane(new THREE.Vector3(0, -1, 0), 1.6) : new THREE.Plane(new THREE.Vector3(0, -1, 0), 1.45);
        const clips = [bayPlanes[nm], top].map(pl => ({ model: pl, world: pl.clone() })); gearRig.clips.push(...clips);
        legMat = mat.clone(); legMat.clippingPlanes = clips.map(c => c.world);
      }
      if (!main) gearRig.legs.push({ turn: pivotOn(model, hinge, fold, gMesh(legs, legMat)), max: -90 });
      else {
        const low = legs.filter(c => c.center.y < 0.75), up = legs.filter(c => c.center.y >= 0.75);
        const tw = new THREE.Object3D(); tw.position.copy(hinge); tw.quaternion.setFromUnitVectors(X, legAxis);
        const twist = new THREE.Object3D(); tw.add(twist); const lm = gMesh(low, legMat); model.add(tw); model.add(lm); model.updateMatrixWorld(true); twist.attach(lm);
        const turn = pivotOn(model, hinge, fold, tw);
        if (up.length) ride(gMesh(up, legMat), turn);
        let early = null;
        if (pokers.length) { early = gMesh(pokers, legMat); ride(early, turn); }
        gearRig.legs.push({ turn, max: 90, twist, twistMax: sg * 90, early });
      }
    }
    // the main doors are mirror images: one that couldn't be fitted exactly takes the other's hinge, mirrored (x)
    const L = mainFits.L, Rr = mainFits.R;
    for (const [bad, good] of [[L, Rr], [Rr, L]]) {
      if (!bad || !good || !good.fit || (bad.fit && bad.err <= good.err * 2)) continue;
      const m = (v) => new THREE.Vector3(-v.x, v.y, v.z), f = good.fit;
      const fit = { at: m(f.at), dir: new THREE.Vector3(f.dir.x, -f.dir.y, -f.dir.z), close: f.close, shift: m(f.shift) };
      const old = bad.entry.turn.parent; model.attach(bad.dm); old.removeFromParent();
      const dt = pivotOn(model, fit.at, fit.dir, bad.dm);
      Object.assign(bad.entry, doorOf(dt, fit));
      const nm = bad === L ? 'L' : 'R', pl = closedPlane(bad.dv, fit.at, fit.dir, fit);
      for (const c of gearRig.clips) if (c.model === bayPlanes[nm]) c.model.copy(pl);
      bayPlanes[nm].copy(pl);
      bad.mirrored = true;
    }
    // each door's shut pose by hand (the cinematic camera's door box, dev.js): the hinge angle it swings to, plus an
    // offset (model x / y / z, cm) and a turn (about its hinge frame's x / y / z, deg) it takes on as it shuts; the
    // fitted pose is only the starting point, a hand-set one (kept in this browser) wins
    let saved = {}; try { saved = JSON.parse(localStorage.getItem(DOOR_KEY)) || {}; } catch { /* */ }
    for (const d of gearRig.doors) {
      const pq = d.turn.parent.quaternion, sh = d.shift.clone().applyQuaternion(pq), r2 = (v) => +v.toFixed(2);
      d.toParent = pq.clone().invert(); d.base = d.turn.rotation.clone();
      d.def = { angle: r2(d.close * 180 / Math.PI), x: r2(sh.x * 100), y: r2(sh.y * 100), z: r2(sh.z * 100), rx: 0, ry: 0, rz: 0, ...(DOOR_TUNE[d.name] || {}) };
      d.tune = { ...d.def, ...(saved[d.name] || {}) };
    }
    gearRig.fits = [L, Rr].map(x => x && { err: +x.err.toFixed(4), mirrored: !!x.mirrored }).concat([{ nose: noseDbg, err: noseExact && +noseExact.err.toFixed(4) }]);
  }

  // ---- damage parts
  model.userData.toughness = 1.4;                   // (parts and fuselage take 1.4x the F-5's hits: weapons.js, ground.js)
  splitAirframe(model, s, REGIONS.f16);
  model.updateMatrixWorld(true);
  // the small pieces of the airframe (pylons, rails, antennas, lights, the inside of the nozzle...), the cockpit:
  // each onto the part it sits on
  {
    const R = REGIONS.f16, byPart = new Map();
    const put = (k, geo, material) => { const key = k + '|' + material.uuid; if (!byPart.has(key)) byPart.set(key, { k, material, geos: [] }); byPart.get(key).geos.push(geo); };
    const partOf = (p) => { const n = classify(p, R); return model.getObjectByName('part:' + n) ? n : ''; };
    for (const c of bits) put(partOf(c.center), subset(g, c.tris).toNonIndexed(), mat);
    for (const e of addBits) put(partOf(e.center), e.geo, mat);
    for (const name of ['Cockpit_BlackMetalShader_0', 'Cockpit_DialsShader_0']) {
      const o = M[name]; if (!o) continue;
      const og = o.geometry.index ? o.geometry : o.geometry.toNonIndexed();
      if (!og.index) { put(partOf(new THREE.Box3().setFromBufferAttribute(og.attributes.position).getCenter(new THREE.Vector3())), og, o.material); o.removeFromParent(); continue; }
      for (const c of pieces(og)) {
        // (the seat's sides and cushions are mapped onto a clear part of the dials' texture: they'd be invisible, so they take the cockpit's dark metal)
        const seat = name === 'Cockpit_DialsShader_0' && c.tris.length > 100 && Math.abs(c.center.x) < 0.05 && c.box.min.z > 2.7 && c.box.max.z < 3.3 && c.box.min.y > 1.95;
        put(partOf(c.center), subset(og, c.tris).toNonIndexed(), seat ? M.Cockpit_BlackMetalShader_0.material : o.material);
      }
      o.removeFromParent();
    }
    for (const { k, material, geos } of byPart.values()) {
      const names = Object.keys(geos[0].attributes).filter(n => geos.every(x => x.attributes[n]));   // (only what they all have)
      for (const x of geos) for (const n of Object.keys(x.attributes)) if (!names.includes(n)) x.deleteAttribute(n);
      const m = new THREE.Mesh(geos.length > 1 ? mergeGeometries(geos) : geos[0], material); m.userData.noSplit = true; m.name = 'bits' + (k ? ':' + k : '');
      if (material.transparent) m.userData.noBulk = true;
      model.add(m); model.updateMatrixWorld(true);
      if (k) model.getObjectByName('part:' + k).attach(m);
    }
  }
  for (const [part, t] of extra) model.getObjectByName('part:' + part)?.attach(t.parent);
  // the gun port: a fairing raised out of the skin over the left strake (a heightfield laid on the skin itself, with the
  // skin's own material and texture coordinates, so the paint runs over it): a rounded body that fillets smoothly back
  // into the fuselage at its sides and tail, ending in a blunt front face with the muzzle's dark bore in it (the cannon
  // fires from just there: muzzles below)
  {
    model.updateMatrixWorld(true);
    const rc = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
    rc.set(model.localToWorld(new THREE.Vector3(GUN.x, 4, GUN.z - 0.1)), down);
    const h = rc.intersectObject(model, true).find(h => h.object.isMesh && h.object.visible && !h.object.material.transparent && h.face && h.uv);
    if (h) {
      // the skin round it, as a small mesh of its own (world space) to cast onto
      const src = h.object, sg = src.geometry, sp = sg.attributes.position, su = sg.attributes.uv, si = sg.index, near = [], nuv = [];
      const c0 = h.point, va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
      const nt = si ? si.count / 3 : sp.count / 3;
      for (let t = 0; t < nt; t++) {
        const i0 = si ? si.getX(3 * t) : 3 * t, i1 = si ? si.getX(3 * t + 1) : 3 * t + 1, i2 = si ? si.getX(3 * t + 2) : 3 * t + 2;
        va.fromBufferAttribute(sp, i0).applyMatrix4(src.matrixWorld); if (va.distanceTo(c0) > 1.2) continue;
        vb.fromBufferAttribute(sp, i1).applyMatrix4(src.matrixWorld); vc.fromBufferAttribute(sp, i2).applyMatrix4(src.matrixWorld);
        near.push(va.x, va.y, va.z, vb.x, vb.y, vb.z, vc.x, vc.y, vc.z);
        for (const i of [i0, i1, i2]) nuv.push(su.getX(i), su.getY(i));
      }
      const ng = new THREE.BufferGeometry(); ng.setAttribute('position', new THREE.Float32BufferAttribute(near, 3)); ng.setAttribute('uv', new THREE.Float32BufferAttribute(nuv, 2));
      const skinNear = new THREE.Mesh(ng, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
      const inv = new THREE.Matrix4().copy(model.matrixWorld).invert();
      const p0 = model.worldToLocal(c0.clone()), n0 = h.face.normal.clone().transformDirection(src.matrixWorld).transformDirection(inv).normalize();
      const f = new THREE.Vector3(0, 0, 1).addScaledVector(n0, -n0.z).normalize(), xs = new THREE.Vector3().crossVectors(n0, f);
      const nW = n0.clone().transformDirection(model.matrixWorld);
      // a point of the skin under (s along, d across) from the centre: position and texture coordinates (model space)
      const onSkin = (s, d) => {
        const o = p0.clone().addScaledVector(f, s).addScaledVector(xs, d).addScaledVector(n0, 0.4);
        rc.set(model.localToWorld(o), nW.clone().negate());
        const k = rc.intersectObject(skinNear, false)[0];
        return k ? { p: model.worldToLocal(k.point.clone()), uv: k.uv } : null;
      };
      const H = 0.07, W = 0.17, FRONT = 0.1, TAIL = -0.62, RISE = 0.42;   // (height, half-width with the fillets, front and tail along the strake from the centre, m)
      const across = (d) => { const x = Math.min(1, Math.abs(d) / W); return Math.pow(1 - Math.pow(x, 2.2), 1.8); };   // (a full round top, flattening to nothing at the edge: no step)
      const along = (sv) => { const t = THREE.MathUtils.clamp((sv - TAIL) / RISE, 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); };
      const S = [], D = [];
      for (let k = 0; k <= 20; k++) S.push(TAIL + (FRONT - TAIL) * k / 20);
      for (let k = 0; k <= 16; k++) { const u = k / 16 * 2 - 1; D.push(W * Math.sign(u) * Math.pow(Math.abs(u), 0.8)); }
      const pos = [], uv = [], idx = [], grid = [];
      for (const sv of S) { const row = []; for (const d of D) {
        const b = onSkin(sv, d); if (!b) { row.push(-1); continue; }
        const hgt = H * across(d) * along(sv) + 0.0015;
        const q = b.p.clone().addScaledVector(n0, hgt);
        row.push(pos.length / 3); pos.push(q.x, q.y, q.z); uv.push(b.uv.x, b.uv.y);
      } grid.push(row); }
      for (let i = 0; i < S.length - 1; i++) for (let j = 0; j < D.length - 1; j++) {
        const a = grid[i][j], b2 = grid[i][j + 1], c = grid[i + 1][j], d = grid[i + 1][j + 1];
        if (a < 0 || b2 < 0 || c < 0 || d < 0) continue;
        idx.push(a, c, b2, b2, c, d);
      }
      // the blunt front: from the last row down to the skin under it
      const fr = grid[S.length - 1], base0 = pos.length / 3;
      for (const d of D) { const b = onSkin(FRONT, d); const q = b ? b.p.addScaledVector(n0, 0.0015) : p0.clone(); pos.push(q.x, q.y, q.z); uv.push(b ? b.uv.x : 0, b ? b.uv.y : 0); }
      const fg = new THREE.BufferGeometry(); fg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); fg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      fg.setIndex(idx); fg.computeVertexNormals();
      const faceIdx = []; for (let j = 0; j < D.length - 1; j++) { const a = fr[j], b2 = fr[j + 1]; if (a < 0 || b2 < 0) continue; faceIdx.push(a, base0 + j, b2, b2, base0 + j, base0 + j + 1); }
      const face = fg.clone(); face.setIndex(faceIdx); face.computeVertexNormals();
      const G = new THREE.Group(); G.name = 'gunport';
      G.add(new THREE.Mesh(fg, src.material), new THREE.Mesh(face, src.material));
      // the bore: a dark opening in the front face (a disc just proud of it, and a short tube into the fairing)
      const bore = new THREE.MeshBasicMaterial({ color: 0x070707, side: THREE.DoubleSide }), R = 0.026;
      const mid = onSkin(FRONT, 0), B = new THREE.Group();
      B.add(new THREE.Mesh(new THREE.CircleGeometry(R, 18), bore));
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 0.08, 14, 1, true), bore); tube.rotation.x = Math.PI / 2; tube.position.z = -0.04; B.add(tube);
      B.position.copy(mid ? mid.p : p0).addScaledVector(n0, H * 0.5 + 0.004).addScaledVector(f, 0.002);
      B.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xs, n0, f));
      G.add(B);
      model.add(G); model.updateMatrixWorld(true);
      model.getObjectByName('part:' + classify(p0.clone().addScaledVector(f, -0.2), REGIONS.f16))?.attach(G);
      ng.dispose();
    }
  }
  for (const b of brakes) model.getObjectByName('part:tail')?.attach(b.t.parent);
  // afterburner (the F-5's flames, scaled up to this nozzle), riding the tail
  const NOZ = new THREE.Vector3(-0.045, 2.0, NZ.z1);   // (the nozzle's own axis, measured: a circle fit through the ring at several depths)
  const CORE = { z: -7.0, r: 0.46 };    // the glowing disc: inside the petals, right where the flame's liner starts (no dark gap before the flames); as wide as the petals there
  const CORE_T = (NZ.z0 - CORE.z) / (NZ.z0 - NZ.z1);   // (how far along the petals it sits: they narrow it with the nozzle)
  const flames = [afterburner(cfg.afterburner, { width: 2.1, length: 1.3, gain: 1.6 })];   // (a plume as broad as the nozzle)
  for (const f of flames) { f.group.position.copy(NOZ); f.group.scale.set(2.1, 2.1, 1.4); f.group.children[0].position.z = (CORE.z - NOZ.z) / 1.4; model.add(f.group); model.updateMatrixWorld(true); model.getObjectByName('part:tail')?.attach(f.group); }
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
  // stations: the four underwing pylons carry long-range missiles, the wingtip rails heat seekers (fired from the end
  // of the list); each missile where the source's own hung
  // (the long-range ones from longAt above, each with the pitch it hangs at: .pitch, read where they're hung)
  const rails = [longAt.mid1 || body(2.95, 1.56, -1.95), longAt['mid-1'] || body(-2.95, 1.56, -1.95), longAt.out1 || body(4.0, 1.43, -1.95), longAt['out-1'] || body(-4.0, 1.43, -1.95), body(4.93, 2.01, -2.23), body(-4.93, 2.01, -2.23)];
  const doorTune = { key: DOOR_KEY, doors: gearRig.doors,
    save() { try { localStorage.setItem(DOOR_KEY, JSON.stringify(Object.fromEntries(gearRig.doors.map(d => [d.name, d.tune])))); } catch { /* */ } } };
  return { doorTune, gearRig, surfaces: s, leFlaps: extra, brakes, stores,   // (surfaces / leFlaps / brakes: dev probes; stores: the source's own, off the jet)
    object, model, setPaint: async () => {},
    flareSpots: [{ p: [0.85, 1.74, -5.3], d: [0.3, -1, -0.1] }, { p: [-0.85, 1.74, -5.3], d: [-0.3, -1, -0.1] }],   // (as the new F-16's)
    cg: CG.clone(), nozzles: [NOZ.clone()], plumeLen: 5.5, hazeBig: 1.3,                     // (full burner: the heat haze starts past the plume)
    rails, railKinds: ['long', 'long', 'long', 'long', 'ir', 'ir'],
    // what it carries (loadout.js arm): its fixed heat seekers on the wingtip rails; a special on the four underwing
    // pylons: long-range missiles (where the source's hung)
    stations: { rails: rails.slice(4), kinds: ['ir', 'ir'],
      special: { long: rails.slice(0, 4) } },
    muzzles: [body(GUN.x, GUN.y, GUN.z), body(GUN.x, GUN.y, GUN.z)],                      // the rotary cannon, above the left strake (one port: both 'sides' fire from it)
    contacts: {
      wheels: [body(1.27, 0.05, -1.73), body(-1.27, 0.05, -1.73), body(0.04, 0.05, 2.62)],
      airframe: [[body(0, 1.95, 7.3), 'nose'], [body(0, 0.85, 1.0)], [body(0, 0.75, -2.5)], [body(0, 1.6, -6.4)], [body(0, 2.0, -7.45), 'tail'], [body(0, 3.0, 3.2), 'canopy'],
        [body(0, 5.0, -7.5), 'fin'], [body(4.7, 2.05, -3.2), 'wingOuterL'], [body(-4.7, 2.05, -3.2), 'wingOuterR'], [body(2.6, 1.8, -6.9), 'stabL'], [body(-2.6, 1.8, -6.9), 'stabR']],
      wreck: [[body(0, 1.95, 7.3), 'nose'], [body(0, 1.4, 4.0)], [body(0, 0.85, 1.0)], [body(0, 0.75, -2.5)], [body(0, 1.6, -6.4)], [body(0, 2.0, -7.45), 'tail'], [body(0, 2.9, -4.0)],
        [body(0, 3.0, 3.2)], [body(0, 5.0, -7.5), 'fin'], [body(4.7, 2.05, -3.2), 'wingOuterL'], [body(-4.7, 2.05, -3.2), 'wingOuterR'],
        [body(2.2, 2.06, -2.0), 'wingInnerL'], [body(-2.2, 2.06, -2.0), 'wingInnerR'], [body(2.6, 1.8, -6.9), 'stabL'], [body(-2.6, 1.8, -6.9), 'stabR']],
    },
    // where the effects come from (model space): wing vapour over the wing, vortices off the wingtip rails, the collar, the contrail
    fx: { wing: { x0: 1.5, x1: 4.4, y: 2.12, le: (x) => L.LE0 - L.LE_SWEEP * x, chord: 1.6, outerX: OX, amount: 1, span: 0.6, peel: 0.16 },
      // (the forebody strakes' outer edge, front to back: their own dense stream, back over the wing root)
      lerx: { pts: [[0.62, 2.0, 5.0], [0.76, 2.05, 3.5], [0.89, 2.07, 3.0], [1.08, 2.08, 2.0], [1.18, 2.08, 1.5], [1.34, 2.09, 1.0], [1.41, 2.1, 0.4]], rate: 150, len: 3.0, peel: 0.06 }, tips: [[4.78, 2.04, -3.7], [-4.78, 2.04, -3.7]],
      collar: { y: 2.3, z0: 1.9 }, contrail: [0, 2.0, -7.8] },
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
      // gear: the doors open first, then the legs come down (the reverse going up)
      model.updateMatrixWorld(true); for (const c of gearRig.clips) c.world.copy(c.model).applyMatrix4(model.matrixWorld);
      const gk = V.active ? (V.gear ?? 1) : (acReal.gear || 0);
      const doorK = THREE.MathUtils.smoothstep(gk, 0, 0.15), legK = THREE.MathUtils.smoothstep(gk, 0.15, 0.85);
      for (const l of gearRig.legs) {
        l.turn.rotation.x = -(1 - legK) * l.max * DEG; l.turn.visible = doorK > 0.6;   // (once the doors are well open; and cut at the bay's opening: gearRig.clips)
        if (l.early) l.early.visible = legK > 0.75;
        if (l.twist) l.twist.rotation.x = (1 - THREE.MathUtils.smoothstep(legK, 0.25, 0.9)) * l.twistMax * DEG;
      }
      for (const d of gearRig.doors) {
        const k = 1 - doorK, T = d.tune;
        d.turn.rotation.set(T.angle * DEG * k, d.base.y, d.base.z);
        if (T.rx || T.ry || T.rz) d.turn.quaternion.multiply(_dq.setFromEuler(_de.set(T.rx * DEG * k, T.ry * DEG * k, T.rz * DEG * k)));
        d.turn.position.copy(d.home).add(_dv.set(T.x, T.y, T.z).multiplyScalar(0.01 * k).applyQuaternion(d.toParent));
      }
      for (const m of gearRig.bay) m.visible = gk > 0.005;
      for (const b of brakes) b.t.rotation.x = b.up * (ac.airbrake || 0) * 60 * DEG;
      canopy.rotation.x = (V.active ? V.canopy || 0 : acReal.canopy || 0) * 35 * DEG;
      const ab = THREE.MathUtils.clamp(((ac.engine ?? 0) - 1) / 0.1, 0, 1), mil = THREE.MathUtils.clamp(ac.engine ?? 0, 0, 1);
      for (const f of flames) f.update(mil, ab, time);
      // the nozzle: wide open at idle and in burner, closed well down at full dry power (moving over about a second)
      const want = -0.17 - 0.20 * mil + 0.31 * ab;   // (as modelled the exit is at its widest: idle ~-17 %, dry full power ~-37 %, full burner ~-6 %)
      nozK += THREE.MathUtils.clamp(want - nozK, -0.012, 0.012);
      petalsTo(nozK);
      for (const f of flames) { const sc = 2.1 * (1 + 0.85 * nozK); f.group.scale.x = f.group.scale.y = sc; f.group.children[0].scale.setScalar(CORE.r * (1 + nozK * CORE_T) / (0.198 * sc)); }   // (the disc as wide as the petals round it)
    },
  };
}
