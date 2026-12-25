// Picture quality. AUTO watches how long the frames take and lowers the picture's resolution (and how far out the ground is
// drawn in full detail) a step at a time until the game runs smoothly, and carefully goes back up when there's room;
// HIGH never lowers it, LOW stays at a low step. The step AUTO found is kept on this device, so the next run starts there.
import { settings } from './settings.js';
import { device, writeSave } from './save.js';
// each step: the share of the full resolution, and of the full-detail ground's reach
const STEPS = [{ r: 1, d: 1 }, { r: 0.82, d: 0.85 }, { r: 0.68, d: 0.7 }, { r: 0.55, d: 0.6 }], LOW = 2, MIN_RATIO = 0.6;
const SLOW = 24, FAST = 18, WINDOW = 2;      // ms a frame on average: over SLOW for two windows running goes down, under FAST for long goes up; s
export function createQuality(apply) {       // apply(ratio share, detail share)
  let kept = Math.min(STEPS.length - 1, Math.max(0, +device().quality || 0));
  let step = settings.quality === 'auto' ? kept : 0, cur = -1, n = 0, t = 0, skip = 3, slow = 0, good = 0, from = 0, at = 0, wait = 0, roof = 0, up = false, held = false;
  const set = (s) => { step = s; if (held) s = 0; if (cur === s) return; cur = s; apply(STEPS[s].r, STEPS[s].d); };
  const keep = () => { device().quality = step; writeSave(); };
  const mode = () => { n = t = slow = good = from = wait = 0; skip = 1; up = false; roof = 0; set(settings.quality === 'high' ? 0 : settings.quality === 'low' ? LOW : kept); };
  mode(); skip = 3;
  return {
    mode, MIN_RATIO, get step() { return step; },
    // (the dev kit's forced window: the full picture all the while; the ratio set again, the screen's own may be another)
    hold(on) { if (on === held && !on) return; held = on; cur = -1; set(step); },
    // every frame that's drawn: s since the last one (a gap, loading or the menus: pause() instead)
    tick(s) {
      if (settings.quality !== 'auto' || held) return;
      if (s > 1) { this.pause(); return; }
      if (skip > 0) { skip -= s; return; }
      n++; t += s; if (t < WINDOW) return;
      const ms = t / n * 1000; n = t = 0;
      // (gone down two steps and it hardly helped: the picture isn't what's slow: back up, and leave it there for this run)
      if (from && ms <= from * 0.9) from = 0;
      if (from && step - at >= 2 && ms > SLOW) { const s0 = at; from = 0; slow = 0; wait = 1e9; kept = s0; set(s0); keep(); skip = 0.5; return; }
      if (wait > 0) wait -= WINDOW;
      if (ms > SLOW) {
        good = 0; if (up) { roof = step + 1; up = false; }      // (just gone up and it's too much: not again this run)
        if (++slow >= 2 && !(wait > 0) && step < STEPS.length - 1) { slow = 0; if (!from) { from = ms; at = step; } set(step + 1); kept = step; keep(); skip = 0.5; }
      } else {
        slow = 0; if (ms < FAST) good++; else good = 0;
        if (good >= 3) up = false;
        if (good >= 10 && step > roof) { good = 0; up = true; set(step - 1); kept = step; keep(); skip = 0.5; }
      }
    },
    pause() { n = t = slow = 0; skip = 1; },
  };
}
