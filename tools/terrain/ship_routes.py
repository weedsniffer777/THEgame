"""Patrol routes for ships on every map with enough water (src/mission/shipRoutes.js, written by this).
A route is an oval: two straights L metres long joined by half circles of radius R (a warship's real turning circle: R at
least 400 m, 600 for a carrier's), middle (x, z) in world metres, heading h (degrees, as the game's: 0 north, 90 east).
Every metre of it is over water, `side` metres of room either side for ships abreast plus 130 m of clear water from any shore.
python3 tools/terrain/ship_routes.py"""
import json, os, sys
import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
from sea import flood
ROOT = os.path.join(HERE, '../..')
MAPS = {'jungfrau': 'jungfrau', 'zermatt': 'zermatt', 'rhone': 'rhone', 'lucerne': 'lucerne', 'ticino': 'ticino', 'jura': 'jura', 'coast': 'ticino'}
EDGE = 1500   # metres kept off the map's edge


def oval(x, z, h, L, R, step=60):
    a = np.radians(h); f = np.array([np.sin(a), -np.cos(a)]); r = np.array([np.cos(a), np.sin(a)])
    s = np.arange(0, max(L, 1), step) - L / 2; t = np.arange(0, np.pi, step / R)
    p = [f * k + r * -R for k in s] + [f * (L / 2 + R * np.sin(k)) - r * R * np.cos(k) for k in t] + [-f * k + r * R for k in s] + [-f * (L / 2 + R * np.sin(k)) + r * R * np.cos(k) for k in t]
    return np.array(p) + [x, z]


def search(name, area=None, want=6, seed=1, rmin=400, rmax=1100, lmax=6000, tries=60000):
    d = f'{ROOT}/originals/terrain/{MAPS[name]}/'; J = json.load(open(d + 'terrain.json')); im = np.asarray(Image.open(d + 'height.png')).astype(float)
    w = im[..., 2] > 200; sp = J['spacing']
    if name == 'coast':
        h = J['heightMin'] + (im[..., 0] * 256 + im[..., 1]) / 65535 * (J['heightMax'] - J['heightMin']); w = flood(h, w * 255)[1] > 127
    H, W = w.shape; D = distance_transform_edt(w) * sp; ox, oz = -W * sp / 2, -H * sp / 2
    at = lambda p: D[np.clip(((p[:, 1] - oz) / sp).astype(int), 0, H - 1), np.clip(((p[:, 0] - ox) / sp).astype(int), 0, W - 1)]
    rng = np.random.default_rng(seed); cells = np.argwhere(D > 300); out = []
    if not len(cells): return []
    cand = []
    for _ in range(tries):
        j, i = cells[rng.integers(len(cells))]; x, z = i * sp + ox, j * sp + oz; h = rng.uniform(0, 180); L = rng.uniform(0, 1) ** 1.5 * lmax; R = rng.uniform(rmin, rmax)
        e = np.radians(h); hx, hz = abs(np.sin(e)) * L / 2 + R, abs(np.cos(e)) * L / 2 + R
        if abs(x) + hx > W * sp / 2 - EDGE or abs(z) + hz > H * sp / 2 - EDGE: continue
        p = oval(x, z, h, L, R, 120); c = at(p).min() - 130
        if c < 0: continue
        side = 220 if c >= 220 and R >= 600 else 0
        cand.append(((side > 0) * 1.0 + min(L, 3500) / 3500 + rng.uniform(0, .6), x, z, h, L, R, side))
    cand.sort(reverse=True)
    for c in cand:
        p = oval(*c[1:6], 100)
        if all(np.sqrt(((p[:, None] - q[None]) ** 2).sum(-1)).min() > 900 + c[6] + s for q, s in out): out.append((p, c[6])); yield [round(c[1]), round(c[2]), round(c[3]), round(c[4]), round(c[5]), c[6]]
        if len(out) >= want: break


if __name__ == '__main__':
    R = {}
    for m in MAPS:
        r = list(search(m, want=8 if m == 'coast' else 6)); print(m, r)
        if r: R[m] = r
    open(f'{ROOT}/src/mission/shipRoutes.js', 'w').write('// Written by tools/terrain/ship_routes.py: patrol ovals over open water, per map: [x, z, heading, straight, turn radius, room for\n// ships abreast (metres either side; 0: one behind the other)]. src/mission/ships.js sails them.\nexport const SHIP_ROUTES = {\n' + ''.join(f'  {k}: {json.dumps(v)},\n' for k, v in R.items()) + '};\n')
