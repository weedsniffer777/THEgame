# The game's models and terrain, made small for the download: originals/{models,terrain} (what every other tool reads and
# writes, never shipped) -> public/{models,terrain} (what the game loads). Run it after changing anything in originals/:
#   python3 tools/slim/build.py [part of a path ...]   (e.g. engadin/height, su25; nothing: all of it, some minutes)
# - textures: colour maps to WebP (quality 90, sharp chroma), data maps (normals, roughness / metal, occlusion) to JPEG at
#   92 with full-size chroma (85 for the ground things, only ever seen from the air); JPEGs stay as they are; a texture that comes out no smaller stays as it is
# - models (*.gltf.json): positions, indices and vertex colours bit for bit (the rigging finds seams and hinges by matching
#   points), normals and tangents to 16 bits, UVs to 1/65536, UV sets no material uses dropped; each attribute delta coded,
#   split into byte planes, the lot deflated as one (src/gltf.js unpacks it)
# - terrain: heights bit for bit (each stored as its difference from left + above - above left, in a lossless WebP; the
#   water mask in blue as before), the aerial photo to WebP (quality 86)
import base64, glob, json, os, shutil, sys, zlib
from multiprocessing import Pool
import numpy as np
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
R = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))) + '/'
IN, OUT = R + 'originals/', R + 'public/'
CT = {5120: 'i1', 5121: 'u1', 5122: '<i2', 5123: '<u2', 5125: '<u4', 5126: '<f4'}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT2': 4, 'MAT3': 9, 'MAT4': 16}

def tex_refs(m):                       # every texture a material uses: (ref, 'col' or 'data')
    p = m.get('pbrMetallicRoughness', {}); x = m.get('extensions', {})
    out = [(p.get('baseColorTexture'), 'col'), (p.get('metallicRoughnessTexture'), 'data'), (m.get('normalTexture'), 'data'), (m.get('occlusionTexture'), 'data'), (m.get('emissiveTexture'), 'col')]
    for e in x.values():
        if isinstance(e, dict): out += [(v, 'col' if 'olor' in k or 'diffuse' in k else 'data') for k, v in e.items() if isinstance(v, dict) and 'index' in v]
    return [(t, r) for t, r in out if t]

def texture(a):
    src, dst, role = a
    im = Image.open(src)
    if im.mode not in ('RGB', 'RGBA'): im = im.convert('RGBA' if im.mode == 'LA' or 'transparency' in im.info else 'RGB')
    if im.mode == 'RGBA' and np.asarray(im)[..., 3].min() == 255: im = im.convert('RGB')
    base = os.path.splitext(dst)[0]
    if role == 'col' or im.mode == 'RGBA': out = base + '.webp'; im.save(out, 'WEBP', quality=90, method=6, use_sharp_yuv=True, exact=True)
    else: out = base + '.jpg'; im.save(out, 'JPEG', quality=85 if '/ground/' in src else 92, subsampling=0, optimize=True, progressive=True)
    if os.path.getsize(out) >= os.path.getsize(src): os.remove(out); out = dst; shutil.copy(src, out)
    return src, out, os.path.getsize(src), os.path.getsize(out)

def accessor(g, b, i):
    a = g['accessors'][i]; v = g['bufferViews'][a['bufferView']]; dt = np.dtype(CT[a['componentType']]); n = NC[a['type']]
    o = v.get('byteOffset', 0) + a.get('byteOffset', 0); st = v.get('byteStride') or dt.itemsize * n
    x = np.ndarray((a['count'], dt.itemsize * n), np.uint8, buffer=b, offset=o, strides=(st, 1))
    return np.ascontiguousarray(x).view(dt)

def pack(x):                           # best of: difference, xor, plain; each column's bytes as planes
    s = x.dtype.itemsize; u = x.view({4: '<u4', 2: '<u2', 1: 'u1'}[s]).reshape(len(x), -1); n = u.shape[1]
    d = u.copy(); d[1:] = u[1:] - u[:-1]
    e = u.copy(); e[1:] = u[1:] ^ u[:-1]
    c = [b''.join(v[:, k].tobytes()[j::s] for k in range(n) for j in range(s)) for v in (u, d, e)]
    m = min(range(3), key=lambda k: len(zlib.compress(c[k], 6))); return m, c[m]

def model(a):
    src, dst, names = a
    g = json.load(open(src)); b = base64.b64decode(g['buffers'][0]['uri'].split(',')[1])
    for im in g.get('images', []):
        if 'uri' in im: im['uri'] = names.get(im['uri'], im['uri'])
    for p in (p for m in g['meshes'] for p in m['primitives']):
        used = {0}
        if 'material' in p:
            for t, _ in tex_refs(g['materials'][p['material']]):
                used.add(t.get('extensions', {}).get('KHR_texture_transform', {}).get('texCoord', t.get('texCoord', 0)))
        for k in [k for k in p['attributes'] if k.startswith('TEXCOORD_') and int(k[9:]) not in used]: del p['attributes'][k]
    kind = {}
    for m in g['meshes']:
        for p in m['primitives']:
            for k, i in p['attributes'].items(): kind.setdefault(i, k)
            if 'indices' in p: kind.setdefault(p['indices'], 'IDX')
            for t in p.get('targets', []):
                for i in t.values(): kind.setdefault(i, 'RAW')
    for n in g.get('animations', []):
        for s in n['samplers']: kind.setdefault(s['input'], 'RAW'); kind.setdefault(s['output'], 'RAW')
    for s in g.get('skins', []):
        if 'inverseBindMatrices' in s: kind.setdefault(s['inverseBindMatrices'], 'RAW')
    keep = sorted(kind); new = {o: n for n, o in enumerate(keep)}; acc, views, blob, off = [], [], b'', 0
    for i in keep:
        A = {k: v for k, v in g['accessors'][i].items() if k != 'byteOffset'}; x = accessor(g, b, i); k = kind[i]; q = 0
        assert 'sparse' not in A, src
        if x.dtype == np.dtype('<f4'):
            if k in ('NORMAL', 'TANGENT') and np.abs(x).max() <= 1.0001: q = 32767; x = np.round(np.clip(x, -1, 1) * q).astype('<i2')
            elif k.startswith('TEXCOORD') and np.abs(x).max() < 16000: q = 65536; x = np.round(x.astype(np.float64) * q).astype('<i4')
        mode, z = pack(x); full = A['count'] * NC[A['type']] * np.dtype(CT[A['componentType']]).itemsize
        v = {'buffer': 0, 'byteOffset': off, 'byteLength': full, 'z': [mode, x.dtype.itemsize, NC[A['type']], q]}
        if k != 'IDX' and k != 'RAW': v['target'] = 34962
        elif k == 'IDX': v['target'] = 34963
        A['bufferView'] = len(views); views.append(v); acc.append(A); blob += z; off += (full + 3) & ~3
    for m in g['meshes']:
        for p in m['primitives']:
            p['attributes'] = {k: new[i] for k, i in p['attributes'].items()}
            if 'indices' in p: p['indices'] = new[p['indices']]
            if 'targets' in p: p['targets'] = [{k: new[i] for k, i in t.items()} for t in p['targets']]
    for n in g.get('animations', []):
        for s in n['samplers']: s['input'] = new[s['input']]; s['output'] = new[s['output']]
    for s in g.get('skins', []):
        if 'inverseBindMatrices' in s: s['inverseBindMatrices'] = new[s['inverseBindMatrices']]
    assert not any('bufferView' in im for im in g.get('images', [])), src
    g['accessors'] = acc; g['bufferViews'] = views; g['buffers'] = [{'byteLength': off}]; g['packed'] = base64.b64encode(zlib.compress(blob, 9)).decode()
    json.dump(g, open(dst, 'w'), separators=(',', ':'))
    return src, dst, os.path.getsize(src), os.path.getsize(dst)

def heights(a):
    src, dst = a
    p = np.asarray(Image.open(src).convert('RGB')); h = (p[..., 0].astype(np.int32) << 8) | p[..., 1]
    W = np.zeros_like(h); W[:, 1:] = h[:, :-1]; N = np.zeros_like(h); N[1:] = h[:-1]; C = np.zeros_like(h); C[1:, 1:] = h[:-1, :-1]
    r = ((h - (W + N - C) + 32768) & 65535) - 32768; z = np.where(r >= 0, 2 * r, -2 * r - 1)
    o = np.stack([z >> 8, z & 255, p[..., 2]], -1).astype(np.uint8)
    Image.fromarray(o).save(dst, 'WEBP', lossless=True, quality=100, method=6)
    return src, dst, os.path.getsize(src), os.path.getsize(dst)
def photo(a):
    src, dst = a; Image.open(src).save(dst, 'WEBP', quality=86, method=6, use_sharp_yuv=True)
    return src, dst, os.path.getsize(src), os.path.getsize(dst)

def run(j): return globals()[j[0]](j[1])

if __name__ == '__main__':
    want = lambda f: len(sys.argv) < 2 or any(w in f for w in sys.argv[1:])
    files = [f for d, _, fs in os.walk(IN) for f in (os.path.join(d, x) for x in fs)]
    role, gs = {}, [f for f in files if f.endswith('.gltf.json')]
    for f in gs:
        g = json.load(open(f)); d = os.path.dirname(f) + '/'
        for m in g.get('materials', []):
            for t, r in tex_refs(m):
                im = g['images'][g['textures'][t['index']]['source']]
                if 'uri' in im and (r == 'data' or d + im['uri'] not in role): role[d + im['uri']] = r
    for f in files:                                                                   # (a repaint has its texture's role)
        if '/paints/' in f: role[f] = role.get(os.path.dirname(os.path.dirname(f)) + '/' + os.path.basename(f).split('.')[0] + '.png', 'col')
    jobs, copies = [], []
    for f in files:
        o = OUT + f[len(IN):]; os.makedirs(os.path.dirname(o), exist_ok=True)
        if f.endswith('.gltf.json'): continue
        if f.endswith('height.png'): jobs.append(('heights', (f, o[:-4] + '.webp')))
        elif f.endswith('lights.png') and '/terrain/' in f: Image.open(f).convert('L').convert('RGB').save(o[:-4] + '.webp', 'WEBP', quality=70, method=6)   # (where the towns are, for the lights at night)
        elif f.endswith('color.jpg') and '/terrain/' in f: jobs.append(('photo', (f, o[:-4] + '.webp')))
        elif f.endswith('.png'): jobs.append(('texture', (f, o, role.get(f, 'col'))))
        else: copies.append((f, o))
    for f, o in copies: shutil.copy(f, o)
    tot = [0, 0]
    def said(r): tot[0] += r[2]; tot[1] += r[3]; print(f"{r[2] / 1e3:8.0f} -> {r[3] / 1e3:6.0f} KB  {r[1][len(OUT):]}", flush=True)
    names = {}
    with Pool(os.cpu_count()) as p:
        for r in p.imap_unordered(run, [j for j in jobs if want(j[1][0])]): said(r)
        # (the models name their textures by the files as they are now)
        for f in files:
            if f.endswith('.png') and '/models/' in f:
                b = OUT + f[len(IN):-4]
                for e in ('.webp', '.jpg', '.png'):
                    if os.path.exists(b + e): names.setdefault(os.path.dirname(f), {})[os.path.basename(f)] = os.path.basename(b) + e; break
        for r in p.imap_unordered(run, [('model', (f, OUT + f[len(IN):], names.get(os.path.dirname(f), {}))) for f in gs if want(f)]): said(r)
    print(f"{tot[0] / 1e6:.1f} -> {tot[1] / 1e6:.1f} MB")
