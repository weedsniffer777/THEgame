# Asset credits

Every third-party asset goes here, with its source, author and license. Everything marked CC-BY must also appear on the in-game credits screen.
Real aircraft names below only identify the source files; in game, every aircraft gets a fictional name, our own paint and no real markings.

## Terrain
- Engadin map: swissALTI3D elevation and SWISSIMAGE aerial photos, © swisstopo (Federal Office of Topography), free geodata with attribution. Processed with `tools/terrain/build_terrain.py`.

## Aircraft models

All licensed under [Creative Commons Attribution 4.0](http://creativecommons.org/licenses/by/4.0/) (attribution required; modified: repainted, split into parts).

| Source model | Author | Link | Planned role |
| --- | --- | --- | --- |
| "Mig-15" | Vermishel | https://skfb.ly/6YWVt | first enemy, in game (gear removed, split into parts; repaint pending) |
| "MIG-21 Fishbed - cold war era fighter - free" | NETRUNNER_pl | https://skfb.ly/6SoVo | its seated pilot is in every one of our jets' seats (`tools/model/pilot_pack.py`); the jet itself not in the game (tried as a player jet, shelved; `tools/mig21/`) |
| "MiG 29" | Usman Zia | https://skfb.ly/6XBBu | main enemy fighter |
| "VPAF Sukhoi Su-57" | Dave Love SketchFab | https://skfb.ly/pLKWt | ace / boss enemy, possible unlock |
| "[PBR] Sukhoi Su-25" | Immersive3D | https://skfb.ly/oQMHt | second player jet (being rigged; no markings or pilot in the source) |
| "F16 UAE" | Vojkan | https://sketchfab.com/3d-models/f16-uae-0b6fb2556a81434687066af8e65661ae | the old F-16, kept in the dev kit (rescaled to real proportions, conformal tanks and stores left out, repainted grey with all national markings, serials and stencils painted out, our own panel lines and details; `tools/model/f16_uae.py`, `tools/paint/f16_paint.py`) |
| "FREE - Fighter Jet Collection - Low Poly" (its F-16) | bohmerang | https://skfb.ly/oOMJr | the F-16 (being finished; only its F-16 so far: `tools/model/f16_pack.py`, normals smoothed; repainted in a three-tone grey with our own panel lines, `tools/paint/f16_paint.py`) |
| "FREE - Fighter Jet Collection - Low Poly" (its F-35) | bohmerang | https://skfb.ly/oOMJr | the F-35 ( `tools/model/f35_pack.py`, normals smoothed; plain grey paint, `tools/paint/f35_paint.py`) |
| "[PBR] Sukhoi Su-30" | Immersive3D | https://skfb.ly/oRpUE | fourth player jet (being rigged; `tools/model/su30_pack.py`; its small yellow marks painted out and its grime and panel detail toned down, `tools/paint/su30_tone.py`) |
| "Northrop F-5" | dimal965 | https://skfb.ly/o6FzX | starter player jet (in game: roundels, wing dots and tail/nose numbers painted out of the texture; split into parts) |

## Fonts
- B612 Mono (HUD numbers): Copyright 2012 The B612 Project Authors, SIL Open Font License 1.1 (via @fontsource/b612-mono).
- Rajdhani (banners): Copyright 2014 Indian Type Foundry, SIL Open Font License 1.1 (via @fontsource/rajdhani).

## Weapons models

| Source model | Author | Link | Use |
| --- | --- | --- | --- |
| "300 followers - free aircraft missile set" | NETRUNNER_pl | https://sketchfab.com/3d-models/300-followers-free-aircraft-missile-set-2e70bc2ea0824897b2ccaea378809c9e | (CC-BY 4.0; dev kit only now: the model viewer's missile set; the game's own missiles are built in code, src/missiles.js; the set's text labels are not used) |

| "Tupolev Tu-95 \"Bear\"" | helijah | https://skfb.ly/DITt | slow bomber enemy (CC-BY 4.0; gear removed, split into parts; nose name and the texture's credit line painted out; stars still to go) |
| "Corrugated Steel 005" | ambientCG (CC0) | https://ambientcg.com/view?id=CorrugatedSteel005 | shelter arch sheets (public/textures/hangar/corrugated_*) |
| "Metal Plates 013" | ambientCG (CC0) | https://ambientcg.com/view?id=MetalPlates013 | shelter ribs and blast doors (plates_*) |
| "Concrete 044 A" | ambientCG (CC0) | https://ambientcg.com/view?id=Concrete044A | shelter floor and apron (floor_*) |
| "Surface Imperfections 003", "Surface Imperfections 008" | ambientCG (CC0) | https://ambientcg.com/view?id=SurfaceImperfections003 , https://ambientcg.com/view?id=SurfaceImperfections008 | the F-16's grime and smudges, baked into its paint (tools/paint/tex/imperfections*.jpg, f16n_paint.py) |
| "Concrete 031" | ambientCG (CC0) | https://ambientcg.com/view?id=Concrete031 | shelter end walls (wall_*) |

## Ground models
All CC-BY 4.0, converted by `tools/model/ground_pack.py` (textures shrunk to 1024 at most), sized and set on the ground by `src/ground.js`.

| Source model | Author | Link | Use |
| --- | --- | --- | --- |
| "Guard Tower [Free Asset]" | Lex713 | https://skfb.ly/oz97Y | enemy base: guard tower |
| "Sci Fi Hangar" | GetDeadEntertainment | https://skfb.ly/onXTD | enemy base: arched hangar |
| "Jungle Tent" | SyntheticMN | https://skfb.ly/onZII | enemy base: tent |
| "VBL Low Poly" | Waroxed | https://skfb.ly/pypYr | enemy car (small armoured car) |
| "Ural 4320" | Brout | https://skfb.ly/o8L7U | enemy truck (base and convoys) |
| "Flakpanzer Gepard — Animated Low Poly" | xFORTUNAx | https://skfb.ly/pPtBG | enemy anti-aircraft gun (its turret, guns and radar turn) |
| "Leopard 2" | Arthur C. Galuppo | https://skfb.ly/pPL6z | enemy tank (convoys; darkened and grimed) |
| "G6 Howitzer" | DesertFox | https://skfb.ly/o8YZ6 | enemy self-propelled howitzer (convoys; toned olive by `tools/paint/ground_tone.py`) |
| "SAM S-75 \"Dvina\"" | manyakasia | https://skfb.ly/oQtuJ | enemy surface-to-air missile launcher (its top turns, its rail rises, its missile flies) |
| "E3d" | manilov.ap | https://skfb.ly/YRON | enemy radar plane (markings painted out, radome spinning) |

## Sky

| Asset | Author | Source | License | Used for |
| --- | --- | --- | --- | --- |
| "The Milky Way panorama" (eso0932a) | ESO/S. Brunier | https://www.eso.org/public/images/eso0932a/ | CC BY 4.0 | the night sky (`public/textures/sky/milkyway.jpg`: scaled to 4096 x 2048, black level lifted off) |
| "2K Moon" texture | Solar System Scope (after NASA data) | https://www.solarsystemscope.com/textures/ | CC BY 4.0 | the moon's face (`public/textures/sky/moon.jpg`, 1024 x 512) |

### Pending

- "Free Fighter Jet Collection (low poly)", https://sketchfab.com/3d-models/free-fighter-jet-collection-low-poly-cb5966c988d9403895be89b364c2252f (six player jets). Author and license still to be confirmed from its `license.txt`.

## Sounds

All under the [Pixabay Content License](https://pixabay.com/service/license-summary/) (free for commercial use, no attribution required; credited anyway). Trimmed, looped, mixed and pitched in `public/sounds/` (see `src/audio.js`).

| File | Source sound | Author (Pixabay) | Used as |
| --- | --- | --- | --- |
| roar.mp3 | "Jet engine" (6753) | freesound_community | our and the enemy jets' engine roar, and the afterburner rumble under it |
| whine.mp3, start.mp3, spooldown.mp3 | "Starting of jet engine" (286108) | derrickmckinnon | the turbine whine (its steady run), the ground start's spool-up, the spool-down on a big throttle cut |
| spoolup.mp3, top.mp3 | "Jet engine starting" (303626) | derrickmckinnon | the engine spooling up on a big throttle move; its steady run after (36-48 s) under full power |
| flyby.mp3 | "Airplane fly by" (26222) | freesound_community | an enemy jet passing close |
| boom1-4.mp3 | "Breaking the sound barrier" (77353) | freesound_community | sonic booms; the body of every explosion |
| launch.mp3, flare.mp3 | "Launching anti-tank missiles" (33736) | freesound_community | missile and rocket launches; its first pop alone for flares |
| clank.mp3 | "Clank1" (91862) | freesound_community | bomb releases (its click, with its whoosh laid quietly under it) |
| fire.mp3 | "Crackling fire" (584730) | dragon-studio | a faint crackle in the afterburner |
| crash1.mp3, crash2.mp3 | "Car crash sound effect" by Dragon Studio, and "Car crash swerving and crash" by RSF Studios (cut to the crash) | Dragon Studio, RSF Studios | hits on our jet (from the user's sidepixelgame, its audio/cars/crash1 / crash2.ogg, credited there in assets/CREDITS.md) |
| prop.mp3 | "Airship propeller engine" (94298), 0.6-11.3 s, +14 dB | freesound_community | the bombers' turboprop engines |
| rifle.mp3 | one shot of sidepixelgame's M16 sound (assets/audio/guns/gun_complex_assault_rifle_0.ogg) | not recorded (a Pixabay sound, carried over into sidepixelgame from the user's Shoot Them Off project) | a faint crack under the 30 mm guns |
| iron1.mp3, iron2.mp3 | "Iron smash with debris" (351841), its two smashes cut apart | soumages | parts torn off, wreckage in big explosions (from the user's bouncing-game) |
| click.mp3 | "Mouse click" (290204) | matthewvakaliuk73627 | menu and lobby buttons (from the user's bouncing-game, where it is credited) |
| kaching.mp3 | "Cash register kaching sound effect" (125042) | modestas123123 | buying a special (from the user's bouncing-game) |
| gun.mp3 | "Heavy M134 minigun" (147370) | u_no0dr9m115 | every gun, pitched down (deeper for slower guns) |
| bleep.mp3 | "Missile lock warning" (652800) | chisper | the missile warning (one bleep, lower sample rate and bit-crushed) |
| cannon.mp3 | "Cannon shot 1" | magiazzz | tanks' and howitzers' shots; the crack of a close explosion (from the user's other project, where it is credited) |

