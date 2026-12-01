// The lobby's screens, over the shelter (main.js lobby: the 3D side, the camera and the jets). Plain boxes, our
// colours and typeface.
//  - a bar along the top: XP on the left, two tabs in the middle (HANGAR / PLAY, the open one underlined), the settings
//    cog on the right;
//  - HANGAR: the jet parked in the middle (drag to look round), a box on the left with what it carries and its numbers
//    (max speed, acceleration, turn rate, gun rate: each a bar with the figure beside it), a card per aircraft along the bottom (a picture, no names);
//  - PLAY: the camera glides behind the jet to look out of the doors; a column of buttons on the left, one per game mode
//    (MISSIONS, FREE FLIGHT, TUTORIAL; room below for more), each on its own, the picked one filled in and pointing at
//    the box on the right: a strip of numbered mission tiles along its top (MISSIONS: each with its main enemy's red
//    silhouette; the ones to come dim with a lock), then the picked one's name and one line about it, its briefing map,
//    its enemies (red silhouettes, the type in plain words and how many) and the aircraft recommended for it (small
//    cards), the chosen jet with HANGAR, and START (a red warning on it when the chosen jet isn't one recommended:
//    pressing it asks first). The PLAY tab only opens this screen.
// Nothing here knows the game: main.js hands in the aircraft and modes and what to do on a pick / a start / settings.
import { ICON } from './pauseMenu.js';
import { GUN, MISSILE, MISSILE_LONG, ROCKET } from '../hudArms.js';
import { confirmBox, WARN } from './confirm.js';

const ICONS = {
  ...ICON,
  play: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3.8 L20.2 12 L6.5 20.2 Z" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
  back: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12 H6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M3 12 L10 6.2 V17.8 Z" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round"/></svg>`,
  // a mission: a target (rings and a cross); free flight: a jet seen from above
  mission: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.6" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3.6" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 0.8 V6 M12 18 V23.2 M0.8 12 H6 M18 12 H23.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
  free: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.5 L13.6 8.5 L22.5 14.2 V16 L13.6 13.6 L13.2 19 L16.2 21.2 V22.6 L12 21.4 L7.8 22.6 V21.2 L10.8 19 L10.4 13.6 L1.5 16 V14.2 L10.4 8.5 Z" fill="currentColor" stroke="currentColor" stroke-width="0.8" stroke-linejoin="round"/></svg>`,
};
const LOCK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 10.5 V7.5 A4.5 4.5 0 0 1 16.5 7.5 V10.5" fill="none" stroke="currentColor" stroke-width="2.2"/><rect x="4.5" y="10.5" width="15" height="11" rx="1.5" fill="currentColor"/></svg>`;

// stats(plane): the rows of the jet's box, each { label, k (0..1: the bar), text (the number with its unit) }
// modes: [{ id, name, tiles (show its missions as numbered tiles), missions: [{ id, num, title, brief (one line), locked,
//   foes: [{ img (red silhouette), name, n }], suits: [plane ids recommended] }] }]
export function createLobby({ planes, modes, plane, xp = 0, stats, onPick, onScreen, onPlay, onSettings, drawMap }) {
  const root = document.createElement('div');
  root.id = 'lobby';
  root.innerHTML = `
    <div class="top">
      <div class="xp"><b>${xp}</b><span>XP</span></div>
      <div class="tabs"><button class="tab" data-tab="hangar">HANGAR</button><button class="tab" data-tab="missions">PLAY</button></div>
      <button class="cog" data-act="settings" aria-label="Settings">${ICONS.settings}</button>
    </div>
    <div class="box stats">
      <div class="load"></div>
      <div class="rows"></div>
    </div>
    <div class="cards">${planes.map(p => `<button class="card" data-jet="${p.id}" aria-label="Aircraft"><img src="${p.img}" alt="" draggable="false"></button>`).join('')}</div>
    <div class="modes">${modes.map(m => `<button class="mode" data-mode="${m.id}">${m.name}</button>`).join('')}</div>
    <div class="box detail">
      <div class="tiles"></div>
      <div class="head"><h2></h2><p></p></div>
      <div class="map"><canvas></canvas></div>
      <div class="info"><div class="foes"></div><div class="suits"></div></div>
      <div class="jet"><img alt="" draggable="false"><button class="small" data-tab="hangar">HANGAR</button></div>
      <button class="start"><i class="ico"></i>START</button>
    </div>`;
  document.body.appendChild(root);
  const $ = (s) => root.querySelector(s), $$ = (s) => [...root.querySelectorAll(s)];
  let screen = 'hangar', mode = modes[0].id, mis = modes[0].missions[0].id;
  const modeOf = (id) => modes.find(m => m.id === id), misOf = (id) => modes.flatMap(m => m.missions).find(q => q.id === id);

  // the weapons a jet carries: each kind's icon and how many
  const loadHtml = (L) => [
    ['gun', L.gun, GUN], ['ir', L.ir, MISSILE], ['long', L.long, MISSILE_LONG], ['rocket', L.rocket, ROCKET],
  ].filter(w => w[1]).map(([k, n, svg]) => `<span class="w ${k}">${svg}${k === 'gun' ? '' : `<b>${n}</b>`}</span>`).join('');
  function pick(id, quiet) {
    const p = planes.find(q => q.id === id) || planes[0]; plane = p.id;
    $$('.card').forEach(c => c.classList.toggle('on', c.dataset.jet === p.id));
    $('.load').innerHTML = loadHtml(p.load);
    paintStats();
    $('.detail .jet img').src = p.img;
    paintWarn();
    if (!quiet) onPick?.(p.id);
  }
  // the map: drawn by main.js (it knows the terrain), fitted into the space the box leaves it
  function paintMap() { const b = $('.map'); drawMap?.($('.map canvas'), mis, b.clientWidth, b.clientHeight); }
  // START: a red warning on it while the chosen jet isn't one of those recommended
  const wrongJet = () => { const m = misOf(mis); return !!m?.suits && !m.suits.includes(plane); };
  function paintWarn() { const w = wrongJet(); $('.start').classList.toggle('warn', w); $('.start .ico').innerHTML = w ? WARN : ICONS.play; }
  // the jet's numbers: a bar and the figure beside it (the bars keep their old width while the new one grows in)
  function paintStats() {
    const rows = stats?.(planes.find(q => q.id === plane)) || [], box = $('.rows');
    if (box.children.length !== rows.length) box.innerHTML = rows.map(() => `<div class="stat"><span></span><em></em><i><b></b></i></div>`).join('');
    rows.forEach((r, i) => { const el = box.children[i]; el.querySelector('span').textContent = r.label; el.querySelector('em').textContent = r.text; el.querySelector('b').style.width = `${(Math.min(1, r.k) * 100).toFixed(1)}%`; });
  }
  // a mode picked: its button filled in, its missions as tiles (if it has them), the details of its first mission (or
  // the one last picked in it)
  function chooseMode(id) {
    mode = id; const M = modeOf(id);
    $$('.mode[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === id));
    $('.tiles').innerHTML = M.tiles ? M.missions.map(q => q.locked
      ? `<div class="tile locked"><b>${q.num}</b><i class="ico">${LOCK}</i></div>`
      : `<button class="tile" data-mis="${q.id}"><b>${q.num}</b>${q.foes?.[0] ? `<img src="${q.foes[0].img}" alt="" draggable="false">` : ''}</button>`).join('') : '';
    choose(M.missions.some(q => q.id === mis && !q.locked) ? mis : M.missions.find(q => !q.locked).id);
  }
  function choose(id) {
    mis = id;
    $$('.tile[data-mis]').forEach(b => b.classList.toggle('on', b.dataset.mis === id));
    const m = misOf(id);
    $('.detail h2').textContent = m.title; $('.detail .head p').textContent = m.brief || '';
    $('.foes').innerHTML = m.foes?.length ? `<span class="lbl">ENEMIES</span>${m.foes.map(f => `<div class="foe"><img src="${f.img}" alt="" draggable="false"><span>${f.name}</span><b>×${f.n}</b></div>`).join('')}` : '';
    const rec = planes.filter(p => m.suits?.includes(p.id));
    $('.suits').innerHTML = rec.length ? `<span class="lbl">RECOMMENDED</span><div class="mini">${rec.map(p => `<span><img src="${p.img}" alt="" draggable="false"></span>`).join('')}</div>` : '';
    paintWarn();
    paintMap();
  }
  function show(s) {
    if (s === screen && root.dataset.screen) return;
    screen = s;
    root.dataset.screen = s;
    $$('.tab').forEach(b => b.classList.toggle('on', b.dataset.tab === s));
    if (s === 'missions') requestAnimationFrame(() => chooseMode(mode));   // (once the map's box has its size)
    onScreen?.(s);
  }
  // START (asks first when the chosen jet isn't one recommended)
  let asking = null;
  const start = (sure) => {
    if (screen !== 'missions' || root.classList.contains('go') || asking) return;
    if (!sure && wrongJet()) {
      asking = confirmBox({ title: 'Wrong aircraft type!', text: 'Other aircraft are better suited for this mission.', buttons: [
        { label: 'START', icon: ICONS.play, main: true, act: () => start(true) }, { label: 'HANGAR', act: () => show('hangar') }],
        onClose: () => { asking = null; } });
      return;
    }
    root.classList.add('go'); onPlay?.(plane, mis);
  };
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.jet) { if (b.dataset.jet !== plane) pick(b.dataset.jet); }
    else if (b.dataset.mode) chooseMode(b.dataset.mode);
    else if (b.dataset.mis) choose(b.dataset.mis);
    else if (b.dataset.tab) show(b.dataset.tab);
    else if (b.dataset.act === 'settings') onSettings?.();
    else if (b.classList.contains('start')) start(false);
  });
  // keys: Enter opens PLAY, then STARTs; Esc goes back to the hangar
  addEventListener('keydown', (e) => {
    if (document.body.classList.contains('paused') || root.classList.contains('go') || asking) return;
    if (e.code === 'Enter' || e.code === 'NumpadEnter') { if (screen === 'missions') start(false); else show('missions'); }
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
