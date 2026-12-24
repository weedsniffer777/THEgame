import { view } from './view.js';
import * as THREE from 'three';

// A thin ring around the reticle. Each item (for now: the nearest enemy) is a pointer on the ring toward something
// outside it or off screen: a red triangle with the aircraft type and distance just outside. Items are generic
// ({ pos, kind, label }) so friendlies and missile warnings can live on the same ring later.
const R = view.h < 560 ? 104 : 132;   // ring radius (px; short screens keep the smaller one)
const RM = 40;                         // the missile warnings' own ring (px): just round the reticle, never drawn
const _v = new THREE.Vector3(), _s = new THREE.Vector3(), _q = new THREE.Quaternion(), _f = new THREE.Vector3(), _u = new THREE.Vector3();
// which way a missile is as seen from above, turned to where the view faces: 0 ahead (up on the ring), clockwise, pi
// behind. Its height plays no part: one overhead but behind us points behind. (Looking nearly straight up or down, the
// view's own up vector says which way it faces.)
function bearing(pos, camera) {
  _f.set(0, 0, -1).applyQuaternion(camera.quaternion);
  const flat = Math.hypot(_f.x, _f.z);
  if (flat < 0.3) { _u.set(0, 1, 0).applyQuaternion(camera.quaternion); const k = (1 - flat / 0.3) * -Math.sign(_f.y); _f.x += _u.x * k; _f.z += _u.z * k; }
  const dx = pos.x - camera.position.x, dz = pos.z - camera.position.z;
  return Math.atan2(dz * _f.x - dx * _f.z, dx * _f.x + dz * _f.z);
}

export function createRing(root) {
  const el = document.createElement('div');
  el.id = 'ring';
  el.innerHTML = `<svg class="circ" width="${2 * R + 4}" height="${2 * R + 4}" style="left:${-R - 2}px;top:${-R - 2}px"><circle cx="${R + 2}" cy="${R + 2}" r="${R}"/></svg>`;
  root.appendChild(el);
  const ptrs = [];
  const ptr = (k) => {
    if (ptrs[k]) return ptrs[k];
    const p = document.createElement('div');
    p.className = 'ptr';
    p.innerHTML = `<svg width="16" height="14" viewBox="0 0 16 14"><path d="M8 0 L16 14 L0 14 Z"/></svg><b><i></i><span></span></b>`;
    el.appendChild(p);
    p._t = p.querySelector('i'); p._d = p.querySelector('span'); p._txt = '';
    return (ptrs[k] = p);
  };

  // centre: [x, y] on screen (the reticle); items: [{ pos, kind: 'foe', type, dist }]
  return function update(center, items, camera) {
    el.style.display = center && items.length ? '' : 'none';
    el.firstChild.style.visibility = items.some(it => !String(it.kind).startsWith('msl')) ? '' : 'hidden';   // (the big ring's circle only while something is on it)
    let n = 0;
    if (center && items.length) {
      el.style.transform = `translate(${center[0]}px, ${center[1]}px)`;
      _q.copy(camera.quaternion).invert();
      for (const it of items) {
        _v.subVectors(it.pos, camera.position).applyQuaternion(_q);          // camera space: x right, y up, -z ahead
        const s = _s.copy(_v).applyMatrix4(camera.projectionMatrix);
        const sx = (s.x * 0.5) * view.w, sy = -(s.y * 0.5) * view.h;
        const behind = _v.z > 0, scr = [view.w / 2 + sx - center[0], view.h / 2 + sy - center[1]];
        const ang = String(it.kind).startsWith('msl') ? bearing(it.pos, camera)       // (missiles: the direction seen from above)
          : behind ? Math.atan2(_v.x, _v.y) : Math.atan2(scr[0], -scr[1]);           // 0 = up, clockwise
        // (a missile already inside the small ring needs no pointer to it: it's right there)
        if (String(it.kind).startsWith('msl') && !behind && Math.hypot(scr[0], scr[1]) < RM + 6) continue;
        const p = ptr(n++);
        p.style.display = '';
        p.className = 'ptr ' + (it.kind || 'foe') + (it.faint ? ' faint' : '');
        const inner = String(it.kind).startsWith('msl'), r = inner ? RM : R;   // (missile warnings sit on the small ring round the reticle)
        const x = Math.sin(ang) * r, y = -Math.cos(ang) * r;
        p.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
        p.firstChild.style.transform = `translate(-8px, -7px) rotate(${ang}rad)`;
        // the label sits just outside the ring, kept upright
        const lx = Math.sin(ang) * (inner ? 26 : 30), ly = -Math.cos(ang) * (inner ? 20 : 22);
        p.lastChild.style.transform = `translate(calc(${lx.toFixed(1)}px - 50%), calc(${ly.toFixed(1)}px - 50%))`;
        const fr = it.star ? Math.round((it.frac ?? 1) * 40) / 40 : 0, txt = (it.star ? '*' + fr : (it.warn ? '!' : '') + it.type) + '|' + it.dist;
        if (txt !== p._txt) {
          // (a base: its marker in small, the ring emptying clockwise into grey round the star, as over the base itself)
          if (it.star) { const C = 2 * Math.PI * 0.84;
            p._t.innerHTML = `<svg width="18" height="18" viewBox="-1 -1 2 2"><circle class="rb" r="0.84"/><circle class="rh" r="0.84" transform="rotate(-90)" stroke-dasharray="${(C * fr).toFixed(3)} ${C.toFixed(3)}"/><path transform="scale(0.5)" d="M0 -1 L0.235 -0.324 L0.951 -0.309 L0.38 0.124 L0.588 0.809 L0 0.4 L-0.588 0.809 L-0.38 0.124 L-0.951 -0.309 L-0.235 -0.324 Z"/></svg>`; }
          else if (it.warn) p._t.innerHTML = `<svg class="wt" width="13" height="12" viewBox="0 0 26 24"><path fill-rule="evenodd" d="M13 1.5 L25 22.5 H1 Z M11.6 8 H14.4 V15.5 H11.6 Z M11.6 17.2 H14.4 V20 H11.6 Z"/></svg>${it.type}`;   // (a solid triangle, the ! cut out of it)
          else p._t.textContent = it.type;
          p._d.innerHTML = it.dist; p._txt = txt;
        }
        p._at = [center[0] + x, center[1] + y];
      }
    }
    for (let k = n; k < ptrs.length; k++) { ptrs[k].style.display = 'none'; ptrs[k]._at = null; }
  };
}
// the first pointer's screen position (for the tutorial spotlight), or null
export function ringPointer() { const p = document.querySelector('#ring .ptr'); return p && p.style.display !== 'none' && p._at ? p._at : null; }
