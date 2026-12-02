// The lobby's screens, over the shelter (main.js lobby: the 3D side, the camera and the jets). Plain boxes, our
// colours and typeface.
//  - a bar along the top: XP on the left, two tabs in the middle (HANGAR / PLAY, the open one underlined), the settings
//    cog on the right;
//  - HANGAR: the jet parked in the middle (drag to look round), a box on the left with what it carries and its numbers
//    (a pentagon, clockwise from the top: SPEED, AIR-TO-GROUND, ARMOR, AGILITY, AIR-TO-AIR, each against the best on offer; under it the real figures:
//    under each name its figures, smaller and fainter: max speed and acceleration, turn rate, toughness, ratings), a card per aircraft along the bottom (a picture, no names);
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

// stats(plane): { axes: [5 x { label, k (0..1), sub: [lines of the figures under it] }] (the pentagon, clockwise from the top) }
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
      <svg class="penta" viewBox="-138 -122 276 232" aria-hidden="true"></svg>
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
  // the jet's numbers: the pentagon (its shape eases from the last jet's to this one's) and the figures under it
  const R = 70, corner = (i, r) => { const a = -Math.PI / 2 + i * 2 * Math.PI / 5; return [Math.cos(a) * r, Math.sin(a) * r]; };
  const ring = (r) => [0, 1, 2, 3, 4].map(i => corner(i, r).map(v => v.toFixed(1)).join(',')).join(' ');
  let shape = null, shapeTo = null, shapeAnim = 0;
  function paintStats() {
    const S = stats?.(planes.find(q => q.id === plane)) || { axes: [] }, svg = $('.penta');
    if (!svg.firstChild && S.axes.length === 5) {
      // (the shape's fill by distance from the middle: a muted red there, then orange, yellow and green taking most of it, through blue, to navy blue at the outer ring)
      svg.innerHTML = `<defs><radialGradient id="pentaFill" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="${R}">`
        + [['0', '#e88a8a'], ['0.07', '#e89a80'], ['0.2', '#e8b486'], ['0.42', '#e6df96'], ['0.68', '#96d4a7'], ['0.86', '#8eb4e6'], ['1', '#5a6aac']].map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')
        + `</radialGradient></defs>`
        + [1 / 3, 2 / 3, 1].map(f => `<polygon class="grid" points="${ring(R * f)}"/>`).join('')
        + [0, 1, 2, 3, 4].map(i => `<line class="grid" x1="0" y1="0" x2="${corner(i, R)[0].toFixed(1)}" y2="${corner(i, R)[1].toFixed(1)}"/>`).join('')
        + `<polygon class="shape"/>` + [0, 1, 2, 3, 4].map(() => `<circle class="dot" r="2.6"/>`).join('') + `<g class="labels"></g>`;
    }
    // the axis names (white; a two-word one on two lines: AIR-TO / AIR) with their figures under them, smaller and
    // fainter (the top one stacks upward, the upper sides centre on their corner, the lower ones hang down)
    $('.penta .labels').innerHTML = S.axes.map((a, i) => {
      const [x, y] = corner(i, R + 13), name = a.label.split('\n'), sub = a.sub || [], n = name.length + sub.length, h = (n - 1) * 11;
      const y0 = y + 3.5 - (Math.abs(x) < 4 ? h : y < 0 ? h / 2 : 0);
      const lines = [...name.map(l => ['name', l]), ...sub.map(l => ['sub', l])];
      return `<text x="${x.toFixed(1)}" y="${y0.toFixed(1)}" text-anchor="${Math.abs(x) < 4 ? 'middle' : x > 0 ? 'start' : 'end'}">${lines.map(([c, l], k) => `<tspan class="${c}" x="${x.toFixed(1)}" dy="${k ? 11 : 0}">${l}</tspan>`).join('')}</text>`;
    }).join('');
    shapeTo = S.axes.map(a => Math.max(0.1, Math.min(1, a.k)));
    if (!shape) shape = shapeTo.slice();
    if (!shapeAnim) shapeAnim = requestAnimationFrame(drawShape);
  }
  function drawShape() {
    let moving = false;
    shape = shape.map((v, i) => { const d = shapeTo[i] - v; if (Math.abs(d) > 0.002) moving = true; return v + d * 0.18; });
    const pts = shape.map((k, i) => corner(i, R * k));
    $('.penta .shape')?.setAttribute('points', pts.map(p => p.map(v => v.toFixed(1)).join(',')).join(' '));
    $$('.penta .dot').forEach((c, i) => { c.setAttribute('cx', pts[i][0].toFixed(1)); c.setAttribute('cy', pts[i][1].toFixed(1)); });
    shapeAnim = moving ? requestAnimationFrame(drawShape) : 0;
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
  // a mode with nothing to brief (the tutorial): just asked, then started with the chosen jet
  const askMode = (M) => {
    if (asking || root.classList.contains('go')) return;
    asking = confirmBox({ title: M.ask, buttons: [{ label: 'CANCEL' },
      { label: 'START', icon: ICONS.play, main: true, act: () => { root.classList.add('go'); onPlay?.(plane, M.missions[0].id); } }],
      onClose: () => { asking = null; } });
  };
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.jet) { if (b.dataset.jet !== plane) pick(b.dataset.jet); }
    else if (b.dataset.mode) { if (modeOf(b.dataset.mode).ask) askMode(modeOf(b.dataset.mode)); else chooseMode(b.dataset.mode); }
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
