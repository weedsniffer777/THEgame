// node howrec.js <clip,clip> [every nth frame only, for a look] : clips of the controls, frame by frame, into how/<clip>/NNN.jpg (under the current folder); a server of the game on 127.0.0.1:5212
const { boot } = require('./howto_lib'); const fs = require('fs'); const [CL, NTH = '1'] = process.argv.slice(2);
(async () => { const { b, p } = await boot({ plane: 'f5', special: 'none', map: 'engadin', air: 3 });
  await p.evaluate(() => {
    const R = g.renderer, c = g.camera, w = 960, h = 600; R.setPixelRatio(1); R.setSize(w, h, false); c.aspect = w / h; c.updateProjectionMatrix();
    const cv = document.createElement('canvas'); cv.width = 640; cv.height = 400; const x = cv.getContext('2d');
    const at2 = (v) => { const q = v.clone().project(c); return q.z > 1 || q.z < -1 ? null : [(q.x + 1) / 2 * w - 160, (1 - q.y) / 2 * h - 170]; };
    const ring = (q, r, col, lw) => { x.beginPath(); x.arc(q[0], q[1], r, 0, 7); x.lineWidth = lw + 2; x.strokeStyle = 'rgba(0,0,0,0.35)'; x.stroke(); x.lineWidth = lw; x.strokeStyle = col; x.stroke(); };
    window.pic = (o) => { __real(g.scene, c); __hz(c); x.drawImage(R.domElement, 160, 170, 640, 400, 0, 0, 640, 400);
      if (o.aim) { const q = at2(c.position.clone().addScaledVector(g.rig.fwd, 2000)); if (q) ring(q, 9, 'rgba(255,255,255,0.95)', 2.5); }
      if (o.lock) { const d = DD && DD.alive && !DD.falling && DD, q = d && at2(d.pos), L = document.getElementById('lockc'); if (q && L && !L.hidden) ring(q, 20, L.classList.contains('locked') ? '#ff463c' : '#6eff96', 3); }
      return cv.toDataURL('image/jpeg', 0.95).slice(23); };
    { const ru = g.rig.update.bind(g.rig); g.rig.update = (...a) => { if (!window.CAM) return ru(...a); const [az, el, d, fov, up] = CAM, o = dirOf(hdg() + az, el), P = g.jet.object.position; c.position.copy(P).addScaledVector(o, d); c.up.set(0, 1, 0); c.lookAt(P.clone().add(new V3(0, up || 0, 0))); c.fov = fov; c.aspect = 1.6; c.updateProjectionMatrix(); }; }
    window.DD = null; window.dr = () => (DD && DD.alive ? DD : (DD = W.drones.find(d => d.alive && !d.falling && !d.hidden && !d.wait && !d.gone && d.obj.visible)));
    // the player put behind the bomber: back m, side m, up m; its heading and a speed near its own
    window.behind = (back, side, up, v = 190) => { window.HD = undefined; const d = dr(); d.post = { ...d.post, x: 0, z: 0, y: 2600, r: 7000 }; if (d.fs) d.fs.a = 2.2; pump(4, 1 / 60, () => { ac.pos.set(0, 6000, 0); }); const f = d.vel.clone().setY(0).normalize(), r = new V3(-f.z, 0, f.x), P = d.pos.clone().addScaledVector(f, -back).addScaledVector(r, side); P.y += up; ac.reset(P, Math.atan2(f.x, -f.z) * 180 / Math.PI, v); g.rig.reset(ac.quat); ac.gearCmd = 0; ac.gear = 0; };
    window.calm = (n = 90) => { ac.throttle = 0.8; const hd = window.HD ?? hdg(); pump(n, 1 / 60, () => aim(dirOf(hd, 0))); };
    window.place0 = () => { window.HD = 215; ac.reset(new V3(1500, 3600, 2500), 215, 190); g.rig.reset(ac.quat); ac.gearCmd = 0; ac.gear = 0; calm(200); ac.reset(new V3(1500, 3600, 2500), 215, 190); g.rig.reset(ac.quat); ac.gear = 0; calm(40); };
  });
  const K = { // len s, setup, step(t), options
    aim: [3.6, 'place0()', '(t,dt)=>{ const s=dt*250; g.rig.look(t<1.1?s*1.1:t<2.6?-s*1.25:s*.5, t<.9?-s*.35:t<1.8?s*.5:-s*.3); }', { aim: true }],
    pitch: [3.4, 'place0()', '(t)=>{ const u=t>.3&&t<1.0, d=t>1.2&&t<2.45, u2=t>2.65&&t<3.1; hold("KeyS",u||u2); hold("KeyW",d); if(!u&&!d&&!u2&&t>1) g.rig.recenter(body(0,0,1),.15); }', {}],
    roll: [3.2, 'place0()', '(t)=>{ hold("KeyA",t>.2&&t<1.15); hold("KeyD",t>1.6&&t<2.6); }', {}],
    yaw: [3.4, 'place0()', '(t)=>{ hold("KeyQ",t>.2&&t<1.4); hold("KeyE",t>1.8&&t<3.0); }', {}],
    throttle: [3.6, 'place0(); pump(50,1/60,()=>{ac.throttle=0.3; aim(dirOf(215,0))})', '(t)=>{ ac.throttle = t<.4?0.35:Math.min(1.1,0.35+(t-.4)*.9); if(t>2.6) ac.throttle=Math.max(0.2,1.1-(t-2.6)*1.6); }', {}],
    fire: [2.8, 'behind(165,0,3,184); W.select(1); calm(10); dr().hp && 0', '(t)=>{ const S=W.S, d=DD&&DD.alive&&!DD.falling&&DD; if(d) aim(new V3().subVectors(S.lead||d.pos,g.camera.position)); hold("Space",t>.5&&t<2.4); }', { aim: true }],
    missile: [4.2, 'behind(620,15,4,190); W.select(2); calm(6)', '(t)=>{ const d=dr(); if(DD&&DD.alive&&!DD.falling) aim(new V3().subVectors(d.pos,g.camera.position)); hold("Space",t>1.1&&t<1.25); }', { lock: true }],
    track: [3.4, 'behind(430,270,45,180); calm(10)', '(t)=>{ g.rig.zooming = t>.5&&t<2.7; }', {}],
    flare: [2.8, 'window.CAM=[148,14,27,46,1.5]; place0()', '(t)=>{ hold("KeyF",t>.3&&t<1.9); }', {}],
    brake: [3.0, `window.CAM=${process.env.CAM||'[-42,-30,16,46,1.3]'}; place0()`, '(t)=>{ hold("KeyB",t>.4&&t<2.3); }', {}],
  };
  await p.evaluate(() => { pump(240); });
  await p.evaluate(() => { const H = {}; window.hold = (c, on) => { if (!!H[c] === !!on) return; H[c] = on; key(c, on); }; });
  for (const n of CL.split(',')) { const [len, setup, step, o] = K[n], N = Math.round(len * 24), d = `${process.env.OUT||'how'}/${n}`; fs.mkdirSync(d, { recursive: true });
    await p.evaluate(([setup, step]) => { (0, eval)(setup); window.STEP = (0, eval)(step); window.TT = 0; }, [setup, step]);
    for (let i = 0; i < N; i++) { const im = await p.evaluate(([o, draw]) => { pump(2, 1 / 48, () => { STEP(TT, 1 / 48); TT += 1 / 48; }); return draw ? pic(o) : null; }, [o, i % +NTH === 0]); if (im) fs.writeFileSync(`${d}/${String(i).padStart(3, '0')}.jpg`, Buffer.from(im, 'base64')); }
    console.log(n, N, await p.evaluate(() => info() + ' flares ' + W.S.flaresLeft + ' brake ' + (ac.airbrake ?? ac.brake))); await p.evaluate(() => { for (const c of ['KeyS','KeyW','KeyA','KeyD','KeyQ','KeyE','Space','KeyF','KeyB']) hold(c, false); g.rig.zooming = false; }); }
  await b.close(); })().catch(e => { console.log('FAIL', e.message.slice(0, 500)); process.exit(1); });
