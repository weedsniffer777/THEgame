// Enemy ships: a hull under way on an oval route over open water (shipRoutes.js), with parts that can each be shot up: anti-
// aircraft guns and vertical missile launchers on deck, and its vital ones (magazine, engine, a carrier's bridge). Once
// every vital part is gone the ship and everything on it goes: blasts along the hull, it lists, settles and goes under.
// base.js createBase({ ship }) flies its flag: a ship is a base that moves (its guns, launchers, hits, markers are a base's).
import * as THREE from 'three';
import { loadGround, groundLod } from '../ground.js';
import { lodOf, LOD_MIN_PX } from '../lod.js';

// each: parts [kind, x, z, (turn deg)] on deck (their height read off the hull), vital [kind, x, y, z, reach] with node: the
// hull's own pieces that blacken with it; hp of a vital part; len, deep (how far it goes down); lane: a carrier's take-off run
export const SHIPS = {
  carrier: { word: 'Carrier', speed: 8.5, len: 276, beam: 40, deep: 66, hp: 240,
    guns: [[-19, 47], [33, 36], [33, -58], [20, -142, 180], [-19, -62], [-10, 110]], vls: [[-9, 72], [-17, -78]],
    vital: [['magazine', -16.6, 18, 37, 14, ['P_magazine']], ['engine', -13.9, 36, -17, 13, ['P_engine']], ['bridge', -13.6, 28, 16.6, 13, ['P_bridge', 'P_radar']]],
    lane: { x: 4, from: -128, to: 121 }, park: [[25, -132], [26, -110], [26, -88], [-13, -140], [-14, -116], [27, -30]] },
  destroyer: { word: 'Destroyer', speed: 9.5, len: 160, beam: 20, deep: 48, hp: 120,
    guns: [[0, 57], [7.5, -38], [-7.5, -38]], vls: [[0, 43], [0, -48]],
    vital: [['magazine', 0, 9, 19, 12], ['engine', 0, 12, -6, 12]] },
  frigate: { word: 'Frigate', speed: 9.5, len: 120, beam: 14, deep: 44, hp: 70,
    guns: [[0, 47], [0, -30, 180]], vls: [[0, 31]],
    vital: [['magazine', 0, 9, 14, 11], ['engine', 0, 12, -9, 11]] },
};
export const SHIP_HP = { spaag: 22, sam: 30 };
// ships in company: where each sails, metres [ahead (+) of the leader, to its right]: line astern, or spread out where the
// water has room abreast (the route's last number)
const LINE = [[0, 0], [-520, 0], [-1040, 0], [-1560, 0]], SPREAD = [[0, 0], [-420, 220], [-560, -220], [-1000, 0]], SCREEN = [[0, 0], [520, 60], [-260, 220], [-420, -220]];
export const formation = (route, n, carrier = false) => (route[5] < 200 ? LINE : carrier ? SCREEN : SPREAD).slice(0, n);

// a point on an oval route [x, z, heading, L, R] d metres along it, `side` metres to the right of it: { x, z, yaw } (yaw: the
// model's rotation.y, bow +Z). It turns right all the way round
export function sail(rt, d, side = 0, out = {}) {
  const [x, z, h, L, R] = rt, a = h * Math.PI / 180, fx = Math.sin(a), fz = -Math.cos(a), rx = -fz, rz = fx, T = Math.PI * R, P = 2 * (L + T);
  d = ((d % P) + P) % P;
  let u, v, t;                                                               // (along f, along r, how far turned)
  const half = d >= L + T; if (half) d -= L + T;
  if (d < L) { u = d - L / 2; v = -(R - side); t = 0; } else { t = (d - L) / R; u = L / 2 + (R - side) * Math.sin(t); v = -(R - side) * Math.cos(t); }
  if (half) { u = -u; v = -v; t += Math.PI; }
  out.x = x + fx * u + rx * v; out.z = z + fz * u + rz * v;
  out.yaw = Math.atan2(fx * Math.cos(t) + rx * Math.sin(t), fz * Math.cos(t) + rz * Math.sin(t));
  return out;
}
export const routeLength = (rt) => 2 * (rt[3] + Math.PI * rt[4]);

// a hull's top, seen from above: the height of whatever is highest over each cell (terrain.solids: flown into, stood on)
const CELL = 1.5, grids = {};
function gridOf(type, hull) {
  if (grids[type]) return grids[type];
  hull.updateMatrixWorld(true);
  const inv = hull.matrixWorld.clone().invert(), M = new THREE.Matrix4(), tris = [], v = new THREE.Vector3(), box = new THREE.Box3();
  hull.traverse(m => {
    if (!m.isMesh || m.userData.lod) return; const p = m.geometry.attributes.position, ix = m.geometry.index, n = ix ? ix.count : p.count; M.multiplyMatrices(inv, m.matrixWorld);
    for (let k = 0; k < n; k++) { v.fromBufferAttribute(p, ix ? ix.getX(k) : k).applyMatrix4(M); box.expandByPoint(v); tris.push(v.x, v.y, v.z); }
  });
  const x0 = box.min.x, z0 = box.min.z, nx = Math.ceil((box.max.x - x0) / CELL) + 1, nz = Math.ceil((box.max.z - z0) / CELL) + 1, H = new Float32Array(nx * nz).fill(-99);
  for (let k = 0; k < tris.length; k += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = tris.slice(k, k + 9), D = (bx - ax) * (cz - az) - (cx - ax) * (bz - az); if (Math.abs(D) < 1e-6 || Math.max(ay, by, cy) < 0) continue;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - x0) / CELL)), i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - x0) / CELL)), j0 = Math.max(0, Math.floor((Math.min(az, bz, cz) - z0) / CELL)), j1 = Math.min(nz - 1, Math.floor((Math.max(az, bz, cz) - z0) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const X = x0 + (i + 0.5) * CELL, Z = z0 + (j + 0.5) * CELL, u = ((X - ax) * (cz - az) - (cx - ax) * (Z - az)) / D, w = ((bx - ax) * (Z - az) - (X - ax) * (bz - az)) / D;
      if (u < -0.05 || w < -0.05 || u + w > 1.05) continue;
      const y = ay + u * (by - ay) + w * (cy - ay), q = j * nx + i; if (y > H[q]) H[q] = y;
    }
  }
  return grids[type] = { x0, z0, nx, nz, cell: CELL, H, r: Math.hypot(Math.max(box.max.x, -x0), Math.max(box.max.z, -z0)) + 2 };
}

// the foam a ship leaves: along its sides from the bow, then a wide band astern that thins out; laid on its own route, so it
// bends round a turn with it
let foam = null;
function foamTexture() {
  if (foam) return foam;
  const W = 64, N = 512, c = document.createElement('canvas'); c.width = W; c.height = N;
  const g = c.getContext('2d'), im = g.createImageData(W, N), h = (i, j) => { const x = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return x - Math.floor(x); };
  const vn = (x, y) => { const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, s = a * a * (3 - 2 * a), t = b * b * (3 - 2 * b); return (h(i, j) * (1 - s) + h(i + 1, j) * s) * (1 - t) + (h(i, j + 1) * (1 - s) + h(i + 1, j + 1) * s) * t; };
  for (let j = 0; j < N; j++) for (let i = 0; i < W; i++) {
    const x = Math.abs((i + 0.5) / W * 2 - 1), v = j / N;                     // (x: 0 the middle .. 1 the edge; v: 0 the bow .. 1 the far end)
    const n = 0.55 * vn(i / 5, j / 9) + 0.3 * vn(i / 2.2, j / 4 + 40) + 0.15 * h(i, j);
    const arm = Math.exp(-(((x - 0.8) / 0.13) ** 2)) * (1 - v) ** 1.5, mid = Math.max(0, 1 - (x / 0.55) ** 2) * Math.min(1, v * 6) * (1 - v) ** 1.2;
    const a = Math.min(1, (arm * 0.9 + mid * 0.85) * Math.max(0, n * 1.9 - 0.35)), q = (j * W + i) * 4;
    im.data[q] = im.data[q + 1] = im.data[q + 2] = 255; im.data[q + 3] = 255 * a * Math.min(1, x > 0.95 ? (1 - x) * 20 : 1);
  }
  g.putImageData(im, 0, 0); foam = new THREE.CanvasTexture(c); foam.flipY = false; foam.colorSpace = THREE.SRGBColorSpace; foam.anisotropy = 4; return foam;
}
const SEG = 28;
function makeWake() {
  const g = new THREE.BufferGeometry(), n = (SEG + 1) * 2, uv = new Float32Array(n * 2), nm = new Float32Array(n * 3), ix = [];
  for (let k = 0; k <= SEG; k++) { uv.set([0, k / SEG, 1, k / SEG], k * 4); nm.set([0, 1, 0, 0, 1, 0], k * 6); if (k < SEG) { const a = k * 2; ix.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } }
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.BufferAttribute(nm, 3)); g.setIndex(ix);
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: foamTexture(), transparent: true, depthWrite: false, side: THREE.DoubleSide, opacity: 0.8 }));
  m.frustumCulled = false; m.renderOrder = -1; m.name = 'wake'; return m;
}

// where the hull meets the water: how far forward (metres ahead of its middle), and half its width there every 3 m going aft
const BOWS = {};
function bowOf(type, hull) {
  if (BOWS[type]) return BOWS[type];
  let z = -1e9; const pts = []; const v = [0, 1, 2].map(() => new THREE.Vector3()), m = new THREE.Matrix4(); hull.updateMatrixWorld(true); const inv = new THREE.Matrix4().copy(hull.matrixWorld).invert();
  hull.traverse(o => {
    if (!o.isMesh || o.userData.lod) return; m.multiplyMatrices(inv, o.matrixWorld); const p = o.geometry.attributes.position, ix = o.geometry.index;
    for (let t = 0, n = (ix ? ix.count : p.count) / 3; t < n; t++) {
      for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(p, ix ? ix.getX(t * 3 + k) : t * 3 + k).applyMatrix4(m);
      for (let k = 0; k < 3; k++) { const a = v[k], b = v[(k + 1) % 3]; if ((a.y > 0.2) !== (b.y > 0.2)) { const f = (0.2 - a.y) / (b.y - a.y), q = a.z + (b.z - a.z) * f; z = Math.max(z, q); pts.push([q, Math.abs(a.x + (b.x - a.x) * f)]); } }
    }
  });
  const T = SHIPS[type]; if (z < -1e8) z = T.len * 0.42;
  // (sparse points on long flat sides: filled in between, and never narrower again going aft: the wake doesn't close in)
  const N = 40, w = Array(N).fill(-1); w[0] = 0; for (const [q, x] of pts) { const i = Math.round((z - q) / 3); if (i > 0 && i < N) w[i] = Math.max(w[i], x); }
  for (let i = 1, last = 0; i < N; i++) if (w[i] >= 0) { for (let j = last + 1; j < i; j++) w[j] = w[last] + (w[i] - w[last]) * (j - last) / (i - last); last = i; } else if (i === N - 1) for (let j = last + 1; j < N; j++) w[j] = w[last];
  for (let i = 1; i < N; i++) w[i] = Math.max(w[i], w[i - 1]);
  return BOWS[type] = { z, half: (b) => { const f = Math.min(N - 1.001, Math.max(0, b / 3)), i = Math.floor(f); return w[i] + (w[i + 1] - w[i]) * (f - i); } };
}

// one ship: { type, route, along, side, at (0..1: how far round its route it starts) } -> its hull and how it moves
export async function makeShip({ type, route, along = 0, side = 0, at = 0, speed = null }, terrain) {
  const T = SHIPS[type], hull = await loadGround(type), lods = await groundLod(type), grid = gridOf(type, hull);
  lodOf(hull, lods, { min: LOD_MIN_PX }); hull.rotation.order = 'YXZ';
  const bow = bowOf(type, hull);
  const d0 = at * routeLength(route) + along, V = speed ?? T.speed, P = { x: 0, z: 0, yaw: 0 }, q = {};
  sail(route, d0, side, P);
  const sea = terrain ? terrain.landAt(P.x, P.z) : 0;
  const top = (x, z) => { const i = Math.floor((x - grid.x0) / CELL), j = Math.floor((z - grid.z0) / CELL); return grid.H[j * grid.nx + i] ?? 0; };
  const solid = { ...grid, x: 0, y: sea, z: 0, s: 0, c: 1 }, wake = makeWake(), group = new THREE.Group(); group.add(hull, wake);
  const S = {
    T, type, route, hull, group, sea, vel: new THREE.Vector3(), d: d0, v: V, sunkT: -1, gone: false, pose: P,
    parts: [...T.vital.map(([k, x, y, z, r, node]) => ({ kind: k, x, y, z, r, turn: 0, vital: true, hp: T.hp, node })),
      ...T.guns.map(([x, z, t = 0]) => ({ kind: 'spaag', model: 'ciws', x, y: top(x, z), z, r: 6, turn: t, hp: SHIP_HP.spaag })),
      ...T.vls.map(([x, z, t = 0]) => ({ kind: 'sam', model: 'vls', x, y: top(x, z), z, r: 7, turn: t, hp: SHIP_HP.sam }))],
    // what a vital part is drawn as: the hull's own pieces, if they're separate, in a list that blackens with it
    pieces: (p) => (p.node || []).map(n => hull.getObjectByName(n)).filter(Boolean),
    toWorld: (x, y, z, v) => hull.localToWorld(v.set(x, y, z)),
    point: (v) => hull.localToWorld(v.set((Math.random() - 0.5) * T.beam * 0.6, 8, (Math.random() - 0.5) * T.len * 0.8)),
    // (the take-off run in world terms: { a, u } a point on it and its way, kept up to date as the ship moves)
    lane: T.lane ? { a: [0, 0], u: [0, 1] } : null,
    sink() { if (S.sunkT >= 0) return; S.sunkT = 0; S.list = (Math.random() < 0.5 ? -1 : 1) * (0.3 + Math.random() * 0.25); S.trim = (Math.random() < 0.5 ? -1 : 1) * (0.1 + Math.random() * 0.07); },
    tick(dt) {
      if (S.gone) return;
      if (S.sunkT >= 0) { S.sunkT += dt; S.v = Math.max(0, S.v - dt * 0.7); }
      S.d += S.v * dt; sail(route, S.d, side, P); S.t = (S.t || 0) + dt;
      const k = S.sunkT < 0 ? 0 : THREE.MathUtils.smoothstep(S.sunkT, 1.5, 34), t1 = S.sunkT < 0 ? 0 : THREE.MathUtils.smoothstep(S.sunkT, 1, 20);
      hull.position.set(P.x, sea - T.deep * k * k, P.z);
      hull.rotation.set((S.trim || 0) * t1 + 0.002 * Math.sin(S.t * 0.5), P.yaw, (S.list || 0) * t1 + 0.006 * Math.sin(S.t * 0.37));
      hull.updateMatrixWorld(true);
      const s = Math.sin(P.yaw), c = Math.cos(P.yaw); S.vel.set(s * S.v, 0, c * S.v);
      Object.assign(solid, { x: P.x, z: P.z, y: hull.position.y, s, c });
      if (S.lane) { const L = T.lane; S.lane.a[0] = P.x + L.x * c + L.from * s; S.lane.a[1] = P.z - L.x * s + L.from * c; S.lane.u[0] = s; S.lane.u[1] = c; }
      if (S.sunkT > 5) S.solid(false);
      if (S.sunkT > 34) { S.gone = true; group.visible = false; }
      wakeStep();
    },
    solid(on) { if (!terrain) return; const i = terrain.solids.indexOf(solid); if (on && i < 0) terrain.solids.push(solid); else if (!on && i >= 0) terrain.solids.splice(i, 1); },
    reset() { Object.assign(S, { d: d0, v: V, sunkT: -1, gone: false, list: 0, trim: 0, t: Math.random() * 9 }); group.visible = true; S.solid(true); wake.material.opacity = 0.8; S.tick(0); },
  };
  function wakeStep() {
    const p = wake.geometry.attributes.position, far = T.len * 4.2; wake.material.opacity = 0.8 * Math.min(1, S.v / V);
    if (S.v < 0.3) { wake.visible = false; return; } wake.visible = true;
    for (let k = 0; k <= SEG; k++) {
      const b = far * (k / SEG) ** 1.35, w = bow.half(b) * 1.12 + 0.3 + Math.min(2.2, b * 0.09) + T.beam * (0.12 * Math.min(1, b / (T.len * 0.5)) + 1.1 * Math.max(0, b - T.len * 0.6) / far);   // (from a point where the bow meets the water, along the hull's sides, then spreading)
      sail(route, S.d + bow.z - 1.5 - b, side, q);
      const c = Math.cos(q.yaw), s = Math.sin(q.yaw); p.setXYZ(k * 2, q.x - c * w, sea + 0.35, q.z + s * w); p.setXYZ(k * 2 + 1, q.x + c * w, sea + 0.35, q.z - s * w);
    }
    p.needsUpdate = true;
  }
  S.reset();
  return S;
}
