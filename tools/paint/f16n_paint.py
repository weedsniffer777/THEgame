"""The F-16's paint (the low-poly pack model, tools/model/f16_pack.py, on the atlas of its own the pack lays out):
a three-tone grey after a reference drawing (dark on top, medium on the sides, the radome and the fin, light underneath),
its dark grey and its finish (metal / roughness) those of the old F-16 (f16.gltf.json), and from the old F-16's skin
as well (f16n_transfer.py fits it onto this one and looks each texel up on it): the receptacle's guide marking on the
spine, and the nozzle's petals' shading, finish and normals. Every triangle is first sorted into its part (fuselage,
wing, stabilator, fin, radome, petals, liner, small bits) and painted by its part and the way it faces: nothing spills
from one part onto another. Nothing is drawn on.

  python3 -I tools/paint/f16n_paint.py

Writes f16n_paint.jpg, f16n_mr.jpg and f16n_normal.png beside the models.
"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
CACHE = os.environ.get('F16N_CACHE')   # (a file to keep the transfer's results in between runs while tuning)
if CACHE and os.path.exists(CACHE):
    class T: pass
    for k, v in np.load(CACHE).items(): setattr(T, k, v)
    T.D, T.SIZE = 'public/models/jets/', 2048
else:
    import f16n_transfer as T
    if CACHE: np.savez(CACHE, **{k: getattr(T, k) for k in ('pos', 'nrm', 'ty', 'tx', 'used', 'col', 'mr', 'nmap', 'ok', 'qd', 'qf', 'T', 'nP', 'nI')})

D, SIZE = T.D, T.SIZE
pos, nrm, ty, tx, used = T.pos, T.nrm, T.ty, T.tx, T.used
x, y, z = np.abs(pos[:, 0]), pos[:, 1], pos[:, 2]; ny = nrm[:, 1]
NOZ_Y, NOZ_Z = 1.88, -6.2


def ss(e0, e1, v):
    t = np.clip((v - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t)


# ---- every triangle sorted into the part it belongs to first (the paint goes by part, never spills across one):
# the skin's own areas by where they are, the pieces of their own (stabilators, the nozzle's petals, the small bits)
# by piece, as src/f16new.js picks them
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
nP, nI = T.nP, T.nI
key = np.unique(np.round(nP / 1e-4).astype(np.int64), axis=0, return_inverse=True)[1].ravel(); K3 = key[nI]
_, comp = connected_components(coo_matrix((np.ones(2 * len(K3)), (np.r_[K3[:, 0], K3[:, 1]], np.r_[K3[:, 1], K3[:, 2]])), shape=(key.max() + 1,) * 2), directed=False)
comp = comp[K3[:, 0]]
ids, counts = np.unique(comp, return_counts=True); skin_id = ids[counts.argmax()]
fc = nP[nI].mean(1); fnv = np.cross(nP[nI[:, 1]] - nP[nI[:, 0]], nP[nI[:, 2]] - nP[nI[:, 0]]); fnv /= np.linalg.norm(fnv, axis=1, keepdims=True) + 1e-12
FUS, WING, STAB, FIN, RADOME, PETAL, LINER, BIT = range(8)
tlab = np.full(len(nI), FUS)
for c in ids:
    if c == skin_id: continue
    m = comp == c; v = nP[np.unique(nI[m])]; lo_, hi_ = v.min(0), v.max(0); cx, cy, cz = (lo_ + hi_) / 2
    if abs(cx) > 1.3 and cz < -4.5 and 1.5 < cy < 2.0 and hi_[0] - lo_[0] > 1.2: tlab[m] = STAB
    elif lo_[2] > -7.05 and hi_[2] < -6.1 and lo_[2] < -6.8 and 0.2 < np.hypot(cx, cy - 1.88) < 0.7 and m.sum() < 300: tlab[m] = PETAL
    else: tlab[m] = BIT
sk = comp == skin_id; ax_, ay_, az_ = np.abs(fc[:, 0]), fc[:, 1], fc[:, 2]
tlab[sk & (ax_ > 1.37) & (ay_ > 1.75) & (ay_ < 2.25)] = WING
tlab[sk & (ax_ < 0.35) & (ay_ > 2.95)] = FIN
tlab[sk & (ax_ < 0.45) & (ay_ > 2.45) & (az_ < -2.8) & (np.abs(fnv[:, 0]) > 0.55)] = FIN   # (its root fairing: upright faces above the spine)
tlab[sk & (az_ > 5.6)] = RADOME
rr = np.hypot(fc[:, 0], ay_ - 1.88); inward = (fnv[:, 0] * fc[:, 0] + fnv[:, 1] * (ay_ - 1.88)) < 0
tlab[sk & (az_ < -5.9) & (rr < 0.62) & inward] = LINER
lab = tlab[T.T]
if os.environ.get('F16N_LABELS'):   # (a check: each part in a colour of its own, undersides darker)
    C = np.array([[200, 200, 200], [60, 120, 230], [60, 200, 90], [230, 200, 40], [230, 120, 40], [220, 40, 40], [140, 40, 160], [40, 220, 220]], float)
    c_ = C[lab] * np.where(T.nrm[:, 1] < -0.3, 0.55, 1)[:, None]
    def image0(vals):
        img = np.zeros((SIZE, SIZE, 3)); img[ty, tx] = vals
        _, (iy, ix) = ndi.distance_transform_edt(~used, return_indices=True); return img[iy, ix]
    Image.fromarray(image0(c_).astype(np.uint8)).save(D + 'f16n_paint.jpg', quality=92)
    Image.fromarray(np.full((SIZE, SIZE, 3), [0, 255, 0], np.uint8)).save(D + 'f16n_mr.jpg', quality=92)
    Image.fromarray(np.full((SIZE, SIZE, 3), [128, 128, 255], np.uint8)).save(D + 'f16n_normal.png')
    sys.exit('labels written')


# ---- the three-tone scheme, from a reference drawing (tools/paint/ref/f16_3tone.png, kept out of git: top, underside
# and side views): each texel looks itself up in the view its surface faces (blended across the turn of the skin);
# the drawing's fields snapped to the three tones (its lines and its insignia left out)
TONES = np.array([[73, 77, 80], [128, 133, 137], [168, 172, 175]], float)   # (the old F-16's dark grey; FS 36270, 36375)
ref = np.asarray(Image.open(os.path.dirname(os.path.abspath(__file__)) + '/ref/f16_3tone.png').convert('RGBA')).astype(float)
clean = ndi.median_filter(ref[..., :3].mean(-1), 5)
cut1, cut2 = 105, 190   # (the drawing's own fills: ~75 on top, ~134-171 medium, ~211 underneath)
rtone = np.where(clean < cut1, 0, np.where(clean < cut2, 1, 2)).astype(float)
# (outside the drawing's outlines (its white page) each place takes the nearest tone inside them: the model's edges
# don't line up with the drawing's to the pixel, and must never pick up the page)
inside = ndi.minimum_filter(ref[..., 3] > 200, 3) & (clean < 235)
_, (iy, ix) = ndi.distance_transform_edt(~inside, return_indices=True); rtone = rtone[iy, ix]
rtone = ndi.gaussian_filter(rtone, 1.2)   # (soft-edged: the drawing is ~3 cm a pixel)
TOP, BOT, SIDE = (287, 774, 17, 332), (267, 754, 284, 599), (63, 243, 1, 594)   # (each view's box in the drawing)
XS, Z0, Z1, Y0, Y1 = 4.678, 7.5, -7.531, 0.588, 5.16                             # (the airframe's extents)


def view(box, X, Z=None, Y=None, kind='top'):
    y0, y1, x0, x1 = box
    if kind == 'side': r, c = y0 + (Y1 - Y) / (Y1 - Y0) * (y1 - y0), x0 + (Z0 - Z) / (Z0 - Z1) * (x1 - x0)
    else:
        c = x0 + (X + XS) / (2 * XS) * (x1 - x0)
        r = y0 + ((Z0 - Z) if kind == 'top' else (Z - Z1)) / (Z0 - Z1) * (y1 - y0)
    return ndi.map_coordinates(rtone, [r, c], order=1, mode='nearest')


# by which way each surface faces: anything facing down is the light underside; the rest dark on top and, where it
# faces sideways, as the side view has it (dark above, medium below); the wings' and stabilators' upper sides from the
# top view; the fin with its root fairing, the rudder and the radome medium
nx = np.abs(nrm[:, 0])
down = ss(-0.12, -0.32, ny)                                   # (0 facing level or up, 1 facing down)
side = ss(0.45, 0.8, nx) * (1 - down)
topv = np.minimum(view(TOP, x, z), view(TOP, -x, z))
tone = (1 - down - side) * topv + side * view(SIDE, x, z, y, kind='side') + down * 2.0
flat_ = np.isin(lab, (WING, STAB))
tone = np.where(flat_, (1 - down) * topv + down * 2.0, tone)
tone = np.where(np.isin(lab, (FIN, RADOME)), 1.0, tone)
col = TONES[0] + (TONES[1] - TONES[0]) * np.clip(tone, 0, 1)[:, None] + (TONES[2] - TONES[1]) * np.clip(tone - 1, 0, 1)[:, None]
mr = np.tile([0., 104, 75], (len(col), 1))   # (the old F-16's finish: roughness ~0.41, metal ~0.29)
nm = np.tile([0., 0, 1], (len(col), 1))

# ---- the nozzle and its petals: dark burnt metal, with the old F-16's petals' shading (its paint's light and dark
# about their mean), finish and normals; exhaust staining just ahead of them
r = np.hypot(pos[:, 0], y - NOZ_Y)
noz = (lab == PETAL)[:, None].astype(float); inz = noz[:, 0] > 0.5
lo = T.col.mean(1); shade = np.clip(1 + 0.6 * (lo / np.median(lo[inz]) - 1), 0.6, 1.3)[:, None]
col = col * (1 - noz) + np.array([62., 59, 56]) * shade * noz; mr = mr * (1 - noz) + T.mr * [0, 1, 0.45] * noz;   # (less metal than the old one's: dark, not a mirror)
nm = nm * (1 - noz) + T.nmap * noz
liner = (lab == LINER)[:, None]; col = np.where(liner, [40., 38, 36], col)
col *= (1 - 0.18 * ss(-5.2, -6.2, z) * (lab == FUS) * (r < 0.9))[:, None]

# ---- the receptacle's guide marking on the spine: the old F-16's white lines
spine = (x < 0.45) & (ny > 0.6) & (y > 2.2) & (z > -3) & (z < 2)
mark = (np.clip((T.col.mean(1) - 120) / 60, 0, 1) * spine * T.ok * (lab == FUS))[:, None]
col = col * (1 - mark) + T.col * mark


def image(vals):
    img = np.zeros((SIZE, SIZE, 3)); img[ty, tx] = vals
    _, (iy, ix) = ndi.distance_transform_edt(~used, return_indices=True)   # (padding round the charts)
    return img[iy, ix]


nm /= np.linalg.norm(nm, axis=1, keepdims=True)
Image.fromarray(np.clip(image(col), 0, 255).astype(np.uint8)).save(D + 'f16n_paint.jpg', quality=92)
Image.fromarray(np.clip(image(mr), 0, 255).astype(np.uint8)).save(D + 'f16n_mr.jpg', quality=92)
Image.fromarray(np.round((image(nm) * 0.5 + 0.5) * 255).astype(np.uint8)).save(D + 'f16n_normal.png', optimize=True)
print('painted', len(col), 'texels; receptacle marking', int((mark > 0.5).sum()), 'texels')
