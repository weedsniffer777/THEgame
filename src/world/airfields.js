// The maps' real airfields, traced off the aerial photos (world metres): the runway's two ends (free flight's AIRPORT n
// starts on it, 60 m in from `a`), its width, the taxiways' centre lines and the aprons' floodlight masts; and, for a
// run with night in it, their lights: white runway edges (yellow over the last 600 m), dim centre line, green
// thresholds and red ends (each seen only from its side), approach lights with a crossbar, a glide slope indicator (four
// lamps by the touchdown point, white from too high, red from too low), blue taxiway edges, floodlit aprons and a beacon.
import * as THREE from 'three';
import { FOG_GLSL, fogUniforms } from './sky.js';

export const AIRFIELDS = {
  engadin: [{ a: [7980, 600], b: [7160, 2220], w: 40,
    taxi: [[[8010, 600], [8050, 660], [7690, 1395], [7300, 2175], [7262, 2212], [7185, 2215]], [[7580, 1395], [7690, 1425]], [[7320, 1915], [7400, 1945]]],
    apron: [[7262, 1500], [7236, 1580], [7250, 1720], [7236, 1800], [7222, 1880]], beacon: [7205, 1650] }],
  rhone: [{ a: [350, 1655], b: [2450, 1015], w: 40,
    taxi: [[[430, 1640], [500, 1700], [1300, 1475], [1700, 1356], [2300, 1190], [2360, 1050]], [[1650, 1265], [1700, 1356]], [[1650, 1265], [1590, 1160]]],
    apron: [[960, 1630], [1080, 1595], [1330, 1520], [1450, 1485], [1590, 1100], [1720, 1070], [1960, 1010]], beacon: [1560, 1520] }],
  lucerne: [{ a: [-2962, 7362], b: [-1025, 6450], w: 40,
    taxi: [[[-1240, 6545], [-1215, 6500], [-1170, 6530], [-1085, 6745], [-1120, 6800], [-1340, 6910], [-1420, 6990], [-1900, 7215]], [[-1480, 6660], [-1340, 6910]]],
    apron: [[-1500, 7060], [-1420, 7010], [-1720, 7180], [-1850, 7270]], beacon: [-1600, 7170] }],
};

export function createAirfieldLights(terrain, map) {
  const L = AIRFIELDS[map]; if (!L) return null;
  const pos = [], col = [], face = [], kind = [], pools = [];
  const W = [1, 0.93, 0.78], Y = [1, 0.7, 0.2], G = [0.1, 1, 0.35], R = [1, 0.07, 0.04], B = [0.12, 0.28, 1], WARM = [1, 0.8, 0.52];
  // (face: the way it shines, [0, 0] all round; k: 0 plain, 1 a glide slope lamp (its angle in p), 2 the beacon)
  const add = (x, z, c, b, f = [0, 0], k = 0, p = 0, up = 0.6) => {
    if (terrain.isWater(x, z)) return;
    pos.push(x, terrain.heightAt(x, z) + up, z); col.push(c[0] * b, c[1] * b, c[2] * b); face.push(f[0], f[1]); kind.push(k, p);
  };
  for (const A of L) {
    const dx = A.b[0] - A.a[0], dz = A.b[1] - A.a[1], len = Math.hypot(dx, dz), u = [dx / len, dz / len], r = [-u[1], u[0]], h = A.w / 2 + 2;
    const P = (s, o) => [A.a[0] + u[0] * s + r[0] * o, A.a[1] + u[1] * s + r[1] * o], back = [-u[0], -u[1]];
    const n = Math.round(len / 55);
    for (let i = 0; i <= n; i++) for (const o of [-h, h]) {   // (each lamp both ways: yellow over the end of the run)
      const s = len * i / n, p = P(s, o);
      add(...p, len - s < 600 ? Y : W, 1.1, back); add(...p, s < 600 ? Y : W, 1.1, u);
    }
    for (let s = 45; s < len - 20; s += 30) add(...P(s, 0), W, 0.4);
    for (const [s0, out, inn] of [[0, back, u], [len, u, back]]) {
      const sg = s0 ? 1 : -1;
      for (let o = -h; o <= h + 0.1; o += h / 6) { add(...P(s0 + sg * 2, o), G, 1.5, out); add(...P(s0 + sg * 2, o), R, 1.2, inn); }
      for (let s = 60; s <= 420; s += 30) for (const o of s === 300 ? [-14, -10.5, -7, -3.5, 0, 3.5, 7, 10.5, 14] : [-1.6, 0, 1.6]) add(...P(s0 + sg * s, o), W, 1.5, out);
      // (the glide slope: 3 deg, each lamp a third of a degree on, left of the touchdown point as it's come to)
      for (let i = 0; i < 4; i++) add(...P(s0 - sg * 300, sg * (h + 14 + i * 7)), W, 2.2, out, 1, (2.5 + i * 0.33) * Math.PI / 180);
    }
    for (const T of A.taxi || []) for (let i = 1; i < T.length; i++) {
      const [p, q] = [T[i - 1], T[i]], l = Math.hypot(q[0] - p[0], q[1] - p[1]), v = [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
      for (let s = 20; s < l - 5; s += 40) for (const o of [-10, 10]) {
        const x = p[0] + v[0] * s - v[1] * o, z = p[1] + v[1] * s + v[0] * o;
        const e = (x - A.a[0]) * r[0] + (z - A.a[1]) * r[1], al = (x - A.a[0]) * u[0] + (z - A.a[1]) * u[1]; if (Math.abs(e) < h + 3 && al > -5 && al < len + 5) continue;   // (none on the runway)
        add(x, z, B, 0.9);
      }
    }
    for (const [x, z] of A.apron || []) { for (const o of [-2, 0, 2]) add(x + o, z, WARM, 1.6, [0, 0], 0, 0, 16); pools.push([x, z, 75, 0.11]); }
    if (A.beacon) add(...A.beacon, W, 5, [0, 0], 2, 0, 24);
    for (let s = 0; s <= len; s += 55) for (const o of [-h, h]) pools.push([...P(s, o), 13, 0.035]);
  }
  const grp = new THREE.Group(); grp.name = 'airfieldLights';
  const g = new THREE.BufferGeometry(), F = (a, k) => new THREE.Float32BufferAttribute(a, k);
  g.setAttribute('position', F(pos, 3)); g.setAttribute('color', F(col, 3)); g.setAttribute('face', F(face, 2)); g.setAttribute('kind', F(kind, 2));
  const uPx = { value: 1 }, common = { ...fogUniforms, uPx, uTime: terrain.uniforms.uTime };
  const end = 'gl_FragColor = vec4(c, 1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n';
  const blend = { blending: THREE.AdditiveBlending, depthWrite: false, transparent: true };
  const pts = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: common, ...blend,
    vertexShader: /* glsl */`
      attribute vec3 color; attribute vec2 face; attribute vec2 kind; uniform float uPx; uniform float uTime; varying vec3 vCol;
      ${FOG_GLSL}
      void main() {
        vec3 p = position, v = cameraPosition - p; float d = length(v); v /= d;
        p.y += d * 0.0012;
        vec3 c = color; float on = 1.0;
        if (dot(face, face) > 0.5) on = smoothstep(-0.02, 0.12, dot(v.xz, face)) * (1.0 - smoothstep(0.35, 0.7, v.y));
        if (kind.x > 1.5) { float t = fract(uTime / 5.0); on = smoothstep(0.06, 0.0, abs(t - 0.2)) + smoothstep(0.06, 0.0, abs(t - 0.7)); if (t > 0.5) c *= vec3(0.15, 1.0, 0.4); }
        else if (kind.x > 0.5) c = mix(vec3(1.0, 0.06, 0.03) * 1.8, c, smoothstep(-0.0015, 0.0015, asin(clamp(v.y, -1.0, 1.0)) - kind.y));
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp(5.0 * uPx / max(d, 1.0), 2.4 * uPx / 900.0, 15.0 * uPx / 900.0);
        vCol = c * exp(-fogDepth(cameraPosition, -v, d) * RAYLEIGH * 0.7) * min(uNight * 1.6, 1.0) * on * mix(0.16, 1.0, smoothstep(0.0, 1.0, 1800.0 / d)) * 3.2;
        if (on < 0.004) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: `varying vec3 vCol; void main() { float r = length(gl_PointCoord - 0.5) * 2.0; if (r > 1.0) discard; vec3 c = vCol * (pow(1.0 - r, 1.6) + 0.8 * smoothstep(0.4, 0.0, r)); ${end} }` }));
  // the light they throw on the ground: soft pools lying just over it
  const q = new THREE.InstancedBufferGeometry(); q.setAttribute('position', F([-1, 0, -1, -1, 0, 1, 1, 0, 1, 1, 0, -1], 3)); q.setIndex([0, 1, 2, 0, 2, 3]);
  q.setAttribute('at', new THREE.InstancedBufferAttribute(new Float32Array(pools.flatMap(([x, z, s, k]) => [x, terrain.heightAt(x, z) + 0.5, z, s])), 4)); q.setAttribute('k', new THREE.InstancedBufferAttribute(new Float32Array(pools.map(p => p[3])), 1)); q.instanceCount = pools.length;
  const glow = new THREE.Mesh(q, new THREE.ShaderMaterial({ uniforms: common, ...blend,
    vertexShader: /* glsl */`
      attribute vec4 at; attribute float k; varying vec2 vP; varying vec3 vCol;
      ${FOG_GLSL}
      void main() {
        vec3 p = at.xyz + position * at.w; vec3 v = p - cameraPosition; float d = length(v); p.y += d * 0.0025; vP = position.xz;
        vCol = vec3(1.0, 0.82, 0.56) * k * exp(-fogDepth(cameraPosition, v / d, d) * RAYLEIGH) * min(uNight * 1.6, 1.0);
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `varying vec2 vP; varying vec3 vCol; void main() { float r = length(vP); if (r > 1.0) discard; vec3 c = vCol * pow(1.0 - r * r, 2.0); ${end} }` }));
  const v = new THREE.Vector2();
  for (const o of [pts, glow]) { o.frustumCulled = false; o.renderOrder = 1; grp.add(o); }
  pts.onBeforeRender = (rd, s, cam) => { rd.getDrawingBufferSize(v); uPx.value = v.y / (2 * Math.tan(cam.fov * Math.PI / 360)); };
  return grp;
}
