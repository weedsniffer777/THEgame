import * as THREE from 'three';
import { WORLD } from '../config.js';

// Shared haze: the sky and the terrain use the same fog so distant mountains melt into the horizon.
// Colours picked from the reference screenshots (converted from sRGB to linear).
const srgb = (r, g, b) => new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
export const SKY = {
  zenith: srgb(78, 150, 228),
  horizon: srgb(184, 216, 240),
  haze: srgb(168, 200, 232),       // light scattered into the view by the air (distant ridges go toward this)
  sun: srgb(255, 214, 160),
  anti: srgb(184, 216, 240),       // (twilight: the low pink band opposite the sun)
  cool: srgb(168, 200, 232),       // (twilight: the haze and the low sky on the side away from the sun)
};

// Shared atmosphere: the sky and the terrain use the same haze so distant mountains melt into the horizon.
export const fogUniforms = {
  uSunDir: { value: new THREE.Vector3() },
  uSkySun: { value: new THREE.Vector3(0, 1, 0) },   // (where the sun is DRAWN: lower than the light's at dawn and dusk; the light and the baked shadows stay put)
  uSeaZ: { value: 1e9 },                            // (a map with an open sea: from which z on it is; none: 1e9)
  uTwilight: { value: 0 },                          // (0 day / night .. 1 dawn or dusk: the sky's glow and its colours by direction)
  uFogColor: { value: SKY.haze },
  uSunGlow: { value: SKY.sun },
  uFogCool: { value: SKY.cool },
  uFogDensity: { value: WORLD.fogDensity },
  uFogFalloff: { value: WORLD.fogFalloff },
  uTint: { value: new THREE.Vector3(1, 1, 1) },   // (time of day: what the light does to every hazed surface, 1 at noon)
  uNight: { value: 0 },                           // (time of day: 0 day .. 1 night; the stars and the moon)
  uSkyH: { value: SKY.horizon }, uSkyZ: { value: SKY.zenith },   // (the sky's own colours: what water reflects)
};

// Aerial perspective: air scatters blue far more than red (Rayleigh), so the haze thickens per colour channel.
// Near ridges darken toward blue, far ones fade into the pale horizon.
export const FOG_GLSL = /* glsl */`
uniform vec3 uSunDir; uniform vec3 uSkySun; uniform float uTwilight; uniform vec3 uFogColor; uniform vec3 uFogCool; uniform vec3 uSunGlow;
uniform float uFogDensity; uniform float uFogFalloff; uniform vec3 uTint; uniform float uNight; uniform vec3 uSkyH; uniform vec3 uSkyZ; uniform float uSeaZ;
#define RAYLEIGH mix(vec3(0.38, 0.62, 1.0), vec3(0.62, 0.66, 0.72), uNight)   // (by night hardly any colour to it: far ridges stay grey-blue, never brown)
// dawn and dusk: how warm it is that way: 1 toward the sun's bearing, 0 away from it (straight up or down in between);
// 1 all round by day and by night
float warmSide(vec3 rd) {
  float l = length(rd.xz);
  float s = dot(rd.xz / max(l, 1e-4), normalize(uSkySun.xz + vec2(1e-4))) * 0.5 + 0.5;
  return mix(1.0, mix(0.45, smoothstep(0.22, 0.95, clamp(s, 0.0, 1.0)), smoothstep(0.0, 0.6, l)), uTwilight);
}
vec3 fogTint(vec3 rd) { return mix(mix(uFogCool, uFogColor, warmSide(rd)), uSunGlow, pow(max(dot(rd, uSkySun), 0.0), 6.0) * (0.5 + 0.4 * uTwilight)); }
// the warm light round the drawn sun: a bright corona close in, a wide soft glow, the forward-scattering haze over a big
// part of that side of the sky (yellow-white, low in blue, so it never turns the blue sky violet)
vec3 sunWarm(vec3 rd) {
  float c = dot(rd, uSkySun), ang = sqrt(max(2.0 - 2.0 * c, 0.0)), m = max(c, 0.0), wide = m * m * m;   // (ang: the chord, near enough the angle itself)
  return mix(vec3(1.0, 0.82, 0.55), vec3(1.0, 0.5, 0.22), uTwilight)
    * mix(exp(-ang * 14.0) * 1.5 + exp(-ang * 4.0) * 0.3 + wide * 0.12, exp(-ang * 11.0) * 2.2 + exp(-ang * 3.2) * 0.45 + wide * 0.14, uTwilight) * (1.0 - uNight);
}
// the sky's gradient that way, up: 0 at the horizon .. 1 overhead (no sun, no clouds): the sky itself, the haze and what
// water mirrors all take it from here
vec3 skyCol(vec3 rd, float up) {
  float ws = warmSide(rd);                                     // (dawn and dusk: 1 on the sun's side, 0 opposite; else 1)
  vec3 c = mix(mix(uFogCool * 1.12, uSkyH, ws), uSkyZ, pow(up, mix(0.62, mix(0.5, 0.36, uTwilight), ws)));
  c = mix(c, mix(uFogCool, uFogColor, ws), exp(-up * 30.0) * 0.6);              // haze band right at the horizon
  // dawn and dusk: the sky isn't one colour all round. Low on the sun's side the glow burns (strongest in a band just over
  // the horizon, fading up through the zenith's blue); the other side stays a cool grey-blue; the sides are in between
  if (uTwilight > 0.001) {
    float sa = clamp(dot(normalize(rd.xz + vec2(1e-4)), normalize(uSkySun.xz + vec2(1e-4))) * 0.5 + 0.5, 0.0, 1.0);   // 1 toward the sun .. 0 away from it (clamped: a hair below 0 straight away from it makes pow() NaN on real GPUs)
    c = mix(c, mix(uSkyH, uSunGlow, 0.55), uTwilight * exp(-up * 7.0) * 0.92 * ws);   // (the glow: the sun's side only)
    c += uSunGlow * pow(sa, 3.0) * exp(-up * 14.0) * 0.45 * uTwilight;     // the burning rim along the sun's side
  }
  return c;
}
// what the far distance under the horizon ends in, a clear step darker than the sky over it, so the horizon is a real, crisp
// line at any hour. Land: the low sky's colour through the air, a shade deeper. The sea: its own dark water mirroring the sky a
// little way up, with the sun's road (the moon's) on it, never the sky's glow itself
// (both are skyCol at a set height, 0.02 and 0.16 up, its powers and falloffs worked out beforehand: they run for every far pixel)
float sunSide(vec3 rd) { float s = clamp(dot(rd.xz, uSkySun.xz) / max(length(rd.xz) * length(uSkySun.xz), 1e-4) * 0.5 + 0.5, 0.0, 1.0); return s; }
vec3 farLand(vec3 rd, vec3 tint, float ws) {
  vec3 c = mix(mix(mix(uFogCool * 1.12, uSkyH, ws), uSkyZ, 0.09 + 0.1 * uTwilight * ws), mix(uFogCool, uFogColor, ws), 0.33);
  if (uTwilight > 0.001) { float s = sunSide(rd); c = mix(c, mix(uSkyH, uSunGlow, 0.55), uTwilight * 0.8 * ws) + uSunGlow * (s * s * s * 0.34 * uTwilight); }
  return mix(c, tint, 0.35) * vec3(0.80, 0.84, 0.90);
}
vec3 farSea(vec3 rd, float ws) {
  vec3 c = mix(mix(uFogCool * 1.12, uSkyH, ws), uSkyZ, 0.32 + 0.2 * uTwilight * ws);
  float s = sunSide(rd), a = 2.0 - 2.0 * s;
  if (uTwilight > 0.001) c = mix(c, mix(uSkyH, uSunGlow, 0.55), uTwilight * 0.3 * ws) + uSunGlow * (s * s * s * 0.048 * uTwilight);
  vec3 sk = c; float s6 = s * s * s; s6 *= s6;
  c = mix(vec3(dot(c, vec3(0.3, 0.55, 0.15))), c, 0.8) * mix(vec3(0.50, 0.59, 0.68), vec3(0.465, 0.55, 0.67), uTwilight) + vec3(0.004, 0.014, 0.034) * uTwilight * (1.0 - uNight);
  c += uSunGlow * (s6 * 0.10 * uTwilight);                       // (the sun's side as warm as the water in front of it)
  // (its last few pixels ease toward the sky over them: a soft edge, never a dark line drawn along it)
  c = mix(c, sk, 0.38 * exp(min(rd.y + sqrt(max(cameraPosition.y - 1800.0, 50.0) / 3185500.0), 0.0) * 130.0));
  if (a < 0.2) c += mix(mix(vec3(1.0, 0.95, 0.85) * 0.10, vec3(1.0, 0.66, 0.36) * 0.62, uTwilight), vec3(0.03, 0.036, 0.048), uNight) * (exp(-a * 700.0) + 0.12 * exp(-a * 60.0));   // (its road of light)
  return c;
}
// the haze's colour, by how much gets through it: near ridges the air's own, the far distance as above (sea: 1 over open water)
vec3 hazeAt(vec3 rd, vec3 t, float sea, float ws) {
  float k = smoothstep(0.3, 0.96, 1.0 - t.g), q = max(dot(rd, uSkySun), 0.0); q *= q * q;
  vec3 c = mix(mix(uFogCool, uFogColor, ws), uSunGlow, q * q * (0.5 + 0.4 * uTwilight));   // (fogTint)
  if (sea > 0.0) { vec3 w = farSea(rd, ws); c = mix(c, mix(w, c, 0.08 * (1.0 - k)), sea); if (sea > 0.999) return c; }
  return k > 0.0 ? mix(c, farLand(rd, c, ws), k * (1.0 - sea)) : c;
}
float fogDepth(vec3 ro, vec3 rd, float dist) {
  float b = uFogFalloff, a = uFogDensity * exp(-ro.y * b);
  return abs(rd.y) < 1e-4 ? a * dist : a * (1.0 - exp(-dist * rd.y * b)) / (rd.y * b);
}
vec3 applyHaze(vec3 col, vec3 ro, vec3 p, float sea) {
  vec3 d = p - ro; float dist = length(d); vec3 rd = d / dist;
  vec3 t = exp(-fogDepth(ro, rd, dist) * RAYLEIGH);
  // (the ground's light the same: less orange looking away from the sun)
  float ws = warmSide(rd);
  vec3 tint = mix(mix(uTint, vec3(dot(uTint, vec3(0.3, 0.55, 0.15))) * vec3(0.95, 0.99, 1.08), 0.6), uTint, ws);
  return col * tint * t + hazeAt(rd, t, sea, ws) * (1.0 - t);
}
vec3 applyFog(vec3 col, vec3 ro, vec3 p) { return applyHaze(col, ro, p, 0.0); }`;

export function setSun() {
  const az = WORLD.sunAzimuth * Math.PI / 180, el = WORLD.sunElevation * Math.PI / 180;
  fogUniforms.uSunDir.value.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
  fogUniforms.uFogDensity.value = WORLD.fogDensity;
  fogUniforms.uFogFalloff.value = WORLD.fogFalloff;
  return fogUniforms.uSunDir.value;
}

// ---- Time of day ----------------------------------------------------------------------------------------------
// The sun never moves (the aerial photos' shadows are baked in, so the light keeps its direction): the hour changes the
// colours (sky, haze, the tint every hazed surface takes, the lights, the exposure), and at night the moon stands where
// the sun does, with stars. setTimeOfDay(hour) once per run, before the first frame (the environment map is captured
// from the sky as it is then). 12 is the noon the game was tuned at.
// (each key: the colours, the light, `anti` the horizon opposite the sun and `tw` how much of a twilight it is; `low` /
// `lowEl`: how far the DRAWN sun is pulled down toward `lowEl` degrees, 0 = where the light really is)
const night = { zenith: [3, 5, 14], horizon: [27, 38, 60], haze: [22, 31, 49], glow: [120, 138, 176], anti: [27, 38, 60], cool: [22, 31, 49], tint: [0.125, 0.15, 0.2],
  sunCol: [186, 204, 255], sunK: 0.26, hemiSky: [56, 72, 108], hemiGround: [20, 23, 32], hemiK: 0.38, exposure: 1.7, night: 1, tw: 0, low: 0, lowEl: 4 };
const predawn = { zenith: [14, 22, 62], horizon: [120, 96, 128], haze: [74, 72, 112], glow: [255, 120, 80], anti: [58, 70, 130], cool: [48, 60, 104], tint: [0.5, 0.5, 0.62],
  sunCol: [255, 150, 110], sunK: 0.35, hemiSky: [90, 100, 160], hemiGround: [50, 45, 60], hemiK: 0.55, exposure: 1.5, night: 0.4, tw: 0.85, low: 1, lowEl: -5 };
const dawn = { zenith: [70, 108, 168], horizon: [255, 208, 164], haze: [230, 190, 166], glow: [255, 166, 96], anti: [222, 184, 192], cool: [158, 178, 204], tint: [1.0, 0.86, 0.76],
  sunCol: [255, 200, 150], sunK: 0.75, hemiSky: [170, 175, 205], hemiGround: [90, 72, 62], hemiK: 0.8, exposure: 1.3, night: 0, tw: 1, low: 1, lowEl: 4 };
const day = { zenith: [78, 150, 228], horizon: [184, 216, 240], haze: [168, 200, 232], glow: [255, 214, 160], anti: [184, 216, 240], cool: [168, 200, 232], tint: [1, 1, 1],
  sunCol: [255, 241, 220], sunK: 1, hemiSky: [156, 200, 240], hemiGround: [90, 84, 68], hemiK: 1, exposure: 1.25, night: 0, tw: 0, low: 0, lowEl: 4 };
const dusk = { zenith: [58, 90, 154], horizon: [255, 172, 104], haze: [230, 150, 112], glow: [255, 118, 48], anti: [216, 170, 180], cool: [146, 160, 192], tint: [1.0, 0.78, 0.64],
  sunCol: [255, 170, 110], sunK: 0.7, hemiSky: [150, 145, 190], hemiGround: [80, 62, 60], hemiK: 0.7, exposure: 1.3, night: 0, tw: 1, low: 1, lowEl: 3 };
const afterglow = { zenith: [22, 32, 84], horizon: [210, 98, 72], haze: [150, 92, 102], glow: [232, 82, 52], anti: [104, 90, 150], cool: [70, 76, 124], tint: [0.62, 0.5, 0.55],
  sunCol: [220, 120, 100], sunK: 0.3, hemiSky: [90, 95, 150], hemiGround: [50, 42, 52], hemiK: 0.5, exposure: 1.55, night: 0.2, tw: 1, low: 1, lowEl: -3 };
const KEYS = [[0, night], [4.6, night], [5.5, predawn], [6.3, dawn], [8.5, day], [15.5, day], [18, dusk], [19, afterglow], [20.2, night], [24, night]];
const mixV = (a, b, t) => Array.isArray(a) ? a.map((v, i) => v + (b[i] - v) * t) : a + (b - a) * t;
export function skyAt(hour) {
  const h = ((hour % 24) + 24) % 24;
  let i = 0; while (i < KEYS.length - 2 && h > KEYS[i + 1][0]) i++;
  const [h0, a] = KEYS[i], [h1, b] = KEYS[i + 1], t0 = Math.min(Math.max((h - h0) / (h1 - h0), 0), 1), t = t0 * t0 * (3 - 2 * t0);
  const o = {}; for (const k of Object.keys(a)) o[k] = mixV(a[k], b[k], t);
  return o;
}
const sRGB = (c, v) => c.setRGB(v[0] / 255, v[1] / 255, v[2] / 255, THREE.SRGBColorSpace);
export function setTimeOfDay(hour) {
  const k = skyAt(hour);
  sRGB(SKY.zenith, k.zenith); sRGB(SKY.horizon, k.horizon); sRGB(SKY.haze, k.haze); sRGB(SKY.sun, k.glow);
  fogUniforms.uTint.value.set(k.tint[0], k.tint[1], k.tint[2]);
  fogUniforms.uNight.value = k.night;
  if (k.night > 0.01) loadNight();
  // (the drawn sun: the light's azimuth, its height pulled down toward the horizon by `low`)
  const L = fogUniforms.uSunDir.value, el = THREE.MathUtils.lerp(Math.asin(THREE.MathUtils.clamp(L.y, -1, 1)), k.lowEl * Math.PI / 180, k.low), hz = Math.hypot(L.x, L.z) || 1;
  fogUniforms.uSkySun.value.set(L.x / hz * Math.cos(el), Math.sin(el), L.z / hz * Math.cos(el));
  fogUniforms.uTwilight.value = k.tw; sRGB(SKY.anti, k.anti); sRGB(SKY.cool, k.cool);
  return { sunColor: sRGB(new THREE.Color(), k.sunCol), sunK: k.sunK, hemiSky: sRGB(new THREE.Color(), k.hemiSky), hemiGround: sRGB(new THREE.Color(), k.hemiGround),
    hemiK: k.hemiK, exposure: k.exposure, night: k.night };
}
// 'HH:MM' for a slider's readout
export const clockText = (h) => { const m = Math.round(((h % 24) + 24) % 24 * 60) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };

// the night sky's pictures (public/textures/sky: CREDITS.md): the Milky Way panorama (ESO/S. Brunier, CC BY 4.0, in
// galactic coordinates, equirectangular) and the moon's colour map (Solar System Scope, CC BY 4.0); only fetched once a
// run is set at an hour with any night in it
const NIGHT_TEX = { milky: { value: null }, moon: { value: null }, has: { value: 0 } };
let nightLoading = false;
function loadNight() {
  if (nightLoading) return; nightLoading = true;
  const L = new THREE.TextureLoader(); let n = 0;
  const done = () => { if (++n === 2) NIGHT_TEX.has.value = 1; };
  L.load('textures/sky/milkyway.jpg', (t) => { t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.wrapS = THREE.RepeatWrapping; NIGHT_TEX.milky.value = t; done(); });
  L.load('textures/sky/moon.jpg', (t) => { t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; NIGHT_TEX.moon.value = t; done(); });
}
// faint high cloud (wispy cirrus, day and dusk): a tileable value-noise texture made once in code, sampled stretched
let cirrusTex = null;
function cirrus() {
  if (cirrusTex) return cirrusTex;
  const N = 256, d = new Uint8Array(N * N * 4);
  const rnd = (i, j, o) => { const x = Math.sin(i * 127.1 + j * 311.7 + o * 74.7) * 43758.5453; return x - Math.floor(x); };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let v = 0, a = 0.5, tot = 0;
    for (let o = 0; o < 5; o++) {
      const P = 4 << o, fx = x / N * P, fy = y / N * P, i = Math.floor(fx), j = Math.floor(fy), u = fx - i, w = fy - j;
      const su = u * u * (3 - 2 * u), sw = w * w * (3 - 2 * w);
      const c00 = rnd(i % P, j % P, o), c10 = rnd((i + 1) % P, j % P, o), c01 = rnd(i % P, (j + 1) % P, o), c11 = rnd((i + 1) % P, (j + 1) % P, o);
      v += a * (c00 + (c10 - c00) * su + (c01 - c00) * sw + (c00 - c10 - c01 + c11) * su * sw); tot += a; a *= 0.55;
    }
    const k = (y * N + x) * 4; d[k] = d[k + 1] = d[k + 2] = Math.round(v / tot * 255); d[k + 3] = 255;
  }
  cirrusTex = new THREE.DataTexture(d, N, N); cirrusTex.wrapS = cirrusTex.wrapT = THREE.RepeatWrapping;
  cirrusTex.magFilter = THREE.LinearFilter; cirrusTex.minFilter = THREE.LinearMipmapLinearFilter; cirrusTex.generateMipmaps = true; cirrusTex.needsUpdate = true;
  return cirrusTex;
}

export const OPEN_SKY = { value: 0 };
export function createSky() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...fogUniforms, uZenith: { value: SKY.zenith }, uHorizon: { value: SKY.horizon }, uGround: { value: new THREE.Vector3(0.166, 0.17, 0.131) }, uAnti: { value: SKY.anti },   // (uGround: the aerial photo's average, linear)
      uMilky: NIGHT_TEX.milky, uMoon: NIGHT_TEX.moon, uHasNight: NIGHT_TEX.has, uCirrus: { value: cirrus() }, uOpen: OPEN_SKY },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uGround; uniform vec3 uAnti;
      uniform sampler2D uMilky; uniform sampler2D uMoon; uniform float uHasNight; uniform sampler2D uCirrus; uniform float uOpen;
      varying vec3 vDir;
      ${FOG_GLSL}
      void main() {
        vec3 rd = normalize(vDir);
        // the round earth: from high up the horizon sits below eye level (by ~4.6 deg at 70,000 ft); the sky's
        // gradient and its haze band start from there
        const float R = 6371000.0;
        float H = max(cameraPosition.y - 1800.0, 50.0);              // (height above the valleys' general level)
        float dip = -sqrt(max(2.0 * H / R, 0.0));
        if (uOpen > 0.5) { float q = rd.y - dip; rd.y = dip + 0.02 + 0.5 * (q + sqrt(q * q + 0.01)); }   // (no ground at all, the scene editor's 'Sky only': no horizon line, the haze simply carries on down)
        float up = max((rd.y - dip) / (1.0 - dip), 0.0);
        vec3 col = skyCol(rd, up);
        if (uTwilight > 0.001) {
          vec2 h2 = normalize(rd.xz + vec2(1e-4)), s2 = normalize(uSkySun.xz + vec2(1e-4));
          float sa = clamp(dot(h2, s2) * 0.5 + 0.5, 0.0, 1.0);
          // opposite: the sky stays blue, a soft pink band lying low over a grey-blue foot (the Earth's shadow)
          float pk = (up - 0.10) / 0.055, pink = exp(-pk * pk);         // (never pow(x, 2.0): x is negative here, and real cards give NaN for that: a flat orange strip over the horizon)
          col = mix(col, uAnti, uTwilight * pow(1.0 - sa, 1.3) * pink * 0.42);
        }
        // faint high cloud: thin streaky wisps on a high layer (seen flattened toward the horizon), white by day, lit
        // by the glow on the sun's side at dawn and dusk, barely there under the moon
        if (up > 0.0) {
          vec2 pc = rd.xz / max(rd.y - dip, 0.04) * 0.055 + vec2(0.31, 0.17);
          mat2 rot = mat2(0.86, 0.5, -0.5, 0.86);
          vec2 q = rot * pc;
          float n1 = texture2D(uCirrus, vec2(q.x * 0.35, q.y * 2.2)).r;
          float n2 = texture2D(uCirrus, vec2(q.x * 0.9 + 0.37, q.y * 4.5 - 0.21)).r;
          float n3 = texture2D(uCirrus, pc * 0.6 + 0.5).r;
          float wisp = smoothstep(0.5, 0.66, n1 * 0.65 + n2 * 0.35) * smoothstep(0.42, 0.6, n3);
          float fade = smoothstep(0.0, 0.12, up) * (1.0 - 0.5 * smoothstep(0.4, 1.0, up));
          vec2 h2c = normalize(rd.xz + vec2(1e-4)), s2c = normalize(uSkySun.xz + vec2(1e-4));
          float sac = clamp(dot(h2c, s2c) * 0.5 + 0.5, 0.0, 1.0);
          vec3 cc = mix(vec3(1.0, 0.99, 0.97), mix(uAnti * 1.15, uSunGlow * 1.5, pow(sac, 1.5)), uTwilight);
          float amt = wisp * fade * mix(mix(0.2, 0.3, uTwilight), 0.04, uNight);
          col = mix(col, cc * mix(1.0, 0.25, uNight), amt);
        }
        // below it (past where the terrain is drawn): distant land on a sphere, seen through the haze along the real
        // path to it, so the drawn terrain's edge fades into land of its own colour, and the horizon into haze
        float land = 0.0, bq = (R + H) * rd.y, dq = bq * bq - (2.0 * R * H + H * H);
        if (dq > 0.0 && bq < 0.0) {
          float t = -bq - sqrt(dq);
          vec3 lit = uGround * uTint * (0.45 + 1.4 * max(uSunDir.y, 0.0));    // (lit like the terrain: measured against it at the drawn edge)
          // (the haze along a path that comes down H over t: as a straight ray at that slope)
          vec3 rd2 = normalize(vec3(rd.x, -H / t, rd.z));
          vec3 tr = exp(-fogDepth(cameraPosition, rd2, t) * RAYLEIGH);
          // (the open sea past a coast map's south edge: uSeaZ)
          float sea = step(uSeaZ, cameraPosition.z + rd.z * t);
          float ws = warmSide(rd);
          col = sea > 0.5 ? farSea(rd, ws) : lit * tr + hazeAt(rd, tr, 0.0, ws) * (1.0 - tr);
          land = 1.0;
        }
        // the sun: drawn about 3x its real 0.53 deg (a real-size disc reads as a dot on screen, games do the same),
        // with a bright glare that stands in for camera bloom and a soft forward-scattering glow around it
        float cs = dot(rd, uSkySun);
        float c = cs;
        float ang = acos(clamp(c, -1.0, 1.0));
        float day = 1.0 - uNight;
        float seen = smoothstep(dip - 0.004, dip + 0.006, rd.y);   // (a sun below the horizon isn't drawn over the land)
        float discR = mix(2.0, 2.9, uTwilight);                       // (bigger low down, as the eye sees it)
        float disc = (1.0 - smoothstep(discR - 0.12, discR + 0.06, degrees(ang))) * day * seen;
        // (its warm light, sunWarm: over the land the haze carries it already)
        col += sunWarm(rd) * (1.0 - land);
        float glare = exp(-max(degrees(ang) - discR, 0.0) * 0.55) * day * mix(0.35, 1.0, seen);   // (after tone mapping: the disc's edge blooms)
        // night: stars (sparse points that twinkle, none near or below the horizon) and the moon where the sun stands
        float moon = 0.0;
        if (uNight > 0.01) {
          // stars: a round point in some cells of a grid over the sky, most of them faint, a few bright, each its own
          // tint from ember to ice; fading into the haze near the horizon and washed out round the moon
          vec3 st = vec3(0.0);
          for (int k = 0; k < 2; k++) {
            float gs = k == 0 ? 120.0 : 42.0;
            vec3 sp = rd * gs, ic = floor(sp), fc = fract(sp) - 0.5;
            vec3 hs = fract(sin(vec3(dot(ic, vec3(12.9898, 78.233, 37.719)), dot(ic, vec3(63.7264, 10.873, 98.133)), dot(ic, vec3(94.673, 45.164, 7.331))) + float(k) * 17.0) * 43758.5453);
            float dd = length(fc + (hs - 0.5) * 0.5) / gs * 1000.0;                            // (thousandths of a radian off it)
            float mag = pow(hs.y, 5.0);
            float lit = step(k == 0 ? 0.90 : 0.955, hs.x) * (k == 0 ? 0.2 + 0.9 * mag : 0.55 + 1.8 * mag);
            st += mix(vec3(1.0, 0.86, 0.72), vec3(0.78, 0.87, 1.0), smoothstep(0.1, 0.6, hs.z)) * lit * smoothstep(k == 0 ? 1.7 : 2.4, 0.3, dd);
          }
          float vis = smoothstep(0.015, 0.3, rd.y - dip);
          float ang0 = acos(clamp(dot(rd, uSunDir), -1.0, 1.0)), full = smoothstep(0.6, 0.95, uNight);
          float wash = 1.0 - 0.9 * exp(-ang0 * 3.2) * full;
          // the Milky Way: the real sky's panorama (galactic coordinates), turned so its band arcs across ours; soft and
          // nearly colourless, as the eye sees it, never a photograph
          vec3 g = mat3(-0.382, 0.032, 0.924, -0.882, 0.287, -0.375, -0.277, -0.958, -0.081) * rd;   // (its bright core low in the west, the band arcing high over the south)
          vec2 guv = vec2(atan(g.x, abs(g.z) < 1e-5 ? -1e-5 : -g.z) / 6.2831853 + 0.5, asin(clamp(g.y, -1.0, 1.0)) / 3.1415927 + 0.5);
          vec3 mw = max(min(textureLod(uMilky, guv, 2.2).rgb, textureLod(uMilky, guv, 5.0).rgb * 1.7) - 0.012, 0.0) * uHasNight;   // (the min: its own bright stars, blurred to blobs, taken out)
          mw = mix(vec3(dot(mw, vec3(0.3, 0.5, 0.2))), mw, 0.3) * vec3(0.86, 0.95, 1.15);
          col += (st * 0.75 + mw * 0.24) * vis * wash * uNight;
          // the moon: a real moon's face (full: it stands where the light comes from), brilliant, its seas only just
          // showing; round it a tight bright ring of light, then a glow so wide and faint it has no edge
          float md = degrees(ang0), MR = 0.95;
          vec3 ax = normalize(cross(uSunDir, vec3(0.0, 1.0, 0.0))), ay = cross(ax, uSunDir);
          vec2 mp = vec2(dot(rd, ax), dot(rd, ay)) / sin(radians(MR));
          float mr2 = dot(mp, mp), mz = sqrt(max(1.0 - mr2, 0.0));
          vec2 muv = vec2(atan(mp.x, max(mz, 1e-4)) / 6.2831853 + 0.5, asin(clamp(mp.y, -1.0, 1.0)) / 3.1415927 + 0.5);
          vec3 face = mix(vec3(0.8), textureLod(uMoon, muv, 0.0).rgb, uHasNight);
          face = mix(vec3(0.62), face, 0.75) * (0.82 + 0.18 * mz);
          moon = (1.0 - smoothstep(MR - 0.05, MR + 0.03, md)) * full;
          float off = max(md - MR, 0.0);
          col += (vec3(0.62, 0.72, 0.95) * (0.30 * exp(-off * 1.5) + 0.055 * exp(-off * 0.32)) + vec3(0.30, 0.40, 0.62) * 0.05 * exp(-off * 0.055)) * full * (1.0 - moon);
          col = mix(col, face * vec3(1.0, 0.985, 0.95) * 2.6, moon);
        }
        // (never a NaN: one bad pixel captured into the shelter's reflection map spreads through all of it and turns
        // every shiny surface black)
        if (any(isnan(col)) || any(isinf(col))) col = uHorizon;
        gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        // the disc itself: pure white, written after tone mapping so nothing can grey it
        gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0), disc);   // (the moon is tone-mapped like the rest: its own seas show)
        gl_FragColor.rgb += mix(vec3(1.0, 0.92, 0.78), vec3(1.0, 0.7, 0.42), uTwilight) * glare * mix(0.12, 0.32, uTwilight) * (1.0 - disc);
      }`,
    side: THREE.BackSide, depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1000, 64, 32), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}
