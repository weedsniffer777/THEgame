import * as THREE from 'three';

// Our own gun pods (drawn here, no third-party model), each after a real type's photos and figures; nose toward +Z,
// centred on its middle, hung by two lugs on top. userData.muzzles: where its rounds leave (pod space).
//  - 'rotary': a six-barrel 20 mm rotary cannon pod (SUU-23/A style: 5.05 m long, 0.56 m across, ~6000 rounds a minute):
//    a long slim tube, a long tapering front fairing ending in a small ring round the barrel cluster's six muzzles, a
//    rounded tail, the spent-case chute under its back end, lugs 30 in apart;
//  - 'twin': a twin-barrel 23 mm cannon pod (UPK-23-250 style: ~3.2 m with the barrels, 0.5 m across, ~3400 a minute):
//    short and stout, a rounded tail, a tapering front with a wide opening the two barrels come out of side by side,
//    each ending in a long slotted muzzle brake and a round muzzle, a strap across the top of the opening, a louvred
//    grille on each side, small vents, lugs 250 mm apart.
export const GUNPOD = {
  rotary: { length: 5.05, radius: 0.28, lugs: 0.762 / 2 },
  twin: { length: 2.85, radius: 0.27, lugs: 0.125 },
};

let mats = null;
const getMats = () => mats ||= {
  body: new THREE.MeshStandardMaterial({ color: 0xb8bdc2, metalness: 0.55, roughness: 0.42 }),
  silver: new THREE.MeshStandardMaterial({ color: 0xc2c6ca, metalness: 0.75, roughness: 0.34 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x17191b, metalness: 0.2, roughness: 0.85, side: THREE.DoubleSide }),
  steel: new THREE.MeshStandardMaterial({ color: 0x2a2c2e, metalness: 0.7, roughness: 0.45 }),
};

// a lathed body: the profile [[r, z]...] tail to nose, turned round the Z axis
const lathe = (pts, mat, seg = 40) => new THREE.Mesh(new THREE.LatheGeometry(pts.map(([r, z]) => new THREE.Vector2(r, z)), seg).rotateX(Math.PI / 2), mat);
// (the profile of a curved end: from radius r0 at z0 to r1 at z1, easing in like an ogive, n points)
const ogive = (r0, z0, r1, z1, n = 14, p = 2) => Array.from({ length: n + 1 }, (_, k) => { const t = k / n; return [r1 + (r0 - r1) * (1 - Math.pow(t, p)), z0 + (z1 - z0) * t]; });
// (a rounded tail: from a point at z0 swelling to radius R at z1, where it meets the tube level; blunter for a lower q)
const dome = (z0, R, z1, n = 14, q = 0.6) => Array.from({ length: n + 1 }, (_, k) => { const t = k / n; return [Math.max(0.002, R * Math.pow(1 - (1 - t) ** 2, q)), z0 + (z1 - z0) * t]; });
const ring = (r, z, mat, tube = 0.006) => { const m = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 6, 40), mat); m.position.z = z; return m; };
const lugs = (g, R, dz, mat) => { for (const z of [-dz, dz]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.06, 0.07), mat); l.position.set(0, R + 0.02, z); g.add(l); } };

export function makeGunPod(type = 'rotary') {
  const M = getMats(), D = GUNPOD[type], L = D.length, R = D.radius, g = new THREE.Group();
  const tail = -L / 2, nose = L / 2;
  if (type === 'rotary') {
    // the body: a rounded tail (0.55 m), the tube, then the long front fairing (1.5 m) down to the muzzle ring
    const FR = 0.115;
    const prof = [[0.001, tail], ...dome(tail, R, tail + 0.55, 14, 0.62).slice(1),
      [R, nose - 1.6], ...ogive(R, nose - 1.6, FR, nose - 0.05, 18, 1.7).slice(1), [FR - 0.01, nose], [0.095, nose]];
    g.add(lathe(prof, M.body));
    g.add(ring(R + 0.002, nose - 1.6, M.body), ring(R + 0.002, tail + 0.95, M.body));   // (the fairing's and the tail's joints)
    // the barrel cluster in its recess: six barrels round a hub, held by the muzzle clamp, just out past the ring
    const rec = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.12, 24, 1, true).rotateX(Math.PI / 2), M.dark); rec.position.z = nose - 0.06; g.add(rec);
    const back = new THREE.Mesh(new THREE.CircleGeometry(0.095, 24), M.dark); back.position.z = nose - 0.12; g.add(back);
    const clamp = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.035, 24).rotateX(Math.PI / 2), M.steel); clamp.position.z = nose - 0.03; g.add(clamp);
    const muzzles = [];
    for (let k = 0; k < 6; k++) {
      const a = k * Math.PI / 3 + Math.PI / 6, x = Math.cos(a) * 0.05, y = Math.sin(a) * 0.05;
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.2, 12).rotateX(Math.PI / 2), M.steel); b.position.set(x, y, nose - 0.04); g.add(b);
      const bore = new THREE.Mesh(new THREE.CircleGeometry(0.009, 10), M.dark); bore.position.set(x, y, nose + 0.061); g.add(bore);
      muzzles.push(new THREE.Vector3(x, y, nose + 0.08));
    }
    // the spent-case chute under its back end: a small fairing with a dark slot
    const chute = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.34, 6, 16).rotateX(Math.PI / 2).scale(1, 0.55, 1), M.body); chute.position.set(0, -R + 0.012, tail + 1.15); g.add(chute);
    const slot = new THREE.Mesh(new THREE.PlaneGeometry(0.08, 0.26).rotateX(Math.PI / 2), M.dark); slot.position.set(0, -R - 0.03, tail + 1.15); g.add(slot);
    lugs(g, R, D.lugs, M.body);
    g.userData.muzzles = [new THREE.Vector3(0, 0, nose + 0.08)];   // (the cluster fires from its middle)
    g.userData.barrels = muzzles;
  } else {
    // the body: a rounded tail (0.48 m), the tube, then the front tapering (1.15 m) to the wide opening's lip
    const FR = 0.135;
    const prof = [[0.001, tail], ...dome(tail, R, tail + 0.48, 14, 0.55).slice(1),
      [R, nose - 1.15], ...ogive(R, nose - 1.15, FR, nose - 0.03, 16, 1.8).slice(1), [FR - 0.012, nose], [0.11, nose]];
    g.add(lathe(prof, M.silver));
    g.add(ring(R + 0.002, nose - 1.15, M.silver, 0.004), ring(R + 0.002, tail + 0.95, M.silver, 0.004));   // (panel joints)
    // the opening: a dark recess the barrels come out of, a strap across its top
    const rec = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.16, 24, 1, true).rotateX(Math.PI / 2), M.dark); rec.position.z = nose - 0.08; g.add(rec);
    const back = new THREE.Mesh(new THREE.CircleGeometry(0.11, 24), M.dark); back.position.z = nose - 0.16; g.add(back);
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.035, 0.06), M.silver); strap.position.set(0, 0.1, nose + 0.005); g.add(strap);
    // two barrels side by side, each a slotted muzzle brake (five holes a side) ending in a round muzzle
    const muzzles = [];
    for (const x of [-0.058, 0.058]) {
      const y = -0.012;
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.2, 12).rotateX(Math.PI / 2), M.steel); b.position.set(x, y, nose + 0.0); g.add(b);
      const BL = 0.26, bz = nose + 0.1 + BL / 2;
      const brake = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.066, BL), M.steel); brake.position.set(x, y, bz); g.add(brake);
      for (let k = 0; k < 5; k++) for (const s of [-1, 1]) {
        const h = new THREE.Mesh(new THREE.PlaneGeometry(0.03, 0.034).rotateY(s * Math.PI / 2), M.dark);
        h.position.set(x + s * 0.0285, y, bz - BL / 2 + 0.035 + k * 0.046); g.add(h);
      }
      const mz = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.05, 18).rotateX(Math.PI / 2), M.steel); mz.position.set(x, y, nose + 0.1 + BL + 0.022); g.add(mz);
      const bore = new THREE.Mesh(new THREE.CircleGeometry(0.022, 14), M.dark); bore.position.set(x, y, nose + 0.1 + BL + 0.051); g.add(bore);
      muzzles.push(new THREE.Vector3(x, y, nose + 0.1 + BL + 0.06));
    }
    // a louvred grille on each side near the front, two small vents further back, low down
    for (const s of [-1, 1]) {
      const gz = nose - 1.32, gx = s * (R + 0.002);
      const grille = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.15).rotateY(s * Math.PI / 2), M.dark); grille.position.set(gx, 0.05, gz); g.add(grille);
      for (let k = 0; k < 7; k++) { const sl = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.15, 0.007), M.silver); sl.position.set(s * (R + 0.006), 0.05, gz - 0.07 + k * 0.0235); g.add(sl); }
      for (const vz of [tail + 1.05, tail + 0.7]) {
        const v = new THREE.Mesh(new THREE.PlaneGeometry(0.075, 0.085).rotateY(s * Math.PI / 2), M.dark);
        const a = -0.25; v.position.set(s * Math.cos(a) * (R + 0.002), Math.sin(a) * (R + 0.002), vz); v.rotation.z = s * a; g.add(v);
      }
    }
    lugs(g, R, D.lugs, M.silver);
    g.userData.muzzles = muzzles;
  }
  g.traverse(o => { if (o.isMesh) o.userData.noSplit = o.userData.noBulk = true; });
  return g;
}
