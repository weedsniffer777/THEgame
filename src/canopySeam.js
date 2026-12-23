import * as THREE from 'three';

// The edge of a canopy, made from the glass itself: along every open edge of its mesh a dark rubber seal, a band of
// painted metal frame, and a fine dark line where the frame meets the glass. Laid on the glass (its own triangles cut
// down fine near the edge and clipped to each band), a hair proud of it, as children of the glass, so it opens with it.
// bands: [[from, to (metres in from the edge), material], ...]
const std = (c, metalness, roughness) => new THREE.MeshStandardMaterial({ color: c, metalness, roughness, side: THREE.DoubleSide });
export function canopySeam(glass, { frame = 0x6d7175, metal = 0.45, w = 0.05, seal = 0.011 } = {}) {
  const src = glass.geometry.index ? glass.geometry.toNonIndexed() : glass.geometry, a = src.attributes.position, V = [], ids = new Map(), tri = [];
  for (let i = 0; i < a.count; i++) {
    const k = `${Math.round(a.getX(i) * 5000)},${Math.round(a.getY(i) * 5000)},${Math.round(a.getZ(i) * 5000)}`;
    let q = ids.get(k); if (q === undefined) { ids.set(k, q = V.length); V.push(new THREE.Vector3().fromBufferAttribute(a, i)); } tri.push(q);
  }
  const nv = V.map(() => new THREE.Vector3()), edges = new Map(), n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), T = [];
  for (let i = 0; i < tri.length; i += 3) {
    const t = [tri[i], tri[i + 1], tri[i + 2]]; if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2]) continue;
    n.crossVectors(e1.subVectors(V[t[1]], V[t[0]]), e2.subVectors(V[t[2]], V[t[0]])); T.push(t);
    for (let k = 0; k < 3; k++) { nv[t[k]].add(n); const A = t[k], B = t[(k + 1) % 3], id = A < B ? A + ',' + B : B + ',' + A; const E = edges.get(id); if (E) E.n++; else edges.set(id, { n: 1, a: V[A], b: V[B] }); }
  }
  for (const v of nv) v.normalize();
  const rim = [...edges.values()].filter(e => e.n === 1).map(e => new THREE.Line3(e.a, e.b)), c = new THREE.Vector3();
  const dist = (p) => { let m = 1e9; for (const l of rim) m = Math.min(m, l.closestPointToPoint(p, true, c).distanceToSquared(p)); return Math.sqrt(m); };
  // fine triangles near the edge, each corner with its normal and how far in it is
  const fine = [], mid = (p, q) => { const x = { p: p.p.clone().add(q.p).multiplyScalar(0.5), n: p.n.clone().add(q.n).normalize() }; x.d = dist(x.p); return x; };
  const cut = (A, B, C, depth) => {
    const l = Math.max(A.p.distanceTo(B.p), B.p.distanceTo(C.p), C.p.distanceTo(A.p)); if (Math.min(A.d, B.d, C.d) - l > w + 0.02) return;
    if (l > 0.035 && depth < 9) {   // (the longest side halved: no slivers)
      const [P, Q, R] = l === A.p.distanceTo(B.p) ? [A, B, C] : l === B.p.distanceTo(C.p) ? [B, C, A] : [C, A, B], m = mid(P, Q);
      cut(P, m, R, depth + 1); cut(m, Q, R, depth + 1); return;
    }
    fine.push([A, B, C]);
  };
  for (const t of T) cut(...t.map(i => ({ p: V[i], n: nv[i], d: dist(V[i]) })), 0);
  const clip = (poly, at, sg) => { const out = []; for (let i = 0; i < poly.length; i++) { const A = poly[i], B = poly[(i + 1) % poly.length], da = (A.d - at) * sg, db = (B.d - at) * sg; if (da >= 0) out.push(A); if (da * db < 0) { const k = da / (da - db); out.push({ p: A.p.clone().lerp(B.p, k), n: A.n.clone().lerp(B.n, k).normalize(), d: at }); } } return out; };
  const dark = std(0x17181a, 0, 0.8), paint = std(frame, metal, 0.5);
  for (const [d0, d1, mat, lift] of [[0, seal, dark, 0.0025], [seal, w, paint, 0.003], [w, w + 0.006, dark, 0.0025]]) {
    const pos = [], nor = [];
    for (const f of fine) {
      let q = clip(f, d0, 1); if (q.length > 2) q = clip(q, d1, -1);
      for (let i = 2; i < q.length; i++) for (const v of [q[0], q[i - 1], q[i]]) { pos.push(v.p.x + v.n.x * lift, v.p.y + v.n.y * lift, v.p.z + v.n.z * lift); nor.push(v.n.x, v.n.y, v.n.z); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    const m = new THREE.Mesh(g, mat); m.name = 'canopySeam'; m.userData.noSplit = m.userData.noBulk = true; glass.add(m);
  }
}
