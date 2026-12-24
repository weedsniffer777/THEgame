// Every number that shapes how the game flies and looks lives here, so it can be tuned in one place
// (in the browser: press ` to open the dev panel; tuned values are kept in localStorage).

// One aircraft. Units: kg, m, m², N, m/s, degrees where marked.
export const F5 = {
  mass: 6200,
  wingArea: 17.3,

  // engines, both together
  thrustIdle: 0,          // zero throttle is zero thrust
  thrustMil: 35000,             // full dry power
  thrustAB: 51000,         // afterburner
  spoolUp: 0.8,           // fraction of full power gained per second
  spoolDown: 0.9,
  thrustLapse: 0.75,      // thrust scales with (air density ratio) ^ this
  ramThrust: 0.3,         // extra thrust per Mach

  // lift
  clAlpha: 5.0,           // lift per radian of angle of attack
  clMax: 2.0,            // generous: more G available at low speed than the real jet
  stallAoA: 24,           // deg
  stallWidth: 6,          // deg over which lift falls away past the stall
  postStallCl: 0.85,      // lift of a flat plate at 45 deg

  // drag
  cd0: 0.021,
  inducedDrag: 0.12,      // k in k * CL²
  stallDrag: 0.9,         // extra drag once fully stalled
  waveDrag: 0.024,        // extra drag at the transonic peak
  machCrit: 0.86,
  machPeak: 1.05,
  sideForce: 0.9,         // per radian of sideslip

  // pitch: control pulls the nose up, stability pulls it back into the airflow.
  // At the reference speed full stick holds about pitchControl / pitchStability radians of AoA.
  refSpeed: 200,          // m/s at sea level where the numbers below are "as written"
  pitchControl: 16,
  pitchStability: 26,
  pitchDamping: 6.2,
  pitchLockStart: 250,    // IAS m/s where controls start to stiffen
  pitchLockEnd: 400,
  pitchLock: 0.3,         // fraction of pitch authority lost at pitchLockEnd

  // yaw
  yawControl: 3.2,     
  yawStability: 12,
  yawDamping: 4,

  // roll is commanded as a rate
  rollRate: 220,          // deg/s at best speed
  rollFullIAS: 140,       // m/s where full roll rate is reached
  rollLockStart: 260,
  rollLockEnd: 420,
  rollLock: 0.5,
  rollResponse: 0.18,     // s to reach the commanded rate at reference speed
  stallRoll: 0.6,         // roll authority lost when fully stalled

  // low-speed floor so the jet never becomes completely uncontrollable while tumbling
  minAuthority: 0.03,
  lowSpeedAuthority: 0.6,  // control/rotation authority floor at low speed (fraction of reference)
  ctrlFadeLowIAS: 20,     // m/s IAS (~40 kt): below this the floor is gone (controls slack below flying speed)
  ctrlFadeFullIAS: 55,    // m/s IAS (~107 kt): full floor from here
  rotateStartIAS: 56,     // m/s IAS (~109 kt): on the wheels, nose-up stick starts to lift the nose from here
  rotateFullIAS: 61,      // m/s IAS (~119 kt): full rotation authority (rotation at ~110-120 kt; the F-16 the same)
  gFloorMax: 9,           // arcade lift: G guaranteed at full AoA once at gFloorFullIAS
  gFloorStartIAS: 28,     // m/s IAS where the guarantee starts (~55 kt)
  gFloorFullIAS: 120,     // m/s IAS where it reaches gFloorMax (~230 kt)
  gFloorCurve: 0.65,      // shape of the guarantee below full: ~3.6 G at 100 kt, ~6.7 G at 175 kt
  gFloorAoA: 20,          // deg, the AoA the guarantee is measured at
  turnBoost: 1.3,         // arcade: flight path turns this much harder than the G shown
  boostDrag: 0.22,        // drag per unit of extra lift: what slow tight turns cost in speed
  lowSpeedBleed: 3,       // that drag is up to (1 + this) times higher near the stall, fading out by lowSpeedBleedIAS,
  lowSpeedBleedIAS: 90,   // m/s IAS (~175 kt): so a slow, gliding jet can't hold 2-3 G turns for free
  airbrakeDrag: 0.14,     // extra drag coefficient with the speed brakes fully out
  airbrakeRate: 1.5,      // fraction of full travel per second
  gearDrag: 0.12,         // extra drag coefficient with the landing gear down (a lot: flying fast with it down costs real speed)
  gearTime: 4,            // s for the gear to go fully up or down
  afterburner: 'spray',   // 'spray' (this jet) or 'diamonds' (shock diamonds after the first flame)
  // control surface travel (deg), per plane: the animation only (the flight model works in stick fractions)
  surfaces: {
    aileron: 18, rudder: 20,
    stabUp: 17, stabDown: 5,         // stabilator, trailing edge up / down
    stabFullAoA: 20, stabFullNegAoA: 12,   // AoA (deg) the stick holds when the stab shows full travel (the instructor's limits)
    leFlap: 24, teFlap: 20, flapRate: 25,  // maneuvering / landing flaps: max deg, deg/s
    flapAoA: [4, 14], flapKt: [320, 480],  // auto flaps: out with AoA between these, back in between these speeds
    landFlapKt: [200, 260],                // gear down: full flaps below the first speed, half below the second
  },

  // sideslip rolls the jet away from the yaw (dihedral / sweep effect): rudder right rolls right
  dihedral: 1.0,
};

// The Su-25 (second player jet, dev kit only for now): heavy, tough, subsonic, no afterburner (the burner detent does
// nothing). Strong at low speed, slower in the roll, it runs out of speed as it nears Mach 0.8.
export const SU25 = {
  ...JSON.parse(JSON.stringify(F5)),
  rotateStartIAS: 48, rotateFullIAS: 53,   // (~93-103 kt: rotation at ~100 kt)
  mass: 11000,
  wingArea: 30,
  thrustMil: 82000,
  thrustAB: 82000,
  clMax: 2.1,
  cd0: 0.03,
  waveDrag: 0.06,
  machCrit: 0.72,
  machPeak: 0.86,
  rollRate: 165,
  gFloorMax: 7,
  turnBoost: 1.25,
  boostDrag: 0.25,
  afterburner: 'none',
};
// its weapons over the shared WEAPONS: the twin 30 mm (slower, heavier rounds, a little more spread), 2 missiles on the outer semi-rails (and 6 rocket pods)
// (tracers by calibre: 30 mm guns the big red ones (Su-25, Su-30: TRACER_30), 20-23 mm ones 3.0 px wide (the F-16's, the twin gun pods'))
export const TRACER_30 = { core: [1.0, 0.52, 0.42], halo: [1.0, 0.06, 0.03] };
export const SU25_WEAPONS = { flares: 48, muzzleVelocity: 870, gunSpread: 0.0016, gunRate: 50, gunDamage: 2.8, roundLife: 3.6, missiles: 2,
  tracer: TRACER_30, tracerWidthPx: 3.5 };   // (redder, bigger 30 mm tracers)

// The F-16 (third player jet, dev kit only for now): lighter on its wings, a lot more thrust (burner), quicker roll,
// one fast rotary cannon; flaperons (ailerons and flaps in one), leading-edge flaps, all-moving stabilators
export const F16 = {
  ...JSON.parse(JSON.stringify(F5)),
  mass: 9000,
  wingArea: 27.9,
  thrustMil: 78000,
  thrustAB: 126000,       // thrust over weight ~1.4 at sea level, ~1.1 at the mission's height
  clMax: 2.1,
  cd0: 0.019,
  inducedDrag: 0.12,
  waveDrag: 0.026,
  machCrit: 0.9,
  machPeak: 1.1,
  rollRate: 250,
  turnBoost: 1.35,
  boostDrag: 0.21,        // (the arcade lift costs it less: it powers round a sustained 9 G turn in burner)
  lowSpeedBleed: 2,
  maxG: 11,               // its own G limit over the instructor's 9; the arcade lift help still gives ~9 G at most, so 11 is
                          // only reached on the wing's real lift, from ~375-400 kt (at the mission's height)
};
// (the stabilators' real travel, +-25 deg, shown in full from 15 deg of angle of attack: they move visibly in a hard turn)
F16.surfaces = { ...F16.surfaces, aileron: 20, rudder: 30, stabUp: 25, stabDown: 25, stabFullAoA: 15, stabFullNegAoA: 10, stabRoll: 8, leFlap: 25, teFlap: 20 };
// its weapons over the shared WEAPONS: the rotary 20 mm (fast, light rounds), 6 missiles (4 long-range on the pylons, 2 heat
// seekers on the wingtips)
export const F16_WEAPONS = { flares: 30, gunRate: 100, gunDamage: 0.9, gunSpread: 0.0011, missiles: 6, tracerEvery: 2, tracerWidthPx: 3.0 };   // (the F-5's 20 mm tracers, every other round: as dense as the F-5's stream)
// The F-35: the F-16's numbers with a stronger engine (+10 % thrust) and more drag (+10 %): quicker to accelerate below
// the speed of sound, a touch slower at the top; a bigger wing's surfaces. stealth: enemies see it and open fire at half
// their usual distances (mission/fighters.js, mission/base.js)
export const F35 = { ...JSON.parse(JSON.stringify(F16)), thrustMil: 78000 * 1.1, thrustAB: 126000 * 1.1, cd0: 0.019 * 1.1, inducedDrag: 0.12 * 1.1, waveDrag: 0.031, rollRate: 220, turnBoost: 1.29, stealth: 0.5 };
F35.surfaces = { ...F16.surfaces, aileron: 25, rudder: 25, stabUp: 20, stabDown: 20, stabRoll: 6, leFlap: 25, teFlap: 25 };
// its 25 mm cannon (slower and harder-hitting than the F-16's 20 mm) and its missiles (6 long-range in the bays, 2 heat
// seekers on the wingtip racks)
export const F35_WEAPONS = { flares: 30, gunRate: 55, gunDamage: 1.4, gunSpread: 0.0011, missiles: 8, tracerEvery: 2, tracerWidthPx: 3.2 };

// The mouse-aim "instructor": flies the jet toward wherever the camera points.
export const INSTRUCTOR = {
  aimRate: 1.7,           // 1/s: turn rate commanded per radian of error (higher = snappier, too high = overshoot)
  maxRate: 30,            // deg/s cap on the commanded turn rate
  rateGain: 0.45,         // stick per rad/s of pitch-rate error (small trim on top of the lift-curve feed-forward)
  rollGain: 5,            // roll rate (rad/s) per radian of bank error
  yawGain: 7,             // rudder per radian of sideways error near the aim point (wings stay level, rudder slides the nose)
  yawDamp: 0.9,
  rollHold: 0.4,          // near the aim point: aileron per rad/s of roll rate, to hold the bank steady
  levelAngle: 5,          // deg off the aim point below which it holds the bank and corrects with pitch and rudder
  bankAngle: 16,          // deg off the aim point above which it fully rolls the lift onto it
  pushAngle: 18,          // deg: aim points a little below are reached by pushing, not rolling over
  pushMaxBank: 30,        // deg: pushing only with the wings within this of level; banked, it rolls first
  slowIAS: 70,            // m/s IAS (~136 kt): at or below this (or with the gear down) the gentle low-speed behaviour is full
  fastIAS: 130,           // m/s IAS (~250 kt): from here up, none of it (dogfighting unchanged)
  slowMaxBank: 60,        // deg: bank limit when slow
  gentleMaxBank: 25,      // deg: bank limit on touch screens with the gear down (turns flown more on the rudder)
  maxG: 9,                // game limit, between the real jet's 7.33 operating and ~11 ultimate
  maxNegG: 3,
  maxNegAoA: 12,          // deg
  maxAoA: 20,             // deg
  pitchLag: 0.06,         // s for each control to follow its command (smoothness)
  rollLag: 0.05,
  yawLag: 0.1,
  aimSmooth: 0.05,        // s low-pass on the mouse aim the autopilot chases
};

export const CAMERA = {
  fov: 66,
  zoomFov: 32,
  speedFov: 8,            // extra fov at top speed
  distance: 17,
  height: 4.2,
  sensitivity: 0.0022,    // rad per pixel
  levelRate: 2.2,         // how fast the camera rolls itself upright
  trackMax: 720,          // deg/s: the most the view turns by itself toward a tracked target (never felt: only a jump is caught)
  closeFactor: 0.68,      // camera distance when slow, as a share of the normal distance
  closeIAS: 80,           // m/s IAS (~155 kt) at or below which the camera is fully in close
  farIAS: 200,            // m/s IAS (~390 kt) at or above which it is at the normal distance
  distSmooth: 0.9,        // s for the distance to settle
  aimDistance: 1200,      // m: the jet points its nose at the spot this far down the aim line
};

export const WORLD = {
  sunAzimuth: 160,        // deg clockwise from north
  sunElevation: 32,
  sunIntensity: 5.0,
  saturation: 1.5,
  clouds: 0,              // cloud clusters around the player (0 = none)
  cloudBase: 3700,        // m
  fogDensity: 0.00009,
  fogFalloff: 0.00028,    // 1 / haze scale height
  terrainBrightness: 1.4,
  terrainRelief: 1.0,     // how much our sun shading is added on top of the photo
  terrainDetail: 900,     // m: radius of full-detail terrain (lower = faster)
  pixelRatio: 1.5,        // render resolution cap
  spawn: { x: -6500, y: 3300, z: 15500, heading: 48, speed: 230 },
};

// Gear-up door angles (degrees about each door's hinge). Adjustable live in the dev panel.
export const DOORS = {
  innerMain: 69.5,        // inner main gear doors (rear pair)
  outerMain: 104,         // doors on the main gear legs
  smallNose: -105,        // small door at the back of the nose gear well
  noseMain: 90,           // long nose gear doors
  speedBrakeClosed: 35,
  speedBrakeOpen: -7,     // 45 deg open
};

// Weapons. Guns: infinite ammo, every round a tracer. Missiles: limited, reload over time.
// features switched off for now (too much at once for new players): our flares (the key, the touch button, the
// hangar's count, the controls guide) and the enemy fighters' heat seekers. Everything is still there: set true to bring back.
export const FEATURES = { flares: true, enemyMissiles: false };

export const WEAPONS = {
  gunRate: 50,            // rounds per second, both guns together
  muzzleVelocity: 1030,   // m/s
  gunSpread: 0.0012,      // rad
  tracerLength: 24,       // m
  tracerWidthPx: 3.5,       // px half-width of a tracer up close
  tracerMinPx: 1.5,         // px half-width far away
  gunDamage: 1.6,         // damage per cannon round hitting an enemy (1 = one hit point)
  flares: 24,             // decoy flares carried (each jet its own: SU25_WEAPONS...); two per press, one from each dispenser
  gunRange: 2000,         // m: gun solution and aim assist only within this
  roundLife: 2.9,         // s: rounds (muzzle speed + our own) reach about 2 nm (3.7 km); the gun solution still shows from gunRange
  missiles: 4,            // one per station: 2 wingtips + the 2 outer pylons (the F-5; other jets set their own)
  seekerFov: 24,          // deg, full width of the seeker circle
  lockTime: 0.5,          // s on target to lock (heat seekers: quick)
  lockCentre: 4,          // deg: a target this close to the reticle is taken first, even one a missile is already after
  lockRange: 9260,        // m (5 nm): heat seekers
  missileThrust: 230,     // m/s² while the motor burns
  motorTime: 4,           // s
  missileDrag: 4e-5,      // speed loss per second = this x speed²
  missileMaxG: 40,       // (the heat seekers; long-range missiles keep their own 35)
  reloadTime: 10,         // s to reload each heat seeker, one at a time (long-range missiles: longRange.reloadTime)
  podReloadTime: 20,      // s for a rocket pod to reload from empty (each pod its own, a rocket at a time, from ROCKET_WAIT s after it last fired)
  missileLife: 14,        // s: self-destructs after this (flies ~11 km)
  // long-range missiles: their own motor (harder: faster, so they turn wider at the same G), drag and flight time;
  // lock out to 15 nm (they fly ~33 km in their 30 s, ending at ~920 m/s)
  longRange: { lockRange: 27780, thrust: 380, motorTime: 3.5, drag: 1.5e-5, life: 30, seekerFov: 12, lockTime: 1.25, reloadTime: 15, maxG: 35 },   // (a narrower seeker circle, slower to lock)
  // heavy missiles (the Su-30's special, R-37 style): out to 20 nm, a long slow-burning motor, a narrow seeker slow to
  // lock, a poor turn (useless against a fighter that turns), and a big warhead whose blast reaches the bombers flying
  // near the one it's after (every aircraft within blast m takes it, falling off with distance)
  // air-to-ground missiles (kind 'agm', the F-35's special: 8 in its bays): lock onto a thing on the ground out to 10 km
  // (a 10 deg circle, 1 s to lock), a fast motor, a 20 G turn, a warhead for one target and those right by it; the
  // whole load back in 25 s (reloadTime each, one at a time like the other missiles)
  agm: { lockRange: 10000, thrust: 300, motorTime: 3, drag: 2e-5, life: 25, seekerFov: 10, lockTime: 0.5, reloadTime: 10, maxG: 32, warhead: 800, blast: 70, proximity: 4 },   // (its punch on the ground between a 250 kg class bomb's (700, 75 m) and the 2,000 lb bomb's (1200, 100 m))
  // the guided bomb's lock (BOMB_TYPES gbomb): out to 8 km, a 12 deg circle, 1 s; steer: how hard its fins turn its fall (m/s²)
  gbomb: { lockRange: 8000, seekerFov: 12, lockTime: 1, steer: 60 },
  helmetMax: 80,          // deg: how far off the nose a helmet sight's seeker can look (jet.helmet: the F-35)
  heavy: { lockRange: 40000, thrust: 420, motorTime: 8, drag: 0.8e-5, life: 50, seekerFov: 8, lockTime: 2.5, reloadTime: 30, maxG: 10, warhead: 400, blast: 130, proximity: 30 },
  missileMinSpeed: 300,   // m/s: after burnout, self-destructs once slower than this (it can't catch anything)
  proximity: 12,          // m
  missileWarhead: 220,    // blast damage at the burst point (parts / airframe hit points), falling off to 0 at missileBlast
  missileBlast: 30,       // m
  assistFull: 1.5,        // deg: nose within this of the gun solution -> rounds fly to the intercept
  assistAngle: 4,         // deg: assist fades out by here (both x1.5 on touch screens)
  homeDeg: 2,             // deg: a well-aimed round (fired with the nose near the gun solution) bends in flight after its air target by at most this
  homeRate: 3,            // deg/s: how quickly it bends (so a hard break is followed only a little, never visibly)
  hitRadius: 7,           // m around a target's centre that a round counts as a hit (x1.5 on touch screens)
  magnetism: 0.35,        // touch screens: how strongly aim is pulled onto the lead point when close to it
  drones: 8,              // test targets circling near the player
  droneMinDist: 3000,     // m from the player where they (re)spawn
  droneMaxDist: 8000,
};

const KEY = 'thegame.tune2';
export const TUNABLE = { F5, INSTRUCTOR, CAMERA, WORLD, DOORS, WEAPONS };
// the shipped defaults, so stale saved values can be told apart and reset
export const DEFAULTS = JSON.parse(JSON.stringify(TUNABLE));

// A saved value is only applied if it was tuned against the same default the code has now;
// when a default changes in code, the new default wins.
export function loadTuning() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    // (the F-5's door angles stored before 'doors: 2' came from the model viewer's door folder, which showed with any jet
    // (the F-16 too) but only moved the F-5's doors: those values are dropped once, the game's angles kept)
    const dropDoors = saved.values && saved.doors !== 2;
    for (const [group, values] of Object.entries(saved.values || {})) {
      if (!TUNABLE[group] || (group === 'DOORS' && dropDoors)) continue;
      for (const [k, v] of Object.entries(values)) {
        if (typeof TUNABLE[group][k] === typeof v && saved.defaults?.[group]?.[k] === DEFAULTS[group][k]) TUNABLE[group][k] = v;
      }
    }
    if (dropDoors) saveTuning();
  } catch { /* storage blocked or bad data: keep defaults */ }
}

export function saveTuning() {
  try { localStorage.setItem(KEY, JSON.stringify({ values: TUNABLE, defaults: DEFAULTS, doors: 2 })); } catch { /* ignore */ }
}

export function clearTuning() {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

export function resetGroup(group) {
  Object.assign(TUNABLE[group], JSON.parse(JSON.stringify(DEFAULTS[group])));
  saveTuning();
}

// The Su-30 (dev kit only for now): a big twin-engine fighter, heavy but strong in burner, a big wing; flaperons
// (inner and outer), leading-edge flaps, all-moving stabilators, twin rudders, a dorsal airbrake, and thrust-vectoring
// nozzles that move with the controls (vector: their travel, deg, pitch together; vectorRoll / vectorYaw: against
// each other for roll, sideways for yaw; vectorRate: deg/s)
export const SU30 = {
  ...JSON.parse(JSON.stringify(F16)),
  rotateStartIAS: 62, rotateFullIAS: 68,   // (~120-132 kt)
  mass: 22000,
  wingArea: 62,
  thrustMil: 150000,
  thrustAB: 245000,       // thrust over weight ~1.15 at sea level
  clMax: 2.3,
  cd0: 0.021,
  rollRate: 210,
  turnBoost: 1.35,
  boostDrag: 0.21,
  afterburner: 'diamonds',
  postStallAoA: 80,       // deg: where post-stall (held) starts to get harder: a soft limit, full stick still flips the jet over
  vectorPitch: 10,        // rad/s^2 of pitch per full stick at a thrust-to-weight of 1 (post-stall, or slow: vectorSlowIAS)
  vectorYaw: 3,
  highAoADrag: 1.2,       // extra drag past the stall by sin(AoA)^2 (flat plate: post-stall bleeds speed fast)
  vectorSlowIAS: [45, 75],   // m/s (~90-145 kt): below the first the nozzles' moments work in full whatever the AoA, gone by the second
  vectorRollRate: 60,        // deg/s of roll from the nozzles' differential at full stick and a thrust over weight of 1 (slow only)
};
SU30.surfaces = { ...SU30.surfaces, aileron: 20, rudder: 25, stabUp: 25, stabDown: 20, stabFullAoA: 12, stabFullNegAoA: 8, stabRoll: 10, leFlap: 30, teFlap: 25,
  canard: 20, canardDown: 30,   // (deg, leading edge up / down: up with the stick, down with the angle of attack)
  vector: 15, vectorRoll: 8, vectorYaw: 5, vectorRate: 45, vectorW: 7 };   // (the nozzles eased at vectorW rad/s, at most vectorRate deg/s)
SU30.vectorW = 7; SU30.vectorSlew = 3;
SU30.vectorDamp = 2.5; SU30.vectorMaxRate = 90;   // (1/s of pitch / yaw rate damping by the nozzles per thrust over weight; deg/s they never push past)   // (the flight model's nozzles: the same pace, in stick travel a second)
// its weapons: the single 30 mm (heavy rounds, a slower rate), 8 missiles (4 long-range under the wings and nacelles, 4
// heat seekers on the outer pylons and the wingtips)
// (its gun: a single-barrel 30 mm, GSh-30-1 style: ~1500 rounds a minute, 860 m/s)
export const SU30_WEAPONS = { flares: 36, muzzleVelocity: 860, gunSpread: 0.0013, gunRate: 25, gunDamage: 3.0, roundLife: 3.6, missiles: 8, tracerEvery: 1, tracer: TRACER_30, tracerWidthPx: 3.5 };   // (the Su-25's 30 mm tracers)

// The F-22, the last jet unlocked: big, light for its thrust (it cruises past the speed of sound without its burner),
// a huge wing, the best pure turner; flat nozzles that turn up and down (thrust vectoring in pitch, a little roll, no
// yaw: post-stall like the Su-30's, but its nose comes round less freely); seen and shot at from the shortest distance
export const F22 = {
  ...JSON.parse(JSON.stringify(SU30)),
  rotateStartIAS: 60, rotateFullIAS: 66,
  mass: 23000,
  wingArea: 72,
  thrustMil: 205000,
  thrustAB: 312000,       // thrust over weight ~1.38 at sea level
  clMax: 2.2,
  cd0: 0.0168,
  inducedDrag: 0.118,
  waveDrag: 0.024,
  rollRate: 235,
  turnBoost: 1.38,
  afterburner: 'spray',
  stealth: 0.4,
  vectorPitch: 9.5,
  vectorG: [9, 11],         // (G: past the first its nozzles add less and less to a pull, nothing past the second (the Su-30's 12-14))
  vectorFreeG: [9, 13],     // (and the held airbrake frees the nose less the more G the wing could pull at that speed: not at all past the second)
  vectorYaw: 1.2,
  vectorRollRate: 50,
};
F22.surfaces = { ...SU30.surfaces, aileron: 25, rudder: 28, stabUp: 25, stabDown: 20, stabRoll: 8, leFlap: 25, teFlap: 25, vector: 17, vectorRoll: 5, vectorYaw: 0, vectorRate: 60, vectorW: 9 };
// its rotary 20 mm, 6 long-range missiles in the main bays, a heat seeker in each side bay
// (its heavy missiles, AIM-260 style: as far as the Su-30's, quicker to lock and much better turning, with a smaller warhead)
export const F22_WEAPONS = { heavy: { lockRange: 40000, thrust: 430, motorTime: 8, drag: 0.8e-5, life: 50, seekerFov: 10, lockTime: 1.8, reloadTime: 22, maxG: 24, warhead: 280, blast: 50, proximity: 16 }, flares: 36, gunRate: 100, gunDamage: 0.95, gunSpread: 0.001, missiles: 8, tracerEvery: 2, tracerWidthPx: 3.0 };

// The lobby's aircraft cards, in order: the picture (public/ui/jets/, rendered by probe_thumb.html) and what it carries:
// its fixed weapons (always: the gun and its heat seekers) and the specials it can take on its other stations instead
// of leaving them bare ([kind, how many]; 'none' bare), the first after 'none' or 'none' itself its default
// (its numbers come from its flight model: flight/perf.js); gun: its own gun as the hangar's weapons box shows it (how
// many, the calibre in mm)
export const HANGAR = [
  { id: 'f5', img: 'ui/jets/f5.png', top: 'ui/jets/top/f5.png', fixed: { ir: 4 }, gun: { n: 2, mm: 20 }, special: 'none',
    specials: [['none', 0], ['gunpod-rotary', 2]] },
  { id: 'su25', img: 'ui/jets/su25.png', top: 'ui/jets/top/su25.png', msl: 'east', fixed: { ir: 2 }, gun: { n: 1, mm: 30 }, special: 'rocket',
    specials: [['none', 0], ['rocket', 30], ['gunpod-twin', 4], ['bomb250', 24]] },
  { id: 'f16', img: 'ui/jets/f16.png', top: 'ui/jets/top/f16.png', fixed: { ir: 2 }, gun: { n: 1, mm: 20 }, special: 'long',
    specials: [['none', 0], ['long', 4], ['bomb', 4]] },
  { id: 'su30', img: 'ui/jets/su30.png', top: 'ui/jets/top/su30.png', msl: 'east', fixed: { ir: 4 }, gun: { n: 1, mm: 30 }, special: 'long',
    specials: [['none', 0], ['long', 6], ['heavy', 4]] },
  { id: 'f35', img: 'ui/jets/f35.png', top: 'ui/jets/top/f35.png', fixed: { ir: 2 }, gun: { n: 1, mm: 25 }, special: 'long',
    specials: [['none', 0], ['long', 6], ['gbomb', 2], ['agm', 8]] },
  { id: 'f22', img: 'ui/jets/f22.png', top: 'ui/jets/top/f22.png', fixed: { ir: 2 }, gun: { n: 1, mm: 20 }, special: 'long',
    specials: [['none', 0], ['long', 6], ['heavy', 6]] },
];
// the specials that must be bought with XP in the hangar ('jet:special'); every other one (each jet's default, bare
// pylons) is the jet's from the start
// more flares for a jet, bought in the hangar a step at a time: how many each adds, and each step's price in XP
export const FLARE_UP = { add: 6, price: [400, 700, 1100, 1600, 2200] };
export const PRICES = { 'f5:gunpod-rotary': 1500, 'su25:gunpod-twin': 2000, 'su25:bomb250': 3000, 'f16:bomb': 3000, 'su30:heavy': 4500, 'f35:gbomb': 3000, 'f35:agm': 4500, 'f22:heavy': 4500 };
// the same for jets flown only from the dev kit (no card yet)
export const DEV_LOADOUTS = [];
// The specials' stores (each jet's config mass and drag are with its fixed weapons and the special stations bare):
// mass (kg, loaded) and drag area (m^2, added to the jet's zero-lift drag over its wing area); per store (a rocket
// pod: 5 rockets); gun pods: their gun (fired with the jet's own, on the same trigger: rounds a second, damage a round,
// a tracer every n-th round; the jet's own muzzle speed, so the gun solution holds; mm: its calibre); name and desc:
// what the hangar's weapons box says of it (desc: a line about it, still to be written)
export const STORES = {
  long: { mass: 152, drag: 0.016, name: 'Long Range Missiles', desc: '' },
  heavy: { mass: 560, drag: 0.04, name: 'Heavy Missiles', desc: '' },   // (an R-37-style missile, 510 kg, with its share of the launchers)
  'f22:heavy': { mass: 180, drag: 0.016, name: 'Heavy Missiles', desc: '' },   // (a jet's own version of a special: loadout.js storeOf)
  rocket: { mass: 250, drag: 0.04, rockets: 5, name: 'Rockets', desc: '' },
  'gunpod-rotary': { mass: 780, drag: 0.04, gun: { rate: 50, damage: 0.9, tracerEvery: 2 }, mm: 20, name: 'Gun Pods', desc: '' },
  bomb: { mass: 925, drag: 0.05, name: 'Bombs', desc: '' },
  gbomb: { mass: 960, drag: 0, name: 'Guided Bombs', desc: '' },   // (inside the bays: their weight, no drag)
  agm: { mass: 100, drag: 0, name: 'Air To Ground Missiles', desc: '' },
  bomb250: { mass: 190, drag: 0.012, name: 'Bombs', desc: '' },   // (a 250 kg class bomb with its share of the triple racks: the Su-25's 24)   // (a 2,000 lb class bomb; the F-16's inner pylons, only there with bombs, are in its config weight)
  'gunpod-twin': { mass: 218, drag: 0.034, gun: { rate: 28, damage: 1.4, tracerEvery: 1, tracerWidthPx: 3.0 }, mm: 23, name: 'Gun Pods', desc: '' },   // (23 mm: 20 mm-sized tracers)
};

// The hour of day each mission is flown at (world/sky.js setTimeOfDay; 12 = noon, the look the game was tuned at; 0-24):
// keyed by mode ('mission1', 'mission2', ...); a mode left out is flown at noon. Free flight has a slider of its own
// (save.free.tod). Lobby Mission 3 (the airfield strike, 'mission9') at dawn, the rest by day;
// night is held off for now (levels designed for it later).
export const MISSION_TOD = { mission9: 6.25, mission11: 18.1, mission12: 23, mission13: 22, mission15: 16.6, mission16: 6.4 };
