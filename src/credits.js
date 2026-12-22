// The in-game credits (the settings page's (i) box): every third-party asset in the game with its source title, its
// author, its licence and a link, as CREDITS.md lists them (CREDITS.md keeps the notes on what was changed). Each row:
// [source title, author, licence, link, what it is in the game].
const BY = 'CC BY 4.0', CC0 = 'CC0 1.0', PIX = 'Pixabay Content License', OFL = 'SIL Open Font License 1.1';
const SK = (id) => 'https://skfb.ly/' + id, AC = (id) => 'https://ambientcg.com/view?id=' + id, PB = 'https://pixabay.com/sound-effects/';
export const CREDITS = [
  ['MAPS', [
    ['swissALTI3D (elevation), SWISSIMAGE (aerial photos)', '© swisstopo (Federal Office of Topography)', 'Free geodata, with attribution', 'https://www.swisstopo.admin.ch', 'every map'],
  ]],
  ['AIRCRAFT', [
    ['Northrop F-5', 'dimal965', BY, SK('o6FzX'), 'the starter jet; the light fighter'],
    ['[PBR] Sukhoi Su-25', 'Immersive3D', BY, SK('oQMHt'), 'the ground-attack jet; the attacker'],
    ['FREE - Fighter Jet Collection - Low Poly', 'bohmerang', BY, SK('oOMJr'), 'two of our jets'],
    ['[PBR] Sukhoi Su-30', 'Immersive3D', BY, SK('oRpUE'), 'the thrust vectoring jet; the heavy fighter'],
    ['F16 UAE', 'Vojkan', BY, 'https://sketchfab.com/3d-models/f16-uae-0b6fb2556a81434687066af8e65661ae', 'the older jet (dev kit)'],
    ['Mig-15', 'Vermishel', BY, SK('6YWVt'), 'the fighter'],
    ['Tupolev Tu-95 "Bear"', 'helijah', BY, SK('DITt'), 'the bomber'],
    ['E3d', 'manilov.ap', BY, SK('YRON'), 'the radar plane'],
    ['MIG-21 Fishbed - cold war era fighter - free', 'NETRUNNER_pl', BY, SK('6SoVo'), 'the pilot in every seat'],
    ['300 followers - free aircraft missile set', 'NETRUNNER_pl', BY, 'https://sketchfab.com/3d-models/300-followers-free-aircraft-missile-set-2e70bc2ea0824897b2ccaea378809c9e', 'the enemy fighters\' missiles'],
  ]],
  ['GROUND', [
    ['Guard Tower [Free Asset]', 'Lex713', BY, SK('oz97Y'), 'guard tower'],
    ['Sci Fi Hangar', 'GetDeadEntertainment', BY, SK('onXTD'), 'hangar'],
    ['Jungle Tent', 'SyntheticMN', BY, SK('onZII'), 'tent'],
    ['VBL Low Poly', 'Waroxed', BY, SK('pypYr'), 'APC'],
    ['Ural 4320', 'Brout', BY, SK('o8L7U'), 'truck'],
    ['Flakpanzer Gepard — Animated Low Poly', 'xFORTUNAx', BY, SK('pPtBG'), 'AA gun'],
    ['Leopard 2', 'Arthur C. Galuppo', BY, SK('pPL6z'), 'tank'],
    ['G6 Howitzer', 'DesertFox', BY, SK('o8YZ6'), 'artillery'],
    ['SAM S-75 "Dvina"', 'manyakasia', BY, SK('oQtuJ'), 'missile launcher'],
  ]],
  ['SKY', [
    ['The Milky Way panorama (eso0932a)', 'ESO / S. Brunier', BY, 'https://www.eso.org/public/images/eso0932a/', 'the night sky'],
    ['2K Moon', 'Solar System Scope (after NASA data)', BY, 'https://www.solarsystemscope.com/textures/', 'the moon'],
  ]],
  ['TEXTURES', [
    ['Corrugated Steel 005', 'ambientCG', CC0, AC('CorrugatedSteel005'), 'the shelter\'s arch'],
    ['Metal Plates 013', 'ambientCG', CC0, AC('MetalPlates013'), 'the shelter\'s ribs and doors'],
    ['Concrete 044 A', 'ambientCG', CC0, AC('Concrete044A'), 'the shelter\'s floor'],
    ['Concrete 031', 'ambientCG', CC0, AC('Concrete031'), 'the shelter\'s end walls'],
    ['Surface Imperfections 003, 008', 'ambientCG', CC0, AC('SurfaceImperfections003'), 'grime on a jet\'s paint'],
  ]],
  ['FONTS', [
    ['B612 Mono', 'The B612 Project Authors', OFL, 'https://github.com/polarsys/b612', 'the HUD\'s numbers'],
    ['Rajdhani', 'Indian Type Foundry', OFL, 'https://fonts.google.com/specimen/Rajdhani', 'the banners'],
  ]],
  ['SOUNDS', [
    ['Jet engine (6753)', 'freesound_community', PIX, PB, 'engine roar'],
    ['Starting of jet engine (286108)', 'derrickmckinnon', PIX, PB, 'turbine whine, start-up, spool-down'],
    ['Jet engine starting (303626)', 'derrickmckinnon', PIX, PB, 'spool-up, full power'],
    ['Airplane fly by (26222)', 'freesound_community', PIX, PB, 'flybys'],
    ['Breaking the sound barrier (77353)', 'freesound_community', PIX, PB, 'sonic booms, explosions'],
    ['Launching anti-tank missiles (33736)', 'freesound_community', PIX, PB, 'missiles, rockets, flares'],
    ['Clank1 (91862)', 'freesound_community', PIX, PB, 'bomb release'],
    ['Airship propeller engine (94298)', 'freesound_community', PIX, PB, 'the bomber\'s engines'],
    ['Crackling fire (584730)', 'Dragon Studio', PIX, PB, 'afterburner crackle'],
    ['Car crash sound effect', 'Dragon Studio', PIX, PB, 'hits on our jet'],
    ['Car crash swerving and crash', 'RSF Studios', PIX, PB, 'hits on our jet'],
    ['Iron smash with debris (351841)', 'soumages', PIX, PB, 'parts torn off, wreckage'],
    ['Heavy M134 minigun (147370)', 'u_no0dr9m115', PIX, PB, 'guns'],
    ['M16 rifle shot', 'author not recorded', PIX, PB, '30 mm guns\' crack'],
    ['Cannon shot 1', 'magiazzz', PIX, PB, 'tank and artillery fire'],
    ['Missile lock warning (652800)', 'chisper', PIX, PB, 'missile warning'],
    ['Mouse click (290204)', 'matthewvakaliuk73627', PIX, PB, 'buttons'],
    ['Cash register kaching sound effect (125042)', 'modestas123123', PIX, PB, 'buying'],
  ]],
];
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const creditsHTML = () => CREDITS.map(([h, rows]) => `<h4>${h}</h4>` + rows.map(([title, who, lic, link, use]) =>
  `<div class="cr"><b>"${esc(title)}"</b><span>by ${esc(who)}</span><i>${esc(lic)}${link ? ` · <a href="${esc(link)}" target="_blank" rel="noopener">${esc(link.replace(/^https:\/\/(www\.)?/, ''))}</a>` : ''}</i>${use ? `<em>${esc(use)}</em>` : ''}</div>`).join('')).join('');
