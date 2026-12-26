// node film.js <shot,shot> [draft|full] [L|P|LP] : cinematic shots, frame by frame at 60 a second, into fr/<shot>_<L|P>/NNNN.jpg
const { boot } = require('./flib'), fs = require('fs'), [NAMES, MODE = 'draft', SH = 'LP', FROM = '0', TO = '1e9'] = process.argv.slice(2), full = MODE === 'full';
const SHOTS = require('./shots');
const size = { L: full ? [1920, 1080] : [480, 270], P: full ? [1080, 1620] : [270, 405] };
(async () => { for (const n of NAMES.split(',')) { const s = SHOTS[n], t0 = Date.now(), { b, p } = await boot(s.boot), _ = p.on('console', m => /sun|sea|0\.|1\./.test(m.text()) && m.type() === 'log' && console.log('  >', m.text().slice(0, 120))), N = Math.round(s.len * 60), every = full ? 1 : 10;
  await p.evaluate(() => { const R = g.renderer, c = g.camera, ru = g.rig.update.bind(g.rig); window.CAM = null; window.ASP = 16 / 9;
    // CAM(): { pos, look, fov (upright, for the wide picture), fovP (for the tall one), roll }
    g.rig.update = (...a) => { if (!CAM) return ru(...a); window.CC = CAM(); setCam(16 / 9); if (window.FL) { FL.position.copy(CC.pos).add(new V3(0, 25, 0)); FL.target.position.copy(JP()); FL.target.updateMatrixWorld(); } };
    window.setCam = (asp) => { const k = CC, T_ = asp < 1; c.position.copy(k.pos); c.up.set(0, 1, 0); c.lookAt(T_ && k.lookP || k.look); if (k.roll) c.rotateZ(k.roll * Math.PI / 180); c.fov = T_ ? k.fovP ?? k.fov * 1.35 : k.fov; c.aspect = asp; c.updateProjectionMatrix(); c.updateMatrixWorld(); };
    window.JP = () => g.jet.object.position; const H = {}; window.hold = (k, on) => { if (!!H[k] === !!on) return; H[k] = on; key(k, on); };
    window.pic = (w, h) => { R.setPixelRatio(1); R.setSize(w, h, false); setCam(w / h); __real(g.scene, c); __hz(c); return R.domElement.toDataURL('image/jpeg', 0.97).slice(23); };
    window.fillLight = (c1, k) => { let D; g.scene.traverse(o => { if (o.isDirectionalLight && !D) D = o; }); const F = new D.constructor(c1, k); g.scene.add(F, F.target); window.FL = F; };
    window.smooth = (a, b, x) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x); }; });
  console.log(n, await p.evaluate(([a, st, cam]) => { { let q = 12345; Math.random = () => { q = (q + 0x6D2B79F5) | 0; let t = Math.imul(q ^ (q >>> 15), 1 | q); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; } (0, eval)('(' + a + ')')(); window.STEP = (0, eval)('(' + st + ')'); window.TT = 0; window.CAM = (0, eval)('(' + cam + ')'); return info(); }, [s.setup.toString(), s.step.toString(), s.cam.toString()]));
  // the page's own drawings (HUD, minimap: never in the picture) pile up unseen, gigabytes of them: off
  await p.evaluate(() => { const st = document.createElement('style'); st.textContent = 'body > *, body *:not(#game) { display: none !important; animation: none !important; }'; document.head.append(st);
    const C = CanvasRenderingContext2D.prototype; for (const k of ['drawImage', 'fill', 'stroke', 'fillRect', 'strokeRect', 'clearRect', 'fillText', 'strokeText', 'putImageData', 'clip', 'save', 'restore']) C[k] = () => {}; });
  for (const k of SH) fs.mkdirSync(`fr/${n}_${k}`, { recursive: true });
  for (let i = 0; i < N; i++) { const on = i % every === 0 && i >= +FROM && i <= +TO;
    const im = await p.evaluate(([S]) => { pump(1, 1 / 60, () => { STEP(TT, 1 / 60); TT += 1 / 60; }); return S.map(([w, h]) => pic(w, h)); }, [on ? [...SH].map(k => size[k]) : []]);
    im.forEach((d, q) => fs.writeFileSync(`fr/${n}_${SH[q]}/${String(i).padStart(4, '0')}.jpg`, Buffer.from(d, 'base64')));
    if (i % 20 === 0) await p.evaluate(() => { const G = g.renderer.getContext(); G.finish(); G.readPixels(0, 0, 1, 1, G.RGBA, G.UNSIGNED_BYTE, new Uint8Array(4)); });
    if (!full && i % 30 === 0) console.log(n, i, await p.evaluate(() => info())); }
  console.log(n, 'done', N, ((Date.now() - t0) / 1000).toFixed(0) + ' s'); await b.close(); } })().catch(e => { console.log('FAIL', e.message.slice(0, 600)); try { require("child_process").execSync("pkill -P " + process.pid); } catch {} process.exit(1); });
