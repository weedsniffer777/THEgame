// The pilot in the seat: one low-poly seated pilot (tools/model/pilot_pack.py: from the MiG-21 source by NETRUNNER_pl,
// CC-BY), plain coloured, put in each seat a jet lists (seat: [x, y, z] in its model's space, where the seat back meets
// the cushion; s: a scale for a roomier or tighter cockpit; lean: deg turned forward about its hips, default 8).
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
    // (sat a little more upright than the source's reclined pose: turned forward about its hips, 8 deg unless the seat
    // says otherwise)
    const p = new THREE.Group(), body = g.clone(), lean = (S.lean ?? 8) * Math.PI / 180, hip = new THREE.Vector3(0, 0.2, 0.2);
    body.position.copy(hip).negate(); p.add(body);
    const hold = new THREE.Group(); hold.position.copy(hip); hold.rotation.x = lean; hold.add(p);
    const seat = new THREE.Group(); seat.add(hold);
    seat.position.fromArray(S.at); seat.scale.setScalar(S.s || 1);
    seat.userData.pilot = true; seat.name = 'pilot';
    model.add(seat); out.push(seat);
  }
  return out;
}
