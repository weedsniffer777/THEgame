import { view } from './view.js';
// Map: the aerial photo in faint greyscale with sparse contour lines (every 250 m, heavier every 1000 m), lakes darker,
// made once from the terrain data, then a crop of it drawn in a framed square in the top right each frame, north up, with the
// player as an arrow and enemies as small red ticks. Hold M for the whole region.
// (a missile launcher on the maps: the lobby's own red silhouette of it, public/ui/enemies/sam.png)
const SAM_PIC = typeof Image !== 'undefined' ? Object.assign(new Image(), { src: 'ui/enemies/sam.png' }) : {};
// a base's guns and vehicles round its mark: pushed out from under its ring (radius r, px) so they show
function spreadOut(cx, cy, x, y, r) {
  let dx = x - cx, dy = y - cy, l = Math.hypot(dx, dy);
  if (l < 1e-3) { dx = 0; dy = -1; l = 1; }
  const L = r * 1.45 + l * 0.6;
  return l >= L ? [x, y] : [cx + dx / l * L, cy + dy / l * L];
}
const MAP = 1024;           // contour drawing resolution (whole terrain)

export function drawContours(terrain) {
  const c = document.createElement('canvas'); c.width = c.height = MAP;
  const g = c.getContext('2d'), img = g.createImageData(MAP, MAP), d = img.data;
  const W = terrain.w, H = terrain.h, hAt = (i, j) => terrain.hMin + terrain.hScale * terrain.raw(i, j);
  const h = new Float32Array(MAP * MAP), wet = new Uint8Array(MAP * MAP);
  for (let y = 0; y < MAP; y++) for (let x = 0; x < MAP; x++) {
    const i = Math.floor(x / MAP * W), j = Math.floor(y / MAP * H);
    h[y * MAP + x] = hAt(i, j); wet[y * MAP + x] = terrain.water[j * W + i] > 127 ? 1 : 0;
  }
  for (let y = 0; y < MAP; y++) for (let x = 0; x < MAP; x++) {
    const k = y * MAP + x, v = h[k];
    const r = x < MAP - 1 ? h[k + 1] : v, b = y < MAP - 1 ? h[k + MAP] : v;
    // soft relief shading so ridges read, from the NW
    const sx = r - v, sy = b - v, shade = Math.max(-1, Math.min(1, -(sx + sy) * 0.012));
    // sparse contours (every 250 m, heavier every 1000 m) over the photo: lines only, the rest transparent
    const step = (a, s) => Math.floor(a / s);
    let col = 0, a = 0;
    if (!wet[k]) {
      if (step(v, 1000) !== step(r, 1000) || step(v, 1000) !== step(b, 1000)) { col = 215; a = 200; }
      else if (step(v, 250) !== step(r, 250) || step(v, 250) !== step(b, 250)) { col = 190; a = 95; }
    }
    if (!a && shade) { col = shade > 0 ? 255 : 0; a = Math.abs(shade) * 26; }   // faint relief shading
    d[k * 4] = col; d[k * 4 + 1] = col; d[k * 4 + 2] = col + 4; d[k * 4 + 3] = a;
  }
  // base: the aerial photo in faint greyscale, darkened; lakes darker still
  const photo = terrain.uniforms?.uColor?.value?.image;
  g.fillStyle = '#2b2e32'; g.fillRect(0, 0, MAP, MAP);
  if (photo) {
    // greyscale by hand (the canvas 'filter' is ignored by some phone browsers, which left the map in colour):
    // luminance, darkened and given a little contrast, laid over the dark base at 85%
    const tmp = document.createElement('canvas'); tmp.width = tmp.height = MAP;
    const tg = tmp.getContext('2d'); tg.drawImage(photo, 0, 0, MAP, MAP);
    const pi = tg.getImageData(0, 0, MAP, MAP), pd = pi.data;
    for (let k = 0; k < pd.length; k += 4) {
      const L = 0.299 * pd[k] + 0.587 * pd[k + 1] + 0.114 * pd[k + 2];
      const v = Math.max(0, Math.min(255, ((L * 0.55 - 128) * 1.15 + 128) * 0.85 + 0x2b * 0.15));
      pd[k] = pd[k + 1] = pd[k + 2] = v; pd[k + 3] = 255;
    }
    g.putImageData(pi, 0, 0);
  }
  const lines = document.createElement('canvas'); lines.width = lines.height = MAP;
  lines.getContext('2d').putImageData(img, 0, 0);
  g.drawImage(lines, 0, 0);
  // lakes
  const lk = g.getImageData(0, 0, MAP, MAP), ld = lk.data;
  for (let k = 0; k < MAP * MAP; k++) if (wet[k] && terrain.sea && terrain.sea.data[Math.floor(Math.floor(k / MAP) / MAP * terrain.sea.h) * terrain.sea.w + Math.floor((k % MAP) / MAP * terrain.sea.w)] > 2) { ld[k * 4] = 23; ld[k * 4 + 1] = 29; ld[k * 4 + 2] = 38; } else if (wet[k]) { ld[k * 4] = ld[k * 4] * 0.45; ld[k * 4 + 1] = ld[k * 4 + 1] * 0.5; ld[k * 4 + 2] = ld[k * 4 + 2] * 0.6; }
  g.putImageData(lk, 0, 0);
  return c;
}

// a ship from above: a pointed bow, a square stern (yaw: the model's rotation.y)
function ship(g, x, y, yaw, k, col) {
  g.save(); g.translate(x, y); g.rotate(Math.atan2(Math.sin(yaw), -Math.cos(yaw))); g.scale(k, k);
  g.beginPath(); g.moveTo(0, -6.5); g.quadraticCurveTo(2.1, -3, 2, 0); g.lineTo(1.7, 6); g.lineTo(-1.7, 6); g.lineTo(-2, 0); g.quadraticCurveTo(-2.1, -3, 0, -6.5); g.closePath();
  g.fillStyle = col; g.fill(); g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 0.6; g.stroke(); g.restore();
}
const SEA = 'rgb(23,29,38)';
export function createMap(root, terrain) {
  const src = drawContours(terrain);
  const extent = terrain.w * terrain.s;                       // metres across the whole drawing
  const toPx = (x, z) => [(x - terrain.ox) / extent * MAP, (z - terrain.oz) / extent * MAP];
  const mk = (id) => { const w = document.createElement('div'); w.id = id; const c = document.createElement('canvas'); w.append(c); root.append(w); return [w, c]; };
  const [mini, mc] = mk('minimap'), [big, bc] = mk('bigmap');
  let resK = 1;   // (the lobby's zoom: its maps drawn at the screen's own resolution)
  const draw = (cv, size, span, ac, drones, missiles = []) => {
    const dpr = Math.min(devicePixelRatio || 1, 2) * resK, px = Math.round(size * dpr);
    if (cv.width !== px) { cv.width = cv.height = px; cv.style.width = cv.style.height = `${size}px`; }
    const g = cv.getContext('2d');
    // the minimap follows the player; the big map (span = whole) shows the entire region
    const whole = span >= extent, [px0, py0] = toPx(ac.pos.x, ac.pos.z);
    let cx = whole ? MAP / 2 : px0, cy = whole ? MAP / 2 : py0, sp = Math.min(span, extent) / extent * MAP;
    // (an area that runs out past the map's edge, over the open sea: the big map frames the area instead)
    if (whole && area?.some(([x, z]) => { const [a, b] = toPx(x, z); return a < -1 || b < -1 || a > MAP + 1 || b > MAP + 1; })) {
      const q = area.map(([x, z]) => toPx(x, z)), a = q.map(p => p[0]), b = q.map(p => p[1]), x0 = Math.min(...a), x1 = Math.max(...a), y0 = Math.min(...b), y1 = Math.max(...b);
      cx = (x0 + x1) / 2; cy = (y0 + y1) / 2; sp = Math.max(x1 - x0, y1 - y0) * 1.06;
    }
    g.imageSmoothingEnabled = true;
    g.fillStyle = '#2b2e32'; g.fillRect(0, 0, px, px);
    // the map itself, and past its edges mirrored copies of it, the way the terrain continues (no grey void)
    {
      const sc = px / sp, i0 = Math.floor((cx - sp / 2) / MAP), i1 = Math.floor((cx + sp / 2) / MAP);
      const j0 = Math.floor((cy - sp / 2) / MAP), j1 = Math.floor((cy + sp / 2) / MAP), T = MAP * sc;
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const mx = i & 1, mz = j & 1;
        if (terrain.sea && j > 0) { g.fillStyle = SEA; g.fillRect((i * MAP - cx) * sc + px / 2 - 1, (j * MAP - cy) * sc + px / 2 - 1, T + 2, T + 2); continue; }   // (open sea past the south edge)
        g.save();
        g.translate((i * MAP - cx) * sc + px / 2 + (mx ? T : 0), (j * MAP - cy) * sc + px / 2 + (mz ? T : 0));
        g.scale(mx ? -1 : 1, mz ? -1 : 1);
        g.drawImage(src, 0, 0, MAP, MAP, 0, 0, T, T);
        g.restore();
      }
    }
    const s = px / sp, P = (x, z) => { const [a, b] = toPx(x, z); return [(a - cx) * s + px / 2, (b - cy) * s + px / 2]; };
    // the mission area: straight red lines round it, everything outside darkened
    if (area?.length) {
      g.beginPath(); g.rect(0, 0, px, px);
      area.forEach(([x, z], i) => { const [a, b] = P(x, z); if (i) g.lineTo(a, b); else g.moveTo(a, b); }); g.closePath();
      g.save(); g.clip('evenodd');                               // (outside the area: darker, with diagonal hatching)
      g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(0, 0, px, px);
      g.strokeStyle = 'rgba(255,72,56,0.22)'; g.lineWidth = 1 * dpr;
      const step = 7 * dpr; g.beginPath();
      for (let o = -px; o < px; o += step) { g.moveTo(o, 0); g.lineTo(o + px, px); }
      g.stroke(); g.restore();
      g.beginPath(); area.forEach(([x, z], i) => { const [a, b] = P(x, z); if (i) g.lineTo(a, b); else g.moveTo(a, b); }); g.closePath();
      g.strokeStyle = 'rgba(255,72,56,0.9)'; g.lineWidth = 1.6 * dpr; g.lineJoin = 'miter'; g.stroke();
    }
    // icons: bright cores with a soft glow of their own colour (enemies red, with a thin white rim only when a priority
    // target (d.priority); our missiles and the player white); the glow is drawn first, then the crisp shape on top
    const dart = (L) => { g.beginPath(); g.moveTo(0, -L); g.lineTo(L * 0.62, L * 0.7); g.lineTo(0, L * 0.35); g.lineTo(-L * 0.62, L * 0.7); g.closePath(); };
    const glowDart = (x, y, hd, L, fill, glow, rim) => {
      g.save(); g.translate(x, y); g.rotate(hd);
      dart(L);
      g.shadowColor = glow; g.shadowBlur = 7 * dpr; g.fillStyle = glow; g.fill(); g.fill();   // (twice: a stronger halo; only the player's own arrow now)
      g.shadowBlur = 0; g.fillStyle = fill; g.fill();
      if (rim) { g.strokeStyle = rim; g.lineWidth = 0.9 * dpr; g.lineJoin = 'round'; g.stroke(); }
      g.restore();
    };
    // the glows of the enemies and of everything in flight go on a layer of their own, solid, and the layer is blurred
    // once onto the map: where many overlap they merge into one halo instead of stacking up into a glowing ball
    if (!G || G.canvas.width !== px || G.canvas.height !== px) { const c = document.createElement('canvas'); c.width = c.height = px; G = c.getContext('2d'); }
    G.setTransform(1, 0, 0, 1, 0, 0); G.clearRect(0, 0, px, px); G.lineCap = 'round';
    const cores = [], flying = [];
    for (const d of drones) {
      if (!d.alive || d.falling || d.hidden) continue;
      const [x, y] = P(d.pos.x, d.pos.z); if (x < -8 || y < -8 || x > px + 8 || y > px + 8) continue;
      const hd = Math.atan2(d.vel.x, -d.vel.z), L = 5.5 * dpr;
      if (!d.faint) { G.save(); G.translate(x, y); G.rotate(hd); G.beginPath(); G.moveTo(0, -L * 1.15); G.lineTo(L * 0.75, L * 0.8); G.lineTo(-L * 0.75, L * 0.8); G.closePath(); G.fillStyle = d.friend ? '#2f7dff' : '#ff4637'; G.fill(); G.restore(); }
      cores.push([x, y, hd, L, d.priority, d.friend, d.faint]);   // (friend: our own bombers, Mission 11, blue)
    }
    for (const m of missiles) {
      const [x, y] = P(m.p.x, m.p.z); if (x < -8 || y < -8 || x > px + 8 || y > px + 8) continue;
      const h = Math.hypot(m.v.x, m.v.z) || 1, L = (m.bomb ? 2.6 : m.rocket ? 2.4 : 4.5) * dpr, dx = m.v.x / h * L, dy = m.v.z / h * L, ours = m.owner === 'player';
      if (!m.rocket) { G.beginPath(); G.moveTo(x - dx, y - dy); G.lineTo(x, y); G.strokeStyle = ours ? '#ffffff' : '#ff5a48'; G.lineWidth = (m.bomb ? 3.4 : 2.4) * dpr; G.stroke(); }   // (rockets: no glow, too many of them)
      flying.push([x, y, dx, dy, ours, m.bomb ? 'bomb' : m.rocket ? 'rocket' : '']);
    }
    if (cores.length || flying.length) {
      g.save();
      if ('filter' in g) { g.filter = `blur(${(3 * dpr).toFixed(1)}px)`; g.globalAlpha = 0.95; g.drawImage(G.canvas, 0, 0); g.drawImage(G.canvas, 0, 0); }   // (twice: a fuller halo, still one halo however many overlap)
      else { g.globalAlpha = 0.45; g.drawImage(G.canvas, 0, 0); }
      g.restore();
    }
    for (const [x, y, hd, L, pri, ours, faint] of cores) {   // (faint: a stealth fighter far off, weapons.js)
      g.save(); if (faint) g.globalAlpha = 0.45; g.translate(x, y); g.rotate(hd); dart(L); g.fillStyle = ours ? '#5a9dff' : '#ff4b3e'; g.fill();
      if (pri) { g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 0.9 * dpr; g.lineJoin = 'round'; g.stroke(); }   // (white rim: priority targets only)
      g.restore();
    }
    // bases (a ring with a star: theirs red, ours blue) and, on theirs, what's still standing to shoot at: anti-aircraft
    // guns a red dot, vehicles a small red square
    for (const b of bases) {
      const [bx, by] = P(b.centre.x, b.centre.z); if (!b.convoy && (bx < -20 || by < -20 || bx > px + 20 || by > px + 20)) continue;
      const foe = b.side === 'foe', col = foe ? '#ff4b3e' : '#3d8bff', r = 6.5 * dpr;   // (theirs red, ours blue)
      // (a ship: its hull seen from above, turned its way; one the mission needs with the ring of its strength round it)
      if (b.ship) {
        if (b.fallen || bx < -20 || by < -20 || bx > px + 20 || by > px + 20) continue;
        ship(g, bx, by, b.ship.pose.yaw, (b.ship.type === 'carrier' ? 1.5 : b.convoy ? 0.85 : 1) * dpr, col);
        if (!b.convoy) { const k = Math.max(0, Math.min(1, shown ? shown(b) : b.frac())), R = r * (b.ship.type === 'carrier' ? 1.7 : 1.35); g.lineWidth = 1.4 * dpr; g.beginPath(); g.arc(bx, by, R, 0, Math.PI * 2); g.strokeStyle = 'rgba(150,150,150,0.6)'; g.stroke(); g.beginPath(); g.arc(bx, by, R, -Math.PI / 2 + (1 - k) * Math.PI * 2, Math.PI * 1.5); g.strokeStyle = col; g.stroke(); }
        continue;
      }
      for (const it of b.items) {
        if (!it.alive || (it.type !== 'spaag' && it.type !== 'sam' && (!foe || !VEH.has(it.type)))) continue;   // (ours: only its anti-aircraft guns)
        const [ix, iy] = b.convoy ? P(it.x, it.z) : spreadOut(bx, by, ...P(it.x, it.z), r), q = 1.6 * dpr;
        g.fillStyle = col; if (it.type === 'sam') { const w = 14 * dpr, h = w * 0.51; if (SAM_PIC.complete && SAM_PIC.naturalWidth) g.drawImage(SAM_PIC, ix - w / 2, iy - h / 2, w, h); else { const Q = q * 1.7; g.beginPath(); g.moveTo(ix, iy - Q); g.lineTo(ix + Q, iy + Q * 0.8); g.lineTo(ix - Q, iy + Q * 0.8); g.closePath(); g.fill(); } } else if (it.type === 'tank' || it.type === 'artillery') { const Q = q * 1.3; g.fillRect(ix - Q, iy - Q, Q * 2, Q * 2); } else if (it.type === 'spaag') { g.beginPath(); g.arc(ix, iy, q, 0, Math.PI * 2); g.fill(); } else g.fillRect(ix - q, iy - q, q * 2, q * 2);
      }
      if (b.convoy || b.fallen) continue;   // (a base that has fallen is gone from the maps: only its guns still standing show)
      // (its ring empties clockwise into grey as it's knocked down, as its marker over the base does)
      const k = Math.max(0, Math.min(1, shown ? shown(b) : b.frac()));
      g.save(); g.translate(bx, by); g.shadowColor = foe ? 'rgba(255,70,55,0.8)' : 'rgba(61,139,255,0.8)'; g.shadowBlur = 4 * dpr;
      g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.fillStyle = 'rgba(0,0,0,0.25)'; g.fill(); g.strokeStyle = 'rgba(150,150,150,0.85)'; g.lineWidth = 1.5 * dpr; g.stroke();
      if (k > 0) { g.beginPath(); g.arc(0, 0, r, -Math.PI / 2 + (1 - k) * Math.PI * 2, Math.PI * 1.5); g.strokeStyle = col; g.stroke(); }
      g.beginPath(); for (let i = 0; i < 10; i++) { const a2 = -Math.PI / 2 + i * Math.PI / 5, q = (i % 2 ? 0.42 : 1) * r * 0.62; g.lineTo(Math.cos(a2) * q, Math.sin(a2) * q); } g.closePath();
      g.fillStyle = col; g.fill(); g.restore();
    }
    // missiles in flight: a short glowing line along each one's path (a falling bomb shorter and fatter), its glow on the layer above
    g.lineCap = 'round';
    for (const [x, y, dx, dy, ours, kind] of flying) {
      const bomb = kind === 'bomb';
      g.beginPath(); g.moveTo(x - dx, y - dy); g.lineTo(x, y);
      if (kind === 'rocket') { g.strokeStyle = ours ? 'rgba(255,255,255,0.9)' : '#ff6a58'; g.lineWidth = 0.9 * dpr; g.stroke(); continue; }   // (a rocket: a small thin line, no core)
      g.strokeStyle = ours ? 'rgba(255,255,255,0.85)' : '#ff5a48'; g.lineWidth = (bomb ? 2.8 : 1.7) * dpr; g.stroke();
      g.strokeStyle = ours ? '#ffffff' : '#ff8676'; g.lineWidth = (bomb ? 1.4 : 0.7) * dpr; g.stroke();   // a hot core: white for ours, red for the enemy's
    }
    g.shadowBlur = 0;
    // the player: a white arrow along the heading
    glowDart(...P(ac.pos.x, ac.pos.z), Math.atan2(ac.vel.x, -ac.vel.z), 7 * dpr, '#ffffff', 'rgba(255,255,255,0.75)', null);
  };
  const VEH = new Set(['car', 'truck', 'tank', 'artillery']);   // (the enemy's vehicles: a square each, tanks and howitzers a little bigger)
  let held = false, area = null, bases = [], shown = null, G = null;   // (G: the glow layer)
  // the big map, while its key is held (main.js: the 'map' binding)
  const setBig = (on) => { held = !!on; big.classList.toggle('on', held); document.body.classList.toggle('bigmap', held); };
  addEventListener('blur', () => setBig(false));
  let nextT = 0, forW = 0;
  const update = (ac, drones, missiles) => {
    // (~30 times a second, half a beat after the tapes: hudFlight.js)
    const now = performance.now(), fresh = forW !== view.w * 1e4 + view.h || now > nextT + 100; if (!fresh && now < nextT) return;
    nextT = fresh ? now + 1000 / 60 : nextT + 1000 / 30; forW = view.w * 1e4 + view.h;
    // (smaller on short phone screens; zoomed with the HUD's scale, --hk, so drawn at that resolution)
    const k = parseFloat(document.documentElement.style.getPropertyValue('--hk')) || 1;
    resK = k; draw(mc, Math.round(Math.min(210, view.h * 0.27 / k)), 9000, ac, drones, missiles); resK = 1;
    if (held) draw(bc, Math.min(view.w, view.h) * 0.72, 1e9, ac, drones, missiles);
  };
  update.setBig = setBig;
  update.setArea = (poly) => { area = poly; };   // the mission area (world [x, z] points), or null
  update.setBases = (list, fn = null) => { bases = list || []; shown = fn; };   // (fn: a base's strength as its ring shows it)   // (mission/base.js bases: shown on both maps)
  // a still map of the whole region on any canvas (the lobby's briefing): an area (or none), the player's start, enemies
  update.drawTo = (cv, size, poly, start, foes = [], res = 1) => { const a = area; area = poly; resK = res; draw(cv, size, 1e9, start, foes); area = a; resK = 1; };
  // a mission's briefing map (the lobby): the map turned so the mission's heading points up and cropped to its area, as
  // big as fits maxW x maxH (css px); on it the area's red edge (outside it hatched), the enemies' routes as red lines
  // with an arrowhead at their end, the player's way in as a dashed white line to a white arrow where they start, the
  // enemies as red darts. Points are world [x, z].
  update.drawBriefing = (cv, maxW, maxH, { area: poly, heading, start, pathIn = [], routes = [], ways = [], friends = [], foes = [], bases = [], fit = null, pad: pad0 = null, startUp = 0, res = 1, bg = null }) => {
    const dpr = Math.min(devicePixelRatio || 1, 2) * res, a = -heading * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
    const R = ([x, z]) => { const dx = x - start[0], dz = z - start[1]; return [dx * ca - dz * sa, dx * sa + dz * ca]; };   // (metres, turned)
    // (framed on the area and the way in; or, given fit, on those points, filling the whole box round them)
    const rp = (fit || poly.concat(pathIn)).map(R), pad = pad0 ?? (fit ? 150 : 600);   // (pad: metres of room round them)
    let x0 = Math.min(...rp.map(p => p[0])) - pad, x1 = Math.max(...rp.map(p => p[0])) + pad;
    let y0 = Math.min(...rp.map(p => p[1])) - pad, y1 = Math.max(...rp.map(p => p[1])) + pad;
    // (startUp: the start that fraction of the way up from the bottom edge; room enough below it to frame the rest)
    if (fit && startUp > 0) y1 = Math.max(y1, -startUp * y0 / (1 - startUp));
    const k = Math.min(maxW / (x1 - x0), maxH / (y1 - y0));
    if (fit) { const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, hw = maxW / k / 2, hh = maxH / k / 2; x0 = cx - hw; x1 = cx + hw; y0 = cy - hh; y1 = cy + hh;
      if (startUp > 0) { y1 = startUp * hh * 2; y0 = y1 - hh * 2; } }
    const W = Math.max(1, Math.round((x1 - x0) * k)), H = Math.max(1, Math.round((y1 - y0) * k));
    cv.width = W * dpr; cv.height = H * dpr; cv.style.width = `${W}px`; cv.style.height = `${H}px`;
    const g = cv.getContext('2d'), sc = k * dpr, Q = (p) => { const [u, v] = R(p); return [(u - x0) * sc, (v - y0) * sc]; };
    g.fillStyle = bg?.sea ? SEA : '#2b2e32'; g.fillRect(0, 0, W * dpr, H * dpr);   // (sea: open water past the map's edge)
    g.save(); g.translate(-x0 * sc, -y0 * sc); g.scale(sc, sc); g.rotate(a); g.translate(-start[0], -start[1]);   // (world metres)
    // (bg: another map's plain picture { img, ox, oz, extent }, or 'blank' while it loads; else this map's own)
    if (bg?.img) { g.translate(bg.ox, bg.oz); g.scale(bg.extent / bg.img.naturalWidth, bg.extent / bg.img.naturalHeight); g.imageSmoothingEnabled = true; g.drawImage(bg.img, 0, 0); }
    else if (!bg) { g.translate(terrain.ox, terrain.oz); g.scale(extent / MAP, extent / MAP); g.imageSmoothingEnabled = true; g.drawImage(src, 0, 0); }
    g.restore();
    const path = (pts) => { g.beginPath(); pts.forEach((p, i) => { const [u, v] = Q(p); if (i) g.lineTo(u, v); else g.moveTo(u, v); }); };
    // outside the area: darker, hatched; its edge in red
    g.save(); g.beginPath(); g.rect(0, 0, W * dpr, H * dpr); poly.forEach((p, i) => { const [u, v] = Q(p); if (i) g.lineTo(u, v); else g.moveTo(u, v); }); g.closePath(); g.clip('evenodd');
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, 0, W * dpr, H * dpr);
    g.strokeStyle = 'rgba(255,72,56,0.22)'; g.lineWidth = dpr; g.beginPath();
    for (let o = -H * dpr; o < W * dpr; o += 7 * dpr) { g.moveTo(o, 0); g.lineTo(o + H * dpr, H * dpr); } g.stroke(); g.restore();
    path(poly); g.closePath(); g.strokeStyle = 'rgba(255,72,56,0.9)'; g.lineWidth = 1.6 * dpr; g.lineJoin = 'miter'; g.stroke();
    const head = (from, to, col) => {   // an arrowhead at `to`
      const [u0, v0] = Q(from), [u, v] = Q(to), h = Math.atan2(v - v0, u - u0), L = 7 * dpr;
      g.beginPath(); g.moveTo(u, v); g.lineTo(u - L * Math.cos(h - 0.45), v - L * Math.sin(h - 0.45)); g.lineTo(u - L * Math.cos(h + 0.45), v - L * Math.sin(h + 0.45)); g.closePath();
      g.fillStyle = col; g.fill();
    };
    // the enemies' routes
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (const r of [...routes, ...ways]) {   // (ways: our own bombers', blue)
      const blue = ways.includes(r), col = blue ? '#4d95ff' : '#ff4b3e';
      path(r); g.shadowColor = blue ? 'rgba(61,139,255,0.6)' : 'rgba(255,70,55,0.5)'; g.shadowBlur = 2 * dpr; g.strokeStyle = col; g.lineWidth = (blue ? 1.8 : 1.1) * dpr; g.stroke();
      g.shadowBlur = 0; head(r[r.length - 2], r[r.length - 1], col);
    }
    // the way in: dashed white, up to where the player starts
    if (pathIn.length > 1) { path(pathIn); g.setLineDash([6 * dpr, 6 * dpr]); g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 1.6 * dpr; g.stroke(); g.setLineDash([]); }
    const dart = (p, col, glow, L) => {
      const [u, v] = Q(p); g.save(); g.translate(u, v);
      if (p.length > 3) { const [u2, v2] = Q([p[0] + p[2] * 100, p[1] + p[3] * 100]); g.rotate(Math.atan2(u2 - u, v - v2)); }   // ([x, z, dx, dz]: pointing its way)
      g.beginPath(); g.moveTo(0, -L); g.lineTo(L * 0.62, L * 0.7); g.lineTo(0, L * 0.35); g.lineTo(-L * 0.62, L * 0.7); g.closePath();
      g.shadowColor = glow; g.shadowBlur = 7 * dpr; g.fillStyle = glow; g.fill(); g.shadowBlur = 0; g.fillStyle = col; g.fill(); g.restore();
    };
    // ships: the oval they sail (thin, dashed), the wake behind each (white, fading) and a line with an arrowhead the way it's going
    for (const b of bases) if (b.oval) { path(b.oval); g.setLineDash([3 * dpr, 4 * dpr]); g.strokeStyle = 'rgba(255,75,62,0.5)'; g.lineWidth = dpr; g.stroke(); g.setLineDash([]); }
    for (const b of bases) if (b.wake) for (let i = 1; i < b.wake.length; i++) { path([b.wake[i - 1], b.wake[i]]); g.strokeStyle = `rgba(255,255,255,${(0.95 * i / b.wake.length).toFixed(2)})`; g.lineWidth = 1.8 * dpr; g.lineCap = 'butt'; g.stroke(); g.lineCap = 'round'; }
    for (const b of bases) if (b.course) { path(b.course); g.strokeStyle = '#ff4b3e'; g.lineWidth = 1.3 * dpr; g.stroke(); head(b.course[b.course.length - 2], b.course[b.course.length - 1], '#ff4b3e'); }
    // bases: a ring with a star in it (as the flight HUD marks them), theirs red, ours blue
    for (const b of bases) {
      if (b.ship) { const [u, v] = Q(b.p), [u2, v2] = Q([b.p[0] + b.ship[0] * 100, b.p[1] + b.ship[1] * 100]); ship(g, u, v, Math.atan2(u2 - u, v2 - v), b.size * 1.25 * dpr, '#ff4b3e'); continue; }
      const [u, v] = Q(b.p), col = b.foe ? '#ff4b3e' : '#3d8bff', r = b.noRing ? 0 : 9 * dpr;   // (noRing: vehicles of no base, as a convoy's)
      if (!b.noRing) {
      g.save(); g.translate(u, v); g.shadowColor = b.foe ? 'rgba(255,70,55,0.8)' : 'rgba(61,139,255,0.8)'; g.shadowBlur = 5 * dpr;
      g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.strokeStyle = col; g.lineWidth = 2 * dpr; g.stroke();
      g.beginPath(); for (let i = 0; i < 10; i++) { const a2 = -Math.PI / 2 + i * Math.PI / 5, q = (i % 2 ? 0.42 : 1) * r * 0.62; g.lineTo(Math.cos(a2) * q, Math.sin(a2) * q); } g.closePath();
      g.fillStyle = col; g.fill(); g.restore();
      }
      for (const [x, z, sq] of b.guns || []) { const [gu, gv] = spreadOut(u, v, ...Q([x, z]), r), q = 1.8 * dpr; g.fillStyle = col; if (sq) g.fillRect(gu - q, gv - q, q * 2, q * 2); else { g.beginPath(); g.arc(gu, gv, q, 0, Math.PI * 2); g.fill(); } }
    }
    for (const f of friends) dart(f, '#5a9dff', 'rgba(61,139,255,0.9)', 6 * dpr);
    for (const f of foes) dart(f, '#ff4b3e', 'rgba(255,70,55,0.9)', (fit ? 6.5 : 5) * dpr);   // (zoomed: bigger, overlapping a little is fine)
    dart(start, '#ffffff', 'rgba(255,255,255,0.75)', (fit ? 10 : 8) * dpr);
  };
  return update;
}
