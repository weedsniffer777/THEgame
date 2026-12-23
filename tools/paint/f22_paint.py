"""The F-22's skin (its painted pieces share one layout, tools/model/f22_pack.py): a light grey-blue and a darker grey in big
soft-edged fields, so close to each other that they only show in some lights (as on the real one: no camouflage), lighter grey edges all round the wings, tailplanes and fins, a worn metallic sheen. No markings at all.

Each texel knows its place on the airframe (the doors taken as shut, so the paint runs on across them) and which way it
faces: what faces up or down takes the plan view's paint, the fins their own side view's. Panels and doors with
sawtoothed front and back edges as fine dark lines with a slight groove (the normal map comes from the same lines), each
panel a shade of its own and its own finish; strips of lighter tape round the weapon bays', side bays' and gear doors;
touched-up patches, streaks running aft, a soft mottle, grime underneath, CC0 photo smudges (tools/paint/tex/); the
nozzles' petals and the plates ahead of them burnt bare metal.

  python3 tools/paint/f22_paint.py originals/models/jets/
"""
import sys, os, json, base64
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

out = sys.argv[1].rstrip('/') + '/'
N = 3072
rng = np.random.default_rng(22)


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



GL = out + 'f22.gltf.json'
names = [m['name'] for m in json.load(open(GL))['meshes'] if m['primitives'][0]['material'] == 0]
# (the doors shut: src/f22.js DOORS: a point, the hinge's lean off z, degrees; the left ones, the right mirrored)
SHUT = {'MainDoor': ((2.505, 2.067, -2.22), (-0.0025, 0.0359), -75), 'StrutDoor': ((1.039, 1.203, -2.15), (0.0028, -0.0288), 110.4), 'NoseDoor': ((0.193, 1.408, 4.13), (0.0038, 0.0119), -39.6)}
def shut(nm):
    at, (lx, ly), a = SHUT[nm[:-1]]; sx = 1 if nm[-1] == 'L' else -1; k = np.array([lx * sx, ly, 1]); k /= np.linalg.norm(k); a = np.radians(a * sx)
    K = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]]); return np.array([at[0] * sx, at[1], at[2]]), np.eye(3) + np.sin(a) * K + (1 - np.cos(a)) * K @ K
P, NV, UV, I, G = [], [], [], [], []; b = 0
for k, nm in enumerate(names):
    p, nv, uv, i = load(GL, nm)
    if nm[:-1] in SHUT: at, Q = shut(nm); p = (p - at) @ Q.T + at; nv = nv @ Q.T
    P.append(p); NV.append(nv); UV.append(uv); I.append(i + b); G += [k] * len(i); b += len(p)
P, NV, UV, I, G = np.concatenate(P), np.concatenate(NV), np.concatenate(UV), np.concatenate(I), np.array(G)
fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]]); fa = np.linalg.norm(fn, axis=1); fn /= fa[:, None] + 1e-12
fc = P[I].mean(1)
isStab = np.array([names[g].startswith('Stab') for g in G]); isNoz = np.array([names[g].startswith('Noz') for g in G])
isFin = np.array([names[g].startswith('Rudder') for g in G]) | ((np.abs(fc[:, 0]) > 1.25) & (fc[:, 2] < -3.3) & (fc[:, 1] > 2.45) & (np.abs(fn[:, 0]) > 0.55)) | (fc[:, 1] > 2.75) & (np.abs(fc[:, 0]) > 1.25)

# ---- the layout: per texel its triangle, its place and facing
tri = -np.ones((N, N), np.int64); pos_ = np.zeros((N, N, 3)); nv_ = np.zeros((N, N, 3))
def raster(uv, W, H, eps):
    x0, y0 = np.maximum(np.floor(uv.min(0)).astype(int), 0); x1, y1 = np.minimum(np.ceil(uv.max(0)).astype(int), [W - 1, H - 1])
    if x1 < x0 or y1 < y0: return None
    xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + .5, np.arange(y0, y1 + 1) + .5)
    a, b_, c = uv; den = (b_[1] - c[1]) * (a[0] - c[0]) + (c[0] - b_[0]) * (a[1] - c[1])
    if abs(den) < 1e-12: return None
    l1 = ((b_[1] - c[1]) * (xs - c[0]) + (c[0] - b_[0]) * (ys - c[1])) / den; l2 = ((c[1] - a[1]) * (xs - c[0]) + (a[0] - c[0]) * (ys - c[1])) / den; l3 = 1 - l1 - l2
    m = (l1 >= -eps) & (l2 >= -eps) & (l3 >= -eps)
    return (ys[m] - .5).astype(int), (xs[m] - .5).astype(int), np.c_[l1[m], l2[m], l3[m]]
for ti in np.argsort(-fa):
    r = raster(UV[I[ti]] * N, N, N, 0.02)
    if r is None: continue
    yy, xx, l = r; kp = tri[yy, xx] < 0; tri[yy[kp], xx[kp]] = ti; pos_[yy[kp], xx[kp]] = l[kp] @ P[I[ti]]; nv_[yy[kp], xx[kp]] = l[kp] @ NV[I[ti]]
used = tri >= 0; ty, tx = np.nonzero(used); T = tri[ty, tx]; pos = pos_[ty, tx]; nrm = fn[T]
px, py, pz = pos.T; ax_ = np.abs(px); FIN, STAB = isFin[T], isStab[T] & ~isFin[T]
print('texels', len(T))


def ss(e0, e1, v):
    t = np.clip((v - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t)


# ---- edges: each surface's outline in its own plan (the fins in theirs, along their cant), and how far in from it
C = 0.01
def outline(sel, f):
    u = f(P); lo = u[I[sel]].reshape(-1, 2).min(0) - 0.4; sz = ((u[I[sel]].reshape(-1, 2).max(0) + 0.4 - lo) / C).astype(int)
    m = np.zeros((sz[1], sz[0]), bool)
    for t in np.nonzero(sel)[0]:
        r = raster((u[I[t]] - lo) / C, sz[0], sz[1], 0.05)
        if r: m[r[0], r[1]] = True
    m = ndi.binary_closing(m, iterations=5); d = ndi.gaussian_filter(ndi.distance_transform_edt(m) * C, 3)   # (smoothed: no comb along a slanting edge)
    return lambda q: ndi.map_coordinates(d, ((f(q) - lo) / C - 0.5)[:, ::-1].T, order=1, mode='nearest')
plan = lambda q: np.c_[np.abs(q[:, 0]), q[:, 2]]; flat2 = lambda q: q[:, [0, 2]]   # (flat2: the two sides apart)
fin2 = lambda q: np.c_[q[:, 2], (q[:, 1] - 2.4) * 1.13]
dW = outline(~isFin & ~isStab & (fc[:, 0] > -0.2), plan)(pos); dS = outline(isStab & (fc[:, 0] > 0), plan)(pos); dF = outline(isFin & (fc[:, 0] > 0), fin2)(pos)
edge = np.where(FIN, dF, np.where(STAB, dS, dW)); lim = np.where(FIN, 0.24, np.where(STAB, 0.27, 0.27))
flat = np.where(FIN, 1, ss(0.3, 0.6, np.abs(nrm[:, 1])))
trim = np.clip((lim - edge) / 0.012 + 0.5, 0, 1) * flat * np.where(FIN | STAB, 1, ss(2.12, 2.2, ax_) * (pz < 1.0))   # (the wings', tailplanes' and fins' light edges)

# ---- the two greys: big fields, their edges wandering a little and soft
def noise3(q, scale, seed):
    r = np.random.default_rng(seed).random((48, 48, 48)); return ndi.map_coordinates(r, ((q / scale) + 20).T, order=1, mode='wrap') - 0.5
wob = (noise3(pos, 0.9, 1) + 0.5 * noise3(pos, 0.4, 2)) * 0.5
def field(poly, f=plan, soft=0.13):
    """how far inside a polygon (metres, soft edged), wandering"""
    q = f(pos); pts = np.array(poly, float); lo = pts.min(0) - 1; sz = ((pts.max(0) + 1 - lo) / C).astype(int); im = Image.new('1', tuple(int(v) for v in sz)); ImageDraw.Draw(im).polygon([tuple((p - lo) / C) for p in pts], fill=1)
    m = np.asarray(im); d = ndi.gaussian_filter((ndi.distance_transform_edt(m) - ndi.distance_transform_edt(~m)) * C, 16)
    v = ndi.map_coordinates(d, ((q - lo) / C - 0.5)[:, ::-1].T, order=1, mode='constant', cval=-1); return ss(-soft, soft, v + wob * 0.55)
top = ss(-0.12, 0.2, nv_[ty, tx][:, 1])   # (the smoothed normals: no steps from face to face)
dark = np.zeros(len(T))
# (on top: the nose behind the radome to round the canopy, the back between the wings, a field across each wing, the tail's)
# (laid out after a plan drawing of the real scheme, not symmetrical; its slight skew taken out)
def dr(L_): return [(x + (9.4 - z) * 0.0385, z - 0.043 * (x + (9.4 - z) * 0.0385) + 0.018 * (9.4 - z)) for x, z in L_]
for poly in ([(2.0, -0.9), (2.9, -0.9), (3.6, -1.2), (3.95, -1.9), (4.4, -2.5), (5.1, -2.9), (5.8, -3.0), (5.95, -3.5), (5.7, -4.1), (5.2, -4.3), (4.5, -4.15), (3.6, -4.5), (3.0, -4.9), (2.2, -5.1), (1.8, -4.9), (1.7, -3.6), (2.1, -2.9), (2.3, -2.3), (2.2, -1.7), (1.7, -1.4), (1.1, -1.0), (0.95, -0.6), (1.6, -0.5)],
             [(1.0, 2.3), (1.25, 2.55), (1.6, 2.5), (1.6, 1.7), (1.65, 1.0), (1.6, 0.0), (1.3, -0.6), (0.9, -0.7), (0.6, 0.2), (0.75, 0.9), (1.1, 1.4)],
             [(-1.05, 3.6), (-0.7, 3.9), (0.3, 4.0), (0.5, 3.5), (0.6, 2.7), (0.7, 2.2), (0.4, 1.7), (0.05, 1.1), (0.3, 0.4), (0.35, 0.0), (0.0, -0.4), (-0.1, -1.0), (0.4, -1.4), (0.5, -1.8), (0.1, -2.2), (0.1, -2.7), (-0.3, -2.9), (-0.7, -2.6), (-0.85, -2.0), (-0.6, -1.2), (-0.8, -0.2), (-0.95, 0.5), (-0.6, 1.2), (-0.6, 1.7), (-1.0, 1.9), (-1.1, 2.6)],
             [(-2.2, 1.9), (-1.9, 2.2), (-1.5, 2.1), (-1.3, 1.4), (-1.4, 0.4), (-1.7, -0.4), (-1.7, -1.0), (-1.3, -1.5), (-1.3, -2.0), (-1.9, -2.9), (-1.8, -3.7), (-2.3, -4.2), (-2.9, -4.5), (-3.0, -4.2), (-2.5, -3.7), (-2.9, -3.0), (-3.0, -2.3), (-3.3, -1.6), (-3.0, -1.3), (-2.4, -1.1), (-2.3, 0), (-2.3, 1)],
             [(-4.3, -1.7), (-4.0, -1.6), (-3.6, -1.9), (-3.7, -2.6), (-3.3, -3.5), (-3.75, -4.1), (-3.4, -4.8), (-2.9, -5.2), (-3.6, -5.1), (-4.6, -4.8), (-5.3, -4.9), (-6.2, -5.2), (-7.0, -4.7), (-6.9, -4.1), (-6.3, -3.7), (-5.5, -3.3), (-4.7, -2.9), (-4.4, -2.2)]): dark = np.maximum(dark, field(dr(poly), flat2) * top * ~STAB)
for poly in ([(1.7, -7.2), (2.1, -6.8), (2.6, -7.2), (2.7, -7.8), (3.4, -8.1), (3.7, -8.6), (3.3, -8.9), (2.6, -8.85), (2.2, -9.0), (1.9, -8.7), (1.9, -8.1), (1.6, -7.7)],
             [(-3.4, -7.4), (-3.0, -7.5), (-2.8, -8.3), (-3.2, -8.9), (-3.7, -8.9), (-4.0, -9.4), (-4.6, -9.5), (-4.9, -9.1), (-4.4, -8.8), (-4.8, -8.3), (-4.2, -8.4), (-3.9, -8.0)]): dark = np.where(STAB, np.maximum(dark, field(dr(poly), flat2) * top), dark)
dark = np.where(FIN, field([(-4.5, 0.5), (-4.8, 1.7), (-5.4, 2.1), (-6.1, 1.8), (-6.1, 1.0), (-5.6, 0.75), (-5.5, 0.3)], fin2), dark)
dark *= 1 - trim

# ---- lines: panels and doors laid out in plan (right side mirrored), on the skin facing that way
CX, CZ, X0, Z1, D = 2800, 3920, -7.0, 10.2, 0.005
def saw(a, b_, period=0.3, amp=0.1, phase=1):
    a, b_ = np.array(a, float), np.array(b_, float); L_ = np.linalg.norm(b_ - a); n = max(2, int(round(L_ / period)) * 2); d = (b_ - a) / L_; perp = np.array([-d[1], d[0]])
    return [tuple(a + (b_ - a) * k / n + perp * (amp * phase if k % 2 else 0)) for k in range(n + 1)]
def panel(x0, x1, z0, z1, front=True, back=True):
    return (saw((x0, z1), (x1, z1)) if front else [(x0, z1), (x1, z1)]) + (saw((x1, z0), (x0, z0)) if back else [(x1, z0), (x0, z0)])
def lines(polys, opens=(), w=1):
    im = Image.new('L', (CX * 2, CZ * 2), 0); d = ImageDraw.Draw(im); f = lambda p: ((p[0] - X0) / D * 2, (Z1 - p[1]) / D * 2)
    for pts in polys: d.line([f(p) for p in pts] + [f(pts[0])], fill=255, width=2 * w, joint='curve')
    for pts in opens: d.line([f(p) for p in pts], fill=255, width=2 * w, joint='curve')
    return ndi.gaussian_filter(np.asarray(im.resize((CX, CZ), Image.BOX), float) / 255, 1.3) * 1.7
both = lambda L_: L_ + [[(-x, z) for x, z in p] for p in L_]
TOPP = [panel(-0.4, 0.4, 2.85, 3.4), panel(-0.27, 0.27, 0.05, 2.7), panel(-0.27, 0.27, -2.65, -1.3), panel(-0.3, 0.3, 7.05, 7.7), panel(-0.37, 0.37, -5.55, -3.2, back=False)] + both([
    panel(0.45, 0.9, 1.85, 2.35), panel(1.0, 1.4, 1.7, 2.35), panel(1.5, 1.9, 1.1, 2.3), [(1.0, 3.3), (1.35, 3.6), (1.35, 3.25), (1.0, 2.95)], [(2.3, 0.0), (2.95, -0.55), (2.55, -0.95), (1.95, -0.5)],
    [(2.0, -1.0), (2.42, -1.3), (2.42, -2.85), (2.0, -3.15)], [(1.45, -3.3), (2.0, -3.3), (2.0, -4.7), (1.6, -4.7)], [(4.6, -3.5), (5.2, -3.7), (5.2, -4.0), (4.6, -3.8)]])
TOPO = both([saw((0.0, 8.05), (0.7, 7.75)), [(1.4, 2.35), (1.4, -2.7), (1.35, -5.6)], [(2.2, 0.9), (2.2, -0.2)], [(0.45, 1.5), (0.45, 0.1)], saw((0.35, 1.55), (1.4, 1.55), 0.2, 0.07), saw((0.0, 0.0), (1.4, 0.0), 0.2, 0.07),
    saw((0.0, -1.3), (1.4, -1.3), 0.2, 0.07), saw((0.0, -2.72), (1.4, -2.72), 0.2, 0.07), saw((0.0, -2.84), (1.4, -2.84), 0.2, 0.07), saw((1.4, 2.4), (2.05, 2.4), 0.2, 0.07), saw((0.0, -5.62), (1.25, -5.62), 0.4, 0.2), [(1.9, 1.9), (1.75, 0.0), (1.75, -3.2)], [(0.62, 3.9), (0.62, 2.9)], [(4.49, -1.6), (4.49, -4.3)]])
BOTP = [panel(-0.42, 0.42, 6.3, 7.1), panel(-0.36, 0.36, 5.2, 5.9), panel(-0.42, 0.42, -2.9, -1.95)] + both([panel(0.5, 1.0, -4.2, -3.05), panel(0.3, 1.0, -5.55, -4.4), panel(2.9, 3.7, -2.9, -1.5), panel(4.7, 5.3, -3.6, -2.75), panel(1.35, 1.8, 2.75, 3.5)])
BOTO = both([saw((0.0, 8.1), (0.75, 7.4)), [(4.49, -1.6), (4.49, -4.3)], [(2.2, 0.6), (2.2, -1.5)], [(2.2, -3.0), (2.2, -4.9)], [(1.15, -3.0), (1.15, -5.7)], [(2.6, -3.4), (4.49, -3.95), (6.2, -4.2)]])
# (round the bays' doors: the cut itself, and a strip of tape outside it with a sawtoothed front and back)
# (the doors' own cuts are the model's seams: here only the tape round them)
def fill(polys, vals):
    im = Image.new('F', (CX, CZ), 0); d = ImageDraw.Draw(im); f = lambda p: ((p[0] - X0) / D, (Z1 - p[1]) / D)
    for pts, v in zip(polys, vals): d.polygon([f(p) for p in pts], fill=float(v))
    return np.asarray(im)
def look(img, q=None):
    q = pos if q is None else q; return ndi.map_coordinates(img, ((Z1 - q[:, 2]) / D - 0.5, (q[:, 0] - X0) / D - 0.5), order=1, mode='constant')
up, dn = (nrm[:, 1] > 0.35) & ~FIN & ~STAB, (nrm[:, 1] < -0.35) & ~FIN & ~STAB
line = look(lines(TOPP, TOPO)) * up + look(lines(BOTP, BOTO)) * dn
sh = lambda L_, seed: np.random.default_rng(seed).choice([-1, -0.6, -0.25, 0.3, 0.7], len(L_))
pshade = look(fill(TOPP, sh(TOPP, 4))) * up + look(fill(BOTP, sh(BOTP, 9))) * dn
# (measured in space from the shut doors' own edges, so it follows them over the curves: a strip on the skin round each
# door, none along the seams between two doors)
from scipy.spatial import cKDTree
hull = np.array([names[g] == 'Hull' for g in G])[T]; gn = np.array([names[g] for g in G])
def rim(test):
    f = np.array([test(q) for q in gn]); t = I[f]; k = np.unique(np.round(P / 2e-3).astype(np.int64), axis=0, return_inverse=True)[1].ravel()
    e = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]); _, inv, c = np.unique(np.sort(k[e], 1), axis=0, return_inverse=True, return_counts=True); e = e[c[inv.ravel()] == 1]; out_ = []
    for a, b_ in P[e]: n_ = int(np.linalg.norm(b_ - a) / 0.004) + 1; out_.append(a + (b_ - a) * np.linspace(0, 1, n_ + 1)[:, None])
    return np.concatenate(out_)
skinpts = cKDTree(pos[hull][::3])
near = np.full(len(pos), 9.0)
for sd in 'LR':
    for grp in (('NoseDoorL', 'NoseDoorR'), ('MainDoor' + sd, 'StrutDoor' + sd), ('BayInL', 'BayInR', 'BayOutL', 'BayOutR'), ('SideLo' + sd, 'SideHi' + sd)):
        rs = [rim(lambda q, nm=nm: q == nm) for nm in grp]
        for a in range(len(rs)):   # (an edge with another door of the group right beside it is a seam between them)
            o = [r for b_, r in enumerate(rs) if b_ != a]; r = rs[a]
            if o: r = r[cKDTree(np.concatenate(o)).query(r)[0] > 0.03]
            r = r[skinpts.query(r, workers=-1)[0] < 0.03]   # (and it has to lie by the skin)
            if len(r): near = np.minimum(near, np.where(hull, cKDTree(r).query(pos, distance_upper_bound=0.2, workers=-1)[0], 9.0))
tape = np.clip((0.058 - near) / 0.006, 0, 1) * (nrm[:, 1] < 0.3); line = np.maximum(line * (near > 0.075), 0.6 * np.clip((0.007 - near) / 0.003, 0, 1))
f = fin2(pos)
line = np.maximum(line, FIN * np.clip(1 - np.abs(f[:, 1] - 0.55 - 0.02 * f[:, 0]) / 0.009, 0, 1) * (edge > 0.1))
line = np.maximum(line, FIN * np.clip(1 - np.abs(f[:, 1] - 2.35 - 0.02 * f[:, 0]) / 0.009, 0, 1) * (edge > 0.1))
line = np.clip(line, 0, 1); tape = np.clip(tape, 0, 1)
# (the radome a shade darker and plain, sealed at the sawtoothed line)
rad = ss(-0.03, 0.03, pz - (8.1 - 0.93 * ax_))

# ---- colour, finish
def noise(scale):
    n = rng.random((N // scale + 2, N // scale + 2)); return np.array(Image.fromarray((n * 255).astype(np.uint8)).resize((N, N), Image.BICUBIC)).astype(float) / 255 - 0.5
big = noise3(pos, 0.6, 5) + 0.5 * noise3(pos, 0.25, 6); streak = noise3(pos * [1, 1, 0.12], 0.12, 7)
def tex(name, tile):   # a CC0 photo of smudges, seen flat on whichever way the surface faces
    a = np.asarray(Image.open(os.path.dirname(os.path.abspath(__file__)) + '/tex/' + name).convert('L'), float); a = (a - a.mean()) / (a.std() + 1e-6); h_, w_ = a.shape
    u, w = np.where(np.abs(nrm[:, 1]) > 0.6, px, py) / tile, pz / tile; return ndi.map_coordinates(a, ((w % 1) * h_, (u % 1) * w_), order=1, mode='wrap')
smudge, grime = np.clip(tex('imperfections008.jpg', 2.6), -2, 2), np.clip(tex('imperfections003.jpg', 1.9), -2, 2)
longs = noise3(pos * [1, 1, 0.07], 0.07, 8) + 0.6 * noise3(pos * [1, 1, 0.05], 0.16, 12); wide = ss(-0.12, 0.22, noise3(pos, 1.5, 14))   # (streaks running aft; where the wear is: big soft areas)
# (touched-up patches: whole little rectangles a shade off, on what faces up or down)
def patches(seed, n):
    r = np.random.default_rng(seed); L_ = []
    for _ in range(n): x, z = r.uniform(-6, 6), r.uniform(-6, 7.5); w, l = r.uniform(0.12, 0.42), r.uniform(0.12, 0.5); L_.append(panel(x, x + w, z, z + l, back=r.random() < 0.5) if w > 0.2 else [(x, z), (x + w, z), (x + w, z + l), (x, z + l)])
    return look(fill(L_, r.uniform(-1, 1, n)))
pat = patches(31, 150) * up + patches(32, 130) * dn
# colour and what it's made of: the skin is a metallic topcoat (it takes on the sky above it and the dark ground below, bright
# at a glancing angle), the edges' strips and the tape round the doors a matt light grey, the radome in between
LIGHT, DARK, TRIM = np.array([112, 116, 118.]), np.array([98, 102, 106.]), np.array([150, 154, 156.])
col = LIGHT + (DARK - LIGHT) * dark[:, None]
plate = look(fill([panel(-0.37, 0.37, -5.55, -3.2, back=False)], [1])) * up; col = col * (1 + 0.10 * plate)[:, None]   # (the plain lighter plate down the back, and the refuelling door ahead of it)
col = col * (1 - 0.55 * look(fill([[(0, -2.86), (0.13, -2.95), (0.13, -3.25), (0, -3.36), (-0.13, -3.25), (-0.13, -2.95)]], [1])) * up)[:, None]
col = col + (np.array([117, 121, 124.]) - col) * (rad * 0.85)[:, None] * (1 - trim[:, None])
col = col + (TRIM - col) * np.maximum(trim, tape * 0.45)[:, None]
belly = ss(0.1, 0.5, -nrm[:, 1])
col *= (1 + 0.055 * big + 0.05 * streak + 0.05 * pshade * (1 - trim) + 0.055 * pat * (1 - trim) + wide * (0.10 * longs + 0.022 * smudge - 0.024 * np.clip(grime, 0, None)) - 0.09 * belly * np.clip(longs + big, 0, 1))[:, None]
col += (np.array([112, 104, 94.]) - col) * (np.clip(wide * (0.10 * np.clip(longs * 2, 0, 1) + 0.05 * belly), 0, 0.16))[:, None]   # (a touch of brown dust)
# (soot and wear just behind the edges' tape and along the seams)
col *= (1 - 0.32 * line)[:, None]
# (bare burnt metal: the nozzles' petals and the plates ahead of them, bluer and browner in bands)
nz = isNoz[T]; hotk = np.where(nz, 1.0, ss(-5.72, -5.80, pz - 0.0) * (ax_ < 1.12) * (py < 2.75) * (pz > -7.0) * ~FIN); band = noise3(pos * [1, 1, 0.3], 0.22, 21)
steel = np.array([92, 87, 82.]) * (1 + 0.25 * band[:, None]) + np.array([-10, -3, 12.]) * np.clip(-pz - 6.2 + band, 0, 1)[:, None]
steel *= (1 - 0.35 * ss(-6.9, -7.2, pz))[:, None]
col += (steel - col) * hotk[:, None]
rough = 0.46 + 0.08 * big + 0.12 * line + 0.18 * np.maximum(trim, tape * 0.6) + 0.05 * dark + 0.05 * pshade - 0.07 * pat + wide * (0.05 * smudge + 0.03 * grime) + 0.05 * belly; metal = 0.62 - 0.2 * rad - 0.47 * np.maximum(trim, tape * 0.45); metal += (0.8 - metal) * hotk; rough += (0.42 + 0.1 * band - rough) * hotk
# (the petals' insides, facing into the exhaust: soot, matt)
soot = nz & (np.abs(nrm[:, 1]) > 0.97) & ((py - 2.04) * nrm[:, 1] < 0); col[soot] *= 0.34; rough[soot] = 0.86; metal[soot] = 0.25
def spread(v): a = np.zeros((N, N) + v.shape[1:]); a[ty, tx] = v; return a[iy, ix]
_, (iy, ix) = ndi.distance_transform_edt(~used, return_indices=True)   # (texels nobody owns take their neighbour's)
full, L1, RG, MT = spread(col), spread(line), spread(rough), spread(metal)
full += 1.6 * ndi.gaussian_filter(rng.normal(0, 1, (N, N)), 0.7)[..., None]
Image.fromarray(np.clip(full, 0, 255).astype(np.uint8)).save(out + 'f22_paint.jpg', quality=92)
mr = np.zeros((N, N, 3)); mr[..., 1] = np.clip(RG, 0.25, 0.9) * 255; mr[..., 2] = np.clip(MT, 0, 1) * 255
Image.fromarray(mr.astype(np.uint8)).resize((1024, 1024)).save(out + 'f22_mr.jpg', quality=90)
h = -ndi.gaussian_filter(L1, 0.7) * 0.8; gy, gx = np.gradient(h); n = np.dstack([-gx, gy, np.ones((N, N))]); n /= np.linalg.norm(n, axis=2, keepdims=True)
Image.fromarray(((n * 0.5 + 0.5) * 255).round().astype(np.uint8)).save(out + 'f22_normal.png', optimize=True)
print('wrote', out)
