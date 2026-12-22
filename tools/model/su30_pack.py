"""The Su-30 out of "[PBR] Sukhoi Su-30" by Immersive3D (CC-BY 4.0) into the game's model form.

  python3 -I tools/model/su30_pack.py <pbr_sukhoi_su-30.glb> originals/models/jets/

Bakes the source's transforms and writes its two meshes (Airframe: the whole jet, one material; Canopy: the glass) in
the game's frame: metres (the source is in centimetres: 21.99 m long with the pitot), +Z nose, +Y up, +X left wing,
the wheels on y = 0, centred across and along. Its three texture layouts are one and the same, so everything uses the
first. Writes su30.gltf.json, su30_1.png (metal / roughness as the source has it), su30_2.png (the normal map, its
detail at 0.5: the panel lines fainter, the seams still there) and the glass's three images; the colour map
(su30_0.png) is the source's own, toned by tools/paint/su30_tone.py.
"""
import base64, io, json, struct, sys
import numpy as np
from PIL import Image

SC = 0.01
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


def image(i):
    bv = J['bufferViews'][J['images'][i]['bufferView']]; o = bv.get('byteOffset', 0)
    return Image.open(io.BytesIO(BIN[o:o + bv['byteLength']]))


meshes = {}
FIX = np.diag([-1., 1, -1, 1])   # (the source's nose ends up toward -Z: turned round to +Z)
for i, nd in enumerate(nodes):
    if 'mesh' not in nd: continue
    W = FIX @ world(i)
    W[:3, :3] *= SC / np.cbrt(abs(np.linalg.det(W[:3, :3]))); W[:3, 3] = 0   # (centimetres to metres)
    key = 'Canopy' if J['meshes'][nd['mesh']]['primitives'][0].get('material') == 1 else 'Airframe'
    p = J['meshes'][nd['mesh']]['primitives'][0]
    P = acc(p['attributes']['POSITION']).astype(float); P = (np.c_[P, np.ones(len(P))] @ W.T)[:, :3]
    N = acc(p['attributes']['NORMAL']).astype(float) @ np.linalg.inv(W[:3, :3]); N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-12
    meshes[key] = [P, N, acc(p['attributes']['TEXCOORD_0']).astype(float), acc(p['indices']).astype(np.uint32)]
air = meshes['Airframe'][0]
off = np.array([-(air[:, 0].min() + air[:, 0].max()) / 2, -air[:, 1].min(), -(air[:, 2].min() + air[:, 2].max()) / 2])
for m in meshes.values(): m[0] = m[0] + off
print('length %.2f m, span %.2f m, height %.2f m' % tuple(np.ptp(air + off, 0)[[2, 0, 1]]))

order = ['Airframe', 'Canopy']
out = {'asset': {'version': '2.0', 'generator': 'su30_pack.py'}, 'scene': 0, 'scenes': [{'nodes': [0, 1]}], 'nodes': [], 'meshes': [],
       'materials': [{'name': 'skin', 'doubleSided': True, 'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'metallicRoughnessTexture': {'index': 1}, 'metallicFactor': 1, 'roughnessFactor': 1}, 'normalTexture': {'index': 2, 'scale': 0.3}},
                     {'name': 'glass', 'doubleSided': True, 'alphaMode': 'BLEND', 'pbrMetallicRoughness': {'baseColorFactor': [1, 1, 1, 0.21], 'baseColorTexture': {'index': 3}, 'metallicRoughnessTexture': {'index': 4}, 'roughnessFactor': 0}, 'normalTexture': {'index': 5}}],
       'textures': [{'source': k, 'sampler': 0} for k in range(6)], 'images': [{'uri': 'su30_%d.png' % k} for k in range(6)],
       'samplers': [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497}], 'accessors': [], 'bufferViews': [], 'buffers': []}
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


for k, name in enumerate(order):
    P, N, UV, I = meshes[name]
    attrs = {'POSITION': put(P.astype(np.float32), 34962, 5126, 'VEC3', True), 'NORMAL': put(N.astype(np.float32), 34962, 5126, 'VEC3'),
             'TEXCOORD_0': put(UV.astype(np.float32), 34962, 5126, 'VEC2')}
    out['meshes'].append({'name': name, 'primitives': [{'attributes': attrs, 'indices': put(I.astype(np.uint32), 34963, 5125, 'SCALAR'), 'material': k}]})
    out['nodes'].append({'name': name, 'mesh': k})
out['buffers'] = [{'byteLength': len(blob), 'uri': 'data:application/octet-stream;base64,' + base64.b64encode(bytes(blob)).decode()}]
json.dump(out, open(outdir + 'su30.gltf.json', 'w'), separators=(',', ':'))

# the textures: metal / roughness as it is, the normal map's detail halved (toward flat), the glass's as they are
image(1).convert('RGB').save(outdir + 'su30_1.png', optimize=True)
nm = np.asarray(image(2).convert('RGB')).astype(float) / 127.5 - 1
nm[..., :2] *= 0.5; nm /= np.linalg.norm(nm, axis=2, keepdims=True)
Image.fromarray(np.clip((nm + 1) * 127.5, 0, 255).astype(np.uint8)).save(outdir + 'su30_2.png', optimize=True)
for k in (3, 4, 5): image(k).save(outdir + 'su30_%d.png' % k, optimize=True)
print('wrote su30.gltf.json')
