"""The F-22 out of "FREE - Fighter Jet Collection - Low Poly" by bohmerang (CC-BY 4.0) into the game's form.

  python3 -I tools/model/f22_pack.py <collection.glb> originals/models/jets/      (needs embreex and scipy's numpy)

Takes the pack's F-22 meshes (Airframe, Canopy, Cockpit, InstrGlass, LandingOn: the gear down with its doors open;
LandingOff, the doors shut, only to measure them by), in the game's frame: metres (the source's units x 0.0995: 18.9 m
long, 13.5 m span), +Z nose, +Y up, +X left wing, the wheels on y = 0. The source models every moving thing as a piece
of its own between real seams (flaps, tailplanes, rudders, bay doors with their insides, the nozzles' petals, the gun
in its trough): each is told by its size and place and named for src/f22.js. What can be seen from outside with
everything shut (rays, embree) is the painted skin, sharing one texture layout (unwrap.py): f22_paint.jpg,
f22_normal.png, f22_mr.jpg (tools/paint/f22_paint.py); the rest gets plain materials in src/f22.js by mesh name. The
source is flat-shaded: its normals are smoothed within a crease. Writes f22.gltf.json.
"""
import base64, json, os, struct, sys
import numpy as np
from embreex.rtcore_scene import EmbreeScene
from embreex.mesh_construction import TriangleMesh
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from unwrap import smooth, unwrap
from apart import apart

SC = 0.0995
SIZE, REACH, CONE = 3072, float(os.environ.get('REACH', 1.2)), float(os.environ.get('CONE', 60))   # (the texture's side; how the layout is cut up: tried out for the tightest fit)
src, outdir = sys.argv[1], sys.argv[2].rstrip('/') + '/'
f = open(src, 'rb').read()
n = struct.unpack('<I', f[12:16])[0]
J = json.loads(f[20:20 + n]); BIN = f[20 + n + 8:]
nodes = J['nodes']; par = {c: i for i, x in enumerate(nodes) for c in x.get('children', [])}


def mat(nd):
    M = np.eye(4)
    if 'matrix' in nd: return np.array(nd['matrix']).reshape(4, 4).T
    t = nd.get('translation', [0, 0, 0]); x, y, z, w = nd.get('rotation', [0, 0, 0, 1]); s = nd.get('scale', [1, 1, 1])
    M[:3, :3] = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]) * np.array(s)
    M[:3, 3] = t
    return M


def world(i):
    M = mat(nodes[i])
    while i in par: i = par[i]; M = mat(nodes[i]) @ M
    return M


CT = {5126: np.float32, 5123: np.uint16, 5125: np.uint32, 5121: np.uint8}; NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


def acc(k):
    a = J['accessors'][k]; bv = J['bufferViews'][a['bufferView']]; o = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    nc = NC[a['type']]; dt = np.dtype(CT[a['componentType']]); st = bv.get('byteStride')
    if st and st != dt.itemsize * nc: r = np.stack([np.frombuffer(BIN, dt, nc, o + st * i) for i in range(a['count'])])
    else: r = np.frombuffer(BIN, dt, a['count'] * nc, o)
    return r.reshape(a['count'], nc) if nc > 1 else r


def clip(T, nv, d):
    """the soup split by the plane nv . p = d: (kept where nv . p >= d, the rest)"""
    keep, rest = [], []
    s = T[:, :, :3] @ np.asarray(nv, float) - d
    for t, h in zip(T, s):
        if (h >= -1e-7).all(): keep.append(t); continue
        if (h <= 1e-7).all(): rest.append(t); continue
        for sg, out_ in ((1, keep), (-1, rest)):
            poly = []
            for i in range(3):
                a, b, ha, hb = t[i], t[(i + 1) % 3], sg * h[i], sg * h[(i + 1) % 3]
                if ha >= 0: poly.append(a)
                if ha * hb < 0: poly.append(a + (b - a) * ha / (ha - hb))
            for i in range(1, len(poly) - 1): out_.append(np.array([poly[0], poly[i], poly[i + 1]]))
    z = np.zeros((0, 3, 6))
    return (np.array(keep) if keep else z), (np.array(rest) if rest else z)


def prism(T, planes):
    """what lies inside every plane (nv, d), and the rest"""
    out_ = []; inside = T
    for nv, d in planes: inside, r = clip(inside, nv, d); out_.append(r)
    return inside, np.concatenate(out_)


def weld(T):
    V = T.reshape(-1, 6); u, k = np.unique(np.round(V / 1e-5).astype(np.int64), axis=0, return_inverse=True); k = k.ravel()
    first = np.zeros(len(u), int); first[k] = np.arange(len(V)); I = k.reshape(-1, 3)
    I = I[(I[:, 0] != I[:, 1]) & (I[:, 1] != I[:, 2]) & (I[:, 0] != I[:, 2])]
    return [V[first, :3], V[first, 3:], I]


def fnorm(T): n_ = np.cross(T[:, 1, :3] - T[:, 0, :3], T[:, 2, :3] - T[:, 0, :3]); return n_ / (np.linalg.norm(n_, axis=1, keepdims=True) + 1e-12)


# ---- the source's six meshes as triangle soups (n, 3, 3), in the game's frame
raw = {}
for i, nd in enumerate(nodes):
    if 'mesh' not in nd or not nodes[par[i]].get('name', '').startswith('F-22'): continue
    key = nodes[par[i]]['name'].split('_')[0][4:]; W = world(i)
    for p in J['meshes'][nd['mesh']]['primitives']:
        P = acc(p['attributes']['POSITION']).astype(float); P = (np.c_[P, np.ones(len(P))] @ W.T)[:, :3]
        raw.setdefault(key, []).append(P[acc(p['indices']).ravel().astype(int)].reshape(-1, 3, 3))
raw = {k: np.concatenate(v) for k, v in raw.items()}
ymin = raw['LandingOn'][..., 1].min(); xm = (raw['Airframe'][..., 0].min() + raw['Airframe'][..., 0].max()) / 2
raw = {k: np.stack([-v[..., 2], v[..., 1] - ymin, v[..., 0] - xm], -1) * SC for k, v in raw.items()}


def comps(T, seams=True):
    """a number per triangle, the same through a connected piece; seams: joined only across edges just two faces share"""
    I = np.unique(np.round(T.reshape(-1, 3) / 1e-4).astype(np.int64), axis=0, return_inverse=True)[1].reshape(-1, 3)
    E = np.sort(np.concatenate([I[:, [0, 1]], I[:, [1, 2]], I[:, [2, 0]]]), 1); d = {}
    for e, k in zip(map(tuple, E), np.tile(np.arange(len(T)), 3)): d.setdefault(e, []).append(k)
    p = list(range(len(T)))

    def r(a):
        while p[a] != a: p[a] = p[p[a]]; a = p[a]
        return a
    for fs in d.values():
        if seams and len(fs) != 2: continue
        for g in fs[1:]: p[r(g)] = r(fs[0])
    return np.array([r(i) for i in range(len(T))])


# ---- which piece is which: (lo, hi) its box, k its triangles; x mirrored to the left
def airframe(lo, hi, k, sx):
    sd = 'L' if sx > 0 else 'R'; X0, X1 = (lo[0], hi[0]) if sx > 0 else (-hi[0], -lo[0]); (_, Y0, Z0), (_, Y1, Z1) = lo, hi
    if k > 2000: return 'Hull'
    if k > 100 and Z0 < -9: return 'Stab' + sd
    if k > 100 and X0 > 4.4 and Z1 < -4.2: return 'Aileron' + sd
    if k > 100 and 1.9 < X0 < 2.1 and 4.4 < X1 < 4.6 and Z1 < -4.2: return 'Flap' + sd
    if k > 100 and X1 > 6.7: return 'LeFlap' + sd
    if k > 100 and Y0 > 2.45 and Z1 < -5.2: return 'Rudder' + sd
    if 30 < k < 40 and Z0 < -7.1 and X0 > 0.1: return ('NozUp' if Y0 > 2 else 'NozLo') + sd
    if X0 > 1.4 and X1 < 1.7 and 0.27 < Z0 and Z1 < 1.23 and Y0 > 2.3 and sx < 0: return 'GunDoor' if k == 2 else 'Gun' if k == 50 else 'GunBay'
    if Z0 > -1.8 and Z1 < 2.95 and Y1 < 1.245 and X0 > -0.01:   # (the main bays: two doors each)
        if X1 < 0.36 and Y0 < 1.2: return 'BayIn' + sd
        if X0 > 0.3 and (X1 < 0.93 or k == 59 or (k == 6 and X1 > 1.05)): return 'BayOut' + sd
    if k == 168 and Y0 > 1.2 and Y1 < 1.4: return None   # (the inner doors' links, which would hang across the open bay)
    return 'Rest'


pieces = {}
T = raw['Airframe']; c = comps(T); SN, SU = np.array([0.825, -0.565, 0]), np.array([0.565, 0.825, 0])   # (the side bays' slope: out of it, up along it)
for x in np.unique(c):
    t = T[c == x]; lo, hi = t.min((0, 1)), t.max((0, 1)); sx = 1 if lo[0] + hi[0] >= 0 else -1; m = t * [sx, 1, 1]
    nm = airframe(lo, hi, len(t), sx)
    if nm == 'Rest' and lo[2] > -1 and hi[2] < 2.7 and (m @ SN).min() > 0.31 and (m @ SN).max() < 0.39 and (m @ SU).min() > 1.78 and (m @ SU).max() < 2.51:
        nm = ('SideLo' if (m @ SU).mean() < 2.145 else 'SideHi') + ('L' if sx > 0 else 'R')
    if nm == 'Rest' and lo[2] > -1.8 and hi[2] < 2.95 and hi[1] < 2.1 and not (hi[1] < 1.2 and len(t) < 5): nm = 'WpnBay'   # (the bays' insides and all their fittings)
    if nm: pieces.setdefault('Hull' if nm == 'Rest' else nm, []).append(t)
T = raw['LandingOn']; c = comps(T, False)
for x in np.unique(c):
    t = T[c == x]; lo, hi = t.min((0, 1)), t.max((0, 1)); sx = 1 if lo[0] + hi[0] >= 0 else -1; sd = 'L' if sx > 0 else 'R'
    X0, X1 = (lo[0], hi[0]) if sx > 0 else (-hi[0], -lo[0]); k = len(t)
    if lo[2] > 3: nm = 'NoseDoor' + sd if X0 > 0.12 and hi[1] - lo[1] < 0.35 and (hi[2] - lo[2] > 1.4 or X0 > 0.128) else 'NoseWheel' if k == 716 else 'NoseLeg'
    elif X0 > 2.2: nm = 'MainDoor' + sd
    elif k in (76, 83) and hi[1] < 1.2: nm = 'StrutDoor' + sd
    else: nm = ('MainWheel' if k == 468 else 'MainLeg') + sd
    pieces.setdefault(nm, []).append(t)
T = raw['Cockpit']; c = comps(T, False)
for x in np.unique(c):
    t = T[c == x]; lo, hi = t.min((0, 1)), t.max((0, 1)); k = len(t)
    nm = 'CanFrame' if k == 78 else 'Seat' if k == 234 else 'Sight' if lo[1] > 3.02 and lo[2] > 5.8 else 'Screens' if k == 2 else 'Pit'
    pieces.setdefault(nm, []).append(t)
pieces = {k: np.concatenate(v) for k, v in pieces.items()}
pieces['Canopy'] = raw['Canopy']; g = raw['InstrGlass']; pieces['Sight'] = np.concatenate([pieces['Sight'], g[g[..., 2].min(1) > 0]]); pieces['Lights'] = g[g[..., 2].min(1) < 0]

# ---- the skin: what a ray can leave from with everything shut. The gear's doors laid shut (fitted onto LandingOff to
# ~1 cm; src/f22.js GEAR has the same numbers): a point, the axis (nearly z) and the angle
SHUT = {'MainDoor': ((2.505, 2.067, -2.22), (-0.0025, 0.0359), -75.0), 'StrutDoor': ((1.039, 1.203, -2.15), (0.0028, -0.0288), 110.4), 'NoseDoor': ((0.193, 1.408, 4.13), (0.0038, 0.0119), -39.6)}


def shut(nm, Q):
    if nm[:-1] not in SHUT: return Q
    o, (tx, ty), a = SHUT[nm[:-1]]; sx = 1 if nm[-1] == 'L' else -1; ax = np.array([tx, ty, 1.0]); ax /= np.linalg.norm(ax); a = np.radians(a); q = Q * [sx, 1, 1] - o
    return (q * np.cos(a) + np.cross(ax, q) * np.sin(a) + (q @ ax)[..., None] * ax * (1 - np.cos(a)) + o) * [sx, 1, 1]


SKIN = [k for k in pieces if k == 'Hull' or k[:-1] in ('Stab', 'Aileron', 'Flap', 'LeFlap', 'Rudder', 'NozUp', 'NozLo', 'BayIn', 'BayOut', 'SideLo', 'SideHi', 'MainDoor', 'StrutDoor', 'NoseDoor') or k == 'GunDoor']
allT = np.concatenate([shut(k, pieces[k]) for k in SKIN] + [pieces['Canopy']]); sc = EmbreeScene(); TriangleMesh(sc, allT.astype(np.float32))
rng = np.random.default_rng(3)


def seen(T_, rays=48):
    fn = fnorm(T_); esc = np.zeros(len(T_))
    for w in ((1/3, 1/3, 1/3), (0.6, 0.2, 0.2), (0.2, 0.6, 0.2), (0.2, 0.2, 0.6)):
        o = np.einsum('i,nij->nj', np.array(w), T_) + fn * 0.002
        for _ in range(rays // 4):
            d = rng.normal(size=o.shape); d /= np.linalg.norm(d, axis=1, keepdims=True); d += fn * 1.001; d /= np.linalg.norm(d, axis=1, keepdims=True)
            esc += sc.run(o.astype(np.float32), d.astype(np.float32)) < 0
    return esc / rays


meshes = {}


def put_piece(nm, mt, T_):
    if not len(T_): return
    a = np.linalg.norm(np.cross(T_[:, 1] - T_[:, 0], T_[:, 2] - T_[:, 0]), axis=1); T_ = T_[a > 1e-8]
    V = T_.reshape(-1, 3); Nn = smooth(V, np.arange(len(V)), 50 if mt == 'skin' else 40)
    meshes[(nm, mt)] = weld(np.concatenate([V, Nn], 1).reshape(-1, 3, 6))


for k in SKIN:
    T_ = pieces[k]; e = seen(shut(k, T_)); zc, yc = T_[..., 2].mean(1), T_[..., 1].mean(1); xc = np.abs(T_[..., 0].mean(1))
    if k == 'Hull':   # (the intakes' ducts: inside the hexagon their mouths make, back to the wall they end on)
        sk = (e > 0.03) | (((xc > 2.0) | (yc > 2.55)) & ~((zc < -1.3) & (zc > -3.3) & (xc < 2.85) & (yc < 2.4)) & (zc < 1.5)); inner = ~sk; hot = inner & (zc < -4.6);   # (the coves the flaps and rudders sit in are skin too: they go with a wing that breaks off)
        pit = inner & (zc > 3.85) & (yc > 2.2)
        du = inner & (zc > 0.85) & (zc < 3.6) & (yc > 1.62) & (xc > 0.55) & ~pit
        for mt, m in (('skin', sk), ('hot', hot)): put_piece(k, mt, T_[m])
        c_ = T_.mean(1); g_ = ((np.abs(c_[:, 0]) < 0.33) & (c_[:, 2] > 3) & (c_[:, 2] < 5.3) & (c_[:, 1] < 1.95)) | ((np.abs(c_[:, 0]) > 0.85) & (np.abs(c_[:, 0]) < 2.85) & (c_[:, 2] > -3.3) & (c_[:, 2] < -1.56) & (c_[:, 1] < 2.4))   # (the wheels' bays: only there white)
        put_piece('GearBay', 'bay', T_[inner & ~hot & ~du & g_]); put_piece(k, 'duct', T_[du | (inner & ~hot & ~g_)])
    elif k.startswith('Noz'): put_piece(k, 'skin', T_[e > 0]) ; put_piece(k, 'hot', T_[e <= 0])
    else:
        sk = e > 0.03; put_piece(k, 'skin', T_[sk]); put_piece(k, 'bay' if k[:3] in ('Bay', 'Sid', 'Mai', 'Str', 'Nos', 'Gun') else 'edge', T_[~sk])
# (the leading-edge flaps: cut in two where the wing breaks, between the flaperon and the aileron)
FOLD = 4.49
for sd, sx in (('L', 1), ('R', -1)):
    for mt in ('skin', 'edge'):
        m = meshes.pop(('LeFlap' + sd, mt), None)
        if m is None: continue
        S = np.concatenate([m[0][m[2]], m[1][m[2]]], axis=2); inn, out_ = clip(S, (-sx, 0, 0), -FOLD)
        for io, q in (('In', inn), ('Out', out_)):
            if len(q): meshes[('LeFlap' + io + sd, mt)] = weld(q)
lt = pieces.pop('Lights')
for sd, sx in (('L', 1), ('R', -1)): pieces['Light' + sd] = lt[lt[..., 0].mean(1) * sx > 0]
for k, mt in (('WpnBay', 'bay'), ('Gun', 'metal'), ('GunBay', 'dark'), ('Canopy', 'canopy'), ('CanFrame', 'dark'), ('Seat', 'seat'), ('Pit', 'pit'), ('Screens', 'screen'), ('Sight', 'glass'), ('LightL', 'glass'), ('LightR', 'glass'), ('NoseLeg', 'white'), ('MainLegL', 'white'), ('MainLegR', 'white')):
    if k in pieces: put_piece(k, mt, pieces[k])
# (the wheels: the tyre, and the hub inside its rim)
for k, r in (('NoseWheel', 0.165), ('MainWheelL', 0.2), ('MainWheelR', 0.2)):
    T_ = pieces[k]; mid = (T_.min((0, 1)) + T_.max((0, 1))) / 2; q = T_ - mid; hub = np.hypot(q[..., 1], q[..., 2]).max(1) < r
    if k[0] == 'M':   # (the main wheels' sides are one flat disc in the source: a rim of our own in its place, dished in, with a ring of holes)
        rr = np.hypot(q[..., 1], q[..., 2]); side = np.abs(q[..., 0]).min(1) > 0.12; face = side & (rr.max(1) < 0.3) & ~hub
        half = np.abs(q[face][..., 0]).max(); N_ = 32; an = np.linspace(0, 2 * np.pi, N_ + 1); prof = ((0.284, 0.0), (0.262, 0.002), (0.248, 0.034), (0.128, 0.026), (0.112, 0.0), (0.06, 0.0)); R_, D_ = [], []
        for s_ in (1, -1):
            ring = lambda r, d: np.stack([np.full(N_ + 1, s_ * (half - d)), r * np.cos(an), r * np.sin(an)], 1)
            for (r0, d0), (r1, d1) in zip(prof, prof[1:]):
                A, B_ = ring(r0, d0), ring(r1, d1)
                for i in range(N_): R_ += [[A[i], A[i + 1], B_[i]][::s_], [A[i + 1], B_[i + 1], B_[i]][::s_]]
            for h in range(9):
                t = 2 * np.pi * h / 9; c_ = np.array([s_ * (half - 0.026), 0.188 * np.cos(t), 0.188 * np.sin(t)]); e = [c_ + 0.026 * np.array([0, np.cos(u), np.sin(u)]) for u in np.linspace(0, 2 * np.pi, 13)]
                D_ += [[c_, e[i], e[i + 1]][::s_] for i in range(12)]
        put_piece(k, 'rubber', T_[~hub & ~face]); put_piece(k, 'white', np.concatenate([T_[hub], np.array(R_) + mid])); put_piece(k, 'dark', np.array(D_) + mid); continue
    put_piece(k, 'rubber', T_[~hub]); put_piece(k, 'white', T_[hub])

apart(meshes, list(meshes), first=('Flap', 'Ail', 'LeF', 'Rud', 'Stab', 'Noz'))
# one layout for every painted piece
keys = [k for k in meshes if k[1] == 'skin']; b = 0; Q, M, T, own = [], [], [], []
for k in keys:
    P, Nn, I = meshes[k]
    # (moved apart, so no chart runs from one piece onto the next)
    Q.append(P); M.append(Nn); T.append(I + b); own += [k] * len(I); b += len(P)
Q, M, T = np.concatenate(Q), np.concatenate(M), np.concatenate(T)
vown = np.concatenate([[i] * len(meshes[k][0]) for i, k in enumerate(keys)])
s_, UV, NI = unwrap(Q + vown[:, None] * np.array([0, 100.0, 0]), T.ravel(), size=SIZE, reach=REACH, cone=CONE)
NI = NI.reshape(-1, 3)
for i, k in enumerate(keys):
    t = NI[[o == k for o in own]]; vs, inv = np.unique(t, return_inverse=True)
    meshes[k] = [Q[s_[vs]], M[s_[vs]], inv.reshape(-1, 3), UV[vs]]

out = {'asset': {'version': '2.0', 'generator': 'f22_pack.py'}, 'scene': 0, 'scenes': [{'nodes': []}], 'nodes': [], 'meshes': [],
       'materials': [{'name': 'skin', 'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'metallicRoughnessTexture': {'index': 2}, 'metallicFactor': 1, 'roughnessFactor': 1}, 'normalTexture': {'index': 1}}] +
                    [{'name': m, 'pbrMetallicRoughness': {'baseColorFactor': c + [1], 'metallicFactor': mm, 'roughnessFactor': r}} for m, c, mm, r in
                     (('dark', [.05, .05, .055], 0, .8), ('hot', [.06, .055, .05], .4, .7), ('duct', [.1, .1, .105], 0, .8), ('canopy', [.6, .45, .2], .3, .1), ('white', [.75, .76, .77], .1, .45), ('metal', [.45, .46, .47], .7, .35), ('bay', [.62, .63, .63], .1, .6), ('edge', [.3, .31, .33], .3, .55), ('pit', [.2, .21, .22], .05, .8), ('seat', [.05, .05, .05], 0, .9), ('screen', [.02, .05, .04], 0, .2), ('rubber', [.02, .02, .02], 0, .85), ("glass", [.9, .9, .9], .1, .1))],
       'textures': [{'source': i, 'sampler': 0} for i in range(3)], 'images': [{'uri': 'f22_paint.jpg'}, {'uri': 'f22_normal.png'}, {'uri': 'f22_mr.jpg'}],
       'samplers': [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497}], 'accessors': [], 'bufferViews': [], 'buffers': []}
mi = {m['name']: i for i, m in enumerate(out['materials'])}
blob = bytearray()


def put(arr, target, comp, typ, minmax=False):
    a = np.ascontiguousarray(arr)
    while len(blob) % 4: blob.append(0)
    out['bufferViews'].append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': a.nbytes, 'target': target})
    blob.extend(a.tobytes())
    ac = {'bufferView': len(out['bufferViews']) - 1, 'componentType': comp, 'count': len(a), 'type': typ}
    if minmax: ac['min'] = a.min(0).tolist(); ac['max'] = a.max(0).tolist()
    out['accessors'].append(ac)
    return len(out['accessors']) - 1


for (piece, mt), m in sorted(meshes.items()):
    P, Nn, I = m[:3]; name = piece if mt == 'skin' else piece + '_' + mt
    at = {'POSITION': put(P.astype(np.float32), 34962, 5126, 'VEC3', True), 'NORMAL': put(Nn.astype(np.float32), 34962, 5126, 'VEC3')}
    if len(m) > 3: at['TEXCOORD_0'] = put(m[3].astype(np.float32), 34962, 5126, 'VEC2')
    out['meshes'].append({'name': name, 'primitives': [{'attributes': at, 'indices': put(I.astype(np.uint32).ravel(), 34963, 5125, 'SCALAR'), 'material': mi[mt]}]})
    out['nodes'].append({'name': name, 'mesh': len(out['meshes']) - 1}); out['scenes'][0]['nodes'].append(len(out['nodes']) - 1)
    print(f'{name:22s}', len(I), P.min(0).round(2), P.max(0).round(2))
out['buffers'] = [{'byteLength': len(blob), 'uri': 'data:application/octet-stream;base64,' + base64.b64encode(bytes(blob)).decode()}]
json.dump(out, open(outdir + 'f22.gltf.json', 'w'), separators=(',', ':'))
print('wrote', outdir + 'f22.gltf.json', len(blob))
