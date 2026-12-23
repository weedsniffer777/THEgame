"""The F-35's skin (its airframe's own texture layout, tools/model/f35_pack.py): one even medium grey (the coating's
low-contrast neutral grey), a soft large mottle and a fine grain so it isn't flat plastic; metal / roughness:
a satin metallic coating (0.55 metal, roughness ~0.47 varying with the mottle and streaks running aft), its tape
and markings matt (0.2 metal); the panels' cuts a slight groove in the normal map.

Detail after reference top and bottom views (laid out by hand in plan, x across, z along, metres; see PANELS):
- light-grey markings after the reference top view: bands along the wings' and tailplanes' leading edges, round
  the tips, along the trailing edges, thin lines on the flaperons' and ailerons' hinges and across the tailplanes;
- access panels and doors with the coating's lighter edge tape round them, their front and back edges sawtoothed
  (top: behind the canopy, down the spine, over the intakes' shoulders, the gun door, the engine bay, the wings'
  fuel panels; underneath: the weapon bays' doors, panels between and beside them, the wings);
- the gear doors' own outlines (LandingOff's rims, already sawtoothed in the model) taped round on the skin.
Each texel looks itself up in the plan view its surface faces (top or bottom), only on the outermost skin there (the
bays' insides and anything under another surface take nothing).

  python3 tools/paint/f35_paint.py originals/models/jets/
"""
import sys, os, json, base64
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

out = sys.argv[1].rstrip('/') + '/'
N = 2048
rng = np.random.default_rng(35)


# ---- the model
def load(path, want):
    j = json.load(open(path)); u = j['buffers'][0]['uri']
    B = base64.b64decode(u.split(',')[1]) if u.startswith('data') else open(os.path.dirname(path) + '/' + u, 'rb').read()
    nodes = j['nodes']; par = {}
    for i, n in enumerate(nodes):
        for c in n.get('children', []): par[c] = i

    def mat(n):
        if 'matrix' in n: return np.array(n['matrix']).reshape(4, 4).T
        M = np.eye(4); t = n.get('translation', [0, 0, 0]); x, y, z, w = n.get('rotation', [0, 0, 0, 1]); s = n.get('scale', [1, 1, 1])
        R = np.array([[1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)], [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)], [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)]])
        M[:3, :3] = R * s; M[:3, 3] = t; return M

    def acc(k):
        a = j['accessors'][k]; bv = j['bufferViews'][a['bufferView']]
        nc = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]; dt = {5126: np.float32, 5125: np.uint32, 5123: np.uint16}[a['componentType']]
        r = np.frombuffer(B, dt, a['count'] * nc, bv.get('byteOffset', 0) + a.get('byteOffset', 0))
        return (r.reshape(-1, nc) if nc > 1 else r).astype(float if dt == np.float32 else np.int64)
    for i, n in enumerate(nodes):
        if 'mesh' in n and j['meshes'][n['mesh']]['name'] == want:
            W = mat(n); k = i
            while k in par: k = par[k]; W = mat(nodes[k]) @ W
            p = j['meshes'][n['mesh']]['primitives'][0]
            P = acc(p['attributes']['POSITION']); P = (np.c_[P, np.ones(len(P))] @ W.T)[:, :3]
            Nn = acc(p['attributes']['NORMAL']) @ np.linalg.inv(W[:3, :3]); Nn /= np.linalg.norm(Nn, axis=1, keepdims=True) + 1e-12
            return P, Nn, acc(p['attributes']['TEXCOORD_0']), acc(p['indices']).reshape(-1, 3)


GL = out + 'f35.gltf.json'
P, Nv, UV, I = load(GL, 'Airframe')
DP, _, _, DI = load(GL, 'LandingOff')

# ---- rasterise the atlas: per texel its triangle and barycentrics, so its place on the airframe and its facing
tri = -np.ones((N, N), np.int64); bary = np.zeros((N, N, 3))
fa = np.linalg.norm(np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]]), axis=1)
for ti in np.argsort(-fa):
    uv = UV[I[ti]] * N
    x0, y0 = np.maximum(np.floor(uv.min(0)).astype(int), 0); x1, y1 = np.minimum(np.ceil(uv.max(0)).astype(int), N - 1)
    if x1 < x0 or y1 < y0: continue
    xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + .5, np.arange(y0, y1 + 1) + .5)
    a, b, c = uv; den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
    if abs(den) < 1e-12: continue
    l1 = ((b[1] - c[1]) * (xs - c[0]) + (c[0] - b[0]) * (ys - c[1])) / den; l2 = ((c[1] - a[1]) * (xs - c[0]) + (a[0] - c[0]) * (ys - c[1])) / den; l3 = 1 - l1 - l2
    m = (l1 >= -0.02) & (l2 >= -0.02) & (l3 >= -0.02)
    yy, xx = (ys[m] - .5).astype(int), (xs[m] - .5).astype(int); kp = tri[yy, xx] < 0
    tri[yy[kp], xx[kp]] = ti; bary[yy[kp], xx[kp]] = np.c_[l1[m][kp], l2[m][kp], l3[m][kp]]
used = tri >= 0; ty, tx = np.nonzero(used); T = tri[ty, tx]; W3 = bary[ty, tx]
pos = np.einsum('ik,ikj->ij', W3, P[I[T]])
fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]]); fn /= np.linalg.norm(fn, axis=1, keepdims=True) + 1e-12
nrm = fn[T]
px, py, pz = pos[:, 0], pos[:, 1], pos[:, 2]; ax_ = np.abs(px)


def ss(e0, e1, v):
    t = np.clip((v - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t)


# ---- the plan views: the outermost skin's height over a 2.5 cm grid (top and bottom), and the painted detail over
# a 1 cm grid
X0, Z1, G = -6.7, 8.0, 0.025
hx, hz = int(13.4 / G), int(16 / G)
top = np.full((hz, hx), -1e9); bot = np.full((hz, hx), 1e9)
for Pm, Im in ((P, I), (DP, DI)):
    for t in Im:
        p = Pm[t]; X = (p[:, 0] - X0) / G; Z = (Z1 - p[:, 2]) / G
        x0, x1 = int(max(0, np.floor(X.min()))), int(min(hx - 1, np.ceil(X.max()))); z0, z1 = int(max(0, np.floor(Z.min()))), int(min(hz - 1, np.ceil(Z.max())))
        if x1 < x0 or z1 < z0: continue
        xs, zs = np.meshgrid(np.arange(x0, x1 + 1) + .5, np.arange(z0, z1 + 1) + .5)
        a, b, c = np.c_[X, Z]; den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(den) < 1e-12: continue
        l1 = ((b[1] - c[1]) * (xs - c[0]) + (c[0] - b[0]) * (zs - c[1])) / den; l2 = ((c[1] - a[1]) * (xs - c[0]) + (a[0] - c[0]) * (zs - c[1])) / den; l3 = 1 - l1 - l2
        m = (l1 >= -0.05) & (l2 >= -0.05) & (l3 >= -0.05)
        y = l1 * p[0, 1] + l2 * p[1, 1] + l3 * p[2, 1]
        zz, xx = (zs[m] - .5).astype(int), (xs[m] - .5).astype(int)
        np.maximum.at(top, (zz, xx), y[m]); np.minimum.at(bot, (zz, xx), y[m])
gi = np.clip(((Z1 - pz) / G).astype(int), 0, hz - 1), np.clip(((px - X0) / G).astype(int), 0, hx - 1)
onTop = (py > top[gi] - 0.06) & (nrm[:, 1] > 0.12)
onBot = (py < bot[gi] + 0.06) & (nrm[:, 1] < -0.12)
wT, wB = onTop * ss(0.12, 0.35, nrm[:, 1]), onBot * ss(0.12, 0.35, -nrm[:, 1])

C = 0.01; cx, cz = int(13.4 / C), int(16 / C)
toC = lambda x, z: ((x - X0) / C, (Z1 - z) / C)


def saw(a, b, period=0.3, amp=0.11, phase=1):
    """a sawtooth edge from a to b (plan points): teeth across the line, ~period apart"""
    a, b = np.array(a, float), np.array(b, float); L_ = np.linalg.norm(b - a); n = max(2, int(round(L_ / period)) * 2)
    d = (b - a) / L_; perp = np.array([-d[1], d[0]])
    return [tuple(a + (b - a) * k / n + perp * (amp * phase if k % 2 else 0)) for k in range(n + 1)]


def panel(x0, x1, z0, z1, front=True, back=True):
    """a rectangle in plan (x0 < x1, z0 aft < z1 forward): its front and back edges sawtoothed, the teeth pointing
    out of it"""
    pts = []
    pts += saw((x0, z1), (x1, z1), phase=1) if front else [(x0, z1), (x1, z1)]
    pts += [(x1, z0)] if not back else []
    pts += saw((x1, z0), (x0, z0), phase=1) if back else [(x0, z0)]
    return pts


def chevron(xw, z0, z1, tip):
    """a panel down the centreline whose front edge is a sawtooth V (its point forward at z1 + tip)"""
    return saw((-xw, z1), (0, z1 + tip), period=0.26)[:-1] + saw((0, z1 + tip), (xw, z1), period=0.26) + saw((xw, z0), (-xw, z0), phase=1)


mir = lambda pts: [(-x, z) for x, z in pts]
TOPP, BOTP = [], []
# top: behind the canopy, down the spine, the engine bay
TOPP += [chevron(0.27, 2.2, 2.75, 0.22), panel(-0.32, 0.32, 0.95, 1.85), panel(-0.36, 0.36, -0.65, 0.55),
         panel(-0.4, 0.4, -2.05, -0.95), panel(-0.45, 0.45, -3.6, -2.4)]
for s in (1, -1):
    m = (lambda pts: pts) if s > 0 else mir
    TOPP += [m(panel(0.72, 1.32, 1.75, 2.55)), m(panel(0.78, 1.38, -0.95, 0.25)),   # (over the intakes' shoulders)
             m(panel(2.35, 3.25, -2.0, -1.35)), m(panel(3.5, 4.15, -2.75, -2.2))]   # (the wing's fuel panels)
    BOTP += [m(panel(0.75, 1.3, 2.05, 3.0)), m(panel(2.6, 3.5, -2.4, -1.75))]
# underneath: the weapon bays' doors (src/f35.js BAY) and the panels between and behind them
for s in (1, -1):
    m = (lambda pts: pts) if s > 0 else mir
    BOTP += [m(panel(0.14, 0.6, -2.35, 1.6))]
BOTP += [panel(-0.3, 0.3, 1.95, 2.55), panel(-0.12, 0.12, -1.6, 0.8, front=False, back=False), panel(-0.5, 0.5, -3.75, -2.75)]


def masks(polys, rims=()):
    band = Image.new('L', (cx, cz), 0); line = Image.new('L', (cx, cz), 0); db, dl = ImageDraw.Draw(band), ImageDraw.Draw(line)
    for pts in polys:
        q = [toC(*p) for p in pts] + [toC(*pts[0])]
        db.line(q, fill=255, width=5, joint='curve'); dl.line(q, fill=255, width=1)
    for a, b in rims:
        q = [toC(*a), toC(*b)]; db.line(q, fill=255, width=5); dl.line(q, fill=255, width=1)
    return ndi.gaussian_filter(np.asarray(band, float) / 255, 0.7), ndi.gaussian_filter(np.asarray(line, float) / 255, 0.6)


# the gear doors' rims (LandingOff's open edges), in plan
k = np.unique(np.round(DP / 1e-4).astype(np.int64), axis=0, return_inverse=True)[1].ravel()
E = np.concatenate([DI[:, [0, 1]], DI[:, [1, 2]], DI[:, [2, 0]]]); Ek = np.sort(k[E], 1)
_, inv, cnt = np.unique(Ek, axis=0, return_inverse=True, return_counts=True)
rims = [((DP[a, 0], DP[a, 2]), (DP[b, 0], DP[b, 2])) for a, b in E[cnt[inv.ravel()] == 1]]
bT, lT = masks(TOPP); bB, lB = masks(BOTP, rims)
ci = np.clip(((Z1 - pz) / C).astype(int), 0, cz - 1), np.clip(((px - X0) / C).astype(int), 0, cx - 1)
band = wT * bT[ci] + wB * bB[ci]
line = wT * lT[ci] + wB * lB[ci]

# ---- the coating's light-grey markings, after the reference top view: a band along every leading edge of the wings
# and tailplanes, round the wingtips and the tailplanes' tips and trailing edges, along the wings' trailing edges, and a
# thin line along the flaperons' and ailerons' hinges (the model's own seams, src/f35.js SEAMS); on both faces
def segd(x, z, a, b):
    a, b = np.array(a, float), np.array(b, float); d = b - a; L2 = d @ d
    t = np.clip(((x - a[0]) * d[0] + (z - a[1]) * d[1]) / L2, 0, 1)
    return np.hypot(x - (a[0] + t * d[0]), z - (a[1] + t * d[1]))
wingY = (np.abs(py - 2.6) < 0.3) & (ax_ > 1.9)
zle, zte = 1.99 - 0.6875 * ax_, -5.485 + 0.2326 * ax_
soft = lambda d, w: np.clip((w - d) / 0.012 + 0.5, 0, 1)
mark = np.zeros(len(px))
mark = np.maximum(mark, wingY * (ax_ > 2.25) * (ax_ < 6.47) * soft(np.abs(pz - zle) * 0.824, 0.085))      # (wing leading edges)
mark = np.maximum(mark, wingY * (pz < -2.4) * (pz > -4.1) * soft(np.maximum(0, 6.47 - ax_), 0.07))        # (wingtips)
mark = np.maximum(mark, wingY * (ax_ > 2.35) * (ax_ < 6.47) * (pz < -3.0) * soft(np.abs(pz - zte) * 0.97, 0.06))   # (wing trailing edges)
for a, b in (((1.76, -4.03), (4.5, -3.33)), ((4.6, -3.72), (6.46, -3.26))):
    mark = np.maximum(mark, wingY * soft(segd(ax_, pz, a, b), 0.022))                                  # (the flaperons' and ailerons' hinges)
stabY = (py > 2.05) & (py < 2.85) & (ax_ > 1.6) & (pz < -4.6)
for a, b, w in (((1.665, -4.7), (4.3, -6.2), 0.085), ((4.3, -6.2), (4.3, -7.5), 0.07), ((4.3, -7.5), (1.0, -8.0), 0.06)):
    mark = np.maximum(mark, stabY * soft(segd(ax_, pz, a, b), w))                                      # (tailplanes: leading edge, tip, trailing edge)
mark = np.maximum(mark, stabY * soft(segd(ax_, pz, (1.9, -5.6), (4.2, -7.15)), 0.02))                    # (a thin line across each tailplane)

# ---- colour, finish
def noise(scale):
    n = rng.random((N // scale + 2, N // scale + 2))
    return np.array(Image.fromarray((n * 255).astype(np.uint8)).resize((N, N), Image.BICUBIC)).astype(float) / 255 - 0.5
mot = ndi.gaussian_filter(noise(64) + 0.5 * noise(16), 4)
grain = ndi.gaussian_filter(rng.normal(0, 1, (N, N)), 0.7)
base = np.array([90, 94, 96], float)
# (wear by place on the airframe: a soft mottle, faint streaks running aft)
def noise3(q, scale, seed):
    r = np.random.default_rng(seed).random((48, 48, 48)); return ndi.map_coordinates(r, ((q / scale) + 20).T, order=1, mode='wrap') - 0.5
P3 = np.c_[px, py, pz]; wv = 0.09 * noise3(P3, 0.7, 5) + 0.05 * noise3(P3, 0.3, 6) + 0.08 * noise3(P3 * [1, 1, 0.08], 0.09, 7) * (noise3(P3, 1.6, 8) > -0.05)
wear = np.zeros((N, N)); wear[ty, tx] = wv
col = base[None, None, :] * (1 + 0.06 * mot[..., None]) + 2.0 * grain[..., None]
img_band = np.zeros((N, N)); img_band[ty, tx] = np.clip(band, 0, 1)
img_line = np.zeros((N, N)); img_line[ty, tx] = np.clip(line, 0, 1)
img_mark = np.zeros((N, N)); img_mark[ty, tx] = np.clip(mark, 0, 1)
# (texels no triangle owns take their nearest neighbour's, so a seam in the layout never shows a stray edge)
_, (iy, ix) = ndi.distance_transform_edt(~used, return_indices=True)
img_band, img_line, img_mark, wear = img_band[iy, ix], img_line[iy, ix], img_mark[iy, ix], wear[iy, ix]
col = col * (1 + wear)[..., None]
col = col * (1 - img_band[..., None]) + (base * 1.09 + np.array([0, 1, 2]))[None, None, :] * img_band[..., None]   # (the edge tape: a lighter grey)
col *= (1 - 0.22 * img_line)[..., None]
col = col * (1 - img_mark[..., None]) + (base * 1.5)[None, None, :] * img_mark[..., None]   # (the markings: a light grey)
Image.fromarray(np.clip(col, 0, 255).astype(np.uint8)).save(out + 'f35_paint.jpg', quality=90)
mr = np.zeros((N, N, 3), np.uint8)
matt = np.maximum(img_band * 0.6, img_mark)
rough = 0.47 + 0.08 * mot + 0.6 * wear + 0.14 * matt + 0.1 * img_line
mr[..., 1] = np.clip(rough * 255, 0, 255).astype(np.uint8)   # roughness (G)
mr[..., 2] = np.clip((0.55 - 0.35 * matt) * 255, 0, 255).astype(np.uint8)   # metal (B)
Image.fromarray(mr).resize((1024, 1024)).save(out + 'f35_mr.jpg', quality=90)
h = -ndi.gaussian_filter(img_line, 0.7) * 0.7; gy, gx = np.gradient(h); nn = np.dstack([-gx, gy, np.ones((N, N))]); nn /= np.linalg.norm(nn, axis=2, keepdims=True)
Image.fromarray(((nn * 0.5 + 0.5) * 255).round().astype(np.uint8)).save(out + 'f35_normal.png', optimize=True)
print('wrote', out, 'texels', len(T))
