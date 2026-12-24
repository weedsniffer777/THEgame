import * as THREE from 'three';

// Heat haze behind the player's nozzles. After the scene is drawn, the finished image is copied into a texture and
// a soft patch behind each nozzle redraws it with small flowing offsets, so whatever is seen through the exhaust
// shimmers. Strongest at the nozzle, fading downstream; scales with engine power (much stronger in afterburner).
// Only the part of the picture round the patches is copied (the patches' own box on the screen and as far as they shift
// it), never the whole of it: a full copy each frame costs a phone a lot.
const VS = `
uniform float uLen; uniform float uStart; uniform float uW;
varying vec2 vUv; varying float vL;
void main() {
  // a quad along the exhaust axis that turns toward the camera; seen from straight behind it becomes a round patch
  vec4 c = modelViewMatrix * vec4(0.0, 0.0, -uStart - uLen * 0.5, 1.0);   // (uStart: begins that far behind the nozzle)
  vec3 ax = normalize(mat3(modelViewMatrix) * vec3(0.0, 0.0, -1.0));
  float l = length(ax.xy);
  vec2 dx = l > 1e-3 ? ax.xy / l : vec2(1.0, 0.0), dy = vec2(-dx.y, dx.x);
  float w = uW, hl = mix(w, uLen * 0.5, l);
  c.xy += dx * position.y * 2.0 * hl + dy * position.x * w;
  vUv = vec2(position.x, position.y * 2.0); vL = l;
  gl_Position = projectionMatrix * c;
}`;
const FS = `
uniform sampler2D uScene; uniform vec2 uRes; uniform float uTime; uniform float uK;
varying vec2 vUv; varying float vL;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
void main() {
  float t = vUv.y * 0.5 + 0.5;                                     // 0 at the nozzle, 1 downstream
  float across = 1.0 - vUv.x * vUv.x;
  float mask = mix(1.0 - smoothstep(0.2, 1.0, length(vUv)), across * smoothstep(0.0, 0.025, t) * pow(max(1.0 - t, 0.0), 1.4), vL);
  if (mask < 0.003) discard;
  vec2 q = vUv * vec2(4.0, 7.0) - vec2(0.0, uTime * 9.0);         // ripples flowing away from the nozzle
  vec2 off = vec2(noise(q) - 0.5, noise(q + 17.3) - 0.5) * 2.0 * 0.010 * uK * mask;
  vec2 uv = gl_FragCoord.xy / uRes + off;
  gl_FragColor = vec4(texture2D(uScene, uv).rgb, clamp(mask * 4.0, 0.0, 1.0));   // (already a finished image: no re-encoding)
}`;

export function createHeatHaze(renderer, model, nozzles, big = 1) {   // big: a bigger engine's wider, longer, stronger shimmer
  const scene = new THREE.Scene();
  const size = new THREE.Vector2();
  const uniforms = { uScene: { value: null }, uRes: { value: new THREE.Vector2() }, uTime: { value: 0 }, uK: { value: 0 }, uLen: { value: 7 }, uStart: { value: 0 }, uW: { value: 0.9 * big } };
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, side: THREE.DoubleSide });   // (the quad is laid out in the shader with a mirrored basis: either winding)
  const geo = new THREE.PlaneGeometry(2, 1, 1, 1);
  const meshes = nozzles.map(p => {
    const m = new THREE.Mesh(geo, mat);
    m.matrixAutoUpdate = false; m.matrixWorldAutoUpdate = false; m.frustumCulled = false;
    // (a point in the model's space, or an object riding the nozzle (exhaust along its -Z) that the haze follows)
    if (p.isObject3D) m.userData.obj = p; else m.userData.at = new THREE.Matrix4().makeTranslation(p.x, p.y, p.z);
    scene.add(m);
    return m;
  });
  let fb = null;
  // the picture's part (from its bottom left corner) into the same place of the texture, so the patches read it as before
  const gl = renderer.getContext(), _c = new THREE.Vector3(), _a = new THREE.Vector3(), _m = new THREE.Matrix4();
  function copyPart(x, y, w, h) {
    const t = renderer.properties.get(fb).__webglTexture;
    if (!t) { renderer.copyFramebufferToTexture(fb); return; }   // (the first time: made, and whole)
    renderer.state.activeTexture(gl.TEXTURE0); renderer.state.bindTexture(gl.TEXTURE_2D, t); gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, x, y, x, y, w, h); renderer.state.unbindTexture();
  }
  return {
    // k: engine heat 0..1 (a little at idle, ~0.6 at full dry power, full afterburner 1); start: m behind the nozzle
    // where it begins (0, right at the nozzle, unless the burner is lit: then past the plume, so the two don't overlap)
    render(camera, k, time, start = 0) {
      if (k < 0.02 || !model.visible) return;
      renderer.getDrawingBufferSize(size);
      if (!fb || fb.image.width !== size.x || fb.image.height !== size.y) { fb?.dispose(); fb = new THREE.FramebufferTexture(size.x, size.y); }
      uniforms.uScene.value = fb; uniforms.uRes.value.copy(size); uniforms.uTime.value = time; uniforms.uK.value = k * big;
      uniforms.uLen.value = (5 + 4 * k) * big; uniforms.uStart.value = start;
      for (const m of meshes) {
        if (m.userData.obj) m.matrixWorld.copy(m.userData.obj.matrixWorld); else m.matrixWorld.multiplyMatrices(model.matrixWorld, m.userData.at);
      }
      // the patches' box on the screen: each one's corners, worked out as the shader does (they lie level with its middle)
      const W = size.x, H = size.y, w = uniforms.uW.value, L = uniforms.uLen.value, f = camera.projectionMatrix.elements;
      let x0 = 1, x1 = -1, y0 = 1, y1 = -1, any = false;
      for (const m of meshes) {
        _m.multiplyMatrices(camera.matrixWorldInverse, m.matrixWorld);
        _c.set(0, 0, -start - L * 0.5).applyMatrix4(_m); const z = -_c.z; if (z <= camera.near) continue;   // (behind the camera)
        any = true; _a.set(0, 0, -1).transformDirection(_m);
        const l = Math.hypot(_a.x, _a.y), ux = l > 1e-3 ? _a.x / l : 1, uy = l > 1e-3 ? _a.y / l : 0, hl = w + (L * 0.5 - w) * l;
        const rx = Math.abs(ux) * hl + Math.abs(uy) * w, ry = Math.abs(uy) * hl + Math.abs(ux) * w;
        x0 = Math.min(x0, (_c.x - rx) / z * f[0] - f[8]); x1 = Math.max(x1, (_c.x + rx) / z * f[0] - f[8]);
        y0 = Math.min(y0, (_c.y - ry) / z * f[5] - f[9]); y1 = Math.max(y1, (_c.y + ry) / z * f[5] - f[9]);
      }
      if (!any) return;
      const m = 0.024 * k * big;   // (how far the shimmer reaches for its picture, and a little more)
      const a = Math.max(0, Math.floor((x0 * 0.5 + 0.5 - m) * W) - 2), b = Math.min(W, Math.ceil((x1 * 0.5 + 0.5 + m) * W) + 2);
      const c = Math.max(0, Math.floor((y0 * 0.5 + 0.5 - m) * H) - 2), d = Math.min(H, Math.ceil((y1 * 0.5 + 0.5 + m) * H) + 2);
      if (b <= a || d <= c) return;   // (off the screen)
      copyPart(a, c, b - a, d - c);
      this.share = (b - a) * (d - c) / (W * H);
      const auto = renderer.autoClear; renderer.autoClear = false;
      renderer.render(scene, camera);
      renderer.autoClear = auto;
    },
  };
}
