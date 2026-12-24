"""The lobby's briefing picture of a map (public/ui/maps/<map>_plain.jpg): the aerial photo in faint greyscale with sparse
contour lines (every 250 m, heavier every 1000 m), lakes darker, soft relief shading; the same look as hudMap.js
drawContours, which the older _plain pictures were rendered with. Usage: python3 tools/terrain/plain_map.py zermatt [size]"""
import json, sys
import numpy as np
from PIL import Image

name = sys.argv[1]
MAP = int(sys.argv[2]) if len(sys.argv) > 2 else 1024
src = 'ticino' if name == 'coast' else name   # (the COAST is made from the GORGE's files: sea.py)
meta = json.load(open(f'originals/terrain/{src}/terrain.json'))
W, H = meta['size']
hmin, hmax = meta['heightMin'], meta['heightMax']
raw = np.array(Image.open(f'originals/terrain/{src}/height.png').convert('RGB')).astype(np.float64)
# height: 16 bits in R (high) and G (low); the blue channel is the water mask (255 water)
h16 = raw[:, :, 0] * 256 + raw[:, :, 1]
hgt = hmin + (hmax - hmin) / 65535 * h16
wet_full = raw[:, :, 2] > 127
sea = np.zeros_like(hgt)
if name == 'coast':
    sys.path.insert(0, 'tools/terrain'); from sea import flood
    hgt, w2, sea = flood(hgt, raw[:, :, 2]); wet_full = w2 > 127
idx_x = (np.arange(MAP) / MAP * W).astype(int); idx_y = (np.arange(MAP) / MAP * H).astype(int)
h = hgt[np.ix_(idx_y, idx_x)]; wet = wet_full[np.ix_(idx_y, idx_x)]
sea = sea[np.ix_(idx_y, idx_x)]
photo = Image.open(f'originals/terrain/{src}/color.jpg').convert('L').resize((MAP, MAP), Image.LANCZOS)
L = np.array(photo).astype(np.float64)
L = np.where(wet & (sea > 0), 34, L)   # (open sea: one dark tone, not the drowned land's photo)
base = np.clip(((L * 0.55 - 128) * 1.15 + 128) * 0.85 + 0x2b * 0.15, 0, 255)
r = np.concatenate([h[:, 1:], h[:, -1:]], axis=1); b = np.concatenate([h[1:], h[-1:]], axis=0)
shade = np.clip(-((r - h) + (b - h)) * 0.012, -1, 1)
st = lambda a, s: np.floor(a / s)
c1000 = (st(h, 1000) != st(r, 1000)) | (st(h, 1000) != st(b, 1000))
c250 = (st(h, 250) != st(r, 250)) | (st(h, 250) != st(b, 250))
col = np.zeros_like(h); a = np.zeros_like(h)
m1 = (~wet) & c1000; m2 = (~wet) & ~c1000 & c250
col[m1] = 215; a[m1] = 200; col[m2] = 190; a[m2] = 95
ms = (a == 0) & (shade != 0)
col[ms] = np.where(shade[ms] > 0, 255, 0); a[ms] = np.abs(shade[ms]) * 26
out = base * (1 - a / 255) + col * (a / 255)
out = np.where(wet, out * 0.5, out)
rgb = np.stack([out, out, np.clip(out + 4, 0, 255)], axis=2)
rgb[wet & (sea > 0)] = (23, 29, 38)
Image.fromarray(rgb.astype(np.uint8)).save(f'public/ui/maps/{name}_plain.jpg', quality=88)
print('ok', name, MAP)
