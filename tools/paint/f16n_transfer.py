"""(Used by f16n_paint.py.) The new F-16's skin as the old F-16 has it (f16.gltf.json: its paint f16_1.jpg, metal / roughness f16_2.jpg,
normal map f16_3.png): its colours, finish, panel lines, receptacle and nozzle, onto the new model's own atlas.

Both are F-16s in the same frame: the old one is first fitted onto the new one (a scale and shift per axis, then a smooth
local warp, so each place on the new skin finds the same place on the old one), then every texel of the new atlas looks
up the nearest point of the old skin facing the same way and takes its colour and finish; its normal (the old normal
map turned into a direction) is written back into the new skin's own tangent frame, so the grooves and the old model's
rounder shape show on the low-poly skin. Texels with no good match take the nearest that has one.
Leaves, per texel of the new atlas (ty, tx): pos, nrm, and the old skin's col, mr, nmap there, with ok / qd / qf
(matched; distance; facing).
"""
import base64, json
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
from scipy.spatial import cKDTree

D = 'originals/models/jets/'
SIZE = 2048


def load(path, want):
    j = json.load(open(D + path)); u = j['buffers'][0]['uri']
    B = base64.b64decode(u.split(',')[1]) if u.startswith('data') else open(D + u, 'rb').read()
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
            N = acc(p['attributes']['NORMAL']) @ np.linalg.inv(W[:3, :3]); N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-12
            Tg = acc(p['attributes']['TANGENT']) if 'TANGENT' in p['attributes'] else None
            if Tg is not None: Tg = np.c_[Tg[:, :3] @ W[:3, :3].T, Tg[:, 3]]
            return P, N, acc(p['attributes']['TEXCOORD_0']), acc(p['indices']).reshape(-1, 3), Tg


oP, oN, oUV, oI, oTg = load('f16.gltf.json', 'Exterior_ExteriorShader_0')
nP, nN, nUV, nI, _ = load('f16n.gltf.json', 'Airframe')
tex = lambda f: np.asarray(Image.open(D + f).convert('RGB')).astype(float)
oCol, oMR, oNrm = tex('f16_1.jpg'), tex('f16_2.jpg'), tex('f16_3.png')


def tri_frames(P, UV, I):
    """per triangle: dP/du and dP/dv (what three.js derives on screen for a normal map without tangents)"""
    p0, p1, p2 = P[I[:, 0]], P[I[:, 1]], P[I[:, 2]]; t0, t1, t2 = UV[I[:, 0]], UV[I[:, 1]], UV[I[:, 2]]
    e1, e2 = p1 - p0, p2 - p0; d1, d2 = t1 - t0, t2 - t0
    det = d1[:, 0] * d2[:, 1] - d2[:, 0] * d1[:, 1]; det = np.where(np.abs(det) < 1e-14, 1e-14, det)
    Tu = (e1 * d2[:, 1:2] - e2 * d1[:, 1:2]) / det[:, None]; Tv = (e2 * d1[:, 0:1] - e1 * d2[:, 0:1]) / det[:, None]
    return Tu, Tv


def samples(P, I, k):
    A, B_, C = P[I[:, 0]], P[I[:, 1]], P[I[:, 2]]
    r = np.random.default_rng(1).random((len(I), k, 2)); f = r.sum(-1) > 1; r[f] = 1 - r[f]
    S = A[:, None] + r[..., :1] * (B_ - A)[:, None] + r[..., 1:] * (C - A)[:, None]
    return S.reshape(-1, 3), np.repeat(np.arange(len(I)), k)


# ---- fit the old skin onto the new: per-axis scale and shift, then a smooth local warp (moving the new points onto
# the old). Points are matched in position and facing together (6-D: the wings are thin, their two sides a few cm apart)
WN = 0.5                                                   # (metres a unit of normal counts as)
oS, oT = samples(oP, oI, 4)
oFN = np.cross(oP[oI[:, 1]] - oP[oI[:, 0]], oP[oI[:, 2]] - oP[oI[:, 0]]); oFN /= np.linalg.norm(oFN, axis=1, keepdims=True) + 1e-12
otree = cKDTree(np.c_[oS, WN * oFN[oT]])
X, XT = samples(nP, nI, 2)
nFN = np.cross(nP[nI[:, 1]] - nP[nI[:, 0]], nP[nI[:, 2]] - nP[nI[:, 0]]); nFN /= np.linalg.norm(nFN, axis=1, keepdims=True) + 1e-12
XN = nFN[XT]
s, t = np.ones(3), np.zeros(3)
for it in range(20):
    d, idx = otree.query(np.c_[X * s + t, WN * XN]); m = d < np.percentile(d, 85)
    for a in range(3): s[a], t[a] = np.linalg.lstsq(np.c_[X[m, a], np.ones(m.sum())], oS[idx[m], a], rcond=None)[0]
G = X * s + t; off = np.zeros_like(G)
gtree = cKDTree(G)
nb = gtree.query_ball_point(G, 0.35)
for it in range(4):
    d, idx = otree.query(np.c_[G + off, WN * XN]); raw = oS[idx] - (G + off)
    w = ((d <= 0.25) & ((oFN[oT[idx]] * XN).sum(1) > 0.7)).astype(float); raw *= w[:, None]
    sm = np.array([raw[l].sum(0) / max(w[l].sum(), 1) for l in nb])
    off += 0.8 * sm
    print('warp', it, 'median gap', np.median(d).round(4))
def warp(Y, YN):
    i = cKDTree(np.c_[G, WN * XN]).query(np.c_[Y * s + t, WN * YN])[1]; return Y * s + t + off[i]

# ---- rasterise the new atlas: per texel its triangle and barycentrics (big triangles first where the atlas is shared)
tri = -np.ones((SIZE, SIZE), np.int64); bary = np.zeros((SIZE, SIZE, 3))
fa = np.linalg.norm(np.cross(nP[nI[:, 1]] - nP[nI[:, 0]], nP[nI[:, 2]] - nP[nI[:, 0]]), axis=1)
for ti in np.argsort(-fa):
    uv = nUV[nI[ti]] * SIZE
    x0, y0 = np.maximum(np.floor(uv.min(0)).astype(int), 0); x1, y1 = np.minimum(np.ceil(uv.max(0)).astype(int), SIZE - 1)
    if x1 < x0 or y1 < y0: continue
    xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + .5, np.arange(y0, y1 + 1) + .5)
    a, b, c = uv; den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
    if abs(den) < 1e-12: continue
    l1 = ((b[1] - c[1]) * (xs - c[0]) + (c[0] - b[0]) * (ys - c[1])) / den; l2 = ((c[1] - a[1]) * (xs - c[0]) + (a[0] - c[0]) * (ys - c[1])) / den; l3 = 1 - l1 - l2
    m = (l1 >= -0.02) & (l2 >= -0.02) & (l3 >= -0.02)
    yy, xx = (ys[m] - .5).astype(int), (xs[m] - .5).astype(int); keep = tri[yy, xx] < 0
    tri[yy[keep], xx[keep]] = ti; bary[yy[keep], xx[keep]] = np.c_[l1[m][keep], l2[m][keep], l3[m][keep]]
used = tri >= 0; ty, tx = np.nonzero(used); T = tri[ty, tx]; W3 = bary[ty, tx]
pos = np.einsum('ik,ikj->ij', W3, nP[nI[T]]); nrm = np.einsum('ik,ikj->ij', W3, nN[nI[T]]); nrm /= np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-12
print('texels', len(T))

# ---- nearest point of the old skin facing the same way: candidates from the samples, then exact closest points
Rs = np.linalg.inv(np.diag(s))   # (normals through the fit's scale)
oTu, oTv = tri_frames(oP, oUV, oI)


def closest(p, a, b, c):
    ab, ac, ap = b - a, c - a, p - a
    d1, d2 = (ab * ap).sum(-1), (ac * ap).sum(-1)
    bp = p - b; d3, d4 = (ab * bp).sum(-1), (ac * bp).sum(-1)
    cp = p - c; d5, d6 = (ab * cp).sum(-1), (ac * cp).sum(-1)
    va = d3 * d6 - d5 * d4; vb = d5 * d2 - d1 * d6; vc = d1 * d4 - d3 * d2
    den = np.where(np.abs(va + vb + vc) < 1e-18, 1e-18, va + vb + vc); v = vb / den; w = vc / den
    uvw = np.stack([1 - v - w, v, w], -1)
    # (outside the triangle: clamp onto the nearest edge)
    out = (uvw < 0).any(-1)
    if out.any():
        best = None
        for (e0, e1, i0, i1) in ((a, b, 0, 1), (b, c, 1, 2), (c, a, 2, 0)):
            ed = e1 - e0; tt = np.clip(((p - e0) * ed).sum(-1) / np.maximum((ed * ed).sum(-1), 1e-18), 0, 1)
            q = e0 + tt[..., None] * ed; dd = ((p - q) ** 2).sum(-1)
            bw = np.zeros(uvw.shape); bw[..., i0] = 1 - tt; bw[..., i1] = tt
            if best is None: best = (dd, bw)
            else: sel = dd < best[0]; best = (np.where(sel, dd, best[0]), np.where(sel[..., None], bw, best[1]))
        uvw = np.where(out[..., None], best[1], uvw)
    q = uvw[..., :1] * a + uvw[..., 1:2] * b + uvw[..., 2:] * c
    return q, uvw


K = 12
def plane(Tv_, N_): return Tv_ - (Tv_ * N_).sum(1, keepdims=True) * N_
col = np.zeros((len(T), 3)); mr = np.zeros((len(T), 3)); nmap = np.zeros((len(T), 3)); ok = np.zeros(len(T), bool); qd = np.zeros(len(T)); qf = np.zeros(len(T))
nTu, nTv = tri_frames(nP, nUV, nI)


def bilinear(img, uv):
    h, w = img.shape[:2]; x = (uv[:, 0] % 1) * w - .5; y = (uv[:, 1] % 1) * h - .5
    return np.stack([ndi.map_coordinates(img[..., c], [y, x], order=1, mode='wrap') for c in range(3)], -1)


for c0 in range(0, len(T), 150000):
    sl = slice(c0, c0 + 150000); nn = nrm[sl] @ Rs; nn /= np.linalg.norm(nn, axis=1, keepdims=True); p = warp(pos[sl], nrm[sl])
    _, cand = otree.query(np.c_[p, WN * nn], K); ct = oT[cand]                                   # (candidate old triangles)
    A, B_, C = oP[oI[ct, 0]], oP[oI[ct, 1]], oP[oI[ct, 2]]
    q, uvw = closest(p[:, None], A, B_, C)
    dist = np.linalg.norm(q - p[:, None], axis=-1); face = (oFN[ct] * nn[:, None]).sum(-1)
    score = dist + 0.5 * (face < 0.35)
    k = np.argmin(score, 1); r = np.arange(len(k)); t_ = ct[r, k]; bw = uvw[r, k]
    good = (dist[r, k] < 0.3) & (face[r, k] >= 0.35)
    ouv = np.einsum('ik,ikj->ij', bw, oUV[oI[t_]])
    col[sl] = bilinear(oCol, ouv); mr[sl] = bilinear(oMR, ouv)
    # the old normal: decoded as three.js does it (no tangents: from dP/du, dP/dv, the map's y flipped as glTF has it)
    m = bilinear(oNrm, ouv) / 255 * 2 - 1; m[:, 1] *= -1
    on = np.einsum('ik,ikj->ij', bw, oN[oI[t_]]); on /= np.linalg.norm(on, axis=1, keepdims=True)
    if oTg is not None:   # (the old skin has tangents: three.js uses them, and doesn't flip the map's y)
        m[:, 1] *= -1
        tg = np.einsum('ik,ikj->ij', bw, oTg[oI[t_], :3]); tg = plane(tg, on); tg /= np.linalg.norm(tg, axis=1, keepdims=True) + 1e-12
        bt = np.cross(on, tg) * np.sign(oTg[oI[t_, 0], 3])[:, None]
        wn = tg * m[:, :1] + bt * m[:, 1:2] + on * m[:, 2:]
    else:
        tu, tv = plane(oTu[t_], on), plane(oTv[t_], on); sc = 1 / np.sqrt(np.maximum((tu * tu).sum(1), (tv * tv).sum(1)))[:, None]
        wn = tu * sc * m[:, :1] + tv * sc * m[:, 1:2] + on * m[:, 2:]
    wn /= np.linalg.norm(wn, axis=1, keepdims=True)
    wn = wn @ Rs; wn /= np.linalg.norm(wn, axis=1, keepdims=True)                 # (back into the new frame)
    # ...written in the new skin's frame: solve wn = a*tu' + b*tv' + c*N
    N_ = nrm[sl]; tu2, tv2 = plane(nTu[T[sl]], N_), plane(nTv[T[sl]], N_); sc2 = 1 / np.sqrt(np.maximum((tu2 * tu2).sum(1), (tv2 * tv2).sum(1)))[:, None]
    tu2, tv2 = tu2 * sc2, tv2 * sc2
    cz = (wn * N_).sum(1); rest = wn - cz[:, None] * N_
    g11, g12, g22 = (tu2 * tu2).sum(1), (tu2 * tv2).sum(1), (tv2 * tv2).sum(1); r1, r2 = (rest * tu2).sum(1), (rest * tv2).sum(1)
    det = np.maximum(g11 * g22 - g12 * g12, 1e-9); ca = (r1 * g22 - r2 * g12) / det; cb = (r2 * g11 - r1 * g12) / det
    enc = np.c_[ca, -cb, np.maximum(cz, 0.05)]; enc /= np.linalg.norm(enc, axis=1, keepdims=True)
    enc[~good] = [0, 0, 1]
    nmap[sl] = enc; ok[sl] = good; qd[sl] = dist[r, k]; qf[sl] = face[r, k]
    print(c0, 'matched', good.mean().round(3))


# texels with no good match: from the nearest matched texel on the skin (position and facing), never across the atlas
miss = ~ok
if miss.any():
    ft = cKDTree(np.c_[pos[ok], WN * nrm[ok]]); j_ = np.nonzero(ok)[0][ft.query(np.c_[pos[miss], WN * nrm[miss]])[1]]
    col[miss] = col[j_]; mr[miss] = mr[j_]; nmap[miss] = [0, 0, 1]


