"""The F-16's paint (the low-poly pack model, tools/model/f16_pack.py): a three-tone grey, dark on top, medium
on the sides, light underneath (after a reference drawing), a dark metal nozzle, and the drawing's panel lines: thin, faintly darker, and grooves in f16n_normal.png (written
beside the paint).

  python3 -I tools/paint/f16n_paint.py public/models/jets/f16n.gltf.json public/models/jets/f16n_paint.jpg

Painted in 3D: every airframe triangle is rasterised into its UV square with its position and normal, and each texel
takes its colour from where it sits (the atlas is shared by both sides in places, so the paint only ever looks at |x|).
The moving surfaces' outlines come from the same lines the rig cuts along (src/f16new.js F16N_LINES: keep both in step).
"""
import base64, json, sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

SIZE = 2048
# (src/f16new.js F16N_LINES)
L = dict(LE0=1.464, LE_SWEEP=0.857, TE=-3.52, LEF0=0.552, LEF_SWEEP=0.731, LEF_X0=1.37, LEF_X1=4.51,
         FLAP0=-2.570, FLAP_SLANT=0.1618, FLAP_X0=1.36, FLAP_X1=3.46, RUD0=-3.679, RUD_SLANT=0.6925, RUD_Y0=3.02, RUD_Y1=4.92,
         BRK_Z=-6.02, BRK_X0=0.66, BRK_X1=1.08)
NOZ_Y, NOZ_Z = 1.88, -6.2

j = json.load(open(sys.argv[1])); B = base64.b64decode(j['buffers'][0]['uri'].split(',')[1])
def acc(k):
    a = j['accessors'][k]; bv = j['bufferViews'][a['bufferView']]; nc = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3}[a['type']]
    r = np.frombuffer(B, {5126: np.float32, 5125: np.uint32}[a['componentType']], a['count'] * nc, bv['byteOffset'])
    return r.reshape(-1, nc) if nc > 1 else r
p = j['meshes'][[m['name'] for m in j['meshes']].index('Airframe')]['primitives'][0]
P = acc(p['attributes']['POSITION']).astype(float); N = acc(p['attributes']['NORMAL']).astype(float)
UV = acc(p['attributes']['TEXCOORD_0']).astype(float); I = acc(p['indices']).reshape(-1, 3)

pos = np.zeros((SIZE, SIZE, 3)); nrm = np.zeros((SIZE, SIZE, 3)); used = np.zeros((SIZE, SIZE), bool)
fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]]); area = np.linalg.norm(fn, axis=1)
for ti in np.argsort(-area):   # (big triangles first: where the atlas is shared, the small ones (details) don't win)
    t = I[ti]; uv = UV[t] * SIZE
    x0, y0 = np.maximum(np.floor(uv.min(0)).astype(int), 0); x1, y1 = np.minimum(np.ceil(uv.max(0)).astype(int), SIZE - 1)
    if x1 < x0 or y1 < y0: continue
    xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + .5, np.arange(y0, y1 + 1) + .5)
    a, b, c = uv; den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
    if abs(den) < 1e-12: continue
    l1 = ((b[1] - c[1]) * (xs - c[0]) + (c[0] - b[0]) * (ys - c[1])) / den; l2 = ((c[1] - a[1]) * (xs - c[0]) + (a[0] - c[0]) * (ys - c[1])) / den; l3 = 1 - l1 - l2
    m = (l1 >= -0.02) & (l2 >= -0.02) & (l3 >= -0.02)
    if not m.any(): continue
    yy, xx = (ys[m] - .5).astype(int), (xs[m] - .5).astype(int)
    keep = ~used[yy, xx]; yy, xx = yy[keep], xx[keep]
    w = np.c_[l1[m][keep], l2[m][keep], l3[m][keep]]
    pos[yy, xx] = w @ P[t]; nn = w @ N[t]; nrm[yy, xx] = nn / (np.linalg.norm(nn, axis=1, keepdims=True) + 1e-9); used[yy, xx] = True

x, y, z = np.abs(pos[..., 0]), pos[..., 1], pos[..., 2]; ny = nrm[..., 1]
def ss(e0, e1, v):
    t = np.clip((v - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t)
# the three-tone scheme and the panel lines, both taken from a reference drawing (tools/paint/ref/f16_3tone.png: top,
# underside and side views): each texel looks itself up in the view its surface faces (top, bottom or side, blended
# across the turn of the skin). The drawing's fields are snapped to the three tones (FS 36118 on top, FS 36270 on the
# sides, the radome and the fin, FS 36375 underneath); its lines (1-2 px, darker than the paint either side of them)
# are the panel lines. Its national insignia is left out.
TONES = np.array([[78, 84, 89], [128, 133, 137], [168, 172, 175]], float)   # (FS 36118, 36270, 36375, sRGB)
ref = np.asarray(Image.open(__file__.rsplit('/', 1)[0] + '/ref/f16_3tone.png').convert('RGBA')).astype(float)
inside = ndi.minimum_filter(ref[..., 3] > 200, 5)
lum = ref[..., :3].mean(-1)
nb = lambda dy, dx: np.roll(lum, (dy, dx), (0, 1))
thin = np.maximum.reduce([np.minimum(nb(0, d), nb(0, -d)) for d in (1, 2)] + [np.minimum(nb(d, 0), nb(-d, 0)) for d in (1, 2)]) - lum
rline = np.clip((thin - 4) / 14, 0, 1) * inside
for cy, cx, rr in ((175, 465, 10),):   # (the side view's insignia)
    yy, xx = np.ogrid[:lum.shape[0], :lum.shape[1]]; rline[(yy - cy) ** 2 + (xx - cx) ** 2 < rr * rr] = 0
# (the drawing is ~3 cm a pixel, so its lines sampled as they are come out ~6 cm wide and drawn-on: instead each texel
# takes its distance to the nearest line centre (a line pixel darker than its neighbours across it) and only the
# ~1.5 cm nearest a centre darkens, faintly, like the F-5's panel lines)
isl = rline > 0.35
ctr = isl & (((lum <= nb(0, 1)) & (lum <= nb(0, -1))) | ((lum <= nb(1, 0)) & (lum <= nb(-1, 0))))
ldist = ndi.distance_transform_edt(~ctr)
clean = ndi.median_filter(lum, 5)
# (the drawing's own fills, not its legend's swatches: ~75 on top, ~134-171 medium, ~211 underneath)
cut1, cut2 = 105, 190
rtone = np.where(clean < cut1, 0, np.where(clean < cut2, 1, 2)).astype(float)
# (each view's box in the drawing, mapped onto the airframe's own extents: span 4.678, nose 7.5 to tail -7.531, y 0.588 to 5.16)
TOP, BOT, SIDE = (287, 774, 17, 332), (267, 754, 284, 599), (63, 243, 1, 594)
XS, Z0, Z1, Y0, Y1 = 4.678, 7.5, -7.531, 0.588, 5.16
def look(img, rows, cols):
    return ndi.map_coordinates(img, [rows.ravel(), cols.ravel()], order=1, mode='nearest').reshape(rows.shape)
def view(box, X, Z=None, Y=None, kind='top'):
    y0, y1, x0, x1 = box
    if kind == 'side': r, c = y0 + (Y1 - Y) / (Y1 - Y0) * (y1 - y0), x0 + (Z0 - Z) / (Z0 - Z1) * (x1 - x0)
    else:
        c = x0 + (X + XS) / (2 * XS) * (x1 - x0)
        r = y0 + ((Z0 - Z) if kind == 'top' else (Z - Z1)) / (Z0 - Z1) * (y1 - y0)
    return look(rtone, r, c), np.clip(1 - look(ldist, r, c) / 0.42, 0, 1)
nx = np.abs(nrm[..., 0])
ws = ss(0.35, 0.75, nx) * (1 - ss(0.55, 0.85, np.abs(ny))); wt = (1 - ws) * ss(-0.15, 0.15, ny); wb = 1 - ws - wt
tT, lT = view(TOP, x, z, kind='top'); tT2, lT2 = view(TOP, -x, z, kind='top')
tB, lB = view(BOT, x, z, kind='bot'); tB2, lB2 = view(BOT, -x, z, kind='bot')
tS, lS = view(SIDE, x, z, y, kind='side')
tone_i = wt * np.minimum(tT, tT2) + wb * np.maximum(tB, tB2) + ws * tS
col = TONES[0] + (TONES[1] - TONES[0]) * np.clip(tone_i, 0, 1)[..., None] + (TONES[2] - TONES[1]) * np.clip(tone_i - 1, 0, 1)[..., None]
refl = wt * np.maximum(lT, lT2) + wb * np.maximum(lB, lB2) + ws * lS
# the nozzle and its petals: dark burnt metal
r = np.hypot(pos[..., 0], y - NOZ_Y); noz = ss(NOZ_Z + 0.05, NOZ_Z - 0.05, z) * (r < 0.62)
col = col * (1 - noz[..., None]) + noz[..., None] * np.array([74, 70, 66])
# exhaust staining just ahead of the nozzle
stain = ss(-5.2, -6.2, z) * (1 - noz) * (r < 0.9)
col *= (1 - 0.18 * stain)[..., None]
groove = refl * (1 - noz)
col *= (1 - 0.12 * groove)[..., None]

# panel lines: a dark line where a texel lies within w of a cut (signed distance f), inside a region
line = np.zeros((SIZE, SIZE))
def cut(f, region, w=0.008, k=0.22):
    global line
    line = np.maximum(line, k * region * np.clip(1 - np.abs(f) / w, 0, 1))
wing = (y > 1.8) & (y < 2.2) & (x > 1.3)
# leading-edge flaps: the hinge line, and the flap's inner end
cut(z - (L['LEF0'] - L['LEF_SWEEP'] * x), wing & (x > L['LEF_X0']) & (x < L['LEF_X1']))
cut(x - L['LEF_X0'] - 0.01, wing & (z > L['LEF0'] - L['LEF_SWEEP'] * x) & (z < L['LE0'] - L['LE_SWEEP'] * x + 0.05))
# flaperons: the hinge line, both ends
fz = L['FLAP0'] - L['FLAP_SLANT'] * x
cut(z - fz, wing & (x > L['FLAP_X0']) & (x < L['FLAP_X1']))
for X in (L['FLAP_X0'] + 0.01, L['FLAP_X1']): cut(x - X, wing & (z < fz) & (z > L['TE'] - 0.05))
# rudder: the hinge, its foot and top
fin = (x < 0.2) & (y > 2.95)
rz = L['RUD0'] - L['RUD_SLANT'] * y
cut(z - rz, fin & (y > L['RUD_Y0']) & (y < L['RUD_Y1']))
for Y in (L['RUD_Y0'], L['RUD_Y1']): cut(y - Y, fin & (z < rz + 0.02) & (z > rz - 0.9))
# speedbrakes: across the strake ends
cut(z - L['BRK_Z'], (x > L['BRK_X0']) & (x < L['BRK_X1']) & (y > 1.6) & (y < 2.2))
col *= (1 - 0.6 * line)[..., None]
col = np.clip(col, 0, 255)
# the normal map (f16_normal.png): the panel lines as shallow grooves, so they catch the light like the F-5's (glTF's
# convention: +X along u, +Y up the image)
h = -np.maximum(groove, line / 0.22) * used
h = ndi.gaussian_filter(h, 0.7)
gx, gy = np.gradient(h, axis=1), np.gradient(h, axis=0)
nm = np.dstack([-1.5 * gx, 1.5 * gy, np.ones_like(h)]); nm /= np.linalg.norm(nm, axis=2, keepdims=True)
nm = np.where(used[..., None], nm, [0, 0, 1])
Image.fromarray(np.round((nm * 0.5 + 0.5) * 255).astype(np.uint8)).save(sys.argv[2].rsplit('/', 1)[0] + '/f16n_normal.png', optimize=True)
# unused texels: the nearest paint (no seams at island edges under mipmapping)
_, (iy, ix) = ndi.distance_transform_edt(~used, return_indices=True)
col = col[iy, ix]
Image.fromarray(col.astype(np.uint8)).save(sys.argv[2], quality=92)
print('painted', used.mean().round(3), 'of the atlas ->', sys.argv[2])
