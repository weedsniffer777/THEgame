import * as THREE from 'three';
const _ax = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
// Turns the unit vector `fwd` toward `want` by `turn` radians (in place), the way an aircraft turns: about the axis they
// span. (Blending the two vectors does nothing when `want` is straight behind: there is no sideways part to blend in, so
// a fighter that had overshot us flew dead straight away for a minute and out of the map. Straight behind, it yaws.)
export function turnToward(fwd, want, turn) {
  _ax.crossVectors(fwd, want);
  const sl = _ax.length();
  if (sl < 1e-5) { if (fwd.dot(want) > 0) return fwd; if (Math.abs(fwd.y) > 0.99) _ax.set(1, 0, 0); else _ax.copy(UP); }
  else _ax.divideScalar(sl);
  return fwd.applyAxisAngle(_ax, turn).normalize();
}
