// One jet of the scene editor: the game's own model, stores, burner and vapour, posed as if it had just flown the
// move it's given. The effects are the game's (weapons.js), run along the way it would have come: the path is worked
// out backwards from where it stands (its pull, its roll, gravity), then flown forwards over the last few seconds, so
// vapour, wingtip trails and contrails bend as they should.
import * as THREE from 'three';
import * as C from '../config.js';
import { loadJet, viewerAnim } from '../jet.js';
import { loadSu25 } from '../su25.js';
import { loadF16New } from '../f16new.js';
import { loadSu30 } from '../su30.js';
import { loadF35 } from '../f35.js';
import { loadF22 } from '../f22.js';
import { arm, showTanks, planeOf, storeOf } from '../loadout.js';
import { createWeapons } from '../weapons.js';
import { createHeatHaze } from '../heatHaze.js';
import { NOZZLES } from '../jet.js';

const at = (f) => `models/jets/${f}.gltf.json`;
export const TYPES = {
  f22: { name: 'F-22', load: () => loadF22(at('f22'), C.F22), cfg: C.F22, w: C.F22_WEAPONS, bays: true },
  su30: { name: 'Su-30', load: () => loadSu30(at('su30'), C.SU30, { stars: true }), cfg: C.SU30, w: C.SU30_WEAPONS },
  f35: { name: 'F-35', load: () => loadF35(at('f35'), C.F35), cfg: C.F35, w: C.F35_WEAPONS, bays: true },
  f16: { name: 'F-16', load: () => loadF16New(at('f16n'), C.F16), cfg: C.F16, w: C.F16_WEAPONS },
  su25: { name: 'Su-25', load: () => loadSu25(at('su25'), C.SU25), cfg: C.SU25, w: C.SU25_WEAPONS },
  f5: { name: 'F-5', load: () => loadJet(at('f5'), C.F5), cfg: C.F5, w: {} },
};
export const specialsOf = (type) => planeOf(type).specials.map(([k, n]) => [k, k === 'none' ? 'No extra weapons' : `${storeOf(type, k).name} ×${n}`]);
export const burns = (type) => TYPES[type].cfg.afterburner !== 'none';

// the moves: which way it was going into the turn (bank: level turns lean over as their pull asks), and how it rolls
export const MOVES = { straight: { name: 'Straight' }, left: { name: 'Turn left', turn: -1 }, right: { name: 'Turn right', turn: 1 }, up: { name: 'Pull up' }, rollL: { name: 'Roll left', roll: -1 }, rollR: { name: 'Roll right', roll: 1 } };
export const pullOf = (d) => d.move === 'straight' ? 1 : 1 + 8 * d.hard;   // (G)
export const bankOf = (d) => (MOVES[d.move].turn || 0) * Math.acos(1 / Math.max(pullOf(d), 1.02)) * 180 / Math.PI;

// how strong the wingtip trails are: with the maneuver, stronger the harder (ticked on a jet flying straight: in full)
export const tipsOf = (d) => d.move === 'straight' ? 1 : Math.min(0.15 + 1.4 * d.hard, 1);
export const newJet = (type) => ({ type, special: type === 'su25' ? 'rocket' : 'none', p: [0, 0, 0], q: [0, 0, 0, 1], move: 'straight', hard: 0.6, vapour: 0, engine: burns(type) ? 1.1 : 1, tips: false, contrail: false, cone: false, gear: false, brake: false, bays: false, seed: 1 + Math.floor(Math.random() * 1e6) });

const G = 9.81, V = 240, X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);
const rng = (a) => () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
let clock = 100;

export async function buildJet(d, scene, terrain, renderer) {
  const T = TYPES[d.type], jet = await T.load();
  arm(jet, d.special); showTanks(jet);
  const group = new THREE.Group(); group.add(jet.object); scene.add(group);
  jet.object.updateMatrixWorld(true);
  // its outline: points of the airframe's skin, as it flies (gear up), for the frame round it and for picking it up
  const cloud = [], box = new THREE.Box3();
  function outline() {
    cloud.length = 0; box.makeEmpty(); jet.object.updateMatrixWorld(true);
    const inv = jet.object.matrixWorld.clone().invert(), m = new THREE.Matrix4(), v = new THREE.Vector3();
    const shown = (o) => { for (; o && o !== group; o = o.parent) if (!o.visible) return false; return true; };
    jet.object.traverse(o => {
      if (!o.isMesh || !o.material?.isMeshStandardMaterial || o.material.transparent || !shown(o)) return;
      const P = o.geometry.attributes.position; m.multiplyMatrices(inv, o.matrixWorld);
      for (let i = 0; i < P.count; i += Math.max(1, Math.floor(P.count / 500))) { v.fromBufferAttribute(P, i).applyMatrix4(m); if (v.lengthSq() < 400) { box.expandByPoint(v); cloud.push(v.clone()); } }
    });
  }
  const ac = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), vel: new THREE.Vector3(), t: { g: 1, aoa: 0, ias: 250, mach: 0.8 }, input: {}, engine: 1, gear: 0, onGround: false };
  const weapons = await createWeapons(group, jet, ac, { ...C.WEAPONS, ...T.w }, terrain, null);
  const haze = createHeatHaze(renderer, jet.model, jet.nozzles || NOZZLES, jet.hazeBig || 1);
  const mats = new Set(); jet.object.traverse(o => { if (o.isMesh) for (const m of [o.material].flat()) if (m.isMeshStandardMaterial) mats.add(m); });
  const base = [...mats].map(m => [m, m.metalness, m.color.clone(), m.envMapIntensity]);
  let steps = 160;
  const pos = new THREE.Vector3(), quat = new THREE.Quaternion();

  const J = {
    d, jet, box, cloud, outline, group, weapons,
    // calmer reflections under the studio light (0 the sky as it is .. 1)
    studio(k) { for (const [m, metal, col, env] of base) { m.envMapIntensity = env * (1 - 0.55 * k); if (d.type === 'f22' && m.map) { m.metalness = metal * (1 - 0.55 * k); m.color.copy(col).multiplyScalar(1 + 0.12 * k); } } },
    // the airframe: its surfaces, gear, nozzles, flames (n: how many frames its slow parts get to move)
    pose(n = steps) {
      const roll = MOVES[d.move].roll || 0, hard = d.move === 'straight' ? 0 : d.hard;
      const was = { ...viewerAnim };
      Object.assign(viewerAnim, { active: true, cycle: false, pitch: roll ? 0 : hard * 0.7, roll: roll * hard, yaw: 0, airbrake: d.brake ? 1 : 0, engine: d.engine, aoa: roll ? 2 : 1.5 + hard * 13, gear: d.gear ? 1 : 0, canopy: 0, mach: d.cone ? 1 : 0, flaps: d.gear ? 1 : roll ? 0 : hard * 0.7, bays: d.bays ? 1 : 0, fold: 0, gunDoor: 0 });
      for (let k = 0; k < n; k++) jet.animate({ input: {}, gear: 0, t: { ias: 250, aoa: 0 } }, clock += 1 / 30);
      Object.assign(viewerAnim, was); steps = 1;
    },
    settle() { steps = 160; },
    place(origin) { pos.fromArray(d.p).add(origin); quat.fromArray(d.q).normalize(); jet.object.position.copy(pos); jet.object.quaternion.copy(quat); jet.object.updateMatrixWorld(true); J.pos = pos; J.quat = quat; },
    // the air round it: flown again along the way it came
    air(camera) {
      const rand = Math.random; Math.random = rng(d.seed);
      try {
        weapons.clearFx(); weapons.S.simT = (weapons.S.simT || 0) + 100; weapons.S.tips = d.tips ? tipsOf(d) : 0; weapons.S.trailGap = 2.5;
        const T1 = d.contrail ? 60 : 2.4, hard = d.move === 'straight' ? 0 : d.hard, roll = (MOVES[d.move].roll || 0) * hard * 3.2, g0 = pullOf(d);
        // backwards from the pose: the pull holds for the last 5 s, easing in over the 4 before that
        const way = [], p = pos.clone(), q = quat.clone(), up = new THREE.Vector3(), nose = new THREE.Vector3(), v = new THREE.Vector3(), w = new THREE.Vector3(), a = new THREE.Vector3(), dq = new THREE.Quaternion();
        const aoa = (MOVES[d.move].roll ? 2 : 1.5 + hard * 13) * Math.PI / 180;
        for (let t = 0; t < T1;) {
          const dt = t < 2.5 ? 1 / 60 : t < 9.2 ? 1 / 24 : 0.2, k = 1 - THREE.MathUtils.smoothstep(t, 5, 9);
          way.push([dt, p.clone(), q.clone(), t]);
          up.set(0, 1, 0).applyQuaternion(q); nose.copy(Z).applyQuaternion(q);
          v.copy(nose).applyAxisAngle(w.copy(X).applyQuaternion(q), aoa * k).normalize().multiplyScalar(V);
          if (hard && !roll) { a.copy(up).multiplyScalar(g0 * G * k); a.y -= G * k; } else a.set(0, 0, 0);   // (a roll, or no turn: straight on)
          a.addScaledVector(v, -a.dot(v) / (V * V));
          w.crossVectors(v, a).multiplyScalar(1 / (V * V)); const r = w.length();
          p.addScaledVector(v, -dt); if (r > 1e-6) q.premultiply(dq.setFromAxisAngle(w.multiplyScalar(1 / r), -r * dt));
          if (roll && k > 0) q.premultiply(dq.setFromAxisAngle(nose, -roll * k * dt));
          t += dt;
        }
        const tt = ac.t; tt.mach = d.cone ? 1.0 : 0.8;
        for (let i = way.length - 1; i >= 0; i--) {
          const [dt, wp, wq] = way[i];
          ac.pos.set(wp.x, 0, wp.z); ac.quat.copy(wq); ac.vel.copy(Z).applyQuaternion(wq).applyAxisAngle(w.copy(X).applyQuaternion(wq), aoa).multiplyScalar(V);
          weapons.S.simT += dt;
          if (i < 160) { tt.g = 1 + 8 * d.vapour; tt.aoa = 0; weapons.vapour(dt, wp, wq); }
          // (the contrail laid a little ahead of time, so it forms close behind the jet, in the picture with it)
          if (d.contrail && way[i][3] >= 0.2) { let m = i; while (m > 0 && way[i][3] - way[m][3] < 0.2) m--; weapons.contrailsStep(way[m][1], way[m][2], true, 0.42); }
          weapons.render(camera, dt, weapons.S.simT, 1, wp, wq, renderer);
        }
        ac.pos.copy(pos); ac.quat.copy(quat);
        const sim = weapons.S.simT; weapons.step(1e-4, sim); weapons.S.simT = sim;
      } finally { Math.random = rand; }
    },
    draw(camera) { weapons.render(camera, 0, weapons.S.simT, 1, pos, quat, renderer); },
    shimmer(camera) {   // (fainter than in the game: standing still, its ripples would read as damage to the flame)
      const e = d.engine, ab = THREE.MathUtils.clamp((e - 1) / 0.1, 0, 1);
      if (e > 0.02) haze.render(camera, 0.4 * (burns(d.type) ? 0.12 + Math.min(e, 1) * 0.48 + ab * 0.4 : 0.15 + Math.min(e, 1) * 0.75), d.seed % 50, ab * (jet.plumeLen || 0));
    },
    remove() { scene.remove(group); group.traverse(o => { if (o.isMesh || o.isPoints) o.geometry.dispose(); }); for (const m of mats) { for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) m[k]?.dispose(); m.dispose(); } },
  };
  J.pose(160); outline(); jet.length = Math.min(box.max.z - box.min.z, 24);
  return J;
}
