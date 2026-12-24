// The scene editor (editor.html, built on its own: npm run editor): pictures of the game's jets, posed by hand. You fly
// a free camera (WASD, the mouse looks round); picking a jet puts it right in front of you; click one to select it,
// drag it about, set the move it was in; click away and the panel is the picture's own: lens, hour, backdrop, light.
// Space hides everything but the picture. Nothing moves by itself: it draws only when something has changed.
import * as THREE from 'three';
import { WORLD } from '../config.js';
import { createSky, setSun, setTimeOfDay, clockText, OPEN_SKY } from '../world/sky.js';
import { loadTerrain, lightUp } from '../world/terrain.js';
import { TYPES, MOVES, newJet, buildJet, specialsOf, burns, bankOf } from './jet.js';
import { SCENES } from './scenes.js';
import { CREDITS } from '../credits.js';

const $ = (q) => document.querySelector(q), D2R = Math.PI / 180, clamp = THREE.MathUtils.clamp;
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
// (a request the host leaves hanging is asked again)
const get0 = window.fetch.bind(window);
window.fetch = async (...a) => { for (let n = 0; ; n++) { try { const c = new AbortController(), t = setTimeout(() => c.abort(), 25000 * (n + 1)), r = await get0(a[0], { ...a[1], signal: c.signal }), b = await r.blob(); clearTimeout(t); return new Response(b, { status: r.status, headers: r.headers }); } catch (e) { if (n > 2) throw e; } } };

// ---------------------------------------------------------------- the world
const canvas = $('#game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance', reversedDepthBuffer: true });
renderer.localClippingEnabled = true; renderer.toneMapping = THREE.NeutralToneMapping;
const MAXPX = Math.min(renderer.capabilities.maxTextureSize, renderer.getContext().getParameter(renderer.getContext().MAX_RENDERBUFFER_SIZE), 7680);
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(40, 1, renderer.capabilities.reversedDepthBuffer ? 0.05 : 0.5, 160000);
const sky = createSky(); scene.add(sky);
const sunDir = setSun(), sun = new THREE.DirectionalLight(0xffffff, WORLD.sunIntensity), hemi = new THREE.HemisphereLight(0xffffff, 0x5a5444, 0.9);
scene.add(sun, sun.target, hemi);
const pmrem = new THREE.PMREMGenerator(renderer), envScene = new THREE.Scene(); envScene.add(createSky());
// the studio light: from the camera's own side, whatever way it looks: [colour, strength, right, up, ahead]
const STUDIO = [[0xe6eeff, 1.5, 5, 25, -60], [0xf4f7ff, 4.6, -20, 70, -35], [0xffd9b8, 1.3, -60, 10, -30], [0x6f95ff, 1.6, 40, 20, 90]].map(([c, i, ...at]) => { const l = new THREE.DirectionalLight(c, i); scene.add(l, l.target); return { l, i, at }; });

const PLACES = { zermatt: 'Summit', jungfrau: 'Glacier', engadin: 'Valley', rhone: 'Plains', lucerne: 'Lake', ticino: 'Gorge', jura: 'Ridge', coast: 'Coast', none: 'Sky only' };
const SPOT = { engadin: [-6500, 15500], coast: [0, 6000] };            // (where each map's origin for the scene is; else its middle)
const SHAPES = { wide: ['Wide', 16 / 9, [[1920, 1080], [2560, 1440], [3840, 2160]]], square: ['Square', 1, [[800, 800], [1600, 1600], [2400, 2400]]], tall: ['Tall', 2 / 3, [[800, 1200], [1600, 2400], [2400, 3600]]] };

let terrain = null, terrainMap = '';
// (what the jets' effects ask of the ground: the map that's in)
const ground = { heightAt: (x, z) => terrain ? terrain.heightAt(x, z) : 0, isWater: () => false, solids: [] };
const origin = new THREE.Vector3();

// ---------------------------------------------------------------- the scene as data (kept, undone, copied)
const fresh = () => ({ v: 1, map: 'zermatt', tod: 18.1, studio: 0.7, shape: 'wide', above: 1500, cam: { p: [0, 0, 0], az: 45, el: 5, roll: 0, fov: 40 }, jets: [] });
let S = fresh(), sel = null, jets = [], busy = 0, dirty = true, hold = false;
const byData = (d) => jets.find(j => j.d === d);
const camQ = new THREE.Quaternion(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _w = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), FWD = new THREE.Vector3(0, 0, 1);
const dirOf = (az, e, out = new THREE.Vector3()) => out.set(Math.sin(az * D2R) * Math.cos(e * D2R), Math.sin(e * D2R), -Math.cos(az * D2R) * Math.cos(e * D2R));
function quatOf(c, out = new THREE.Quaternion()) {
  const D = dirOf(c.az, c.el), r = new THREE.Vector3().crossVectors(D, UP).normalize(), u = new THREE.Vector3().crossVectors(r, D);
  return out.setFromRotationMatrix(_m.makeBasis(r, u, D.negate())).multiply(_q.setFromAxisAngle(FWD, c.roll * D2R));
}
function setCam() {
  const c = S.cam; quatOf(c, camQ); camera.position.fromArray(c.p).add(origin); camera.quaternion.copy(camQ);
  camera.fov = c.fov; camera.aspect = SHAPES[S.shape][1]; camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
}
const place3 = (c, [fx, fy, d]) => { const tn = Math.tan(c.fov * D2R / 2); return new THREE.Vector3(fx * tn * SHAPES[S.shape][1] * d, fy * tn * d, -d).applyQuaternion(quatOf(c)).add(_v.fromArray(c.p)); };
const facing = (c, n, u) => { const Zz = new THREE.Vector3(...n).normalize(), Y = new THREE.Vector3(...u); Y.addScaledVector(Zz, -Y.dot(Zz)).normalize(); const Xx = new THREE.Vector3().crossVectors(Y, Zz); return quatOf(c).multiply(new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(Xx, Y, Zz))); };

function fromStart(P) {
  const s = { ...fresh(), map: P.map, tod: P.tod, studio: P.studio, shape: S.shape, above: P.y, cam: { p: [0, 0, 0], az: P.cam[0], el: P.cam[1], roll: P.cam[2], fov: P.fov } };
  s.jets = P.jets.map(({ n, u, at, ...o }) => ({ ...newJet(o.type), ...o, p: place3(s.cam, at).toArray(), q: facing(s.cam, n, u).toArray() }));
  return s;
}

// undo: the scene after every finished change
const past = []; let step = -1;
function keep() {
  const j = JSON.stringify(S); if (past[step] === j) return;
  past.length = step + 1; past.push(j); if (past.length > 80) past.shift(); step = past.length - 1;
  try { localStorage.setItem('jet-editor', j); } catch { /* (no storage: only for this visit) */ }
  buttons();
}
const buttons = () => { $('#undo').disabled = step < 1; $('#redo').disabled = step >= past.length - 1; };
function walk(n) { if (busy || step + n < 0 || step + n >= past.length) return; step += n; buttons(); open(JSON.parse(past[step])); }

async function working(text, fn) {
  busy++; const b = $('#busy'); b.hidden = false; b.firstChild.data = text;
  try { return await fn(k => b.lastElementChild.style.setProperty('--k', k * 100 + '%')); }
  catch (e) { console.error(e); hint('That didn’t load. Check your connection and try again.'); return null; }
  finally { if (!--busy) { b.hidden = true; b.lastElementChild.style.setProperty('--k', '0%'); } dirty = true; }
}

// a scene taken on: jets of the same kind are kept, the rest fetched
async function open(next) {
  const i = sel ? S.jets.indexOf(sel.d) : -1;
  S = next; for (const d of S.jets) { if (!TYPES[d.type]) d.type = 'f16'; Object.assign(d, { ...newJet(d.type), ...d }); }
  sel = null;
  const old = jets; jets = [];
  await working('Loading', async (bar) => {
    await world();
    // (a scene of our own to start from: its height is over the ground there)
    if (S.above != null) { const h = S.above + ground.heightAt(origin.x, origin.z); delete S.above; S.cam.p[1] += h; for (const d of S.jets) d.p[1] += h; }
    let n = 0;
    for (const d of S.jets) {
      const k = old.findIndex(j => j.d.type === d.type && j.d.special === d.special);
      let j; if (k >= 0) { j = old.splice(k, 1)[0]; for (const q in j.d) delete j.d[q]; Object.assign(j.d, d); S.jets[S.jets.indexOf(d)] = j.d; } else j = await buildJet(d, scene, ground, renderer);
      j.settle(); j.place(origin); touch(j, true); jets.push(j); bar(++n / S.jets.length); draw(); await new Promise(r => setTimeout(r));
    }
    for (const j of old) j.remove();
  });
  sel = jets.find(j => S.jets.indexOf(j.d) === i) || null; panel(); dirty = true;
}

// the hour and the place
let todSet = null;
function hour() {
  if (todSet === S.tod) return; todSet = S.tod;
  const L = setTimeOfDay(S.tod); sun.color.copy(L.sunColor); hour.sunK = L.sunK; hour.night = L.night;
  hemi.color.copy(L.hemiSky); hemi.groundColor.copy(L.hemiGround); hemi.intensity = 0.9 * L.hemiK; renderer.toneMappingExposure = L.exposure;
  hour.env?.dispose(); hour.env = pmrem.fromScene(envScene, 0, 1, 2000); scene.environment = hour.env.texture;
  if (terrain) { if (L.night > 0.01 && !terrain.lit) { terrain.lit = true; lightUp(terrain, `terrain/${terrainMap}/`).then(() => { dirty = true; }); } if (terrain.lights) terrain.lights.visible = L.night > 0.01; }
}
async function world() {
  hour();
  const m = S.map === 'none' ? '' : S.map;
  if (m && m !== terrainMap) {
    const t = await loadTerrain(`terrain/${m}/`);
    if (terrain) { scene.remove(terrain.group); for (const u of Object.values(terrain.uniforms)) u.value?.isTexture && u.value.dispose(); terrain.group.traverse(o => o.geometry?.dispose()); }
    terrain = t; terrainMap = m; terrain.lit = hour.night > 0.01; scene.add(t.group);
    const [x, z] = SPOT[m] || [0, 0]; origin.set(x, 0, z);
  }
  if (terrain) terrain.group.visible = !!m;
  OPEN_SKY.value = m ? 0 : 1;
}

// ---------------------------------------------------------------- drawing
const late = new Set();     // (jets whose air is to be flown again)
function touch(j, pose = false) { if (pose) j.posed = false; late.add(j); dirty = true; }
function lights() {
  const k = S.studio, near = middle();
  const r = _w.set(1, 0, 0).applyQuaternion(camQ).clone(), u = new THREE.Vector3(0, 1, 0).applyQuaternion(camQ), f = new THREE.Vector3(0, 0, -1).applyQuaternion(camQ);
  sun.intensity = WORLD.sunIntensity * hour.sunK * (1 - 0.65 * k); sun.position.copy(near).addScaledVector(sunDir, 1000); sun.target.position.copy(near); sun.target.updateMatrixWorld();
  for (const { l, i, at } of STUDIO) { l.intensity = i * k; l.position.copy(near).addScaledVector(r, at[0]).addScaledVector(u, at[1]).addScaledVector(f, at[2]); l.target.position.copy(near).addScaledVector(f, 25); l.target.updateMatrixWorld(); }
  scene.environmentIntensity = (0.25 + 0.75 * (1 - hour.night)) * (1 - 0.55 * k);
  for (const j of jets) j.studio(k);
}
// the middle of the jets (none: a point ahead)
const middle = () => { if (!jets.length) return dirOf(S.cam.az, S.cam.el).multiplyScalar(40).add(camera.position); const c = new THREE.Vector3(); for (const j of jets) c.add(j.pos || _v.fromArray(j.d.p).add(origin)); return c.multiplyScalar(1 / jets.length); };
function draw(bare = false) {
  setCam(); hour();
  for (const j of jets) j.place(origin);
  lights();
  for (const j of jets) { if (!j.posed) { j.pose(); j.posed = true; } else j.pose(1); }
  for (const j of late) if (jets.includes(j)) j.air(camera);
  late.clear();
  sky.position.copy(camera.position); sky.visible = !bare;
  const land = !!terrain && S.map !== 'none'; if (terrain) terrain.group.visible = land && !bare;
  if (land && !bare) terrain.update(camera);
  for (const j of jets) j.draw(camera);
  renderer.setClearColor(0, bare ? 0 : 1);
  renderer.render(scene, camera);
  if (!bare) for (const j of jets) j.shimmer(camera);
}
function fit() {
  const st = $('#stage').getBoundingClientRect(), clean = document.body.classList.contains('clean'), pad = clean ? 0 : 12, A = SHAPES[S.shape][1];
  const W = Math.max(st.width - pad * 2, 80), H = Math.max(st.height - pad * 2, 80), w = Math.floor(Math.min(W, H * A)), h = Math.floor(w / A), pr = Math.min(devicePixelRatio || 1, 2);
  if (fit.w !== w || fit.h !== h || fit.pr !== pr) { fit.w = w; fit.h = h; fit.pr = pr; renderer.setPixelRatio(pr); renderer.setSize(w, h); dirty = true; }
}
addEventListener('resize', () => { fit(); dirty = true; });

const keys = new Set(); let was = 0, flew = false;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - was) / 1000, 0.1); was = now;
  if (keys.size && !busy) fly(dt); else if (flew) { flew = false; keep(); }
  if (!dirty || hold) return; dirty = false;
  fit(); draw(); marks(); live();
}
// the free camera: quick far from the jets, gentle close to them
function fly(dt) {
  let near = 400; for (const j of jets) near = Math.min(near, camera.position.distanceTo(j.pos) * 0.8);
  const v = clamp(near, 6, 400) * (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 5 : 1) * dt, k = (a, b) => (keys.has(a) ? 1 : 0) - (keys.has(b) ? 1 : 0);
  _v.set(k('KeyD', 'KeyA'), 0, k('KeyS', 'KeyW')).applyQuaternion(camQ); _v.y += k('KeyE', 'KeyQ');
  if (_v.lengthSq() < 1e-6) return;
  shift(_v.multiplyScalar(v)); flew = true;
}
function shift(d) {
  const c = S.cam; c.p[0] += d.x; c.p[1] += d.y; c.p[2] += d.z;
  if (terrain && S.map !== 'none') c.p[1] = Math.max(c.p[1], terrain.heightAt(c.p[0] + origin.x, c.p[2] + origin.z) + 3);
  setCam(); dirty = true; live();
}

// ---------------------------------------------------------------- the selected jet's frame, on the picture
function rectOf(j) {
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (const c of j.cloud) {
    _v.copy(c).applyMatrix4(j.jet.object.matrixWorld);
    if (_w.copy(_v).applyMatrix4(camera.matrixWorldInverse).z > -0.3) return null;
    _v.project(camera); const x = (_v.x + 1) / 2 * fit.w, y = (1 - _v.y) / 2 * fit.h; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  return [x0, y0, x1, y1];
}
function marks() {
  const s = $('#sel'), r = sel && rectOf(sel); if (!r || r[2] < 0 || r[0] > fit.w || r[3] < 0 || r[1] > fit.h) { s.style.display = 'none'; return; }
  Object.assign(s.style, { display: 'block', left: r[0] + 'px', top: r[1] + 'px', width: r[2] - r[0] + 'px', height: r[3] - r[1] + 'px' });
  // (the handle kept inside the picture)
  const b = $('#turn'); b.style.left = clamp(r[2] + 6, 4, fit.w - 42) - r[0] + 'px'; b.style.top = clamp((r[1] + r[3]) / 2 - 19, 4, fit.h - 42) - r[1] + 'px';
}
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
const aim = (e) => { const r = canvas.getBoundingClientRect(); ndc.set((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2); ray.setFromCamera(ndc, camera); return ray.ray; };
function pick(e) {
  const R = aim(e), hits = [], inv = new THREE.Matrix4(), lr = new THREE.Ray();
  for (const j of jets) { inv.copy(j.jet.object.matrixWorld).invert(); lr.copy(R).applyMatrix4(inv); const p = lr.intersectBox(j.box, _v); if (p) hits.push([p.applyMatrix4(j.jet.object.matrixWorld).distanceTo(R.origin), j]); }
  if (!hits.length) return null; if (hits.length === 1) return hits[0][1];
  // (several under the pointer: the one whose skin it's on)
  hits.sort((a, b) => a[0] - b[0]);
  for (const [, j] of hits) if (ray.intersectObject(j.jet.object, true).some(h => h.object.visible && h.object.material?.isMeshStandardMaterial)) return j;
  return hits[0][1];
}
function select(j) { if (sel === j) return; sel = j; panel(); dirty = true; }

// ---------------------------------------------------------------- mouse and fingers
let drag = null; const fingers = new Map();
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('pointerdown', e => {
  if (busy) return; canvas.focus({ preventScroll: true }); canvas.setPointerCapture(e.pointerId); fingers.set(e.pointerId, [e.clientX, e.clientY]);
  if (fingers.size === 2) { drag = { kind: 'pinch', d: spread() }; return; }
  const clean = document.body.classList.contains('clean'), j = clean || e.button === 2 ? null : pick(e);
  drag = { kind: e.button === 2 || e.altKey ? 'orbit' : j ? 'jet' : 'look', j, x: e.clientX, y: e.clientY, moved: 0 };
  if (drag.kind === 'jet') { select(j); const z = -_v.copy(j.pos).applyMatrix4(camera.matrixWorldInverse).z; drag.z = z; drag.off = j.pos.clone().sub(onPlane(e, z)); canvas.style.cursor = 'grabbing'; }
  if (drag.kind === 'orbit') { const c = sel ? sel.pos.clone() : middle(); drag.at = c; }
});
const spread = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
// the point under the pointer at a depth z ahead of the camera
const onPlane = (e, z) => { const R = aim(e); _w.set(0, 0, -1).applyQuaternion(camQ); return R.direction.clone().multiplyScalar(z / R.direction.dot(_w)).add(R.origin); };
canvas.addEventListener('pointermove', e => {
  if (!drag) { if (!busy && e.pointerType === 'mouse' && !document.body.classList.contains('clean')) canvas.style.cursor = pick(e) ? 'grab' : ''; return; }
  if (fingers.has(e.pointerId)) fingers.set(e.pointerId, [e.clientX, e.clientY]);
  if (drag.kind === 'pinch') { if (fingers.size < 2) return; const d = spread(); dolly((d - drag.d) * 0.01); drag.d = d; return; }
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; drag.moved += Math.abs(dx) + Math.abs(dy); drag.e = e;
  if (drag.moved < 4) return;
  const c = S.cam;
  if (drag.kind === 'jet') { moveJet(e); }
  else if (drag.kind === 'look') { const k = c.fov / fit.h; swing(-dx * k, dy * k); }      // (the picture follows the hand)
  else { const az = c.az, e0 = c.el; const q0 = quatOf(c); c.az = az + dx * 0.35 + 720; c.az %= 360; c.el = clamp(e0 + dy * 0.35 * -1, -89, 89); const q = quatOf(c).multiply(q0.invert()); const p = _v.fromArray(c.p).add(origin).sub(drag.at).applyQuaternion(q).add(drag.at).sub(origin); c.p = p.toArray(); shift(_w.set(0, 0, 0)); }
});
function swing(dAz, dEl) { const c = S.cam, r = c.roll * D2R; c.az = (c.az + (dAz * Math.cos(r) - dEl * Math.sin(r)) / Math.max(Math.cos(c.el * D2R), 0.15) + 720) % 360; c.el = clamp(c.el + dEl * Math.cos(r) + dAz * Math.sin(r), -89, 89); setCam(); dirty = true; live(); }
function moveJet(e) { const j = drag.j, p = onPlane(e, drag.z).add(drag.off); j.d.p = p.sub(origin).toArray(); touch(j); live(); }
const drop = (e) => {
  fingers.delete(e.pointerId); if (!drag || fingers.size) return;
  const d = drag; drag = null; canvas.style.cursor = '';
  if (d.moved < 4 && d.kind === 'look') { if (document.body.classList.contains('clean')) { if (e.pointerType !== 'mouse') clean(false); } else select(null); }
  else if (d.moved >= 4 || d.scrolled) keep();
};
canvas.addEventListener('pointerup', drop); canvas.addEventListener('pointercancel', drop);
// the wheel: forward and back; with a jet held, the jet itself nearer or further
let wheelT = 0;
canvas.addEventListener('wheel', e => {
  e.preventDefault(); if (busy) return; const k = clamp(-e.deltaY * (e.deltaMode ? 30 : 1), -240, 240) / 1000;
  if (drag?.kind === 'jet') { drag.z = Math.max(drag.z * Math.exp(k), 6); drag.off.multiplyScalar(Math.exp(k)); drag.scrolled = true; moveJet(e); return; }
  dolly(k, e); clearTimeout(wheelT); wheelT = setTimeout(keep, 400);
}, { passive: false });
function dolly(k, e) { let near = 150; for (const j of jets) near = Math.min(near, camera.position.distanceTo(j.pos)); const D = e ? aim(e).direction : _w.set(0, 0, -1).applyQuaternion(camQ); shift(D.clone().multiplyScalar(Math.max(near, 8) * k)); }
canvas.addEventListener('dblclick', e => { const j = pick(e); if (j) { select(j); centre(j); keep(); } });
function centre(j) { const D = _v.copy(j.pos).sub(camera.position).normalize(); S.cam.az = (Math.atan2(D.x, -D.z) / D2R + 360) % 360; S.cam.el = Math.asin(clamp(D.y, -1, 1)) / D2R; setCam(); dirty = true; live(); }
// the round handle: turns the jet as a ball under the hand; with Shift it leans about the line of sight
{
  const b = $('#turn'); let at = null;
  b.addEventListener('pointerdown', e => { at = [e.clientX, e.clientY]; b.setPointerCapture(e.pointerId); e.stopPropagation(); });
  b.addEventListener('pointermove', e => {
    if (!at || !sel) return; const dx = e.clientX - at[0], dy = e.clientY - at[1]; at = [e.clientX, e.clientY];
    const q = new THREE.Quaternion().fromArray(sel.d.q), ax = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(camQ);
    if (e.shiftKey) q.premultiply(_q.setFromAxisAngle(ax(0, 0, 1), -dx * 0.01)); else { q.premultiply(_q.setFromAxisAngle(ax(0, 1, 0), dx * 0.01)); q.premultiply(_q.setFromAxisAngle(ax(1, 0, 0), dy * 0.01)); }
    sel.d.q = q.normalize().toArray(); touch(sel); live();
  });
  const up = () => { if (at) { at = null; keep(); } }; b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
}

// ---------------------------------------------------------------- keys
function clean(on = !document.body.classList.contains('clean')) { document.body.classList.toggle('clean', on); canvas.focus({ preventScroll: true }); fit(); dirty = true; }
addEventListener('keydown', e => {
  if (!$('#over').hidden) { if (e.code === 'Escape') closeOver(); return; }
  if (/TEXTAREA|SELECT/.test(e.target.tagName)) return;
  const mod = e.ctrlKey || e.metaKey;
  if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) clean(); return; }
  if (mod && e.code === 'KeyZ') { e.preventDefault(); walk(e.shiftKey ? 1 : -1); return; }
  if (mod && e.code === 'KeyY') { e.preventDefault(); walk(1); return; }
  if (mod && e.code === 'KeyD') { e.preventDefault(); if (sel) twin(); return; }
  if (mod || busy) return;
  if (e.code === 'Escape') { if (document.body.classList.contains('clean')) clean(false); else select(null); }
  if (e.code === 'Delete' || e.code === 'Backspace') { if (sel) removeJet(); }
  if (/^Key[WASDQE]$|^Shift/.test(e.code)) keys.add(e.code);
});
addEventListener('keyup', e => keys.delete(e.code)); addEventListener('blur', () => keys.clear());
addEventListener('keyup', e => { if (e.code === 'Space') e.preventDefault(); });   // (Space never presses a button)

// ---------------------------------------------------------------- adding, copying, removing
async function addJet(type, from = null) {
  if (busy) return; const c = S.cam, d = from ? { ...structuredClone(from), seed: 1 + Math.floor(Math.random() * 1e6) } : newJet(type);
  const tn = Math.tan(c.fov * D2R / 2), A = SHAPES[S.shape][1], far = 19 / (0.95 * tn * Math.min(A, 1.6));
  if (from) d.p = place3(c, [0, 0, 1]).sub(_v.fromArray(c.p)).cross(UP).normalize().multiplyScalar(17).add(_v.fromArray(from.p)).toArray();
  else {
    // right in front of the camera; somewhere free if a jet's already there
    const taken = jets.map(j => _v.copy(j.pos).project(camera).clone()), spots = [[0, 0], [0, 0.55], [0, -0.55], [-0.55, 0.3], [0.55, -0.3], [0.55, 0.4], [-0.55, -0.4]];
    const s = spots.find(([x, y]) => !taken.some(t => t.z < 1 && Math.hypot((t.x - x) * A, t.y - y) < 0.5)) || [Math.random() - 0.5, Math.random() - 0.5];
    d.p = place3(c, [...s, far]).toArray(); d.q = facing(c, [-0.86, 0.06, 0.5], [0.05, 0.95, -0.12]).toArray();
  }
  const j = await working(`Loading the ${TYPES[d.type].name}`, () => buildJet(d, scene, ground, renderer)); if (!j) return;
  S.jets.push(d); jets.push(j); j.place(origin); touch(j, true); sel = null; select(j); keep();
}
const twin = () => addJet(sel.d.type, sel.d);
function removeJet() { const j = sel; jets.splice(jets.indexOf(j), 1); S.jets.splice(S.jets.indexOf(j.d), 1); j.remove(); select(null); keep(); }
async function rearm(k) {
  const j = sel, d = j.d; d.special = k;
  const n = await working('Changing the weapons', () => buildJet(d, scene, ground, renderer)); if (!n) return;
  jets[jets.indexOf(j)] = n; j.remove(); n.place(origin); touch(n, true); sel = n; panel(); keep();
}

// ---------------------------------------------------------------- the panel
let rows = [];     // (what each slider shows, read again as things move: live())
const live = () => { for (const r of rows) r(); };
function slider(name, get, set, { min = 0, max = 1, step = 0.01, text = v => Math.round(v * 100) + '%' } = {}) {
  const i = el('input', { type: 'range', min, max, step }), o = el('output'), show = () => { const v = get(); if (document.activeElement !== i || !i.matches(':active')) i.value = v; o.textContent = text(v); };
  i.addEventListener('input', () => { set(+i.value); dirty = true; o.textContent = text(get()); live(); }); i.addEventListener('change', keep);
  rows.push(show); show(); return el('label', { className: 'row' }, el('span', {}, name, o), i);
}
const tick = (name, get, set) => { const i = el('input', { type: 'checkbox', checked: get() }); i.addEventListener('change', () => { set(i.checked); dirty = true; keep(); }); return el('label', { className: 'tick' }, i, name); };
const press = (text, fn, props = {}) => { const b = el('button', { type: 'button', textContent: text, ...props }); b.addEventListener('click', fn); return b; };
function choice(cls, list, get, set) { const g = el('div', { className: 'grid ' + cls }), bs = list.map(([k, kids]) => { const b = el('button', { type: 'button' }, ...[kids].flat()); b.addEventListener('click', () => set(k)); g.append(b); return [k, b]; }); const show = () => { for (const [k, b] of bs) { b.classList.toggle('on', get() === k); b.setAttribute('aria-pressed', get() === k); } }; rows.push(show); show(); return g; }
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
// a jet's heading, climb and bank against the horizon (its nose is +z, its left wing +x)
const angles = (d) => { euler.setFromQuaternion(_q.fromArray(d.q)); return [((180 - euler.y / D2R) % 360 + 360) % 360, -euler.x / D2R, euler.z / D2R]; };
function setAngles(d, h, c, b) { euler.set(-c * D2R, (180 - h) * D2R, b * D2R); d.q = new THREE.Quaternion().setFromEuler(euler).toArray(); }
const deg = (v) => Math.round(v) + '°', metres = (v) => v < 100 ? v.toFixed(0) + ' m' : Math.round(v / 10) * 10 + ' m';
const h2 = (t) => el('h2', { textContent: t });

function panel() {
  rows = []; const P = $('#panel'), at = P.scrollTop, same = panel.of === (sel ? 1 : 0); panel.of = sel ? 1 : 0; P.replaceChildren(...(sel ? jetPanel(sel) : picturePanel())); P.scrollTop = same ? at : 0;
  hint(sel ? '<b>Drag</b> the jet to move it, <b>hold and scroll</b> to push it away or pull it in. The <b>round handle</b> turns it.' : S.jets.length ? '<b>Click</b> a jet to change it. <b>WASD</b>, <b>Q E</b> fly, <b>drag</b> looks round, <b>right-drag</b> circles the jets. <b>Space</b> hides everything.' : 'Pick a jet: it appears in front of you. <b>WASD</b>, <b>Q E</b> fly, <b>drag</b> looks round.');
}
const hint = (html) => { $('#hint').innerHTML = html; };   // (our own words only)

function jetPanel(j) {
  const d = j.d, T = TYPES[d.type], redo = () => { j.settle(); touch(j, true); }, nudge = () => { j.settle(); touch(j, true); };
  const lean = () => { const [h, c] = angles(d); setAngles(d, h, c, bankOf(d)); };
  const move = (k) => { const old = MOVES[d.move].turn; d.move = k; if (k !== 'straight' && d.hard < 0.1) d.hard = 0.6; if (!d.ownVapour) d.vapour = k === 'straight' || MOVES[k].roll ? 0 : d.hard; if (!d.ownTips) d.tips = k !== 'straight'; if (MOVES[k].turn || old) lean(); redo(); panel(); keep(); };
  const ang = (i) => [() => angles(d)[i], v => { const a = angles(d); a[i] = v; setAngles(d, ...a); touch(j); }];
  const out = [
    el('div', { className: 'head' }, el('img', { src: `ui/jets/top/${d.type}.png`, alt: '' }), el('b', { textContent: T.name }), press('Done', () => select(null))),
    h2('Maneuvering action'),
    choice('', Object.entries(MOVES).map(([k, m]) => [k, m.name]), () => d.move, move)];
  if (d.move !== 'straight') out.push(slider('How hard', () => d.hard, v => { d.hard = v; if (!d.ownVapour && !MOVES[d.move].roll) d.vapour = v; if (MOVES[d.move].turn) lean(); nudge(); }, { min: 0.05 }));
  out.push(
    h2('Where it points'),
    slider('Heading', ...ang(0), { max: 360, step: 1, text: deg }), slider('Climb', ...ang(1), { min: -89, max: 89, step: 1, text: deg }), slider('Bank', ...ang(2), { min: -180, max: 180, step: 1, text: deg }),
    slider('Distance from the camera', () => Math.log(Math.max(_v.copy(j.pos).distanceTo(camera.position), 1)), v => { const D = _v.copy(j.pos).sub(camera.position).normalize(); d.p = D.multiplyScalar(Math.exp(v)).add(camera.position).sub(origin).toArray(); j.place(origin); touch(j); }, { min: Math.log(8), max: Math.log(1500), text: v => metres(Math.exp(v)) }),
    h2('Engine and air'),
    slider('Power', () => d.engine, v => { d.engine = v; nudge(); }, { max: burns(d.type) ? 1.1 : 1, text: v => v > 1.005 ? `Afterburner ${Math.round((v - 1) * 1000)}%` : Math.round(v * 100) + '%' }),
    slider('Wing vapor', () => d.vapour, v => { d.vapour = v; d.ownVapour = true; touch(j); }),
    el('div', { className: 'grid two' }, tick('Wingtip trails', () => d.tips, v => { d.tips = v; d.ownTips = true; touch(j); }), tick('Contrails', () => d.contrail, v => { d.contrail = v; touch(j); }),
      tick('Vapor cone', () => d.cone, v => { d.cone = v; redo(); }), tick('Landing gear', () => d.gear, v => { d.gear = v; redo(); }), tick('Airbrake', () => d.brake, v => { d.brake = v; redo(); }), ...(T.bays ? [tick('Weapon bays open', () => d.bays, v => { d.bays = v; redo(); })] : [])),
    h2('Weapons'));
  const s = el('select', { ariaLabel: 'Weapons' }, ...specialsOf(d.type).map(([k, n]) => el('option', { value: k, textContent: n, selected: k === d.special }))); s.addEventListener('change', () => rearm(s.value)); out.push(s);
  out.push(h2('This jet'), el('div', { className: 'grid' }, press('Copy', twin), press('Turn round', () => { const q = new THREE.Quaternion().setFromAxisAngle(UP, Math.PI); d.q = q.multiply(_q.fromArray(d.q)).toArray(); touch(j); live(); keep(); }), press('Remove', removeJet)));
  return out;
}

// everything (the jets and the camera) turned or lifted together against the world, the composition as it is
function turnAll(q) { const o = _v.fromArray(S.cam.p).clone(); for (const j of jets) { j.d.p = new THREE.Vector3(...j.d.p).sub(o).applyQuaternion(q).add(o).toArray(); j.d.q = q.clone().multiply(new THREE.Quaternion(...j.d.q)).toArray(); touch(j); } }
function reCam(fn) { const a = quatOf(S.cam); fn(S.cam); turnAll(quatOf(S.cam).multiply(a.invert())); }
function lift(y) { const dy = y - S.cam.p[1]; S.cam.p[1] = y; for (const j of jets) { j.d.p[1] += dy; touch(j); } }
let size = 0, noBack = false, sameSize = true;
function picturePanel() {
  const c = S.cam;
  const out = [
    h2('Add a jet'),
    choice('jets', Object.entries(TYPES).map(([k, t]) => [k, [el('img', { src: `ui/jets/top/${k}.png`, alt: '' }), t.name]]), () => null, addJet),
    h2('Camera'),
    slider('Lens', () => c.fov, v => { const m = middle(), f = new THREE.Vector3(0, 0, -1).applyQuaternion(camQ), z = m.sub(camera.position).dot(f); if (sameSize && jets.length && z > 5) shift(f.multiplyScalar(z - z * Math.tan(c.fov * D2R / 2) / Math.tan(v * D2R / 2))); c.fov = v; }, { min: 5, max: 90, step: 0.5, text: v => (v < 15 ? 'Long ' : v < 35 ? 'Medium ' : 'Wide ') + Math.round(v) + '°' }),
    tick('Keep the jets the same size', () => sameSize, v => { sameSize = v; }),
    slider('Tilt', () => c.roll, v => { c.roll = v; }, { min: -90, max: 90, step: 1, text: deg }),
    h2('Backdrop'),
    choice('maps', Object.entries(PLACES).map(([k, n]) => [k, [k === 'none' ? el('i', { className: 'bare', style: 'display:block;height:100%' }) : el('img', { src: `ui/maps/${k}.jpg`, alt: '', loading: 'lazy' }), el('span', { textContent: n })]]), () => S.map, async k => { if (busy || k === S.map) return; S.map = k; live(); await working('Loading the land', world); if (terrain && k !== 'none') { const g = terrain.heightAt(c.p[0] + origin.x, c.p[2] + origin.z) + 60; if (c.p[1] < g) lift(g); } for (const j of jets) touch(j); dirty = true; keep(); }),
    slider('Time of day', () => S.tod, v => { S.tod = v; }, { max: 23.75, step: 0.25, text: clockText }),
    slider('Turn the backdrop', () => c.az, v => reCam(q => { q.az = v; }), { max: 360, step: 1, text: deg }),
    slider('Raise the horizon', () => -c.el, v => reCam(q => { q.el = -v; }), { min: -85, max: 85, step: 0.5, text: deg }),
    slider('Height', () => c.p[1], lift, { min: 300, max: 14000, step: 20, text: metres }),
    h2('Light'),
    slider('Studio light on the jets', () => S.studio, v => { S.studio = v; }),
    h2('Picture'),
    choice('', Object.entries(SHAPES).map(([k, s]) => [k, s[0]]), () => S.shape, k => { S.shape = k; fit(); panel(); dirty = true; keep(); })];
  const s = el('select', { ariaLabel: 'Size', style: 'margin-top:6px' }, ...SHAPES[S.shape][2].map(([w, h], i) => el('option', { value: i, textContent: `${w} × ${h} pixels`, selected: i === size }))); s.addEventListener('change', () => { size = +s.value; });
  out.push(s, tick('No backdrop (see-through)', () => noBack, v => { noBack = v; }), press('Save picture', save, { className: 'main' }),
    h2('Start from'), el('div', { className: 'grid two' }, ...SCENES.map(p => press(p.name, async () => { if (busy) return; await open(fromStart(p)); keep(); })), press('Empty sky', async () => { if (busy) return; await open(fresh()); keep(); })),
    h2('Share the scene'), el('div', { className: 'grid two' }, press('Copy as text', copyScene), press('Open from text', pasteScene), press('Credits', credits)));
  return out;
}

// ---------------------------------------------------------------- the picture, saved
function shoot(W, H, bare) {
  // (drawn twice as big where the graphics card can, then shrunk: smooth edges)
  const k = Math.max(1, Math.min(2, MAXPX / Math.max(W, H), Math.sqrt(3.4e7 / (W * H)))), w = Math.round(W * k), h = Math.round(H * k);
  hold = true;
  try {
    renderer.setPixelRatio(1); renderer.setSize(w, h, false); draw(bare);
    const c = el('canvas', { width: W, height: H }), x = c.getContext('2d', { willReadFrequently: bare }); x.imageSmoothingQuality = 'high';
    if (!bare) { x.fillStyle = '#000'; x.fillRect(0, 0, W, H); x.drawImage(canvas, 0, 0, W, H); return c; }
    // see-through: the flames and glows are light only (no cover of their own), so their brightness becomes their cover
    const full = el('canvas', { width: w, height: h }), y = full.getContext('2d', { willReadFrequently: true }), gl = renderer.getContext(), px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const im = y.createImageData(w, h), o = im.data;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const s = ((h - 1 - j) * w + i) * 4, t = (j * w + i) * 4, a = Math.max(px[s], px[s + 1], px[s + 2], px[s + 3]); if (a) { const m = 255 / a; o[t] = px[s] * m; o[t + 1] = px[s + 1] * m; o[t + 2] = px[s + 2] * m; o[t + 3] = a; } }
    y.putImageData(im, 0, 0); x.drawImage(full, 0, 0, W, H); return c;
  } finally { hold = false; fit.w = 0; fit(); dirty = true; }
}
const saver = (async () => { try { return await window.claude?.use?.('downloads') || null; } catch { return null; } })();
async function save() {
  if (busy) return; const [W, H] = SHAPES[S.shape][2][size];
  await working('Drawing the picture', async () => {
    await new Promise(r => setTimeout(r, 40));
    const blob = await new Promise(r => shoot(W, H, noBack).toBlob(r, 'image/png')), name = `jets-${W}x${H}${noBack ? '-cutout' : ''}.png`;
    const dl = await Promise.race([saver, new Promise(r => setTimeout(r, window.claude ? 1500 : 0, null))]);
    if (dl) { try { await dl.save({ filename: name, data: blob }); return; } catch (e) { if (/declin|cancel|den/i.test(e?.code || e?.message || '')) return; } }
    else if (!window.claude && window.top === window) { const u = URL.createObjectURL(blob); el('a', { href: u, download: name }).click(); setTimeout(() => URL.revokeObjectURL(u), 6e4); return; }
    over('Right-click the picture (or hold a finger on it) and choose “Save image as”.', el('img', { src: URL.createObjectURL(blob), alt: 'Your picture' }));
  });
}
function over(text, body, ...acts) { const o = $('#over'); o.replaceChildren(el('header', {}, el('span', { textContent: text }), el('div', { className: 'pair' }, ...acts, press('Close', closeOver))), body); o.hidden = false; }
function closeOver() { const o = $('#over'), i = o.querySelector('img'); if (i) URL.revokeObjectURL(i.src); o.hidden = true; o.replaceChildren(); canvas.focus({ preventScroll: true }); }
// (the models' and pictures' licences ask for it)
function credits() { over('Credits', el('div', { className: 'text' }, ...CREDITS.filter(([h]) => /MAPS|AIRCRAFT|SKY/.test(h)).flatMap(([, rows]) => rows.map(([t, who, lic, link]) => el('p', { textContent: `“${t}” by ${who}, ${lic}, ${link}` }))))); }
async function copyScene() { const t = JSON.stringify(S); try { await navigator.clipboard.writeText(t); hint('Copied. Paste it into a message; “Open from text” brings the scene back.'); } catch { const a = el('textarea', { value: t, readOnly: true }); over('Copy this text: “Open from text” brings the scene back.', a); a.select(); } }
function pasteScene() {
  const a = el('textarea', { placeholder: 'Paste a scene’s text here' });
  over('Open a scene from its text', a, press('Open', async () => {
    let s = null; try { s = JSON.parse(a.value); } catch { /* (not a scene) */ }
    if (!s || !Array.isArray(s.jets) || !Array.isArray(s.cam?.p)) { $('#over span').textContent = 'That isn’t a scene’s text. Copy all of it and try again.'; return; }
    closeOver(); await open(sane(s)); keep();
  }, { className: 'on' })); a.focus();
}
// a scene from outside (pasted, or kept from another day): only what we know, in the shape we need
function sane(s) {
  const f = fresh(), n = (v, d, a = -1e6, b = 1e6) => Number.isFinite(v) ? clamp(v, a, b) : d, arr = (v, d) => Array.isArray(v) && v.length === d.length ? v.map((q, i) => n(q, d[i])) : d;
  return { v: 1, map: PLACES[s.map] ? s.map : f.map, tod: n(s.tod, 12, 0, 24), studio: n(s.studio, 0.5, 0, 1), shape: SHAPES[s.shape] ? s.shape : 'wide', cam: { p: arr(s.cam.p, f.cam.p), az: n(s.cam.az, 0), el: n(s.cam.el, 0, -89, 89), roll: n(s.cam.roll, 0, -180, 180), fov: n(s.cam.fov, 40, 5, 90) },
    jets: s.jets.slice(0, 12).filter(d => Object.hasOwn(TYPES, d?.type)).map(d => { const o = newJet(d.type); for (const k of ['tips', 'contrail', 'cone', 'gear', 'brake', 'bays', 'ownVapour', 'ownTips']) o[k] = !!d[k]; return { ...o, special: specialsOf(d.type).some(([k]) => k === d.special) ? d.special : 'none', p: arr(d.p, o.p), q: arr(d.q, o.q), move: Object.hasOwn(MOVES, d.move) ? d.move : 'straight', hard: n(d.hard, 0.6, 0, 1), vapour: n(d.vapour, 0, 0, 1), engine: n(d.engine, 1, 0, burns(d.type) ? 1.1 : 1), seed: n(d.seed, 1, 1, 1e6) }; }) };
}

$('#undo').addEventListener('click', () => walk(-1)); $('#redo').addEventListener('click', () => walk(1)); $('#hide').addEventListener('click', () => clean(true));
let first = null; try { first = sane(JSON.parse(localStorage.getItem('jet-editor'))); } catch { /* (the first visit) */ }
window.__editor = { get S() { return S; }, get jets() { return jets; }, camera, renderer, scene, shoot, draw, open, select, SCENES, fromStart, busy: () => busy, panel };   // (dev)
fit(); panel(); open(first || fresh()).then(() => { keep(); requestAnimationFrame(frame); canvas.focus({ preventScroll: true }); });
