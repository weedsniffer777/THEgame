// What a jet carries: its fixed weapons (the gun and its heat seekers: always) and one special on its other stations
// (config.js HANGAR: the specials each jet can take, its default; STORES: each store's weight, drag and gun). The
// special is picked per jet in the lobby and kept in the save (save.specials); the tutorial flies the default.
import * as THREE from 'three';
import { HANGAR, DEV_LOADOUTS, STORES, PRICES, FLARE_UP } from './config.js';

export const planeOf = (id) => HANGAR.find(p => p.id === id) || DEV_LOADOUTS.find(p => p.id === id) || HANGAR[0];
// the special a jet flies with: the one picked for it, else its default (one it can't take: the default)
export function specialOf(save, id) {
  const p = planeOf(id), k = save?.specials?.[id];
  return p.specials.some(([s]) => s === k) && owns(save, id, k) ? k : p.special;
}
// (a special with a price (config.js PRICES) is the jet's once bought: save.owned)
// the flares a jet carries: its own (n) and what's been bought for it (config.js FLARE_UP; save.flareUp: how many times)
export const flareUps = (save, id) => Math.min(FLARE_UP.price.length, save?.flareUp?.[id] || 0);
export const flaresOf = (save, id, n = 30) => n + FLARE_UP.add * flareUps(save, id);
export const priceOf = (id, k) => PRICES[`${id}:${k}`] || 0;
export const owns = (save, id, k) => !priceOf(id, k) || (save?.owned || []).includes(`${id}:${k}`);
// how many of it (rockets: the rockets; missiles and gun pods: each one)
export const countOf = (id, kind) => planeOf(id).specials.find(([s]) => s === kind)?.[1] || 0;
// how many stores hang for it (rockets: a pod per five)
// (a special's store: the jet's own version of it, else the common one)
export const storeOf = (id, kind) => STORES[`${id}:${kind}`] || STORES[kind];
export const storesOf = (kind, n) => kind === 'rocket' ? Math.round(n / STORES.rocket.rockets) : kind === 'none' ? 0 : n;

// the jet's numbers with the special's stores on: their weight and drag on top of its own (seen through its config,
// so the tuning panel's changes still show)
// (left: what's still hanging, { m, d } shares 0..1 of the full load's weight and drag (weapons.js storesLeft: missiles
// and bombs gone once fired or dropped, emptied rocket pods lighter but as draggy); none given: the full load, as the
// hangar's figures are)
export function armedCfg(cfg, id, kind, left) {
  const S = storeOf(id, kind), n = storesOf(kind, countOf(id, kind));
  if (!S || !n) return cfg;
  return Object.create(cfg, {
    mass: { get: () => cfg.mass + S.mass * n * (left ? left().m : 1), enumerable: true },
    cd0: { get: () => cfg.cd0 + S.drag * n / cfg.wingArea * (left ? left().d : 1), enumerable: true },
    baseMass: { get: () => cfg.baseMass ?? cfg.mass, enumerable: true },   // (the jet's own: its rotation speed rises with the load)
  });
}

// the F-5's stations (its model space less the CG, as the other jets give theirs): the heat seekers on the outer
// pylons and the wingtip rails; a special on the inner pylons (undersides at 1.145; hang points: where a pod's top
// sits, less 0.075; a missile's centre is given as such)
const CG_F5 = new THREE.Vector3(0, 1.9, -0.6);
const b5 = (x, y, z) => new THREE.Vector3(x, y, z).sub(CG_F5);
const F5_INNER = [b5(2.425, 1.07, -0.8), b5(-2.425, 1.07, -0.8)];
const F5_STATIONS = {
  rails: [b5(3.415, 1.094, -1.15), b5(-3.415, 1.094, -1.15), b5(4.19, 1.386, -1.1), b5(-4.19, 1.386, -1.1)],
  kinds: ['ir', 'ir', 'ir', 'ir'],
  special: { 'gunpod-rotary': F5_INNER },
};
// a special hung on a jet: the station lists the weapons read (jet.rails / railKinds: missiles; jet.podStations:
// rocket pods; jet.gunPods: gun pods), its fixed heat seekers kept
export function arm(jet, kind) {
  const st = jet.stations || F5_STATIONS, at = (kind !== 'none' && st.special[kind]) || [];
  const msl = kind === 'long' || kind === 'heavy' || kind === 'agm';   // (missile specials: hung on rails like the fixed heat seekers)
  jet.rails = [...(msl ? at : []), ...st.rails];
  jet.railKinds = [...(msl ? at.map(() => kind) : []), ...st.kinds];
  jet.podStations = kind === 'rocket' ? at : [];
  jet.bombStations = kind === 'bomb' || kind === 'bomb250' || kind === 'gbomb' ? at : [];
  jet.bombType = kind === 'bomb250' ? 'fab250' : kind === 'gbomb' ? 'gbomb' : 'mk84';   // (bomb.js BOMB_TYPES: the F-16's big bombs, the Su-25's 250 kg class)
  jet.gunPods = kind.startsWith('gunpod-') ? at.map(p => ({ p, type: kind.slice(7) })) : [];
  jet.special = kind;
  return jet;
}
// a jet's own drop tanks (the Su-25's, on its innermost pylons) shown unless its special takes their pylons; called
// when the special's stores show (the lobby swaps them once the new ones are ready)
export function showTanks(jet) {
  const off = !!jet.stations?.noTanks?.includes(jet.special);
  jet.model.traverse(o => {
    if (o.userData.droptank) o.visible = !off;
    // pieces that come and go with a special (the F-16's inner pylons only with bombs; its middle rails without them)
    if (o.userData.onlyWith) o.visible = o.userData.onlyWith === jet.special;
    if (o.userData.offWith) o.visible = o.userData.offWith !== jet.special;
  });
}
