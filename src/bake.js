import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { paletteKey, paletteGeo, paletteMat } from './palette.js';
import { weld } from './lod.js';

// Fewer draw calls, the same picture: meshes that are rigidly attached together (the same parent, nothing moving them
// on their own) and drawn the same way (the same material, the same vertex attributes and shadow settings) are baked
// into one mesh under that parent. Whatever moves on its own stays as it is: the caller's probe runs the model through
// its animations (surfaces, gear, doors, engine...) and every mesh whose transform, visibility or vertices change is
// left alone. Hidden meshes, meshes with children, and anything `skip` says are left alone too.
// probe(check): put the model through its states, calling check() after each; it must leave the model as it found it.
// palette: plain-coloured pieces of different materials baked together too (palette.js); not for what is simplified later
// (the enemy's models: lod.js does it to each finished level instead)
export function bakeRigid(root, { probe = null, skip = null, palette = false } = {}) {
  const nodes = [], meshes = [];
  root.traverse(o => { nodes.push(o); if (o.isMesh) meshes.push(o); });
  const moving = new Set(), look = (m) => [m, m.color?.getHex(), m.emissive?.getHex(), m.emissiveIntensity, m.roughness, m.metalness, m.opacity, m.transparent, m.visible].join(), live = new Set();   // (live: materials the game changes as it goes)
  root.updateMatrixWorld(true);   // (matrices current first: a stale one would look like movement)
  if (probe) {
    const state = (o) => [o.position.clone(), o.quaternion.clone(), o.scale.clone(), o.visible, o.matrix.clone(), o.geometry?.attributes.position?.version, o.geometry, o.material];
    const mats = new Map(); for (const o of meshes) for (const m of [].concat(o.material)) mats.set(m, look(m));
    const snap = new Map(nodes.map(o => [o, state(o)]));
    probe(() => {
      for (const [m, l] of mats) if (!live.has(m) && look(m) !== l) live.add(m);
      for (const o of nodes) {
        if (moving.has(o)) continue;
        const s = snap.get(o);
        if (!o.position.equals(s[0]) || !o.quaternion.equals(s[1]) || !o.scale.equals(s[2]) || o.visible !== s[3] || !o.matrix.equals(s[4])
          || o.geometry !== s[6] || o.material !== s[7] || o.geometry?.attributes.position?.version !== s[5]) moving.add(o);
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
    const pk = palette && g.attributes.normal && !live.has(m) ? paletteKey(m) : null;   // (plain: with any other plain one)
    const key = [a.uuid, ...(pk !== null ? [pk] : [m.uuid, Object.keys(g.attributes).sort().map(k => { const t = g.attributes[k]; return k + t.itemSize + (t.normalized ? 'n' : '') + (t.array || t.data?.array)?.constructor.name; }).join(',')]), o.castShadow, o.receiveShadow, o.renderOrder, o.frustumCulled, o.layers.mask].join('|');
    if (!groups.has(key)) { groups.set(key, []); groups.get(key).anchor = a; }   // (kept here, never on the meshes: one left on a mesh that wasn't merged after all made every clone of the model fail)
    groups.get(key).push(o);
  }
  let saved = 0;
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const a = list.anchor, inv = new THREE.Matrix4().copy(a.matrixWorld).invert(), M = new THREE.Matrix4();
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
    const f = list[0], sets = (o) => Object.keys(o.geometry.attributes).sort().join(','), many = list.some(o => o.material !== f.material || sets(o) !== sets(f));   // (plain pieces of one paint, some of them carrying texture places they don't use: joined as the palette's do)
    let merged = many ? paletteGeo(geos.map((geo, k) => ({ geo, mat: list[k].material }))) : mergeGeometries(geos);
    if (!merged) { console.warn('bake: not merged', root.name || root.userData?.role || '', f.name); continue; }
    // (every triangle's corners were listed on their own: the ones exactly alike shared again, so the card works each out once)
    if (Object.values(merged.attributes).every(t => t.array instanceof Float32Array && !t.isInterleavedBufferAttribute)) { merged.setIndex([...Array(merged.attributes.position.count).keys()]); merged = weld(merged); }
    const mesh = new THREE.Mesh(merged, many ? paletteMat(f.material) : f.material);
    Object.assign(mesh, { castShadow: f.castShadow, receiveShadow: f.receiveShadow, renderOrder: f.renderOrder, frustumCulled: f.frustumCulled, name: 'baked' });
    mesh.layers.mask = f.layers.mask;
    mesh.userData = { ...f.userData, baked: list.length };
    a.add(mesh);
    for (const o of list) o.removeFromParent();
    saved += list.length - 1;
  }
  bakeRigid.last = { meshes: meshes.length, moving: [...moving].filter(o => o.isMesh).length, movingNodes: moving.size, anchors: anchors.size, groups: groups.size, saved,
    tagged: nodes.filter(o => o !== root && !o.isMesh && tagged(o)).length };
  return saved;
}
