import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Plain-coloured pieces drawn as one, the same picture: a missile is eight materials that differ only in their colour,
// roughness and metalness (so eight draw calls); those three put into the corners, one material draws them all. Used by
// bake.js (our own jet, its stores, the missiles in flight) and lod.js (each low-detail level).
const MAPS = ['map', 'alphaMap', 'aoMap', 'bumpMap', 'displacementMap', 'emissiveMap', 'envMap', 'lightMap', 'metalnessMap', 'normalMap', 'roughnessMap'];
const plainShader = THREE.Material.prototype.onBeforeCompile;
// what a plain material must share with another to be drawn with it (null: it isn't a plain one, leave it alone)
export function paletteKey(m) {
  if (m.type !== 'MeshStandardMaterial' || m.onBeforeCompile !== plainShader || MAPS.some(k => m[k]) || m.transparent || m.opacity !== 1 || m.alphaTest || m.alphaHash || m.wireframe || m.flatShading
    || m.emissive.r || m.emissive.g || m.emissive.b || m.clippingPlanes?.length || m.polygonOffset || m.blending !== THREE.NormalBlending || !m.visible || !m.colorWrite || !m.depthTest || !m.depthWrite || m.stencilWrite || m.defines && Object.keys(m.defines).some(k => k !== 'STANDARD')) return null;
  return [m.side, m.shadowSide, m.envMapIntensity, m.fog, m.toneMapped, m.dithering, m.depthFunc].join('|');
}
// geometries (each already in the shared space; all indexed or none) and their plain materials as one geometry
export function paletteGeo(list) {
  const out = list.map(({ geo, mat }) => {
    const n = geo.attributes.position.count, C = new Float32Array(n * 3), R = new Float32Array(n * 2), V = mat.vertexColors && geo.attributes.color, { r, g, b } = mat.color;
    for (let i = 0; i < n; i++) {
      C[i * 3] = r * (V ? V.getX(i) : 1); C[i * 3 + 1] = g * (V ? V.getY(i) : 1); C[i * 3 + 2] = b * (V ? V.getZ(i) : 1);
      R[i * 2] = mat.roughness; R[i * 2 + 1] = mat.metalness;
    }
    const q = new THREE.BufferGeometry(); q.setAttribute('position', geo.attributes.position); q.setAttribute('normal', geo.attributes.normal);
    q.setAttribute('color', new THREE.BufferAttribute(C, 3)); q.setAttribute('aRM', new THREE.BufferAttribute(R, 2)); if (geo.index) q.setIndex(geo.index);
    return q;
  });
  return mergeGeometries(out);
}
// the material that draws them (a class of its own, so a copy of it (damage, a fade, a missile's own) keeps its shader)
class PaletteMaterial extends THREE.MeshStandardMaterial {
  onBeforeCompile(sh) {
    sh.vertexShader = 'attribute vec2 aRM; varying vec2 vRM;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vRM = aRM;');
    sh.fragmentShader = 'varying vec2 vRM;\n' + sh.fragmentShader.replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = vRM.x;').replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n  metalnessFactor = vRM.y;');
  }
  customProgramCacheKey() { return 'palette'; }
}
// one like `m` in everything but the colour and shine, which are in the corners
export function paletteMat(m) {
  const p = new PaletteMaterial({ color: 0xffffff, vertexColors: true, side: m.side, shadowSide: m.shadowSide, envMapIntensity: m.envMapIntensity, fog: m.fog, toneMapped: m.toneMapped, dithering: m.dithering, depthFunc: m.depthFunc });
  p.name = 'palette'; return p;
}
