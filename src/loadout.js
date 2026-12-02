// What a jet carries: its fixed weapons (the gun and its heat seekers: always) and one special on its other stations
// (config.js HANGAR: the specials each jet can take, its default; STORES: each store's weight, drag and gun). The
// special is picked per jet in the lobby and kept in the save (save.specials); the tutorial flies the default.
import * as THREE from 'three';
import { HANGAR, STORES } from './config.js';

export const planeOf = (id) => HANGAR.find(p => p.id === id) || HANGAR[0];
// the special a jet flies with: the one picked for it, else its default (one it can't take: the default)
export function specialOf(save, id) {
  const p = planeOf(id), k = save?.specials?.[id];
  return p.specials.some(([s]) => s === k) ? k : p.special;
}
// how many of it (rockets: the rockets; missiles and gun pods: each one)
export const countOf = (id, kind) => planeOf(id).specials.find(([s]) => s === kind)?.[1] || 0;
// how many stores hang for it (rockets: a pod per five)
export const storesOf = (kind, n) => kind === 'rocket' ? Math.round(n / STORES.rocket.rockets) : kind === 'none' ? 0 : n;

// the jet's numbers with the special's stores on: their weight and drag on top of its own (seen through its config,
// so the tuning panel's changes still show)
export function armedCfg(cfg, id, kind) {
  const S = STORES[kind], n = storesOf(kind, countOf(id, kind));
  if (!S || !n) return cfg;
  return Object.create(cfg, {
    mass: { get: () => cfg.mass + S.mass * n, enumerable: true },
    cd0: { get: () => cfg.cd0 + S.drag * n / cfg.wingArea, enumerable: true },
  });
}

// the F-5's stations (its model space less the CG, as the other jets give theirs): the heat seekers on the outer
// pylons and the wingtip rails; a special on the outer pylons (undersides at 1.149), its heat seekers then moved onto
// the inner pylons (undersides at 1.145): a pod under an inner pylon would sit on the main wheel and its strut, which
// reach up to 0.83 there (hang points: where a pod's top sits, less 0.075; a missile's centre is given as such)
const CG_F5 = new THREE.Vector3(0, 1.9, -0.6);
const b5 = (x, y, z) => new THREE.Vector3(x, y, z).sub(CG_F5);
const F5_OUTER = [b5(3.255, 1.074, -1.15), b5(-3.415, 1.074, -1.15)];
const F5_STATIONS = {
  rails: [b5(3.255, 1.07, -1.15), b5(-3.415, 1.07, -1.15), b5(4.12, 1.31, -1.1), b5(-4.12, 1.31, -1.1)],
  kinds: ['ir', 'ir', 'ir', 'ir'],
  railsWith: [b5(2.265, 1.07, -0.8), b5(-2.425, 1.07, -0.8), b5(4.12, 1.31, -1.1), b5(-4.12, 1.31, -1.1)],   // (with a special on)
  special: { 'gunpod-rotary': F5_OUTER, rocket: F5_OUTER },
};
// a special hung on a jet: the station lists the weapons read (jet.rails / railKinds: missiles; jet.podStations:
// rocket pods; jet.gunPods: gun pods), its fixed heat seekers kept
export function arm(jet, kind) {
  const st = jet.stations || F5_STATIONS, at = (kind !== 'none' && st.special[kind]) || [];
  jet.rails = [...(kind === 'long' ? at : []), ...(at.length && st.railsWith || st.rails)];
  jet.railKinds = [...(kind === 'long' ? at.map(() => 'long') : []), ...st.kinds];
  jet.podStations = kind === 'rocket' ? at : [];
  jet.gunPods = kind.startsWith('gunpod-') ? at.map(p => ({ p, type: kind.slice(7) })) : [];
  jet.special = kind;
  return jet;
}
