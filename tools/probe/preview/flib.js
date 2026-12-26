const { chromium } = require('playwright');
const fs = require('fs');
exports.boot = async ({ plane, special, map, w = 1280, h = 720, tod = 12, air = 0 }) => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });
  const p = await b.newPage({ viewport: { width: 640, height: 360 } });
  p.on('pageerror', e => console.log('ERR', e.message));
  await p.addInitScript(([plane, special, map, tod, AIR]) => {
    localStorage['thegame.save'] = JSON.stringify({ v: 3, tutorialDone: true, flareDone: true, agDone: true, plane, map, specials: { [plane]: special }, owned: [`${plane}:${special}`],
      beaten: ['mission1', 'mission2', 'mission9', 'mission8', 'mission7', 'mission10', 'mission6', 'mission5', 'mission3'], settings: { shake: 'off', volume: 0, quality: 'high' },
      free: { tod, air: AIR, airRespawn: false, types: window.__T || ['fighter'], bases: 0, units: ['aa'], respawn: false, seed: 1 } });
    const raf = window.requestAnimationFrame.bind(window), now0 = performance.now.bind(performance);
    const V = window.__V = { manual: false, t: 0, q: [] };
    performance.now = () => V.manual ? V.t : now0();
    window.requestAnimationFrame = (f) => V.manual ? (V.q.push(f), 1) : raf((t) => V.manual ? V.q.push(f) : f(t));
  }, [plane, special, map, tod, air]);
  // (our own shots carry no insignia: the player's Su-30 without its stars)
  await p.route(/src\/main\.js/, async r => { const a = await r.fetch(); await r.fulfill({ response: a, body: (await a.text()).replace('{ stars: true }', '{ stars: false }') }); });
  await p.goto(`http://127.0.0.1:${process.env.PORT||5212}/?mode=free&tod=${tod}`);
  await p.waitForSelector('#start.show', { timeout: 580000 });
  await p.click('#start'); await p.waitForTimeout(800);
  await p.evaluate(([w, h]) => {
    const V = __V, g = __game, ac = g.ac, V3 = ac.pos.constructor, Q = ac.quat.constructor, R = g.renderer;
    V.t = performance.now(); V.manual = true;
    window.V3 = V3; window.Q4 = Q; window.g = g; window.ac = ac; window.W = g.weapons; window.H = g.hostile; window.T = g.terrain;
    const real = R.render.bind(R), hz = g.haze.render.bind(g.haze); let draw = false, hzA = null; window.__real = real; window.__hz = (c) => hzA && hz(c, ...hzA);
    R.render = (s, c) => { if (s !== g.scene || draw) real(s, c); };
    g.haze.render = (c, ...a) => { hzA = a; if (draw) hz(c, ...a); };
    window.pump = (n = 1, dt = 1 / 60, each) => { for (let i = 0; i < n; i++) { each?.(i); V.t += dt * 1000; const q = V.q.splice(0); for (const f of q) f(V.t); } };
    window.body = (x, y, z) => new V3(x, y, z).applyQuaternion(ac.quat);
    window.aim = (d) => g.rig.recenter(d.clone().normalize(), 1);
    window.dirOf = (hd, el = 0) => { const a = hd * Math.PI / 180, e = el * Math.PI / 180; return new V3(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)); };
    const ru = g.rig.update.bind(g.rig);
    // cam: { pos: V3 (world), look: V3, fov, roll }
    window.shoot = (cam, w, h, N = 1, shutter = 1 / 250) => {
      const c = g.camera;
      g.rig.update = () => { c.position.copy(cam.pos); c.up.copy(cam.up || new V3(0, 1, 0)); c.lookAt(cam.look); if (cam.roll) c.rotateZ(cam.roll * Math.PI / 180); c.fov = cam.fov; c.aspect = w / h; c.updateProjectionMatrix(); };
      R.setPixelRatio(1); R.setSize(w, h, false);
      pump(3, 0);
      const gl = R.getContext(), buf = new Uint8Array(w * h * 4), acc = N > 1 ? new Float32Array(w * h * 3) : null;
      const J = g.jet.object, p0 = J.position.clone(), c0 = c.position.clone();
      draw = true;
      for (let i = 0; i < N; i++) {
        const s = N > 1 ? ((i + 0.5) / N - 0.5) * shutter : 0;
        J.position.copy(p0).addScaledVector(ac.vel, s); if (window.__also) { __also.o.position.copy(__also.p).addScaledVector(ac.vel, s); } c.position.copy(c0).addScaledVector(ac.vel, s);
        g.scene.updateMatrixWorld(); c.updateMatrixWorld();
        real(g.scene, c); if (hzA && !window.NOHAZE) hz(c, ...hzA);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        if (acc) for (let k = 0, m = 0; k < buf.length; k += 4) { acc[m++] += buf[k]; acc[m++] += buf[k + 1]; acc[m++] += buf[k + 2]; }
      }
      draw = false; J.position.copy(p0); c.position.copy(c0); g.rig.update = ru; c.up.set(0, 1, 0);
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const x = cv.getContext('2d'), im = x.createImageData(w, h);
      for (let y = 0; y < h; y++) for (let i = 0; i < w; i++) { const s = (h - 1 - y) * w + i, d = (y * w + i) * 4; for (let k = 0; k < 3; k++) im.data[d + k] = acc ? acc[s * 3 + k] / N : buf[s * 4 + k]; im.data[d + 3] = 255; }
      x.putImageData(im, 0, 0);
      R.setSize(640, 360, false); c.aspect = 16 / 9;
      return cv.toDataURL('image/png').slice(22);
    };
    window.hdg = () => { const f = body(0, 0, 1); return Math.atan2(f.x, -f.z) * 180 / Math.PI; };
    // the heading's own level frame: x right, y up, z ahead
    window.fr = (x, y, z) => { const f = body(0, 0, 1); f.y = 0; f.normalize(); return new V3(-f.z * x + f.x * z, y, f.x * x + f.z * z); };
    window.turn = (n, rel, el, each) => pump(n, 1 / 60, (i) => { aim(dirOf(hdg() + rel, el)); each?.(i); });
    window.at = (x, z, agl, hd, v) => { ac.reset(new V3(x, T.heightAt(x, z) + agl, z), hd, v); g.rig.reset(ac.quat); pump(2, 0); };
    window.tele = (az, el, d, fov, sx = 0, sy = 0, roll = 0, at = ac.pos) => { const o = dirOf(az, el), pos = at.clone().addScaledVector(o, d), r = new V3(-o.z, 0, o.x).normalize().negate(), u = new V3().crossVectors(o, r).normalize(); if (u.y < 0) u.negate();
      const gy = T.heightAt(pos.x, pos.z) + 2; if (pos.y < gy) pos.y = gy; return { pos, look: at.clone().addScaledVector(r, -sx).addScaledVector(u, -sy), fov, roll }; };
    window.key = (c, on) => document.dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code: c, key: c, bubbles: true }));
    g.jet.damage.immune = true;
    window.info = () => { const e = new V3(0, 1, 0).applyQuaternion(ac.quat), f = body(0, 0, 1); return `pos ${ac.pos.toArray().map(v => v.toFixed(0))} v ${ac.vel.length().toFixed(0)} G ${ac.t.g?.toFixed(1)} aoa ${ac.t.aoa?.toFixed(0)} upY ${e.y.toFixed(2)} noseY ${f.y.toFixed(2)} agl ${(ac.pos.y - T.heightAt(ac.pos.x, ac.pos.z)).toFixed(0)} msl ${W.S.missiles.length} fx ${W.S.fx.length}`; };
  }, [w, h]);
  p.snap = async (name, camSrc, w = 960, h = 540, N = 1, sh = 1 / 250) => {
    const d = await p.evaluate(([src, w, h, N, sh]) => { const cam = (0, eval)('(' + src + ')')(); return shoot(cam, w, h, N, sh); }, [camSrc.toString(), w, h, N, sh]);
    fs.writeFileSync(name, Buffer.from(d, 'base64'));
  };
  return { b, p };
};
