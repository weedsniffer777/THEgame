"""The F-35's skin (its airframe's own texture layout, tools/model/f35_pack.py): one even medium grey (the coating's
low-contrast grey, a touch blue), a soft large mottle and a fine grain so it isn't flat plastic; metal / roughness:
a faint sheen (0.3 metal), roughness 0.5-0.6 varying with the mottle; a flat normal map.

  python3 tools/paint/f35_paint.py public/models/jets/
"""
import sys
import numpy as np
from PIL import Image
from scipy import ndimage

out = sys.argv[1].rstrip('/') + '/'
N = 2048
rng = np.random.default_rng(35)
def noise(scale):
    n = rng.random((N // scale + 2, N // scale + 2))
    return np.array(Image.fromarray((n * 255).astype(np.uint8)).resize((N, N), Image.BICUBIC)).astype(float) / 255 - 0.5
mot = ndimage.gaussian_filter(noise(64) + 0.5 * noise(16), 4)
grain = rng.normal(0, 1, (N, N)); grain = ndimage.gaussian_filter(grain, 0.7)
base = np.array([104, 107, 112], float)
col = base[None, None, :] * (1 + 0.06 * mot[..., None]) + 2.0 * grain[..., None]
Image.fromarray(np.clip(col, 0, 255).astype(np.uint8)).save(out + 'f35_paint.jpg', quality=88)
mr = np.zeros((N, N, 3), np.uint8)
mr[..., 1] = np.clip((0.55 + 0.1 * mot) * 255, 0, 255).astype(np.uint8)   # roughness (G)
mr[..., 2] = int(0.3 * 255)                                                 # metal (B)
Image.fromarray(mr).resize((512, 512)).save(out + 'f35_mr.jpg', quality=90)
Image.fromarray(np.full((16, 16, 3), (128, 128, 255), np.uint8)).save(out + 'f35_normal.png')
print('wrote', out)
