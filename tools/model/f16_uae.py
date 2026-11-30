"""The F-16 ("F16 UAE" by Vojkan, CC-BY 4.0, Sketchfab 0b6fb2556a81434687066af8e65661ae) into the game's model form.

  python3 tools/model/f16_uae.py <f16_uae.glb> <out dir> [paint dir]   -> <out>/f16.gltf.json, f16_0.png ...

- Scale: the source is in centimetres and too broad and tall for its length (span, fin height and fuselage section
  ~22 % over a real one's at the right length): x and y are scaled by 0.82, z kept (metres out).
- Materials: specular-glossiness (no longer read by three.js) into metallic-roughness; the exterior's specular map
  becomes its roughness (dark, dirty texels rougher).
- The conformal fuel tanks (their own mesh) are left out: a plain fighter.
- The exterior's maps: the painted ones if given (colour, normal and roughness from tools/paint/f16_paint.py; the
  source's own colour has national markings and must never ship), else the source's (only for building the paint).
"""
import base64, io, json, struct, sys
import numpy as np
from PIL import Image

glb, outdir = sys.argv[1], sys.argv[2].rstrip('/') + '/'
painted = sys.argv[3] if len(sys.argv) > 3 else None
SX = 0.82
b = open(glb, 'rb').read()
jl = struct.unpack('<I', b[12:16])[0]
J = json.loads(b[20:20 + jl]); BIN = b[20 + jl + 8:]

# scale: the two Sketchfab wrapper nodes (a -90 and a +90 degree turn about X, cancelling) become one scale to metres
nodes = J['nodes']
assert nodes[0]['name'] == 'Sketchfab_model' and nodes[1]['name'].endswith('.fbx')
nodes[0]['matrix'] = [SX * 0.01, 0, 0, 0, 0, SX * 0.01, 0, 0, 0, 0, 0.01, 0, 0, 0, 0, 1]
nodes[1].pop('matrix', None)
# no conformal tanks
ext = next(n for n in nodes if n.get('name') == 'Exterior')
ext['children'] = [c for c in ext['children'] if nodes[c]['name'] != 'Exterior_phong1_0']

img = lambda i: Image.open(io.BytesIO(BIN[J['bufferViews'][J['images'][i]['bufferView']].get('byteOffset', 0):][:J['bufferViews'][J['images'][i]['bufferView']]['byteLength']]))
dials = img(0)                       # cockpit dials (RGBA)
if painted:
    pd = painted.rstrip('/') + '/'
    files = [('f16_0.png', dials), ('f16_1.jpg', Image.open(pd + 'color.jpg')), ('f16_2.jpg', Image.open(pd + 'mr.jpg')), ('f16_3.png', Image.open(pd + 'normal.png'))]
else:
    spec = np.asarray(img(2).convert('L')).astype(np.float32) / 255
    # roughness (G) from the specular map: clean skin fairly glossy, dirt and dark panels rougher; a little metal (B)
    s = spec / max(np.percentile(spec, 98), 1e-3)
    rough = np.clip(0.30 + 0.45 * (1 - np.clip(s, 0, 1)), 0, 1)
    mr = np.zeros(spec.shape + (3,), np.uint8); mr[..., 1] = (rough * 255).astype(np.uint8); mr[..., 2] = 40
    files = [('f16_0.png', dials), ('f16_1.png', img(1).convert('RGB')), ('f16_2.png', Image.fromarray(mr)), ('f16_3.png', img(3).convert('RGB'))]

J['images'] = [{'uri': n, 'mimeType': 'image/jpeg' if n.endswith('.jpg') else 'image/png'} for n, _ in files]
J['textures'] = [{'sampler': 0, 'source': i} for i in range(len(files))]
for n, im in files: im.save(outdir + n, **({'quality': 92} if n.endswith('.jpg') else {'optimize': True}))

def metal_rough(m):
    sg = m.pop('extensions', {}).get('KHR_materials_pbrSpecularGlossiness')
    if not sg: return
    pbr = {'baseColorFactor': sg.get('diffuseFactor', [1, 1, 1, 1]), 'metallicFactor': 0.0, 'roughnessFactor': round(1 - sg.get('glossinessFactor', 0.5), 3)}
    name = m['name']
    if name == 'DialsShader': pbr['baseColorTexture'] = {'index': 0}; pbr['roughnessFactor'] = 0.8
    if name == 'ExteriorShader':
        pbr.update(baseColorTexture={'index': 1}, metallicRoughnessTexture={'index': 2}, metallicFactor=1.0, roughnessFactor=1.0)
        m['normalTexture'] = {'index': 3}
    if name == 'GlassShader': pbr['roughnessFactor'] = 0.05
    if name == 'BlackMetalShader': pbr['roughnessFactor'] = 0.7
    if name == 'phong1': pbr['baseColorFactor'] = [0.6, 0.62, 0.64, 1]
    m['pbrMetallicRoughness'] = pbr
for m in J['materials']: metal_rough(m)
J.pop('extensionsUsed', None); J.pop('extensionsRequired', None)
# the binary without the embedded images (only what the accessors use), 4-byte aligned
used = sorted({a['bufferView'] for a in J['accessors']}); remap = {}; out = bytearray(); views = []
for i in used:
    bv = dict(J['bufferViews'][i]); o = bv.get('byteOffset', 0)
    while len(out) % 4: out.append(0)
    remap[i] = len(views); chunk = BIN[o:o + bv['byteLength']]; bv['byteOffset'] = len(out); out += chunk; views.append(bv)
for a in J['accessors']: a['bufferView'] = remap[a['bufferView']]
J['bufferViews'] = views; BIN = bytes(out)
J['buffers'] = [{'byteLength': len(BIN), 'uri': 'data:application/octet-stream;base64,' + base64.b64encode(BIN).decode()}]
json.dump(J, open(outdir + 'f16.gltf.json', 'w'), separators=(',', ':'))
print('wrote f16 ->', outdir, 'painted' if painted else 'SOURCE ATLAS (markings: not for shipping)')
