"""The F-16's paint (the low-poly pack model, tools/model/f16_pack.py, on the atlas of its own the pack lays out):
a three-tone grey after a reference drawing (dark on top, medium on the sides, the radome and the fin, light underneath),
its dark grey and its finish (metal / roughness) those of the old F-16 (f16.gltf.json), and from the old F-16's skin
as well (f16n_transfer.py fits it onto this one and looks each texel up on it): the receptacle's guide marking on the
spine, and the dark grey's colour and finish (smoothed: none of its lines or marks come across). Every triangle is
first sorted into its part (fuselage, wing, stabilator, fin, radome, petals and their inner seals, liner, ventral fins,
small bits) and painted by its part and the way it faces: nothing spills from one part onto another. Drawn on, from
clean shapes: the receptacle's guide marking and the walkway lines, the major panel lines on top of the fuselage (fine
lines and grooves in the normal map, laid out after a Hill-scheme top view), the intake's position lights, the nozzle's petals each
shaded on its own.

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
    T.D, T.SIZE = 'originals/models/jets/', 2048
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
FUS, WING, STAB, FIN, RADOME, PETAL, LINER, BIT, SEAL, VENTRAL = range(10)
tlab = np.full(len(nI), FUS)
for c in ids:
    if c == skin_id: continue
    m = comp == c; v = nP[np.unique(nI[m])]; lo_, hi_ = v.min(0), v.max(0); cx, cy, cz = (lo_ + hi_) / 2
    if abs(cx) > 1.3 and cz < -4.5 and 1.5 < cy < 2.0 and hi_[0] - lo_[0] > 1.2: tlab[m] = STAB
    elif lo_[2] > -7.05 and hi_[2] < -6.1 and lo_[2] < -6.8 and 0.2 < np.hypot(cx, cy - 1.88) < 0.7 and m.sum() < 300: tlab[m] = PETAL if m.sum() > 20 else SEAL
    elif hi_[1] < 1.35 and 0.35 < abs(cx) < 0.75 and hi_[2] - lo_[2] > 1.0: tlab[m] = VENTRAL
    else: tlab[m] = BIT
sk = comp == skin_id; ax_, ay_, az_ = np.abs(fc[:, 0]), fc[:, 1], fc[:, 2]
tlab[sk & (ax_ > 1.37) & (ay_ > 1.75) & (ay_ < 2.25)] = WING
tlab[sk & (ax_ < 0.35) & (ay_ > 2.95)] = FIN
tlab[sk & (ax_ < 0.21) & (ay_ > 2.5) & (az_ < -2.8) & (np.abs(fnv[:, 0]) > 0.55)] = FIN   # (its root fairing: upright faces above the spine, no wider than the fin's root)
tlab[sk & (ax_ < 0.22) & (ay_ > 2.615) & (az_ < -1.95)] = FIN   # (and its top, from where it rises off the spine: no dark grey on it)
tlab[sk & (az_ > 5.17)] = RADOME
rr = np.hypot(fc[:, 0], ay_ - 1.88); inward = (fnv[:, 0] * fc[:, 0] + fnv[:, 1] * (ay_ - 1.88)) < 0
tlab[sk & (az_ < -5.9) & (rr < 0.62) & inward] = LINER
lab = tlab[T.T]
if os.environ.get('F16N_LABELS'):   # (a check: each part in a colour of its own, undersides darker)
    C = np.array([[200, 200, 200], [60, 120, 230], [60, 200, 90], [230, 200, 40], [230, 120, 40], [220, 40, 40], [140, 40, 160], [40, 220, 220], [120, 20, 20], [250, 120, 200]], float)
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
gray = ref[..., :3].mean(-1)
clean = ndi.median_filter(gray, 5)
cut1, cut2 = 105, 190   # (the drawing's own fills: ~76 on top, ~134-189 medium, ~211 underneath)
rt = np.where(clean < cut1, 0, np.where(clean < cut2, 1, 2))
# only the drawing's big fields count: outside its outlines (its white page), the canopy glass (~53) and every small
# feature (lights, vents, stars, lettering) each place takes the nearest field round it (the model's edges don't line
# up with the drawing's to the pixel, and must never pick up the page or a mark)
known = ndi.minimum_filter(ref[..., 3] > 200, 3) & (clean < 235) & (clean > 60)
for k in range(3):
    lab_, n_ = ndi.label((rt == k) & known)
    if n_: known &= ~np.isin(lab_, 1 + np.nonzero(np.bincount(lab_.ravel())[1:] < 150)[0])
_, (iy, ix) = ndi.distance_transform_edt(~known, return_indices=True); rt = rt[iy, ix]
# (smooth boundaries: each field's share blurred, the biggest wins; then a soft edge a couple of cm wide)
rt = np.stack([ndi.gaussian_filter((rt == k).astype(float), 2.0) for k in range(3)]).argmax(0)
rtone = ndi.gaussian_filter(rt.astype(float), 0.8)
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
topv = np.minimum(np.minimum(view(TOP, x, z), view(TOP, -x, z)), 1.0)   # (the top view's light shading round the canopy and nose is its highlight, not the underside grey)
tone = (1 - down - side) * topv + side * view(SIDE, x, z, y, kind='side') + down * 2.0
flat_ = np.isin(lab, (WING, STAB))
tone = np.where(flat_, (1 - down) * topv + down * 2.0, tone)
tone = np.where(np.isin(lab, (FIN, RADOME)) & ((lab != FIN) | (y > 2.95)), 1.0, tone)
tone = np.where(lab == VENTRAL, 2.0, tone)
spine = np.interp(np.abs(x), [0.02, 0.06, 0.10, 0.14, 0.18, 0.22, 0.26, 0.30, 0.34, 0.38, 0.42, 0.46, 0.50], [2.60, 2.59, 2.59, 2.58, 2.57, 2.56, 2.54, 2.52, 2.50, 2.47, 2.44, 2.41, 2.38])
# (the fin medium all of it: the blade and its thick root fairing (with the chute housing aft), everywhere it stands up
# off the spine; the fuselage's top round it, beside the fin and over the nozzle, all dark as on the top view: a clean
# edge where the fairing meets the spine, none of the medium on the fuselage)
# (the fin's part runs forward to where its fairing's low taper rises off the spine (z -1.95); below the blade's root, any
# stray fin labels further forward (behind the canopy) are fuselage, dark; every edge tested texel by texel)
lab = np.where((lab == FIN) & (y < 2.95) & (z > -1.9), FUS, lab)
# (the fairing's low taper, ahead of where it reaches full width: fin inside its own planform, a smooth outline measured
# off the mesh (half-width by z, from its tip at z -1.95), texel by texel, so the edge runs clean instead of along triangles)
tap = np.isin(lab, (FUS, FIN)) & (z > -3.8) & (z < -1.9) & (y > 2.45)
halfw = np.interp(-z, [1.95, 2.125, 2.275, 2.425, 2.575, 2.725, 2.875, 3.8], [0.0, 0.051, 0.105, 0.127, 0.145, 0.159, 0.169, 0.169])
tc = fc[T.T]; tcx, tcz = np.abs(tc[:, 0]), tc[:, 2]   # (by the triangle each texel lies on: the taper's walls stand on a crease of the mesh, so its edge follows that crease)
lab = np.where(tap, np.where((tcx < np.interp(-tcz, [1.95, 2.125, 2.275, 2.425, 2.575, 2.725, 2.875, 3.8], [0.0, 0.051, 0.105, 0.127, 0.145, 0.159, 0.169, 0.169]) + 0.01) & (tc[:, 1] > 2.45), FIN, FUS), lab)
tone = np.where(lab == FIN, 1.0, tone)          # (the fin all medium, blade, fairing and chute housing alike, down to where it meets the spine)
tone = np.where((lab == FUS) & (z < -2.8) & (y > 2.3) & (np.abs(x) < 0.6) & (tone < 1.5), 0.0, tone)
# (the fuselage's aft end dark all round the nozzle: the ring facing back round it and the sides just ahead of it, above
# the nozzle's axis; only what faces down stays the light underside)
tone = np.where((lab == FUS) & (z < -5.5) & (((nrm[:, 2] < -0.4) & (np.hypot(x, y - NOZ_Y) < 1.0)) | ((y > NOZ_Y - 0.1) & (down < 0.5))), 0.0, tone)
col = TONES[0] + (TONES[1] - TONES[0]) * np.clip(tone, 0, 1)[:, None] + (TONES[2] - TONES[1]) * np.clip(tone - 1, 0, 1)[:, None]
mr = np.tile([0., 104, 75], (len(col), 1))   # (the medium and light greys' finish: roughness ~0.41, metal ~0.29)
nm = np.tile([0., 0, 1], (len(col), 1))
h = np.zeros(len(col))                       # (a height field for the normal map: grooves and bevels)

# ---- the dark grey: the old F-16's own colour and finish (its spine a little darker than its wings, glossier than
# ours), smoothed over ~0.25 m in space so none of its painted lines, marks or seams come across
VOX, O3 = 0.1, np.array([-5.0, 0.0, -8.0])
src = (T.ok > 0.5) & (T.col.mean(1) > 45) & (T.col.mean(1) < 95)
gi = np.floor((pos - O3) / VOX).astype(int); gsz = gi.max(0) + 2
acc = np.zeros((6,) + tuple(gsz))
for k, v in enumerate([np.ones(src.sum()), *T.col[src].T, T.mr[src, 1], T.mr[src, 2]]):
    np.add.at(acc[k], tuple(gi[src].T), v)
acc = np.stack([ndi.gaussian_filter(a_, 1.8) for a_ in acc])
cnt = ndi.map_coordinates(acc[0], ((pos - O3) / VOX - 0.5).T, order=1)
old = np.stack([ndi.map_coordinates(acc[k], ((pos - O3) / VOX - 0.5).T, order=1) for k in range(1, 6)], 1) / np.maximum(cnt, 1e-6)[:, None]
have = np.clip(cnt / 0.5, 0, 1) * np.clip(1 - tone, 0, 1) * ~np.isin(lab, (PETAL, SEAL, LINER))
col = col * (1 - have[:, None]) + old[:, :3] * have[:, None]
mr = mr * (1 - have[:, None]) + np.c_[np.zeros(len(col)), old[:, 3:]] * have[:, None]

# ---- the radome all round, forward of its seam (z 5.17), in a slightly darker, cool grey with a plain finish; the
# pitot on its tip near black
rad = np.isin(lab, (FUS, RADOME)) & (z > 5.17)
col = np.where(rad[:, None], [108., 112, 116], col); mr = np.where(rad[:, None], [0., 135, 10], mr)
pit = (z > 6.85) & (np.hypot(pos[:, 0], y - 1.72) < 0.035)
col = np.where(pit[:, None], [50., 50, 49], col); mr = np.where(pit[:, None], [0., 100, 120], mr)

# ---- the nozzle: every outer petal a piece of burnt metal of its own: its own shade, darker along its sides (a
# bevel there in the normal map too) and toward the exit; their insides, the seals between them and the liner dark
r = np.hypot(pos[:, 0], y - NOZ_Y)
th = np.arctan2(y - NOZ_Y, pos[:, 0]); pc = comp[T.T]
pet = lab == PETAL; dth = np.zeros(len(col)); hw = np.ones(len(col))
rng = np.random.default_rng(7)
for c in np.unique(pc[pet]):
    m = pet & (pc == c); a0 = np.angle(np.exp(1j * th[m]).mean())
    d = np.angle(np.exp(1j * (th[m] - a0))); dth[m] = d; hw[m] = max(np.abs(d).max(), 1e-3)
    col[m] = np.array([80., 76, 72]) * rng.uniform(0.86, 1.1) * (np.array([1.0, 0.98, 0.94]) if rng.random() < 0.5 else np.array([0.97, 0.985, 1.02]))
edge = ss(0.62, 0.95, np.abs(dth) / hw) * pet
tz = np.clip((-6.27 - z) / 0.7, 0, 1)
# (a petal's inside, or the part of its outside under the next one: a triangle with another petal further out over its
# middle, found by a ray out from the nozzle's axis; the source's normals there can't be trusted)
pt = np.nonzero(tlab == PETAL)[0]; V = nP[nI[pt]]; C = V.mean(1)
Dr = np.c_[C[:, 0], C[:, 1] - NOZ_Y, np.zeros(len(C))]; Dr /= np.linalg.norm(Dr, axis=1, keepdims=True)
O = C + Dr * 0.002
e1, e2 = V[:, 1] - V[:, 0], V[:, 2] - V[:, 0]                       # (Moller-Trumbore, every ray against every triangle)
pv = np.cross(Dr[:, None], e2[None]); det = np.einsum('ijk,jk->ij', pv, e1)
tv = O[:, None] - V[None, :, 0]; inv = 1 / np.where(np.abs(det) < 1e-12, 1e-12, det)
u_ = np.einsum('ijk,ijk->ij', tv, pv) * inv; qv = np.cross(tv, e1[None]); v_ = np.einsum('ik,ijk->ij', Dr, qv) * inv
t_ = np.einsum('jk,ijk->ij', e2, qv) * inv
hit = (u_ >= 0) & (v_ >= 0) & (u_ + v_ <= 1) & (t_ > 0) & (t_ < 0.2)
covered = np.zeros(len(nI), bool); covered[pt] = hit.any(1)
inward = covered[T.T] & pet
col = np.where(pet[:, None], col * ((1 - 0.68 * edge) * (1 - 0.18 * tz) * np.where(inward, 0.3, 1))[:, None], col)
mr = np.where(pet[:, None], np.c_[np.zeros(len(col)), 120 + 60 * edge, 95 - 40 * edge], mr)
h -= 0.8 * edge
col = np.where((lab == SEAL)[:, None], [38., 36, 34], col); mr = np.where((lab == SEAL)[:, None], [0., 150, 100], mr)
col = np.where((lab == LINER)[:, None], [40., 38, 36], col)
col *= (1 - 0.18 * ss(-5.2, -6.2, z) * (lab == FUS) * (r < 0.9))[:, None]   # (exhaust staining just ahead of the nozzle)


def stroke(px, pz, segs, w):
    """distance from (px, pz) to the nearest of the segments, less half the stroke's width"""
    d = np.full(len(px), 1e9)
    for (x0, z0), (x1, z1) in segs:
        vx, vz = x1 - x0, z1 - z0; t = np.clip(((px - x0) * vx + (pz - z0) * vz) / (vx * vx + vz * vz + 1e-12), 0, 1)
        d = np.minimum(d, np.hypot(px - x0 - t * vx, pz - z0 - t * vz))
    return d - w / 2


def rrect(px, pz, cx, cz, hx, hz, rad):
    qx, qz = np.abs(px - cx) - (hx - rad), np.abs(pz - cz) - (hz - rad)
    return np.hypot(np.maximum(qx, 0), np.maximum(qz, 0)) + np.minimum(np.maximum(qx, qz), 0) - rad


TEX = 1 / 111   # (a texel, m)
# ---- the receptacle's guide marking and the walkway lines (light grey, low-vis), laid out after a photo of the top:
# a line across the top just aft of the receptacle, stepping forward round it, running on out over each wing behind its
# leading-edge flap to the tip, with a second line ahead of the flaperon from the root to the tip; down the spine behind
# it, two bars with their ends turned down on a stripe, a short bar, a tapered U and a bar under it
px, pz = pos[:, 0], z
topf = np.isin(lab, (FUS, WING)) & (ny > 0.3)
SW = 0.03                                            # (the stripes' width)
RZ = 0.10                                            # (the whole marking moved this far forward of where it was first drawn)
segs = [((-0.48, -0.40), (0.48, -0.40)), ((-0.48, -0.40), (-0.48, -0.72)), ((0.48, -0.40), (0.48, -0.72)),
        ((-1.258, -0.72), (-0.48, -0.72)), ((0.48, -0.72), (1.258, -0.72))]
for sx in (1, -1):
    segs += [((sx * 1.258, -0.72), (sx * 4.75, -3.018)), ((sx * 1.044, -2.58), (sx * 4.75, -3.169))]   # (out to the tip rails)
dm = stroke(px, pz - RZ, segs, SW)
mk = [((-0.228, -0.836), (0.228, -0.836)), ((-0.228, -0.836), (-0.228, -0.89)), ((0.228, -0.836), (0.228, -0.89)),
      ((-0.205, -1.02), (0.205, -1.02)), ((-0.205, -1.02), (-0.205, -1.10)), ((0.205, -1.02), (0.205, -1.10)),
      ((0, -0.836), (0, -1.25)), ((-0.128, -1.25), (0.128, -1.25)), ((-0.164, -1.93), (0.164, -1.93))]
arc = [(0.10 * np.cos(a_), -1.75 - 0.10 * np.sin(a_)) for a_ in np.linspace(0, np.pi, 13)]
mk += [((-0.186, -1.29), (-0.10, -1.75)), ((0.186, -1.29), (0.10, -1.75))] + list(zip(arc[:-1], arc[1:]))
dm = np.minimum(dm, stroke(px, pz - RZ, mk, SW))
mark = (np.clip(0.5 - dm / TEX, 0, 1) * topf)[:, None]
col = col * (1 - mark) + np.array([176., 180, 183]) * mark

# ---- panel lines on top of the fuselage, the major ones only, laid out after a top-view drawing (Hill scheme): fine
# dark lines with a shallow groove; from the canopy back to the fin's fairing a grid of five rows (big panels over the
# wing roots, smaller ones inboard of them, and one down the middle with the receptacle's door in it) by five columns,
# then two rows of long ones either side of the fairing back to the last line across (none on the fairing itself), a
# line along either side and a few lines across; spaced as the drawing has them (across by the fuselage's width,
# along from the receptacle back to the fairing's tip)
pan = (lab == FUS) & (ny > 0.35)
gd = np.full(len(col), 1e9)
box = lambda xa, xb, za, zb, r=0.03: np.abs(rrect(px, pz, (xa + xb) / 2, (za + zb) / 2, (xb - xa) / 2, (za - zb) / 2, r))
ZC = [(0.11, -0.26), (-0.32, -0.84), (-0.91, -1.33), (-1.40, -1.83), (-1.89, -2.30)]
for n_, (za, zb) in enumerate(ZC):
    for xa, xb in ((0.50, 0.97), (0.21, 0.45)):
        gd = np.minimum(gd, np.minimum(box(xa, xb, za, zb), box(-xb, -xa, za, zb)))
    if n_ < 4: gd = np.minimum(gd, box(-0.16, 0.16, za, zb))   # (the middle row ends at the fairing)
for za, zb in ((-2.41, -3.42), (-3.48, -4.40)):
    for xa, xb in ((0.50, 0.78), (0.21, 0.44)):                 # (none on the fin's root fairing)
        gd = np.minimum(gd, np.minimum(box(xa, xb, za, zb), box(-xb, -xa, za, zb)))
# the receptacle's door, inside the guide marking's notch: its outline, the door a shade lighter than the paint round it
RD = (-0.08, 0.08, -0.345, -0.595)   # (the notch spans z -0.30 to -0.62: the marking is drawn RZ forward)
gd = np.minimum(gd, box(*RD, 0.04))
door = np.clip(0.5 - rrect(px, pz, 0, (RD[2] + RD[3]) / 2, RD[1], (RD[2] - RD[3]) / 2, 0.04) / TEX, 0, 1) * pan * (1 - mark[:, 0])
col = col * (1 - 0.35 * door[:, None]) + np.array([150., 154, 158]) * 0.35 * door[:, None]
lines = [((-1.25, 0.15), (1.25, 0.15)), ((-1.0, -2.355), (1.0, -2.355)), ((-0.9, -4.45), (0.9, -4.45))]
for sx in (1, -1):
    lines += [((sx * 1.02, 0.15), (sx * 1.02, -4.45)), ((sx * 0.66, -4.45), (sx * 0.66, -6.0))]
gd = np.minimum(gd, np.abs(stroke(px, pz, lines, 0)))
pl = np.exp(-(gd / 0.0045) ** 2) * pan * (1 - mark[:, 0])
h -= 0.45 * pl; col *= (1 - 0.2 * pl)[:, None]

# ---- underneath, after the drawing's bottom view: the forward fuselage ahead of the intake (two joints across and a
# box), the intake duct (three joints across, a line down either side), the belly (two lines either side along the
# wing roots, a few across, short ones aft) and the outlines of the gear doors (the shut doors' own rims)
bel = np.isin(lab, (FUS, WING)) & (ny < -0.35) & (np.abs(x) < 1.06)
gb = np.full(len(col), 1e9)
lb = [((-1, 3.85), (1, 3.85)), ((-1, 4.57), (1, 4.57)),
      ((-1.6, 0.57), (1.6, 0.57)), ((-1.6, 1.14), (1.6, 1.14)), ((-1.6, 2.16), (1.6, 2.16)),
      ((-0.79, -2.04), (0.79, -2.04)), ((-0.79, -3.2), (0.79, -3.2)), ((-1.0, -5.0), (1.0, -5.0))]
for sx in (1, -1):
    lb += [((sx * 0.62, 2.16), (sx * 0.62, -0.2)), ((sx * 1.0, 0.0), (sx * 1.0, -5.0)), ((sx * 0.79, -0.75), (sx * 0.79, -4.8)),
           ((sx * 0.5, -3.6), (sx * 0.5, -4.9))]
gb = np.minimum(gb, np.abs(stroke(px, pz, lb, 0)))
gb = np.minimum(gb, np.abs(rrect(px, pz, 0.015, 3.24, 0.32, 0.36, 0.03)))
pb = np.exp(-(gb / 0.0045) ** 2) * bel
# (the gear doors: every edge of the shut doors that borders no other face of theirs, sampled every few mm; the skin
# within a few mm of it, all round, gets the line)
import json, base64
from scipy.spatial import cKDTree
gj = json.load(open(os.path.dirname(os.path.abspath(__file__)) + '/../../originals/models/jets/f16n.gltf.json'))
gB = base64.b64decode(gj['buffers'][0]['uri'].split(',')[1])
def gacc(k):
    a = gj['accessors'][k]; bv = gj['bufferViews'][a['bufferView']]
    nc = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3}[a['type']]; dt = {5126: np.float32, 5125: np.uint32, 5123: np.uint16}[a['componentType']]
    r = np.frombuffer(gB, dt, a['count'] * nc, bv.get('byteOffset', 0) + a.get('byteOffset', 0)); return r.reshape(-1, nc) if nc > 1 else r
dm_ = next(m for m in gj['meshes'] if m['name'] == 'LandingOff')['primitives'][0]
DP = gacc(dm_['attributes']['POSITION']).astype(float); DI = gacc(dm_['indices']).reshape(-1, 3).astype(int)
dk = np.unique(np.round(DP / 1e-4).astype(np.int64), axis=0, return_inverse=True)[1].ravel()
E = np.sort(np.concatenate([dk[DI[:, [0, 1]]], dk[DI[:, [1, 2]]], dk[DI[:, [2, 0]]]]), 1)
Ev = np.concatenate([DI[:, [0, 1]], DI[:, [1, 2]], DI[:, [2, 0]]])
_, inv, cnt = np.unique(E, axis=0, return_inverse=True, return_counts=True)
rim = Ev[cnt[inv.ravel()] == 1]
pts = np.concatenate([DP[a] + (DP[b] - DP[a]) * np.linspace(0, 1, max(2, int(np.linalg.norm(DP[b] - DP[a]) / 0.004)))[:, None] for a, b in rim])
dd, _ = cKDTree(pts).query(pos, distance_upper_bound=0.05)
pb = np.maximum(pb, np.exp(-(np.minimum(dd, 1) / 0.006) ** 2) * np.isin(lab, (FUS, BIT)) * (ny < 0.2))
h -= 0.45 * pb; col *= (1 - 0.22 * pb)[:, None]

# ---- the position lights on the intake's sides (the teardrop fairings under the cockpit): a red lens in front on
# the left, green on the right, a grey band, clear behind
for sx, lens in ((1, [200., 30, 26]), (-1, [30., 170, 70])):
    m = (lab == BIT) & (np.abs(pos[:, 0] - sx * 0.76) < 0.06) & (np.abs(y - 1.49) < 0.06) & (np.abs(z - 2.23) < 0.18)
    f = (z - (2.23 - 0.158)) / 0.316                  # (0 at its tail, 1 at its nose)
    col = np.where((m & (f > 0.55))[:, None], lens, col)
    col = np.where((m & (f > 0.47) & (f <= 0.55))[:, None], [150., 153, 156], col)
    col = np.where((m & (f <= 0.47))[:, None], [212., 214, 214], col)
    mr = np.where(m[:, None], [0., 30, 0], mr)

# ---- the moving surfaces' seams: a thin dark line (and a groove) along every edge src/f16new.js cuts them out along
# (F16N_LINES: the flaperons, the leading-edge flaps, the rudder, the speedbrakes and their clamshell)
import re
LN = {k: float(v) for k, v in re.findall(r'(\w+): (-?[\d.]+)', re.search(r'F16N_LINES = \{([^}]*)\}', open(os.path.dirname(os.path.abspath(__file__)) + '/../../src/f16new.js').read()).group(1))}
fz_ = LN['FLAP0'] - LN['FLAP_SLANT'] * x; lz_ = LN['LEF0'] - LN['LEF_SWEEP'] * x; zh_ = LN['RUD0'] - LN['RUD_SLANT'] * y
inb = lambda v, a, b: (v > a) & (v < b)
INF = np.full(len(x), 9.0)
wing_ = np.isin(lab, (WING, FUS)) & inb(y, 1.75, 2.2)
sd = INF.copy()
sd = np.where(wing_ & inb(x, 1.02, LN['FLAP_X1']), np.minimum(sd, np.abs(z - fz_) / np.hypot(1, LN['FLAP_SLANT'])), sd)   # (the hinge line from the wing root, as the walkway line ahead of it)
sd = np.where(wing_ & (z < fz_) & (x > LN['FLAP_X0']), np.minimum(sd, np.abs(x - LN['FLAP_X1'])), sd)
sd = np.where(wing_ & inb(x, LN['LEF_X0'], LN['LEF_X1']), np.minimum(sd, np.abs(z - lz_) / np.hypot(1, LN['LEF_SWEEP'])), sd)
fin_ = lab == FIN
sd = np.where(fin_ & inb(y, LN['RUD_Y0'], LN['RUD_Y1']), np.minimum(sd, np.abs(z - zh_) / np.hypot(1, LN['RUD_SLANT'])), sd)
sd = np.where(fin_ & (z < zh_), np.minimum(sd, np.minimum(np.abs(y - LN['RUD_Y0']), np.abs(y - LN['RUD_Y1']))), sd)
brk_ = (lab == FUS) & inb(y, 1.6, 2.2)
sd = np.where(brk_ & inb(x, LN['BRK_X0'], LN['BRK_X1']), np.minimum(sd, np.abs(z - LN['BRK_Z'])), sd)
sd = np.where(brk_ & (z < LN['BRK_Z']), np.minimum(sd, np.minimum(np.abs(x - LN['BRK_X0']), np.abs(x - LN['BRK_X1']))), sd)
sd = np.where(brk_ & (z < LN['BRK_Z']) & inb(x, LN['BRK_X0'], LN['BRK_X1']), np.minimum(sd, np.abs(y - 1.9)), sd)
seam = np.exp(-(sd / 0.0075) ** 2)
col *= (1 - 0.72 * seam)[:, None]; h -= 0.5 * seam

# ---- a few of the airframe's major joints as fine lines round the fuselage: the radome's seam (ahead of the four
# antennae on the nose), the nose section's (behind them, just ahead of the windscreen), the aft fuselage's and the
# engine bay's; left off the spine's top, which has its panels
frames = np.zeros(len(x))
for zj in (5.17, 4.53, -3.85, -5.2):
    frames = np.maximum(frames, np.exp(-((z - zj) / 0.006) ** 2))
frames *= np.isin(lab, (FUS, RADOME)) & ~((ny > 0.45) & (x < 0.62) & (z < 1.6))
h -= 0.6 * frames; col *= (1 - 0.2 * frames)[:, None]

# ---- the squadron band across the fin: dark blue with a thin pale line under it, its top at the top of the rudder
# (RUD_Y1), so the cap above the rudder stays grey
Y1 = LN['RUD_Y1']; fin_ = (lab == FIN) & (y < Y1)
fb = fin_ * ss(Y1 - 0.345, Y1 - 0.335, y)
fl = fin_ * ss(Y1 - 0.375, Y1 - 0.365, y) * (1 - fb)
col = col * (1 - fb - fl)[:, None] + np.array([52., 66, 98]) * fb[:, None] + np.array([150., 158, 170]) * fl[:, None]

# ---- weathering, faint and nowhere placed by hand: a soft mottle over the paint (~0.5 m), a fine grain, streaks running
# aft, and dust on the belly, thickest toward the middle and aft; the finish a little rougher where it is dirtier
skin_ = ~np.isin(lab, (PETAL, SEAL, LINER))
rg = np.random.default_rng(11)
def field(vox, sig):
    lo, hi = pos.min(0) - 0.2, pos.max(0) + 0.2
    gsz = np.ceil((hi - lo) / vox).astype(int) + 1
    f = ndi.gaussian_filter(rg.standard_normal(tuple(gsz)), sig); f /= f.std() + 1e-9
    return ndi.map_coordinates(f, ((pos - lo) / vox).T, order=1, mode='nearest')
mott = field(0.1, 2.0)
streak = field(0.05, (1.0, 1.0, 14.0))
grain = rg.standard_normal(len(x))
belly = ss(-0.1, -0.6, ny) * np.exp(-(x / 1.6) ** 2) * (0.6 + 0.4 * ss(3.0, -3.0, z))
w = 1 + 0.02 * mott + 0.012 * grain - 0.022 * np.clip(streak, 0, None) * (0.4 + 0.6 * ss(0.2, -0.4, ny))
col = np.where(skin_[:, None], col * w[:, None], col)
dust = np.clip(belly * (0.05 + 0.02 * mott), 0, 0.08) * skin_
col = col * (1 - dust[:, None]) + np.array([150., 140, 122]) * dust[:, None]
mr[:, 1] = np.where(skin_, np.clip(mr[:, 1] * (1 + 0.5 * dust + 0.03 * mott), 0, 255), mr[:, 1])

# ---- wear, as on the Su-25 and Su-30: touch-up patches (whole panels a shade off, fresher or more faded paint, some
# glossier), stains (soft blotches, and streaks running aft over the top and sides), a finish that varies, and grime
# underneath in streaks running aft (thickest behind the gear bays and toward the tail), not an even film
painted = skin_ & ~rad & ~pit & np.isin(lab, (FUS, WING, STAB, FIN, VENTRAL))
hsh = lambda a, b, k: (np.sin(a * 12.9898 + b * 78.233 + k * 37.719) * 43758.5453) % 1.0
def patches(u, v, su, sv, k):
    # jittered rows of rectangles along the airframe (v: along it, u: across), each a cell's inner rectangle
    row = np.floor(v / sv); off = hsh(row, 0.0, k) * su; cu = np.floor((u + off) / su)
    fu, fv = (u + off) / su - cu, v / sv - row
    a0, a1 = 0.04 + 0.25 * hsh(cu, row, k + 1), 0.7 + 0.26 * hsh(cu, row, k + 2)
    b0, b1 = 0.04 + 0.3 * hsh(cu, row, k + 3), 0.65 + 0.31 * hsh(cu, row, k + 4)
    e = 0.012 / su; ev = 0.012 / sv
    inside = ss(a0, a0 + e, fu) * ss(a1, a1 - e, fu) * ss(b0, b0 + ev, fv) * ss(b1, b1 - ev, fv)
    return inside, hsh(cu, row, k + 5), hsh(cu, row, k + 6), hsh(cu, row, k + 7)
side = np.abs(nrm[:, 0]) > np.abs(ny)
inA, pA, tA, gA = patches(np.where(side, y, pos[:, 0]), z, 0.42, 0.85, 3)
inB, pB, tB, gB = patches(np.where(side, y, pos[:, 0]) + 0.2, z + 0.37, 0.27, 0.5, 11)
pt = painted * (inA * (pA < 0.3) * (tA - 0.5) * 0.12 + inB * (pB < 0.2) * (tB - 0.5) * 0.09)
col = col * (1 + pt)[:, None]
gl = painted * (inA * (pA < 0.28) * (gA - 0.5) + inB * (pB < 0.18) * (gB - 0.5))
mr[:, 1] = np.where(painted, np.clip(mr[:, 1] * (1 - 0.22 * gl), 0, 255), mr[:, 1])

# the finish: blotchy roughness and a touch of metal sheen varying over ~0.3 m and finer (texture space: fine detail)
rgt = np.random.default_rng(5)
tn = lambda sig: (lambda f: (f / (f.std() + 1e-9))[ty, tx])(ndi.gaussian_filter(rgt.standard_normal((SIZE, SIZE)).astype(np.float32), sig))
fine = tn(2.0)
mr[:, 1] = np.where(painted, np.clip(mr[:, 1] * (1 + 0.1 * mott + 0.07 * fine), 0, 255), mr[:, 1])
mr[:, 2] = np.where(painted, np.clip(mr[:, 2] * (1.4 + 0.15 * field(0.1, 1.5)), 0, 255), mr[:, 2])   # (more metallic all over)

# where the wear goes: big soft areas (~1.5 m) of it with clean paint between (about half the skin left clean)
wf = ss(-0.35, 0.8, field(0.15, 4.0))

# grime underneath: streaks running aft, broken up, thickest behind the gear bays and toward the tail
gstreak = field(0.04, (0.6, 0.6, 12.0))
dd2, _ = cKDTree(pts).query(pos, distance_upper_bound=0.6)
bay = np.exp(-(np.maximum(np.minimum(dd2, 1) - 0.02, 0) / 0.2) ** 2) * ss(0.0, -0.5, ny)
under = ss(0.15, -0.5, ny) * (0.35 + 0.65 * ss(4.0, -5.0, z))
gr = np.clip((under * (0.35 + 0.65 * ss(-0.2, 1.4, gstreak)) * ss(-1.2, 0.8, mott) * wf + 0.8 * bay * ss(-0.6, 1.0, gstreak)) * 0.22, 0, 0.26) * painted
col = col * (1 - gr[:, None]) + np.array([86., 82, 74]) * gr[:, None]
mr[:, 1] = np.where(painted, np.clip(mr[:, 1] * (1 + 0.6 * gr), 0, 255), mr[:, 1])

# stains: soft blotches here and there (darker, a little brown), and faint streaks running aft over the top and sides
blot = field(0.05, 3.0)
st = painted * wf * (ss(1.2, 2.3, blot) * 0.11 + ss(1.0, 2.4, gstreak) * 0.05 * (1 - under))
col = col * (1 - st[:, None]) + np.array([66., 64, 58]) * st[:, None]
mr[:, 1] = np.where(painted, np.clip(mr[:, 1] * (1 + 0.5 * st), 0, 255), mr[:, 1])


# photo grime over it all (CC0, ambientCG SurfaceImperfections003 / 008, in tools/paint/tex/): each texel looks itself
# up flat in the view its surface faces (from above / below: across and along the jet; from the side: up and along),
# the streaky one with its streaks running fore and aft
def overlay(name, tile):
    im = np.asarray(Image.open(os.path.dirname(os.path.abspath(__file__)) + '/tex/' + name).convert('L')).astype(np.float32)
    im = (im - im.mean()) / (im.std() + 1e-9); H_, W_ = im.shape
    u = np.where(side, y, pos[:, 0]) / tile; v = z / tile
    return im[(np.floor(v * H_) % H_).astype(int), (np.floor(u * W_) % W_).astype(int)]
smudge, grime = overlay('imperfections008.jpg', 2.4), overlay('imperfections003.jpg', 1.8)
ph = painted * wf * (0.018 * smudge + 0.026 * np.clip(grime, 0, None) * (0.6 + 0.4 * under))
col = col * (1 - ph)[:, None]
mr[:, 1] = np.where(painted, np.clip(mr[:, 1] * (1 + wf * (0.1 * smudge + 0.06 * grime)), 0, 255), mr[:, 1])

def image(vals):
    img = np.zeros((SIZE, SIZE, 3)); img[ty, tx] = vals
    _, (iy, ix) = ndi.distance_transform_edt(~used, return_indices=True)   # (padding round the charts)
    return img[iy, ix]


Image.fromarray(np.clip(image(col), 0, 255).astype(np.uint8)).save(D + 'f16n_paint.jpg', quality=92)
Image.fromarray(np.clip(image(mr), 0, 255).astype(np.uint8)).save(D + 'f16n_mr.jpg', quality=92)
# the normal map: the height field's grooves and bevels (glTF's convention: +X along u, +Y up the image)
H = np.zeros((SIZE, SIZE)); H[ty, tx] = h * 0.9
H = ndi.gaussian_filter(H, 0.6)
gx, gy = np.gradient(H, axis=1), np.gradient(H, axis=0)
N = np.dstack([-gx, gy, np.ones_like(H)]); N /= np.linalg.norm(N, axis=2, keepdims=True)
N = np.where(used[..., None], N, [0, 0, 1])
Image.fromarray(np.round((N * 0.5 + 0.5) * 255).astype(np.uint8)).save(D + 'f16n_normal.png', optimize=True)
print('painted', len(col), 'texels; markings', int((mark > 0.5).sum()), 'texels; panel lines', int((pl > 0.5).sum()), 'texels')
