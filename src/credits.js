// The in-game credits (the settings page's (i) box): every third-party asset in the game with its source title, its
// author, its licence and a link, as CREDITS.md lists them (CREDITS.md keeps the notes on what was changed). Each row:
// [source title, author, licence, link]; drawn as a compact list: "title" by author, licence, link (plain text).
const BY = 'CC BY 4.0', CC0 = 'CC0 1.0', PIX = 'Pixabay Content License', OFL = 'SIL Open Font License 1.1';
const SK = (id) => 'https://skfb.ly/' + id, AC = (id) => 'https://ambientcg.com/view?id=' + id;
// (the store page's covers: our own shots, touched up by a friend, so a plain line of its own above everything else)
export const COVER = 'Cover art editing by TheIceTrident';
export const CREDITS = [
  ['MAPS', [
    ['swissALTI3D (elevation), SWISSIMAGE (aerial photos)', '© swisstopo (Federal Office of Topography)', 'Free geodata, with attribution', 'https://www.swisstopo.admin.ch'],
  ]],
  ['AIRCRAFT', [
    ['Northrop F-5', 'dimal965', BY, SK('o6FzX')],
    ['SU-25', 'manilov.ap', BY, SK('YZ6B')],
    ['FREE - Fighter Jet Collection - Low Poly', 'bohmerang', BY, SK('oOMJr')],
    ['[PBR] Sukhoi Su-30', 'Immersive3D', BY, SK('oRpUE')],
    ['Mig-15', 'Vermishel', BY, SK('6YWVt')],
    ['Tupolev Tu-95 "Bear"', 'helijah', BY, SK('DITt')],
    ['E3d', 'manilov.ap', BY, SK('YRON')],
    ['MIG-21 Fishbed - cold war era fighter - free', 'NETRUNNER_pl', BY, SK('6SoVo')],
    ['300 followers - free aircraft missile set', 'NETRUNNER_pl', BY, 'https://sketchfab.com/3d-models/300-followers-free-aircraft-missile-set-2e70bc2ea0824897b2ccaea378809c9e'],
  ]],
  ['GROUND', [
    ['Guard Tower [Free Asset]', 'Lex713', BY, SK('oz97Y')],
    ['Sci Fi Hangar', 'GetDeadEntertainment', BY, SK('onXTD')],
    ['Jungle Tent', 'SyntheticMN', BY, SK('onZII')],
    ['VBL Low Poly', 'Waroxed', BY, SK('pypYr')],
    ['Ural 4320', 'Brout', BY, SK('o8L7U')],
    ['Flakpanzer Gepard — Animated Low Poly', 'xFORTUNAx', BY, SK('pPtBG')],
    ['Leopard 2', 'Arthur C. Galuppo', BY, SK('pPL6z')],
    ['G6 Howitzer', 'DesertFox', BY, SK('o8YZ6')],
    ['Russian Aircraft Carrier(Project 11434.2)', 'Art Blender', BY, SK('oFHWG')],
    ['Bengaluru Class Destroyer D67', 'Pippa', BY, SK('oG8PA')],
    ['Low Poly Frigate Ship with Helicopter', "Duane's Mind", BY, SK('6uYRo')],
    ['V22', 'manilov.ap', BY, SK('ZnuW')],
    ['Kamov Ka-27 Soviet Military Helicopter', 'MaX3Dd', BY, SK('6SFpJ')],
    ['SAM S-75 "Dvina"', 'manyakasia', BY, SK('oQtuJ')],
  ]],
  ['SKY', [
    ['The Milky Way panorama (eso0932a)', 'ESO / S. Brunier', BY, 'https://www.eso.org/public/images/eso0932a/'],
    ['2K Moon', 'Solar System Scope (after NASA data)', BY, 'https://www.solarsystemscope.com/textures/'],
  ]],
  ['TEXTURES', [
    ['Corrugated Steel 005', 'ambientCG', CC0, AC('CorrugatedSteel005')],
    ['Metal Plates 013', 'ambientCG', CC0, AC('MetalPlates013')],
    ['Concrete 044 A', 'ambientCG', CC0, AC('Concrete044A')],
    ['Concrete 031', 'ambientCG', CC0, AC('Concrete031')],
    ['Surface Imperfections 003, 008', 'ambientCG', CC0, AC('SurfaceImperfections003')],
  ]],
  ['FONTS', [
    ['B612 Mono', 'The B612 Project Authors', OFL, 'https://github.com/polarsys/b612'],
    ['Rajdhani', 'Indian Type Foundry', OFL, 'https://fonts.google.com/specimen/Rajdhani'],
  ]],
  ['SOUNDS', [
    ['Sound effects', 'various authors on Pixabay', PIX, 'https://pixabay.com/sound-effects/'],
  ]],
];
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const creditsHTML = () => `<p>${esc(COVER)}</p>` + CREDITS.map(([h, rows]) => `<h4>${h}</h4>` + rows.map(([title, who, lic, link]) =>
  `<p>"${esc(title)}" by ${esc(who)}, ${esc(lic)}${link ? `, ${esc(link.replace(/^https:\/\/(www\.)?/, ''))}` : ''}</p>`).join('')).join('');
