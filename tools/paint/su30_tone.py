"""The Su-30's paint, toned down to sit with the other jets: the small yellow marks (the hook-point icons over the top of
the fuselage and the stabilisers, the yellow dots on the pale panels) painted out, never the red-and-yellow warning stripes by the intakes; every other marking stays (the red
panels and no-step outlines, the nacelles' detail, the seams round the gun port and the hatches); grime, streaks and
fine detail at about half their contrast (edge-preserving, so the colour boundaries stay crisp).

  python3 -I tools/paint/su30_tone.py <source colour map> <out su30_0.png>

The source is the model's own colour map, as tools/model/su30_pack.py reads it out of the .glb.
"""
import sys
import numpy as np
import cv2
from scipy import ndimage as ndi

src, out = sys.argv[1], sys.argv[2]
bgr = cv2.imread(src, cv2.IMREAD_COLOR)
hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV).astype(np.float32)   # (H 0..180, S, V 0..255)
H, S, V = hsv[..., 0], hsv[..., 1] / 255, hsv[..., 2] / 255
# ---- the yellow marks, only where they are small (nothing big is yellow on this jet)
yellow = (H > 15) & (H < 38) & (S > 0.3) & (V > 0.3)
lab, n = ndi.label(ndi.binary_dilation(yellow, iterations=1))
size = ndi.sum(np.ones(lab.shape), lab, range(1, n + 1))
# (but never the red-and-yellow warning stripes, round the intakes' mouths: a yellow mark with red right beside it stays)
red = ((H < 8) | (H > 170)) & (S > 0.45) & (V > 0.3)
nearRed = ndi.maximum(ndi.binary_dilation(red, iterations=3), lab, range(1, n + 1)).astype(bool)
small = np.isin(lab, 1 + np.nonzero((size < 300) & ~nearRed)[0])
print('kept beside red:', [int(i) + 1 for i in np.nonzero((size < 300) & nearRed)[0]])
small = ndi.binary_dilation(small, iterations=2)
clean = cv2.inpaint(bgr, (small * 255).astype(np.uint8), 4, cv2.INPAINT_TELEA)
# ---- grime, streaks and fine detail at about half: an edge-preserving base (bilateral, twice), the rest scaled down
f = clean.astype(np.float32)
base = cv2.bilateralFilter(f, 0, 28, 3); base = cv2.bilateralFilter(base, 0, 28, 3)
tone = base + 0.55 * (f - base)
mid = cv2.bilateralFilter(tone, 0, 22, 9)                        # (the broad streaks and stains: a little flatter too)
tone = mid + 0.65 * (tone - mid)
cv2.imwrite(out, np.clip(tone, 0, 255).astype(np.uint8), [cv2.IMWRITE_PNG_COMPRESSION, 9])
print('yellow marks painted out:', int(small.sum()), 'px in', int(((size < 300) & ~nearRed).sum()), 'marks')
