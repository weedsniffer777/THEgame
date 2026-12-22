"""The F-35 out of "FREE - Fighter Jet Collection - Low Poly" by bohmerang (CC-BY 4.0) into the game's model form
(made from f16_pack.py; its airframe is the carrier version's, 13.1 m span).

  python3 -I tools/model/f35_pack.py <collection.glb> originals/models/jets/

Takes the pack's F-35 meshes (Airframe, Canopy, Cockpit, InstrGlass, LandingOn: the gear down with its doors open,
LandingOff: the doors shut; its underwing pylons and rails left out), bakes their transforms, and writes them in the
game's frame: metres (the source's units x 0.0998: 15.7 m long), +Z nose, +Y up, +X left wing, the wheels on y = 0, centred across and along (nose +7.85). The source is flat-shaded: its normals are
smoothed (within a 55 degree crease). The airframe gets a texture layout of its own (unwrap). One material, 'skin': f16n_paint.jpg, f16n_mr.jpg (metal / roughness) and
f16n_normal.png, all taken from the old F-16's skin by tools/paint/f16n_transfer.py; src/f16new.js gives the other meshes
their own materials. Writes f35.gltf.json (the game's F-16, src/f16new.js).
"""
import base64, json, struct, sys
import numpy as np

SC = 0.0998
src, outdir = sys.argv[1], sys.argv[2].rstrip('/') + '/'
f = open(src, 'rb').read()
n = struct.unpack('<I', f[12:16])[0]
J = json.loads(f[20:20 + n]); BIN = f[20 + n + 8:]
nodes = J['nodes']; par = {}
for i, nd in enumerate(nodes):
    for c in nd.get('children', []): par[c] = i


def mat(nd):
    M = np.eye(4)
    if 'matrix' in nd: return np.array(nd['matrix']).reshape(4, 4).T
    t = nd.get('translation', [0, 0, 0]); x, y, z, w = nd.get('rotation', [0, 0, 0, 1]); s = nd.get('scale', [1, 1, 1])
    R = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
    M[:3, :3] = R * np.array(s); M[:3, 3] = t
    return M


def world(i):
    M = mat(nodes[i])
    while i in par: i = par[i]; M = mat(nodes[i]) @ M
    return M


CT = {5126: np.float32, 5123: np.uint16, 5125: np.uint32, 5121: np.uint8}; NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


def acc(k):
    a = J['accessors'][k]; bv = J['bufferViews'][a['bufferView']]; o = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    nc = NC[a['type']]; arr = np.frombuffer(BIN, CT[a['componentType']], a['count'] * nc, o)
    return arr.reshape(a['count'], nc) if nc > 1 else arr


meshes = {}
for i, nd in enumerate(nodes):
    nm = nd.get('name', '')
    if not nm.startswith('F-35') or 'mesh' in nd: continue
    key = nm.split('_')[0][4:]
    for c in nd['children']:
        W = world(c)
        for p in J['meshes'][nodes[c]['mesh']]['primitives']:
            P = acc(p['attributes']['POSITION']).astype(float); P = (np.c_[P, np.ones(len(P))] @ W.T)[:, :3]
            N = acc(p['attributes']['NORMAL']).astype(float) @ np.linalg.inv(W[:3, :3])
            UV = acc(p['attributes']['TEXCOORD_0']).astype(float)
            meshes[key] = (P, N, UV, acc(p['indices']).astype(np.uint32))
# the game's frame
air = meshes['Airframe'][0]
zc = (air[:, 2].min() + air[:, 2].max()) / 2; ymin = meshes['LandingOn'][0][:, 1].min(); xn = air[:, 0].max()
order = ['Airframe', 'Canopy', 'Cockpit', 'InstrGlass', 'LandingOn', 'LandingOff']   # (no WeaponRails: a stealthy jet carries inside)
out = {'asset': {'version': '2.0', 'generator': 'f35_pack.py'}, 'scene': 0, 'scenes': [{'nodes': list(range(len(order)))}], 'nodes': [], 'meshes': [],
       'materials': [{'name': 'skin', 'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'metallicRoughnessTexture': {'index': 2}, 'metallicFactor': 1, 'roughnessFactor': 1}, 'normalTexture': {'index': 1}}],
       'textures': [{'source': 0, 'sampler': 0}, {'source': 1, 'sampler': 0}, {'source': 2, 'sampler': 0}], 'images': [{'uri': 'f35_paint.jpg'}, {'uri': 'f35_normal.png'}, {'uri': 'f35_mr.jpg'}], 'samplers': [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497}],
       'accessors': [], 'bufferViews': [], 'buffers': []}
blob = bytearray()


def put(arr, target, comp, typ, minmax=False):
    a = np.ascontiguousarray(arr)
    while len(blob) % 4: blob.append(0)
    out['bufferViews'].append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': a.nbytes, **({'target': target} if target else {})})
    blob.extend(a.tobytes())
    ac = {'bufferView': len(out['bufferViews']) - 1, 'componentType': comp, 'count': len(a), 'type': typ}
    if minmax: ac['min'] = a.min(0).tolist(); ac['max'] = a.max(0).tolist()
    out['accessors'].append(ac)
    return len(out['accessors']) - 1


def smooth(Q, I, crease=55):
    """The source is flat-shaded (low poly): each vertex takes the area-weighted normals of the faces round its point
    whose normal is within `crease` degrees of its own face's (curved skin shades round, real edges stay sharp)."""
    T = I.reshape(-1, 3); fn = np.cross(Q[T[:, 1]] - Q[T[:, 0]], Q[T[:, 2]] - Q[T[:, 0]])
    fu = fn / (np.linalg.norm(fn, axis=1, keepdims=True) + 1e-12)
    key = np.unique(np.round(Q / 1e-4).astype(np.int64), axis=0, return_inverse=True)[1].ravel()
    corners = T.ravel(); face = np.repeat(np.arange(len(T)), 3); pt = key[corners]
    by = {}
    for c, f in zip(pt, face): by.setdefault(c, []).append(f)
    out = np.zeros_like(Q); cos = np.cos(np.radians(crease))
    vf = {}   # (each vertex's own face: the faces it is a corner of; a split vertex usually has one)
    for c, f in zip(corners, face): vf.setdefault(c, []).append(f)
    for v, own in vf.items():
        ref = fu[own].sum(0); ref /= np.linalg.norm(ref) + 1e-12
        fs = np.array(by[key[v]]); ok = fs[fu[fs] @ ref > cos]
        n = fn[ok].sum(0); out[v] = n / (np.linalg.norm(n) + 1e-12)
    return out


def unwrap(Q, I, size=2048, pad=4, cone=45, reach=0.9):
    """A layout of its own for the airframe (the pack's is shared between pieces and sides, so nothing painted
    can be told apart): charts grown over the skin while each face stays within `cone` degrees of the chart's first
    face and within `reach` m of it (a box: charts pack better squarer), each laid flat on the plane across that direction (turned to its long axis), packed in shelves at one
    density. Returns per-corner positions' indices into a new vertex list (vertices split along chart edges)."""
    T = I.reshape(-1, 3); fn = np.cross(Q[T[:, 1]] - Q[T[:, 0]], Q[T[:, 2]] - Q[T[:, 0]]); fa = np.linalg.norm(fn, axis=1) / 2
    fu = fn / (np.linalg.norm(fn, axis=1, keepdims=True) + 1e-12)
    key = np.unique(np.round(Q / 1e-4).astype(np.int64), axis=0, return_inverse=True)[1].ravel()
    em = {}
    for f, (a, b, c) in enumerate(key[T]):
        for e in ((a, b), (b, c), (c, a)): em.setdefault((min(e), max(e)), []).append(f)
    nb = [[] for _ in T]
    for fs in em.values():
        for f in fs:
            nb[f].extend(g for g in fs if g != f)
    fc = Q[T].mean(1)
    chart = -np.ones(len(T), int); cs = np.cos(np.radians(cone)); charts = []
    for seed in np.argsort(-fa):
        if chart[seed] >= 0: continue
        cid = len(charts); n0 = fu[seed]; chart[seed] = cid; todo = [seed]; mem = [seed]; c0 = fc[seed]
        while todo:
            f = todo.pop(0)
            for g in nb[f]:
                if chart[g] < 0 and fu[g] @ n0 > cs and np.abs(fc[g] - c0).max() < reach: chart[g] = cid; todo.append(g); mem.append(g)
        charts.append((n0, mem))
    # lay each flat
    flat = []
    for n0, mem in charts:
        a = np.cross(n0, [0, 1, 0] if abs(n0[1]) < 0.9 else [1, 0, 0]); a /= np.linalg.norm(a); b = np.cross(n0, a)
        vs = np.unique(T[mem]); P2 = np.c_[Q[vs] @ a, Q[vs] @ b]
        c = P2 - P2.mean(0)
        if len(vs) > 2:
            w, V = np.linalg.eigh(c.T @ c); P2 = c @ V[:, ::-1]
        P2 -= P2.min(0); flat.append((vs, P2, P2.max(0)))
    def pack(dens):
        # skyline, bottom-left: each chart (tallest first) where it sits lowest
        W = size - pad; sky = [(pad, W, pad)]; out = []   # (x0, x1, height) segments
        for i in sorted(range(len(flat)), key=lambda i: -flat[i][2][1] * 1e3 - flat[i][2][0]):
            w, h = np.ceil(flat[i][2] * dens).astype(int) + pad
            best = None
            for k, (x0, _, _) in enumerate(sky):
                if x0 + w > W: break
                top, j = 0, k
                while j < len(sky) and sky[j][0] < x0 + w: top = max(top, sky[j][2]); j += 1
                if top + h <= W and (best is None or (top, x0) < best[:2]): best = (top, x0)
            if best is None: return None
            y, x = best; out.append((i, x, y))
            new = []
            for (a, b, t) in sky:
                if b <= x or a >= x + w: new.append((a, b, t)); continue
                if a < x: new.append((a, x, t))
                if b > x + w: new.append((x + w, b, t))
            new.append((x, x + w, y + h)); new.sort()
            merged = [new[0]]
            for seg in new[1:]:
                if seg[2] == merged[-1][2] and seg[0] == merged[-1][1]: merged[-1] = (merged[-1][0], seg[1], seg[2])
                else: merged.append(seg)
            sky = merged
        return out
    lo, hi = 40.0, 200.0
    for _ in range(14):
        mid = (lo + hi) / 2
        (lo, hi) = (mid, hi) if pack(mid) else (lo, mid)
    dens = lo; place = pack(dens)
    newQ, newUV, src, newI = [], [], [], np.zeros_like(T)
    for i, x, y in place:
        vs, P2, _ = flat[i]; base = len(src); remap = {v: base + k for k, v in enumerate(vs)}
        src.extend(vs); newUV.append((P2 * dens + [x, y]) / size)
        mem = charts[i][1]
        newI[mem] = np.vectorize(remap.get)(T[mem])
    print('unwrap:', len(charts), 'charts,', round(dens), 'texels a metre')
    return np.array(src), np.concatenate(newUV), newI.ravel()


for k in order:
    P, N, UV, I = meshes[k]
    Q = np.c_[-(P[:, 2] - zc), P[:, 1] - ymin, P[:, 0] - xn].astype(float) * SC; Q[:, 2] += 7.85
    M = np.c_[-N[:, 2], N[:, 1], N[:, 0]]; M /= np.linalg.norm(M, axis=1, keepdims=True) + 1e-12
    S = smooth(Q, I); M = np.where((np.linalg.norm(S, axis=1) > 0.5)[:, None], S, M)
    if k == 'Airframe': src_, UV, I = unwrap(Q, I); Q, M = Q[src_], M[src_]
    # (x flipped and z, x swapped: a rotation, so the winding stands)
    prim = {'attributes': {'POSITION': put(Q.astype(np.float32), 34962, 5126, 'VEC3', True), 'NORMAL': put(M.astype(np.float32), 34962, 5126, 'VEC3'),
                           'TEXCOORD_0': put(UV.astype(np.float32), 34962, 5126, 'VEC2')}, 'indices': put(I.astype(np.uint32), 34963, 5125, 'SCALAR'), 'material': 0}
    out['meshes'].append({'name': k, 'primitives': [prim]})
    out['nodes'].append({'name': k, 'mesh': len(out['meshes']) - 1})
    print(k, len(Q), 'verts', len(I) // 3, 'tris', Q.min(0).round(2), Q.max(0).round(2))
out['buffers'] = [{'byteLength': len(blob), 'uri': 'data:application/octet-stream;base64,' + base64.b64encode(bytes(blob)).decode()}]
json.dump(out, open(outdir + 'f35.gltf.json', 'w'), separators=(',', ':'))
print('wrote', outdir + 'f35.gltf.json', len(blob), 'bytes')
