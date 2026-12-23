"""The "SU-25" by manilov.ap (CC-BY 4.0) into the game's form.

  python3 -I tools/model/su25_pack.py <su-25.glb> originals/models/jets/

The source is ~390 small meshes (VIFSnnn), each a real part of the airframe between its real seams: they're picked by
number here and named for src/su25.js. Left out: its guided weapons, decals, pilot, spare copies of some parts and the
second, open state of the airbrakes. In the game's frame: metres, +Z nose, +Y up, +X left wing, the main wheels on
y = 0 (the source hangs its nose leg out as in flight, 34 cm lower than the main wheels: here it's pushed up into its
well by that much, so the jet stands level). The open access door by the gun is laid shut; the nose wheel's bay gets a
door of its own, cut out of the belly behind the leg. The painted skin shares one texture layout (unwrap.py):
su25_paint.jpg, su25_normal.png, su25_mr.jpg (tools/paint/su25_paint.py); the rest gets plain materials in src/su25.js
by mesh name. Writes su25.gltf.json.
"""
import base64, json, os, struct, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from unwrap import smooth, unwrap
from apart import apart

SIZE, REACH, CONE = 3072, float(os.environ.get('REACH', 1.6)), float(os.environ.get('CONE', 55))
DROP = 0.34   # (how far the source's main wheels stand above its nose wheel)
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



# ---- the source's meshes by number, as triangle soups in metres, its lowest point (the nose wheel) on 0
raw = {}
for i, nd in enumerate(nodes):
    if 'mesh' not in nd: continue
    me = J['meshes'][nd['mesh']]; k = int(me['name'][4:].split('-')[0]); W = world(i)
    for p in me['primitives']:
        P = acc(p['attributes']['POSITION']).astype(float); P = (np.c_[P, np.ones(len(P))] @ W.T)[:, :3]
        raw.setdefault(k, []).append(P[acc(p['indices']).ravel().astype(int)].reshape(-1, 3, 3))
raw = {k: np.concatenate(v) for k, v in raw.items()}; ymin = min(v[..., 1].min() for v in raw.values())
raw = {k: v - [0, ymin, 0] for k, v in raw.items()}
R = lambda a, b: list(range(a, b + 1))
get = lambda ks: np.concatenate([raw[k] for k in ks])


def turn(T, at, ax, deg):
    at, ax = np.array(at, float), np.array(ax, float); ax /= np.linalg.norm(ax); q = T - at; a = np.radians(deg)
    return at + q * np.cos(a) + np.cross(ax, q) * np.sin(a) + (q @ ax)[..., None] * ax * (1 - np.cos(a))


raw[373] = turn(raw[373], [-0.3336, 1.2009, 3.7884], [0.001, -0.0223, 0.9998], 135.87)   # (the gun's access door, shut)
for k in R(125, 149): raw[k] = raw[k] + [0, DROP, 0]
# (the nose wheel's bay: a door cut out of the belly behind the leg)
NOSE = dict(x=0.19, z0=1.72, z1=2.86)
T6 = np.concatenate([raw[256], np.zeros_like(raw[256])], 2)
door, belly = prism(T6, [((1, 0, 0), -NOSE['x']), ((-1, 0, 0), -NOSE['x']), ((0, 0, 1), NOSE['z0']), ((0, 0, -1), -NOSE['z1']), ((0, -1, 0), -1.45)])
raw[256], raw['nosedoor'] = belly[..., :3], door[..., :3]
sides = lambda T: [('L', T[T[..., 0].mean(1) > 0]), ('R', T[T[..., 0].mean(1) <= 0])]

PIECES = {}   # (name, material) -> soup
def add(nm, mt, T): PIECES.setdefault((nm, mt), []).append(T)
add('Hull', 'skin', get([255, 256, 373, 31, 32, 42, 43, 191, 198, 200, 212, 214, 197, 199, 211, 213, 38, 39, 40, 41, 297, 282, 236, 237] + R(241, 243) + R(245, 254) + R(257, 262) + R(275, 277)))
for k in R(201, 205) + R(215, 219): add('Pylon%d%s' % ([4, 5, 3, 2, 1][(k - 201) % 14], 'L' if k < 210 else 'R'), 'skin', raw[k])   # (1 the innermost .. 5 the outermost)
for sd, fi, fo, ail, fix, el in (('L', (221, 225), (223, 224), (230, 233, 231, 232), (286, 296), (287, 294, 288, 293)), ('R', (220, 227), (222, 226), (229, 234, 228, 235), (283, 295), (285, 291, 284, 290, 289, 292))):
    add('FlapIn' + sd, 'skin', get(fi)); add('FlapOut' + sd, 'skin', get(fo)); add('Aileron' + sd, 'skin', get(ail)); add('Tail' + sd, 'skin', get(fix)); add('Elev' + sd, 'skin', get(el))
for sd, ks in (('L', (269, 270, 274)), ('R', (271, 272, 273))): add('Elev' + sd, 'dark', get(ks))
add('Rudder', 'skin', get((280, 281, 278, 279))); add('Rudder', 'dark', get((267, 268))); add('Damper', 'dark', get((263, 264, 265, 266)))
for sd, up, lo, u2, l2 in (('L', (158, 153), (159, 154), 172, 173), ('R', (157, 156), (160, 155), 174, 186)):
    add('BrakeUp' + sd, 'skin', raw[up[0]]); add('BrakeUp' + sd, 'dark', raw[up[1]]); add('BrakeLo' + sd, 'skin', raw[lo[0]]); add('BrakeLo' + sd, 'dark', raw[lo[1]])
    add('BrakeUp2' + sd, 'dark', raw[u2]); add('BrakeLo2' + sd, 'dark', raw[l2])
for k in list(R(192, 194)) + [196, 206, 207, 208, 210]: add('Rods' + ('L' if k < 200 else 'R'), 'dark', raw[k])
for k, nm in ((195, 'LampL'), (209, 'LampR')): add(nm, 'glass', raw[k])
add('Laser', 'lens', raw[238]); add('Guns', 'metal', get((239, 240)))
add('Duct', 'duct', get((34, 35, 36, 37))); add('Engine', 'dark', get((44, 45))); add('Nozzle', 'hot', get((47, 49)))
add('Canopy', 'canopy', raw[301]); add('CanFrame', 'skin', get((304, 303, 302))); add('Screen', 'canopy', get((298, 299))); add('ScrFrame', 'skin', raw[300])
PIT = {'grey': [306, 308, 309, 310, 315, 316, 317, 318, 319, 320, 321, 322, 323, 349, 350, 360, 361, 362, 365, 366], 'red': [311, 312, 335, 336, 338, 339, 363, 364], 'glass': [334, 307]}
add('Pit', 'pitgrey', get(PIT['grey'])); add('Pit', 'red', get(PIT['red'])); add('Sight', 'glass', get(PIT['glass']))
add('Pit', 'pit', get([k for k in [28, 29, 305] + R(313, 369) if k in raw and not any(k in v for v in PIT.values())]))
add('Well', 'dark', get((46, 48))); add('NoseWell', 'dark', raw[244])
for nm, ks in (('MainDoor', (150, 151)), ('BayDoor', (33, 30))): add(nm + 'L', 'skin', raw[ks[0]]); add(nm + 'R', 'skin', raw[ks[1]])
add('NoseDoor', 'skin', raw[152]); add('NoseBay', 'skin', raw['nosedoor'])
DARK = {102, 103, 121, 122, 123, 124, 127, 130, 135, 136, 142}
for k in R(93, 124):
    mt = 'rubber' if k in (93, 94) else 'hub' if k in (119, 120) else 'dark' if k in DARK else 'gear'
    for sd, T in sides(raw[k]):
        if len(T): add(('MainLow' if raw[k][..., 1].mean() < 0.95 or k in (119, 120) else 'MainLeg') + sd, mt, T)
for k in R(125, 149): add('NoseLeg', 'rubber' if k == 141 else 'hub' if k in (137, 138, 139) else 'green' if k == 140 else 'dark' if k in DARK or k == 147 else 'gear', raw[k])

meshes = {}
for (nm, mt), l in PIECES.items():
    T_ = np.concatenate(l) - [0, DROP, 0]; a = np.linalg.norm(np.cross(T_[:, 1] - T_[:, 0], T_[:, 2] - T_[:, 0]), axis=1); T_ = T_[a > 1e-8]
    V = T_.reshape(-1, 3); meshes[(nm, mt)] = weld(np.concatenate([V, smooth(V, np.arange(len(V)), 42)], 1).reshape(-1, 3, 6))
apart(meshes, list(meshes), first=('Flap', 'Ail', 'Elev', 'Rud', 'Brake'))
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

out = {'asset': {'version': '2.0', 'generator': 'su25_pack.py'}, 'scene': 0, 'scenes': [{'nodes': []}], 'nodes': [], 'meshes': [],
       'materials': [{'name': 'skin', 'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'metallicRoughnessTexture': {'index': 2}, 'metallicFactor': 1, 'roughnessFactor': 1}, 'normalTexture': {'index': 1}}] +
                    [{'name': m} for m in ('dark', 'hot', 'duct', 'canopy', 'gear', 'metal', 'pit', 'pitgrey', 'red', 'glass', 'lens', 'rubber', 'hub', 'green', 'liner')],
       'textures': [{'source': i, 'sampler': 0} for i in range(3)], 'images': [{'uri': 'su25_paint.jpg'}, {'uri': 'su25_normal.png'}, {'uri': 'su25_mr.jpg'}],
       'samplers': [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497}], 'accessors': [], 'bufferViews': [], 'buffers': []}
# a liner just inside the nose's lower skin, behind the shut access doors: their edges leave slits one could see through
H = meshes[('Hull', 'skin')]; TR = H[0][H[2]]; TR = TR[(TR[:, :, 2].max(1) > 3.2) & (TR[:, :, 2].min(1) < 4.8)]
zs, an = np.linspace(3.40, 4.62, 15), np.radians(np.linspace(-200, 20, 23)); rad = np.full((len(zs), len(an)), np.nan)
e1, e2 = TR[:, 1] - TR[:, 0], TR[:, 2] - TR[:, 0]
for a, z in enumerate(zs):
    for b_, t in enumerate(an):
        d = np.array([np.cos(t), np.sin(t), 0]); o = np.array([0, 1.15, z]); h = np.cross(d, e2); de = (e1 * h).sum(1); de[np.abs(de) < 1e-9] = 1e-9; s0 = o - TR[:, 0]; u = (s0 * h).sum(1) / de; q = np.cross(s0, e1); v = (q @ d) / de; r = (e2 * q).sum(1) / de
        r = r[(u >= 0) & (v >= 0) & (u + v <= 1) & (r > 0.1)]; rad[a, b_] = r.max() if len(r) else np.nan
med = np.array([[np.nanmedian(rad[max(0, a - 1):a + 2, max(0, b_ - 1):b_ + 2]) for b_ in range(len(an))] for a in range(len(zs))])
rad = np.where(np.isnan(rad) | (np.abs(rad - med) > 0.06), med, rad) - 0.014
Lp = np.array([[r * np.cos(t), 1.15 + r * np.sin(t), z] for row, z in zip(rad, zs) for r, t in zip(row, an)]); W = len(an)
Li = np.array([t for a in range(len(zs) - 1) for b_ in range(W - 1) for t in ((a * W + b_, a * W + b_ + 1, a * W + W + b_), (a * W + b_ + 1, a * W + W + b_ + 1, a * W + W + b_))])
Ln = np.array([[np.cos(t), np.sin(t), 0] for _ in zs for t in an]); meshes[('Liner', 'liner')] = [Lp, Ln, Li]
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
json.dump(out, open(outdir + 'su25.gltf.json', 'w'), separators=(',', ':'))
print('wrote', outdir + 'su25.gltf.json', len(blob))
