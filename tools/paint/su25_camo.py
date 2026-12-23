"""The Su-25's camouflage: its dark top paint turned into a three-colour eastern attack-jet scheme (mid green, dark green,
earth brown) in big hard-edged fields, and the pale blue underside cleaned a little (about half of its dark streaks and
grime lifted). Everything that isn't that top paint or that underside stays as it was (the green caps and hubs, the red
bits, the chips along the edges, the insides, the gear): no new markings.

  python3 tools/paint/su25_camo.py <toned su25_0.png (su25_tone.py's)> originals/models/jets/

Each texel looks up its place on the airframe through the model's own layout, so the fields run on across the seams.
The paint's own shading (panel lines, wear, darker corners) is kept by its brightness against the plain paint's.
"""
import base64, json, sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

src, D = sys.argv[1], sys.argv[2].rstrip('/') + '/'
im = np.asarray(Image.open(src).convert('RGB')).astype(float); H, W = im.shape[:2]
j = json.load(open(D + 'su25.gltf.json')); B = base64.b64decode(j['buffers'][0]['uri'].split(',')[1]); par = {c: i for i, n in enumerate(j['nodes']) for c in n.get('children', [])}


def acc(k):
    a = j['accessors'][k]; bv = j['bufferViews'][a['bufferView']]; nc = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
    dt = np.dtype({5126: np.float32, 5125: np.uint32, 5123: np.uint16}[a['componentType']]); st = bv.get('byteStride') or dt.itemsize * nc
    return np.ndarray((a['count'], nc), dt, B, bv.get('byteOffset', 0) + a.get('byteOffset', 0), (st, dt.itemsize)).astype(float if dt == np.float32 else np.int64)


def mat(n):
    if 'matrix' in n: return np.array(n['matrix']).reshape(4, 4).T
    M = np.eye(4); t = n.get('translation', [0, 0, 0]); x, y, z, w = n.get('rotation', [0, 0, 0, 1]); s = n.get('scale', [1, 1, 1])
    M[:3, :3] = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]) * s
    M[:3, 3] = t; return M


k = next(i for i, n in enumerate(j['nodes']) if n.get('name') == 'Object_4'); M = mat(j['nodes'][k]); q = k
while q in par: q = par[q]; M = mat(j['nodes'][q]) @ M
p = j['meshes'][j['nodes'][k]['mesh']]['primitives'][0]; P = acc(p['attributes']['POSITION']); P = (np.c_[P, np.ones(len(P))] @ M.T)[:, :3] * [-.484, .484, -.484]   # (the game's metres: src/su25.js)
UV = acc(p['attributes']['TEXCOORD_0']) * [W, H]; I = acc(p['indices']).reshape(-1, 3)
pos = np.zeros((H, W, 3)); own = np.zeros((H, W), bool); up = np.zeros((H, W)); fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]]); fa = np.linalg.norm(fn, axis=1); fn /= fa[:, None] + 1e-12
for t in np.argsort(fa):
    a, b, c = UV[I[t]]; lo = np.maximum(np.floor(UV[I[t]].min(0)).astype(int), 0); hi = np.minimum(np.ceil(UV[I[t]].max(0)).astype(int), [W - 1, H - 1]); den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
    if abs(den) < 1e-9 or (hi < lo).any(): continue
    xs, ys = np.meshgrid(np.arange(lo[0], hi[0] + 1) + .5, np.arange(lo[1], hi[1] + 1) + .5)
    l1 = ((b[1] - c[1]) * (xs - c[0]) + (c[0] - b[0]) * (ys - c[1])) / den; l2 = ((c[1] - a[1]) * (xs - c[0]) + (a[0] - c[0]) * (ys - c[1])) / den; m = (l1 >= -.03) & (l2 >= -.03) & (l1 + l2 <= 1.03)
    yy, xx = (ys[m] - .5).astype(int), (xs[m] - .5).astype(int); pos[yy, xx] = np.c_[l1[m], l2[m], 1 - l1[m] - l2[m]] @ P[I[t]]; own[yy, xx] = True; up[yy, xx] = fn[t, 1]
_, (iy, ix) = ndi.distance_transform_edt(~own, return_indices=True); pos = pos[iy, ix]

# ---- what is the top paint: a dark blue-grey (its shades from the corners' near black to the worn lighter ones)
mx, mn = im.max(2), im.min(2); L = im @ [.299, .587, .114]; blue = im[..., 2] - im[..., 0]
core = (L > 30) & (L < 98) & (blue > 3) & (blue < 24) & (im[..., 1] - im[..., 0] < 6.5)
top = ndi.binary_opening(core, iterations=2); top = ndi.binary_closing(np.pad(top, 8), iterations=5)[8:-8, 8:-8]
lab, n = ndi.label(top); sz = ndi.sum(top, lab, range(1, n + 1)); top = np.isin(lab, 1 + np.nonzero(sz > 500)[0])
green, red = (im[..., 1] > im[..., 0] * 1.35) & (im[..., 1] > im[..., 2] * 1.35), (im[..., 0] > im[..., 1] * 1.8) & (im[..., 0] > 90)
pale = L > 112; beige = (im[..., 0] > im[..., 2] + 4) & (L > 70)
keep = ndi.gaussian_filter((green | red | pale | beige).astype(float), 0.6)
topk = np.clip(ndi.gaussian_filter(top.astype(float), 0.7) - keep, 0, 1) * ndi.gaussian_filter((L > 14).astype(float), 1)

# ---- the camouflage: three colours, each texel the one whose slow random field is the highest there
def field(seed, scale):
    r = ndi.gaussian_filter(np.random.default_rng(seed).normal(0, 1, (40, 24, 40)), 1.0, mode='wrap'); r /= r.std()
    return ndi.map_coordinates(r, [((pos[..., a] * w) / scale + o).ravel() for a, w, o in ((0, 1, 17.3), (1, 0.6, 9.1), (2, 0.85, 20.2))], order=3, mode='wrap').reshape(H, W)
F = np.stack([field(11, 0.95) + 0.22, field(23, 0.95) + 0.3, field(37, 0.9) - 0.02], -1) + 0.12 * np.stack([field(s, 0.35) for s in (5, 6, 7)], -1)
E = np.exp((F - F.max(-1, keepdims=True)) * 60); E /= E.sum(-1, keepdims=True)   # (edges about 3 cm soft)
MID, DARK, EARTH = [78, 87, 64], [46, 56, 47], [101, 90, 73]
camo = E @ np.array([MID, DARK, EARTH], float)
base = np.median(L[top]); shade = np.clip(L / base, 0.3, 1.6) ** 0.85
new = im * (1 - topk[..., None]) + camo * shade[..., None] * topk[..., None]

# ---- the underside: the pale blue where it faces down or outward, its dark streaks lifted toward the clean paint round them
pl = (L > 118) & (blue > 2) & (im[..., 1] >= im[..., 0]); area = ndi.binary_closing(np.pad(ndi.binary_opening(pl, iterations=1), 20), iterations=9)[20:-20, 20:-20] & ~green & ~red & (L > 62) & (topk < 0.2) & (up < 0.35)
wgt = ndi.gaussian_filter(pl.astype(float), 22) + 1e-6; ref = np.stack([ndi.gaussian_filter(im[..., c] * pl, 22) / wgt for c in range(3)], -1); refL = ref @ [.299, .587, .114]
lift = np.clip((refL - L) / np.maximum(refL, 1), 0, 1) * 0.5 * ndi.gaussian_filter(area.astype(float), 1.2)
new = new + (ref - new) * lift[..., None]
Image.fromarray(np.clip(new, 0, 255).round().astype(np.uint8)).save(D + 'su25_0.png', optimize=True)
print('top paint', round(top.mean() * 100, 1), '% of the sheet; underside', round(area.mean() * 100, 1), '%; paint brightness', round(base, 1))
