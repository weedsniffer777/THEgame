// Where an element is on the screen, the same in every browser. The lobby and the HUD are sized with CSS zoom, and
// browsers differ in what getBoundingClientRect() says about something inside a zoomed box: the standard (Chrome 128 on)
// is its place on the screen; Safari and older Chromes give it divided by all the zooms round it, so the tutorial's
// spotlight and arrows landed beside the thing they point at. Where a probe shows the old way, it's put right here,
// once, for every caller. (Imported first of all by main.js.)
const E = Element.prototype, was = E.getBoundingClientRect;
const probe = document.createElement('div');
probe.style.cssText = 'position:absolute;left:0;top:0;width:10px;height:10px;zoom:2;visibility:hidden';
document.documentElement.appendChild(probe);
const old = was.call(probe).width < 15;
probe.remove();
if (old) E.getBoundingClientRect = function () {
  const r = was.call(this); let z = 1;
  for (let e = this; e instanceof Element; e = e.parentElement) z *= parseFloat(getComputedStyle(e).zoom) || 1;
  return z === 1 ? r : new DOMRect(r.x * z, r.y * z, r.width * z, r.height * z);
};
