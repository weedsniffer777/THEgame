"""The F-16's paint (the low-poly pack model, tools/model/f16_pack.py, on the atlas of its own the pack lays out):
a three-tone grey after a reference drawing (dark on top, medium on the sides, the radome and the fin, light underneath),
its dark grey and its finish (metal / roughness) those of the old F-16 (f16.gltf.json), and from the old F-16's skin
as well (f16n_transfer.py fits it onto this one and looks each texel up on it): the receptacle's guide marking on the
spine, and the dark grey's colour and finish (smoothed: none of its lines or marks come across). Every triangle is
first sorted into its part (fuselage, wing, stabilator, fin, radome, petals and their inner seals, liner, ventral fins,
small bits) and painted by its part and the way it faces: nothing spills from one part onto another. Drawn on, from
clean shapes: the receptacle's guide marking, the access panels on top of the fuselage (grooves in the normal map,
laid out after the drawing's top view), low-vis RESCUE and warning triangle stencils each side, the nozzle's petals each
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
tlab[sk & (ax_ < 0.2) & (ay_ > 2.68) & (az_ < -2.2)] = FIN   # (and its top, from where it rises off the spine: its leading edge medium too)
tlab[sk & (az_ > 5.6)] = RADOME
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
tone = np.where(np.isin(lab, (FIN, RADOME)), 1.0, tone)
tone = np.where(lab == VENTRAL, 2.0, tone)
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

# ---- the nozzle: every outer petal a piece of burnt metal of its own: its own shade, darker along its sides (a
# bevel there in the normal map too) and toward the exit; their insides, the seals between them and the liner dark
r = np.hypot(pos[:, 0], y - NOZ_Y)
th = np.arctan2(y - NOZ_Y, pos[:, 0]); pc = comp[T.T]
pet = lab == PETAL; dth = np.zeros(len(col)); hw = np.ones(len(col))
rng = np.random.default_rng(7)
for c in np.unique(pc[pet]):
    m = pet & (pc == c); a0 = np.angle(np.exp(1j * th[m]).mean())
    d = np.angle(np.exp(1j * (th[m] - a0))); dth[m] = d; hw[m] = max(np.abs(d).max(), 1e-3)
    col[m] = np.array([80., 76, 72]) * rng.uniform(0.72, 1.2) * (np.array([1.0, 0.97, 0.9]) if rng.random() < 0.5 else np.array([0.94, 0.97, 1.04]))
    col[m] *= (1 + 0.12 * np.sin(z[m] * 37 + rng.uniform(0, 6)) * np.sin(dth[m] * 9 + rng.uniform(0, 6)))[:, None]   # (streaks)
edge = ss(0.62, 0.95, np.abs(dth) / hw) * pet
tz = np.clip((-6.27 - z) / 0.7, 0, 1)
inward = (nrm[:, 0] * pos[:, 0] + nrm[:, 1] * (y - NOZ_Y)) < 0
col = np.where(pet[:, None], col * ((1 - 0.68 * edge) * (1 - 0.18 * tz) * np.where(inward, 0.42, 1))[:, None], col)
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
# ---- the receptacle's guide marking on the spine (light grey lines, where the old F-16 had it): a tapered U closed by a
# bar across, a stripe forward down the middle, a small box either side of it and two corner brackets
mk = (lab == FUS) & (ny > 0.5) & (x < 0.3) & (z > -1.45) & (z < -0.2)
px, pz = pos[:, 0], z
arc = [(0.06 * np.cos(a_), -1.29 - 0.06 * np.sin(a_)) for a_ in np.linspace(0, np.pi, 9)]
U = [((-0.165, -0.834), (-0.06, -1.29)), ((0.165, -0.834), (0.06, -1.29)), ((-0.165, -0.834), (0.165, -0.834))] + list(zip(arc[:-1], arc[1:]))
dm = np.minimum(stroke(px, pz, U, 0.022), stroke(px, pz, [((0, -0.834), (0, -0.33))], 0.035))
for sx in (1, -1):
    dm = np.minimum(dm, np.abs(rrect(px, pz, sx * 0.125, -0.625, 0.03, 0.055, 0.008)) - 0.007)
    dm = np.minimum(dm, stroke(px, pz, [((sx * 0.085, -0.30), (sx * 0.215, -0.30)), ((sx * 0.215, -0.30), (sx * 0.215, -0.43))], 0.02))
mark = (np.clip(0.5 - dm / TEX, 0, 1) * mk)[:, None]
col = col * (1 - mark) + np.array([168., 172, 175]) * mark   # (low-vis: the underside's light grey, not white)

# ---- the access panels on top of the fuselage: the rounded rectangles of the drawing's top view (each cell its fine
# lines close round, found in the drawing), redrawn clean as shallow grooves
y0_, y1_, x0_, x1_ = TOP
top = gray[y0_:y1_, x0_:x1_]
fill = (top > 72.5) & (top < 80)                       # (the topside grey; its panel lines are ~66, the canopy ~53)
cl, ncl = ndi.label(fill)
panels = []
for k, sl in enumerate(ndi.find_objects(cl), 1):
    hgt, wid = sl[0].stop - sl[0].start, sl[1].stop - sl[1].start; area = (cl[sl] == k).sum()
    if not (6 <= area <= 900 and hgt >= 3 and wid >= 3 and area > 0.72 * hgt * wid): continue
    X0 = (sl[1].start - 0.5) / (x1_ - x0_) * 2 * XS - XS; X1 = (sl[1].stop - 0.5) / (x1_ - x0_) * 2 * XS - XS
    Za = Z0 - (sl[0].start - 0.5) / (y1_ - y0_) * (Z0 - Z1); Zb = Z0 - (sl[0].stop - 0.5) / (y1_ - y0_) * (Z0 - Z1)
    if max(abs(X0), abs(X1)) > 0.62 or Zb < -5.2 or Za > 1.6: continue      # (the spine's, from the canopy to the fin)
    panels.append(((X0 + X1) / 2, (Za + Zb) / 2, (X1 - X0) / 2, (Za - Zb) / 2))
pan = (lab == FUS) & (ny > 0.45)
gd = np.full(len(col), 1e9)
for cx, cz, hx, hz in panels:
    gd = np.minimum(gd, np.abs(rrect(px, pz, cx, cz, hx, hz, min(0.035, 0.45 * min(hx, hz)))))
groove = np.exp(-(gd / 0.007) ** 2) * pan * (1 - mark[:, 0])
h -= 0.7 * groove; col *= (1 - 0.08 * groove)[:, None]

# ---- the moving surfaces' seams: a thin dark line (and a groove) along every edge src/f16new.js cuts them out along
# (F16N_LINES: the flaperons, the leading-edge flaps and their split, the rudder, the speedbrakes and their clamshell)
import re
LN = {k: float(v) for k, v in re.findall(r'(\w+): (-?[\d.]+)', re.search(r'F16N_LINES = \{([^}]*)\}', open(os.path.dirname(os.path.abspath(__file__)) + '/../../src/f16new.js').read()).group(1))}
OXW = 3.3   # (REGIONS.f16n.outer.x: the leading-edge flap's split)
fz_ = LN['FLAP0'] - LN['FLAP_SLANT'] * x; lz_ = LN['LEF0'] - LN['LEF_SWEEP'] * x; zh_ = LN['RUD0'] - LN['RUD_SLANT'] * y
inb = lambda v, a, b: (v > a) & (v < b)
INF = np.full(len(x), 9.0)
wing_ = np.isin(lab, (WING, FUS)) & inb(y, 1.75, 2.2)
sd = INF.copy()
sd = np.where(wing_ & inb(x, LN['FLAP_X0'], LN['FLAP_X1']), np.minimum(sd, np.abs(z - fz_) / np.hypot(1, LN['FLAP_SLANT'])), sd)
sd = np.where(wing_ & (z < fz_) & (x > LN['FLAP_X0']), np.minimum(sd, np.abs(x - LN['FLAP_X1'])), sd)
sd = np.where(wing_ & inb(x, LN['LEF_X0'], LN['LEF_X1']), np.minimum(sd, np.abs(z - lz_) / np.hypot(1, LN['LEF_SWEEP'])), sd)
sd = np.where(wing_ & (z > lz_), np.minimum(sd, np.abs(x - OXW)), sd)
fin_ = lab == FIN
sd = np.where(fin_ & inb(y, LN['RUD_Y0'], LN['RUD_Y1']), np.minimum(sd, np.abs(z - zh_) / np.hypot(1, LN['RUD_SLANT'])), sd)
sd = np.where(fin_ & (z < zh_), np.minimum(sd, np.minimum(np.abs(y - LN['RUD_Y0']), np.abs(y - LN['RUD_Y1']))), sd)
brk_ = (lab == FUS) & inb(y, 1.6, 2.2)
sd = np.where(brk_ & inb(x, LN['BRK_X0'], LN['BRK_X1']), np.minimum(sd, np.abs(z - LN['BRK_Z'])), sd)
sd = np.where(brk_ & (z < LN['BRK_Z']), np.minimum(sd, np.minimum(np.abs(x - LN['BRK_X0']), np.abs(x - LN['BRK_X1']))), sd)
sd = np.where(brk_ & (z < LN['BRK_Z']) & inb(x, LN['BRK_X0'], LN['BRK_X1']), np.minimum(sd, np.abs(y - 1.9)), sd)
seam = np.exp(-(sd / 0.0075) ** 2)
col *= (1 - 0.72 * seam)[:, None]; h -= 0.5 * seam

# ---- a few of the airframe's major joints as grooves round the fuselage (no paint of their own): the nose bay's,
# the aft fuselage's and the engine bay's; left off the spine's top, which has its panels
frames = np.zeros(len(x))
for zj in (4.8, -3.85, -5.2):
    frames = np.maximum(frames, np.exp(-((z - zj) / 0.006) ** 2))
frames *= (lab == FUS) & ~((ny > 0.45) & (x < 0.62) & (z < 1.6))
h -= 0.8 * frames; col *= (1 - 0.06 * frames)[:, None]

# ---- stencils on the sides, low-vis (a dark grey, no colours): RESCUE with an arrow up to the canopy's jettison
# door, on the side just below the canopy's sill; the ejection seat's warning triangle (point down, an outline) under
# the sill at the canopy's back; drawn at 2 mm a pixel, laid on each side reading front to back
from PIL import ImageDraw, ImageFont
INK = (66, 70, 74, 255)
def stencil_rescue():
    im = Image.new('RGBA', (96, 26), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    f = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 17)
    d.text((22, 3), 'RESCUE', font=f, fill=INK)
    d.polygon([(9, 1), (17, 10), (12, 10), (12, 24), (6, 24), (6, 10), (1, 10)], fill=INK)
    return np.asarray(im).astype(float)
def stencil_triangle():
    im = Image.new('RGBA', (44, 40), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    d.polygon([(2, 2), (42, 2), (22, 37)], fill=INK); d.polygon([(8, 5), (36, 5), (22, 29)], fill=(0, 0, 0, 0))
    return np.asarray(im).astype(float)
PX = 0.002
for img, zc, yc in ((stencil_rescue(), 3.2, 2.33), (stencil_triangle(), 2.75, 2.36)):
    Hh, Ww = img.shape[:2]
    for sx in (1, -1):
        sel = (lab == FUS) & (pos[:, 0] * sx > 0.2) & (nrm[:, 0] * sx > 0.45) & (np.abs(z - zc) < Ww * PX) & (np.abs(y - yc) < Hh * PX)
        u = (sx * (zc - z[sel])) / PX + Ww / 2 - 0.5; v = (yc - y[sel]) / PX + Hh / 2 - 0.5
        smp = np.stack([ndi.map_coordinates(img[..., k], [v, u], order=1, cval=0) for k in range(4)], 1)
        al = (smp[:, 3:] / 255) * 0.85
        col[sel] = col[sel] * (1 - al) + smp[:, :3] * al
        mr[sel] = mr[sel] * (1 - al) + np.array([0., 150, 0]) * al     # (flat paint)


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
print('painted', len(col), 'texels;', len(panels), 'panels; receptacle marking', int((mark > 0.5).sum()), 'texels')
