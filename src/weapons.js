import * as THREE from 'three';
import { startCrippled, stepCrippled } from './flight/crippled.js';
import { Damage, attachToPart, FATAL, PART_HP, BODY_HP } from './damage.js';
import { bakeRigid } from './bake.js';
import { lodLevels, lodOf, lodReady } from './lod.js';
import { FOG_GLSL, fogUniforms } from './world/sky.js';
import { createContrails, puffShare, PUFF_LIFE } from './contrails.js';

// the renderer's tone mapping and output colour space, as a function (so opacity can be applied after it)
const ENCODE_GLSL = `
vec3 encode(vec3 c) {
#ifdef TONE_MAPPING
  c = toneMapping(c);
#endif
  return linearToOutputTexel(vec4(c, 1.0)).rgb;
}`;

// Guns, missiles, their effects, and a target drone to shoot at.
//
// Effects follow the usual sim/arcade approach rather than particle confetti:
// - every round is a tracer: a long glowing streak drawn as a camera-facing ribbon from its tail to its head
// - muzzle flashes, motor flames and fireballs are soft additive glows
// - missile smoke is one continuous ribbon trail that widens and fades, not a stream of dots

const CG = new THREE.Vector3(0, 1.9, -0.6);                     // model origin offset used by jet.js
const toBody = (x, y, z) => new THREE.Vector3(x, y, z).sub(CG);
const MUZZLES_F5 = [toBody(0.229, 1.936, 5.871), toBody(-0.229, 1.936, 5.871)];   // measured gun ports on the upper nose
// four stations, measured from the mesh; fired from the end of the list (wingtips first, then the outer pylons; the
// inner pylons (±2.425, 1.07, -0.8) are left empty: the starter jet carries four)
const RAILS_F5 = [
  toBody(3.415, 1.094, -1.15), toBody(-3.415, 1.094, -1.15),   // outer pylons (z -1.92..-0.37; up against the pylon's flat underside at 1.15)
  toBody(4.12, 1.31, -1.1), toBody(-4.12, 1.31, -1.1),       // wingtip rails
];
const G = 9.81;
// cannon shells against ground targets: each round bursts, damaging what's around where it hit (shellSplash): reach in m
// for a round of damage 1 (scaled by the cube root of its damage), at most `share` of the round's damage
const SHELL = { reach: 9, min: 6, max: 13, share: 0.6 };
const IGNITE = 0.12;   // s after release before the motor lights
const _q2 = new THREE.Vector3(), _q3 = new THREE.Vector3();
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4();

// ---------------------------------------------------------------- glow / streak sprites (one draw call per blend mode)
// A grid of random values: looked up between its texels (the graphics card blends the four round a point) it is the smoke's
// value noise in one read instead of four hashes a pixel. (one a run: it goes with the run's context)
function noiseTexture() {
  const N = 256, d = new Uint8Array(N * N); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 256;
  const t = new THREE.DataTexture(d, N, N, THREE.RedFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}
const STRIDE = 15;   // numbers a sprite: head xyz, tail xyz, streak, rgb, intensity, half width, seed, (spare), priority
class Sprites {
  constructor(max, additive) {
    this.max = max; this.n = 0; this.additive = additive;
    this.items = new Float32Array(1024 * STRIDE); this.keys = new Float64Array(1024);   // (kept and reused: nothing is made anew a frame; they grow as needed)
    const g = new THREE.InstancedBufferGeometry();
    // an octagon just round the puff's circle: a square's corners, nothing drawn in them, were still worked out (a sixth of
    // it); a streak needs its corners, so there the octagon's points go out to the square's
    const o = Math.SQRT2 - 1;
    g.setAttribute('position', new THREE.Float32BufferAttribute([1, o, 0, o, 1, 0, -o, 1, 0, -1, o, 0, -1, -o, 0, -o, -1, 0, o, -1, 0, 1, -o, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5, 0, 5, 6, 0, 6, 7]);
    this.a = {
      head: new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3),
      tail: new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4),   // xyz tail point, w = 1 streak / 0 round sprite
      col: new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4),    // rgb, intensity or alpha
      size: new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2),   // half width, softness/seed
    };
    for (const [k, v] of Object.entries(this.a)) { v.setUsage(THREE.DynamicDrawUsage); g.setAttribute('a' + k, v); }
    g.instanceCount = 0;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: { ...fogUniforms, uAdd: { value: additive ? 1 : 0 }, tNoise: { value: additive ? null : noiseTexture() } },
      vertexShader: /* glsl */`
        attribute vec3 ahead; attribute vec4 atail; attribute vec4 acol; attribute vec2 asize;
        uniform float uAdd;
        varying vec2 vUv; varying vec4 vCol; varying float vStreak; varying float vSeed; varying float vBig; varying vec3 vFogMul; varying vec3 vFogAdd;
        ${FOG_GLSL}
        void main() {
          vec4 h = viewMatrix * vec4(ahead, 1.0);
          vec4 p; float inside = 1.0;
          const float SCR_MAX = 0.34;
          float streak = atail.w; vec2 c = streak > 0.5 ? sign(position.xy) : position.xy;
          if (atail.w > 0.5) {
            vec4 t = viewMatrix * vec4(atail.xyz, 1.0);
            // on screen, how long is the streak compared with its width? end-on (looking along the round's path)
            // it is a dot, so draw a round glow instead of a collapsed sliver
            vec2 ps = (projectionMatrix * h).xy / max((projectionMatrix * h).w, 1e-4) - (projectionMatrix * t).xy / max((projectionMatrix * t).w, 1e-4);
            float wClip = asize.x / max(-h.z, 1e-3) * projectionMatrix[1][1];
            if (length(ps) < wClip * 3.0) { streak = 0.0; c = position.xy; p = h; p.xy += position.xy * asize.x * 1.6; }
            else {
              vec2 d = h.xy - t.xy; float l = length(d);
              vec2 dir = l > 1e-4 ? d / l : vec2(1.0, 0.0), side = vec2(-dir.y, dir.x);
              float along = c.x * 0.5 + 0.5;
              p = mix(t, h, along);
              p.xy += side * c.y * asize.x;
            }
          } else {
            // a puff never disappears for being close: its size on screen stops growing at SCR_MAX (half the screen's
            // height = 1), so flying through smoke never stacks screen-filling layers; one whose centre has just passed
            // behind the camera is held just in front of it, thinning only as the camera leaves it
            float s = asize.x * (uAdd > 0.5 ? 1.0 : 1.45), d = -h.z;
            if (d < 0.1) { inside = clamp(1.0 + (d - 0.1) / s, 0.0, 1.0); h.z = -0.1; d = 0.1; }
            float scr = s * projectionMatrix[1][1] / d;
            p = h; p.xy += position.xy * s * min(1.0, SCR_MAX / scr);
          }
          vUv = c; vCol = acol; vStreak = streak; vSeed = asize.y; vBig = 0.0;
          // smoke: lit and hazed like the rest of the world (half strength, or dark smoke turns blue); the same all over a
          // puff, so worked out here, not for every pixel
          if (uAdd < 0.5) { vFogAdd = applyFog(vec3(0.0), cameraPosition, ahead); vFogMul = 0.5 + 0.5 * (applyFog(vec3(1.0), cameraPosition, ahead) - vFogAdd); vFogAdd *= 0.5; }
          else { vFogAdd = vec3(0.0); vFogMul = vec3(1.0); }
          gl_Position = projectionMatrix * p;
          if (streak < 0.5) {
            vBig = step(0.08, asize.x * 1.45 * projectionMatrix[1][1] / max(-h.z, 1e-3));   // big on screen: the cheap shading (one noise layer)
            vCol.a *= inside;
            if (inside < 0.002) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          }
        }`,
      fragmentShader: /* glsl */`
        uniform float uAdd; uniform sampler2D tNoise;
        varying vec2 vUv; varying vec4 vCol; varying float vStreak; varying float vSeed; varying float vBig; varying vec3 vFogMul; varying vec3 vFogAdd;
        ${ENCODE_GLSL}
        float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return texture2D(tNoise, (i + f + 0.5) / 256.0).r; }
        void main() {
          float a; float shade = 1.0;
          if (vStreak > 0.5) {
            float across = abs(vUv.y);
            float core = exp(-across * across * 14.0), glow = exp(-across * across * 2.2);
            float along = vUv.x * 0.5 + 0.5;               // 0 tail .. 1 head
            a = (core * 2.0 + glow * 0.7) * mix(0.1, 1.0, along * along) * smoothstep(1.0, 0.8, along);   // soft tip, no square front
          } else if (uAdd > 0.5) {
            float r = length(vUv);
            if (r > 1.0) discard;
            a = smoothstep(1.0, 0.0, r); a *= a;
          } else {
            // smoke and fire puffs: an irregular, lumpy billow rather than a disc. Each puff is turned and stretched
            // by its own seed; lumps come from layered noise, and the lumps are shaded so the puff reads as volume.
            float ang = vSeed * 6.2832, cs = cos(ang), sn = sin(ang);
            vec2 q = mat2(cs, -sn, sn, cs) * vUv * vec2(1.0, 0.8 + 0.4 * fract(vSeed * 7.3)) * 1.45;   // shape kept well inside the quad
            float f1 = noise(q * 1.7 + vSeed * 31.0), f2, f3;
            if (vBig > 0.5) { f2 = 0.5 + 0.5 * sin(q.x * 3.1 + vSeed * 9.0) * sin(q.y * 2.7 - vSeed * 5.0); f3 = 0.5; }   // (big on screen: fine detail invisible anyway)
            else { f2 = noise(q * 3.6 - vSeed * 13.0); f3 = noise(q * 7.5 + vSeed * 5.0); }
            float lumps = f1 * 0.55 + f2 * 0.3 + f3 * 0.15;
            float r = length(q) + (lumps - 0.5) * 0.95;
            if (r > 1.0) discard;
            a = smoothstep(1.0, 0.3, r) * smoothstep(1.0, 0.8, length(vUv));   // never a hard edge at the quad border
            shade = 0.62 + 0.55 * (f2 * 0.6 + f3 * 0.4) + 0.22 * vUv.y;      // lumpy self-shading, lighter on top
          }
          vec3 col = vCol.rgb * shade;
          float A = a * vCol.a;
          if (uAdd > 0.5) { gl_FragColor = vec4(encode(col * A), 0.0); return; }   // glow: added light, its strength scales the colour
          col = col * vFogMul + vFogAdd;
          // Smoke is encoded as a colour first and only then weighted by its opacity: encoding an already-faded
          // colour brightens it, so stacked faint layers would add up to a glowing white. Fire (warm: much more red
          // than blue; smoke is neutral grey) is meant to glow, so it keeps the bright order.
          float fire = smoothstep(0.12, 0.45, vCol.r - vCol.b);
          gl_FragColor = vec4(fire <= 0.0 ? encode(col) * A : fire >= 1.0 ? encode(col * A) : mix(encode(col) * A, encode(col * A), fire), A);
        }`,
      transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: additive ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 3 : 2;
  }
  begin() { this.n = 0; }
  // pri: 1 for effects that must always show (explosions, crash fires); trail puffs are 0 and are the ones dropped
  push(head, tail, r, g, b, i, halfWidth, seed = 0, pri = 0) {
    let q = this.items, o = this.n++ * STRIDE;
    if (o === q.length) { this.items = new Float32Array(q.length * 2); this.items.set(q); q = this.items; this.keys = new Float64Array(q.length / STRIDE); }
    q[o] = head.x; q[o + 1] = head.y; q[o + 2] = head.z;
    if (tail) { q[o + 3] = tail.x; q[o + 4] = tail.y; q[o + 5] = tail.z; q[o + 6] = 1; } else q[o + 3] = q[o + 4] = q[o + 5] = q[o + 6] = 0;
    q[o + 7] = r; q[o + 8] = g; q[o + 9] = b; q[o + 10] = i; q[o + 11] = halfWidth; q[o + 12] = seed; q[o + 14] = pri;
  }
  // alpha-blended sprites must be drawn far to near, or overlapping puffs pop in front of each other as they fade.
  // (each sprite's order and its number go into one number, and plain numbers sort quickly: M apart, the number in the rest)
  end(cam) {
    const q = this.items, keys = this.keys, M = 65536; let n = this.n;
    for (let k = 0; k < n; k++) keys[k] = k;
    if (n > this.max) {                     // over budget: keep the important ones, then the newest
      for (let k = 0; k < n; k++) keys[k] = (8 - q[k * STRIDE + 14]) * M + (M - 1 - k);
      keys.subarray(0, n).sort(); n = this.max;
      for (let k = 0; k < n; k++) keys[k] = M - 1 - keys[k] % M;
    }
    if (!this.additive && cam) {
      for (let k = 0; k < n; k++) {
        const i = keys[k], o = i * STRIDE, x = q[o] - cam.x, y = q[o + 1] - cam.y, z = q[o + 2] - cam.z;
        keys[k] = (4e10 - Math.min(Math.round((x * x + y * y + z * z) * 3), 4e10)) * M + i;   // (to a third of a square metre, out to ~115 km)
      }
      keys.subarray(0, n).sort();
      for (let k = 0; k < n; k++) keys[k] %= M;
    }
    const H = this.a.head.array, T = this.a.tail.array, C = this.a.col.array, Z = this.a.size.array;
    for (let k = 0, h = 0, t = 0, z = 0; k < n; k++) {
      const o = keys[k] * STRIDE;
      H[h++] = q[o]; H[h++] = q[o + 1]; H[h++] = q[o + 2];
      Z[z++] = q[o + 11]; Z[z++] = q[o + 12];
      for (let j = 0; j < 4; j++, t++) { T[t] = q[o + 3 + j]; C[t] = q[o + 7 + j]; }
    }
    this.mesh.geometry.instanceCount = n;
    if (n) for (const k in this.a) { const v = this.a[k]; v.clearUpdateRanges(); v.addUpdateRange(0, n * v.itemSize); v.needsUpdate = true; }   // (only what's in use goes to the graphics card)
  }
}
// drop what has run out from a list, in place
function sweep(list) { let n = 0, star = 0; for (let i = 0; i < list.length; i++) { const e = list[i]; if (e.t < e.life) { list[n++] = e; if (e.star) star++; } } list.length = n; return star; }   // (answers how many are puffs of explosions' debris trails)

// ---------------------------------------------------------------- tracers
// Drawn in screen space: each round is a capsule a fixed number of pixels wide, from its tail to its head.
// That keeps every tracer the same crisp shape from any angle; seen end-on it is simply a short round dot.
// Hot core, soft red halo, a slightly brighter head; thinner and dimmer with distance.
export class Tracers {
  constructor(max = 600, colors = null) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.head = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.tail = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.amp = new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2).setUsage(THREE.DynamicDrawUsage);   // brightness, width px
    g.setAttribute('aHead', this.head); g.setAttribute('aTail', this.tail); g.setAttribute('aAmp', this.amp);
    this.max = max; this.n = 0;
    // core and halo colours (a plane's guns can have their own: cfg.tracer = { core, halo })
    this.uniforms = { uRes: { value: new THREE.Vector2(1, 1) }, uCore: { value: new THREE.Color(...(colors?.core || [1.0, 0.86, 0.62])) }, uHalo: { value: new THREE.Color(...(colors?.halo || [0.72, 0.15, 0.055])) } };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: /* glsl */`
        attribute vec3 aHead; attribute vec3 aTail; attribute vec2 aAmp;
        uniform vec2 uRes;
        varying vec2 vPix; varying vec2 vA; varying vec2 vB; varying float vW; varying float vI;
        void main() {
          vec4 h = projectionMatrix * viewMatrix * vec4(aHead, 1.0);
          vec4 t = projectionMatrix * viewMatrix * vec4(aTail, 1.0);
          if (t.w < 0.5) t = mix(h, t, clamp((h.w - 0.5) / max(h.w - t.w, 1e-4), 0.0, 1.0));   // keep the tail in front of the camera
          vec2 hs = h.xy / h.w * uRes * 0.5, ts = t.xy / t.w * uRes * 0.5;
          vec2 d = hs - ts; float l = length(d);
          vec2 dir = l > 1e-3 ? d / l : vec2(1.0, 0.0), side = vec2(-dir.y, dir.x);
          float w = aAmp.y;
          float f = position.x * 0.5 + 0.5;
          vec2 p = mix(ts - dir * w, hs + dir * w, f) + side * position.y * w;
          vec4 c = mix(t, h, clamp(f, 0.0, 1.0));
          gl_Position = vec4(p / (uRes * 0.5) * c.w, c.z, c.w);
          vPix = p; vA = ts; vB = hs; vW = w; vI = aAmp.x;
          if (h.w < 0.5) gl_Position = vec4(0.0, 0.0, -2.0, 1.0);       // head behind the camera: skip
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 uCore; uniform vec3 uHalo;
        varying vec2 vPix; varying vec2 vA; varying vec2 vB; varying float vW; varying float vI;
        void main() {
          vec2 ab = vB - vA; float l2 = max(dot(ab, ab), 1e-4);
          float s = clamp(dot(vPix - vA, ab) / l2, 0.0, 1.0);
          float d = length(vPix - (vA + ab * s)) / vW;                    // 0 on the centre line, 1 at the edge
          if (d > 1.0) discard;
          float core = smoothstep(0.38, 0.0, d), halo = (1.0 - d) * (1.0 - d);
          float along = 0.35 + 0.65 * s;                                  // brighter toward the head
          vec3 col = uCore * core * 1.3 + uHalo * halo * 0.55;
          gl_FragColor = vec4(col * vI * along, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }
  begin(renderer) { this.n = 0; renderer.getDrawingBufferSize(this.uniforms.uRes.value); }
  push(head, tail, intensity, widthPx) {
    if (this.n >= this.max) return;
    const k = this.n++;
    this.head.array.set([head.x, head.y, head.z], k * 3); this.tail.array.set([tail.x, tail.y, tail.z], k * 3);
    this.amp.array.set([intensity, widthPx], k * 2);
  }
  end() { this.mesh.geometry.instanceCount = this.n; this.head.needsUpdate = this.tail.needsUpdate = this.amp.needsUpdate = true; }
}

// ---------------------------------------------------------------- missile smoke ribbons
// One continuous ribbon per missile. It starts as a tight, dense line right behind the motor, then billows:
// it widens, drifts on the wind and breaks up with noise along its length, lit brighter on the sun side.
// Wingtip vortices: one thin camera-facing ribbon per wingtip, its points left where the tip was (so it never lags
// or bunches up at speed), fading with age.
class Vortices {
  constructor(n = 2, max = 90) {
    this.lines = Array.from({ length: n }, () => []); this.max = max;
    const verts = n * max * 2;
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(verts * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.alpha = new THREE.BufferAttribute(new Float32Array(verts), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pos); g.setAttribute('aA', this.alpha);
    const idx = [];
    for (let l = 0; l < n; l++) for (let i = 0; i < max - 1; i++) { const a = (l * max + i) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      vertexShader: 'attribute float aA; varying float vA; void main(){ vA = aA; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying float vA; ${ENCODE_GLSL}
        void main(){ if (vA < 0.004) discard; gl_FragColor = vec4(encode(vec3(0.82, 0.85, 0.88)) * vA, vA); }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }));
    this.mesh.frustumCulled = false;
  }
  add(l, p, t, k) { const L = this.lines[l]; L.push({ p: p.clone(), t, k }); if (L.length > this.max) L.shift(); }
  cut(l) { const L = this.lines[l]; if (L.length && L[L.length - 1].k > 0) L.push({ p: L[L.length - 1].p.clone(), t: L[L.length - 1].t, k: 0 }); }
  update(now, cam, life = 0.7, width = 0.07, grow = 1.5) {
    const P = this.pos.array, A = this.alpha.array, side = new THREE.Vector3(), d = new THREE.Vector3(), v = new THREE.Vector3();
    this.lines.forEach((L, l) => {
      while (L.length && now - L[0].t > life) L.shift();
      for (let i = 0; i < this.max; i++) {
        const o = (l * this.max + i) * 2;
        if (i >= L.length) {                                          // unused: collapsed onto the line's last point
          const q = L.length ? L[L.length - 1].p : cam;
          A[o] = A[o + 1] = 0; P[o * 3] = P[o * 3 + 3] = q.x; P[o * 3 + 1] = P[o * 3 + 4] = q.y; P[o * 3 + 2] = P[o * 3 + 5] = q.z; continue;
        }
        const a = L[i], b = L[Math.min(i + 1, L.length - 1)], c = L[Math.max(i - 1, 0)];
        d.subVectors(b.p, c.p); v.subVectors(cam, a.p);
        side.crossVectors(d, v).normalize().multiplyScalar(width * (1 + (now - a.t) * grow));   // spreads as it ages
        P[o * 3] = a.p.x + side.x; P[o * 3 + 1] = a.p.y + side.y; P[o * 3 + 2] = a.p.z + side.z;
        P[o * 3 + 3] = a.p.x - side.x; P[o * 3 + 4] = a.p.y - side.y; P[o * 3 + 5] = a.p.z - side.z;
        A[o] = A[o + 1] = a.k * Math.pow(Math.max(0, 1 - (now - a.t) / life), 1.5) * Math.min(1, i / 3) * Math.min(1, (L.length - 1 - i) / 2 + 0.35);
        if (!a.puffed && now - a.t > life * 0.35 && a.k > 0) { a.puffed = true; this.onAge?.(a); }   // older stretch: becomes cloud
      }
    });
    this.pos.needsUpdate = this.alpha.needsUpdate = true;
  }
}

class Trails {
  constructor(maxVerts = 8000) {
    this.max = maxVerts;
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(maxVerts * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.info = new THREE.BufferAttribute(new Float32Array(maxVerts * 4), 4).setUsage(THREE.DynamicDrawUsage);   // fade, across, distance, age
    this.index = new THREE.BufferAttribute(new Uint32Array(maxVerts * 3), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pos); g.setAttribute('aInfo', this.info); g.setIndex(this.index);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: { ...fogUniforms },
      vertexShader: `attribute vec4 aInfo; varying vec4 vInfo; varying vec3 vWorld;
        void main(){ vInfo = aInfo; vWorld = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec4 vInfo; varying vec3 vWorld; ${FOG_GLSL}${ENCODE_GLSL}
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
        void main(){
          float across = vInfo.y, dist = vInfo.z, age = vInfo.w;
          vec2 q = vec2(dist * 0.06, across * 1.5 + age * 0.15);
          float n = noise(q) * 0.55 + noise(q * 2.3 + 7.0) * 0.3 + noise(q * 5.1 - 3.0) * 0.15;
          // three stages along the trail: hot exhaust right behind the motor, a solid dark-grey smoke rope,
          // then (with age) a lighter, puffier white that breaks up
          float hot = 1.0 - smoothstep(0.05, 0.3, age);
          float puff = smoothstep(0.15, 0.6, age);         // fully cloud-coloured before the ribbon fades out (~0.35-1 s)
          float edgeSoft = mix(0.75, 0.35 + 0.35 * n, puff);
          float body = 1.0 - smoothstep(edgeSoft, 1.0, abs(across));
          float breakup = mix(1.0, smoothstep(0.3, 0.75, n), smoothstep(2.0, 5.0, age));
          float a = vInfo.x * body * breakup * smoothstep(6.0, 45.0, length(vWorld - cameraPosition));
          if (a < 0.003) discard;
          float lit = 0.5 + 0.5 * clamp(uSunDir.y * 0.8 + across * 0.35 + (n - 0.5) * 0.6 * puff, 0.0, 1.0);
          vec3 smoke = mix(vec3(0.32, 0.32, 0.33), vec3(0.55, 0.55, 0.56), lit);   // the rope: mid grey, not far off the clouds
          vec3 white = vec3(0.97, 1.0, 1.04) * mix(0.45, 0.95, lit);        // the colour of the cloud puffs that take over
          vec3 col = mix(smoke, white, puff);
          col = mix(applyFog(col, cameraPosition, vWorld), mix(col, applyFog(col, cameraPosition, vWorld), 0.5), puff);   // hazed like the puffs at the end
          col = mix(col, vec3(1.0, 0.78, 0.5) * 1.6, hot);             // glowing exhaust next to the motor
          gl_FragColor = vec4(mix(encode(col) * a, encode(col * a), hot), a);   // opacity after encoding (see the sprites); the hot exhaust glows
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.list = [];
    this.wind = new THREE.Vector3(3, 0.6, 1.5);   // m/s drift
  }
  start() { const t = { pts: [], live: true, dist: 0, seed: Math.random() * 100 }; this.list.push(t); return t; }
  add(t, p, now) {
    const last = t.pts[t.pts.length - 1];
    if (last) t.dist += last.p.distanceTo(p);
    t.pts.push({ p: p.clone(), t: now, d: t.dist, drift: new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.4, Math.random() - 0.5).multiplyScalar(1.2) });
  }
  // where trail point k is now: it drifts on the wind and, with age, wanders in slow smooth meanders
  pointAt(t, k, now, out) {
    const p = t.pts[k], age = now - p.t, m = Math.pow(Math.max(0, age - 0.6), 1.25);
    return out.copy(p.p).addScaledVector(this.wind, age).addScaledVector(p.drift, age)
      .add(_q2.set(Math.sin(p.d * 0.045 + t.seed) + 0.5 * Math.sin(p.d * 0.13 + t.seed * 2), 0.6 * Math.sin(p.d * 0.06 + t.seed * 3), Math.cos(p.d * 0.05 + t.seed * 4) + 0.5 * Math.cos(p.d * 0.11 + t.seed)).multiplyScalar(0.9 * m));
  }
  update(now, cam) {
    const LIFE = 10;
    let v = 0, i = 0;
    const P = this.pos.array, A = this.info.array, I = this.index.array;
    this.list = this.list.filter(t => t.live || (t.pts.length && now - t.pts[t.pts.length - 1].t < LIFE));
    const tmp = new THREE.Vector3(), q0 = new THREE.Vector3(), q1 = new THREE.Vector3();
    for (const t of this.list) {
      while (t.pts.length && now - t.pts[0].t > LIFE) t.pts.shift();
      const n = t.pts.length;
      if (n < 2 || v + n * 2 > this.max) continue;
      const base = v;
      const at = (k, out) => this.pointAt(t, k, now, out);
      for (let k = 0; k < n; k++) {
        const p = t.pts[k], age = now - p.t;
        const c = at(k, tmp);
        at(Math.min(k + 1, n - 1), q1); at(Math.max(k - 1, 0), q0);
        _v.subVectors(q1, q0).normalize();
        _w.subVectors(cam, c).normalize();
        const side = _w.cross(_v).normalize();
        const width = 0.22 + 0.9 * (1 - Math.exp(-age / 0.8)) + 3.6 * Math.max(0, age - 1.2) / (1 + Math.max(0, age - 1.2) * 0.3) + 0.8 * Math.sin(p.d * 0.21 + t.seed) * Math.min(1, Math.max(0, age - 1.5) / 3);   // tight near the missile, billowing and lumpy later
        const fromHead = (n - 1 - k);
        const fade = Math.pow(Math.max(0, 1 - age / LIFE), 1.5) * (age < 1.5 ? 0.85 : 0.85 - 0.45 * Math.min(1, (age - 1.5) / 2.5)) * Math.min(1, fromHead / 2 + 0.4)
          * (1 - THREE.MathUtils.smoothstep(age, 0.35, 1.0));   // solid near the missile; by ~1 s the cloud puffs have taken over
        P.set([c.x + side.x * width, c.y + side.y * width, c.z + side.z * width], v * 3); A.set([fade, -1, p.d, age], v * 4); v++;
        P.set([c.x - side.x * width, c.y - side.y * width, c.z - side.z * width], v * 3); A.set([fade, 1, p.d, age], v * 4); v++;
        if (k < n - 1) { const a0 = base + k * 2; I.set([a0, a0 + 1, a0 + 2, a0 + 1, a0 + 3, a0 + 2], i); i += 6; }
      }
    }
    this.mesh.geometry.setDrawRange(0, i);
    this.pos.needsUpdate = this.info.needsUpdate = this.index.needsUpdate = true;
  }
}

// ---------------------------------------------------------------- the weapons
import { makePod, makeRocket, POD } from './rocketPod.js';
import { makeGunPod, GUNPOD } from './gunPod.js';
import { makeMissile, MISSILE, MSL_SET, unfoldFins } from './missiles.js';
import { makeBomb, BOMB, BOMB_TYPES } from './bomb.js';
// a store on its own, as a model (nose +Z, centred on its middle): 'ir' / 'long' (the heat seeker and long-range
// missile of a jet's side: set 'west' (default) or 'east', missiles.js), or a missile by its own name ('aim9', 'r77'...),
// 'rocket' (our rocket pod), 'gunpod-rotary' / 'gunpod-twin' (our gun pods)
export async function storeModel(kind, set = 'west') {
  if (kind === 'rocket') return makePod();
  if (kind === 'bomb') return makeBomb();
  if (kind === 'bomb250') return makeBomb('fab250');
  if (kind === 'gbomb') return makeBomb('gbomb');
  if (kind.startsWith('gunpod-')) return makeGunPod(kind.slice(7));
  if (MISSILE[kind]) return makeMissile(kind);
  return makeMissile(MSL_SET[set][kind === 'long' || kind === 'heavy' ? kind : 'ir']);
}
// a jet's stores for show (the lobby): its missiles on their stations, its rocket and gun pods, as the game hangs them
// (loadout.js arm sets the stations); all in one group (jet.storeGroup, named 'stores') so they can be swapped
export async function hangStores(jet) {
  const [ir, long, heavy, agm] = await Promise.all([jet.missileProto ? jet.missileProto : storeModel('ir', jet.mslSet), storeModel('long', jet.mslSet), storeModel('heavy', jet.mslSet), storeModel('agm')]), JCG = jet.cg || CG;
  const byKind = { ir, long, heavy, agm };
  const g = jet.storeGroup = new THREE.Group(); g.name = 'stores';   // (any it had before are the caller's to take off)
  (jet.rails || RAILS_F5).forEach((r, k) => { const m = (byKind[jet.railKinds?.[k]] || ir).clone(true); m.position.copy(r).add(JCG); m.rotation.x = r.pitch || 0; g.add(m); });   // (r.pitch: a station whose missile hangs nose-down along its rail)
  for (const p of jet.podStations || []) { const m = makePod(); m.position.copy(p).add(JCG).add(new THREE.Vector3(0, -(POD.radius - 0.075), 0)); g.add(m); }
  for (const p of jet.bombStations || []) { const m = makeBomb(jet.bombType); m.position.copy(p).add(JCG); g.add(m); }
  for (const { p, type } of jet.gunPods || []) { const m = makeGunPod(type); m.position.copy(p).add(JCG).add(new THREE.Vector3(0, -(GUNPOD[type].radius - 0.075), 0)); g.add(m); }
  jet.model.add(g);
  return g;
}
export async function createWeapons(scene, jet, ac, cfg, terrain, enemyProto = null) {
  // the jet's side's missiles (missiles.js: western AIM-9 / AIM-120 style, eastern R-60 / R-77 style), each with its
  // own copy of the materials
  const ownCopy = (m) => { m.traverse(o => { if (o.isMesh) o.material = o.material.clone(); }); return m; };
  const SET = MSL_SET[jet.mslSet || 'west'];
  const proto = ownCopy(makeMissile(SET.ir));                // the heat seeker
  const longProto = ownCopy(makeMissile(SET.long));          // the long-range missile (a jet's pylons, where it says so)
  const heavyProto = ownCopy(makeMissile(SET.heavy));        // the heavy missile (the Su-30's belly, where it says so)
  // the jet's own stations, gun ports and missile, where it has them (the MiG-21); else the F-5's
  const RAILS = jet.rails || RAILS_F5, MUZZLES = jet.muzzles || MUZZLES_F5, JCG = jet.cg || CG, mproto = jet.missileProto || proto;
  // what each station carries: the jet's missile, or per station ('ir' / 'long': jet.railKinds)
  const agmProto = jet.railKinds?.includes('agm') ? makeMissile('agm') : null;
  for (const m of new Set([proto, longProto, heavyProto, mproto, agmProto])) if (m) bakeRigid(m, { palette: true });   // (each missile one mesh or two, not eight)
  const protoAt = (k) => jet.railKinds?.[k] === 'long' ? longProto : jet.railKinds?.[k] === 'heavy' ? heavyProto : jet.railKinds?.[k] === 'agm' ? agmProto : mproto;

  const glow = new Sprites(2500, true), smoke = new Sprites(5000, false), trails = new Trails(), tracers = new Tracers(600, cfg.tracer), vortices = new Vortices();
  vortices.mesh.name = 'vortices';
  scene.add(glow.mesh, smoke.mesh, trails.mesh, tracers.mesh, vortices.mesh);
  vortices.onAge = (a) => S.fx.push({ kind: 'vapor', p: a.p.clone(), v: new THREE.Vector3(0, 0.3, 0), t: 0, life: 1.0 + Math.random() * 0.6,
    s: 0.25 + Math.random() * 0.12, seed: Math.random(), op: 0.4 * a.k, grow: 3, soft: 1 });

  // missiles on the rails (in the jet's model, which is offset by -CG inside jet.object)
  const onJet = (o) => { for (let p = o.parent; p; p = p.parent) if (p === jet.model) return true; return false; };
  // rocket pods (a jet with pod stations: the Su-25): 5 rockets each, fired one at a time alternating pods while held
  const PODS = jet.podStations || [];
  const podHome = new Map();
  // (each fades in on its own when reloaded: its own copy of each material, still shared within it, so its pieces can be baked together)
  const ownMats = (o) => { const m = new Map(); o.traverse(c => { if (c.isMesh) { if (!m.has(c.material)) m.set(c.material, c.material.clone()); c.material = m.get(c.material); } }); return o; };
  const podMeshes = PODS.map(p => { const m = ownMats(makePod()); m.position.copy(p).add(JCG).add(_v.set(0, -(POD.radius - 0.075), 0)); m.userData.left = POD.rockets; jet.model.add(m); attachToPart(jet.model, m);
    podHome.set(m, { parent: m.parent, pos: m.position.clone(), quat: m.quaternion.clone() });   // (where it goes back to on rearming; not in userData: clones copy that as JSON)
    return m; });
  const podFalling = [];   // empty pods released, on their way down
  // gun pods (a jet with a gun pod special): hung like the rocket pods, fired with the jet's own gun (cfg.gunPod: their
  // rate, damage and tracers); one gone with its wing section stops firing
  const GUNPODS = jet.gunPods || [];
  const gunPodMeshes = GUNPODS.map(({ p, type }) => { const m = ownMats(makeGunPod(type)); m.position.copy(p).add(JCG).add(_v.set(0, -(GUNPOD[type].radius - 0.075), 0)); m.userData.gunpod = true;
    const muzzles = m.userData.muzzles.map(q => q.clone().add(m.position).sub(JCG));   // (body space: taken before it's moved onto its wing part)
    jet.model.add(m); attachToPart(jet.model, m);
    return { m, muzzles, acc: Math.random(), side: 0, flash: 0 }; });
  // bombs (a jet with a bomb special: the F-16's), one on each station, dropped one a press (another every
  // BOMB.interval while held) from alternating sides; the whole load comes back at once (BT.reload s, once none has been dropped for AG_WAIT s)
  const BOMBS = jet.bombStations || [], BT = BOMB_TYPES[jet.bombType] || BOMB;   // (BT: this jet's kind of bomb)
  const bombMeshes = BOMBS.map(p => { const m = ownMats(makeBomb(jet.bombType)); m.position.copy(p).add(JCG); m.userData.bomb = true; jet.model.add(m); attachToPart(jet.model, m); return m; });
  const bombLoaded = BOMBS.map(() => true), bombsFalling = [];
  // (a multiple rack (the Su-25's triple ones: userData.rackBombs, its stations) lets go of its pylon once its last bomb
  // is gone, falling away like an empty rocket pod, and is back with the reload)
  const racks = []; jet.model.traverse(o => { if (o.userData.rackBombs && o.visible) racks.push(o); });
  const rackFalling = [];
  function dropRacks() {
    for (const r of racks) {
      if (!r.visible || !r.userData.rackBombs.every(i => !bombLoaded[i])) continue;
      if (!onJet(r)) { r.visible = false; continue; }
      const d = r.clone(true); r.updateMatrixWorld(); r.matrixWorld.decompose(d.position, d.quaternion, d.scale); scene.add(d); r.visible = false;
      rackFalling.push({ m: d, v: ac.vel.clone().add(_v.set(0, -2.5, 0).applyQuaternion(ac.quat)), w: new THREE.Vector3((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 1, (Math.random() - 0.5) * 2.5) });
    }
  }
  // a reloaded missile or pod appearing on its station
  const fades = [];
  const fadeIn = (o) => {
    const mats = []; o.traverse(c => { if (c.isMesh && !mats.includes(c.material)) mats.push(c.material); });
    for (const m of mats) { if (m.userData.op0 === undefined) { m.userData.op0 = m.opacity; m.userData.tr0 = m.transparent; } m.transparent = true; m.opacity = 0; }
    for (let i = fades.length - 1; i >= 0; i--) if (fades[i].o === o) fades.splice(i, 1);
    fades.push({ o, mats, t: 0 });
  };
  const railMeshes = RAILS.map((r, k) => { const m = ownMats(protoAt(k).clone(true)); m.userData.missile = true; m.position.copy(r).add(JCG); m.rotation.x = r.pitch || 0; jet.model.add(m); attachToPart(jet.model, m); return m; });

  // the weapon panel's slots, in key order: the gun, then each kind of missile the stations carry (heat seekers, then
  // long-range missiles), then rockets if there are pods; S.selected is the slot's number (1..), S.sel its kind
  const KIND = RAILS.map((_, k) => ['long', 'heavy', 'agm'].includes(jet.railKinds?.[k]) ? jet.railKinds[k] : 'ir');
  const MK = (t) => t === 'long' ? cfg.longRange : t === 'heavy' ? cfg.heavy : t === 'agm' ? cfg.agm : t === 'bomb' && BT.guided ? cfg.gbomb : null;   // (a missile kind's own numbers; heat seekers: cfg's)
  const SLOTS = ['gun', ...['ir', 'long', 'heavy', 'agm'].filter(t => KIND.includes(t)), ...(PODS.length ? ['rocket'] : []), ...(BOMBS.length ? ['bomb'] : [])];
  const isMsl = (t) => t === 'ir' || t === 'long' || t === 'heavy';
  // (weapons that lock onto a thing on the ground: the air-to-ground missile, and the guided bomb)
  const isAg = (t) => t === 'agm' || (t === 'bomb' && !!BT.guided);
  const S = {
    selected: 1, sel: 'gun', slots: SLOTS, seekerFov: cfg.seekerFov, lockTime: cfg.lockTime, reloadK: { ir: 0, long: 0, heavy: 0, agm: 0, rocket: 0, bomb: 0, pods: [] }, stocks: { ir: KIND.filter(t => t === 'ir').length, long: KIND.filter(t => t === 'long').length, heavy: KIND.filter(t => t === 'heavy').length, agm: KIND.filter(t => t === 'agm').length, bomb: BOMBS.length }, bombMax: BOMBS.length, bombAcc: 0, firing: false,
    rounds: [], missiles: [], fx: [], kills: [], shots: 0, hits: 0, allow: { gun: true, missile: true },
    rockets: PODS.length * POD.rockets, rocketMax: PODS.length * POD.rockets, rocketsInFlight: [], rocketSmoke: [], podBlasts: [], rocketAcc: 1, podNext: 0, rocketPip: null,
    stock: cfg.missiles, reload: 0, gunAcc: 0, gunSide: 0, flash: [0, 0],
    lock: 0, locked: false, seeker: null, target: null, lead: null, leadTime: 0, hitScale: 1,
    loaded: Array(RAILS.length).fill(true), lost: Array(RAILS.length).fill(false),
    ground: [],   // targets on the ground (mission/bases.js): { pos, r, side 'foe' | 'friend', alive, hit(dmg, at, by) }
  };
  S.bombs = bombsFalling;   // (the maps draw them)
  S.guided = !!BT.guided;   // (a guided bomb: it locks onto a thing on the ground like a missile)
  S.podFill = S.reloadK.pods = podMeshes.map(() => 1); S.podCount = podMeshes.length;   // (each pod's share of rockets left, the HUD's pods) S.rockets = podMeshes.length * POD.rockets;   // (before the first step: the HUD's rocket count)

  // ---------------- damage: player and drone share the same model and effects
  // smoke and flame are laid down by distance travelled (plus a slow tick when standing still),
  // so fast debris leaves a continuous trail instead of a row of dots
  const lastAt = new WeakMap();
  const puffSmoke = (p, light) => S.fx.push({ kind: 'smoke', p: p.clone(), v: new THREE.Vector3((Math.random() - 0.5) * 2, 2 + Math.random() * 2, (Math.random() - 0.5) * 2), t: 0, life: 4 + Math.random() * 2.5, s: 0.55 + Math.random() * 0.6, seed: Math.random(), dark: light ? 0 : 1, spread: 1 });
  const puffFlame = (p, v) => S.fx.push({ kind: 'ball', burn: 1, p: p.clone(), v: (v ? v.clone().multiplyScalar(0.92) : new THREE.Vector3()).add(new THREE.Vector3((Math.random() - 0.5) * 2, 2 + Math.random() * 2, (Math.random() - 0.5) * 2)), t: 0, life: 0.9 + Math.random() * 0.6, s: 0.6 + Math.random() * 0.6, seed: Math.random(), bloom: 1 });
  const emit = (kind, p, v, key) => {
    if (kind === 'tear') return S.onTear?.(p);                // (a part torn off: its sound, main.js audio.tear)
    if (kind === 'impact') return explode(p, new THREE.Vector3(), 0.6);
    if (kind === 'splash') return splash(p, v || new THREE.Vector3(), 0.5);
    if (kind === 'flakes') {                                  // paint flakes and dust off a torn surface
      const carry = v ? v.clone().multiplyScalar(0.85) : new THREE.Vector3();
      for (let i = 0; i < 26; i++) S.fx.push({ kind: 'chip', light: 1, p: p.clone(), v: carry.clone().add(new THREE.Vector3((Math.random() - 0.5) * 14, (Math.random() - 0.3) * 12, (Math.random() - 0.5) * 14)),
        t: 0, life: 1.0 + Math.random() * 1.2, s: 0.06 + Math.random() * 0.1, seed: Math.random() });
      for (let i = 0; i < 6; i++) S.fx.push({ kind: 'vapor', soft: 1, p: p.clone().add(new THREE.Vector3((Math.random() - 0.5) * 1.5, (Math.random() - 0.5) * 1.5, (Math.random() - 0.5) * 1.5)),
        v: carry.clone().multiplyScalar(0.6).add(new THREE.Vector3((Math.random() - 0.5) * 3, Math.random() * 2, (Math.random() - 0.5) * 3)), t: 0, life: 0.8 + Math.random() * 0.6, s: 0.6 + Math.random() * 0.5, seed: Math.random(), op: 0.45, grow: 3 });
      return;
    }
    if (kind === 'wisp') {                                     // a scrap of turbulent air off a broken stump, left behind in the air
      S.fx.push({ kind: 'vapor', soft: 1, p: p.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.6)),
        v: new THREE.Vector3((Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3), t: 0, life: 0.5 + Math.random() * 0.6, s: 0.25 + Math.random() * 0.3, seed: Math.random(), op: 0.3, grow: 3.5 });
      return;
    }
    if (kind === 'groundfire') return fires.push({ p: p.clone(), t: 0, life: v ? 25 : 10, big: !!v, tS: 0, tF: 0 });
    let spacingNow = 1;
    // key.fade (0..1) shrinks the puffs: a fire dying down
    const fade = key && key.fade !== undefined ? key.fade : 1;
    const big = key?.scale || 1;   // (key.scale: bigger puffs, a fire that's a blaze: the ending's last kill)
    const make = kind === 'smoke' ? (q) => { puffSmoke(q); const e = S.fx[S.fx.length - 1]; e.scale = Math.sqrt(spacingNow); e.s *= (0.4 + 0.6 * fade) * big; if (big > 1) e.pri = 1; if (star) { e.star = 1; e.life *= 1 - 0.14 * (thinK - 1); } }
      : (q) => { puffFlame(q, v); const e = S.fx[S.fx.length - 1]; e.s *= fade * big; if (big > 1) e.pri = 1; };
    // spacing grows with the object's speed (bigger, sparser puffs that still merge) and with how busy the pool is
    // (a crash flings a dozen burning pieces at once; the smoke from all of them is what costs, so trails space out
    // quickly as the pool fills, and stop altogether past ~1300 effects). An explosion's own debris (the star of trails
    // round it) never stops: with a lot going off at once its trails get fewer, bigger puffs instead, and they don't
    // count towards the others' limit
    const star = key?.kind === 'ember', busy = (S.fx.length - (star ? 0 : S.starN || 0)) / 1100, speed = v ? v.length() : 0;
    const thinK = star ? Math.min(1 + 2 * Math.max(0, busy - 0.45), 3.5) : 1;
    const vip = big > 1;   // (the ending's blaze goes on past the cap, with fewer, bigger puffs: it's what the shot is of)
    if (busy > 1.2 && !vip && !star) return;   // (never the blaze: the radar plane's flares and their smoke fill the pool for seconds, and it fell unlit until they were gone)
    const spacing = (kind === 'smoke' ? 1.6 : 1.4) * Math.max(1, speed / 45) * (vip ? big : star ? thinK : 1 + 3 * Math.max(0, busy - 0.35));
    spacingNow = spacing;
    if (!key) { make(p); return; }
    let st = lastAt.get(key);
    if (!st) { st = { [kind]: { p: p.clone(), t: 0 } }; lastAt.set(key, st); make(p); return; }
    let e = st[kind];
    if (!e) { st[kind] = { p: p.clone(), t: 0 }; make(p); return; }
    const d = e.p.distanceTo(p);
    if (d > 300) { e.p.copy(p); e.t = 0; make(p); return; }   // a jump (respawned, teleported): start a new trail, don't fill the gap
    if (d >= spacing) {
      const n = Math.min(Math.floor(d / spacing), 40);
      for (let k = 1; k <= n; k++) make(e.p.clone().lerp(p, k / n));
      e.p.copy(p); e.t = 0;
    } else if ((e.t += 1 / 60) > (star ? 0.1 * thinK * thinK : 0.1)) { make(p); e.t = 0; e.p.copy(p); }
  };
  // things burning on the ground: crash sites and landed debris
  const fires = [];

  jet.damage = new Damage(jet.model, scene, terrain, emit);

  // ---------------- target drones: copies of the jet circling close to the player, for testing
  let droneProto = enemyProto;
  if (!droneProto) {   // fallback: a red-tinted copy of the player's jet
    droneProto = jet.object.clone(true);
    droneProto.traverse(o => { if (o.isMesh && o.material.color && !o.material.transparent) { o.material = o.material.clone(); o.material.color.multiplyScalar(0.55).add(new THREE.Color(0.35, 0.05, 0.03)); } });
  }
  // enemyProto may be one prototype or a list of { proto, count }
  const roster = Array.isArray(enemyProto) ? enemyProto.flatMap(e => Array(e.count).fill(e.proto)) : Array(cfg.drones).fill(droneProto);
  // ({ friend: true }: our own side's, Mission 11's bombers. They're flown, drawn, damaged and heard like the rest but kept in
  // a list of their own, so nothing that looks for an enemy (locks, the gun, the HUD, the kills) ever finds one)
  const side = Array.isArray(enemyProto) ? enemyProto.flatMap(e => Array(e.count).fill(!!e.friend)) : [], friends = [];
  const drones = [], partsGone = (P) => { for (const n in P) if (P[n].broken) return true; return false; };
  await lodReady();
  for (let k = 0; k < roster.length; k++) {
    const lods = lodLevels(roster[k], (o) => !!(o.userData.prop || o.userData.spinY));   // (before the copy: it trims the model)
    const d = { lods, obj: roster[k].clone(true), def: roster[k].userData.def || {}, alive: true, falling: false, respawn: 0, t: 0, spin: 0, dir: 1, R: 1000, speed: 180,
      pos: new THREE.Vector3(), vel: new THREE.Vector3(), centre: new THREE.Vector3() };
    scene.add(d.obj);
    d.model = d.obj.children[0];
    d.props = []; d.spinners = []; d.obj.traverse(o => { if (o.userData.prop) d.props.push(o); if (o.userData.spinY) d.spinners.push(o); });
    d.dmg = new Damage(d.model, scene, terrain, emit);
    d.lod = lodOf(d.obj, d.lods, { pieces: () => !d.alive || d.falling || d.bay > 0 || d.dmg.dead || partsGone(d.dmg.parts) });
    if (side[k]) { d.friend = true; friends.push(d); } else drones.push(d);
    placeDrone(d, k);
  }
  const flying = drones.concat(friends);
  function placeDrone(d, k = Math.random() * 8) {
    d.dmg.repair(); d.dmg.keep = null; d.cr = null;
    lastAt.delete(d); lastAt.delete(d.obj);   // its old smoke and flame trails ended where it went down
    d.killedBy = null; d.lastHit = null; d.detonated = false; d.detonateAt = null; d.fallT = 0; d.extra = 0;
    d.spared = false; d.mHits = 0; d.flaresLeft = undefined; d.flareQ = 0; d.flareCool = 0;   // (a fresh airframe: its luck and its flares back)
    if (d.ai) { d.alive = true; d.falling = false; d.obj.visible = true; d.age = 0; d.ai.place(d); return; }
    if (d.track) {                                             // a mission: on its track, from the track's start
      d.alive = true; d.falling = false; d.obj.visible = true; d.age = 0;
      trackPos(d, S.simT || 0, d.pos); d.vel.copy(d.track.dir).multiplyScalar(d.track.speed);
      return;
    }
    // a circle somewhere around the player, 3 to 8 km away, at a similar height
    const a = (k / Math.max(drones.length || cfg.drones, 1)) * Math.PI * 2 + Math.random() * 0.6;
    const r = cfg.droneMinDist + Math.random() * (cfg.droneMaxDist - cfg.droneMinDist);
    const D = d.def, rr = D.radius || [500, 1400], sp = D.speed || [140, 220];
    d.R = rr[0] + Math.random() * (rr[1] - rr[0]); d.speed = sp[0] + Math.random() * (sp[1] - sp[0]); d.dir = Math.random() < 0.5 ? -1 : 1;
    d.centre.set(ac.pos.x + Math.cos(a) * r, 0, ac.pos.z + Math.sin(a) * r);
    d.centre.y = Math.max(ac.pos.y + (Math.random() - 0.5) * 600, terrain.heightAt(d.centre.x, d.centre.z) + 700);
    d.alive = true; d.falling = false; d.obj.visible = true; d.t = Math.random() * Math.PI * 2;
    d.pos.set(Math.cos(d.t) * d.R, 0, Math.sin(d.t) * d.R).add(d.centre);
  }
  // how far a point lies outside the map's terrain (0 inside), metres
  const OUT_KM = 6;
  const outside = (p) => { const hx = terrain.w * terrain.s / 2, hz = terrain.h * terrain.s / 2;
    return Math.max(0, Math.abs(p.x) - hx, Math.abs(p.z) - hz - (terrain.sea && p.z > 0 ? 8000 : 0)); };   // (the COAST's sea: missions reach 8 km out past its south edge)
  function flyDrone(d, dt) {
    d.dmg.update(dt);
    if (!d.alive) { if ((d.respawn -= dt) <= 0) placeDrone(d); return; }
    d.age = (d.age || 0) + dt;
    // failsafe: an enemy (or its wreck) more than OUT_KM past the map's edge, or with a runaway speed, is simply gone
    if (!d.gone && !d.wait && (outside(d.pos) > OUT_KM * 1000 || !(d.vel.lengthSq() < 1500 * 1500) || !Number.isFinite(d.pos.x + d.pos.y + d.pos.z))) {
      d.alive = false; d.falling = false; d.gone = d.hidden = d.noLock = true; d.obj.visible = false; d.respawn = 1e9;
      d.vel.set(0, 0, 0); return;
    }
    // enemies can't fly on with asymmetric lift or without a tailplane: a lost wing section, the rear fuselage or
    // both stabilisers means it is going down (the player's jet is the only one that survives an outer wing)
    if (!d.falling) {
      const P = d.dmg.parts, gone = (n) => !!P[n]?.broken;
      if (gone('wingOuterL') || gone('wingOuterR') || gone('wingInnerL') || gone('wingInnerR') || gone('tail') || (P.stabL && gone('stabL') && gone('stabR'))) killDrone(d);
    }
    // (one of our bombers, hurt: a trail of smoke from its middle, thicker the weaker it is)
    if (d.friend && !d.falling && d.hp < 70 && Math.random() < 0.3 + 0.7 * (1 - d.hp / 70)) emit('smoke', d.pos, d.vel, d);
    if (d.falling) {                          // going down: flown by what's left of the airframe, burning, until it hits
      if (d.detonateAt != null && (d.age >= d.detonateAt || d.pos.y < terrain.heightAt(d.pos.x, d.pos.z) + 30)) { if (S.detonateOK(d)) detonate(d); else d.detonateAt = null; }
      // coming apart on the way down: besides what was actually done to it, one or two more pieces at random moments
      // through the fall (never the nose): a fin, a stabiliser, the whole tail, or a wing
      d.fallT = (d.fallT || 0) + dt;
      d.extraN ??= 1 + (Math.random() < 0.5 ? 1 : 0);
      if ((d.extra || 0) < d.extraN && d.fallT > (d.extra ? 6 : 1.5) + (d.extraJit ??= Math.random() * 4)) {
        const left = Object.keys(d.dmg.parts).filter(n => !d.dmg.parts[n].broken && /^(fin|stab|tail|wing)/.test(n));
        if (left.length) d.dmg.breakPart(left[Math.floor(Math.random() * left.length)], d.vel);
        d.extra = (d.extra || 0) + 1; d.extraJit = Math.random() * 4;
      }
      stepCrippled(d, dt);
      emit('smoke', d.pos, d.vel, d); if (d.dmg.dead || d.cr.t > 1.5) emit('flame', d.pos, d.vel, d.obj);
      if (d.pos.y < terrain.heightAt(d.pos.x, d.pos.z) + 2 && terrain.isWater(d.pos.x, d.pos.z)) {   // into a lake: a big splash and it's gone
        splash(d.pos, d.vel, d.def.hitRadius > 15 ? 2.2 : 1.3);
        d.alive = false; d.obj.visible = false; d.respawn = d.track || d.ai ? 1e9 : 4;
        return;
      }
      if (d.pos.y < terrain.heightAt(d.pos.x, d.pos.z) + 2) {
        explode(d.pos, d.vel, d.def.hitRadius > 15 ? 3.2 : 2.0);
        // a charred wreck stays on the ground and burns, with a smoke column drifting downwind
        d.lod?.set(0); d.lod?.detail(0); const wreck = d.obj.clone(true), old = []; wreck.traverse(o => { if (o.userData.lod) old.push(o); }); for (const o of old) o.removeFromParent();
        lodOf(wreck, d.lods, { pieces: () => true });
        wreck.traverse(o => { if (o.isMesh) { o.material = o.material.clone(); if (o.material.color) o.material.color.multiplyScalar(0.18); } });
        const g = terrain.heightAt(d.pos.x, d.pos.z);
        wreck.position.set(d.pos.x, g + 0.6, d.pos.z);
        wreck.rotation.set((Math.random() - 0.5) * 0.3, Math.random() * Math.PI * 2, (Math.random() - 0.5) * 0.5);
        scene.add(wreck);
        setTimeout(() => wreck.removeFromParent(), 40000);
        emit('groundfire', wreck.position, new THREE.Vector3(1, 0, 0));
        d.alive = false; d.obj.visible = false; d.respawn = d.track || d.ai ? 1e9 : 4;
      }
      return;
    }
    if (d.parked) {                                           // standing on the ground (an enemy airfield's apron): it stays where it is, until it is hit or sent up
      d.vel.set(0, 0, 0); d.obj.position.copy(d.pos); return;
    }
    if (d.ai) {                                               // flown by its own AI (the missions' fighters: mission/fighters.js)
      d.ai.step(d, dt);
      if (d.fs?.mode !== 'roll' && d.pos.y < terrain.heightAt(d.pos.x, d.pos.z) + 3) { killDrone(d); d.pos.y = terrain.heightAt(d.pos.x, d.pos.z) + 1; }   // (flew into the ground; a take-off run rolls on it)
      return;
    }
    if (d.track) {                                             // a mission: flying its straight track in formation
      // (out of formation, d.track.free: flown step by step so the turn, bank and sink ease in and out)
      const p = d.track.free ? freeStep(d, dt, _v) : trackPos(d, S.simT || 0, _v);
      // (just back in its slot: what was left of the gap, and its bank, fade out over a few seconds: never a jump)
      const Bl = d.track.blend;
      if (Bl && !d.track.free) {
        Bl.t += dt; const u = Math.min(1, Bl.t / Bl.dur), k = 1 - u * u * u * (u * (u * 6 - 15) + 10);   // (smootherstep: no jolt at either end)
        p.addScaledVector(Bl.off, k); d.track._bank = (d.track._bank || 0) * (1 - k) + Bl.bank * k;
        if (u >= 1) d.track.blend = null;
      }
      d.vel.subVectors(p, d.pos).divideScalar(Math.max(dt, 1e-3));
      { const lim = 1.6 * Math.max(d.track.speed || 0, d.track.free?.V || 0, 120);   // (a jump in place, a new track or one put back whole, is not a speed)
        if (d.vel.lengthSq() > lim * lim) d.vel.copy(d.track.free ? d.track.free.dir : d.track.dir).multiplyScalar(d.track.free ? d.track.free.V : d.track.speed); }
      d.pos.copy(p);
      if (d.pos.y < terrain.heightAt(d.pos.x, d.pos.z) + 3) { killDrone(d); d.pos.y = terrain.heightAt(d.pos.x, d.pos.z) + 1; return; }
      const fx = d.dmg.effects(), T = d.track, tt = (S.simT || 0) - (T.w0 ?? T.t0);
      const Wv = T.weave;
      // (+ banks right; the weave's sideways acceleration is -a w^2 sin, so it banks the opposite way to its offset)
      const bankW = (T._bank || 0) + (!Wv ? 0 : Wv.phys ? -Math.atan(Wv.a * Wv.w * Wv.w * Math.sin(tt * Wv.w + Wv.ph) / 9.81)   // banked for its sideways acceleration
        : -Math.cos(tt * Wv.w + Wv.ph) * Wv.a * Wv.w * Wv.w * 0.012);                                   // banks into its weave
      _m.lookAt(new THREE.Vector3(), d.vel.lengthSq() > 1 ? _w.copy(d.vel).normalize().negate() : T.dir.clone().negate(), new THREE.Vector3(0, 1, 0));
      d.obj.quaternion.setFromRotationMatrix(_m).multiply(_q.setFromAxisAngle(_v.set(0, 0, 1), bankW + fx.wobble * 0.25 * Math.sin(d.age * 1.8)));
      if (fx.pitchWobble) d.obj.quaternion.multiply(_q.setFromAxisAngle(_v.set(1, 0, 0), fx.pitchWobble * (0.13 * Math.sin(d.age * 1.3) + 0.05 * Math.sin(d.age * 3.1))));
      d.obj.position.copy(d.pos);
      return;
    }
    d.t += dt * d.speed / d.R * d.dir;
    const p = new THREE.Vector3(Math.cos(d.t) * d.R, Math.sin(d.t * 0.5) * 120, Math.sin(d.t) * d.R).add(d.centre);
    d.vel.subVectors(p, d.pos).divideScalar(Math.max(dt, 1e-3));
    d.pos.copy(p);
    // flew into the terrain: it's a crash like any other
    if (d.pos.y < terrain.heightAt(d.pos.x, d.pos.z) + 3) { killDrone(d); d.pos.y = terrain.heightAt(d.pos.x, d.pos.z) + 1; return; }
    const fwd = new THREE.Vector3(-Math.sin(d.t) * d.dir, 0, Math.cos(d.t) * d.dir).normalize();
    const fx = d.dmg.effects();
    const wobble = fx.wobble * 0.25 * Math.sin(d.age * 1.8);   // damaged: rocks
    _m.lookAt(new THREE.Vector3(), fwd.clone().negate(), new THREE.Vector3(0, 1, 0));
    d.obj.quaternion.setFromRotationMatrix(_m).multiply(_q.setFromAxisAngle(_v.set(0, 0, 1), -0.5 * d.dir + wobble));
    // one stabiliser gone: it porpoises, the pilot fighting the nose up and down
    if (fx.pitchWobble) d.obj.quaternion.multiply(_q.setFromAxisAngle(_v.set(1, 0, 0), fx.pitchWobble * (0.13 * Math.sin(d.age * 1.3) + 0.05 * Math.sin(d.age * 3.1))));
    d.obj.position.copy(d.pos);
  }
  // where a drone on a track is at time t: the formation's lead point moving straight on, plus its slot (x right, y up,
  // z behind), plus a gentle weave for escorts
  const _tr = new THREE.Vector3(), _tu = new THREE.Vector3(0, 1, 0);
  // A track can also break off into a steady level turn (T.turn = { t0, rate rad/s (+ right), ang rad }): a constant-
  // radius arc, then straight on along the new heading. The weave (if any) is applied across the current heading.
  const _th = new THREE.Vector3(), _trr = new THREE.Vector3();
  // A closed path (a rounded square): positions by distance along it. Each slot sits at its own distance back along
  // the path (off.z), out to its right (off.x) and up (off.y), so the whole formation bends round the corners together;
  // banked for the turn there.
  function loopPos(d, t, out) {
    const T = d.track, L = T.loop, n = L.x.length;
    let s = (L.s0 + T.speed * (t - T.t0) - T.off.z) % L.len; if (s < 0) s += L.len;
    let lo = 0, hi = n - 1;                                       // (binary search on the running length)
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (L.cum[m] <= s) lo = m; else hi = m; }
    const f = (s - L.cum[lo]) / Math.max(L.cum[hi] - L.cum[lo], 1e-6);
    const x = L.x[lo] + (L.x[hi] - L.x[lo]) * f, z = L.z[lo] + (L.z[hi] - L.z[lo]) * f;
    const hd = L.h[lo] + Math.atan2(Math.sin(L.h[hi] - L.h[lo]), Math.cos(L.h[hi] - L.h[lo])) * f;
    T.dir = (T._dirv ||= new THREE.Vector3()).set(Math.sin(hd), 0, -Math.cos(hd));
    _trr.crossVectors(T.dir, _tu).normalize();
    out.set(x, T.origin.y, z).addScaledVector(_trr, T.off.x).addScaledVector(_tu, T.off.y);
    const k = L.k[lo] + (L.k[hi] - L.k[lo]) * f;                 // (curvature, + = turning right)
    T._bank = Math.atan(T.speed * T.speed * k / 9.81);
    return out;
  }
  // build a rounded square through point S heading along dir: a superellipse (|u|^n + |v|^n = 1, n ~4.5: long nearly
  // straight sides, corners whose curvature builds and fades smoothly) of half-size a, on whichever side of S is
  // toward the middle of the map, shrunk until it fits inside the map (margin m)
  function makeLoop(S, dir, a = 8000, n = 4.5, m = 1500, fitsAt = null) {
    const fwd = new THREE.Vector3(dir.x, 0, dir.z).normalize(), right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const half = (terrain.w * terrain.s) / 2 - m, cx0 = terrain.ox + terrain.w * terrain.s / 2, cz0 = terrain.oz + terrain.h * terrain.s / 2;
    const sideOf = (sg) => new THREE.Vector3(S.x - right.x * a * sg, 0, S.z - right.z * a * sg);   // centre if S is on its +sg side
    let sg = sideOf(1).distanceToSquared(new THREE.Vector3(cx0, 0, cz0)) < sideOf(-1).distanceToSquared(new THREE.Vector3(cx0, 0, cz0)) ? 1 : -1;
    const N = 2048, f = (c) => Math.sign(c) * Math.abs(c) ** (2 / n);
    for (let tries = 0; tries < 16; tries++, a *= 0.88) {
      const c = sideOf(sg), x = new Float32Array(N + 1), z = new Float32Array(N + 1);
      let fits = true;
      for (let i = 0; i <= N; i++) {
        // (S is at parameter 0: +right side of the centre; it runs forward along dir from there: for sg = -1 the
        // other way round the loop)
        const th = (i / N) * Math.PI * 2, u = a * f(Math.cos(th)) * sg, v = a * f(Math.sin(th));
        x[i] = c.x + right.x * u + fwd.x * v; z[i] = c.z + right.z * u + fwd.z * v;
        if (Math.abs(x[i] - cx0) > half || Math.abs(z[i] - cz0) > half || (fitsAt && !fitsAt(x[i], z[i]))) fits = false;
      }
      if (!fits && tries < 15) continue;
      const cum = new Float32Array(N + 1), h = new Float32Array(N + 1), k = new Float32Array(N + 1);
      for (let i = 1; i <= N; i++) cum[i] = cum[i - 1] + Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1]);
      for (let i = 0; i <= N; i++) { const j = Math.min(i + 1, N), i0 = Math.max(i - 1, 0); h[i] = Math.atan2(x[j] - x[i0], -(z[j] - z[i0])); }
      for (let i = 0; i <= N; i++) { const j = Math.min(i + 1, N), i0 = Math.max(i - 1, 0); let dh = h[j] - h[i0]; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); k[i] = dh / Math.max(cum[j] - cum[i0], 1e-3); }
      return { x, z, cum, h, k, len: cum[N], s0: 0 };
    }
  }
  // put every bomber flying a straight track onto a rounded square through where its lead point is now
  function toLoop(list, simT, fitsAt, size = 8000) {
    const ref = list.find(d => d.track && !d.track.loop); if (!ref) return;
    const T0 = ref.track, S = T0.origin.clone().addScaledVector(T0.dir, T0.speed * (simT - T0.t0));
    const L = makeLoop(S, T0.dir, size, 4.5, 1500, fitsAt);
    for (const d of list) if (d.track && !d.track.loop) {
      const T = d.track;
      if (T.origin !== T0.origin) continue;                       // (only the ones in that formation)
      Object.assign(T, { loop: L, t0: simT, w0: T.w0 ?? simT, turn: null, origin: T.origin.clone() });
    }
  }

  // A bomber that has left the formation (peeling off, breaking from a missile): heading turned at a rate that eases
  // toward its target and back to nothing once it has turned far enough; the sink rate eases in the same way; the bank
  // follows the turn. F: { dir (horizontal), rate, rateT (rad/s, + right), ang (rad to turn), turned, sink, sinkT (m/s) }
  // F.rejoin: flying back to its place in the formation: it steers for a point ahead of its slot (nearer the closer it
  // gets), matches the slot's height, and speeds up or holds back by what's left to close (its speed eases, ~2 m/s
  // per s); once near, slow to close and nearly lined up, it is handed back to the formation, the last of the gap
  // and its bank fading out over a few seconds (track.blend). Out of formation it also keeps clear of the ground: anything
  // within ~600 m under its path ahead and it climbs away, whatever it was doing.
  const _fy = new THREE.Vector3(0, 1, 0), _ft = new THREE.Vector3(), _fa = new THREE.Vector3();
  function freeStep(d, dt, out) {
    const T = d.track, F = T.free, deg = Math.PI / 180;
    let Vt = T.speed, sinkT = F.sinkT;
    F.V ??= T.speed;
    if (F.rejoin) {
      T.free = null; trackPos(d, S.simT || 0, _ft); T.free = F;            // (where its slot is now)
      const gap = _ft.distanceTo(d.pos);
      _fa.copy(_ft).addScaledVector(T.dir, THREE.MathUtils.clamp(gap * 1.2, 160, 600)).sub(d.pos); _fa.y = 0;
      const want = Math.atan2(_fa.x, -_fa.z), have = Math.atan2(F.dir.x, -F.dir.z);
      let err = want - have; err = Math.atan2(Math.sin(err), Math.cos(err));    // (+ = it lies to the right)
      const along = _fa.copy(_ft).sub(d.pos).dot(F.dir);                         // (+: the slot is still ahead)
      const lined = Math.abs(err) < 4 * deg && Math.abs(F.rate) < 1.2 * deg;
      if (gap < 90 && lined && Math.abs(F.V - T.speed) < 3) {
        // handed back: the formation's own path from here, what's left of the gap faded out
        T.free = null; T.weave = F.weave; T.evading = false;
        trackPos(d, S.simT || 0, out);
        T.blend = { off: d.pos.clone().addScaledVector(F.dir, F.V * dt).sub(out), bank: Math.atan(F.V * F.rate / 9.81), t: 0, dur: THREE.MathUtils.clamp(gap / 6, 4, 12) };   // (long enough to stay well under 1 G)
        out.add(T.blend.off); T._bank = T.blend.bank;
        return out;
      }
      F.rateT = THREE.MathUtils.clamp(err * 0.8, -5 * deg, 5 * deg); F.turned = 0; F.ang = 1e9;
      sinkT = THREE.MathUtils.clamp((d.pos.y - _ft.y) * 0.08, -6, 6);
      Vt = T.speed * (1 + THREE.MathUtils.clamp(along / 1500, -0.12, 0.3));
    }
    F.V += THREE.MathUtils.clamp(Vt - F.V, -2 * dt, 2 * dt);                     // (engine and drag: ~2 m/s per s)
    F.V = THREE.MathUtils.clamp(F.V, 0.6 * T.speed, 1.4 * T.speed);             // (never more than a bomber can fly, whatever it was handed)
    const V = F.V;
    // the ground ahead (now, in ~6 s and ~12 s)
    const lo = Math.max(terrain.heightAt(d.pos.x, d.pos.z), terrain.heightAt(d.pos.x + F.dir.x * V * 6, d.pos.z + F.dir.z * V * 6), terrain.heightAt(d.pos.x + F.dir.x * V * 12, d.pos.z + F.dir.z * V * 12));
    const clear = d.pos.y - lo;
    if (clear < 600) sinkT = Math.min(sinkT, -THREE.MathUtils.clamp((600 - clear) / 30, 2, 15));
    F.rate += (F.rateT - F.rate) * Math.min(1, dt * 0.9);
    F.sink += (sinkT - F.sink) * Math.min(1, dt * 0.6);
    const dh = F.rate * dt;
    F.turned += Math.abs(dh); if (F.turned >= F.ang) F.rateT = 0;
    F.dir.applyAxisAngle(_fy, -dh).normalize();
    out.copy(d.pos).addScaledVector(F.dir, V * dt); out.y -= F.sink * dt;
    T._bank = Math.atan(V * F.rate / 9.81);
    return out;
  }
  // leave the formation (or change what it's doing out of it): turn by ang at up to rate (+ right), sinking at sink
  function breakOff(d, rate, ang, sink) {
    const T = d.track; if (!T) return;
    if (!T.free) {
      const h = new THREE.Vector3(d.vel.x, 0, d.vel.z); if (h.lengthSq() < 1) h.copy(T.dir).multiplyScalar(T.speed);
      T.free = { V: THREE.MathUtils.clamp(h.length(), 0.7 * T.speed, 1.3 * T.speed), dir: h.normalize(), rate: 0, sink: Math.max(0, -d.vel.y), weave: T.weave };
      T.blend = null;
      T.weave = undefined; T.turn = null;
    }
    Object.assign(T.free, { rateT: rate, ang, turned: 0, sinkT: sink, rejoin: false });
  }
  function trackPos(d, t, out) {
    const T = d.track, tt = t - T.t0;
    if (T.loop) return loopPos(d, t, out);
    _tr.crossVectors(T.dir, _tu).normalize();
    T._bank = 0;
    const tn = T.turn ? Math.max(0, t - T.turn.t0) : 0;
    if (!tn) {
      out.copy(T.origin).addScaledVector(T.dir, T.speed * tt).addScaledVector(_tr, T.off.x).addScaledVector(_tu, T.off.y).addScaledVector(T.dir, -T.off.z);
      _th.copy(T.dir); _trr.copy(_tr);
    } else {
      const U = T.turn, w = Math.abs(U.rate), sg = Math.sign(U.rate), ta = Math.abs(U.ang) / w, R = T.speed / w;
      out.copy(T.origin).addScaledVector(T.dir, T.speed * (U.t0 - T.t0)).addScaledVector(_tr, T.off.x).addScaledVector(_tu, T.off.y).addScaledVector(T.dir, -T.off.z);
      const sa = Math.min(tn, ta), ph = w * sa;
      out.addScaledVector(T.dir, R * Math.sin(ph)).addScaledVector(_tr, sg * R * (1 - Math.cos(ph)));           // the arc
      _th.copy(T.dir).multiplyScalar(Math.cos(ph)).addScaledVector(_tr, sg * Math.sin(ph));                       // current heading
      if (tn > ta) out.addScaledVector(_th, T.speed * (tn - ta));                                                 // then straight on
      else T._bank = sg * Math.atan(T.speed * w / 9.81);                                                          // banked through the turn
      _trr.crossVectors(_th, _tu).normalize();
    }
    if (T.turn?.climb && tn) out.y += T.turn.climb * tn;                                                       // (a peel-off may sink away)
    const tw = t - (T.w0 ?? T.t0);                                                                             // (the weave's own clock: shifting the track doesn't jolt it)
    if (T.weave) { out.addScaledVector(_trr, Math.sin(tw * T.weave.w + T.weave.ph) * T.weave.a); out.y += Math.sin(tw * T.weave.w * 0.7 + T.weave.ph) * T.weave.a * 0.25; }
    return out;
  }
  // A bomber that goes down can blow up: its fuel and bombload go at once. Every part is flung off, a much bigger
  // fireball, and the blast tears into anything close (enemies and the player alike).
  // per type (def.detonate: chance, radius, size); the tutorial overrides the decision
  S.detonateChance = (d) => !!d.def.detonate && Math.random() < d.def.detonate.chance;
  S.detonateOK = () => true;   // (the tutorial vetoes a blast that would catch the player)
  function detonate(d) {
    const c = d.pos.clone();
    const DT = d.def.detonate || {}, size = DT.size || 4;
    explode(c, d.vel, size, true);
    explode(c.clone().add(new THREE.Vector3((Math.random() - 0.5) * 20, 4, (Math.random() - 0.5) * 20)), d.vel, size * 0.64);
    d.detonated = true; d.detonateAt = null;
    for (const n of Object.keys(d.dmg.parts)) d.dmg.breakPart(n, d.vel, 45);
    d.dmg.bodyHp = 0;
    const R = DT.radius || 100;
    for (const o of drones) {
      if (o === d || !o.alive || o.dmg.immune) continue;
      const dist = o.pos.distanceTo(c); if (dist > R) continue;
      const k = 1 - dist / R, near = Object.keys(o.dmg.parts).filter(n => !o.dmg.parts[n].broken)
        .sort((a, b) => o.dmg.parts[a].obj.getWorldPosition(_v).distanceTo(c) - o.dmg.parts[b].obj.getWorldPosition(_w).distanceTo(c));
      near.slice(0, Math.ceil(k * 4)).forEach(n => o.dmg.breakPart(n, o.vel, 10 * k));
      o.dmg.bodyHp -= k * 30;
      if (o.dmg.dead) { o.lastHit = d.lastHit || 'other'; killDrone(o); }
    }
    if (jet.damage && !jet.damage.burning) {
      const dist = ac.pos.distanceTo(c);
      if (dist < R) {
        const k = 1 - dist / R, P = jet.damage.parts;
        const near = Object.keys(P).filter(n => !P[n].broken).sort((a, b) => P[a].obj.getWorldPosition(_v).distanceTo(c) - P[b].obj.getWorldPosition(_w).distanceTo(c));
        near.slice(0, Math.floor(k * 3.5)).forEach(n => jet.damage.breakPart(n, ac.vel, 6 * k));
        jet.damage.bodyHp -= k * 26;
        for (let i = 0; i < 6 * k; i++) hitFx(ac.pos.clone().add(new THREE.Vector3((Math.random() - 0.5) * 6, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 6)), ac.vel);
      }
    }
  }
  function killDrone(d) {
    if (d.falling) return;
    d.killedBy = d.lastHit || 'other'; if (!d.friend) S.kills.push({ d, by: d.killedBy });
    // will it blow up? Lost a wing: it tumbles for a while first (the tanks go as it comes apart); anything else
    // (fuselage, tail, fire): it goes at once
    // the last one standing: it never just blows apart, and it always goes down burning (the ending watches it)
    const last = !d.friend && drones.every(o => o === d || !o.alive || o.falling);
    if (last) { if (d.track && !d.dmg.keep && !d.dmg.fatal('nose')) { d.dmg.keep = new Set(['nose']); d.dmg.restore('nose'); } d.dmg.ablaze(); }   // (and keeps its nose: see step; not where the nose was the kill: a bomber's goes)
    if (!last && S.detonateChance(d) && S.detonateOK(d)) {
      const P = d.dmg.parts, wing = ['wingInnerL', 'wingInnerR', 'wingOuterL', 'wingOuterR'].some(n => P[n]?.broken);
      if (wing) d.detonateAt = (d.age || 0) + 1.5 + Math.random() * 2.5; else detonate(d);
    }
    d.falling = true; d.dmg.doomed = true;   // (every fire on it burns fully again)
    startCrippled(d, d.def.crippled);
  }

  // the player's jet touching an enemy (flying or going down): both lose what touched, the enemy goes down, and
  // a hard enough closing speed kills the player too
  const _cp = new THREE.Vector3();
  function collisions() {
    if (!jet.damage || jet.damage.burning) return;
    for (const d of flying) {
      if (!d.alive) continue;
      const R = (d.def.hitRadius || cfg.hitRadius) * 0.6 + 4;
      if (d.pos.distanceToSquared(ac.pos) > R * R) continue;
      const closing = _cp.subVectors(ac.vel, d.vel).length();
      const nearest = (dmg, to, n) => Object.keys(dmg.parts).filter(k => !dmg.parts[k].broken)
        .sort((a, b) => dmg.parts[a].obj.getWorldPosition(_v).distanceTo(to) - dmg.parts[b].obj.getWorldPosition(_w).distanceTo(to)).slice(0, n);
      nearest(d.dmg, ac.pos, 2).forEach(k => d.dmg.breakPart(k, d.vel));
      const tough = jet.model.userData.toughness || 1, fatal = 60 * Math.pow(tough, 1.1);   // (a tough airframe survives harder knocks)
      nearest(jet.damage, d.pos, closing > fatal ? 3 : 1).forEach(k => jet.damage.breakPart(k, ac.vel));
      if (closing > fatal) jet.damage.bodyHp = 0;
      _cp.lerpVectors(ac.pos, d.pos, 0.5);
      for (let i = 0; i < 4; i++) hitFx(_cp, d.vel);
      d.lastHit = 'ram'; d.ramT = S.simT || 0; S.hurt = { ram: true, by: d.def?.label || 'Fighter', t: S.simT || 0 };   // (rammed: the tutorial doesn't count it if it cost the player the jet)
      if (!d.dmg.immune) killDrone(d);
      return;
    }
  }

  // ---------------- effects
  // War Thunder-style blast: a short flash, a cluster of irregular fire puffs that roll outward and up and
  // cool from white-yellow through orange and deep red to brown smoke, lingering smoke, and burning debris.
  function explode(p, vel, scale = 1, embers = false) {
    S.onBoom?.(p, scale);                                         // (the camera may shake: main.js)
    const carry = vel.clone().multiplyScalar(0.25);
    S.fx.push({ pri: 1, kind: 'fire', p: p.clone(), v: carry.clone(), t: 0, life: 0.18, s: 18 * scale });
    const n = Math.round(14 + 10 * scale);
    for (let k = 0; k < n; k++) {
      const d = new THREE.Vector3(Math.random() * 2 - 1, Math.random() * 2 - 0.6, Math.random() * 2 - 1).normalize();
      const sp = (8 + Math.random() * 22) * scale;
      S.fx.push({ pri: 1, kind: 'ball', p: p.clone().addScaledVector(d, Math.random() * 3 * scale), v: d.multiplyScalar(sp).add(carry), t: -Math.random() * 0.1,
        life: (1.1 + Math.random() * 1.3) * (0.8 + 0.25 * scale), s: (3.5 + Math.random() * 4.5) * scale, seed: Math.random() });
    }
    for (let k = 0; k < Math.round(5 + 4 * scale); k++) {   // soot: black puffs boiling through and around the fire
      const d = new THREE.Vector3(Math.random() * 2 - 1, Math.random() * 2 - 0.4, Math.random() * 2 - 1).normalize();
      S.fx.push({ pri: 1, kind: 'ball', soot: 1, p: p.clone().addScaledVector(d, (2 + Math.random() * 4) * scale), v: d.multiplyScalar((6 + Math.random() * 16) * scale).add(carry), t: -0.05 - Math.random() * 0.25,
        life: (2.2 + Math.random() * 1.6) * (0.8 + 0.25 * scale), s: (3.5 + Math.random() * 3.5) * scale, seed: Math.random() });
    }
    for (let k = 0; k < 7; k++) {
      const d = new THREE.Vector3(Math.random() - 0.5, 0.3 + Math.random() * 0.5, Math.random() - 0.5).multiplyScalar(6 * scale);
      S.fx.push({ pri: 1, kind: 'smoke', p: p.clone().addScaledVector(d, 1), v: d.add(carry).add(new THREE.Vector3(0, 3, 0)), t: -0.35 - Math.random() * 0.6,
        life: 7 + Math.random() * 4, s: (6 + Math.random() * 5) * scale, seed: Math.random(), dark: 1, rise: 1 });
    }
    const arms = Math.round(6 * scale) + 2;   // (a pile-up of blasts: a star of fewer arms each)
    for (let k = 0; embers && k < (S.fx.length > 1500 ? Math.min(arms, 10) : arms); k++) {
      const d = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.8 - 0.15, Math.random() - 0.5).normalize().multiplyScalar((35 + Math.random() * 60) * scale);
      S.fx.push({ pri: 1, kind: 'ember', p: p.clone(), v: d.add(carry), t: 0, life: 1.2 + Math.random() * 1.6, s: 0.45 + Math.random() * 0.4 });
    }
  }
  // something hitting a lake: a white column of spray thrown up and falling back, then drifting mist
  function splash(p, vel, scale = 1) {
    const at = new THREE.Vector3(p.x, terrain.heightAt(p.x, p.z) + 0.3, p.z);
    const fwd = new THREE.Vector3(vel.x, 0, vel.z).multiplyScalar(0.12);
    for (let i = 0; i < 9 * Math.min(scale, 3); i++) {
      const a = Math.random() * Math.PI * 2, out = (2 + Math.random() * 6) * scale;
      S.fx.push({ pri: 1, kind: 'smoke', spray: 1, p: at.clone(), v: new THREE.Vector3(Math.cos(a) * out, (9 + Math.random() * 14) * Math.sqrt(scale), Math.sin(a) * out).add(fwd),
        t: -Math.random() * 0.25, life: 1.6 + Math.random() * 1.0, s: (1.6 + Math.random() * 1.6) * scale, seed: Math.random() });
    }
    // a big one also throws up a tall column of white water
    if (scale > 1.2) for (let i = 0; i < (scale > 2.2 ? 18 : 10); i++) {
      const a = Math.random() * Math.PI * 2, out = Math.random() * 2.5;
      S.fx.push({ pri: 1, kind: 'smoke', spray: 1, col: 1, p: at.clone().add(new THREE.Vector3(Math.cos(a) * out, 0, Math.sin(a) * out)),
        v: new THREE.Vector3(Math.cos(a) * out * 0.6, (14 + i * 2.6 + Math.random() * 4) * Math.sqrt(scale / 1.9), Math.sin(a) * out * 0.6).add(fwd.clone().multiplyScalar(0.5)),
        t: -i * 0.03, life: 2.6 + Math.random() * 0.8, s: (2.2 + Math.random() * 1.2) * scale / 1.6, seed: Math.random() });
    }
    for (let i = 0; i < 2 * Math.min(scale, 3); i++)
      S.fx.push({ pri: 1, kind: 'smoke', mist: 1, p: at.clone().add(new THREE.Vector3((Math.random() - 0.5) * 8 * scale, 1, (Math.random() - 0.5) * 8 * scale)), v: new THREE.Vector3((Math.random() - 0.5) * 2, 1 + Math.random(), (Math.random() - 0.5) * 2).add(fwd),
        t: -0.3 - Math.random() * 0.5, life: 3 + Math.random() * 1.5, s: (2.5 + Math.random() * 1.5) * scale, seed: Math.random() });
  }
  // skimming the water: a little spray kicked up behind the contact point (a few puffs a second)
  function spray(p, vel) {
    const at = new THREE.Vector3(p.x, terrain.heightAt(p.x, p.z) + 0.2, p.z);
    S.fx.push({ kind: 'smoke', spray: 1, p: at, v: vel.clone().multiplyScalar(0.3).add(new THREE.Vector3((Math.random() - 0.5) * 4, 5 + Math.random() * 5, (Math.random() - 0.5) * 4)),
      t: 0, life: 0.9 + Math.random() * 0.5, s: 1.2 + Math.random() * 0.8, seed: Math.random() });
  }
  // flying low over the water: the jet wash ruffles it into a low spray behind, and close down and with power throws
  // up a white trail (a rooster tail: thrown up, falling back) (k 0..1: how strongly)
  function wash(p, vel, k) {
    if (Math.random() < k * 0.8) {
      const sd = new THREE.Vector3(-vel.z, 0, vel.x).normalize(), off = (Math.random() - 0.5) * (3 + 6 * k);
      const at = new THREE.Vector3(p.x, 0, p.z).addScaledVector(sd, off); at.y = terrain.heightAt(at.x, at.z) + 0.2;
      S.fx.push({ kind: 'smoke', spray: 1, pop: 1, fade: 0.8 + 0.6 * k, p: at, v: vel.clone().setY(0).multiplyScalar(0.7).addScaledVector(sd, off * 1.5).add(new THREE.Vector3(0, 6 + Math.random() * 12 * k, 0)),
        t: 0, life: 1.2 + Math.random() * 0.7, s: 1.2 + Math.random() * 1.2 + 1.5 * k, seed: Math.random() });
    }
    const at = new THREE.Vector3(p.x + (Math.random() - 0.5) * 6, terrain.heightAt(p.x, p.z) + 0.3, p.z + (Math.random() - 0.5) * 6);
    const side = new THREE.Vector3(-vel.z, 0, vel.x).normalize().multiplyScalar((Math.random() - 0.5) * 10);
    S.fx.push({ kind: 'smoke', spray: 1, fade: 0.35 + 0.35 * k, p: at, v: vel.clone().multiplyScalar(0.08).add(side).add(new THREE.Vector3(0, 2 + Math.random() * 3 * k, 0)),
      t: 0, life: 1.1 + Math.random() * 0.6, s: 1.4 + Math.random() * 1.2, seed: Math.random() });
  }
  // flying low over land: the jet wash kicks up dust from the ground below and behind, fanning out sideways and
  // hanging in the air a while (k 0..1: how strongly)
  function dust(p, vel, k) {
    const sd = new THREE.Vector3(-vel.z, 0, vel.x).normalize(), off = (Math.random() - 0.5) * (6 + 10 * k);
    const at = new THREE.Vector3(p.x, 0, p.z).addScaledVector(sd, off); at.y = terrain.heightAt(at.x, at.z) + 0.8;
    S.fx.push({ kind: 'smoke', dust: 1, tan: 1, rise: 1, pop: 1, fade: 0.6 + 0.6 * k, p: at, v: vel.clone().setY(0).multiplyScalar(0.62).addScaledVector(sd, off * (1.2 + 1.5 * k)).add(new THREE.Vector3(0, 2 + Math.random() * 6 * k, 0)),
      t: 0, life: 2.0 + Math.random() * 1.5, s: 2.6 + Math.random() * 2 + 3 * k, seed: Math.random() });
  }
  function spark(p) { S.fx.push({ kind: 'spark', p: p.clone(), v: new THREE.Vector3(), t: 0, life: 0.12, s: 2.5 }); }
  // a round hitting an aircraft: bits of skin flying off, a small grey puff, a few short sparks, sometimes a quick lick of flame.
  // Everything moves on with the aircraft, so it reads as hits on it rather than flashes in the air.
  function hitFx(p, vel) {
    const carry = vel.clone().multiplyScalar(0.85);
    const rnd = (k) => new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.3, Math.random() - 0.5).normalize().multiplyScalar(k);
    for (let i = 0; i < 2 + Math.floor(Math.random() * 2); i++)
      S.fx.push({ kind: 'chip', p: p.clone(), v: carry.clone().add(rnd(12 + Math.random() * 18)), t: 0, life: 1.2 + Math.random(), s: 0.12 + Math.random() * 0.12, seed: Math.random() });
    S.fx.push({ kind: 'smoke', p: p.clone(), v: carry.clone().add(rnd(2)), t: 0, life: 1.4 + Math.random() * 0.6, s: 0.5 + Math.random() * 0.3, seed: Math.random(), spread: 1, hit: 1 });
    for (let i = 0; i < 3; i++)
      S.fx.push({ kind: 'sparkle', p: p.clone(), v: carry.clone().add(rnd(25 + Math.random() * 25)), t: 0, life: 0.12 + Math.random() * 0.12, s: 0.06 });
    if (Math.random() < 0.25) S.fx.push({ kind: 'ball', burn: 1, p: p.clone(), v: carry.clone(), t: 0, life: 0.35, s: 0.6, seed: Math.random() });
  }

  // ---------------- aim assist
  // the enemy thing on the ground nearest the nose, in gun range and inside the assist's outer cone (no air target's
  // gun solution in reach: that comes first)
  function groundAssistTarget(fwd) {
    if (S.lead && S.target && S.target.pos.distanceTo(ac.pos) <= cfg.gunRange) return null;
    let best = null, bc = Math.cos(cfg.assistAngle * S.hitScale * Math.PI / 180);
    for (const g of S.ground) {
      if (!g.alive || g.side !== 'foe' || g.hard) continue;
      const d = g.pos.distanceTo(ac.pos); if (d > cfg.gunRange || d < 30) continue;
      const c = _q2.subVectors(g.pos, ac.pos).dot(fwd) / d; if (c > bc) { bc = c; best = g; }
    }
    return best;
  }
  // a round's direction: bent onto the air target's lead, or onto a ground target (over it by the rounds' drop),
  // fully inside the inner cone and fading out by the outer one
  function assisted(muzzle, fwd, g) {
    let toLead; S.assistK = 0;
    if (S.lead && S.target && S.target.pos.distanceTo(ac.pos) <= cfg.gunRange) toLead = _q2.subVectors(S.lead, muzzle).normalize();
    else if (g) {
      // (the round leaves with the jet's own velocity added: the direction whose muzzle velocity, with that, carries it
      // onto the thing, its drop allowed for)
      _q2.subVectors(g.pos, muzzle); const d = _q2.length(), t = d / Math.max(200, cfg.muzzleVelocity + ac.vel.dot(_q2) / d);
      _q3.copy(_q2).divideScalar(t); _q3.y += 0.5 * G * t; toLead = _q3.sub(ac.vel).normalize();
    } else return fwd;
    const ang = Math.acos(THREE.MathUtils.clamp(toLead.dot(fwd), -1, 1)) * 180 / Math.PI;
    const k = 1 - THREE.MathUtils.smoothstep(ang, cfg.assistFull * S.hitScale, cfg.assistAngle * S.hitScale);
    S.assistK = g ? 0 : k;   // (how well the round was aimed at the air target: its homing in flight)
    return k > 0 ? fwd.clone().lerp(toLead, k).normalize() : fwd;
  }
  // (the homing a round takes from the shot just aimed: only well inside the assist, more the better it was aimed)
  function homing() {
    const k = S.assistK || 0;
    return k > 0.3 && S.target ? { home: S.target, bent: 0, homeMax: cfg.homeDeg * Math.PI / 180 * k } : {};
  }
  // a well-aimed round follows its air target a little in flight: turned toward where the target will be when it gets
  // there (its drop allowed for) at homeRate, a few degrees at most in all, so a break is partly made up for, never visibly
  function home(r, dt) {
    const d = r.home;
    if (!d.alive || r.bent >= r.homeMax) return;
    _q2.subVectors(d.pos, r.p); const dist = _q2.length(), sp = r.v.length();
    const close = sp - d.vel.dot(_q2) / dist; if (close < 100 || dist < 5) { r.home = null; return; }
    const t = dist / close;
    _q2.addScaledVector(d.vel, t); _q2.y += 0.5 * G * t * t; _q2.normalize();
    _q3.copy(r.v).divideScalar(sp);
    if (_q2.dot(_q3) < Math.cos(8 * Math.PI / 180)) { r.home = null; return; }   // (well off: missed, let it go)
    const ang = Math.acos(THREE.MathUtils.clamp(_q2.dot(_q3), -1, 1)), step = Math.min(ang, cfg.homeRate * Math.PI / 180 * dt, r.homeMax - r.bent);
    if (step <= 1e-6) return;
    r.bent += step;
    _q3.lerp(_q2, step / ang).normalize(); r.v.copy(_q3).multiplyScalar(sp);
  }

  // ---------------- per physics step
  function step(dt, now) {
    collisions();
    S.simT = (S.simT || 0) + dt;   // game time: trails age with the simulation, independent of frame rate
    // (a launch held back while its weapon bay's doors open: let go once they're open)
    if (S.bayHold && S.simT >= S.bayHold.at) { const h = S.bayHold; S.bayHold = null; h.go(); }
    // the last enemy standing (the one the ending films, close on its nose) never loses its nose: one already gone
    // comes back on as it becomes the last
    const standing = drones.filter(d => d.alive && !d.falling);
    if (standing.length === 1 && standing[0].track && !standing[0].dmg.keep && !standing[0].dmg.fatal('nose')) { const d = standing[0]; d.dmg.keep = new Set(['nose']); d.dmg.restore('nose'); }
    for (const d of flying) flyDrone(d, dt);
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(ac.quat);   // own vector: _v/_w are reused below
    // guns
    S.flash[0] = Math.max(0, S.flash[0] - dt); S.flash[1] = Math.max(0, S.flash[1] - dt);
    const gunOk = S.allow.gun;
    if (S.firing && S.sel === 'gun' && gunOk) {
      const gTarget = groundAssistTarget(fwd);
      S.gunAcc += dt * cfg.gunRate;
      while (S.gunAcc >= 1) {
        S.gunAcc -= 1;
        const side = S.gunSide ^= 1;
        const muzzle = MUZZLES[side].clone().applyQuaternion(ac.quat).add(ac.pos);
        // aim assist: rounds fired with the nose near the gun solution are bent onto the predicted intercept,
        // fully inside the inner cone and fading out by the outer one; a target that breaks hard still makes them miss
        // (an enemy thing on the ground the same, aimed over it by the rounds' drop)
        const aimDir = assisted(muzzle, fwd, gTarget);
        const dir = aimDir.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, 0).multiplyScalar(cfg.gunSpread).applyQuaternion(ac.quat)).normalize();
        const v = dir.multiplyScalar(cfg.muzzleVelocity).add(ac.vel);
        S.rounds.push({ p: muzzle, prev: muzzle.clone(), start: muzzle.clone(), v, t: 0, dark: (S.tracerN = (S.tracerN || 0) + 1) % (cfg.tracerEvery || 1) !== 0, ...homing() }); S.shots++;   // (a fast gun: only every tracerEvery-th round a tracer)
        S.flash[side] = 0.05;
      }
      // the gun pods with it, each at its own rate from its own muzzles (alternating on a twin)
      const GP = cfg.gunPod;
      if (GP) for (const gp of gunPodMeshes) {
        if (!onJet(gp.m)) continue;
        gp.acc += dt * GP.rate;
        while (gp.acc >= 1) {
          gp.acc -= 1; gp.side = (gp.side + 1) % gp.muzzles.length;
          const muzzle = gp.muzzles[gp.side].clone().applyQuaternion(ac.quat).add(ac.pos);
          const aimDir = assisted(muzzle, fwd, gTarget);
          const dir = aimDir.clone().add(new THREE.Vector3((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, 0).multiplyScalar(cfg.gunSpread * 1.3).applyQuaternion(ac.quat)).normalize();
          const v = dir.multiplyScalar(cfg.muzzleVelocity).add(ac.vel);
          S.rounds.push({ p: muzzle, prev: muzzle.clone(), start: muzzle.clone(), v, t: 0, dmg: GP.damage, w: GP.tracerWidthPx, dark: (gp.n = (gp.n || 0) + 1) % (GP.tracerEvery || 1) !== 0, ...homing() }); S.shots++;
          gp.flash = 0.05; gp.flashAt = gp.side;
        }
      }
    } else { S.gunAcc = 0; for (const gp of gunPodMeshes) gp.acc = Math.random(); }
    for (const gp of gunPodMeshes) gp.flash = Math.max(0, gp.flash - dt);
    for (const r of S.rounds) {
      r.prev.copy(r.p);
      if (r.home) home(r, dt);
      r.v.y -= G * dt;
      r.p.addScaledVector(r.v, dt);
      r.t += dt;
      for (const d of drones) if (d.alive && segDist(r.prev, r.p, d.pos) < (d.def.hitRadius || cfg.hitRadius) * S.hitScale) {   // (going-down wrecks still take hits)
        r.t = 1e9; const at = closestOnSeg(r.prev, r.p, d.pos); hitFx(at, d.vel);
        d.dmg.hit(at, d.vel, (r.dmg ?? cfg.gunDamage ?? 1) * (1 - (d.def.gunArmor || 0)));   // (def.gunArmor: the tough ones, the stealth fighters and the radar plane, shrug off that share of every round)
        d.lastHit = 'gun'; S.hits++;
        if (d.dmg.dead) killDrone(d); else S.onHit?.(d);   // (hit but flying: the mission's AI may react)
        break;
      }
      // (one of our own bombers in the way: it stops the round, sparks and all, and is none the worse for it)
      if (r.t < 1e9) for (const d of friends) if (d.alive && !d.hidden && segDist(r.prev, r.p, d.pos) < (d.def.hitRadius || cfg.hitRadius) * 0.55) { r.t = 1e9; hitFx(closestOnSeg(r.prev, r.p, d.pos), d.vel); break; }
      if (r.t < 1e9 && S.ground.length) {                    // something on the ground (a base's buildings and vehicles)
        const g = groundOnSeg(r.prev, r.p);
        if (g) { r.t = 1e9; const at = closestOnSeg(r.prev, r.p, g.pos); hitFx(at, _w.set(0, 0, 0)); g.hit(r.dmg ?? cfg.gunDamage ?? 1, at, 'gun'); shellSplash(at, r.dmg ?? cfg.gunDamage ?? 1, g); if (!g.hard) S.hits++; continue; }
      }
      if (r.t < 1e9 && r.p.y < terrain.heightAt(r.p.x, r.p.z)) {
        r.t = 1e9;
        if (S.ground.length) {   // (a near miss on the ground still does some: from where it met the ground, not where its frame ended)
          const h0 = r.prev.y - terrain.heightAt(r.prev.x, r.prev.z), h1 = r.p.y - terrain.heightAt(r.p.x, r.p.z);
          shellSplash(_w.lerpVectors(r.prev, r.p, h0 > 0 ? h0 / (h0 - h1) : 0), r.dmg ?? cfg.gunDamage ?? 1, null);
        }
        // rounds hitting the ground: a small faint dust puff on land, a bigger bright splash puff on water
        const wet = terrain.isWater(r.p.x, r.p.z);
        if (Math.random() < 0.5) S.fx.push({ kind: 'smoke', dust: wet ? 0 : 1, wet: wet ? 1 : 0, p: r.p.clone().setY(terrain.heightAt(r.p.x, r.p.z) + 0.5), v: new THREE.Vector3((Math.random() - 0.5) * 3, 3 + Math.random() * 3, (Math.random() - 0.5) * 3), t: 0, life: 1.6 + Math.random(),
          s: wet ? 1.0 + Math.random() * 0.8 : 0.55 + Math.random() * 0.45, seed: Math.random(), spread: 1, fade: wet ? 1 : 0.6 });
      }
    }
    S.rounds = S.rounds.filter(r => r.t < cfg.roundLife);
    // a shell bursting on or by a ground target: everything of theirs within reach takes a share of the round's damage,
    // falling off with distance from its outline (SHELL: the reach grows with the round's damage, ~9 m for a 20 mm,
    // ~13 m for a 30 mm), so strafing a base needs no pin-point aim; the one hit directly has had its full damage already
    function shellSplash(p, D, hit) {
      const R = THREE.MathUtils.clamp(SHELL.reach * Math.cbrt(D), SHELL.min, SHELL.max);
      for (const g of S.ground) {
        if (!g.alive || g.side !== 'foe' || g === hit) continue;
        const d = Math.max(0, g.pos.distanceTo(p) - g.r * 0.5);
        if (d < R) g.hit(D * SHELL.share * (1 - d / R), p, 'gun');
      }
    }
    function groundOnSeg(a, b) {
      for (const g of S.ground) if (g.alive && g.side === 'foe' && segDist(a, b, g.pos) < g.r) return g;
      return null;
    }

    // selected target: keep it while it's alive, otherwise take the one nearest the nose
    if (!S.target || !S.target.alive || S.target.falling) S.target = nearestToNose(fwd, null);
    // gun lead: where to point so rounds (muzzle speed + our own velocity, dropping with gravity) meet the target
    S.lead = null;
    if (S.target) {
      const T = S.target, rel = _w.subVectors(T.vel, ac.vel);
      let tf = T.pos.distanceTo(ac.pos) / cfg.muzzleVelocity;
      const L = new THREE.Vector3();
      for (let i = 0; i < 3; i++) {
        L.copy(T.pos).addScaledVector(rel, tf); L.y += 0.5 * G * tf * tf;
        tf = L.distanceTo(ac.pos) / cfg.muzzleVelocity;
      }
      S.lead = L; S.leadTime = tf;
    }
    // seeker and lock
    // (the seeker of the selected kind: the long-range missile's is narrower and slower to lock)
    // (a stealth fighter (def.stealth, m): nearer than that it's like any other; further off only a faint mark, no lock)
    for (const d of drones) if (d.def.stealth) { const r = d.pos.distanceTo(ac.pos); d.faint = r > d.def.stealth * (d.faint ? 1 : 1.12); }
    S.seekerFov = MK(S.sel)?.seekerFov ?? cfg.seekerFov; S.lockTime = S.lockOverride ?? MK(S.sel)?.lockTime ?? cfg.lockTime;   // (lockOverride: the tutorial's)
    // (a helmet sight (jet.helmet: the F-35): the seeker looks where the player aims, up to helmetMax deg off the nose,
    // for every weapon that locks; otherwise it looks along the nose)
    const sdir = _sd.copy(fwd);
    if (jet.helmet && S.aimDir) { const off = Math.acos(THREE.MathUtils.clamp(fwd.dot(S.aimDir), -1, 1)), lim = (cfg.helmetMax ?? 80) * Math.PI / 180;
      if (off < lim) sdir.copy(S.aimDir); else if (off > 1e-4) sdir.copy(fwd).lerp(S.aimDir, lim / off).normalize(); }
    S.seekDir = sdir;
    pointing(dt);
    if (!isMsl(S.sel) && !isAg(S.sel)) S.seeker = null;
    S.gbox = null;
    if (S.sel === 'bomb' && BT.guided && S.stocks.bomb > 0) {
      // a guided bomb: where it would fall unguided, and round it how far its fins can still take it (wider the higher and
      // faster we are, mostly the faster: the speed it's thrown with carries it on in a glide, the fall's length a little);
      // the box on the HUD shows that ground, and whatever is inside the box as drawn can be locked (the nearest its middle
      // on the screen, in sight) and stays locked for as long as it's inside it (S.boxAt, from main.js: how far from the
      // drawn box's middle a point is, 1 at its edge; without it, or with the box out of view, the circle on the ground)
      const imp = bombImpact();
      if (imp) {
        const T = S.bombFallT || 0, R = THREE.MathUtils.clamp(0.35 * Math.hypot(ac.vel.x, ac.vel.z) * T + 1.2 * T * T, 60, 5000);
        S.gbox = { p: imp.clone(), r: R };
        let best = null, bd = Infinity;
        for (const g of groundMarks()) {
          const dx = g.pos.x - imp.x, dz = g.pos.z - imp.z, q = S.boxAt?.(S.gbox, g.pos) ?? Math.hypot(dx, dz) / R;
          const cur = g === S.seeker && S.lock > 0;
          if (q < 1 && cur) S.boxOut = S.simT;   // (last seen inside)
          const held = cur && S.simT - (S.boxOut ?? -9) < 0.3;   // (a moment's grace: the box jumps when its middle crosses a ridge)
          if (!held && (cur || q >= 1 || g.pos.distanceTo(ac.pos) > Math.max(cfg.gbomb?.lockRange ?? 8000, imp.distanceTo(ac.pos) + 2 * R) || !groundClear(ac.pos, g.pos))) continue;   // (held: kept while it stays in the box, sight or not)
          const sc = g === S.pointed && q < 1 ? -2e9 : cur ? -1e9 : q;   // (the one the cursor is held on takes it; the one held keeps it for as long as it stays inside the box; otherwise the nearest the box's middle)
          if (sc >= bd) continue;
          best = g; bd = sc;
        }
        if (best && best !== S.seeker) S.lock = 0;
        if (best) { S.seeker = best; S.lock = Math.min(S.lock + dt, S.lockTime); }
        else { S.lock = Math.max(0, S.lock - dt * 3); if (S.lock <= 0) S.seeker = null; }
      } else { S.lock = 0; S.seeker = null; }
    } else if (isAg(S.sel) && S.stocks[S.sel] > 0) {
      // a lock on a thing on the ground: the enemy's thing nearest the seeker's middle within its circle and the
      // weapon's reach, in sight
      const range = MK(S.sel).lockRange, half = S.seekerFov / 2;
      let best = null, bestAng = 1e9;
      for (const g of groundMarks()) {
        const to = _w.subVectors(g.pos, ac.pos), dist = to.length();
        if (dist >= range) continue;
        const ang = Math.acos(THREE.MathUtils.clamp(to.dot(sdir) / dist, -1, 1)) * 180 / Math.PI;
        const cur = g === S.seeker && S.lock > 0, lim = cur ? half * (S.locked ? 1.7 : 1.4) : half;
        if (ang >= lim || !groundClear(ac.pos, g.pos)) continue;
        const sc = g === S.pointed ? -2e9 : cur ? -1e9 : ang;   // (the one held keeps it until it's well out of the circle: sliding onto another doesn't take over, holding the cursor on it does: pointing)
        if (sc >= bestAng) continue;
        best = g; bestAng = sc;
      }
      if (best && best !== S.seeker) S.lock = 0;
      if (best) { S.seeker = best; S.lock = Math.min(S.lock + dt, S.lockTime); }
      else { S.lock = Math.max(0, S.lock - dt * 3); if (S.lock <= 0) S.seeker = null; }
    } else if (isMsl(S.sel) && S.stocks[S.sel] > 0) {
      const range = MK(S.sel)?.lockRange ?? cfg.lockRange;   // (long-range missiles lock from much further out)
      const half = S.seekerFov / 2;
      // pick: anything right by the reticle first (nearest it); then aircraft no missile of ours is after yet; only then
      // ones already being chased (so after a launch the seeker moves on to the next aircraft)
      const chased = (d) => S.missiles.some(m => m.owner === 'player' && m.target === d);
      let best = null, bestAng = 1e9;
      for (const d of drones) {
        if (d.faint) continue;   // (a stealth fighter too far off to lock)
        if (!d.alive || d.falling || d.hidden || d.noLock || !clearLine(ac.pos, d.pos)) continue;   // no locks through terrain, on aircraft going down (missiles in flight keep after them) or on ones the mission hides
        const to = _w.subVectors(d.pos, ac.pos), dist = to.length();
        const ang = Math.acos(THREE.MathUtils.clamp(to.dot(sdir) / dist, -1, 1)) * 180 / Math.PI;
        // (air: the reticle simply points the lock: whichever is nearest the middle takes it; the one held only a hair
        // ahead (1 deg), so it doesn't flicker between two side by side)
        const cur = d === S.seeker && S.lock > 0;
        if (dist >= range || ang >= half * (cur ? 1.1 : 1)) continue;
        const score = d === S.pointed ? -1e6 : (cur ? ang - 1 : ang) + (ang < cfg.lockCentre ? 0 : chased(d) ? 2000 : 1000);
        if (score < bestAng) { best = d; bestAng = score; }
      }
      if (best && best !== S.seeker) S.lock = 0;
      if (best) { S.seeker = best; S.lock = Math.min(S.lock + dt, S.lockTime); }
      else { S.lock = Math.max(0, S.lock - dt * 3); if (S.lock <= 0) S.seeker = null; }
    } else S.lock = 0;
    S.locked = S.lock >= S.lockTime;
    // (a jet with weapon bays opens them only to fire, not on a lock)
    jet.bayLock = false;

    // rockets: one every ~0.1 s while held (alternating pods), unguided: a short motor burn, then gravity; they burst on
    // the ground or passing close to an aircraft, with blast damage around
    podMeshes.forEach(m => { if (!onJet(m)) m.userData.left = 0; });
    // an empty pod is let go (a moment after its last rocket has cleared): it falls away, tumbling, until it hits the ground
    for (const m of podMeshes) if (m.userData.dropAt && S.simT >= m.userData.dropAt) {
      m.userData.dropAt = 0;
      if (!onJet(m)) continue;
      // (a copy falls; the pod itself stays on its station, hidden and empty, until it's reloaded)
      const d = makePod(); d.userData.tips.forEach(t => { t.visible = false; });
      m.updateMatrixWorld(); m.matrixWorld.decompose(d.position, d.quaternion, d.scale); scene.add(d); m.visible = false;
      podFalling.push({ m: d, v: ac.vel.clone().add(_v.set(0, -3, 0).applyQuaternion(ac.quat)), w: new THREE.Vector3((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 1, (Math.random() - 0.5) * 2.5) });
    }
    dropRacks();
    for (const list of [podFalling, rackFalling]) for (let k = list.length - 1; k >= 0; k--) {
      const f = list[k];
      f.v.y -= G * dt; f.v.multiplyScalar(1 - 0.08 * dt);
      f.m.position.addScaledVector(f.v, dt);
      f.m.rotateX(f.w.x * dt); f.m.rotateY(f.w.y * dt); f.m.rotateZ(f.w.z * dt);
      const gy = terrain.heightAt(f.m.position.x, f.m.position.z);
      if (f.m.position.y < gy + 0.3 || f.m.position.distanceTo(ac.pos) > 9000) {
        if (f.m.position.y < gy + 0.3) { if (terrain.isWater(f.m.position.x, f.m.position.z)) splash(f.m.position, f.v, 0.6); else explode(f.m.position, f.v.clone().multiplyScalar(0.05), 0.25); }
        scene.remove(f.m); list.splice(k, 1);
      }
    }
    bombStep(dt);
    S.rockets = podMeshes.reduce((n, m) => n + m.userData.left, 0);
    if (S.firing && S.sel === 'rocket' && S.allow.gun && !ac.onGround && S.rockets > 0) {   // (no air-to-ground ordnance on the ground)
      S.rocketAcc += dt * (cfg.rocketRate || 10);
      while (S.rocketAcc >= 1 && S.rockets > 0) { S.rocketAcc -= 1; fireRocket(fwd); }
    } else S.rocketAcc = 1;                                          // (the first one goes the moment fire is pressed)
    for (const r of S.rocketsInFlight) {
      r.prev.copy(r.p); r.t += dt;
      if (r.t < ROCKET.burn) r.v.addScaledVector(r.dir, ROCKET.accel * dt);
      r.v.y -= G * dt; r.v.multiplyScalar(1 - ROCKET.drag * dt);
      r.p.addScaledVector(r.v, dt); if (r.t >= ROCKET.burn || r.v.dot(r.dir) > 0) r.dir.copy(r.v).normalize();   // (carried tail first: its motor along its tube's axis turns it round)
      // thick dark smoke, puffed out along the path while the motor burns (it starts a few metres behind the rocket)
      if (r.t < 0.8) {   // (smoke along the first 0.8 s: the motor burns on a little longer, clean)
        const seg = r.prev.distanceTo(r.p);
        for (r.sd += seg; r.sd >= ROCKET.puffEvery; r.sd -= ROCKET.puffEvery) {
          const k = seg > 0 ? Math.max(0, 1 - r.sd / seg) : 1;
          S.rocketSmoke.push({ p: r.prev.clone().lerp(r.p, k), t: S.simT, seed: Math.random(), s0: 1.0 + Math.random() * 0.4, drift: new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.5, Math.random() - 0.5) });
        }
      }
      let hit = null;
      let hitD = null;
      if (!r.foe) for (const d of drones) if (d.alive && segDist(r.prev, r.p, d.pos) < (d.def.hitRadius || cfg.hitRadius) * 0.8) { hit = closestOnSeg(r.prev, r.p, d.pos); hitD = d; break; }
      const ground = terrain.heightAt(r.p.x, r.p.z);
      if (!hit && r.p.y < ground) hit = r.p.clone().setY(ground);
      // (its reach: it bursts in the air ROCKET.range (4 nm, 7.4 km) from where it left the pod)
      const spent = r.t > ROCKET.life || r.p.distanceToSquared(r.o ||= r.prev.clone()) > ROCKET.range ** 2;
      if (hit || spent) { rocketBurst(hit || r.p, r.v, !hit && spent, hitD, r.foe, r.owner); r.t = 1e9; }
    }
    for (const r of S.rocketsInFlight) if (r.t >= 1e9) scene.remove(r.obj);
    S.rocketSmoke = S.rocketSmoke.filter(q => S.simT - q.t < ROCKET.smokeLife);
    S.podBlasts = S.podBlasts.filter(b => S.simT - b.t < 0.22);
    S.rocketsInFlight = S.rocketsInFlight.filter(r => r.t < 1e9);
    // where they'd land if fired now (for the pipper): the same flight, stepped ahead
    S.rocketFar = false;
    S.rocketPip = smoothPip(S.sel === 'rocket' && S.rockets > 0 ? rocketImpact(fwd) : S.sel === 'bomb' && S.stocks.bomb > 0 && !BT.guided ? bombImpact() : null, dt);

    // reload
    // a station whose wing section broke off is gone (its missile went down with the piece)
    // (a missile in a weapon bay (its station's .bay) shows only while the bay's door is open: jet.bayOpen)
    railMeshes.forEach((m, k) => { S.lost[k] = !onJet(m); m.visible = (S.loaded[k] || S.bayOut === k) && (RAILS[k].bay === undefined || !!jet.bayOpen?.(RAILS[k].bay)); });
    jet.gunFiring = S.firing && S.sel === 'gun' && S.allow.gun;   // (a jet with a gun door opens it: f35.js)
    // reloading: each missile group and the pods, one at a time, cfg.reloadTime each (a station that broke off with its
    // wing section is gone for good); what's reloaded fades in on its station
    {
      const RT = cfg.reloadTime || 5;
      for (const kind of ['ir', 'long', 'heavy', 'agm']) {
        const k = S.loaded.findIndex((l, i) => !l && !S.lost[i] && KIND[i] === kind && i !== S.bayOut);
        if (k < 0) { S.reloadK[kind] = 0; continue; }
        S.reloadK[kind] += dt / (MK(kind)?.reloadTime || RT);   // (long-range missiles take longer)
        if (S.reloadK[kind] >= 1) { S.reloadK[kind] = 0; S.loaded[k] = true; fadeIn(railMeshes[k]); }
      }
      // (air-to-ground weapons come back as a whole load: once that weapon hasn't been used for AG_WAIT s, every empty
      // pod or bomb station fills together over its reload time, the whole load back at once; the pod icons fill in step)
      const AG_WAIT = 2;
      {
        const on = podMeshes.filter(onJet), short = on.some(p => p.userData.left < POD.rockets);
        const last = podMeshes.reduce((t, p) => Math.max(t, p.userData.fired ?? -1e9), -1e9);
        if (!short) S.reloadK.rocket = 0;
        else if (S.simT - last > AG_WAIT && (S.reloadK.rocket += dt * (S.agFast || 1) / (cfg.podReloadTime || RT)) >= 1) {
          S.reloadK.rocket = 0;
          for (const p of on) { const u = p.userData; u.dropAt = 0; while (u.left < POD.rockets) { u.left++; u.tips[POD.rockets - u.left].visible = true; } if (!p.visible) { p.visible = true; fadeIn(p); } }
        }
        const k = S.reloadK.rocket;
        podMeshes.forEach((pod, i) => { const u = pod.userData; S.podFill[i] = onJet(pod) ? (u.left + (POD.rockets - u.left) * k) / POD.rockets : 0; });
      }
      {
        const empty = bombLoaded.some((l, i) => !l && onJet(bombMeshes[i]));
        if (!empty) S.reloadK.bomb = 0;
        else if (S.simT - (S.bombLast ?? -1e9) > AG_WAIT && (S.reloadK.bomb += dt * (S.agFast || 1) / BT.reload) >= 1) {
          S.reloadK.bomb = 0;
          bombLoaded.forEach((l, i) => { if (!l && onJet(bombMeshes[i])) { bombLoaded[i] = true; bombMeshes[i].visible = true; fadeIn(bombMeshes[i]); } });
          for (const r of racks) if (!r.visible && onJet(r)) { r.visible = true; fadeIn(r); }
        }
      }
      for (let i = fades.length - 1; i >= 0; i--) {
        const f = fades[i]; f.t += dt / 0.4;
        const op = Math.min(1, f.t);
        for (const m of f.mats) { m.opacity = op * m.userData.op0; if (f.t >= 1) { m.transparent = m.userData.tr0; } }
        if (f.t >= 1) fades.splice(i, 1);
      }
    }
    S.stock = S.loaded.filter((l, k) => l && !S.lost[k]).length;
    S.stocks.ir = S.loaded.filter((l, k) => l && !S.lost[k] && KIND[k] === 'ir').length;
    S.stocks.long = S.loaded.filter((l, k) => l && !S.lost[k] && KIND[k] === 'long').length;
    S.stocks.heavy = S.loaded.filter((l, k) => l && !S.lost[k] && KIND[k] === 'heavy').length;
    S.stocks.agm = S.loaded.filter((l, k) => l && !S.lost[k] && KIND[k] === 'agm').length;
    S.stocks.bomb = bombLoaded.filter((l, k) => l && onJet(bombMeshes[k])).length;
    // (a bomb in a weapon bay shows only while its door is open)
    bombMeshes.forEach((m, k) => { if (BOMBS[k].bay !== undefined) m.visible = (bombLoaded[k] || S.bombOut === k) && !!jet.bayOpen?.(BOMBS[k].bay); });

    // missiles in flight
    for (const m of S.missiles) {
      if (m.owner === 'enemy') continue;                       // (an enemy's: flown by hostile.js)
      m.t += dt;
      if (m.folds) { unfoldFins(m.obj, THREE.MathUtils.smoothstep(m.t, 0.05, 0.35)); if (m.t > 0.35) m.folds = false; }   // (the heavy missile's folded upper fins swing out once it's off the jet)
      m.prev.copy(m.p);
      const speed = m.v.length();
      if (m.t > (m.ign ?? IGNITE) && m.t < (m.ign ?? IGNITE) + (m.motor ?? cfg.motorTime)) m.v.addScaledVector(m.dir, (m.thrust ?? cfg.missileThrust) * dt);
      if (m.t > (m.ign ?? IGNITE)) { m.v.y -= G * dt * 0.3; m.v.multiplyScalar(1 - (m.drag ?? cfg.missileDrag) * speed * dt); }
      else if (m.ign > IGNITE) m.v.y -= G * dt * 0.6;   // (dropped out of a bay: falling clear before the motor lights)
      // out of energy after burnout: it can't catch anything any more, so it self-destructs
      if (m.t > (m.ign ?? IGNITE) + (m.motor ?? cfg.motorTime) && speed < cfg.missileMinSpeed) m.t = Math.max(m.t, m.life ?? cfg.missileLife);
      if (m.ground && m.target && m.t > (m.ign ?? IGNITE) + 0.18) {
        // (an air-to-ground missile: flies onto its thing on the ground, bursting on it or on the ground near it)
        const want = _w.copy(m.target.pos).sub(m.p); const d = want.length(); want.divideScalar(Math.max(d, 1e-6));
        const maxTurn = (m.maxG ?? 20) * G / Math.max(speed, 1) * dt, ang = Math.acos(THREE.MathUtils.clamp(m.dir.dot(want), -1, 1));
        if (ang > 1e-4) m.dir.lerp(want, Math.min(1, maxTurn / ang)).normalize();
        if (m.t > 0.5 && d < Math.max(m.prox ?? 4, 4)) {
          m.t = 1e9; explode(m.p, new THREE.Vector3(), 2.0);
          agBlast(m);
        }
      } else if (m.target && m.target.alive && m.t > (m.ign ?? IGNITE) + 0.18) {
        const lead = _w.copy(m.target.pos).addScaledVector(m.target.vel, m.p.distanceTo(m.target.pos) / Math.max(speed, 300));
        const want = lead.sub(m.p).normalize();
        const maxTurn = (m.maxG ?? cfg.missileMaxG) * G / Math.max(speed, 1) * dt;
        const ang = Math.acos(THREE.MathUtils.clamp(m.dir.dot(want), -1, 1));
        if (ang > 1e-4) m.dir.lerp(want, Math.min(1, maxTurn / ang)).normalize();
        if (ang > 1.6 && m.t > 1.5) m.missAt ??= m.flown || 0;   // (gone past it: a miss)
        // fuse only arms once well clear of the launching jet; missiles never damage the player
        const armed = m.t > 0.5 && m.p.distanceTo(ac.pos) > 150;
        if (armed && m.p.distanceTo(m.target.pos) < Math.max(m.prox ?? cfg.proximity, (m.target.def.hitRadius || 0) * 0.6)) {   // (a target already going down still gets hit)
          m.t = 1e9; explode(m.p, m.target.vel, 0.8);
          S.fx.push({ pri: 1, kind: 'fire', p: m.p.clone(), v: m.target.vel.clone().multiplyScalar(0.3), t: 0, life: 0.3, s: 12 });   // warhead flash
          // the warhead's blast does the damage (what it kills, it kills by that: no automatic kill); a missile that took an
          // enemy's flare bursts there, its blast hurting only what is near
          if (m.target.flare) { for (const d of drones) if (d.alive && !d.hidden && !d.def.stealth && d.pos.distanceTo(m.p) < (m.blast ?? (cfg.missileBlast || 30)) + (d.def.hitRadius || 7)) warheadBlast(d, m.p, m.warhead ?? (cfg.missileWarhead || 220), m.blast ?? (cfg.missileBlast || 30), 'missile', m.kind === 'heavy'); }
          else warheadBlast(m.target, m.p, m.warhead ?? (cfg.missileWarhead || 220), m.blast ?? (cfg.missileBlast || 30), 'missile', m.kind === 'heavy');
          // (a heavy warhead's blast reaches every other aircraft near: a tight formation loses more than one)
          if (m.blast) for (const d of drones) if (d !== m.target && d.alive && !d.hidden && !(m.target.flare && d.def.stealth) && d.pos.distanceTo(m.p) < m.blast) warheadBlast(d, m.p, m.warhead, m.blast, 'missile', m.kind === 'heavy');
          if (m.blast) explode(m.p, m.target.vel, 2.6);
        }
      } else { if (m.t > 1) m.missAt ??= m.flown || 0; if (m.v.dot(m.dir) > 30) m.dir.lerp(_w.copy(m.v).normalize(), Math.min(1, dt * 2)).normalize(); }   // (unguided: weathercocks into its path, once the air flows from its nose)
      // its path follows where it points by its fins' lift (up to its G), only with the air coming from ahead; carried
      // backwards (launched from a jet sliding tail first), its motor along its body slows that and drives it on the way
      // it points, never turned round to its path
      {
        const along = m.v.dot(m.dir); _mp.copy(m.v).addScaledVector(m.dir, -along);
        const pl = _mp.length();
        if (along > 0 && pl > 1e-6) m.v.addScaledVector(_mp, -Math.min(pl, 1.5 * (m.maxG ?? cfg.missileMaxG) * G * dt * Math.min(1, along / 120)) / pl);
      }
      m.p.addScaledVector(m.v, dt); m.flown = (m.flown || 0) + speed * dt;
      // (a miss bursts in the air once it has flown on 3 km)
      if (m.missAt != null && m.t < 1e9 && !m.ground && m.flown - m.missAt > 3000) { explode(m.p, m.v, 0.6); m.t = 1e9; }
      if (m.p.y < terrain.heightAt(m.p.x, m.p.z)) { if (terrain.isWater(m.p.x, m.p.z)) splash(m.p, m.v, 2.4); else { explode(m.p, new THREE.Vector3(), 0.6); if (m.ground) agBlast(m); else groundBlast(m.p, m.warhead ?? (cfg.missileWarhead || 220), m.blast ?? (cfg.missileBlast || 30), 'foe', 'missile'); } m.t = 1e9; }   // (on water: a white column, no fireball)
      if (m.t > (m.ign ?? IGNITE) && m.t < (m.ign ?? IGNITE) + (m.motor ?? cfg.motorTime)) {                  // a trail point every 6 m of flight
        const last = m.trail.pts[m.trail.pts.length - 1], tp = exhaustOf(m, _mp);
        if (!last || last.p.distanceTo(tp) > 6) trails.add(m.trail, tp, S.simT);
      }
    }
    for (const m of S.missiles) if (m.t >= (m.life ?? cfg.missileLife) || m.t >= 1e9) { if (m.t < 1e9) explode(m.p, m.v, 0.5); m.trail.live = false; scene.remove(m.obj); }
    S.missiles = S.missiles.filter(m => m.t < (m.life ?? cfg.missileLife) && m.t < 1e9);
  }

  // an air-to-ground missile's burst: the things on the ground, and any aircraft standing among them
  function agBlast(m) {
    const D = m.warhead ?? 300, R = m.blast ?? 25;
    groundBlast(m.p, D, R, 'foe', 'missile');
    for (const d of drones) if (d.alive && !d.hidden && d.pos.distanceTo(m.p) < R + (d.def.hitRadius || 7)) warheadBlast(d, m.p, D / 3, R, 'agm');
  }

  // true if nothing of the terrain lies between a and b (sampled every ~60 m, a little margin above the ground)
  function clearLine(a, b) {
    const d = a.distanceTo(b), n = Math.max(2, Math.ceil(d / 60));
    for (let i = 1; i < n; i++) {
      const t = i / n, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t;
      if (y < terrain.landAt(x, z) + 5) return false;
    }
    return true;
  }

  // what the air-to-ground weapons can lock: the enemy's things on the ground, and their aircraft standing or rolling on it
  // (parked on an airfield, or on the take-off run: the ones with a ground target's box)
  const onGround = (d) => d.alive && !d.falling && !d.hidden && !d.noLock && (d.parked || d.fs?.mode === 'roll');
  // Swapping targets: the cursor held on another enemy for a moment (HOLD_T) makes it the target, for the gun and every
  // weapon that locks, whatever the usual rules prefer (S.pointed, for as long as the cursor stays on it). A sweep past
  // doesn't, nor a drift between two side by side: it must be clearly the one meant, well nearer the cursor than the
  // target now. One whose box isn't drawn (it lies under another's: main.js, it.under) can't be picked.
  const HOLD_T = 0.3, _pt = new THREE.Vector3();
  let holdOn = null, holdT = 0;
  function pointing(dt) {
    S.pointed = null; const P = S.point; if (!P) return;
    const ground = isAg(S.sel) || (S.sel === 'bomb' && BT.guided), cur = S.sel === 'gun' ? S.target : ground || isMsl(S.sel) ? S.seeker : S.target;
    const off = (o) => { _pt.subVectors(o.pos, P.o); const l = _pt.length(); return l < 1 ? 180 : Math.acos(THREE.MathUtils.clamp(_pt.dot(P.d) / l, -1, 1)) * 57.2958; };
    let best = null, ba = Infinity;
    for (const o of ground ? groundMarks() : drones) {
      if (!o.alive || (ground ? o.under && o !== cur : o.falling || o.hidden || o.noLock || o.faint)) continue;
      const a = off(o) * (o === holdOn ? 0.8 : 1);
      if (a < ba) { ba = a; best = o; }
    }
    // (on it: within r degrees, or its own size when it's near)
    if (best) { const near = Math.atan2((best.def?.hitRadius ?? best.r ?? 8) * 0.8, best.pos.distanceTo(P.o)) * 57.2958; if (ba > Math.max(P.r, near)) best = null; }
    if (best && cur && cur !== best && cur.alive && ba > 0.55 * off(cur) - 0.15) best = null;
    if (best !== holdOn) { holdOn = best; holdT = 0; }
    if (!best) return;
    holdT += dt;
    if (best === cur || (holdT >= HOLD_T && (ground ? groundClear(ac.pos, best.pos) : clearLine(ac.pos, best.pos)))) S.pointed = best;
  }
  function groundMarks() {
    const L = S.ground.filter(g => g.alive && g.side === 'foe' && !g.hard);
    for (const d of drones) if (onGround(d)) L.push(d);
    return L;
  }

  // the same for a thing on the ground: finer (every ~20 m) and tighter (2 m over the ground), the last 40 m before
  // it left out (the ground it stands on), so a ridge or a valley wall between always hides it
  function groundClear(a, b) {
    const d = a.distanceTo(b), n = Math.max(2, Math.ceil(d / 20)), end = Math.max(0, 1 - 40 / Math.max(d, 1));
    for (let i = 1; i < n; i++) {
      const t = i / n; if (t > end) break;
      const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t;
      if (y < terrain.landAt(x, z) + 2) return false;
    }
    return true;
  }

  // the live drone closest to the nose direction, skipping 'skip' (so repeated presses cycle through them)
  function nearestToNose(fwd, skip) {
    let best = null, bestA = 1e9;
    for (const d of drones) {
      if (!d.alive || d.falling || d.hidden || d === skip) continue;
      const to = _v.subVectors(d.pos, ac.pos), dist = to.length();
      const a = Math.acos(THREE.MathUtils.clamp(to.dot(fwd) / dist, -1, 1)) + dist / 40000;
      if (a < bestA) { bestA = a; best = d; }
    }
    return best;
  }

  const ROCKET = { launch: 30, accel: 520, burn: 1.0, drag: 0.03, life: 30, range: 7400, assistR: 40, assistMax: 1, perTarget: 2, blast: 45, warhead: 220, puffEvery: 4, smokeLife: 15, foeK: 0.35 };   // (foeK: an enemy rocket's warhead against our things, a share of ours)
  const _rq = new THREE.Quaternion();
  // ---------------- bombs: unguided, gravity and a little drag, the nose turned into the flight path; they go off on
  // the ground (or the water) with a big blast: everything of the enemy's within BT.blast takes damage falling off
  // with distance (and any aircraft caught low near it)
  const bombFall = (v, dt) => { v.y -= G * dt; v.multiplyScalar(1 - BT.drag * v.length() * dt); };
  function bombStep(dt) {
    if (BOMBS.length) {
      if (S.firing && S.sel === 'bomb' && S.allow.gun && !ac.onGround && S.stocks.bomb > 0 && !S.bayHold && (!BT.guided || (S.locked && S.seeker?.alive))) {   // (a guided bomb: only onto a lock)
        if ((S.bombAcc -= dt) <= 0) { S.bombAcc = BT.interval; dropBomb(); }
      } else S.bombAcc = 0;                                            // (the first one goes the moment fire is pressed)
    }
    for (let k = bombsFalling.length - 1; k >= 0; k--) {
      const b = bombsFalling[k];
      b.t += dt; bombFall(b.v, dt);
      // (a guided bomb with a lock: its fins fly it straight at the thing, at most cfg.gbomb.steer m/s² across its path,
      // gliding (gravity held off) at no less than 140 m/s, so it gets there unless something else is in the way)
      if (b.tgt && b.t > 0.4) {
        const to = _bbd.subVectors(b.tgt.pos, b.obj.position), sp = Math.max(b.v.length(), 140);
        b.v.y += G * dt;
        const want = to.normalize().multiplyScalar(sp).sub(b.v), a = want.length(), amax = cfg.gbomb?.steer ?? 60;
        if (a > 1e-6) b.v.addScaledVector(want, Math.min(1, amax * dt / a));
      }
      b.obj.position.addScaledVector(b.v, dt);
      // (nose into the flight path, once clear of the jet: the fins swing it round)
      if (b.t > 0.25) b.obj.quaternion.slerp(_bbq.setFromUnitVectors(_bbz.set(0, 0, 1), _bbd.copy(b.v).normalize()), Math.min(1, dt * 2.5));
      const P = b.obj.position, gy = terrain.heightAt(P.x, P.z);
      if (P.y <= gy + 0.3 || b.t > 90) { if (b.t <= 90) { P.y = Math.max(P.y, gy); bombBurst(P.clone(), b.v); } scene.remove(b.obj); bombsFalling.splice(k, 1); }
    }
  }
  const _bbq = new THREE.Quaternion(), _bbz = new THREE.Vector3(), _bbd = new THREE.Vector3();
  // (a weapon in a bay whose doors are still shut: the doors start open and the launch waits for them, BAY_DELAY s)
  const BAY_DELAY = 0.45;
  function bayWait(st, k, go) {
    if (st.bay === undefined || !jet.bayReady || jet.bayReady(st.bay)) return false;
    jet.onLaunch?.(st, k);
    if (!S.bayHold) S.bayHold = { at: S.simT + BAY_DELAY, go };
    return true;
  }
  let bombNext = 0;
  function dropBomb() {
    for (let n = 0; n < bombMeshes.length; n++) {
      const k = (bombNext + n) % bombMeshes.length, m = bombMeshes[k];
      if (!bombLoaded[k] || !onJet(m)) continue;
      bombNext = (k + 1) % bombMeshes.length;
      // (out of a weapon bay whose doors are shut: it counts as dropped now (gone from the stock, its target taken), the
      // doors open and it falls BAY_DELAY s later: the wait is only the doors' animation)
      const tgt = BT.guided && S.locked && S.seeker?.alive ? S.seeker : null;
      bombLoaded[k] = false; S.bombLast = S.simT; S.shots++;
      if (BT.guided) S.lock = 0;
      const go = () => {
        m.visible = false;
        jet.onLaunch?.(BOMBS[k], k);   // (one out of a weapon bay: its door snaps open)
        // (a copy falls from where it hung, pushed off down and away from the jet)
        const o = makeBomb(jet.bombType); m.updateMatrixWorld(); m.matrixWorld.decompose(o.position, o.quaternion, o.scale); scene.add(o);
        bombsFalling.push({ obj: o, v: ac.vel.clone().add(_v.set(0, -2.5, 0).applyQuaternion(ac.quat)), t: 0, tgt: tgt?.alive ? tgt : null });
      };
      if (BOMBS[k].bay !== undefined && jet.bayReady && !jet.bayReady(BOMBS[k].bay)) { S.bombOut = k; jet.onLaunch?.(BOMBS[k], k); S.bayHold = { at: S.simT + BAY_DELAY, go: () => { S.bombOut = -1; go(); } }; return; }
      go();
      return;
    }
  }
  // where the next bomb would land if let go now (the pipper): the same fall, stepped ahead
  function bombImpact() {
    const p = _bbp.copy(ac.pos).add(_v.set(0, -1.2, 0).applyQuaternion(ac.quat)), v = _bbv.copy(ac.vel).add(_v.set(0, -2.5, 0).applyQuaternion(ac.quat));
    const dt = 0.05;
    let dy0 = p.y - terrain.heightAt(p.x, p.z);
    for (let t = 0; t < 60; t += dt) {
      _ip0.copy(p); bombFall(v, dt); p.addScaledVector(v, dt);
      const dy = p.y - terrain.heightAt(p.x, p.z);
      if (dy <= 0) { p.lerpVectors(_ip0, p, dy0 / Math.max(1e-6, dy0 - dy)); p.y = terrain.heightAt(p.x, p.z); S.bombFallT = t; return p; }   // (the crossing between the two steps)
      dy0 = dy;
    }
    return null;
  }
  const _bbp = new THREE.Vector3(), _bbv = new THREE.Vector3();
  function bombBurst(p, vel) {
    if (terrain.isWater(p.x, p.z)) { splash(p, vel, 4.5); splash(p.clone().add(_v.set(6, 0, -4)), vel, 3); }
    else {
      const K = BT === BOMB ? 1 : 0.8;    // (a smaller bomb, a smaller blast to look at)
      explode(p.clone().add(_v.set(0, 3, 0)), _v.set(0, 0, 0), 4.2 * K, true);
      explode(p.clone().add(_v.set((Math.random() - 0.5) * 16 * K, 6 * K, (Math.random() - 0.5) * 16 * K)), new THREE.Vector3(), 2.2 * K, true);
      // a tall dark cloud where it went off, lingering
      for (let n = 0; n < Math.round(14 * K); n++) S.rocketSmoke.push({ p: p.clone().add(_w.set(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).multiplyScalar(18)), t: S.simT + n * 0.05, seed: Math.random(), s0: 5 + Math.random() * 4, burst: 1, drift: new THREE.Vector3(Math.random() - 0.5, 1.2 + Math.random() * 1.5, Math.random() - 0.5) });
    }
    for (const d of drones) if (d.alive && d.pos.distanceTo(p) < BT.blast + (d.def.hitRadius || 7)) warheadBlast(d, p, BT.warhead / 4, BT.blast, 'bomb');
    groundBlast(p, BT.warhead, BT.blast, 'foe', 'bomb');
  }
  // a rocket's light aim assist: the enemy thing on the ground nearest the impact point, within ~40 m of it, has the
  // rocket bent a little toward it (at most ~1 deg, less the further off it is); a thing that has had ROCKET.perTarget
  // assisted rockets in the last 3 s is passed over for the next nearest, so a salvo spreads over a group instead of
  // all going onto one, and with nothing left to take it the rocket flies where it was aimed (an area weapon)
  const rocketHelped = new Map();
  function rocketAssist(fwd) {
    if (!S.rocketPip || S.rocketFar) return fwd;
    const pip = S.rocketPip, dist = pip.distanceTo(ac.pos); if (dist < 50) return fwd;
    let best = null, bd = ROCKET.assistR;
    for (const g of S.ground) {
      if (!g.alive || g.side !== 'foe' || g.hard) continue;
      const h = rocketHelped.get(g); if (h && h.filter(t => S.simT - t < 3).length >= ROCKET.perTarget) continue;
      const d = Math.hypot(g.pos.x - pip.x, g.pos.z - pip.z); if (d < bd) { bd = d; best = g; }
    }
    if (!best) return fwd;
    const list = (rocketHelped.get(best) || []).filter(t => S.simT - t < 3); list.push(S.simT); rocketHelped.set(best, list);
    const k = 0.75 * (1 - THREE.MathUtils.smoothstep(bd, ROCKET.assistR * 0.35, ROCKET.assistR));
    const shift = _q2.set(best.pos.x - pip.x, best.pos.y - pip.y, best.pos.z - pip.z).multiplyScalar(k / dist);
    const ang = Math.min(shift.length(), ROCKET.assistMax * Math.PI / 180); if (shift.lengthSq() > 1e-12) shift.setLength(ang);
    return fwd.clone().add(shift).normalize();
  }
  function fireRocket(fwd) {
    fwd = rocketAssist(fwd);
    for (let n = 0; n < podMeshes.length; n++) {
      const k = (S.podNext + n) % podMeshes.length, pod = podMeshes[k];
      if (pod.userData.left <= 0 || !onJet(pod)) continue;
      S.podNext = (k + 1) % podMeshes.length;
      const i = POD.rockets - pod.userData.left; pod.userData.left--;
      pod.userData.fired = S.simT;   // (its reload waits a moment after its last shot)
      if (!pod.userData.left) pod.userData.dropAt = S.simT + 0.35;   // (empty: let go once its last rocket has cleared)
      pod.userData.tips[i].visible = false;
      const p = pod.localToWorld(pod.userData.mouths[i].clone());
      const obj = makeRocket(); scene.add(obj);
      S.rocketsInFlight.push({ obj, p, prev: p.clone(), o: p.clone(), v: ac.vel.clone().addScaledVector(fwd, ROCKET.launch), dir: fwd.clone(), t: 0, sd: -3 });
      // the motor lights in the tube: flame out of the back of the pod and a puff of smoke there, a flash at the front
      S.podBlasts.push({ pod, i, t: S.simT });
      const rear = pod.localToWorld(pod.userData.rears[i].clone()), back = _w.set(0, 0, -1).transformDirection(pod.matrixWorld);
      for (let n = 0; n < 3; n++) S.rocketSmoke.push({ p: rear.clone().addScaledVector(back, 0.6 + n * 1.1), t: S.simT - n * 0.03, seed: Math.random(), s0: 0.45 + n * 0.15, drift: new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.5, Math.random() - 0.5).addScaledVector(back, 2) });
      S.shots++;
      return;
    }
  }
  // a warhead going off by an aircraft: damage to each part and to the airframe by how near the blast was (to that
  // part's middle; for the airframe, to whatever of it was nearest), falling off to nothing at radius R. A warhead
  // that bursts close kills by the damage it does; one further off may only tear something away.
  const _wb = new THREE.Box3(), _wc = new THREE.Vector3();
  function warheadBlast(d, p, D, R, by, sure = false) {   // (sure: no survival chance: the heavy missile's)
    if (d.dmg?.immune) return;
    if (!d.alive) return;
    // (a tough type may come through a missile's burst: with chance def.missileSave, the damage that would bring it
    // down isn't done (no fatal part torn off; those parts and the airframe left with a quarter of their strength), everything else is: the attackers)
    // (only a whole airframe can be lucky: nothing lost yet and never spared before; a second missile, or one into an
    // airframe already missing a piece, does all it would)
    const P = d.dmg.parts, model = d.dmg.model;
    // (a type that takes several missiles (def.missileHits: the radar plane): every missile short of that many is spared, whatever it has lost)
    const many = by === 'missile' && (!sure || d.def.stealth) && d.def.missileHits > 1 && (d.mHits = (d.mHits || 0) + (sure ? 2 : 1)) < d.def.missileHits;   // (a stealth fighter: a heavy missile counts as two, and one that took its flare not at all)
    const save = many || (by === 'missile' && !sure && !d.spared && !Object.values(P).some(q => q.broken) && Math.random() < (d.def.missileSave || 0));
    let spared = false;
    const T1 = model.userData.toughness || 1, body0 = d.dmg.bodyHp / (BODY_HP * T1), was = {}; for (const n in P) was[n] = P[n].hp;   // (never left with more than it had)
    const floor = many ? Math.max(0.25, 0.9 * (1 - d.mHits / d.def.missileHits)) : 0.25;   // (what it's left with at least: for one that takes several, less with each)
    const fatal = save ? new Set([...FATAL, 'wingOuterL', 'wingOuterR', ...(model.userData.regions?.fatal || [])]) : null;   // (an enemy goes down on losing any wing section: flyDrone)
    // (a part it can't fly without: a fatal one, any wing section, the second stabiliser)
    const essential = (n) => fatal.has(n) || ((n === 'stabL' || n === 'stabR') && P[n === 'stabL' ? 'stabR' : 'stabL']?.broken) || ((n === 'finL' || n === 'finR') && P[n === 'finL' ? 'finR' : 'finL']?.broken);
    model.updateMatrixWorld(true);
    let nearest = Math.max(0, d.pos.distanceTo(p) - 0.6 * (d.def.hitRadius || cfg.hitRadius));   // (from the airframe, not its middle: a big bomber is mostly wing)
    const hits = [];
    for (const [n, part] of Object.entries(P)) {
      if (part.broken) continue;
      if (!part.ctr) { _wb.setFromObject(part.obj); part.ctr = model.worldToLocal(_wb.getCenter(new THREE.Vector3())); }   // (its middle, kept in model space)
      const dist = model.localToWorld(_wc.copy(part.ctr)).distanceTo(p);
      nearest = Math.min(nearest, dist);
      hits.push([n, dist]);
    }
    const fall = (x) => Math.max(0, 1 - x / R);
    hits.sort((a, b) => a[1] - b[1]);
    for (const [n, dist] of hits) { const part = P[n]; if (part.broken) continue; part.hp -= D * fall(dist);
      if (part.hp > 0) continue;
      if (save && essential(n)) { part.hp = Math.min(floor * (PART_HP[n] || 5) * T1, Math.max(was[n], 0.25 * (PART_HP[n] || 5) * T1)); spared = true; continue; }
      d.dmg.breakPart(n, d.vel, 6); }
    d.dmg.bodyHp -= D * fall(nearest);
    if (save && d.dmg.bodyHp < Math.min(floor, Math.max(body0, 0.25)) * BODY_HP * T1) { d.dmg.bodyHp = Math.min(floor, Math.max(body0, 0.25)) * BODY_HP * T1; spared = true; }   // (a quarter left: it takes another missile, or a burst of the gun, to finish it)
    // spared: it still loses something it can fly without (the nearest such piece to the burst, if the blast took
    // none): smoke and a ragged airframe, and it may yet go down later from what's left; never spared again
    if (spared) {
      d.spared = true;
      if (!many && !hits.some(([n]) => P[n].broken)) { const h = hits.find(([n]) => !P[n].broken && !essential(n)); if (h) d.dmg.breakPart(h[0], d.vel, 4); }
    }
    d.lastHit = by; S.hits++;
    if (d.dmg.dead) killDrone(d); else S.onHit?.(d);
  }
  function rocketBurst(p, vel, air, target = null, foe = false, owner = null) {
    const wet = !air && terrain.isWater(p.x, p.z);
    if (wet) splash(p, vel, 2.4);                                  // on water: a white column of spray, no fireball or soot
    else explode(p, vel.clone().multiplyScalar(air ? 0.3 : 0.05), air ? 1.7 : 2.4, !air);   // (half way between what it was (1.1 / 1.5) and the 250 kg class bomb's)
    // a thick dark cloud where it went off, lingering
    if (!wet) for (let n = 0; n < (air ? 5 : 9); n++) S.rocketSmoke.push({ p: p.clone().add(_w.set(Math.random() - 0.5, Math.random() * 0.6, Math.random() - 0.5).multiplyScalar(9)), t: S.simT + n * 0.04, seed: Math.random(), s0: 3.4 + Math.random() * 2, burst: 1, drift: new THREE.Vector3(Math.random() - 0.5, 0.6 + Math.random() * 0.8, Math.random() - 0.5) });
    // its warhead: the same kind of blast as a missile's (a hit kills by the damage it does), on anything near
    // (an enemy's rocket (foe): only our side's things on the ground)
    if (!foe) for (const d of drones) if (d.alive && (d === target || d.pos.distanceTo(p) < ROCKET.blast + (d.def.hitRadius || 7))) warheadBlast(d, p, ROCKET.warhead, ROCKET.blast, 'rocket');
    groundBlast(p, ROCKET.warhead * (foe ? ROCKET.foeK : 1), ROCKET.blast, foe ? 'friend' : 'foe', 'rocket', owner);
  }
  // a blast near the ground: everything of that side within reach of it takes damage falling off with distance from
  // its outline (the base's buildings and vehicles: their hit points are in the same units as a round's damage, so a
  // warhead's 220 at the burst is worth ~1/8 of that here)
  // (owner: an enemy aircraft whose bombs or rockets these are: what it can do to our base in all is capped by its
  // own budget (owner.budget, in shares of the base's strength); once spent its weapons still go off, harmlessly)
  // STRIKE: a hit on a base of ours takes this share of its strength, by what hit it (a bomb, a rocket, a shell)
  const STRIKE = { bomb: 0.03, rocket: 0.012, shell: 0.0019, tank: 0.0014, other: 0.01 };
  function groundBlast(p, D, R, side, by, owner = null) {
    if (owner && owner.budget != null && owner.budget <= 0) return;
    // our side's bases (base.js, side 'friend') take a set bit of their strength for every enemy hit on them
    // (STRIKE by weapon), whatever it happens to break; owner.budget is in those shares
    if (side === 'friend') for (const B of S.friendBases || []) if (B.near(p)) {
      let a = STRIKE[by] ?? STRIKE.other;
      if (owner && owner.budget != null) { a = Math.min(a, owner.budget); owner.budget -= a; }
      if (a > 0) B.strike(a, p);
    }
    for (const g of S.ground) {
      if (!g.alive || g.side !== side) continue;
      const d = Math.max(0, g.pos.distanceTo(p) - g.r);
      if (d < R) g.hit(D * (1 - d / R) / 8, p, by);
    }
  }
  const _ip = new THREE.Vector3(), _iv = new THREE.Vector3(), _id = new THREE.Vector3();
  // where a rocket fired now meets the ground: the same flight stepped ahead, the crossing found between the last two
  // steps (not the first step below ground: that made it jump about by a step's length, ~30 m, every frame), and on
  // past its reach (ROCKET.range, where it bursts in the air) out to PIP_FAR: S.rocketFar says it's out there (the
  // pipper shown dim). Then eased a little on screen (S.rocketPip), so the jet's own small wobbles don't shake it
  const PIP_FAR = 12000, _ip0 = new THREE.Vector3(), _pipRaw = new THREE.Vector3();
  function rocketImpact(fwd) {
    _ip.copy(ac.pos).addScaledVector(fwd, 4); _iv.copy(ac.vel).addScaledVector(fwd, ROCKET.launch); _id.copy(fwd);
    const h = 0.05;
    let dy0 = _ip.y - terrain.heightAt(_ip.x, _ip.z);
    for (let t = 0; t < 30; t += h) {
      _ip0.copy(_ip);
      if (t < ROCKET.burn) _iv.addScaledVector(_id, ROCKET.accel * h);
      _iv.y -= G * h; _iv.multiplyScalar(1 - ROCKET.drag * h); _ip.addScaledVector(_iv, h); if (t >= ROCKET.burn || _iv.dot(_id) > 0) _id.copy(_iv).normalize();
      const dy = _ip.y - terrain.heightAt(_ip.x, _ip.z);
      if (dy < 0) {
        // (between the two steps: where its height over the ground passes zero, refined twice on the ground under it)
        let k = dy0 / Math.max(1e-6, dy0 - dy);
        for (let n = 0; n < 2; n++) {
          _pipRaw.lerpVectors(_ip0, _ip, k);
          const e = _pipRaw.y - terrain.heightAt(_pipRaw.x, _pipRaw.z), vy = (_ip.y - _ip0.y) - (terrain.heightAt(_ip.x, _ip.z) - terrain.heightAt(_ip0.x, _ip0.z));
          if (Math.abs(vy) > 1e-6) k = THREE.MathUtils.clamp(k - e / vy, 0, 1);
        }
        _pipRaw.lerpVectors(_ip0, _ip, k); _pipRaw.y = terrain.heightAt(_pipRaw.x, _pipRaw.z);
        S.rocketFar = _pipRaw.distanceToSquared(ac.pos) > ROCKET.range ** 2 || t > ROCKET.life;
        return _pipRaw;
      }
      dy0 = dy;
      if (_ip.distanceToSquared(ac.pos) > PIP_FAR ** 2) return null;   // (well beyond its reach: no pipper)
    }
    return null;
  }
  // (eased as an offset from the jet, so it never trails behind the jet's own travel; a big jump is taken at once)
  const _pipS = new THREE.Vector3(), _pipO = new THREE.Vector3(), _pipN = new THREE.Vector3(); let pipOn = false;
  function smoothPip(p, dt) {
    if (!p) { pipOn = false; return null; }
    _pipN.subVectors(p, ac.pos);
    if (!pipOn || _pipO.distanceToSquared(_pipN) > 250 * 250) _pipO.copy(_pipN); else _pipO.lerp(_pipN, 1 - Math.exp(-dt * 18));
    pipOn = true; return _pipS.addVectors(ac.pos, _pipO);
  }

  const _mp = new THREE.Vector3(), _mp2 = new THREE.Vector3(), _sd = new THREE.Vector3();
  function fireMissile(now) {
    if (!S.locked || !S.seeker || S.seeker.falling || S.bayHold) return;   // no lock, no launch (and never at a wreck; one bay launch at a time)
    let k = -1;
    for (let i = RAILS.length - 1; i >= 0; i--) if (S.loaded[i] && !S.lost[i] && KIND[i] === S.sel) { k = i; break; }
    if (k < 0) return;
    // (out of a weapon bay whose doors are shut: it counts as fired now (gone from the stock), the doors open and it is
    // pushed out downward BAY_DELAY s later, falling clear of the jet before its motor lights)
    const bay = RAILS[k].bay !== undefined && jet.bayReady && !jet.bayReady(RAILS[k].bay);
    S.loaded[k] = false;
    if (bay) { const tgt = S.seeker; S.bayOut = k; jet.onLaunch?.(RAILS[k], k); S.bayHold = { at: S.simT + BAY_DELAY, go: () => { S.bayOut = -1; launchMissile(k, tgt, true); } }; S.lock = 0; return; }
    launchMissile(k, S.seeker, RAILS[k].bay !== undefined);
  }
  function launchMissile(k, tgt, fromBay) {
    jet.onLaunch?.(RAILS[k], k);   // (a missile out of a weapon bay: its door snaps open)
    const p = RAILS[k].clone().applyQuaternion(ac.quat).add(ac.pos);
    const obj = protoAt(k).clone(true); scene.add(obj);
    const dir = new THREE.Vector3(0, 0, 1).applyQuaternion(ac.quat);
    S.missiles.push({ obj, p, prev: p.clone(), o: p.clone(), v: ac.vel.clone().add(_v.set(0, fromBay ? -9 : -4, 0).applyQuaternion(ac.quat)), dir, t: 0, ign: fromBay ? 0.4 : IGNITE, target: tgt && tgt.alive !== false ? tgt : null, trail: trails.start(), owner: 'player',
      // (a long-range missile: its own motor (harder: it turns wider at the same G), drag and flight time, for its reach)
      kind: KIND[k], ...(MK(KIND[k]) ? { motor: MK(KIND[k]).motorTime, thrust: MK(KIND[k]).thrust, drag: MK(KIND[k]).drag, life: MK(KIND[k]).life, maxG: MK(KIND[k]).maxG, warhead: MK(KIND[k]).warhead, blast: MK(KIND[k]).blast, prox: MK(KIND[k]).proximity } : {}),
      folds: KIND[k] === 'heavy', ground: KIND[k] === 'agm' });
    S.lock = 0;
  }

  // ---------------- condensation: wing vapour under G, a vapour collar around the fuselage near Mach 1
  // Soft short-lived puffs in the missile-cloud colour that ride along with the jet and peel off as they fade.
  // Body frame relative to the CG: +x left wing, +y up, +z nose (the model is offset by its CG, 0 1.9 -0.6).
  const _vp = new THREE.Vector3(), _vv = new THREE.Vector3();
  // the vapour cone as one smooth surface: an open cone around the fuselage, opening backward from just ahead of the
  // canopy. Seen through, it is nearly clear; toward its silhouette (grazing view) it thickens, like a thin sheet of
  // mist. Soft noise keeps it from looking like solid geometry; both rims fade out.
  const machShell = new THREE.Mesh(
    new THREE.CylinderGeometry(0.95, 4.5, 6.0, 64, 8, true).rotateX(Math.PI / 2).translate(0, 0, -3),   // (narrow end forward, at the origin)
    new THREE.ShaderMaterial({
      uniforms: { uK: { value: 0 }, uTime: { value: 0 } },
      vertexShader: `varying vec3 vN; varying vec3 vV; varying vec2 vUv;
        void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform float uK; uniform float uTime; varying vec3 vN; varying vec3 vV; varying vec2 vUv; ${ENCODE_GLSL}
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
        void main(){
          float graze = 1.0 - abs(dot(normalize(vN), normalize(vV)));
          float sheet = pow(graze, 2.2);
          float along = vUv.y;                                    // 1 at the front rim, 0 at the back
          float rims = smoothstep(1.0, 0.8, along) * smoothstep(0.0, 0.45, along);
          float n = n2(vec2(vUv.x * 18.0, vUv.y * 6.0 - uTime * 3.0)) * 0.6 + n2(vec2(vUv.x * 41.0, vUv.y * 13.0 + uTime * 5.0)) * 0.4;
          float a = uK * rims * (0.62 + 0.75 * sheet) * (0.75 + 0.4 * n);   // visible from any side (face-on through it too), thicker toward its silhouette
          a = min(0.95, a + 0.35 * a * a);                         // the thick parts come out nearly solid
          if (a < 0.003) discard;
          gl_FragColor = vec4(vec3(0.9, 0.92, 0.95) * a, a);
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }));
  machShell.visible = false; machShell.renderOrder = 2;
  jet.model.add(machShell);
  // sized by the jet: drawn for the F-5 (15.3 m long), scaled by length (the Su-30 ~1.45x), its narrow end just ahead of
  // the jet's collar point (jet.fx.collar); the puffs scale the same way
  const COLLAR = jet.fx?.collar || { y: 1.75, z0: 1.4 };
  let machK = 0;
  const machSize = () => {
    const L = jet.length || 15.3;   // (main.js: the airframe's length)
    machK = THREE.MathUtils.clamp(L / 15.3, 0.9, 1.6);
    machShell.scale.setScalar(machK); machShell.position.set(0, COLLAR.y - 0.03, COLLAR.z0 + 0.1 * machK);
  };
  // (spawned once per rendered frame at the drawn jet; the render step then moves every puff on by v*dt, so each is
  // placed that much back to land exactly on the airframe)
  // the F-5's vapour (jets with their own give jet.fx): a little less over the wing, thinning out toward the tips, and a
  // dense clinging stream off each LERX (its outer edge, front to back)
  const F5_FX = {
    wing: { x0: 1.3, x1: 3.9, y: 1.6, le: (x) => -0.22 - 0.46 * (x - 1.6), chord: 1.1, outerX: 2.45, amount: 0.9, span: 0.7, peel: 0.14 },
    lerx: { pts: [[0.92, 1.62, 2.3], [1.03, 1.52, 1.8], [1.17, 1.47, 1.4], [1.34, 1.47, 1.0], [1.36, 1.5, 0.4]], rate: 120, len: 2.4, peel: 0.05 },
  };
  let _bp = ac.pos, _bq = ac.quat, _bdt = 0;
  const toWorld = (x, y, z) => _vp.set(x, y, z).sub(jet.cg || CG).applyQuaternion(_bq).add(_bp);   // (model space -> world, about the jet's CG)
  const sm = (a, b, x) => THREE.MathUtils.smoothstep(x, a, b);
  function vapour(dt, pos, quat) {
    _bp = pos; _bq = quat; _bdt = dt;
    if (!jet.damage || jet.damage.burning || dt <= 0) { machShell.visible = false; return; }
    if (!machK) machSize();
    // riding puffs: kept at a spot on the airframe (body frame), drifting slowly aft, so they never lag or smear
    const ride = (x, y, z, o) => S.fx.push({ kind: 'vapor', ride: 1, lx: x, ly: y, lz: z, p: toWorld(x, y, z).clone(), v: new THREE.Vector3(), t: 0, ...o });
    const back = (e) => { e.p.addScaledVector(e.v, -dt); S.fx.push(e); };
    const alt = ac.pos.y, humid = 1 - 0.6 * sm(3000, 9000, alt);            // more moisture low down
    const fast = sm(90, 150, ac.t.ias || 0);
    const P = jet.damage.parts, gone = (n) => !!P[n]?.broken;
    // wing vapour: from ~5 G, thick by 8 G. Per jet (jet.fx.wing): amount (overall), span (how fast it thins out
    // toward the tip: the weight falls as (1 - t)^span from the root, so most of it is on the inner wing), peel (the share
    // that comes off behind the wing; the rest clings to it, sliding aft at drift m/s), lead (how close to the leading
    // edge it keeps: the chordwise spread is random^lead)
    const FX = jet.fx?.wing || F5_FX.wing;
    const amt = FX.amount ?? 1, span = FX.span ?? 0, peel = FX.peel ?? 0.18, drift = FX.drift ?? 2.5, lead = FX.lead ?? 1.6;
    const kw = Math.pow(sm(3.2, 8, ac.t.g || 0), 1.4) * fast * humid;   // creeps in from ~3.5 G, thick by 8 G
    if (kw > 0.02) {
      const rate = (90 + 80 * kw) * kw * amt * dt, n = Math.floor(rate) + (Math.random() < rate % 1 ? 1 : 0);
      for (let i = 0; i < n; i++) {
        const sx = Math.random() < 0.5 ? 1 : -1, side = sx > 0 ? 'L' : 'R';
        const t = Math.random(), x = FX.x0 + t * (FX.x1 - FX.x0);
        if (span && Math.random() > Math.pow(1 - t, span)) continue;     // (thinning out toward the tip)
        if (gone('wingInner' + side) || (x > FX.outerX && gone('wingOuter' + side))) continue;
        const le = FX.le(x), z = le - Math.pow(Math.random(), lead) * FX.chord;   // most of it near the leading edge (more so with a bigger lead)
        if (Math.random() < peel) {                                     // some of it peels off behind the wing
          toWorld(sx * x, FX.y + Math.random() * 0.16, le - FX.chord * 0.9 - Math.random() * 0.3);
          back({ kind: 'vapor', p: _vp.clone(), v: ac.vel.clone().multiplyScalar(0.93), t: 0, life: 0.3 + Math.random() * 0.25,
            s: 0.5 + Math.random() * 0.35, seed: Math.random(), op: 0.3 * kw, grow: 1.6 });
          continue;
        }
        ride(sx * x, FX.y + Math.random() * 0.16, z, { life: 0.28 + Math.random() * 0.14, drift,     // just over the skin: it wraps the wing
          s: 0.42 + Math.random() * 0.2, seed: Math.random(), op: Math.min(0.42, 0.36 * kw + 0.06), grow: 1.1 });
      }
    }
    // the LERX / strake vortices (jet.fx.lerx: its outer edge, front to back): a dense stream along each edge that
    // starts at lower G than the wing's, clings (riding the airframe, sliding aft over the wing root) into a long
    // segment, and only a little of it comes away at its end
    const LX = jet.fx ? jet.fx.lerx : F5_FX.lerx;
    const kl = LX ? Math.max(Math.pow(sm(2.6, 7.5, ac.t.g || 0), 1.2) * fast, sm(14, 26, Math.abs(ac.t.aoa || 0)) * sm(45, 100, ac.t.ias || 0) * 0.8) * humid : 0;   // (or at a high angle of attack)
    if (kl > 0.02 && !gone('nose')) {
      const pts = LX.pts, segs = LX.segs ||= pts.slice(1).map((q, i) => Math.hypot(q[0] - pts[i][0], q[1] - pts[i][1], q[2] - pts[i][2]));
      const total = LX.total ||= segs.reduce((a, b) => a + b, 0);
      const rate = (LX.rate ?? 110) * kl * dt, n = Math.floor(rate) + (Math.random() < rate % 1 ? 1 : 0);
      for (let i = 0; i < n; i++) {
        const sx = Math.random() < 0.5 ? 1 : -1;
        if (gone('wingInner' + (sx > 0 ? 'L' : 'R'))) continue;
        let u = Math.pow(Math.random(), 0.8) * total, k = 0;                 // (a little more toward the back, where it's grown)
        while (k < segs.length - 1 && u > segs[k]) u -= segs[k++];
        const a = pts[k], b = pts[k + 1], f = Math.min(1, u / segs[k]);
        const x = a[0] + (b[0] - a[0]) * f, y = a[1] + (b[1] - a[1]) * f + 0.03 + Math.random() * 0.1, z = a[2] + (b[2] - a[2]) * f;
        if (Math.random() < (LX.peel ?? 0.05)) {
          const e = pts[pts.length - 1]; toWorld(sx * e[0], e[1] + 0.1 + Math.random() * 0.15, e[2] - (LX.len ?? 2.5) - Math.random() * 0.4);
          back({ kind: 'vapor', p: _vp.clone(), v: ac.vel.clone().multiplyScalar(0.95), t: 0, life: 0.3 + Math.random() * 0.2,
            s: 0.45 + Math.random() * 0.3, seed: Math.random(), op: 0.3 * kl, grow: 1.5 });
          continue;
        }
        ride(sx * x, y, z, { life: 0.4 + Math.random() * 0.3, drift: (LX.len ?? 2.5) / 0.6,
          s: 0.34 + Math.random() * 0.18, seed: Math.random(), op: Math.min(0.5, 0.42 * kl + 0.08), grow: 1.25 });
      }
    }
    // wingtip vortices: thin ribbons from each intact wingtip at high G, or at a high angle of attack whatever the G (slow,
    // hard pulls, post-stall stunts; a little airflow is enough) (none from a tip that has broken off)
    const aoaV = sm(11, 22, Math.abs(ac.t.aoa || 0)) * sm(45, 100, ac.t.ias || 0);
    const kv = S.tips ?? Math.max(sm(5.5, 8.5, ac.t.g || 0) * fast, aoaV) * humid;   // (S.tips: how strong they are whatever we do: the scene editor)
    [1, -1].forEach((sx, l) => {
      if (kv < 0.05 || gone('wingOuter' + (sx > 0 ? 'L' : 'R'))) { vortices.cut(l); return; }
      const tp = jet.fx?.tips?.[l] || [sx * 4.15, 1.3, -1.75];
      toWorld(tp[0], tp[1], tp[2]);
      vortices.add(l, _vp, S.simT || 0, 0.5 * kv);
    });
    // vapour collar ("Mach cone"): transonic, strongest just under Mach 1. A few faint flickering puffs as it starts,
    // then a smooth translucent shell (machShell) that takes over as it builds
    // builds from M 0.9 as flickering puffs, peaks from M 0.99 to 1.01 as a smooth shell, gone soon after
    const M = ac.t.mach || 0, km = sm(0.95, 0.985, M) * (1 - sm(1.012, 1.025, M)) * (0.4 + 0.6 * humid);
    const peak = sm(0.982, 0.989, M) * (1 - sm(1.011, 1.018, M));   // snaps in and out
    machShell.material.uniforms.uK.value = km * peak;
    machShell.material.uniforms.uTime.value = S.simT || 0;
    machShell.visible = machShell.material.uniforms.uK.value > 0.01;
    if (km > 0.02) {
      // weak: a jittery scatter around the fuselage; at the peak the puffs settle onto a cone shell that opens
      // backward from just ahead of the canopy, bigger and denser
      const shell = peak;                                    // (the puffs give way to the shell at the peak)
      const rate = 160 * km * (1 - shell) * dt, n = Math.floor(rate) + (Math.random() < rate % 1 ? 1 : 0);
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2, aft = Math.sqrt(Math.random());
        const coneR = machK * (0.7 + aft * (1.4 + 2.6 * shell)), r = coneR * (1 + (Math.random() - 0.5) * (0.9 - 0.82 * shell));
        const CL = COLLAR;
        ride(Math.cos(a) * r, CL.y + Math.sin(a) * r * 0.95, CL.z0 - machK * aft * (2.4 + 2.2 * shell), { life: 0.3 + Math.random() * 0.2, drift: 1.2 * machK,
          s: machK * (0.5 + Math.random() * 0.3), seed: Math.random(), op: 0.22 * km * (1 - shell), grow: 1.1 });
      }
    }
  }

  // ---------------- contrails: between ~25,000 and ~42,000 ft every engine leaves a white trail (twin engines close together, like
  // the F-5's, make one; set apart, like the Su-25's and Su-30's, one each): puffs of cloud laid in the air every few metres, each invisible at first and fading in a moment
  // later (so the trail forms well behind the flame and the heat haze, not on the nozzle), swelling; the older part, and
  // all of it far off, is a soft ribbon that hangs in the air for over two minutes, slowly thinning (contrails.js). Lines: 0 = us, then each enemy's engines (only to space the puffs).
  const CONTRAIL_ALT = 7620, CONTRAIL_FULL = 8300, CONTRAIL_TOP = 12200, CONTRAIL_OFF = 13400;   // (a band: ~25,000-40,000 ft, gone by ~44,000 ft: the air up there is too dry)
  // (ours: every engine its own trail (jet.nozzles, at the depth jet.fx.contrail gives, else just behind each nozzle)
  // unless they're packed tightly together (jet.fx.packed, or nozzles under 1 m apart: the F-5's), which make one, from
  // jet.fx.contrail; a jet may also list its points itself, like the Su-30's)
  const CTS = (() => {
    const c = jet.fx?.contrail;
    if (c && Array.isArray(c[0])) return c;
    const nz = (jet.nozzles || []).filter(n => n?.isVector3), xs = nz.map(n => n.x);
    const packed = jet.fx?.packed ?? (nz.length < 2 || Math.max(...xs) - Math.min(...xs) < 1);
    if (!packed) return nz.map(n => [n.x, n.y, c ? c[2] : n.z - 0.3]);
    return [c || [0, 1.628, -6.9]];
  })();
  const trailOwners = [{ key: 'player', n: CTS.length }];
  for (const d of flying) {
    const eng = d.props.filter(p => p.userData.prop === 1);          // one disc per engine (front of each pair)
    trailOwners.push({ key: d, n: eng.length || 1, eng });
  }
  const lineOf = new Map(); let nLines = 0;
  for (const o of trailOwners) { lineOf.set(o.key, nLines); nLines += o.n; }
  const _ct = new THREE.Vector3(), _cf = new THREE.Vector3();
  const ribbons = createContrails(scene, smoke.mesh.material.uniforms.tNoise.value, ENCODE_GLSL);
  let cN = 0;   // (every other puff goes early, once they've swollen into one another)
  const lastC = [], cfx = [];   // (cfx: the contrail puffs, kept apart from S.fx so they don't count as busy smoke)
  function contrailPoint(l, p, k, gap = 6) {   // (gap: metres between puffs)
    ribbons.lay(l, p, k);
    const last = lastC[l];
    if (k <= 0.01) { lastC[l] = null; return; }
    if (last && last.distanceToSquared(p) < gap * gap) return;
    // (the puffs between this one and the last, so a fast jet's trail stays unbroken)
    const n = last && last.distanceToSquared(p) < 120 * 120 ? Math.min(8, Math.floor(last.distanceTo(p) / gap)) : 1;
    for (let i = 1; i <= n; i++) {
      const q = last && n > 1 ? last.clone().lerp(p, i / n) : p.clone();
      cfx.push({ kind: 'contrail', p: q, v: new THREE.Vector3((Math.random() - 0.5) * 0.4, 0.15, (Math.random() - 0.5) * 0.4), t: -(n - i) * 0.004,
        life: PUFF_LIFE, odd: (cN++ & 1), s: 2.4 + Math.random() * 0.8, seed: Math.random(), op: 0.55 * k });
    }
    lastC[l] = p.clone();
  }
  // a jet that comes into the mission already flying (d.prefill: seconds of flight behind it) gets the trail it would
  // have laid on its way there, straight back along its path, each puff as old as it would be by now
  function backfill(l, p, d, k) {
    const sp = d.vel.length(); if (sp < 1) return;
    _cf.copy(d.vel).multiplyScalar(-1 / sp); ribbons.behind(l, p, _cf, sp, d.prefill * 4, k);   // (far off it's all ribbon: a long one)
    for (let j = 1; ; j++) {
      const age = j * 8 / sp; if (age > d.prefill) break;
      const life = PUFF_LIFE; if (age >= life) break;
      const v = new THREE.Vector3((Math.random() - 0.5) * 0.4, 0.15, (Math.random() - 0.5) * 0.4);
      cfx.push({ kind: 'contrail', p: p.clone().addScaledVector(_cf, j * 8).addScaledVector(v, age), v, t: age, life, odd: j & 1, s: 2.4 + Math.random() * 0.8, seed: Math.random(), op: 0.55 * k });
    }
    lastC[l] = p.clone();
  }
  function contrailsStep(pos, quat, playerAlive, force = null) {   // (force: how strong ours is whatever the height: the scene editor)
    const sm2 = (y) => THREE.MathUtils.smoothstep(y, CONTRAIL_ALT, CONTRAIL_FULL) * (1 - THREE.MathUtils.smoothstep(y, CONTRAIL_TOP, CONTRAIL_OFF));
    // ours: from between the two nozzles, or one from each
    const CGc = jet.cg || CG;
    CTS.forEach((CT, i) => { _ct.set(CT[0], CT[1], CT[2]).sub(CGc).applyQuaternion(quat).add(pos); contrailPoint(i, _ct, playerAlive ? force ?? sm2(pos.y) : 0, S.trailGap); });
    for (const d of flying) {
      const l0 = lineOf.get(d), owner = trailOwners.find(o => o.key === d);
      const k = d.alive && !d.falling ? sm2(d.pos.y) : 0;
      if (d.prefill > 0 && !d.hidden && k > 0.01) d.obj.updateMatrixWorld(true);
      const lay = d.prefill > 0 && !d.hidden && k > 0.01 ? (l, p) => backfill(l, p, d, k) : (l, p) => contrailPoint(l, p, k, owner.eng.length > 2 ? 8 : 6);
      if (owner.eng.length) owner.eng.forEach((e, i) => { e.getWorldPosition(_ct); _cf.set(0, 0, -1).applyQuaternion(d.obj.quaternion); _ct.addScaledVector(_cf, 6); lay(l0 + i, _ct); });
      else { _cf.set(0, 0, -1).applyQuaternion(d.obj.quaternion); _ct.copy(d.pos).addScaledVector(_cf, 5); lay(l0, _ct); }
      if (!d.hidden) d.prefill = 0;
    }
  }

  // ---------------- per frame: draw effects
  const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3();
  function render(camera, dt, now, alpha, drawPos, drawQuat, renderer) {
    glow.begin(); smoke.begin();
    vortices.update(S.simT || 0, camera.position);
    // propellers (contra-rotating, 4 blades): each rendered frame they step a fixed share of the gap between blades,
    // 1/8: small enough that the eye sees continuous motion (bigger steps read as stutter or a backwards crawl).
    // Going down, the engines wind down and they turn slower.
    if (dt > 0) for (const d of flying) if (d.spinners.length && d.obj.visible && !d.falling) for (const p of d.spinners) p.rotateY(p.userData.spinY * dt);
    if (dt > 0) for (const d of flying) if (d.props.length && d.obj.visible) for (const p of d.props) if (!p.userData.still) p.rotateX(p.userData.prop * (Math.PI / 2) * (d.falling ? 0.05 : 0.125));   // (about the pivot's own axis: it carries a turn from being re-parented)
    const cam = camera.position;
    // tracers
    tracers.begin(renderer);
    const px = renderer.getPixelRatio();
    for (const r of S.rounds) {
      if (r.dark) continue;
      const head = tmpA.copy(r.prev).lerp(r.p, alpha);
      const back = Math.min(cfg.tracerLength, head.distanceTo(r.start));
      const tail = tmpB.copy(r.v).normalize().multiplyScalar(-back).add(head);
      const dist = head.distanceTo(cam);
      const fade = r.t > cfg.roundLife - 0.4 ? (cfg.roundLife - r.t) / 0.4 : 1;
      const tw = r.w || cfg.tracerWidthPx;   // (a round's own size: a gun pod's smaller calibre)
      const width = THREE.MathUtils.clamp(tw * 120 / Math.max(dist, 1), cfg.tracerMinPx, tw) * px;
      tracers.push(head, tail, fade * (0.45 + 0.55 / (1 + dist / 900)), width);
    }
    tracers.end();
    // muzzle flashes at the gun ports
    for (let k = 0; k < 2; k++) if (S.flash[k] > 0) {
      // small and quick: a short forward spit of flame and a little glow at the port, flickering shot to shot
      if (Math.random() < 0.25) continue;
      const m = tmpA.copy(MUZZLES[k]).add(_v.set(0, 0, 0.12)).applyQuaternion(drawQuat).add(drawPos);
      const f = tmpB.copy(m).addScaledVector(_v.set(0, 0, 1).applyQuaternion(drawQuat), 0.45 + Math.random() * 0.35);
      glow.push(f, m, 1.0, 0.72, 0.38, 1.0, 0.07 + Math.random() * 0.04);
      glow.push(m, null, 1.0, 0.7, 0.4, 0.7, 0.2 + Math.random() * 0.1, Math.random());
    }
    for (const gp of gunPodMeshes) if (gp.flash > 0 && Math.random() >= 0.25 && onJet(gp.m)) {
      const m = tmpA.copy(gp.muzzles[gp.flashAt]).add(_v.set(0, 0, 0.1)).applyQuaternion(drawQuat).add(drawPos);
      const f = tmpB.copy(m).addScaledVector(_v.set(0, 0, 1).applyQuaternion(drawQuat), 0.5 + Math.random() * 0.4);
      glow.push(f, m, 1.0, 0.72, 0.38, 1.0, 0.08 + Math.random() * 0.04);
      glow.push(m, null, 1.0, 0.7, 0.4, 0.7, 0.22 + Math.random() * 0.1, Math.random());
    }
    // rockets: body along its path, a short bright motor while burning
    for (const r of S.rocketsInFlight) {
      r.obj.position.copy(r.prev).lerp(r.p, alpha);
      r.obj.quaternion.copy(_rq.setFromUnitVectors(_v.set(0, 0, 1), r.dir));
      {
        // a pure white core in a big, rich yellow glow, and a very short hot streak behind it: all the way to impact
        // (a little smaller once the motor has burnt out)
        const k = r.t < ROCKET.burn ? 1 : 0.7;
        const tailP = tmpA.copy(r.dir).multiplyScalar(-0.9).add(r.obj.position), end = tmpB.copy(r.dir).multiplyScalar((-3.2 - Math.random() * 1.2) * k).add(r.obj.position);
        glow.push(tailP, end, 1.0, 0.8, 0.4, 1.2 * k, 0.32 * k);
        glow.push(tailP, null, 1.0, 0.62, 0.14, 0.75 * k, (2.8 + Math.random() * 0.6) * k, Math.random());
        glow.push(tailP, null, 1.0, 0.82, 0.35, 0.8 * k, (1.3 + Math.random() * 0.2) * k, Math.random());
        glow.push(tailP, null, 1.0, 1.0, 0.96, 1.5, (0.5 + Math.random() * 0.1) * k, Math.random());
      }
    }
    // the pods' backblast as each motor lights: a flame out of its tube's back end, a flash at the front
    for (const b of S.podBlasts) {
      const k = (S.simT - b.t) / 0.22, f = 1 - k;
      if (!onJet(b.pod)) continue;
      const rear = b.pod.localToWorld(tmpA.copy(b.pod.userData.rears[b.i])), back = _w.set(0, 0, -1).transformDirection(b.pod.matrixWorld);
      glow.push(rear, tmpB.copy(rear).addScaledVector(back, 0.8 + 2.2 * f * (0.8 + Math.random() * 0.4)), 1.0, 0.78, 0.38, 1.3 * f, 0.2 + 0.2 * f);
      glow.push(rear, null, 1.0, 0.7, 0.28, 0.9 * f, 0.7 + 0.6 * f, Math.random());
      if (k < 0.4) glow.push(b.pod.localToWorld(tmpB.copy(b.pod.userData.mouths[b.i])), null, 1.0, 0.9, 0.6, 1.2 * (1 - k / 0.4), 0.7, Math.random());
    }
    // rocket smoke: dark, thick puffs that come in almost at once, swell and drift, lightening a little as they spread
    {
      const now = S.simT || 0;
      for (const q of S.rocketSmoke) {
        const age = now - q.t; if (age < 0) continue;
        const at = tmpA.copy(q.p).addScaledVector(trails.wind, age * 0.7).addScaledVector(q.drift, Math.min(age, 3));
        at.y += age * 0.35;
        const op = THREE.MathUtils.smoothstep(age, 0, 0.05) * Math.pow(Math.max(0, 1 - age / ROCKET.smokeLife), 1.6) * 0.9;
        const size = q.s0 + (q.burst ? 9 : 4.6) * (1 - Math.exp(-age / (q.burst ? 2 : 1.3))) + age * (q.burst ? 0.6 : 0.4);
        const tone = 0.15 + 0.2 * THREE.MathUtils.smoothstep(age, 0.6, 6) + q.seed * 0.05;
        smoke.push(at, null, tone * 0.98, tone, tone * 1.02, op, size, q.seed);
      }
    }
    // missiles: body follows its path, motor flame while burning
    for (const m of S.missiles) {
      m.obj.position.copy(m.prev).lerp(m.p, alpha);
      m.obj.quaternion.setFromUnitVectors(_v.set(0, 0, 1), m.dir);
      if (m.t > IGNITE && m.t < IGNITE + (m.motor ?? cfg.motorTime)) {
        const tl = tailOf(m), tailP = tmpA.copy(m.dir).multiplyScalar(-tl).add(m.obj.position);
        const end = tmpB.copy(m.dir).multiplyScalar(-tl - 2.5 - Math.random() * 1.5).add(m.obj.position);
        glow.push(tailP, end, 1.0, 0.6, 0.28, 1.3, 0.28);
        glow.push(tailP, null, 1.0, 0.62, 0.3, 0.9, 0.6 + Math.random() * 0.3, Math.random());
      }
    }
    // ground fires: flames licking up and a smoke column drifting downwind
    for (const f of fires) {
      f.t += dt;
      const k = f.t / f.life, big = f.big ? 1 : 0.55, power = Math.min(1, (1 - k) * 2.5);
      if ((f.tF -= dt) <= 0) {
        f.tF = 0.07 / big;
        const off = new THREE.Vector3((Math.random() - 0.5) * 8 * big, 0, (Math.random() - 0.5) * 8 * big);
        S.fx.push({ pri: 1, kind: 'ball', burn: 1, p: f.p.clone().add(off), v: new THREE.Vector3(1.5 + Math.random(), 6 + Math.random() * 6, 1), t: 0, life: 1.4 + Math.random() * 0.9, s: (2.6 + Math.random() * 2.8) * big * (0.4 + 0.6 * power), seed: Math.random() });
      }
      if ((f.tS -= dt) <= 0) {
        f.tS = 0.4 / big;
        S.fx.push({ pri: 1, kind: 'smoke', p: f.p.clone().add(new THREE.Vector3(0, 10 * big, 0)), v: new THREE.Vector3(3 + Math.random() * 2, 7 + Math.random() * 4, 1.5 + Math.random()), t: 0, life: 9 + Math.random() * 4, s: (3.5 + Math.random() * 2.5) * big, seed: Math.random(), dark: 1, rise: 1 });
      }
    }
    for (let i = fires.length - 1; i >= 0; i--) if (fires[i].t > fires[i].life) fires.splice(i, 1);

    // explosions, smoke, fire
    for (const e of S.fx) {
      e.t += dt; if (e.t < 0 || e.t >= e.life) continue;   // (a puff past its life would fade to NaN and flash white)
      e.p.addScaledVector(e.v, dt); e.v.multiplyScalar(1 - dt * (e.kind === 'ball' ? (e.burn ? 1.4 : 2.2) : e.kind === 'vapor' ? 0.6 : 0.8));
      const k = e.t / e.life;
      if (e.kind === 'ball') {
        e.v.y += dt * 9 * k;                                   // hot gas rises as it slows
        const c = e.soot ? SOOT : fireRamp(e.burn ? 0.1 + k * 0.9 : k);
        const alpha = k < 0.6 ? 0.95 : 0.95 * (1 - (k - 0.6) / 0.4);
        smoke.push(e.p, null, c[0], c[1], c[2], alpha * Math.min(1, e.t * 20), e.s * (e.bloom ? 0.8 + 3.5 * k : 0.55 + 1.3 * Math.sqrt(k)), e.seed, e.pri || 0);
      } else if (e.kind === 'fire') {
        glow.push(e.p, null, 1.0, 0.75, 0.45, 3.5 * (1 - k), e.s * (0.6 + k * 0.6), 0.3, 1);
      } else if (e.kind === 'smoke') {
        if (e.rise) e.v.y += dt * 0.6;
        if (e.spray) e.v.y -= G * dt * (e.col ? 0.55 : 0.8);    // spray falls back (the column hangs a little longer)
        const g = e.wet ? 0.8 + 0.08 * e.seed : e.spray || e.mist ? 0.88 + 0.08 * e.seed : e.tan ? 0.5 + 0.08 * e.seed : e.dust ? 0.56 + 0.08 * e.seed : e.hit ? 0.36 + 0.08 * e.seed : e.dark ? 0.055 + 0.06 * e.seed : 0.74 + 0.1 * e.seed;     // dark sooty grey, with some near-black
        const grow = e.spread ? 0.8 + 7 * (1 - Math.exp(-e.t * 0.9)) : 0.6 + k * 1.9;   // trail puffs swell quickly so they merge
        smoke.push(e.p, null, g * (e.tan ? 1.1 : 0.97), g, g * (e.tan ? 0.84 : 1.04), 0.7 * (e.fade || 1) * Math.min(1, e.t * (e.pop ? 14 : 3)) * Math.pow(1 - k, 1.4), e.s * grow * (e.scale || 1), e.seed, e.pri || 0);
      } else if (e.kind === 'vapor') {                        // condensation: fades in and out fast, swells a little
        if (e.ride) e.p.copy(toWorld(e.lx, e.ly, e.lz - e.drift * e.t));
        const g = 0.76 + 0.1 * e.seed;
        const env = e.soft ? Math.sin(Math.PI * Math.min(k * 1.2, 1)) : THREE.MathUtils.smoothstep(k, 0, 0.35) * (1 - THREE.MathUtils.smoothstep(k, 0.5, 1));   // fade in, hold, fade out (no popping)
        smoke.push(e.p, null, g * 0.97, g, g * 1.04, e.op * env, e.s * (1 + (e.grow - 1) * k), e.seed);
      } else if (e.kind === 'flame') {
        glow.push(e.p, null, 1.0, 0.3 + 0.25 * (1 - k), 0.03, 0.75 * (1 - k), e.s * (0.8 + k * 0.8), Math.random());
      } else if (e.kind === 'ember') {
        e.v.y -= G * dt;
        const tail = tmpB.copy(e.v).multiplyScalar(-0.06).add(e.p);
        glow.push(e.p, tail, 1.0, 0.45 + 0.3 * (1 - k), 0.08, 2.2 * (1 - k * 0.7), e.s * 0.6);
        emit('smoke', e.p, e.v, e);
      } else if (e.kind === 'chip') {                       // a bit of skin: small dark fleck tumbling away under gravity
        e.v.y -= G * dt;
        const cg = e.light ? 0.85 : 0.16;                    // (light: paint flakes)
        smoke.push(e.p, null, cg, cg, cg * 1.02, 0.95 * (1 - k * k), e.s, e.seed);
      } else if (e.kind === 'flare') {                      // a decoy flare burning (magnesium): a tiny white-hot core smeared along its fall,
        // a pale yellow-white halo that sputters, a faint orange fringe breathing slower, all flickering out of step
        e.ph = (e.ph ?? Math.random() * 9) + dt;
        const op = e.op ?? 1, f = 0.75 + 0.5 * Math.random(), slow = 0.8 + 0.2 * Math.sin(e.ph * 7.3) + 0.12 * Math.sin(e.ph * 17.9);
        const tail = e.v.lengthSq() > 1 ? tmpB.copy(e.v).multiplyScalar(-0.045).add(e.p) : null;
        // (seen from further off it grows, so a flare reads as a bright point at a few km, not a speck)
        const far = 1 + Math.min(e.p.distanceTo(cam) / 600, 8);
        glow.push(e.p, tail, 1.0, 1.0, 0.97, 3.6 * f * op, e.s * 0.3 * far, Math.random(), 1);
        glow.push(e.p, null, 1.0, 0.93, 0.72, 1.8 * f * op, e.s * (0.8 + 0.3 * Math.random()) * far, Math.random(), 1);
        glow.push(e.p, null, 1.0, 0.6, 0.28, 0.6 * slow * op, e.s * 2.0 * slow * far, Math.random(), 1);
      } else if (e.kind === 'sparkle') {                    // a short spark streak
        const tail = tmpB.copy(e.v).multiplyScalar(-0.03).add(e.p);
        glow.push(e.p, tail, 1.0, 0.7, 0.35, 0.9 * (1 - k), e.s);
      } else glow.push(e.p, null, 1.0, 0.85, 0.55, 3.0 * (1 - k), e.s, 0.5);
    }
    S.starN = sweep(S.fx);
    // contrails: cloud that forms a moment after it's laid (well behind the flame and the haze), swells, and hands over to
    // the ribbon (contrails.js) as it ages or far off
    ribbons.step(dt); ribbons.flush();
    const tw = fogUniforms.uTwilight.value;   // (a low sun's light on them)
    for (const e of cfx) {
      e.t += dt; if (e.t < 0 || e.t >= e.life) continue;
      e.p.addScaledVector(e.v, dt);
      const share = puffShare(e.t, e.p.distanceTo(cam)) * (e.odd ? 1 - THREE.MathUtils.smoothstep(e.t, 2, 4) : 1); if (share < 0.01) continue;
      const g = 0.9 + 0.06 * e.seed, env = THREE.MathUtils.smoothstep(e.t, 0.1, 0.45) * share;
      smoke.push(e.p, null, g * (0.98 + 0.05 * tw), g * (1 - 0.05 * tw), g * (1.02 - 0.1 * tw), e.op * env, e.s * (1 + 1.6 * (1 - Math.exp(-e.t * 1.5)) + 4 * (1 - Math.exp(-e.t * 0.12))), e.seed);   // (swells quickly at first, then slowly spreads)
    }
    sweep(cfx);
    const simNow = S.simT || 0;
    trails.update(simNow, cam);
    // the old end of each missile trail turns into billowing cloud: lumpy, self-shaded puffs along the path
    for (const t of trails.list) {
      let lastD = -1e9;
      for (let k = 0; k < t.pts.length; k++) {
        const p = t.pts[k], age = simNow - p.t;
        if (age < 0.25 || p.d - lastD < 4) continue;
        lastD = p.d;
        // each puff sits a little off the line (seeded by its place along the trail), rises slowly and swells
        const h1 = Math.sin(p.d * 12.9898 + t.seed) * 43758.5453, r1 = h1 - Math.floor(h1);
        const h2 = Math.sin(p.d * 78.233 + t.seed * 3) * 12543.212, r2 = h2 - Math.floor(h2);
        const spread = Math.min(1, (age - 0.25) / 3) * 4;
        const at = trails.pointAt(t, k, simNow, tmpA);
        at.x += (r1 - 0.5) * spread; at.z += (r2 - 0.5) * spread; at.y += (r1 * r2 - 0.25) * spread + age * 0.6;
        const grow = 2.2 + 11 * (1 - Math.exp(-(age - 0.25) / 2.6)) * (0.75 + 0.5 * r2);   // ~4 m across, billowing to ~25 m
        const op = THREE.MathUtils.smoothstep(age, 0.25, 0.7) * Math.pow(Math.max(0, 1 - age / 10), 1.1) * 0.8;
        const tone = 0.72 + 0.12 * r1;                                    // off-white, a little greyer than a cloud
        smoke.push(at, null, tone * 0.97, tone, tone * 1.04, op, grow, (r1 + r2) % 1);
      }
    }
    glow.end(); smoke.end(cam);
  }

  // a missile's nozzle: how far back of its origin its tail is (from its own model, once), and the point its smoke
  // is laid from: there, a step further back than it travels in a frame (the drawn missile lags its simulated point
  // by up to a step), so the trail starts at the exhaust, never on the body or ahead of the nose
  function tailOf(m) {
    if (m.tail == null) {
      let t = 0.5; m.obj.updateMatrixWorld(true);
      m.obj.traverse(o => { const g = o.geometry; if (!g) return; if (!g.boundingBox) g.computeBoundingBox(); const B = g.boundingBox;
        for (let k = 0; k < 8; k++) { _mp2.set(k & 1 ? B.max.x : B.min.x, k & 2 ? B.max.y : B.min.y, k & 4 ? B.max.z : B.min.z).applyMatrix4(o.matrixWorld);
          t = Math.max(t, -_mp2.sub(m.obj.position).dot(m.dir)); } });
      m.tail = Math.min(t, 4);
    }
    return m.tail;
  }
  function exhaustOf(m, out) { return out.copy(m.p).addScaledVector(m.dir, -(tailOf(m) + 0.3)).addScaledVector(m.v, -1 / 60); }
  S.exhaustOf = exhaustOf;   // (the enemy's missiles too: hostile.js)

  // what's left of the special's stores on the jet, as shares of its full load's weight and drag (loadout.js armedCfg):
  // missiles and bombs gone once fired or dropped (bomb racks staying: a quarter of the drag), rocket pods emptying
  // (half their weight is rockets, their drag stays), gun pods always on
  const SPEC_MSL = KIND.map((t, k) => t !== 'ir' ? k : -1).filter(k => k >= 0), _left = { m: 1, d: 1 };
  function storesLeft() {
    let f = 1, d = null;
    if (SPEC_MSL.length) f = SPEC_MSL.filter(k => S.loaded[k] && !S.lost[k]).length / SPEC_MSL.length;
    else if (BOMBS.length) { f = (S.stocks.bomb || 0) / BOMBS.length; d = 0.25 + 0.75 * f; }
    else if (podMeshes.length) { const full = podMeshes.length * POD.rockets; f = 0.5 + 0.5 * (S.rockets ?? full) / full; d = 1; }
    _left.m = f; _left.d = d ?? f; return _left;
  }

  return {
    S, drones, friends, warheadBlast, storesLeft, bombsFalling,
    // (dev: the enemies run ahead of us, ENEMIES x5) one more step of the enemy aircraft alone: their clock (tracks,
    // turns, breaks) and their flight, nothing of ours
    // an enemy's rocket (an attacker's pods): from p along dir, carried by its velocity; it bursts on the ground and
    // hurts only our side's things there
    enemyRocket(p, vel, dir, owner = null) {
      const obj = makeRocket(); scene.add(obj);
      S.rocketsInFlight.push({ obj, p: p.clone(), prev: p.clone(), v: vel.clone().addScaledVector(dir, ROCKET.launch), dir: dir.clone(), t: 0, sd: -3, foe: true, owner });
    },
    // a round of our side's (the friendly anti-aircraft guns) hitting an enemy aircraft
    hitDrone(d, at, dmg) {
      if (!d.alive) return;
      hitFx(at, d.vel); d.dmg.hit(at, d.vel, dmg); d.lastHit = 'aa';
      if (d.dmg.dead) killDrone(d); else S.onHit?.(d);
    },
    // one of our bombers hit (dmg in its own strength, d.hp: mission/escort.js): it smokes as it weakens, loses a stabiliser
    // when badly hurt, and goes down once there's nothing left
    hurtFriend(d, at, dmg) {
      if (!d.alive || d.falling) return;
      hitFx(at, d.vel); d.hp = (d.hp ?? 100) - dmg; d.hitT = S.simT || 0;
      if (d.hp < 45 && !d.dmg.parts.stabL?.broken && !d.dmg.parts.stabR?.broken) d.dmg.breakPart(Math.random() < 0.5 ? 'stabL' : 'stabR', d.vel, 5);
      if (d.hp <= 0) { d.lastHit = 'foe'; d.dmg.breakPart(Math.random() < 0.5 ? 'wingOuterL' : 'wingOuterR', d.vel, 8); killDrone(d); }
    },
    foeStep(dt) { S.simT = (S.simT || 0) + dt; for (const d of flying) flyDrone(d, dt); },
    setFiring(on, now) {
      if (on && !S.firing && (isMsl(S.sel) || S.sel === 'agm') && S.allow.missile) fireMissile(now);
      S.firing = on;
    },
    rocketRange: ROCKET.range,   // (the tutorial's Get closer: the rockets' real reach)
    select(k) { S.selected = k; S.sel = SLOTS[k - 1] || null; S.lock = 0; },
    breakOff, toLoop,
    clearLine: (a, b) => clearLine(a, b),
    revive(d) { d.gone = false; placeDrone(d); d.wait = d.hidden = d.noLock = false; d.obj.visible = true; },   // (one that went down, whole again: a ship's next one)
    down(d) { d.parked = false; d.lastHit ||= 'player'; killDrone(d); },   // (brought down with what it stood on)
    placeDrones() { flying.forEach((d, k) => placeDrone(d, k)); },
    // a kill that doesn't count (the tutorial: rammed as the player died): off the tally, whole again and back on its way
    unkill(d) { const i = S.kills.findIndex(k => k.d === d); if (i >= 0) S.kills.splice(i, 1); placeDrone(d); },   // around wherever the player is now (or on their tracks)
    resetStats() { S.kills.length = 0; S.shots = 0; S.hits = 0; },
    rocketBurst: (p, v, air = false) => rocketBurst(p, v, air),   // (dev: test a rocket burst)
    rearm() {
      S.loaded.fill(true); S.firing = false; S.bayHold = null; S.bayOut = -1; S.bombOut = -1; podFalling.forEach(f => scene.remove(f.m)); podFalling.length = 0;
      S.reloadK.ir = S.reloadK.long = S.reloadK.rocket = S.reloadK.bomb = 0;
      bombLoaded.fill(true); bombMeshes.forEach(m => { m.visible = true; }); bombsFalling.forEach(b => scene.remove(b.obj)); bombsFalling.length = 0;
      racks.forEach(r => { r.visible = true; }); rackFalling.forEach(f => scene.remove(f.m)); rackFalling.length = 0;
      for (const f of fades) for (const m of f.mats) { m.opacity = m.userData.op0; m.transparent = m.userData.tr0; }
      fades.length = 0;
      podMeshes.forEach(m => {
        m.userData.left = POD.rockets; m.userData.dropAt = 0; m.userData.k = 0; m.userData.fired = -1e9; m.userData.tips.forEach(t => { t.visible = true; });
        const H = podHome.get(m); if (m.parent !== H.parent) { H.parent.add(m); m.position.copy(H.pos); m.quaternion.copy(H.quat); }
        m.visible = true;
      });
    },
    // a fresh start (a restart, a replay): nothing left of the last run's explosions, smoke, fires, trails or anything
    // still in the air
    clearFx() { ribbons.clear(); cfx.length = 0; lastC.length = 0;
      S.fx.length = 0; fires.length = 0;
      for (const m of S.missiles) { m.trail.live = false; scene.remove(m.obj); } S.missiles = [];
      for (const r of S.rocketsInFlight) scene.remove(r.obj); S.rocketsInFlight = []; S.rocketSmoke = []; S.podBlasts = [];
      for (const b of S.foeBombs || []) if (b.obj) scene.remove(b.obj); if (S.foeBombs) S.foeBombs.length = 0;
      trails.list = trails.list.filter(t => t.live); for (const t of trails.list) { t.pts.length = 0; t.dist = 0; } S.rounds.length = 0;   // (the trails still being laid start afresh)
    },
    explode, hitFx, killDrone, groundBlast, emit,   // (used by the dev tests, the bases and hostile.js)
    vapour, contrailsStep,
    step, render,
    missileProto: mproto,
    trails, smoke, cfg,   // (dev tests)
    // the player's jet hit the ground: blast and a fire where it hit (the airframe itself is simulated by main.js)
    crash(p, v, water = false, ditched = false) {
      if (water) {   // a crash into the water: a big splash and a second one where it skips on (no fire); settling after a ditching: a small one
        if (ditched) { splash(p, v, 0.8); return; }
        splash(p, v, 2.6);
        splash(new THREE.Vector3().copy(p).addScaledVector(new THREE.Vector3(v.x, 0, v.z), 0.3), v, 1.9);
        return;
      }
      explode(p, v, 2.0);
      emit('groundfire', new THREE.Vector3(p.x, terrain.heightAt(p.x, p.z), p.z), new THREE.Vector3(1, 0, 0));
    },
    splash, spray, wash, dust,
    // a burning wreck moving along: smoke and flame laid down by distance like any other burning thing
    burn(p, v, key) { emit('smoke', p, v, key); emit('flame', p, v, key.flameKey || (key.flameKey = { scale: key.scale })); },
    cycleTarget() {
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(ac.quat);
      S.target = nearestToNose(fwd, S.target) || S.target;
    },
  };
}

function segDist(a, b, p) {
  const ab = _v.subVectors(b, a), ap = _w.subVectors(p, a);
  const t = THREE.MathUtils.clamp(ap.dot(ab) / Math.max(ab.lengthSq(), 1e-9), 0, 1);
  return ap.sub(ab.multiplyScalar(t)).length();
}

function closestOnSeg(a, b, p) {
  const ab = new THREE.Vector3().subVectors(b, a);
  const t = THREE.MathUtils.clamp(new THREE.Vector3().subVectors(p, a).dot(ab) / Math.max(ab.lengthSq(), 1e-9), 0, 1);
  return a.clone().addScaledVector(ab, t);
}

// fire colour over a puff's life: white-yellow, orange, a brief deep red, then neutral grey smoke (emissive values above 1 glow)
const RAMP = [[0, 2.4, 2.0, 1.1], [0.12, 2.2, 1.05, 0.28], [0.3, 1.4, 0.38, 0.07], [0.41, 0.3, 0.11, 0.05], [0.53, 0.075, 0.073, 0.073], [1, 0.088, 0.088, 0.09]];
const SOOT = [0.034, 0.034, 0.036];
const _fr = [0, 0, 0];   // (reused: read at once)
function fireRamp(k) {
  for (let i = 1; i < RAMP.length; i++) if (k <= RAMP[i][0]) {
    const a = RAMP[i - 1], b = RAMP[i], t = (k - a[0]) / (b[0] - a[0]);
    _fr[0] = a[1] + (b[1] - a[1]) * t; _fr[1] = a[2] + (b[2] - a[2]) * t; _fr[2] = a[3] + (b[3] - a[3]) * t; return _fr;
  }
  _fr[0] = 0.088; _fr[1] = 0.088; _fr[2] = 0.09; return _fr;
}
