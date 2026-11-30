// The lobby's screens, over the shelter (main.js lobby: the 3D side, the camera and the jets). Plain boxes, our
// colours and typeface.
//  - a bar along the top: XP on the left, a big PLAY in the middle, the settings cog on the right;
//  - HANGAR: the jet parked in the middle (drag to look round), a box on the left with what it carries and its numbers
//    (max speed, acceleration, turn rate, gun rate: each a bar with the figure beside it), a card per aircraft along the bottom (a picture, no names);
//  - MISSIONS (after PLAY): the camera glides behind the jet to look out of the doors; a big map on the left (the whole
//    valley, the chosen mission's area and a numbered node where it starts), a card on the right (MISSION 1 /
//    FREE FLIGHT, the enemies with their count, the chosen jet with HANGAR to change it, BACK). PLAY starts it.
// Nothing here knows the game: main.js hands in the aircraft and missions and what to do on a pick / a start / settings.
import { ICON } from './pauseMenu.js';
import { GUN, MISSILE, MISSILE_LONG, ROCKET } from '../hudArms.js';

const ICONS = {
  ...ICON,
  play: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3.8 L20.2 12 L6.5 20.2 Z" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
  back: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12 H6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M3 12 L10 6.2 V17.8 Z" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round"/></svg>`,
  // a mission: a target (rings and a cross); free flight: a jet seen from above
  mission: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.6" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3.6" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 0.8 V6 M12 18 V23.2 M0.8 12 H6 M18 12 H23.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
  free: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.5 L13.6 8.5 L22.5 14.2 V16 L13.6 13.6 L13.2 19 L16.2 21.2 V22.6 L12 21.4 L7.8 22.6 V21.2 L10.8 19 L10.4 13.6 L1.5 16 V14.2 L10.4 8.5 Z" fill="currentColor" stroke="currentColor" stroke-width="0.8" stroke-linejoin="round"/></svg>`,
};
// the enemy on the mission card: a four-engined bomber from above
const BOMBER = `<svg viewBox="0 0 40 30" aria-hidden="true"><path d="M20 1 C21.4 1 21.8 3 21.8 6 V11 L38.5 15.5 V17.6 L21.8 16.4 V23.6 L27 26.2 V28 L20 27 L13 28 V26.2 L18.2 23.6 V16.4 L1.5 17.6 V15.5 L18.2 11 V6 C18.2 3 18.6 1 20 1 Z M8.5 12.6 H10.7 V17 H8.5 Z M13.4 11.6 H15.6 V16.6 H13.4 Z M24.4 11.6 H26.6 V16.6 H24.4 Z M29.3 12.6 H31.5 V17 H29.3 Z" fill="currentColor"/></svg>`;

// stats(plane): the rows of the jet's box, each { label, k (0..1: the bar), text (the number with its unit) }
export function createLobby({ planes, missions, plane, xp = 0, stats, onPick, onScreen, onPlay, onSettings, drawMap }) {
  const root = document.createElement('div');
  root.id = 'lobby';
  root.innerHTML = `
    <div class="top">
      <div class="xp"><b>${xp}</b><span>XP</span></div>
      <button class="play"><i class="ico">${ICONS.play}</i>PLAY</button>
      <button class="cog" data-act="settings" aria-label="Settings">${ICONS.settings}</button>
    </div>
    <div class="box stats">
      <div class="load"></div>
      <div class="rows"></div>
    </div>
    <div class="cards">${planes.map(p => `<button class="card" data-jet="${p.id}" aria-label="Aircraft"><img src="${p.img}" alt="" draggable="false"></button>`).join('')}</div>
    <div class="box map"><div class="pic"><canvas></canvas><div class="nodes"></div></div></div>
    <div class="box card-mis">
      <div class="modes">${missions.map(m => `<button class="mode" data-mis="${m.id}"><i class="ico">${ICONS[m.icon]}</i>${m.name}</button>`).join('')}</div>
      <div class="foes"></div>
      <div class="jet"><img alt="" draggable="false"><button class="small" data-act="back">HANGAR</button></div>
      <button class="small back" data-act="back"><i class="ico">${ICONS.back}</i>BACK</button>
    </div>`;
  document.body.appendChild(root);
  const $ = (s) => root.querySelector(s), $$ = (s) => [...root.querySelectorAll(s)];
  let screen = 'hangar', mis = missions[0].id;

  // the weapons a jet carries: each kind's icon and how many
  const loadHtml = (L) => [
    ['gun', L.gun, GUN], ['ir', L.ir, MISSILE], ['long', L.long, MISSILE_LONG], ['rocket', L.rocket, ROCKET],
  ].filter(w => w[1]).map(([k, n, svg]) => `<span class="w ${k}">${svg}${k === 'gun' ? '' : `<b>${n}</b>`}</span>`).join('');
  function pick(id, quiet) {
    const p = planes.find(q => q.id === id) || planes[0]; plane = p.id;
    $$('.card').forEach(c => c.classList.toggle('on', c.dataset.jet === p.id));
    $('.load').innerHTML = loadHtml(p.load);
    paintStats();
    $('.card-mis .jet img').src = p.img;
    if (!quiet) onPick?.(p.id);
  }
  // the map: drawn by main.js (it knows the terrain); the mission's node where it starts ([x, y] as fractions of the map)
  function paintMap() {
    const m = missions.find(q => q.id === mis);
    const node = drawMap?.($('.map canvas'), mis);
    $('.nodes').innerHTML = node && m.node ? `<span class="node" style="left:${(node[0] * 100).toFixed(2)}%;top:${(node[1] * 100).toFixed(2)}%">${m.node}</span>` : '';
  }
  // the jet's numbers: a bar and the figure beside it (the bars keep their old width while the new one grows in)
  function paintStats() {
    const rows = stats?.(planes.find(q => q.id === plane)) || [], box = $('.rows');
    if (box.children.length !== rows.length) box.innerHTML = rows.map(() => `<div class="stat"><span></span><em></em><i><b></b></i></div>`).join('');
    rows.forEach((r, i) => { const el = box.children[i]; el.querySelector('span').textContent = r.label; el.querySelector('em').textContent = r.text; el.querySelector('b').style.width = `${(Math.min(1, r.k) * 100).toFixed(1)}%`; });
  }
  function choose(id) {
    mis = id;
    $$('.mode').forEach(b => b.classList.toggle('on', b.dataset.mis === id));
    const m = missions.find(q => q.id === id);
    $('.foes').innerHTML = m.foes ? `<span>${BOMBER}<b>${m.foes}</b></span>` : '';
    paintMap();
  }
  function show(s) {
    screen = s;
    root.dataset.screen = s;
    if (s === 'missions') requestAnimationFrame(() => choose(mis));   // (once the map's box has its size)
    onScreen?.(s);
  }
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.jet) { if (b.dataset.jet !== plane) pick(b.dataset.jet); }
    else if (b.dataset.mis) choose(b.dataset.mis);
    else if (b.dataset.act === 'settings') onSettings?.();
    else if (b.dataset.act === 'back') show('hangar');
    else if (b.classList.contains('play')) { if (screen === 'hangar') show('missions'); else { root.classList.add('go'); onPlay?.(plane, mis); } }
  });
  // keys: Enter is PLAY, Esc goes back
  addEventListener('keydown', (e) => {
    if (document.body.classList.contains('paused') || root.classList.contains('go')) return;
    if (e.code === 'Enter' || e.code === 'NumpadEnter') $('.play').click();
    else if (e.code === 'Escape' && screen === 'missions') show('hangar');
  });
  addEventListener('resize', () => { if (screen === 'missions') paintMap(); });
  pick(plane, true); show('hangar');
  return {
    get screen() { return screen; },
    refresh: paintStats,   // (the units changed)
    loading(id, on) { root.querySelector(`.card[data-jet="${id}"]`)?.classList.toggle('loading', on); },
  };
}
