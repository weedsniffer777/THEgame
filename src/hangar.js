import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';

// An aircraft shelter, inside only (the lobby's setting): a half-round corrugated steel arch on steel I-beam ribs over a
// floor of concrete slabs, a concrete back wall with a steel door, and across the front two big steel blast doors:
// shut (a sliver of daylight down the seam between them), or open (slid away behind the front wall, daylight pouring
// in, the outside washed out so it can barely be seen). Lit by caged lamps on the walls and a few hanging lamps.
// Textures: CC0 photo materials (ambientCG, see CREDITS.md) in public/textures/hangar/.
// Model space: +Z toward the doors, +Y up, floor at y = 0, centred on x = 0.
const R = 9, W = R, H = R, L = 32;               // radius (half-width at the floor, height), length (a fighter with room round it)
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

export function createHangar({ open = false } = {}) {
  const g = new THREE.Group(); g.name = 'shelter';
  const mats = {
    // the arch's sheets: grey paint gone grimy (the ridges come from the normal map), the steel a little shiny
    skin: material('corrugated', 3.4, { color: 0x737871, metalness: 0.55, normalScale: new THREE.Vector2(1.6, 1.6) }),
    rib: material('plates', 2.5, { color: 0x6f716c, metalness: 0.6 }),
    door: material('plates', 3.2, { color: 0x8c8c86, metalness: 0.55 }),
    doorBeam: material('plates', 2.0, { color: 0x5d605b, metalness: 0.6 }),
    floor: material('floor', 3.5, { color: 0x7a7b78 }),
    wall: material('wall', 3.0, { color: 0xa09d97 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x1d1f20, roughness: 0.8, metalness: 0.4 }),
  };

  // ---- the arch skin: inward-facing (seen from inside; from outside the near side is simply not drawn, so a viewer
  // outside looks straight in). U along the shelter, V round the arch (the corrugations run round it).
  {
    const pos = [], uv = [], idx = [], nz = Math.ceil(L / 4);
    let arc = [0];
    for (let i = 1; i <= SEG; i++) arc.push(arc[i - 1] + profile(i / SEG).distanceTo(profile((i - 1) / SEG)));
    for (let j = 0; j <= nz; j++) {
      const z = -L / 2 + L * j / nz;
      for (let i = 0; i <= SEG; i++) { const p = profile(i / SEG); pos.push(p.x, p.y, z); uv.push(z, arc[i]); }
    }
    for (let j = 0; j < nz; j++) for (let i = 0; i < SEG; i++) {
      const a = j * (SEG + 1) + i, b = a + 1, c = a + SEG + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx); geo.computeVertexNormals();
    // (inward: flip if the winding came out facing out)
    const n = new THREE.Vector3().fromBufferAttribute(geo.attributes.normal, Math.floor(SEG / 2));
    if (n.y > 0) { const ix = geo.index.array; for (let k = 0; k < ix.length; k += 3) { const t = ix[k + 1]; ix[k + 1] = ix[k + 2]; ix[k + 2] = t; } geo.computeVertexNormals(); }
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
  // a purlin each side, low down, and one along the crown: the sheets' rails
  for (const t of [0.12, 0.88, 0.5]) {
    const p = profile(t, 0.2), d = profile(t + 0.002, 0.2).sub(profile(t - 0.002, 0.2)), beam = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.16, L - 0.6), mats.rib);
    beam.position.set(p.x, p.y, 0); beam.rotation.z = Math.atan2(d.y, d.x); g.add(beam);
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
      for (const x of [0.35, 3.2, 6.2]) {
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

  // ---- lamps: caged wall lamps down both sides (warm, a little dim), and lamps hanging over the middle
  {
    const bulb = new THREE.MeshStandardMaterial({ color: 0x222018, emissive: 0xffd9a0, emissiveIntensity: 3.2 });
    const cageMat = new THREE.MeshStandardMaterial({ color: 0x2a2b2a, metalness: 0.6, roughness: 0.6, wireframe: true });
    for (let z = -L / 2 + 3; z < L / 2 - 2; z += 2 * RIB) for (const sx of [1, -1]) {
      const p = profile(sx > 0 ? 0.13 : 0.87, 0.4);
      const lamp = new THREE.Group();
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 0.12, 12), mats.dark); base.rotation.z = sx * Math.PI / 2;
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 8), bulb); b.position.x = -sx * 0.12;
      const cage = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), cageMat); cage.position.x = -sx * 0.12;
      lamp.add(base, b, cage); lamp.position.set(p.x, p.y, z); g.add(lamp);
    }
    for (const z of [-L / 4, L / 8]) {
      const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.6, 4), mats.dark); cable.position.set(0, H - 0.75, z); g.add(cable);
      const shade = new THREE.Mesh(new THREE.ConeGeometry(0.45, 0.32, 20, 1, true), new THREE.MeshStandardMaterial({ color: 0x3b4038, metalness: 0.5, roughness: 0.5, side: THREE.DoubleSide }));
      shade.position.set(0, H - 1.7, z); g.add(shade);
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 8), bulb); b.position.set(0, H - 1.86, z); g.add(b);
      const sp = new THREE.SpotLight(0xffe2b8, 900, 30, 1.0, 0.65, 1.6); sp.position.set(0, H - 1.9, z); sp.target.position.set(0, 0, z); g.add(sp, sp.target);
    }
    // (the wall lamps' light, pooled: a few soft lights low down each side rather than one per lamp)
    for (const z of [-L / 3, 0, L / 3]) for (const sx of [1, -1]) { const p = profile(sx > 0 ? 0.13 : 0.87, 1.2); const pl = new THREE.PointLight(0xffd2a0, 95, 15, 1.6); pl.position.set(p.x, p.y, z); g.add(pl); }
    g.add(new THREE.HemisphereLight(0x8a98a8, 0x2a2622, 0.5));   // (cool, dim: the lamps' warm pools stand out)
  }
  return g;
}
