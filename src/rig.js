import * as THREE from 'three';
import { clipGeometry } from './jet.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Rigging helpers shared by the converted jets (su25.js, f16new.js, su30.js, f35.js): picking a mesh apart into its connected pieces,
// hinges, and ragged damage lines through the skin.

// the triangles of an indexed geometry grouped into connected pieces (welded by position): { tris, box, center }
export function pieces(g) {
  const pos = g.attributes.position, idx = g.index.array, key = new Map(), par = [];
  const vid = (i) => { const k = pos.getX(i).toFixed(4) + ',' + pos.getY(i).toFixed(4) + ',' + pos.getZ(i).toFixed(4); let v = key.get(k); if (v === undefined) { v = par.length; key.set(k, v); par.push(v); } return v; };
  const find = (a) => { while (par[a] !== a) a = par[a] = par[par[a]]; return a; };
  const first = [];
  for (let t = 0; t < idx.length; t += 3) { const a = vid(idx[t]), b = vid(idx[t + 1]), c = vid(idx[t + 2]); first.push(a); par[find(a)] = find(b); par[find(b)] = find(c); }
  const groups = new Map();
  first.forEach((a, t) => { const r = find(a); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(t); });
  const v = new THREE.Vector3();
  return [...groups.values()].map(tris => { const box = new THREE.Box3(); for (const t of tris) for (let k = 0; k < 3; k++) box.expandByPoint(v.fromBufferAttribute(pos, idx[3 * t + k])); return { tris, box, center: box.getCenter(new THREE.Vector3()) }; });
}
export const subset = (g, tris) => { const ng = new THREE.BufferGeometry(); for (const [n, a] of Object.entries(g.attributes)) ng.setAttribute(n, a); const idx = g.index.array, l = []; for (const t of tris) l.push(idx[3 * t], idx[3 * t + 1], idx[3 * t + 2]); ng.setIndex(l); return ng; };
// a hinge along a piece's front edge: at each end of its span (along x, or y for the rudder), the most forward vertex
export function hingeOf(g, tris, along) {
  const pos = g.attributes.position, idx = g.index.array, v = new THREE.Vector3(), pts = [];
  for (const t of tris) for (let k = 0; k < 3; k++) pts.push(v.fromBufferAttribute(pos, idx[3 * t + k]).clone());
  const a = along === 'y' ? 'y' : 'x', vals = pts.map(p => Math.abs(p[a])), lo = Math.min(...vals), hi = Math.max(...vals), band = (hi - lo) * 0.15;
  const end = (near) => { const sel = pts.filter(p => Math.abs(Math.abs(p[a]) - near) <= band); const zMax = Math.max(...sel.map(p => p.z)); const f = sel.filter(p => p.z > zMax - 0.03); return f.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(f.length); };
  const A = end(lo), B = end(hi), axis = B.clone().sub(A).normalize();
  if (along === 'y' ? axis.y < 0 : axis.x < 0) axis.negate();
  return { at: A, axis };
}
export function pivotOn(model, at, axis, mesh) {
  const pv = new THREE.Object3D(); pv.position.copy(at); pv.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), axis);
  const turn = new THREE.Object3D(); pv.add(turn); model.add(pv); model.add(mesh); model.updateMatrixWorld(true); turn.attach(mesh);
  return turn;
}

const P = (axis, v, sign = 1) => { const n = new THREE.Vector3(); n[axis] = sign; return new THREE.Plane(n, -sign * v); };   // keeps sign * (p - v) >= 0
const merge = (list) => { const l = list.filter(x => x.attributes.position.count); return l.length > 1 ? mergeGeometries(l) : l[0] || list[0]; };
// (only the triangles that reach into the band are cut: the rest go straight across)
const AX = { x: 0, y: 1, z: 2 };
const pick = (geo, keep) => { const sub = new THREE.BufferGeometry(); for (const [n, at] of Object.entries(geo.attributes)) sub.setAttribute(n, at); sub.setIndex(keep); return sub.toNonIndexed(); };

// ragged breaks: along a damage line (axis = at), a narrow band of the skin is cut into small cells which the split
// assigns to one side or the other with a blocky jitter, so a break tears instead of slicing (long thin skin triangles
// would otherwise leave slivers, or a ruler-straight edge). cells: extra cuts across the band [[axis, from, to, step]].
// Takes and returns a non-indexed geometry.
export function ragged(geo, axis, at, cells) {
  const lo = P(axis, at - 0.35), hi = P(axis, at + 0.35, -1), pa = geo.attributes.position.array, o = AX[axis], far = [], near = [];
  for (let k = 0; k < pa.length / 9; k++) {
    const a = pa[k * 9 + o], b = pa[k * 9 + 3 + o], c = pa[k * 9 + 6 + o], mn = Math.min(a, b, c), mx = Math.max(a, b, c);
    (mx < at - 0.35 || mn > at + 0.35 ? far : near).push(3 * k, 3 * k + 1, 3 * k + 2);
  }
  const touching = pick(geo, near), inLo = clipGeometry(touching, lo);
  const outside = [pick(geo, far), clipGeometry(touching, lo.clone().negate()), clipGeometry(inLo, hi.clone().negate())];
  let band = clipGeometry(inLo, hi);
  for (const [ax, from, to, step] of [[axis, at - 0.24, at + 0.24, 0.12], ...cells]) for (let v = from; v <= to + 1e-6; v += step) {
    const pl = P(ax, v); band = merge([clipGeometry(band, pl), clipGeometry(band, pl.clone().negate())]);
  }
  return merge([...outside, band]);
}
