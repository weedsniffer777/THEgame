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
  anti: srgb(184, 216, 240),       // (twilight: the horizon opposite the sun)
};

// Shared atmosphere: the sky and the terrain use the same haze so distant mountains melt into the horizon.
export const fogUniforms = {
  uSunDir: { value: new THREE.Vector3() },
  uSkySun: { value: new THREE.Vector3(0, 1, 0) },   // (where the sun is DRAWN: lower than the light's at dawn and dusk; the light and the baked shadows stay put)
  uTwilight: { value: 0 },                          // (0 day / night .. 1 dawn or dusk: the sky's glow and its colours by direction)
  uFogColor: { value: SKY.haze },
  uSunGlow: { value: SKY.sun },
  uFogDensity: { value: WORLD.fogDensity },
  uFogFalloff: { value: WORLD.fogFalloff },
  uTint: { value: new THREE.Vector3(1, 1, 1) },   // (time of day: what the light does to every hazed surface, 1 at noon)
  uNight: { value: 0 },                           // (time of day: 0 day .. 1 night; the stars and the moon)
};

// Aerial perspective: air scatters blue far more than red (Rayleigh), so the haze thickens per colour channel.
// Near ridges darken toward blue, far ones fade into the pale horizon.
export const FOG_GLSL = /* glsl */`
uniform vec3 uSunDir; uniform vec3 uSkySun; uniform float uTwilight; uniform vec3 uFogColor; uniform vec3 uSunGlow;
uniform float uFogDensity; uniform float uFogFalloff; uniform vec3 uTint; uniform float uNight;
const vec3 RAYLEIGH = vec3(0.38, 0.62, 1.0);
vec3 fogTint(vec3 rd) { return mix(uFogColor, uSunGlow, pow(max(dot(rd, uSkySun), 0.0), 6.0) * (0.5 + 0.4 * uTwilight)); }
float fogDepth(vec3 ro, vec3 rd, float dist) {
  float b = uFogFalloff, a = uFogDensity * exp(-ro.y * b);
  return abs(rd.y) < 1e-4 ? a * dist : a * (1.0 - exp(-dist * rd.y * b)) / (rd.y * b);
}
vec3 applyFog(vec3 col, vec3 ro, vec3 p) {
  vec3 d = p - ro; float dist = length(d); vec3 rd = d / dist;
  vec3 t = exp(-fogDepth(ro, rd, dist) * RAYLEIGH);
  return col * uTint * t + fogTint(rd) * (1.0 - t);
}`;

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
const night = { zenith: [4, 8, 22], horizon: [16, 26, 52], haze: [14, 22, 44], glow: [110, 130, 190], anti: [16, 26, 52], tint: [0.11, 0.16, 0.3],
  sunCol: [150, 175, 255], sunK: 0.2, hemiSky: [60, 80, 140], hemiGround: [20, 24, 40], hemiK: 0.4, exposure: 1.7, night: 1, tw: 0, low: 0, lowEl: 4 };
const predawn = { zenith: [14, 22, 62], horizon: [120, 96, 128], haze: [74, 72, 112], glow: [255, 120, 80], anti: [58, 70, 130], tint: [0.5, 0.5, 0.62],
  sunCol: [255, 150, 110], sunK: 0.35, hemiSky: [90, 100, 160], hemiGround: [50, 45, 60], hemiK: 0.55, exposure: 1.5, night: 0.4, tw: 0.85, low: 1, lowEl: -5 };
const dawn = { zenith: [54, 92, 172], horizon: [255, 196, 150], haze: [232, 178, 154], glow: [255, 150, 80], anti: [176, 150, 198], tint: [1.0, 0.86, 0.76],
  sunCol: [255, 200, 150], sunK: 0.75, hemiSky: [170, 175, 205], hemiGround: [90, 72, 62], hemiK: 0.8, exposure: 1.3, night: 0, tw: 1, low: 1, lowEl: 4 };
const day = { zenith: [78, 150, 228], horizon: [184, 216, 240], haze: [168, 200, 232], glow: [255, 214, 160], anti: [184, 216, 240], tint: [1, 1, 1],
  sunCol: [255, 241, 220], sunK: 1, hemiSky: [156, 200, 240], hemiGround: [90, 84, 68], hemiK: 1, exposure: 1.25, night: 0, tw: 0, low: 0, lowEl: 4 };
const dusk = { zenith: [48, 82, 160], horizon: [255, 172, 104], haze: [230, 150, 112], glow: [255, 118, 48], anti: [190, 142, 176], tint: [1.0, 0.78, 0.64],
  sunCol: [255, 170, 110], sunK: 0.7, hemiSky: [150, 145, 190], hemiGround: [80, 62, 60], hemiK: 0.7, exposure: 1.3, night: 0, tw: 1, low: 1, lowEl: 3 };
const afterglow = { zenith: [22, 32, 84], horizon: [210, 98, 72], haze: [150, 92, 102], glow: [232, 82, 52], anti: [104, 90, 150], tint: [0.62, 0.5, 0.55],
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
  // (the drawn sun: the light's azimuth, its height pulled down toward the horizon by `low`)
  const L = fogUniforms.uSunDir.value, el = THREE.MathUtils.lerp(Math.asin(THREE.MathUtils.clamp(L.y, -1, 1)), k.lowEl * Math.PI / 180, k.low), hz = Math.hypot(L.x, L.z) || 1;
  fogUniforms.uSkySun.value.set(L.x / hz * Math.cos(el), Math.sin(el), L.z / hz * Math.cos(el));
  fogUniforms.uTwilight.value = k.tw; sRGB(SKY.anti, k.anti);
  return { sunColor: sRGB(new THREE.Color(), k.sunCol), sunK: k.sunK, hemiSky: sRGB(new THREE.Color(), k.hemiSky), hemiGround: sRGB(new THREE.Color(), k.hemiGround),
    hemiK: k.hemiK, exposure: k.exposure, night: k.night };
}
// 'HH:MM' for a slider's readout
export const clockText = (h) => { const m = Math.round(((h % 24) + 24) % 24 * 60) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };

export function createSky() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...fogUniforms, uZenith: { value: SKY.zenith }, uHorizon: { value: SKY.horizon }, uGround: { value: new THREE.Vector3(0.166, 0.17, 0.131) }, uAnti: { value: SKY.anti } },   // (uGround: the aerial photo's average, linear)
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uGround; uniform vec3 uAnti;
      varying vec3 vDir;
      ${FOG_GLSL}
      void main() {
        vec3 rd = normalize(vDir);
        // the round earth: from high up the horizon sits below eye level (by ~4.6 deg at 70,000 ft); the sky's
        // gradient and its haze band start from there
        const float R = 6371000.0;
        float H = max(cameraPosition.y - 1800.0, 50.0);              // (height above the valleys' general level)
        float dip = -sqrt(max(2.0 * H / R, 0.0));
        float up = max((rd.y - dip) / (1.0 - dip), 0.0);
        vec3 col = mix(uHorizon, uZenith, pow(up, 0.5));
        col = mix(col, uFogColor, exp(-up * 30.0) * 0.6);              // haze band right at the horizon
        // dawn and dusk: the sky isn't one colour all round. Low on the sun's side the glow burns (strongest in a band
        // just over the horizon, fading up through the zenith's blue); opposite it a cool pink-violet band rises
        // (the Earth's shadow); the sides are in between. Everything eases with the angle from the sun's bearing.
        if (uTwilight > 0.001) {
          vec2 h2 = normalize(rd.xz + vec2(1e-4)), s2 = normalize(uSkySun.xz + vec2(1e-4));
          float sa = dot(h2, s2) * 0.5 + 0.5;                          // 1 toward the sun .. 0 away from it
          float lowK = exp(-up * 4.5), band = exp(-up * 14.0);
          vec3 side = mix(uAnti, mix(uHorizon, uSunGlow, 0.55), smoothstep(0.0, 1.0, sa));
          col = mix(col, side, uTwilight * lowK * 0.92);
          col += uSunGlow * pow(sa, 3.0) * band * 0.45 * uTwilight;     // the burning rim along the sun's side
          col = mix(col, uAnti * 0.9, uTwilight * pow(1.0 - sa, 2.0) * exp(-up * 7.0) * 0.18);
        }
        // below it (past where the terrain is drawn): distant land on a sphere, seen through the haze along the real
        // path to it, so the drawn terrain's edge fades into land of its own colour, and the horizon into haze
        float bq = (R + H) * rd.y, dq = bq * bq - (2.0 * R * H + H * H);
        if (dq > 0.0 && bq < 0.0) {
          float t = -bq - sqrt(dq);
          vec3 lit = uGround * uTint * (0.45 + 1.4 * max(uSunDir.y, 0.0));    // (lit like the terrain: measured against it at the drawn edge)
          // (the haze along a path that comes down H over t: as a straight ray at that slope)
          vec3 rd2 = normalize(vec3(rd.x, -H / t, rd.z));
          vec3 tr = exp(-fogDepth(cameraPosition, rd2, t) * RAYLEIGH);
          col = lit * tr + fogTint(rd) * (1.0 - tr);
        } else if (rd.y < dip + 0.002) {
          col = mix(col, uFogColor, 0.6);
        }
        // the sun: drawn about 3x its real 0.53 deg (a real-size disc reads as a dot on screen, games do the same),
        // with a bright glare that stands in for camera bloom and a soft forward-scattering glow around it
        float cs = dot(rd, uSkySun);
        float c = cs;
        float ang = acos(clamp(c, -1.0, 1.0));
        float day = 1.0 - uNight;
        float seen = smoothstep(dip - 0.004, dip + 0.006, rd.y);   // (a sun below the horizon isn't drawn over the land)
        float disc = (1.0 - smoothstep(1.75, 1.9, degrees(ang))) * day * seen;
        // warm light added around the sun (yellow-white, low in blue, so it never turns the blue sky violet)
        vec3 warm = mix(vec3(1.0, 0.82, 0.55), vec3(1.0, 0.5, 0.22), uTwilight);
        col += warm * (exp(-ang * 14.0) * 1.5 + exp(-ang * 4.0) * 0.3 + pow(max(c, 0.0), 3.0) * 0.12) * day * mix(1.0, seen, 0.85);
        // night: stars (sparse points that twinkle, none near or below the horizon) and the moon where the sun stands
        float moon = 0.0;
        if (uNight > 0.01) {
          vec3 sp = rd * 140.0, ic = floor(sp), fc = fract(sp) - 0.5;
          vec3 hs = fract(sin(vec3(dot(ic, vec3(12.9898, 78.233, 37.719)), dot(ic, vec3(63.7264, 10.873, 98.133)), dot(ic, vec3(94.673, 45.164, 7.331)))) * 43758.5453);
          float star = step(0.965, hs.x) * smoothstep(0.22, 0.0, length(fc.xy + (hs.yz - 0.5) * 0.6)) * (0.3 + 0.7 * hs.y);
          vec3 sp2 = rd * 52.0, ic2 = floor(sp2), fc2 = fract(sp2) - 0.5;
          vec3 h2 = fract(sin(vec3(dot(ic2, vec3(12.9898, 78.233, 37.719)), dot(ic2, vec3(63.7264, 10.873, 98.133)), dot(ic2, vec3(94.673, 45.164, 7.331)))) * 43758.5453);
          float big = step(0.985, h2.x) * smoothstep(0.2, 0.0, length(fc2.xy + (h2.yz - 0.5) * 0.5));
          float band = exp(-pow(dot(rd, normalize(vec3(0.3, 0.8, -0.5))) * 4.0, 2.0)) * 0.05;   // a faint band of the Milky Way
          float vis = smoothstep(0.02, 0.2, rd.y - dip) * (1.0 - smoothstep(0.0, 1.2, exp(-ang * 2.2)));
          col += (vec3(0.8, 0.88, 1.0) * (star * 0.8 + big * 1.4) + vec3(0.5, 0.58, 0.8) * band) * vis * uNight;
          // the moon: a pale disc with soft grey seas, a cool glow round it
          float md = degrees(ang);
          vec3 ax = normalize(cross(uSunDir, vec3(0.0, 1.0, 0.0))), ay = cross(ax, uSunDir);
          vec2 mp = vec2(dot(rd, ax), dot(rd, ay)) * 28.0;
          float seas = 0.78 + 0.22 * sin(mp.x * 2.1 + 1.3) * sin(mp.y * 2.7 - 0.4) + 0.1 * sin(mp.x * 5.0 + mp.y * 3.0);
          moon = (1.0 - smoothstep(1.55, 1.7, md)) * smoothstep(0.6, 0.95, uNight);
          float ang0 = acos(clamp(dot(rd, uSunDir), -1.0, 1.0));
          col += vec3(0.45, 0.55, 0.85) * (exp(-ang0 * 9.0) * 0.5 + exp(-ang0 * 2.5) * 0.06) * smoothstep(0.6, 0.95, uNight);
          col = mix(col, vec3(0.92, 0.94, 1.0) * seas * 1.3, moon);
        }
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        // the disc itself: pure white, written after tone mapping so nothing can grey it
        gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0), disc);   // (the moon is tone-mapped like the rest: its own seas show)
      }`,
    side: THREE.BackSide, depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1000, 64, 32), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}
