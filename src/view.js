// The page's size, read once a frame. (Asking the browser for innerWidth makes it lay the page out again if anything has
// moved since: the HUD's markers asked it for every one they placed, a quarter of the game's script time near a big base.)
export const view = { w: innerWidth, h: innerHeight };
export function readView() { view.w = innerWidth; view.h = innerHeight; }
addEventListener('resize', readView);
