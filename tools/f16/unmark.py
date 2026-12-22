"""F-16 skin without national markings: the star roundels (wing, fuselage), the tail code and serial (WA, AF 90 808)
and the service emblem are found inside boxes (texel coords at 1024 px) as pixels that stand out from the paint around
them, and filled with a smooth blend of the surrounding paint (relaxed in from the edges), plus a little grain.
The refuelling receptacle's guide lines on the spine are not markings and stay.

  python3 tools/f16/unmark.py <f16_0.jpg from the model> originals/models/jets/f16_0.jpg
"""
import sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

src, out = sys.argv[1], sys.argv[2]
im = np.asarray(Image.open(src).convert('RGB')).astype(np.float32)
H, W = im.shape[:2]; s = W / 1024
L = im.mean(-1)
BOXES = [  # x0, y0, x1, y1
    (62, 585, 125, 642),     # wing roundel
    (210, 680, 248, 755),    # fuselage roundel
    (795, 360, 856, 397),    # WA
    (760, 394, 826, 423),    # AF 90 808
    (760, 442, 826, 471),    # (mirrored)
    (795, 468, 856, 503),    # (mirrored WA)
    (835, 320, 880, 362),    # emblem
    (835, 492, 880, 535),    # (mirrored emblem, partly)
]
base = ndi.median_filter(L, size=int(17 * s) | 1)
mark = np.zeros((H, W), bool)
for x0, y0, x1, y1 in BOXES:
    b = np.zeros((H, W), bool); b[int(y0 * s):int(y1 * s), int(x0 * s):int(x1 * s)] = True
    mark |= b & (np.abs(L - base) > 14)
mark = ndi.binary_dilation(mark, iterations=2)
# fill: start from the local median colour, then relax (each filled pixel the average of its neighbours, the rest held)
fill = np.stack([ndi.median_filter(im[..., c], size=int(21 * s) | 1) for c in range(3)], -1)
outim = im.copy(); outim[mark] = fill[mark]
kern = np.array([[0, 1, 0], [1, 0, 1], [0, 1, 0]], np.float32) / 4
for _ in range(300):
    avg = np.stack([ndi.convolve(outim[..., c], kern, mode='nearest') for c in range(3)], -1)
    outim[mark] = avg[mark]
outim[mark] += np.random.default_rng(5).normal(0, 1.6, (mark.sum(), 1))
print('filled', int(mark.sum()), 'px')
Image.fromarray(np.clip(outim, 0, 255).astype(np.uint8)).save(out, quality=92)
