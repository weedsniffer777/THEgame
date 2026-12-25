import { MISSILE, MISSILE_LONG, MISSILE_HEAVY, MISSILE_SLIM, AGM_ICON, ROCKET, BOMB_ICON, GBOMB_ICON, FAB_ICON } from './hudArms.js';
import { save } from './save.js';
import { portal } from './portal.js';
// Touch controls (phones, tablets). The buttons are under the left thumb; the right thumb aims (and zooms). Icons, plus GEAR and BRAKE.
//  - drag anywhere else to move the aim, like the mouse; tap and then touch again and hold to zoom in on an enemy (as the
//    zoom button does) while still aiming with that finger;
//  - left, one row along the bottom: a throttle at the edge (a thin black bar with a sliding block and the power % over it;
//    stays where you leave it; notches for the detents, the afterburner past full dry power), fire just right of it where the
//    thumb rests (it shows the selected weapon), the airbrake (hold) with the landing gear above it (only shown when slow or
//    low), the flares (hold: a pair every 0.35 s; the count under it) above fire, then the weapon panel (tap a weapon to select it);
//  - right: only the zoom button (hold), in the corner by the aiming thumb.
// (a touchscreen laptop or Chromebook, its main pointer a mouse or trackpad, plays with mouse and keys: only a device whose main
// pointer is a finger, or that has touch and no mouse at all, gets these)
// (on CrazyGames its own word for the device first: a phone or a tablet always gets them; what it calls a desktop is judged as
// above, since an iPad passes for a Mac)
export const isTouch = ['mobile', 'tablet'].includes(portal.device) || matchMedia('(pointer: coarse)').matches || ('ontouchstart' in window && !matchMedia('(any-pointer: fine)').matches);

let MIL = 0.84;   // where the full-dry-power gate sits on the lever's travel (above it: afterburner)
// icons
const ZOOM = `<svg viewBox="0 0 24 24"><path d="M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="12" r="2.2" fill="#fff" stroke="none"/></svg>`;
// the fire button shows the selected weapon as a white silhouette: guns a bullet with its trail, missiles the missile
// itself, bombs (later) a bomb; all pointing up and to the right
export const BULLET = `<svg class="wpn" viewBox="0 0 48 16"><path d="M1 8h22" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity="0.5"/><path d="M9 4.2h15M9 11.8h15" stroke="#fff" stroke-width="1.6" stroke-linecap="round" opacity="0.4"/><path d="M27 3.5h9c6 0 10.5 2.3 11.5 4.5c-1 2.2-5.5 4.5-11.5 4.5h-9z" fill="#fff"/></svg>`;

const PAUSE = `<svg viewBox="0 0 24 24"><path d="M8.5 5v14M15.5 5v14" stroke-width="3.2" stroke-linecap="round"/></svg>`;

export function createTouch(root, { ab = true, onLook, onThrottle, onFire, onAirbrake, onGear, onFlare, onZoom, onPause, sensitivity = 1.6 }) {
  // the throttle: a plain black bar, a square grey block that slides in it, and notches down one side for the detents
  // (idle, every 10 %, a long one at full dry power where the afterburner begins)
  MIL = ab ? 0.84 : 1;                                      // (no afterburner: the whole travel is dry power; set every run: a jet before it may have had none)
  const PAD = 9;                                            // (the block's centre stops half its height from each end: flush with the bar's ends)
  const at = (f) => `bottom: calc(${PAD}px + (100% - ${2 * PAD}px) * ${f.toFixed(3)})`;   // a point on the lever's travel
  const ticks = Array.from({ length: 11 }, (_, k) => `<i class="tk${k % 5 ? '' : ' big'}" style="${at(k / 10 * MIL)}"></i>`).join('') + (ab ? `<i class="tk mil" style="${at(MIL)}"></i>` : '');
  root.innerHTML = `
    <div class="t-throttle"><b class="pct"></b><div class="bar"></div>${ticks}<div class="grip"></div></div>
    <button class="t-btn t-brake" aria-label="Airbrake">BRAKE</button>
    <button class="t-btn t-gear" aria-label="Landing gear" hidden>GEAR</button>
    <button class="t-btn t-flare" aria-label="Flares"><i class="fill"></i><span>FLARE</span><b></b></button>
    <button class="t-btn t-zoom" aria-label="Zoom">${ZOOM}</button>
    <button class="t-fire" aria-label="Fire">${BULLET}</button>
    <button class="t-btn t-pause" aria-label="Pause">${PAUSE}</button>`;
  const thr = root.querySelector('.t-throttle'), grip = thr.querySelector('.grip'), pctEl = thr.querySelector('.pct');
  const looks = new Map();   // pointerId -> last x, y
  let tap = null, zoomId = null;   // the last quick tap on the aim side (time, x, y), the aim touch holding the zoom

  // aim: any touch that isn't on a control
  addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch' || e.target.closest('.t-throttle, .t-fire, .t-btn, #arms, #warns .rdy, #devkit, #devmenu, .lil-gui, #tut, #mend, #pause, #layed')) return;
    looks.set(e.pointerId, [e.clientX, e.clientY, e.clientX, e.clientY, e.timeStamp]);
    // a second touch straight after a tap, near it: zoom for as long as it's held
    if (zoomId == null && tap && e.timeStamp - tap[0] < 320 && Math.hypot(e.clientX - tap[1], e.clientY - tap[2]) < 70) { zoomId = e.pointerId; onZoom?.(true); }
    tap = null;
  });
  addEventListener('pointermove', e => {
    const l = looks.get(e.pointerId);
    if (!l) return;
    onLook((e.clientX - l[0]) * sensitivity, (e.clientY - l[1]) * sensitivity);
    l[0] = e.clientX; l[1] = e.clientY;
  });
  const end = e => {
    const l = looks.get(e.pointerId);
    if (!l) return;
    looks.delete(e.pointerId);
    if (e.pointerId === zoomId) { zoomId = null; onZoom?.(false); return; }
    if (e.type === 'pointerup' && e.timeStamp - l[4] < 220 && Math.hypot(e.clientX - l[2], e.clientY - l[3]) < 14) tap = [e.timeStamp, e.clientX, e.clientY];
  };
  addEventListener('pointerup', end); addEventListener('pointercancel', end);
  addEventListener('contextmenu', e => e.preventDefault());   // (no long-press menu)

  // throttle: grab the lever (or touch the slot) and slide; it stays put. Past the gate is afterburner.
  let thrId = null;
  const setThr = (y) => {
    const r = thr.getBoundingClientRect(), pad = PAD;
    const f = Math.min(1, Math.max(0, 1 - (y - r.top - pad) / (r.height - 2 * pad)));
    const v = f > MIL + 0.02 ? 1.1 : Math.min(f / MIL, 1);
    grip.style.bottom = `calc(${(f * 100).toFixed(1)}% - ${(f * 2 * pad - pad).toFixed(1)}px)`;
    thr.classList.toggle('ab', v > 1);
    onThrottle(v);
  };
  thr.addEventListener('pointerdown', e => { thrId = e.pointerId; try { thr.setPointerCapture(e.pointerId); } catch { /* some browsers refuse; moves still arrive */ } setThr(e.clientY); e.preventDefault(); });
  thr.addEventListener('pointermove', e => { if (e.pointerId === thrId) setThr(e.clientY); });
  thr.addEventListener('pointerup', () => { thrId = null; });
  requestAnimationFrame(() => { const r = thr.getBoundingClientRect(); setThr(r.top + PAD + (1 - MIL) * (r.height - 2 * PAD)); });   // start at full dry power

  // hold buttons (airbrake, zoom, fire) and the gear toggle
  const hold = (el, f) => {
    el.addEventListener('pointerdown', e => { e.preventDefault(); el.classList.add('on'); f(true); });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) el.addEventListener(ev, () => { if (el.classList.contains('on')) { el.classList.remove('on'); f(false); } });
  };
  const fire = root.querySelector('.t-fire'), gear = root.querySelector('.t-gear');
  hold(fire, (on) => onFire(on));
  hold(root.querySelector('.t-brake'), (on) => onAirbrake?.(on));
  const flare = root.querySelector('.t-flare'), flareN = flare.querySelector('b'), flareFill = flare.querySelector('.fill');
  hold(flare, (on) => onFlare?.(on));
  hold(root.querySelector('.t-zoom'), (on) => onZoom?.(on));
  gear.addEventListener('pointerdown', e => { e.preventDefault(); onGear?.(); });
  root.querySelector('.t-pause').addEventListener('click', () => onPause?.());
  root.hidden = false;
  return {
    // the engine power readout over the lever (the HUD's own throttle scale is hidden on touch)
    setPct(p, ab) { const t = p == null ? '' : p + '%'; if (pctEl.textContent !== t) pctEl.textContent = t; pctEl.classList.toggle('ab', !!ab); },
    setLocked(on) { fire.classList.toggle('locked', on); },
    // the flares left, under FLARE (dim when there are none)
    // (fill: the reload's progress while they're all gone, filling the button with white from the bottom, as the PC's flare box does)
    setFlares(n, fill = 0) {
      const t = String(n); if (flareN.textContent !== t) { flareN.textContent = t; flare.classList.toggle('empty', !n); }
      const h = n ? '0%' : `${(Math.min(1, fill) * 100).toFixed(1)}%`; if (flareFill.style.height !== h) flareFill.style.height = h;
      // (on the bottom row beside the weapon panel, whose width depends on the jet's weapons: lined up with its right edge now
      // and then, unless the player has placed the flares or the panel in the layout)
      flare._n = (flare._n || 0) + 1;
      if (flare._n === 1 || flare._n % 30 === 0) {
        const L = save.touchLayout || {}, arms = document.getElementById('arms');
        if (!L.flare && !L.arms && arms) { const r = arms.getBoundingClientRect(); if (r.width) { flare.style.left = `${Math.round(r.right + 12)}px`; flare.style.bottom = '22px'; flare.style.right = 'auto'; } }
      }
    },
    // the fire button's icon: the selected weapon's kind ('gun', 'ir', 'long', 'heavy', 'rocket', 'bomb'; 0: nothing selected, empty)
    setWeapon(k, bombType) {
      if (k === fire._w && bombType === fire._b) return; fire._w = k; fire._b = bombType;
      // (a bomb: the silhouette of the jet's own, traced from its model as the weapon panel's is)
      const BOMB = (bombType === 'gbomb' ? GBOMB_ICON : bombType === 'fab250' ? FAB_ICON : BOMB_ICON).replace('<svg ', '<svg class="wpn msl" ');
      fire.classList.toggle('none', !k);                         // (nothing selected: an empty button, not the cannon's bullet)
      fire.innerHTML = !k ? '' : k === 'ir' ? MISSILE.replace('<svg ', '<svg class="wpn msl" ') : k === 'long' ? MISSILE_LONG.replace('<svg ', '<svg class="wpn msl" ') : k === 'heavy' ? (bombType === 'slim' ? MISSILE_SLIM : MISSILE_HEAVY).replace('<svg ', '<svg class="wpn msl" ') : k === 'agm' ? AGM_ICON.replace('<svg ', '<svg class="wpn msl" ')
        : k === 'rocket' ? ROCKET.replace('<svg ', '<svg class="wpn rkt" fill="#fff" ') : k === 'bomb' ? BOMB : BULLET;
    },
    // the gear button: shown only when it makes sense (slow or low, or the gear is already down); lit while down
    setGear(show, down) {
      if (gear.hidden === show) { gear.hidden = !show; gear._n = 0; }
      if (gear.classList.contains('down') !== !!down) { gear.classList.toggle('down', !!down); } },   // (down: glowing white)
  };
}
