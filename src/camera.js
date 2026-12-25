import * as THREE from 'three';

// Third-person aim camera: the mouse turns the camera, the instructor turns the jet to follow it. Held right click
// (or the tutorial) turns the view toward a target instead, without changing where the jet is steered.
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion(), _a = new THREE.Vector3(), _m = new THREE.Matrix4(), _o = new THREE.Vector3();
const _vf = new THREE.Vector3(), _vu = new THREE.Vector3();
const FLIP = new THREE.Quaternion().setFromAxisAngle(Y, Math.PI);

export class CameraRig {
  constructor(camera, cfg) {
    this.camera = camera; this.cfg = cfg;
    this.aim = new THREE.Quaternion();
    this.fwd = new THREE.Vector3(); this.up = new THREE.Vector3(); this.right = new THREE.Vector3();
    this.zoom = 0;
    // target tracking: the view (not the aim the jet follows) turns toward trackPt, blended in by trackK (0..1)
    this.trackPt = null; this.trackK = 0;
    this.view = new THREE.Quaternion(); this._vq = new THREE.Quaternion();
    this.seen = new THREE.Quaternion(); this.aimWas = new THREE.Quaternion(); this.fresh = true;   // (the last frame's view and aim)
  }

  reset(planeQuat) { this.aim.copy(planeQuat).multiply(FLIP); this.axes(); this.fresh = true; }

  axes() {
    this.fwd.set(0, 0, -1).applyQuaternion(this.aim);
    this.up.set(0, 1, 0).applyQuaternion(this.aim);
    this.right.set(1, 0, 0).applyQuaternion(this.aim);
  }

  look(dx, dy) {
    const s = this.cfg.sensitivity * (this.camera.fov / this.cfg.fov);
    this.axes();
    if (Math.abs(this.up.y) > 0.2) _a.set(0, Math.sign(this.up.y), 0); else _a.copy(this.up);
    this.aim.premultiply(_q.setFromAxisAngle(_a, -dx * s));
    this.aim.multiply(_q.setFromAxisAngle(X, -dy * s)).normalize();
  }

  // ease the aim direction onto dir (used after keyboard flying, so mouse aim resumes from the nose)
  recenter(dir, k) {
    this.axes();
    _m.lookAt(_o, dir, Math.abs(this.up.dot(dir)) > 0.99 ? _a.copy(this.right).cross(dir) : this.up);
    _q.setFromRotationMatrix(_m);
    this.aim.slerp(_q, k);
  }

  update(dt, target, speedFrac, ias = 999) {
    const c = this.cfg;
    // dynamic distance: current framing when fast, the camera eases in closer as the jet slows down
    const near = 1 - THREE.MathUtils.smoothstep(ias, c.closeIAS, c.farIAS);
    const want = THREE.MathUtils.lerp(1, c.closeFactor, near);
    this.distK = this.distK === undefined ? want : this.distK + (want - this.distK) * (1 - Math.exp(-dt / c.distSmooth));
    this.axes();
    const bank = Math.atan2(this.right.y, this.up.y);
    const w = 1 - THREE.MathUtils.smoothstep(Math.abs(this.fwd.y), 0.85, 0.98);
    this.aim.premultiply(_q.setFromAxisAngle(this.fwd, bank * Math.min(1, c.levelRate * dt) * w)).normalize();
    this.axes();
    // the view: the aim, turned toward the tracked target by trackK (the jet stays framed between camera and target)
    const q = this.view.copy(this.aim);
    if (this.trackK > 0.001 && this.trackPt) {
      _a.subVectors(this.trackPt, target);
      if (_a.lengthSq() > 1) {
        _a.normalize();
        // (straight overhead 'up' means nothing: there the view keeps its own)
        _vu.set(0, 1, 0); if (!this.fresh) _vu.lerp(_vf.set(0, 1, 0).applyQuaternion(this.seen), THREE.MathUtils.smoothstep(Math.abs(_a.y), 0.75, 0.96));
        _m.lookAt(_o, _a, _vu);
        q.slerp(this._vq.setFromRotationMatrix(_m), Math.min(this.trackK, 1));
      }
    }
    // turned toward a target it never jumps, whatever the target does (overhead, straight behind, another one picked):
    // it moves with the mouse, and on its own at most trackMax
    if (this.trackK > 0.001 && !this.fresh) {
      const goal = this._vq.copy(q), own = this.aimWas.angleTo(this.aim) * (1 - Math.min(this.trackK, 1));
      q.copy(this.seen).rotateTowards(goal, own + c.trackMax * Math.PI / 180 * dt);
    }
    this.seen.copy(q); this.aimWas.copy(this.aim); this.fresh = false;
    _vf.set(0, 0, -1).applyQuaternion(q); _vu.set(0, 1, 0).applyQuaternion(q);
    const sk = this.sizeK || 1;   // (a bigger jet: a little further back, main.js)
    this.camera.position.copy(target).addScaledVector(_vu, c.height * sk * (0.4 + 0.6 * this.distK)).addScaledVector(_vf, -c.distance * sk * this.distK);
    this.camera.quaternion.copy(q);
    let fov = THREE.MathUtils.lerp(c.fov + c.speedFov * speedFrac, c.zoomFov, this.zoom);
    if (this.wide) fov = 2 * Math.atan(Math.tan(fov * Math.PI / 360) * this.wide) * 180 / Math.PI;   // (the dev kit's portrait window: a wider lens, so the jet's wings fit)
    if (Math.abs(fov - this.camera.fov) > 0.01) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); }
  }
}
