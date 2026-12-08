"""A ground asset (buildings, vehicles) out of its GLB into the game's model form.

  python3 -I tools/model/ground_pack.py <model.glb> <out dir> <name> [max texture size, default 1024]

Like glb2json.py (glTF JSON with the binary inlined, the images as files beside it), but every texture is shrunk to at
most the given size, colour maps without real transparency are written as JPEG, unused images dropped, and the node
tree is kept as the source has it (so a vehicle's pivots, e.g. a turret, still turn). Scale and facing are put right
at load (src/ground.js), per type.
"""
import base64, io, json, struct, sys
from PIL import Image

src, outdir, name = sys.argv[1], sys.argv[2].rstrip('/') + '/', sys.argv[3]
MAX = int(sys.argv[4]) if len(sys.argv) > 4 else 1024
b = open(src, 'rb').read()
jl = struct.unpack('<I', b[12:16])[0]
J = json.loads(b[20:20 + jl]); BIN = b[20 + jl + 8:]

# which images are colour maps (base colour / emissive) and which are used at all
color, used = set(), set()
for m in J.get('materials', []):
    pbr = m.get('pbrMetallicRoughness', {})
    for key, t in [('c', pbr.get('baseColorTexture')), ('c', m.get('emissiveTexture')), ('d', pbr.get('metallicRoughnessTexture')),
                   ('d', m.get('normalTexture')), ('d', m.get('occlusionTexture'))]:
        if not t: continue
        img = J['textures'][t['index']]['source']; used.add(img)
        if key == 'c': color.add(img)
    for ext in (m.get('extensions') or {}).values():
        for k, t in ext.items():
            if isinstance(t, dict) and 'index' in t: used.add(J['textures'][t['index']]['source'])

for i, im in enumerate(J.get('images', [])):
    bv = J['bufferViews'][im.pop('bufferView')]
    data = BIN[bv.get('byteOffset', 0):bv.get('byteOffset', 0) + bv['byteLength']]
    if i not in used:
        im['uri'] = 'data:image/png;base64,' + base64.b64encode(data).decode() if len(data) < 4096 else ''
        continue
    p = Image.open(io.BytesIO(data))
    if max(p.size) > MAX:
        k = MAX / max(p.size); p = p.resize((max(1, round(p.width * k)), max(1, round(p.height * k))), Image.LANCZOS)
    alpha = p.mode in ('RGBA', 'LA') and p.getchannel('A').getextrema()[0] < 250
    if i in color and not alpha:
        fname = f'{name}_{i}.jpg'; p.convert('RGB').save(outdir + fname, quality=88, optimize=True); im['mimeType'] = 'image/jpeg'
    else:
        fname = f'{name}_{i}.png'; p.save(outdir + fname, optimize=True); im['mimeType'] = 'image/png'
    im['uri'] = fname
# the binary without the images' bytes (they're files now): only the buffer views the accessors use, packed afresh
keep = sorted({a['bufferView'] for a in J.get('accessors', []) if 'bufferView' in a})
remap, out = {}, bytearray()
for k in keep:
    bv = J['bufferViews'][k]; o = bv.get('byteOffset', 0)
    while len(out) % 4: out.append(0)
    remap[k] = len(out); out += BIN[o:o + bv['byteLength']]
views = []
for k in keep:
    bv = dict(J['bufferViews'][k]); bv['byteOffset'] = remap[k]; bv['buffer'] = 0; views.append(bv)
idx = {k: i for i, k in enumerate(keep)}
for a in J.get('accessors', []):
    if 'bufferView' in a: a['bufferView'] = idx[a['bufferView']]
J['bufferViews'] = views; BIN = bytes(out)
J['buffers'] = [{'byteLength': len(BIN), 'uri': 'data:application/octet-stream;base64,' + base64.b64encode(BIN).decode()}]
json.dump(J, open(outdir + name + '.gltf.json', 'w'), separators=(',', ':'))
print('wrote', name, len(J.get('images', [])), 'images')
