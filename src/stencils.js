import * as THREE from 'three';
import { DecalGeometry } from 'three/examples/jsm/geometries/DecalGeometry.js';
import { facingPart } from './jet.js';

// The small service markings on a jet's skin (the F-22's): small dark grey lettering (NO STEP along the edges, little
// labels by the panels), nothing coloured. No names, numbers or insignia. Drawn once onto one texture at PX pixels a metre, laid onto whatever skin lies
// under each as decals, one mesh per piece of the airframe, so they turn and break off with it.
const PX = 560, INK = 'rgba(38,41,45,0.86)';
const text = (s, cap = 0.045, ink = INK) => ({ w: 0.02 + s.length * cap * 0.80, h: cap * 1.5, draw(g, w, h) { g.fillStyle = ink; g.font = `700 ${cap * PX * 1.38}px Rajdhani, "Arial Narrow", Arial, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(s, w / 2, h / 2 + 1, w * 0.97); } });
const block = (rows, cap = 0.026) => ({ w: Math.max(...rows.map(r => r.length)) * cap * 0.8 + 0.03, h: rows.length * cap * 1.5 + 0.02, draw(g, w, h) { g.fillStyle = INK; g.font = `700 ${cap * PX * 1.38}px Rajdhani, "Arial Narrow", Arial, sans-serif`; g.textAlign = 'left'; g.textBaseline = 'middle'; rows.forEach((r, i) => g.fillText(r, 6, (i + 0.5) * cap * 1.5 * PX + 5, w - 10)); } });
const KIND = {
  nostep: text('NO STEP', 0.054), nopush: text('NO PUSH', 0.036), hoist: text('HOIST', 0.034),
  fuel: block(['FUEL ACCESS', 'GROUND BEFORE', 'SERVICING']), latch: block(['PUSH TO OPEN', 'LATCH FLUSH']), vent: block(['VENT', 'KEEP CLEAR']), hyd: block(['HYDRAULIC', 'SERVICE PORT']), data: block(['INSPECT SEAL', 'BEFORE FLIGHT', 'SEE CARD']),
};
let atlas = null;
function sheet() {
  if (atlas) return atlas;
  const W = 1024, at = {}; let x = 4, y = 4, row = 0;
  for (const [k, m] of Object.entries(KIND).sort((a, b) => b[1].h - a[1].h)) { const w = Math.ceil(m.w * PX), h = Math.ceil(m.h * PX); if (x + w + 4 > W) { x = 4; y += row + 6; row = 0; } at[k] = [x, y, w, h]; x += w + 6; row = Math.max(row, h); }
  const H = THREE.MathUtils.ceilPowerOfTwo(y + row + 4), c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  for (const [k, [px, py, w, h]] of Object.entries(at)) { g.save(); g.translate(px, py); KIND[k].draw(g, w, h); g.restore(); }
  return atlas = { c, W, H, at };
}
// list: { k (a KIND), at: [x, y, z] (a point above the skin, model space), n: the way the skin there faces, r: the way the
// marking reads (left to right), s: size (1) }
export function addStencils(model, meshes, list, { depth = 0.5 } = {}) {
  const A = sheet(), map = new THREE.CanvasTexture(A.c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 16;
  const mat = new THREE.MeshStandardMaterial({ map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: 0.6, metalness: 0.15 });
  model.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(), out = new Map(), face = new Map(), box = new Map(meshes.map(m => [m, new THREE.Box3().setFromObject(m)])), B = new THREE.Box3();
  const inv = new Map(meshes.map(m => [m, new THREE.Matrix4().copy(m.matrixWorld).invert()]));
  for (const { k, at, n, r, s = 1 } of list) {
    const N = new THREE.Vector3(...n).normalize().transformDirection(model.matrixWorld), X = new THREE.Vector3(...r).transformDirection(model.matrixWorld);
    ray.set(model.localToWorld(new THREE.Vector3(...at)), N.clone().negate()); const hit = ray.intersectObjects(meshes, false)[0]; if (!hit) continue;
    X.addScaledVector(N, -X.dot(N)).normalize();
    const rot = new THREE.Euler().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, new THREE.Vector3().crossVectors(N, X), N));
    const [px, py, pw, ph] = A.at[k], w = pw / PX * s, h = ph / PX * s; B.setFromCenterAndSize(hit.point, new THREE.Vector3().setScalar(Math.hypot(w, h, depth)));
    const key = N.toArray().map(v => v.toFixed(3)).join();
    for (const m of meshes) {
      if (!box.get(m).intersectsBox(B)) continue;
      let F = face.get(m); if (!F) face.set(m, F = new Map()); let f = F.get(key); if (!f) F.set(key, f = facingPart(m, N));
      if (!f.geometry.attributes.position.count) continue;
      const g = new DecalGeometry(f, hit.point, rot, new THREE.Vector3(w, h, depth)); if (!g.attributes.position.count) { g.dispose(); continue; }
      const u = g.attributes.uv; for (let i = 0; i < u.count; i++) u.setXY(i, (px + u.getX(i) * pw) / A.W, 1 - (py + (1 - u.getY(i)) * ph) / A.H);
      g.applyMatrix4(inv.get(m));
      let q = out.get(m); if (!q) out.set(m, q = { position: [], normal: [], uv: [] });
      for (const a of Object.keys(q)) for (const v of g.attributes[a].array) q[a].push(v);
      g.dispose();
    }
  }
  for (const F of face.values()) for (const f of F.values()) f.geometry.dispose();
  for (const [m, q] of out) {
    const g = new THREE.BufferGeometry(); for (const [a, v] of Object.entries(q)) g.setAttribute(a, new THREE.Float32BufferAttribute(v, a === 'uv' ? 2 : 3));
    const o = new THREE.Mesh(g, mat); o.name = 'stencils'; o.userData.decal = o.userData.noSplit = o.userData.noBulk = true; m.add(o);
  }
}
