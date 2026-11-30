"""The Su-25's paint, toned down to sit with the F-5 and F-16: its many small stencils (yellow / orange warning marks,
small coloured dots) painted out, and its grime, streaks and rivet-level detail at about half their contrast (edge-
preserving, so the dark top and the pale underside stay crisp where they meet). Big coloured areas stay (the green fin
and wingtip caps, the green wheel hubs).

  python3 tools/paint/su25_tone.py <source su25_0.png> <out su25_0.png>

The source is the converted model's own colour map (tools/model/glb2json.py), kept unchanged in git history.
"""
import sys
import numpy as np
import cv2
from scipy import ndimage as ndi

src, out = sys.argv[1], sys.argv[2]
bgr = cv2.imread(src, cv2.IMREAD_COLOR)
hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV).astype(np.float32)   # (H 0..180, S, V 0..255)
H, S, V = hsv[..., 0], hsv[..., 1] / 255, hsv[..., 2] / 255
# ---- the small stencils: yellow / orange marks, and any small saturated dot (red, green, blue), wherever they are small
yellow = (H > 8) & (H < 35) & (((S > 0.3) & (V > 0.3)) | ((S > 0.14) & (V > 0.6)))   # (pale ones on the light underside too)
other = (S > 0.45) & (V > 0.2)
lab, n = ndi.label(ndi.binary_dilation(yellow | other, iterations=1))
size = ndi.sum(np.ones(lab.shape), lab, range(1, n + 1))
small = np.zeros(lab.shape, bool)
for i, sz in enumerate(size, 1):
    if sz < 1500:
        m = lab == i
        if (yellow & m).any() or sz < 400: small |= m
small = ndi.binary_dilation(small, iterations=2)
clean = cv2.inpaint(bgr, (small * 255).astype(np.uint8), 5, cv2.INPAINT_TELEA)
# ---- paint chips: small specks much brighter than round them (worn edges on the dark top) faded most of the way into
# their surroundings (dark specks and thin dark lines, the panel lines, are left to the general tone-down below)
c32 = clean.astype(np.float32); L = c32.mean(-1); med = cv2.medianBlur(clean, 9).astype(np.float32)
chip = np.clip((L - med.mean(-1) - 14) / 20, 0, 1)
chip = ndi.gaussian_filter(chip, 0.7)[..., None]
clean = np.clip(c32 * (1 - 0.8 * chip) + med * 0.8 * chip, 0, 255).astype(np.uint8)
# ---- grime, streaks and fine detail at about half: an edge-preserving base (bilateral, twice), the rest scaled down
f = clean.astype(np.float32)
base = cv2.bilateralFilter(f, 0, 28, 6); base = cv2.bilateralFilter(base, 0, 28, 6)
tone = base + 0.5 * (f - base)
mid = cv2.bilateralFilter(tone, 0, 22, 18)                       # (the broad streaks and stains: a little flatter too)
tone = mid + 0.65 * (tone - mid)
cv2.imwrite(out, np.clip(tone, 0, 255).astype(np.uint8), [cv2.IMWRITE_PNG_COMPRESSION, 9])
print('stencils painted out:', int(small.sum()), 'px')
