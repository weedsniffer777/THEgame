import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Fewer draw calls, the same picture: meshes that are rigidly attached together (the same parent, nothing moving them
// on their own) and drawn the same way (the same material, the same vertex attributes and shadow settings) are baked
// into one mesh under that parent. Whatever moves on its own stays as it is: the caller's probe runs the model through
// its animations (surfaces, gear, doors, engine...) and every mesh whose transform, visibility or vertices change is
// left alone. Hidden meshes, meshes with children, and anything `skip` says are left alone too.
// probe(check): put the model through its states, calling check() after each; it must leave the model as it found it.
export function bakeRigid(root, { probe = null, skip = null } = {}) {
  const nodes = [], meshes = [];
  root.traverse(o => { nodes.push(o); if (o.isMesh) meshes.push(o); });
  const moving = new Set();
  root.updateMatrixWorld(true);   // (matrices current first: a stale one would look like movement)
  if (probe) {
    const state = (o) => [o.position.clone(), o.quaternion.clone(), o.scale.clone(), o.visible, o.matrix.clone(), o.geometry?.attributes.position?.version, o.geometry];
    const snap = new Map(nodes.map(o => [o, state(o)]));
    probe(() => {
      for (const o of nodes) {
        if (moving.has(o)) continue;
        const s = snap.get(o);
        if (!o.position.equals(s[0]) || !o.quaternion.equals(s[1]) || !o.scale.equals(s[2]) || o.visible !== s[3] || !o.matrix.equals(s[4])
          || o.geometry !== s[6] || o.geometry?.attributes.position?.version !== s[5]) moving.add(o);
      }
    });
  }
  // each mesh's rigid frame: the nearest ancestor that matters (the root, anything that moves or switches on its own,
  // anything the game tags (damage parts, missiles, propellers, doors...)); intermediate nodes in between never move
  const tagged = (o) => Object.keys(o.userData).some(k => k !== 'name');   // (the glTF loader's own name doesn't count)
  const anchors = new Set([root]);
  for (const o of nodes) if (o !== root && !o.isMesh && (moving.has(o) || tagged(o) || /^(part:|bay)/.test(o.name))) anchors.add(o);
  const anchorOf = (o) => { let p = o.parent; while (p && !anchors.has(p)) { if (!p.visible) return null; p = p.parent; } return p; };
  const groups = new Map();
  root.updateMatrixWorld(true);
  for (const o of meshes) {
    if (moving.has(o) || !o.visible || o.children.length || !o.parent || o.isInstancedMesh || o.isSkinnedMesh || Array.isArray(o.material)) continue;
    if (skip && skip(o)) continue;
    const m = o.material, g = o.geometry;
    if (!(m.isMeshStandardMaterial || m.isMeshBasicMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial)) continue;
    if (!g.attributes.position || g.morphAttributes?.position || g.groups?.length > 1) continue;
    const a = anchorOf(o); if (!a) continue;
    o.userData.__anchor = a;
    const key = [a.uuid, m.uuid, Object.keys(g.attributes).sort().join(','), o.castShadow, o.receiveShadow, o.renderOrder, o.frustumCulled, o.layers.mask].join('|');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(o);
  }
  let saved = 0;
  for (const list of groups.values()) {
    if (list.length < 2) { delete list[0].userData.__anchor; continue; }
    const a = list[0].userData.__anchor, inv = new THREE.Matrix4().copy(a.matrixWorld).invert(), M = new THREE.Matrix4();
    const geos = list.map(o => {
      M.multiplyMatrices(inv, o.matrixWorld);   // (the mesh in its rigid frame's space)
      const gg = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      gg.applyMatrix4(M);
      if (M.determinant() < 0) {   // (mirrored: the winding flipped back)
        const n = gg.attributes.position.count;
        for (const at of Object.values(gg.attributes)) for (let k = 0; k < n; k += 3) for (let c = 0; c < at.itemSize; c++) {
          const a = at.getComponent(k + 1, c); at.setComponent(k + 1, c, at.getComponent(k + 2, c)); at.setComponent(k + 2, c, a);
        }
      }
      return gg;
    });
    const merged = mergeGeometries(geos);
    if (!merged) continue;
    const f = list[0], mesh = new THREE.Mesh(merged, f.material);
    Object.assign(mesh, { castShadow: f.castShadow, receiveShadow: f.receiveShadow, renderOrder: f.renderOrder, frustumCulled: f.frustumCulled, name: 'baked' });
    mesh.layers.mask = f.layers.mask;
    const { __anchor, ...ud } = f.userData; mesh.userData = { ...ud, baked: list.length };
    a.add(mesh);
    for (const o of list) o.removeFromParent();
    saved += list.length - 1;
  }
  bakeRigid.last = { meshes: meshes.length, moving: [...moving].filter(o => o.isMesh).length, movingNodes: moving.size, anchors: anchors.size, groups: groups.size, saved,
    tagged: nodes.filter(o => o !== root && !o.isMesh && tagged(o)).length };
  return saved;
}
