// How to play (no title on it): the very first start (and whenever the game has to be started by a click). A press anywhere plays; EDIT
// CONTROLS opens the settings and comes back here. A box over the blurred game:
//  - PC: the controls that matter each with a small looping clip of the jet doing it (ui/how/<id>.mp4) over its keys, as
//    they're bound now; a key turns green while it's held in its clip (held). The rest just their keys, along the bottom.
//  - touch: the phone's own screen in small (the layout editor's picture), the real controls on it where the player has
//    them (copies of them), a word by each, the steering lesson's box with its fingertip sweeping in it and the throttle's block sliding.
import { rawFetch } from '../rawFetch.js';
import { bindings, keyLabel, mouseIcon, onBindings } from '../controls.js';
import { ICONS, FINGER, sweepAt, placeFinger } from './tutorial.js';
import { ICON } from './pauseMenu.js';
import { LAYOUT_PICTURE } from './touchLayout.js';
import { BULLET } from '../touch.js';

const esc = (t) => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const cap = (id) => { const c = bindings[id].find(Boolean), i = mouseIcon(c); return `<kbd data-k="${id}"${i ? ' class="ms"' : ''}>${i ? ICONS[i] : c ? esc(keyLabel(c)) : '–'}</kbd>`; };
// (held: [key action, from, to] in the clip's own seconds)
const CLIPS = [
  { id: 'mouse', name: 'Fly with mouse', keys: () => `<kbd class="ms mv">${ICONS.mouse}</kbd>`, held: [] },
  { id: 'keys', name: 'Fly with keyboard', keys: () => `<div class="wasd">${cap('pitchDown') + cap('rollLeft') + cap('pitchUp') + cap('rollRight')}</div><div class="qe">${cap('yawLeft') + cap('yawRight')}</div>`,
    held: [['pitchUp', 0.3, 1.0], ['pitchDown', 1.2, 2.45], ['pitchUp', 2.65, 3.1], ['rollLeft', 3.617, 4.567], ['rollRight', 5.017, 6.017], ['yawLeft', 6.825, 8.025], ['yawRight', 8.425, 9.625]] },
  { id: 'throttle', name: 'Throttle', keys: () => cap('throttleUp') + cap('throttleDown'), held: [['throttleUp', 0.4, 1.25], ['throttleDown', 2.6, 3.2]] },
  { id: 'fire', name: 'Fire', keys: () => cap('fire'), held: [['fire', 0.5, 2.4]] },
  { id: 'airbrake', name: 'Airbrake', keys: () => cap('airbrake'), held: [['airbrake', 0.4, 2.3]] },
  { id: 'flare', name: 'Flares', keys: () => cap('flare'), held: [['flare', 0.3, 1.9]] },
];
const REST = [['Weapons', () => ['1', '2', '3'].map(n => `<kbd>${n}</kbd>`).join('')], ['Track enemy', () => cap('track')], ['Map', () => cap('map')], ['Pause', () => cap('pause')]];

export function createHowTo(el, { touch, onPlay, onEdit }) {
  let raf = 0, src = {}, asked = false, failed = false;
  const edit = `<button class="hedit" type="button"><i>${ICON.settings}</i>EDIT CONTROLS</button>`;
  const vids = () => [...el.querySelectorAll('.hvid video')];
  // (each clip whole first, then played from memory: it loops smoothly whatever the server can do; any that fails, and the
  // card shows the keys alone)
  function fetchClips() {
    if (asked) return; asked = true;
    for (const { id } of CLIPS) rawFetch(`ui/how/${id}.mp4`).then(r => { if (!r.ok) throw 0; return r.blob(); }).then(b => { src[id] = URL.createObjectURL(b); const v = el.querySelector(`video[data-v="${id}"]`); if (v) play(v); }).catch(noClips);
  }
  function noClips() { failed = true; const c = el.querySelector('.hcard'); if (c) { c.classList.add('novid'); fit(); } }
  function play(v) { v.muted = true; v.src = src[v.dataset.v]; v.play?.()?.catch(() => {}); }

  function card() {
    el.innerHTML = `<div class="hcard${failed ? ' novid' : ''}">
        <div class="hclips">${CLIPS.map(c => `<div class="hi"><div class="hvid"><video data-v="${c.id}" muted playsinline loop disablepictureinpicture tabindex="-1"></video></div><div class="hbar"><b>${c.name}</b><div class="ks">${c.keys()}</div></div></div>`).join('')}</div>
        <div class="hfoot"><div class="hrest">${REST.map(([n, k]) => `<div><div class="ks">${k()}</div><b>${n}</b></div>`).join('')}</div>${edit}</div>
        <p class="hgo">CLICK ANYWHERE TO PLAY</p>
      </div>`;
    for (const v of vids()) { v.addEventListener('error', noClips); if (src[v.dataset.v]) play(v); }
    fetchClips(); fit();
  }
  // (drawn 900 px wide, zoomed whole to the screen)
  function fit() { const c = el.querySelector('.hcard:not(.hphone)'); if (!c) return; c.style.zoom = '1'; c.style.zoom = String(Math.max(0.4, Math.min(1.7, (innerWidth - 20) / c.offsetWidth, (innerHeight - 16) / c.offsetHeight)).toFixed(3)); }

  function phone() {
    const W = innerWidth, H = innerHeight;
    el.innerHTML = `<div class="hcard hphone"><div class="hscr"><div class="hreal"></div></div>
        <div class="hfoot">${edit}<p class="hgo">TAP ANYWHERE TO PLAY</p></div></div>`;
    // the screen in small: as big as the box leaves room for, in the phone's own shape
    const c = el.firstChild, scr = c.querySelector('.hscr'), real = c.querySelector('.hreal');
    const k = Math.min((W - 44) / W, (H - 14 - (c.offsetHeight - scr.offsetHeight)) / H, 0.86);
    scr.style.width = `${Math.round(W * k)}px`; scr.style.height = `${Math.round(H * k)}px`; scr.style.backgroundImage = `url(${LAYOUT_PICTURE})`;
    real.style.cssText = `width:${W}px;height:${H}px;transform:scale(${k})`;
    const o = scr.getBoundingClientRect(), words = [];
    // the controls themselves, copied where they are (whatever the lessons hide for now)
    const put = (sel, word) => {
      const from = [...document.querySelectorAll(sel)].find(e => !e.closest('#start')); if (!from) return;
      const n = from.cloneNode(true); n.classList.add('hc'); n.classList.remove('none'); n.hidden = false; real.append(n);
      if (sel.endsWith('t-fire') && !n.querySelector('svg')) n.innerHTML = BULLET;   // (no weapon picked yet: the gun's)
      if (word) words.push([n, word]);   // (BRAKE and FLARE say it themselves)
    };
    put('#touch .t-throttle', 'Throttle'); put('#touch .t-fire', 'Fire'); put('#touch .t-brake'); put('#arms', 'Weapons'); put('#touch .t-flare');
    put('#touch .t-zoom', 'Track enemy'); put('#touch .t-pause', 'Pause');
    // (a word over its control, under it where there's no room over it; lifted clear of the ones already there)
    const done = [];
    for (const [n, word] of words) {
      const r = n.getBoundingClientRect(), t = document.createElement('span'); t.className = 'hw'; t.textContent = word; scr.append(t);
      const w = t.offsetWidth, h = t.offsetHeight, x = Math.min(o.width - w - 4, Math.max(4, r.left - o.left + r.width / 2 - w / 2)); let y = r.top - o.top - h - 4;
      if (y < 3) y = r.bottom - o.top + 4;
      for (let i = 0; i < 4; i++) { const q = done.find(d => x < d.x + d.w + 2 && d.x < x + w + 2 && y < d.y + d.h + 1 && d.y < y + h + 1); if (!q) break; y = q.y - h - 2; }
      t.style.left = `${x}px`; t.style.top = `${y}px`; done.push({ x, y, w, h });
    }
    // the steering lesson's box and finger (main.js steerBox), its line over it, kept off the words under it
    const line = document.createElement('span'); line.className = 'hw hsay'; line.textContent = 'Drag to steer'; scr.append(line);
    const x0 = o.width * 0.28, x1 = o.width * 0.72, y0 = Math.max(o.height * 0.25 + line.offsetHeight + 5, H * k * 0.3);
    const y1 = Math.max(y0 + 38, Math.min(o.height * 0.76, ...done.filter(d => d.x < x1 && d.x + d.w > x0 && d.y > y0).map(d => d.y - 5)));
    line.style.left = `${(o.width - line.offsetWidth) / 2}px`; line.style.top = `${y0 - line.offsetHeight - 5}px`;
    const box = document.createElement('div'); box.className = 'hbox'; box.style.cssText = `left:${x0 / k}px;top:${y0 / k}px;width:${(x1 - x0) / k}px;height:${(y1 - y0) / k}px`; real.prepend(box);
    const f = document.createElement('div'); f.className = 'tfinger'; f.innerHTML = FINGER; real.append(f);
    finger = { el: f, c: [(x0 + x1) / 2 / k, (y0 + y1) / 2 / k], t: finger?.t || 0, hist: [] };
  }

  let finger = null, last = 0;
  function tick(now) {
    raf = requestAnimationFrame(tick);
    if (touch) { if (!finger) return; finger.t += Math.min(0.05, (now - last) / 1000 || 0); last = now; finger.hist.unshift(sweepAt(finger.c, finger.t)); finger.hist.length = Math.min(13, finger.hist.length); placeFinger(finger); return; }
    vids().forEach((v, i) => { const t = v.currentTime, on = v.readyState > 1;
      v.closest('.hi').querySelectorAll('kbd[data-k]').forEach(k => k.classList.toggle('held', on && CLIPS[i].held.some(([id, a, b]) => id === k.dataset.k && t >= a && t < b))); });
  }
  const draw = () => { if (el.classList.contains('show')) touch ? phone() : card(); };
  onBindings(draw);
  addEventListener('resize', () => { if (el.classList.contains('show')) touch ? phone() : fit(); });
  el.addEventListener('click', (e) => { if (e.target.closest('.hedit')) onEdit(); else onPlay(); });
  // (Space or Enter plays too, and does nothing else)
  addEventListener('keydown', (e) => { if (!el.classList.contains('show') || (e.code !== 'Space' && e.code !== 'Enter')) return; e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) onPlay(); }, true);
  return {
    // (the clips asked for ahead, near the end of the loading, so they're there with the card)
    ready() { if (!touch) fetchClips(); },
    show(on) {
      if (on === el.classList.contains('show')) return;
      el.classList.toggle('show', on); document.body.classList.toggle('howto', on); cancelAnimationFrame(raf);
      if (on) { draw(); raf = requestAnimationFrame(tick); }
      else { for (const v of vids()) { v.pause(); v.removeAttribute('src'); v.load(); } el.innerHTML = ''; }
    },
  };
}
