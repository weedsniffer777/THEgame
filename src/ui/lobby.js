// The lobby's screens, over the shelter (main.js lobby: the 3D side, the camera and the jets). Plain boxes, our
// colours and typeface.
//  - a bar along the top: XP on the left, two tabs in the middle (HANGAR / PLAY, the open one underlined; in the hangar
//    the PLAY tab is the big white PLAY button instead), the settings
//    cog on the right;
//  - HANGAR: the jet parked in the middle (drag to look round), a box on the left with its numbers (a pentagon,
//    clockwise from the top: SPEED, AIR-TO-GROUND, ARMOR, AGILITY, AIR-TO-AIR, each against the best on offer), a box
//    on the right with its weapons (its fixed heat seekers and how many, its gun under them; a tile per special it can
//    take, the one it carries filled in; under them the special's name, or No special weapon equipped, a line about it
//    and a pentagon of its own: its axes by kind, main.js bars), a card per aircraft along the bottom (a picture, no names),
//    and in the top bar, in the PLAY tab's place, the big white PLAY button (it opens the PLAY tab, never starts anything);
//  - PLAY: the camera glides behind the jet to look out of the doors; a column of buttons on the left, one per game mode
//    (MISSIONS, FREE FLIGHT, TUTORIAL; room below for more), each on its own, the picked one filled in and pointing at
//    the box beside it: a carousel of numbered mission tiles along its top (MISSIONS: small squares, just the number, as
//    many in view as fit, the ones to come dim with a lock in a corner; white arrows either side step to the next one that
//    can be picked, and the strip drags by mouse or finger; it opens on the highest unlocked mission); under
//    it on the left the briefing map (TUTORIAL: a list of the tutorials instead, one bar each: Basic tutorial, then dim
//    locked bars for the ones to come), beside it the picked one's name and one line about it, its enemies on a row of
//    their own (red silhouettes, the type in plain words and how many), the aircraft recommended for it on the row below
//    (RECOMMENDED LOADOUT: the pentagon's AIR-TO-AIR and AIR-TO-GROUND slices, the mission's line on each); along the bottom the jet we have (a box: its card's picture,
//    what it carries in a column beside it, HANGAR) and START (a red warning on it when the chosen jet isn't one
//    recommended: pressing it asks first). The PLAY tab and the hangar's PLAY button only open this screen.
// Nothing here knows the game: main.js hands in the aircraft and modes and what to do on a pick / a start / settings.
import { ICON } from './pauseMenu.js';
import { confirmBox, WARN } from './confirm.js';
import { GUN } from '../hudArms.js';

const FICONS = {
  // the hour: a sun with a crescent moon cut into it
  time: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.4" fill="currentColor"/><path d="M12 2 V5 M12 19 V22 M2 12 H5 M19 12 H22 M4.9 4.9 L7 7 M17 17 L19.1 19.1 M4.9 19.1 L7 17 M17 7 L19.1 4.9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
  jet: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.5 L13.6 8.5 L22.5 14.2 V16 L13.6 13.6 L13.2 19 L16.2 21.2 V22.6 L12 21.4 L7.8 22.6 V21.2 L10.8 19 L10.4 13.6 L1.5 16 V14.2 L10.4 8.5 Z" fill="currentColor"/></svg>`,
  // an enemy base: its ring with a star
  base: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M12 6.4 L13.4 10.1 L17.3 10.3 L14.2 12.7 L15.3 16.5 L12 14.3 L8.7 16.5 L9.8 12.7 L6.7 10.3 L10.6 10.1 Z" fill="currentColor"/></svg>`,
  // the base comes back after it falls: two arrows round
  again: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 8.5 A8 8 0 0 0 4.6 9.5 M5 15.5 A8 8 0 0 0 19.4 14.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M20.5 3.8 V9.6 H14.7 Z M3.5 20.2 V14.4 H9.3 Z" fill="currentColor"/></svg>`,
  // (reroll: a die, three pips)
  // (a ship from above, as the maps draw it)
  ship: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.5 C15 6 15.6 9 15.5 12 L15 22 H9 L8.5 12 C8.4 9 9 6 12 1.5 Z" fill="currentColor"/></svg>`,
  dice: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="3.5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="8.2" cy="8.2" r="1.7" fill="currentColor"/><circle cx="12" cy="12" r="1.7" fill="currentColor"/><circle cx="15.8" cy="15.8" r="1.7" fill="currentColor"/></svg>`,
  tick: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5 L10 17.5 L19 7" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};
const ICONS = {
  ...ICON,
  play: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3.8 L20.2 12 L6.5 20.2 Z" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
  back: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12 H6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M3 12 L10 6.2 V17.8 Z" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round"/></svg>`,
  // a mission: a target (rings and a cross); free flight: a jet seen from above
  mission: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.6" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3.6" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 0.8 V6 M12 18 V23.2 M0.8 12 H6 M18 12 H23.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
  free: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.5 L13.6 8.5 L22.5 14.2 V16 L13.6 13.6 L13.2 19 L16.2 21.2 V22.6 L12 21.4 L7.8 22.6 V21.2 L10.8 19 L10.4 13.6 L1.5 16 V14.2 L10.4 8.5 Z" fill="currentColor" stroke="currentColor" stroke-width="0.8" stroke-linejoin="round"/></svg>`,
};
// the mission carousel's arrows (a bit taller than wide)
const ARROW = (d) => `<svg viewBox="0 0 14 24" aria-hidden="true"><path d="${d < 0 ? 'M11 2 L3 12 L11 22' : 'M3 2 L11 12 L3 22'}" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
// the weapon pictures' widths in metres (public/ui/weapons/, all at one scale: probe_weapon.html), so each shows at its real size
const PIC_M = { bomb: 3.34, gbomb: 3.43, agm: 1.85, bomb250: 2.0, aim9: 2.95, aim120: 3.73, aim260: 3.88, r60: 2.17, r77: 3.68, r37: 4.28, rocket: 2.82, 'gunpod-rotary': 5.19, 'gunpod-twin': 3.34 };
// (a jet's heat seeker / long-range missile: its side's, config.js HANGAR msl)
const MSL = { west: { ir: 'aim9', long: 'aim120', heavy: 'aim260' }, east: { ir: 'r60', long: 'r77', heavy: 'r37' } };
// bare stations: a pylon seen from the side
const PYLON = `<svg class="pylon" viewBox="0 0 160 40" aria-hidden="true"><path d="M6 4 H154 L146 22 Q144 26 138 26 H36 Q26 26 20 20 Z" fill="currentColor"/><rect x="40" y="26" width="10" height="6" fill="currentColor"/><rect x="110" y="26" width="10" height="6" fill="currentColor"/></svg>`;
// a white tag with its words cut out of it (a locked card: the mission that unlocks the jet)
const tag = (t) => { const id = 'tg' + t.replace(/[^A-Za-z0-9]/g, ''); return `<svg class="tag" viewBox="0 0 ${t.length * 7.4 + 14} 18" aria-hidden="true"><mask id="${id}"><rect width="100%" height="100%" fill="#fff"/><text x="50%" y="13" text-anchor="middle" font-family="B612 Mono, ui-monospace, monospace" font-weight="700" font-size="12" fill="#000">${t}</text></mask><rect width="100%" height="100%" rx="2" fill="#fff" mask="url(#${id})"/></svg>`; };
const LOCK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 10.5 V7.5 A4.5 4.5 0 0 1 16.5 7.5 V10.5" fill="none" stroke="currentColor" stroke-width="2.2"/><rect x="4.5" y="10.5" width="15" height="11" rx="1.5" fill="currentColor"/></svg>`;

// stats(plane): { axes: [5 x { label, k (0..1), sub: [lines of the figures under it] }] (the pentagon, clockwise from the top),
//   flares: { key (its key's label, PC; null on touch), n } }
// modes: [{ id, name, tiles (show its missions as numbered tiles), missions: [{ id, num, title, brief (one line), locked,
//   foes: [{ img (red silhouette), name, n }], need: { aa, ag } (the recommended loadout: 0..1 on the pentagon's scale) }] }]
// bars(plane, special): { name, desc, axes: [5 x { label, k (0..1), sub: [figures] }] } for the weapons box (null: bare)
// onChoose(id): a mission or map picked (free flight's map starts downloading then)
export function createLobby({ free = null, planes, modes, plane, xp = 0, stats, onPick, onScreen, onPlay, onSettings, drawMap, special, onSpecial, bars, onChoose, fresh = [], onSeen, price, onBuy, onFlares }) {
  // (what's just been unlocked, save.fresh: marked until it's picked, then onSeen)
  const isNew = (id) => fresh.includes(id);
  // (a jet is new while it is, or while a weapon given for it hasn't been looked at: 'w:<jet>:<special>')
  const jetNew = (id) => isNew(id) || fresh.some(f => f.startsWith(`w:${id}:`));
  const NTAG = '<i class="ntag">NEW</i>';
  const markSeen = (id) => {
    if (fresh.includes(id)) { if (onSeen) onSeen(id); else fresh.splice(fresh.indexOf(id), 1); }   /* (onSeen takes it off the save's own list, the same array) */
    syncNew();
  };
  // the green NEW tags (and the pulse) put right with what's still new
  function syncNew() {
    root.querySelectorAll('.card[data-jet]').forEach(b => { const on = jetNew(b.dataset.jet) && !b.classList.contains('locked'); b.classList.toggle('new', on); b.querySelector('.ntag')?.remove(); if (on) b.insertAdjacentHTML('beforeend', NTAG); });
    root.querySelectorAll('[data-mis]').forEach(b => { const on = isNew(b.dataset.mis); b.classList.toggle('new', on); if (b.classList.contains('bar')) { b.querySelector('.ntag')?.remove(); if (on) b.insertAdjacentHTML('beforeend', NTAG); } });
    root.querySelectorAll('.mode[data-mode]').forEach(b => { b.querySelector('.ntag')?.remove(); if (isNew('mode:' + b.dataset.mode)) b.insertAdjacentHTML('beforeend', NTAG); });
  }
  let flyable = (planes.find(q => q.id === plane && !q.locked) || planes.find(q => !q.locked) || planes[0]).id;   // (the jet to fly: never a locked one)
  const root = document.createElement('div');
  root.id = 'lobby';
  root.innerHTML = `
    <div class="top">
      <div class="xp"><b>${xp}</b><span>XP</span></div>
      <div class="tabs"><button class="tab" data-tab="hangar">HANGAR</button><button class="tab" data-tab="missions">PLAY</button><button class="play" data-tab="missions"><i class="ico">${ICONS.play}</i>PLAY</button></div>
      <button class="cog" data-act="settings" aria-label="Settings">${ICONS.settings}</button>
    </div>
    <div class="box stats">
      <svg class="penta" aria-hidden="true"></svg>
      <div class="flares"></div>
      <div class="flares tvc" hidden></div>
    </div>
    <div class="box arms"><div class="gun"></div><div class="fixed"></div><div class="specials"></div><div class="sel"><h3></h3><p></p><svg class="penta" aria-hidden="true"></svg><button class="buyb" hidden></button></div></div>
    <div class="unlk"><i class="ico">${LOCK}</i><span></span></div>
    <div class="cards">${planes.map(p => `<button class="card${p.locked ? ' locked' : ''}" data-jet="${p.id}" aria-label="Aircraft"><img src="${p.img}" alt="" draggable="false">${p.locked ? `<i class="ico">${LOCK}</i>${p.by ? tag(`MISSION ${p.by}`) : ''}` : ''}</button>`).join('')}</div>
    <div class="modes">${modes.map(m => `<button class="mode${m.locked ? ' locked' : ''}" data-mode="${m.id}"${m.locked ? ' disabled' : ''}>${m.name}${m.locked ? tag(`MISSION ${m.by}`) : ''}</button>`).join('')}</div>
    <div class="box detail">
      <div class="carousel"><button class="arr" data-step="-1" aria-label="Previous">${ARROW(-1)}</button><div class="tiles"></div><button class="arr" data-step="1" aria-label="Next">${ARROW(1)}</button></div>
      <div class="head"><h2></h2><p></p><span class="best" hidden></span></div>
      <div class="map"><canvas></canvas></div>
      <div class="list"></div>
      <div class="info"><div class="foes"></div><div class="suits"></div><div class="fset"></div></div>
      <div class="mpic"><div class="mbox"><img alt="" draggable="false"><div class="ov"></div></div></div>
      <div class="ours"><img class="pic" alt="" draggable="false"><div class="carry"></div><button class="small" data-tab="hangar">HANGAR</button></div>
      <button class="start"><i class="ico"></i>START</button>
    </div>`;
  document.body.appendChild(root);
  const $ = (s) => root.querySelector(s), $$ = (s) => [...root.querySelectorAll(s)];
  // a mode's mission to show first: the highest one unlocked (or the mode's own current one: free flight's map last flown)
  const latest = (M) => { if (M.current && M.missions.some(q => q.id === M.current)) return M.current; const open = M.missions.filter(q => !q.locked); return open[open.length - 1].id; };
  let screen = 'hangar', mode = modes[0].id, mis = latest(modes[0]);
  let zoom = 1, tiny = 11;
  const small = () => innerHeight < 560 || innerWidth < 840;   // (the compact layout: short screens, and small squarish windows; the same as style.css's)   // (the lobby's zoom for this screen: fit())
  const modeOf = (id) => modes.find(m => m.id === id), misOf = (id) => modes.flatMap(m => m.missions).find(q => q.id === id);

  // what the jet carries, the box on the right: its fixed heat seekers (always there) and its gun under them, then a row
  // per special it can take (a side picture of the store, every picture at the same scale, and how many of it; bare
  // pylons: a pylon and no count), the one it has filled in (picking a row swaps it: onSpecial); under them the
  // special's name (bare: No special weapon equipped), its line and its pentagon
  const pic = (k, p) => { if (k === 'none') return PYLON; k = MSL[p?.msl || 'west'][k] || k; return `<img src="ui/weapons/${k}.png" alt="" draggable="false" style="--m:${PIC_M[k]}">`; };
  const many = (k, n) => k === 'rocket' ? Math.round(n / 5) : n;   // (rockets: how many pods)
  // (a special still to buy can be picked to look at: its pentagon and the jet's show it, the row dashed, BUY under it;
  // never equipped until bought; any other pick or jet drops it)
  let pv = null;
  function paintArms() {
    const p = planes.find(q => q.id === plane), cur = special?.(plane) ?? p.special;
    if (pv && (p.locked || !(price?.(plane, pv)))) pv = null;
    $('.arms .fixed').innerHTML = Object.entries(p.fixed).map(([k, n]) => `<span class="w">${pic(k, p)}<b>×${n}</b></span>`).join('');
    // (the gun: its calibre and its rate of fire, every barrel together)
    $('.arms .gun').innerHTML = p.gun ? `<i class="ico">${GUN}</i><span>${p.gun.mm} mm</span><span>${p.gun.rpm ? `${p.gun.rpm} RPM` : ''}</span>` : '';
    // (one still to buy: dim, a lock and its price in XP (red when we can't afford it); a click asks to buy it)
    $('.arms .specials').innerHTML = p.locked ? p.specials.filter(([k]) => k !== 'none').map(([k, n]) => `<span class="sp show">${pic(k, p)}<b>×${many(k, n)}</b></span>`).join('') : p.specials.map(([k, n]) => { const c = price?.(plane, k) || 0;
      const nw = isNew(`w:${plane}:${k}`) ? '<i class="npt">NEW</i>' : '';
      return `<button class="sp${k === cur ? ' on' : ''}${k === pv ? ' pv' : ''}${c ? ' buy' : ''}${c > xpNow ? ' poor' : ''}" data-sp="${k}" aria-label="Weapon">${pic(k, p)}${c ? `<span class="cost"><i class="ico">${LOCK}</i><b>${c}</b><em>XP</em></span>` : n ? `<b>×${many(k, n)}</b>` : ''}${nw}</button>`; }).join('');
    const B = bars?.(plane, pv || cur);
    $('.arms .sel h3').textContent = B ? B.name : 'No special weapon equipped';
    const c = pv ? price?.(plane, pv) || 0 : 0, bb = $('.arms .sel .buyb');
    bb.hidden = !pv; bb.classList.toggle('poor', c > xpNow);
    if (pv) bb.innerHTML = `BUY<span class="cost"><b>${c}</b><em>XP</em></span>`;
    $('.arms .sel p').textContent = B?.desc || '';
    $('.arms .sel .penta').classList.toggle('off', !B);
    if (B) armsPenta(B.axes);
    // (PLAY's box of the jet we have: its card's picture and what it carries, the special's stores under its heat seekers)
    paintOurs();
  }
  // (a tutorial flown in a jet of its own (m.jet, with its default special) or with its jet's default special (m.stock) shows that)
  function paintOurs() {
    const m = misOf(mis), forced = !!m?.jet && m.jet !== plane, p = planes.find(q => q.id === (m?.jet || plane)) || planes[0];
    const cur = m?.jet || m?.stock ? p.special : special(p.id);
    $('.ours').classList.toggle('forced', !!m?.jet);
    $('.ours .pic').src = p.img;
    const n = p.specials.find(([k]) => k === cur)?.[1];
    $('.ours .carry').innerHTML = [...Object.entries(p.fixed), ...(cur !== 'none' && n ? [[cur, n]] : [])].map(([k, c]) => `<span class="w">${pic(k, p)}<b>×${many(k, c)}</b></span>`).join('');
  }
  // buying with XP: at once, on the click (not enough: it shakes). (A double click never buys twice)
  let xpNow = xp, bought = 0;
  const setXp = (v) => { xpNow = v; $('.top .xp b').textContent = v; };
  const canPay = (c, el) => {
    if (c > xpNow) { el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); return false; }
    const t = performance.now(); if (t - bought < 350) return false; bought = t; return true;
  };
  function buy(k, el) {
    const c = price?.(plane, k) || 0;
    if (canPay(c, el) && onBuy?.(plane, k)) { pv = null; setXp(xpNow - c); onSpecial?.(plane, k); paintArms(); paintStats(); paintWarn(); }
  }
  function buyFlares(el) {   // (more flares for the jet)
    const c = stats?.(planes.find(q => q.id === plane))?.flares?.price;
    if (c && canPay(c, el) && onFlares?.(plane, c)) { setXp(xpNow - c); paintArms(); paintStats(); }
  }
  // (a locked jet can be picked to look at: parked in a darkened shelter, its weapons all shown, no pentagons, and
  // which mission unlocks it; it is never the jet to fly: PLAY goes back to the last one that can be flown)
  function pick(id, quiet) {
    const p = planes.find(q => q.id === id) || planes[0]; plane = p.id; pv = null;
    if (!p.locked) flyable = p.id;
    root.classList.toggle('viewlock', !!p.locked);
    $('.unlk span').textContent = p.locked && p.by ? `Unlocks after beating Mission ${p.by}` : '';
    $$('.card').forEach(c => c.classList.toggle('on', c.dataset.jet === p.id));
    paintArms();
    paintStats();
    paintWarn();
    if (!quiet) { onPick?.(p.id, !!p.locked); if (!p.locked) markSeen(p.id); }
  }
  // the map: drawn by main.js (it knows the terrain), fitted into the space the box leaves it
  function paintMap() { const b = $('.map'); if (modeOf(mode).list) return; drawMap?.($('.map canvas'), mis, b.clientWidth, b.clientHeight, zoom); }   // (zoom: drawn at the screen's own resolution)
  // START: a red warning on it while the chosen jet isn't one of those recommended
  // (a mission's need: { aa, ag } on the pentagon's scale; what the jet and special picked have, from its pentagon)
  const roleOf = () => { const a = stats?.(planes.find(q => q.id === plane))?.axes || []; return { aa: a[4]?.k || 0, ag: a[1]?.k || 0 }; };
  // (need.any: either one is enough, the player's choice: wrong only when both fall short)
  const shortOf = (need, h) => [h.aa < (need.aa || 0) - 1e-3, h.ag < (need.ag || 0) - 1e-3];
  const wrongJet = () => { const m = misOf(mis), h = roleOf(); if (!m?.need) return false; const [a, g] = shortOf(m.need, h); return m.need.any ? a && g : a || g; };
  function paintWarn() {
    const w = wrongJet(); $('.start').classList.toggle('warn', w); $('.start .ico').innerHTML = w ? WARN : ICONS.play;
    const m = misOf(mis);
    $('.suits').innerHTML = m?.need ? `<span class="lbl">RECOMMENDED LOADOUT</span>${slices(m.need)}` : '';
  }
  // the recommended loadout: the jet pentagon's AIR-TO-AIR and AIR-TO-GROUND corners on their own, each a slice of it
  // (the corner's kite, upright): white outline, a white line where the mission wants it, the jet and special picked
  // filled green up to theirs, the gap to the line red (a corner the mission doesn't need: grey)
  const KR = 40, kite = (k) => { const r = KR * k; return `0,0 ${(0.476 * r).toFixed(1)},${(-0.655 * r).toFixed(1)} 0,${(-r).toFixed(1)} ${(-0.476 * r).toFixed(1)},${(-0.655 * r).toFixed(1)}`; };
  function slices(need) {
    const h = roleOf(), [sa, sg] = shortOf(need, h), ok = need.any && !(sa && sg);
    const one = (label, have, want) => {
      const soft = ok && have < (want || 0) - 1e-3;   // (either is enough and the other is met: this one's line still shows, never red)
      have = Math.max(0.06, Math.min(1, have)); want = Math.min(1, want || 0);
      return `<div class="slice${want && have < want - 1e-3 && !soft ? ' short' : ''}"><svg viewBox="${-KR / 2 - 2} ${-KR - 3} ${KR + 4} ${KR + 5}" aria-hidden="true">`
        + [1 / 3, 2 / 3].map(f => `<polygon class="g" points="${kite(f)}"/>`).join('')
        // (needed: what the mission needs white; more than that green round it; short of it, the missing part red over the white)
        + (!want ? `<polygon class="have idle" points="${kite(have)}"/>`
          : have >= want ? `<polygon class="have" points="${kite(have)}"/><polygon class="need" points="${kite(want)}"/>`
          : soft ? `<polygon class="need" points="${kite(have)}"/>`
          : `<polygon class="gap" points="${kite(want)}"/><polygon class="need" points="${kite(have)}"/>`)
        + `<polygon class="edge" points="${kite(1)}"/>`
        + (want ? `<polygon class="want" points="${kite(want)}"/>` : '')
        + `</svg><span>${label.replace('AIR-TO-', '<i>AIR-TO-</i>')}</span></div>`;
    };
    return `<div class="slices">${one('AIR-TO-AIR', h.aa, need.aa)}${one('AIR-TO-GROUND', h.ag, need.ag)}</div>`;
  }
  // a pentagon (the jet's numbers; the special's in the weapons box): its five axes clockwise from the top, each 0..1,
  // its shape easing from the last one shown to this one
  const corner = (i, r) => { const a = -Math.PI / 2 + i * 2 * Math.PI / 5; return [Math.cos(a) * r, Math.sin(a) * r]; };
  const ring = (r) => [0, 1, 2, 3, 4].map(i => corner(i, r).map(v => v.toFixed(1)).join(',')).join(' ');
  // (drawn at the box's own size, never scaled: its words are as big as any other small word of the lobby (tiny, fit()),
  // and the shape takes the room they leave, down to `most` of height if that's given)
  function pentagon(svg, fillId) {
    let shape = null, shapeTo = null, anim = 0, R = 0, last = null, key = '';
    function draw() {
      let moving = false;
      shape = shape.map((v, i) => { const d = shapeTo[i] - v; if (Math.abs(d) > 0.002) moving = true; return v + d * 0.18; });
      const pts = shape.map((k, i) => corner(i, R * k));
      svg.querySelector('.shape')?.setAttribute('points', pts.map(p => p.map(v => v.toFixed(1)).join(',')).join(' '));
      svg.querySelectorAll('.dot').forEach((c, i) => { c.setAttribute('cx', pts[i][0].toFixed(1)); c.setAttribute('cy', pts[i][1].toFixed(1)); });
      anim = moving ? requestAnimationFrame(draw) : 0;
    }
    // its height once laid out (0: nothing to show, or its box is hidden)
    function layout(most = Infinity) {
      const w = svg.parentElement.clientWidth - parseFloat(getComputedStyle(svg.parentElement).paddingLeft) - parseFloat(getComputedStyle(svg.parentElement).paddingRight);
      if (!last || !(w > 40)) return 0;
      const f = Math.max(small() ? 8.2 : 10.5, tiny), lh = f * 1.06, gap = f * 0.6, CH = 0.66;   // (CH: a letter's width, its spacing in)
      const size = (subs) => {
      const L = last.map(a => [...a.label.split('\n').map(l => ['name', l]), ...(subs && a.sub || []).map(l => ['sub', l])]);
      const wide = (i) => Math.max(...L[i].map(l => l[1].length)) * f * CH;
      const top = L[0].length * lh + gap * 0.7, low = Math.max(L[2].length, L[3].length) * lh + gap;
      R = small() ? 46 : 62;
      for (const i of [1, 2, 3, 4]) R = Math.min(R, (w / 2 - wide(i) - gap) / Math.abs(corner(i, 1)[0]));
      R = Math.max(16, Math.min(R, (most - top - low) / 1.81));
      return { L, top, low };
      };
      let { L, top, low } = size(true); if (R < 28 && last.some(a => a.sub?.length)) ({ L, top, low } = size(false));   // (very little room: the shape before the figures)
      const h = top + 1.81 * R + low, k = [w, h, R, f, JSON.stringify(L)].join();
      if (k === key) return h;
      key = k;
      svg.setAttribute('viewBox', `${(-w / 2).toFixed(1)} ${(-R - top).toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)}`); svg.style.width = w.toFixed(1) + 'px'; svg.style.height = h.toFixed(1) + 'px';
      // (the shape's fill by distance from the middle: a muted red there, then orange, yellow and green taking most of it, through blue, to navy blue at the outer ring;
      // the axis names white (a two-word one on two lines: AIR-TO / AIR) with any figures under them, fainter: the top one stacks upward, the upper sides centre on their corner, the lower ones hang down)
      svg.innerHTML = `<defs><radialGradient id="${fillId}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="${R}">`
        + [['0', '#e88a8a'], ['0.07', '#e89a80'], ['0.2', '#e8b486'], ['0.42', '#e6df96'], ['0.68', '#96d4a7'], ['0.86', '#8eb4e6'], ['1', '#5a6aac']].map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')
        + `</radialGradient></defs>`
        + [1 / 3, 2 / 3, 1].map(q => `<polygon class="grid" points="${ring(R * q)}"/>`).join('')
        + [0, 1, 2, 3, 4].map(i => `<line class="grid" x1="0" y1="0" x2="${corner(i, R)[0].toFixed(1)}" y2="${corner(i, R)[1].toFixed(1)}"/>`).join('')
        + `<polygon class="shape" fill="url(#${fillId})"/>` + [0, 1, 2, 3, 4].map(() => `<circle class="dot" r="2.2"/>`).join('')
        + `<g class="labels" font-size="${f.toFixed(2)}">` + L.map((lines, i) => {
          const [cx, cy] = corner(i, R), x = !i ? 0 : cx + Math.sign(cx) * gap, n = lines.length;
          const y0 = !i ? -R - gap * 0.7 - (n - 1) * lh : cy < 0 ? cy + f * 0.35 - (n - 1) * lh / 2 : cy + gap * 0.5 + f * 0.75;
          return `<text x="${x.toFixed(1)}" y="${y0.toFixed(1)}" text-anchor="${!i ? 'middle' : x > 0 ? 'start' : 'end'}">${lines.map(([c, l], q) => `<tspan class="${c}" x="${x.toFixed(1)}" dy="${q ? lh.toFixed(2) : 0}">${l}</tspan>`).join('')}</text>`;
        }).join('') + '</g>';
      if (!anim && shape) anim = requestAnimationFrame(draw);
      return h;
    }
    function set(axes) {
      if (axes.length !== 5) return;
      last = axes; shapeTo = axes.map(a => Math.max(0.1, Math.min(1, a.k)));
      if (!shape) shape = shapeTo.slice();
      layout(set.most);
      if (!anim) anim = requestAnimationFrame(draw);
    }
    set.layout = (m) => layout(set.most = m);
    return set;
  }
  const jetPenta = pentagon($('.stats .penta'), 'pentaFill'), armsPenta = pentagon($('.arms .penta'), 'pentaFillW');
  // (under it the flares the jet carries: the key that drops them (on PC), Flares and how many)
  function paintStats() {
    const st = stats?.(planes.find(q => q.id === plane), pv || undefined) || { axes: [] };
    jetPenta(st.axes);
    const f = $('.stats .flares'), tv = $('.stats .tvc'); f.hidden = !st.flares; tv.hidden = !st.tvc;
    if (st.flares) { f.innerHTML = `${st.flares.key ? '<kbd></kbd>' : ''}<span>Flares</span><b></b>`; if (st.flares.key) f.querySelector('kbd').innerHTML = st.flares.key; f.querySelector('b').textContent = st.flares.n;
      // (more of them, a step at a time: a tall bar each, white once bought, and what the next one costs)
      const F = st.flares;
      if (F.of && !planes.find(q => q.id === plane)?.locked) f.insertAdjacentHTML('beforeend', `<i class="ups">${Array.from({ length: F.of + 1 }, (_, i) => `<s class="${i <= F.up ? 'on' : ''}"></s>`).join('')}</i>${F.price ? `<button class="fup${F.price > xpNow ? ' poor' : ''}" aria-label="More flares"><span class="cost"><b>${F.price}</b><em>XP</em></span></button>` : ''}`); }
    // (a jet that vectors its thrust: the key that brings it in, held: the airbrake's)
    if (st.tvc) { tv.innerHTML = `${st.tvc.key ? '<kbd></kbd>' : ''}<span>Thrust vectoring</span>`; if (st.tvc.key) tv.querySelector('kbd').innerHTML = st.tvc.key; }
  }
  // free flight's settings (the box under its name: the hour; how many enemy aircraft and of which kinds; how many enemy
  // bases, what each has, and whether a base that falls comes back): sliders, a number and picture chips, no sentences
  const clock = (h) => { const m = Math.round(h * 60) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
  // free flight's map picture shows what the settings make, as they change: the enemy aircraft round where we start
  // (each its type's red silhouette, nose toward us), the bases ahead of us where freeflight.js freeFill looks for
  // them (its spread without the luck), each with the units picked under it and the respawn arrows when on
  function paintOv() {
    const ov = $('.mpic .ov'), m = misOf(mis);
    if (!ov) return;
    const fsp = $('.mpic .fsp');
    if (!free || mode !== 'free' || !m?.start) { ov.innerHTML = ''; fsp?.remove(); $('.mpic').classList.remove('hasfs'); return; }
    // (where we start: the airfield picked under the picture, else the map's middle in the air; its arrow drawn on it)
    const S = free.settings, mapId = String(mis).replace(/^free:/, ''), fields = free.fields?.(mapId) || [];
    const fi = S.spawn?.[mapId], st = Number.isInteger(fi) && fields[fi] ? fields[fi] : m.start, [fx, fz] = st;
    spawnRow(mapId, fields, Number.isInteger(fi) && fields[fi] ? fi : -1);
    const cl = (v) => Math.min(0.95, Math.max(0.05, v)), at = (x, y) => `left:${(x * 100).toFixed(2)}%;top:${(y * 100).toFixed(2)}%`;
    // (where freeflight.js freeSpots puts them: the same seed, the same spread as the run will have)
    const sp = free.spots(S, [fx, fz]);
    let h = '';
    const kinds = free.types.filter(t => S.types.includes(t[0]));
    sp.air.forEach((p, i) => {
      if (!kinds.length) return;
      const t = kinds[i % kinds.length], a = Math.atan2(fx - p[0], -(fz - p[1]));   // (nose toward us)
      h += `<img class="oa" src="ui/enemies/${t[2]}.png" alt="" draggable="false" style="${at(cl(p[0]), cl(p[1]))};transform:translate(-50%,-50%) rotate(${(a * 180 / Math.PI).toFixed(1)}deg)">`;
    });
    const units = free.units.filter(u => S.units.includes(u[0]));
    for (const p of sp.bases) {
      h += `<div class="ob" style="${at(cl(p[0]), Math.min(0.85, cl(p[1])))}"><i>${FICONS.base}${S.respawn ? `<em>${FICONS.again}</em>` : ''}</i>${units.length ? `<span>${units.map(u => `<img src="ui/enemies/${u[2]}.png" alt="" draggable="false">`).join('')}</span>` : ''}</div>`;
    }
    h += `<i class="ost" style="${at(fx, fz)};transform:translate(-50%,-50%) rotate(${(st[2] || 0).toFixed(1)}deg)"><svg viewBox="0 0 20 20"><path d="M10 2 L16.5 17 L10 13.2 L3.5 17 Z" fill="#fff"/></svg></i>`;
    // (its ships, where they start on their routes, each turned its way; the section itself only on a map with sea enough)
    const sea = !!free.hasSea?.(mapId), sec = $('.fset .fsea'); if (sec) sec.hidden = !sea;
    if (sea) for (const q of free.fleet(S, mapId)) h += `<i class="os ${q.type}" style="${at(cl(q.x), cl(q.y))};transform:translate(-50%,-50%) rotate(${q.a.toFixed(1)}deg)">${FICONS.ship}</i>`;
    const roll = $('.mpic .mbox .roll'); if (roll) roll.hidden = !(S.air || S.bases || (sea && S.ships));
    ov.innerHTML = h;
  }
  // the spawn point, under the picture (only on a map with an airfield): AIR (the map's middle, flying) or AIRPORT n
  // (standing on its runway)
  function spawnRow(mapId, fields, cur) {
    const mp = $('.mpic'); let row = mp.querySelector('.fsp');
    mp.classList.toggle('hasfs', fields.length > 0);
    if (!fields.length) { row?.remove(); return; }
    if (!row) { row = Object.assign(document.createElement('div'), { className: 'fsp' }); mp.append(row); }
    const btn = (k, t, on) => `<button data-sp="${k}" class="${on ? 'on' : ''}" aria-pressed="${on}">${t}</button>`;
    row.innerHTML = `<span class="fl">START AT</span><div class="fb">${btn('air', 'AIR', cur < 0) + fields.map((_, i) => btn(i, `AIRPORT ${i + 1}`, cur === i)).join('')}</div>`;
    row.onclick = (e) => {
      const b = e.target.closest('button[data-sp]'); if (!b) return;
      const S = free.settings; S.spawn = { ...(S.spawn || {}) };
      if (b.dataset.sp === 'air') delete S.spawn[mapId]; else S.spawn[mapId] = +b.dataset.sp;
      free.onChange?.(S); paintOv();
    };
  }
  function paintFree(on) {
    const el = $('.fset');
    if (!on || !free) { el.innerHTML = ''; $('.mpic .mbox .roll')?.remove(); $('.mpic .fsp')?.remove(); $('.mpic').classList.remove('hasfs'); return; }
    // (each kind: its picture with a tick box beside it, its plain word under them; RESPAWNS a tick box with its word)
    const S = free.settings, box = (on) => `<i class="cb${on ? ' on' : ''}">${FICONS.tick}</i>`;
    const pick = (k, name, img, onK) => `<button class="pk${onK ? ' on' : ''}" data-k="${k}" aria-pressed="${!!onK}"><span class="pi"><img src="ui/enemies/${img}.png" alt="" draggable="false">${box(onK)}</span><span class="pn">${name}</span></button>`;
    const again = (k, on) => `<button class="rsp${on ? ' on' : ''}" data-r="${k}" aria-pressed="${!!on}">${box(on)}<span>RESPAWNS</span></button>`;
    el.innerHTML = `
      <span class="lbl">TIME OF DAY</span>
      <div class="frow"><i class="ico">${FICONS.time}</i><input type="range" class="f-tod" min="0" max="24" step="0.25" aria-label="Time"><b class="v f-todv"></b></div>
      <div class="sh"><span class="lbl">ENEMY AIRCRAFT</span>${again('air', S.airRespawn)}</div>
      <div class="frow"><i class="ico">${FICONS.jet}</i><input type="range" class="f-air" min="0" max="20" step="1" aria-label="Aircraft"><b class="v f-airv"></b></div>
      <div class="picks f-types">${free.types.map(([k, name, img]) => pick(k, name, img, S.types.includes(k))).join('')}</div>
      <div class="sh"><span class="lbl">ENEMY BASES</span>${again('base', S.respawn)}</div>
      <div class="frow"><i class="ico">${FICONS.base}</i><input type="range" class="f-bases" min="0" max="3" step="1" aria-label="Bases"><b class="v f-basev"></b></div>
      <div class="picks f-units">${free.units.map(([k, name, img]) => pick(k, name, img, S.units.includes(k))).join('')}</div>
      <div class="fsea" hidden><div class="sh"><span class="lbl">ENEMY SHIPS</span>${again('ship', S.shipRespawn)}</div>
      <div class="frow"><i class="ico">${FICONS.ship}</i><input type="range" class="f-ships" min="0" max="10" step="1" aria-label="Ships"><b class="v f-shipv"></b></div>
      <div class="picks f-fleet">${(free.ships || []).map(([k, name, img]) => pick(k, name, img, S.shipTypes.includes(k))).join('')}</div></div>`;
    const ov = $('.mpic .mbox');
    let roll = ov.querySelector('.roll');
    if (!roll) { roll = Object.assign(document.createElement('button'), { className: 'roll', innerHTML: `<span>RANDOMIZE</span>${FICONS.dice}` }); roll.setAttribute('aria-label', 'Randomize'); ov.append(roll); }
    roll.onclick = () => { S.seed = 1 + Math.floor(Math.random() * 2147483646); put(); };
    const sync = () => {
      el.querySelector('.f-tod').value = S.tod; el.querySelector('.f-todv').textContent = clock(S.tod);
      el.querySelector('.f-air').value = S.air; el.querySelector('.f-airv').textContent = '×' + S.air;
      el.querySelector('.f-bases').value = S.bases; el.querySelector('.f-basev').textContent = '×' + S.bases;
      el.querySelector('.f-ships').value = S.ships; el.querySelector('.f-shipv').textContent = '×' + S.ships;
      el.querySelector('.f-fleet').classList.toggle('off', S.ships === 0); el.querySelector('[data-r="ship"]').classList.toggle('off', S.ships === 0);
      el.querySelector('.f-types').classList.toggle('off', S.air === 0); el.querySelector('[data-r="air"]').classList.toggle('off', S.air === 0);
      el.querySelector('.f-units').classList.toggle('off', S.bases === 0); el.querySelector('[data-r="base"]').classList.toggle('off', S.bases === 0);
      const set = (b, o) => { b.classList.toggle('on', o); b.setAttribute('aria-pressed', o); b.querySelector('.cb').classList.toggle('on', o); };
      for (const b of el.querySelectorAll('.f-types .pk')) set(b, S.types.includes(b.dataset.k));
      for (const b of el.querySelectorAll('.f-units .pk')) set(b, S.units.includes(b.dataset.k));
      for (const b of el.querySelectorAll('.f-fleet .pk')) set(b, S.shipTypes.includes(b.dataset.k));
      set(el.querySelector('[data-r="ship"]'), S.shipRespawn);
      set(el.querySelector('[data-r="air"]'), S.airRespawn); set(el.querySelector('[data-r="base"]'), S.respawn);
      for (const r of el.querySelectorAll('input[type=range]')) r.style.setProperty('--p', `${(r.value - r.min) / (r.max - r.min) * 100}%`);
      paintOv();
    };
    const put = () => { free.onChange?.(S); sync(); };
    el.querySelector('.f-tod').oninput = (e) => { S.tod = +e.target.value; put(); };
    el.querySelector('.f-air').oninput = (e) => { S.air = +e.target.value; put(); };
    el.querySelector('.f-ships').oninput = (e) => { S.ships = +e.target.value; put(); };
    el.querySelector('.f-bases').oninput = (e) => { S.bases = +e.target.value; put(); };
    const flip = (arr, k) => { const i = arr.indexOf(k); if (i >= 0) arr.splice(i, 1); else arr.push(k); };
    el.onclick = (e) => {
      const r = e.target.closest('.rsp');
      if (r) { if (r.dataset.r === 'air') S.airRespawn = !S.airRespawn; else if (r.dataset.r === 'ship') S.shipRespawn = !S.shipRespawn; else S.respawn = !S.respawn; put(); return; }
      const b = e.target.closest('.pk'); if (!b) return;
      if (b.parentElement.classList.contains('f-types')) { if (!(S.types.length === 1 && S.types.includes(b.dataset.k))) flip(S.types, b.dataset.k); }   // (at least one kind stays on)
      else if (b.parentElement.classList.contains('f-fleet')) { if (!(S.shipTypes.length === 1 && S.shipTypes.includes(b.dataset.k))) flip(S.shipTypes, b.dataset.k); }
      else flip(S.units, b.dataset.k);
      put();
    };
    sync();
  }
  // a mode picked: its button filled in, its missions as tiles (if it has them), the details of its first mission (or
  // the one last picked in it)
  function chooseMode(id) {
    mode = id; const M = modeOf(id); markSeen('mode:' + id);
    $$('.mode[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === id));
    $('.tiles').innerHTML = M.tiles ? M.missions.map(q => q.locked
      ? `<div class="tile locked"><b>${q.num}</b><i class="ico">${LOCK}</i></div>`
      : `<button class="tile${isNew(q.id) ? ' new' : ''}${q.done ? ' done' : ''}" data-mis="${q.id}"><b>${q.num}</b></button>`).join('') : '';
    $('.tiles').scrollLeft = 0;
    // (a mode whose entries are a list: one bar each, in place of the map; the ones to come dim with a lock)
    $('.detail').dataset.kind = M.list ? 'list' : 'map';
    $('.detail').dataset.mode = id;
    $('.list').innerHTML = M.list ? M.missions.map(q => q.locked
      ? `<div class="bar locked${q.named ? ' named' : ''}">${q.named ? `<span>${q.title}</span>` : ''}<i class="ico">${LOCK}</i></div>`
      : `<button class="bar" data-mis="${q.id}">${q.title}</button>`).join('') : '';
    $('.list').scrollTop = 0;
    // (every entry's picture fetched as the mode opens, so picking one shows it at once)
    for (const q of M.missions) if (q.pic && !pics.has(q.pic)) { const im = new Image(); im.src = q.pic; pics.set(q.pic, im); }
    paintFree(id === 'free');
    syncNew();
    choose(latest(M));   // (opened from another tab or mode: always the highest unlocked)
    requestAnimationFrame(() => { $(`.bar[data-mis="${mis}"]`)?.scrollIntoView({ block: 'nearest' }); listEdges(); });
  }
  // (a list longer than its box scrolls: it fades out at an edge with more beyond it)
  const pics = new Map();
  function listEdges() {
    const l = $('.list');
    l.classList.toggle('up', l.scrollTop > 2);
    l.classList.toggle('down', l.scrollTop + l.clientHeight < l.scrollHeight - 2);
  }
  $('.list').addEventListener('scroll', listEdges, { passive: true });
  new ResizeObserver(listEdges).observe($('.list'));   // (also as the PLAY screen opens)
  // the carousel's arrows: the next mission that way that can be picked (dim when there is none)
  const stepTo = (d) => { const L = modeOf(mode).missions, i = L.findIndex(q => q.id === mis);
    for (let j = i + d; j >= 0 && j < L.length; j += d) if (!L[j].locked) return L[j].id; return null; };
  // (and the picked tile scrolled into view)
  function reveal() {
    const t = $('.tiles'), b = $(`.tile[data-mis="${mis}"]`); if (!b) return;
    const l = b.offsetLeft - t.offsetLeft, r = l + b.offsetWidth;
    if (l < t.scrollLeft) t.scrollTo({ left: l, behavior: 'smooth' }); else if (r > t.scrollLeft + t.clientWidth) t.scrollTo({ left: r - t.clientWidth, behavior: 'smooth' });
  }
  // the tiles dragged along by mouse or finger (a drag is not a pick); let go, they settle on a whole tile
  {
    const t = $('.tiles'); let drag = null, dragged = false;
    t.addEventListener('pointerdown', (e) => { if (e.button) return; drag = { x: e.clientX, l: t.scrollLeft, id: e.pointerId, on: false }; dragged = false; });
    t.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x;
      if (!drag.on && Math.abs(dx) > 6) { drag.on = dragged = true; t.setPointerCapture(e.pointerId); t.classList.add('drag'); }
      if (drag.on) t.scrollLeft = drag.l - dx / zoom;   // (the strip's own units: the lobby is zoomed)
    });
    const end = () => {
      if (!drag) return; const was = drag.on; drag = null; t.classList.remove('drag');
      if (was) { const tile = t.querySelector('.tile'), step = tile ? tile.offsetWidth + (parseFloat(getComputedStyle(t).columnGap) || 0) : 1; t.scrollTo({ left: Math.round(t.scrollLeft / step) * step, behavior: 'smooth' }); }
    };
    t.addEventListener('pointerup', end); t.addEventListener('pointercancel', end);
    t.addEventListener('click', (e) => { if (dragged) { e.stopPropagation(); e.preventDefault(); dragged = false; } }, true);
  }
  function choose(id) {
    mis = id;
    $$('.tile[data-mis], .bar[data-mis]').forEach(b => b.classList.toggle('on', b.dataset.mis === id));
    const m = misOf(id);
    $('.detail h2').textContent = m.title; $('.detail .head p').textContent = m.brief || '';
    { const t = m.best, b = $('.detail .best'); b.hidden = !t; b.innerHTML = t ? `Best: <b>${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}</b>` : ''; }
    $('.foes').innerHTML = m.foes?.length ? `<span class="lbl">ENEMIES</span>${m.foes.map(f => `<div class="foe"><img src="${f.img}" alt="" draggable="false"><span>${f.name}</span><b>×${f.n}</b></div>`).join('')}` : '';
    fitFoes();
    // (a list entry with a picture of its own: free flight's maps, the whole map with where we start)
    $('.detail').classList.toggle('haspic', !!m.pic);
    if (m.pic) $('.mpic img').src = m.pic;
    paintOv();
    $$('.arr').forEach(a => { a.disabled = !stepTo(+a.dataset.step); });
    reveal();
    onChoose?.(id);
    paintOurs();
    paintWarn();
    paintMap();
  }
  function show(s) {
    if (s === screen && root.dataset.screen) return;
    if (s === 'missions' && planes.find(q => q.id === plane)?.locked) pick(flyable);   // (a locked jet was only being looked at)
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
      asking = confirmBox({ title: 'Wrong loadout!', text: 'There are better loadouts for this mission!', extra: slices(misOf(mis).need), buttons: [
        { label: 'START', icon: ICONS.play, main: true, act: () => start(true) }, { label: 'HANGAR', act: () => show('hangar') }],
        onClose: () => { asking = null; } });
      return;
    }
    root.classList.add('go'); onPlay?.(plane, mis);
  };
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.jet) { if (b.dataset.jet !== plane) pick(b.dataset.jet); }
    else if (b.classList.contains('buyb')) { if (pv) buy(pv, b); }
    else if (b.classList.contains('fup')) buyFlares(b);
    if (b.dataset.sp && isNew(`w:${plane}:${b.dataset.sp}`)) { markSeen(`w:${plane}:${b.dataset.sp}`); b.querySelector('.npt')?.remove(); }   // (a given weapon looked at: no longer new)
    if (b.dataset.sp && b.classList.contains('buy')) { if (pv !== b.dataset.sp) { pv = b.dataset.sp; paintArms(); paintStats(); } }
    else if (b.dataset.sp) { if (!b.classList.contains('on') || pv) { pv = null; onSpecial?.(plane, b.dataset.sp); paintArms(); paintStats(); paintWarn(); } }
    else if (b.dataset.mode) chooseMode(b.dataset.mode);
    else if (b.dataset.mis) { choose(b.dataset.mis); markSeen(b.dataset.mis); }
    else if (b.dataset.step) { const id = stepTo(+b.dataset.step); if (id) choose(id); }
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
  // sized for the screen: everything zoomed from the layout it was drawn for (desktop: 1280 x 720; short screens, below
  // 560 px of height: the compact layout's 620 x 300), never smaller than it can be read nor bigger than it needs
  function fit() {
    const W = innerWidth, H = innerHeight;
    zoom = small() ? Math.min(1.35, Math.max(0.8, Math.min(H / 300, W / 620))) : Math.min(1.6, Math.max(0.66, Math.min(W / 1280, H / 720)));
    root.style.zoom = zoom.toFixed(3);
    // (the smallest words: at least 11 px on the screen, whatever the zoom (CrazyGames' rule); on phones smaller than
    // its test size a little less, or nothing would fit)
    tiny = Math.min(11.2 / zoom, small() ? 9.9 : 20); root.style.setProperty('--t', tiny.toFixed(2) + 'px');
    jetPenta.layout();
  }
  // (the enemies list shrinks its words and pictures until it fits across its box: long names like
  // 'Light fighter ×10' on a phone)
  function fitFoes() {
    const f = $('.foes'); if (!f) return;
    f.classList.remove('tall'); f.style.setProperty('--fk', 1);
    if (!f.clientWidth) return;   // (hidden: fitted again once it shows, by the observer below)
    // (still too wide with everything at its smallest: ENEMIES goes over the list instead of beside it)
    for (const tall of [false, true]) {
      if (tall) f.classList.add('tall');
      let k = 1; f.style.setProperty('--fk', k);
      while (f.scrollWidth > f.clientWidth + 1 && k > 0.55) { k -= 0.05; f.style.setProperty('--fk', k.toFixed(2)); }
      if (f.scrollWidth <= f.clientWidth + 1) break;
    }
  }
  // (the hangar's weapons box: laid out at its own size, then the whole box scaled down, everything in it alike, until
  // it fits the screen's height: a jet with many specials never squeezes the pentagon on its own)
  function fitArms() {
    const a = $('.arms'), pe = $('.arms .sel .penta'); if (!a || !a.offsetHeight) return;
    a.style.setProperty('--rk', 1);
    const compact = small(), room = innerHeight / zoom - (compact ? 58 : 110), on = pe && !pe.classList.contains('off');
    const P = on ? armsPenta.layout(Infinity) : 0;
    if (a.offsetHeight <= room) return;
    a.style.setProperty('--rk', Math.max(0.6, (room - P) / Math.max(1, a.offsetHeight - P)).toFixed(3));
    if (on && a.offsetHeight > room) armsPenta.layout(P - (a.offsetHeight - room));
  }
  fit(); addEventListener('resize', fit); addEventListener('resize', fitFoes); addEventListener('resize', fitArms);
  const later = (f) => { let q = 0; return () => { if (!q) q = requestAnimationFrame(() => { q = 0; f(); }); }; };   // (next frame: never inside an observer's own pass)
  { const a = $('.stats'); if (a) new ResizeObserver(later(() => jetPenta.layout())).observe(a); }
  // (a short screen and much to say: everything in the mission's column a little tighter, so START stays in its box)
  function fitDetail() {
    const d = $('.detail'); d.classList.remove('tight');
    if (d.clientHeight && (d.scrollHeight > d.clientHeight + 1 || d.getBoundingClientRect().bottom > innerHeight - 8 * zoom)) d.classList.add('tight');
  }
  { const f = later(() => { fitFoes(); fitDetail(); }); new MutationObserver(f).observe($('.info'), { childList: true, subtree: true }); addEventListener('resize', f); }
  { const a = $('.arms'); let q = 0; if (a) new ResizeObserver(() => { if (!q) q = requestAnimationFrame(() => { q = 0; fitArms(); }); }).observe(a); }   // (next frame: never inside the observer's own pass)
  { let fw = 0; new ResizeObserver(later(() => { const w = $('.foes')?.clientWidth || 0; if (w !== fw) { fw = w; fitFoes(); fitDetail(); } })).observe($('.foes')); }
  // (the map redrawn whenever its box changes size: the window, or the rows below it settling as their pictures load)
  const mapBox = new ResizeObserver(() => { if (!root.isConnected) mapBox.disconnect(); else if (screen === 'missions') paintMap(); });
  mapBox.observe($('.map'));
  pick(plane, true); show('hangar'); syncNew();
  return {
    get screen() { return screen; }, get plane() { return plane; }, get mode() { return mode; }, get mis() { return mis; },   // (what's picked: the lobby's tutorial follows it)
    refresh() { paintStats(); paintArms(); },   // (the units or the bindings changed)
    choose(id) { choose(id); },                 // (the lobby's tutorial: Mission 2 picked for the player)
    openMode(id) { mode = id; show('missions'); },   // (a popup's CHECK IT OUT: the PLAY tab on that mode)
    redrawMap() { paintMap(); },                // (a picture it draws over came in)
    loading(id, on) { root.querySelector(`.card[data-jet="${id}"]`)?.classList.toggle('loading', on); },
  };
}
