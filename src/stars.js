import * as THREE from 'three';
import { DecalGeometry } from 'three/examples/jsm/geometries/DecalGeometry.js';
import { facingPart } from './jet.js';

// Red stars edged in white, laid onto a jet's skin at load (the Su-30 the player flies: su30.js; the Su-25's are in its
// paint). at: [x, y, z] in the model's space, n the way that skin faces, up the way the star's top points, r its radius.
// Each goes onto every mesh of the airframe under it, as a child, so it moves and breaks off with that piece.
function starTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  const star = (R, fill) => { g.beginPath(); for (let k = 0; k < 10; k++) { const a = k * Math.PI / 5, q = k % 2 ? R * 0.382 : R; g.lineTo(128 + q * Math.sin(a), 134 - q * Math.cos(a)); } g.closePath(); g.fillStyle = fill; g.fill(); };
  star(124, '#d9d6cf'); star(104, '#a8211c');
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
export function addStars(model, meshes, list) {
  const mat = new THREE.MeshStandardMaterial({ map: starTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, roughness: 0.55, metalness: 0.1 });
  model.updateMatrixWorld(true);
  for (const { at, n, up, r } of list) {
    const N = new THREE.Vector3(...n).normalize().transformDirection(model.matrixWorld), U = new THREE.Vector3(...up).transformDirection(model.matrixWorld);
    U.addScaledVector(N, -U.dot(N)).normalize();
    const rot = new THREE.Euler().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(U, N), U, N)), p = model.localToWorld(new THREE.Vector3(...at));
    for (const m of meshes) {
      const f = facingPart(m, N); if (!f.geometry.attributes.position.count) { f.geometry.dispose(); continue; }
      const geo = new DecalGeometry(f, p, rot, new THREE.Vector3(2 * r, 2 * r, 0.5)); f.geometry.dispose();
      if (!geo.attributes.position.count) { geo.dispose(); continue; }
      geo.applyMatrix4(new THREE.Matrix4().copy(m.matrixWorld).invert());
      const o = new THREE.Mesh(geo, mat); o.userData.decal = o.userData.noSplit = o.userData.noBulk = true; m.add(o);
    }
  }
}
