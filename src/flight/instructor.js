import * as THREE from 'three';
import { rollAuthority } from './aircraft.js';

// Flight control computer: turns either the mouse aim point or the keyboard into stick, aileron and rudder,
// always keeping the jet inside its G and AoA limits (positive and negative).
//
// Mouse aim works as a turn-rate command, not a chase:
//  1. the angle between the nose and the aim point sets a desired turn rate that shrinks smoothly to zero as the
//     nose arrives, so it glides in without overshoot;
//  2. that turn rate is converted to the load factor needed (gravity included) and the stick comes straight from the
//     lift curve, a feed-forward with no noisy derivatives;
//  3. roll is a rate command that turns the lift vector toward the aim point for real turns; small offsets are
//     trimmed with gentle rudder and wings-level instead of rocking the wings;
//  4. targets a little below are reached by pushing, with hysteresis so it never flips between push and roll-over.
const DEG = Math.PI / 180, G = 9.81;
const _t = new THREE.Vector3(), _u = new THREE.Vector3(), _r = new THREE.Vector3(), _qi = new THREE.Quaternion();
const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// stick deflection that holds a given load factor (negative for pushing), from the lift curve at the current dynamic pressure
function stickFor(ac, g, aoaMax) {
  const f = ac.cfg, dyn = Math.max(ac.t.dyn || 0, 1), sgn = Math.sign(g) || 1;
  const cl = Math.abs(g) * f.mass * G / (dyn * f.wingArea * (ac.liftScale || 1));
  const cm = f.clMax * (ac._clK ?? 1);   // (less high and fast: buffet)
  const aoa = Math.min(cm * Math.atanh(Math.min(cl / cm, 0.995)) / f.clAlpha, aoaMax * DEG);
  const lock = 1 - f.pitchLock * smooth(f.pitchLockStart, f.pitchLockEnd, ac.t.ias || 0);
  // steady state: control moment = stability moment, i.e. pitchControl * lock * stick = pitchStability * sin(aoa)
  return sgn * Math.sin(aoa) * f.pitchStability / (f.pitchControl * lock);
}

export function instruct(ac, aimPoint, cfg, keys, dt) {
  const f = ac.cfg;
  // post-stall (held, jets with thrust vectoring: f.postStallAoA): the AoA limit lifted toward it, full stick allowed and
  // the nose held on the aim point by its pitch rate (the flight path falls away beneath it)
  // slow, a thrust-vectoring jet (f.vectorSlowIAS) gets the same freedom by its power: none at idle (a stalled jet at
  // idle just mushes, nose held at the normal limit), all of it from a thrust over weight of ~0.9
  const twr = (ac.t.thrust || 0) / (f.mass * 9.81);
  const slowFree = f.vectorSlowIAS ? (1 - smooth(f.vectorSlowIAS[0], f.vectorSlowIAS[1], ac.t.ias || 0)) * smooth(0.3, 0.9, twr) : 0;
  const ps = f.postStallAoA ? Math.max(ac.postStall || 0, slowFree) : 0;
  // (and without power there: rolling the lift toward the aim point can't turn a jet that slow, so it rolls gently)
  const slowIdle = f.vectorSlowIAS ? (1 - smooth(f.vectorSlowIAS[0], f.vectorSlowIAS[1], ac.t.ias || 0)) * (1 - smooth(0.3, 0.9, twr)) : 0;
  const maxAoA = cfg.maxAoA + ((f.postStallAoA || cfg.maxAoA) - cfg.maxAoA) * ps;
  const held = f.postStallAoA ? (ac.postStall || 0) : 0;
  // the angle of attack followed on through a flip (past 180 deg it would wrap round to -180 and read as a hard push,
  // slamming the stick to full), back to the plain angle once it's within 30 deg of the flight path again
  const a0 = ac.t.aoa || 0;
  let aoaU = (ac._aoaU ?? a0) + wrap((a0 - (ac._aoaP ?? a0)) * DEG) / DEG;
  if (Math.abs(a0) < 30) aoaU = a0;
  ac._aoaU = aoaU; ac._aoaP = a0;
  // a thrust-vectoring jet let go of post-stall above its normal AoA limit isn't pushed back down to it: the limit stays
  // where the nose is and only follows it down (it can't add to it, and keeps the AoA it was put at to turn the flight
  // path); past half way round (|AoA| > 180) nothing holds it, the flip just finishes. The same below the negative limit.
  let hiAoA = maxAoA, loAoA = cfg.maxNegAoA;
  if (f.postStallAoA) {
    const over = Math.abs(aoaU) > 180;
    const holding = held > 0.01 && held >= (ac._heldP ?? 0);   // (still held, not easing out after a let-go)
    const at = aoaU + 3 + Math.max(0, ac.q || 0) / DEG * 0.15;   // (where the nose is, plus what its pitch rate still carries it)
    ac._aoaHi = hiAoA = over ? Infinity : Math.max(maxAoA, holding ? at : Math.min(ac._aoaHi ?? maxAoA, at));
    ac._aoaLo = over ? -Infinity : Math.min(-cfg.maxNegAoA, Math.max(ac._aoaLo ?? -cfg.maxNegAoA, aoaU - 3));
    loAoA = -ac._aoaLo;
  }
  ac._heldP = held;
  const capPos = Math.min(stickFor(ac, cfg.maxG, hiAoA), 1) * (1 - ps) + ps;
  const capNeg = Math.min(-stickFor(ac, -cfg.maxNegG, loAoA), 1);
  let pitch, roll, yaw;

  if (keys.active) {
    ac._mode = 'pull';
    pitch = keys.pitch > 0 ? keys.pitch * capPos : keys.pitch * capNeg;
    roll = keys.roll; yaw = keys.yaw;
  } else {
    // aim direction, lightly smoothed so mouse jitter never reaches the controls
    const want = _u.subVectors(aimPoint, ac.pos).normalize();
    if (!ac._aimDir) ac._aimDir = want.clone();
    ac._aimDir.lerp(want, 1 - Math.exp(-dt / cfg.aimSmooth)).normalize();
    _t.copy(ac._aimDir).applyQuaternion(_qi.copy(ac.quat).invert());   // body frame: +z nose, +y up, +x left wing
    const off = Math.acos(clamp(_t.z, -1, 1));
    const V = Math.max(ac.t.speed || 0, 30);
    const ias = ac.t.ias || 0;

    // push or pull? targets a little below are pushed to; hysteresis keeps the choice steady
    const below = _t.y < 0, lateral = Math.abs(_t.x) / Math.max(Math.hypot(_t.x, _t.y), 1e-6);
    // (only with the wings near level: when banked, an aim point on the other side is reached by rolling, never by pushing)
    _r.set(-1, 0, 0).applyQuaternion(ac.quat);
    const bank = Math.abs(Math.asin(clamp(_r.y, -1, 1))) / DEG;
    // slow flight (approach, landing) or gear down: gentler. Aim points further below are pushed to instead of
    // rolled onto, and the bank is held within ~60 deg (fast flight is unchanged)
    const slow = Math.max(1 - smooth(cfg.slowIAS || 70, cfg.fastIAS || 130, ias), ac.gear || 0);
    const pushAng = cfg.pushAngle + 22 * slow, pushLat = 0.6 + 0.25 * slow, pushBank = cfg.pushMaxBank + 15 * slow;
    if (ac._mode === 'push') { if (!below || off > (pushAng + 6) * DEG || lateral > pushLat + 0.2 || bank > pushBank + 10) ac._mode = 'pull'; }
    else if (below && off < pushAng * DEG && lateral < pushLat && bank < pushBank) ac._mode = 'push';
    const push = ac._mode === 'push';

    // roll: angle that would put the aim point straight "up" (or straight "down" when pushing) in the lift plane
    const toTarget = push ? Math.atan2(_t.x, -_t.y) : Math.atan2(-_t.x, _t.y);   // + = roll right
    let turnW = smooth(cfg.levelAngle * DEG, cfg.bankAngle * DEG, off);            // 0 near the aim point, 1 for real turns
    // aim point 'below' the jet's own up axis and not pushing: small offsets are pushed to (a little negative G is
    // fine); only bigger ones roll the lift onto it first, so a nudge below the nose never flips the jet over
    if (!push && _t.y < 0) turnW = Math.max(turnW, smooth((8 + 10 * slow) * DEG, (14 + 14 * slow) * DEG, off));
    // near the aim point the bank is simply held (no rolling back to wings-level, no corrective banks): pitch
    // fixes the error along the jet's own up axis and the rudder fixes the sideways part, so nothing rocks.
    // Rolling only happens for real turns, where the lift is rolled onto the target.
    const yawErr = Math.atan2(-_t.x, _t.z);                                         // + = aim point to the right
    const rollErr = wrap(toTarget) * turnW;
    const rollAvail = f.rollRate * DEG * rollAuthority(f, ias);
    let pDes = clamp(cfg.rollGain * rollErr, -rollAvail, rollAvail);
    // bank limit when slow: never rolled further than maxBank (180 = no limit when fast); beyond it, rolled back
    // (touch screens with the gear down, keys.gentle 0..1: a much smaller bank still, turns flown more on the rudder)
    const gk = keys.gentle || 0;
    let maxBank = (cfg.slowMaxBank || 60) + (180 - (cfg.slowMaxBank || 60)) * (1 - slow);
    if (gk > 0) maxBank = Math.min(maxBank, (cfg.gentleMaxBank || 25) + (maxBank - (cfg.gentleMaxBank || 25)) * (1 - gk));
    if (maxBank < 179) {
      _u.set(0, 1, 0).applyQuaternion(ac.quat);
      const bankR = Math.atan2(-_r.y, _u.y) / DEG;                                  // + = banked right
      // (a continuous limit, never a switch: the roll rate allowed toward more bank shrinks to nothing at the limit and
      // turns into a roll back beyond it, so the bank settles there instead of chattering in spurts)
      pDes = Math.min(pDes, cfg.rollGain * 0.6 * (maxBank - bankR) * DEG);
      pDes = Math.max(pDes, -cfg.rollGain * 0.6 * (maxBank + bankR) * DEG);
    }
    roll = rollAvail > 0.01 ? clamp(pDes / rollAvail, -1, 1) : 0;

    // pitch: desired turn rate toward the aim point, only for the part of the error the lift can act on
    const pitchErr = Math.atan2(_t.y, _t.z);                                       // nose-up angle to the aim point
    const aligned = Math.max(0, Math.cos(rollErr));                                // lift pointing at the target?
    let qDes = cfg.aimRate * pitchErr * (push ? 1 : 0.35 + 0.65 * aligned * aligned);
    if (!push) qDes = Math.max(qDes, qDes * (1 - smooth(6 * DEG, 12 * DEG, off)));   // small corrections may push; big ones roll first, then pull
    // (how much of the pitch authority is the nozzles' rather than the air's: slow, almost all of it. There a G
    // command means nothing (no airflow to make it), so the nozzles are flown on the pitch rate instead, below)
    const vAuth = (f.vectorPitch || 0) * twr * ps, aAuth = f.pitchControl * Math.max(ac.t.dyn || 0, 0) / (0.5 * 1.225 * f.refSpeed * f.refSpeed);
    const wv = vAuth > 0 ? vAuth / (vAuth + aAuth) : 0;
    qDes = clamp(qDes, -cfg.maxRate * (1 + wv) * DEG, cfg.maxRate * (1 + wv + 1.5 * (ac.postStall || 0)) * DEG);   // (post-stall: the nose may come up much faster than the flight path)
    // load factor that gives that turn rate, plus what holds the flight path up against gravity
    const upY = Math.max(-1, Math.min(1, _u.set(0, 1, 0).applyQuaternion(ac.quat).y));
    const boost = f.turnBoost || 1;
    const gNeed = (qDes * V / G + upY) / boost;
    pitch = stickFor(ac, clamp(gNeed, push ? -cfg.maxNegG : -1, cfg.maxG), gNeed >= 0 ? hiAoA : loAoA);   // (outside push mode, at most -1 G)
    pitch += cfg.rateGain * (1 + 1.5 * ps) * (qDes - (ac.q || 0));                                  // small trim on the actual pitch rate
    // (the nozzles' share: the stick that gives the pitch acceleration closing the rate error in ~0.4 s)
    if (wv > 0) pitch = pitch * (1 - wv) + clamp(((qDes - (ac.q || 0)) / 0.4 + (f.vectorDamp || 0) * Math.min(twr * ps, 1.2) * qDes) / vAuth, -1, 1) * wv;   // (plus what holds the rate against the nozzles' own damping)
    ac._wv = wv;

    // rudder: fine sideways trim near the aim point, fading out in real turns
    yaw = clamp(cfg.yawGain * (1 + gk) * yawErr - cfg.yawDamp * (ac.r || 0), -1, 1) * (1 - turnW * (1 - 0.75 * gk));
    // hold the bank near the aim point (just damp any leftover roll rate), blending smoothly into real rolling
    roll = roll * smooth(0.04, 0.35, turnW) + clamp(-cfg.rollHold * (ac.p || 0), -0.3, 0.3) * (1 - smooth(0.04, 0.35, turnW));
    // gentle, and the finger isn't moving the aim: the wings roll back to level by themselves (the rudder and the
    // pitch carry on toward the aim point)
    if (gk > 0 && keys.idle && rollAvail > 0.01) {
      _u.set(0, 1, 0).applyQuaternion(ac.quat);
      const bankR = Math.atan2(-_r.y, _u.y);                                       // + = banked right (rad)
      const level = clamp((-cfg.rollGain * 0.6 * bankR - 0.15 * (ac.p || 0)) / rollAvail, -0.5, 0.5);
      roll += (level - roll) * gk;
    }
    if (keys.yaw) yaw = keys.yaw;
  }

  // hard limits: never past the G or AoA limit either way
  const aoa = aoaU * DEG;
  // (past the AoA limit the stick eases off in proportion, and harder while the nose is still rising: a firm push only
  // when it's needed, so a slow jet sinking past the limit isn't see-sawed between push and pull)
  // (eased off where the nozzles fly the jet: without airflow its angle of attack swings about and says little)
  // (post-stall held: only a soft limit, the player's choice: past it the stick loses up to a third of its authority, so
  // easing off stops the nose there (a cobra) and full stick with the power on carries it on over (a flip))
  // (let go above the normal limit: the limit is where the nose is, hiAoA, so the stick only stops it rising further)
  // (firmer there, from just under it: the nose is held, not let creep on)
  const kept = hiAoA > maxAoA + 0.5 ? 1 : 0;
  if (aoa > (hiAoA - 3 * kept) * DEG) pitch -= ((aoa - (hiAoA - 3 * kept) * DEG) * 3 * (1 + 2 * kept) + Math.max(0, ac.q || 0) * 0.6 * (1 + kept)) * (1 - 0.8 * (ac._wv || 0) * (1 - kept)) * (1 - held);
  // (and let go past half way round, the flip finishes at the same pace: the same soft limit, not the whole stick)
  const soft = f.postStallAoA && Math.abs(aoaU) > 180 ? 1 : held;
  if (soft > 0 && aoa > maxAoA * DEG) pitch -= Math.min(0.33, (aoa - maxAoA * DEG) * 0.8) * soft;
  if (aoa < -loAoA * DEG) pitch += (-loAoA * DEG - aoa) * 6;
  const g = ac.t.g || 1;
  if (g > cfg.maxG) pitch -= (g - cfg.maxG) * 0.15;
  if (g < -cfg.maxNegG) pitch += (-cfg.maxNegG - g) * 0.15;
  pitch = clamp(pitch, -capNeg, capPos);

  roll *= 1 - 0.7 * slowIdle;
  // controls move at a finite speed: smooth, no jitter from instant reversals
  ac.input.pitch += (pitch - ac.input.pitch) * (1 - Math.exp(-dt / cfg.pitchLag));
  ac.input.roll += (roll - ac.input.roll) * (1 - Math.exp(-dt / cfg.rollLag));
  ac.input.yaw += (yaw - ac.input.yaw) * (1 - Math.exp(-dt / cfg.yawLag));
}
