"""The F-16 out of "FREE - Fighter Jet Collection - Low Poly" by bohmerang (CC-BY 4.0) into the game's model form.

  python3 -I tools/model/f16_pack.py <collection.glb> public/models/jets/

Takes the pack's F-16 meshes (Airframe, Canopy, Cockpit, InstrGlass, LandingOn: the gear down with its doors open,
LandingOff: the doors shut, WeaponRails: the four underwing pylons with their rails), bakes their transforms, and
writes them in the game's frame: metres (the source's units x 0.0803: 15.03 m long with the pitot, a 4.03 m wheelbase),
+Z nose, +Y up, +X left wing, the wheels on y = 0, centred across and along (nose +7.5). The source is flat-shaded: its normals are
smoothed (within a 55 degree crease). One material, 'skin', textured with f16n_paint.jpg and f16n_normal.png (the panel
lines' grooves; tools/paint/f16n_paint.py makes both); src/f16.js gives the other meshes their own materials.
Writes f16n.gltf.json (the new F-16, src/f16new.js; the game still flies the old one, f16.js).
"""
import base64, json, struct, sys
import numpy as np

SC = 0.0803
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
    if not nm.startswith('F-16') or 'mesh' in nd: continue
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
order = ['Airframe', 'Canopy', 'Cockpit', 'InstrGlass', 'LandingOn', 'LandingOff', 'WeaponRails']
out = {'asset': {'version': '2.0', 'generator': 'f16_pack.py'}, 'scene': 0, 'scenes': [{'nodes': list(range(len(order)))}], 'nodes': [], 'meshes': [],
       'materials': [{'name': 'skin', 'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'metallicFactor': 0.3, 'roughnessFactor': 0.45}, 'normalTexture': {'index': 1}}],
       'textures': [{'source': 0, 'sampler': 0}, {'source': 1, 'sampler': 0}], 'images': [{'uri': 'f16n_paint.jpg'}, {'uri': 'f16n_normal.png'}], 'samplers': [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497}],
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


for k in order:
    P, N, UV, I = meshes[k]
    Q = np.c_[-(P[:, 2] - zc), P[:, 1] - ymin, P[:, 0] - xn].astype(float) * SC; Q[:, 2] += 7.5
    M = np.c_[-N[:, 2], N[:, 1], N[:, 0]]; M /= np.linalg.norm(M, axis=1, keepdims=True) + 1e-12
    S = smooth(Q, I); M = np.where((np.linalg.norm(S, axis=1) > 0.5)[:, None], S, M)
    # (x flipped and z, x swapped: a rotation, so the winding stands)
    prim = {'attributes': {'POSITION': put(Q.astype(np.float32), 34962, 5126, 'VEC3', True), 'NORMAL': put(M.astype(np.float32), 34962, 5126, 'VEC3'),
                           'TEXCOORD_0': put(UV.astype(np.float32), 34962, 5126, 'VEC2')}, 'indices': put(I.astype(np.uint32), 34963, 5125, 'SCALAR'), 'material': 0}
    out['meshes'].append({'name': k, 'primitives': [prim]})
    out['nodes'].append({'name': k, 'mesh': len(out['meshes']) - 1})
    print(k, len(Q), 'verts', len(I) // 3, 'tris', Q.min(0).round(2), Q.max(0).round(2))
out['buffers'] = [{'byteLength': len(blob), 'uri': 'data:application/octet-stream;base64,' + base64.b64encode(bytes(blob)).decode()}]
json.dump(out, open(outdir + 'f16n.gltf.json', 'w'), separators=(',', ':'))
print('wrote', outdir + 'f16n.gltf.json', len(blob), 'bytes')
