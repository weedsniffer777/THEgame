// Weapon panel (bottom right, beside the X-ray): one column per weapon, its key number on top, the weapon pointing up.
// Guns: the cannon, infinite ammo. Missiles: each kind (heat seekers, long-range missiles) a column of its own, one standing
// silhouette per missile in a row; spent ones go hollow.
// Rockets (a jet with pods): small rocket silhouettes in two stacked rows; spent ones go hollow.

// side view traced from the missile model itself (triangles projected sideways and rasterised), nose to the right
export const MISSILE = `<svg viewBox="0 0 200 34" width="60" height="10.2" aria-hidden="true"><path d="M137 0h6v1h-6zM1 1h28v1h-28zM137 1h7v1h-7zM1 2h29v1h-29zM137 2h7v1h-7zM1 3h30v1h-30zM137 3h7v1h-7zM1 4h31v1h-31zM138 4h7v1h-7zM1 5h32v1h-32zM138 5h8v1h-8zM1 6h33v1h-33zM138 6h10v1h-10zM1 7h34v1h-34zM138 7h13v1h-13zM1 8h35v1h-35zM138 8h15v1h-15zM1 9h36v1h-36zM138 9h17v1h-17zM1 10h37v1h-37zM139 10h19v1h-19zM1 11h38v1h-38zM139 11h21v1h-21zM1 12h39v1h-39zM139 12h24v1h-24zM0 13h192v1h-192zM0 14h198v1h-198zM0 15h199v1h-199zM0 16h200v1h-200zM0 17h200v1h-200zM0 18h199v1h-199zM0 19h198v1h-198zM1 20h188v1h-188zM1 21h39v1h-39zM139 21h22v1h-22zM1 22h38v1h-38zM139 22h20v1h-20zM1 23h37v1h-37zM138 23h19v1h-19zM1 24h36v1h-36zM138 24h16v1h-16zM1 25h35v1h-35zM138 25h14v1h-14zM1 26h34v1h-34zM138 26h12v1h-12zM1 27h33v1h-33zM138 27h9v1h-9zM1 28h32v1h-32zM138 28h7v1h-7zM1 29h31v1h-31zM138 29h6v1h-6zM1 30h30v1h-30zM137 30h7v1h-7zM1 31h29v1h-29zM137 31h7v1h-7zM137 32h7v1h-7zM137 33h6v1h-6z"/></svg>`;

// side view of the 20 mm revolver cannon: feed and receiver box, gas housing, drum, collars, long barrel
export const GUN = `<svg viewBox="0 0 124 22" width="112" height="20" aria-hidden="true"><path fill-rule="evenodd" d="
  M0 9 H3 V14 H0 Z
  M3 6 H40 V16 H3 Z  M7 7.5 H13 V10 H7 Z  M15 7.5 H21 V10 H15 Z  M7 12 H34 V14 H7 Z
  M9 2.5 H26 V6 H9 Z  M11 1.2 H14 V2.5 H11 Z
  M5 16 H38 V18 H5 Z  M28 18 H33 V20.5 H28 Z
  M40 6 L47 3.5 L52 3.5 L52 16 L40 16 Z
  M52 5.2 H66 Q67.5 9.75 66 14.3 H52 Z  M57 7 H61 V8.5 H57 Z
  M66.5 6.6 H69 V12.9 H66.5 Z  M70 7.2 H72.5 V12.3 H70 Z
  M72.5 8.4 H119 V11.1 H72.5 Z
  M118 7.8 H122.5 V11.7 H118 Z"/></svg>`;

// a slim unguided rocket, side view, nose to the right
export const ROCKET = `<svg viewBox="0 0 60 10" aria-hidden="true"><path d="M0 2.5 L6 3.6 H48 Q55 4 60 5 Q55 6 48 6.4 H6 L0 7.5 Z"/></svg>`;

// the long-range missile, the same way: longer and slimmer, mid-body wings and tail fins, nose to the right
export const MISSILE_LONG = `<svg viewBox="0 0 200 26" width="77" height="10.0" aria-hidden="true"><path d="M0 1h5v1h-5zM1 2h7v1h-7zM1 3h9v1h-9zM92 3h2v1h-2zM1 4h12v1h-12zM92 4h4v1h-4zM2 5h13v1h-13zM92 5h7v1h-7zM2 6h15v1h-15zM92 6h9v1h-9zM3 7h17v1h-17zM92 7h11v1h-11zM3 8h186v1h-186zM3 9h188v1h-188zM3 10h191v1h-191zM3 11h194v1h-194zM3 12h197v1h-197zM3 13h197v1h-197zM3 14h194v1h-194zM3 15h191v1h-191zM3 16h188v1h-188zM3 17h186v1h-186zM3 18h17v1h-17zM92 18h11v1h-11zM2 19h15v1h-15zM92 19h9v1h-9zM2 20h13v1h-13zM92 20h7v1h-7zM1 21h12v1h-12zM92 21h4v1h-4zM1 22h9v1h-9zM92 22h2v1h-2zM1 23h7v1h-7zM0 24h5v1h-5z"/></svg>`;
// (the heavy missile, R-37 style: traced from missiles.js r37 side on, its folding fins open)
export const MISSILE_HEAVY = `<svg viewBox="0 0 200 32" width="88" height="14.1" aria-hidden="true"><path d="M5 0h10v1h-10zM5 1h12v1h-12zM4 2h15v1h-15zM4 3h16v1h-16zM4 4h18v1h-18zM4 5h20v1h-20zM4 6h22v1h-22zM4 7h163v1h-163zM3 8h171v1h-171zM1 9h179v1h-179zM0 10h184v1h-184zM0 11h188v1h-188zM0 12h192v1h-192zM0 13h195v1h-195zM0 14h199v1h-199zM0 15h200v1h-200zM0 16h200v1h-200zM0 17h197v1h-197zM0 18h193v1h-193zM0 19h190v1h-190zM0 20h186v1h-186zM0 21h182v1h-182zM2 22h175v1h-175zM4 23h166v1h-166zM4 24h157v1h-157zM4 25h21v1h-21zM4 26h19v1h-19zM4 27h17v1h-17zM4 28h15v1h-15zM5 29h13v1h-13zM5 30h11v1h-11z"/></svg>`;
// (the slim heavy missile, AIM-260 style: traced from missiles.js aim260 side on)
export const MISSILE_SLIM = `<svg viewBox="0 0 200 17" width="80" height="6.8" aria-hidden="true"><path d="M2 0h10v1h-10zM1 1h13v1h-13zM1 2h14v1h-14zM25 2h3v1h-3zM67 2h3v1h-3zM101 2h3v1h-3zM1 3h16v1h-16zM25 3h3v1h-3zM67 3h3v1h-3zM100 3h4v1h-4zM1 4h179v1h-179zM0 5h187v1h-187zM0 6h193v1h-193zM0 7h198v1h-198zM0 8h200v1h-200zM0 9h198v1h-198zM0 10h193v1h-193zM0 11h187v1h-187zM1 12h179v1h-179zM1 13h16v1h-16zM1 14h14v1h-14zM1 15h13v1h-13zM1 16h11v1h-11z"/></svg>`;

// a rocket pod, side view, nose to the right (traced from rocketPod.js makePod)
export const POD_ICON = `<svg viewBox="0 0 200 34" width="44" height="7.5" aria-hidden="true"><path d="M0 0h200v1h-200zM0 1h200v1h-200zM0 2h200v1h-200zM0 3h200v1h-200zM0 4h200v1h-200zM0 5h200v1h-200zM0 6h200v1h-200zM0 7h200v1h-200zM0 8h200v1h-200zM0 9h200v1h-200zM0 10h200v1h-200zM0 11h200v1h-200zM0 12h200v1h-200zM0 13h200v1h-200zM0 14h200v1h-200zM0 15h200v1h-200zM0 16h200v1h-200zM0 17h200v1h-200zM0 18h200v1h-200zM0 19h200v1h-200zM0 20h200v1h-200zM0 21h200v1h-200zM0 22h200v1h-200zM0 23h200v1h-200zM0 24h200v1h-200zM0 25h200v1h-200zM0 26h200v1h-200zM0 27h200v1h-200zM0 28h200v1h-200zM0 29h200v1h-200zM0 30h200v1h-200zM0 31h200v1h-200zM0 32h200v1h-200zM0 33h200v1h-200z"/></svg>`;

// a general-purpose bomb, side view, nose to the right: ogive nose, straight body, tapered tail with swept fins
export const AGM_ICON = `<svg viewBox="0 0 200 40" width="60" height="12" aria-hidden="true"><path d="M4 2h3v1h-3zM4 3h5v1h-5zM4 4h8v1h-8zM4 5h11v1h-11zM4 6h13v1h-13zM4 7h16v1h-16zM4 8h18v1h-18zM4 9h21v1h-21zM4 10h24v1h-24zM4 11h26v1h-26zM60 11h70v1h-70zM4 12h29v1h-29zM60 12h70v1h-70zM4 13h156v1h-156zM4 14h177v1h-177zM4 15h184v1h-184zM4 16h189v1h-189zM4 17h192v1h-192zM4 18h194v1h-194zM4 19h195v1h-195zM4 20h195v1h-195zM4 21h194v1h-194zM4 22h192v1h-192zM4 23h189v1h-189zM4 24h184v1h-184zM4 25h177v1h-177zM4 26h156v1h-156zM4 27h29v1h-29zM4 28h26v1h-26zM4 29h24v1h-24zM4 30h21v1h-21zM4 31h18v1h-18zM4 32h16v1h-16zM4 33h13v1h-13zM4 34h11v1h-11zM4 35h8v1h-8zM4 36h5v1h-5zM4 37h3v1h-3z"/></svg>`;
export const BOMB_ICON = `<svg viewBox="0 0 200 31" width="56" height="8.7" aria-hidden="true"><path d="M112 0h3v1h-3zM134 0h3v1h-3zM0 1h18v1h-18zM112 1h1v1h-1zM134 1h1v1h-1zM136 1h1v1h-1zM0 2h21v1h-21zM72 2h81v1h-81zM0 3h24v1h-24zM62 3h99v1h-99zM0 4h27v1h-27zM55 4h112v1h-112zM0 5h29v1h-29zM47 5h125v1h-125zM1 6h31v1h-31zM36 6h140v1h-140zM1 7h179v1h-179zM1 8h182v1h-182zM1 9h186v1h-186zM1 10h189v1h-189zM1 11h192v1h-192zM0 12h195v1h-195zM0 13h196v1h-196zM0 14h200v1h-200zM0 15h200v1h-200zM0 16h200v1h-200zM0 17h199v1h-199zM0 18h196v1h-196zM1 19h193v1h-193zM1 20h190v1h-190zM1 21h187v1h-187zM1 22h184v1h-184zM1 23h181v1h-181zM1 24h177v1h-177zM1 25h30v1h-30zM42 25h132v1h-132zM0 26h28v1h-28zM51 26h118v1h-118zM0 27h25v1h-25zM58 27h106v1h-106zM0 28h22v1h-22zM67 28h90v1h-90zM0 29h19v1h-19zM81 29h65v1h-65z"/></svg>`;   // (traced from bomb.js makeBomb, side on, tail left)
// (the 250 kg class bomb, traced from bomb.js fab250 side on: the Su-25's 24, drawn small in rows of eight)
export const GBOMB_ICON = `<svg viewBox="0 0 200 38" width="56" height="10.6" aria-hidden="true"><path d="M3 0h17v1h-17zM3 1h19v1h-19zM3 2h20v1h-20zM3 3h22v1h-22zM3 4h24v1h-24zM114 4h3v1h-3zM135 4h4v1h-4zM3 5h53v1h-53zM84 5h64v1h-64zM3 6h54v1h-54zM70 6h89v1h-89zM3 7h54v1h-54zM61 7h104v1h-104zM1 8h170v1h-170zM0 9h176v1h-176zM0 10h179v1h-179zM0 11h183v1h-183zM0 12h186v1h-186zM0 13h189v1h-189zM0 14h192v1h-192zM0 15h195v1h-195zM0 16h196v1h-196zM0 17h200v1h-200zM0 18h200v1h-200zM0 19h200v1h-200zM0 20h199v1h-199zM0 21h196v1h-196zM0 22h194v1h-194zM0 23h191v1h-191zM0 24h188v1h-188zM0 25h185v1h-185zM0 26h182v1h-182zM0 27h178v1h-178zM0 28h175v1h-175zM1 29h169v1h-169zM3 30h54v1h-54zM63 30h101v1h-101zM3 31h54v1h-54zM72 31h85v1h-85zM3 32h52v1h-52zM89 32h54v1h-54zM3 33h23v1h-23zM3 34h22v1h-22zM3 35h20v1h-20zM3 36h19v1h-19zM3 37h17v1h-17z"/></svg>`;   // (traced from bomb.js makeBomb('gbomb'): the guided kit's tail and strakes, side on, tail left)
export const FAB_ICON = `<svg viewBox="0 0 200 43" width="30" height="6.5" aria-hidden="true"><path d="M4 0h15v1h-15zM4 1h15v1h-15zM105 1h2v1h-2zM131 1h2v1h-2zM4 2h15v1h-15zM103 2h5v1h-5zM130 2h4v1h-4zM4 3h15v1h-15zM103 3h1v1h-1zM107 3h1v1h-1zM129 3h1v1h-1zM133 3h1v1h-1zM4 4h15v1h-15zM64 4h118v1h-118zM4 5h15v1h-15zM59 5h124v1h-124zM4 6h15v1h-15zM53 6h130v1h-130zM4 7h37v1h-37zM47 7h136v1h-136zM4 8h186v1h-186zM4 9h189v1h-189zM4 10h190v1h-190zM4 11h192v1h-192zM4 12h193v1h-193zM4 13h193v1h-193zM4 14h194v1h-194zM4 15h195v1h-195zM4 16h195v1h-195zM4 17h195v1h-195zM1 18h199v1h-199zM1 19h199v1h-199zM0 20h200v1h-200zM0 21h200v1h-200zM0 22h200v1h-200zM1 23h199v1h-199zM4 24h196v1h-196zM4 25h195v1h-195zM4 26h195v1h-195zM4 27h194v1h-194zM4 28h194v1h-194zM4 29h193v1h-193zM4 30h192v1h-192zM4 31h191v1h-191zM4 32h190v1h-190zM4 33h188v1h-188zM4 34h185v1h-185zM4 35h35v1h-35zM49 35h134v1h-134zM4 36h15v1h-15zM55 36h128v1h-128zM4 37h15v1h-15zM60 37h123v1h-123zM4 38h15v1h-15zM179 38h3v1h-3zM4 39h15v1h-15zM4 40h15v1h-15zM4 41h15v1h-15zM4 42h15v1h-15z"/></svg>`;

// slots: [{ type: 'gun' | 'ir' | 'long' | 'heavy' | 'rocket' | 'bomb', count }] in key order (each kind of weapon its own column)
export function createArmsHud(root, slots, onSelect) {
  const fill = (svg) => svg.replace('<svg ', '<svg class="fill" ');   // (the reload: a white copy, clipped to its progress)
  const col = (k, html) => `<div class="col" data-w="${k}"><b class="key">${k}</b>${html}</div>`;
  root.innerHTML = slots.map((s, i) => {
    const k = i + 1;
    if (s.type === 'gun') return col(k, `<span class="gun">${GUN}</span>`);
    // (rockets in stacked rows of at most ten: two rows, three past twenty)
    if (s.type === 'rocket') { const rows = s.count > 20 ? 3 : 2; return col(k, `<span class="rkt r${rows}">${Array.from({ length: rows }, () => `<span>${Array.from({ length: Math.ceil(s.count / rows) }, () => `<i>${ROCKET}${fill(ROCKET)}</i>`).join('')}</span>`).join('')}</span>`); }
    const icon = s.type === 'long' ? MISSILE_LONG : s.type === 'heavy' ? (s.slim ? MISSILE_SLIM : MISSILE_HEAVY) : s.type === 'agm' ? AGM_ICON : s.type === 'bomb' ? (s.small ? FAB_ICON : s.guided ? GBOMB_ICON : BOMB_ICON) : MISSILE;   // (bombs: one column like a missile kind's)
    return col(k, `<span class="msl ${s.type}${s.count > 8 ? ' many' : ''}" data-kind="${s.type}">${Array.from({ length: s.count }, () => `<i>${icon}${fill(icon)}</i>`).join('')}</span>`);
  }).join('');
  const cols = [...root.querySelectorAll('.col')];
  cols.forEach(r => r.addEventListener('pointerdown', (e) => { e.preventDefault(); onSelect?.(+r.dataset.w); }));   // (touch screens: tap a weapon to select it)
  const groups = [...root.querySelectorAll('.msl')].map(g => ({ kind: g.dataset.kind, icons: [...g.querySelectorAll('i')], last: -1 }));
  // rockets go top row first (left to right), then the bottom row
  const rk = [...root.querySelectorAll('.rkt i')];
  let lastSel = -1, lastLock = null, lastR = -1;
  // the icons being reloaded fill up with white from the tail: --r is the progress (0..1)
  // (span: how far along the icon the fill has got when the reload is done; the rocket's thin nose reads as nothing at
  // this size, so its fill stops where the nose starts and the icon only looks full once the rockets are ready)
  const setFill = (icons, from, to, k, span = 1) => icons.forEach((m, i) => {
    const r = i >= from && i < to && k > 0 ? Math.round(k * span * 50) / 50 : 0;
    if (m._r !== r) { m._r = r; m.style.setProperty('--r', r); m.classList.toggle('rl', r > 0); }
  });
  // stocks: { ir, long } missiles left of each kind; reload: { ir, long, rocket } progress of what's reloading (0: nothing)
  return (selected, stocks, locked, rockets = 0, reload = {}) => {
    if (rockets !== lastR) { rk.forEach((m, k) => m.classList.toggle('spent', k >= rockets)); lastR = rockets; }
    setFill(rk, rockets, rk.length, reload.rocket || 0, 48 / 60);   // (the whole load reloads together: every empty rocket fills at once)
    if (selected !== lastSel) { cols.forEach(r => r.classList.toggle('sel', +r.dataset.w === selected)); lastSel = selected; }
    for (const g of groups) { const n = stocks[g.kind] || 0; if (n !== g.last) { g.icons.forEach((m, k) => m.classList.toggle('spent', k >= n)); g.last = n; } setFill(g.icons, n, g.kind === 'bomb' ? g.icons.length : n + 1, reload[g.kind] || 0); }   // (bombs: the whole load fills together)
    if (locked !== lastLock) { root.classList.toggle('locked', locked); lastLock = locked; }
  };
}
