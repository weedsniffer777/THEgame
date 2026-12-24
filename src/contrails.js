// The long part of the contrails: once a trail's puffs have swollen into one another (or from the start, far off) it is
// drawn as a soft ribbon turned to the camera, node after node through the air it was laid in, widening, thinning and
// breaking up over LIFE seconds. Every segment carries when it was laid and the shader works out its age, so a trail
// tens of kilometres long costs nothing to keep: only new segments are ever written. The puffs (weapons.js) and the
// ribbon share one rule for who shows where (puffShare, and the same in the shader), so one fades into the other.
import * as THREE from 'three';
import { FOG_GLSL, fogUniforms } from './world/sky.js';

export const LIFE = 130;                       // s from laid to gone
const MAX = 12000, NEAR = [2500, 3500], AGE = [5.5, 9];   // segments kept (the oldest overwritten); how far off and how old a trail is still puffs
const ss = THREE.MathUtils.smoothstep;
export const PUFF_LIFE = AGE[1];
export const puffShare = (age, dist) => (1 - ss(age, AGE[0], AGE[1])) * (1 - ss(dist, NEAR[0], NEAR[1]));

export function createContrails(scene, noise, ENCODE_GLSL) {
  const g = new THREE.InstancedBufferGeometry(), at = {};
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 0, 1, 0, 1, 1, 0, 1, -1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  // (a segment: its two ends and the way the trail runs at each, when each was laid, how strong, how far along the trail)
  for (const [k, n] of [['a', 3], ['b', 3], ['ta', 3], ['tb', 3], ['born', 2], ['op', 2], ['run', 2]]) { at[k] = new THREE.InstancedBufferAttribute(new Float32Array(MAX * n), n); at[k].setUsage(THREE.DynamicDrawUsage); g.setAttribute('i' + k, at[k]); }
  g.instanceCount = 0;
  const uNow = { value: 0 };
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
    uniforms: { ...fogUniforms, tNoise: { value: noise }, uNow },
    vertexShader: /* glsl */`
      attribute vec3 ia; attribute vec3 ib; attribute vec3 ita; attribute vec3 itb; attribute vec2 iborn; attribute vec2 iop; attribute vec2 irun;
      uniform float uNow;
      varying float vA; varying float vY; varying float vRun; varying float vK; varying float vW; varying vec3 vMul; varying vec3 vAdd;
      ${FOG_GLSL}
      void main() {
        float e = position.x, t = uNow - mix(iborn.x, iborn.y, e), k = clamp(t / ${LIFE.toFixed(1)}, 0.0, 1.0);
        vec3 p = mix(ia, ib, e), dir = normalize(mix(ita, itb, e));
        vRun = mix(irun.x, irun.y, e); vK = k; vY = position.y;
        // the air's slow unrest bends it as it gets old
        p += (vec3(sin(vRun * 0.0061), sin(vRun * 0.0047 + 1.7) * 0.5, cos(vRun * 0.0053)) * 14.0 + vec3(sin(vRun * 0.017), 0.4 * cos(vRun * 0.021), cos(vRun * 0.019)) * 6.0) * (1.0 - exp(-t / 45.0));
        vec3 v = p - cameraPosition; float dist = length(v); v /= max(dist, 1e-3);
        vec3 sd = cross(v, dir); float l = length(sd);
        float w = 2.6 * (1.0 + 1.6 * (1.0 - exp(-t * 1.5)) + 4.0 * (1.0 - exp(-t * 0.12))) + 0.3 * t;
        vW = w;
        float shown = max(w, dist * 0.0011);              // (never thinner than about a pixel far off: fainter instead)
        p += sd / max(l, 1e-4) * position.y * shown * 1.5;
        float puffs = (1.0 - smoothstep(${AGE[0].toFixed(1)}, ${AGE[1].toFixed(1)}, t)) * (1.0 - smoothstep(${NEAR[0].toFixed(1)}, ${NEAR[1].toFixed(1)}, dist));
        vA = mix(iop.x, iop.y, e) * smoothstep(0.1, 0.45, t) * (1.0 - puffs) * pow(max(1.0 - k, 0.0), 1.4) / (1.0 + t / 70.0)
           * (w / shown) * smoothstep(0.015, 0.09, l) * smoothstep(20.0, 160.0, dist);
        vAdd = applyFog(vec3(0.0), cameraPosition, p); vMul = mix(0.5 + 0.5 * (applyFog(vec3(1.0), cameraPosition, p) - vAdd), applyFog(vec3(1.0), cameraPosition, p) - vAdd, uNight); vAdd *= mix(0.5, 1.0, uNight);
        gl_Position = t < 0.0 || k >= 1.0 || vA < 0.002 && puffs <= 0.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D tNoise; uniform float uTwilight;
      varying float vA; varying float vY; varying float vRun; varying float vK; varying float vW; varying vec3 vMul; varying vec3 vAdd;
      ${ENCODE_GLSL}
      float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return texture2D(tNoise, (i + f + 0.5) / 256.0).r; }
      void main() {
        // lumps the size of the trail's width, finer ones over them; the older, the more it's torn into tufts
        vec2 q = vec2(vRun / 26.0, vY * 1.3 + vRun * 0.004);
        float n = noise(q) * 0.6 + noise(q * vec2(2.7, 2.3) + 17.0) * 0.4, big = noise(vec2(vRun / 210.0, 3.5));
        float r = abs(vY) + (n - 0.5) * 0.55;
        float a = exp(-r * r * 4.5) * smoothstep(1.0, 0.75, abs(vY));
        a *= mix(1.0, smoothstep(0.15, 0.75, n * 0.6 + big * 0.4), 0.25 + 0.7 * vK);
        a *= vA * 0.95; if (a < 0.003) discard;
        vec3 col = mix(vec3(0.92, 0.94, 0.96), vec3(0.97, 0.89, 0.86), uTwilight) *   // (a low sun's light on it)
           (0.84 + 0.2 * n) * vMul + vAdd;
        gl_FragColor = vec4(encode(col) * a, a);
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  }));
  mesh.frustumCulled = false; mesh.renderOrder = 1.5; scene.add(mesh);
  let now = 0, head = 0, used = 0, from = -1, wrap = false;
  const lines = [], _d = new THREE.Vector3();
  const put = (k, i, x, y, z) => { const A = at[k].array, n = at[k].itemSize, o = i * n; A[o] = x; A[o + 1] = y; if (n > 2) A[o + 2] = z; };
  const seg = (L, p, t, op) => {
    _d.subVectors(p, L.p); const len = _d.length(); if (len < 1) return;
    _d.divideScalar(len); if (!L.has) { L.d.copy(_d); L.has = true; }
    const i = head; if (from < 0) from = i; head = (head + 1) % MAX; if (!head) wrap = true; used = Math.max(used, i + 1);
    put('a', i, L.p.x, L.p.y, L.p.z); put('b', i, p.x, p.y, p.z); put('ta', i, L.d.x, L.d.y, L.d.z); put('tb', i, _d.x, _d.y, _d.z);
    put('born', i, L.t, t); put('op', i, L.op, op); put('run', i, L.run, L.run + len);
    L.p.copy(p); L.d.copy(_d); L.t = t; L.op = op; L.run += len;
  };
  return {
    mesh, get now() { return now; }, get count() { return used; },
    // a line's trail at p now (k: how strong; 0: it breaks off here)
    lay(l, p, k) {
      const L = lines[l];
      if (k <= 0.01) { lines[l] = null; return; }
      if (!L || L.p.distanceToSquared(p) > 1500 * 1500) { lines[l] = { p: p.clone(), d: new THREE.Vector3(0, 0, 1), has: false, t: now, op: L ? k : 0, run: Math.random() * 9000 }; return; }
      const age = now - L.t, d2 = L.p.distanceToSquared(p); if (age < 0.12 || d2 < 400) return;
      // a new node every ~0.5 s, sooner while it turns (so a curve stays a curve)
      _d.subVectors(p, L.p).normalize(); if (age < 0.5 && L.has && _d.dot(L.d) > 0.9985) return;
      seg(L, p, now, k);
    },
    // the trail a jet already flying would have behind it: straight back along `back`, `secs` of flight at `sp`
    behind(l, p, back, sp, secs, k) {
      const T = Math.min(secs, LIFE - 5), n = Math.ceil(T / 1.5), q = new THREE.Vector3();
      lines[l] = { p: p.clone().addScaledVector(back, T * sp), d: new THREE.Vector3(), has: false, t: now - T, op: k, run: Math.random() * 9000 };
      for (let i = n - 1; i >= 0; i--) { const t = T * i / n; seg(lines[l], q.copy(p).addScaledVector(back, t * sp), now - t, k); }
    },
    step(dt) { now += dt; uNow.value = now; },
    // (the renderer clears the ranges once it has sent them: until then they add up)
    flush() {
      if (from < 0) return;
      for (const k in at) { const v = at[k], n = v.itemSize; if (wrap) { v.clearUpdateRanges(); v.addUpdateRange(0, MAX * n); } else v.addUpdateRange(from * n, (head - from) * n); v.needsUpdate = true; }
      g.instanceCount = used; from = -1; wrap = false;
    },
    clear() { head = used = 0; from = -1; wrap = false; g.instanceCount = 0; lines.length = 0; },
  };
}
