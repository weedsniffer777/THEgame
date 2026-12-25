// Everything on the game's clock stands still while any reason to halt holds: 'menu' (the pause menu or the settings
// are open), 'hidden' (the tab is in the background, the window minimised), 'portrait' (a phone or tablet held
// upright: the rotate prompt is up). Halted, main.js advances nothing (flight, AI, effects, the lobby's camera and
// dust, the game's CSS animations: body.halted) and draws only after a resize; flying, the game also drops to the
// pause menu, so coming back is a choice (RESUME), never a surprise.
// Sound follows it too (audio.js: onHalt(on => on ? ctx.suspend() : ctx.resume()) for its AudioContext).
const reasons = new Set(), subs = new Set(), watchers = new Set();

export const halt = {
  get on() { return reasons.size > 0; },
  has(reason) { return reasons.has(reason); },
  // (told of every change of any reason, for as long as the page lives: portal.js)
  watch(f) { watchers.add(f); },
  set(reason, on) {
    const was = reasons.size > 0;
    if (on) reasons.add(reason); else reasons.delete(reason);
    const now = reasons.size > 0;
    document.body.classList.toggle('halted', now);
    for (const f of watchers) try { f(); } catch (e) { console.warn('halt', e); }
    if (now !== was) for (const f of [...subs]) try { f(now); } catch (e) { console.warn('halt', e); }
  },
};
// a listener for halting / going again (returns the way to take it off)
export function onHalt(f) { subs.add(f); return () => subs.delete(f); }
// held upright on a touch screen (the same test as the stylesheet's rotate prompt)
export const portraitQuery = matchMedia('(orientation: portrait) and (pointer: coarse)');
