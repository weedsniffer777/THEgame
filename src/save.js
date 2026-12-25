// The one save file: everything the game remembers about the player (tutorialDone, agDone (the air-to-ground tutorial), xp, the missions beaten, the jet last chosen, settings,
// key bindings, the touch layout), as one JSON document under one key. Versioned: an older save is brought up to date
// when it's read (migrate), never thrown away.
//
// Where it's kept is a store with localStorage's calls (getItem / setItem / removeItem): this browser's storage, or a
// portal's cloud save. CrazyGames' SDK v3 has exactly that (SDK.data, saved to the player's account when they're
// logged in, else to the browser; logging in, the site loads the page afresh): there it's the only place anything is
// kept. The game's script only runs once the SDK is up (index.html), so it's asked first; the cloud's copy wins, and
// with none yet this browser's goes up and its own copy goes. What belongs to the device and not the player (the picture
// quality found, how long loads take: the loading bar) is in the same save, apart for phones and computers (device()).
const KEY = 'thegame.save', VERSION = 4;
const DEFAULTS = () => ({ v: VERSION, tutorialDone: false, agDone: false, flareDone: false, xp: 0, beaten: [], unlocked: { planes: [], missions: [], maps: [] }, fresh: [], plane: 'f5', specials: {}, owned: [], map: 'engadin', free: { tod: 12 }, settings: {} });   // (specials: the special picked per jet, loadout.js; map: free flight's)

const browser = (() => { try { return localStorage; } catch { return null; } })();   // (blocked storage: nothing is kept)
let store = cloud() || browser;
// CrazyGames' data module as a store (null when the game isn't running there, or its Progress Save is off for the game)
function cloud() {
  if (!globalThis.__portal?.on) return null;
  try { const d = globalThis.CrazyGames.SDK.data; d.getItem(KEY); return { getItem: (k) => d.getItem(k), setItem: (k, v) => d.setItem(k, v), removeItem: (k) => d.removeItem(k) }; } catch (e) { console.warn('sdk data', e?.message || e); return null; }
}

function read(st) {
  try { const r = JSON.parse(st?.getItem(KEY) || 'null'); return r && typeof r === 'object' ? r : null; } catch { return null; }
}
// an old save (or none) brought up to this version
function migrate(r) {
  const s = { ...DEFAULTS(), ...(r || {}) };
  const v = r ? r.v || 1 : 0;
  try {
    if (v < 1) { const old = JSON.parse(browser?.getItem('thegame.settings') || 'null'); if (old) s.settings = old; }   // (before the one save file)
    if (v < 2) { const p = browser?.getItem('thegame.devplane'); if (p) s.plane = p; }                                     // (the jet was a loose key)
    // (two that were kept beside the save: the picture quality found on this device, the loads' timings)
    const q = browser?.getItem('thegame.quality'), l = browser?.getItem('thegame.loadtimes');
    if (q || l) { const d = ((s.device ||= {})[KIND] ||= {}); if (q) d.quality = +q || 0; if (l) d.load = JSON.parse(l); }
    const m = browser?.getItem('thegame.devmap'); if (m) s.map = m;                                                    // (free flight's map was the dev kit's loose key)
  } catch { /* */ }
  if (!s.unlocked || typeof s.unlocked !== 'object') s.unlocked = { planes: [], missions: [], maps: [] };
  if (!Array.isArray(s.fresh)) s.fresh = [];
  if (v < 4) {   // (free flight's maps used to open all at once ('*'): back to the ones flown, by the missions beaten)
    if (s.fresh.includes('free:*')) s.fresh.push('mode:free');
    s.unlocked.maps = ['engadin']; s.fresh = s.fresh.filter(f => !f.startsWith('free:'));
  }
  // (a mission added since: open, and new, for whoever has already beaten the one before it)
  unlockFor(s, v >= VERSION);   // (an older save: what its missions beaten have earned, all at once and not flagged as new)
  s.v = VERSION;
  return s;
}

// what's unlocked (save.unlocked: the jets, missions and free flight's maps the player can pick), earned by the missions
// beaten; each step: what beating its mission opens (by: null, what's open from the start; free: free flight told as new).
// maps: each free flight map opens the first time it's flown (visitMap, won or not); it's listed here under the first
// mission on it, whose win shows it in the results (and brings an older save's maps back)
export const UNLOCKS = [
  { by: null, planes: ['f5'], missions: ['mission1'], maps: ['engadin'] },
  { by: 'mission1', planes: ['su25'], missions: ['mission2'] },
  { by: 'mission2', missions: ['mission9'], maps: ['lucerne'], free: true, specials: ['f5:gunpod-rotary'] },   // (the airfield strike; the F-5's gun pods given)
  { by: 'mission9', planes: ['f16'], missions: ['mission8'], maps: ['rhone'] },                   // (the F-16, for the fighter sweep and the radar plane after it)
  { by: 'mission8', missions: ['mission7'], maps: ['zermatt'] },                                    // (the radar plane, with the flares lesson)
  { by: 'mission7', missions: ['mission13'], maps: ['jungfrau'] },                                   // (the night intercept)
  { by: 'mission13', missions: ['mission10'] },                                                       // (the base among the missile launchers)
  { by: 'mission10', missions: ['mission14'] },                                                       // (the enemy ships)
  { by: 'mission14', planes: ['su30'], missions: ['mission6'], maps: ['coast'] },                    // (the Su-30, for the air battle)
  { by: 'mission6', missions: ['mission5'], maps: ['ticino'] },
  { by: 'mission5', planes: ['f35'], missions: ['mission3'], maps: ['jura'] },
  { by: 'mission3', missions: ['mission15'] },                                                        // (the carrier)
  { by: 'mission15', planes: ['f22'], missions: ['mission11'] },                 // (the F-22, for the bombers' escort)
  { by: 'mission11', missions: ['mission12'] },
  { by: 'mission12', missions: ['mission16'] },                                                       // (the stealth fighters)
  { by: 'mission16', missions: ['mission4'] },                                                        // (the three bases: the last one)
];
// brings save.unlocked up to date with save.beaten; anything newly opened goes on save.fresh (the lobby marks it until
// it's been picked) when flag is set; returns what was newly opened, as the lobby's ids (a jet, 'mission2', 'free:<map>')
// (won: the mode just beaten: only what that win opens is reported and flagged; anything else still owed is opened
// quietly, and a special a win gives is only ever given by its own win, so one reset in the dev kit isn't handed back
// on the next results screen)
function unlockFor(s, flag, won) {
  const U = s.unlocked, added = [], known = [];
  for (const u of UNLOCKS) {
    if (u.by && !s.beaten.includes(u.by)) continue;
    const tell = u.by && (won === undefined || u.by === won);
    for (const k of ['planes', 'missions', 'maps']) for (const id of u[k] || []) {
      const had = (U[k] ||= []).includes(id), name = k === 'maps' ? `free:${id}` : id;
      if (!had) { U[k].push(id); if (tell) added.push(name); }   // (the starting set is never 'new')
      else if (k === 'maps' && u.by && won === u.by) known.push(name);   // (open since it was first flown: only shown in the results)
    }
    if (u.free && won === u.by) added.push('mode:free');
    // (specials given by a win: owned from then on, as if bought)
    if (won === undefined || u.by === won) for (const id of u.specials || []) if (!(s.owned ||= []).includes(id)) { s.owned.push(id); if (tell) added.push(`w:${id}`); }
  }
  if (flag) for (const id of added) if (!s.fresh.includes(id)) s.fresh.push(id);
  return [...added, ...known];
}
// a map flown for the first time, won or not: open in free flight from now on, and new there
export function visitMap(id) {
  const L = save.unlocked.maps ||= []; if (L.includes(id)) return;
  L.push(id); if (!save.fresh.includes(`free:${id}`)) save.fresh.push(`free:${id}`);
  writeSave();
}
export const unlock = (won) => { const a = unlockFor(save, true, won); writeSave(); return a; };
export const isUnlocked = (kind, id) => (save.unlocked?.[kind] || []).includes(id);
// (seen in the lobby: no longer marked as new)
export const seen = (id) => { const i = save.fresh.indexOf(id); if (i >= 0) { save.fresh.splice(i, 1); writeSave(); } };

const KIND = matchMedia('(pointer: coarse)').matches ? 'touch' : 'pc';
export const save = migrate(read(store) || (store !== browser ? read(browser) : null));
// what's kept for this kind of device (its quality step, its loads' timings)
export const device = () => ((save.device ||= {})[KIND] ||= {});
// (the loose keys older builds kept: the jet moved into the save; the mode is no longer kept, see main.js MODE)
for (const k of ['devplane', 'devmode', 'devmap', 'settings', 'quality', 'loadtimes', 'loadshot']) try { browser?.removeItem(`thegame.${k}`); } catch { /* */ }
writeSave();
const moved = () => { try { if (store !== browser && store.getItem(KEY)) browser?.removeItem(KEY); } catch { /* */ } };   // (one save, in one place)
moved();
// (the SDK was so slow that the game started without it: with nothing saved there yet, this save goes up; with something,
// the page starts afresh with it, once)
globalThis.__portal?.done.then(ok => {
  if (!ok || store !== browser) return;
  const c = cloud(); if (!c) return;
  if (!read(c)) { store = c; writeSave(); moved(); return; }
  try { if (!sessionStorage.getItem('thegame.late')) { sessionStorage.setItem('thegame.late', '1'); location.reload(); } } catch { /* */ }
});

export function writeSave() {
  try { store?.setItem(KEY, JSON.stringify(save)); } catch { /* full or blocked: kept for this session only */ }
}

// wipes everything (dev kit: clear all player data)
export function clearSave() {
  try { store?.removeItem(KEY); } catch { /* ignore */ }
  for (const k of Object.keys(save)) delete save[k];
  Object.assign(save, DEFAULTS());
}
