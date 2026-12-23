"""The F-22 from "F22 Raptor" by Aleksander Kähler (CC-BY 4.0, https://sketchfab.com/3d-models/f22-raptor-e765eb495f0546d7a94fcf48db53ee3b) into the game's form.

  python3 -I tools/model/f22_pack.py <f22.glb> originals/models/jets/

The source is already modelled in pieces (fuselage, canopy, flaps, tailplanes, rudders, each gear leg, wheel and door),
at about its real size, nose +Z, left wing +X. Its transforms are baked, it's scaled x 1.045 (18.9 m long), stood with its
wheels on y = 0, and the pieces named for src/f22.js. The painted pieces (material 'skin') share a texture layout made
here (unwrap.py): f22_paint.jpg, f22_normal.png, f22_mr.jpg (tools/paint/f22_paint.py); the others get their materials in
src/f22.js, by mesh name. The ground disc under the source and its wheels' 10,000-triangle rims are left out (the
rims are built in code). Writes f22.gltf.json.
"""
import base64, json, os, struct, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from unwrap import unwrap

SC = 1.045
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


# the source's nodes -> our pieces (its materials: Camoflage the painted skin, Fuselage_Black the insides and undersides)
GROUPS = [('Left_Outer_Flap', 'AileronL'), ('Right_Outer_Flap', 'AileronR'), ('Left_Inner_Flap', 'FlapL'), ('Right_Inner_Flap', 'FlapR'),
          ('Left_Elevator', 'StabL'), ('Right_Elevator', 'StabR'), ('Left_Yaw', 'RudderL'), ('Right_Yaw', 'RudderR'),
          ('Left_Front_Landing_Gear_Fuselage', 'NoseDoorL'), ('Right_Front_Landing_Gear_Fuselage', 'NoseDoorR'),
          ('Left_Upper_Fuselage', 'MainDoorL'), ('Right_Upper_Fuselage', 'MainDoorR'),
          ('Front_Landing_Wheel', 'NoseWheel'), ('Landing_Light', 'NoseLight'), ('Front_Landing_Gear', 'NoseLeg'),
          ('Left_Landing_Gear_Wheel', 'MainWheelL'), ('Right_Landing_Gear_Wheel', 'MainWheelR'), ('Left_Hinge', 'MainHingeL'), ('Right_Hinge', 'MainHingeR'),
          ('Left_Landing_Gear', 'MainLegL'), ('Right_Landing_Gear', 'MainLegR'), ('Fuselage', 'Hull')]
MATN = {'Camoflage': 'skin', 'Fuselage_Black': 'dark', 'Engine_black': 'black', 'Cockpit': 'canopy', 'Glossy_white': 'white', 'Metal': 'metal', 'Rubber': 'rubber', 'Default': 'metal', 'Glass': 'glass'}
geo = {}
for i, nd in enumerate(nodes):
    if 'mesh' not in nd: continue
    chain, k = [], i
    while k in par: chain.append(nodes[k].get('name', '')); k = par[k]
    path = '/'.join(chain)
    if 'Ground' in path: continue
    piece = next(p for key, p in GROUPS if key in path)
    W = world(i)
    for p in J['meshes'][nd['mesh']]['primitives']:
        mt = J['materials'][p['material']]['name']; mt = next(v for q, v in MATN.items() if q in mt)
        P = acc(p['attributes']['POSITION']).astype(float); P = (np.c_[P, np.ones(len(P))] @ W.T)[:, :3]
        Nn = acc(p['attributes']['NORMAL']).astype(float) @ np.linalg.inv(W[:3, :3]); Nn /= np.linalg.norm(Nn, axis=1, keepdims=True) + 1e-12
        I = acc(p['indices']).astype(np.int64).reshape(-1, 3)
        if np.linalg.det(W[:3, :3]) < 0: I = I[:, ::-1]
        if piece.startswith('MainWheel') and mt == 'white': continue   # (the rims: built in code)
        geo.setdefault((piece, mt), []).append((P, Nn, I))
meshes = {}
for k, l in geo.items():
    b, Ps, Ns, Is = 0, [], [], []
    for P, Nn, I in l: Ps.append(P); Ns.append(Nn); Is.append(I + b); b += len(P)
    meshes[k] = [np.concatenate(Ps), np.concatenate(Ns), np.concatenate(Is)]
ymin = min(m[0][:, 1].min() for k, m in meshes.items() if 'Wheel' in k[0])
for m in meshes.values(): m[0] = (m[0] - [0, ymin, 0]) * SC

# ---- cuts the source doesn't have: the weapon bays' doors (two under the belly, one in each side's slope) and the wings'
# leading-edge flaps, taken out of the skin along straight planes. Triangle soups: (n, 3, 6) position and normal.
soup = lambda m: np.concatenate([m[0][m[2]], m[1][m[2]]], axis=2)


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


def quads(L):
    """flat quads (4 corners each, counter-clockwise from outside) as a soup"""
    T = []
    for q in L:
        q = np.array(q, float); n_ = np.cross(q[1] - q[0], q[2] - q[0]); n_ = n_ + np.cross(q[2] - q[0], q[3] - q[0]); n_ /= np.linalg.norm(n_) + 1e-12
        for a, b, c in ((0, 1, 2), (0, 2, 3)): T.append(np.c_[q[[a, b, c]], np.tile(n_, (3, 1))])
    return np.array(T)


# the cockpit's tub: its walls down from the canopy's rim, drawn in a little, to a floor
P, N_, I = meshes[('Hull', 'canopy')]; key = np.unique(np.round(P / 1e-3).astype(int), axis=0, return_inverse=True)[1].ravel()
E = np.concatenate([I[:, [0, 1]], I[:, [1, 2]], I[:, [2, 0]]]); _, inv, cnt = np.unique(np.sort(key[E], 1), axis=0, return_inverse=True, return_counts=True); rim = E[cnt[inv.ravel()] == 1]
C0 = np.array([0, 0, P[rim.ravel()][:, 2].mean()]); FL = 1.92
low = lambda p: np.array([p[0] * 0.8, FL, C0[2] + (p[2] - C0[2]) * 0.86])
T_ = quads([[P[a_], P[b_], low(P[b_]), low(P[a_])] for a_, b_ in rim]); fl = np.array([[np.r_[low(P[a_]), 0, 1, 0], np.r_[0, FL, C0[2], 0, 1, 0], np.r_[low(P[b_]), 0, 1, 0]] for a_, b_ in rim])
meshes[('Hull', 'tub')] = weld(np.concatenate([T_, fl]))

# (the intakes' black ends brought forward, to leave the weapon bays their room)
m = meshes[('Hull', 'black')]; m[0][:, 2] = np.where(m[0][:, 2] < 3.2, 3.72, m[0][:, 2])
hull = soup(meshes[('Hull', 'skin')])
TH = 0.03   # (the doors' thickness)


def door(name, u, w, o, u0, u1, z0, z1):
    """a door in the skin: the plane through o with u across it and w out of it, from u0 to u1 and z0 to z1. Its outside is
    the skin's own; its inside a flat panel TH in, with a rim."""
    global hull
    u, w, o = (np.array(v, float) for v in (u, w, o)); u /= np.linalg.norm(u); w /= np.linalg.norm(w)
    fn = fnorm(hull); near = (fn @ w > 0.6) & (np.abs((hull[:, :, :3] - o) @ w).min(1) < 0.25)
    got, rest = prism(hull[near], [(u, u @ o + u0), (-u, -(u @ o + u1)), ((0, 0, 1), z0), ((0, 0, -1), -z1)])
    hull = np.concatenate([hull[~near], rest]); meshes[(name, 'skin')] = weld(got)
    # (inside: the outside moved in by TH and turned over; the rim between the two along the open edges)
    P, N_, I = meshes[(name, 'skin')]; inn = got.copy(); inn[:, :, :3] -= w * TH; inn[:, :, 3:] *= -1; inn = inn[:, ::-1]
    key = np.unique(np.round(P / 1e-4).astype(int), axis=0, return_inverse=True)[1].ravel(); E = np.concatenate([I[:, [0, 1]], I[:, [1, 2]], I[:, [2, 0]]]); Ek = np.sort(key[E], 1)
    _, inv, cnt = np.unique(Ek, axis=0, return_inverse=True, return_counts=True); rim = E[cnt[inv.ravel()] == 1]
    meshes[(name, 'bay')] = weld(inn); meshes[(name, 'edge')] = weld(quads([[P[b_], P[a_], P[a_] - w * TH, P[b_] - w * TH] for a_, b_ in rim]))
    print(name, 'door', len(got), 'tris', P.min(0).round(3), P.max(0).round(3))


for sx, sd in ((1, 'L'), (-1, 'R')):
    # (the belly: two doors a bay, meeting in its middle; the slope beside it, from (1.12, 1.1) to (2.0, 2.0): the same)
    door('BayIn' + sd, (sx, 0, 0), (0, -1, 0), (0, 1.1, 0), 0.07, 0.55, -0.42, 3.5)
    door('BayOut' + sd, (sx, 0, 0), (0, -1, 0), (0, 1.1, 0), 0.55, 1.03, -0.42, 3.5)
    door('SideLo' + sd, (sx, 1, 0), (sx, -1, 0), (sx * 1.56, 1.45, 0), -0.27, 0, 0.35, 3.5)
    door('SideHi' + sd, (sx, 1, 0), (sx, -1, 0), (sx * 1.56, 1.45, 0), 0, 0.27, 0.35, 3.5)


# the leading-edge flaps: the wing's front 0.5 m from x = 2.85 to 6.15 (the leading edge runs (2.7, 1.03) to (6.75, -2.54))
def ys(T, x, z):
    """the skin's heights over a plan point"""
    a, b, c = T[:, 0, :3], T[:, 1, :3], T[:, 2, :3]; d = (b[:, 2] - c[:, 2]) * (a[:, 0] - c[:, 0]) + (c[:, 0] - b[:, 0]) * (a[:, 2] - c[:, 2]); ok = np.abs(d) > 1e-9; dd = np.where(ok, d, 1)
    l1 = ((b[:, 2] - c[:, 2]) * (x - c[:, 0]) + (c[:, 0] - b[:, 0]) * (z - c[:, 2])) / dd; l2 = ((c[:, 2] - a[:, 2]) * (x - c[:, 0]) + (a[:, 0] - c[:, 0]) * (z - c[:, 2])) / dd
    m_ = ok & (l1 >= -1e-6) & (l2 >= -1e-6) & (1 - l1 - l2 >= -1e-6); y = (l1 * a[:, 1] + l2 * b[:, 1] + (1 - l1 - l2) * c[:, 1])[m_]
    return y.min(), y.max()


CH = 0.5
for sx, sd, X0, X1 in ((1, 'InL', 2.85, 4.53), (1, 'OutL', 4.53, 6.15), (-1, 'InR', 2.85, 4.53), (-1, 'OutR', 4.53, 6.15)):
    le = np.array([sx * 4.05, 0, -3.57]); le /= np.linalg.norm(le); nf = np.array([sx * 3.57, 0, 4.05]); nf /= np.linalg.norm(nf)   # (along the edge outward; forward out of it)
    d = nf @ np.array([sx * 2.7, 0, 1.03]) - CH
    wing = (np.abs(hull[:, :, 1] - 2.0).max(1) < 0.45) & ((sx * hull[:, :, 0]).max(1) > 2.0)
    got, rest = prism(hull[wing], [(nf, d), ((sx, 0, 0), X0), ((-sx, 0, 0), -X1)])
    whole = hull[wing]; hull = np.concatenate([hull[~wing], rest]); meshes[('LeFlap' + sd, 'skin')] = weld(got)
    zh = lambda x: (d - nf[0] * sx * x) / nf[2]   # (the cut's z at |x|)
    caps = []; xs = np.linspace(X0, X1, 5)
    # its back: a half-round nose about the hinge (half way up), so no gap opens as it droops
    ring = []
    for x in xs:
        z = zh(x); y0, y1 = ys(whole, sx * x, z + 1e-4); r, yc = (y1 - y0) / 2, (y0 + y1) / 2
        ring.append([np.array([sx * x, yc + r * np.cos(a), z]) - nf * r * np.sin(a) for a in np.linspace(0, np.pi, 7)])
    for i in range(len(xs) - 1):
        for j in range(6):
            q = [ring[i][j], ring[i][j + 1], ring[i + 1][j + 1], ring[i + 1][j]]; caps.append(q if sx < 0 else q[::-1])
    cap = quads(caps)
    # its ends, and the wing's faces against them (the two flaps a side meet at the line the wing breaks along)
    ends = []
    for x, o_ in ((X0, -sx), (X1, sx)):
        zb = zh(x); zf = zb + CH / nf[2] - 0.03; col = [(z, *ys(whole, sx * x, z)) for z in np.linspace(zb, zf, 6)]
        for (za, a0, a1), (zc, c0, c1) in zip(col, col[1:]):
            q = [[sx * x, a0, za], [sx * x, c0, zc], [sx * x, c1, zc], [sx * x, a1, za]]; ends.append(q if o_ > 0 else q[::-1])
    e = quads(ends); meshes[('LeFlap' + sd, 'edge')] = weld(np.concatenate([cap, e])); back = e[:, ::-1].copy(); back[:, :, 3:] *= -1
    meshes[('LeWall' + sd, 'edge')] = weld(back)
    print('LeFlap' + sd, len(got), 'tris; hinge', [round(v, 3) for v in (sx * X0, (ring[0][0][1] + ring[0][-1][1]) / 2, zh(X0), sx * X1, (ring[-1][0][1] + ring[-1][-1][1]) / 2, zh(X1))])
# the gun's door, on the right shoulder
door('GunDoor', (1, 0.2, 0), (-0.2, 1, 0), (-1.42, 2.45, 0), -0.12, 0.12, 1.1, 1.85)
meshes[('Hull', 'skin')] = weld(hull)

# one layout for every painted piece
keys = [k for k in meshes if k[1] == 'skin']; b = 0; Q, M, T, own = [], [], [], []
for k in keys:
    P, Nn, I = meshes[k]
    # (moved apart, so no chart runs from one piece onto the next)
    Q.append(P); M.append(Nn); T.append(I + b); own += [k] * len(I); b += len(P)
Q, M, T = np.concatenate(Q), np.concatenate(M), np.concatenate(T)
vown = np.concatenate([[i] * len(meshes[k][0]) for i, k in enumerate(keys)])
s_, UV, NI = unwrap(Q + vown[:, None] * np.array([0, 100.0, 0]), T.ravel(), reach=2.2)
NI = NI.reshape(-1, 3)
for i, k in enumerate(keys):
    t = NI[[o == k for o in own]]; vs, inv = np.unique(t, return_inverse=True)
    meshes[k] = [Q[s_[vs]], M[s_[vs]], inv.reshape(-1, 3), UV[vs]]

out = {'asset': {'version': '2.0', 'generator': 'f22_pack.py'}, 'scene': 0, 'scenes': [{'nodes': []}], 'nodes': [], 'meshes': [],
       'materials': [{'name': 'skin', 'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'metallicRoughnessTexture': {'index': 2}, 'metallicFactor': 1, 'roughnessFactor': 1}, 'normalTexture': {'index': 1}}] +
                    [{'name': m, 'pbrMetallicRoughness': {'baseColorFactor': c + [1], 'metallicFactor': mm, 'roughnessFactor': r}} for m, c, mm, r in
                     (('dark', [.05, .05, .055], 0, .8), ('black', [.01, .01, .01], 0, 1), ('canopy', [.6, .45, .2], .3, .1), ('white', [.75, .76, .77], .1, .45), ('metal', [.45, .46, .47], .7, .35), ('bay', [.62, .63, .63], .1, .6), ('edge', [.3, .31, .33], .3, .55), ('tub', [.2, .21, .22], .05, .8), ('rubber', [.02, .02, .02], 0, .85), ('glass', [.9, .9, .9], .1, .1))],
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
