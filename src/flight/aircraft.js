import * as THREE from 'three';
import { atmosphere, RHO0 } from './atmosphere.js';

// Body frame: +Z forward (nose), +Y up, +X left wing.
const G = 9.81;
const DEG = Math.PI / 180;
const _v = new THREE.Vector3(), _f = new THREE.Vector3(), _a = new THREE.Vector3();
const _fwd = new THREE.Vector3(), _up = new THREE.Vector3(), _right = new THREE.Vector3();
const _lift = new THREE.Vector3(), _side = new THREE.Vector3();
const _qi = new THREE.Quaternion(), _dq = new THREE.Quaternion(), _w = new THREE.Vector3();
const air = {};

const smooth = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };

// High up the air is thin, and the jets behave like it (HIGH, in config: the same for every jet):
//  - the arcade lift help (the guaranteed G at low airspeed) is a low-level thing: it fades out from 9 km to 12 km, so
//    up there the wing's own lift is all there is, and flying slow means a high angle of attack, then a stall;
//  - from ~26,000 ft up the engines lose power faster than the air thins (stratoLapse, from `tropo`): steady climbs
//    die out at ~41,000 (Su-25), ~45,000 (F-5), ~51,000 ft (F-16); higher only in a zoom climb, trading speed;
//  - the wing's best lift drops with Mach (buffet): high and fast, the margin between stall and the transonic drag
//    rise narrows (the 'coffin corner').
export const HIGH = { floorFrom: 9000, floorTo: 12000, tropo: 8000, stratoLapse: 2.2, buffetMach: [0.75, 1.15], buffetLoss: 0.3 };
export function highAlt(h, mach) {
  const sm = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
  return {
    floor: 1 - sm(HIGH.floorFrom, HIGH.floorTo, h),                                       // share of the arcade lift help left
    thrust: h > HIGH.tropo ? Math.exp(-(h - HIGH.tropo) / 6341.6 * (HIGH.stratoLapse - 1)) : 1,   // extra lapse high up
    clMax: 1 - HIGH.buffetLoss * sm(HIGH.buffetMach[0], HIGH.buffetMach[1], mach),
  };
}

// how much of the full roll rate there is at an airspeed: it builds up to full by rollFullIAS, but slow flight keeps a
// working share of it (rollLowFloor, ~40 %, from ~30 m/s up), so rolling never goes sluggish near the slow end
export function rollAuthority(c, ias) {
  const s = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
  return Math.max(s(0, c.rollFullIAS, ias), (c.rollLowFloor ?? 0.4) * s(15, 45, ias));
}
const VEC_G = [12, 14];
// how much of the post-stall freedom (held) a jet gets at its speed: all of it, but for one with a cap (cfg.vectorFreeG,
// the F-22) less the more G its wing could pull there, so fast it stays within its normal limits
export const postStallFree = (ac) => { const f = ac.cfg.vectorFreeG; return f ? 1 - smooth(f[0], f[1], ac.t.gAv || 0) : 1; };
export class Aircraft {
  constructor(cfg) {
    this.cfg = cfg;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this.p = 0; this.q = 0; this.r = 0; this.wFp = 0; this.liftScale = 1;        // roll right, pitch up, yaw right rates (rad/s)
    this.input = { pitch: 0, roll: 0, yaw: 0 };
    this.throttle = 1;                          // 0..1 dry, above 1 = afterburner
    this.airbrake = 0; this.airbrakeCmd = 0;
    this.gear = 0; this.gearCmd = 0;            // landing gear: 0 up, 1 down (moves over gearTime s)
    this.engine = 1;                            // spooled power, same scale
    this.t = { speed: 0, ias: 0, mach: 0, aoa: 0, beta: 0, g: 1, stall: 0, alt: 0 };
  }

  reset(pos, heading, speed) {
    this.pos.copy(pos);
    const h = heading * DEG;
    const dir = new THREE.Vector3(Math.sin(h), 0, -Math.cos(h));
    this.quat.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    this.vel.copy(dir).multiplyScalar(speed);
    this.p = this.q = this.r = 0;
    this.throttle = this.engine = 1;
    this.gear = this.gearCmd = 0;
    // start trimmed for level flight: nose up at the angle of attack that makes 1 G, the stick holding it there
    // (otherwise the first moments fly at zero lift and the G readout starts near 0)
    const c = this.cfg; atmosphere(pos.y, air);
    const dyn = 0.5 * air.rho * speed * speed, cl = c.mass * G / Math.max(dyn * c.wingArea, 1);
    const aoa = Math.min(c.clMax * Math.atanh(Math.min(cl / c.clMax, 0.95)) / c.clAlpha, 12 * DEG);
    this.quat.multiply(_dq.setFromAxisAngle(_v.set(1, 0, 0), -aoa));
    this.input.pitch = Math.sin(aoa) * c.pitchStability / c.pitchControl;
    this.t.g = 1;
  }

  liftCoef(alpha, clMaxK = this._clK ?? 1) {
    const c = this.cfg, a = Math.abs(alpha), s = c.stallAoA * DEG, cm = c.clMax * clMaxK;
    const pre = cm * Math.tanh(c.clAlpha * a / cm);
    const post = c.postStallCl * Math.sin(2 * a);
    const k = smooth(s, s + c.stallWidth * DEG, a);
    return Math.sign(alpha) * (pre * (1 - k) + post * k);
  }

  step(dt) {
    const c = this.cfg, t = this.t;
    atmosphere(this.pos.y, air);
    const V = this.vel.length();
    const dyn = 0.5 * air.rho * V * V;
    const mach = V / air.soundSpeed;
    const ias = V * Math.sqrt(air.rho / RHO0);
    const hi = highAlt(this.pos.y, mach); this._clK = hi.clMax;

    _fwd.set(0, 0, 1).applyQuaternion(this.quat);
    _up.set(0, 1, 0).applyQuaternion(this.quat);
    _right.set(-1, 0, 0).applyQuaternion(this.quat);

    _v.copy(this.vel).applyQuaternion(_qi.copy(this.quat).invert());
    const alpha = V > 1 ? Math.atan2(-_v.y, _v.z) : 0;
    const beta = V > 1 ? Math.atan2(_v.x, Math.hypot(_v.y, _v.z)) : 0;
    const stall = smooth(c.stallAoA * DEG * 0.9, c.stallAoA * DEG * 1.4, Math.abs(alpha));

    // forces
    _f.set(0, 0, 0);
    _a.set(0, 0, 0);
    if (V > 1) {
      const vdir = _v.copy(this.vel).divideScalar(V);
      const cl = this.liftCoef(alpha);
      const wave = c.waveDrag * (smooth(c.machCrit, c.machPeak, mach) - 0.35 * smooth(c.machPeak, c.machPeak + 0.6, mach));
      this.airbrake += Math.sign(this.airbrakeCmd - this.airbrake) * Math.min(Math.abs(this.airbrakeCmd - this.airbrake), c.airbrakeRate * dt);
      // (the gear goes up and down at any speed: no limit, no damage)
      this.gear += Math.sign(this.gearCmd - this.gear) * Math.min(Math.abs(this.gearCmd - this.gear), dt / (c.gearTime || 4));
      // arcade lift: below corner speed the wing is allowed a guaranteed share of the G limit at full AoA
      // (about 4.7 G at 100 kt, 6.5 G at 145 kt, all of it from ~230 kt). The extra lift costs extra drag,
      // so slow, tight turns trade airspeed.
      const floorT = Math.min(Math.max((ias - c.gFloorStartIAS) / (c.gFloorFullIAS - c.gFloorStartIAS), 0), 1);
      const gFloor = c.gFloorMax * Math.pow(floorT, c.gFloorCurve) * hi.floor;
      const clFull = this.liftCoef(c.gFloorAoA * DEG);
      // (post-stall held and the nose past the stall: none of the arcade help, the wing's real lift alone, so the flight path
      // keeps its way while the nose rises: a cobra, not a loop)
      // (let go with the nose still past the stall (c.postStallAoA jets): it stays post-stall until it's back under it,
      // this._hiK, so letting go doesn't snap the nose back down to the normal limit)
      this._hiK = c.postStallAoA ? smooth(c.stallAoA * DEG, (c.stallAoA + 20) * DEG, Math.abs(alpha)) : 0;
      const psE = Math.max(this.postStall || 0, this._hiK);
      const psk = psE * smooth(c.stallAoA * 0.75 * DEG, c.stallAoA * 1.2 * DEG, Math.abs(alpha));
      this._psk = psk;
      const boost = 1 + (Math.max(1, gFloor * c.mass * G / Math.max(dyn * c.wingArea * clFull, 1)) - 1) * (1 - psk);
      const lm = this.damageFx?.liftMul ?? 1;                // missing lifting / stabilising surfaces: less G for a given AoA
      this.liftScale = boost * lm;
      const clEff = cl * boost * lm;
      const cd = c.cd0 + wave + c.inducedDrag * cl * cl + c.stallDrag * stall + (c.highAoADrag || 0) * stall * Math.sin(alpha) ** 2 + c.airbrakeDrag * this.airbrake + (c.gearDrag || 0) * (this.gear || 0)
        + c.boostDrag * Math.max(0, clEff - cl) * (1 + (c.lowSpeedBleed || 0) * (1 - smooth(c.gFloorStartIAS, c.lowSpeedBleedIAS || 80, ias)) ** 2);
      _lift.crossVectors(_right, vdir).normalize().multiplyScalar(dyn * c.wingArea * clEff);
      _side.set(1, 0, 0).applyQuaternion(this.quat);
      _side.addScaledVector(vdir, -_side.dot(vdir)).normalize().multiplyScalar(-dyn * c.wingArea * c.sideForce * (this.sideBoost || 1) * beta);   // (sideBoost: touch screens with the gear down fly flat rudder turns, main.js)
      _a.add(_lift).add(_side).addScaledVector(vdir, -dyn * c.wingArea * cd * (this.damageFx?.dragMul ?? 1));
    }
    // engine
    const spool = this.throttle > this.engine ? c.spoolUp : c.spoolDown;
    this.engine += Math.sign(this.throttle - this.engine) * Math.min(Math.abs(this.throttle - this.engine), spool * dt * (this.throttle > 1 ? 3 : 1));
    const e = this.engine;
    let thrust = e <= 1 ? c.thrustIdle + (c.thrustMil - c.thrustIdle) * e : c.thrustMil + (c.thrustAB - c.thrustMil) * Math.min((e - 1) / 0.1, 1);
    thrust *= Math.pow(air.rho / RHO0, c.thrustLapse) * (1 + c.ramThrust * mach) * hi.thrust;
    _a.addScaledVector(_fwd, thrust);
    // how fast the flight path itself is turning in the pitch plane: damping only resists rotation beyond this,
    // so a steady hard turn isn't fought by the damper (real pitch damping is tiny at these speeds)
    // arcade turn rate: lift bends the flight path turnBoost times harder than the G it reports
    const tb = 1 + (c.turnBoost - 1) * (1 - (this._psk || 0));
    this.wFp = V > 1 ? (_a.dot(_up) + (tb - 1) * _lift.dot(_up)) / (c.mass * V) : 0;
    _f.copy(_a);
    if (V > 1) _f.addScaledVector(_lift, tb - 1);
    _f.y -= c.mass * G;
    this.vel.addScaledVector(_f, dt / c.mass);
    this.pos.addScaledVector(this.vel, dt);

    // rotation
    // the tail keeps real authority at low speed (full deflection for flick moves), so rotation never goes mushy
    // (the low-speed floor fades out below flying speed: no swinging the nose around at taxi speeds)
    // a thrust-vectoring jet (cfg.vectorPitch) at low speed: its nozzles keep it manoeuvring by thrust over weight (pw),
    // and without power the low-speed control it has from the air alone shrinks (no swinging round a stalled jet at idle)
    const pw = Math.min(thrust / (c.mass * G), 1.2);
    const slow = c.vectorPitch ? 1 - smooth(c.vectorSlowIAS[0], c.vectorSlowIAS[1], ias) : 0;
    const powK = 1 - slow * Math.max(0, 1 - pw) * 0.75;
    const qr = Math.max(dyn / (0.5 * RHO0 * c.refSpeed * c.refSpeed), c.lowSpeedAuthority * powK * smooth(c.ctrlFadeLowIAS || 20, c.ctrlFadeFullIAS || 55, ias));
    const sq = Math.sqrt(qr);
    const lockP = 1 - c.pitchLock * smooth(c.pitchLockStart, c.pitchLockEnd, ias);
    const lockR = 1 - c.rollLock * smooth(c.rollLockStart, c.rollLockEnd, ias);
    const inp = this.input;
    const pm = this.damageFx ? this.damageFx.pitchMul : 1, ym = this.damageFx ? this.damageFx.yawMul : 1, wob = this.damageFx ? this.damageFx.wobble : 0;
    this.time = (this.time || 0) + dt;
    // control surfaces need airflow: no response at all below ~23 kt, full by ~68 kt
    const ctl = smooth(12, 35, ias);
    // on the wheels the tail can't lift the nose until rotation speed
    // (a heavy load: the nose comes up later, by the square root of the weight over the jet's own, so it lifts off with
    // the speed to climb)
    const rk = Math.sqrt(c.mass / (c.baseMass ?? c.mass));
    const rot = this.onGround && inp.pitch > 0 ? smooth((c.rotateStartIAS || 68) * rk, (c.rotateFullIAS || 78) * rk, ias) : 1;
    // thrust vectoring in post-stall (main.js postStall): a pitch and yaw moment from the nozzles, by thrust over weight
    // (let go past the stall: a little of it stays, c.vectorHighAoA, enough to hold the nose where it is and move it a
    // little, not to drive it further)
    const vec = Math.max(this.postStall || 0, slow, (c.vectorHighAoA ?? 0.35) * (this._hiK || 0)) * thrust / (c.mass * G);
    // (the nozzles move at an actuator's pace, not the stick's: each follows its command eased in and out (critically
    // damped, c.vectorW rad/s) and at most c.vectorSlew of full travel a second, so the jet swings round smoothly
    // instead of flicking; src/su30.js shows the same motion)
    const tv = this.tv || (this.tv = { p: 0, y: 0, r: 0, pv: 0, yv: 0, rv: 0 });
    if (c.vectorPitch) for (const [k, cmd] of [['p', inp.pitch], ['y', inp.yaw], ['r', inp.roll]]) {
      const w = c.vectorW || 7, sl = c.vectorSlew || 3;
      tv[k + 'v'] = Math.max(-sl, Math.min(sl, tv[k + 'v'] + (w * w * (cmd - tv[k]) - 2 * w * tv[k + 'v']) * dt));
      tv[k] += tv[k + 'v'] * dt;
    }
    // (and like a fly-by-wire jet's, they damp their own rate and never push it past vectorMaxRate: with no air to
    // damp it, a nozzle-driven pitch or yaw would otherwise build up until the jet tumbled)
    const vq = (c.vectorMaxRate || 90) * DEG, vDamp = (c.vectorDamp || 0) * Math.min(vec, 1.2) * (1 - 0.4 * (this.postStall || 0));   // (held post-stall: less of it, the player flies the rate)
    const capV = (m, w, mx) => m * (Math.sign(m) === Math.sign(w) ? Math.max(0, 1 - Math.abs(w) / mx) : 1);
    // (past broadside, ~100 deg and on round through 180, the air's pitching moment fades out while post-stall is held: it
    // would weaken and then turn round to help the flip, so the rate would run away; the nozzles alone set it there. So
    // does its help on the back half of a pull-over (nose past the flight path's far side, alpha < 0 while pitching up))
    const side = 1 - Math.max(this.postStall || 0, this._hiK || 0) * Math.max(smooth(95 * DEG, 125 * DEG, Math.abs(alpha)), smooth(25 * DEG, 80 * DEG, -alpha) * smooth(0, 0.2, this.q));
    // (the nozzles never add to a pull already past ~12 G: nothing of theirs by 14, whichever way)
    const gNow = this.t.g || 1, vG = tv.p * gNow > 0 ? 1 - smooth(...(c.vectorG || VEC_G), Math.abs(gNow)) : 1;
    const qdot = capV((c.vectorPitch || 0) * vec * tv.p * pm * vG, this.q, vq) - vDamp * this.q + qr * (c.pitchControl * lockP * pm * inp.pitch * ctl * rot - c.pitchStability * (1 - 0.45 * (this._psk || 0)) * side * Math.sin(alpha) + wob * 0.3 * Math.sin(this.time * 0.9)) - c.pitchDamping * sq * (this.q - this.wFp);
    const rdot = capV((c.vectorYaw || 0) * vec * tv.y * ym, this.r, vq * 0.5) - vDamp * this.r + qr * (c.yawControl * ym * inp.yaw * ctl - c.yawStability * ym * Math.sin(beta) + wob * 0.5 * Math.sin(this.time * 0.7)) - c.yawDamping * sq * this.r;
    const D = this.damageFx;
    let pTarget = c.rollRate * DEG * inp.roll * rollAuthority(c, ias) * ctl * lockR * (1 - c.stallRoll * stall) * (1 - slow * (1 - powK) * stall)
      + (c.vectorRollRate || 0) * DEG * tv.r * slow * Math.min(pw, 1);   // (the nozzles' differential: roll by thrust)
    if (D) pTarget = pTarget * D.rollMul + D.rollBias * smooth(0, c.rollFullIAS, ias);
    const pdot = (pTarget - this.p) / (c.rollResponse / Math.min(Math.max(sq, 0.35), 2));
    this.q += qdot * dt; this.r += rdot * dt; this.p += (pdot + qr * c.dihedral * Math.sin(beta)) * dt;
    _w.set(-this.q, -this.r, this.p);
    const ang = _w.length() * dt;
    if (ang > 0) { _dq.setFromAxisAngle(_w.normalize(), ang); this.quat.multiply(_dq).normalize(); }

    t.speed = V; t.ias = ias; t.mach = mach; t.aoa = alpha / DEG; t.beta = beta / DEG; t.stall = stall;
    t.gAv = dyn * c.wingArea * c.clMax / (c.mass * G);   // (what its wing could pull at the most, at this speed)
    t.g = _a.dot(_up) / (c.mass * G); t.alt = this.pos.y; t.thrust = thrust; t.dyn = dyn;
  }
}
