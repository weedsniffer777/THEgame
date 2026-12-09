// The pilot in the seat: one low-poly seated pilot (tools/model/pilot_pack.py: from the MiG-21 source by NETRUNNER_pl,
// CC-BY), plain coloured, put in each seat a jet lists (at: [x, y, z] in its model's space, where the seat back meets
// the cushion; s: a scale for a roomier or tighter cockpit; lean: deg reclined further back about that point).
//   await addPilots(model, [{ at: [x, y, z], s, lean }, ...])
import * as THREE from 'three';

let proto = null;
function load() {
  proto ??= fetch(import.meta.env.BASE_URL + 'models/pilot.json').then(r => r.json()).then(J => {
    const g = new THREE.Group(); g.name = 'pilot';
    for (const p of J.parts) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(p.pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(p.nrm, 3));
      geo.setIndex(p.idx);
      // (the source's colours; its suit a darker olive, its visor glossy)
      const col = new THREE.Color().setRGB(p.col[0], p.col[1], p.col[2], THREE.LinearSRGBColorSpace);
      const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: col, roughness: Math.max(0.15, p.rough), metalness: 0 }));
      m.name = 'pilot_' + p.name; g.add(m);
    }
    return g;
  }).catch(() => null);
  return proto;
}
export async function addPilots(model, seats) {
  const g = await load(); if (!g || !seats?.length) return [];
  const out = [];
  for (const S of seats) {
    // (its origin is its own seat point; scaled up to a full-size pilot (1.12: ~0.93 m from the cushion to the helmet's
    // top); lean: deg turned back (+) or forward (-) about the seat point, for a seat reclined more or less than its own)
    const seat = g.clone();
    seat.position.fromArray(S.at); seat.scale.setScalar(1.12 * (S.s || 1)); seat.rotation.x = -(S.lean || 0) * Math.PI / 180;
    seat.userData.pilot = true; seat.name = 'pilot';
    model.add(seat); out.push(seat);
  }
  return out;
}
