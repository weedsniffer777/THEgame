// Mouse movement while the mouse is captured. Browsers now and then report one bogus, huge movement (Chrome on Windows
// above all), which flicked the view round. A movement far faster than the hand has just been moving is held back until
// the next one: if that goes on the same way at a like speed it was a real flick and both count, else it is dropped.
const BIG = 90, JUMP = 5;                  // px in one event; times the speed so far
export function createMouse() {
  let last = 0, speed = 0, held = null;    // ms, px a ms, the movement held back
  const out = { x: 0, y: 0 };
  return {
    reset() { last = 0; speed = 0; held = null; },
    // the movement to use for this event (t: ms)
    take(dx, dy, t) {
      const d = Math.hypot(dx, dy), gap = Math.min(Math.max(t - last, 8), 60), v = d / gap;
      if (t - last > 120) { speed = 0; held = null; }   // (it had stopped)
      last = t; out.x = dx; out.y = dy;
      if (held) {
        const h = held; held = null;
        if (dx * h.x + dy * h.y > 0.5 * d * h.d && d > h.d * 0.25) { out.x += h.x; out.y += h.y; speed = v; return out; }
      } else if (d > BIG && v > Math.max(speed, 0.6) * JUMP) { held = { x: dx, y: dy, d }; out.x = out.y = 0; return out; }
      speed += (v - speed) * 0.5;
      return out;
    },
  };
}
