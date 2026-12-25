// node cov2.js <map> <tod> <plan.json> small|big [names] : square and upright covers; plan: { name: { size:[w,h], spot, cam:[az,el,roll], fov, su:1?, a:{n,u,at}, b:{...} } }
const [MAP, TOD, PLAN, sz, only] = process.argv.slice(2), big = sz === 'big'; const { boot } = require('./lib2'); const V = JSON.parse(require('fs').readFileSync(PLAN));
(async () => {
  const { b, p } = await boot({ plane: 'f22', special: 'long', map: MAP, tod: +TOD });
  for (const [k, S] of Object.entries(V)) {
    if (only && !only.split(',').includes(k)) continue; const f = big ? 2 : 0.8, QW = S.size[0] * f, QH = S.size[1] * f, QN = big ? 4 : 1; S.asp = QW / QH;
    console.log(k, await p.evaluate(async (S) => {
      const I = (m) => import('/src/' + m + '.js'), [{ loadSu30 }, C, L, WP] = await Promise.all([I('su30'), I('config'), I('loadout'), I('weapons')]);
      const su = await loadSu30('models/jets/su30.gltf.json', C.SU30, { stars: false }); L.arm(su, S.bare ? 'none' : 'long'); L.showTanks?.(su); await WP.hangStores(su); window.__old?.forEach(o => o.removeFromParent()); window.__old = [su.object]; if (S.b) g.scene.add(su.object);
      let DL; g.scene.traverse(o => { if (o.isDirectionalLight && !DL) DL = o.constructor; });
      const M4 = ac.quat && g.camera.matrix.constructor, dusk = S.tod !== 12;
      const rot = (n, u) => { const Z = new V3(...n).normalize(), Y = new V3(...u); Y.addScaledVector(Z, -Y.dot(Z)).normalize(); const X = new V3().crossVectors(Y, Z); return new Q4().setFromRotationMatrix(new M4().makeBasis(X, Y, Z)); };
      const [az, el, roll] = S.cam, D = dirOf(az, el), cr = new V3().crossVectors(D, new V3(0, 1, 0)).normalize(), cu = new V3().crossVectors(cr, D);
      const camQ0 = new Q4().setFromRotationMatrix(new M4().makeBasis(cr, cu, D.clone().negate())).multiply(new Q4().setFromAxisAngle(new V3(0, 0, 1), roll * Math.PI / 180));
      const qa = rot(S.a.n, S.a.u); W.S.tips = 0; W.clearFx(); at(S.spot[0], S.spot[1], S.spot[2], az + 180, 250); pump(10);
      const set = () => { ac.quat.copy(camQ0).multiply(qa); ac.vel.copy(body(0, -0.12, 1).normalize().multiplyScalar(250)); }; set(); g.rig.reset(ac.quat); ac.throttle = 1.1;
      // (a hard pull, started a little short of the pose, for its vapour and burners)
      const back = 11; ac.quat.multiply(new Q4().setFromAxisAngle(new V3(1, 0, 0), back * Math.PI / 180)); ac.vel.copy(body(0, -0.1, 1).normalize().multiplyScalar(250));
      pump(26, 1 / 60, () => { ac.throttle = 1.1; aim(body(0, 0.9, 1)); });
      if (!S.fx) W.clearFx(); window.NOHAZE = true; W.S.tips = 0; if (S.lock) { ac.quat.copy(camQ0).multiply(qa); ac.vel.copy(body(0, -0.1, 1).normalize().multiplyScalar(250)); } const camQ = ac.quat.clone().multiply(qa.clone().invert()), tn = Math.tan(S.fov * Math.PI / 360), loc = ([fx, fy, d]) => new V3(fx * tn * S.asp * d, fy * tn * d, -d);
      const pos = ac.pos.clone().sub(loc(S.a.at).applyQuaternion(camQ)), fw = new V3(0, 0, -1).applyQuaternion(camQ), up = new V3(0, 1, 0).applyQuaternion(camQ), rt = new V3(1, 0, 0).applyQuaternion(camQ);
      window.__also = null; if (S.b) { setTimeout(() => {}, 0); su.object.position.copy(pos).add(loc(S.b.at).applyQuaternion(camQ)); su.object.quaternion.copy(camQ).multiply(rot(S.b.n, S.b.u)); window.__also = { o: su.object, p: su.object.position.clone() }; }
      const over = { throttle: 1.1, engine: 1.1, gear: 0, gearCmd: 0, airbrake: 0, postStall: 0, tv: { pitch: 0, yaw: 0, roll: 0 }, input: { ...ac.input, pitch: 0, roll: 0, yaw: 0 }, t: { ...ac.t, aoa: 3 } }, ghost = new Proxy(ac, { get: (o, q) => q in over ? over[q] : typeof o[q] === 'function' ? o[q].bind(o) : o[q] });
      window.suGo = () => { if (S.b) for (let i = 0; i < 90; i++) su.animate(ghost, 100 + i / 30); }; suGo();
      var lt = (c, i, x, y, z) => { const l = new DL(c, i); l.position.copy(pos).addScaledVector(rt, x).addScaledVector(up, y).addScaledVector(fw, z); l.target.position.copy(pos).addScaledVector(fw, 25); g.scene.add(l, l.target); window.__old.push(l, l.target); l.target.updateMatrixWorld(); l.updateMatrixWorld(); };
      if (S.bare) { g.scene.traverse(o => { if (o.isDirectionalLight) { o.color.setRGB(1, 0.86, 0.74); o.intensity *= 0.35; } }); window.NOHAZE = true; const calm = (o, f) => o.traverse(m => { for (const t of m.isMesh ? [m.material].flat() : []) if (t.isMeshStandardMaterial && !t.__c) { t.__c = 1; t.envMapIntensity *= 0.45; f?.(t); } }); calm(su.object); calm(g.jet.object, t => { if (t.map) { t.metalness *= 0.45; t.color.multiplyScalar(1.12); } }); lt(0xe6eeff, 1.5, 5, 25, -60); lt(0xf4f7ff, 4.6, -20, 70, -35); lt(0xffd9b8, 1.3, -60, 10, -30); lt(0x6f95ff, 1.6, 40, 20, 90); } else if (dusk && !S.keyc) { lt(0xffe9d2, 4.2, -30, 45, -20); lt(0xff9a5c, 2.6, 60, 12, 55); lt(0x8fb0ff, 0.9, -40, -30, 0); } else { const K = S.key || [2.6, -30, 45, -30]; lt(S.keyc || 0xfff4e6, ...K); lt(0xbfd8ff, S.fill ?? 0.9, 40, -30, -10); lt(0xffffff, S.rim ?? 1.6, 40, 30, 70); }
      g.jet.object.traverse(o => { for (const t of o.isMesh ? [o.material].flat() : []) if (t.isMeshStandardMaterial && !t.__cm && t.map) { t.__cm = 1; t.metalness *= S.metal ?? 0.45; t.envMapIntensity *= 0.8; } }); lt(S.topc || 0xfff6ea, S.top ?? 1.5, ...(S.topd || [-40, 45, -15])); window.cam = { pos, look: pos.clone().add(fw), up, fov: S.fov };
      return info() + ' fwd ' + fw.toArray().map(v => v.toFixed(2));
    }, { ...S, tod: +TOD }));
    await p.snap(`big/c2_${k}${big ? '_big' : ''}.png`, { toString: () => '() => { suGo(); return cam; }' }, QW, QH, QN);
  }
  await b.close();
})().catch(e => { console.log('FAIL', e.message.slice(0, 500)); process.exit(1); });
