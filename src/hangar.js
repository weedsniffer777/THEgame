import { onEnd } from './realm.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';

// An aircraft shelter, inside only (the lobby's setting): a half-round corrugated steel arch on steel I-beam ribs over a
// floor of concrete slabs, a concrete back wall with a steel door, and across the front two big steel blast doors:
// shut (a sliver of daylight down the seam between them), or open (slid away behind the front wall, daylight pouring
// in, the outside washed out so it can barely be seen). Lit by caged lamps on the walls and a few hanging lamps.
// Textures: CC0 photo materials (ambientCG, see CREDITS.md) in public/textures/hangar/.
// Model space: +Z toward the doors, +Y up, floor at y = 0, centred on x = 0.
const R = 13, W = R, H = R, L = 44;              // radius (half-width at the floor, height), length (a fighter with plenty of room round it)
const RIB = 2.6;                                 // spacing of the arch ribs
const SEG = 72;                                  // segments round the arch

// the arch's profile, a half circle: from the floor on the right (t = 0) over the top to the left (t = 1)
function profile(t, inset = 0) {
  const a = Math.PI * t;
  return new THREE.Vector2(Math.cos(a) * (R - inset), Math.sin(a) * (R - inset));
}

let cache = null;
function textures() {
  if (cache) return cache;
  const ld = new THREE.TextureLoader(), get = (f, srgb) => {
    const t = ld.load('textures/hangar/' + f); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const set = (n) => ({ map: get(n + '_color.jpg', true), normalMap: get(n + '_normal.jpg'), roughnessMap: get(n + '_rough.jpg') });
  cache = { corrugated: set('corrugated'), plates: set('plates'), floor: set('floor'), wall: set('wall') };
  return cache;
}
// a material from a texture set, repeated every `size` metres (UVs below are in metres)
function material(set, size, opts = {}) {
  const T = textures()[set], m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, ...opts });
  for (const k of ['map', 'normalMap', 'roughnessMap']) { const t = T[k].clone(); t.needsUpdate = true; t.repeat.set(1 / size, 1 / size); m[k] = t; }
  return m;
}

// world: placed in the game world (the lobby): no stand-in outside or sun of its own, the world's sun lights it and
// casts shadows; sunDir: the sunlight's direction of travel in the shelter's own space (light shafts and dust in it)
export function createHangar({ open = false, world = false, sunDir = null } = {}) {
  const g = new THREE.Group(); g.name = 'shelter';
  const mats = {
    // the arch's sheets: grey paint gone grimy (the ridges come from the normal map), the steel a little shiny
    skin: material('corrugated', 3.4, { color: 0x8a8a82, metalness: 0.12, vertexColors: true, normalScale: new THREE.Vector2(1.1, 1.1) }),
    rib: material('plates', 2.5, { color: 0x5a5c58, metalness: 0.4 }),
    door: material('plates', 3.2, { color: 0x8c8c86, metalness: 0.55 }),
    doorBeam: material('plates', 2.0, { color: 0x5d605b, metalness: 0.6 }),
    floor: material('floor', 3.5, { color: 0x7a7b78 }),
    wall: material('wall', 3.0, { color: 0xa09d97 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x1d1f20, roughness: 0.8, metalness: 0.4 }),
  };

  // ---- the arch skin: inward-facing (seen from inside; from outside the near side is simply not drawn, so a viewer
  // outside looks straight in). U along the shelter, V round the arch (the corrugations run round it). Laid as sheets
  // (about 1.1 m along, 3 m round), each its own shade of weathered grey, grimier low down and with dark run-off
  // streaks below the seams.
  {
    let arc = [0];
    for (let i = 1; i <= SEG; i++) arc.push(arc[i - 1] + profile(i / SEG).distanceTo(profile((i - 1) / SEG)));
    const total = arc[SEG], nS = Math.round(L / 1.1), nA = Math.round(total / 3.0), pos = [], uv = [], col = [];
    const rnd = (k) => { const x = Math.sin(k * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
    const iAt = (len) => { let i = 0; while (i < SEG && arc[i + 1] < len) i++; return i; };
    for (let a = 0; a < nA; a++) for (let j = 0; j < nS; j++) {
      const z0 = -L / 2 + L * j / nS, z1 = -L / 2 + L * (j + 1) / nS, shade = 0.72 + 0.3 * rnd(a * 97 + j), rust = rnd(a * 13 + j * 7);
      const l0 = total * a / nA, l1 = total * (a + 1) / nA;
      const pts = [l0]; for (let i = 0; i <= SEG; i++) if (arc[i] > l0 && arc[i] < l1) pts.push(arc[i]); pts.push(l1);
      const P = (len) => { const i = Math.min(iAt(len), SEG - 1), t = (len - arc[i]) / (arc[i + 1] - arc[i]); return profile(i / SEG).lerp(profile((i + 1) / SEG), t); };
      const C = (len, z) => { const p = P(len); const low = THREE.MathUtils.smoothstep(p.y, 0, 2.2);   // (grime near the floor)
        const edge = Math.min(len - l0, l1 - len), seam = 1 - 0.25 * Math.exp(-edge * 3);              // (dirt along the seams)
        const k = shade * (0.55 + 0.45 * low) * seam; return [k * (1 + 0.12 * rust), k * (1 + 0.03 * rust), k * (1 - 0.08 * rust)]; };
      for (let q = 0; q < pts.length - 1; q++) {
        const la = pts[q], lb = pts[q + 1], pa = P(la), pb = P(lb);
        const v = [[pa, z0, la], [pb, z0, lb], [pa, z1, la], [pb, z0, lb], [pb, z1, lb], [pa, z1, la]];
        for (const [p, z, len] of v) { pos.push(p.x, p.y, z); uv.push(z, len); col.push(...C(len, z)); }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    // (inward: flip if the winding came out facing out)
    let ny = 0; const N = geo.attributes.normal; for (let k = 0; k < N.count; k++) if (geo.attributes.position.getY(k) > H * 0.95) ny += N.getY(k);
    if (ny > 0) { const P2 = geo.attributes.position.array, U = geo.attributes.uv.array, Cc = geo.attributes.color.array;
      for (let k = 0; k < P2.length / 9; k++) for (const [A, sz] of [[P2, 3], [U, 2], [Cc, 3]]) for (let c = 0; c < sz; c++) { const i1 = (k * 3 + 1) * sz + c, i2 = (k * 3 + 2) * sz + c, t = A[i1]; A[i1] = A[i2]; A[i2] = t; }
      geo.computeVertexNormals(); }
    g.add(new THREE.Mesh(geo, mats.skin));
  }

  // ---- ribs: I-beam arches standing just inside the skin (web and inner flange), every RIB metres
  const band = (r0, r1, depth, mat, z) => {
    const sh = new THREE.Shape(), N = SEG;
    for (let i = 0; i <= N; i++) { const p = profile(i / N, r0); i ? sh.lineTo(p.x, p.y) : sh.moveTo(p.x, p.y); }
    for (let i = N; i >= 0; i--) { const p = profile(i / N, r1); sh.lineTo(p.x, p.y); }
    const geo = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false, curveSegments: 1 });
    geo.translate(0, 0, z - depth / 2);
    const m = new THREE.Mesh(geo, mat); g.add(m); return m;
  };
  for (let z = -L / 2 + RIB / 2; z < L / 2 - 0.5; z += RIB) {
    band(0.02, 0.34, 0.03, mats.rib, z);                // web
    band(0.30, 0.36, 0.26, mats.rib, z);                // inner flange
    band(0.0, 0.06, 0.22, mats.rib, z);                 // flange against the skin
  }
  // ---- floor: concrete slabs with real joints between them (small gaps, darker in shadow), a kerb along each wall
  {
    const S = 4, gap = 0.025, nx = Math.ceil((2 * W) / S), nzs = Math.ceil(L / S);
    const geos = [];
    for (let i = 0; i < nx; i++) for (let j = 0; j < nzs; j++) {
      const x0 = -W + i * S, x1 = Math.min(W, x0 + S), z0 = -L / 2 + j * S, z1 = Math.min(L / 2, z0 + S);
      const b = new THREE.BoxGeometry(x1 - x0 - gap, 0.3, z1 - z0 - gap);
      // (top UVs in metres, so the texture runs on across the joints)
      const uvs = b.attributes.uv, P = b.attributes.position;
      for (let k = 0; k < uvs.count; k++) uvs.setXY(k, P.getX(k) + (x0 + x1) / 2, P.getZ(k) + (z0 + z1) / 2);
      b.translate((x0 + x1) / 2, -0.15, (z0 + z1) / 2);
      geos.push(b);
    }
    const under = new THREE.Mesh(new THREE.BoxGeometry(2 * W, 0.1, L), mats.dark); under.position.y = -0.2; g.add(under);   // (the joints' dark bottoms)
    g.add(new THREE.Mesh(mergeGeometries(geos), mats.floor));
  }

  // ---- back wall: concrete, filling the arch, with a steel door and a ventilation duct
  {
    const sh = new THREE.Shape();
    for (let i = 0; i <= SEG; i++) { const p = profile(i / SEG, -0.05); i ? sh.lineTo(p.x, p.y) : sh.moveTo(p.x, p.y); }
    const geo = new THREE.ExtrudeGeometry(sh, { depth: 0.6, bevelEnabled: false, curveSegments: 1 });
    geo.translate(0, 0, -L / 2 - 0.6);
    g.add(new THREE.Mesh(geo, mats.wall));
    const door = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.3, 0.12), mats.door); door.position.set(-5.2, 1.15, -L / 2 + 0.06); g.add(door);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.7, 2.55, 0.06), mats.doorBeam); frame.position.set(-5.2, 1.27, -L / 2 + 0.02); g.add(frame);
    const duct = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.6, 0.5), mats.doorBeam); duct.position.set(0, H - 2.2, -L / 2 + 0.25); g.add(duct);
    for (let k = 0; k < 6; k++) { const slat = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.06, 0.1), mats.dark); slat.position.set(0, H - 2.85 + k * 0.26, -L / 2 + 0.52); slat.rotation.x = 0.5; g.add(slat); }
  }

  // ---- the front: a concrete wall round the opening (the leaves slide into it), and the blast doors: two steel leaves
  // meeting in the middle, each half the arch's opening, stiffened inside by a grid of beams. Shut: a sliver of
  // daylight down the seam. Open: slid sideways out of the opening, the day outside pouring in.
  {
    const T = 0.55, z = L / 2, gapX = 0.025;
    {
      const sh = new THREE.Shape(); sh.moveTo(-R - 9, 0); sh.lineTo(R + 9, 0); sh.lineTo(R + 9, R + 3); sh.lineTo(-R - 9, R + 3); sh.closePath();
      const hole = new THREE.Path(); for (let i = 0; i <= SEG; i++) { const p = profile(i / SEG, -0.05); i ? hole.lineTo(p.x, p.y) : hole.moveTo(p.x, p.y); } hole.closePath();
      sh.holes.push(hole);
      const geo = new THREE.ExtrudeGeometry(sh, { depth: 1.4, bevelEnabled: false, curveSegments: 1 }); geo.translate(0, 0, z + T + 0.05);
      g.add(new THREE.Mesh(geo, mats.wall));
    }
    for (const sx of [1, -1]) {
      const leaf = new THREE.Group();
      const sh = new THREE.Shape(), N = SEG / 2;
      sh.moveTo(sx * gapX, 0);
      for (let i = 0; i <= N; i++) { const p = profile(sx > 0 ? i / SEG : 1 - i / SEG, -0.1); sh.lineTo(p.x, p.y); }
      sh.lineTo(sx * gapX, H + 0.1); sh.closePath();
      const geo = new THREE.ExtrudeGeometry(sh, { depth: T, bevelEnabled: false, curveSegments: 1 });
      geo.translate(0, 0, z);
      leaf.add(new THREE.Mesh(geo, mats.door));
      // stiffeners on the inside face: horizontal beams across the leaf (as wide as the opening at their height) and
      // a few uprights
      const halfAt = (y) => { let lo = 0, hi = 0.5; for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2; profile(m, 0.15).y < y ? lo = m : hi = m; } return Math.abs(profile(lo, 0.15).x); };
      for (let y = 0.9; y < H - 0.6; y += 1.45) {
        const w = halfAt(y + 0.15) - 0.15; if (w < 0.6) continue;
        const b = new THREE.Mesh(new THREE.BoxGeometry(w, 0.3, 0.28), mats.doorBeam); b.position.set(sx * (gapX + w / 2 + 0.05), y, z - 0.14); leaf.add(b);
      }
      for (const x of [0.35, 3.2, 6.2, 9.2]) {
        let top = 0; for (let y = 0; y < H; y += 0.05) if (halfAt(y) > x + 0.2) top = y;
        if (top < 1) continue;
        const u = new THREE.Mesh(new THREE.BoxGeometry(0.26, top - 0.2, 0.22), mats.doorBeam); u.position.set(sx * (gapX + x), (top - 0.2) / 2 + 0.1, z - 0.11); leaf.add(u);
      }
      // the leaf's bottom roller housing
      const rl = new THREE.Mesh(new THREE.BoxGeometry(W - 0.4, 0.35, 0.5), mats.dark); rl.position.set(sx * (W / 2), 0.18, z + 0.1); leaf.add(rl);
      if (open) leaf.position.x = sx * (R + 0.6);   // (slid out sideways, behind the front wall's edges)
      g.add(leaf);
    }
    if (!open) {
      // daylight in the seam: a bright strip just behind it, and its glow on the floor
      const sky = new THREE.Mesh(new THREE.PlaneGeometry(0.4, H), new THREE.MeshBasicMaterial({ color: 0xdfe8f2 }));
      sky.position.set(0, H / 2, z + T + 0.05); sky.rotation.y = Math.PI; g.add(sky);
      const leak = new THREE.SpotLight(0xcfdcf0, 120, 16, 0.3, 0.9, 1.6); leak.position.set(0, 2.4, z - 0.1); leak.target.position.set(0, 0, z - 6); g.add(leak, leak.target);
    } else if (world) {
      // in the world: the real outside, seen through a veil of glare (the eye adjusted to the dim inside)
      const veil = new THREE.Mesh(new THREE.ShapeGeometry((() => { const sh = new THREE.Shape(); for (let i = 0; i <= SEG; i++) { const p = profile(i / SEG, -0.1); i ? sh.lineTo(p.x, p.y) : sh.moveTo(p.x, p.y); } return sh; })()),
        new THREE.MeshBasicMaterial({ color: 0xfff6e6, transparent: true, opacity: 0.42, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
      veil.position.z = z + T + 1.6; veil.userData.noShadow = true; g.add(veil);
      // the daylight spilling in: a soft panel of light filling the doorway, facing in (the walls, ribs and floor near
      // the door take it; it falls away deeper in)
      RectAreaLightUniformsLib.init();
      const spill = new THREE.RectAreaLight(0xfff0dc, 9, 2 * R * 0.95, R * 0.95); spill.position.set(0, R * 0.48, z + 0.3); spill.lookAt(0, R * 0.4, 0); g.add(spill);
    } else {
      // outside: the apron (the same concrete) running out into a white glare, overexposed: the eye, adjusted to the
      // dim inside, barely makes it out
      const apronMat = material('floor', 3.5, { color: 0xffffff });
      const glare = new THREE.MeshBasicMaterial({ color: 0xf6f8fa, toneMapped: false });
      // (blown out: white, with only a hint of the concrete over it)
      const apron = new THREE.Mesh(new THREE.PlaneGeometry(120, 80), new THREE.MeshBasicMaterial({ color: 0xf2f0ea, toneMapped: false }));
      apron.rotation.x = -Math.PI / 2; apron.position.set(0, -0.02, z + 40); g.add(apron);
      const hint = new THREE.Mesh(new THREE.PlaneGeometry(120, 80), new THREE.MeshBasicMaterial({ map: apronMat.map, transparent: true, opacity: 0.12, depthWrite: false, toneMapped: false }));
      hint.material.map.repeat.set(120 / 3.5, 80 / 3.5); hint.rotation.x = -Math.PI / 2; hint.position.set(0, -0.01, z + 40); g.add(hint);
      const sky = new THREE.Mesh(new THREE.PlaneGeometry(400, 160), glare); sky.position.set(0, 40, z + 80); sky.rotation.y = Math.PI; g.add(sky);
      // the light pouring in: a wide sheet of daylight from the opening, and the sun's patch on the floor near it
      RectAreaLightUniformsLib.init();
      const sheet = new THREE.RectAreaLight(0xe9f0ff, 7, 2 * R * 0.9, R * 0.85); sheet.position.set(0, R * 0.45, z + T + 0.2); sheet.lookAt(0, R * 0.3, 0); g.add(sheet);
      const sun = new THREE.SpotLight(0xfff3e2, 2600, 60, 0.42, 0.7, 1.2); sun.position.set(3, 16, z + 16); sun.target.position.set(0, 0, z - 9); g.add(sun, sun.target);
    }
    // the rail the leaves run on, across the floor
    const rail = new THREE.Mesh(new THREE.BoxGeometry(2 * W + 4, 0.06, 0.16), mats.doorBeam); rail.position.set(0, 0.03, z - 0.35); g.add(rail);
  }

  // ---- lamps: plain fluorescent fittings on the ribs down both sides (cool), and a couple hanging over the middle
  {
    const tube = new THREE.MeshStandardMaterial({ color: 0x202224, emissive: 0xfff2dc, emissiveIntensity: 2.4 });
    const housing = new THREE.MeshStandardMaterial({ color: 0x3a3d3a, roughness: 0.7, metalness: 0.5 });
    for (let z = -L / 2 + RIB / 2 + 2 * RIB; z < L / 2 - 2; z += 3 * RIB) for (const sx of [1, -1]) {
      const p = profile(sx > 0 ? 0.16 : 0.84, 0.42), lamp = new THREE.Group();
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 1.3), housing); lamp.add(box);
      const t = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.2, 8), tube); t.rotation.x = Math.PI / 2; t.position.y = -0.06; lamp.add(t);
      lamp.position.set(p.x, p.y, z); lamp.rotation.z = sx * 0.6; g.add(lamp);
    }
    const bulb = new THREE.MeshStandardMaterial({ color: 0x222018, emissive: 0xfff0dc, emissiveIntensity: 3 });
    for (const z of [-L / 4, L / 8]) {
      const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.6, 4), mats.dark); cable.position.set(0, H - 0.75, z); g.add(cable);
      const shade = new THREE.Mesh(new THREE.ConeGeometry(0.45, 0.32, 20, 1, true), new THREE.MeshStandardMaterial({ color: 0x3b4038, metalness: 0.5, roughness: 0.5, side: THREE.DoubleSide }));
      shade.position.set(0, H - 1.7, z); g.add(shade);
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 8), bulb); b.position.set(0, H - 1.86, z); g.add(b);
      const sp = new THREE.SpotLight(0xffe6c4, world ? 140 : 900, 30, 1.0, 0.7, 1.6); sp.position.set(0, H - 1.9, z); sp.target.position.set(0, 0, z); g.add(sp, sp.target);
    }
    // (the fittings' light, pooled: a few soft lights low down each side rather than one per fitting)
    for (const z of [-L / 3, 0, L / 3]) for (const sx of [1, -1]) { const p = profile(sx > 0 ? 0.16 : 0.84, 1.2); const pl = new THREE.PointLight(0xffe2be, world ? 14 : 95, 14, 1.6); pl.position.set(p.x, p.y, z); g.add(pl); }
    if (!world) g.add(new THREE.HemisphereLight(0x8a98a8, 0x2a2622, 0.5));   // (cool, dim)
  }

  // ---- a few things standing about: oil drums by the back wall, a tool cabinet
  {
    const drumMats = [0x3d4934, 0x5c2e24, 0x3d4934, 0x4a4d50].map(c => material('plates', 1.2, { color: c, metalness: 0.5 }));
    const drum = (x, z, m, tip = 0) => { const d = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.29, 0.88, 20), m); d.position.set(x, 0.44, z); if (tip) { d.rotation.z = Math.PI / 2; d.position.y = 0.29; } g.add(d);
      for (const y of [-0.3, 0.3]) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.012, 4, 20), mats.dark); r.rotation.x = Math.PI / 2; r.position.y = y; d.add(r); } };
    drum(-6.4, -L / 2 + 1.0, drumMats[0]); drum(-5.8, -L / 2 + 0.9, drumMats[1]); drum(-6.1, -L / 2 + 1.55, drumMats[2]); drum(-4.9, -L / 2 + 1.4, drumMats[3], 1);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.0, 0.6), material('plates', 1.5, { color: 0x4b5446, metalness: 0.5 })); cab.position.set(6.2, 0.55, -L / 2 + 4); cab.rotation.y = -0.25; g.add(cab);
    for (let k = 0; k < 4; k++) { const dr = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.02, 0.02), mats.dark); dr.position.set(0, -0.32 + k * 0.22, 0.305); cab.add(dr); }
  }


  // shadows (used where the renderer has them on: the lobby): everything casts and takes them, but light and glare
  for (const m of [mats.skin]) m.shadowSide = THREE.DoubleSide;
  g.traverse(o => { if (o.isMesh && !o.userData.noShadow && !(o.material.emissiveIntensity > 1)) { o.castShadow = o.receiveShadow = true; } });
  if (world) g.traverse(o => { if (o.isMesh && o.material.isMeshStandardMaterial) o.material.envMapIntensity = 0.04; });   // (the sky's light doesn't reach in)
  // (nothing in it moves: merged into one mesh per material, a few draw calls instead of over a hundred)
  mergeStatic(g);
  // (watchWalls: every mesh of it that takes part in the picture; inside, some of them is in view wherever one looks)
  { const w = []; g.traverse(o => { if (o.isMesh && o.material.isMeshStandardMaterial && o.geometry.attributes.position.count > 100) w.push(o); }); g.userData.walls = w; }
  // in sunlight: the sunlit air through the doorway, and the dust drifting in it
  if (open && sunDir) addSunShafts(g, sunDir);
  return g;
}

// Sunlight through the doorway, as a volume: every surface seen inside (the shelter's, the jet's, the glare in the
// doorway) adds the sunlit air between the camera and itself, marched in its own fragment shader. A point is in the
// light when, traced back toward the sun, it passes through the opening (so the doorway's edge cuts the shafts off
// sharply); streaks come from noise across the light, constant along it. One continuous haze (thicker where the eye
// looks through more of it, blocked by whatever stands in front), nothing to fly through. Dust drifts in it.
const SHAFT_VS = 'varying vec3 vShaftW;\n';
// (phones and tablets march half the steps: the air is sampled on every pixel of the shelter and the jet)
const SHAFT_N = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 10 : 20;
const SHAFT_FS = `varying vec3 vShaftW;
uniform mat4 uShInv; uniform vec3 uShDir; uniform vec3 uShCol; uniform float uShR, uShZ, uShK; uniform sampler2D uShTex;
vec3 shaftLight() {
  vec3 a = (uShInv * vec4(cameraPosition, 1.0)).xyz, b = (uShInv * vec4(vShaftW, 1.0)).xyz;
  vec3 st = (b - a) / ${SHAFT_N}.0;
  vec3 p = a + st * fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);   // (jittered: no banding)
  float acc = 0.0;
  for (int i = 0; i < ${SHAFT_N}; i++) {
    if (p.z < uShZ && p.y > 0.0) {
      float t = (uShZ - p.z) / uShDir.z; vec2 q = p.xy + uShDir.xy * t;     // (traced back to the doorway)
      if (q.y > 0.0 && length(q) < uShR) { float n = texture2D(uShTex, vec2(q.x / (2.0 * ${R}.0) + 0.5, q.y / ${R}.0)).r; acc += (0.15 + 2.2 * n * n) * exp(-t * 0.11); }   // (contrasty streaks: rays, not fog)
    }
    p += st;
  }
  return uShCol * (1.0 - exp(-acc * length(st) * uShK));
}
`;
// the streaks across the light, where a ray crosses the doorway: two value noises (0.6 m and 2.5 m across) multiplied,
// worked out once into a texture over the opening (5 cm a texel) rather than on every step of every pixel's march
// (that was most of the lobby's cost on phones)
let SH_TEX = null;
function shaftTexture() {
  if (SH_TEX) return SH_TEX;
  const w = 512, h = 256, d = new Uint8Array(w * h);
  const hash = (x, y) => { const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return v - Math.floor(v); };
  const noise = (x, y) => { const ix = Math.floor(x), iy = Math.floor(y); let fx = x - ix, fy = y - iy; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), e = hash(ix + 1, iy + 1);
    return (a + (b - a) * fx) + ((c + (e - c) * fx) - (a + (b - a) * fx)) * fy; };
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const x = ((i + 0.5) / w - 0.5) * 2 * R, y = (j + 0.5) / h * R;
    d[j * w + i] = Math.round(255 * noise(x * 1.6, y * 1.6) * noise(x * 0.4 + 7, y * 0.4 + 7));
  }
  SH_TEX = new THREE.DataTexture(d, w, h, THREE.RedFormat, THREE.UnsignedByteType);
  SH_TEX.magFilter = SH_TEX.minFilter = THREE.LinearFilter; SH_TEX.wrapS = SH_TEX.wrapT = THREE.ClampToEdgeWrapping; SH_TEX.needsUpdate = true;
  return SH_TEX;
}
const PRE = new WeakMap();
function makeShafts(g, sunDir) {
  const u = { uShInv: { value: new THREE.Matrix4() }, uShDir: { value: sunDir.clone().normalize().negate() }, uShCol: { value: new THREE.Color(1.0, 0.8, 0.52).multiplyScalar(0.55) },
    uShR: { value: R - 0.05 }, uShZ: { value: L / 2 + 0.3 }, uShK: { value: 0.075 }, uShTex: { value: shaftTexture() } };
  const done = new WeakSet();
  const apply = (m) => {
    if (!m || done.has(m) || !(m.isMeshStandardMaterial || m.isMeshBasicMaterial)) return;
    done.add(m);
    // (a material can outlive a run, the jets' are cached: patched over its own shader changes, never over an earlier
    // patch of ours, and put back as it was when the run ends)
    if (!PRE.has(m)) PRE.set(m, { obc: m.onBeforeCompile, key: m.customProgramCacheKey });
    const pre = PRE.get(m), prev = pre.obc;
    onEnd(() => { m.onBeforeCompile = pre.obc; m.customProgramCacheKey = pre.key; m.needsUpdate = true; PRE.delete(m); });
    m.onBeforeCompile = (sh, r) => {
      prev?.call(m, sh, r);
      Object.assign(sh.uniforms, u);
      sh.vertexShader = SHAFT_VS + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n  vShaftW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = SHAFT_FS + sh.fragmentShader.replace('#include <opaque_fragment>', 'if (gl_FrontFacing) outgoingLight += shaftLight();   // (not on inside faces: a jet\'s bays look as they do in flight)\n#include <opaque_fragment>');
    };
    const prevKey = pre.key?.bind(m);
    m.customProgramCacheKey = () => 'shaft' + (prevKey ? prevKey() : '');   // (a material with its own shader changes keeps them apart)
    m.needsUpdate = true;
  };
  g.traverse(o => { if (o.isMesh && !o.userData.noShaft) apply(o.material); });
  // where the shelter stands: call once it's placed (the volume is worked out in its own space)
  const place = () => { g.updateMatrixWorld(true); u.uShInv.value.copy(g.matrixWorld).invert(); };
  place();
  g.userData.shaft = { apply, place };
}
function addSunShafts(g, d) {
  const dir = d.clone().normalize(), len = 36, z0 = L / 2 + 0.05;
  makeShafts(g, dir);
  // dust: motes scattered through the lit air inside, drifting slowly (g.userData.tick(time) moves them)
  const M = 260, dp = new Float32Array(M * 3), base = [];
  for (let k = 0; k < M; k++) {
    let p; do { const t = Math.random() * Math.PI, r = Math.sqrt(Math.random()) * (R - 0.4); p = new THREE.Vector3(Math.cos(t) * r, Math.sin(t) * r, z0).addScaledVector(dir, Math.random() * len); } while (p.y < 0.05 || p.z < -L / 2 + 0.5 || p.z > L / 2 - 0.3);
    base.push(p); dp.set(p.toArray(), k * 3);
  }
  const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(dp, 3));
  const dust = new THREE.Points(dg, new THREE.PointsMaterial({ color: 0xffd9a0, size: 0.018, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
  dust.userData.noShadow = true; g.add(dust);
  g.userData.tick = (t) => {
    for (let k = 0; k < M; k++) { const b = base[k], ph = k * 1.7; dp[k * 3] = b.x + 0.25 * Math.sin(t * 0.13 + ph); dp[k * 3 + 1] = b.y + 0.2 * Math.sin(t * 0.09 + ph * 0.7); dp[k * 3 + 2] = b.z + 0.25 * Math.cos(t * 0.11 + ph * 1.3); }
    dg.attributes.position.needsUpdate = true;
  };
}

// Are the walls really on the screen? On some graphics cards, coming back to the lobby, everything of the shelter but the
// glare in its doorway was sent to be drawn and never appeared (the jet stood on the bare field): its shaders had gone
// bad there, with no error the game could catch. So the card itself is asked, an occlusion query round each of its
// meshes. Any one may simply be out of view (looking down at the jet, only the floor shows), so only when not one of
// them has drawn a pixel in NONE rounds running are they remade: first compiled afresh (its source changed a little, so no stored copy is used), then
// without the sunlit air, then as a much simpler material. onFix(try, the shader's own report) is called each time.
// expect() says whether any of the shelter ought to show at all (the jet may fill the whole picture: shelterInView).
// Checked at every frame for a while after start and after again(), then twice a second.
const NONE = 6;
export function watchWalls(renderer, g, onFix, expect = () => true) {
  const gl = renderer.getContext(); if (!gl.createQuery) return { step() { }, again() { } };
  let tries = 0, busy = 240, n = 0, none = 0;
  const probes = g.userData.walls.map(mesh => {
    const p = { mesh, q: gl.createQuery(), open: false, wait: false, zero: false, on: false };
    mesh.onBeforeRender = () => { if (!p.on || p.wait || p.open || renderer.getRenderTarget() || probes.some(o => o.open)) return; gl.beginQuery(gl.ANY_SAMPLES_PASSED, p.q); p.open = true; };
    mesh.onAfterRender = () => { if (!p.open) return; gl.endQuery(gl.ANY_SAMPLES_PASSED); p.open = false; p.wait = true; };
    return p;
  });
  const report = (m) => { try { const P = renderer.properties.get(m).currentProgram?.program; if (!P) return 'no program';
    return `link ${gl.getProgramParameter(P, gl.LINK_STATUS)} err ${gl.getError()} ${(gl.getProgramInfoLog(P) || '').slice(0, 200)}`; } catch (e) { return String(e.message); } };
  const mend = (bad) => {
    tries++; const why = report(bad.mesh.material), swap = new Map();
    g.traverse(o => { const m = o.material; if (!o.isMesh || !m.isMeshStandardMaterial) return;
      if (tries < 3) { if (!swap.has(m)) { swap.set(m, m); m.defines = { ...m.defines, SHELTER_TRY: tries }; if (tries === 2) { m.onBeforeCompile = () => { }; m.customProgramCacheKey = () => 'shelter2'; } m.needsUpdate = true; } return; }
      if (!swap.has(m)) swap.set(m, new THREE.MeshLambertMaterial({ map: m.map, color: m.color, vertexColors: m.vertexColors, side: m.side, emissive: m.emissiveIntensity > 1 ? m.emissive : m.color.clone().multiplyScalar(0.55), emissiveMap: m.map, emissiveIntensity: m.emissiveIntensity }));   // (this one can't take the light sheet in the doorway: a glow of its own stands in for it)
      o.material = swap.get(m); });
    busy = 240; onFix?.(tries, why);
  };
  return {
    step() {                                              // (before each picture)
      if (gl.isContextLost() || tries >= 3) { for (const p of probes) p.on = false; return; }
      for (const p of probes) if (p.on && !p.wait) p.zero = true;   // (asked about, but outside the picture altogether)
      for (const p of probes) if (p.wait && gl.getQueryParameter(p.q, gl.QUERY_RESULT_AVAILABLE)) {
        p.wait = false; if (gl.getQueryParameter(p.q, gl.QUERY_RESULT)) { none = 0; for (const o of probes) o.zero = false; break; } p.zero = true; }
      if (probes.length && probes.every(p => p.zero)) { for (const p of probes) p.zero = false; if (!expect()) none = 0; else if (++none >= NONE) { none = 0; mend(probes[0]); } }
      n++; const now = busy > 0 || n % 30 === 0; if (busy > 0) busy--;
      for (const p of probes) p.on = now || none > 0 || p.zero;
    },
    again() { busy = 240; },
  };
}

// how far from `from` (world space, inside) along `dir` (unit, world) a camera can go and stay inside the shelter
// (within the arch, above the floor, short of the back wall and of an invisible wall just inside the doorway)
export function reachInside(g, from, dir, margin = 0.7) {
  const inside = (t) => { const p = g.worldToLocal(from.clone().addScaledVector(dir, t)); return p.y > 0.3 && p.z > -L / 2 + margin && p.z < L / 2 - margin && Math.hypot(p.x, p.y) < R - margin; };
  let lo = 0, hi = 2 * L; if (inside(hi)) return hi;
  for (let k = 0; k < 24; k++) { const m = (lo + hi) / 2; inside(m) ? lo = m : hi = m; }
  return lo;
}
export const SHELTER = { R, L };
// does any of the shelter show past a box (its own space: inv from the world's) that stands in it? Lines of sight round
// the picture's edge: one that misses the box and doesn't leave by the doorway meets a wall or the floor
export function shelterInView(g, camera, box, inv) {
  const o = camera.getWorldPosition(new THREE.Vector3()), ray = new THREE.Ray(), d = new THREE.Vector3(), hit = new THREE.Vector3();
  for (const x of [-0.95, -0.5, 0, 0.5, 0.95]) for (const y of [-0.95, 0, 0.95]) {
    d.set(x, y, 0.5).unproject(camera).sub(o).normalize(); ray.set(o, d).applyMatrix4(inv); if (ray.intersectBox(box, hit)) continue;
    const p = g.worldToLocal(o.clone().addScaledVector(d, reachInside(g, o, d, 0.05) + 0.1)); if (p.z < L / 2 - 0.3) return true;
  }
  return false;
}

// Everything under `root` that is drawn the same way (same material, same set of vertex attributes) baked into one
// mesh, in root's own space: the same picture in far fewer draw calls. Only plain lit / unlit materials (shader
// effects stay as they are); what's hidden stays out; the originals are removed (or, keep: hidden).
// Returns the merged meshes.
export function mergeStatic(root, { keep = false, test = null } = {}) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), M = new THREE.Matrix4();
  const groups = new Map(), shown = (o) => { for (let p = o; p && p !== root; p = p.parent) if (!p.visible) return false; return true; };
  root.traverse(o => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || Array.isArray(o.material) || !shown(o)) return;
    const m = o.material;
    if (!(m.isMeshStandardMaterial || m.isMeshBasicMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial)) return;
    if (test && !test(o)) return;
    const g = o.geometry; if (!g.attributes.position || g.morphAttributes?.position) return;
    const key = m.uuid + '|' + Object.keys(g.attributes).sort().join(',') + '|' + o.castShadow + o.receiveShadow + '|' + o.renderOrder;
    if (!groups.has(key)) groups.set(key, { m, list: [], cast: o.castShadow, recv: o.receiveShadow, order: o.renderOrder });
    groups.get(key).list.push(o);
  });
  const out = [];
  for (const { m, list, cast, recv, order } of groups.values()) {
    if (list.length < 2) continue;
    const geos = list.map(o => { M.multiplyMatrices(inv, o.matrixWorld); const gg = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()); gg.applyMatrix4(M);
      if (M.determinant() < 0) { const P = gg.attributes.position; for (const at of Object.values(gg.attributes)) for (let k = 0; k < P.count; k += 3) for (let c = 0; c < at.itemSize; c++) { const a = at.getComponent(k + 1, c); at.setComponent(k + 1, c, at.getComponent(k + 2, c)); at.setComponent(k + 2, c, a); } }   // (mirrored: winding flipped back)
      for (const n of Object.keys(gg.attributes)) if (!['position', 'normal', 'uv', 'uv1', 'color', 'tangent'].includes(n)) gg.deleteAttribute(n);
      return gg; });
    const merged = mergeGeometries(geos); if (!merged) continue;
    const mesh = new THREE.Mesh(merged, m); mesh.castShadow = cast; mesh.receiveShadow = recv; mesh.renderOrder = order; mesh.name = 'merged';
    root.add(mesh); out.push(mesh);
    for (const o of list) { if (keep) o.visible = false; else o.removeFromParent(); }
  }
  return out;
}
