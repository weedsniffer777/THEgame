import * as THREE from 'three';
import { Aircraft } from './aircraft.js';
import { atmosphere, RHO0 } from './atmosphere.js';

// A jet's performance, measured by flying its own flight model (the lobby's numbers), at a given altitude:
//  - vmax: the fastest level speed at full power (afterburner if it has one), m/s true;
//  - accel: the average level acceleration at full power from ~290 to ~430 kt, m/s per s;
//  - turn: the best instantaneous turn rate, deg/s: pulled to the instructor's G and AoA limits (what the player gets),
//    tried across the speed range.
const G = 9.81, DEG = Math.PI / 180;
const air = { rho: 1, soundSpeed: 340 };

// thrust minus drag in steady 1 G level flight at speed V (the flight model's own formulas, high-speed branch)
function excess(c, V, alt, e) {
  atmosphere(alt, air);
  const dyn = 0.5 * air.rho * V * V, mach = V / air.soundSpeed;
  const cl = c.mass * G / (dyn * c.wingArea);
  const smooth = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
  const wave = c.waveDrag * (smooth(c.machCrit, c.machPeak, mach) - 0.35 * smooth(c.machPeak, c.machPeak + 0.6, mach));
  const drag = dyn * c.wingArea * (c.cd0 + wave + c.inducedDrag * cl * cl);
  let thrust = e <= 1 ? c.thrustIdle + (c.thrustMil - c.thrustIdle) * e : c.thrustMil + (c.thrustAB - c.thrustMil) * Math.min((e - 1) / 0.1, 1);
  thrust *= Math.pow(air.rho / RHO0, c.thrustLapse) * (1 + c.ramThrust * mach);
  return thrust - drag;
}

export function jetPerf(c, { alt = 5000, maxG = 9, maxAoA = 20 } = {}) {
  const e = c.afterburner === 'none' || !c.thrustAB ? 1 : 1.1;
  // top speed: up from slow until thrust no longer beats drag (a hump it can't push through ends it too)
  let vmax = 100;
  for (let V = 100; V < 900; V += 1) { if (excess(c, V, alt, e) <= 0) break; vmax = V; }
  // acceleration: the mean excess over the band
  let acc = 0, n = 0;
  for (let V = 150; V <= Math.min(220, vmax - 5); V += 2) { acc += excess(c, V, alt, e) / c.mass; n++; }
  const accel = n ? acc / n : 0;
  // turn: flown, the stick held at what holds maxG (or maxAoA), as the instructor does; the flight path's own rate
  let turn = 0;
  const ac = new Aircraft(c), d0 = new THREE.Vector3(), d1 = new THREE.Vector3();
  for (let V = 70; V <= Math.min(vmax, 420); V += 10) {
    ac.reset(new THREE.Vector3(0, alt, 0), 0, V); ac.throttle = ac.engine = e;
    let best = 0;
    for (let k = 0; k < 120; k++) {                         // 1 s at 120 Hz
      atmosphere(ac.pos.y, air);
      const f = c, dyn = Math.max(0.5 * air.rho * ac.vel.lengthSq(), 1), ias = ac.vel.length() * Math.sqrt(air.rho / RHO0);
      const cl = maxG * f.mass * G / (dyn * f.wingArea * (ac.liftScale || 1));
      const aoa = Math.min(f.clMax * Math.atanh(Math.min(cl / f.clMax, 0.995)) / f.clAlpha, maxAoA * DEG);
      const u = Math.min(Math.max((ias - f.pitchLockStart) / (f.pitchLockEnd - f.pitchLockStart), 0), 1), lock = 1 - f.pitchLock * u * u * (3 - 2 * u);
      let pitch = Math.min(Math.sin(aoa) * f.pitchStability / (f.pitchControl * lock), 1);
      if (ac.t.g > maxG) pitch -= (ac.t.g - maxG) * 0.15;
      ac.input.pitch = pitch; ac.input.roll = ac.input.yaw = 0;
      d0.copy(ac.vel).normalize(); ac.step(1 / 120); d1.copy(ac.vel).normalize();
      best = Math.max(best, d0.angleTo(d1) * 120 / DEG);
    }
    turn = Math.max(turn, best);
  }
  return { vmax, accel, turn };
}
