"""The F-22's skin (its painted pieces share one layout, tools/model/f22_pack.py): a light grey-blue and a darker grey in big
soft-edged fields, lighter grey edges all round the wings, tailplanes and fins, a low sheen. No markings at all.

Each texel knows its place on the airframe (the gear doors taken as shut, so the paint runs on across them) and which
way it faces: what faces up or down takes the plan view's paint, the fins their own side view's. Panels and doors with
sawtoothed front and back edges as fine dark lines with a slight groove (the normal map comes from the same lines), a
strip of lighter tape round the weapon bays' doors, a soft mottle and grain.

  python3 tools/paint/f22_paint.py originals/models/jets/
"""
import sys, os, json, base64
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

out = sys.argv[1].rstrip('/') + '/'
N = 2048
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
# (the doors shut: src/f22.js GEAR)
SHUT = {'MainLegL': (0.998, 1.095, 108), 'MainLegR': (-1.038, 1.078, -108), 'MainDoorL': (2.634, 2.025, -107.5), 'MainDoorR': (-2.661, 2.021, 107.5), 'NoseDoorL': (0.422, 1.335, -124.5), 'NoseDoorR': (-0.412, 1.343, 124.5)}
P, NV, UV, I, G = [], [], [], [], []; b = 0
for k, nm in enumerate(names):
    p, nv, uv, i = load(GL, nm)
    if nm in SHUT:
        x, y, a = SHUT[nm]; c, s_ = np.cos(np.radians(a)), np.sin(np.radians(a)); q = p - [x, y, 0]; p = np.c_[x + q[:, 0] * c - q[:, 1] * s_, y + q[:, 0] * s_ + q[:, 1] * c, p[:, 2]]; nv = np.c_[nv[:, 0] * c - nv[:, 1] * s_, nv[:, 0] * s_ + nv[:, 1] * c, nv[:, 2]]
    P.append(p); NV.append(nv); UV.append(uv); I.append(i + b); G += [k] * len(i); b += len(p)
P, NV, UV, I, G = np.concatenate(P), np.concatenate(NV), np.concatenate(UV), np.concatenate(I), np.array(G)
fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]]); fa = np.linalg.norm(fn, axis=1); fn /= fa[:, None] + 1e-12
fc = P[I].mean(1)
isStab = np.array([names[g].startswith('Stab') for g in G]); isFin = np.array([names[g].startswith('Rudder') for g in G]) | ((np.abs(fc[:, 0]) > 1.35) & (fc[:, 2] < -2.4) & (fc[:, 1] > 2.42) & (np.abs(fn[:, 0]) > 0.55)) | (fc[:, 1] > 2.7) & (np.abs(fc[:, 0]) > 1.3)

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
plan = lambda q: np.c_[np.abs(q[:, 0]), q[:, 2]]
fin2 = lambda q: np.c_[q[:, 2], (q[:, 1] - 2.4) * 1.13]
gearD = np.array([names[g][:8] in ('MainDoor', 'NoseDoor', 'MainLegL', 'MainLegR') for g in G])
dW = outline(~isFin & ~isStab & (fc[:, 0] > -0.2), plan)(pos); dS = outline(isStab & (fc[:, 0] > 0), plan)(pos); dF = outline(isFin & (fc[:, 0] > 0), fin2)(pos)
edge = np.where(FIN, dF, np.where(STAB, dS, dW)); lim = np.where(FIN, 0.15, np.where(STAB, 0.13, 0.13))
flat = np.where(FIN, 1, ss(0.3, 0.6, np.abs(nrm[:, 1])))
trim = np.clip((lim - edge) / 0.012 + 0.5, 0, 1) * flat * np.where(FIN | STAB, 1, ss(1.95, 2.05, ax_))   # (the wings', tailplanes' and fins' light edges)

# ---- the two greys: big fields, their edges wandering a little and soft
def noise3(q, scale, seed):
    r = np.random.default_rng(seed).random((48, 48, 48)); return ndi.map_coordinates(r, ((q / scale) + 20).T, order=1, mode='wrap') - 0.5
wob = (noise3(pos, 0.9, 1) + 0.5 * noise3(pos, 0.4, 2)) * 0.5
def field(poly, f=plan, soft=0.1):
    """how far inside a polygon (metres, soft edged), wandering"""
    q = f(pos); pts = np.array(poly, float); lo = pts.min(0) - 1; sz = ((pts.max(0) + 1 - lo) / C).astype(int); im = Image.new('1', tuple(int(v) for v in sz)); ImageDraw.Draw(im).polygon([tuple((p - lo) / C) for p in pts], fill=1)
    m = np.asarray(im); d = ndi.gaussian_filter((ndi.distance_transform_edt(m) - ndi.distance_transform_edt(~m)) * C, 4)
    v = ndi.map_coordinates(d, ((q - lo) / C - 0.5)[:, ::-1].T, order=1, mode='constant', cval=-1); return ss(-soft, soft, v + wob * 0.55)
top = ss(-0.12, 0.2, nv_[ty, tx][:, 1])   # (the smoothed normals: no steps from face to face)
dark = np.zeros(len(T))
# (on top: the nose behind the radome to round the canopy, the back between the wings, a field across each wing, the tail's)
for poly in ([(-1, 8.1), (0.5, 7.9), (0.95, 6.3), (0.75, 5.0), (0.35, 4.3), (-1, 4.2)],
             [(-1, 3.0), (0.7, 3.3), (1.3, 2.2), (2.1, 0.8), (3.3, -0.9), (3.0, -2.4), (1.7, -2.2), (0.9, -3.3), (-1, -3.0)],
             [(4.0, -1.0), (5.0, -1.7), (5.7, -3.2), (5.0, -4.4), (3.7, -3.6), (3.6, -2.0)],
             [(-1, -4.3), (0.7, -4.6), (1.3, -5.2), (1.1, -6.6), (-1, -6.6)]): dark = np.maximum(dark, field(poly) * top * ~STAB)
dark = np.where(STAB, np.maximum(field([(1.6, -5.6), (2.6, -5.9), (3.7, -6.8), (3.2, -8.0), (1.6, -7.6)]) * top, 0), dark)
dark = np.where(FIN, np.maximum(field([(-2.4, -0.2), (-4.3, 1.5), (-5.6, 1.7), (-6.2, 0.4), (-5.0, -0.2)], fin2), field([(-4.7, 2.4), (-5.6, 3.2), (-6.6, 3.2), (-6.2, 2.2)], fin2)), dark)
dark *= 1 - trim

# ---- lines: panels and doors laid out in plan (right side mirrored), on the skin facing that way
CX, CZ, X0, Z1, D = 1400, 1960, -7.0, 10.2, 0.01
def saw(a, b_, period=0.3, amp=0.1, phase=1):
    a, b_ = np.array(a, float), np.array(b_, float); L_ = np.linalg.norm(b_ - a); n = max(2, int(round(L_ / period)) * 2); d = (b_ - a) / L_; perp = np.array([-d[1], d[0]])
    return [tuple(a + (b_ - a) * k / n + perp * (amp * phase if k % 2 else 0)) for k in range(n + 1)]
def panel(x0, x1, z0, z1, front=True, back=True):
    return (saw((x0, z1), (x1, z1)) if front else [(x0, z1), (x1, z1)]) + (saw((x1, z0), (x0, z0)) if back else [(x1, z0), (x0, z0)])
def lines(polys, opens=(), w=1):
    im = Image.new('L', (CX * 2, CZ * 2), 0); d = ImageDraw.Draw(im); f = lambda p: ((p[0] - X0) / D * 2, (Z1 - p[1]) / D * 2)
    for pts in polys: d.line([f(p) for p in pts] + [f(pts[0])], fill=255, width=2 * w, joint='curve')
    for pts in opens: d.line([f(p) for p in pts], fill=255, width=2 * w, joint='curve')
    return ndi.gaussian_filter(np.asarray(im.resize((CX, CZ), Image.BOX), float) / 255, 0.5)
both = lambda L_: L_ + [[(-x, z) for x, z in p] for p in L_]
TOPP = [panel(-0.33, 0.33, 2.2, 3.1), panel(-0.36, 0.36, 0.7, 1.9), panel(-0.36, 0.36, -1.0, 0.4), panel(-0.36, 0.36, -2.6, -1.3)] + both([
    panel(0.62, 1.15, 2.7, 3.5), panel(0.5, 1.25, 0.6, 2.0), panel(0.5, 1.3, -1.2, 0.3), panel(0.42, 1.25, -3.2, -1.5), panel(0.4, 1.2, -4.9, -3.5),
    panel(2.5, 3.4, -1.9, -0.9), panel(3.6, 4.4, -2.6, -1.8), panel(4.7, 5.3, -3.3, -2.6), panel(2.4, 3.2, -3.4, -2.4)])
TOPO = both([saw((0.0, 8.35), (0.75, 7.75)), [(2.12, 1.6), (2.12, -3.8)], [(4.53, -0.9), (4.53, -3.9)], [(1.45, 3.6), (1.5, 1.2), (1.45, -2.4)]])
BOTP = [panel(-0.5, 0.5, 6.6, 7.4), panel(-0.45, 0.45, -1.9, -0.9), panel(-0.45, 0.45, -3.6, -2.2)] + both([panel(0.6, 0.98, -3.4, -2.4), panel(0.35, 1.0, -5.2, -3.9), panel(2.9, 3.7, -2.9, -1.4), panel(3.9, 4.4, -3.3, -2.2), panel(4.7, 5.3, -3.6, -2.7), panel(0.2, 0.9, 3.7, 4.2)])
BOTO = both([saw((0.0, 8.35), (0.75, 7.75)), [(4.53, -0.9), (4.53, -3.9)], [(2.12, 0.9), (2.12, -0.5)], [(0.0, 4.6), (0.5, 4.5)]])
# (round the bays' doors: the cut itself, and a strip of tape outside it with a sawtoothed front and back)
BAY = [(0.07, 0.55), (0.55, 1.03)]; doors = both([[(a, -0.42), (a, 3.5), (c, 3.5), (c, -0.42)] for a, c in BAY])
bayT = both([panel(0.02, 1.08, -0.5, 3.58)])
def look(img, q=None):
    q = pos if q is None else q; return ndi.map_coordinates(img, ((Z1 - q[:, 2]) / D - 0.5, (q[:, 0] - X0) / D - 0.5), order=1, mode='constant')
up, dn = (nrm[:, 1] > 0.35) & ~FIN & ~STAB, (nrm[:, 1] < -0.35) & ~FIN & ~STAB
line = look(lines(TOPP, TOPO)) * up + look(lines(BOTP + doors, BOTO)) * dn
tape = look(ndi.maximum_filter(lines(bayT, w=4), 3)) * dn
# (the side bays' doors, on the slope; the fins' and tailplanes' own lines)
side = np.abs(nrm[:, 0] * np.sign(px) - 0.707) < 0.25; v = (ax_ - 1.56 + py - 1.45) * 0.7071
rect = lambda a, b_, lo, hi, w: np.clip(1 - np.abs(np.maximum(np.maximum(lo - a, a - hi) * 0 + np.abs(a - (lo + hi) / 2) - (hi - lo) / 2, b_)) / w, 0, 1)
inz = np.maximum(0.35 - pz, pz - 3.5); inv_ = np.abs(v) - 0.27
sd = np.maximum(inz, inv_); line = np.maximum(line, side * (nrm[:, 1] < 0) * (np.clip(1 - np.abs(sd) / 0.009, 0, 1) + np.clip(1 - np.abs(v) / 0.009, 0, 1) * (inz < 0)))
tape = np.maximum(tape, side * (nrm[:, 1] < 0) * (sd > 0) * np.clip((0.055 - sd) / 0.01, 0, 1))
f = fin2(pos)
line = np.maximum(line, FIN * np.clip(1 - np.abs(f[:, 1] - 0.55 - 0.02 * f[:, 0]) / 0.009, 0, 1) * (edge > 0.1))
line = np.maximum(line, FIN * np.clip(1 - np.abs(f[:, 1] - 2.35 - 0.02 * f[:, 0]) / 0.009, 0, 1) * (edge > 0.1))
line = np.clip(line, 0, 1); tape = np.clip(tape, 0, 1)
# (the radome a shade darker and plain, sealed at the sawtoothed line)
rad = ss(-0.03, 0.03, pz - (8.35 - 0.8 * ax_))

# ---- colour, finish
def noise(scale):
    n = rng.random((N // scale + 2, N // scale + 2)); return np.array(Image.fromarray((n * 255).astype(np.uint8)).resize((N, N), Image.BICUBIC)).astype(float) / 255 - 0.5
big = noise3(pos, 0.6, 5) + 0.5 * noise3(pos, 0.25, 6); streak = noise3(pos * [1, 1, 0.12], 0.12, 7)
LIGHT, DARK, TRIM = np.array([118, 123, 130.]), np.array([76, 81, 89.]), np.array([141, 146, 151.])
col = LIGHT + (DARK - LIGHT) * dark[:, None]
col = col + (np.array([96, 101, 108.]) - col) * (rad * 0.8)[:, None] * (1 - trim[:, None])
col = col + (TRIM - col) * np.maximum(trim, tape * 0.7)[:, None]
belly = ss(0.1, 0.5, -nrm[:, 1])
col *= (1 + 0.05 * big + 0.045 * streak - 0.05 * belly * np.clip(big + streak, 0, 1))[:, None]
col *= (1 - 0.34 * line)[:, None]
full = np.zeros((N, N, 3)); full[ty, tx] = col; L1 = np.zeros((N, N)); L1[ty, tx] = line; B1 = np.zeros((N, N)); B1[ty, tx] = big; TR = np.zeros((N, N)); TR[ty, tx] = np.maximum(trim, tape)
_, (iy, ix) = ndi.distance_transform_edt(~used, return_indices=True)   # (texels nobody owns take their neighbour's)
full, L1, B1, TR = full[iy, ix], L1[iy, ix], B1[iy, ix], TR[iy, ix]
full += 1.6 * ndi.gaussian_filter(rng.normal(0, 1, (N, N)), 0.7)[..., None]
Image.fromarray(np.clip(full, 0, 255).astype(np.uint8)).save(out + 'f22_paint.jpg', quality=92)
mr = np.zeros((N, N, 3)); mr[..., 1] = np.clip(0.47 + 0.09 * B1 + 0.12 * L1 + 0.05 * TR, 0, 1) * 255; mr[..., 2] = 0.38 * 255
Image.fromarray(mr.astype(np.uint8)).resize((1024, 1024)).save(out + 'f22_mr.jpg', quality=90)
h = -ndi.gaussian_filter(L1, 1.0) * 1.3; gy, gx = np.gradient(h); n = np.dstack([-gx, gy, np.ones((N, N))]); n /= np.linalg.norm(n, axis=2, keepdims=True)
Image.fromarray(((n * 0.5 + 0.5) * 255).round().astype(np.uint8)).save(out + 'f22_normal.png', optimize=True)
print('wrote', out)
