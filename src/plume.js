import * as THREE from 'three';

// The big modern engines' afterburner flame (the F-35's round one, the F-22's flat one): a volume the camera's ray is
// marched through, so it holds together from every angle (its length seen from the side, a glow filling the nozzle from
// behind). A soft red-orange flame in a thin violet-blue skin, the shock diamonds blurred glows riding in it, each one
// dimmer and softer than the one before. A round nozzle's are round; a flat one's
// reach right across the flame, fading toward its edges.
// w, h: the flame's half width and half height at the lip (m); len: its length in full burner; cells: how many diamonds;
// flat: 0 round .. 1 a two-dimensional nozzle. The group sits at the lip, the flame running down -Z.
const VS = `
varying vec3 vP; varying vec3 vC;
void main() { vP = position; vC = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FS = `
uniform vec2 uR; uniform float uLen; uniform float uBox; uniform float uAB; uniform float uTime; uniform float uCell; uniform float uFlat; uniform float uGain;
varying vec3 vP; varying vec3 vC;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
const vec3 SHEATH = vec3(0.38, 0.26, 0.90), HOT = vec3(1.0, 0.34, 0.16), TAIL = vec3(1.0, 0.30, 0.12), DIA = vec3(1.0, 0.47, 0.17), WHITE = vec3(1.0, 0.86, 0.60);
void main() {
  vec3 rd = normalize(vP - vC), inv = 1.0 / rd;
  vec3 B = vec3(uR * 1.7, uBox * 0.5), O = vec3(0.0, 0.0, -uBox * 0.5);
  vec3 a = (O - B - vC) * inv, b = (O + B - vC) * inv, lo = min(a, b), hi = max(a, b);
  float t0 = max(max(lo.x, lo.y), max(lo.z, 0.0)), t1 = min(hi.x, min(hi.y, hi.z));
  if (t1 <= t0) discard;
  const int N = 30;
  float dt = (t1 - t0) / float(N), t = t0 + dt * hash(gl_FragCoord.xy + fract(uTime) * 61.0);
  float flick = 0.92 + 0.08 * sin(uTime * 53.0) * sin(uTime * 37.0);
  vec3 sum = vec3(0.0);
  for (int k = 0; k < N; k++, t += dt) {
    vec3 p = vC + rd * t; float s = -p.z, u = s / uLen;
    if (u >= 1.0) continue;
    // the cells: each a little shorter than the last
    float c = s / uCell; c = c * (1.0 + 0.045 * c) + (noise(vec2(floor(c) * 3.7, uTime * 6.0)) - 0.5) * 0.05; float id = floor(c), f = c - id;
    float swell = 1.0 + 0.10 * sin(3.14159 * f) * exp(-u * 2.0);                        // (the flame's edge bulging over each cell)
    float wob = (noise(vec2(s * 1.6 - uTime * 26.0, 3.0)) - 0.5) * u * 0.6;
    vec2 q = vec2(p.x, p.y + wob * uR.y) / (uR * swell * mix(1.0, 0.78, u));
    float rr = length(q), rb = pow(pow(abs(q.x), 5.0) + pow(abs(q.y), 2.6), 0.32), r = mix(rr, rb, uFlat);
    // the flame: a red-orange heart going out along it, in a violet-blue sheath, soft at its edge
    float heart = smoothstep(1.15, 0.1, r), skin = smoothstep(1.2, 0.7, r) * smoothstep(0.2, 0.8, r);
    float along = pow(max(1.0 - u, 0.0), 1.6) * smoothstep(-0.02, 0.05, s), turb = 0.68 + 0.64 * noise(vec2(s * 3.0 - uTime * 34.0, (q.x + q.y * 1.7) * 2.2 + 9.0));
    vec3 col = (HOT * heart * (0.22 + 0.55 * exp(-u * 6.0)) + SHEATH * (heart * 0.38 + skin * 0.42) + TAIL * heart * smoothstep(0.3, 0.9, u) * 0.30) * along * mix(1.0, turb, 0.35 + 0.5 * u) * 0.8;
    // the shock pattern: across a flat nozzle mostly the height counts; each cell dimmer and softer than the one before
    float e = mix(rr, abs(q.y), uFlat), ends = mix(1.0, smoothstep(1.08, 0.55, abs(q.x)), uFlat), soft = 1.0 + id * 0.16;
    float d = abs(f - 0.5) * 2.0, fade = exp(-id * 0.36) * smoothstep(0.9, 0.4, u) * ends * mix(1.0, turb, 0.4);
    float lz = 1.0 - (e / 0.72 + d / 0.60), dia = smoothstep(-0.12 * soft, 0.52 * soft, lz);   // (1 at the diamond's heart)
    float shock = smoothstep(0.2, 0.0, abs(e - d * 0.95)) * (1.0 - e) * step(e, 1.0);    // (the slanting shocks running out to the edge)
    col += mix(DIA, WHITE, smoothstep(0.25, 0.85, lz)) * dia * fade * 3.3 + DIA * shock * fade * 0.35;
    // (and a hot tongue from the nozzle itself into the first cell)
    col += WHITE * vec3(1.0, 0.74, 0.50) * smoothstep(1.0, 0.0, e) * ends * exp(-s / (uCell * 0.32)) * 1.1;
    sum += col * dt;
  }
  // (looked along, the ray runs through metres of flame: held back, so the cells still show from behind the jet)
  float path = (t1 - t0) / (uR.y * 3.4); sum *= pow(max(path, 1.0), -0.72);
  vec3 c3 = 1.0 - exp(-sum * uGain * uAB * flick);
  // (part glow, part veil: against a bright blue sky pure added light would turn every colour to pale blue)
  gl_FragColor = vec4(c3, max(c3.r, max(c3.g, c3.b)) * 0.4);
}`;

// the glow inside the nozzle: the burner's face (a disc, or a flat nozzle's slot), hottest in its middle
const CORE_FS = `
uniform float uAB; uniform float uTime; varying vec2 vUv;
void main() {
  vec2 q = (vUv - 0.5) * 2.0; float r = dot(q, q);
  vec3 c = mix(vec3(1.7, 1.55, 1.4), vec3(1.0, 0.55, 0.28), smoothstep(0.35, 1.5, r)) * uAB * (0.95 + 0.05 * sin(uTime * 47.0));
  gl_FragColor = vec4(c, 1.0);
}`;
const PV = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const LINER_FS = `
uniform float uAB; varying vec2 vUv;
void main() { float d = vUv.y; gl_FragColor = vec4(mix(vec3(0.85, 0.24, 0.10), vec3(1.0, 0.68, 0.38), d) * (0.10 + 0.8 * d * d) * uAB, 1.0); }`;

export function plume({ w = 0.55, h = w, len = 7, cells = 7, flat = 0, gain = 2.2, core = null } = {}) {
  const g = new THREE.Group(), cell = len / (cells * 1.12);
  const add = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false };
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, -0.5);
  const u = { uR: { value: new THREE.Vector2(w, h) }, uLen: { value: len }, uBox: { value: len }, uAB: { value: 0 }, uTime: { value: 0 }, uCell: { value: cell }, uFlat: { value: flat }, uGain: { value: gain / (2 * h) * 0.5 } };
  // (the box is resized through its own vertices' uniform, so its local space stays metres for the march)
  const flame = new THREE.Mesh(box, new THREE.ShaderMaterial({ uniforms: u, vertexShader: VS.replace('vP = position;', 'vec3 P0 = position * vec3(uR * 3.4, uBox); vP = P0;').replace('vec4(position, 1.0)', 'vec4(P0, 1.0)').replace('varying vec3 vP;', 'uniform vec2 uR; uniform float uBox; varying vec3 vP;'), fragmentShader: FS, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }));
  flame.frustumCulled = false; g.add(flame);
  // the burner's face and the lit wall in front of it: core { w, h, at (how far inside the lip) }
  const glow = [];
  if (core) {
    const geo = flat ? new THREE.PlaneGeometry(core.w * 2, core.h * 2).rotateY(Math.PI) : new THREE.CircleGeometry(core.w, 48).rotateY(Math.PI);
    const c = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms: { uAB: { value: 0 }, uTime: { value: 0 } }, vertexShader: PV, fragmentShader: CORE_FS })); c.position.z = core.at; g.add(c); glow.push(c);
    const tube = new THREE.CylinderGeometry(1, 1, core.at, flat ? 4 : 48, 1, true, flat ? Math.PI / 4 : 0).rotateX(Math.PI / 2).translate(0, 0, core.at / 2);
    tube.scale(core.w * (flat ? Math.SQRT2 : 1) * 0.985, core.h * (flat ? Math.SQRT2 : 1) * 0.985, 1);
    const l = new THREE.Mesh(tube, new THREE.ShaderMaterial({ uniforms: { uAB: { value: 0 }, uTime: { value: 0 } }, vertexShader: PV, fragmentShader: LINER_FS, side: THREE.BackSide, ...add })); g.add(l); glow.push(l);
  }
  return {
    group: g,
    // size: the lip's opening against full burner's (the flame's cross-section follows the nozzle)
    update(mil, ab, t, size = 1) {
      const L = len * (0.35 + 0.65 * ab) * (1 + 0.025 * Math.sin(t * 61) * Math.sin(t * 37));
      u.uAB.value = Math.min(1, ab * 1.25); u.uTime.value = t % 600; u.uLen.value = L; u.uBox.value = L; u.uCell.value = cell * (0.7 + 0.3 * ab); u.uR.value.set(w * (flat ? 1 : size), h * size);
      for (const m of glow) { m.material.uniforms.uAB.value = ab; m.material.uniforms.uTime.value = t % 600; }
      flame.visible = ab > 0.01;
    },
  };
}
