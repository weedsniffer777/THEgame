// The in-game credits (the settings page's (i) box). Kept free of real aircraft names: each asset is given by
// what it is in the game, its author, its licence and a short link (CREDITS.md holds the full details).
const BY = 'CC BY 4.0', CC0 = 'CC0', PIX = 'Pixabay Content License', OFL = 'SIL Open Font License 1.1';
export const CREDITS = [
  ['MAPS', [
    ['Elevation and aerial photos', '© swisstopo', 'Free geodata', 'swisstopo.admin.ch'],
  ]],
  ['AIRCRAFT', [
    ['Fighter', 'Vermishel', BY, 'skfb.ly/6YWVt'],
    ['Light fighter', 'dimal965', BY, 'skfb.ly/o6FzX'],
    ['Attacker', 'Immersive3D', BY, 'skfb.ly/oQMHt'],
    ['Heavy fighter', 'Immersive3D', BY, 'skfb.ly/oRpUE'],
    ['Jets', 'bohmerang', BY, 'skfb.ly/oOMJr'],
    ['Jet (older)', 'Vojkan', BY, 'sketchfab.com/3d-models/0b6fb2556a81434687066af8e65661ae'],
    ['Bomber', 'helijah', BY, 'skfb.ly/DITt'],
    ['Radar plane', 'manilov.ap', BY, 'skfb.ly/YRON'],
    ['Pilot', 'NETRUNNER_pl', BY, 'skfb.ly/6SoVo'],
    ['Missiles (viewer)', 'NETRUNNER_pl', BY, 'sketchfab.com/3d-models/2e70bc2ea0824897b2ccaea378809c9e'],
  ]],
  ['GROUND', [
    ['Guard tower', 'Lex713', BY, 'skfb.ly/oz97Y'],
    ['Hangar', 'GetDeadEntertainment', BY, 'skfb.ly/onXTD'],
    ['Tent', 'SyntheticMN', BY, 'skfb.ly/onZII'],
    ['APC', 'Waroxed', BY, 'skfb.ly/pypYr'],
    ['Truck', 'Brout', BY, 'skfb.ly/o8L7U'],
    ['AA gun', 'xFORTUNAx', BY, 'skfb.ly/pPtBG'],
    ['Tank', 'Arthur C. Galuppo', BY, 'skfb.ly/pPL6z'],
    ['Artillery', 'DesertFox', BY, 'skfb.ly/o8YZ6'],
    ['Missile launcher', 'manyakasia', BY, 'skfb.ly/oQtuJ'],
  ]],
  ['SKY', [
    ['Milky Way', 'ESO / S. Brunier', BY, 'eso.org/public/images/eso0932a'],
    ['Moon', 'Solar System Scope', BY, 'solarsystemscope.com/textures'],
  ]],
  ['TEXTURES', [
    ['Shelter and paint textures', 'ambientCG', CC0, 'ambientcg.com'],
  ]],
  ['FONTS', [
    ['B612 Mono', 'The B612 Project Authors', OFL, ''],
    ['Rajdhani', 'Indian Type Foundry', OFL, ''],
  ]],
  ['SOUNDS', [
    ['Engines', 'freesound_community, derrickmckinnon', PIX, 'pixabay.com'],
    ['Flyby, sonic boom, launch, clank, propeller', 'freesound_community', PIX, 'pixabay.com'],
    ['Fire, crash', 'Dragon Studio', PIX, 'pixabay.com'],
    ['Crash', 'RSF Studios', PIX, 'pixabay.com'],
    ['Metal', 'soumages', PIX, 'pixabay.com'],
    ['Gun', 'u_no0dr9m115', PIX, 'pixabay.com'],
    ['Rifle', 'Pixabay', PIX, 'pixabay.com'],
    ['Cannon', 'magiazzz', PIX, 'pixabay.com'],
    ['Warning', 'chisper', PIX, 'pixabay.com'],
    ['Click', 'matthewvakaliuk73627', PIX, 'pixabay.com'],
    ['Buy', 'modestas123123', PIX, 'pixabay.com'],
  ]],
];
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const creditsHTML = () => CREDITS.map(([h, rows]) => `<h4>${h}</h4>` + rows.map(([what, who, lic, link]) =>
  `<div class="cr"><b>${esc(what)}</b><span>${esc(who)}</span><i>${esc(lic)}${link ? ` · ${link.startsWith('swisstopo') || link.includes('.') ? `<a href="https://${esc(link)}" target="_blank" rel="noopener">${esc(link)}</a>` : esc(link)}` : ''}</i></div>`).join('')).join('');
