import * as THREE from 'three';
import { FOG_GLSL, fogUniforms } from './sky.js';

// The lights of the towns and villages at night: points strewn over the ground wherever the map's lights picture
// (tools/terrain/town_lights.py: where the aerial photo shows houses) is bright, and a few lone farms in between. One
// draw call; each at least a pixel and a half across, so a far town is a sprinkle of steady sparks. Only made for a run
// with night in it. The ground's own warm glow under them is the terrain shader's (uLights).
const MAX = 42000, FARMS = 1100;
export function createNightLights(terrain, img) {
  const N = img.width, c = new OffscreenCanvas(N, img.height).getContext('2d', { willReadFrequently: true });
  c.drawImage(img, 0, 0); const px = c.getImageData(0, 0, N, img.height).data;
  const W = terrain.w * terrain.s, cell = W / N;
  // (a fixed luck of its own: the same lights every time)
  let q = 1234567; const rnd = () => { q = (q * 1664525 + 1013904223) >>> 0; return q / 4294967296; };
  let sum = 0; for (let i = 0; i < N * img.height; i++) sum += px[i * 4];
  const per = Math.min(1.9, MAX / Math.max(1, sum / 255));       // (lights a full cell: 40 x 40 m)
  const pos = [], col = [];
  const add = (x, z, big) => {
    if (terrain.isWater(x, z)) return;
    const r = rnd(), b = (0.25 + 1.1 * Math.pow(rnd(), 5) + (big ? 0.35 : 0));
    // (mostly warm street light, some whiter, a few cold)
    const k = r < 0.62 ? [1, 0.62, 0.28] : r < 0.9 ? [1, 0.82, 0.58] : [0.8, 0.9, 1];
    pos.push(x, terrain.heightAt(x, z) + 5, z); col.push(k[0] * b, k[1] * b, k[2] * b);
  };
  for (let j = 0; j < img.height; j++) for (let i = 0; i < N; i++) {
    const v = px[(j * N + i) * 4] / 255; if (v < 0.06) continue;
    for (let n = v * per; n > 0; n--) if (rnd() < n) add(terrain.ox + (i + rnd()) * cell, terrain.oz + (j + rnd()) * cell, false);
  }
  for (let k = 0; k < FARMS * 6 && k < 1e5; k++) {
    const x = terrain.ox + rnd() * W, z = terrain.oz + rnd() * W, y = terrain.heightAt(x, z);
    if (y > terrain.valley + 700 || Math.abs(terrain.heightAt(x + 40, z) - y) > 9 || Math.abs(terrain.heightAt(x, z + 40) - y) > 9 || rnd() > 0.35) continue;
    add(x, z, true); if (rnd() < 0.4) add(x + rnd() * 50, z + rnd() * 50, false);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...fogUniforms, uPx: { value: 1 } },
    vertexShader: /* glsl */`
      attribute vec3 color; uniform float uPx; varying vec3 vCol;
      ${FOG_GLSL}
      void main() {
        vec3 p = position; float d = distance(cameraPosition, p);
        p.y += d * 0.0012;                                          // (the far ground is drawn coarser: never sunk in it)
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        float s = 7.0 * uPx / max(d, 1.0), S = clamp(s, 2.2 * uPx / 900.0, 16.0 * uPx / 900.0);   // (px: ~3.5 m of glow, never under ~2 px)
        gl_PointSize = S;
        vec3 t = exp(-fogDepth(cameraPosition, normalize(p - cameraPosition), d) * RAYLEIGH * 0.8);
        vCol = color * t * uNight * mix(0.075, 1.0, smoothstep(0.0, 1.0, 2400.0 / d)) * 3.0;
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vCol;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0; if (r > 1.0) discard;
        float k = pow(max(1.0 - r, 0.0), 1.6);
        gl_FragColor = vec4(vCol * (k + 0.6 * smoothstep(0.35, 0.0, r)), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
  });
  const pts = new THREE.Points(g, mat); pts.frustumCulled = false; pts.renderOrder = 1; pts.name = 'nightLights';
  const v = new THREE.Vector2();
  pts.onBeforeRender = (r, s, cam) => { r.getDrawingBufferSize(v); mat.uniforms.uPx.value = v.y / (2 * Math.tan(cam.fov * Math.PI / 360)); };
  return pts;
}
