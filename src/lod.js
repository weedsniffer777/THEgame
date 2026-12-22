import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Low-detail versions of the enemy's aircraft and ground things, made from the models themselves at load (nothing more to
// download) and picked by how big a thing is on the screen, not by its distance alone, so zooming in brings the full
// model back. Each level is the whole thing merged into one mesh per material (few draw calls) and simplified until its
// outline is off by at most about a third of a pixel at the size it takes over at. Anything damaged, falling or destroyed is always
// the full model: the levels are only for whole ones.
const PX = [120, 32, 9];          // on screen smaller than this many pixels: level 1, 2, 3
const OFF = 0.35;                 // (how far off a level's surface may be there, pixels)
export const LOD_MIN_PX = 1.3;    // ground things smaller than this aren't drawn at all
const BACK = 1.15;                // (a level is left again a little later than it's entered, so it never flickers)

let simp = null;
export async function lodReady() {
  if (simp) return; const m = (await import('three/examples/jsm/libs/meshopt_simplifier.module.js')).MeshoptSimplifier;
  if (!m.supported) return; await m.ready; simp = m;
}

const ATTRS = { position: 3, normal: 3, uv: 2, uv1: 2, color: 3, tangent: 4 };
// a mesh's geometry as plain numbers in the frame M leads to
function plain(o, M) {
  const g = o.geometry, out = new THREE.BufferGeometry(), n = g.attributes.position.count;
  for (const k in g.attributes) {
    const a = g.attributes[k], s = k === 'color' ? a.itemSize : ATTRS[k] || a.itemSize, d = new Float32Array(n * s);
    for (let i = 0; i < n; i++) for (let c = 0; c < s; c++) d[i * s + c] = a.getComponent(i, c);
    out.setAttribute(k, new THREE.BufferAttribute(d, s));
  }
  const src = g.index, dr = g.drawRange, all = src ? src.count : n, from = Math.max(0, dr.start), to = Math.min(all, dr.start + (dr.count === Infinity ? all : dr.count));
  const ix = new Uint32Array(Math.max(0, to - from)); for (let i = 0; i < ix.length; i++) ix[i] = src ? src.getX(from + i) : from + i;
  if (M.determinant() < 0) for (let i = 0; i + 2 < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }   // (mirrored: the winding turned back)
  out.setIndex(new THREE.BufferAttribute(ix, 1)); out.applyMatrix4(M);
  return out;
}
// the same vertices made one (the baked models list every triangle's corners on their own)
function weld(g) {
  const names = Object.keys(g.attributes), at = names.map(k => g.attributes[k]), n = at[0].count, size = Math.max(16, 2 ** Math.ceil(Math.log2(n * 2)));
  const bits = at.map(a => new Uint32Array(a.array.buffer, a.array.byteOffset, a.array.length)), table = new Int32Array(size).fill(-1), to = new Uint32Array(n), keep = [];
  for (let i = 0; i < n; i++) {
    let h = 2166136261;
    for (let b = 0; b < at.length; b++) { const s = at[b].itemSize; for (let c = 0; c < s; c++) { h = Math.imul(h ^ bits[b][i * s + c], 16777619); h ^= h >>> 15; } }
    let q = (h >>> 0) & (size - 1);
    for (;;) {
      const j = table[q]; if (j < 0) { table[q] = i; to[i] = keep.length; keep.push(i); break; }
      let same = true; for (let b = 0; b < at.length && same; b++) { const s = at[b].itemSize; for (let c = 0; c < s; c++) if (bits[b][i * s + c] !== bits[b][j * s + c]) { same = false; break; } }
      if (same) { to[i] = to[j]; break; }
      q = (q + 1) & (size - 1);
    }
  }
  return pick(g, keep, g.index.array.map(i => to[i]));
}
// a geometry of only these vertices of g, with this index
function pick(g, keep, index) {
  const out = new THREE.BufferGeometry();
  for (const k in g.attributes) {
    const a = g.attributes[k], s = a.itemSize, d = new Float32Array(keep.length * s);
    for (let i = 0; i < keep.length; i++) for (let c = 0; c < s; c++) d[i * s + c] = a.array[keep[i] * s + c];
    out.setAttribute(k, new THREE.BufferAttribute(d, s));
  }
  out.setIndex(new THREE.BufferAttribute(keep.length < 65536 ? Uint16Array.from(index) : index, 1));
  return out;
}
// simplified until it's off by `err` metres; small loose pieces (a gun's barrels) dropped only if `prune`
function reduce(g, err, prune) {
  const P = g.attributes.position.array, N = g.attributes.normal?.array, U = g.attributes.uv?.array, n = P.length / 3, A = new Float32Array(n * 5);
  for (let i = 0; i < n; i++) { if (N) for (let c = 0; c < 3; c++) A[i * 5 + c] = N[i * 3 + c]; if (U) { A[i * 5 + 3] = U[i * 2]; A[i * 5 + 4] = U[i * 2 + 1]; } }
  const w = err * 0.6, [ix] = simp.simplifyWithAttributes(Uint32Array.from(g.index.array), P, 3, A, 5, [w, w, w, w * 4, w * 4], null, 0, err, prune ? ['ErrorAbsolute', 'Permissive', 'Prune'] : ['ErrorAbsolute', 'Permissive']);
  const to = new Int32Array(n).fill(-1), keep = [], out = new Uint32Array(ix.length);
  for (let i = 0; i < ix.length; i++) { let j = to[ix[i]]; if (j < 0) { j = to[ix[i]] = keep.length; keep.push(ix[i]); } out[i] = j; }
  return pick(g, keep, out);
}
// two materials that draw alike (the models carry copies of the same one: each missile, each pod)
const sig = (m) => [m.type, m.side, m.transparent, m.opacity, m.alphaTest, m.depthWrite, m.vertexColors, m.flatShading, m.color?.getHex(), m.roughness?.toFixed(2), m.metalness?.toFixed(2), m.emissive?.getHex(),
  ...['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap'].map(k => m[k]?.uuid), m.onBeforeCompile === THREE.Material.prototype.onBeforeCompile ? '' : m.uuid].join('|');

// the levels of a model as it stands (hidden things left out): per level a list of { geo, mat, at }, `at` the turning node
// (turn(o): a turret, a radar dish, a propeller) it rides, counted in the order they come in the model, -1 the model
// itself. At the smallest level nothing turns: all one. Made once for a model
const made = new WeakMap();
export function lodLevels(proto, turn = () => false) {
  if (!simp) return null; if (made.has(proto)) return made.get(proto);
  const t0 = performance.now(); proto.updateMatrixWorld(true);
  const pieces = new Map(), box = new THREE.Box3(), nodes = []; proto.traverse(o => { if (o !== proto && turn(o)) nodes.push(o); });
  const invs = nodes.map(o => o.matrixWorld.clone().invert()), inv = proto.matrixWorld.clone().invert(), M = new THREE.Matrix4();
  (function walk(o, at) {
    if (o !== proto && !o.visible) return; const t = nodes.indexOf(o); if (t >= 0) at = t;
    if (o.isMesh && o.geometry?.attributes.position && !Array.isArray(o.material) && o.material.type !== 'ShaderMaterial' && o.material.visible !== false && o.material.colorWrite !== false) {
      const g = plain(o, M.multiplyMatrices(at < 0 ? inv : invs[at], o.matrixWorld));
      const key = at + '|' + sig(o.material) + '|' + Object.keys(g.attributes).sort().map(k => k + g.attributes[k].itemSize).join();
      if (!pieces.has(key)) pieces.set(key, { mat: o.material, order: o.renderOrder, at, key: key.slice(key.indexOf('|')), geos: [] });
      if (g.index.count) pieces.get(key).geos.push(g);
    }
    for (const c of o.children) walk(c, at);
  })(proto, -1);
  const one = (geos) => weld(geos.length > 1 ? mergeGeometries(geos) : geos[0]);
  const base = [...pieces.values()].filter(q => q.geos.length).map(({ geos, ...q }) => ({ ...q, geo: one(geos) }));
  const home = (q) => q.at < 0 ? q.geo : q.geo.clone().applyMatrix4(M.multiplyMatrices(inv, nodes[q.at].matrixWorld));
  for (const q of base) if (!q.mat.transparent) { const g = home(q); g.computeBoundingBox(); box.union(g.boundingBox); }
  if (box.isEmpty()) for (const q of base) { const g = home(q); g.computeBoundingBox(); box.union(g.boundingBox); }   // (a model whose every material is see-through: the guard tower)
  const size = box.getSize(new THREE.Vector3()), big = Math.max(size.x, size.y, size.z), levels = []; let from = base;
  PX.forEach((px, l) => {
    if (l === PX.length - 1 && nodes.length) {   // (the smallest: the turning pieces merged in where they stand)
      const all = new Map(); for (const q of from) { const e = all.get(q.key); if (e) e.geos.push(home(q)); else all.set(q.key, { ...q, at: -1, geos: [home(q)] }); }
      from = [...all.values()].map(({ geos, ...q }) => ({ ...q, geo: one(geos) }));
    }
    // (what turns is held closer: guns and launch rails are thin)
    from = from.map(q => ({ ...q, geo: reduce(q.geo, OFF * (q.at < 0 ? 1 : 0.4) * big / px, l === PX.length - 1) })).filter(q => q.geo.index.count);
    for (const q of from) q.geo.computeBoundingSphere();
    levels.push(from);
  });
  const tris = [base, ...levels].map(l => l.reduce((n, q) => n + q.geo.index.count / 3, 0));
  const L = { big, levels, tris, turn, ms: performance.now() - t0 }; made.set(proto, L); return L;
}

// the things that switch, this run's (main.js empties it at a run's start)
let live = [];
export function lodClear() { live = []; }
// o: an object in the scene, a copy of the model L was made from. full(): is only the full model right just now (damaged,
// falling...)? least(): the first level it may use. min: not drawn at all under this many pixels
export function lodOf(o, L, { full = () => false, least = () => 1, min = 0 } = {}) {
  if (!L) return null;
  const meshes = [], nodes = []; o.traverse(m => { if (m.isMesh) meshes.push([m, m.layers.mask]); if (m !== o && L.turn(m)) nodes.push(m); });
  const steps = L.levels.map(l => l.map(q => {
    const m = new THREE.Mesh(q.geo, q.mat); m.name = 'lod'; m.renderOrder = q.order; m.matrixAutoUpdate = false; m.visible = false; m.userData.lod = true;
    (q.at < 0 ? o : nodes[q.at] || o).add(m); return m;
  }));
  const E = { o, L, on: 0, full, least, min,
    set(k) {   // 0 the full model, 1.. a level, past them nothing
      if (k === E.on) return; const was = E.on; E.on = k;
      if (!was !== !k) for (const [m, mask] of meshes) m.layers.mask = k ? 0 : mask;   // (by its layers: what the game shows and hides stays its own)
      if (was) for (const m of steps[was - 1] || []) m.visible = false;
      if (k) for (const m of steps[k - 1] || []) m.visible = true;
    } };
  live.push(E); return E;
}
const _p = new THREE.Vector3(), NONE = PX.length + 1;
let lodOn = true;
export function lodSwitch(on) { lodOn = on; }   // (dev: off draws every model in full)
// before a picture is drawn: each thing's level for this camera, h the picture's height in pixels
export function lodStep(camera, h) {
  const f = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) * (camera.zoom || 1); let gone = false;
  for (const E of live) {
    if (!E.o.parent) { gone = true; continue; } if (!E.o.visible) continue;
    const px = f * E.L.big / Math.max(1, _p.setFromMatrixPosition(E.o.matrixWorld).distanceTo(camera.position)), up = px / BACK;
    let k = 0;
    if (lodOn && !E.full()) { while (k < PX.length && (E.on > k ? up : px) < PX[k]) k++; if (k < E.least()) k = 0; }
    if (E.min && (E.on === NONE ? up : px) < E.min) k = NONE;
    E.set(k);
  }
  if (gone) live = live.filter(E => E.o.parent);   // (a wreck cleared away)
}
export const lodStats = () => live.map(E => ({ e: E, on: E.on, tris: E.L.tris, big: E.L.big, calls: E.L.levels.map(l => l.length), what: E.o.userData.role || E.o.userData.ground?.type || '', vis: E.o.visible }));
