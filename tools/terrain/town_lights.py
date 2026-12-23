# Where people live, for the lights at night: per map a small grey picture (lights.webp, 1000 x 1000, 40 m a pixel),
# bright where the aerial photo shows houses: a busy, greyish patchwork of roofs and streets on gentle ground, off the
# water, below the tree line. Written next to the map's other files (originals/terrain/<map>/lights.png), shipped by
# tools/slim/build.py. The shader (src/world/terrain.js) scatters its points of light by it.
#   python3 tools/terrain/town_lights.py [map ...]
import sys, os, json
import numpy as np
from PIL import Image
from scipy import ndimage as nd
Image.MAX_IMAGE_PIXELS = None
ROOT = 'originals/terrain/'
def ss(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
for m in sys.argv[1:] or sorted(os.listdir(ROOT)):
    d = ROOT + m + '/'; J = json.load(open(d + 'terrain.json'))
    c = np.asarray(Image.open(d + 'color.jpg').convert('RGB'), np.float32) / 255          # 10 m
    h = np.asarray(Image.open(d + 'height.png'), np.float32); lo, hi = J['heightMin'], J['heightMax']
    wet = h[..., 2] > 127; y = lo + (h[..., 0] * 256 + h[..., 1]) / 65535 * (hi - lo)      # 20 m
    n = c.shape[0] // 1000
    blk = lambda a, k: a.reshape(a.shape[0] // k, k, a.shape[1] // k, k, *a.shape[2:]).mean((1, 3))
    lum = c @ np.float32([0.3, 0.6, 0.1]); green = c[..., 1] - 0.5 * (c[..., 0] + c[..., 2])
    # (fine contrast: what's left of the brightness once its 30 m surroundings are taken off)
    fine = blk(np.abs(lum - nd.uniform_filter(lum, 5)), n); L = blk(lum, n); G = blk(green, n)
    gy, gx = np.gradient(y, 20.0); slope = blk(np.hypot(gx, gy), 2); Y = blk(y, 2); W = blk(wet.astype(np.float32), 2)
    s = lambda a, r: nd.gaussian_filter(a, r)
    k = ss(0.026, 0.050, s(fine, 1.2)) * ss(0.045, 0.012, s(G, 1.2)) * ss(0.20, 0.32, s(L, 1.5)) * ss(0.80, 0.62, s(L, 1.5))
    k *= ss(0.24, 0.10, s(slope, 1)) * ss(2050, 1850, Y) * (W < 0.2)
    k *= ss(0.05, 0.22, s(k, 3))                                                         # (a lone field's edge or a road: no town)
    k = np.clip(s(k, 0.7) * 1.15, 0, 1)
    Image.fromarray((k * 255).astype(np.uint8)).save(d + 'lights.png'); print(m, 'lit', round(float((k > 0.3).mean()) * 100, 2), '%')
