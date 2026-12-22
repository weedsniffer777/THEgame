"""The howitzer's desert tan toned to a dark olive drab like the other enemy vehicles (originals/models/ground/artillery_*).

  python3 -I tools/paint/ground_tone.py

Every texel's hue pulled toward olive, its saturation trimmed and its value darkened, so the panel lines, grime and
shading of the source stay; black and white bits (tyres, glass) barely move. Run once after ground_pack.py.
"""
import colorsys, glob
import numpy as np
from PIL import Image

for f in sorted(glob.glob('originals/models/ground/artillery_*')):
    im = Image.open(f); mode = im.mode
    a = np.asarray(im.convert('RGBA')).astype(np.float32) / 255
    rgb = a[..., :3]
    mx, mn = rgb.max(-1), rgb.min(-1); sat = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0)
    # (the tan's luminance kept, recoloured as olive drab, mixed in by how coloured the texel was)
    lum = rgb @ np.array([0.299, 0.587, 0.114], np.float32)
    olive = np.array([0.33, 0.36, 0.25], np.float32) / 0.345   # (olive drab at unit luminance)
    tinted = np.clip(lum[..., None] * olive * 0.44, 0, 1)
    k = np.clip(sat * 3, 0, 1)[..., None]
    out = rgb * (1 - k) * 0.6 + tinted * k
    a[..., :3] = out
    img = Image.fromarray((a * 255 + 0.5).astype(np.uint8), 'RGBA')
    (img if mode == 'RGBA' else img.convert('RGB')).save(f, **({'quality': 88} if f.endswith('.jpg') else {'optimize': True}))
    print('toned', f)
