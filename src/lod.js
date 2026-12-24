import * as THREE from 'three';
import { paletteKey, paletteGeo, paletteMat } from './palette.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Low-detail versions of the enemy's aircraft and ground things, made from the models themselves at load (nothing more to
// download) and picked by how big a thing is on the screen, not by its distance alone, so zooming in brings the full
// model back. Each level is the whole thing merged into one mesh per material (few draw calls) and simplified until its
// outline is off by at most about a third of a pixel at the size it takes over at. A thing in pieces (damaged, falling, its
// bay open) keeps its own meshes, but each of them in its level's detail. The enemy's full models are first rid of whatever
// can't be seen even with the thing filling the screen (trim). Our own jet is never touched: only its shadow's hidden
// second drawing uses rough copies (shadowCopies).
const PX = [260, 90, 30, 10];     // on screen smaller than this many pixels: level 1, 2, 3, 4
const OFF = 0.35;                 // (how far off a level's surface may be there, pixels)
export const LOD_MIN_PX = 1.3;    // ground things smaller than this aren't drawn at all
const FULL = 1000;                // (the full models are held to the same at this size)
const BACK = 1.15;                // (a level is left again a little later than it's entered, so it never flickers)

let simp = null;
export const lodWorks = () => !!simp && lodOn;
export async function lodReady() {
  if (simp) return; const m = (await import('three/examples/jsm/libs/meshopt_simplifier.module.js')).MeshoptSimplifier;
  if (!m.supported) return;
  try { await m.ready; simp = m; } catch (e) { console.warn('low detail off: the simplifier could not start', e); }   // (a page that forbids WebAssembly: everything in full, never a stuck loading screen)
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
export function weld(g) {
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
// simplified until it's off by `err` metres: its shape, and its paint too (how far a spot of its texture may slide over the
// surface: the texture's own scale, metres a unit, measured), and its shading by about 6 degrees. Small loose pieces (a
// gun's barrels) dropped only if `prune`; `own` a full model's: its edges left alone, and its texture's seams kept
function reduce(g, err, prune, own) {
  const P = g.attributes.position.array, N = g.attributes.normal?.array, U = g.attributes.uv?.array, I = g.index.array, n = P.length / 3, A = new Float32Array(n * 5);
  for (let i = 0; i < n; i++) { if (N) for (let c = 0; c < 3; c++) A[i * 5 + c] = N[i * 3 + c]; if (U) { A[i * 5 + 3] = U[i * 2]; A[i * 5 + 4] = U[i * 2 + 1]; } }
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (let i = 0; i < P.length; i++) { const c = i % 3; if (P[i] < lo[c]) lo[c] = P[i]; if (P[i] > hi[c]) hi[c] = P[i]; }
  const ext = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], 1e-6); let a3 = 0, a2 = 0;
  if (U) for (let t = 0; t + 2 < I.length; t += 3) {
    const a = I[t], b = I[t + 1], c = I[t + 2], x1 = P[b * 3] - P[a * 3], y1 = P[b * 3 + 1] - P[a * 3 + 1], z1 = P[b * 3 + 2] - P[a * 3 + 2], x2 = P[c * 3] - P[a * 3], y2 = P[c * 3 + 1] - P[a * 3 + 1], z2 = P[c * 3 + 2] - P[a * 3 + 2];
    a3 += Math.hypot(y1 * z2 - z1 * y2, z1 * x2 - x1 * z2, x1 * y2 - y1 * x2); a2 += Math.abs((U[b * 2] - U[a * 2]) * (U[c * 2 + 1] - U[a * 2 + 1]) - (U[c * 2] - U[a * 2]) * (U[b * 2 + 1] - U[a * 2 + 1]));
  }
  // (the simplifier weighs attributes against lengths over the mesh's extent)
  // (a level's paint may slide further: it's only ever a few dozen pixels big)
  const wn = N ? (own ? 10 : 4) * err / ext : 0, wu = a2 > 1e-9 ? (own ? 1 : 0.2) * Math.min(Math.sqrt(a3 / a2), 200) / ext : 0;
  const [ix] = simp.simplifyWithAttributes(Uint32Array.from(I), P, 3, A, 5, [wn, wn, wn, wu, wu], null, 0, err, ['ErrorAbsolute', ...(prune ? ['Prune'] : []), own ? 'LockBorder' : 'Permissive']);
  const to = new Int32Array(n).fill(-1), keep = [], out = new Uint32Array(ix.length);
  for (let i = 0; i < ix.length; i++) { let j = to[ix[i]]; if (j < 0) { j = to[ix[i]] = keep.length; keep.push(ix[i]); } out[i] = j; }
  return pick(g, keep, out);
}
// a material's colours put into the corners themselves (its picture read where each corner lies on it), so everything can
// share one plain material: only for things a few pixels big
const pics = new WeakMap(), PLAIN = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
let plainMat = null;
function paintIn(g, mat) {
  const n = g.attributes.position.count, C = new Float32Array(n * 3), U = g.attributes.uv, V = mat.vertexColors && g.attributes.color, t = mat.map, img = t?.image, c = new THREE.Color(); let px = null; const N = 32;
  if (img?.width && U) {
    px = pics.get(img); if (!px) { const cv = document.createElement('canvas'); cv.width = cv.height = N; const x = cv.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, N, N); pics.set(img, px = x.getImageData(0, 0, N, N).data); }
    t.updateMatrix();
  }
  const uv = new THREE.Vector2();
  for (let i = 0; i < n; i++) {
    if (px) { uv.set(U.getX(i), U.getY(i)); t.transformUv(uv); const o = (Math.min(N - 1, Math.floor(uv.y * N)) * N + Math.min(N - 1, Math.floor(uv.x * N))) * 4; c.setRGB(px[o] / 255, px[o + 1] / 255, px[o + 2] / 255, t.colorSpace || THREE.NoColorSpace); } else c.setRGB(1, 1, 1);
    c.multiply(mat.color); if (V) { c.r *= V.getX(i); c.g *= V.getY(i); c.b *= V.getZ(i); }
    C[i * 3] = c.r; C[i * 3 + 1] = c.g; C[i * 3 + 2] = c.b;
  }
  const out = new THREE.BufferGeometry(); out.setAttribute('position', g.attributes.position); if (g.attributes.normal) out.setAttribute('normal', g.attributes.normal); else out.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3).fill(0.577), 3));
  out.setAttribute('color', new THREE.BufferAttribute(C, 3)); out.setIndex(g.index);
  return { geo: out, mat: plainMat ||= PLAIN() };
}
// two materials that draw alike (the models carry copies of the same one: each missile, each pod)
const sig = (m) => [m.type, m.side, m.transparent, m.opacity, m.alphaTest, m.depthWrite, m.vertexColors, m.flatShading, m.color?.getHex(), m.roughness?.toFixed(2), m.metalness?.toFixed(2), m.emissive?.getHex(),
  ...['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap'].map(k => m[k]?.uuid), m.onBeforeCompile === THREE.Material.prototype.onBeforeCompile ? '' : m.uuid].join('|');

// one mesh's own geometry simplified (a full model's: its edges, where it meets the next piece, left alone). Each geometry
// once a size
const thin = new WeakMap(), ONE = new THREE.Matrix4(), tri = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;
function thinner(m, err) {
  const g = m.geometry, k = Math.round(err * 1e5); let e = thin.get(g); if (!e) thin.set(g, e = new Map());
  if (!e.has(k)) { const r = reduce(weld(plain(m, ONE)), err, false, true); e.set(k, tri(r) < tri(g) * 0.92 && r.index.count ? r : g); }
  return e.get(k);
}
// a damaged jet's piece (its geometry g, drawn at `scale`) in level k's detail: as free as the merged ones, each made from the
// one before, and nothing at all where it's too small to see. All made at load (lodLevels), never in the middle of a fight
const bits = new WeakMap();
function bit(g, scale, big, k) {
  const id = Math.round(OFF * big / scale * 1e4); let e = bits.get(g); if (!e) bits.set(g, e = new Map()); let l = e.get(id);
  if (!l) { e.set(id, l = [g]); let w = weld(plain({ geometry: g }, ONE)); PX.slice(0, -1).forEach((px, n) => { w = w.index.count ? reduce(w, OFF * big / px / scale, n > 0) : w; l.push(w); }); }
  return l[k];
}
// (what can be simplified: plain meshes whose vertices nothing moves)
const okMesh = (m) => m.isMesh && !m.isInstancedMesh && !m.isSkinnedMesh && !Array.isArray(m.material) && m.material.type !== 'ShaderMaterial' && m.geometry?.attributes.position
  && !m.geometry.morphAttributes?.position && !m.geometry.isInstancedBufferGeometry && !(m.geometry.groups?.length > 1) && m.geometry.attributes.position.count > 60 && !m.geometry.attributes.position.version;
const scaleOf = (m) => { const s = new THREE.Vector3().setFromMatrixScale(m.matrixWorld); return Math.max(s.x, s.y, s.z) || 1; };
function sizeOf(o) { const b = new THREE.Box3(), q = new THREE.Box3(); o.updateMatrixWorld(true); o.traverseVisible(m => { if (okMesh(m) && !m.material.transparent) { m.geometry.computeBoundingBox(); b.union(q.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld)); } });
  const s = b.isEmpty() ? new THREE.Vector3() : b.getSize(new THREE.Vector3()); return Math.max(s.x, s.y, s.z); }
// a full model rid of the triangles nobody can see: off by at most OFF pixels with the whole thing FULL pixels big. (Welding
// alone also halves the work: the baked models list every corner of every triangle.) Answers the triangles before and after
function trim(o, big = sizeOf(o)) {
  if (!simp || !big) return null; const err = OFF * big / FULL, was = new Map(); let a = 0, b = 0;
  o.traverse(m => { if (!okMesh(m)) return; const s = new THREE.Vector3().setFromMatrixScale(m.matrixWorld), g = m.geometry; a += tri(g); if (!was.has(g)) was.set(g, thinner(m, err / Math.max(1e-6, s.x, s.y, s.z))); m.geometry = was.get(g); b += tri(m.geometry); });
  return [Math.round(a), Math.round(b)];
}
// our own jet's shadow: only an outline in a small picture (11 cm a pixel), so drawn from rough copies: draw(fn) swaps them
// in around fn; the smallest pieces aren't drawn at all (layer 5: main.js playerShadow)
export function shadowCopies(o, layer) {
  const list = []; if (!simp) return (fn) => fn();
  o.updateMatrixWorld(true);
  o.traverse(m => {
    if (!m.isMesh || m.material.type === 'ShaderMaterial' || Array.isArray(m.material)) return;
    if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere(); const s = new THREE.Vector3().setFromMatrixScale(m.matrixWorld), k = Math.max(s.x, s.y, s.z);
    if (m.geometry.boundingSphere.radius * k < 0.3) { m.layers.disable(layer); return; }
    if (!okMesh(m)) return; const g = new THREE.BufferGeometry(); g.setAttribute('position', m.geometry.attributes.position); g.index = m.geometry.index;   // (its shape alone)
    const low = reduce(weld(plain({ geometry: g }, ONE)), 0.05 / k, true); if (low.index.count && tri(low) < tri(m.geometry) * 0.8) list.push([m, m.geometry, low]);
  });
  return (fn) => { for (const [m, g, l] of list) if (m.geometry === g) m.geometry = l; fn(); for (const [m, g, l] of list) if (m.geometry === l) m.geometry = g; };
}

// a finished level's plain-coloured pieces (each its own material) as one mesh (palette.js)
function joined(list) {
  const by = new Map(), out = [];
  for (const q of list) { const k = q.geo.attributes.normal ? paletteKey(q.mat) : null; if (k === null) { out.push(q); continue; } const id = [q.at, q.order, k].join('|'); by.has(id) ? by.get(id).push(q) : by.set(id, [q]); }
  for (const l of by.values()) {
    if (l.length < 2) { out.push(...l); continue; }
    const geo = paletteGeo(l.map(q => ({ geo: q.geo, mat: q.mat }))); geo.computeBoundingSphere(); out.push({ ...l[0], geo, mat: paletteMat(l[0].mat) });
  }
  return out;
}

// the levels of a model as it stands (hidden things left out): per level a list of { geo, mat, at }, `at` the turning node
// (turn(o): a turret, a radar dish, a propeller) it rides, counted in the order they come in the model, -1 the model
// itself. At the smallest level nothing turns: all one. Made once for a model
const made = new WeakMap();
export function lodLevels(proto, turn = () => false, flat = false) {   // (flat: a ground thing, which never comes apart)
  if (!simp) return null; if (made.has(proto)) return made.get(proto);
  const t0 = performance.now(), trimmed = trim(proto); proto.updateMatrixWorld(true);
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
    const last = l === PX.length - 1;
    if (last && flat) from = from.map(q => ({ ...q, ...paintIn(q.geo, q.mat), key: 'flat' }));   // (one plain material, the paint in its corners)
    if (last && (nodes.length || flat)) {   // (the smallest: the turning pieces merged in where they stand)
      const all = new Map(); for (const q of from) { const e = all.get(q.key); if (e) e.geos.push(home(q)); else all.set(q.key, { ...q, at: -1, geos: [home(q)] }); }
      from = [...all.values()].map(({ geos, ...q }) => ({ ...q, geo: one(geos) }));
    }
    // (what turns is held closer: guns and launch rails are thin)
    from = from.map(q => ({ ...q, geo: reduce(q.geo, OFF * (q.at < 0 ? 1 : 0.4) * big / px, last) })).filter(q => q.geo.index.count);
    for (const q of from) q.geo.computeBoundingSphere();
    levels.push(joined(from));
  });
  const tris = [base, ...levels].map(l => l.reduce((n, q) => n + q.geo.index.count / 3, 0));
  if (!flat) { proto.updateMatrixWorld(true); proto.traverse(m => { if (okMesh(m)) bit(m.geometry, scaleOf(m), big, 0); }); }
  const L = { big, levels, tris, turn, trimmed, ms: performance.now() - t0 }; made.set(proto, L); return L;
}

// the things that switch, this run's (main.js empties it at a run's start)
let live = [];
export function lodClear() { live = []; }
// o: an object in the scene, a copy of the model L was made from. pieces(): must it keep its own meshes just now (damaged,
// falling, its bay open)? min: not drawn at all under this many pixels
export function lodOf(o, L, { pieces = () => false, min = 0 } = {}) {
  if (!L) return null;
  const meshes = [], nodes = []; o.traverse(m => { if (m.isMesh) meshes.push([m, m.layers.mask]); if (m !== o && L.turn(m)) nodes.push(m); });
  const steps = L.levels.map(l => l.map(q => {
    const m = new THREE.Mesh(q.geo, q.mat); m.name = 'lod'; m.renderOrder = q.order; m.matrixAutoUpdate = false; m.visible = false; m.userData.lod = true;
    (q.at < 0 ? o : nodes[q.at] || o).add(m); return m;
  }));
  const E = { o, L, on: 0, det: 0, pieces, min,
    set(k) {   // 0 its own meshes, 1.. a level's merged ones, past them nothing
      if (k === E.on) return; const was = E.on; E.on = k;
      if (!was !== !k) for (const [m, mask] of meshes) m.layers.mask = k ? 0 : mask;   // (by its layers: what the game shows and hides stays its own)
      if (was) for (const m of steps[was - 1] || []) m.visible = false;
      if (k) for (const m of steps[k - 1] || []) m.visible = true;
    },
    detail(k) {   // its own meshes in level k's detail (made when first needed)
      if (k === E.det) return; E.det = k;
      for (const q of meshes) { const m = q[0]; q[2] ??= okMesh(m) ? m.geometry : false; if (q[2]) m.geometry = bit(q[2], q[3] ??= scaleOf(m), L.big, k); }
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
    if (lodOn) while (k < PX.length && ((E.on || E.det) > k ? up : px) < PX[k]) k++;
    if (k && k < PX.length && E.pieces()) { E.detail(k); E.set(0); continue; }   // (at the smallest nobody can tell)
    E.detail(0);
    if (E.min && (E.on === NONE ? up : px) < E.min) k = NONE;
    E.set(k);
  }
  if (gone) live = live.filter(E => E.o.parent);   // (a wreck cleared away)
}
export const lodStats = () => live.map(E => ({ e: E, on: E.on, det: E.det, tris: E.L.tris, trimmed: E.L.trimmed, big: E.L.big, calls: E.L.levels.map(l => l.length), what: E.o.userData.role || E.o.userData.ground?.type || '', vis: E.o.visible }));
