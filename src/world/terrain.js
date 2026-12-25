import * as THREE from 'three';
import { createNightLights } from './nightLights.js';
import { createAirfieldLights } from './airfields.js';
import { FOG_GLSL, fogUniforms } from './sky.js';
import { WORLD } from '../config.js';
import { rawFetch as uncountedFetch } from '../rawFetch.js';
import { SEAS, flood } from './sea.js';

// Real terrain from a heightmap, drawn as a quadtree of instanced grid patches (CDLOD):
// full detail near the camera, coarser with distance, vertices morph between levels so there are no cracks or pops.
// Outside the mapped square the terrain mirrors itself, so the mountains never end.
const PATCH = 16;           // cells per patch side
const LODS = 9;
const MAX = 4096;

function mirror(i, n) { const p = 2 * n; let m = i % p; if (m < 0) m += p; return m < n ? m : p - 1 - m; }

function patchGeometry(cells, max) {
  const g = new THREE.InstancedBufferGeometry();
  const pos = [], idx = [];
  for (let j = 0; j <= cells; j++) for (let i = 0; i <= cells; i++) pos.push(i, 0, j);
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) {
    const a = j * (cells + 1) + i, b = a + 1, c = a + cells + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const inst = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
  inst.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('aNode', inst);
  g.instanceCount = 0;
  return g;
}

export async function loadTerrain(base) {
  const [meta, hBlob, cBlob] = await fetchTerrain(base);
  const url = URL.createObjectURL(cBlob);
  const [heights, color] = await Promise.all([loadHeights(hBlob), new THREE.TextureLoader().loadAsync(url)]);
  URL.revokeObjectURL(url);
  const name = mapName(base), sea = SEAS[name]?.spec;
  if (sea) heights.sea = flood(heights, meta, sea);   // (COAST: the GORGE's southern end sunk under a sea)
  const t = new Terrain(meta, heights, color);
  // (night in this run: where the towns are, for their lights)
  if (fogUniforms.uNight.value > 0.01) await lightUp(t, base);
  return t;
}
// the towns' and the airfields' lights, on a map already in
export async function lightUp(t, base) {
  const name = mapName(base);
  {
    const L = await new THREE.TextureLoader().loadAsync(filesOf(base) + 'lights.webp').catch(() => null);
    if (L) { L.flipY = false; L.wrapS = L.wrapT = THREE.MirroredRepeatWrapping; t.uniforms.uLights.value = L; t.group.add(t.lights = createNightLights(t, L.image)); }
    const A = createAirfieldLights(t, name); if (A) t.group.add(A);
  }
}
// a map's files, fetched once per page and kept (the last few maps): the lobby fetches free flight's picked map in the
// background (prefetchTerrain), so START finds it already in, as the Engadin the lobby stands on always is; a run
// switching maps never downloads one again
const FETCHED = new Map(), KEEP = 3;
const mapName = (base) => base.replace(/\/+$/, '').split('/').pop();
const filesOf = (base) => { const s = SEAS[mapName(base)]; return s ? base.replace(/[^/]+\/*$/, s.from + '/') : base; };   // (a map made from another's files: world/sea.js)
function fetchTerrain(base0, quiet = false) {
  const base = filesOf(base0);
  let p = FETCHED.get(base);
  if (!p) {
    const get = (f) => (quiet ? uncountedFetch : fetch)(base + f).then(r => { if (!r.ok) throw new Error(`${base}${f}: ${r.status}`); return r; });
    p = Promise.all([get('terrain.json').then(r => r.json()), get('height.webp').then(r => r.blob()), get('color.webp').then(r => r.blob())]);
    p.catch(() => FETCHED.delete(base));
  } else FETCHED.delete(base);
  FETCHED.set(base, p);                                                      // (most recently wanted last)
  while (FETCHED.size > KEEP) FETCHED.delete(FETCHED.keys().next().value);
  return p;
}
export const prefetchTerrain = (base) => { fetchTerrain(base, true).catch(() => {}); };   // (not waited for by the loading screen)

// 16-bit heights in a lossless WebP (tools/slim/build.py): each its difference from left + above - above left (mod 65536,
// the sign in the lowest bit), red its high byte, green its low byte.
async function loadHeights(blob) {
  const img = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(img.width, img.height).getContext('2d', { willReadFrequently: true });
  c.drawImage(img, 0, 0);
  const px = c.getImageData(0, 0, img.width, img.height).data;
  const out = new Uint16Array(img.width * img.height);
  const w = img.width;
  for (let j = 0, i = 0; j < img.height; j++) for (let k = 0; k < w; k++, i++) {
    const z = (px[i * 4] << 8) | px[i * 4 + 1], r = z & 1 ? -(z + 1) / 2 : z / 2;
    out[i] = r + (k ? out[i - 1] : 0) + (j ? out[i - w] : 0) - (k && j ? out[i - w - 1] : 0);
  }
  // (blue: the map's water mask, tools/terrain/water_mask.py: 255 water, 1 land; all 0 on a map built without one)
  let has = false; const water = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) { const b = px[i * 4 + 2]; if (b) has = true; water[i] = b === 255 ? 255 : 0; }
  out.water = has ? water : null;
  return out;
}

// Water mask. Lakes are flat in the elevation data, but not perfectly: the survey leaves small bumps and noise on
// the surface. A sample counts as flat when its whole 5x5 neighbourhood stays within FLAT_TOL of it (a few cm per
// sample, far flatter than any real land); flat areas of at least MIN_WATER connected samples are water; then small
// holes inside a lake (bumps, boats, piers) are filled and the edge grown by one sample to meet the shore.
const MIN_WATER = 150, FLAT_TOL = 0.35;   // samples (20 m each), metres
function findWater(t) {
  const W = t.w, H = t.h, hs = t.heights, tol = FLAT_TOL / t.hScale, flat = new Uint8Array(W * H);
  for (let j = 2; j < H - 2; j++) for (let i = 2; i < W - 2; i++) {
    const k = j * W + i, v = hs[k]; let ok = 1;
    for (let dj = -2; dj <= 2 && ok; dj++) for (let di = -2; di <= 2; di++) if (Math.abs(hs[k + dj * W + di] - v) > tol) { ok = 0; break; }
    flat[k] = ok;
  }
  // connected flat areas big enough to be lakes (a flat area also has to be one level: neighbours within tol)
  const water = new Uint8Array(W * H), seen = new Uint8Array(W * H), stack = new Int32Array(W * H), comp = new Int32Array(W * H);
  for (let s0 = 0; s0 < W * H; s0++) {
    if (!flat[s0] || seen[s0]) continue;
    let top = 0, n = 0; stack[top++] = s0; seen[s0] = 1;
    while (top) {
      const k = stack[--top]; comp[n++] = k;
      const i = k % W;
      for (const d of [-1, 1, -W, W]) {
        const q = k + d; if (q < 0 || q >= W * H || (d === -1 && i === 0) || (d === 1 && i === W - 1)) continue;
        if (flat[q] && !seen[q] && Math.abs(hs[q] - hs[k]) <= tol) { seen[q] = 1; stack[top++] = q; }
      }
    }
    if (n >= MIN_WATER) for (let c = 0; c < n; c++) water[comp[c]] = 1;
  }
  // fill holes: anything not water that the outside can't reach without crossing water, up to a size limit
  const outside = new Uint8Array(W * H); let top = 0;
  for (let i = 0; i < W; i++) for (const j of [0, H - 1]) { const k = j * W + i; if (!water[k] && !outside[k]) { outside[k] = 1; stack[top++] = k; } }
  for (let j = 0; j < H; j++) for (const i of [0, W - 1]) { const k = j * W + i; if (!water[k] && !outside[k]) { outside[k] = 1; stack[top++] = k; } }
  while (top) {
    const k = stack[--top], i = k % W;
    for (const d of [-1, 1, -W, W]) {
      const q = k + d; if (q < 0 || q >= W * H || (d === -1 && i === 0) || (d === 1 && i === W - 1)) continue;
      if (!water[q] && !outside[q]) { outside[q] = 1; stack[top++] = q; }
    }
  }
  // enclosed pockets: fill the small ones (islands bigger than ~4 ha stay land)
  const seen2 = new Uint8Array(W * H);
  for (let s0 = 0; s0 < W * H; s0++) {
    if (water[s0] || outside[s0] || seen2[s0]) continue;
    let tp = 0, n = 0; stack[tp++] = s0; seen2[s0] = 1;
    while (tp) {
      const k = stack[--tp]; comp[n++] = k; const i = k % W;
      for (const d of [-1, 1, -W, W]) {
        const q = k + d; if (q < 0 || q >= W * H || (d === -1 && i === 0) || (d === 1 && i === W - 1)) continue;
        if (!water[q] && !outside[q] && !seen2[q]) { seen2[q] = 1; stack[tp++] = q; }
      }
    }
    if (n <= 100) for (let c = 0; c < n; c++) water[comp[c]] = 1;
  }
  // grow by two samples so the 5x5 test's margin and the shoreline count as water too
  const out = new Uint8Array(W * H);
  for (let j = 2; j < H - 2; j++) for (let i = 2; i < W - 2; i++) {
    const k = j * W + i; let w = 0;
    for (let dj = -2; dj <= 2 && !w; dj++) for (let di = -2; di <= 2; di++) if (water[k + dj * W + di] && di * di + dj * dj <= 5) { w = 1; break; }
    out[k] = w ? 255 : 0;
  }
  return out;
}

// 256 x 256 tileable water (xy = its slope, z = its height), from wrapped ridged gradient noise at a few octaves: rounded
// troughs between sharper crests (our helicopter game's recipe)
// (sizes: waves across the tile, an octave each; fall: how much weaker each smaller one; steep: its slopes' strength)
function rippleTexture(sizes = [5, 11, 23, 47], fall = 0.5, steep = 200) {
  const N = 256, h = new Float32Array(N * N), d = new Uint8Array(N * N * 4), fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  let a = 1, top = -1e9, low = 1e9, seed = 7;
  const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };   // (the same water every time)
  for (const n of sizes) {
    const g = Array.from({ length: n * n }, () => { const q = rnd() * 6.2832; return [Math.cos(q), Math.sin(q)]; });
    for (let y = 0; y < N; y++) { const fy = y / N * n, j = Math.floor(fy), ty = fy - j, wy = fade(ty), j1 = (j + 1) % n;
      for (let x = 0; x < N; x++) {
        const fx = x / N * n, i = Math.floor(fx), tx = fx - i, wx = fade(tx), i1 = (i + 1) % n;
        const p = g[j * n + i], q = g[j * n + i1], r = g[j1 * n + i], s = g[j1 * n + i1];
        const u = p[0] * tx + p[1] * ty, v = q[0] * (tx - 1) + q[1] * ty, w = r[0] * tx + r[1] * (ty - 1), z = s[0] * (tx - 1) + s[1] * (ty - 1);
        h[y * N + x] += a * (1 - Math.abs((u + (v - u) * wx) + ((w + (z - w) * wx) - (u + (v - u) * wx)) * wy) * 2.2);
      } }
    a *= fall;
  }
  for (const v of h) { if (v > top) top = v; if (v < low) low = v; }
  const c = (v) => Math.max(0, Math.min(255, v));
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = h[y * N + (x + 1) % N] - h[y * N + (x + N - 1) % N], dy = h[((y + 1) % N) * N + x] - h[((y + N - 1) % N) * N + x], k = (y * N + x) * 4;
    d[k] = c(128 - dx * steep); d[k + 1] = c(128 - dy * steep); d[k + 2] = c((h[y * N + x] - low) / (top - low) * 255); d[k + 3] = 255;
  }
  const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

const NONE = new THREE.DataTexture(new Uint8Array(4), 1, 1); NONE.needsUpdate = true;
export class Terrain {
  constructor(meta, heights, color) {
    this.w = meta.size[0]; this.h = meta.size[1]; this.s = meta.spacing;
    this.hMin = meta.heightMin; this.hMax = meta.heightMax;
    this.hScale = (meta.heightMax - meta.heightMin) / 65535;
    this.heights = heights; this.sea = heights.sea || null; this.solids = [];
    this.ox = -this.w * this.s / 2; this.oz = -this.h * this.s / 2;

    const hTex = new THREE.DataTexture(heights, this.w, this.h, THREE.RedIntegerFormat, THREE.UnsignedShortType);
    hTex.internalFormat = 'R16UI';
    hTex.needsUpdate = true;

    // normals from the heights, computed here instead of downloaded
    const n = new Uint8Array(this.w * this.h * 4);
    for (let j = 0; j < this.h; j++) for (let i = 0; i < this.w; i++) {
      const dx = (this.raw(i + 1, j) - this.raw(i - 1, j)) * this.hScale / (2 * this.s);
      const dz = (this.raw(i, j + 1) - this.raw(i, j - 1)) * this.hScale / (2 * this.s);
      const l = Math.hypot(dx, 1, dz), k = (j * this.w + i) * 4;
      n[k] = (-dx / l * 0.5 + 0.5) * 255; n[k + 1] = (1 / l * 0.5 + 0.5) * 255; n[k + 2] = (-dz / l * 0.5 + 0.5) * 255; n[k + 3] = 255;
    }
    // water: lakes are perfectly flat in the elevation data (land never is). A sample whose whole 3x3 neighbourhood
    // has exactly the same height is flat; flat patches of a few hectares or more are water. Stored in the normal
    // texture's alpha (filtered, so shorelines blend) and kept on the CPU for physics.
    this.water = this.heights.water || findWater(this);   // (the map's own mask, judged by the photo too; else flatness alone)
    for (let i = 0; i < this.w * this.h; i++) n[i * 4 + 3] = this.water[i];
    const nTex = new THREE.DataTexture(n, this.w, this.h, THREE.RGBAFormat);
    nTex.wrapS = nTex.wrapT = THREE.MirroredRepeatWrapping;
    nTex.magFilter = THREE.LinearFilter; nTex.minFilter = THREE.LinearMipmapLinearFilter; nTex.generateMipmaps = true;
    nTex.needsUpdate = true;

    color.flipY = false; color.colorSpace = THREE.SRGBColorSpace;
    color.wrapS = color.wrapT = THREE.MirroredRepeatWrapping;
    color.anisotropy = 8;
    color.needsUpdate = true;

    // (the general level of its valleys: a tenth of the land lies below it)
    { const a = []; for (let i = 0; i < heights.length; i += 97) a.push(heights[i]); a.sort((p, q) => p - q); this.valley = this.hMin + a[Math.floor(a.length * 0.1)] * this.hScale; }
    this.morph = Array.from({ length: 12 }, () => new THREE.Vector2());
    this.uniforms = {
      ...fogUniforms,
      uHeight: { value: hTex }, uNormal: { value: nTex }, uColor: { value: color },
      uSize: { value: new THREE.Vector2(this.w, this.h) },
      uSpacing: { value: this.s }, uOrigin: { value: new THREE.Vector2(this.ox, this.oz) },
      uHMin: { value: this.hMin }, uHScale: { value: this.hScale },
      uMorph: { value: this.morph },
      uBright: { value: WORLD.terrainBrightness }, uRelief: { value: WORLD.terrainRelief }, uSat: { value: WORLD.saturation },
      uLights: { value: NONE }, uValley: { value: this.valley }, uFlash: { value: new THREE.Vector4(0, 0, 0, 1) }, uFlashK: { value: 0 },   // (night: the towns' glow, the mist's level, the last big blast's light on the ground)
      uSea: { value: NONE }, uSeaOn: { value: 0 }, uSeaY: { value: 0 },
      uTime: { value: 0 }, uRipple: { value: rippleTexture() }, uNear: { value: rippleTexture([4, 9, 21], 0.36, 420) },
      uShadow: { value: null }, uShadowMat: { value: new THREE.Matrix4() }, uShadowPos: { value: new THREE.Vector3() }, uShadowK: { value: 0 }, uShadowSoft: { value: 0.004 },
    };
    // (the sea: how much of it lies over each spot, 0 land .. 1 open water; on for ever past the south edge)
    if (this.sea) {
      const q = this.sea, d = new Uint8Array(q.w * q.h * 4); for (let i = 0; i < q.data.length; i++) d[i * 4] = q.data[i];
      const t = new THREE.DataTexture(d, q.w, q.h); t.wrapS = THREE.MirroredRepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping; t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
      this.uniforms.uSea.value = t; this.uniforms.uSeaOn.value = 1; this.uniforms.uSeaY.value = q.level;
    }
    const mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: this.uniforms,
      vertexShader: /* glsl */`
        uniform highp usampler2D uHeight;
        uniform ivec2 uSize; uniform float uSpacing; uniform vec2 uOrigin; uniform float uHMin; uniform float uHScale;
        uniform vec2 uMorph[12]; uniform float uSeaOn;
        in vec4 aNode;
        out vec3 vWorld;
        int mirrorI(int i, int n) { int p = 2 * n; int m = i % p; if (m < 0) m += p; return m < n ? m : p - 1 - m; }
        float fetchH(int x, int y) { if (uSeaOn > 0.5) y = min(y, uSize.y - 1); return float(texelFetch(uHeight, ivec2(mirrorI(x, uSize.x), mirrorI(y, uSize.y)), 0).r); }
        float heightAt(vec2 p) {
          vec2 g = (p - uOrigin) / uSpacing; vec2 f = floor(g); vec2 t = g - f; ivec2 i = ivec2(f);
          float a = fetchH(i.x, i.y), b = fetchH(i.x + 1, i.y), c = fetchH(i.x, i.y + 1), d = fetchH(i.x + 1, i.y + 1);
          return uHMin + uHScale * mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
        }
        void main() {
          vec2 grid = position.xz;
          vec2 wp = aNode.xy + grid * aNode.z;
          vec2 m = uMorph[int(aNode.w + 0.5)];
          float dist = distance(vec3(wp.x, heightAt(wp), wp.y), cameraPosition);
          float k = clamp((dist - m.x) / (m.y - m.x), 0.0, 1.0);
          grid -= fract(grid * 0.5) * 2.0 * k;
          wp = aNode.xy + grid * aNode.z;
          vWorld = vec3(wp.x, heightAt(wp), wp.y);
          gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
        }`,
      fragmentShader: /* glsl */`
        uniform sampler2D uNormal; uniform sampler2D uColor;
        uniform ivec2 uSize; uniform float uSpacing; uniform vec2 uOrigin;
        uniform float uBright; uniform float uRelief; uniform float uSat; uniform float uTime; uniform sampler2D uRipple; uniform sampler2D uNear;
        uniform sampler2D uShadow; uniform mat4 uShadowMat; uniform vec3 uShadowPos; uniform float uShadowK; uniform float uShadowSoft;
        uniform sampler2D uLights; uniform float uValley; uniform vec4 uFlash; uniform float uFlashK;
        uniform sampler2D uSea; uniform float uSeaOn; uniform float uSeaY;
        in vec3 vWorld;
        layout(location = 0) out highp vec4 outColor;
        #define gl_FragColor outColor
        ${FOG_GLSL}
        // the sky as water mirrors it: skyCol made cheap (one bearing, no band of haze), with the glow round the sun
        vec3 skyMirror(vec3 r, float up) {
          float ws = warmSide(r), q = sqrt(up), mu = max(dot(r, uSkySun), 0.0);
          vec3 c = mix(mix(uFogCool * 1.12, uSkyH, ws), uSkyZ, mix(q * 0.85, mix(q, sqrt(q), 0.5), uTwilight));
          if (uTwilight > 0.001) { float lo = 1.0 / (1.0 + 9.0 * up + 30.0 * up * up); c = mix(c, mix(uSkyH, uSunGlow, 0.55), uTwilight * lo * 0.92 * ws) + uSunGlow * (ws * ws * lo * lo * 0.45 * uTwilight); }
          mu *= mu * mu; return c + mix(vec3(1.0, 0.82, 0.55) * 0.1, vec3(1.0, 0.5, 0.22) * 0.25, uTwilight) * mu * mu * (1.0 - uNight);
        }
        vec2 swell(vec2 p, vec2 u, float l, float h) { float a = cos(dot(p, u) * 6.2832 / l + uTime * sqrt(61.6 / l)); return u * (a - 0.7 * a * a + 0.35) * h; }   // (how steeply a wave of length l stands there)
        void main() {
          vec2 g = (vWorld.xz - uOrigin) / uSpacing;
          vec2 size = vec2(uSize);
          float open = uSeaOn > 0.5 ? step(size.y - 2.0, g.y) : 0.0; if (uSeaOn > 0.5) g.y = min(g.y, size.y - 2.0);   // (past the south edge: open sea)
          float sea = uSeaOn > 0.5 ? texture(uSea, g / size).r : 0.0;
          vec3 albedo = texture(uColor, g / size).rgb;
          vec4 nw = texture(uNormal, (g + 0.5) / size);
          vec3 n = normalize(nw.xyz * 2.0 - 1.0);
          float water = smoothstep(0.35, 0.75, nw.a);
          water = max(water, open);
          if (sea > 0.004) {
            // the sea's own colour instead of the photo's fields: green-blue over the shallows, deep blue further out; and a
            // strip of pale sand just above it
            float up = vWorld.y - uSeaY;
            albedo = mix(albedo, vec3(0.44, 0.38, 0.27) * (0.8 + 0.4 * dot(albedo, vec3(0.6))), (1.0 - smoothstep(3.0, 13.0, up)) * smoothstep(0.004, 0.02, sea) * smoothstep(0.80, 0.95, n.y) * 0.85);
            albedo = mix(albedo, mix(vec3(0.045, 0.125, 0.135), vec3(0.016, 0.052, 0.092), smoothstep(0.05, 0.6, sea)), water * smoothstep(0.004, 0.03, sea));
            n = normalize(mix(n, vec3(0.0, 1.0, 0.0), water));
          }
          // warm direct sun + cool sky light, normalised so flat ground keeps the photo's brightness
          float ndl = max(dot(n, uSunDir), 0.0);
          vec3 light = vec3(1.0, 0.93, 0.82) * 1.6 * ndl + vec3(0.36, 0.48, 0.72) * (0.45 + 0.55 * n.y);
          vec3 flat0 = vec3(1.0, 0.93, 0.82) * 1.6 * max(uSunDir.y, 0.1) + vec3(0.36, 0.48, 0.72);
          vec3 shade = light / dot(flat0, vec3(0.3333));
          albedo = pow(max(albedo, 0.0), vec3(1.12));   // a little more contrast in the photo
          vec3 col = albedo * uBright * mix(vec3(1.0), shade, uRelief);
          col = max(mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, uSat), 0.0);
          // night: the eye sees almost no colour by the moon: the photo in cold greys, the moon's side of every slope clearly
          // lit and the other sunk in the dark, forests black, snow and rock pale
          float town = 0.0;
          if (uNight > 0.01) {
            float lm = dot(albedo, vec3(0.25, 0.55, 0.2));
            float moonlit = 0.16 + 0.24 * n.y + 1.9 * pow(ndl, 1.25);
            vec3 nc = mix(vec3(lm), albedo, 0.22) * vec3(0.98, 1.0, 1.02) * (0.7 + 1.2 * smoothstep(0.03, 0.55, lm)) * moonlit * 1.35;
            // (snow and pale rock in full moonlight: held down to a dim bluish grey, never white)
            float nl = dot(nc, vec3(0.25, 0.55, 0.2));
            nc *= mix(vec3(1.0), vec3(0.86, 0.95, 1.08), smoothstep(0.35, 1.5, nl)) / (1.0 + 0.26 * nl);
            col = mix(col, nc, uNight);
            town = texture(uLights, g / size).r * (1.0 - water * step(0.004, sea));
          }
          // water: slightly reflective (sky at grazing angles, a soft sun glint) over the lake's own colour
          if (water > 0.0) {
            // (after the open sea of our helicopter game: ripples at several sizes, a real swell, the sky mirrored by the
            // angle, white caps, and the sun as a path of glitter; its sizes spread out for a jet's height)
            vec3 v = cameraPosition - vWorld; float vd = length(v); v /= vd;
            float open1 = clamp(max(open, smoothstep(0.03, 0.12, sea)), 0.0, 1.0), wide = smoothstep(150.0, 3500.0, vd);   // (1 the sea, 0 a lake)
            vec2 P = vWorld.xz;
            // (each size turned its own way and bent by the next bigger one, so no repeat shows from high up)
            vec3 r4 = texture(uRipple, vec2(0.84 * P.x - 0.54 * P.y, 0.54 * P.x + 0.84 * P.y) / 1370.0 + 0.2 + uTime * 0.0002).rgb;
            vec3 r3 = texture(uRipple, (vec2(0.93 * P.x + 0.37 * P.y, -0.37 * P.x + 0.93 * P.y) + (r4.xy - 0.5) * 45.0) / 210.0 + uTime * vec2(0.0021, 0.0012)).rgb,
                 r2 = texture(uRipple, (P.yx + (r3.xy - 0.5) * 3.0) / 34.0 - uTime * vec2(0.012, 0.018)).rgb;
            float gust = mix(smoothstep(0.38, 0.75, r4.b), 0.35 + 0.3 * r4.b, wide * 0.85), calm = mix(0.6, 1.0, open1);   // (the wind's patches: rougher and smoother water)
            vec2 s = ((r2.xy - 0.5) * 0.46 + (r3.xy - 0.5) * 0.34 + (r4.xy - 0.5) * 0.10) * calm;
            // the nearer, the finer: a chop of 2-6 m waves from 1.6 km in, ripples of 0.7-2 m from 400 m (clean shapes of their
            // own, uNear; read only there). How fine to read them is worked out once, from the pixel's size on the water
            // (between its short and long side, a little under: seen at a slant they'd smear into streaks; anisotropic
            // filtering doubled the water's cost and drew faint lines)
            float fine = 0.0;
            vec2 dPx = dFdx(P), dPy = dFdy(P); float px = max(length(dPx), length(dPy)), melt = 1.0 - 0.85 * smoothstep(3.0, 60.0, px);   // (px: a pixel's longer side on the water, m; melt: the pattern dies away as it gets too small to see, its mean colour staying)
            if (vd < 1600.0) {
              float lod = 0.25 * log2(max(dot(dPx, dPx) * dot(dPy, dPy), 1e-12)) + 7.2, k1 = 1.0 - smoothstep(400.0, 1600.0, vd);
              vec3 r1 = textureLod(uNear, (P + r3.xy * 14.0) / 25.0 + uTime * vec2(0.030, 0.019), lod - 4.64).rgb;
              s += (r1.xy - 0.5) * 0.50 * k1 * calm; fine += (r1.b - 0.55) * k1;
              if (vd < 400.0) {
                float k0 = 1.0 - smoothstep(80.0, 400.0, vd);
                vec3 r0 = textureLod(uNear, (P.yx + r2.xy * 3.0) / 8.3 + uTime * vec2(-0.05, 0.07), lod - 3.05).rgb;
                s += (r0.xy - 0.5) * 0.34 * k0 * calm; fine += (r0.b - 0.55) * 0.6 * k0;
              }
            }
            float crest = 0.0;
            if (open1 > 0.0 && vd < 6000.0) {                      // the swell: two trains of waves, bent and gathered in groups
              vec2 w = P + (r3.xy - 0.5) * 60.0 + (r4.xy - 0.5) * 260.0;
              vec2 sw = swell(w, vec2(0.94, -0.34), 88.0, 0.085) * (1.0 - smoothstep(9.0, 36.0, px)) + swell(w, vec2(0.86, 0.51), 41.0, 0.075) * (1.0 - smoothstep(4.0, 17.0, px));   // (a train too fine for the pixels would turn into stripes)
              sw *= (0.25 + 1.3 * r3.b * r4.b / 0.5) * mix(1.0, 0.0, smoothstep(900.0, 6000.0, vd)) * open1; s += sw; crest = sw.x + sw.y;
            }
            s *= mix(0.6, 1.15, gust) * melt;
            vec3 wn = normalize(vec3(s.x, 1.0, s.y));
            vec3 r = reflect(-v, wn); r.y = abs(r.y) + 0.004; r = normalize(r);
            // (far off a rough sea is seen by the sides of its waves that lean toward us: they mirror the sky higher up, and less of it)
            float up = clamp(r.y + 0.10 * wide * calm, 0.0, 1.0);
            float f1 = 1.0 - clamp(max(dot(v, wn), 0.0) + 0.055 * wide * calm, 0.0, 1.0), f2 = f1 * f1, fres = 0.02 + 0.98 * f2 * f2 * f1;
            vec3 inv = 1.0 / max(uTint, vec3(0.08));                 // (the haze later tints everything by the hour's light: what is mirrored comes out as the sky's own colour)
            // (the water's own colour: each wave's side toward the light paler, its far side darker, and a little light through
            // the crests, so the sea has its grain looking straight down too, where it mirrors next to nothing)
            float lit = clamp(dot(s, normalize(uSunDir.xz)) * 2.2 + fine * 1.5 + (r2.b - 0.5) * 0.7 + (r3.b - 0.5) * 1.7 + (r4.b - 0.5) * 0.8, -0.7, 1.2) * melt * mix(0.6, 1.0, open1);
            col *= 1.0 + 0.62 * lit; col += vec3(0.004, 0.020, 0.024) * max(lit, 0.0) * (1.0 - 0.9 * uNight);
            vec3 wcol = mix(col * mix(0.9, 0.8 + 0.3 * r4.b, open1), skyMirror(r, up) * inv, min(fres, 0.92));
            // the sun's path (the moon's at night): how many of the waves too small to see lean just so as to mirror it to us;
            // near, single glints, far off a broad shining road that narrows toward the horizon
            vec3 L = normalize(mix(uSunDir, uSkySun, uTwilight)); L.y = max(L.y, 0.02);
            vec3 hv = normalize(v + L); vec2 off = hv.xz / max(hv.y, 0.05) - s;
            float s2 = mix(0.0035, 0.02, wide) * mix(0.55, 1.35, gust) * calm;
            float g1 = 1.0 - clamp(dot(hv, v), 0.0, 1.0), g2 = g1 * g1, lobe = exp(-dot(off, off) / s2) / s2 * 0.0042 * (0.02 + 0.98 * g2 * g2 * g1) / max(max(v.y, L.y), 0.12);
            float gl = lobe * mix(0.35 + 5.0 * smoothstep(0.62, 0.86, r2.b), 1.0, smoothstep(300.0, 2500.0, vd));
            vec3 gc = mix(mix(vec3(1.0, 0.95, 0.85) * 9.0, vec3(1.0, 0.62, 0.32) * 3.0, uTwilight), vec3(0.8, 0.88, 1.0) * 3.0, uNight);
            wcol += gc * min(gl, 1.2) * inv;
            // white caps where the wind is up (a sea only), lost to the eye further out
            if (open1 > 0.0 && vd < 5000.0) {
              float cap = smoothstep(1.05, 1.2, r2.b * 0.55 + r3.b * 0.45 + r4.b * 0.25 + crest * 0.7) * (1.0 - smoothstep(900.0, 5000.0, vd)) * (0.15 + 0.85 * gust);
              wcol = mix(wcol, vec3(0.85, 0.9, 0.93) * mix(1.0, 0.16, uNight), clamp(cap, 0.0, 1.0) * 0.7 * open1);
            }
            // (the air over the sea: from the very first metres on, ever more of the colour the sea ends in at the horizon; nothing else changes with distance)
            float fk = vd / 21000.0; fk = (1.0 - exp(-fk * sqrt(fk))) * open1; if (fk > 0.0) wcol = mix(wcol, farSea(-v, warmSide(-v)) * inv, fk);
            col = mix(col, wcol, water);
          }
          // the player's shadow: their silhouette seen from the sun, on ground beyond them from the sun
          if (uShadowK > 0.0) {
            vec4 sp = uShadowMat * vec4(vWorld, 1.0);
            vec2 suv = sp.xy * 0.5 + 0.5;
            if (all(greaterThan(suv, vec2(0.0))) && all(lessThan(suv, vec2(1.0))) && dot(vWorld - uShadowPos, uSunDir) < 0.0) {
              float sh = 0.0; float rr = uShadowSoft;
              sh += texture(uShadow, suv).r * 0.36;
              sh += texture(uShadow, suv + vec2(rr, 0.0)).r * 0.16; sh += texture(uShadow, suv - vec2(rr, 0.0)).r * 0.16;
              sh += texture(uShadow, suv + vec2(0.0, rr)).r * 0.16; sh += texture(uShadow, suv - vec2(0.0, rr)).r * 0.16;
              col *= 1.0 - sh * uShadowK;
            }
          }
          col = applyHaze(col, cameraPosition, vWorld, uSeaOn > 0.5 ? water * clamp(max(open, smoothstep(0.03, 0.12, sea)), 0.0, 1.0) : 0.0);
          if (uNight > 0.01) {
            vec3 dv = vWorld - cameraPosition; float dl = length(dv); vec3 rv = dv / dl;
            vec3 tr = exp(-fogDepth(cameraPosition, rv, dl) * RAYLEIGH);
            // the towns' own light on their streets and roofs, warm (the points themselves: nightLights.js)
            col += albedo * vec3(1.0, 0.62, 0.3) * town * 0.36 * tr * uNight;
            // a big blast lights the ground round it for a moment
            if (uFlashK > 0.0) { vec3 fd = uFlash.xyz - vWorld; float d2 = dot(fd, fd); col += albedo * vec3(1.0, 0.6, 0.28) * uFlashK * (0.25 + 0.75 * max(dot(n, fd) / sqrt(d2 + 1.0), 0.0)) / (1.0 + d2 / (uFlash.w * uFlash.w)) * tr; }
            // mist lying in the valleys, pale under the moon, glowing a little over the towns
            float b2 = 1.0 / 95.0, a2 = 0.0007 * exp(-(cameraPosition.y - uValley - 40.0) * b2);
            float D = abs(rv.y) < 1e-4 ? a2 * dl : a2 * (1.0 - exp(clamp(-dl * rv.y * b2, -60.0, 60.0))) / (rv.y * b2);
            float m = (1.0 - exp(-clamp(D, 0.0, 6.0))) * 0.6 * uNight * (uSeaOn > 0.5 ? 0.2 * (1.0 - max(open, smoothstep(0.004, 0.05, sea))) : 1.0);   // (none over an open sea: it would end in a line at the horizon)
            float glow = textureLod(uLights, g / size, 4.0).r;
            col = mix(col, vec3(0.040, 0.053, 0.080) + uSunGlow * 0.05 * pow(max(dot(rv, uSunDir), 0.0), 4.0) + vec3(0.09, 0.052, 0.022) * glow, m);
          }
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.full = new THREE.Mesh(patchGeometry(PATCH, MAX), mat);
    this.half = new THREE.Mesh(patchGeometry(PATCH / 2, MAX), mat);
    for (const m of [this.full, this.half]) m.frustumCulled = false;
    this.group = new THREE.Group().add(this.full, this.half);
    this.frustum = new THREE.Frustum(); this.box = new THREE.Box3(); this.mat4 = new THREE.Matrix4();
    this.setDetail(WORLD.terrainDetail);
  }

  setDetail(range0) {
    this.ranges = Array.from({ length: LODS }, (_, i) => range0 * 2 ** i);
    for (let i = 0; i < LODS; i++) {
      const prev = i ? this.ranges[i - 1] : 0, r = this.ranges[i];
      this.morph[i].set(prev + (r - prev) * 0.6, r * 0.95);
    }
  }

  // a blast at night: it lights the ground round it, dying away in half a second or so (tick: every frame); a bigger one, or
  // one after the last has faded, takes over
  flash(p, size) {
    const U = this.uniforms, k = Math.min(size, 6) * 1.1; if (k < U.uFlashK.value) return;
    U.uFlash.value.set(p.x, p.y + 25, p.z, 60 + 45 * Math.min(size, 6)); U.uFlashK.value = k;
  }
  tick(dt) { const k = this.uniforms.uFlashK; if (k.value > 0) k.value = k.value < 0.02 ? 0 : k.value * Math.exp(-dt * 5); }

  // (a map with a sea: open water for ever past its south edge)
  row(j) { return this.sea && j >= this.h ? this.h - 1 : mirror(j, this.h); }
  raw(i, j) { return this.heights[this.row(j) * this.w + mirror(i, this.w)]; }

  // what stands on it that can be flown into and stood on (mission/ships.js: a hull and its deck): each { x, y, z, s, c (its
  // heading's sine and cosine), r (its reach), x0, z0, nx, nz, cell, H (its top over its own waterline, by cell; -99 nothing) }
  solidAt(x, z) {
    let h = -1e9;
    for (const q of this.solids) {
      const dx = x - q.x, dz = z - q.z; if (dx * dx + dz * dz > q.r * q.r) continue;
      const i = Math.floor((dx * q.c - dz * q.s - q.x0) / q.cell), j = Math.floor((dx * q.s + dz * q.c - q.z0) / q.cell);
      if (i < 0 || j < 0 || i >= q.nx || j >= q.nz) continue;
      const t = q.H[j * q.nx + i]; if (t > -50) h = Math.max(h, q.y + t);
    }
    return h;
  }
  heightAt(x, z) { const h = this.landAt(x, z); return this.solids.length ? Math.max(h, this.solidAt(x, z)) : h; }
  landAt(x, z) {
    const gx = (x - this.ox) / this.s, gz = (z - this.oz) / this.s;
    const i = Math.floor(gx), j = Math.floor(gz), tx = gx - i, tz = gz - j;
    const a = this.raw(i, j), b = this.raw(i + 1, j), c = this.raw(i, j + 1), d = this.raw(i + 1, j + 1);
    return this.hMin + this.hScale * ((a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz);
  }

  // true over a lake (nearest height sample)
  isWater(x, z) {
    if (this.solids.length && this.solidAt(x, z) > -1e8) return false;
    const i = Math.round((x - this.ox) / this.s), j = Math.round((z - this.oz) / this.s);
    return this.water[this.row(j) * this.w + mirror(i, this.w)] > 127;
  }

  update(camera) {
    fogUniforms.uSeaZ.value = this.sea ? -this.oz * 0.3 : 1e9;   // (where the open sea begins, for the sky's far ground: at the coast map's east and west sides it's water from here on south, well inside the map; land painted there drew a dark line along the horizon)
    this.frustum.setFromProjectionMatrix(this.mat4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this.cam = camera.position;
    this.nFull = this.nHalf = 0;
    const leaf = PATCH * this.s, rootSize = leaf * 2 ** (LODS - 1), R = this.ranges[LODS - 1];
    const x0 = Math.floor((this.cam.x - R) / rootSize), x1 = Math.floor((this.cam.x + R) / rootSize);
    const z0 = Math.floor((this.cam.z - R) / rootSize), z1 = Math.floor((this.cam.z + R) / rootSize);
    for (let zi = z0; zi <= z1; zi++) for (let xi = x0; xi <= x1; xi++) this.select(xi * rootSize, zi * rootSize, rootSize, LODS - 1);
    for (const [mesh, n] of [[this.full, this.nFull], [this.half, this.nHalf]]) {
      mesh.geometry.instanceCount = n;
      mesh.geometry.attributes.aNode.needsUpdate = true;
    }
  }

  near(x, z, size, r) {
    const c = this.cam;
    const dx = Math.max(x - c.x, 0, c.x - x - size), dz = Math.max(z - c.z, 0, c.z - z - size);
    const dy = Math.max(this.hMin - c.y, 0, c.y - this.hMax);
    return dx * dx + dy * dy + dz * dz <= r * r;
  }

  add(mesh, x, z, cell, lod) {
    const n = mesh === this.full ? this.nFull++ : this.nHalf++;
    if (n >= MAX) return;
    mesh.geometry.attributes.aNode.array.set([x, z, cell, lod], n * 4);
  }

  select(x, z, size, lod) {
    if (!this.near(x, z, size, this.ranges[lod])) return false;
    this.box.min.set(x, this.hMin, z); this.box.max.set(x + size, this.hMax, z + size);
    if (!this.frustum.intersectsBox(this.box)) return true;
    const cell = size / PATCH;
    if (lod === 0 || !this.near(x, z, size, this.ranges[lod - 1])) { this.add(this.full, x, z, cell, lod); return true; }
    const h = size / 2;
    for (const [cx, cz] of [[x, z], [x + h, z], [x, z + h], [x + h, z + h]]) {
      if (!this.select(cx, cz, h, lod - 1)) this.add(this.half, cx, cz, cell, lod);
    }
    return true;
  }
}
