"""Shared by the converters that read a GLB straight (ship_pack.py, rotor_pack.py): its meshes in world space, welding,
simplifying (fast_simplification), and writing the game's glTF JSON."""
import base64, json, re, struct
import numpy as np
import fast_simplification as fs

DT = {5126: '<f4', 5125: '<u4', 5123: '<u2', 5121: 'u1'}


def read(src):
    """[(node name, material name, points in world space, triangles, uv or None)], the glTF JSON, its binary"""
    b = open(src, 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; J = json.loads(b[20:20 + n]); BIN = b[28 + n:]


    def acc(i):
        a = J['accessors'][i]; v = J['bufferViews'][a['bufferView']]; t = np.dtype(DT[a['componentType']]); k = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
        o = v.get('byteOffset', 0) + a.get('byteOffset', 0); st = v.get('byteStride') or t.itemsize * k
        return np.ndarray((a['count'], k), t, BIN, o, (st, t.itemsize)).copy()


    def mat(nd):
        if 'matrix' in nd: return np.array(nd['matrix'], float).reshape(4, 4).T
        M = np.eye(4)
        if 'rotation' in nd:
            x, y, z, w = nd['rotation']; M[:3, :3] = [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]
        if 'scale' in nd: M[:3, :3] = M[:3, :3] * np.array(nd['scale'])
        if 'translation' in nd: M[:3, 3] = nd['translation']
        return M


    R = []   # (node path, material, points, triangles, uv)
    def walk(i, P, path):
        nd = J['nodes'][i]; M = P @ mat(nd)
        if 'mesh' in nd:
            for p in J['meshes'][nd['mesh']]['primitives']:
                q = acc(p['attributes']['POSITION']) @ M[:3, :3].T + M[:3, 3]
                t = acc(p['indices']).astype(np.int64).reshape(-1, 3) if 'indices' in p else np.arange(len(q)).reshape(-1, 3)
                if np.linalg.det(M[:3, :3]) < 0: t = t[:, ::-1]
                R.append((path, J['materials'][p['material']]['name'], q, t, acc(p['attributes']['TEXCOORD_0']) if 'TEXCOORD_0' in p['attributes'] else None))
        for c in nd.get('children', []): walk(c, M, nd.get('name', '') if 'mesh' not in nd or 'children' in nd else path)
    for r in J['scenes'][J.get('scene', 0)]['nodes']: walk(r, np.eye(4), '')
    return R, J, BIN


def weld(q, t, tol=1e-5):
    k, i = np.unique(np.round(q / tol).astype(np.int64), axis=0, return_inverse=True)
    first = np.zeros(len(k), int); first[i.ravel()] = np.arange(len(q)); t = i.ravel()[t]
    return q[first], t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])]


def simple(q, t, n):
    # (welded coarser and coarser until it can be brought near what's asked: loose edges stop the simplifier)
    for tol in (0.004, 0.02, 0.06, 0.12, 0.2):
        a, f = weld(q, t, tol)
        f = f[np.unique(np.sort(f, 1), axis=0, return_index=True)[1]]
        if len(f) <= n: return a, f
        for agg in (3, 6, 9):
            v, g = fs.simplify(a.astype(np.float32), f.astype(np.int32), target_count=int(n), agg=agg)
            if len(g) <= n * 1.25: return v.astype(float), g.astype(np.int64)
    return v.astype(float), g.astype(np.int64)


def write(out, name, parts, uv=True, at_=None, mats=None):
    """parts: [(node name, points, normals, uv or None, triangles, material index, vertex colours or None)]; at_: {node name: where it sits (its points are then relative to that)};
    mats: the materials, in place of the ships'"""
    bufs, views, accs, meshes, nodes = bytearray(), [], [], [], []
    def put(a, tgt, typ):
        while len(bufs) % 4: bufs.append(0)
        views.append({'buffer': 0, 'byteOffset': len(bufs), 'byteLength': a.nbytes, 'target': tgt}); bufs.extend(a.tobytes())
        c = {np.dtype('f4'): 5126, np.dtype('u4'): 5125}[a.dtype]; x = {'bufferView': len(views) - 1, 'componentType': c, 'count': len(a), 'type': typ}
        if typ == 'VEC3': x['min'] = a.min(0).tolist(); x['max'] = a.max(0).tolist()
        accs.append(x); return len(accs) - 1
    for nm, q, nv, u, t, m, col in parts:
        at = {'POSITION': put(q.astype('f4'), 34962, 'VEC3'), 'NORMAL': put(nv.astype('f4'), 34962, 'VEC3')}
        if u is not None: at['TEXCOORD_0'] = put(u.astype('f4'), 34962, 'VEC2')
        if col is not None: at['COLOR_0'] = put(col.astype('f4'), 34962, 'VEC3')
        meshes.append({'name': nm, 'primitives': [{'attributes': at, 'indices': put(t.astype('u4').ravel(), 34963, 'SCALAR'), 'material': m}]})
        nodes.append({'name': nm, 'mesh': len(meshes) - 1, **({'translation': [float(v) for v in at_[nm]]} if at_ and nm in at_ else {})})
    G = {'asset': {'version': '2.0'}, 'scene': 0, 'scenes': [{'nodes': list(range(len(nodes)))}], 'nodes': nodes, 'meshes': meshes, 'accessors': accs, 'bufferViews': views}
    if uv:
        G['images'] = [{'uri': f'{name}_0.jpg', 'mimeType': 'image/jpeg'}, {'uri': f'{name}_1.png', 'mimeType': 'image/png'}]
        G['textures'] = [{'source': 0}, {'source': 1}]
        G['materials'] = [{'name': 'skin', 'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'metallicFactor': 0.12, 'roughnessFactor': 0.72}, 'normalTexture': {'index': 1}}]
    else: G['materials'] = [{'name': 'plain', 'pbrMetallicRoughness': {'metallicFactor': 0.25, 'roughnessFactor': 0.62}}]
    if mats: G['materials'] = mats
    G['buffers'] = [{'byteLength': len(bufs), 'uri': 'data:application/octet-stream;base64,' + base64.b64encode(bytes(bufs)).decode()}]
    json.dump(G, open(out + name + '.gltf.json', 'w'), separators=(',', ':'))
    print('wrote', name, sum(len(p[4]) for p in parts), 'triangles', {p[0]: len(p[4]) for p in parts})


def flat(q, t):   # (every face its own corners, the normals then smoothed within a crease)
    Q = q[t].reshape(-1, 3); I = np.arange(len(Q)); return Q, I


