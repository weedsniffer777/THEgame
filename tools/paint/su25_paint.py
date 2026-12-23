"""The Su-25's skin (its painted pieces share one layout, tools/model/su25_pack.py): the three-colour camouflage of a
reference drawing (kept out of git in tools/paint/ref/su25_ref.webp: a plan and both side views), green, brown and
near-black over a pale blue underside, matt and weathered.

The drawing's three views are sorted into paints, its ink lines and markings dropped and the fields' edges smoothed; each
texel knows its place on the airframe and which way it faces, so it looks its paint up in the plan (what faces up), in the
side view of its side (what faces sideways, the wavy edge of the blue with it), or is blue (what faces down). On top: the
green radio-transparent caps, red stars and the number, panel and frame lines with rivets beside them (and a slight groove
in the normal map), soft shadowing worked out by casting rays, grime, streaks and soot, a little faded paint.

  python3 tools/paint/su25_paint.py originals/models/jets/      (needs scipy, embreex)
"""
import sys, os, json, base64
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

out = sys.argv[1].rstrip('/') + '/'; HERE = os.path.dirname(os.path.abspath(__file__)) + '/'
N = 3072
rng = np.random.default_rng(25)
j = json.load(open(out + 'su25.gltf.json')); B = base64.b64decode(j['buffers'][0]['uri'].split(',')[1])
def acc(k):
    a = j['accessors'][k]; bv = j['bufferViews'][a['bufferView']]; nc = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3}[a['type']]; dt = {5126: np.float32, 5125: np.uint32, 5123: np.uint16}[a['componentType']]
    r = np.frombuffer(B, dt, a['count'] * nc, bv.get('byteOffset', 0) + a.get('byteOffset', 0)); return (r.reshape(-1, nc) if nc > 1 else r).astype(float if dt == np.float32 else np.int64)
P, NV, UV, I, G, names = [], [], [], [], [], []; b = 0
for m in j['meshes']:
    p = m['primitives'][0]
    if p['material'] != 0: continue
    q = acc(p['attributes']['POSITION']); i = acc(p['indices']).reshape(-1, 3); P.append(q); NV.append(acc(p['attributes']['NORMAL'])); UV.append(acc(p['attributes']['TEXCOORD_0'])); I.append(i + b); G += [len(names)] * len(i); names.append(m['name']); b += len(q)
P, NV, UV, I, G = np.concatenate(P), np.concatenate(NV), np.concatenate(UV), np.concatenate(I), np.array(G)
fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]]); fa = np.linalg.norm(fn, axis=1); fn /= fa[:, None] + 1e-12


def ss(e0, e1, v):
    t = np.clip((v - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t)


# ---- the layout: per texel its triangle, its place and facing
tri = -np.ones((N, N), np.int64); pos_ = np.zeros((N, N, 3)); nv_ = np.zeros((N, N, 3))
def raster(uv, eps=0.02):
    x0, y0 = np.maximum(np.floor(uv.min(0)).astype(int), 0); x1, y1 = np.minimum(np.ceil(uv.max(0)).astype(int), N - 1)
    xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + .5, np.arange(y0, y1 + 1) + .5); a, b_, c = uv; den = (b_[1] - c[1]) * (a[0] - c[0]) + (c[0] - b_[0]) * (a[1] - c[1])
    if abs(den) < 1e-12: return None
    l1 = ((b_[1] - c[1]) * (xs - c[0]) + (c[0] - b_[0]) * (ys - c[1])) / den; l2 = ((c[1] - a[1]) * (xs - c[0]) + (a[0] - c[0]) * (ys - c[1])) / den; l3 = 1 - l1 - l2
    m = (l1 >= -eps) & (l2 >= -eps) & (l3 >= -eps); return (ys[m] - .5).astype(int), (xs[m] - .5).astype(int), np.c_[l1[m], l2[m], l3[m]]
for ti in np.argsort(-fa):
    r = raster(UV[I[ti]] * N)
    if r is None: continue
    yy, xx, l = r; kp = tri[yy, xx] < 0; tri[yy[kp], xx[kp]] = ti; pos_[yy[kp], xx[kp]] = l[kp] @ P[I[ti]]; nv_[yy[kp], xx[kp]] = l[kp] @ NV[I[ti]]
used = tri >= 0; ty, tx = np.nonzero(used); T = tri[ty, tx]; pos = pos_[ty, tx]; nrm = fn[T]; sm = nv_[ty, tx]; sm /= np.linalg.norm(sm, axis=1, keepdims=True) + 1e-9
px, py, pz = pos.T; ax_ = np.abs(px); part = np.array(names)[G[T]]
is_ = lambda *k: np.isin(np.char.rstrip(np.char.rstrip(part.astype(str), 'LR'), '12345'), k)
FIN = is_('Rudder') | ((ax_ < 0.42) & (py > 2.72) & (pz < -2.9)); PYL = is_('Pylon'); POD = (ax_ > 6.44) | is_('BrakeUp', 'BrakeLo'); STAB = is_('Tail', 'Elev')
WING = ~FIN & ~PYL & ~STAB & (ax_ > 1.3); BODY = ~(FIN | PYL | POD | STAB | WING)
print('texels', len(T))
def noise3(q, scale, seed):
    r = np.random.default_rng(seed).random((48, 48, 48)); return ndi.map_coordinates(r, ((q / scale) + 20).T, order=1, mode='wrap') - 0.5

# ---- the drawing sorted into paints
im = np.asarray(Image.open(HERE + 'ref/su25_ref.webp').convert('RGB')).astype(float)
KEY = np.array([(63, 82, 68), (125, 90, 58), (47, 42, 40), (191, 234, 245), (20, 120, 30), (225, 35, 35), (255, 255, 255)], float)   # green, brown, black, blue; caps, red, white
lab = ((im[:, :, None] - KEY) ** 2).sum(-1).argmin(-1); lab[(np.abs(im - KEY[lab]).max(-1) > 45)] = 9
lab[(lab == 2) & ~ndi.binary_dilation(ndi.binary_opening(lab == 2, np.ones((4, 4))), np.ones((3, 3)))] = 9   # (black only where it's a field, not a line of ink)
def fields(box):   # each paint's share round every pixel of a view, the unknown (lines, markings, glass) filled from around it
    x0, y0, x1, y1 = box; L = lab[y0:y1, x0:x1]; M = np.stack([ndi.binary_opening(L == k, np.ones((2, 2))).astype(float) for k in range(4)])
    S = sum(w * np.stack([ndi.gaussian_filter(m, s) for m in M]) for s, w in ((2.2, 1), (6, 0.12), (16, 0.004), (45, 1e-5))); return S / (S.sum(0) + 1e-12)
def at(F, box, u, v): return np.stack([ndi.map_coordinates(f, (v - box[1] - 0.5, u - box[0] - 0.5), order=1, mode='nearest') for f in F])
for y0, y1 in ((615, 822), (10, 217)):   # (the two side views: small specks of anything else inside the blue are stencils and small panels)
    w_ = lab[y0:y1]; cc, n_ = ndi.label(w_ != 3); sz = ndi.sum_labels(np.ones_like(cc), cc, np.arange(n_ + 1)); w_[(sz[cc] < 2600) & (cc > 0)] = 3
VP, VL, VR = (520, 70, 1195, 775), (10, 615, 715, 825), (10, 10, 715, 225)
wob = np.stack([noise3(pos, 0.35, 90), noise3(pos, 0.35, 91), noise3(pos, 0.35, 92)], 1) * 0.10; q = pos + wob   # (the edges a little uneven, as sprayed)
top = at(fields(VP), VP, 855.2 - 45.64 * q[:, 0], 424.2 - 44.14 * q[:, 2])
side = np.where(px > 0, at(fields(VL), VL, 358.8 - 45.29 * q[:, 2], 859.2 - 44.45 * q[:, 1]), at(fields(VR), VR, 368.9 + 45.26 * q[:, 2], 253.5 - 44.58 * q[:, 1]))
top[3] = 0; top /= top.sum(0) + 1e-9
blue = np.array([0, 0, 0, 1.])[:, None]
flat = ss(0.55, 0.85, np.abs(sm[:, 1]))
qz = np.where(BODY & (ax_ < 0.62) & (pz > 1.4), np.maximum(q[:, 2], 2.68), q[:, 2])   # (the fuselage beside the intake: the paint just ahead of it, not the intake's)
side2 = np.where(px > 0, at(fields(VL), VL, 358.8 - 45.29 * qz, 859.2 - 44.45 * q[:, 1]), at(fields(VR), VR, 368.9 + 45.26 * qz, 253.5 - 44.58 * q[:, 1]))
side = np.where(qz != q[:, 2], side2, side)
s = side * (1 - flat) + np.where(sm[:, 1] > 0, top, blue) * flat
thin = WING | STAB; s = np.where(thin, np.where((sm[:, 1] > -0.05), top, blue), s)
# (under the wing the side views are full of wing, stores and pylons: there the edge of the blue is drawn straight on)
hid = BODY & (pz > -3.4) & (pz < 2.2) & (py < 2.75) & (ax_ > 0.62); s = np.where(hid & (flat < 0.5), np.where(py < 1.45 + 0.08 * np.sin(pz * 2.1 + px) + wob[:, 0], blue, top), s)
s = np.where(PYL | is_('MainDoor', 'BayDoor', 'NoseDoor', 'NoseBay'), blue, np.where(POD, np.where(sm[:, 1] > -0.25, top, blue), s))
s = np.where(FIN, at(fields(VL), VL, 358.8 - 45.29 * q[:, 2], 859.2 - 44.45 * q[:, 1]) * (px > 0) + at(fields(VR), VR, 368.9 + 45.26 * q[:, 2], 253.5 - 44.58 * q[:, 1]) * (px <= 0), s); s[3] = np.where(FIN, 0, s[3])
o = np.sort(s, axis=0); w = np.clip((s - np.where(s >= o[-1], o[-2], o[-1])) * 9 + 0.5, 0, 1); w /= w.sum(0) + 1e-9   # (hard edges, a texel or two soft)
PAINT = np.array([(70, 82, 62), (108, 85, 62), (50, 48, 45), (126, 152, 166)], float); CAP = np.array([44, 84, 60.])
col = (w[:, :, None] * PAINT[:, None]).sum(0); under = w[3]
cap = np.maximum.reduce([FIN * ss(5.05, 5.08, py - 0.04 * (pz + 5.5)), (ax_ > 6.44) * ss(-0.92, -0.89, pz), BODY * ss(-7.40, -7.43, pz), (np.hypot((pz + 1.54) / 0.27, px / 0.12) < 1) * (sm[:, 1] > 0.6) * BODY * 1.0])
col += (CAP - col) * cap[:, None]

# (the exhausts' insides: burnt metal)
burnt = BODY & (pz < -3.0) & (np.hypot(ax_ - 0.76, py - 1.6) < 0.5) & (((ax_ - 0.76) * sm[:, 0] * np.sign(px) + (py - 1.6) * sm[:, 1]) < -0.02)

# ---- lines: the frames round the fuselage, stringers, the wings' and tail's panels; rivets beside them
line, rivet = np.zeros(len(T)), np.zeros(len(T))
def ln(d, on, along=None, w_=0.0045, k=1.0):   # d: metres from the line; along: metres along it, for its rivets either side
    global line, rivet
    line = np.maximum(line, on * k * np.clip(1.3 - np.abs(d) / w_, 0, 1))
    if along is not None: a = (along / 0.045) % 1; rivet = np.maximum(rivet, on * np.clip(1.25 - np.hypot((np.abs(d) - 0.024), (a - 0.5) * 0.045) / 0.0052, 0, 1))
girth = np.where(np.abs(sm[:, 1]) > 0.7, px, py)
FR = (6.35, 5.62, 4.95, 4.3, 3.1, 2.35, 1.72, 1.05, 0.3, -0.45, -1.2, -1.95, -2.7, -3.4, -4.15, -4.9, -5.6, -6.3, -6.95)
for z in FR: ln(pz - z, BODY, girth)
for y, z0, z1 in ((1.98, -3.6, 2.3), (1.32, -3.4, 5.4), (2.42, -6.6, -3.6), (0.98, 0.2, 5.2)): ln(py - y, BODY & (np.abs(sm[:, 0]) > 0.6) & (pz > z0) & (pz < z1), pz)
for x, z0, z1 in ((0.0, -6.6, -1.3), (0.34, -3.4, 1.9), (0.0, 0.2, 1.9), (0.9, -3.4, 1.9)): ln(ax_ - x, BODY & (np.abs(sm[:, 1]) > 0.7) & (pz > z0) & (pz < z1), pz)
def rect(u, v, on, x0, x1, y0, y1):   # an access panel: its outline and rivets inside it
    d = np.maximum(np.maximum(x0 - u, u - x1), np.maximum(y0 - v, v - y1)); ln(d, on & (np.abs(d) < 0.05), np.where(np.minimum(np.abs(u - x0), np.abs(u - x1)) < np.minimum(np.abs(v - y0), np.abs(v - y1)), v, u)); return on * (d < 0)
sh = np.zeros(len(T)); r2 = np.random.default_rng(4); UPB, DNB, SDB = BODY & (sm[:, 1] > 0.6), BODY & (sm[:, 1] < -0.6), BODY & (np.abs(sm[:, 0]) > 0.6)
for x0, x1, z0, z1 in ((-0.26, 0.26, 1.15, 1.6), (0.45, 0.8, 0.5, 0.95), (-0.8, -0.45, 0.5, 0.95), (0.42, 0.85, -1.05, -0.6), (-0.85, -0.42, -1.05, -0.6), (0.5, 0.85, -2.5, -2.1), (-0.85, -0.5, -2.5, -2.1), (-0.2, 0.2, -2.55, -2.1), (-0.22, 0.22, 5.1, 5.5), (0.45, 0.95, -3.2, -2.8), (-0.95, -0.45, -3.2, -2.8)): sh += rect(px, pz, UPB, x0, x1, z0, z1) * r2.uniform(-1, 1)
for x0, x1, z0, z1 in ((-0.3, 0.3, 4.4, 4.85), (-0.25, 0.25, 0.45, 0.95), (0.4, 0.85, -2.5, -2.05), (-0.85, -0.4, -2.5, -2.05), (0.45, 0.9, -3.25, -2.8), (-0.9, -0.45, -3.25, -2.8), (-0.24, 0.24, -4.05, -3.55), (-0.2, 0.2, -5.4, -5.0)): sh += rect(px, pz, DNB, x0, x1, z0, z1) * r2.uniform(-1, 1)
for z0, z1, y0, y1 in ((4.4, 4.85, 1.02, 1.28), (3.2, 3.65, 1.0, 1.26), (2.45, 2.95, 1.1, 1.6), (-4.8, -4.25, 2.05, 2.36), (-5.5, -5.0, 2.1, 2.4), (5.05, 5.5, 1.4, 1.75)): sh += rect(pz, py, SDB, z0, z1, y0, y1) * r2.uniform(-1, 1)
W2 = WING & ~POD & ~is_('FlapIn', 'FlapOut', 'Aileron')
le = 0.62 - (ax_ - 1.3) * 0.335   # (the wing's front spar line: the leading edge's sweep, from the modelled planform)
for x in (1.9, 2.55, 3.25, 3.95, 4.62, 5.3, 5.95): ln(ax_ - x, W2, pz)
for k, off in ((1, 0.0), (0, -0.62)): ln(pz - (le + off), W2, ax_)
ln(pz + 1.28, W2, ax_)
for x0, x1, z0, z1 in ((2.05, 2.4, -1.15, -0.85), (3.4, 3.8, -1.18, -0.92), (4.75, 5.15, -1.2, -0.98), (2.7, 3.1, -0.55, -0.2)): sh += rect(ax_, pz, W2, x0, x1, z0, z1) * np.where(px * sm[:, 1] > 0, 0.7, -0.6)
for x in (0.75, 1.3, 1.85, 2.2): ln(ax_ - x, STAB, pz)
for y in (3.3, 3.85, 4.4): ln(py - y - 0.03 * (pz + 5), FIN, pz)
ln(pz + 4.55 + 0.62 * (py - 3), FIN & (py < 4.6), py)
ln(py - 1.9 + 0.0, PYL, pz, k=0.5)
# (the moving surfaces' ribs)
for x in (1.55, 2.0, 2.45, 3.2, 3.6, 4.0, 4.9, 5.4, 5.9): ln(ax_ - x, is_('FlapIn', 'FlapOut', 'Aileron'), pz, k=0.6)
sh = np.clip(sh, -1, 1)
# (each panel between the lines its own very slight shade and tint)
dg = np.digitize; sgn = (px > 0).astype(int); udn = (sm[:, 1] > 0).astype(int); lat = np.where(np.abs(sm[:, 1]) > 0.7, dg(ax_, (0.34, 0.9)) + 3 * udn, 6 + dg(py, (0.98, 1.32, 1.98, 2.42)))
cell = np.where(BODY, 100 * dg(pz, sorted(FR)) + 10 * sgn + lat * 1000, np.where(FIN, 7 + 50 * dg(py - 0.03 * (pz + 5), (3.3, 3.85, 4.4)) + 9 * (pz + 4.55 + 0.62 * (py - 3) > 0),
    np.where(STAB, 11 + 60 * dg(ax_, (0.75, 1.3, 1.85, 2.2)), 13 + 70 * dg(ax_, (1.9, 2.55, 3.25, 3.95, 4.62, 5.3, 5.95)) + 900 * dg(pz - le, (-0.62, 0))) + 5 * sgn + 3 * udn)).astype(np.int64) + G[T] * 7919
tb = np.random.default_rng(77).normal(0, 1, (4001, 2)).clip(-1.8, 1.8); shade, tint = tb[cell % 4001].T

# ---- markings: the stars (white edged) and the number
def poly(u, v, pts, res=300):   # coverage of a shape drawn in metres about 0
    R = 1.0; img = Image.new('L', (int(2 * R * res),) * 2, 0); ImageDraw.Draw(img).polygon([((a + R) * res, (R - b_) * res) for a, b_ in pts], fill=255)
    return ndi.map_coordinates(ndi.gaussian_filter(np.asarray(img, float) / 255, 0.9), ((R - v) * res - .5, (u + R) * res - .5), order=1, mode='constant')
star = lambda r: [(np.sin(k * np.pi / 5) * r * (1 if k % 2 == 0 else 0.382), np.cos(k * np.pi / 5) * r * (1 if k % 2 == 0 else 0.382)) for k in range(10)]
RED, WHITE = np.array([158, 36, 30.]), np.array([196, 194, 186.]); mark = np.zeros(len(T))
def stamp(cov, c):
    global col, mark
    col += (c - col) * cov[:, None]; mark = np.maximum(mark, cov)
for u, v, on, r in ((-px * 0 + (ax_ - 4.9), pz + 1.02, thin & WING, 0.40), ((pz + 5.12), py - 3.98, FIN, 0.31)):
    for k, c in ((1.0, WHITE), (0.80, RED)): stamp(poly(u, v, star(r * k)) * on, c)
def strokes(lines_, w_):
    res = 300; img = Image.new('L', (600, 600), 0); d = ImageDraw.Draw(img)
    for L_ in lines_:
        p = [((a + 1) * res, (1 - b_) * res) for a, b_ in L_]; d.line(p, fill=255, width=int(w_ * res), joint='curve')
        for a, b_ in p: r = w_ * res / 2 - 0.5; d.ellipse([a - r, b_ - r, a + r, b_ + r], fill=255)
    return ndi.gaussian_filter(np.asarray(img, float) / 255, 0.9)
FIVE = [[(-0.05, 0.25), (-0.30, 0.25), (-0.30, 0.05), (-0.11, 0.05), (-0.05, -0.01), (-0.05, -0.19), (-0.11, -0.25), (-0.25, -0.25), (-0.31, -0.19)]]
NINE = [[(0.32, 0.04), (0.13, 0.04), (0.07, 0.10), (0.07, 0.19), (0.13, 0.25), (0.26, 0.25), (0.32, 0.19), (0.32, -0.19), (0.26, -0.25), (0.12, -0.25), (0.06, -0.19)]]
for w_, c in ((0.115, WHITE), (0.078, RED)):
    im_ = strokes(FIVE + NINE, w_); u = np.where(px > 0, 3.98 - pz, pz - 3.95); v = py - 1.57
    stamp(ndi.map_coordinates(im_, ((1 - v) * 300 - .5, (u + 1) * 300 - .5), order=1, mode='constant') * (BODY & (np.abs(nrm[:, 0]) > 0.35)), c)

# ---- soft shadowing: rays out from the skin (the gear up, the doors shut), at a quarter of the resolution
from embreex import rtcore_scene as rs
from embreex.mesh_construction import TriangleMesh
sc = rs.EmbreeScene(); TriangleMesh(sc, P[I].astype(np.float32)); q4 = np.zeros((N, N), bool); q4[2::4, 2::4] = True; pick = np.nonzero(q4[ty, tx])[0]
h = rng.normal(0, 1, (24, 3)); h /= np.linalg.norm(h, axis=1, keepdims=True); hit = np.zeros(len(pick)); O = (pos[pick] + nrm[pick] * 0.012).astype(np.float32)
for k in h:
    d = nrm[pick] * 1.02 + k; d /= np.linalg.norm(d, axis=1, keepdims=True); r = sc.run(O, d.astype(np.float32), query='DISTANCE'); hit += np.clip(1 - np.asarray(r) / 1.6, 0, 1)
a4 = np.full((N // 4, N // 4), np.nan); a4[ty[pick] // 4, tx[pick] // 4] = hit / len(h); ok = ~np.isnan(a4); _, (iy, ix) = ndi.distance_transform_edt(~ok, return_indices=True); a4 = ndi.gaussian_filter(a4[iy, ix], 1.2)
ao = np.clip(ndi.map_coordinates(a4, (ty / 4 - 0.4, tx / 4 - 0.4), order=1, mode='nearest'), 0, 1); print('shadowing', ao.mean().round(3))

# ---- wear and finish: matt
def tex(name, tile):
    a = np.asarray(Image.open(HERE + 'tex/' + name).convert('L'), float); a = (a - a.mean()) / (a.std() + 1e-6); h_, w_ = a.shape
    u, w2 = np.where(np.abs(nrm[:, 1]) > 0.6, px, py) / tile, pz / tile; return np.clip(ndi.map_coordinates(a, ((w2 % 1) * h_, (u % 1) * w_), order=1, mode='wrap'), -2, 2)
smudge, grime = tex('imperfections008.jpg', 2.4), tex('imperfections003.jpg', 1.7)
big = noise3(pos, 0.7, 5) + 0.5 * noise3(pos, 0.28, 6); fine = noise3(pos, 0.05, 13); longs = noise3(pos * [1, 1, 0.07], 0.06, 8) + 0.6 * noise3(pos * [1, 1, 0.05], 0.15, 12); wide = ss(-0.12, 0.22, noise3(pos, 1.5, 14))
down = noise3(pos * [1, 0.08, 1], 0.07, 15) * (np.abs(sm[:, 0]) > 0.5) * ~FIN   # (rain streaks down the sides)
fade = ss(0.2, 0.9, sm[:, 1]) * np.clip(0.5 + big, 0, 1) * (1 - under)   # (what faces the sun is bleached)
lum = col.mean(1, keepdims=True); col += ((lum * 0.35 + col * 0.65) * 1.10 + 5 - col) * (0.55 * fade)[:, None]
col *= (1 + 0.075 * big + 0.05 * fine + 0.07 * sh + 0.05 * down + wide * (0.12 * longs + 0.02 * smudge - 0.03 * np.clip(grime, 0, None)))[:, None]
# (grime, most of all underneath: running aft from every frame and seam, wide smears down the belly behind the wheels'
# bays and the engines, a general film thicker toward the middle)
back = np.min([np.where(z - pz > 0, z - pz, 9) for z in FR], axis=0); wback = np.min([np.where(v > 0, v, 9) for v in (le - pz, le - 0.62 - pz, -1.28 - pz)], axis=0); back = np.where(WING, wback, np.where(BODY, back, 9))
comb = np.clip(noise3(pos * [1, 1, 0.15] + 3, 0.045, 41) + 0.7 * noise3(pos * [1, 1, 0.2], 0.13, 42) + 0.05, 0, 0.6) / 0.6
low = ss(0.25, -0.35, sm[:, 1]); runs = comb * np.exp(-back / 0.34) * (0.25 + 0.75 * low)
smear = lambda x, z0, L_, w_: np.exp(-((ax_ - x) / w_) ** 2) * (pz < z0) * ss(z0, z0 - 0.12, pz) * np.exp(-np.maximum(z0 - pz, 0) / L_)
belly = low * BODY * np.clip(0.6 + 1.1 * longs + 0.5 * big, 0.1, 1.3) * (0.8 * smear(0.78, -0.52, 1.5, 0.26) + 0.55 * smear(0.0, 1.75, 1.6, 0.22) + 0.5 * smear(0.0, -2.0, 2.6, 0.3) + 0.45 * smear(0.8, 0.9, 1.0, 0.2) + 0.12 + 0.10 * np.exp(-(ax_ / 0.6) ** 2))
wlow = low * WING * np.clip(0.4 + longs + 0.6 * big, 0, 1) * sum(np.exp(-((ax_ - x) / 0.07) ** 2) for x in (2.01, 2.96, 3.91, 4.86, 5.815)) * ss(0.4, -0.6, pz) * 0.55
film = np.clip(0.48 * runs + 0.62 * belly + wlow, 0, 0.62); col += (np.array([58, 58, 55.]) - col) * film[:, None]
dirt = under * np.clip(wide * (0.10 + 0.22 * np.clip(longs + 0.15, 0, 1)) * ss(3.5, -1.5, pz) * BODY, 0, 0.2); col += (np.array([92, 88, 78.]) - col) * dirt[:, None]
gd = np.hypot(px - 0.42, (py - 0.99) * 0.9); gz = 5.62 - pz
soot = (gz > -0.35) * np.exp(-(gd / (0.10 + 0.07 * np.clip(gz, 0, 3))) ** 2) * np.exp(-np.maximum(gz, 0) / 1.15) * ss(-0.35, 0.05, gz) * np.clip(0.95 + 1.1 * longs + 0.3 * big, 0.25, 1.25)   # (the gun's: black round the muzzles, blown back along the nose)
soot = np.clip(np.maximum(soot * BODY, 0.5 * ss(-3.2, -4.0, pz) * (ax_ > 0.3) * (ax_ < 1.35) * (py < 2.4) * BODY * (0.8 + longs)), 0, 0.88); col += (np.array([40, 37, 34.]) - col) * soot[:, None]
tk = (1 - under * 0.2) * (1 - 0.7 * mark); col *= (1 + 0.032 * shade * tk)[:, None]; lum = col.mean(1, keepdims=True); col += (lum * np.array([1.012, 1.0, 0.985]) - col) * (np.clip(0.07 + 0.07 * tint, 0, 0.2) * tk)[:, None]   # (panel by panel: a shade up or down, a little colour gone)
col *= (1 - 0.42 * line - 0.20 * rivet)[:, None] * (1 - 0.62 * ao[:, None])
col = np.where(burnt[:, None], np.array([44, 40, 37.]) * (0.85 + 0.3 * (big[:, None] + 0.5)), col)
# (the finish: the green, brown and black a satin coat with some metal in it, so it takes the sun and the sky; the blue
# underneath a soft sheen, hardly any metal; dirt, soot and what the sun has bleached duller)
clean = 1 - np.clip(film * 0.9 + soot + dirt, 0, 1); top_ = (1 - under) * (1 - mark) * ~burnt
rough = 0.74 - 0.30 * top_ * clean - 0.30 * under * (1 - np.clip(film * 0.9 + soot, 0, 1)) - 0.03 * shade * under + 0.05 * big + 0.03 * smudge * wide - 0.05 * mark + 0.06 * fade + 0.05 * dirt; metal = 0.04 + (0.42 * top_ + 0.08 * under) * clean * (1 - 0.35 * fade) * np.clip(1 + 0.35 * big + 0.12 * shade, 0.5, 1.3); col = col * (1 + 0.22 * np.clip(metal - 0.04, 0, 1))[:, None]
def spread(v): a = np.zeros((N, N) + v.shape[1:]); a[ty, tx] = v; return a[iy, ix]
_, (iy, ix) = ndi.distance_transform_edt(~used, return_indices=True)
full = spread(col) + 1.4 * ndi.gaussian_filter(rng.normal(0, 1, (N, N)), 0.7)[..., None]
Image.fromarray(np.clip(full, 0, 255).astype(np.uint8)).save(out + 'su25_paint.jpg', quality=92)
mr = np.zeros((N, N, 3)); mr[..., 1] = np.clip(spread(rough), 0.3, 0.95) * 255; mr[..., 2] = spread(metal) * 255; Image.fromarray(mr.astype(np.uint8)).resize((1024, 1024)).save(out + 'su25_mr.jpg', quality=90)
wave = noise3(pos, 0.16, 61) * 1.1   # (the skin between the frames never quite flat)
h = -ndi.gaussian_filter(spread(line), 0.9) * 2.3 + ndi.gaussian_filter(spread(line), 2.6) * 0.9 - ndi.gaussian_filter(spread(rivet), 0.6) * 0.75 + spread(wave); gy, gx = np.gradient(h); n = np.dstack([-gx, gy, np.ones((N, N))]); n /= np.linalg.norm(n, axis=2, keepdims=True)
Image.fromarray(((n * 0.5 + 0.5) * 255).round().astype(np.uint8)).save(out + 'su25_normal.png', optimize=True)
print('wrote', out)
