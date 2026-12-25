// CrazyGames (its HTML5 SDK v3). index.html loads the SDK's script and initialises it beside the loading picture, and the
// game's own script waits for it (window.__portal: at most 12 s; anywhere else, or blocked, the game simply runs without):
// so everything here, and the save (save.js), can ask it straight away.
//  - gameplay: started once, right as the first load is over (it also ends CrazyGames' measuring of the first download);
//    stopped only while the game is paused (the pause menu or the settings open, a phone held upright) and started again
//    every time that ends, by whatever way: it follows halt.js, not the buttons. The tab going to the background isn't
//    reported by itself (CrazyGames sees that), but in flight it opens the pause menu, which is.
//  - sound: the site's own mute (settings.muteAudio) always wins over the game's volumes (audio.js).
//  - the device: the site's word for a phone or tablet (touch.js).
import { halt } from './halt.js';
import { rawTimeout } from './realm.js';
const P = globalThis.__portal || null;
const sdk = () => (P?.on ? globalThis.CrazyGames?.SDK : null) || null;
const tell = (what) => { try { sdk()?.game[what](); } catch (e) { console.warn('sdk', what, e?.message || e); } };

let loaded = false, playing = false, muted = false;
// The SDK drops a gameplayStart (or Stop) that comes within a second of the last one, without a word: pausing and going on
// twice in a hurry would leave CrazyGames thinking the game still paused. So what it has been told is kept here, and what
// can't be said yet is said as soon as it can be (on a timer that no run's end takes with it).
const GAP = 1100, last = { gameplayStart: -1e9, gameplayStop: -1e9 };
let told = false, timer = 0;
function say() {
  if (timer || playing === told || !sdk()) return;
  const what = playing ? 'gameplayStart' : 'gameplayStop', left = GAP - (Date.now() - last[what]);
  if (left > 0) { timer = rawTimeout(() => { timer = 0; say(); }, left); return; }
  last[what] = Date.now(); told = playing; tell(what);
}
const muteSubs = new Set();
function mute(s) { const m = !!s?.muteAudio; if (m === muted) return; muted = m; for (const f of muteSubs) f(m); }
function sync() {
  if (!loaded) return;
  const want = !halt.has('menu') && !halt.has('portrait');
  if (want === playing) return;
  playing = want; say();
}
halt.watch(sync);
function attach() {
  const g = (() => { try { return sdk()?.game; } catch { return null; } })(); if (!g) return;
  try { mute(g.settings); g.addSettingsChangeListener(mute); } catch (e) { console.warn('sdk settings', e?.message || e); }
  if (loaded) { tell('loadingStop'); say(); }   // (it came up only after the game had started)
}
if (P?.on) attach(); else P?.done.then(ok => { if (ok) attach(); });

export const portal = {
  get on() { return !!sdk(); },
  get muted() { return muted; },
  onMute(f) { muteSubs.add(f); return () => muteSubs.delete(f); },
  // 'desktop' | 'tablet' | 'mobile', or null where the site doesn't say
  get device() { try { return sdk()?.user.systemInfo?.device?.type || null; } catch { return null; } },
  // a load is over: the first one starts the gameplay (at once, whatever state it comes up in; paused, it stops again)
  loaded() {
    if (loaded) return;
    loaded = playing = true; tell('loadingStop'); say(); sync();
  },
  get state() { return { on: !!sdk(), loaded, playing, muted }; },   // (dev)
};
window.__portalState = () => portal.state;
