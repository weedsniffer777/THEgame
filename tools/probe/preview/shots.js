module.exports = {
  // the cobra: level, slow, the nose snapped up past the vertical, then laid back down
  cobra: { len: 3.6, boot: { plane: 'su30', special: 'long', map: 'jungfrau' },
    setup: () => { at(0, 0, 3000, 100, 158); const L = []; pump(150, 1 / 60, (i) => { ac.throttle = 0.7; if (i % 40 === 0) L.push(new V3(0, 1, 0).applyQuaternion(ac.quat).y.toFixed(2)); }); console.log('ups 0. ' + L.join(' ')); ac.vel.setLength(158); fillLight(0xffffff, 0.7); },
    step: (t) => { ac.throttle = 1.1; const up = t > 0.3 && t < 2.2; hold('KeyB', up); hold('KeyS', up); if (t > 2.2) aim(dirOf(100, 12)); },
    cam: () => { const a = 100 + 58 + TT * 9, P = JP().clone(); return { pos: P.clone().addScaledVector(dirOf(a, -4), 38), look: P.clone().add(new V3(0, 1, 0)), fov: 32, fovP: 46 }; } },
  // the Su-25's run: bombs away, the ground going up behind it
  bombs: { len: 3.4, boot: { plane: 'su25', special: 'bomb250', map: 'engadin' },
    setup: () => { at(6900, 2700, 120, 27, 200); ac.throttle = 1; turn(60, 0, 1);
      window.boom = (back, side, up, s, e) => { const q = ac.pos.clone().add(fr(side, 0, -back)); q.y = T.heightAt(q.x, q.z) + up; W.explode(q, new V3(0, 0, 0), s, e); };
      W.select(W.S.slots.indexOf('bomb') + 1); W.setFiring(true, performance.now() / 1000); turn(60, 0, 1.5); window.Nb = 0; g.renderer.toneMappingExposure *= 0.8; },
    step: (t) => { ac.throttle = 1; aim(dirOf(hdg(), 1.5 + t * 2.4)); if (Nb++ % 11 === 4) { const i = Nb / 11 | 0; boom(185 - (i % 3) * 22, ((i * 47) % 120) - 60, 14 + (i % 4) * 12, 6 + i % 3, i % 3 === 0); } },
    cam: () => { const h = window.HH ??= hdg(), P = JP(); return { pos: P.clone().addScaledVector(dirOf(h + 14 - TT * 5, -3), 62 - TT * 5), look: P.clone().add(new V3(0, 2.5, 0)), fov: 20, fovP: 27 }; } },
  // a camera on a boat: the F-35 comes in low over the sea at dusk and goes by
  flyby: { len: 2.8, boot: { plane: 'f35', special: 'long', map: 'coast', tod: 18 },
    setup: () => { const sd = __sunDir; window.HD = 268; console.log('sun az', Math.atan2(sd.x, -sd.z) * 180 / Math.PI);
      const L = (x, z) => T.landAt ? T.landAt(x, z) : T.heightAt(x, z), sea = T.heightAt(0, 19000); let bz = 19000; for (let z = 19000; z > 0; z -= 250) { let m = -1e9; for (let x = -3000; x <= 3000; x += 250) m = Math.max(m, L(x, z)); if (m > sea) break; bz = z; } bz += 500; console.log('sea', sea, 'z', bz);
      at(900, bz, 26, HD, 325); window.Y0 = sea + 25; window.fly = () => { ac.throttle = 1.1; aim(dirOf(HD, Math.max(-4, Math.min(4, (Y0 - ac.pos.y) * 0.25)))); }; pump(100, 1 / 60, fly);
      const f = dirOf(HD, 0), r = new V3(-f.z, 0, f.x); window.SPOT = ac.pos.clone().addScaledVector(f, 480).addScaledVector(r, -24); SPOT.y = sea + 34; fillLight(0xffe6d8, 0.8); },
    step: (t) => { fly(); if (t > 1.7) aim(dirOf(HD + 60, 26)); },
    cam: () => { const P = JP().clone(), d = P.distanceTo(SPOT), fv = 2 * Math.atan(10 / Math.max(d, 1)) * 180 / Math.PI; return { pos: SPOT.clone(), look: P, fov: Math.min(64, Math.max(4.5, fv)), fovP: Math.min(84, Math.max(6, fv * 1.4)) }; } },
  // low through the valley
  canyon: { len: 3.4, boot: { plane: 'f16', special: 'bomb', map: 'jungfrau' },
    setup: () => { g.jet.fx.wing.amount = (g.jet.fx.wing.amount ?? 1) * 0.5; at(-500, 0, 700, 90, 250); window.HD = 90;
      window.valley = (t) => { let bh = HD, bc = 1e9; for (let o = -50; o <= 50; o += 5) { const d = dirOf(HD + o, 0); let m = 0; for (const s of [400, 800, 1300, 1900, 2600]) m += Math.max(0, T.heightAt(ac.pos.x + d.x * s, ac.pos.z + d.z * s) - ac.pos.y + 220); m += Math.abs(o) * 1.2; if (m < bc) { bc = m; bh = HD + o; } } HD += Math.max(-0.6, Math.min(0.6, (bh - HD) * 0.05)); ac.throttle = 1.1; aim(dirOf(t < 0.3 ? HD : hdg() + (t < 1.7 ? 62 : -62), t < 0.3 ? 0 : 5)); }; pump(120, 1 / 60, () => valley(0)); fillLight(0xffffff, 0.8); },
    step: (t) => valley(t),
    cam: () => { const P = JP(), v = ac.vel.clone().normalize(); window.VV ??= v.clone(); VV.lerp(v, 0.035).normalize(); return { pos: P.clone().addScaledVector(VV, -27).add(new V3(0, 5, 0)), look: P.clone().addScaledVector(VV, 40).add(new V3(0, -1, 0)), fov: 46, fovP: 60, roll: -body(1, 0, 0).y * 10 }; } },
  // the F-22 pulling hard, nose toward the camera
  raptor: { len: 2.8, boot: { plane: 'f22', special: 'long', map: 'jungfrau' },
    setup: () => { g.jet.fx.wing.amount = (g.jet.fx.wing.amount ?? 1) * 0.6; at(-2500, -1500, 3000, 150, 255); ac.throttle = 1.1; pump(60, 1 / 60, () => aim(dirOf(150, 2))); fillLight(0xffffff, 1.8); },
    step: (t) => { ac.throttle = 1.1; aim(t < 0.25 ? dirOf(150, 2) : dirOf(hdg() + 78, 10)); },
    cam: () => { const P = JP(); return { pos: P.clone().addScaledVector(dirOf(150 + 74 - TT * 6, 5), 58 - TT * 7), look: P.clone(), fov: 22, fovP: 29 }; } },
  // over the city at night, burners lit
  night: { len: 2.4, boot: { plane: 'f22', special: 'long', map: 'rhone', tod: 23 },
    setup: () => { g.jet.fx.wing.amount = (g.jet.fx.wing.amount ?? 1) * 0.4; fillLight(0xbcd0ff, 2.2); at(5200, 200, 520, 253, 230); ac.throttle = 1.1; pump(60, 1 / 60, () => { ac.throttle = 1.1; aim(dirOf(253, -4)); }); },
    step: (t) => { ac.throttle = 1.1; aim(dirOf(253 + (t > 0.5 ? 60 : 0), t > 0.5 ? 14 : -4)); },
    cam: () => { const P = JP(); return { pos: P.clone().addScaledVector(dirOf(253 + 168 + TT * 6, 13), 34), look: P.clone().add(new V3(0, 1, 0)), fov: 44, fovP: 60 }; } },
};
