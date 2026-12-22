"""Water mask for a built map, written into its height.png's blue channel (red and green are the 16-bit heights,
untouched): 255 water, 1 land (non-zero everywhere, so the game knows the map has a mask; without one it falls back to
finding water from flatness alone, world/terrain.js findWater).

The same flatness test as findWater (lakes are flat in the elevation data: a sample whose 5x5 neighbourhood stays within
0.35 m, connected flat areas of 150+ samples), but each flat area is then judged by the aerial photo over it, because
airfields, sports grounds and big flat fields are flat too, and the areas outside Switzerland that have no data come
out perfectly flat: an area is water when the photo over it is
  - very even (colour spread under 10: still water, whatever its colour: dark lakes, green lakes, milky glacier lakes),
  - or dark (mean under 62) with a spread under 16 (a big lake with some glint, boats and shallows),
but never when the photo is perfectly uniform (spread under 1: no data there, the photo smeared, not a lake) or bright
(mean 175 or more: a snowfield). Then water the photo itself shows on valley floors (see below).
Then, as findWater does: small enclosed pockets (100 samples or fewer) filled, the edge grown by two samples.

  python3 tools/terrain/water_mask.py ticino [lucerne ...]     (no names: every map in originals/terrain/)
"""
import json, os, sys
import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = os.path.join(os.path.dirname(__file__), '..', '..', 'public', 'terrain')
MIN_WATER, FLAT_TOL, POCKET = 150, 0.35, 100


def mask(name):
    d = os.path.join(ROOT, name)
    J = json.load(open(os.path.join(d, 'terrain.json')))
    rgb = np.array(Image.open(os.path.join(d, 'height.png')).convert('RGB'))
    h = (rgb[..., 0].astype(np.int64) << 8) | rgb[..., 1].astype(np.int64)
    H, W = h.shape
    tol = FLAT_TOL / ((J['heightMax'] - J['heightMin']) / 65535)
    flat = np.zeros((H, W), bool)
    core = np.ones((H - 4, W - 4), bool)
    c = h[2:-2, 2:-2]
    for dj in range(-2, 3):
        for di in range(-2, 3):
            core &= np.abs(h[2 + dj:H - 2 + dj, 2 + di:W - 2 + di] - c) <= tol
    flat[2:-2, 2:-2] = core
    # connected flat areas (neighbours also within tol of each other: one level)
    lab, n = ndimage.label(flat)
    sizes = ndimage.sum(np.ones_like(lab), lab, np.arange(n + 1))
    photo = np.array(Image.open(os.path.join(d, 'color.jpg')).convert('RGB').resize((W, H), Image.BILINEAR)).astype(np.float64)
    bright = photo.mean(2)
    water = np.zeros((H, W), bool)
    kept = []
    for c_ in np.nonzero(sizes >= MIN_WATER)[0]:
        if c_ == 0: continue
        m = lab == c_
        mean = bright[m].mean(); spread = photo[m].std(0).mean()
        ok = spread >= 1 and mean < 175 and (spread < 10 or (mean < 62 and spread < 16))   # (bright: snow, not water)
        if ok: water |= m; kept.append((int(sizes[c_]), round(mean), round(spread, 1)))
    # and water the photo shows where the elevation data isn't flat enough for the test above (ponds, rivers, lakes
    # whose surface was measured unevenly): blue or teal, even, on a gentle slope at the bottom of its valley
    # (within 30 m of the lowest ground ~600 m round), in pieces of 150+ photo pixels; half a sample's pixels make it water
    hm = J['heightMin'] + h * (J['heightMax'] - J['heightMin']) / 65535
    gy, gx = np.gradient(ndimage.uniform_filter(hm, 3), 40000 / W)
    okH = (np.hypot(gx, gy) < 0.04) & (hm - ndimage.minimum_filter(hm, size=61) < 30)
    P = np.array(Image.open(os.path.join(d, 'color.jpg')).convert('RGB')).astype(np.float64)
    k = P.shape[0] // H
    P = P[:H * k, :W * k]
    R, G, B = [ndimage.uniform_filter(P[..., i], 3) for i in range(3)]
    br = (R + G + B) / 3
    pm = P.mean(2); tex = ndimage.uniform_filter(pm ** 2, 5) - ndimage.uniform_filter(pm, 5) ** 2
    pond = (B > R + 12) & (B >= G - 2) & (br < 120)
    river = (G > R + 4) & (B > R + 2) & (np.abs(G - B) < 18) & (br > 60) & (br < 190) & (tex < 80)
    pw = (pond | river) & np.kron(okH, np.ones((k, k), bool))
    pw = ndimage.binary_opening(pw, iterations=1)
    pl, pn = ndimage.label(pw)
    psz = ndimage.sum(np.ones_like(pl), pl, np.arange(pn + 1)); pk = psz >= 150; pk[0] = False
    pw = pk[pl].reshape(H, k, W, k).mean((1, 3)) >= 0.5
    water |= pw
    # fill small enclosed pockets (islands bigger than ~4 ha stay land)
    land, nl = ndimage.label(~water)
    lsz = ndimage.sum(np.ones_like(land), land, np.arange(nl + 1))
    edge = set(np.unique(np.concatenate([land[0], land[-1], land[:, 0], land[:, -1]])))
    small = np.array([(k not in edge) and lsz[k] <= POCKET for k in range(nl + 1)])
    small[0] = False
    water |= small[land]
    # grow by two samples (a disc of radius sqrt(5)): the shore counts as water too
    st = np.array([[di * di + dj * dj <= 5 for di in range(-2, 3)] for dj in range(-2, 3)])
    water = ndimage.binary_dilation(water, structure=st)
    rgb[..., 2] = np.where(water, 255, 1).astype(np.uint8)
    Image.fromarray(rgb, 'RGB').save(os.path.join(d, 'height.png'), optimize=True)
    print(name, 'water areas kept', len(kept), kept[:8], 'share', round(water.mean(), 4))


if __name__ == '__main__':
    names = sys.argv[1:] or sorted(n for n in os.listdir(ROOT) if os.path.exists(os.path.join(ROOT, n, 'height.png')))
    for n in names: mask(n)
