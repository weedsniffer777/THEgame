import { view, readView } from './view.js';
import './zoomRect.js';
import { realm, begin, end, onEnd, rawTimeout } from './realm.js';
import { frame as devFrame, force as forceFrame, installRecorder } from './recorder.js';
import * as THREE from 'three';
import { F5, SU25, SU25_WEAPONS, F16, F16_WEAPONS, SU30, SU30_WEAPONS, F35, F35_WEAPONS, F22, F22_WEAPONS, INSTRUCTOR, CAMERA, WORLD, WEAPONS, HANGAR, STORES, FLARE_UP, FEATURES, loadTuning, MISSION_TOD } from './config.js';
import { arm, armedCfg, specialOf, planeOf, countOf, storesOf, storeOf, showTanks, priceOf, owns, flareUps, flaresOf } from './loadout.js';
import { BOMB_TYPES } from './bomb.js';
import { loadSu25 } from './su25.js';
import { loadF16New } from './f16new.js';
import { loadSu30 } from './su30.js';
import { loadF35 } from './f35.js';
import { loadF22 } from './f22.js';
import { createHangar, reachInside, shelterInView, watchWalls, SHELTER } from './hangar.js';
import { bakeRigid } from './bake.js';
import { lodClear, lodWorks, lodStep, lodStats, lodSwitch, shadowCopies } from './lod.js';
import { Aircraft, postStallFree } from './flight/aircraft.js';
import { instruct } from './flight/instructor.js';
import { CameraRig } from './camera.js';
import { createMouse } from './mouse.js';
import { fogUniforms, createSky, setSun, setTimeOfDay } from './world/sky.js';
import { loadTerrain, prefetchTerrain } from './world/terrain.js';
import { loadJet, viewerAnim , NOZZLES } from './jet.js';
import { createHeatHaze } from './heatHaze.js';
import { groundContact, setContacts } from './flight/ground.js';
import { createFlightHud, hudScale } from './hudFlight.js';
import { createMap } from './hudMap.js';
import { createPauseMenu } from './ui/pauseMenu.js';
import { loadGltfJson } from './gltf.js';
import { applyLayout } from './ui/touchLayout.js';
import { held, press, release, releaseAll, actionsOf, isBound, codeOfMouse, capOf, primary, bindings, onBindings, keyLabel, mouseIcon } from './controls.js';
import { paintEnemy } from './enemy.js';
import { createMission1, MISSION1, FULL_SLOTS, BOMBING } from './mission/mission1.js';
import { createMission2, MISSION2, MISSION4, MISSION9, MISSION10, MISSION12, MISSION14, MISSION15, mission2Layout } from './mission/mission2.js';
import { freeInit, freeFill, freeSettings, freeSpots, FREE_TYPES, FREE_UNITS, FREE_FIELDS, FREE_SHIPS, freeShips, hasSea, fieldStart } from './mission/freeflight.js';
import { createEscort, ESCORT, escortRoster, escortLayout } from './mission/escort.js';
import { createAirBattle, AIRBATTLE, SWEEP, STEALTH, SURVEIL, SURVEIL_BASIC, airRoster, airLayout } from './mission/airbattle.js';
import { createDefence, DEFEND, INTERCEPT, SIEGE, defendLayout, siegeLayout, siegeCols, defendRoster } from './mission/defend.js';
import { createBase, baseMarkers, LAYOUTS } from './mission/base.js';
import { createHostile, HOSTILE } from './hostile.js';
import { createLobby } from './ui/lobby.js';
import { loadGround } from './ground.js';
import { createRing, ringPointer } from './hudRing.js';
import { edgeDistance, bandArea } from './mission/area.js';
import { confirmBox } from './ui/confirm.js';
import { createOverlay, ICONS } from './ui/tutorial.js';
import { save, writeSave, clearSave, unlock, isUnlocked, seen, visitMap, UNLOCKS } from './save.js';
import { units, settings, onSetting, applyHud, setSetting } from './settings.js';
import { jetPerf } from './flight/perf.js';
import { createClouds } from './world/clouds.js';
import { createWeapons, hangStores } from './weapons.js';
import { makeMissile } from './missiles.js';
import { loadEnemy } from './enemy.js';
import { loadRotor } from './mission/rotor.js';
import { sail, routeLength } from './mission/ships.js';
import { createModelViewer } from './modelViewer.js';
import { createArmsHud } from './hudArms.js';
import { createXray } from './hudXray.js';
import { isTouch, createTouch } from './touch.js';
import { createHowTo } from './ui/howto.js';
import { PART_HP, BODY_HP, attachToPart } from './damage.js';
import { loading } from './ui/loading.js';
import { halt, onHalt, portraitQuery } from './halt.js';
import { portal } from './portal.js';
import { audio } from './audio.js';
import { createQuality } from './quality.js';

// The game is one page: each mode (the lobby, a mission, the tutorial, free flight) is a run of play() below, and
// switching mode ends the run and starts another in the same page (realm.js), behind the loading screen; no reload,
// so the click on the lobby's START keeps the mouse captured into the mission. (play()'s body is left unindented.)
// What the first run is for: ?mode=, else the lobby once the tutorial has been done, else (the very first run) the
// tutorial. 'tutorial' is Mission 1 with the lessons; 'mission1' is Mission 1 without them; 'basic' is the lobby's Basic
// tutorial: the lessons alone (only their two bombers; it ends once both are down)
try { sessionStorage.removeItem('thegame.launch'); } catch { /* (the old one-shot reload request) */ }
const DEVKIT = __DEVKIT__;   // (vite.config.js: off in the CrazyGames build: no DEV KIT, no ` panel, no readout, no error box, no ?mode=)
if (DEVKIT) installRecorder();
const BOOT = new URLSearchParams(DEVKIT ? location.search : '');
// fromClick: started by a click (START), so it goes straight into flying with the mouse captured then
// (for about a second after Esc has freed the mouse browsers refuse to capture it again: asked again until it's in, or
// until something else wants the mouse free: lockTill)
let lockTill = 0, lockTimer = 0, everLocked = false;
const mouse = createMouse();   // (here already: the mouse can be captured or freed while the level is still loading)
function lockMouse() { lockTill = performance.now() + 2600; tryLock(); }
function tryLock() {
  clearTimeout(lockTimer);
  if (document.pointerLockElement || performance.now() > lockTill) return;
  try { const l = document.body.requestPointerLock?.(); l?.catch?.(() => {}); } catch { /* no pointer lock here */ }
  lockTimer = rawTimeout(tryLock, 300);
}
document.addEventListener('pointerlockchange', () => { if (document.pointerLockElement) everLocked = true; });   // (for the page's life)
let boots = 0;
function boot(want, fromClick = false) {
  loading.show();
  end();
  const n = ++boots;
  loading.picture().then(() => { if (n !== boots) return; begin(); return play(want, fromClick); }).catch(e => { console.error(e); window.__bootErr?.('run: ' + (e?.message || e)); });   // (the picture first, then the load)
}
boot(BOOT.get('mode') || (save.tutorialDone ? 'lobby' : 'tutorial'));

async function play(WANT, fromClick) {
const RUN = realm.gen, gone = () => realm.gen !== RUN;   // (this run ended while it was still loading)
applyHud();   // (the page was put back as it was: the HUD colour as it is now)

window.__loadStage = 'starting';
loadTuning();
const STEP = 1 / 120;
const params = BOOT;

const canvas = document.getElementById('game');
// (reversed depth: the depth buffer keeps its precision far out with the near plane only centimetres away, so nothing
// close to the camera is cut away and the distant terrain doesn't flicker; where the browser can't, a 0.5 m near plane)
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', reversedDepthBuffer: true });
renderer.localClippingEnabled = true;
renderer.info.autoReset = false;   // (several passes per frame: the perf counter sums them)   // (the gear legs are clipped at the underside of the wing while they swing)
renderer.setPixelRatio(Math.min(devicePixelRatio, WORLD.pixelRatio));
renderer.toneMapping = THREE.NeutralToneMapping;   // keeps hues and saturation, so the picked sky colours stay true
renderer.toneMappingExposure = 1.25;
const scene = new THREE.Scene();
let ended = false;
onEnd(() => { ended = true; renderer.dispose(); renderer.forceContextLoss(); });   // (the canvas is swapped for a fresh one)
// (the graphics taken away by the device itself, a phone short of memory above all: nothing would ever draw again, the
// loading screen up for ever; the page starts afresh, in the lobby, at most twice in a row)
canvas.addEventListener('webglcontextlost', () => {
  if (ended) return;
  let n = 0; try { n = +sessionStorage.getItem('thegame.lost') || 0; sessionStorage.setItem('thegame.lost', n + 1); } catch { n = 9; }
  if (n < 2) location.reload();
});
const camera = new THREE.PerspectiveCamera(CAMERA.fov, 1, renderer.capabilities.reversedDepthBuffer ? 0.05 : 0.5, 160000);

const sky = createSky();
scene.add(sky);
const sunDir = setSun();
window.__sunDir = sunDir;   // (dev hook: the sun's direction, to look at the moon)
const sun = new THREE.DirectionalLight(0xfff1dc, WORLD.sunIntensity);
const hemi = new THREE.HemisphereLight(0x9cc8f0, 0x5a5444, 0.9);
scene.add(sun, sun.target, hemi);
const pmrem = new THREE.PMREMGenerator(renderer);
const envScene = new THREE.Scene(); envScene.add(createSky());
scene.environment = pmrem.fromScene(envScene, 0, 1, 2000).texture;

// start screen works while the world is still loading; the game begins as soon as both are ready
// HOW TO PLAY (ui/howto.js): what a start that needs a click shows (the first ever above all)
const howTo = createHowTo(document.getElementById('start'), { touch: isTouch, onPlay: () => resume(), onEdit: () => { howTo.show(false); pauseMenu.openSettings(() => { if (!running && !started) howTo.show(true); }); } });
let skipAsk = false;   // (the 'Skip the tutorial?' question is up)
let ready = false, wantStart = params.has('autostart'), running = false, locked = !!document.pointerLockElement, started = false;
// paused after the first start: the pause menu, not the start screen (menu=false: something else takes the screen)
function setRunning(on, menu = true) {
  if (!on && ready) lockTill = 0;
  wantStart = on; running = on && ready;
  if (running) {
    if (!started && MODE !== 'free' && MODE !== 'lobby') visitMap(MAP);   // (a map flown for the first time opens in free flight)
    started = true; pauseMenu.close();
  }
  else if (started && menu) pauseMenu.open();
  howTo.show(!running && !started);
}
function resume() {
  // (touch screens never ask for the pointer lock: a phone that grants it and drops it at once would read as a pause,
  // straight back to the start screen)
  if (!isTouch) lockMouse();
  setRunning(true);
}
const pauseMenu = createPauseMenu({ onResume: resume, onRestart: () => { spawn(); resume(); },
  // back to the menu: the lobby (the shelter); no way out of it yet but the dev kit's level selector, so the choice is
  // kept in this browser like that selector's
  onMenu: () => askMenu(() => relaunch('lobby')) });
// BACK TO MENU in a mission asks first (free flight has nothing to lose, nor has a mission that's over)
function askMenu(go) {
  if (!mission || missionEnded || GM?.free) { go(); return; }
  const t = !!tutActive();
  confirmBox({ title: t ? 'Quit tutorial?' : 'Exit early?', text: t ? 'You can replay it from the menu.' : 'Mission progress will be lost!',
    buttons: [{ label: t ? 'QUIT' : 'EXIT', main: true, act: go }, { label: 'CANCEL' }] });
}
// halting (halt.js): the tab in the background or a phone held upright stops everything; flying, it drops to the pause
// menu (so coming back is the player's choice); a menu left open by the last run doesn't carry over
let redraw = 3;   // (halted, frames are drawn only just after a resize: it clears the canvas)
halt.set('menu', false);
const haltSync = () => { halt.set('hidden', document.hidden); halt.set('portrait', portraitQuery.matches); };
document.addEventListener('visibilitychange', haltSync);
portraitQuery.addEventListener('change', haltSync);
const haltCheck = (on) => {
  redraw = 3;
  if (!ready) return;   // (still loading: nothing flies yet)
  // (the mission over: halted without the pause menu, and back to the ending by itself)
  if (on && running && !halt.has('menu')) { if (document.pointerLockElement) document.exitPointerLock(); setRunning(false, !over()); }
  else if (!on && !running && started && over()) setRunning(true);
};
onEnd(onHalt(haltCheck));
// pausing: the pause key, and whatever takes the player out of the game: the mouse freed (Esc does that in the browser,
// whatever we'd like; the key itself does nothing here), fullscreen left (CrazyGames' button, F11), another tab or
// window, the phone turned upright
function pauseNow() {
  if (!ready || !running || over() || viewer.on) return;
  if (document.pointerLockElement) document.exitPointerLock(); else setRunning(false);
}
const fullQuery = matchMedia('(display-mode: fullscreen)');
const isFull = () => !!document.fullscreenElement || fullQuery.matches || (innerWidth >= screen.width - 1 && innerHeight >= screen.height - 1);   // (the site makes the page around us fullscreen: only the size tells then)
let full = isFull();
const fullCheck = () => { const f = isFull(); if (full && !f) pauseNow(); full = f; };
addEventListener('resize', fullCheck); document.addEventListener('fullscreenchange', fullCheck); fullQuery.addEventListener('change', fullCheck);
addEventListener('blur', () => setTimeout(() => { if (!document.hasFocus()) pauseNow(); }, 60));   // (another window; not a passing loss within the page)
function togglePause() {                                                 // the pause binding (P): pause / resume
  if (viewer.on || skipAsk || (over() && running)) return;                // (no pausing once the mission is over, or we're down)
  if (running) pauseNow();
  else if (started) resume();
}
document.addEventListener('pointerlockchange', () => {
  const was = locked;
  locked = !!document.pointerLockElement; mouse.reset();
  if (!ready) return;   // (still loading: at the end it starts if the mouse is still captured, else asks for a click)
  if (was && !locked && !isTouch && !skipAsk && !overlay?.open && !overlay?.endOpen && !over()) setRunning(false);   // (the end card frees the mouse without pausing)
});

// the player's aircraft: the one last chosen (the lobby's cards, or the dev kit), kept in the save; the jet-specific numbers come from the jet and its config
if (save.plane === 'f16n' || save.plane === 'f16old') save.plane = 'f16';   // (the new F-16's dev kit name while it was being made; the old F-16, gone)
// the air-to-ground tutorial: 'tutorial2' is Mission 2 with its lessons (the first Mission 2 after Mission 1, until they've
// been done: save.agDone); 'basic2' the lobby's AIR-TO-GROUND TUTORIAL, the lessons alone (no base, no fighters)
const AGT = WANT === 'tutorial2' || WANT === 'basic2', BASIC2 = WANT === 'basic2';
// (the flare lesson: 'tutorial3' Mission 3's first run, with it, until save.flareDone; 'basic3' the lobby's FLARES TUTORIAL, the lesson alone)
const FLT = WANT === 'tutorial3' || WANT === 'basic3', BASIC3 = WANT === 'basic3';
// (the lobby's THRUST VECTORING TUTORIAL, 'basic4': the Su-30 alone in clear air over the VALLEY at noon, a cobra to pull;
// flown as a free flight with nothing in it)
const TVT = WANT === 'basic4';
const MODE = AGT ? 'mission2' : FLT ? 'mission7' : TVT ? 'free' : ['free', 'lobby', 'mission2', 'mission3', 'mission4', 'mission5', 'mission6', 'mission7', 'mission8', 'mission9', 'mission10', 'mission11', 'mission12', 'mission13', 'mission14', 'mission15', 'mission16'].includes(WANT) ? WANT : 'mission1';
// the ground-attack missions' config (mission2.js): Mission 2 on the LAKE, Mission 4 on the PLAINS; Mission 3 defends
// our airfield (defend.js), on the VALLEY
// (free flight is one too, built from its settings: mission/freeflight.js, M.free: it never ends)
const GM = MODE === 'mission2' ? MISSION2 : MODE === 'mission4' ? MISSION4 : MODE === 'mission9' ? MISSION9 : MODE === 'mission10' ? MISSION10 : MODE === 'mission12' ? MISSION12 : MODE === 'mission14' ? MISSION14 : MODE === 'mission15' ? MISSION15 : MODE === 'free' ? freeInit(TVT ? { tod: 12, air: 0, bases: 0 } : save.free, TVT ? 'engadin' : save.map) : null;
// (Mission 3 in the lobby is mode 'mission5': the convoys shelling our base on the RIDGE, defend.js SIEGE; the airfield's
// waves, mode 'mission3', is Mission 4 there)
// (and mode 'mission13': the night intercept over the LAKE, the airfield's defence with a config of its own, INTERCEPT)
const SIEGE_M = MODE === 'mission5', NIGHT_M = MODE === 'mission13', DEF = MODE === 'mission3' || SIEGE_M || NIGHT_M, DM = SIEGE_M ? SIEGE : NIGHT_M ? INTERCEPT : DEFEND;
// (Mission 3 in the lobby is now mode 'mission6': the air battle over the GORGE, airbattle.js)
// (and mode 'mission7': the radar plane over the GLACIER, the same module with its own config, SURVEIL)
// (and mode 'mission8': the fighter sweep over the SUMMIT, the same module again, SWEEP: plain fighters only)
const SURV = MODE === 'mission7', SWEEP_M = MODE === 'mission8', STEALTH_M = MODE === 'mission16', AIRB = MODE === 'mission6' || SWEEP_M || STEALTH_M || SURV, AIRM = SURV ? (BASIC3 ? SURVEIL_BASIC : SURVEIL) : SWEEP_M ? SWEEP : STEALTH_M ? STEALTH : AIRBATTLE;
// (mode 'mission11': our bombers' escort over the LAKE at dusk, mission/escort.js; the bombers are weapons.friends)
const ESC = MODE === 'mission11';
const PLANE0 = TVT ? 'su30' : ['su25', 'f16', 'su30', 'f35', 'f22'].includes(save.plane) ? save.plane : 'f5';
// (the lobby never parks a jet not yet unlocked: the F-5, always open, in its place; the dev kit flies anything)
const PLANE = MODE === 'lobby' && !isUnlocked('planes', PLANE0) ? 'f5' : PLANE0;
const KIND = PLANE;
const PCFG = KIND === 'su25' ? SU25 : KIND === 'f16' ? F16 : KIND === 'su30' ? SU30 : KIND === 'f35' ? F35 : KIND === 'f22' ? F22 : F5;
if (MODE === 'lobby') howTo.show = () => {};   // (nothing to start in the hangar: open there unseen, it hid the DEV KIT button, took Enter and Space and played its clips)
const TUT_MODE = WANT === 'tutorial' || WANT === 'basic';
// the map (public/terrain/<map>/, tools/terrain): Mission 1 and the lobby are on the Engadin, Mission 2 on the Rhone; free flight flies the
// one picked in the lobby's FREE FLIGHT list (or the dev kit's MAP), kept in the save (save.map)
const MAPS = ['engadin', 'jungfrau', 'zermatt', 'rhone', 'lucerne', 'ticino', 'jura', 'coast'];   // (coast: made at load from the GORGE's files, world/sea.js)
// (the lobby's names: never the real places')
const MAP_NAME = { engadin: 'VALLEY', jungfrau: 'GLACIER', zermatt: 'SUMMIT', rhone: 'PLAINS', lucerne: 'LAKE', ticino: 'GORGE', jura: 'RIDGE', coast: 'COAST' };
const MAP = TVT ? 'engadin' : MODE === 'free' && MAPS.includes(save.map) ? save.map : GM ? GM.map : DEF ? DM.map : AIRB ? AIRM.map : ESC ? ESCORT.map : 'engadin';   // (Missions 2 and 3: their own maps)
// the time of day (world/sky.js setTimeOfDay: the sun keeps its place, the colours and lights change, at night the moon
// stands where the sun does): free flight's slider (save.free.tod), a mission's hour from config.js MISSION_TOD, noon
// otherwise; ?tod=<hour> for a look
const TOD = (() => { const q = params.get('tod'); if (q != null && q !== '' && !isNaN(+q)) return +q; if (MODE === 'lobby') return 12; if (TVT) return 12; if (MODE === 'free') return save.free?.tod ?? 12; return MISSION_TOD[WANT] ?? MISSION_TOD[MODE] ?? 12; })();
// (always set: the sky's colours live in a module shared by every run, so a noon run after a dusk one must put them back)
{
  const L = setTimeOfDay(TOD), was = window.__todWas ?? 12; window.__todWas = TOD;
  sun.color.copy(L.sunColor); sun.intensity = WORLD.sunIntensity * L.sunK;
  hemi.color.copy(L.hemiSky); hemi.groundColor.copy(L.hemiGround); hemi.intensity = 0.9 * L.hemiK;
  renderer.toneMappingExposure = L.exposure;
  if (TOD !== 12 || was !== 12) {
    scene.environment?.dispose?.();
    scene.environment = pmrem.fromScene(envScene, 0, 1, 2000).texture;   // (the jets' reflections: this sky)
  }
  scene.environmentIntensity = 0.25 + 0.75 * (1 - L.night);
}
const BASIC = WANT === 'basic';
const FREE = MODE === 'free' && !TVT;   // (real free flight: its banner and results read Free flight)   // (the lobby's Basic tutorial: the two lesson bombers only, done once both are down)
// its special (loadout.js): the one picked for it in the lobby; the tutorial flies the default (its lessons need it)
const SPECIAL = TUT_MODE ? planeOf(KIND).special : specialOf(save, KIND);
// (the air-to-ground tutorial teaches the jet's own ground weapon: rockets, bombs (the same aiming: their impact point),
// else the gun)
// (guided ground weapons, the F-35's guided bombs 'gbomb' and air to ground missiles 'agm', lock on first)
const AGK = !AGT ? null : SPECIAL === 'rocket' ? 'rocket' : /^bomb/.test(SPECIAL) ? 'bomb' : SPECIAL === 'gbomb' ? 'gbomb' : SPECIAL === 'agm' ? 'agm' : 'gun';
// (its weapons' numbers: a gun pod special's gun on top, seen through them so the tuning panel's changes still show)
const WCFG0 = PLANE === 'su25' ? { ...WEAPONS, ...SU25_WEAPONS } : KIND === 'f16' ? { ...WEAPONS, ...F16_WEAPONS } : KIND === 'su30' ? { ...WEAPONS, ...SU30_WEAPONS } : KIND === 'f35' ? { ...WEAPONS, ...F35_WEAPONS } : KIND === 'f22' ? { ...WEAPONS, ...F22_WEAPONS } : WEAPONS;
const WCFG = STORES[SPECIAL]?.gun ? Object.create(WCFG0, { gunPod: { value: STORES[SPECIAL].gun } }) : WCFG0;
// the loading screen's steps (its timings kept per kind of load: mode and jet)
loading.begin(`${WANT}:${PLANE}`);
window.__loadStage = 'terrain and jet';
// (a test jet that fails to load falls back to the F-5, and the dev kit choice is cleared, so it can't keep failing)
const loadF5 = () => loadJet('models/jets/f5.gltf.json', F5);
const TEST_JETS = { su25: ['Su-25', () => loadSu25('models/jets/su25.gltf.json', SU25)], f16: ['F-16', () => loadF16New('models/jets/f16n.gltf.json', F16)],
  su30: ['Su-30', () => loadSu30('models/jets/su30.gltf.json', SU30, { stars: true })], f35: ['F-35', () => loadF35('models/jets/f35.gltf.json', F35)],
  f22: ['F-22', () => loadF22('models/jets/f22.gltf.json', F22)] };
const loadPlayer = () => TEST_JETS[PLANE] ? TEST_JETS[PLANE][1]().catch(e => {
  console.error(e); window.__bootErr?.(TEST_JETS[PLANE][0] + ' failed to load, flying the F-5: ' + (e?.message || e)); save.plane = 'f5'; writeSave();
  location.reload(); return new Promise(() => {});
}) : loadF5();
const [terrain, jet] = await Promise.all([loadTerrain(`terrain/${MAP}/`), loadPlayer()]);
if (gone()) return;
loading.mark('files'); await loading.frame();
if (jet.contacts) setContacts(jet.contacts);
arm(jet, SPECIAL); showTanks(jet);
scene.add(terrain.group, jet.object);
const clouds = createClouds(WORLD.clouds, WORLD.cloudBase);
scene.add(clouds.mesh);
const cloudEl = document.getElementById('cloudfog');

const FULL_LOAD = { m: 1, d: 1 };
let storesLeft = () => FULL_LOAD;   // (weapons.storesLeft once the weapons are in)
const ac = new Aircraft(armedCfg(PCFG, KIND, SPECIAL, () => storesLeft()));   // (with its special's weight and drag, by what's still on)
window.__loadStage = 'enemies';
const [enemyProto, bomberProto] = await Promise.all([loadEnemy('earlyJet'), loadEnemy('bomber')]);
if (gone()) return;
loading.mark('enemies'); await loading.frame();
// (fewer draw calls: their rigid pieces baked together before they're cloned; propellers and bay doors turn as pivots)
for (const p of [enemyProto, bomberProto]) bakeRigid(p);
// Mission 3's own enemies: the ground-attack jet (an Su-25 with its rocket pods) and the escort (an F-5 in its dark
// camo), each loaded as the player's would be, its gear up, its stores hung, then baked like the rest
let attackerProto = null, escortProto = null, lightProto = null, heavyProto = null;
const foeJet = async (j, special, def, tough) => {
    arm(j, special); showTanks(j); await hangStores(j);
    // (each store hung on the part it sits on, so it goes with its wing when that comes off instead of floating)
    for (const m of [...j.storeGroup.children]) { j.model.attach(m); attachToPart(j.model, m); }
    const V = viewerAnim, saved = { ...V };
    Object.assign(V, { active: true, cycle: false, pitch: 0, roll: 0, yaw: 0, airbrake: 0, engine: 0.9, aoa: 0, gear: 0, canopy: 0, mach: 0.6, flaps: 0 });
    for (let k = 0; k < 80; k++) j.animate(ac, k * 0.1);
    for (const k of Object.keys(V)) delete V[k]; Object.assign(V, saved);
    j.model.userData.toughness = tough;
    j.object.userData.def = def;
    bakeRigid(j.object);
    return j.object;
};
if (DEF) {
  const [su, f5] = await Promise.all([loadSu25('models/jets/su25.gltf.json', SU25), loadJet('models/jets/f5.gltf.json', F5, 'camo')]);
  if (gone()) return;
  attackerProto = await foeJet(su, 'rocket', { speed: [180, 240], radius: [1000, 2000], hitRadius: 8, toughness: 1.25, missileSave: 0.35, crippled: 'fighter', label: 'Attacker' }, 1.25);   // (a little tougher than a fighter against guns; a missile's would-be fatal damage misses 35 % of the time: weapons.js warheadBlast missileSave)
  escortProto = await foeJet(f5, 'none', { speed: [200, 280], radius: [1000, 2000], hitRadius: 7, toughness: 1, crippled: 'fighter', label: 'Light fighter' }, 1);
  attackerProto.userData.role = 'attacker'; escortProto.userData.role = 'escort'; enemyProto.userData.role = 'fighter'; bomberProto.userData.role = 'bomber';
}
// the air battle's own: the light fighter (the escort's F-5 in its camo, flown as a fighter, with flares) and the heavy
// fighter (the Su-30 with its long-range missiles hung; it fires heat seekers at us)
let awacsProto = null, stealthProtos = [];
if (SURV) {
  // (the radar plane, and its escorts: the F-16 with its long-range missiles hung, flown as light fighters)
  const [aw, f16] = await Promise.all([BASIC3 ? null : loadEnemy('awacs'), loadF16New('models/jets/f16n.gltf.json', F16)]);
  if (gone()) return;
  if (aw) { bakeRigid(aw); awacsProto = aw; awacsProto.userData.role = 'awacs'; }
  lightProto = await foeJet(f16, 'long', { speed: [220, 300], radius: [1000, 2000], hitRadius: 8, toughness: 1.2, missileSave: 0.45, flareNotice: 2500, crippled: 'fighter', label: 'Light fighter' }, 1.2);
  lightProto.userData.role = 'light';
} else if (STEALTH_M) {
  // (the stealth fighters: the F-35 and the F-22 in a dark coat, nothing hung on them, their small lettering off; two
  // missiles each to bring down, better flares than anyone's, and past `stealth` m from us only a faint mark that can't be locked)
  const js = await Promise.all([loadF35('models/jets/f35.gltf.json', F35), loadF22('models/jets/f22.gltf.json', F22)]);
  if (gone()) return;
  enemyProto.userData.role = 'fighter';
  for (const j of js) {
    const dark = new Map();
    for (const o of [...function* w(o) { yield o; for (const c of o.children) yield* w(c); }(j.model)]) if (o.isMesh) {
      if (o.name === 'stencils') { o.removeFromParent(); continue; }
      if (!o.material.map) continue; if (!dark.has(o.material)) { const m = o.material.clone(); m.onBeforeCompile = o.material.onBeforeCompile; m.customProgramCacheKey = o.material.customProgramCacheKey; m.color.multiply(new THREE.Color(0.2, 0.215, 0.25)); dark.set(o.material, m); }
      o.material = dark.get(o.material);
    }
    j.stations = { ...j.stations, rails: [], kinds: [] };
    const p = await foeJet(j, 'none', { speed: [225, 300], radius: [1200, 2400], hitRadius: 9, toughness: 1.6, missileHits: 3, gunArmor: 0.65, stealth: 4600, flareNotice: 3500, flareCap: 40, flarePairs: [6, 10], flareCool: 4, flareTake: 1.8, crippled: 'fighter', label: 'Stealth fighter' }, 1.6);
    if (gone()) return;
    p.userData.role = 'stealth'; stealthProtos.push(p);
  }
} else if (SWEEP_M) {
  enemyProto.userData.role = 'fighter';   // (plain fighters only: no light or heavy ones to load)
} else if (AIRB || ESC || GM?.fighters.some(f => f.heavy || f.light)) {
  const [f5, su] = await Promise.all([AIRB || ESC || GM?.fighters.some(f => f.light) ? loadJet('models/jets/f5.gltf.json', F5, 'camo') : null, AIRB || ESC || GM?.fighters.some(f => f.heavy) ? loadSu30('models/jets/su30.gltf.json', SU30) : null]);
  if (gone()) return;
  if (f5) {
  lightProto = await foeJet(f5, 'none', { speed: [210, 285], radius: [1000, 2000], hitRadius: 7, toughness: 1, crippled: 'fighter', label: 'Light fighter' }, 1); lightProto.userData.role = 'light'; }
  if (su) heavyProto = await foeJet(su, 'long', { speed: [220, 300], radius: [1200, 2400], hitRadius: 10, toughness: 1.5, missileSave: 0.5, flareNotice: 3500, crippled: 'fighter', label: 'Heavy fighter' }, 1.5);   // (half of a missile's would-be fatal hits miss it; flares from 3.5 km)
  enemyProto.userData.role = 'fighter'; if (heavyProto) heavyProto.userData.role = 'heavy';
}
// (free flight's other kinds when picked: the attacker (the Su-25 with its rocket pods) and the radar plane; the bomber
// is always in)
if (GM?.free) {
  const want = (k) => GM.fighters.some(f => f.kind === k);
  const [su, aw] = await Promise.all([want('attacker') ? loadSu25('models/jets/su25.gltf.json', SU25) : null, want('awacs') ? loadEnemy('awacs') : null]);
  if (gone()) return;
  if (su) { attackerProto = await foeJet(su, 'rocket', { speed: [180, 240], radius: [1000, 2000], hitRadius: 8, toughness: 1.25, missileSave: 0.35, crippled: 'fighter', label: 'Attacker' }, 1.25); attackerProto.userData.role = 'attacker'; }
  if (aw) { bakeRigid(aw); awacsProto = aw; awacsProto.userData.role = 'awacs'; }
  bomberProto.userData.role = 'bomber';
}
const haze = createHeatHaze(renderer, jet.model, jet.nozzles || NOZZLES, jet.hazeBig || 1);
// another mode: this run ends and that one starts, in this page (lock: a click asked for it, the mouse is captured now)
function relaunch(mode, lock = false) { boot(mode, lock); }
// (the slow ones: the tiltrotor and the helicopter, mission/rotor.js)
const rotorProto = {};
for (const k of ['tilt', 'heli']) if (GM && !BASIC2 && GM.fighters.some(f => f.kind === k)) { rotorProto[k] = await loadRotor(k); if (gone()) return; bakeRigid(rotorProto[k]); }
const DN = DEF && defendRoster(DM);
const AN = AIRB ? airRoster(AIRM) : ESC && escortRoster(ESCORT);
// (our own bombers: the same aircraft without its markings)
const friendProto = ESC ? await paintEnemy(bomberProto, 'unmarked') : null;
if (gone()) return;
const roster = ESC ? [{ proto: enemyProto, count: AN.fighter }, { proto: lightProto, count: AN.light }, { proto: heavyProto, count: AN.heavy }, { proto: friendProto, count: ESCORT.slots.length, friend: true }] : SURV ? [...(awacsProto ? [{ proto: awacsProto, count: AN.awacs }] : []), { proto: lightProto, count: AN.light }] : STEALTH_M ? stealthProtos.map(proto => ({ proto, count: 1 })) : AIRB ? [{ proto: enemyProto, count: AN.fighter }, { proto: lightProto, count: AN.light }, { proto: heavyProto, count: AN.heavy }] : DEF ? [{ proto: attackerProto, count: DN.attacker }, { proto: escortProto, count: DN.escort }, { proto: bomberProto, count: DN.bomber }, { proto: enemyProto, count: DN.fighter }] :
  GM?.free ? [['fighter', enemyProto], ['light', lightProto], ['heavy', heavyProto], ['attacker', attackerProto], ['bomber', bomberProto], ['awacs', awacsProto], ['tilt', rotorProto.tilt], ['heli', rotorProto.heli]].map(([k, proto]) => ({ proto, count: GM.fighters.filter(f => f.kind === k).length })).filter(r => r.count && r.proto) :   // (free flight: in FREE_TYPES order, as its posts are)
  GM ? [{ proto: enemyProto, count: BASIC2 ? 0 : GM.fighters.filter(f => !f.heavy && !f.light && !f.kind).length }, ...(lightProto ? [{ proto: lightProto, count: GM.fighters.filter(f => f.light).length }] : []), { proto: heavyProto, count: BASIC2 ? 0 : GM.fighters.filter(f => f.heavy).length }, ...['tilt', 'heli'].filter(k => rotorProto[k]).map(k => ({ proto: rotorProto[k], count: GM.fighters.filter(f => f.kind === k).length }))] :   // (Mission 2: fighters over the enemy bases, more sent in later)
  MODE !== 'free' && MODE !== 'lobby' ? [{ proto: bomberProto, count: BASIC ? 2 : 10 }] :   // (Mission 1: the bomber formation alone, no escorts)
  [{ proto: enemyProto, count: WEAPONS.drones - 1 }, { proto: bomberProto, count: 1 }];
window.__loadStage = 'weapons'; lodClear(); window.__lod = { stats: lodStats, on: lodSwitch, step: lodStep };
const weapons = await createWeapons(scene, jet, ac, WCFG, terrain, roster);
storesLeft = weapons.storesLeft;
if (gone()) return;
// (bombers outside the tutorials come through a missile's would-be fatal damage 35 % of the time, as the attackers do:
// weapons.js warheadBlast missileSave)
if (!TUT_MODE) for (const d of weapons.drones) if (d.obj.userData.role === 'bomber' || d.def?.label === 'Bomber') d.def = { ...d.def, missileSave: 0.35 };
loading.mark('weapons'); await loading.frame();
// what the enemy shoots at us (fighters' cannon and heat seekers, the bases' guns) and our flares
const hostile = createHostile({ scene, weapons, ac, jet, terrain, cfg: WCFG, flares: flaresOf(save, KIND, WCFG.flares) });
hostile.PLAYER.stealth = PCFG.stealth ?? 1;   // (the F-35: seen and engaged from half as far)
// (fewer draw calls: the player's jet, missiles and all, has its rigid pieces baked together; the probe puts it through
// its animations first so whatever moves, switches or changes shape is left alone)
{
  // (one page: the last run's cinematic camera may have left it posing a jet by hand)
  Object.assign(viewerAnim, { active: false, cycle: false });
  const V = viewerAnim, saved = { ...V }, states = [];
  for (const gear of [0, 0.1, 0.3, 0.5, 0.7, 0.9, 1]) states.push({ gear });
  for (const k of ['pitch', 'roll', 'yaw']) for (const v of [-1, 1]) states.push({ [k]: v });
  for (const engine of [0, 0.5, 0.95, 1.05, 1.1]) states.push({ engine });
  states.push({ airbrake: 1 }, { canopy: 1 }, { flaps: 1 }, { mach: 2 }, { aoa: 20 }, { gunDoor: 1 }, { bays: 1 }, { fold: 1 });   // (bays: the F-35's weapon bay doors; fold: its parked wing fold; gunDoor: the F-22's, over its cannon)
  // (left alone: a rocket pod's rocket tips (each hidden as it fires), number decals, damage plates)
  const skip = (o) => { for (let p = o; p; p = p.parent) if (p.userData.tips?.includes(o) || p.userData.decal || p.userData.cap) return true; return false; };
  bakeRigid(jet.model, { skip, palette: true, probe: (check) => {
    for (const st of states) { Object.assign(V, { active: true, cycle: false, pitch: 0, roll: 0, yaw: 0, airbrake: 0, engine: 1, aoa: 0, gear: 1, canopy: 0, mach: 0, flaps: 0, bays: 0, fold: 0, gunDoor: 0 }, st); for (let k = 0; k < 4; k++) jet.animate(ac, k * 0.1); check(); }
    for (const k of Object.keys(V)) delete V[k];
    Object.assign(V, saved);
    for (let k = 0; k < 120; k++) jet.animate(ac, 0);
  } });
}
const rig = new CameraRig(camera, CAMERA);
// a bigger jet sits a little further back in the chase view (60 % of the square root of its length over the F-5's
// ~14.5 m: the Su-30's ~22 m puts it ~1.14x as far), so it blocks less of the view but still looks its size
{ const b = new THREE.Box3(); jet.object.updateMatrixWorld(true); jet.object.traverse(o => { if (o.isMesh && o.visible && !o.material.transparent && o.material.type !== 'ShaderMaterial') b.expandByObject(o); });
  const L = b.isEmpty() ? 14.5 : b.getSize(new THREE.Vector3()).z; rig.sizeK = 1 + 0.6 * (THREE.MathUtils.clamp(Math.sqrt(L / 14.5), 1, 1.35) - 1); jet.length = L; }
const overlay = createOverlay();
if (GM?.free) { GM.cgY = jet.cg?.y ?? 1.9; freeFill(GM, terrain, mapSpawn()); }   // (the bases on flat ground ahead of us, the convoys' route)
const mission = MODE === 'mission1' ? createMission1({ weapons, ac, rig, terrain, scene }) : GM ? createMission2({ weapons, ac, rig, terrain, hostile, M: GM, tut: AGT })
  : ESC ? createEscort({ weapons, ac, rig, terrain, hostile, scene, M: ESCORT })
  : AIRB ? createAirBattle({ weapons, ac, rig, terrain, hostile, M: AIRM })
  : DEF ? createDefence({ weapons, ac, rig, terrain, hostile, scene, M: { ...DM, cgY: jet.cg?.y ?? 1.9 } }) : null;
if (BASIC3 && mission) mission.holdWin = () => fltHold();   // (the flare lesson's replay: no win before its lesson is through)
window.__ac = ac; window.__rig = rig; window.__mission = mission; window.__drones = weapons.drones; window.__terrain = terrain; window.__weapons = weapons;   // (dev hooks: a headless check moves the jet and reads the roster)
if (TUT_MODE) { hostile.tutK = 0.5; for (const d of mission?.stragglers || []) d.noFlare = true; }   // (the first tutorial: enemy flares at half, its two lesson bombers none)
// the mission's base (mission/base.js): ours at the valley's far end in Mission 1 (the bombers' target; not in the Basic
// tutorial), the enemy's in Mission 2; its strength shown by a marker (baseMarks)
const bases = [];
const battery = GM?.battery && { ...GM.battery };   // (a mission's launchers take turns, a fleet's or all its bases': base.js SAM)
if (mission && !BASIC && !BASIC2) for (const spot of mission.baseSpots || (mission.baseSpot ? [mission.baseSpot] : [])) {
  const foe = !!GM || ESC, b = await createBase({ terrain, x: spot.x, z: spot.z, heading: spot.heading,
    layout: ESC ? 'lake' : foe ? GM.layout : 'friendly', side: foe ? 'foe' : 'friend', weapons, hostile, aa: spot.aa, aaPick: spot.aaPick, aaTune: GM?.aaTune, sams: spot.sams || [], patrols: foe ? [] : null, extra: spot.extra || [], keepOut: spot.keepOut || [], hard: ESC, battery });
  if (gone()) return;
  scene.add(b.group); bases.push(b);
  if (foe && GM?.airfield) { b.convoy = true; b.noBox = true; }   // (an airfield: on the maps, no ring, and boxes only on its anti-aircraft guns (its buildings and vehicles are only secondary targets): the win is its aircraft, not the base)
  if (foe) mission.bases.push(b); else mission.base = b;
}
// the enemy's ships (mission/ships.js): each a base of its own that moves; the ones that needn't go down (extra) are boxed
// and on the maps, with no ring
if (GM?.ships && mission && !BASIC2) for (const s of GM.ships) {
  const b = await createBase({ terrain, side: 'foe', weapons, hostile, patrols: [], aaTune: GM.aaTune, samTune: GM.samTune, battery, ship: s });
  if (gone()) return;
  if (s.extra) b.convoy = b.marked = true; else mission.bases.push(b);
  scene.add(b.group); bases.push(b); mission.fleet.push(b);
}
// Mission 6's missile launchers on the ridges (mission2.js MISSION10 ridgeSams): each a small base of its own (boxed and on
// the maps, no ring, not part of the base to destroy; each fires one missile at a time)
if (GM?.ridgeSams && mission) for (const [rx, rz] of GM.ridgeSams) {
  const c = await createBase({ terrain, x: rx, z: rz, layout: [], side: 'foe', weapons, hostile, patrols: [], extra: [['sam', rx, rz]] });
  if (gone()) return;
  c.convoy = true; scene.add(c.group); bases.push(c);
}
// the air-to-ground tutorial's targets: a few vehicles of their own on the ridge ahead (boxed and on the maps like a
// convoy: no ring, not part of the base to destroy)
let practice = null;
if (mission?.practice) {
  const P = mission.practice, cx = P.reduce((n, q) => n + q[1], 0) / P.length, cz = P.reduce((n, q) => n + q[2], 0) / P.length;
  practice = await createBase({ terrain, x: cx, z: cz, layout: [], side: 'foe', weapons, hostile, patrols: [], extra: P });
  if (gone()) return;
  practice.convoy = practice.practice = practice.marked = true; practice.hold = true;   // (its gun a target only: it holds its fire)
  scene.add(practice.group); bases.push(practice);
}
// Mission 3's airfield: ours, round the runway we start on, with its own anti-aircraft guns (they shoot at the enemy)
if (DEF) {
  const b = await createBase({ terrain, x: mission.centre[0], z: mission.centre[1], layout: mission.layout, side: 'friend', weapons, hostile, patrols: [], extra: mission.extra || [],
    keepOut: SIEGE_M ? [] : [{ a: DM.runway.a, b: DM.runway.b, half: 40 }] });
  if (gone()) return;
  scene.add(b.group); bases.push(b); mission.base = b;
  // (the siege's convoys: a 'base' of their own with no layout, its vehicles on open routes, shelling ours once there)
  if (SIEGE_M) {
    const P = mission.patrols, cx = P.reduce((n, q) => n + q.route[0][0], 0) / P.length, cz = P.reduce((n, q) => n + q.route[0][1], 0) / P.length;
    const c = await createBase({ terrain, x: cx, z: cz, layout: [], side: 'foe', weapons, hostile, patrols: P, shellAt: () => mission.base.frac() > DM.lost ? mission.base : null });
    if (gone()) return;
    c.convoy = c.marked = true; scene.add(c.group); bases.push(c); mission.convoy = c;
  }
}
// Mission 2's convoys: vehicles driving the loop between the bases (a 'base' of their own with no layout: on the maps
// and boxed like the rest, not part of the bases to destroy)
if (GM && mission.route) {
  const R = mission.route, cx = R.reduce((n, p) => n + p[0], 0) / R.length, cz = R.reduce((n, p) => n + p[1], 0) / R.length;
  const len = R.reduce((n, p, i) => n + Math.hypot(R[(i + 1) % R.length][0] - p[0], R[(i + 1) % R.length][1] - p[1]), 0);
  const patrols = GM.convoys.flatMap(c => c.types.map((type, k) => ({ type, route: R, v: c.v, at: c.at - k * 22 / len })));
  const b = await createBase({ terrain, x: cx, z: cz, layout: [], side: 'foe', weapons, hostile, patrols });
  if (gone()) return;
  b.convoy = true; scene.add(b.group); bases.push(b);
}
let missionEnded = false;
window.__bases = bases;   // (dev hook)
window.__free = () => ({ drones: weapons.drones.map(d => `${d.def?.label}:${d.wait ? 'w' : d.alive ? Math.round(d.pos.distanceTo(ac.pos)) : 'x'}`).join(' '), bases: bases.map(b => `${b.convoy ? 'convoy' : 'base'}:${b.items.length}:${b.frac().toFixed(2)}`).join(' ') });   // (dev hook)
const prevPos = new THREE.Vector3(), prevQuat = new THREE.Quaternion();
const drawPos = new THREE.Vector3(), drawQuat = new THREE.Quaternion();

// The ending ("last air-to-air kill"): the HUD goes, the camera rides with the last enemy as it falls for a few
// seconds, then slowly pulls out and up into a wide, drifting shot from high above; the picture softens and the
// results come up over it. The jet flies on by itself.
const ending = { on: false, win: true, t: 0, d: null, focus: new THREE.Vector3(), cam: new THREE.Vector3(), cv: new THREE.Vector3(), look: new THREE.Vector3(), yaw: 0, card: false };
const _ec = new THREE.Vector3(), _el = new THREE.Vector3(), _ew = new THREE.Vector3();
// win: the last enemy down (the camera on it); otherwise the mission is failed with the player still flying (the
// camera on the player's jet, which levels off by itself)
function startEnding(win = true) {
  // (the last kill's shot for a mission and the first run's tutorial; only the replayed one (the lobby's Basic
  // tutorial), like any mission failed, lets go of our own jet)
  // (the radar plane's mission: always the radar plane, whatever else fell in the same moment)
  const K = weapons.S.kills, lastK = (SURV && !BASIC3 && K.findLast(k => k.d?.def?.label === 'Radar plane') || K[K.length - 1])?.d;
  const kill = win && !BASIC && !BASIC2 && !BASIC3 && (MODE === 'mission1' || AIRB || (DEF && !SIEGE_M) || (FREE && mission.state.byAir) || (GM?.airfield && !lastK?.parked && lastK?.fs?.mode !== 'roll')) && !!lastK?.alive;   // (the airfield strike: its last kill's shot when that was a jet in the air)   // (Mission 2's win is the base: the camera lets go of our jet)
  const d = kill ? (lastK || weapons.drones[0]) : { obj: jet.object, vel: ac.vel };
  // (a ground-attack mission won: first a shot of the base that just fell, low over the ground, as it goes up in one big
  // blast; then back behind our jet, and from there as ever)
  let bs = null;
  if (win && GM && !BASIC2 && !GM.airfield && !(FREE && mission.state.byAir)) {
    let nd = Infinity;
    for (const b of bases) { if (b.side !== 'foe' || b.convoy || !b.items.length) continue; const dd = b.centre.distanceToSquared(ac.pos); if (dd < nd) { nd = dd; bs = { b, T: BASE_SHOT, booms: 0, placed: false }; } }
  }
  // (our bombers through: their bombs come down on the base, all across it, then it goes up: mission/escort.js carpet)
  if (win && ESC) { const b = bases.find(b => b.side === 'foe'); bs = { b, T: ESCORT.shot, at: 1.5, booms: 0, placed: false }; mission.carpet(b); }
  // (failed because our own base fell (Mission 1's base, Mission 3's airfield): the same shot of it going up)
  if (!win && !BASIC && mission?.base?.frac && mission.base.frac() <= 0.3) bs = { b: mission.base, T: BASE_SHOT, booms: 0, placed: false };
  Object.assign(ending, { on: true, win, kill, t: 0, d, card: false, skip: false, placed: false, banner: false, fire: null, bs });
  const away = _ew.subVectors(camera.position, d.obj.position); ending.yaw = Math.atan2(away.x, away.z);
  weapons.setFiring(false); rig.zooming = false;
  if (BASIC && win) { tut.step = 'off'; overlay.clear(); tutFinished = true; save.tutorialDone = true; writeSave(); }
  if (BASIC2 && win) { tut.step = 'off'; overlay.clear(); tutFinished = true; save.agDone = true; writeSave(); }   // (the Basic tutorial done, wherever its lessons were)
  document.body.classList.add('ending');
}
// the mission over, our jet flies on by itself: on along its heading, wings level, at full dry power, and actively clear
// of the ground: the climb it needs to pass ~250 m over everything along its path over the next ~20 s (steeper the
// nearer), and pulling up hard at once when anything is close under or ahead of it
function endingFly(dt) {
  const v = ac.vel, sp = Math.max(80, v.length()), h = Math.hypot(v.x, v.z) || 1, fx = v.x / h, fz = v.z / h;
  let p = 0;
  for (const s of [0, 0.5, 1, 1.5, 2, 3, 4, 5, 6.5, 8, 10, 13, 16, 20]) {
    const d = sp * s, g = terrain.heightAt(ac.pos.x + fx * d, ac.pos.z + fz * d) + 250 - ac.pos.y;
    if (g > 0) p = Math.max(p, Math.atan2(g, Math.max(d, 60)) * 1.3);
  }
  p = THREE.MathUtils.clamp(p, 0, 1.2);
  ac.throttle = Math.max(ac.throttle, PCFG.afterburner === 'none' ? 1 : 0.95);
  rig.recenter(_n.set(fx * Math.cos(p), Math.sin(p), fz * Math.cos(p)), Math.min(1, dt * (p > 0.3 ? 10 : 4)));
}
// ---- the results: what we destroyed, the XP it's worth, how we were lost ----
// XP for each thing we destroyed (aircraft by their plain word, ground things by type); won, a mission adds a bonus by
// its number (half once it has been beaten before); failed, everything's worth half; free flight a quarter
const XP_AIR = { Fighter: 100, 'Light fighter': 120, 'Heavy fighter': 180, Attacker: 120, Bomber: 150, 'Radar plane': 400, 'Stealth fighter': 350, Tiltrotor: 90, Helicopter: 70 };
const XP_SHIP = { frigate: 150, destroyer: 250, carrier: 600 }, SHIP_NAME = { frigate: 'Frigate', destroyer: 'Destroyer', carrier: 'Carrier' };
const XP_GROUND = { hangar: 40, tent: 10, tower: 15, truck: 20, car: 25, spaag: 40, sam: 60, tank: 50, artillery: 50 };
const GROUND_NAME = { hangar: 'Hangar', tent: 'Tent', tower: 'Tower', truck: 'Truck', car: 'APC', spaag: 'AA gun', sam: 'Missile launcher', tank: 'Tank', artillery: 'Artillery' };
const PIC_OF = { Fighter: 'fighter', 'Light fighter': 'escort', 'Heavy fighter': 'heavy', Attacker: 'attacker', Bomber: 'bomber', 'Radar plane': 'awacs', 'Stealth fighter': 'stealth', Tiltrotor: 'tiltrotor', Helicopter: 'helicopter',
  truck: 'truck', car: 'apc', spaag: 'aagun', sam: 'sam', tank: 'tank', artillery: 'artillery', hangar: 'hangar', tent: 'tent', tower: 'tower' };
const TYPE_OF = Object.fromEntries(Object.entries(GROUND_NAME).map(([k, w]) => [w, k]));   // (the ground's plain words, as fate.by carries them)
// (a ship's own weapon, 'Carrier AA gun': the ship's silhouette)
const SHIP_OF = Object.fromEntries(Object.entries(SHIP_NAME).map(([k, w]) => [w, k]));
const picOf = (k) => { const f = PIC_OF[k] || PIC_OF[TYPE_OF[k]] || SHIP_OF[String(k).split(' ')[0]]; return f ? `ui/enemies/${f}.png` : null; };
const MISSION_NUM = { mission1: 1, mission2: 2, mission9: 3, mission8: 4, mission7: 5, mission13: 6, mission10: 7, mission14: 8, mission6: 9, mission5: 10, mission3: 11, mission15: 12, mission11: 13, mission12: 14, mission16: 15, mission4: 16 };
// (how we were lost: set once, when the jet is critically damaged or comes down; the damage view's picture at that moment)
const fate = { cause: null, by: null, snap: null };
function fateReset() { fate.cause = fate.by = fate.snap = fate.snapAt = null; }
function hurtBy() { const h = weapons.S.hurt; return h && (weapons.S.simT || 0) - h.t < 8 ? h : null; }
function snapXray() { try { xray(); const c = document.querySelector('#xray canvas'); if (c) fate.snap = c.toDataURL(); } catch { /* */ } }
// the death screen's damage picture after a crash: taken a moment after the impact, once the crash's own damage is in
// (parts torn off by the hit, the wreck's tumble), never at the instant of contact; it always shows a fatal loss: if
// nothing fatal is gone even then, the fuselage reads destroyed (a jet that hit the ground was)
function snapCrash() {
  const D = jet.damage, b = D.bodyHp, fake = !D.dead;
  if (fake) D.bodyHp = 0;
  snapXray();
  if (fake) D.bodyHp = b;
}
function setFate(kind) {
  if (fate.cause || ending.on) return;
  const h = hurtBy();
  if (kind === 'water') fate.cause = 'Forced landing';
  else if (h?.ram) fate.cause = 'Mid-air collision';
  else if (h?.by && kind !== 'ground') { fate.cause = 'Shot down by'; fate.by = h.by; }
  else fate.cause = 'Crashed';
}
// everything we destroyed this run, counted up: aircraft we brought down (not our own anti-aircraft guns' kills),
// the enemy's things on the ground (not what fell to the enemy's own fire on our base)
function tally() {
  const rows = new Map(), add = (key, name, pic, xp) => { const r = rows.get(key) || rows.set(key, { name, pic, n: 0, xp: 0 }).get(key); r.n++; r.xp += xp; };
  for (const k of weapons.S.kills) {
    if (k.by === 'aa') continue;
    const w = k.d?.def?.label || 'Fighter';
    add('a:' + w, w, picOf(w), XP_AIR[w] ?? 100);
  }
  for (const b of bases) {
    if (b.side === 'friend') continue;
    if (b.ship && b.fallen) { const k = b.ship.type; add('s:' + k, SHIP_NAME[k], `ui/enemies/${k}.png`, XP_SHIP[k]); }
    for (const it of b.items) if (!it.alive && it.lastBy !== 'strike' && !(ESC && it.lastBy === 'fall') && GROUND_NAME[it.type]) add('g:' + it.type, GROUND_NAME[it.type], picOf(it.type), XP_GROUND[it.type] ?? 20);
  }
  return [...rows.values()].sort((a, b) => b.xp - a.xp);
}
function results(win, firstWin, opened) {
  const rows = tally(), base = rows.reduce((a, r) => a + r.xp, 0);
  const k = BASIC || BASIC2 || BASIC3 || TVT ? 0 : FREE ? 0.25 : win ? 1 : 0.5, num = MISSION_NUM[MODE] || 1;   // (the tutorials replayed from the lobby earn nothing)
  const bonus = win && mission && !FREE && !BASIC && !BASIC2 && !BASIC3 && !TVT ? Math.round((200 + 50 * num) * (firstWin ? 1 : 0.5)) : 0;
  for (const r of rows) r.xp = Math.round(r.xp * k);
  // (our bombers that came through: XP for each)
  const saved = ESC && win ? { pic: 'ui/enemies/bomber.png', n: mission.left(), of: mission.friends.length, xp: 60 * mission.left() } : null;
  const xp = rows.reduce((a, r) => a + r.xp, 0) + bonus + (saved?.xp || 0);
  if (xp > 0) { save.xp = (save.xp || 0) + xp; writeSave(); }
  // (what the win opened: new jets (and the special each comes with), specials given, free flight's maps; never the
  // missions themselves, which the lobby shows)
  const WPIC = { west: { ir: 'aim9', long: 'aim120', heavy: 'aim260' }, east: { ir: 'r60', long: 'r77', heavy: 'r37' } };
  const wtile = (jet, k) => { const h = HANGAR.find(p => p.id === jet); if (!h || k === 'none') return null; const f = WPIC[h.msl || 'west'][k] || k; return { pic: `ui/weapons/${f}.png`, label: storeOf(jet, k)?.name || '', wpn: true }; };
  const unlocks = [];
  for (const id of opened || []) {
    if (MISSION_NUM[id]) continue;
    if (id.startsWith('free:')) { const m = id.slice(5); unlocks.push({ pic: `ui/maps/${m}.jpg`, label: 'Free flight map' }); continue; }
    if (id.startsWith('w:')) { const [jet, k] = id.slice(2).split(':'); const w = wtile(jet, k); if (w) unlocks.push(w); continue; }
    const h = HANGAR.find(p => p.id === id); if (!h) continue;
    unlocks.push({ pic: h.img }); const w = wtile(id, h.special); if (w) unlocks.push(w);
  }
  const t = mission?.stats?.().time ?? ((weapons.S.simT || 0) - runT0);
  // (a mission's best time, for the lobby)
  if (win && MISSION_NUM[MODE] && !BASIC && !BASIC2 && !BASIC3 && t > 0 && !(save.best?.[MODE] <= t)) { (save.best ||= {})[MODE] = Math.round(t * 10) / 10; writeSave(); }
  return { free: FREE, win, time: t, cause: win ? null : fate.cause, by: win ? null : fate.by, byPic: fate.by ? picOf(fate.by) : null, rows, saved, xp, unlocks, snap: win ? null : fate.snap, base };
}
let runT0 = 0;
// (once the banner is gone, Space, a click or a tap skips the rest of the ending's shots straight to the results)
const SKIP_AFTER = 2.9;
function skipEnding(e) {
  if (!ending.on || ending.card || ending.t < SKIP_AFTER + (ending.bs?.at ? 2.7 : 0) || halt.on) return;
  if (e.type === 'keydown' && e.code !== 'Space') return;
  ending.skip = true;
}
addEventListener('keydown', skipEnding);
addEventListener('pointerdown', skipEnding);
function endingStep(dt) {
  ending.t += dt;
  if (ending.t > (ending.bs?.at ? 3 : ending.win ? 0.3 : 0.1) && !ending.banner && !ending.card) { ending.banner = true; if (!FREE || ending.win) showBanner(ending.win ? 'Mission complete' : 'Mission failed', ending.win ? 'win' : 'fail', 2.4); }   // (free flight: only when it's won, everything in it destroyed and nothing coming back; the results read Free flight either way)
  if ((ending.skip || ending.t > (ending.win ? 3.8 + (ending.kill ? END_HOLD - 1 : 0.5) + (ending.bs ? ending.bs.T : 0) : 3.4 + (ending.bs ? ending.bs.T : 0))) && !ending.card) {   // the results (or retry), over a softened picture (after the last kill's shot: as long after its hold as ever)
    ending.card = true; missionEnded = true; hideBanner();
    document.body.classList.add('ending-blur');
    // (won for good by now: kept, so the lobby opens on the next mission not yet beaten)
    const won = BASIC ? 'basic' : BASIC2 ? 'basic2' : BASIC3 ? 'basic3' : TVT ? 'basic4' : MODE;
    let opened = [], firstWin = false;
    if (ending.win && !save.beaten.includes(won)) { firstWin = true; save.beaten.push(won); writeSave(); opened = unlock(won); }   // (and what beating it opens: save.js UNLOCKS)
    hideBanner();   // (the results carry their own band)
    const R = results(ending.win, firstWin, opened);
    if (ending.win) overlay.showEnd(R, () => { again(); resume(); }, () => relaunch('lobby'));
    else overlay.showDeath(R, () => { again(); resume(); }, () => relaunch('lobby'));
    if (document.pointerLockElement) document.exitPointerLock();
  }
  // the last kill always burns, whatever took it down, laid down as it falls (until it hits the ground): the whole
  // fuselage ablaze, big fires along it from the fuselage section's front (where the nose joins it) back to the tail
  // joint; and a fire on each inner wing while that wing is still on (none left floating where a wing was)
  if (ending.kill && ending.d?.alive && ending.d.obj.visible) {
    const d = ending.d, m = d.model || d.obj, P = d.dmg.parts, R = m.userData.regions;
    if (!ending.fire) {
      // (in the model's own space: boxes of the nose and the inner wings as they're hung on it)
      m.updateMatrixWorld(true);
      const inv = new THREE.Matrix4().copy(m.matrixWorld).invert(), box = (o) => { const b = new THREE.Box3(); o.traverse(q => { if (!q.isMesh) return; q.geometry.computeBoundingBox(); b.union(q.geometry.boundingBox.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, q.matrixWorld))); }); return b; };
      // from the fuselage section's own front (where the nose joins it, nose on or not) back to the tail joint, each
      // fire on the fuselage's centre line at that point (half way between its top and bottom there)
      const nose = R?.frontZ ?? R?.noseZ ?? 5, tail = R?.tail?.z ?? -5, xIn = R?.inner?.x ?? 1.5;
      const parts = new Set(Object.values(P).map(q => q.obj).filter(Boolean)), skin = [];
      m.traverse(q => { if (!q.isMesh || !q.geometry.attributes.position) return; for (let o = q; o && o !== m; o = o.parent) if (parts.has(o)) return; skin.push(q); });
      const n = Math.max(3, Math.round((nose - tail) / 4)), v = new THREE.Vector3(), M = new THREE.Matrix4();
      const zs = Array.from({ length: n }, (_, k) => nose - (nose - tail) * k / (n - 1)), lo = zs.map(() => 1e9), hi = zs.map(() => -1e9);
      for (const q of skin) {
        M.multiplyMatrices(inv, q.matrixWorld); const a = q.geometry.attributes.position;
        for (let i = 0; i < a.count; i++) {
          v.fromBufferAttribute(a, i).applyMatrix4(M); if (Math.abs(v.x) > xIn) continue;
          zs.forEach((z, k) => { if (Math.abs(v.z - z) < 1.2) { lo[k] = Math.min(lo[k], v.y); hi[k] = Math.max(hi[k], v.y); } });
        }
      }
      ending.fire = {
        body: zs.map((z, k) => ({ at: new THREE.Vector3(0, hi[k] > lo[k] ? (lo[k] + hi[k]) / 2 : 0, z), key: { scale: k === 0 ? 2.4 : 2.0 } })),
        wings: ['wingInnerL', 'wingInnerR'].filter(w => P[w] && !P[w].broken).map(w => { const b = box(P[w].obj), c = b.getCenter(new THREE.Vector3()); return { w, at: new THREE.Vector3(Math.sign(c.x) * (R?.inner?.x ?? 0), c.y, c.z).lerp(c, 0.55), key: {} }; }),
      };
    }
    for (const f of ending.fire.body) weapons.burn(m.localToWorld(_ec.copy(f.at)), d.vel, f.key);
    for (const f of ending.fire.wings) if (!P[f.w].broken) weapons.burn(m.localToWorld(_ec.copy(f.at)), d.vel, f.key);
  }
  // the jet flies on by itself: levelling off slowly, climbing away from any ground ahead
  if (!dead) {
    const v = _el.set(ac.vel.x, 0, ac.vel.z); if (v.lengthSq() < 1) v.set(0, 0, 1).applyQuaternion(ac.quat).setY(0);
    v.normalize();
    let pitch = 0;
    for (const sec of [3, 6, 10]) { const x = ac.pos.x + v.x * ac.vel.length() * sec, z = ac.pos.z + v.z * ac.vel.length() * sec; if (ac.pos.y - terrain.heightAt(x, z) < 500) pitch = 0.25; }
    rig.recenter(v.multiplyScalar(Math.cos(pitch)).setY(Math.sin(pitch)).normalize(), Math.min(1, dt * 0.5));
  }
}
// the banner across the screen: 'win' (faint green), 'fail' / 'warn' (faint red); white text in the middle
let bannerEl = null, bannerT = 0;
function showBanner(text, kind, sec = 0) {
  bannerEl ||= Object.assign(document.createElement('div'), { id: 'banner' });
  if (!bannerEl.isConnected) document.body.appendChild(bannerEl);
  bannerEl.className = 'on ' + kind; bannerEl.innerHTML = text;
  bannerT = sec;                                                // (0: stays until hidden)
}
function hideBanner() { if (bannerEl) bannerEl.className = ''; bannerT = 0; }
// The camera: placed off the aircraft's nose (a front three-quarter view, a little above, looking down at it, on a long
// lens), held there with it for a moment (END_HOLD s; the cut comes with a burst on the aircraft and a jolt; held
// along its path and sideways, but only partly up and down: a dive carries it down through the picture), it then
// lets go of it: it keeps the aircraft's speed for a moment and slows, rising, so it falls away below and ahead; then it
// pulls out to a slow, wide shot from high up, drifting round (a helicopter shot)
const END_HOLD = 1.6;
const END_VY = 0.35;   // (the share of its climb or descent the held camera follows, eased back toward its place at 0.6 /s)
// the base shot: from ~420 m off the base, ~30 m over the ground (on the side we came from, or the first side round it
// with a clear view), drifting slowly round it; the blast: one huge burst in its middle and more across what's left of
// it over the next second, with a jolt
const BASE_SHOT = 3.4;
function baseShot(dt) {
  const B = ending.bs, C = B.b.centre, tt = ending.t;
  if (!B.placed) {
    B.placed = true;
    const a0 = Math.atan2(ac.pos.z - C.z, ac.pos.x - C.x);
    B.a = a0;
    for (let k = 0; k < 12; k++) {
      const a = a0 + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * Math.PI / 6, cx = C.x + Math.cos(a) * 420, cz = C.z + Math.sin(a) * 420;
      const cy = Math.max(terrain.heightAt(cx, cz), C.y) + 30;
      let clear = true;
      for (let f = 0.1; f < 0.95; f += 0.1) if (terrain.heightAt(cx + (C.x - cx) * f, cz + (C.z - cz) * f) > cy + (C.y + 15 - cy) * f - 4) { clear = false; break; }
      if (clear) { B.a = a; break; }
    }
    camera.fov = 48; camera.updateProjectionMatrix();
  }
  B.a += dt * 0.05;
  const cx = C.x + Math.cos(B.a) * 420, cz = C.z + Math.sin(B.a) * 420;
  camera.position.set(cx, Math.max(terrain.heightAt(cx, cz), C.y) + (B.at ? 85 : 30), cz); camera.up.set(0, 1, 0);
  camera.lookAt(_el.set(C.x, C.y + 25, C.z));
  if (B.at) shake = Math.max(shake, tt > 0.7 && tt < 3 ? 0.35 : 0);
  if (tt > (B.at || 0.35) && B.booms === 0) { B.booms = 1; if (B.at) B.b.fall(); else B.b.blast(0); shake = Math.max(shake, 0.9); }   // (the same blasts as any base falling: base.js blast)
}
function endingCamera(dt) {
  if (ending.bs && ending.t < ending.bs.T) { baseShot(dt); return; }
  const d = ending.d, P = d.obj.position, hold = (ending.kill ? END_HOLD : 0) + (ending.bs ? ending.bs.T : 0), t = Math.max(0, ending.t - hold);
  if (!ending.placed) {
    ending.focus.copy(P);
    const n = _ew.set(0, 0, 1).applyQuaternion(d.obj.quaternion), fl = Math.hypot(n.x, n.z) > 0.2;
    const sx = fl ? -n.z : 1, sz = fl ? n.x : 0, sl = Math.hypot(sx, sz);
    const c = ending.kill ? 0.85 : 1;   // (a bit closer for the last kill: it's on a long lens)
    ending.cam.copy(P).addScaledVector(n, ending.kill ? 60 * c : -45).add(_el.set(sx / sl * 42 * c, (ending.kill ? 22 : 14) * c, sz / sl * 42 * c));
    ending.off = ending.cam.clone().sub(P);
    ending.cv.copy(d.vel); ending.vy = d.vel.y * END_VY;
  }
  if (ending.kill && ending.t < hold) {                          // held with it, as placed
    const y = ending.cam.y;
    ending.vy = END_VY * d.vel.y + 0.6 * (P.y + ending.off.y - y);
    ending.focus.copy(P); ending.cam.copy(P).add(ending.off); ending.cam.y = y + ending.vy * dt;
    ending.cv.copy(d.vel); ending.cv.y = ending.vy;              // (let go at the pace it was moving)
  } else {
    // let go gently: from moving exactly with it, the slowing and rising ease in over ~3 s (no sudden start); the
    // view keeps turning after it all the way (failed while still flying too: the jet flies on, watched, never lost)
    const e = THREE.MathUtils.smootherstep(t, 0, 3);
    ending.focus.lerp(P, Math.min(1, dt * (1.2 + 40 * (1 - e))));
    ending.cv.multiplyScalar(Math.exp(-dt * 0.55 * e));          // slowing...
    ending.cv.y += dt * 7 * e * (1 - THREE.MathUtils.smoothstep(t, 4, 8));   // ...and rising
    ending.cam.addScaledVector(ending.cv, dt);
  }
  ending.yaw += dt * 0.035;
  const wide = _ew.set(Math.sin(ending.yaw) * 900, 0, Math.cos(ending.yaw) * 900).add(ending.focus);
  wide.y = Math.max(ending.focus.y, terrain.heightAt(ending.focus.x, ending.focus.z)) + 420;
  const k = THREE.MathUtils.smoothstep(t, 2.5, 10);              // pulling out to the wide shot
  ending.cam.lerp(wide, Math.min(1, dt * 0.9 * k));
  ending.cam.y = Math.max(ending.cam.y, terrain.heightAt(ending.cam.x, ending.cam.z) + 25);
  ending.look.copy(P).lerp(ending.focus, k);
  const snap = !ending.placed; ending.placed = true;
  camera.position.copy(ending.cam); camera.up.set(0, 1, 0); camera.lookAt(ending.look);
  if (snap) audio.cut();   // (heard from there from now on)
  if (snap && ending.kill) { camera.updateMatrixWorld(); weapons.explode(P.clone(), d.vel, 2.2); shake = Math.max(shake, 0.75); }   // (the cut: a burst on it, seen only, and a jolt)
  const fov = ending.kill ? THREE.MathUtils.lerp(26, CAMERA.fov, k) : THREE.MathUtils.lerp(34, CAMERA.fov - 8, k);   // a long lens close in, the normal view as it pulls out
  if (snap || Math.abs(camera.fov - fov) > 0.01) { camera.fov = snap ? fov : camera.fov + (fov - camera.fov) * Math.min(1, dt * 2); camera.updateProjectionMatrix(); }
}
// the mission area: within 0.5 nm of its edge a warning across the screen; outside it, a countdown, and at the end of
// it the mission is failed
const AREA_GRACE = 20, AREA_WARN = 926;
let areaT = AREA_GRACE, areaShown = '';
let areaD = 1e9;   // how far inside the mission area (m; < 0 outside)
function areaCheck(dt) {
  const d = areaD = dead ? 1e9 : edgeDistance(mission.area, ac.pos.x, ac.pos.z);
  let want = '';
  if (d < 0) { areaT -= dt; want = `<b>${Math.max(0, Math.ceil(areaT))}</b>Outside mission area`; }
  else { areaT = AREA_GRACE; if (d < AREA_WARN) want = 'Leaving mission area'; }
  if (want !== areaShown) { areaShown = want; if (want) showBanner(want, 'warn'); else if (bannerEl?.classList.contains('warn')) hideBanner(); }
}
let crit = null;   // critically damaged: the spin and the time left (physics)
// where free flight starts: on the airfield picked in the lobby (its runway, standing), else over the middle of the map,
// 600 m above the highest ground within 4 km (every map, the Engadin too)
function mapSpawn() {
  if (GM?.field) { const f = fieldStart(GM.field); return { x: f.x, y: terrain.heightAt(f.x, f.z) + 2, z: f.z, heading: f.heading, speed: 0, ground: true }; }
  const t = terrain, cx = t.ox + t.w * t.s / 2, cz = t.oz + t.h * t.s / 2; let top = 0;
  for (let x = -4000; x <= 4000; x += 200) for (let z = -4000; z <= 4000; z += 200) top = Math.max(top, t.heightAt(cx + x, cz + z));
  return { x: cx, y: top + (TVT ? 1500 : 600), z: cz, heading: 0, speed: TVT ? 165 : 230 };   // (the cobra lesson: well clear of the ground, at ~320 kt)
}
function spawn() {
  const s = mapSpawn();
  weapons.rearm(); jet.damage.repair(); weapons.clearFx();
  if (mission && (BASIC || BASIC2 || TVT)) tutFinished = false;   // (the Basic tutorials replay their lessons)
  if (FLT) { fltReset(); overlay.clear(); }   // (the flare lesson again, unless it's done in Mission 3's own run)
  // (every base whole again: the mission's own by its start() below; here the rest: Mission 6's launchers, Mission 10's
  // convoys, the lessons' targets. What was destroyed on an earlier try must not stay down, or be counted again)
  for (const b of bases) if (b !== mission?.base && b !== mission?.convoy && !mission?.bases?.includes(b) && !b.ship) b.reset?.();
  if (AGT) { tut.spent = false; tut.dry = 0; }
  if (mission) { mission.start(weapons.S.simT || 0, !!tutActive()); tutReset(); missionEnded = false; overlay.hideEnd(); }   // (a restart replays the whole mission)
  else { weapons.S.allow.gun = weapons.S.allow.missile = true; ac.reset(new THREE.Vector3(s.x, s.y, s.z), s.heading, s.speed); rig.reset(ac.quat); weapons.placeDrones(); }
  revive();
}
// the results' second button: REPLAY starts the run over; free flight's RESPAWN puts our jet back where it starts, whole
// and rearmed, and leaves the world as it is (whatever was destroyed stays down, whatever is up stays up)
function again() {
  if (!(FREE && mission?.placePlayer) || (ending.on && ending.win)) { spawn(); return; }   // (free flight won: nothing left in it, so it starts over)
  weapons.rearm(); jet.damage.repair(); weapons.setFiring(false);
  mission.placePlayer(); revive();
}
// back in the air (a restart, or the tutorial's revive): the death and ending state cleared
function revive() {
  hostile.reset(); sndStart = true; audio.reset();
  ending.on = false; deathShown = false; deathBanner = false; areaT = AREA_GRACE; hideBanner(); overlay.hideEnd(); document.body.classList.remove('ending', 'ending-blur', 'dead-blur', 'tut-fade');
  prevPos.copy(ac.pos); prevQuat.copy(ac.quat);
  reloaded = []; hadStock = {};   // (rearmed: not a reload)
  fateReset(); weapons.S.hurt = null; runT0 = weapons.S.simT || 0;
  dead = 0; crit = null; areaD = 1e9; jet.object.visible = true; document.body.classList.remove('lost', 'dead'); tut.revive = false;
}
// killed during the tutorial's lessons (before 'Destroy the remaining enemies'): no mission failed; after a moment of the
// wreck the screen fades and the player is back at the lesson they were on, whole and rearmed: a weapons lesson puts
// them behind its bomber (guns ~1.5 km, missiles ~4 km), the flying lessons where the mission starts; whatever was shot
// down stays down
function tutRevive() {
  if (AGT) { agRevive(); return; }
  if (fltLive()) { spawn(); return; }   // (the flare lesson: from its start again)
  const W = weapons.S, B = mission.stragglers[1], st = tut.step;
  // a bomber rammed on the way to dying (the collision, or the few seconds a critically damaged jet has left) doesn't
  // count: it's back whole where it would have been, and the lesson isn't passed
  for (const d of weapons.drones) if ((!d.alive || d.falling) && d.killedBy === 'ram' && d.ramT >= tut.deadAt - 6) weapons.unkill(d);
  const guns = TUT_GUNS.includes(st), msl = TUT_MSL.includes(st), d = guns ? tut.gt : msl ? B : null;
  weapons.setFiring(false); weapons.rearm(); jet.damage.repair();
  if (d && d.alive && !d.falling) {
    const h = _wv.set(d.vel.x, 0, d.vel.z); if (h.lengthSq() < 1) h.set(0, 0, -1); h.normalize();
    const pos = d.pos.clone().addScaledVector(h, guns ? -1500 : -4000);
    pos.y = Math.max(d.pos.y, terrain.heightAt(pos.x, pos.z) + 400);
    ac.reset(pos, Math.atan2(h.x, -h.z) * 180 / Math.PI, Math.max(d.vel.length(), 150));
  } else { const M = MISSION1; ac.reset(new THREE.Vector3(M.start.x, M.playerAlt, M.start.z), M.heading, M.playerSpeed); }
  rig.reset(ac.quat);
  revive();
  weapons.select(0); W.allow.gun = W.allow.missile = false;
  tutGo(guns ? 'select1' : msl ? 'spotB' : st, 0.8);
}
let dead = 0, deathShown = false, deathBanner = false;
function over() { return ending.on || dead > 0; }   // (the mission over, or our jet down: the end screens; no pausing)
// sound (audio.js): this run's voices, heard from the camera
audio.run({ camera, ac, jet, weapons, hostile, cfg: WCFG, lobby: MODE === 'lobby' });
weapons.S.onPlayerHit = () => { if (!over() && !missionEnded) audio.hit(); };   // (no hit sounds once the mission is over)
weapons.S.onShot = (p) => audio.shot(p);
weapons.S.onSure = () => { if (!over()) crash(false, true); };   // (the flare lesson's missile reached us: the jet blows up in the air)
weapons.S.onTear = (p) => audio.tear(p);
let sndStart = true;
let shake = 0, shakeT = 0, machSide = null, buffet = 0;   // (screen shake: how much, its clock; which side of Mach 1 the jet was)
weapons.S.onBoom = (p, size) => {             // an explosion: shakes the view, more the bigger and nearer it is
  if (fogUniforms.uNight.value > 0.01) terrain.flash(p, size);   // (at night it lights the ground round it)
  audio.boom(p, size);
  const d = p.distanceTo(camera.position), reach = 260 + 220 * size;
  if (d < reach) shake = Math.min(1, shake + size * 0.45 * (1 - d / reach) ** 2);
};   // seconds since the player was killed (0 = alive)
// Tutorial (Mission 1, first time only), choreographed; it never waits for a click and never stops the game. The main
// group starts far ahead and hidden (no markers, no lock, not on the map); the weapons panel and the map are hidden
// too, and nothing fires. Flying is taught with big keycaps that fill green while held (any key in a row will do),
// pulse, and move on. Then a straggler is revealed: the map appears and, for a moment, the map and the bomber (or the
// ring pointer toward it) are spotlit; missiles: select, keep it in the circle, fire on the lock. Then the second
// straggler, zigzagging gently, with guns: put the gun cross on the lead circle. Then everything is revealed.
const tut = { camT: 0, camD: null, step: 'off', t: 0, wait: 0, entered: false, f: 0, doneT: 0, fwd: new THREE.Vector3(), thr: 0, stock: 0, lost: 0, gt: null };
const isTouchDev = isTouch, tv = new THREE.Vector3();
// what the player may use yet: each control is locked until the tutorial step that teaches it
const tutAllow = { throttle: true, brake: true, gear: true, w1: true, w2: true, w3: true, w4: true };
// guns and missile lessons: the view follows (and zooms on) the lesson's enemy until it is down; the player's own
// tracking is off meanwhile (and on touch its button is hidden for the whole tutorial)
const TUT_GUNS = ['select1', 'close', 'aim', 'kill'], TUT_MSL = ['spotB', 'lock', 'spotB2', 'fire', 'chase'];
function tutForced() {
  if (flt.st === 'wait' && flt.foe && flt.t > FLT_LOOK && mission) return flt.foe;   // (the flare lesson, before the missile: on the fighter that will fire it)
  if ((flt.st === 'msl' || flt.st === 'follow') && flt.m) return { alive: true, pos: flt.st === 'follow' && flt.boom ? flt.boom : flt.m.p };   // (the flare lesson: the view on the missile, zoomed, to its burst)
  if (!mission || tut.step === 'off' || !tutActive()) return null;
  if (AGT) { if (tut.step !== 'ag_select' && tut.step !== 'ag_close') return null; const it = agTarget(); return it && { alive: true, obj: it.obj, pos: it.pos }; }   // (zoomed while they pick rockets and close in)
  const d = TUT_GUNS.includes(tut.step) ? tut.gt : TUT_MSL.includes(tut.step) ? mission.stragglers[1] : null;
  return d && d.alive && !d.falling && !d.hidden ? d : null;
}
// The flare lesson (FLT: Mission 3's first run, 'tutorial3', and the lobby's FLARES TUTORIAL, 'basic3'): the first
// missile fired at us (the nearest light fighter fires one if none has yet) turns and zooms the view onto it and
// spotlights it and the flare control under 'Flares' with the flare key, the game at its own speed all through (no
// slow motion: it warped the sound). The first flares take it for sure and the view stays on it for a moment, or until
// it bursts, then lets go; save.flareDone.
const FLT_LOOK = 1;   // (s into the lesson: the view turns onto the fighter that will fire)
const flt = { st: FLT ? 'wait' : 'off', m: null, foe: null, t: 0, endAt: 0 };
const fltLive = () => FLT && flt.st !== 'off';   // (the lesson not through yet: shot down, we're back at its start)
// (the flare lesson's replay is never won before its lesson is through: the missile flared, gone past, and 2 s more of
// flying after the lesson ends, whatever has been shot down by then)
const fltHold = () => BASIC3 && (flt.st !== 'off' || !flt.endAt || (weapons.S.simT || 0) - flt.endAt < 2);
window.__flt = flt;   // (dev hook)
// (the lesson shows the normal missile warning as any missile does: ring pointers, red edges, the triangle on the missile)
const fltOn = () => false;
// (until the lesson's missile is in the air its fighters can't be brought down: they always get their shot off first)
function fltImmune(on) { for (const d of weapons.drones) if (d.dmg && d.obj.userData.role === 'light') d.dmg.immune = on; }
function fltReset() { flt.endAt = 0; flt.win = 0; flt.st = FLT && (BASIC3 || !save.flareDone) ? 'wait' : 'off'; flt.m = null; flt.foe = null; flt.lit = false; flt.t = 0; flt.said = false; flt.boom = null; flt.seen = null; }
const fltFoeSpot = () => { const d = flt.foe; if (!d) return null; const q = screenOf(d.obj.position); return q && [q[0], q[1], 46]; };
const mslSpot = () => { const m = flt.m; if (!m) return null; const q = screenOf(m.p); return q && [q[0], q[1], 34]; };
// (until flares go for its missile: no weapon in hand, none to pick, fire or lock with, and the light fighters carry no
// type or distance; then the weapons come back, missiles picked)
const fltArmed = () => flt.st === 'wait' || flt.st === 'msl';
const fltHides = (d) => fltArmed() && d.obj.userData.role === 'light';
function fltGate(on) {
  const W = weapons.S;
  if (on) {
    if (W.selected) { weapons.setFiring(false); weapons.select(0); }
    W.allow.gun = W.allow.missile = false; for (const k in tutAllow) if (k[0] === 'w') tutAllow[k] = false;
  } else if (flt.gate) {
    W.allow.gun = W.allow.missile = true; tutUnlock();
    if (!W.selected) weapons.select(W.slots[1] && inStock(W.slots[1]) ? 2 : 1);
  }
  if (on || flt.gate) document.body.classList.toggle('tut-noarms', on);
  flt.gate = on;
}
function flareLesson(rdt) {
  window.__ac = ac;
  if (FLT && mission) fltGate(fltArmed());
  if (flt.st === 'off' || !mission) { if (flt.imm !== false) { flt.imm = false; if (mission) fltImmune(false); } return; }
  flt.imm = true;
  if (!running || dead || ending.on) return;
  flt.t += rdt;
  // (one missile at a time: no fighter fires one of its own while the lesson runs)
  for (const d of weapons.drones) if (d.fs) d.fs.mslT = Math.max(d.fs.mslT || 0, 3);
  if (flt.st === 'wait') {
    fltImmune(true);
    // a missile already after us, else the nearest light fighter fires one at us (put onto us and aggressive if it wasn't yet: the lesson never waits on a fighter's mood)
    flt.m = weapons.S.missiles.find(m => m.owner === 'enemy' && m.target?.player && m.t < 1e9) || null;
    if (!flt.m) {
      let best = null, bd = 1e9;
      for (const d of weapons.drones) {
        if (d.obj.userData.role !== 'light' || !d.alive || d.falling || d.hidden || !d.fs) continue;
        const dd = d.pos.distanceTo(ac.pos); if (d === flt.foe) { bd = dd; best = d; break; } if (dd < bd) { bd = dd; best = d; }   // (one and the same until it has fired)
      }
      flt.foe = best;
      if (best) {
        if (flt.t > FLT_LOOK) {   // (the view on it, lightly spotlit, until its missile is in the air)
          tut.camT = 0.25; tut.camD = best;
          if (!flt.lit) { flt.lit = true; overlay.spot([{ at: fltFoeSpot }], 0.2); }
        }
        if (['patrol', 'escort', 'cover', 'defend'].includes(best.fs.mode)) { best.fs.mode = 'attack'; best.fs.t = 0; }
        if (best.fs.mode === 'attack') best.fs.aggro = true;
        // (it fires from 2.5-11 km with its nose on us; if it can't line up in 5 s it fires anyway)
        const aim = _fv.copy(ac.pos).sub(best.pos).normalize(), nose = _fp.set(0, 0, 1).applyQuaternion(best.obj.quaternion);
        if (bd < 11000 && bd > 2500) flt.win = (flt.win || 0) + rdt;
        if (bd > 2500 && bd < 11000 && (nose.dot(aim) > 0.9 || flt.win > 5)) {
          flt.m = hostile.launch(best, 'long'); best.fs.msl = Math.max(0, (best.fs.msl ?? 1) - 1); best.fs.mslT = 20;
          const dir = ac.pos.clone().sub(best.pos).normalize();                    // (straight at us, whatever way the fighter was pointing)
          flt.m.dir.copy(dir); flt.m.v.copy(dir).multiplyScalar(Math.max(best.vel.length(), 200));
        }
      }
    }
    if (flt.m) {
      // (nothing but flares beats this one: it turns with anything, never loses us, and brings the jet down)
      flt.m.cfg = HOSTILE.lesson; flt.m.motor = HOSTILE.lesson.motor; flt.m.life = HOSTILE.lesson.life;
      fltImmune(false);
      flt.st = 'msl'; flt.t = 0; flt.said = false; flt.boom = null;
      flt.seen = new Set(hostile.flares.filter(f => !f.foe));                       // (flares already out don't count)
      weapons.S.flaresLeft = weapons.S.flaresMax; weapons.S.flareFill = 0;          // (a full load: the lesson can't be spent)
    }
    return;
  }
  if (flt.st === 'msl') {
    const m = flt.m, dd = m.p.distanceTo(ac.pos);
    tut.camT = 0.25; tut.camD = { pos: m.p };                                  // (the view turned onto it)
    if (flt.t > 0.5 && !flt.said) {
      flt.said = true;
      // (the prompt itself is the game's own flares prompt, shown by notes(); the lesson adds the spotlight on the missile and the flares)
      if (isTouchDev) { overlay.spot([{ at: mslSpot }, { sel: '.t-flare', round: true, pad: 6 }], 0.35); overlay.point([{ sel: '.t-flare', round: true, pad: 6, from: fromFor('.t-flare') }]); }
      else overlay.spot([{ at: mslSpot }, { sel: '#flarebox', pad: 6 }], 0.35);
    }
    // flares out (dropped since its launch, none from before it): the first of ours takes the missile for sure
    const mine = hostile.flares.filter(f => !f.foe), fresh = mine.filter(f => !flt.seen?.has(f));
    if (!weapons.S.missiles.includes(m) || m.t >= 1e9) { flt.st = 'wait'; flt.m = null; flt.lit = false; flt.t = 0; flt.win = 0; overlay.clear(); return; }   // (gone without a flare, into a hillside: another one)
    if (fresh.length) {
      if (weapons.S.missiles.includes(m)) m.target = fresh[fresh.length - 1];
      flt.st = 'follow'; flt.t = 0; flt.boom = null; overlay.done(); overlay.point([]); overlay.spot([]);
    }
    return;
  }
  if (flt.st === 'follow') {
    // (flares out: the clock is back to normal at once, the view stays on the missile for a moment, then lets go: no waiting for it to burst)
    const m = flt.m, tg = m.target;
    tut.camT = 0.25; tut.camD = { pos: flt.boom || m.p };
    if (!flt.boom) {
      if (m.t < 1e9 && tg?.flare && (!tg.alive || m.p.distanceTo(tg.pos) < 60)) { weapons.explode(m.p, tg.vel || m.v, 0.6); m.t = 1e9; }
      if (m.t >= 1e9 || !weapons.S.missiles.includes(m) || flt.t > 2.2) { flt.boom = m.p.clone(); flt.t = 0; }
    } else if (flt.t > 0.4 || flt.boom == null) { flt.st = 'done'; flt.t = 0; }
    return;
  }
  // done: the view let go, the lesson over after a moment
  if (flt.t > 1) { overlay.clear(); flt.st = 'off'; flt.endAt = weapons.S.simT || 0; save.flareDone = true; writeSave(); }
}
function tutUnlock() { for (const k in tutAllow) tutAllow[k] = true; }
// touch: only this weapon's column of the panel shows (null: all of them)
function tutArms(k) { if (k && isTouchDev) document.body.dataset.tutW = k; else delete document.body.dataset.tutW; }
let tutFinished = false;   // (this run's tutorial got to its last step)
let basicT = 0; const BASIC_WAIT = 1.5;   // (the Basic tutorial: seconds after its second kill before Mission complete)
function tutActive() { return mission && !tutFinished && (TUT_MODE || AGT || TVT); }
// tutorial: at least one bomber in every 1-3 bomber kills blows up (the usual chance applies in between), but never
// one that would catch the player in its blast (checked when decided and again when it goes off)
let tutBlow = 1 + Math.floor(Math.random() * 3);
{
  const base = weapons.S.detonateChance;
  weapons.S.detonateChance = (d) => {
    if (!d.def.detonate) return false;
    if (!tutActive()) return base(d);
    const blow = --tutBlow <= 0 || base(d);
    if (blow) tutBlow = 1 + Math.floor(Math.random() * 3);
    return blow;
  };
  weapons.S.detonateOK = (d) => !tutActive() || d.pos.distanceTo(ac.pos) > (d.def.detonate?.radius || 100) + 20;
}
function tutGo(step, wait = 0.4) { tut.redo = null; tut.fs = []; tut.showT = 0; tut.after = null; tut.step = step; tut.t = 0; tut.wait = wait; tut.entered = false; tut.f = 0; tut.doneT = 0; tut.lost = 0; overlay.clear(); }
function tutReset() {
  tut.shown = false;
  overlay.hold(0, null); overlay.clear();
  const on = !!tutActive(), W = weapons.S;
  document.body.classList.toggle('tut-noarms', on); document.body.classList.toggle('tut-nomap', on); document.body.classList.toggle('tut-nobrake', on); document.body.classList.toggle('tut-nozoom', on); document.body.classList.toggle('tut-noflare', on); document.body.classList.toggle('tut-noguide', on && TUT_MODE);
  // (touch: the throttle stays hidden until its step, and of the weapons only the one being taught shows: tutArms)
  document.body.classList.toggle('tut-nothr', on && isTouchDev); tutArms(null);
  W.lockOverride = null;
  if (AGT) { agHold(on); if (on) { document.body.classList.remove('tut-nomap', 'tut-nobrake', 'tut-nothr', 'tut-noflare'); } }
  if (!on) { tut.step = 'off'; W.allow.gun = W.allow.missile = true; tutUnlock(); if (!W.selected) weapons.select(1); return; }
  if (TVT) {   // (the cobra: everything allowed, the airbrake above all)
    for (const k in tutAllow) tutAllow[k] = true;
    document.body.classList.remove('tut-noarms', 'tut-nomap', 'tut-nobrake', 'tut-nothr', 'tut-noflare', 'tut-nozoom');
    tut.aoaMax = 0; tutGo('tv_speed', 1.2);
    return;
  }
  if (AGT) {   // (the air-to-ground lessons: flying is known; only rockets, once picked, until the targets are down)
    for (const k in tutAllow) tutAllow[k] = k[0] !== 'w';
    weapons.select(0); W.allow.gun = W.allow.missile = false;
    tutGo('ag_select', 1.2);
    return;
  }
  mission.noBreak = true;
  for (const k in tutAllow) tutAllow[k] = false;   // (each is unlocked by the step that teaches it; gear: after the tutorial)
  weapons.select(0);                                 // (no weapon at all until the tutorial has one picked)
  for (const d of weapons.drones) { d.hidden = true; d.noLock = true; }
  W.allow.gun = W.allow.missile = false;
  tutGo('steer', 1.2);
}
// spotlights: the reticle; an enemy in the air, or (off screen) the ring's pointer toward it
const aimSpot = { at: () => { const c = screenOf(tv.copy(camera.position).addScaledVector(rig.fwd, CAMERA.aimDistance)); return c && [c[0], c[1], 26]; } };
const foeSpot = (d) => ({ at: () => {
  if (!d || !d.alive || d.hidden) return null;
  const c = screenOf(d.obj.position);
  if (c && c[0] > 40 && c[0] < view.w - 40 && c[1] > 50 && c[1] < view.h - 40) return [c[0], c[1] - 10, 44];
  const p = ringPointer(); return p && [p[0], p[1], 36];
} });
// one keycap row: every frame `add(dt)` is how much it fills (0..1 a frame); full: the row pulses, then `then`
function capsStep(dt, add, then) {
  if (tut.doneT > 0) { if ((tut.doneT -= dt) <= 0) then(); return; }
  tut.f = Math.min(1, tut.f + add(dt));
  for (let k = 0; k < 10; k++) overlay.fill(k, tut.f);
  if (tut.f >= 1) { overlay.done(); tut.doneT = 0.8; }
}
// several labelled keycap groups that fill separately (tut.fs); all full: the row pulses, then `then`
function groupsStep(dt, adds, then) {
  if (tut.doneT > 0) { if ((tut.doneT -= dt) <= 0) then(); return; }
  tut.fs = tut.fs || [];
  adds.forEach((add, k) => { tut.fs[k] = Math.min(1, (tut.fs[k] || 0) + add(dt)); overlay.fill(k, tut.fs[k]); });
  if (adds.every((_, k) => tut.fs[k] >= 1)) { overlay.done(); tut.doneT = 0.8; }
}
const anyAct = (...ids) => (dt) => ids.some(held) ? dt / 0.5 : 0;
// keycaps come from the player's bindings (Settings > Controls): a step shows them through `keysOf`, which runs again
// if the bindings change while it's up
// (an action with no key at all (both slots cleared in the settings): the keycap says so, in red)
const NO_KEY = { label: '[no key binded!]', none: true };
const cap = (id, extra) => { const c = primary(id); return { ...(c ? capOf(c) : NO_KEY), ...extra }; };
function showKeys(f) { tut.redo = f; f(); }
onBindings(() => tut.redo?.());
// a new enemy: the map appears, the game freezes for a moment on the map and the enemy, then carries on
// a new enemy: it appears, and for a moment the view swings round to it on its own (as right click does)
function tutSpot(d, text, then) {
  d.hidden = false;
  weapons.setFiring(false);
  overlay.say(text); overlay.keys([]);
  overlay.spot([foeSpot(d)], 0.2);
  tut.camD = d;
  tut.showT = 3.4; tut.after = then;                        // (the game never stops)
}
// spotlights on our missiles in flight (up to three)
const missileSpots = () => [0, 1, 2].map(k => ({ at: () => { const m = weapons.S.missiles.filter(m => m.owner === 'player')[k]; const c = m && screenOf(m.p); return c && c[0] > 0 && c[0] < view.w && c[1] > 0 && c[1] < view.h ? [c[0], c[1], 26] : null; } }));
// touch: no keycaps; the spotlight goes darker and an arrow points at the control to use
const TDIM = 0.6;
// (a box in the middle of the screen; a finger drags across it one way, then the other)
// (on a short screen it starts below the line, not under it)
const steerBox = () => { const y = Math.max(view.h * 0.3, 132); return [view.w * 0.28, y, view.w * 0.44, view.h * 0.76 - y]; };
const steerAt = () => { const b = steerBox(); return [b[0] + b[2] / 2, b[1] + b[3] / 2]; };
const thrRect = () => document.querySelector('.t-throttle')?.getBoundingClientRect();
// (beside the lever, above and below the arrow pointing at it: up to speed up, down to slow down)
const thrChevs = () => [[270, 0], [90, 0]].map(([ang, g]) => ({ ang, g, at: () => { const r = thrRect(); return r && [tutSide(r) > 0 ? r.right + 39 : r.left - 39, r.top + r.height / 2 + (ang === 90 ? 34 : -34)]; }, len: () => (thrRect()?.height || 200) / 2 - 50 }));
const thrFrom = () => { const r = thrRect(); return r && tutSide(r) < 0 ? 180 : 0; };
const FIRE_KEYS = () => { const c = bindings.fire.filter(Boolean).map(capOf); return c.length > 1 ? [c[0], { text: 'or' }, c[1]] : c.length ? c : [NO_KEY]; };
// touch: which side an arrow comes from, by where the control sits (the layout can be changed in the settings)
const fromFor = (sel) => () => {
  const r = document.querySelector(sel)?.getBoundingClientRect(); if (!r) return 0;
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2, W = view.w;
  const low = cy > view.h * 0.62;                     // (low in a corner: from above, clear of the buttons beside it)
  if (cx < W * 0.3) return low ? 315 : 0; if (cx > W * 0.7) return low ? 225 : 180;
  return cy > view.h / 2 ? (cx < W / 2 ? 225 : 315) : (cx < W / 2 ? 135 : 45);
};
const tutSide = (r) => r.left + r.width / 2 < view.w / 2 ? 1 : -1;   // the throttle on the left: arrows come from the right
function tutorialStep(dt) {
  if (!mission || tut.step === 'off') return;
  if (TVT) { tvStep(dt); return; }
  if (AGT) { agStep(dt); return; }
  // during the flying lessons the (hidden) formation is on rails: the first straggler stays 2.2 km ahead along the
  // track however fast or slow the player goes, so it is never close when the shooting starts
  if (['steer', 'keys', 'throttle'].includes(tut.step)) {
    const A0 = mission.stragglers[0], ahead = _wv.subVectors(A0.pos, ac.pos).dot(A0.track.dir);
    if (Math.abs(ahead - 2200) > 1) mission.shift(2200 - ahead);
  }
  if ((tut.wait -= dt) > 0) return;
  // (down: not by ramming it with a jet that's going down itself: that one comes back at the respawn, tutRevive)
  const W = weapons.S, [A, B] = mission.stragglers, down = (d) => (!d.alive || d.falling) && !(d.killedBy === 'ram' && (crit || jet.damage.dead)), T = isTouchDev;
  if (tut.showT > 0) { if ((tut.showT -= dt) <= 0) { overlay.clear(); const f = tut.after; tut.after = null; f?.(); } return; }
  const first = !tut.entered; tut.entered = true; tut.t += dt;
  // skipping ahead: anyone who goes for the main formation (hits one, or brings one down) has had enough lessons;
  // everything unlocks and it's the last step
  if (tut.step !== 'final' && weapons.drones.some(d => d !== A && d !== B && d.def.label === 'Bomber' && ((d.lastHit && d.lastHit !== 'ram') || down(d)))) { tutGo('final', 0); return; }
  const gunsDone = () => { W.allow.gun = false; weapons.setFiring(false); tutGo(tut.gt === A && !down(B) ? 'spotB' : 'final', 2.5); };
  switch (tut.step) {
    case 'steer': {
      if (first) {
        tut.fwd.copy(rig.fwd);
        if (T) { overlay.say('Drag to steer'); overlay.spot([{ at: steerBox }], TDIM); overlay.finger(steerAt); }
        else { overlay.say('Move the mouse to steer'); overlay.keys([{ icon: 'mouse' }]); overlay.spot([aimSpot], 0.3); }
      }
      const turn = rig.fwd.angleTo(tut.fwd); tut.fwd.copy(rig.fwd);
      capsStep(dt, () => turn / 1.4, () => tutGo(T ? 'throttle' : 'keys'));
      break;
    }
    case 'keys':     // the keys work too: one from each column (pitch, roll, yaw)
      if (first) { overlay.say('You can also use keyboard controls'); showKeys(() => overlay.keys([{ group: 'Pitch', keys: [cap('pitchDown'), cap('pitchUp')] }, { group: 'Roll', keys: [cap('rollLeft'), cap('rollRight')] }, { group: 'Yaw', keys: [cap('yawLeft'), cap('yawRight')] }])); }
      groupsStep(dt, [anyAct('pitchDown', 'pitchUp'), anyAct('rollLeft', 'rollRight'), anyAct('yawLeft', 'yawRight')], () => tutGo('throttle'));
      break;
    case 'throttle': {   // speed up and slow down, both (touch: either)
      if (first) {
        tutAllow.throttle = true; document.body.classList.remove('tut-nothr');
        if (T) { overlay.say('Slide to speed up and slow down'); overlay.spot([{ sel: '.t-throttle', pad: 8 }], TDIM); overlay.point([{ sel: '.t-throttle', pad: 8, from: thrFrom }]); overlay.chevrons(thrChevs()); }
        else { showKeys(() => overlay.keys([{ group: 'Speed up', keys: [cap('throttleUp')] }, { br: true }, { group: 'Slow down', keys: [cap('throttleDown')] }])); overlay.spot([{ sel: '#thrScale', pad: 8 }], 0.3); }
        tut.thr = ac.throttle; tut.thrTouch = false;
      }
      const d = ac.throttle - tut.thr; tut.thr = ac.throttle;
      // filling either one is enough: the other fills by itself
      const other = (k) => (tut.fs?.[1 - k] || 0) >= 1;
      groupsStep(dt, T ? [() => tut.thrTouch ? 1 : 0]   // (touch: one touch of the lever is enough)
        : [(dt) => other(0) ? 1 : held('throttleUp') ? dt / 0.5 : 0, (dt) => other(1) ? 1 : held('throttleDown') ? dt / 0.5 : 0], () => {
        // (no airbrake lesson: it's simply there from now on) then straight on to the first enemy (no tracking lesson:
        // right click / the zoom button and the map are left for the player to find, or for on-screen cues later)
        tutAllow.brake = true; document.body.classList.remove('tut-nobrake');
        // the first straggler: on the formation's track, ~2.6 km further up it than the player, a little to the right
        mission.place(A, 2600, 250, A.track?.weave);
        A.hidden = false; document.body.classList.remove('tut-nomap'); weapons.setFiring(false);
        tut.gt = A; tutGo('select1', 1.2);
      });
      break;
    }
    // ---- guns, on the first one (it jinks): select, aim (weapons still safe), then shoot ----
    case 'select1':
      if (first) { tutAllow.w1 = true; document.body.classList.remove('tut-noarms', 'tut-noflare'); tutArms(1); overlay.say('Select cannon to destroy the enemy');
        const col = { sel: '#arms .col[data-w="1"]', pad: 6 };
        const foe = foeSpot(tut.gt || A);
        if (T) { overlay.spot([foe, col], TDIM); overlay.point([{ ...col, from: fromFor(col.sel) }]); } else { showKeys(() => overlay.keys([capOf('Digit1')])); overlay.spot([foe, col], 0.35); }
      }
      capsStep(dt, (dt) => W.selected === 1 ? dt / 0.2 : 0, () => tutGo('close', 0.1));
      break;
    case 'close':
      if (first) { overlay.say('Get closer'); overlay.spot([{ sel: gunBox, pad: 5 }, foeSpot(tut.gt)], 0.2); }   // (the enemy lit too: off screen, the ring's pointer toward it)
      if (down(tut.gt)) { gunsDone(); break; }
      if (tut.gt.pos.distanceTo(ac.pos) <= WEAPONS.gunRange) tutGo('aim', 0);
      break;
    case 'aim':      // aim and shoot, one step: two lines over the keys
      if (first) {
        W.allow.gun = true;
        const aimSpots = [{ sel: gunCirc, round: true, pad: 8 }, { sel: '#nose', round: true, pad: 10 }];
        if (T) { overlay.say('Aim by pointing the nose in the circle!\nHold to shoot'); overlay.spot([...aimSpots, { sel: '.t-fire', round: true, pad: 6 }], 0.35); overlay.point([{ sel: '.t-fire', round: true, pad: 6, from: fromFor('.t-fire') }]); }
        else { overlay.say('Aim by pointing the nose in the circle!\nShoot by pressing'); showKeys(() => overlay.keys(FIRE_KEYS())); overlay.spot(aimSpots, 0.15); }
      }
      if (down(tut.gt)) { gunsDone(); break; }
      // the keys fill while firing, but the step (its line and spotlight) stays until the rounds have brought it down
      tut.f = Math.min(1, tut.f + (W.firing && W.selected === 1 ? dt / 0.8 : 0)); for (let k = 0; k < 6; k++) overlay.fill(k, tut.f);
      if (tut.gt.pos.distanceTo(ac.pos) > WEAPONS.gunRange * 1.2) tutGo('close', 0);
      break;
    case 'kill':     // shown how: now the fight is theirs (but "close in" comes back if they drift well out of range)
      if (down(tut.gt)) gunsDone();
      else if (tut.gt.pos.distanceTo(ac.pos) > WEAPONS.gunRange * 1.5) tutGo('close', 0);
      break;
    // ---- missiles, on the second one: out of gun range on purpose ----
    case 'spotB':
      if (first) {
        W.allow.gun = W.allow.missile = false; weapons.setFiring(false); weapons.select(0);
        tutAllow.w1 = false;                                 // (missiles only now: no switching back to guns)
        // put it well beyond gun range (but inside missile range) ahead of the player, wherever they are now
        W.lockOverride = 1.25;                               // (the lesson's shot: a slower lock, to watch it happen)
        if (B.hidden) mission.place(B, 4300, -300);
        B.hidden = false;
        tutAllow.w2 = true; tutArms(2);
        overlay.say('Use missiles to destroy farther enemies!');
        const col = { sel: '#arms .col[data-w="2"]', pad: 6 };
        if (T) { overlay.spot([foeSpot(B), col], 0.5); overlay.point([{ ...col, from: fromFor(col.sel) }]); }
        else { showKeys(() => overlay.keys([capOf('Digit2')])); overlay.spot([foeSpot(B), col], 0.25); }
      }
      capsStep(dt, (dt) => W.selected === 2 ? dt / 0.2 : 0, () => { B.noLock = false; tutGo('lock', 0.1); });
      break;
    case 'lock':
      if (first) { overlay.say('Wait for the missile to lock on the target'); overlay.spot([{ sel: '#seeker', round: true, pad: 4 }], 0.25); }
      if (down(B)) { tutUnlock(); tutGo('final', 0.4); break; }
      if (W.selected !== 2) { if (W.stock > 0) tutGo('spotB2', 0); else { tutAllow.w1 = W.allow.gun = true; tut.gt = B; tutGo('select1', 0.3); } break; }
      if (W.locked && W.seeker === B) { W.allow.missile = true; tutGo('fire', 0); }
      break;
    case 'spotB2':   // (switched away from missiles: back to them)
      if (first) {
        overlay.say('Use missiles to destroy farther enemies!');
        const col = { sel: '#arms .col[data-w="2"]', pad: 6 };
        if (T) { overlay.spot([col], TDIM); overlay.point([{ ...col, from: fromFor(col.sel) }]); } else { showKeys(() => overlay.keys([capOf('Digit2')])); overlay.spot([col], 0.3); }
      }
      capsStep(dt, (dt) => W.selected === 2 ? dt / 0.2 : 0, () => tutGo('lock', 0.1));
      break;
    case 'fire':
      if (first) {
        tut.stock = W.stock;
        if (T) { overlay.say('When the missile is locked, tap to launch'); overlay.spot([foeSpot(B), ...missileSpots(), { sel: '.t-fire', round: true, pad: 6 }], 0.4); overlay.point([{ sel: '.t-fire', round: true, pad: 6, from: fromFor('.t-fire') }]); }
        else { overlay.say('When the missile is locked, launch with'); showKeys(() => overlay.keys(FIRE_KEYS())); overlay.spot([foeSpot(B), ...missileSpots()], 0.2); }
      }
      if (down(B)) { tutUnlock(); tutGo('final', 0.4); break; }
      // launched: at once every weapon is put away (and none can be picked) until this one is down or the missile missed
      if (W.stock < tut.stock && W.selected) { weapons.setFiring(false); weapons.select(0); W.allow.missile = W.allow.gun = false; tutAllow.w1 = tutAllow.w2 = tutAllow.w3 = false;
        if (T) { overlay.spot([foeSpot(B), ...missileSpots()], 0.4); overlay.point([]); }   // (touch: the fire button's done: only the enemy and the missile stay lit)
      }
      capsStep(dt, () => W.stock < tut.stock ? 1 : 0, () => { tut.step = 'chase'; tut.t = 0; overlay.say(''); overlay.keys([]); });
      if (tut.doneT <= 0 && (tut.lost = W.locked ? 0 : tut.lost + dt) > 1) tutGo('lock', 0);   // lost the lock: find it again
      break;
    case 'chase': {  // a missile on its way (the enemy and the missile stay spotlit)
      const flying = W.missiles.some(m => m.owner === 'player');
      if (down(B)) { tutUnlock(); tutGo('final', 0.4); }
      else if (!flying && tut.t > 0.5) {
        if (W.stock > 0) { tutAllow.w2 = true; tutGo('spotB2', 0.3); }   // missed: pick missiles again
        else { tutAllow.w1 = W.allow.gun = true; tut.gt = B; tutGo('select1', 0.3); }   // out of missiles: finish it with the cannon
      }
      break;
    }
    case 'final':
      // the Basic tutorial: no more enemies; both down, it's done (Mission complete comes a moment later)
      if (first && BASIC) { document.body.classList.remove('tut-noguide'); tutUnlock(); W.lockOverride = null; tutFinished = true; save.tutorialDone = true; writeSave(); overlay.clear(); tut.step = 'off'; break; }
      if (first) {
        for (const d of weapons.drones) { d.hidden = false; d.noLock = false; }
        W.allow.gun = W.allow.missile = true; tutUnlock(); W.lockOverride = null;
        document.body.classList.remove('tut-noarms', 'tut-nomap', 'tut-nobrake', 'tut-nozoom', 'tut-nothr', 'tut-noflare', 'tut-noguide'); tutArms(null); if (!W.selected) weapons.select(1);
        mission.toBase();
        weapons.setFiring(false);
        overlay.say('Destroy the remaining enemies!');
        // no spotlight while any of them is in view; if none is, the map and the ring's pointer to the nearest
        const inView = weapons.drones.some(d => { if (!d.alive || d.falling) return false; const c = screenOf(d.obj.position); return c && c[0] > 0 && c[0] < view.w && c[1] > 0 && c[1] < view.h; });
        overlay.spot(inView ? [] : [{ sel: '#minimap', pad: 4 }, { at: () => { const q = ringPointer(); return q && [q[0], q[1], 36]; } }], 0.3);
        tutFinished = true; save.tutorialDone = true; writeSave();   // (done: from here every later load starts in the lobby)
        tut.showT = 3; tut.after = () => { tut.step = 'off'; };
      }
      break;
  }
}
// The air-to-ground tutorial (AGT: Mission 2's first run after Mission 1, 'tutorial2', and the lobby's AIR-TO-GROUND
// TUTORIAL, 'basic2'), on the Su-25 with its rockets: we start a little further in; three vehicles stand on the ridge
// ahead (practice: mission2.js MISSION2.tut). Select rockets; get within their reach (4 km) if not already; put the
// impact point (the pipper) on them and shoot. Meanwhile the base's guns hold their fire, its fighters circle without
// turning on us and the mission's clock waits (agHold). Once they're down: the replay ('basic2') is done (Mission
// complete a moment later); Mission 2 carries on: the view turns to the enemy base and it's the mission from there.
const GROUND_WORD = { sam: 'Missile launcher', truck: 'Truck', car: 'APC', spaag: 'AA gun', tank: 'Tank', artillery: 'Artillery' };   // (the ring's word for a ground target)
// (in reach: the rockets' 4 nm (7.4 km: weapons.js ROCKET.range, where they burst); bombs need no closing in (their lesson has no Get closer: the
// pipper shows where they'd fall); the gun from its longest reach (2 nm); the guided ones from their lock range)
const GUN_MAX = 3704;   // (the gun's longest reach, 2 nm: where its rounds die (config roundLife); the lesson's Get closer ends here, not at the aim assist's 2 km)
const AG_RANGE = AGK === 'rocket' ? weapons.rocketRange : AGK === 'bomb' ? Infinity : AGK === 'agm' ? (WCFG.agm?.lockRange ?? 10000) : AGK === 'gbomb' ? (WCFG.gbomb?.lockRange ?? 8000) : GUN_MAX;
const AG_GUIDED = AGK === 'agm' || AGK === 'gbomb';   // (these lock first: Get closer, lock on, launch)
const AG_SLOT = AGK === 'gbomb' ? 'bomb' : AGK || 'rocket';   // (the weapon panel's slot: the guided bomb is the bomb slot)
const AG_WORD = { rocket: 'rockets', bomb: 'bombs', gbomb: 'guided bombs', agm: 'air to ground missiles', gun: 'the gun' }[AGK] || 'rockets', AG_SEL = AGK === 'gun' ? '#aim' : AG_GUIDED ? '#seeker' : '#rpip';
// (out of it: none left to fire; ones still in the air don't count, or the game's own swap to the guns would read as the player picking another weapon)
const agDry = () => AGK === 'rocket' ? weapons.S.rockets === 0 : AGK === 'bomb' || AGK === 'gbomb' ? !weapons.S.stocks.bomb : AGK === 'agm' ? !weapons.S.stocks.agm : false;
function agTarget() {   // (the nearest practice target still standing)
  let best = null, bd = Infinity;
  for (const it of practice?.items || []) if (it.alive) { const q = it.pos.distanceToSquared(ac.pos); if (q < bd) { bd = q; best = it; } }
  return best;
}
function agDown() { return !!practice && practice.items.every(it => !it.alive); }
function agHold(on) { mission?.setHold?.(on); for (const b of bases) if (b.side === 'foe' && !b.practice) b.hold = on; }
// (a spotlight on the nearest target, while it's on screen)
// (spotlights on our bombs in the air (up to three), as the missiles': the bomb lessons follow them down)
const bombSpots = () => [0, 1, 2].map(k => ({ at: () => { const b = weapons.S.bombs?.[k], c = b && screenOf(b.obj.position); return c && c[0] > 0 && c[0] < view.w && c[1] > 0 && c[1] < view.h ? [c[0], c[1], 22] : null; } }));
// (off screen: the ring's pointer toward it, as the air-to-air lessons do for a bomber)
const groundSpot = (r = 34) => ({ at: () => {
  const it = agTarget(), c = it && screenOf(it.pos);
  if (c && c[0] > 0 && c[0] < view.w && c[1] > 0 && c[1] < view.h) return [c[0], c[1], r];
  const p = it && ringPointer(); return p && [p[0], p[1], 36];
} });
// The thrust-vectoring lesson (TVT): first the speed to keep under (the speed tape lit, ~2.5 s), then, while too fast,
// Slow down; while the power is under half, more power; then the flip itself: hold the airbrake (it lifts the Su-30's
// angle-of-attack limit) and pull (touch: hold BRAKE and drag the nose up); the keycaps fill with the highest angle of
// attack held while the post-stall is on, full at 70 deg (a cobra; a full flip passes too); Mission complete a moment later
const TV_MAX = 450 / 1.94384, TV_PWR = 0.5;   // (too fast past 450 kt indicated; at least half power for the nozzles)
const tvWord = () => `${Math.round(units.speed(TV_MAX) / 10) * 10} ${units.speedLabel()}`;
function tvStep(dt) {
  if ((tut.wait -= dt) > 0) return;
  if (tut.doneT > 0) { if ((tut.doneT -= dt) <= 0) { overlay.clear(); tut.step = 'off'; tutFinished = true; } return; }
  const first = !tut.entered; tut.entered = true; tut.t += dt;
  const T = isTouchDev, fast = ac.t.ias > TV_MAX, weak = ac.throttle < TV_PWR, busy = (ac.postStall || 0) > 0.3 || Math.abs(ac.t.aoa) > 25;
  const thrSpot = () => T ? { sel: '.t-throttle', pad: 8 } : { sel: '#thrScale', pad: 8 };
  const next = () => tutGo(fast ? 'tv_slow' : weak ? 'tv_power' : 'tv_pull', 0);
  switch (tut.step) {
    case 'tv_speed':   // (the limit, the speed tape lit, for a moment)
      if (first) { overlay.say(`Keep speed below ${tvWord()}`); overlay.spot([{ sel: '#spdTape', pad: 8 }], T ? TDIM : 0.3); }
      if (tut.t > 2.5) next();
      break;
    case 'tv_slow':
      if (first) {
        overlay.say(`Slow down to below ${tvWord()}`);
        if (T) { overlay.spot([{ sel: '#spdTape', pad: 8 }, thrSpot()], TDIM); overlay.point([{ ...thrSpot(), from: thrFrom }]); overlay.chevrons(thrChevs().filter(c => c.ang === 90)); }
        else { showKeys(() => overlay.keys([cap('throttleDown')])); overlay.spot([{ sel: '#spdTape', pad: 8 }, thrSpot()], 0.3); }
      }
      if (!fast) next();
      break;
    case 'tv_power':
      if (first) {
        overlay.say('Increase engine power to use thrust vectoring');
        if (T) { overlay.spot([thrSpot()], TDIM); overlay.point([{ ...thrSpot(), from: thrFrom }]); overlay.chevrons(thrChevs().filter(c => c.ang === 270)); }
        else { showKeys(() => overlay.keys([cap('throttleUp')])); overlay.spot([thrSpot()], 0.3); }
      }
      if (fast) tutGo('tv_slow', 0); else if (!weak) tutGo('tv_pull', 0);
      break;
    case 'tv_pull':
      if (first) {
        if (T) { overlay.say('Hold brake and point the airplane up'); overlay.spot([{ at: steerBox }, { sel: '.t-brake', pad: 8 }], TDIM); overlay.finger(steerAt); overlay.point([{ sel: '.t-brake', pad: 8, from: fromFor('.t-brake') }]); }
        else { overlay.say('Hold both to do a flip'); showKeys(() => overlay.keys([cap('airbrake'), { text: '+' }, cap('pitchUp')])); }
      }
      if (!busy && (fast || weak)) { next(); break; }   // (not mid-flip: too fast or too little power, back to that)
      if ((ac.postStall || 0) > 0.5) tut.aoaMax = Math.max(tut.aoaMax || 0, Math.abs(ac.t.aoa));
      tut.f = Math.min(1, (tut.aoaMax || 0) / 70);
      for (let k = 0; k < 10; k++) overlay.fill(k, tut.f);
      if (tut.f >= 1) { overlay.done(); tut.doneT = 1.6; }
      break;
  }
}
// (the dev kit's SKIP TUTORIAL)
function skipTutorial() {
  if (!mission || ending.on) return;
  const lessons = tutActive() || flt.st !== 'off';
  if (!lessons) return;
  if (BASIC || BASIC2 || BASIC3 || TVT) {
    flt.st = 'off'; overlay.clear(); tut.step = 'off'; tutFinished = true;
    if (BASIC) save.tutorialDone = true; if (BASIC2) save.agDone = true; if (BASIC3) save.flareDone = true; writeSave();
    startEnding(true); return;
  }
  if (FLT) { flt.st = 'off'; flt.endAt = weapons.S.simT || 0; overlay.clear(); save.flareDone = true; writeSave(); return; }
  if (AGT) { tutGo('ag_base', 0); return; }
  if (TUT_MODE) tutGo('final', 0);
}
// skipping: only the lessons at the start of Missions 1 and 2 (tutorial, tutorial2), offered from their first prompt or
// spotlight on: T on the keyboard (fixed, not a binding; not offered while the player has T on something), a button on
// touch. It asks first, the game standing still; then black, and the mission itself from its start, without lessons
const SKIP_TO = { tutorial: 'mission1', tutorial2: 'mission2' }[WANT];
const skipEl = SKIP_TO ? document.createElement(isTouch ? 'button' : 'div') : null;
if (skipEl) {
  skipEl.id = 'skip'; skipEl.hidden = true; skipEl.classList.toggle('dev', DEVKIT); document.body.append(skipEl);
  const label = () => { skipEl.innerHTML = isTouch ? 'SKIP' : '<kbd></kbd><span>Skip tutorial</span>'; if (!isTouch) skipEl.firstChild.textContent = keyLabel('KeyT'); };
  label(); onBindings(label);
  if (isTouch) skipEl.addEventListener('click', askSkip);
  else addEventListener('keydown', (e) => { if (e.code === 'KeyT' && !e.repeat && !skipEl.hidden) askSkip(); });
}
function skipStep() {
  if (!skipEl) return;
  if (overlay.shown) tut.shown = true;
  const off = !(running && tut.shown && lessons() && tut.step !== 'ag_base' && !dead && !ending.on && !viewer.on && (isTouch || !isBound('KeyT')));
  if (skipEl.hidden !== off) skipEl.hidden = off;
}
function askSkip() {
  if (skipAsk || !running) return;
  skipAsk = true; let go = false; weapons.setFiring(false);
  setRunning(false, false); halt.set('menu', true); skipEl.hidden = true;
  if (document.pointerLockElement) document.exitPointerLock();
  // (an onClose comes before its button's act: back into the lesson only if that wasn't SKIP)
  confirmBox({ title: 'Skip the tutorial?', text: 'You can replay it later.', warn: false,
    buttons: [{ label: 'CANCEL' }, { label: 'SKIP', act: () => {
      go = true; if (WANT === 'tutorial') save.tutorialDone = true; else save.agDone = true; writeSave();
      if (!isTouch) lockMouse();
      document.body.classList.add('tut-fade'); setTimeout(() => relaunch(SKIP_TO, true), 420);
    } }],
    onClose: () => queueMicrotask(() => { if (go) return; skipAsk = false; resume(); }) });
}
window.__skipTut = skipTutorial; window.__tut = { go: tutGo, get step() { return tut.step; } };   // (dev tests)
function agStep(dt) {
  // (the lessons reload rockets and bombs twice as fast (weapons.S.agFast); out of them, the weapons are simply put
  // away, the lesson stays where it is: once they're back, pick them again)
  const lesson = tut.step.startsWith('ag_') && tut.step !== 'ag_base';
  weapons.S.agFast = lesson ? 2 : 1;
  // (run dry: the weapon is put away and the lesson stays exactly where it is, never back to Select ...; once they have it again
  // and pick it, the lesson carries on as normal)
  if (lesson && !agDown()) {
    if (agDry()) { if (!tut.spent) { tut.spent = true; weapons.setFiring(false); weapons.select(0); } }
    else if (tut.spent && weapons.S.selected === weapons.S.slots.indexOf(AG_SLOT) + 1) tut.spent = false;
  }
  // (half the targets down: the rest go up with them)
  if (lesson && practice && !agDown()) { const n = practice.items.length, dead = practice.items.filter(q => !q.alive).length;
    if (dead * 2 >= n) for (const q of practice.items) if (q.alive) q.hit(1e6, q.pos.clone(), 'tut'); }
  if ((tut.wait -= dt) > 0) return;
  if (tut.showT > 0) { if ((tut.showT -= dt) <= 0) { overlay.clear(); const f = tut.after; tut.after = null; f?.(); } return; }
  const first = !tut.entered; tut.entered = true; tut.t += dt;
  const W = weapons.S, T = isTouchDev, rs = W.slots.indexOf(AG_SLOT) + 1, it = agTarget(), far = it ? it.pos.distanceTo(ac.pos) : 0;
  if (tut.step !== 'ag_base' && agDown()) {
    weapons.setFiring(false);
    if (BASIC2) { tutUnlock(); tutArms(null); tutFinished = true; save.agDone = true; writeSave(); overlay.clear(); tut.step = 'off'; return; }   // (Mission complete a moment later)
    tutGo('ag_base', 1.2); return;
  }
  switch (tut.step) {
    case 'ag_select':
      if (first) {
        tutAllow['w' + rs] = true; document.body.classList.remove('tut-noarms'); tutArms(rs);
        overlay.say(`Select ${AG_WORD} to destroy ground targets`);
        const col = { sel: `#arms .col[data-w="${rs}"]`, pad: 6 };
        // (touch: the weapon panel is low in the middle, where the targets are too: no light on them while they're behind it)
        const g = groundSpot(), clear = { at: () => { const q = g.at(), a = q && document.getElementById('arms')?.getBoundingClientRect(); return q && a && q[0] > a.left - q[2] && q[0] < a.right + q[2] && q[1] > a.top - q[2] ? null : q; } };
        if (T) { overlay.spot([clear, col], TDIM); overlay.point([{ ...col, from: fromFor(col.sel) }]); }
        else { showKeys(() => overlay.keys([capOf('Digit' + rs)])); overlay.spot([groundSpot(), col], 0.35); }
      }
      capsStep(dt, (dt) => W.selected === rs ? dt / 0.2 : 0, () => tutGo(far > AG_RANGE ? 'ag_close' : AG_GUIDED ? 'ag_lock' : 'ag_aim', 0.1));
      break;
    case 'ag_close':
      if (first) { overlay.say('Get closer'); overlay.spot([groundSpot(), { sel: AG_SEL, round: true, pad: 6 }], 0.2); }
      if (W.selected !== rs && !tut.spent) { tutGo('ag_select', 0); break; }
      if (far <= AG_RANGE) tutGo(AG_GUIDED ? 'ag_lock' : 'ag_aim', 0);
      break;
    case 'ag_lock': {  // (guided weapons: hold the brackets on the target until the seeker has it)
      if (first) {
        W.allow.gun = W.allow.missile = false;   // (not before it's locked)
        overlay.say(AGK === 'gbomb' ? 'Put the enemy in the box to lock on' : 'Point the seeker at the enemy to lock on');
        overlay.spot([groundSpot(), { sel: '#seeker', round: true, pad: 4 }], T ? TDIM : 0.25);
      }
      if (W.selected !== rs && !tut.spent) { tutGo('ag_select', 0); break; }
      if (far > AG_RANGE * 1.25) { tutGo('ag_close', 0); break; }
      if (W.locked && W.seeker?.alive) { W.allow.gun = W.allow.missile = true; tutGo('ag_fire', 0); }
      break;
    }
    case 'ag_fire': {
      if (first) {
        tut.stock = AGK === 'agm' ? W.stocks.agm : W.stocks.bomb;
        const what = AGK === 'agm' ? 'missile' : 'bomb', verb = AGK === 'agm' ? 'launch' : 'drop';
        if (T) { overlay.say(`When the ${what} is locked, tap to ${verb}`); overlay.spot([groundSpot(), { sel: '#seeker', round: true, pad: 4 }, { sel: '.t-fire', round: true, pad: 6 }], 0.4); overlay.point([{ sel: '.t-fire', round: true, pad: 6, from: fromFor('.t-fire') }]); }
        else { overlay.say(`When the ${what} is locked, ${verb} with`); showKeys(() => overlay.keys(FIRE_KEYS())); overlay.spot([groundSpot(), { sel: '#seeker', round: true, pad: 4 }], 0.2); }
      }
      if (W.selected !== rs && !tut.spent) { tutGo('ag_select', 0); break; }
      const left = AGK === 'agm' ? W.stocks.agm : W.stocks.bomb;
      if (left < tut.stock) { tutGo('ag_chase', 0); break; }   // (away: the weapon stays picked and can go on firing, the whole bay if they like)
      tut.f = Math.min(1, tut.f + (W.firing ? dt / 0.8 : 0)); for (let k = 0; k < 6; k++) overlay.fill(k, tut.f);
      if (tut.t > 0.5 && !(W.locked && W.seeker?.alive)) tutGo('ag_lock', 0);   // (lost the lock: find it again)
      break;
    }
    case 'ag_chase': {  // (the missile / bomb on its way: the target and the weapon stay lit)
      if (first) overlay.spot(AGK === 'agm' ? [groundSpot(), ...missileSpots()] : [groundSpot(), ...bombSpots()], T ? TDIM : 0.2);
      const flying = AGK === 'agm' ? W.missiles.some(m => m.owner === 'player') : !!W.bombs?.length;
      if (!flying && tut.t > 0.5) tutGo(W.selected === rs || tut.spent ? 'ag_lock' : 'ag_select', 0.6);   // (down: whatever still stands, again; out of them: back to where it was)
      break;
    }
    case 'ag_aim':     // aim and shoot, one step (as the guns lesson): its line and spotlight stay until they're down
      if (first) {
        W.allow.gun = true;
        const aim = [{ sel: AG_SEL, round: true, pad: 1 }, groundSpot(18), ...(AGK === 'bomb' ? bombSpots() : [])];   // (each only the size of the reticle)
        if (T) { overlay.say('Point the reticle at the enemy!\nHold to shoot'); overlay.spot([...aim, { sel: '.t-fire', round: true, pad: 6 }], 0.35); overlay.point([{ sel: '.t-fire', round: true, pad: 6, from: fromFor('.t-fire') }]); }
        else { overlay.say('Point the reticle at the enemy!\nShoot by pressing'); showKeys(() => overlay.keys(FIRE_KEYS())); overlay.spot(aim, 0.15); }
      }
      if (W.selected !== rs && !tut.spent) { tutGo('ag_select', 0); break; }
      tut.f = Math.min(1, tut.f + (W.firing ? dt / 0.8 : 0)); for (let k = 0; k < 6; k++) overlay.fill(k, tut.f);
      if (far > AG_RANGE * 1.25) tutGo('ag_close', 0);
      break;
    case 'ag_base':    // the lessons done: the mission itself; the view turns to the enemy base for a moment
      if (first) {
        tutFinished = true; save.agDone = true; writeSave();
        agHold(false); tutUnlock(); W.allow.gun = W.allow.missile = true; tutArms(null);
        document.body.classList.remove('tut-noarms', 'tut-nomap', 'tut-nobrake', 'tut-nozoom', 'tut-nothr', 'tut-noflare');
        const b = bases.find(q => q.side === 'foe' && !q.convoy);
        if (b) { tut.camD = baseTarget(b); tut.camT = 3.5; }
        overlay.say('Destroy the units at the enemy base to destroy it!');
        overlay.spot(b ? [{ at: () => { const c = screenOf(b.centre); return c && (view.h < 560 ? [c[0], c[1] - 6, 44] : [c[0], c[1] - 20, 70]); } }] : [], 0.3);
        tut.showT = 4.5; tut.after = () => { tut.step = 'off'; };
      }
      break;
  }
}
// killed in the lessons, or out of rockets: no mission failed; back where the mission starts, whole and rearmed, at the
// first lesson (whatever was destroyed stays so)
function agRevive() {
  weapons.setFiring(false); weapons.rearm(); jet.damage.repair();
  const p = new THREE.Vector3(mission.start.x, GM.start.alt, mission.start.z);
  ac.reset(p, GM.heading, GM.start.speed); rig.reset(ac.quat);
  revive();
  weapons.select(0); weapons.S.allow.gun = weapons.S.allow.missile = false;
  for (const k in tutAllow) tutAllow[k] = k[0] !== 'w';
  tut.spent = false; tutGo('ag_select', 0.8);
}
// selecting a weapon: not until the tutorial has taught it, and never an empty one (that says so instead)
const isMsl = (t) => t === 'ir' || t === 'long' || t === 'heavy' || t === 'agm' || (t === 'bomb' && !!weapons?.S?.guided);   // (and the weapons that lock onto ground things: the seeker and lock circles show for them too)
let outT = 0, outWhat = 'ir';
// what the warning says, by weapon kind
const OUT_OF = { ir: 'Out of missiles!', long: 'Out of long range missiles!', heavy: 'Out of heavy missiles!', rocket: 'Out of rockets!', bomb: 'Out of bombs!', agm: 'Out of air to ground missiles!' };   // how long the "out of missiles / rockets" notice still shows
// a weapon that had run dry back in stock (reloaded): its key over '... ready!' high in the centre, under the warnings,
// for a few seconds (gone once it's picked); on touch a tap on it picks it
const READY = { ir: 'Missiles ready!', long: 'Long range missiles ready!', heavy: 'Heavy missiles ready!', rocket: 'Rockets ready!', bomb: 'Bombs ready!', agm: 'Air to ground missiles ready!' };
const READY_T = 3;
let reloaded = [], hadStock = {}, readyId = 0;
const inStock = (kind) => kind === 'rocket' ? weapons.S.rockets > 0 : weapons.S.stocks[kind] > 0;
function pickWeapon(k) {
  if (!tutAllow['w' + k]) return;
  const kind = weapons.S.slots[k - 1];                  // (the slot's weapon: 'gun', 'ir', 'long' or 'rocket')
  if (!kind) return;
  if (kind !== 'gun' && !inStock(kind)) { outT = 2.5; outWhat = kind; return; }   // (every weapon but the gun runs dry)
  weapons.select(k);
}
// landing gear up / down: not before the tutorial is done, and never up while sitting on it
function toggleGear() {
  if (!tutAllow.gear) return;
  if (ac.onGround) return;   // (on the ground: not up while sitting on it, nor down while lying on the belly)
  ac.gearCmd = ac.gearCmd ? 0 : 1;
}
let trackLock = null;   // the aircraft right click is tracking
// a base as a camera target: its middle, a little over the ground; there while it stands
const baseTgts = new Map();
function baseTarget(b) {
  let t = baseTgts.get(b);
  if (!t) baseTgts.set(b, t = { base: b, falling: false, pos: b.centre.clone().setY(b.centre.y + 25), get alive() { return b.frac() > (GM?.lost ?? 0); } });
  if (b.ship) t.pos.copy(b.centre).y += 15;   // (under way)
  return t;
}
function trackTarget() {
  const ok = (d) => d && d.alive && !d.falling && !d.hidden;
  if (isMsl(weapons.S.sel) && ok(weapons.S.seeker)) return weapons.S.seeker;
  // else whatever is nearest the middle of the screen within a third of the screen's height of it: first an aircraft
  // (the gun's target among them, no better than any other) or an enemy base (its middle, the view turning to the base
  // as a whole, a little over it), on an equal footing; none there, a single ground target (a boxed one: in sight), the
  // view on it alone; else the gun's target, else the nearest aircraft
  let mid = null, mp = view.h / 3;
  const consider = (t, p) => { const q = screenOf(p); if (!q) return; const px = Math.hypot(q[0] - view.w / 2, q[1] - view.h / 2); if (px < mp) { mp = px; mid = t; } };
  for (const d of weapons.drones) if (ok(d)) consider(d, d.obj.position);
  for (const b of bases) if (b.side === 'foe' && !b.convoy) { const t = baseTarget(b); if (t.alive) consider(t, t.pos); }
  if (mid) return mid;
  for (const b of bases) if (b.side === 'foe') for (const it of b.items) if (it.alive && it.seen) consider(it, it.pos);
  if (mid) return mid;
  if (ok(weapons.S.target)) return weapons.S.target;
  let best = null, bd = Infinity;
  for (const d of weapons.drones) if (ok(d)) { const dd = d.pos.distanceToSquared(ac.pos); if (dd < bd) { bd = dd; best = d; } }
  return best;
}
let touchBrake = false, touchFlare = false, flareLatch = 0, touchUi = null, foeK = 1;   // (foeK: the dev kit's enemy speed)   // (touch screens: airbrake button held; the touch controls)
let tgtSwitch = 0;   // how long a better gun target has been waiting to take over
spawn();

// input
// every key and mouse button goes through the bindings (controls.js, rebindable in the settings); held actions are
// read every frame (held('airbrake')), pressed ones act here
let mouseDX = 0, mouseDY = 0, abHold = 0;
function actDown(id) {
  if (id === 'pause') togglePause();
  else if (id === 'gear') toggleGear();
  else if (id === 'fire') { if (running && !dead && !overlay.open && !ending.on) weapons.setFiring(true, performance.now() / 1000); }
  else if (id === 'track') rig.zooming = true;
  else if (id === 'map') mapHud.setBig(true);
  else if (id === 'guide') { setSetting('guide', settings.guide === false); guideDraw(); }
}
function actUp(id) {
  if (held(id)) return;                                  // (still held by its other binding)
  if (id === 'fire') weapons.setFiring(false);
  else if (id === 'track') rig.zooming = false;
  else if (id === 'map') mapHud.setBig(false);
}
const inputDown = (code) => { press(code); for (const id of actionsOf(code)) actDown(id); };
const inputUp = (code) => { release(code); for (const id of actionsOf(code)) actUp(id); };
addEventListener('keydown', e => {
  if (DEVKIT && e.code === 'Backquote') import('./dev.js').then(m => m.toggleDev({ ac, terrain, renderer, spawn }));
  if (isBound(e.code) || e.code === 'Tab') e.preventDefault();
  if (!e.repeat) inputDown(e.code);
  // the weapon keys: 1-4 pick that slot of the weapon panel (fixed, not rebindable; unless bound to something else)
  const slot = /^(Digit|Numpad)([1-4])$/.exec(e.code);
  if (slot && !e.repeat && !isBound(e.code)) { e.preventDefault(); if (running) pickWeapon(+slot[2]); }
});
addEventListener('keyup', e => inputUp(e.code));
// mouse buttons count only on the game itself (not on menus and buttons over it)
addEventListener('mousedown', e => { if (running && !locked && !isTouch && everLocked && e.target === canvas) lockMouse(); if (e.target === canvas || document.pointerLockElement) inputDown(codeOfMouse(e.button)); });
addEventListener('mouseup', e => inputUp(codeOfMouse(e.button)));
addEventListener('blur', () => { releaseAll(); weapons.setFiring(false); rig.zooming = false; });
// With pointer lock the mouse turns the camera directly. Where the page can't lock the pointer
// (some embedded views), the cursor's distance from the screen centre turns it like a joystick instead.
let cursorX = null, cursorY = null;
addEventListener('mousemove', e => {
  cursorX = e.clientX; cursorY = e.clientY;
  if (running && locked) { const k = settings.mouseSens || 1, m = mouse.take(e.movementX, e.movementY, e.timeStamp); mouseDX += m.x * k; mouseDY += m.y * k; }
});
function cursorSteer(dt) {
  if (locked || cursorX === null || isTouch || (everLocked && performance.now() < lockTill)) return;   // phones fake mouse moves on taps: never steer from those
  const s = Math.min(view.w, view.h) / 2;
  const dead = (v) => Math.sign(v) * Math.max(Math.abs(v) - 0.06, 0);
  mouseDX += dead((cursorX - view.w / 2) / s) * 900 * dt;
  mouseDY += dead((cursorY - view.h / 2) / s) * 900 * dt;
}
addEventListener('contextmenu', e => e.preventDefault());

const aimPoint = new THREE.Vector3(), _aimD = new THREE.Vector3();
let manual = false, recentre = 0;   // seconds left of easing the camera back onto the nose after keyboard flying
// crash: the jet blows up and burns on the ground; the camera holds on it for a few seconds before respawning
// crash: the airframe keeps its momentum and is simulated as a tumbling, bouncing, sliding body until it stops,
// burning; a hard hit can tear the outer wings off. The camera holds on it, then the player respawns.
const wreck = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), quat: new THREE.Quaternion(), spin: new THREE.Vector3(), key: {} };
// killed: the camera lets go of the jet and pulls far back, circling slowly while it goes in
const deathCam = { yaw: 0, pitch: 0, dist: 0, far: 85 };
function crash(ditched = false, airborne = false) {   // ditched: worn out after a water landing (sinks whole); airborne: broke up in the air
  if (dead) return;
  if (!fate.cause && !ending.on) { fate.snapAt = 0.35; setFate(ditched || (terrain.isWater(ac.pos.x, ac.pos.z) && ac.pos.y < terrain.heightAt(ac.pos.x, ac.pos.z) + 9 && !airborne) ? 'water' : airborne ? 'air' : 'ground'); }
  // (the mission already over, won or lost: the result stands; the jet may still come down, but nothing more follows
  // from it: no banner, no death screen, no tutorial revival: the ending runs on)
  weapons.setFiring(false); document.body.classList.add('dead');   // dead: no shooting, no HUD
  deathCam.far = airborne ? 190 : 85;                                   // broken up: pull right back over the spreading debris
  wreck.airborne = airborne;                                          // (the fuselage still has to hit the ground)
  dead = 1e-6; tut.revive = !ending.on && ((!!tutActive() && tut.step !== 'off') || fltLive()); tut.deadAt = weapons.S.simT || 0;
  {
    const o = _wv.subVectors(camera.position, ac.pos), L = Math.max(o.length(), 1);
    deathCam.yaw = Math.atan2(o.x, o.z); deathCam.pitch = Math.asin(THREE.MathUtils.clamp(o.y / L, -1, 1)); deathCam.dist = L;
  }
  jet.damage.doomed = true;                                          // every fire on it burns fully again
  // into a lake (judged by the lowest point of the airframe, up to ~8 m below the middle in a steep dive): steeply or
  // slowly it goes straight under; at a shallow angle it skips and slides across the surface first (see wreckStep)
  const onLake = terrain.isWater(ac.pos.x, ac.pos.z) && ac.pos.y < terrain.heightAt(ac.pos.x, ac.pos.z) + 9;
  const spd = ac.vel.length(), steep = -ac.vel.y / Math.max(spd, 1);
  wreck.inWater = onLake && (steep > 0.45 || spd < 20); wreck.lake = onLake;
  if (airborne && !onLake) weapons.explode(ac.pos, ac.vel, 1.0); else weapons.crash(ac.pos, ac.vel, onLake, ditched);
  wreck.pos.copy(ac.pos); wreck.vel.copy(ac.vel); wreck.quat.copy(ac.quat); wreck.key = {};
  wreck.spin.set(-ac.q, -ac.r, ac.p).applyQuaternion(ac.quat);      // keeps the rotation it had (world axes)
  // hitting the ground tears off everything still attached (the rear fuselage can snap off too, on a hard
  // enough contact: see wreckStep)
  // (into the water it stays in one piece and sinks: no parts flung across the lake, no fire or smoke, just water)
  if (!ditched && !onLake) for (const n of Object.keys(jet.damage.parts)) if (n !== 'tail') jet.damage.breakPart(n, ac.vel);
  {
    const x = ac.pos.x, z = ac.pos.z;
    _wn.set(terrain.heightAt(x - 2, z) - terrain.heightAt(x + 2, z), 4, terrain.heightAt(x, z - 2) - terrain.heightAt(x, z + 2)).normalize();
    if (!ditched && !onLake && ac.vel.dot(_wn) < -20) jet.damage.breakPart('tail', ac.vel);   // into the ground hard: the fuselage snaps behind the wing
  }
  if (onLake) jet.damage.quench();                                     // into a lake: the water puts every fire out
  ac.throttle = ac.engine = 0;
  document.body.classList.remove('lost');
}
const _wn = new THREE.Vector3(), _wv = new THREE.Vector3(), _wq = new THREE.Quaternion();
// The wreck is a rigid body that touches the ground at points on its airframe (body frame: +x left wing, +y up,
// +z nose; points on parts that have broken off no longer count). Each touching point gets a normal impulse with
// almost no bounce and a friction impulse, applied at that point, so it tumbles only as much as the contacts make it,
// slides, settles on whatever it lands on and comes to rest.
let WRECK_PTS = [
  [[0, -0.2, 7.2], 'nose'], [[0, -0.5, 4.6]], [[0, 0.3, -7], 'tail'], [[0, -0.9, -6], 'tail'], [[0, -1.0, 0.5]], [[0, -0.9, -3.4]], [[0, 0.7, -3.3]],
  [[0, 1.2, 2.6]], [[0, 3.1, -6.4], 'fin'],
  [[4.0, -0.1, -1.6], 'wingOuterL'], [[-4.0, -0.1, -1.6], 'wingOuterR'], [[2.0, -0.3, -0.6], 'wingInnerL'], [[-2.0, -0.3, -0.6], 'wingInnerR'],
  [[2.6, 0.2, -5.6], 'stabL'], [[-2.6, 0.2, -5.6], 'stabR'],
].map(([p, part]) => ({ p: new THREE.Vector3(...p), part }));
if (jet.contacts?.wreck) WRECK_PTS = jet.contacts.wreck.map(([p, part]) => ({ p, part }));
const WRECK_I = new THREE.Vector3(1 / 16, 1 / 18, 1 / 4);   // inverse inertia per unit mass about body x (pitch), y (yaw), z (roll), 1/m²
const _r = new THREE.Vector3(), _vc = new THREE.Vector3(), _t1 = new THREE.Vector3(), _t2 = new THREE.Vector3(), _qInv = new THREE.Quaternion();
function invI(v, out) {   // world-space inverse inertia applied to a world vector
  _qInv.copy(wreck.quat).invert();
  out.copy(v).applyQuaternion(_qInv).multiply(WRECK_I).applyQuaternion(wreck.quat);
  return out;
}
function wreckStep(dt) {
  const wsp = wreck.vel.length();
  if (!wreck.inWater && terrain.isWater(wreck.pos.x, wreck.pos.z) && wreck.pos.y < terrain.heightAt(wreck.pos.x, wreck.pos.z) + 1.5 && (wsp < 20 || -wreck.vel.y / Math.max(wsp, 1) > 0.45)) {   // (skipping across it at speed: see the contacts)
    wreck.inWater = true; weapons.crash(wreck.pos, wreck.vel, true, false); jet.damage.quench();   // (falls into a lake: the big splash, fires out)
  }
  if (wreck.inWater) {                                                 // in a lake: dragged to a stop, then it sinks
    wreck.vel.multiplyScalar(Math.exp(-2.5 * dt)); wreck.vel.y += (-1.4 - wreck.vel.y) * Math.min(1, 2 * dt);
    wreck.spin.multiplyScalar(Math.exp(-2 * dt));
    wreck.pos.addScaledVector(wreck.vel, dt);
    const w0 = wreck.spin.length();
    if (w0 > 1e-5) { _wq.setFromAxisAngle(_wn.copy(wreck.spin).divideScalar(w0), w0 * dt); wreck.quat.premultiply(_wq).normalize(); }
    if (wreck.pos.y < terrain.heightAt(wreck.pos.x, wreck.pos.z) - 14) jet.object.visible = false;
    return;
  }
  wreck.vel.y -= 9.81 * dt;
  // in the air: drag on the tumbling airframe, and a tumble the air slows (faster tumbling, harder braking)
  const V = wreck.vel.length(), W = wreck.spin.length();
  wreck.vel.multiplyScalar(1 / (1 + 0.0007 * V * dt));
  wreck.spin.multiplyScalar(1 / (1 + (0.4 + 0.25 * W) * dt));
  wreck.pos.addScaledVector(wreck.vel, dt);
  const w0 = wreck.spin.length();
  if (w0 > 1e-5) { _wq.setFromAxisAngle(_wn.copy(wreck.spin).divideScalar(w0), w0 * dt); wreck.quat.premultiply(_wq).normalize(); }
  let touching = 0, lift = 0;
  for (const c of WRECK_PTS) {
    if (c.part && jet.damage.parts[c.part]?.broken) continue;
    _r.copy(c.p).applyQuaternion(wreck.quat);
    const x = wreck.pos.x + _r.x, z = wreck.pos.z + _r.z, ground = terrain.heightAt(x, z);
    const pen = ground - (wreck.pos.y + _r.y);
    if (pen <= 0) continue;
    touching++; lift = Math.max(lift, pen);
    _wn.set(terrain.heightAt(x - 2, z) - terrain.heightAt(x + 2, z), 4, terrain.heightAt(x, z - 2) - terrain.heightAt(x, z + 2)).normalize();
    // velocity of this point
    _vc.crossVectors(wreck.spin, _r).add(wreck.vel);
    const vn = _vc.dot(_wn);
    // the water: hit steeply or slowly it goes under; a glancing hit skips it off the surface, throwing spray
    const wet = terrain.isWater(x, z);
    if (wet && vn < 0) {
      const sp = wreck.vel.length();
      jet.damage.quench(); wreck.lake = true;
      if (sp < 20 || -vn / Math.max(sp, 1) > 0.45) { wreck.inWater = true; weapons.crash(wreck.pos, wreck.vel, true, false); return; }
      for (let k = 0; k < 3 + sp / 15; k++) weapons.spray(wreck.pos, wreck.vel);
      if (-vn > 6) weapons.splash(wreck.pos, wreck.vel, Math.min(2.4, 0.6 + -vn / 15));
    }
    if (vn < 0) {
      // normal impulse (restitution 0.1; a hard hit also crumples, taking extra energy out)
      const k = 1 + _wn.dot(_t1.crossVectors(invI(_t2.crossVectors(_r, _wn), _t2), _r));
      const jn = -(1 + (wet ? 0.3 : vn < -20 ? 0 : 0.1)) * vn / k;   // (water: it skips)
      if (vn < -12) wreck.vel.multiplyScalar(1 - Math.min(0.45, -vn / 120));   // a hard hit crumples the airframe: much of the speed goes
      if (vn < -22 && !jet.damage.parts.tail?.broken) jet.damage.breakPart('tail', wreck.vel);   // hard enough: the fuselage snaps behind the wing
      wreck.vel.addScaledVector(_wn, jn);
      wreck.spin.add(invI(_t1.crossVectors(_r, _wn).multiplyScalar(jn), _t2));
      // friction: oppose the sliding of this point, up to mu times the normal impulse
      _vc.crossVectors(wreck.spin, _r).add(wreck.vel);
      const vt = _t1.copy(_vc).addScaledVector(_wn, -_vc.dot(_wn)), sp = vt.length();
      if (sp > 1e-4) {
        const tdir = vt.divideScalar(sp);
        const kt = 1 + tdir.dot(_vc.crossVectors(invI(_t2.crossVectors(_r, tdir), _t2), _r));
        const jt = Math.min(sp / kt, (wet ? 0.3 : 0.9) * jn);   // (water: it slides)
        wreck.vel.addScaledVector(tdir, -jt);
        wreck.spin.add(invI(_t2.crossVectors(_r, tdir).multiplyScalar(-jt), _vc));
      }
    }
  }
  if (wreck.spin.lengthSq() > 25) wreck.spin.setLength(5);          // a graze at speed can't set it whirling
  if (touching && wreck.airborne) {                                   // what was left after breaking up hits the ground: it goes up
    wreck.airborne = false;
    weapons.crash(wreck.pos, wreck.vel, terrain.isWater(wreck.pos.x, wreck.pos.z));
  }
  if (touching) {
    wreck.pos.y += lift * 0.8;                                     // push out of the ground
    wreck.vel.multiplyScalar(Math.exp(-0.8 * dt));                 // ground scraping and crumpling
    wreck.spin.multiplyScalar(Math.exp(-(2.5 + 1.2 * touching) * dt));   // rolling and grinding over the ground stops it turning
    if (touching >= 3 && wreck.vel.lengthSq() < 0.15 && wreck.spin.lengthSq() < 0.01) { wreck.vel.set(0, 0, 0); wreck.spin.set(0, 0, 0); }   // at rest
  }
}
let lookT = 0;   // when a touch drag last moved the aim
function axis(neg, pos) { return (held(pos) ? 1 : 0) - (held(neg) ? 1 : 0); }

function physics(dt) {
  // throttle; holding throttle-up at full power lights the afterburner (Space stays free for guns)
  ac.airbrakeCmd = (held('airbrake') || touchBrake) && tutAllow.brake ? 1 : 0;
  // post-stall (held; a jet with thrust vectoring only): the AoA limit lifted, the nozzles' pitch and yaw moment on
  // (touch: the airbrake button does both: a vectoring jet's AoA limit lifted while it's held)
  const psCmd = ac.airbrakeCmd && tutAllow.brake && ac.cfg.postStallAoA ? postStallFree(ac) : 0;   // (the airbrake lifts it: no key of its own)
  ac.postStall = (ac.postStall || 0) + Math.sign(psCmd - (ac.postStall || 0)) * Math.min(Math.abs(psCmd - (ac.postStall || 0)), dt * 3);
  const thUp = tutAllow.throttle && held('throttleUp'), thDown = tutAllow.throttle && held('throttleDown');
  const th = (thUp ? 1 : 0) - (thDown ? 1 : 0);
  // holding throttle-up at full dry power pushes the lever into the burner over ~0.25 s (the burner lights and
  // grows as it goes); let go before the end and it drops back to full dry
  if (th > 0 && ac.throttle >= 1 && PCFG.afterburner !== 'none') { if (ac.throttle < 1.1) { abHold += dt; ac.throttle = Math.min(1.1, 1 + 0.1 * abHold / 0.25); } }
  else { if (ac.throttle > 1 && ac.throttle < 1.1) ac.throttle = 1; abHold = 0; if (th) ac.throttle = THREE.MathUtils.clamp(Math.min(ac.throttle, 1) + th * 1.2 * dt, 0, 1); }
  const kb = ending.on ? { pitch: 0, roll: 0, yaw: 0 } : { pitch: axis('pitchDown', 'pitchUp'), roll: axis('rollLeft', 'rollRight'), yaw: axis('yawLeft', 'yawRight') };   // (the mission over: it flies itself)
  kb.active = !!(kb.pitch || kb.roll || kb.yaw);   // any flying key takes over from mouse aim (the camera eases back after)
  // touch screens with the gear down: gentler steering (small bank, more rudder), and the wings level themselves
  // whenever the finger isn't moving the aim
  kb.gentle = isTouch ? THREE.MathUtils.clamp(ac.gear || 0, 0, 1) : 0;
  kb.idle = performance.now() - lookT > 300;
  ac.sideBoost = 1 + 4 * kb.gentle;   // (an arcade help: sideslip pushes the jet round much harder, so the rudder really turns it)
  if (kb.active) recentre = 0.45; else if (recentre > 0) recentre -= dt;
  // letting go of the keys: the camera only eases back onto the nose if it was roughly looking along it (not when it
  // has been turned to look at something else)
  if (manual && !kb.active && rig.fwd.angleTo(_n.set(0, 0, 1).applyQuaternion(ac.quat)) > 25 * Math.PI / 180) recentre = 0;
  manual = kb.active;
  // (the mission over, the camera is off on its own shots: the aim taken from the jet itself)
  aimPoint.copy(ending.on ? ac.pos : camera.position).addScaledVector(rig.fwd, CAMERA.aimDistance);
  const lost = jet.damage.dead;
  // the fuselage is the real health bar: once it is gone the jet is destroyed on the spot (it blows apart in the air)
  if (jet.damage.bodyHp <= 0) { crash(false, true); return; }
  if (lost) {
    // critically damaged: out of control. What's gone decides how it goes: a wing (root) gone, the other one rolls it
    // over and over toward the missing side, yawing that way; the tailplane (or the whole tail) gone, nothing holds
    // the nose and it pitches and tumbles. The fuselage fails in the same time for every airframe however tough, and
    // a few more parts (one to all of them) come away on the way: the most damaged first, undamaged ones only above
    // Mach 0.75.
    const P = jet.damage.parts, gone = (n) => !!P[n]?.broken, alive = () => Object.keys(P).filter(n => !P[n].broken);
    if (!crit) {
      setFate('air'); snapXray();   // (how we were lost; the damage view as it is now, what was lost shown)
      const T = 4 + Math.random() * 1.5, left = alive().length;
      const n = left ? 1 + Math.floor(Math.random() * left) : 0;
      crit = { t: 0, T, hp0: Math.max(jet.damage.bodyHp, 1), ph: Math.random() * 6,
        at: Array.from({ length: n }, () => 0.3 + Math.random() * (T - 0.7)).sort((a, b) => a - b),
        wing: gone('wingInnerL') ? -1 : gone('wingInnerR') ? 1 : 0, tail: gone('tail') || (gone('stabL') && gone('stabR')) };
    }
    crit.t += dt;
    const tt = crit.t, w = crit.wing;
    let pitch = 0, roll = 0, yaw = 0;
    if (w) { roll = w; yaw = 0.6 * w; pitch = 0.35; }
    if (crit.tail) { pitch += 0.45 + 0.75 * Math.sin(tt * 2.2 + crit.ph); roll += 0.35 * Math.sin(tt * 0.9 + crit.ph); yaw += 0.5 * Math.sin(tt * 1.3); }
    if (!w && !crit.tail) { roll = 0.6; yaw = 0.3; pitch = -0.2; }
    const e = 1 - Math.exp(-dt / 0.25), cl = (v) => THREE.MathUtils.clamp(v, -1, 1);
    ac.input.pitch += (cl(pitch) - ac.input.pitch) * e; ac.input.roll += (cl(roll) - ac.input.roll) * e; ac.input.yaw += (cl(yaw) - ac.input.yaw) * e;
    // (each time one more comes away: the most damaged part left first; an undamaged one only above Mach 0.75, where
    // the air is enough to tear it off)
    while (crit.at.length && crit.at[0] <= tt) {
      crit.at.shift();
      const full = (n) => (PART_HP[n] || 5) * (jet.model.userData.toughness || 1), hurt = (n) => 1 - P[n].hp / full(n);
      const l = alive().sort((a, b) => hurt(b) - hurt(a));
      if (l.length && (hurt(l[0]) > 0.01 || (ac.t.mach || 0) > 0.75)) jet.damage.breakPart(l[0], ac.vel);
    }
    jet.damage.bodyHp -= crit.hp0 * dt / crit.T;                         // (at 0 it's destroyed in the air, see above)
  } else {
    crit = null;
    breakupT = 0.6;
    // gear down: the flaps are held at their landing notches, so less turn is available
    // (a jet may have a G limit of its own: the F-16's 11)
    const maxG = INSTRUCTOR.maxG; INSTRUCTOR.maxG = (ac.cfg.maxG ?? maxG) * (1 - 0.4 * ac.gear);
    instruct(ac, aimPoint, INSTRUCTOR, kb, dt);
    INSTRUCTOR.maxG = maxG;
  }
  document.body.classList.toggle('lost', lost);
  ac.step(dt);
  weapons.S.point = { o: camera.position, d: rig.fwd, r: isTouch ? 3.6 : 2.4 };   // (what the cursor is on, for swapping targets: weapons.js pointing)
  weapons.S.aimDir = _aimD.subVectors(aimPoint, ac.pos).normalize();   // (where the player aims: a helmet sight's seeker looks there)
  weapons.step(dt, performance.now() / 1000);
  hostile.step(dt, FEATURES.flares && !ending.on && (held('flare') || touchFlare || flareLatch > 0)); flareLatch = Math.max(0, flareLatch - dt);   // (a latch: a quick tap, up again before the next frame, still drops its pair)
  for (const b of bases) b.tick(dt);
  // (dev kit: ENEMIES x5) the enemies' world runs foeK times as fast: their aircraft, the mission (bomb runs, fighters
  // sent in) and the bases' vehicles and guns get foeK - 1 more steps; our jet, weapons and the camera don't
  for (let k = 1; k < foeK && !ending.on; k++) { weapons.foeStep(dt); if (mission && !missionEnded) mission.update(dt); for (const b of bases) b.tick(dt); }
  // touching the ground: roll, bounce, scrape and lose parts; only a really hard hit or a wrecked airframe is a crash
  const g = groundContact(ac, terrain, jet.damage, dt, held('airbrake') && ac.throttle < 0.05);
  if (g.crash) crash(); else if (g.touching && jet.damage.dead) crash(g.water); else if (g.bogged) crash(true);
  // skimming: spray, a lot of it, more the faster it goes
  if (g.water && !dead) { const n = 2 + ac.vel.length() / 18; for (let k = 0; k < n; k++) if (Math.random() < dt * 40) weapons.spray(ac.pos, ac.vel); }
  // flying low (not touching): the jet wash kicks up the surface behind, more the lower, the faster and with more power
  // (afterburner most): over water a spray with a white trail thrown up, over land dust
  else if (!dead && !g.touching) {
    const h = ac.pos.y - terrain.heightAt(ac.pos.x, ac.pos.z), H = 35 * (rig.sizeK || 1);
    if (h < H) {
      const pw = Math.min(1.25, ac.engine || 0), k = (1 - h / H) ** 1.5 * Math.min(1, ac.vel.length() / 120) * (0.3 + 0.6 * pw);
      // (laid just under and behind it, carried a little way on with it, so the chase view sees it kicked up)
      const under = _n.copy(ac.vel).setY(0).normalize().multiplyScalar(-(1 + h * 0.25)).add(ac.pos);
      if (terrain.isWater(under.x, under.z)) { for (let n = 0; n < 5; n++) if (Math.random() < dt * 40 * k) weapons.wash(under, ac.vel, Math.min(1, k)); }
      else for (let n = 0; n < 4; n++) if (Math.random() < dt * 30 * k) weapons.dust(under, ac.vel, Math.min(1, k));
    }
  }
}

// HUD
const aimEl = document.getElementById('aim'), noseEl = document.getElementById('nose');
const thrEl = document.getElementById('throttle'), thrFill = thrEl.firstElementChild, vig = document.getElementById('vignette'), lostEl = document.getElementById('lost');
let areaK = 0, areaLast = 0;   // outside the mission area: the 'plane lost' look builds up over the countdown (0..1)
const _p = new THREE.Vector3();
const _n = new THREE.Vector3(), fpvEl = document.getElementById('fpv');
const seekerEl = document.getElementById('seeker'), lockEl = document.getElementById('lockc'), tgtEl = document.getElementById('tgt'), tgtEls = [], mslEls = [];
const armsHud = createArmsHud(document.getElementById('arms'), weapons.S.slots.map(t => ({ type: t, count: t === 'rocket' ? weapons.S.rockets : weapons.S.stocks[t] || 0, small: t === 'bomb' && jet.bombType === 'fab250', guided: t === 'bomb' && jet.bombType === 'gbomb', slim: t === 'heavy' && jet.mslSet !== 'east' })), (k) => { if (running) pickWeapon(k); });
const rpipEl = document.getElementById('rpip');
const gunSvg = document.getElementById('gunsol'), [gunBox, gunLine, gunCirc] = gunSvg.children;

// a distance for the HUD: nm (km), then ft (m) close in: inside 1.5 nm (2 km)
function distText(m) {
  const metric = settings.units === 'metric', far = metric ? m >= 2000 : m >= 1.5 * 1852;
  if (far) { const v = units.dist(m); return `${v < 10 ? v.toFixed(1) : Math.round(v)}<small>${units.distLabel()}</small>`; }
  const st = metric ? 10 : 50;
  return `${Math.round(units.alt(m) / st) * st}<small>${units.altLabel()}</small>`;
}
// (in front of the camera, tested in its own space: with the reversed depth buffer the projected z no longer says,
// and points behind it would show mirrored in front)
const _vs = new THREE.Vector3(), ahead = (p) => _vs.copy(p).applyMatrix4(camera.matrixWorldInverse).z < -camera.near;
function screenOf(p) { if (!ahead(p)) return null; _p.copy(p).project(camera); return [(_p.x * 0.5 + 0.5) * view.w, (-_p.y * 0.5 + 0.5) * view.h]; }
// a guided bomb's box as drawn: its middle on the screen and half its side in px (null: its middle is behind us)
function boxOnScreen(gb) {
  const c = screenOf(gb.p); if (!c) return null;
  const e = screenOf(_p.set(1, 0, 0).applyQuaternion(camera.quaternion).multiplyScalar(gb.r).add(gb.p));
  return { x: c[0], y: c[1], r: e ? THREE.MathUtils.clamp(Math.hypot(e[0] - c[0], e[1] - c[1]), 14, view.h * 0.45) : 14 };
}
// (the lock uses that very box: how far a point is from its middle, 1 at its edge; undefined with the box out of view)
weapons.S.boxAt = (gb, pos) => {
  const b = boxOnScreen(gb); if (!b || b.x + b.r < 0 || b.x - b.r > view.w || b.y + b.r < 0 || b.y - b.r > view.h) return undefined;
  const q = screenOf(pos); return q ? Math.max(Math.abs(q[0] - b.x), Math.abs(q[1] - b.y)) / b.r : 9;
};
function onScreen(p) { const q = screenOf(p); return !!q && q[0] >= 0 && q[0] <= view.w && q[1] >= 0 && q[1] <= view.h; }
const xray = createXray(document.getElementById('xray'), jet.damage, { ...PART_HP, body: BODY_HP }, renderer, jet.model);
const iasEl = document.getElementById('ias'), gEl = document.getElementById('gload');
function place(el, worldPoint) {
  const vis = ahead(worldPoint);
  _p.copy(worldPoint).project(camera);
  const dis = vis ? '' : 'none'; if (el.style.display !== dis) el.style.display = dis;
  if (vis) el.style.transform = `translate(${(_p.x * 0.5 + 0.5) * view.w}px, ${(-_p.y * 0.5 + 0.5) * view.h}px)`;
}
let gStrain = 0, gTime = 0, breakupT = 0.6;
// a missile coming at us: the screen's edges go red, deeper the closer it is (main.js ring block); a new one brings up
// the flares prompt (its key over Flares, as a 'ready' notice; on touch the FLARE button pulses) for 3 s or until flares go
const mslVig = document.createElement('div'); mslVig.id = 'mslvig'; document.getElementById('hud').appendChild(mslVig);
let mslVigK = -1, flarePromptT = 0, flarePromptId = 0;
const mslSeen = new WeakSet(), _fp = new THREE.Vector3(), _fv = new THREE.Vector3();
// (an enemy missile still a threat: in the air, still after us, and closing; past us, decoyed or lost it's no more)
const mslThreat = (m) => m.owner === 'enemy' && m.t < 1e9 && !!m.target?.player && _fp.subVectors(ac.pos, m.p).dot(_fv.subVectors(m.v, ac.vel)) > 0;
function mslWarn(near) {
  const k = near < Infinity ? THREE.MathUtils.clamp(1.15 - near / 6000, 0.35, 1) : 0, q = Math.round(k * 50) / 50;
  if (q !== mslVigK) { mslVigK = q; mslVig.style.opacity = q.toFixed(2); }
  if (!FEATURES.flares) return;
  // (the flares prompt: up while any missile is still after us and closing, gone once it's past, decoyed or spent)
  flarePromptT = 0;
  for (const m of weapons.S.missiles) {
    if (!mslThreat(m)) continue;
    if (!mslSeen.has(m)) { mslSeen.add(m); flarePromptId++; }
    flarePromptT = 1;
  }
}
// notices: warnings (gear blown back by speed, out of missiles) high in the centre in light red; status (airbrake out,
// gear down) a little below the centre in white; one per row
const notesEl = document.getElementById('notes'), warnsEl = document.getElementById('warns'), hudEl = document.getElementById('hud');
if (warnsEl.parentNode !== hudEl) hudEl.appendChild(warnsEl);
warnsEl.classList.remove('over');
const GEAR_WARN = 300 / 1.94384;   // (m/s indicated: 300 kt)
let lastNotes = '', lastWarns = '', flareCount0 = 0;
warnsEl.addEventListener('pointerdown', e => { const r = e.target.closest('.rdy'); if (!r) return; e.preventDefault(); pickWeapon(+r.dataset.k); });   // (touch: tap a 'ready' notice to pick it)
function notes(dt) {
  // the selected weapon ran dry: back to guns, and say so
  // (the trigger is let go: still holding fire doesn't start the guns, it takes a fresh press)
  if (weapons.S.sel && weapons.S.sel !== 'gun' && OUT_OF[weapons.S.sel] && !inStock(weapons.S.sel) && running && !dead) { weapons.setFiring(false); outWhat = weapons.S.sel; weapons.select(1); outT = 2.5; }
  outT = Math.max(0, outT - dt);
  // reloaded: a weapon that was out has one again
  weapons.S.slots.forEach((kind, i) => {
    if (!READY[kind]) return;
    const has = inStock(kind);
    if (has && hadStock[kind] === false && running && !dead && tutAllow['w' + (i + 1)]) { reloaded = reloaded.filter(r => r.kind !== kind); reloaded.push({ kind, k: i + 1, t: 0, id: ++readyId }); }
    hadStock[kind] = has;
  });
  // (the flares prompt comes first: while it's up the '... ready!' notices wait, their clocks held, and show once it's gone)
  const fpUp = running && !dead && flarePromptT > 0 && weapons.S.flaresLeft > 0;
  if (!fpUp) for (const r of reloaded) r.t += dt;
  reloaded = reloaded.filter(r => r.t < READY_T && weapons.S.sel !== r.kind);
  // warnings: high in the centre, light red, one per row; status: a little below the centre, white, one per row
  const warn = [];
  if (outT > 0) warn.push(OUT_OF[outWhat] || OUT_OF.ir);
  const gearW = ac.gearCmd > 0 && (ac.t.ias || 0) > GEAR_WARN;
  if (gearW) warn.push('Retract landing gear!');   // (down this fast: only a reminder, nothing breaks)
  document.body.classList.toggle('gear-cue', gearW && running && !dead);
  const show = running && !dead, row = (t) => `<div>${t}</div>`;
  const fp = show && fpUp;
  const rdy = show && !fp ? reloaded : [];
  document.body.classList.toggle('flare-cue', fp);
  // (in the flare lesson the prompt goes over its darkness: out of the HUD, on top of the overlay)
  { const up = fp && flt.st === 'msl', home = up ? document.body : hudEl; if (warnsEl.parentNode !== home) { home.appendChild(warnsEl); warnsEl.classList.toggle('over', up); } }
  const fpT = fp;   // (the flares prompt is the one shared by the flare lesson and the game: the same keycap and line)
  const w = show ? warn.join('|') + '#' + rdy.map(r => r.id).join(',') + (fpT ? 'F' + flarePromptId : '') : '';
  if (w !== lastWarns) {   // (rebuilt only when something comes or goes; a notice already up carries on where its fade was)
    warnsEl.innerHTML = show ? (fpT ? `<div class="rdy flr">${isTouchDev ? '' : keyHtml('flare', 'b')}Flares</div>` : '') + warn.map(t => t === 'Retract landing gear!' ? `<div class="flash">${t}</div>${isTouchDev || !primary('gear') ? '' : `<div class="wkey">${keyHtml('gear', 'b')}</div>`}` : row(t)).join('') + rdy.map(r => `<div class="rdy" data-k="${r.k}" style="animation-delay:-${r.t.toFixed(2)}s"><b>${r.k}</b>${READY[r.kind]}</div>`).join('')
      : '';
    lastWarns = w;
  }
  // status: each has its own row (airbrake first, gear below), so one coming or going never moves the other
  const st2 = show ? `${+(ac.airbrakeCmd > 0 && ac.airbrake > 0.05)}${+(ac.gearCmd && ac.gear > 0.05)}` : '00';
  if (st2 !== lastNotes) { notesEl.children[0].style.visibility = st2[0] === '1' ? 'visible' : 'hidden'; notesEl.children[1].style.visibility = st2[1] === '1' ? 'visible' : 'hidden'; lastNotes = st2; }
}
// The player's shadow: each frame their jet alone is drawn white-on-black from the sun into a small texture; the
// terrain darkens wherever that silhouette lands beyond them (softer and fainter the higher they are).
const shadowRT = new THREE.WebGLRenderTarget(256, 256);
const shadowCam = new THREE.OrthographicCamera(-14, 14, 14, -14, 1, 400);
shadowCam.layers.set(5);
const shadowMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
jet.object.traverse(o => { if (o.isMesh && o.material.type !== 'ShaderMaterial') o.layers.enable(5); });
const drawShadow = MODE === 'lobby' ? (fn) => fn() : shadowCopies(jet.object, 5);
const _shadowM = new THREE.Matrix4(), _clr = new THREE.Color();
function playerShadow(time) {
  const U = terrain.uniforms;
  U.uTime.value = time;
  terrain.tick(Math.min(0.1, Math.max(0, time - (terrain.t0 ?? time)))); terrain.t0 = time;
  const h = drawPos.y - terrain.heightAt(drawPos.x, drawPos.z);
  const k = jet.object.visible && !viewer.on ? 0.55 * (1 - THREE.MathUtils.smoothstep(h, 150, 900)) : 0;
  U.uShadowK.value = k;
  if (k <= 0) return;
  shadowCam.position.copy(drawPos).addScaledVector(sunDir, 200); shadowCam.lookAt(drawPos); shadowCam.updateMatrixWorld();
  const prevT = renderer.getRenderTarget(), prevA = renderer.getClearAlpha(); renderer.getClearColor(_clr);
  renderer.setRenderTarget(shadowRT); renderer.setClearColor(0x000000, 1); renderer.clear();
  scene.overrideMaterial = shadowMat; drawShadow(() => renderer.render(scene, shadowCam)); scene.overrideMaterial = null;
  renderer.setRenderTarget(prevT); renderer.setClearColor(_clr, prevA);
  U.uShadow.value = shadowRT.texture;
  U.uShadowMat.value.multiplyMatrices(shadowCam.projectionMatrix, shadowCam.matrixWorldInverse);
  U.uShadowPos.value.copy(drawPos);
  U.uShadowSoft.value = 0.002 + Math.min(h, 900) * 0.000025;
}
const flightHud = createFlightHud(document.getElementById('hud'), { ab: PCFG.afterburner !== 'none' });
const mapHud = createMap(document.getElementById('hud'), terrain);
const ringHud = createRing(document.getElementById('hud'));
// the bases' markers: from afar (fading out inside ~2.5 km, where the base itself is plain to see) a circle with a star
// in the middle, ours in the HUD's colour and theirs red; the circle is its strength, emptying clockwise into grey
// enemy markers (base rings, aircraft labels, ground boxes) go in under the targeting UI: before #aim, so the aim,
// seeker, lock, target box, gun solution and rocket pipper all draw over them
// (markers go in before the tag layer, so every distance readout, on a layer of its own after them all, draws over every
// red marker and box)
const tagLayer = document.createElement('div'); tagLayer.className = 'tags';
document.getElementById('hud').insertBefore(tagLayer, document.getElementById('aim'));
function underAim(el) { tagLayer.parentNode.insertBefore(el, tagLayer); }
// a marker's distance, on the tag layer: placed wherever its marker is (sync after placing it)
function tagFor(cls) { const t = document.createElement('div'); t.className = 'mtag ' + cls; t.innerHTML = '<b></b>'; tagLayer.appendChild(t); t._b = t.firstChild; return t; }
function syncTag(el) { const t = el._tag; if (t.style.transform !== el.style.transform) t.style.transform = el.style.transform; const d = el.hidden ? 'none' : el.style.display; if (t.style.display !== d) t.style.display = d; }
const baseEls = bases.map(b => {
  if (b.convoy) return null;   // (the convoys: their vehicles are boxed, no base marker)
  const el = document.createElement('div');
  el.className = 'bmark' + (b.side === 'foe' ? ' foe' : '');
  el.innerHTML = `<svg viewBox="-20 -20 40 40"><circle class="bg" r="15"/><circle class="hp" r="15" transform="rotate(-90)"/><path class="star" d="${starPath(8.5, 3.6)}"/></svg>`;
  underAim(el);
  el._tag = tagFor('bm'); el._hp = el.querySelector('.hp'); el._k = -1; el._b = el._tag._b; el._txt = '';   // (b: its distance, as on an aircraft's label)
  return el;
});
const PROG0 = MODE === 'mission14' ? 'ships' : null;
// our base's strength, in view in a mission with one of ours (style.css #basehp: centred under the heading tape), but
// for while the base is on screen within 1.5 nm: its ring and star, the ring
// draining toward the point it falls; a hit flashes it white and the part just lost lingers red, then fades back
const HOME = bases.find(b => b.side !== 'foe' && !b.convoy);
// (with no base of ours and a single enemy one to destroy (Missions 2 and 6): that one's strength instead, in red)
const FOE_BASE = (() => { const B = !HOME && GM && !FREE && !GM.airfield && PROG0 !== 'ships' ? bases.filter(b => b.side === 'foe' && !b.convoy) : []; return B.length === 1 ? B[0] : null; })();
const HPB = HOME || FOE_BASE;
const baseHp = HPB ? document.createElement('div') : null;
if (baseHp) {
  baseHp.id = 'basehp'; baseHp.classList.toggle('foe', !HOME);
  baseHp.innerHTML = `<svg viewBox="-20 -20 40 40"><circle class="bg" r="15"/><circle class="lost" r="15" transform="rotate(-90)"/><circle class="hp" r="15" transform="rotate(-90)"/><path class="star" d="${starPath(8.5, 3.6)}"/></svg>`;
  document.getElementById('hud').appendChild(baseHp);
  Object.assign(baseHp, { _hp: baseHp.querySelector('.hp'), _lost: baseHp.querySelector('.lost'), _k: -1, _hi: -1, _hold: 0, _hit: 0, _t: performance.now() });
}
const _bh = new THREE.Vector3();
function baseHpStep() {
  if (!baseHp) return;
  const now = performance.now(), dt = Math.min(0.1, (now - baseHp._t) / 1000); baseHp._t = now;
  // (not while the base itself is on screen and within 1.5 nm: its own marker says it then)
  let near = false;
  if (HPB.centre.distanceTo(ac.pos) < 2778) { _bh.copy(HPB.centre).project(camera); near = _bh.z < 1 && Math.abs(_bh.x) < 1 && Math.abs(_bh.y) < 1; }
  const show = running && !dead && !ending.on && MODE !== 'lobby' && !near && !lessons();   // (nor behind the lessons' lines)
  if (baseHp.hidden !== !show) baseHp.hidden = !show;
  if (!show) return;
  const k = HPB.fallen ? 0 : THREE.MathUtils.clamp(baseShown(HPB), 0, 1), C = 2 * Math.PI * 15;
  if (baseHp._k >= 0 && k < baseHp._k - 1e-4) { baseHp._hit = 0.18; baseHp._hold = 0.5; baseHp._hi = Math.max(baseHp._hi, baseHp._k); }
  if (k > baseHp._k + 1e-4) baseHp._hi = k;   // (back up: a restart)
  if ((baseHp._hold -= dt) <= 0 && baseHp._hi > k) baseHp._hi = Math.max(k, baseHp._hi - Math.max(0.02, baseHp._hi - k) * dt * 2.5);
  baseHp.classList.toggle('hit', (baseHp._hit -= dt) > 0);
  if (Math.abs(k - baseHp._k) > 1e-4) { baseHp._k = k; baseHp._hp.style.strokeDasharray = `${(k * C).toFixed(2)} ${C.toFixed(2)}`; baseHp._hp.style.strokeDashoffset = (-(1 - k) * C).toFixed(2); }
  const hi = Math.max(baseHp._hi, k), L = hi - k;
  baseHp._lost.style.opacity = L > 0.002 ? '1' : '0';
  if (L > 0.002) { baseHp._lost.style.strokeDasharray = `${(L * C).toFixed(2)} ${C.toFixed(2)}`; baseHp._lost.style.strokeDashoffset = (-(1 - hi) * C).toFixed(2); }
}
// progress, for the missions that count something down (style.css #prog: centred under the heading tape, or just right
// of our base's ring when the mission has one): the airfield strike's aircraft down out of all of them, the siege's convoy
// columns destroyed (every tank and howitzer of it down) out of all of them, the three bases' bases fallen out of all
// (and the missions that are won by shooting everything down: the bombers of Mission 1, the fighter sweep, the air battle and the
// airfield's waves: their aircraft down out of all of them)
const lessons = () => !!tutActive() && tut.step !== 'final' && tut.step !== 'off';
const PROG = MODE === 'mission4' ? 'bases' : MODE === 'mission14' ? 'ships' : GM?.airfield ? 'air' : SIEGE_M ? 'convoys' : MODE === 'mission1' && !BASIC ? 'bombers' : SWEEP_M || STEALTH_M || MODE === 'mission6' ? 'air' : MODE === 'mission3' || NIGHT_M ? 'waves' : null;
const prog = PROG ? document.createElement('div') : null;
if (prog) {
  const ICON = {
    // (the lobby's own red silhouettes, public/ui/enemies/: never icons drawn for this)
    air: `<img class="sil" src="ui/enemies/${STEALTH_M ? 'stealth' : 'fighter'}.png" alt="">`,
    bombers: '<img class="sil" src="ui/enemies/bomber.png" alt="">',
    waves: '<img class="sil" src="ui/enemies/attacker.png" alt="">',
    ships: '<img class="sil" src="ui/enemies/destroyer.png" alt="">',
    convoys: '<span class="col">' + ['tank', 'artillery', 'truck'].map(n => `<img class="sil ${n}" src="ui/enemies/${n}.png" alt="">`).join('') + '</span>',
    bases: `<svg viewBox="-20 -20 40 40"><circle r="15" fill="none" stroke-width="3.6"/><path d="${starPath(8.5, 3.6)}"/></svg>`,
  };
  prog.id = 'prog'; prog.classList.toggle('beside', !!HOME);
  prog.innerHTML = `${ICON[PROG]}<span class="n">0</span><span class="of">/0</span>`;
  document.getElementById('hud').appendChild(prog);
  Object.assign(prog, { _n: -1, _t: -1, _pulse: 0, _tm: performance.now(), _num: prog.querySelector('.n'), _of: prog.querySelector('.of') });
}
// the bombers' escort (style.css #escort, under the heading tape): how many of our bombers are left out of all of them (their
// silhouette in our blue), and beside it how far along they are: a bar filling toward the enemy base's ring and star
const escC = ESC ? document.createElement('div') : null;
if (escC) {
  escC.id = 'escort';
  escC.innerHTML = `<i class="bm" style="-webkit-mask-image:url(ui/enemies/bomber.png);mask-image:url(ui/enemies/bomber.png)"></i><span class="n"></span><span class="of"></span><span class="way"><s></s><i class="bm" style="-webkit-mask-image:url(ui/enemies/bomber.png);mask-image:url(ui/enemies/bomber.png)"></i></span><svg viewBox="-20 -20 40 40"><circle r="15" fill="none" stroke-width="3.6"/><path d="${starPath(8.5, 3.6)}"/></svg>`;
  document.getElementById('hud').appendChild(escC);
  Object.assign(escC, { _n: -1, _u: -1, _hit: 0, _num: escC.querySelector('.n'), _of: escC.querySelector('.of'), _s: escC.querySelector('s'), _m: escC.querySelector('.way .bm') });
}
const frEls = [];
function escortStep(dt) {
  if (!escC) return;
  const show = running && !dead && !ending.on;
  if (escC.hidden !== !show) escC.hidden = !show;
  const F = weapons.friends;
  // each bomber: a small blue pointer over it (white for a moment when it's hit), once hurt what's left of it as a short bar
  F.forEach((d, k) => {
    let el = frEls[k];
    if (!el) { el = frEls[k] = document.createElement('div'); el.className = 'mark fr'; el.innerHTML = '<svg width="12" height="8" viewBox="0 0 12 8"><path d="M0 0H12L6 8Z"/></svg><u><s></s></u>'; underAim(el); el._bar = el.querySelector('u'); el._s = el.querySelector('s'); el._k = -1; }
    el.hidden = !show || !d.alive || d.falling;
    if (el.hidden) return;
    place(el, d.obj.position);
    const hot = (weapons.S.simT || 0) - (d.hitT ?? -9) < 0.25; if (el._hot !== hot) { el._hot = hot; el.classList.toggle('hot', hot); }
    const h = Math.max(0, Math.round((d.hp ?? 100) / ESCORT.hp * 50) / 50); if (h !== el._k) { el._k = h; el._bar.style.display = h < 1 ? '' : 'none'; el._s.style.width = h * 100 + '%'; }
  });
  if (!show) return;
  const n = mission.left(), u = Math.round(mission.state.u * 500) / 500;
  if (n !== escC._n) { escC._hit = n < escC._n ? 1.4 : 0; escC._n = n; escC._num.textContent = n; escC._of.textContent = '/' + F.length; }
  escC.classList.toggle('hit', (escC._hit -= dt) > 0 && Math.floor(escC._hit * 7) % 2 === 0);
  if (u !== escC._u) { escC._u = u; escC._s.style.width = escC._m.style.left = u * 100 + '%'; }
}
document.body.classList.toggle('has-top', !!(prog || baseHp || escC));   // (something under the heading tape: the warnings go below it)
// (the siege: a second counter, left of our base's ring, for the raid in the air: there only while one of it is up, its
// attackers down out of all of it; the mission can't be won while it's there)
const raidC = SIEGE_M ? document.createElement('div') : null;
if (raidC) {
  raidC.id = 'prog'; raidC.className = 'raid';
  raidC.innerHTML = '<img class="sil" src="ui/enemies/attacker.png" alt=""><span class="n">0</span><span class="of">/0</span>';
  document.getElementById('hud').appendChild(raidC);
  Object.assign(raidC, { _n: -1, _t: -1, _pulse: 0, _num: raidC.querySelector('.n'), _of: raidC.querySelector('.of') });
}
function progCount() {
  if (mission?.prog && (PROG === 'air' || PROG === 'waves')) return mission.prog();
  if (PROG === 'air' || PROG === 'bombers') { const f = PROG === 'air' && mission?.fighters || weapons.drones; return [f.filter(d => !d.alive || d.falling || d.gone).length, f.length]; }
  if (PROG === 'bases' || PROG === 'ships') { const B = bases.filter(b => b.side === 'foe' && !b.convoy); return [B.filter(b => b.fallen).length, B.length]; }
  // (a column is destroyed once every tank and howitzer of it is down: the items follow the patrols' order)
  const it = mission?.convoy?.items, P = mission?.patrols; if (!it || !P) return [0, 0];
  const off = it.length - P.length, cols = {};
  P.forEach((q, k) => { const c = cols[q.col] ??= { n: 0, up: 0 }; const x = it[off + k]; if (x && (x.type === 'tank' || x.type === 'artillery')) { c.n++; if (x.alive) c.up++; } });
  const all = Object.values(cols); return [all.filter(c => c.up === 0).length, all.length];
}
function progStep() {
  if (!prog) return;
  const now = performance.now(), dt = Math.min(0.1, (now - prog._tm) / 1000); prog._tm = now;
  const show = running && !dead && !ending.on && MODE !== 'lobby' && !lessons();
  if (prog.hidden !== !show) prog.hidden = !show;
  if (!show) return;
  const [n, t] = progCount();
  if (n !== prog._n || t !== prog._t) {
    if (n > prog._n && prog._n >= 0) prog._pulse = 0.5;   // (one more: a white flash)
    prog._n = n; prog._t = t; prog._num.textContent = n; prog._of.textContent = '/' + t;
  }
  prog.classList.toggle('up', (prog._pulse -= dt) > 0);
  if (raidC) {
    const R = mission?.state?.raid, on = !!R;
    if (raidC.hidden !== !on) raidC.hidden = !on;
    if (!on) { raidC._n = -1; return; }
    const n = R.filter(d => !d.alive || d.falling).length, t = R.length;
    if (n !== raidC._n || t !== raidC._t) { if (n > raidC._n && raidC._n >= 0) raidC._pulse = 0.5; raidC._n = n; raidC._t = t; raidC._num.textContent = n; raidC._of.textContent = '/' + t; }
    raidC.classList.toggle('up', (raidC._pulse -= dt) > 0);
  }
}
// a base's strength as its ring shows it (the mission's own reading: empty at the point it falls); where it falls
function baseShown(b) { return mission?.shown ? mission.shown(b) : b.frac(); }
function baseLost(b) { return b.side === 'foe' ? GM?.lost ?? 0 : DEF ? DM.lost : BOMBING.lost; }
function starPath(R, r) { let d = ''; for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, q = i % 2 ? r : R; d += `${i ? 'L' : 'M'}${(Math.cos(a) * q).toFixed(2)} ${(Math.sin(a) * q).toFixed(2)}`; } return d + 'Z'; }
const _bm = new THREE.Vector3(), BMARK = { lo: 60, hi: 200, max: 1.15 };   // (base markers: the lowest and highest they float over the base (m), their biggest)
const gboxEls = [], _gb = new THREE.Vector3();   // (ground targets' boxes: hud below)
function baseMarks() {
  baseHpStep(); progStep();
  bases.forEach((b, i) => {
    const el = baseEls[i]; if (!el) return;
    // (fallen: everything of it left goes up, base.js fall, and its marker goes)
    if (!b.fallen && b.frac() <= baseLost(b)) b.fall();
    const show = running && !dead && !ending.on && !b.fallen && !(b.side !== 'foe' && TUT_MODE && tutActive());   // (ours not during Mission 1's lessons, as its pointer)
    // always shown, floating over the base at our own height (so flying low it sits on the horizon, clear of the targets),
    // never lower than BMARK.lo over the base nor higher than BMARK.hi
    _bm.copy(b.centre).setY(b.centre.y + THREE.MathUtils.clamp(ac.pos.y - b.centre.y, BMARK.lo, BMARK.hi));
    const dist = _bm.distanceTo(ac.pos);
    if (!show) { el.style.display = 'none'; syncTag(el); return; }
    place(el, _bm); syncTag(el);
    // (smaller the further it is: ~0.85x from ~7 km out, growing as it nears up to BMARK.max)
    const sc = THREE.MathUtils.clamp(Math.sqrt(5000 / dist), 0.85, BMARK.max).toFixed(2);
    if (el._sc !== sc) { el._sc = sc; el.style.setProperty('--bs', sc); el._tag.style.setProperty('--bs', sc); }
    // (its distance only while the base is in sight: none for one behind a mountain; looked at again every ~0.3 s)
    const now = performance.now();
    if (!(now < el._losT)) { el._losT = now + 250 + Math.random() * 150; _gb.copy(b.centre).y += 12; el._los = weapons.clearLine(_gb, camera.position); }
    const txt = el._los ? distText(b.centre.distanceTo(ac.pos)) : ''; if (txt !== el._txt) { el._b.innerHTML = txt; el._txt = txt; }
    const k = baseShown(b), C = 2 * Math.PI * 15;
    if (Math.abs(k - el._k) > 1e-3) { el._k = k; el._hp.style.strokeDasharray = `${(k * C).toFixed(2)} ${C.toFixed(2)}`; el._hp.style.strokeDashoffset = (-(1 - k) * C).toFixed(2); }
  });
}
// the controls guide (PC): bottom left, a keycap and a word for what's handy in flight: Gear (only below where Retract
// landing gear! shows), Flare, Airbrake; under them, small, the key that hides it (hidden: only that, saying show);
// the keys are the player's bindings, redrawn when they change
const guideEl = document.createElement('div');
guideEl.id = 'guide'; guideEl.hidden = isTouchDev || MODE === 'lobby';
document.getElementById('hud').appendChild(guideEl);
let guideGear = null;
// the flares (PC): a box of their own left of the weapon panel, their key above it (as the weapons' keys are), Flares and the count in it; out of them, it goes dark and
// fills up with white from the bottom as they reload
const flareBox = document.createElement('div');
flareBox.id = 'flarebox'; flareBox.hidden = isTouchDev || MODE === 'lobby' || !FEATURES.flares;
flareBox.innerHTML = '<kbd></kbd><div class="bx"><i class="fill"></i><span>Flares</span><b></b></div>';
document.getElementById('hud').appendChild(flareBox);
const flareFillEl = flareBox.querySelector('.fill'), flareKey = flareBox.querySelector('kbd'), flareN = flareBox.querySelector('b');
let flareShown = '';
function flareHud() {
  if (flareBox.hidden) return;
  const W = weapons.S, n = W.flaresLeft ?? 0, f = n ? 0 : W.flareFill || 0, k = `${n}|${f.toFixed(3)}`;
  if (k === flareShown) return; flareShown = k;
  flareN.textContent = n; flareBox.classList.toggle('empty', !n); flareFillEl.style.height = `${(f * 100).toFixed(1)}%`;
}
function flarePlace() {   // (just left of the weapon panel, whatever its width)
  const a = document.getElementById('arms'); if (!a || flareBox.hidden) return;
  const r = a.getBoundingClientRect(), hk = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hk')) || 1;
  flareBox.style.right = `${(view.w - r.left) / hk + 14}px`;
}
addEventListener('resize', () => requestAnimationFrame(flarePlace));
function guideDraw() {
  flareKey.innerHTML = keyIn('flare');
  const cap = (id) => keyHtml(id) || '<kbd class="none">–</kbd>';
  const off = settings.guide === false;
  guideEl.classList.toggle('off', off);
  guideEl.innerHTML = (off ? '' : `<div class="g gear">${cap('gear')}<span>Gear</span></div><div class="g">${cap('airbrake')}<span>Airbrake</span></div>`)
    + `<div class="h">${cap('guide')}<span>to ${off ? 'show' : 'hide'} control guide</span></div>`;
  guideGear = guideEl.querySelector('.gear');
  // (and under the minimap the key that opens the big map)
  const mm = document.getElementById('minimap'); let mk = mm?.querySelector('.mk');
  if (mm && !mk && !guideEl.hidden) { mk = Object.assign(document.createElement('div'), { className: 'mk' }); mm.append(mk); }
  if (mk) { mk.hidden = off; mk.innerHTML = `${cap('map')}<span>Map</span>`; }
}
// an action's key as the bindings have it now, for a keycap: its name on the player's keyboard, or a picture of the mouse button
function keyIn(id) { const c = primary(id), i = mouseIcon(c); return i ? ICONS[i] : c ? escapeHtml(keyLabel(c)) : ''; }
function keyHtml(id, tag = 'kbd') { const k = keyIn(id); return k && `<${tag}>${k}</${tag}>`; }
function escapeHtml(t) { return String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
guideDraw();
onBindings(() => { guideDraw(); lastWarns = ''; });
function guideHud() {
  skipStep();
  if (guideEl.hidden) return;
  guideEl.style.display = running && !dead && !ending.on ? '' : 'none';
  if (guideGear) { const on = (ac.t.ias || 0) <= GEAR_WARN; if (guideGear.hidden === on) guideGear.hidden = !on; }
}
function hud(dt = 1 / 60) {
  notes(dt); escortStep(dt);
  if (bannerT > 0 && (bannerT -= dt) <= 0) hideBanner();
  if (mission) mapHud.setArea(mission.area);
  mapHud.setBases(bases, (b) => baseShown(b));
  if (running && !dead) { flightHud(ac, camera, rig); mapHud(ac, ESC ? weapons.drones.concat(weapons.friends) : weapons.drones, weapons.S.bombs.length || weapons.S.foeBombs?.length || weapons.S.rocketsInFlight?.length ? weapons.S.missiles.concat(weapons.S.bombs.map(b => ({ p: b.obj.position, v: b.v, owner: 'player', bomb: true })), (weapons.S.foeBombs || []).map(b => ({ p: b.p, v: b.v, owner: 'enemy', bomb: true })), (weapons.S.rocketsInFlight || []).map(r => ({ p: r.p, v: r.v, owner: r.foe ? 'enemy' : 'player', rocket: true }))) : weapons.S.missiles); /* (falling bombs, ours white and the enemy's red, as shorter, fatter lines; rockets as small thin ones) */ touchUi?.setPct(flightHud.pct, flightHud.ab); }
  const D = CAMERA.aimDistance;
  place(aimEl, _p.copy(camera.position).addScaledVector(rig.fwd, D));
  aimEl.style.opacity = manual ? 0.25 : weapons.S.sel === 'gun' ? 0.45 : 1;   // (guns: the gun cross is what aims, the steering circle steps back)
  place(noseEl, _n.set(0, 0, 1).applyQuaternion(drawQuat).multiplyScalar(D).add(drawPos));
  if (ac.t.speed > 5) place(fpvEl, _n.copy(ac.vel).normalize().multiplyScalar(D).add(drawPos));
  {   // the flight path marker fades out as it closes on the gun cross, gone a little before they would overlap
    const a = screenOf(_n.copy(ac.vel).normalize().multiplyScalar(D).add(drawPos)), b = screenOf(_p.set(0, 0, 1).applyQuaternion(drawQuat).multiplyScalar(D).add(drawPos));
    const k = a && b ? THREE.MathUtils.smoothstep(Math.hypot(a[0] - b[0], a[1] - b[1]), 26, 70) : 1;
    const o = k.toFixed(2); if (fpvEl.style.opacity !== o) fpvEl.style.opacity = o;
  }
  // weapons HUD
  const W = weapons.S, msl = isMsl(W.sel);
  noseEl.style.visibility = msl ? 'hidden' : '';
  // rockets (and bombs later): while the impact pipper shows, the nose cross fades out (the pipper is what aims)
  { const o = (W.sel === 'rocket' || W.sel === 'bomb') && W.rocketPip ? '0' : '1'; if (noseEl.style.opacity !== o) noseEl.style.opacity = o; }
  seekerEl.hidden = lockEl.hidden = !msl;
  if (msl) {
    const gb = W.sel === 'bomb' && W.guided ? W.gbox : null;   // (a guided bomb: the box sits where it would fall, as big as the ground it can still reach)
    const nosePt = gb ? _n.copy(gb.p) : W.seekDir && jet.helmet ? _n.copy(W.seekDir).multiplyScalar(D).add(drawPos) : _n.set(0, 0, 1).applyQuaternion(drawQuat).multiplyScalar(D).add(drawPos);   // (a helmet sight: where the seeker looks, not the nose)
    seekerEl.style.visibility = W.sel === 'bomb' && W.guided && !gb ? 'hidden' : '';
    place(seekerEl, nosePt);
    let r = Math.tan(W.seekerFov / 2 * Math.PI / 180) / Math.tan(camera.fov / 2 * Math.PI / 180) * view.h / 2;
    if (gb) r = boxOnScreen(gb)?.r ?? 14;
    seekerEl.style.width = seekerEl.style.height = `${2 * r}px`; seekerEl.style.margin = `${-r}px 0 0 ${-r}px`;
    const tracking = W.seeker && !W.locked;
    // the lock circle slides from the middle of the seeker onto the target as the lock builds (S.lock / lockTime)
    const ns = screenOf(nosePt), ts = W.seeker ? screenOf(W.seeker.obj.position) : null;
    const k = W.seeker ? THREE.MathUtils.smoothstep(Math.min(W.lock / W.lockTime, 1), 0, 1) : 0;
    const at = ns && ts ? [ns[0] + (ts[0] - ns[0]) * k, ns[1] + (ts[1] - ns[1]) * k] : ns;
    if (at) { lockEl.style.display = ''; lockEl.style.transform = `translate(${at[0]}px, ${at[1]}px)`; } else lockEl.style.display = 'none';

    // searching: both circles flash white / red; locked: both solid red
    const st = W.locked ? 'locked' : tracking ? (performance.now() % 250 < 125 ? 'flashW' : 'flashR') : '';
    // (a ground weapon (ground missiles, guided bombs): [ ] brackets for the seeker and a diamond for the lock, the same colours)
    const gnd = W.sel === 'agm' || (W.sel === 'bomb' && W.guided) ? ' ground' : '';
    lockEl.className = st + gnd; seekerEl.className = st + gnd;
  }
  // enemies: what kind of aircraft it is above each. The distance under that only on a few: the nearest enemy, the
  // one nearest the middle of the screen, and the gun or missile target (nm, then ft inside 1.5 nm; km, then m inside 2 km, like missiles)
  let nearD = null, nearM = Infinity, midD = null, midPx = Infinity;
  for (const d of weapons.drones) {
    if (!d.alive || d.falling || d.hidden || fltHides(d)) continue;
    const m = d.pos.distanceTo(ac.pos); if (m < nearM) { nearM = m; nearD = d; }
    const q = screenOf(d.obj.position);
    if (q && q[0] >= 0 && q[0] <= view.w && q[1] >= 0 && q[1] <= view.h) {
      const px = Math.hypot(q[0] - view.w / 2, q[1] - view.h / 2); if (px < midPx) { midPx = px; midD = d; }
    }
  }
  weapons.drones.forEach((d, k) => {
    let el = tgtEls[k];
    if (!el) {
      el = tgtEls[k] = document.createElement('div');
      el.className = 'mark'; el.innerHTML = '<i></i><s class="gb"></s>'; el._gb = el.lastChild;   // (gb: on the ground, a ground target's box)
      el.firstChild.textContent = d.def.label || 'Fighter';
      underAim(el);
      el._tag = tagFor('m'); el._b = el._tag._b; el._txt = '';
    }
    el.hidden = !d.alive || d.falling || !running || d.hidden || fltHides(d);
    if (el.hidden) { syncTag(el); return; }
    place(el, d.obj.position); syncTag(el);
    const sel = (W.sel === 'gun' && d === W.target) || (msl && d === W.seeker);   // (a selected target always shows it)
    const now = performance.now();   // (and only while it's in sight: none behind a mountain)
    if (!(now < el._losT)) { el._losT = now + 250 + Math.random() * 150; el._los = weapons.clearLine(d.pos, camera.position); }
    const txt = el._los && (d === nearD || d === midD || sel) ? distText(d.pos.distanceTo(ac.pos)) : '';
    if (txt !== el._txt) { el._b.innerHTML = txt; el._txt = txt; }
    const quiet = !!d.parked && !(d === nearD || d === midD || sel);
    el.classList.toggle('quiet', quiet);   // (an airfield's parked jets: the type word only on the nearest, the one by the middle and the target, not ten in a heap)
    el.classList.toggle('sel', d === W.target);
    if (el._faint !== !!d.faint) { el._faint = !!d.faint; el.classList.toggle('faint', el._faint); el._tag.classList.toggle('faint', el._faint); }
    // (on the ground (parked, or on its take-off run): the ground targets' red box round it, as big as theirs at that
    // distance; the gun or missile picking it shows the air target's box instead)
    const gnd = !!d.parked || d.fs?.mode === 'roll', gbOn = gnd && d !== W.target && !(msl && d === W.seeker);
    if (el._gbOn !== gbOn) { el._gbOn = gbOn; el._gb.hidden = !gbOn; }
    if (gbOn) { const s2 = Math.round(THREE.MathUtils.clamp(11 * 1400 / Math.max(1, d.pos.distanceTo(camera.position)), 12, 56));
      if (el._gs !== s2) { el._gs = s2; Object.assign(el._gb.style, { width: s2 + 'px', height: s2 + 'px', left: -s2 / 2 + 'px', top: -s2 / 2 + 'px' }); } }
  });
  // ground targets (an enemy base's buildings, vehicles and guns, the convoys): a red box on each still standing, at
  // any distance, unless the ground hides it (looked at again every ~0.3 s each, in turn); bigger the closer
  {
    let n = 0, cNear = null, cMid = null, cNd = Infinity, cMd = Infinity;   // (a convoy's vehicles: the one nearest us and the one nearest the screen's middle carry a distance)
    const now = performance.now(), cx0 = view.w / 2, cy0 = view.h / 2;
    if (running && !dead && !ending.on) for (const b of bases) {
      const ours = b.side !== 'foe';   // (ours: only our anti-aircraft guns, boxed in blue)
      // (a ship far off: its boxes would only pile up: just its next vital part's, until we're near)
      const farShip = b.ship && b.centre.distanceToSquared(camera.position) > 3800 * 3800 ? b.items.find(it => it.alive && it.vital) : null, clear = b.ship && !farShip;
      for (const it of b.items) {
        it.seen = false; if (b.ship && (b.fallen || (!clear && it !== farShip))) continue;
        if (!it.alive || it.hard || n >= 150 || ((ours || b.noBox) && it.type !== 'spaag')) continue;   // (noBox: the enemy airfield, only its guns boxed: they shoot at us, but the mission doesn't need them)
        const q = screenOf(it.pos); if (!q || q[0] < -20 || q[1] < -20 || q[0] > view.w + 20 || q[1] > view.h + 20) continue;
        if (!(now < it.losT)) { it.losT = now + 250 + Math.random() * 150; _gb.copy(it.pos).y += Math.min(it.r * 0.5, 4); it.los = weapons.clearLine(_gb, camera.position); }
        if (!it.los) continue;
        it.seen = true;
        // (one lying almost wholly over another that's up already isn't drawn as well: past 85 % of it, back once under 65 %;
        // never the target, a ship's vital part or a convoy's vehicle. Aircraft always keep theirs)
        const bs = Math.round(THREE.MathUtils.clamp(it.r * 1400 / Math.max(1, it.pos.distanceTo(camera.position)), 12, 56));
        let over = false;
        if (!it.vital && !b.marked && it !== W.seeker && it !== W.target) for (let k = 0; k < n && !over; k++) {
          const o = gboxEls[k], w = Math.min(q[0] + bs / 2, o._x + o._s / 2) - Math.max(q[0] - bs / 2, o._x - o._s / 2), h = Math.min(q[1] + bs / 2, o._y + o._s / 2) - Math.max(q[1] - bs / 2, o._y - o._s / 2);
          if (w > 0 && h > 0 && w * h > (it.under ? 0.65 : 0.85) * Math.max(bs, o._s) ** 2) over = true;
        }
        it.under = over; if (over) continue;
        let el = gboxEls[n];
        if (!el) { el = gboxEls[n] = document.createElement('div'); el.className = 'gbox'; underAim(el); }
        if (el._f !== ours) { el._f = ours; el.classList.toggle('friend', ours); }
        if (el._v !== !!it.vital) { el._v = !!it.vital; el.classList.toggle('vital', el._v); }   // (a ship's magazine, engine, bridge: what sinks it)
        el.hidden = false; el.style.transform = `translate(${q[0].toFixed(1)}px, ${q[1].toFixed(1)}px)`;
        const s2 = bs; el._x = q[0]; el._y = q[1];
        if (el._s !== s2) { el._s = s2; el.style.width = el.style.height = s2 + 'px'; el.style.margin = `${-s2 / 2}px 0 0 ${-s2 / 2}px`; if (el._tag) el._b.style.top = `${-s2 / 2 - 13}px`; }
        el._it = b.marked ? it : null;   // (distances only on convoys the mission is about: the siege's, the lessons' targets)
        if (b.marked) { const dd = it.pos.distanceToSquared(ac.pos), dm = (q[0] - cx0) ** 2 + (q[1] - cy0) ** 2; if (dd < cNd) { cNd = dd; cNear = it; } if (dm < cMd) { cMd = dm; cMid = it; } }
        n++;
      }
    }
    for (let i = n; i < gboxEls.length; i++) if (!gboxEls[i].hidden) gboxEls[i].hidden = true;
    for (const el of gboxEls) {
      const it = el.hidden ? null : el._it, txt = it && (it === cNear || it === cMid) ? distText(it.pos.distanceTo(ac.pos)) : '';
      if (txt && !el._tag) { el._tag = tagFor('m'); el._b = el._tag._b; el._txt = ''; el._b.style.top = `${-(el._s || 20) / 2 - 13}px`; }
      if (!el._tag) continue;
      if (txt !== el._txt) { el._b.innerHTML = txt; el._txt = txt; }
      syncTag(el); if (!txt && el._tag.style.display !== 'none') el._tag.style.display = 'none';
    }
  }
const ENGAGED = new Set(['attack', 'loop', 'extend', 'break', 'wide']);   // (an enemy fighter's modes that count as engaging us)
  // the ring round the reticle: a pointer toward the nearest enemy, only while no enemy at all is on screen
  {
    let near = null, nd = Infinity, seen = false;
    if (running && !dead) for (const d of weapons.drones) {
      if (!d.alive || d.falling || d.hidden || fltHides(d)) continue;
      const q = screenOf(d.obj.position);
      if (q && q[0] >= 0 && q[0] <= view.w && q[1] >= 0 && q[1] <= view.h) { seen = true; break; }
      const dd = d.pos.distanceToSquared(ac.pos); if (dd < nd) { nd = dd; near = d; }
    }
    const items = [];
    // (the air-to-ground lessons: the pointer goes to their targets instead, whenever the nearest is off screen)
    const agIt = AGT && !tutFinished && running && !dead ? agTarget() : null;
    if (agIt) {
      const q = screenOf(agIt.pos);
      if (!(q && q[0] >= 0 && q[0] <= view.w && q[1] >= 0 && q[1] <= view.h)) items.push({ pos: agIt.pos, kind: 'foe', type: GROUND_WORD[agIt.type] || '', dist: distText(agIt.pos.distanceTo(ac.pos)) });
    }
    // the enemy fighter engaging us (on the attack within 6 km), off screen and nearest us: a pointer with a
    // steady warning triangle; the plain pointer to the nearest enemy then isn't needed for one of them
    const eng = [];
    if (running && !dead && !ending.on) for (const d of weapons.drones) {
      if (!d.alive || d.falling || d.hidden || !d.fs || !ENGAGED.has(d.fs.mode) || fltHides(d)) continue;
      const dd = d.pos.distanceTo(ac.pos); if (dd > 6000) continue;
      const q = screenOf(d.obj.position);
      if (!(q && q[0] >= 0 && q[0] <= view.w && q[1] >= 0 && q[1] <= view.h)) eng.push([d, dd]);
    }
    eng.sort((a, b) => a[1] - b[1]).splice(1);   // (only the one nearest us)
    for (const [d, dd] of eng) items.push({ pos: d.obj.position, kind: 'atk', warn: true, type: d.def.label || 'Fighter', dist: distText(dd), faint: d.faint });
    if (!agIt && near && !seen && !eng.some(([d]) => d === near)) {
      items.push({ pos: near.obj.position, kind: 'foe', type: near.def.label || 'Fighter', dist: distText(Math.sqrt(nd)), faint: near.faint });
    }
    // our base, and the nearest enemy base still standing, whenever its marker is off screen: a pointer with a star
    if (running && !dead && !ending.on) {
      let ours = null, foe = null, fd = Infinity;
      for (const b of bases) {
        if (b.convoy) continue;
        if (b.side !== 'foe') { if (!(TUT_MODE && tutActive())) ours ??= b; continue; }   // (Mission 1's lessons: no pointer to our base until they're over)
        if (b.fallen || b.frac() <= (GM?.lost ?? 0)) continue;
        const dd = b.centre.distanceToSquared(ac.pos); if (dd < fd) { fd = dd; foe = b; }
      }
      if (ESC) {   // (the escort: our bombers' formation instead, blue, whenever none of them is on screen; and whoever is on one of them)
        foe = null; const F = weapons.friends.filter(d => d.alive && !d.falling);
        if (F.length && !F.some(d => onScreen(d.obj.position))) items.push({ pos: F[0].obj.position, kind: 'friend', type: '', dist: distText(F[0].pos.distanceTo(ac.pos)) });
        let worst = null, wd = 3500;
        for (const d of weapons.drones) if (d.alive && !d.falling && !d.hidden && d.fs?.mode === 'raid' && d.prey) { const r = d.prey.pos.distanceTo(d.pos); if (r < wd) { wd = r; worst = d; } }
        if (worst && !onScreen(worst.obj.position)) { const at = items.findIndex(i => i.pos === worst.obj.position); if (at >= 0) items.splice(at, 1); items.push({ pos: worst.obj.position, kind: 'atk', warn: true, type: worst.def.label || 'Fighter', dist: distText(worst.pos.distanceTo(ac.pos)) }); }
      }
      for (const [b, kind] of [[ours, 'friend'], [foe, 'foebase']]) {
        if (!b) continue;
        const at = b.centre.clone().setY(b.centre.y + THREE.MathUtils.clamp(ac.pos.y - b.centre.y, BMARK.lo, BMARK.hi));
        const q = screenOf(at);
        if (q && q[0] >= 0 && q[0] <= view.w && q[1] >= 0 && q[1] <= view.h) continue;
        items.push({ pos: at, kind, star: true, frac: baseShown(b), type: '', dist: distText(at.distanceTo(ac.pos)) });
      }
    }
    // whoever is attacking our base (bombers and attackers within ~10 km of it and closing, or over it; convoy guns
    // shelling it): a pointer each (the two nearest the base), an arrow flashing red and white with a warning triangle
    // by it flashing the other way, the type and distance
    if (running && !dead && !ending.on) {
      const home = bases.find(b => b.side !== 'foe' && !b.convoy && !b.fallen);
      if (home) {
        const C = home.centre, atk = [];
        for (const d of weapons.drones) {
          if (!d.alive || d.falling || d.hidden) continue;
          const role = d.obj.userData.role || (d.def.label === 'Bomber' ? 'bomber' : d.def.label === 'Attacker' ? 'attacker' : '');
          if (role !== 'bomber' && role !== 'attacker') continue;
          const dx = C.x - d.pos.x, dz = C.z - d.pos.z, L = Math.hypot(dx, dz);
          if (L < 2500 || (L < 10000 && (d.vel.x * dx + d.vel.z * dz) / L > 30)) atk.push([d.obj.position, L, d.def.label || 'Bomber']);
        }
        for (const b of bases) if (b.convoy) for (const it of b.items) if (it.alive && it.shelling) atk.push([it.pos, Math.hypot(C.x - it.pos.x, C.z - it.pos.z), GROUND_WORD[it.type] || '']);
        // (only those off screen: one in view needs no pointer)
        // (only the one nearest the base; one that's also the aggroed fighter nearest us is already pointed at: no second pointer)
        for (const [pos, , type] of atk.sort((a, b) => a[1] - b[1]).slice(0, 1)) if (!onScreen(pos) && !items.some(i => i.pos === pos)) items.push({ pos, kind: 'atk', warn: true, type, dist: distText(pos.distanceTo(ac.pos)) });
      }
    }
    // missiles coming at us: a triangle each on the ring toward it, over everything else on it, flashing between red and
    // white (faster the closer), MSL and its distance by it (the nearest three)
    let mslNear = Infinity;
    if (running && !dead && !fltOn()) {
      const inc = weapons.S.missiles.filter(mslThreat).map(m => [m, m.p.distanceTo(ac.pos)]).sort((a, b) => a[1] - b[1]).slice(0, 3);
      const now = performance.now() / 1000;
      for (const [m, dd] of inc) {
        const per = THREE.MathUtils.clamp(dd / 5000, 0.07, 0.45), on = Math.floor(now / per) % 2 === 0;
        items.push({ pos: m.p, kind: on ? 'msl hot' : 'msl', warn: true, type: 'MSL', dist: distText(dd) });   // (on screen too: the small ring always points at it)
        mslNear = Math.min(mslNear, dd);
      }
    }
    mslWarn(mslNear);
    // (round the reticle; with the view turned to a target it stays in the middle of the screen, eased by rig.trackK)
    const rc = screenOf(_n.copy(camera.position).addScaledVector(rig.fwd, D)), tk = rig.trackK || 0;
    ringHud(rc && tk > 0.001 ? [rc[0] + (view.w / 2 - rc[0]) * tk, rc[1] + (view.h / 2 - rc[1]) * tk] : tk > 0.5 ? [view.w / 2, view.h / 2] : rc, items, camera);
  }
  // missiles in flight: MSL on each (ours white, or green with the green HUD; the enemy's red), the enemy's with their
  // distance above
  // (nm, then ft inside 1.5 nm; km, then m inside 2 km)
  {
    const ms = weapons.S.missiles;
    for (let k = 0; k < Math.max(ms.length, mslEls.length); k++) {
      let el = mslEls[k];
      if (!el) { el = mslEls[k] = document.createElement('div'); el.className = 'mmark'; el.innerHTML = '<b></b><u>MSL</u>'; el._b = el.firstChild; el._txt = ''; tgtEl.parentNode.appendChild(el); }
      const m = ms[k];
      if (!m || !running || m.t >= 1e9 || (m.owner !== 'player' && fltOn())) { el.style.display = 'none'; continue; }
      // (the enemy's: while it's still after us a warning triangle with the ! cut out, flashing red / white as the ring's
      // pointer does; once it has passed or lost us (or been decoyed), or if it was never after us, it stays in the air as
      // its distance alone, never flashing)
      const warn = m.owner !== 'player' && mslThreat(m), kind = m.owner + (warn ? '!' : '');
      if (el._kind !== kind) {
        el._kind = kind; el.classList.toggle('foe', m.owner !== 'player');
        el.lastChild.innerHTML = warn ? '<svg class="wt" width="16" height="15" viewBox="0 0 26 24"><path fill-rule="evenodd" d="M13 1.5 L25 22.5 H1 Z M11.6 8 H14.4 V15.5 H11.6 Z M11.6 17.2 H14.4 V20 H11.6 Z"/></svg>' : m.owner === 'player' ? 'MSL' : '';   // (an enemy missile that isn't after us, or has been decoyed: just its distance)
        if (!warn) { el._hot = false; el.classList.remove('hot'); }
      }
      if (warn) { const per = THREE.MathUtils.clamp(m.p.distanceTo(ac.pos) / 5000, 0.07, 0.45), hot = Math.floor(performance.now() / 1000 / per) % 2 === 0; if (el._hot !== hot) { el._hot = hot; el.classList.toggle('hot', hot); } }
      // ours: none while the motor burns (the smoke trail shows where it is), fading in as the trail ends; the enemy's:
      // a moment after launch, fading in over half a second
      const burnout = 0.12 + (m.motor ?? WEAPONS.motorTime);
      const op = m.owner === 'player' ? THREE.MathUtils.clamp((m.t - burnout + 1.1) / 0.6, 0, 1) : THREE.MathUtils.clamp((m.t - 0.2) / 0.5, 0, 1);
      el.style.opacity = op.toFixed(2);
      place(el, m.p);
      if (m.owner === 'player') { if (el._txt) { el._b.innerHTML = ''; el._txt = ''; } continue; }   // (ours: no distance)
      const txt = distText(m.p.distanceTo(ac.pos));
      if (txt !== el._txt) { el._b.innerHTML = txt; el._txt = txt; }
    }
  }
  // gun-solution target: the enemy nearest the reticle on screen, weighted toward ones in gun range, and sticky:
  // the current target is kept while it stays near the reticle, so sweeping past other planes mid-fight doesn't steal it.
  // A new one takes over only if it is clearly better for a moment. Nothing is chosen through terrain.
  // Planes inside gun range are strongly preferred, so a close fight isn't lost to a far-off plane that happens
  // to sit a little nearer the centre.
  {
    const c = screenOf(_p.copy(camera.position).addScaledVector(rig.fwd, CAMERA.aimDistance));
    const score = (d) => {
      if (!d || !d.alive || d.falling || d.hidden || !weapons.clearLine(ac.pos, d.pos)) return Infinity;
      const q = screenOf(d.obj.position);
      if (!q || q[0] < 0 || q[0] > view.w || q[1] < 0 || q[1] > view.h) return Infinity;
      const px = Math.hypot(q[0] - c[0], q[1] - c[1]), km = d.pos.distanceTo(ac.pos) / 1000;
      const inGun = km * 1000 <= WEAPONS.gunRange;
      // near the reticle and close by wins; inside gun range counts as twice as near the reticle (a strong
      // preference, but a far plane put right under the reticle still takes over from a close one off to the side)
      return (px + 25) * (1 + km / 1.5) * (inGun ? 0.5 : 1);
    };
    let best = null, bestS = Infinity;
    if (c) for (const d of weapons.drones) { const sc = score(d); if (sc < bestS) { bestS = sc; best = d; } }
    const cur = W.target, curS = c ? score(cur) : Infinity;
    const pick = W.pointed && c && weapons.drones.includes(W.pointed) && isFinite(score(W.pointed)) ? W.pointed : null;
    if (pick) { W.target = pick; tgtSwitch = 0; }                             // the cursor held on it: that one, whatever is nearer (weapons.js pointing)
    else if (!isFinite(curS)) { W.target = best; tgtSwitch = 0; }            // current gone, hidden or off screen
    else if (best && best !== cur && bestS < curS * 0.6) {                    // clearly better...
      tgtSwitch += dt;
      if (tgtSwitch > 0.35) { W.target = best; tgtSwitch = 0; }               // ...for a moment, not a sweep past
    } else tgtSwitch = 0;
  }
  // gun solution: square on the selected enemy, a line, and the lead circle, drawn as one SVG shape so they always join
  // guns selected: the box shows at any range; another weapon selected: only once the target is inside gun range
  const showSel = W.target && running && W.target.alive && !W.target.falling && (W.sel === 'gun' || (msl && W.target.pos.distanceTo(ac.pos) <= WEAPONS.gunRange));
  const a = showSel ? screenOf(W.target.obj.position) : null;
  const b = showSel && W.lead && W.target.pos.distanceTo(ac.pos) <= WEAPONS.gunRange ? screenOf(W.lead) : null;
  gunSvg.style.display = a ? '' : 'none';
  if (a) {
    const H = 11, R = 6.5;                                 // square half size, circle radius (px)
    gunBox.setAttribute('x', a[0] - H); gunBox.setAttribute('y', a[1] - H);
    gunCirc.style.display = gunLine.style.display = b ? '' : 'none';
    if (b) {
      gunCirc.setAttribute('cx', b[0]); gunCirc.setAttribute('cy', b[1]);
      const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
      const from = H / Math.max(Math.abs(ux), Math.abs(uy), 1e-3);
      const show = len > from + R + 1;
      gunLine.style.display = show ? '' : 'none';
      if (show) {
        gunLine.setAttribute('x1', a[0] + ux * from); gunLine.setAttribute('y1', a[1] + uy * from);
        gunLine.setAttribute('x2', b[0] - ux * R); gunLine.setAttribute('y2', b[1] - uy * R);
      }
      const onTarget = _n.subVectors(W.lead, camera.position).normalize().angleTo(rig.fwd) < 0.012;
      gunCirc.setAttribute('fill', onTarget ? 'rgba(255,85,65,0.35)' : 'none');
    }
  }
  // rockets: the impact pipper where they'd land
  const rp = running && !dead && (W.sel === 'rocket' || W.sel === 'bomb') && W.rocketPip ? screenOf(W.rocketPip) : null;
  rpipEl.style.display = rp ? '' : 'none';
  if (rp) { rpipEl.style.transform = `translate(${rp[0]}px, ${rp[1]}px)`; rpipEl.classList.toggle('far', W.sel === 'rocket' && !!W.rocketFar); }   // (rockets: past their reach, dim)
  xray();
  armsHud(W.selected, W.stocks, msl && W.locked, W.rockets, W.reloadK);
  if (touchUi) {                                         // the gear button: only when slow or low (or already down)
    const agl = ac.pos.y - terrain.heightAt(ac.pos.x, ac.pos.z);
    touchUi.setGear(running && !dead && tutAllow.gear && (ac.t.ias * 1.944 < 250 || agl < 300 || ac.gearCmd > 0), ac.gearCmd > 0);
    touchUi.setLocked(msl && W.locked);
    touchUi.setWeapon(W.selected ? W.sel : 0, W.sel === 'heavy' && jet.mslSet !== 'east' ? 'slim' : jet.bombType);
    touchUi.setFlares(W.flaresLeft ?? 0, W.flareFill || 0);
  }
  baseMarks();
  guideHud(); flareHud(); if (!flareBox._placed) { flareBox._placed = true; requestAnimationFrame(flarePlace); }
  aimEl.classList.toggle('stall', ac.t.stall > 0.3);
  thrFill.style.height = `${Math.min(ac.throttle, 1) * 100}%`;
  thrEl.classList.toggle('ab', ac.throttle > 1);
  iasEl.textContent = Math.round(ac.t.ias * 1.94384);
  gEl.textContent = ac.t.g.toFixed(1);
  const g = ac.t.g;
  // G strain (effect only, never a real blackout): builds over about a second of sustained G and eases off faster.
  // From ~6 G the view closes in and drains of colour; at the 9 G limit it is heavy.
  // it only starts after ~3 s spent above 6 G (short pulls never trigger it), sooner the harder past 9 G (the clock runs
  // 1.75x as fast at 10 G, 2.5x at 11 G: ~1.2 s); it drains twice as fast as it fills
  gTime = g > 6 && !dead ? gTime + dt * (1 + 0.75 * Math.max(0, g - 9)) : Math.max(0, gTime - 2 * dt);
  // (dead, or the camera on its own shots (the mission's ending, the dev kit's cinematic camera): no G effects; and a
  // cut to one drops what was showing at once)
  const cine = ending.on || viewer.on;
  if (cine) { gTime = 0; gStrain = 0; }
  const want = dead || cine ? 0 : THREE.MathUtils.clamp((g - 6) / 3.5, 0, 1) * THREE.MathUtils.smoothstep(gTime, 3, 4);   // (dead: no G effects)
  gStrain += (want - gStrain) * (1 - Math.exp(-dt / (want > gStrain ? 1.0 : 0.6)));
  const k = gStrain;
  // leaving the mission area: the 'plane lost' look (red edges, colour drained) fades in across the warning band, is
  // full once outside, and over the countdown's last 10 s gets stronger still with a G-style closing vignette; back
  // inside it clears in about a third of a second
  const inPlay = mission?.area && !ending.on && !dead;
  const outK = !inPlay ? 0 : areaD < 0 ? 1 : areaD < AREA_WARN ? 1 - areaD / AREA_WARN : 0;
  const lastK = inPlay && areaD < 0 ? THREE.MathUtils.clamp(1 - areaT / 10, 0, 1) : 0;   // the last 10 s outside
  areaK = outK >= areaK ? outK : Math.max(outK, areaK - dt / 0.35);
  areaLast = lastK >= areaLast ? lastK : Math.max(lastK, areaLast - dt / 0.35);
  const vk = Math.max(k, 0.9 * areaLast);
  vig.style.opacity = (0.95 * Math.pow(vk, 1.2) + (dead || cine ? 0 : THREE.MathUtils.clamp((-g - 2.5) / 1, 0, 0.4))).toFixed(3);
  vig.style.setProperty('--inner', `${(35 - 22 * vk).toFixed(1)}%`);
  const lostNow = document.body.classList.contains('lost');
  const oa = lostNow ? 0 : areaK;
  const lo = oa > 0.001 ? oa.toFixed(3) : '';
  if (lostEl.style.opacity !== lo) { lostEl.style.opacity = lo; lostEl.style.transition = lo ? 'none' : ''; }
  const ol = lostNow ? 0 : areaLast;
  const f = (k > 0.01 || oa > 0.001) && !lostNow ? `saturate(${((1 - 0.85 * k) * (1 - 0.75 * oa) * (1 - 0.6 * ol)).toFixed(3)}) brightness(${((1 - 0.18 * k) * (1 - 0.15 * oa) * (1 - 0.2 * ol)).toFixed(3)})` : '';
  if (f !== canvas.style.filter) canvas.style.filter = f;
}

// dev performance readout under the dev kit button (remove for release builds)
const perfEl = document.getElementById('perf');
let perfFps = 60, perfT = 0;
let wallsNote = '';   // (the lobby's walls had to be remade: hangar.js watchWalls)
const BUILD = import.meta.url.match(/index-([\w-]+)\.js/)?.[1] || 'dev';   // (which build this is: the bundle's own name)
function perf(dt) {
  if (!DEVKIT) return;
  perfFps += (1 / Math.max(dt, 1e-3) - perfFps) * 0.08;
  if ((perfT += dt) < 0.25) return;
  perfT = 0;
  const r = renderer.info.render;
  perfEl.textContent = `${Math.round(perfFps)} FPS\n${(r.triangles / 1000).toFixed(0)}K TRIS\n${r.calls} CALLS\nLOW DETAIL ${lodWorks() ? 'ON' : 'OFF'}\nBUILD ${BUILD}${wallsNote ? '\n' + wallsNote : ''}`;
}

let hazeArgs = null;   // (the last frame's heat haze, for the cinematic camera's picture)
// (the picture's resolution and the ground's detail follow how well the game runs: quality.js)
const fullRatio = () => Math.min(devicePixelRatio, WORLD.pixelRatio);
const quality = createQuality((r, d) => { renderer.setPixelRatio(Math.min(fullRatio(), Math.max(fullRatio() * r, 0.6))); terrain.setDetail(WORLD.terrainDetail * d); resize(); });
onSetting((k) => { if (k === 'quality') quality.mode(); });
if (DEVKIT) { const f = () => { quality.hold(devFrame.on); rig.wide = devFrame.size?.wide || 0; }; addEventListener('devframe', f); f(); }   // (a forced window: always the full picture)
window.__quality = quality;   // (dev)
function resize() {
  redraw = 3; readView();
  // (the results on short screens: zoomed down to fit, their smallest words kept readable: style.css --rz, --rt)
  { const rz = innerHeight < 560 ? Math.min(1, Math.max(0.5, innerHeight / 500)) : 1, st = document.documentElement.style; st.setProperty('--rz', rz.toFixed(3)); st.setProperty('--rt', Math.min(16, 11.2 / rz).toFixed(1) + 'px'); }
  document.documentElement.style.setProperty('--hk', hudScale().toFixed(3));   // (the HUD's and the menus' scale: hudFlight.js)
  renderer.setSize(view.w, view.h, false);
  camera.aspect = view.w / view.h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

let acc = 0, last = performance.now(), gameT = 0;
function frameBody(now) {
  readView();
  // halted (halt.js): nothing moves, and nothing is drawn but the frames just after a resize
  if (halt.on && redraw <= 0) { last = now; requestAnimationFrame(frame); return; }
  if (halt.on) redraw--;
  if (halt.on || loading.on || viewer.on || models.on || !(started || lobby)) quality.pause(); else quality.tick((now - last) / 1000);
  const rdt = halt.on ? 0 : Math.min((now - last) / 1000, 0.1); last = now;
  if (!halt.on && !overlay.open && !viewer.on) flareLesson(rdt);
  const dt = rdt * (window.__timeK ?? 1);   // (__timeK: a dev hook for recording clips)
  // paused or in the cinematic camera: every effect stands still (the game clock stops)
  overlay.tick(running ? rdt : 0);
  const frozen = (started && !running) || viewer.on || overlay.open, vdt = frozen ? 0 : dt;   // (the cinematic camera and tutorial cards freeze the moment too)
  gameT += vdt;
  if (models.on) { models.render(); requestAnimationFrame(frame); return; }   // dev model viewer: its own static scene
  if (lobby && !viewer.on) { lobby.frame(dt); requestAnimationFrame(frame); return; }   // the lobby test: the shelter at the airfield
  if (running && !overlay.open && !dead) {
    tutorialStep(dt);
    const upd = mission && !missionEnded ? mission.update(dt) : false;
    // the last enemy just went down (Mission 1: none left in the air, shot down or gone; Mission 2: the base
    // destroyed): the ending
    // (the Basic tutorial: a moment to watch the second one go first)
    const allDown = mission && !ending.on && !missionEnded && (TVT ? tutFinished : BASIC2 ? agDown() : GM || DEF || AIRB || ESC ? upd : weapons.drones.length && weapons.drones.every(d => !d.alive || d.falling || d.gone));
    basicT = allDown && (BASIC || BASIC2 || TVT) ? basicT + dt : 0;
    if (allDown && (!(BASIC || BASIC2 || TVT) || basicT > BASIC_WAIT)) startEnding(true);
    // failed: the base was destroyed (Mission 1's bombers), or the player stayed out of the area too long
    else if (mission && !ending.on && !missionEnded && (mission.state.escaped || areaT <= 0)) { if (!fate.cause) fate.cause = areaT <= 0 ? 'Left the mission area' : mission.state.cause || 'Base destroyed'; startEnding(false); }
    if (mission?.area && !ending.on) areaCheck(dt);
  }
  if (ending.on && running) endingStep(dt);
  if (running && !overlay.open) {
    if (!ending.on) {                                                     // (in the ending the jet flies on by itself)
    cursorSteer(dt);
    if (recentre > 0 && !manual) rig.recenter(_n.set(0, 0, 1).applyQuaternion(ac.quat), Math.min(1, dt * 12));
    rig.look(mouseDX, mouseDY);
    } else if (!dead) endingFly(dt);
    if (!ending.on && isTouch && weapons.S.lead && weapons.S.sel === 'gun') {          // aim assist on touch screens
      const toLead = _n.subVectors(weapons.S.lead, camera.position).normalize();
      const off = toLead.angleTo(rig.fwd);
      if (off < 0.08) rig.recenter(toLead, Math.min(1, dt * 6 * WEAPONS.magnetism * (1 - off / 0.08)));
    }
    acc += dt;
    if (dead) {                                                           // killed: watch the wreck, then respawn
      dead += dt; acc = 0;
      if (fate.snapAt != null && dead >= fate.snapAt) { fate.snapAt = null; snapCrash(); }
      for (let k = 0; k < 4; k++) wreckStep(dt / 4);
      ac.pos.copy(wreck.pos); ac.quat.copy(wreck.quat); ac.vel.copy(wreck.vel);
      prevPos.copy(ac.pos); prevQuat.copy(ac.quat);
      if (!wreck.inWater && !wreck.lake) weapons.burn(wreck.pos, wreck.vel, wreck.key);   // (on or in a lake: no fire)
      weapons.step(dt, performance.now() / 1000);
      hostile.step(dt, false);
      for (const b of bases) b.tick(dt);
      // a couple of seconds of the wreck, then the picture softens and the death screen comes up (retry waits for the player)
      if (tut.revive) {                                                   // (tutorial: no failure, back at the lesson)
        if (dead > 1.7 && !deathShown) { deathShown = true; document.body.classList.add('tut-fade'); }
        if (dead > 2.1) tutRevive();
      } else if (dead > 0.1 && !deathBanner && !ending.on) { deathBanner = true; if (!FREE) showBanner('Mission failed', 'fail', 4); }
      if (dead > 2.2 && !deathShown && !tut.revive && !window.__holdWreck && !ending.on) {   // (__holdWreck: dev tests watch the wreck to rest)
        deathShown = true; document.body.classList.add('dead-blur');
        hideBanner();
        overlay.showDeath(results(false, false, []), () => { again(); resume(); }, () => relaunch('lobby'));
        if (document.pointerLockElement) document.exitPointerLock();
      }
    } else while (acc >= STEP && !dead) { prevPos.copy(ac.pos); prevQuat.copy(ac.quat); physics(STEP); acc -= STEP; }   // (stop stepping the moment it crashes)
  }
  mouseDX = mouseDY = 0;
  const a = acc / STEP;
  drawPos.lerpVectors(prevPos, ac.pos, a);
  drawQuat.slerpQuaternions(prevQuat, ac.quat, a);
  jet.object.position.copy(drawPos);
  jet.object.quaternion.copy(drawQuat);
  jet.animate(ac, gameT);
  if (vdt > 0) weapons.vapour(dead ? -1 : vdt, drawPos, drawQuat);   // wing vapour / transonic collar, at the drawn jet (dead: all off)
  if (vdt > 0) weapons.contrailsStep(drawPos, drawQuat, running && !dead);
  weapons.render(camera, vdt, gameT, a, drawPos, drawQuat, renderer);
  hostile.render(renderer, camera, a);
  jet.damage.update(vdt);
  ac.damageFx = jet.damage.effects();
  const forced = tutForced();
  if (forced) { rig.zooming = false; trackLock = null; }                   // (the tutorial has the view: no manual tracking)
  rig.zoom += ((rig.zooming || forced ? 1 : 0) - rig.zoom) * Math.min(1, dt * 10);
  // tracking: held right click (or the tutorial, a moment after a new enemy appears) turns the view to an enemy: the
  // gun target if there is one, otherwise the nearest
  {
    if (tut.camT > 0) tut.camT -= dt;
    // the aircraft is picked when the button goes down and kept while it's held (nothing else takes the view over);
    // if it goes down, the view zooms back out and it takes a fresh press to track again
    if (!rig.zooming) trackLock = null;
    else if (!trackLock) trackLock = trackTarget();
    if (trackLock && (!trackLock.alive || trackLock.falling)) { rig.zooming = false; trackLock = null; }
    // (the tutorial's forced view only zooms in: it doesn't turn to follow the enemy)
    const want = running && !dead ? (rig.zooming || tut.camT > 0 ? (tut.camT > 0 ? tut.camD : trackLock) : null) : null;
    if (want) rig.trackPt = want.obj ? want.obj.position : want.pos;   // (a ground thing or a base: its point)
    rig.trackK += ((want ? 1 : 0) - rig.trackK) * Math.min(1, dt * 4);
  }
  if (viewer.on) viewer.place(); else if (ending.on) endingCamera(dt); else if (dead) {
    const e = 1 - Math.exp(-dt / 1.1);
    deathCam.dist += ((deathCam.far || 85) - deathCam.dist) * e;
    deathCam.pitch += (0.32 - deathCam.pitch) * e * 0.6;
    deathCam.yaw += dt * 0.18;
    const cp = Math.cos(deathCam.pitch);
    camera.position.set(Math.sin(deathCam.yaw) * cp, Math.sin(deathCam.pitch), Math.cos(deathCam.yaw) * cp).multiplyScalar(deathCam.dist).add(drawPos);
    camera.position.y = Math.max(camera.position.y, terrain.heightAt(camera.position.x, camera.position.z) + 15);
    camera.up.set(0, 1, 0); camera.lookAt(drawPos);
    const fov = CAMERA.fov;
    if (Math.abs(camera.fov - fov) > 0.01) { camera.fov += (fov - camera.fov) * e; camera.updateProjectionMatrix(); }
  } else rig.update(dt, drawPos, THREE.MathUtils.clamp(ac.t.speed / 450, 0, 1), ac.t.ias);
  // never into the ground (most noticeable sat on the runway, looking about): the camera is lifted clear of the terrain
  if (!viewer.on) { const gy = terrain.heightAt(camera.position.x, camera.position.z) + 1.2; if (camera.position.y < gy) camera.position.y = gy; }
  // screen shake: explosions near the camera (any shot: flying, the death camera, the ending) and accelerating through
  // the sound barrier; a small, quick wobble of the view that dies away
  if (!dead && !ending.on && ac.t.mach > 0) { const sup = ac.t.mach >= 1; if (sup !== machSide) { if (machSide === false && sup) { shake = Math.min(1, shake + 0.45); audio.sonic(ac.pos); } machSide = sup; } }   // (speeding up through it only)
  // and the gear down this fast (from where Retract landing gear! shows, Mach 0.8): a light, steady buffet, a bit
  // stronger toward Mach 1 and on at every speed past it, easing in and out
  const buffetWant = !dead && !ending.on && ac.gear > 0.05 && (ac.t.mach || 0) >= 0.8 ? ac.gear * (0.1 + 0.12 * THREE.MathUtils.smootherstep(ac.t.mach, 0.8, 1)) : 0;   // (with how far out the gear is)
  buffet += (buffetWant - buffet) * Math.min(1, dt * 3);
  if ((shake > 0.002 || buffet > 0.002) && !viewer.on && vdt > 0) {
    shakeT += dt;
    const k0 = 0.018 * ({ off: 0, less: 0.45 }[settings.shake] ?? 1), a = k0 * (shake + buffet), n = (k) => Math.sin(shakeT * (37 + k * 11) + k * 1.7) * 0.6 + Math.sin(shakeT * (61 + k * 7) + k) * 0.4;
    camera.rotateX(n(1) * a); camera.rotateY(n(2) * a); camera.rotateZ(n(3) * a * 0.6);
    shake *= Math.exp(-dt * 2.6);
  }
  sun.position.copy(drawPos).addScaledVector(sunDir, 1000);
  sun.target.position.copy(drawPos);
  sky.position.copy(camera.position);
  camera.updateMatrixWorld();
  terrain.update(camera);
  cloudEl.style.opacity = clouds.update(camera);
  hud(vdt || 1e-6);
  renderer.info.reset();
  playerShadow(gameT);
  if (sndStart) { sndStart = false; if (ac.onGround && ac.vel.length() < 2 && MODE !== 'lobby') audio.startup(); }   // (a ground start: the engine lights)
  { let nt = null; if (!dead) for (const m of weapons.S.missiles) if (mslThreat(m)) { const d = m.p.distanceTo(ac.pos); if (nt == null || d < nt) nt = d; }
    audio.frame(vdt, { dead: dead > 0 || MODE === 'lobby', threat: nt, over: ending.on || missionEnded }); }
  lodStep(camera, renderer.domElement.height);
  renderer.render(scene, camera);
  // heat shimmer behind our own nozzles (dry power a little, afterburner a lot)
  // (a jet without an afterburner shimmers hard at full dry power: there's no burner to save the strong haze for)
  { const abK = THREE.MathUtils.clamp((ac.engine - 1) / 0.1, 0, 1);   // (a jet that says how long its plume is: the haze starts past it in burner)
    hazeArgs = [dead ? 0 : PCFG.afterburner === 'none' ? 0.15 + THREE.MathUtils.clamp(ac.engine, 0, 1) * 0.75 : 0.12 + THREE.MathUtils.clamp(ac.engine, 0, 1) * 0.48 + abK * 0.4, gameT, abK * (jet.plumeLen || 0)];
    haze.render(camera, dead ? 0 : PCFG.afterburner === 'none' ? 0.15 + THREE.MathUtils.clamp(ac.engine, 0, 1) * 0.75 : 0.12 + THREE.MathUtils.clamp(ac.engine, 0, 1) * 0.48 + abK * 0.4, gameT, abK * (jet.plumeLen || 0)); }
  perf(dt);
  window.__dev?.(dt);
  requestAnimationFrame(frame);
}
// Errors: shown in a small box (dev aid; copy it to report) and logged with the stack. The frame loop survives any
// single error, so one bad frame can no longer freeze the whole game.
const errBox = document.getElementById('errbox') || document.body.appendChild(Object.assign(document.createElement('div'), { id: 'errbox' }));
let errCount = 0, lastErr = '';
function reportError(e, where) {
  if (/ResizeObserver loop/.test(e?.message || e)) return;   // (the browser's own note that a box was measured again the next frame: nothing wrong)
  const msg = `${where}: ${e?.message || e}`;
  console.error('[game]', where, e);
  if (!DEVKIT) return;   // (players never see it: only the console)
  if (msg === lastErr) { errCount++; } else { lastErr = msg; errCount = 1; }
  errBox.textContent = `${msg}${errCount > 1 ? `  (x${errCount})` : ''}\n${(e?.stack || '').split('\n').slice(1, 5).join('\n')}`;
  errBox.style.display = 'block';
}
addEventListener('error', (e) => reportError(e.error || e.message, 'error'));
addEventListener('unhandledrejection', (e) => reportError(e.reason, 'promise'));
// --- lobby (test, dev kit level): the jet parked in the shelter at the airfield, the doors open toward the sun, a camera
// to look round with (drag to turn, wheel to zoom). The real world outside, sunlight and shadows coming in.
let lobby = null;
if (MODE === 'lobby') {
  const { OrbitControls } = await import('three/examples/jsm/controls/OrbitControls.js');
  // (on the airfield's apron by its hangars, in the aerial photo; the doors toward the sun, a little off it, so the
  // light comes in at a slant and the doorway's edge throws a shadow across the floor)
  const at = new THREE.Vector3(7180, 0, 1805), yaw = Math.atan2(sunDir.x, sunDir.z) + 0.28;
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), V = new THREE.Vector3();
  let gy = -1e9;                                                     // (the floor just above the highest ground under it)
  for (let x = -SHELTER.R - 1; x <= SHELTER.R + 1; x += 2.5) for (let z = -SHELTER.L / 2 - 1; z <= SHELTER.L / 2 + 3; z += 2.5) { V.set(x, 0, z).applyQuaternion(q).add(at); gy = Math.max(gy, terrain.heightAt(V.x, V.z)); }
  at.y = gy + 0.05;
  const sunLocal = sunDir.clone().negate().applyQuaternion(q.clone().invert());   // (the light's direction of travel, in the shelter's space)
  const h = createHangar({ open: true, world: true, sunDir: sunLocal });
  h.position.copy(at); h.quaternion.copy(q); scene.add(h); h.userData.shaft?.place();
  const walls = watchWalls(renderer, h, (k, why) => { wallsNote = `WALLS REMADE ${k} (${why})`; console.warn('shelter walls not drawn, remade:', k, why); shadowDirty = 3; recapture = 20; },
    () => { const F = fits.get(shown); return !F || shelterInView(h, camera, F.box, F.inv); });
  let recapture = 0;   // (frames until what the jets reflect is taken again, the walls back)
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // (nothing in the shelter moves: the sun's shadow map is drawn again only for a few frames after something changes,
  // the jet shown swapped or one put in the scene, not every frame)
  renderer.shadowMap.autoUpdate = false;
  let shadowDirty = 3;
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.color.set(0xffd49a); sun.intensity = WORLD.sunIntensity * 1.5;   // (late, warm light)
  Object.assign(sun.shadow.camera, { left: -36, right: 36, top: 36, bottom: -36, near: 1, far: 400 }); sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.04;
  sun.position.copy(at).addScaledVector(sunDir, 200); sun.target.position.copy(at); sun.target.updateMatrixWorld();
  for (const o of scene.children) if (o.isHemisphereLight) o.intensity *= 0.12;   // (the open sky's light mostly stays outside)
  for (const d of weapons.drones) d.obj.visible = false;
  // the jets: each on its wheels on the floor, gear down, nose to the doors; the one flown last is there from the start
  // (with the game's stores), the others loaded when their card is picked (their stores hung as the game would)
  ac.gear = ac.gearCmd = 1; ac.engine = ac.throttle = 0; ac.airbrake = 0;
  ac.wingFold = 1; ac.baysOpen = 1;   // (parked: a jet whose wings fold (the F-35) with them folded, its weapon bays open showing what's in them; canopies shut)
  const done = new WeakSet(), fits = new Map();
  // (shadows and the shelter's sunlit air on everything of a jet's, its stores too)
  const dress = (root) => root.traverse(o => { if (!o.isMesh) return; o.castShadow = o.receiveShadow = true;
    if (done.has(o.material)) return; done.add(o.material);
    h.userData.shaft?.apply(o.material); o.material.needsUpdate = true; });   // (its reflections: the shelter itself, captureEnv below)
  const park = (j) => {
    j.object.traverse(o => { if (o.userData.pilot) o.visible = false; });   // (parked: nobody in the seat)
    j.object.quaternion.copy(q); j.object.position.copy(V.set(0, (j.cg?.y ?? 1.9) + 0.02, 1).applyQuaternion(q).add(at));
    dress(j.object);
    // its outline for the camera: the skin (the mesh with the most triangles), padded
    j.object.updateMatrixWorld(true);
    let skin = null, n = 0; j.object.traverse(o => { if (o.isMesh && o.visible) { const c = (o.geometry.index || o.geometry.attributes.position).count; if (c > n) { n = c; skin = o; } } });
    const inv = new THREE.Matrix4().copy(j.object.matrixWorld).invert();
    fits.set(j, { inv, box: new THREE.Box3().setFromObject(skin, true).applyMatrix4(inv).expandByScalar(0.5) });
  };
  // (the flown jet's stores as the lobby hangs them, so its special can be swapped: the game's own put away)
  jet.model.traverse(o => { if (o.userData.missile || o.userData.left !== undefined || o.userData.gunpod || o.userData.bomb) o.visible = false; });
  await hangStores(jet); if (gone()) return;
  park(jet);
  const jets = { [PLANE]: jet }, loads = {};
  // a special picked in the hangar: kept for that jet, its stores hung on it (shaders compiled before they show)
  let specialAt = 0;
  const setSpecial = async (id, kind) => {
    if (!save.specials || typeof save.specials !== 'object') save.specials = {};
    save.specials[id] = kind; writeSave();
    const j = jets[id], my = ++specialAt; if (!j) return;
    arm(j, kind);
    const g = await hangStores(j); if (gone()) return;
    g.visible = false; if (my !== specialAt) return g.removeFromParent();
    dress(g); await warm(g); if (gone()) return;
    if (my !== specialAt) return g.removeFromParent();
    for (const c of [...j.model.children]) if (c.name === 'stores' && c !== g) c.removeFromParent();   // (the stores it had: off once these are ready)
    g.visible = true; showTanks(j); shadowDirty = 3; walls.again();
  };
  const LOADERS = { f5: loadF5, su25: TEST_JETS.su25[1], f16: TEST_JETS.f16[1], su30: TEST_JETS.su30[1], f35: TEST_JETS.f35[1], f22: TEST_JETS.f22[1] };
  let shown = jet, want = PLANE;
  // a jet made ready to show: loaded, stores hung, parked, its shaders compiled (off the scene, so nothing shows while
  // they compile), then put in the scene hidden. The marks only count while a cover is up for it (showJet)
  let covering = null;
  const step = (id, n) => { if (covering === id) loading.mark(n); };
  const prep = (id) => loads[id] ||= (async () => {
    const j = await LOADERS[id](); arm(j, specialOf(save, id)); showTanks(j); await hangStores(j); if (gone()) return;
    step(id, 'files'); park(j); j.object.visible = false;
    await loading.quiet(); step(id, 'quiet'); await loading.frame();
    await warm(j.object); if (gone()) return;
    step(id, 'shaders'); j.object.visible = false; scene.add(j.object); jets[id] = j; shadowDirty = 3;
  })().catch(e => { console.warn('lobby', id, e); delete loads[id]; });
  // a new kind of weapon or flying got for the first time (bought, or the Su-30 opened): a popup once, with a picture or
  // a clip of it and its tutorial (save.pops: shown already)
  const POP = {
    bomb: { title: 'Bombs', media: 'ui/pop/bomb.jpg', go: 'basic2' },
    gbomb: { title: 'Guided bomb', media: 'ui/pop/gbomb.jpg', go: 'basic2' },
    agm: { title: 'Guided missile', media: 'ui/pop/agm.jpg', go: 'basic2' },
    tv: { title: 'Thrust vectoring', media: 'ui/pop/tv.webp', go: 'basic4' },
  };
  const PLAY_I = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3.8 L20.2 12 L6.5 20.2 Z" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
  const acquired = (kind) => {
    const P = POP[kind]; if (!P || save.pops?.[kind]) return;
    (save.pops ||= {})[kind] = true; writeSave();
    confirmBox({ title: P.title, warn: false, extra: `<div class="apop"><img src="${P.media}" alt="" draggable="false"></div>`, buttons: [
      { label: 'LATER' },
      { label: 'TUTORIAL', main: true, icon: PLAY_I, act: () => { writeSave(); if (!isTouch) lockMouse(); setTimeout(() => relaunch(P.go, true), 120); } }] });
  };
  const popKind = (k) => /^bomb/.test(k) ? 'bomb' : k === 'gbomb' ? 'gbomb' : k === 'agm' ? 'agm' : null;
  const showJet = (id, locked = false) => {
    want = id;
    if (id === 'su30' && !locked) setTimeout(() => acquired('tv'), 0);   // (the Su-30 first looked at, once it's ours)
    if (!locked && save.plane !== id) { save.plane = id; writeSave(); }   // (what START flies, and what the lobby shows next time; a locked jet is only looked at)
    if (jets[id]) { shown.object.visible = false; shown = jets[id]; shown.object.visible = true; shadowDirty = 3; walls.again(); return; }
    if (covering) return;
    // not in yet (or still loading in the background): the scene blurred with the bar over it while it comes in
    covering = id; ui.loading(id, true);
    (async () => {
      await loading.blur(`hangar:${id}`, ['files', 'quiet', 'shaders', 'frames']);
      await prep(id);
      if (jets[id] && want === id) showJet(id, locked);
      await frames(3); loading.mark('frames');
    })().finally(() => { covering = null; ui.loading(id, false); loading.end(); });
  };
  // the other jets come in one by one in the background once the lobby is up (a pick before then fades as above)
  const preload = async () => {
    await new Promise(r => setTimeout(r, 1500));
    for (const id of Object.keys(LOADERS)) {
      if (gone()) return;
      if (!jets[id]) { await prep(id); await new Promise(r => setTimeout(r, 400)); }
    }
  };
  const look = V.set(0, 1.6, 1).applyQuaternion(q).add(at).clone();
  const W = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(q).add(at);   // (a point in the shelter's own space)
  // what the jets reflect: the shelter itself (its walls, lamps and the bright doorway with the world outside), captured
  // from where the jet stands with the jets hidden, in place of the open sky they reflect in flight; again as the
  // shelter's textures come in
  const capAt = W(0, 2.2, 1);
  let envTarget = null;
  const captureEnv = () => {
    const hid = Object.values(jets).filter(j => j.object.visible); hid.forEach(j => { j.object.visible = false; });
    sky.position.copy(capAt); scene.updateMatrixWorld();
    const rt = pmrem.fromScene(scene, 0, 0.1, 3000, { size: 256, position: capAt });
    hid.forEach(j => { j.object.visible = true; });
    envTarget?.dispose(); envTarget = rt; scene.environment = rt.texture;
  };
  camera.position.copy(W(-7, 2.2, -12)); camera.fov = 55;
  camera.updateProjectionMatrix();
  const controls = new OrbitControls(camera, canvas); controls.target.copy(look); controls.enableDamping = true; controls.maxDistance = 40; controls.update();
  controls.minDistance = 0;   // (how close it may come is worked out each frame along the view line, below)
  controls.enablePan = false;
  const _ray = new THREE.Ray(), _d = new THREE.Vector3(), _e = new THREE.Vector3();
  // the camera's distance from the target, limited along its own line of sight: short of the walls and floor, beyond
  // the jet (if both can't be had, the walls win); its direction is the player's, so nothing snaps or bounces
  // (the distance allowed along direction d from target, for a wanted distance)
  const allowed = (target, d, dist) => {
    const F = fits.get(shown), maxD = reachInside(h, target, d);
    _ray.set(target.clone().applyMatrix4(F.inv), d.clone().transformDirection(F.inv));
    let minD = 2.5;
    if (F.box.containsPoint(_ray.origin)) { const far = _ray.origin.clone().addScaledVector(_ray.direction, 200); const back = new THREE.Ray(far, _ray.direction.clone().negate()); if (back.intersectBox(F.box, _e)) minD = Math.max(minD, 200 - far.distanceTo(_e)); }
    return THREE.MathUtils.clamp(dist, Math.min(minD, maxD), maxD);
  };
  const limitCamera = () => {
    _d.subVectors(camera.position, controls.target); const dist = _d.length(); if (dist < 1e-4) return; _d.divideScalar(dist);
    const want = allowed(controls.target, _d, dist);
    if (Math.abs(want - dist) > 1e-4) camera.position.copy(controls.target).addScaledVector(_d, want);
  };
  // the screens: in the hangar the camera is the player's (drag round the jet), framed in the space right of the panel;
  // the missions screen glides it behind the jet, looking out through the open doors; back in the hangar it eases
  // from there onto the orbit (the same side of the jet, the nearest allowed distance)
  const MIS_POSE = { p: W(3.4, 3.1, -17.5), t: W(-0.6, 3.6, 24) };
  let hangarPose = null, tw = null;
  const glide = (to) => { tw = { t: 0, p0: camera.position.clone(), t0: controls.target.clone(), p1: to.p.clone(), t1: to.t.clone() }; controls.enabled = false; };
  // the briefing map (the lobby's PLAY): Mission 1 (and the tutorial, its first run) turned so the valley runs up the
  // map and cropped to its area: the formation where it starts, its route up the valley to where it would leave the
  // area, our way in (dashed, on from the bottom edge) to where we start, a quarter of the way up; free flight: the whole
  // valley, where we start
  let prefetchT = 0, lobbyRedraw = null;
  const GMS = { mission2: MISSION2, mission4: MISSION4, mission9: MISSION9, mission10: MISSION10, mission12: MISSION12, mission14: MISSION14, mission15: MISSION15 }, gmBrief = {}, gmPic = {};   // (the ground-attack missions: briefing layouts and map pictures, made once)
  const drawMap = (cv, id, w, h, res = 1) => {
    if (id === 'mission1' || id === 'tutorial' || id === 'basic') {
      const M = MISSION1, hd = M.heading * Math.PI / 180, f = [Math.sin(hd), -Math.cos(hd)], r = [Math.cos(hd), Math.sin(hd)];
      const back = id !== 'mission1' ? M.startBack : M.formationBack, lead = [M.start.x + f[0] * back, M.start.z + f[1] * back];
      const foes = FULL_SLOTS.map(([x, , z]) => [lead[0] + r[0] * x - f[0] * z, lead[1] + r[1] * x - f[1] * z]);
      const A = M.area, area = bandArea([M.start.x, M.start.z], M.heading, A.from, A.to, A.half, A.lim);
      // (zoomed in on where we start and the formation; their way an arrow on ahead)
      const at = (b) => [lead[0] + f[0] * b, lead[1] + f[1] * b];
      // (the whole area in view, a margin round it, as the other missions: the formation's way on to our base)
      const B = M.base ? [M.start.x + f[0] * M.base.s, M.start.z + f[1] * M.base.s] : null, tail = B ? (() => { const dx = B[0] - lead[0], dz = B[1] - lead[1], n = Math.hypot(dx, dz); return [B[0] - dx / n * 900, B[1] - dz / n * 900]; })() : at(1500);
      mapHud.drawBriefing(cv, w, h, { area, heading: M.heading, start: [M.start.x, M.start.z],
        pathIn: [[M.start.x - f[0] * 20000, M.start.z - f[1] * 20000], [M.start.x, M.start.z]],
        routes: [[at(250), id === 'mission1' ? tail : at(1500)]], foes, bases: B && id === 'mission1' ? [{ p: B, foe: false, guns: [] }] : [],
        fit: [...area, [M.start.x, M.start.z], ...foes], pad: 1300, res });
      return;
    }
    if (id === 'mission3' || id === 'mission13') {
      // (our airfield in the middle, its guns round it; the enemy's ways in, each an arrow toward it)
      const D = id === 'mission13' ? INTERCEPT : DEFEND, L = defendLayout(D), C = L.centre, used = [...new Set(D.waves.map(w => w.from))];
      const pic = D.air && (gmPic[id] ??= Object.assign(new Image(), { onload: () => lobbyRedraw?.(), src: `ui/maps/${D.map}_plain.jpg` }));   // (off the lobby's own map: over that map's plain picture)
      const foes = used.map(k => { const E = L.entries[k], dx = C[0] - E[0], dz = C[1] - E[1], n = Math.hypot(dx, dz); return [E[0], E[1], dx / n, dz / n]; });
      const routes = foes.map(([x, z, dx, dz]) => { const n = Math.hypot(C[0] - x, C[1] - z); return [[x + dx * 600, z + dz * 600], [x + dx * n * 0.55, z + dz * n * 0.55]]; });
      mapHud.drawBriefing(cv, w, h, { area: L.area, heading: D.air ? D.valley : D.valley + 180, start: L.start, routes, foes,
        bases: [{ p: C, foe: false, guns: L.layout.filter(t => t[0] === 'spaag').map(t => [C[0] + t[1], C[1] + t[2], false]) }],
        fit: [...L.area], pad: 600, res, ...(pic ? { bg: pic.complete && pic.naturalWidth ? { img: pic, ox: -20000, oz: -20000, extent: 40000 } : 'blank' } : {}) });
      return;
    }
    if (id === 'mission7') {
      // (the radar plane: our way in from the west, the plane where it circles with its escorts, drawn over the GLACIER's plain picture)
      const pic = gmPic[id] ??= Object.assign(new Image(), { onload: () => lobbyRedraw?.(), src: `ui/maps/${SURVEIL.map}_plain.jpg` });
      const L = airLayout(SURVEIL), M = SURVEIL, hd = M.heading * Math.PI / 180, f = [Math.sin(hd), -Math.cos(hd)];
      // (the plane on its circle, pointing its way round (circleAI: the angle grows), the circle drawn as its route, an arrow ending just short of it)
      const foes = M.wave1.map(([, , x, z, , r]) => [x + r, z, 0, 1]);
      const routes = M.wave1.map(([, , x, z, , r]) => Array.from({ length: 61 }, (_, i) => { const a = 0.3 + (2 * Math.PI - 0.55) * i / 60; return [x + Math.cos(a) * r, z + Math.sin(a) * r]; }));
      mapHud.drawBriefing(cv, w, h, { area: L.area, heading: M.heading, start: L.start, pathIn: [[L.start[0] - f[0] * 20000, L.start[1] - f[1] * 20000], L.start], routes,
        foes, bases: [], fit: [...L.area], pad: 600, res, bg: pic.complete && pic.naturalWidth ? { img: pic, ox: -20000, oz: -20000, extent: 40000 } : 'blank' });
      return;
    }
    if (id === 'mission6' || id === 'mission8' || id === 'mission16') {
      // (the air battle (and the fighter sweep, the same): our way in from the west along the valley, each formation where it circles, pointing its way
      // round, the second wave's way in from the far end; drawn over the GORGE's plain picture)
      const pic = gmPic[id] ??= Object.assign(new Image(), { onload: () => lobbyRedraw?.(), src: `ui/maps/${(id === 'mission8' ? SWEEP : id === 'mission16' ? STEALTH : AIRBATTLE).map}_plain.jpg` });
      const M = id === 'mission8' ? SWEEP : id === 'mission16' ? STEALTH : AIRBATTLE, L = airLayout(M), hd = M.heading * Math.PI / 180, f = [Math.sin(hd), -Math.cos(hd)];
      const foes = M.wave1.map(([, , x, z]) => [x, z, -f[0], -f[1]]);
      const bg = pic.complete && pic.naturalWidth ? { img: pic, ox: -20000, oz: -20000, extent: 40000, sea: id === 'mission16' } : 'blank';
      const W = M.wave2?.from, tw = !W ? null : id === 'mission8' ? (() => { const dx = L.start[0] - W[0], dz = L.start[1] - W[1], n = Math.hypot(dx, dz); return [dx / n, dz / n]; })() : [-1, 0], routes = W ? [[[W[0], W[1]], [W[0] + tw[0] * 5000, W[1] + tw[1] * 5000]]] : [];
      mapHud.drawBriefing(cv, w, h, { area: L.area, heading: M.heading, start: L.start, pathIn: [[L.start[0] - f[0] * 20000, L.start[1] - f[1] * 20000], L.start], routes,
        foes: W ? [...foes, [W[0], W[1], tw[0], tw[1]]] : foes, bases: [],
        fit: [...L.area], pad: 600, res, bg });
      return;
    }
    if (id === 'mission11') {
      // (the escort: our bombers' way in blue to the enemy base, the bombers at its start, the enemy where it comes in)
      const pic = gmPic[id] ??= Object.assign(new Image(), { onload: () => lobbyRedraw?.(), src: `ui/maps/${ESCORT.map}_plain.jpg` });
      const L = escortLayout(ESCORT), R = L.route, B = ESCORT.base;
      const foes = ESCORT.waves.map(([u, a]) => { const i = Math.min(R.length - 2, Math.round((u + 0.1) * (R.length - 1))), h = Math.atan2(R[i + 1][0] - R[i][0], -(R[i + 1][1] - R[i][1])) + a * Math.PI / 180, x = Math.sin(h), z = -Math.cos(h); return [R[i][0] + x * 4500, R[i][1] + z * 4500, -x, -z]; });
      const friends = ESCORT.slots.map(([x, , z]) => [R[0][0] - L.dir[1] * x * 3.4 - L.dir[0] * z * 2.4, R[0][1] + L.dir[0] * x * 3.4 - L.dir[1] * z * 2.4, ...L.dir]);
      const st = [L.start[0] - L.dir[1] * 1500, L.start[1] + L.dir[0] * 1500, ...L.dir];
      mapHud.drawBriefing(cv, w, h, { area: L.area, heading: L.heading, start: st, ways: [R], friends, foes, bases: [{ p: [B.x, B.z], foe: true, guns: [] }],
        fit: [...L.area], pad: 600, res, bg: pic.complete && pic.naturalWidth ? { img: pic, ox: -20000, oz: -20000, extent: 40000 } : 'blank' });
      return;
    }
    if (id === 'mission5') {
      // (the siege: our base by the town, its guns; each convoy's way in (its lead tank's) as an arrow from where it starts,
      // its vehicles there; our way in from the north-east, over the base; drawn over the RIDGE's plain picture)
      const pic = gmPic[id] ??= Object.assign(new Image(), { onload: () => lobbyRedraw?.(), src: `ui/maps/${SIEGE.map}_plain.jpg` });
      const L = siegeLayout(SIEGE), C = L.centre, hd = SIEGE.heading * Math.PI / 180, f = [Math.sin(hd), -Math.cos(hd)];
      const routes = SIEGE.convoys.map(c => [...c.path, ...c.via.tank, c.stop.tank[0]]);
      // (each road's columns where they start, staggered along it, a square per vehicle (spread out to read on the map))
      const along = (P, d) => { for (let i = 1; i < P.length; i++) { const L = Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]); if (d <= L || i === P.length - 1) { const t = Math.max(0, d) / L; return [P[i - 1][0] + (P[i][0] - P[i - 1][0]) * t, P[i - 1][1] + (P[i][1] - P[i - 1][1]) * t]; } d -= L; } return P[0]; };
      const convoys = SIEGE.convoys.flatMap(c => siegeCols(SIEGE, c).map(col => ({ p: along(c.path, col.at), foe: true, noRing: true,
        guns: col.kinds.map((_, k) => [...along(c.path, Math.max(0, col.at - k * 60)), true]) })));
      mapHud.drawBriefing(cv, w, h, { area: L.area, heading: SIEGE.heading, start: L.start, pathIn: [[L.start[0] - f[0] * 20000, L.start[1] - f[1] * 20000], L.start], routes,
        bases: [{ p: C, foe: false, guns: L.extra.map(t => [t[1], t[2], false]) }, ...convoys], foes: [],
        fit: [...L.area], pad: 600, res, bg: pic.complete && pic.naturalWidth ? { img: pic, ox: -20000, oz: -20000, extent: 40000 } : 'blank' });
      return;
    }
    if (GMS[id] || id === 'basic2') {
      const tutB = id === 'basic2', GC = GMS[id] || MISSION2;
      // (down the valley from our start to the enemy base, the fighters circling over it)
      // (its map isn't the lobby's: drawn over that map's plain picture, redrawn once it's in)
      const m2Pic = gmPic[id] ??= Object.assign(new Image(), { onload: () => lobbyRedraw?.(), src: `ui/maps/${GC.map}_plain.jpg` });
      const L = gmBrief[GMS[id] ? id : 'mission2'] ??= mission2Layout(GC), BS = [...L.baseSpots.map(b => [b.x, b.z]), ...L.ships.map(s => [s.x, s.z])], hd = GC.heading * Math.PI / 180, f = [Math.sin(hd), -Math.cos(hd)];
      const foes = tutB ? [] : L.posts.filter(p => p.at && !(p.rotor && p.ship != null)).map(p => [...p.at, ...p.dir]);
      // (the air-to-ground tutorial: no base, no fighters; we start further in, the targets' vehicles on the ridge ahead)
      if (tutB) {
        const r = [Math.cos(hd), Math.sin(hd)], at = (a, sd) => [L.start[0] + f[0] * a + r[0] * sd, L.start[1] + f[1] * a + r[1] * sd], st = at(GC.tut.along, 0);
        const tg = GC.tut.targets.map(([, a, sd]) => [...at(a, sd), true]);
        mapHud.drawBriefing(cv, w, h, { area: L.area, heading: GC.heading, start: st, pathIn: [[st[0] - f[0] * 20000, st[1] - f[1] * 20000], st], bases: [{ p: [tg.reduce((n, t) => n + t[0], 0) / tg.length, tg.reduce((n, t) => n + t[1], 0) / tg.length], foe: true, guns: tg, noRing: true }], foes: [],
          fit: [st, ...tg.map(t => t.slice(0, 2))], pad: 1500, res, bg: m2Pic.complete && m2Pic.naturalWidth ? { img: m2Pic, ox: -20000, oz: -20000, extent: 40000 } : 'blank' });
        return;
      }   // (each where it starts, facing its way: circling its post, the late ones toward us or off the runway; those from a random side not shown)
      mapHud.drawBriefing(cv, w, h, { area: L.area, heading: GC.heading, start: L.start,
        pathIn: [[L.start[0] - f[0] * 20000, L.start[1] - f[1] * 20000], L.start], bases: [...L.baseSpots.map(b => ({ p: [b.x, b.z], foe: true, noRing: !!GC.airfield, guns: baseMarkers(b.x, b.z, b.heading, GC.layout, { aa: b.aa, aaPick: b.aaPick, sams: b.sams, patrols: [], extra: b.extra }) })),
          ...L.ships.map((s, i) => ({ p: [s.x, s.z], foe: true, noRing: true, ship: s.dir, wake: s.wake, course: s.course, oval: L.ships.findIndex(q => q.route === s.route) === i ? s.oval : null, size: s.type === 'carrier' ? 1.3 : s.type === 'destroyer' ? 0.95 : 0.75 })),
          ...(GC.ridgeSams || []).map(([x, z]) => ({ p: [x, z], foe: true, noRing: true, guns: [[x, z, false]] }))], foes,
        fit: L.ships.length ? [L.start, ...L.ships.flatMap(s => s.oval)] : [...L.area, L.start, ...BS, ...foes.map(f => f.slice(0, 2))], pad: 1300, res, bg: m2Pic.complete && m2Pic.naturalWidth ? { img: m2Pic, ox: -20000, oz: -20000, extent: 40000, sea: GC.map === 'coast' } : 'blank' });   // (the whole area in view, a margin round it; ships: closer in, us and the course they sail)
      return;
    }
    const S = WORLD.spawn, hd = S.heading * Math.PI / 180;
    mapHud.drawTo(cv, Math.max(60, Math.min(w, h) - 4), null, { pos: { x: S.x, z: S.z }, vel: { x: Math.sin(hd), z: -Math.cos(hd) } }, [], res);
  };
  // the jets' numbers, flown on their own flight models at the mission's height (flight/perf.js), and the pentagon's five
  // axes, each against the best of the jets on offer: SPEED (top speed, with a little of the acceleration), AGILITY
  // (turn rate, roll rate, thrust vectoring), ARMOR (toughness), AIR-TO-GROUND and AIR-TO-AIR (armament: the gun's damage per second as a baseline, plus
  // rockets for the one, missiles for the other: long-range ones counting 1.5)
  const JCFG = { f5: [F5, WEAPONS, 1], su25: [SU25, { ...WEAPONS, ...SU25_WEAPONS }, 2.2], f16: [F16, { ...WEAPONS, ...F16_WEAPONS }, 1.4], su30: [SU30, { ...WEAPONS, ...SU30_WEAPONS }, 1.8], f35: [F35, { ...WEAPONS, ...F35_WEAPONS }, 1.6], f22: [F22, { ...WEAPONS, ...F22_WEAPONS }, 1.7] };   // (toughness: as su25.js / f16.js set it)
  // (per jet and special: its stores' weight and drag in the flight model, its weapons in the armament: the jet's gun
  // and its gun pods', its fixed heat seekers and the special's missiles or rockets)
  const perfOf = {};
  for (const p of HANGAR) for (const [k] of p.specials) {
    const [c, w, tough] = JCFG[p.id], n = countOf(p.id, k), G = STORES[k]?.gun;
    perfOf[`${p.id}:${k}`] = { roll: c.rollRate, vec: c.vectorPitch || 0, ...jetPerf(armedCfg(c, p.id, k), { alt: MISSION1.playerAlt, maxG: c.maxG ?? INSTRUCTOR.maxG, maxAoA: INSTRUCTOR.maxAoA }), tough,
      aam: (p.fixed.ir || 0) + (k === 'long' ? 1.25 * n : k === 'heavy' ? 1.6 * n : 0), stealth: 1 - (c.stealth ?? 1), agm: k === 'rocket' ? 0.2 * n : k === 'bomb' ? 1.3 * n : k === 'bomb250' ? 0.3 * n : k === 'gbomb' ? 2.2 * n : k === 'agm' ? 0.9 * n : G ? 0.017 * n * G.rate * G.damage : 0, gun: w.gunRate * w.gunDamage + (G ? n * G.rate * G.damage : 0) };
  }
  const best = (k) => Math.max(...Object.values(perfOf).map(q => q[k])) * 1.05;   // (against the best jet and special on offer)
  // (each mission's recommended loadout: how much air-to-air and air-to-ground it wants, on the pentagon's own scale;
  // the lobby sets these against the jet and special picked)
  const roles = (id, k) => { const a = stats({ id }, k).axes; return { aa: a[4].k, ag: a[1].k }; };
  window.__roles = () => Object.fromEntries(Object.keys(perfOf).map(key => [key, roles(...key.split(':'))]));   // (dev: every jet and special's)
  // (air-to-air and air-to-ground: the gun a small baseline of both (its damage a second, the jet's gun and its gun pods
  // together: 30 %), the rest the missiles / rockets / bombs carried for that job; each scaled so the strongest jet and
  // special on offer reads full: the Su-25's bomb load tops air-to-ground)
  // (air-to-air also counts the airframe (35 %: turn rate, top speed, and stealth, the F-35's: missiles and guns lock on
  // from half as far), so a fighter reads above a ground-attack jet with the same missiles; the missiles themselves count
  // mostly by number (a long-range one 1.25, a heavy one 1.6); the Su-30's long-range load and the F-35's both read full)
  // (agility: 60 % the turn rate, from 22 deg/s up (the jets all lie between 30 and 44: against 0 they'd read alike), 15 %
  // the roll rate, 25 % the thrust vectoring: the F-22 and Su-30 ahead of the F-16, the F-35 and F-5 behind it)
  const mx = (k) => best(k) / 1.05, agil = (q) => 0.6 * Math.max(0, q.turn - 22) / (mx('turn') - 22) + 0.15 * q.roll / mx('roll') + 0.25 * q.vec / mx('vec');
  const frame = (q) => 0.5 * q.turn / best('turn') + 0.3 * q.vmax / best('vmax') + 0.2 * q.stealth / 0.5;
  const rawAA = (q) => 0.15 * q.gun / best('gun') + 0.5 * q.aam / best('aam') + 0.35 * frame(q);
  // (gun pods count as ground ordnance too, by their damage a second (0.017 of it: a twin 23 mm pod 0.67, a rotary one 0.77),
  // so four of them on the Su-25 are enough for the last mission)
  // (air-to-ground counts the airframe too (25 %: how much it takes to bring down, stealth against the guns and missiles
  // on the ground, speed to get in and out), so a stealthy jet with a big guided load reads as full as the Su-25's bombs)
  const frameAG = (q) => 0.45 * q.tough / best('tough') + 0.35 * q.stealth / 0.5 + 0.2 * q.vmax / best('vmax');
  const rawAG = (q) => 0.2 * q.gun / best('gun') + 0.55 * (q.agm ? q.agm / best('agm') : 0) + 0.25 * frameAG(q);
  const topAA = Math.min(...['su30:long', 'f35:long'].map(k => perfOf[k] ? rawAA(perfOf[k]) : Infinity)), topAG = Math.max(...Object.values(perfOf).map(rawAG));
  const stats = (p, sp = specialOf(save, p.id)) => { const q = perfOf[`${p.id}:${sp}`];
    const aa = Math.min(1, rawAA(q) / topAA), ag = rawAG(q) / topAG;
    return {
      axes: [
        { label: 'SPEED', k: 0.7 * q.vmax / best('vmax') + 0.3 * q.accel / best('accel') },
        { label: 'AIR-TO\nGROUND', k: ag },
        { label: 'ARMOR', k: q.tough / best('tough') },
        { label: 'AGILITY', k: agil(q) / 1.03 },
        { label: 'AIR-TO\nAIR', k: aa },
      ],
      // (under it: its flares, and on PC the key that drops them)
      flares: FEATURES.flares && { n: flaresOf(save, p.id, JCFG[p.id][1].flares ?? WEAPONS.flares), up: flareUps(save, p.id), of: FLARE_UP.price.length, price: FLARE_UP.price[flareUps(save, p.id)] || 0, add: FLARE_UP.add, key: isTouchDev ? null : keyIn('flare') },
      tvc: JCFG[p.id][0].postStallAoA ? { key: isTouchDev ? null : keyIn('airbrake') } : null }; };
  // the hangar's weapons box: a pentagon of the special's own (what each axis means depends on the kind; each against a
  // fixed best, ARMS_REF, so weapons to come fit on the same scale), with its figures under the names, in the player's
  // units. LOAD is the lighter and slicker the better (its stores' weight and drag). Gun pods: RATE OF FIRE (all pods
  // together), POWER (damage a round; the calibre), ACCURACY (the jet's own muzzle speed and spread), RANGE (the gun's
  // reach), LOAD. Rockets: CAPACITY, POWER (warhead), FIRE RATE, RANGE (4 km: weapons.js ROCKET.range), LOAD. Long-range
  // missiles: AGILITY (G), RANGE (lock range), POWER (warhead), SPEED (top speed at burnout), LOAD. (Bombs to come:
  // POWER, RADIUS, CAPACITY, ACCURACY, LOAD.)
  const ARMS_REF = { rpm: 8000, round: 2, mv: 1100, spread: 0.003, gunReach: 3000, rockets: 40, warhead: 340, rocketRpm: 1200, rocketReach: 8000,
    g: 40, lock: 40000, mach: 5, kg: 3000, drag: 0.3, bombWarhead: 1500, bombs: 12, radius: 100, groundReach: 12000 };
  const c01 = (x) => Math.max(0.05, Math.min(1, x));
  const dist = (m) => `${units.dist(m).toFixed(1)} ${units.distLabel()}`;
  // (a long-range missile's top speed: launched at ~250 m/s, its motor against its drag)
  const topOf = (L) => { let v = 250; for (let t = 0; t < L.motorTime; t += 0.01) v += (L.thrust - L.drag * v * v) * 0.01; return v; };
  const bars = (id, k) => {
    const S = storeOf(id, k); if (!S) return null;
    const n = countOf(id, k), m = storesOf(k, n), W = JCFG[id][1], Rf = ARMS_REF;
    const kg = m * S.mass, load = { label: 'LOAD', k: c01(1 - 0.6 * kg / Rf.kg - 0.4 * m * S.drag / Rf.drag), sub: [`${Math.round(units.mass(kg))} ${units.massLabel()}`] };
    let axes;
    // (every kind's axes at the same corners, clockwise from the top: POWER; RANGE; the kind's own (gun pods ACCURACY,
    // rockets CAPACITY, missiles SPEED); LOAD; RATE OF FIRE (gun pods, rockets) or AGILITY (missiles). Bombs to come:
    // POWER, ACCURACY in RANGE's corner (they have none), CAPACITY, LOAD, RADIUS)
    if (S.gun) {
      const rpm = m * S.gun.rate * 60, mv = W.muzzleVelocity;
      axes = [{ label: 'POWER', k: S.gun.damage / Rf.round, sub: [`${S.mm} MM`] }, { label: 'RANGE', k: W.gunRange / Rf.gunReach, sub: [dist(W.gunRange)] },
        { label: 'ACCURACY', k: 0.5 * mv / Rf.mv + 0.5 * (1 - W.gunSpread / Rf.spread), sub: [`${Math.round(units.alt(mv))} ${units.altLabel()}/S`] },
        load, { label: 'RATE OF\nFIRE', k: rpm / Rf.rpm, sub: [`${rpm} RPM`] }];
    } else if (k === 'agm' || k === 'gbomb') {
      // (guided ground weapons: POWER (warhead), RANGE (lock range) in RANGE's corner, CAPACITY, LOAD, RADIUS (the blast's reach))
      const A = k === 'agm' ? WEAPONS.agm : BOMB_TYPES.gbomb, reach = k === 'agm' ? A.lockRange : WEAPONS.gbomb.lockRange;
      axes = [{ label: 'POWER', k: A.warhead / Rf.bombWarhead }, { label: 'RANGE', k: reach / Rf.groundReach, sub: [dist(reach)] },
        { label: 'CAPACITY', k: n / Rf.bombs, sub: [`${n}`] }, load, { label: 'RADIUS', k: A.blast / Rf.radius, sub: [`${Math.round(units.alt(A.blast))} ${units.altLabel()}`] }];
    } else if (k === 'bomb' || k === 'bomb250') {
      const BOMB = BOMB_TYPES[k === 'bomb250' ? 'fab250' : 'mk84'];   // (the F-16's big bomb, the Su-25's 250 kg class)
      // (unguided: ACCURACY low, in RANGE's corner; RADIUS the blast's reach; POWER with the bomb's weight class)
      axes = [{ label: 'POWER', k: BOMB.warhead / Rf.bombWarhead, sub: [`${Math.round(units.mass(BOMB.mass) / 10) * 10} ${units.massLabel()}`] }, { label: 'ACCURACY', k: 0.35 },
        { label: 'CAPACITY', k: n / Rf.bombs, sub: [`${n}`] }, load, { label: 'RADIUS', k: BOMB.blast / Rf.radius, sub: [`${Math.round(units.alt(BOMB.blast))} ${units.altLabel()}`] }];
    } else if (k === 'rocket') {
      const rpm = (JCFG[id][0].rocketRate || 10) * 60;
      axes = [{ label: 'POWER', k: WEAPONS.missileWarhead / Rf.warhead }, { label: 'RANGE', k: 7400 / Rf.rocketReach, sub: [dist(7400)] },
        { label: 'CAPACITY', k: n / Rf.rockets, sub: [`${n}`] }, load, { label: 'RATE OF\nFIRE', k: rpm / Rf.rocketRpm, sub: [`${rpm} RPM`] }];
    } else {
      // (long-range or heavy: each its own motor, warhead and turn)
      const L = k === 'heavy' ? JCFG[id][1].heavy : WEAPONS.longRange, mach = topOf(L) / 340, g = L.maxG ?? WEAPONS.missileMaxG;
      axes = [{ label: 'POWER', k: (L.warhead ?? WEAPONS.missileWarhead) / Rf.warhead }, { label: 'RANGE', k: L.lockRange / Rf.lock, sub: [dist(L.lockRange)] },
        { label: 'SPEED', k: mach / Rf.mach, sub: [`MACH ${mach.toFixed(1)}`] }, load, { label: 'AGILITY', k: g / Rf.g, sub: [`${g} G`] }];
    }
    return { name: S.name, desc: S.desc, axes: axes.map(a => ({ ...a, k: c01(a.k) })) };
  };
  const BOMBERS = { img: 'ui/enemies/bomber.png', name: 'Bomber', n: FULL_SLOTS.length };
  // (a ground-attack mission's enemies, counted from its config: fighters, guns, the convoys' APCs, every truck)
  const foesOf = (M2) => { const nConv = (t) => M2.convoys.reduce((n, c) => n + c.types.filter(x => x === t).length, 0);
    const jets = M2.fighters.filter(f => !f.kind), nHeli = M2.fighters.length - jets.length, nH = jets.filter(f => f.heavy).length, allH = nH === jets.length, nF = allH ? 0 : M2.spawn ? M2.spawn.cap - (nH ? Math.round(M2.spawn.cap / 2) : 0) : jets.length - nH;   // (the cap shared: half heavy, when there are any; all of it when every one is)
    const nHs = allH ? (M2.spawn ? M2.spawn.cap : nH) : Math.round((M2.spawn?.cap ?? 0) / 2);
    return [...(nF ? [{ img: 'ui/enemies/fighter.png', name: 'Fighter', n: nF }] : []), ...(nH ? [{ img: 'ui/enemies/heavy.png', name: 'Heavy fighter', n: nHs }] : []), { img: 'ui/enemies/aagun.png', name: 'AA gun', n: M2.bases.reduce((n, b) => n + b.aa, 0) + (M2.hillAA?.length || 0) }, ...(M2.bases.some(b => b.sams?.length) ? [{ img: 'ui/enemies/sam.png', name: 'Missile launcher', n: M2.bases.reduce((n, b) => n + (b.sams?.length || 0), 0) }] : []),
      { img: 'ui/enemies/apc.png', name: 'APC', n: nConv('car') + LAYOUTS[M2.layout].filter(t => t[0] === 'car').length * M2.bases.length }, { img: 'ui/enemies/truck.png', name: 'Truck', n: nConv('truck') + LAYOUTS[M2.layout].filter(t => t[0] === 'truck').length * M2.bases.length }, ...(nHeli ? [{ img: 'ui/enemies/helicopter.png', name: 'Helicopter', n: nHeli }] : [])]; };
  // (Mission 3's waves: fighters (escorts and plain), bombers, ground-attack jets)
  const DN3 = defendRoster(DEFEND), DEF_FOES = [{ img: 'ui/enemies/fighter.png', name: 'Fighter', n: DN3.fighter }, { img: 'ui/enemies/escort.png', name: 'Light fighter', n: DN3.escort }, { img: 'ui/enemies/bomber.png', name: 'Bomber', n: DN3.bomber }, { img: 'ui/enemies/attacker.png', name: 'Attacker', n: DN3.attacker }];
  const DN13 = defendRoster(INTERCEPT), INT_FOES = [{ img: 'ui/enemies/attacker.png', name: 'Attacker', n: DN13.attacker }, { img: 'ui/enemies/escort.png', name: 'Light fighter', n: DN13.escort }];
  // (the air battle: its fighters by type)
  const ANL = airRoster(AIRBATTLE), AIR_FOES = [{ img: 'ui/enemies/fighter.png', name: 'Fighter', n: ANL.fighter }, { img: 'ui/enemies/escort.png', name: 'Light fighter', n: ANL.light }, { img: 'ui/enemies/heavy.png', name: 'Heavy fighter', n: ANL.heavy }];
  const EN = escortRoster(ESCORT), ESC_FOES = [{ img: 'ui/enemies/fighter.png', name: 'Fighter', n: EN.fighter }, { img: 'ui/enemies/escort.png', name: 'Light fighter', n: EN.light }, { img: 'ui/enemies/heavy.png', name: 'Heavy fighter', n: EN.heavy }];
  // (the fighter sweep: its plain fighters; the airfield: every jet on it, and its guns; the launchers' mission: the base's guns and the ridges' launchers)
  const STEALTH_FOES = [{ img: 'ui/enemies/stealth.png', name: 'Stealth fighter', n: airRoster(STEALTH).stealth }];
  const SWEEP_FOES = [{ img: 'ui/enemies/fighter.png', name: 'Fighter', n: airRoster(SWEEP).fighter }];
  const AIRFIELD_FOES = [{ img: 'ui/enemies/fighter.png', name: 'Fighter', n: MISSION9.fighters.length }, { img: 'ui/enemies/aagun.png', name: 'AA gun', n: MISSION9.bases[0].aa }];
  const RIDGE_FOES = [{ img: 'ui/enemies/aagun.png', name: 'AA gun', n: MISSION10.bases[0].aa }, { img: 'ui/enemies/sam.png', name: 'Missile launcher', n: MISSION10.ridgeSams.length }];
  const NIGHT_FOES = [{ img: 'ui/enemies/sam.png', name: 'Missile launcher', n: MISSION12.ridgeSams.length }, { img: 'ui/enemies/aagun.png', name: 'AA gun', n: MISSION12.bases[0].aa }, { img: 'ui/enemies/heavy.png', name: 'Heavy fighter', n: MISSION12.fighters.length }];
  // (the ship missions: the ships by kind, then their aircraft)
  const FLEET_FOES = (M) => [...['carrier', 'destroyer', 'frigate'].map(k => ({ img: `ui/enemies/${k}.png`, name: SHIP_NAME[k], n: M.ships.filter(s => s.type === k).length })),
    { img: 'ui/enemies/fighter.png', name: 'Fighter', n: M.fighters.filter(f => !f.kind && !f.light && !f.heavy).length }, { img: 'ui/enemies/escort.png', name: 'Light fighter', n: M.fighters.filter(f => f.light).length }, { img: 'ui/enemies/heavy.png', name: 'Heavy fighter', n: M.fighters.filter(f => f.heavy).length },
    { img: 'ui/enemies/tiltrotor.png', name: 'Tiltrotor', n: M.fighters.filter(f => f.kind === 'tilt').length }, { img: 'ui/enemies/helicopter.png', name: 'Helicopter', n: M.fighters.filter(f => f.kind === 'heli').length }].filter(f => f.n);
  // (the radar plane and its two escorts (the reinforcements not counted))
  const SURV_FOES = [{ img: 'ui/enemies/awacs.png', name: 'Radar plane', n: 1 }, { img: 'ui/enemies/escort.png', name: 'Light fighter', n: SURVEIL.wave1[0][6][1] }];
  // (the siege: the convoys' vehicles by type, the raiding attackers)
  const SIEGE_FOES = [['tank', 'Tank', 'tank'], ['artillery', 'Artillery', 'artillery'], ['spaag', 'AA gun', 'aagun'], ['car', 'APC', 'apc'], ['truck', 'Truck', 'truck']]
    .map(([k, name, img]) => ({ img: `ui/enemies/${img}.png`, name, n: SIEGE.convoys.reduce((n, c) => n + siegeCols(SIEGE, c).reduce((m, col) => m + col.kinds.filter(u => u === k).length, 0), 0) })).filter(f => f.n)
    .concat([{ img: 'ui/enemies/attacker.png', name: 'Attacker', n: SIEGE.raids.pool }]);
  lobbyRedraw = () => ui.redrawMap();
  const ui = createLobby({
    free: { settings: save.free = freeSettings(save.free), types: FREE_TYPES, units: FREE_UNITS, ships: FREE_SHIPS, hasSea, fleet: (s, m) => freeShips(s, m).map(q => { const p = sail(q.route, q.at * routeLength(q.route) + q.along, q.side); return { type: q.type, x: (p.x + 20000) / 40000, y: (p.z + 20000) / 40000, a: Math.atan2(Math.sin(p.yaw), -Math.cos(p.yaw)) * 180 / Math.PI }; }), spots: freeSpots, fields: (m) => (FREE_FIELDS[m] || []).map(F => { const f = fieldStart(F); return [(f.x + 20000) / 40000, (f.z + 20000) / 40000, f.heading]; }), onChange: (s) => { save.free = s; writeSave(); } },
    stats,
    // (each jet's gun with its rate of fire, every barrel together)
    planes: HANGAR.map(p => ({ ...p, gun: p.gun && { ...p.gun, rpm: Math.round(JCFG[p.id][1].gunRate * 60) }, locked: !isUnlocked('planes', p.id), by: MISSION_NUM[UNLOCKS.find(u => u.planes?.includes(p.id))?.by] || 0 })), fresh: save.fresh, onSeen: seen, plane: HANGAR.some(p => p.id === PLANE) ? PLANE : HANGAR[0].id, drawMap, xp: save.xp || 0,
    // (each mission's recommended loadout, set by hand on the pentagon's scale (window.__roles lists every jet and special's): Missions 1 and 3 want air-to-air, 2 and 4 air-to-ground)
    modes: [
      { id: 'missions', name: 'MISSIONS', tiles: true, missions: [
        { id: 'mission1', num: 1, title: 'MISSION 1', brief: 'Destroy enemy bombers before they bomb the base', foes: [BOMBERS], need: { aa: 0.55 }, done: save.beaten.includes('mission1'), best: save.best?.mission1, locked: !isUnlocked('missions', 'mission1') },
        { id: 'mission2', num: 2, title: 'MISSION 2', brief: 'Destroy the enemy base', foes: foesOf(MISSION2), need: { ag: 0.19 }, done: save.beaten.includes('mission2'), best: save.best?.mission2, locked: !isUnlocked('missions', 'mission2') },
        { id: 'mission9', num: 3, title: 'MISSION 3', brief: 'Destroy all aircraft on the enemy airfield', foes: AIRFIELD_FOES, need: { aa: 0.5, ag: 0.2, any: true }, done: save.beaten.includes('mission9'), best: save.best?.mission9, locked: !isUnlocked('missions', 'mission9') },
        { id: 'mission8', num: 4, title: 'MISSION 4', brief: 'Shoot down all enemy aircraft', foes: SWEEP_FOES, need: { aa: 0.55 }, done: save.beaten.includes('mission8'), best: save.best?.mission8, locked: !isUnlocked('missions', 'mission8') },
        { id: 'mission7', num: 5, title: 'MISSION 5', brief: 'Destroy the enemy radar plane', foes: SURV_FOES, need: { aa: 0.56 }, done: save.beaten.includes('mission7'), best: save.best?.mission7, locked: !isUnlocked('missions', 'mission7') },
        { id: 'mission13', num: 6, title: 'MISSION 6', brief: 'Intercept the attackers before they destroy the airfield', foes: INT_FOES, need: { aa: 0.6 }, done: save.beaten.includes('mission13'), best: save.best?.mission13, locked: !isUnlocked('missions', 'mission13') },
        { id: 'mission10', num: 7, title: 'MISSION 7', brief: 'Destroy the enemy base and avoid missile launchers', foes: RIDGE_FOES, need: { ag: 0.3 }, done: save.beaten.includes('mission10'), best: save.best?.mission10, locked: !isUnlocked('missions', 'mission10') },
        { id: 'mission14', num: 8, title: 'MISSION 8', brief: 'Sink the enemy ships', foes: FLEET_FOES(MISSION14), need: { ag: 0.35 }, done: save.beaten.includes('mission14'), best: save.best?.mission14, locked: !isUnlocked('missions', 'mission14') },
        { id: 'mission6', num: 9, title: 'MISSION 9', brief: 'Destroy all enemy aircraft', foes: AIR_FOES, need: { aa: 0.65 }, done: save.beaten.includes('mission6'), best: save.best?.mission6, locked: !isUnlocked('missions', 'mission6') },
        { id: 'mission5', num: 10, title: 'MISSION 10', brief: 'Stop the convoys before they destroy the base', foes: SIEGE_FOES, need: { ag: 0.4, aa: 0.3 }, done: save.beaten.includes('mission5'), best: save.best?.mission5, locked: !isUnlocked('missions', 'mission5') },
        { id: 'mission3', num: 11, title: 'MISSION 11', brief: 'Intercept the enemies before they destroy the airfield', foes: DEF_FOES, need: { aa: 0.75 }, done: save.beaten.includes('mission3'), best: save.best?.mission3, locked: !isUnlocked('missions', 'mission3') },
        { id: 'mission15', num: 12, title: 'MISSION 12', brief: 'Sink the enemy aircraft carrier', foes: FLEET_FOES(MISSION15), need: { ag: 0.5, aa: 0.35 }, done: save.beaten.includes('mission15'), best: save.best?.mission15, locked: !isUnlocked('missions', 'mission15') },
        { id: 'mission11', num: 13, title: 'MISSION 13', brief: 'Protect bombers until they reach the enemy base', foes: ESC_FOES, need: { aa: 0.75 }, done: save.beaten.includes('mission11'), best: save.best?.mission11, locked: !isUnlocked('missions', 'mission11') },
        { id: 'mission12', num: 14, title: 'MISSION 14', brief: 'Get past the missile launchers and destroy the enemy base', foes: NIGHT_FOES, need: { ag: 0.65 }, done: save.beaten.includes('mission12'), best: save.best?.mission12, locked: !isUnlocked('missions', 'mission12') },
        { id: 'mission16', num: 15, title: 'MISSION 15', brief: 'Shoot down the enemy stealth fighters', foes: STEALTH_FOES, need: { aa: 0.75 }, done: save.beaten.includes('mission16'), best: save.best?.mission16, locked: !isUnlocked('missions', 'mission16') },
        { id: 'mission4', num: 16, title: 'MISSION 16', brief: 'Destroy the enemy bases', foes: foesOf(MISSION4), need: { ag: 0.6, aa: 0.4 }, done: save.beaten.includes('mission4'), best: save.best?.mission4, locked: !isUnlocked('missions', 'mission4') }] },
      // (free flight: its maps as a list, as the tutorials are; it opens on the one last flown)
      { id: 'free', name: 'FREE FLIGHT', list: true, locked: !isUnlocked('missions', 'mission9'), by: MISSION_NUM.mission2,   // (shut until Mission 2 is beaten, which opens Mission 3 with it)
        current: `free:${MAPS.includes(save.map) && isUnlocked('maps', save.map) ? save.map : 'engadin'}`, missions: MAPS.map(m => ({ id: `free:${m}`, title: MAP_NAME[m], pic: `ui/maps/${m}.jpg`, start: [0.5, 0.5, 0], locked: !isUnlocked('maps', m), named: true })) },
      // (the tutorials as a list: the Basic tutorial (the lessons on their two bombers), then the others; no empty boxes for ones to come)
      { id: 'tutorial', name: 'TUTORIAL', list: true, missions: [{ id: 'basic', title: 'BASIC TUTORIAL', stock: true, foes: [{ ...BOMBERS, n: 2 }] },
        // (the air-to-ground lessons alone, on the Su-25: open with it, after Mission 1)
        { id: 'basic2', title: 'AIR-TO-GROUND TUTORIAL', named: true, locked: !isUnlocked('planes', 'su25'), foes: [['truck', 'Truck', 'truck'], ['car', 'APC', 'apc'], ['spaag', 'AA gun', 'aagun']].map(([k, name, img]) => ({ img: `ui/enemies/${img}.png`, name, n: MISSION2.tut.targets.filter(t => t[0] === k).length })).filter(f => f.n) },
        // (the flare lesson alone: one light fighter sure to fire a missile at us; open with Mission 3)
        { id: 'basic3', title: 'FLARES TUTORIAL', named: true, locked: !isUnlocked('missions', 'mission7'), foes: [{ img: 'ui/enemies/escort.png', name: 'Light fighter', n: 1 }] },
        { id: 'basic4', title: 'THRUST VECTORING TUTORIAL', named: true, jet: 'su30', locked: !isUnlocked('planes', 'su30'), foes: [] }] }],   // (the Su-30's cobra: no enemies)
    onPick: showJet,
    special: (id) => specialOf(save, id), onSpecial: setSpecial, bars,
    // (the specials bought with XP: config.js PRICES, save.owned)
    price: (id, k) => owns(save, id, k) ? 0 : priceOf(id, k),
    onFlares: (id, c) => { if ((save.xp || 0) < c) return false; save.xp -= c; audio.buy(); (save.flareUp ||= {})[id] = flareUps(save, id) + 1; writeSave(); return true; },
    onBuy: (id, k) => { const c = priceOf(id, k); if (owns(save, id, k) || (save.xp || 0) < c) return false; save.xp -= c; audio.buy(); (save.owned ||= []).push(`${id}:${k}`); writeSave(); const pk = popKind(k); if (pk) setTimeout(() => acquired(pk), 0); return true; },
    // (free flight's map picked and left picked for a moment: its files start downloading, so START finds them in, as
    // it does the Engadin's; not every map clicked past while browsing)
    onChoose: (id) => { clearTimeout(prefetchT); const m = id.startsWith('free:') ? id.slice(5) : GMS[id] ? GMS[id].map : id === 'basic2' ? MISSION2.map : id === 'mission5' ? SIEGE.map : id === 'mission13' ? INTERCEPT.map : id === 'mission6' ? AIRBATTLE.map : id === 'mission8' ? SWEEP.map : id === 'mission16' ? STEALTH.map : id === 'mission11' ? ESCORT.map : id === 'mission7' || id === 'basic3' ? SURVEIL.map : null; if (m) prefetchT = setTimeout(() => prefetchTerrain(`terrain/${m}/`), 1500); },
    onScreen: (sc) => {
      document.body.classList.toggle('lobby-mis', sc === 'missions');
      if (sc === 'missions') { hangarPose = { p: tw ? tw.p1.clone() : camera.position.clone(), t: look.clone() }; glide(MIS_POSE); }
      // back in the hangar: from where it is now, onto the orbit (looking at the jet, at the allowed distance), not
      // round to where it was before
      // (always about the jet's own point, look: a target taken mid-glide (PLAY opened while still easing back) had
      // left the orbit turning about a spot out toward the doors)
      else if (hangarPose) { const t = look.clone(), d = camera.position.clone().sub(t), n = d.length(); d.divideScalar(n);
        glide({ p: t.clone().addScaledVector(d, allowed(t, d, Math.min(n, hangarPose.p.distanceTo(t)))), t }); }
    },
    onSettings: () => pauseMenu.openSettings(),
    // START: the chosen jet is kept in the save, and the game reloads into the mission
    onPlay: (planeId, mis) => {
      save.plane = planeId;
      if (mis.startsWith('free:')) { save.map = mis.slice(5); mis = 'free'; }   // (free flight on the map picked)
      if (mis === 'mission2' && !save.agDone) mis = 'tutorial2';                 // (its first run: with the air-to-ground lessons)
      if (mis === 'mission7' && !save.flareDone) mis = 'tutorial3';              // (Mission 3's first run: with the flare lesson)
      writeSave();
      if (!isTouch) lockMouse();               // (the click: the mouse is captured now and stays so into the mission)
      setTimeout(() => relaunch(mis, true), 380);   // (after the screen fades out)
    },
  });
  onBindings(() => ui.refresh());   // (the flares' key under the pentagon)
  // what was just opened, told once the lobby is up (save.pops: each told once), one popup after another: free flight
  // (after Mission 2: LATER or CHECK IT OUT, which opens it), then each new jet (New airplane, OK)
  {
    const queue = [];
    if (save.fresh.includes('mode:free') && !save.pops?.free) queue.push(() => ({ k: 'free', box: { title: 'Free flight unlocked!', warn: false,
      extra: '<div class="apop"><img src="ui/pop/free.jpg" alt="" draggable="false"></div>',
      buttons: [{ label: 'LATER' }, { label: 'CHECK IT OUT', act: () => ui.openMode('free') }] } }));
    for (const p of HANGAR) if (save.fresh.includes(p.id) && isUnlocked('planes', p.id) && !save.pops?.['plane:' + p.id])
      queue.push(() => ({ k: 'plane:' + p.id, box: { title: 'New airplane', warn: false, extra: `<div class="apop top"><img src="${p.top}" alt=""></div>`, buttons: [{ label: 'OK', main: true }] } }));
    const next = () => {
      const f = queue.shift(); if (!f) return;
      const { k, box } = f(); (save.pops ||= {})[k] = true; writeSave();
      confirmBox({ ...box, onClose: next });
    };
    // (up the moment the loading screen starts to fade, its picture already in: no wait before the first or between them)
    if (queue.length) {
      for (const f of queue) { const s = /src="([^"]+)"/.exec(f().box.extra)?.[1]; if (s) new Image().src = s; }
      const wait = () => { if (loading.on || document.querySelector('.confirm')) requestAnimationFrame(wait); else next(); }; wait();
    }
  }
  // The lobby's part of the air-to-ground tutorial: once Mission 1 is beaten (and until those lessons are done,
  // save.agDone), a short line high in the centre and a spotlight with an arrow on what to press, one thing at a time,
  // from wherever the player is: the new jet (the Su-25), its rockets (a click on that row, even if it's already the
  // one on), PLAY, MISSIONS, START (which goes into Mission 2 with its lessons: onPlay; MISSIONS opens on Mission 2, and
  // it's picked for them if not). Only what it points at can be clicked (or dragged, or Enter): nothing else, the
  // settings and pause menu aside
  const ltOn = save.beaten.includes('mission1') && !save.agDone && isUnlocked('planes', 'su25');
  const lt = { step: null, rockets: false };
  if (ltOn) {
    document.addEventListener('click', (e) => { if (e.target.closest?.('#lobby .sp[data-sp="rocket"]')) lt.rockets = true; }, true);
    // (everything but the thing pointed at is dead while a step is up)
    const block = (e) => { if (!lt.step || e.target.closest?.(LT[lt.step][1])) return; e.stopPropagation(); e.preventDefault(); };
    for (const t of ['pointerdown', 'mousedown', 'touchstart', 'click', 'dblclick', 'wheel', 'contextmenu']) document.addEventListener(t, block, { capture: true, passive: false });
    addEventListener('keydown', (e) => { if (lt.step && e.code === 'Enter') { e.stopPropagation(); e.preventDefault(); } }, true);
  }
  const LT = {
    jet: ['Select the new aircraft', '#lobby .card[data-jet="su25"]'],
    rockets: ['Equip rockets', '#lobby .arms .sp[data-sp="rocket"]'],
    hangar: ['Go back to HANGAR', '#lobby .tab[data-tab="hangar"]'],
    play: ['Press PLAY', '#lobby .tabs .play'],
    missions: ['Open MISSIONS', '#lobby .mode[data-mode="missions"]'],
    start: ['Start Mission 2', '#lobby .start'],
  };
  const lobbyTut = () => {
    if (!ltOn) return;
    const busy = pauseMenu.isOpen || document.querySelector('#lobby.go') || document.querySelector('.confirm');
    let st = null;
    if (!busy) {
      const sc = ui.screen, pl = ui.plane;
      if (pl !== 'su25' || !lt.rockets || specialOf(save, 'su25') !== 'rocket') st = sc !== 'hangar' ? 'hangar' : pl !== 'su25' ? 'jet' : 'rockets';
      else if (sc === 'hangar') st = 'play';
      else if (ui.mode !== 'missions') st = 'missions';
      else { if (ui.mis !== 'mission2') ui.choose('mission2'); st = 'start'; }
    }
    // (on the PLAY screen the line goes into the empty space under the mode buttons: high in the centre it lay over the mission tiles)
    const cardEl = document.querySelector('#tut .card'), last = (st === 'missions' || st === 'start') && [...document.querySelectorAll('#lobby .modes .mode')].pop()?.getBoundingClientRect();
    if (last && last.width) { const k = +getComputedStyle(cardEl).zoom || 1; Object.assign(cardEl.style, { left: `${(last.left + last.width / 2) / k}px`, top: `${(last.bottom + 26) / k}px` }); }
    else if (cardEl.style.left) cardEl.style.left = cardEl.style.top = '';
    if (st === lt.step) return;
    lt.step = st; overlay.clear();
    if (!st) return;
    const [line, sel] = LT[st], spot = { sel, pad: 6 };
    overlay.say(line); overlay.spot([spot], 0.45); overlay.point([{ ...spot, from: fromFor(sel) }]);
  };
  if (!HANGAR.some(p => p.id === PLANE)) showJet(HANGAR[0].id);   // (a jet picked in the dev kit that isn't on the cards)
  addEventListener('keydown', (e) => { if (e.code === 'Escape' && pauseMenu.isOpen) pauseMenu.close(); });
  document.body.classList.add('lobby');
  window.__lobby = { controls, shelter: h, ui, jets: () => jets, shown: () => shown };   // (dev tests)
  let t = 0;
  lobby = {
    capture: captureEnv, preload, shadows: () => { shadowDirty = 3; },
    frame(dt) {
      t += dt;
      lobbyTut();
      if (tw) {
        tw.t = Math.min(1, tw.t + dt / 1.3); const k = tw.t * tw.t * (3 - 2 * tw.t);
        camera.position.lerpVectors(tw.p0, tw.p1, k); controls.target.lerpVectors(tw.t0, tw.t1, k); camera.lookAt(controls.target);
        if (tw.t >= 1) { tw = null; if (ui.screen === 'hangar') { controls.enabled = true; controls.update(); } }
      } else if (ui.screen === 'hangar') { controls.update(); limitCamera(); }
      h.userData.tick?.(t); renderer.info.reset();   // (the camera stays in the shelter)
      shown.animate(ac, t);
      sky.position.copy(camera.position); camera.updateMatrixWorld(); terrain.update(camera);
      if (shadowDirty > 0) { shadowDirty--; renderer.shadowMap.needsUpdate = true; }
      if (recapture > 0 && --recapture === 0) captureEnv();
      walls.step(); renderer.render(scene, camera); perf(dt);
    },
  };
}
function frame(now) {
  try { frameBody(now); }
  catch (e) { reportError(e, 'frame'); last = now; requestAnimationFrame(frame); }
}
requestAnimationFrame(frame);
// --- dev kit: model viewer -------------------------------------------------------------------
const viewer = {
  on: false, az: 2.4, el: -0.35, dist: 18, drag: null, roll: 0, fov: 40, size: '2560x1440',
  // (save picture: the frozen moment drawn once more at the chosen size, the 3D view alone (no HUD or panels), saved as a
  // PNG; the canvas goes back to the screen's size straight after)
  shoot() {
    const [w, h] = this.size.split('x').map(Number), pr = renderer.getPixelRatio();
    renderer.setPixelRatio(1); renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix(); this.place(); camera.updateMatrixWorld();
    terrain.update(camera); lodStep(camera, h); renderer.render(scene, camera); if (hazeArgs) haze.render(camera, ...hazeArgs);
    canvas.toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `shot-${PLANE}-${w}x${h}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }, 'image/png');
    renderer.setPixelRatio(pr); resize();
  },   // (roll: the camera turned about its line of sight, deg; fov: the lens, deg)
  place() {
    const o = jet.object;
    const d = new THREE.Vector3(Math.sin(this.az) * Math.cos(this.el), Math.sin(this.el), Math.cos(this.az) * Math.cos(this.el)).multiplyScalar(this.dist);
    camera.position.copy(o.position).add(d.applyQuaternion(o.quaternion));
    camera.up.set(0, 1, 0).applyQuaternion(o.quaternion);
    camera.lookAt(o.position);
    if (this.roll) camera.rotateZ(this.roll * Math.PI / 180);
    if (camera.fov !== this.fov) { camera.fov = this.fov; camera.updateProjectionMatrix(); }
  },
};
function setViewer(on) {
  // (the jet stays exactly as it was, frozen with everything else: its surfaces only follow the panel's sliders once
  // one of them is moved)
  viewer.on = on; viewerAnim.active = false;
  document.body.classList.toggle('viewing', on);
  if (lobby) { document.body.classList.toggle('lobby', !on); renderer.shadowMap.autoUpdate = on; lobby.shadows(); }   // (the model viewer moves things: its shadows follow every frame)
  if (!on) document.body.classList.remove('clean');
  if (on) { if (document.pointerLockElement) document.exitPointerLock(); setRunning(false, false); pauseMenu.close(); howTo.show(false); }
  else if (started) pauseMenu.open(); else howTo.show(true);
}
canvas.addEventListener('pointerdown', e => { if (viewer.on) { viewer.drag = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); } });
canvas.addEventListener('pointermove', e => {
  if (!viewer.on || !viewer.drag) return;
  viewer.az -= (e.clientX - viewer.drag[0]) * 0.008;
  viewer.el = THREE.MathUtils.clamp(viewer.el + (e.clientY - viewer.drag[1]) * 0.008, -1.5, 1.5);
  viewer.drag = [e.clientX, e.clientY];
});
canvas.addEventListener('pointerup', () => { viewer.drag = null; });
canvas.addEventListener('wheel', e => { if (viewer.on) { viewer.dist = THREE.MathUtils.clamp(viewer.dist * Math.exp(e.deltaY * 0.001), 4, 60); e.preventDefault(); } }, { passive: false });
// --- dev kit: model viewer (separate static scene) -----------------------------------------------
// the alternative paint schemes, for the model viewer (loaded in the background)
const unmarked = {};
const viewerExtras = () => {
  paintEnemy(enemyProto, 'unmarked').then(o => { unmarked.earlyJet = o; });
  paintEnemy(bomberProto, 'unmarked').then(o => { unmarked.bomber = o; });
  missileSet().catch(e => console.warn('model viewer extras', e));
};
const liveJet = () => jet.object; liveJet.live = true;   // (shown live: animations, afterburner, gear, doors)
// the list, in order: player aircraft (the one being flown shown live; the other loaded, rigged, when picked), enemy
// aircraft, enemy vehicles, the enemy base's buildings (ground.js; loaded when picked), scenes, munitions
const lazyJet = (name, load) => {
  let o = null, loading = null;
  return () => {
    if (!o && !loading) loading = load().then(j => {
      o = j.object;
      models.loaded(name);                                                          // (it's being viewed: show it now)
    }).catch(e => console.warn('model viewer', name, e));
    return o || new THREE.Group();
  };
};
const viewerModels = {
  'F-5': PLANE === 'f5' ? liveJet : lazyJet('F-5', () => loadJet('models/jets/f5.gltf.json', F5)),
  'Su-25': PLANE === 'su25' ? liveJet : lazyJet('Su-25', TEST_JETS.su25[1]),
  'F-16': PLANE === 'f16' ? liveJet : lazyJet('F-16', TEST_JETS.f16[1]),
  'Su-30': PLANE === 'su30' ? liveJet : lazyJet('Su-30', TEST_JETS.su30[1]),
  'F-35': PLANE === 'f35' ? liveJet : lazyJet('F-35', TEST_JETS.f35[1]),
  'F-22': PLANE === 'f22' ? liveJet : lazyJet('F-22', TEST_JETS.f22[1]),
  'enemy: fighter': Object.assign((paint) => paint === 'unmarked' ? unmarked.earlyJet || enemyProto : enemyProto, { paints: ['standard', 'unmarked'] }),
  'enemy: bomber': Object.assign((paint) => paint === 'unmarked' ? unmarked.bomber || bomberProto : bomberProto, { paints: ['standard', 'unmarked'] }),
  'enemy: radar plane': lazyJet('enemy: radar plane', () => (awacsProto ? Promise.resolve(awacsProto) : loadEnemy('awacs')).then(object => ({ object }))),
  ...Object.fromEntries([['vehicle: car', 'car'], ['vehicle: truck', 'truck'], ['vehicle: anti-aircraft gun', 'spaag'], ['vehicle: surface-to-air missile', 'sam'], ['vehicle: tank', 'tank'], ['vehicle: howitzer', 'artillery'], ['base: guard tower', 'tower'], ['base: hangar', 'hangar'], ['base: tent', 'tent']]
    .map(([label, type]) => [label, lazyJet(label, () => loadGround(type).then(object => ({ object })))])),
  'base: whole base': lazyJet('base: whole base', () => import('./mission/base.js').then(m => m.createBase()).then(b => ({ object: b.group }))),
  'scene: shelter': (() => { let h = null; return () => (h ||= createHangar()); })(),   // (the lobby's shelter, inside only; built when first picked)
  'scene: shelter (open)': (() => { let h = null; return () => (h ||= createHangar({ open: true })); })(),
  'weapon: our missile': () => weapons.missileProto,
  ...Object.fromEntries(['aim9', 'aim120', 'r60', 'r77'].map(t => [`weapon: ${t}`, (() => { let m = null; return () => (m ||= makeMissile(t)); })()])),
};
const models = createModelViewer(renderer, canvas, scene.environment, viewerModels, { anim: viewerAnim, jet });
// every weapon of the missile set, each as its own model viewer entry
// (dev kit only: loaded when the model viewer is first opened, the source names are fine here)
const missileSet = async () => {
  const add = (label, src) => {
    const o = new THREE.Group(), c = src.clone(true); o.add(c); o.updateMatrixWorld(true);
    c.position.sub(new THREE.Box3().setFromObject(c).getCenter(new THREE.Vector3()));
    viewerModels['weapon: ' + label] = () => o;
  };
  const set = await loadGltfJson('models/weapons/missiles.gltf.json');
  const root = set.scene.getObjectByName('GLTF_SceneRootNode') || set.scene;
  for (const w of root.children) if (!/^Text/i.test(w.name)) add(w.name.replace(/_\d+$/, '').replace(/_/g, ' '), w);
};
let extrasAsked = false;
function openModels() {
  if (!extrasAsked) { extrasAsked = true; viewerExtras(); }
  if (viewer.on) { setViewer(false); document.querySelectorAll('.lil-gui').forEach(g => { if (g.querySelector('.lil-title')?.textContent === 'cinematic camera') g.style.display = 'none'; }); }
  if (document.pointerLockElement) document.exitPointerLock();
  setRunning(false, false); pauseMenu.close(); howTo.show(false);
  document.body.classList.add('viewing');
  models.open(() => { document.body.classList.remove('viewing', 'clean'); if (started) pauseMenu.open(); else howTo.show(true); });
}
if (DEVKIT) document.getElementById('kit-models').addEventListener('click', e => { e.stopPropagation(); kitMenu.hidden = true; openModels(); });
// Space in the cinematic camera: hide / show every overlay for clean shots (not in the model viewer)
addEventListener('keydown', e => {
  if (e.code !== 'Space' || !viewer.on) return;
  e.preventDefault();
  document.body.classList.toggle('clean');
});
const kitBtn = document.getElementById('devkit'), kitMenu = document.getElementById('devmenu');
// dev kit: level, player aircraft, clear all player data
if (DEVKIT) {
  const lv = document.getElementById('kit-level'), pl = document.getElementById('kit-plane');
  lv.value = TUT_MODE ? 'tutorial' : MODE;
  lv.addEventListener('change', () => relaunch(lv.value));
  pl.value = PLANE;
  const mp = document.getElementById('kit-map'); mp.value = MAP;
  mp.addEventListener('change', () => { save.map = mp.value; writeSave(); relaunch('free'); });
  mp.addEventListener('click', (e) => e.stopPropagation());
  pl.addEventListener('change', () => { save.plane = pl.value; writeSave(); relaunch(WANT); });
  // (two clicks: the browser's confirm dialog is blocked inside the page's frame)
  // (ENEMIES x5: everything of the enemy's at five times its speed, to watch tracks, bomb runs and convoys play out)
  const fk = document.getElementById('kit-foe');
  fk.addEventListener('click', (e) => { e.stopPropagation(); foeK = foeK === 1 ? 5 : 1; fk.textContent = foeK === 1 ? 'ENEMIES x1' : 'ENEMIES x5'; fk.classList.toggle('on', foeK > 1); });
  // (+999999 XP: for trying the hangar's shop; the lobby picks it up on its next run)
  // (RESET WEAPONS: every special bought or given gone, each jet back on its default, the new-weapon popups to show again;
  // RESET TUTORIALS: the basic, flare and thrust-vectoring tutorials and the Su-30's popup not done (Mission 1's first-run tutorial and Mission 2's air-to-ground lessons stay done))
  // (SKIP TUTORIAL: the lessons of the run being flown end here, marked done: a replayed one from the lobby is simply
  // won (Mission complete, no XP); the ones at the start of a mission (Mission 1, 2, 5) hand over to the mission itself)
  document.getElementById('kit-skiptut').addEventListener('click', (e) => { e.stopPropagation(); skipTutorial(); });
  document.getElementById('kit-notut').addEventListener('click', (e) => { e.stopPropagation(); save.flareDone = false; save.beaten = save.beaten.filter(m => !/^basic($|[34])/.test(m)); if (save.pops) delete save.pops.tv; writeSave(); if (MODE === 'lobby') relaunch('lobby'); });
  document.getElementById('kit-noweap').addEventListener('click', (e) => { e.stopPropagation(); save.owned = []; save.specials = {}; save.flareUp = {}; if (save.pops) for (const k of ['bomb', 'gbomb', 'agm']) delete save.pops[k]; writeSave(); if (MODE === 'lobby') relaunch('lobby'); });
  // (UNLOCK EVERYTHING: every jet, mission, free flight map and special open and owned, quietly (no NEW tags or popups);
  // RE-LOCK EVERYTHING: back to a fresh save's unlocks (the F-5, Mission 1, the VALLEY; no mission beaten, no special
  // owned, each jet on its default; XP and the tutorials as they were), the unlock popups to show again)
  document.getElementById('kit-unlock').addEventListener('click', (e) => {
    e.stopPropagation();
    const U = save.unlocked; for (const u of UNLOCKS) for (const k of ['planes', 'missions', 'maps']) for (const id of u[k] || []) if (!(U[k] ||= []).includes(id)) U[k].push(id);
    for (const p of HANGAR) for (const [k] of p.specials || []) if (k !== 'none' && !(save.owned ||= []).includes(`${p.id}:${k}`)) save.owned.push(`${p.id}:${k}`);
    (save.pops ||= {}).free = true; for (const p of HANGAR) save.pops['plane:' + p.id] = true;
    save.tutorialDone = true; writeSave(); if (MODE === 'lobby') relaunch('lobby');
  });
  document.getElementById('kit-relock').addEventListener('click', (e) => {
    e.stopPropagation();
    const U0 = UNLOCKS.find(u => !u.by);
    save.unlocked = { planes: [...U0.planes], missions: [...U0.missions], maps: [...U0.maps] };
    save.beaten = []; save.best = {}; save.owned = []; save.specials = {}; save.flareUp = {}; save.fresh = []; save.plane = 'f5'; save.map = 'engadin';
    if (save.pops) { delete save.pops.free; for (const k of Object.keys(save.pops)) if (k.startsWith('plane:')) delete save.pops[k]; }
    writeSave(); if (MODE === 'lobby') relaunch('lobby');
  });
  document.getElementById('kit-xp').addEventListener('click', (e) => { e.stopPropagation(); save.xp = (save.xp || 0) + 999999; writeSave(); if (MODE === 'lobby') relaunch('lobby'); });
  const clr = document.getElementById('kit-clear'); let armedClear = 0;
  clr.addEventListener('click', (e) => {
    e.stopPropagation();
    if (performance.now() - armedClear > 5000) { armedClear = performance.now(); clr.textContent = 'CLICK AGAIN TO DELETE'; setTimeout(() => { clr.textContent = 'CLEAR ALL PLAYER DATA'; }, 5000); return; }
    clearSave(); try { localStorage.removeItem('thegame.tune2'); } catch { /* */ }
    relaunch('tutorial');                                 // a fresh start: the tutorial
  });
  // (WINDOW: the game as if in a window of CrazyGames' video sizes, with the recorder's strip over it: recorder.js)
  const wn = document.getElementById('kit-window'), wnNow = () => { wn.value = devFrame.name || 'auto'; }; wnNow(); addEventListener('devframe', wnNow);
  wn.addEventListener('change', () => { kitMenu.hidden = true; wn.blur(); forceFrame(wn.value); });
  for (const el of [lv, pl, wn]) el.addEventListener('click', (e) => e.stopPropagation());
}
if (DEVKIT) kitBtn.addEventListener('click', e => { e.stopPropagation(); kitMenu.hidden = !kitMenu.hidden; });
if (DEVKIT) document.getElementById('kit-viewer').addEventListener('click', e => {
  e.stopPropagation(); kitMenu.hidden = true;
  setViewer(true);
  import('./dev.js').then(m => m.openViewer(viewerAnim, () => setViewer(false), jet.damage, jet, viewer));
});

// touch screens: drag to aim, throttle slider, fire and switch buttons, bigger hit radius
if (isTouch) {
  document.body.classList.add('touch');
  weapons.S.hitScale = 1.5;
  document.body.classList.toggle('noflare', !FEATURES.flares);   // (flares off for now: no FLARE button)
  touchUi = createTouch(document.getElementById('touch'), {
    ab: PCFG.afterburner !== 'none',
    onLook: (dx, dy) => { if (running) { const k = settings.mouseSens || 1; mouseDX += dx * k; mouseDY += dy * k; if (dx || dy) lookT = performance.now(); } },
    onThrottle: (v) => { if (tutAllow.throttle) { ac.throttle = v; tut.thrTouch = true; } },
    onFire: (on) => { if (running && !dead && !overlay.open) weapons.setFiring(on, performance.now() / 1000); },
    onAirbrake: (on) => { touchBrake = on; if (on && tutAllow.brake) tut.brakeTouch = true; },
    onFlare: (on) => { touchFlare = on; if (on) flareLatch = 0.12; },
    onZoom: (on) => { rig.zooming = on; },
    onGear: () => { if (running && !dead) toggleGear(); },
    onPause: pauseNow,
  });
  applyLayout();                                         // (the player's own button positions, if moved)
}

window.__game = { startEnding, haze, ac, rig, terrain, camera, jet, renderer, scene, weapons, hostile, bases, crash, wreck, tut, overlay, mission, viewerAnim, ending, state: () => ({ running, locked, started, dead, halt: [...(halt.reasons?.() || [])] }), go: () => setRunning(true), setAreaT: (v) => { areaT = v; } };

// --- the end of loading: nothing shows until everything is in. Every file and texture fetched (the shelter's, the
// paints...), the lobby's reflections captured, every shader compiled and every texture on the GPU (hidden things too:
// effects, wrecks, the vapour cone, so nothing stalls the first time it shows), a few frames drawn behind the cover
// (the HUD laid out), then the screen fades and it starts: straight into flying after a click (START), else (the
// first entry, the mouse not captured yet) HOW TO PLAY over the blurred scene
async function warm(root, cam = camera) {
  const hidden = [];
  root.traverse(o => { if (!o.visible) { hidden.push(o); o.visible = true; } });
  // (never waits for ever: a driver that never reports a program ready must not hold the loading screen; whatever
  // isn't compiled by then compiles on first use)
  try { await within(renderer.compileAsync ? renderer.compileAsync(root, cam, scene) : renderer.compile(root, cam, scene), 12000); } catch { /* not fatal: they compile on first use */ }
  for (const o of hidden) o.visible = false;
  const seen = new Set();
  root.traverse(o => { for (const m of [].concat(o.material || [])) for (const v of Object.values(m)) if (v?.isTexture && !seen.has(v)) { seen.add(v); try { renderer.initTexture(v); } catch { /* */ } } });
}
function frames(n) { return within(new Promise(r => { const f = () => (--n <= 0 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), 3000); }
// a wait with a limit: done when it's done or after ms, whichever is first (the loading screen never sticks on one)
function within(p, ms) { return Promise.race([Promise.resolve(p), new Promise(r => rawTimeout(r, ms))]); }
loading.mark('build');
await loading.quiet(); if (gone()) return;
window.__loadStage = 'decode';
await within(Promise.all([document.fonts?.ready, ...[...document.images].map(i => i.decode?.().catch(() => {}))]), 4000);
loading.mark('quiet'); await loading.frame();
if (MODE !== 'lobby' && !(fromClick && (isTouch || document.pointerLockElement))) howTo.ready();   // (its clip, in while the shaders compile)
lobby?.capture();
window.__loadStage = 'shaders';
await warm(scene); if (gone()) return;
loading.mark('shaders');
ready = true; window.__loadStage = 'ready';
const fly = MODE !== 'lobby' && fromClick && (isTouch || !!document.pointerLockElement);
setRunning(wantStart || fly);
haltSync(); haltCheck(halt.on);   // (already halted as the run starts: straight to the pause menu)
if (fly) resume();
await frames(4); if (gone()) return;
loading.mark('frames');
loading.end(); portal.loaded();
setTimeout(() => { try { sessionStorage.removeItem('thegame.lost'); sessionStorage.removeItem('thegame.late'); } catch { /* */ } }, 20000);
if (!isTouch) lobby?.preload();   // (phones: a jet comes in when it's picked, never all six in memory at once)
}
