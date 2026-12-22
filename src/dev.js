// Dev-only tuning panel and flight readout (press ` to toggle). Never shown to players unless toggled.
import GUI from 'lil-gui';
import { TUNABLE, saveTuning, clearTuning, resetGroup } from './config.js';
import { setSun } from './world/sky.js';

let gui, readout, fps = 60;

export function toggleDev({ ac, terrain, renderer, spawn }) {
  // (one page: a new run (mode or jet switched) gets a fresh panel, not the last run's, which drove its own aircraft)
  if (gui && (gui._ac !== ac || !gui.domElement.isConnected)) { gui.destroy(); gui = null; readout?.remove(); }
  if (gui) {
    const hidden = gui._hidden;
    gui.show(hidden); readout.style.display = hidden ? '' : 'none';
    return;
  }
  gui = new GUI({ title: 'tuning' }); gui._ac = ac;
  for (const [name, group] of Object.entries(TUNABLE)) {
    const f = gui.addFolder(name === 'DOORS' ? 'DOORS (F-5)' : name).close();
    for (const k of Object.keys(group)) {
      if (typeof group[k] !== 'number') continue;
      const v = Math.abs(group[k]) || 1;
      const [lo, hi, st] = name === 'DOORS' ? [-180, 180, 0.5] : [group[k] < 0 ? -v * 4 : 0, v * 4, v / 200];
      f.add(group, k, lo, hi, st).onChange(() => {
        saveTuning();
        if (name === 'WORLD') {
          setSun();
          terrain.uniforms.uBright.value = group.terrainBrightness;
          terrain.uniforms.uRelief.value = group.terrainRelief;
          terrain.setDetail(group.terrainDetail);
          renderer.setPixelRatio(Math.min(devicePixelRatio, group.pixelRatio));
        }
      });
    }
  }
  gui.add({ respawn: spawn }, 'respawn');
  gui.add({ copy: () => navigator.clipboard?.writeText(JSON.stringify(TUNABLE, null, 1)) }, 'copy').name('copy values');
  gui.add({ reset: () => { clearTuning(); location.reload(); } }, 'reset').name('reset to defaults');

  readout = document.createElement('div');
  readout.id = 'dev';
  document.body.append(readout);
  window.__dev = (dt) => {
    fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;
    const t = ac.t;
    readout.textContent =
      `fps   ${fps.toFixed(0)}\n` +
      `tas   ${(t.speed * 3.6).toFixed(0)} km/h   ias ${(t.ias * 3.6).toFixed(0)}   M ${t.mach.toFixed(2)}\n` +
      `alt   ${t.alt.toFixed(0)} m   agl ${(t.alt - terrain.heightAt(ac.pos.x, ac.pos.z)).toFixed(0)}\n` +
      `aoa   ${t.aoa.toFixed(1)}   beta ${t.beta.toFixed(1)}   g ${t.g.toFixed(1)}\n` +
      `thr   ${(ac.throttle * 100).toFixed(0)}%   eng ${(ac.engine * 100).toFixed(0)}%   ${(t.thrust / 1000).toFixed(1)} kN\n` +
      `stick p ${ac.input.pitch.toFixed(2)} r ${ac.input.roll.toFixed(2)} y ${ac.input.yaw.toFixed(2)}`;
  };
}

// Model viewer panel: every animation the jet has, and part breaking; beside it on the left, the door box: pick a
// door, set the pose it shuts to (hinge angle, offset x / y / z in cm, turn x / y / z in deg; kept in this browser),
// copy them all out
let vgui, dgui;
export function openViewer(anim, exit, damage, jet, cam = null) {
  // (one page: a new run's jet gets its own panels; the last run's drove its jet, or were taken off the page with it)
  if (vgui && (vgui._jet !== jet || !vgui.domElement.isConnected)) { vgui.destroy(); dgui?.destroy(); vgui = dgui = null; }
  if (vgui) { vgui.show(); dgui?.show(); return; }
  vgui = new GUI({ title: 'cinematic camera' }); vgui._jet = jet;
  vgui.domElement.style.top = '70px';
  vgui.add({ exit: () => { vgui.hide(); dgui?.hide(); exit(); } }, 'exit').name('exit viewer');   // (first: always in reach, whatever the screen)
  // (the camera: drag to turn round the jet; here its roll about the line of sight, its distance and its lens)
  if (cam) { const c = vgui.addFolder('camera'); c.add(cam, 'roll', -180, 180, 1).name('roll (deg)'); c.add(cam, 'dist', 4, 80, 0.5).name('distance (m)'); c.add(cam, 'fov', 8, 90, 1).name('lens (deg)'); c.add(cam, 'size', ['1920x1080', '2560x1440', '3840x2160', '2160x2160', '1080x1920']).name('picture size'); c.add(cam, 'shoot').name('save picture'); }
  const a = vgui.addFolder('animation');
  a.add(anim, 'cycle').name('play all');
  a.add(anim, 'pitch', -1, 1, 0.01); a.add(anim, 'roll', -1, 1, 0.01); a.add(anim, 'yaw', -1, 1, 0.01);
  a.add(anim, 'airbrake', 0, 1, 0.01).name('speed brakes');
  a.add(anim, 'engine', 0, 1.1, 0.01).name('engine (>1 = AB)');
  a.add(anim, 'gear', 0, 1, 0.01).name('gear (0 up, 1 down)');
  a.add(anim, 'canopy', 0, 1, 0.01).name('canopy open');
  const dm = vgui.addFolder('damage (break off)');
  for (const name of Object.keys(damage.parts)) dm.add({ go: () => damage.breakPart(name, new (damage.model.position.constructor)()) }, 'go').name(name);
  dm.add({ repair: () => damage.repair() }, 'repair').name('repair all');
  for (const c of [...a.controllers]) { c.listen(); c.onChange(() => { anim.active = true; }); }   // (posed by hand from the first change on)
  const T = jet?.doorTune;
  if (!T) return;
  dgui = new GUI({ title: 'doors' });
  Object.assign(dgui.domElement.style, { left: '8px', right: 'auto', top: '70px' });
  const pick = { door: T.doors[0].name }, show = { ...T.doors[0].tune };
  dgui.add(pick, 'door', T.doors.map(d => d.name)).onChange(sync);
  dgui.add(anim, 'gear', 0, 1, 0.01).name('gear (0 up = shut)').listen().onChange(() => { anim.active = true; });
  const rows = [['angle', 'hinge angle (deg)', -180, 180, 0.1], ['x', 'offset x (cm)', -40, 40, 0.1], ['y', 'offset y (cm)', -40, 40, 0.1], ['z', 'offset z (cm)', -40, 40, 0.1],
    ['rx', 'turn x (deg)', -60, 60, 0.1], ['ry', 'turn y (deg)', -60, 60, 0.1], ['rz', 'turn z (deg)', -60, 60, 0.1]];
  const ctl = rows.map(([k, name, lo, hi, st]) => dgui.add(show, k, lo, hi, st).name(name).onChange((v) => { cur().tune[k] = v; T.save(); }));
  const cur = () => T.doors.find(d => d.name === pick.door);
  function sync() { const d = cur(); for (const [k] of rows) show[k] = d.tune[k]; ctl.forEach(c => c.updateDisplay()); }
  dgui.add({ go: () => { const d = cur(); d.tune = { ...d.def }; T.save(); sync(); } }, 'go').name('reset this door');
  const text = () => JSON.stringify(Object.fromEntries(T.doors.map(d => [d.name, d.tune])));
  const out = document.createElement('textarea');
  Object.assign(out.style, { width: '100%', height: '70px', font: '10px monospace', boxSizing: 'border-box', display: 'none' });
  dgui.add({ go: () => { const t = text(); navigator.clipboard?.writeText(t).catch(() => {}); out.value = t; out.style.display = 'block'; out.select(); } }, 'go').name('copy all door values');
  dgui.$children.append(out);
  sync();
}
