"""The enemy's tiltrotor and helicopter out of their GLBs (originals/models/ground/<name>.gltf.json, nose +Z, real size):

  python3 tools/model/rotor_pack.py tiltrotor <v22.glb> originals/models/ground/
  python3 tools/model/rotor_pack.py heli <ka27.glb> originals/models/ground/

tiltrotor: the airframe (Body), a nacelle at each wingtip (NacL, NacR, their origin on the wing's tilt axis) and its rotor
(RotL, RotR, origin at the hub, turning about its own z), glass; its gear, cabin and seats are left out. Every source
texture is replaced by one painted on a layout of its own: plain navy greys with the source's drawn panel lines and
rivets kept, its lettering, flags, numbers and colours gone. heli: the airframe, and the two rotors on pivots of their
own (Rot1, Rot2, turning about y); its texture's red markings painted out and its colours turned to the ships' greys.
"""
import io, os, re, sys
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from unwrap import smooth, unwrap
from glbkit import read, simple, write, flat, weld

what, src, out = sys.argv[1], sys.argv[2], sys.argv[3].rstrip('/') + '/'
R, J, BIN = read(src)
def image(i):
    v = J['bufferViews'][J['images'][i]['bufferView']]; return Image.open(io.BytesIO(BIN[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']])).convert('RGB')
def noise(q, s, seed):
    r = np.random.default_rng(seed).random((40, 40, 40)); return ndi.map_coordinates(r, (np.asarray(q) / s + 400.).T % 40, order=1, mode='grid-wrap') - 0.5

if what == 'heli':
    S = 0.125; parts = []; at = {}
    ax = {'ka27_lower_propellar': 'Rot1', 'ka27_lower_propellar1': 'Rot2'}
    nodes = {n.get('name'): n for n in J['nodes']}; T0 = np.array(nodes['ka27']['translation']); K = nodes['ka27']['scale'][0]
    body = np.concatenate([r[2] for r in R if not r[0].startswith('ka27_lower')]); c = np.array([0.9, body[:, 1].min(), (body[:, 2].min() + body[:, 2].max()) / 2])
    Q, U, I, b = [], [], [], 0
    for nm, m, q, t, uv in R:
        q = (q - c) * S; key = next((k for k in sorted(ax, key=len, reverse=True) if nm.startswith(k + '_') or nm == k), None)
        if key:
            o = (T0 + np.array(nodes[key]['translation']) * K - c) * S; a, I_ = flat(q - o, t); at[ax[key]] = o; parts.append((ax[key], a, smooth(a, I_, 45), uv[t].reshape(-1, 2), I_.reshape(-1, 3), 0, None)); print(ax[key], o.round(2), len(t))
        else: Q.append(q[t].reshape(-1, 3)); U.append(uv[t].reshape(-1, 2))
    Q = np.concatenate(Q); U = np.concatenate(U); I = np.arange(len(Q)); parts.insert(0, ('Body', Q, smooth(Q, I, 45), U, I.reshape(-1, 3), 0, None))
    # (vertices shared again: the same point, normal and place on the texture)
    res = []
    for nm, q, n, u, t, m, _ in parts:
        k, f, i = np.unique(np.round(np.c_[q * 1e4, n * 100, u * 1e5]).astype(np.int64), axis=0, return_index=True, return_inverse=True); res.append((nm, q[f], n[f], u[f], i.ravel()[t], m, None))
    im = np.asarray(image(0), float); r, g, bl = im[..., 0], im[..., 1], im[..., 2]; N = im.shape[0]
    lum = im.mean(-1); red = (r > g * 1.25) & (r > 90)
    red = ndi.binary_dilation(red, iterations=5); hole = red.copy()
    # (each star with everything inside its outline)
    lab, n = ndi.label(ndi.binary_closing(red, iterations=6))
    hole = ndi.binary_dilation(ndi.binary_fill_holes(lab > 0), iterations=2)
    ok = (~hole & (lum > 60)).astype(float); lum = np.where(hole, ndi.gaussian_filter(lum * ok, 14) / (ndi.gaussian_filter(ok, 14) + 1e-6), lum)   # (filled from around it)
    mint = ndi.gaussian_filter((((g - r) > 12) & (g > 90) & ~hole).astype(float), 1.0); white = (lum > 95) * (1 - mint)
    ref = np.where(mint > 0.5, 172, 228); k = np.clip(lum / ref, 0, 1.12)[..., None]
    col = np.where((lum > 60)[..., None], (np.array([84, 93, 100.]) * mint[..., None] + np.array([126, 134, 139.]) * (1 - mint[..., None])) * k, im * 0.9)
    yy, xx = np.mgrid[0:N, 0:N]; gr = noise(np.c_[xx.ravel() / 40, yy.ravel() / 40, np.zeros(N * N)], 1, 5) + 0.5 * noise(np.c_[xx.ravel() / 9, yy.ravel() / 30, np.ones(N * N) * 3], 1, 6)
    col = col * (1 + 0.20 * gr.reshape(N, N))[..., None]
    Image.fromarray(np.clip(col, 0, 255).astype(np.uint8)).save(out + 'heli_0.jpg', quality=92, subsampling=0)
    write(out, 'heli', res, at_=at, mats=[{'name': 'skin', 'doubleSided': True, 'pbrMetallicRoughness': {'baseColorTexture': {'index': 0}, 'metallicFactor': 0.2, 'roughnessFactor': 0.6}}]); 
else:
    lat, fwd = np.array([.5290, 0, .8486]), np.array([-.8486, 0, .5290])
    X = lambda q: np.c_[q @ lat, q[:, 1], q @ fwd]
    drop = re.compile(r'(VIFS|Torus|Line(57|58|59|6[0-6])-|Line01|Cylinder(03|11|12|13|26|27)-|Box(0[3-9]|10)-|kabina|ChamferBox|Object0|Sphere04)')
    tri, uvs, mat, grp = [], [], [], []
    rot = {'Cylinder04': 0, 'Cylinder28': 0, 'Cylinder29': 0, 'Cylinder35': 1, 'Cylinder36': 1, 'Cylinder37': 1}
    nac = {'Sphere02', 'Sphere05', 'Tube01', 'Tube03', 'Tube05', 'Tube06', 'Cylinder02', 'Cylinder33', 'Cylinder01', 'Cylinder38'}
    KEEP = {'Sphere02': 620, 'Sphere05': 620, 'Line56': 1500, 'fff17': 260, 'fff19': 260, 'Cylinder01': 80, 'Cylinder38': 80, 'Cylinder02': 130, 'Cylinder33': 130, 'Tube01': 60, 'Tube03': 60, 'Tube05': 60, 'Tube06': 60, 'Line68': 260, 'Line32': 260, 'Line53': 60, 'Line54': 60, 'Sphere01': 150, 'Sphere03': 90}
    P, SRC = [], []   # (what's kept, simplified) and the source itself (its texture's lines are looked up on it)
    for nm, m, q, t, uv in R:
        if drop.match(nm): continue
        k = nm.split('-')[0]; q = X(q); SRC.append((q[t], uv[t] if uv is not None else np.zeros((len(t), 3, 2)), m))
        a, f = simple(q, t, KEEP.get(k, 190 if k in rot else 10 ** 9)); x = a[:, 0].mean()
        w = ('Rot' if k in rot else 'Nac' if k in nac else 'Glass' if m.startswith('steklo') else 'Body'); P.append((w, k, x, a, f))
    allx = np.concatenate([p[3] for p in P]); cx = (allx[:, 0].min() + allx[:, 0].max()) / 2; ff = np.concatenate([p[3] for p in P if p[0] == 'Body']); cz = (ff[:, 2].min() + ff[:, 2].max()) / 2; y0 = ff[:, 1].min(); off = np.array([cx, y0, cz]); print('middle', off.round(2))
    side = lambda x: 'L' if x > cx else 'R'
    hub = {}; nc = {}
    for s in 'LR':
        v = np.concatenate([p[3] for p in P if p[0] == 'Rot' and side(p[2]) == s]) - off; hub[s] = np.array([(v[:, 0].min() + v[:, 0].max()) / 2, 0, np.median(v[:, 2])])
        # (the hub: the blades' roots, where the three meet)
        cs = [np.median(p[3], 0) - off for p in P if p[0] == 'Rot' and side(p[2]) == s]; ctr = np.mean(cs, 0); hub[s] = ctr
        w = np.concatenate([p[3] for p in P if p[0] == 'Nac' and side(p[2]) == s]) - off; nc[s] = np.array([(w[:, 0].min() + w[:, 0].max()) / 2, (w[:, 1].min() + w[:, 1].max()) / 2, w[:, 2].min() + 0.62 * (w[:, 2].max() - w[:, 2].min())]); print(s, 'hub', ctr.round(2), 'nacelle', w.min(0).round(2), w.max(0).round(2))
    names = ['Body', 'Glass', 'NacL', 'NacR', 'RotL', 'RotR']; Q, W = [], []
    for w, k, x, a, f in P:
        i = names.index(w if w in ('Body', 'Glass') else w + side(x)); v = (a - off)[f].reshape(-1, 3); Q.append(v); W.append(np.full(len(f), i))
    Q = np.concatenate(Q); W = np.concatenate(W); NV = smooth(Q, np.arange(len(Q)), 40)
    k, f, i = np.unique(np.round(np.c_[Q * 1e4, NV * 100, np.repeat(W, 3)]).astype(np.int64), axis=0, return_index=True, return_inverse=True); q1, n1, T = Q[f], NV[f], i.ravel().reshape(-1, 3)
    N = 2048; sel, uv, T = unwrap(q1, T.ravel(), size=N, pad=4, cone=50, reach=3.5); T = T.reshape(-1, 3); q1, n1 = q1[sel], n1[sel]
    # ---- paint
    tr = -np.ones((N, N), np.int64); po = np.zeros((N, N, 3)); fn = np.cross(q1[T[:, 1]] - q1[T[:, 0]], q1[T[:, 2]] - q1[T[:, 0]]); fa = np.linalg.norm(fn, axis=1); fn /= fa[:, None] + 1e-12
    for ti in np.argsort(-fa):
        u = uv[T[ti]] * N; a, b_, c = u; x0, y0_ = np.maximum(np.floor(u.min(0)).astype(int), 0); x1, y1 = np.minimum(np.ceil(u.max(0)).astype(int), N - 1); den = (b_[1] - c[1]) * (a[0] - c[0]) + (c[0] - b_[0]) * (a[1] - c[1])
        if abs(den) < 1e-9: continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + .5, np.arange(y0_, y1 + 1) + .5); l1 = ((b_[1] - c[1]) * (xs - c[0]) + (c[0] - b_[0]) * (ys - c[1])) / den; l2 = ((c[1] - a[1]) * (xs - c[0]) + (a[0] - c[0]) * (ys - c[1])) / den; l3 = 1 - l1 - l2
        m = (l1 >= -.02) & (l2 >= -.02) & (l3 >= -.02); yy, xx = (ys[m] - .5).astype(int), (xs[m] - .5).astype(int); kp = tr[yy, xx] < 0; tr[yy[kp], xx[kp]] = ti; po[yy[kp], xx[kp]] = np.c_[l1[m], l2[m], l3[m]][kp] @ q1[T[ti]]
    ty, tx = np.nonzero(tr >= 0); t = tr[ty, tx]; pos = po[ty, tx]; n = fn[t]; part = np.array(names)[W[t]]
    from embreex.mesh_construction import TriangleMesh
    from embreex.rtcore_scene import EmbreeScene
    sv = np.concatenate([a for a, _, _ in SRC]) - off; su = np.concatenate([a for _, a, _ in SRC]); sm = np.concatenate([[m] * len(a) for a, _, m in SRC]); sc = EmbreeScene(); TriangleMesh(sc, sv.astype('f4'))
    tone = np.ones(len(t)); done = np.zeros(len(t), bool); glass = part == 'Glass'
    ERASE = {18: [(180, 94, 287, 141), (632, 126, 812, 172), (872, 154, 922, 176), (180, 516, 212, 542), (284, 506, 390, 540), (632, 468, 812, 512), (868, 460, 924, 486), (160, 70, 206, 92), (336, 110, 380, 132), (552, 114, 598, 136), (480, 505, 522, 526), (106, 548, 150, 568), (112, 76, 160, 90), (145, 545, 200, 566)], 3: [(156, 284, 192, 382)], 26: [(152, 284, 192, 382)], 5: [(320, 120, 445, 200)], 24: [(320, 320, 445, 400)], 22: [(0, 0, 0, 0)]}
    imgs = {}
    for mi, m in enumerate(J['materials']):
        tx0 = m['pbrMetallicRoughness'].get('baseColorTexture')
        if not tx0: continue
        ii = J['textures'][tx0['index']]['source']; a = np.asarray(image(ii), float).copy()
        for x0, y0_, x1, y1 in ERASE.get(ii, []): a[y0_:y1, x0:x1] = 218
        mx, mn = a.max(-1), a.min(-1); sat = (mx - mn) > 45; l = a.mean(-1); teal = sat & (a[..., 2] > a[..., 0] + 40) & (a[..., 1] > a[..., 0] + 40)
        k = np.where(sat, 1.0, np.clip(l / 218, 0.2, 1.0)); k[teal] = 0.18; imgs[m['name']] = k
    for dr, fl in ((0.05, 1), (0.25, 1), (0.05, -1)):   # (the simplified skin is a little off the source's: looked for from just outside it inward, further, then outward)
        h = sc.run((pos + n * dr * fl).astype('f4'), (-n * fl).astype('f4'), output=1); ok = (h['primID'] >= 0) & (h['tfar'] < dr + 0.35) & ~done; pid = np.where(ok, h['primID'], 0); uu, vv = h['u'][:, None], h['v'][:, None]; q = su[pid, 0] * (1 - uu - vv) + su[pid, 1] * uu + su[pid, 2] * vv
        for nm, k in imgs.items():
            m = ok & (sm[pid] == nm)
            if m.any(): tone[m] = ndi.map_coordinates(k, ((q[m, 1] % 1) * k.shape[0], (q[m, 0] % 1) * k.shape[1]), order=1, mode='nearest'); done[m] = True
    up = n[:, 1]; grey = np.array([112, 120, 126.]); top = np.array([76, 85, 92.]); bot = np.array([142, 150, 154.])
    f = np.clip((up + 0.05 + 0.35 * noise(pos, 2.2, 3)) / 0.35, 0, 1)[:, None]; g = np.clip((-up - 0.25) / 0.4, 0, 1)[:, None]; col = grey * (1 - f) + top * f; col = col * (1 - g) + bot * g
    ro = np.char.startswith(part, 'Rot'); col[ro] = [40, 42, 44]; col[glass] = [30, 40, 46]
    s = 0.35 + 0.65 * tone; s[ro | glass] = 1; col *= s[:, None]
    rs = np.random.default_rng(3); ao = np.zeros(len(t)); V2 = EmbreeScene(); TriangleMesh(V2, q1[T[(W != 4) & (W != 5)]].astype('f4'))
    for _ in range(28):
        d = rs.normal(size=(len(t), 3)); d /= np.linalg.norm(d, axis=1)[:, None]; d = d + n * 1.001; d /= np.linalg.norm(d, axis=1)[:, None]; ao += np.clip(V2.run((pos + n * .03).astype('f4'), d.astype('f4'), output=1)['tfar'] / 2.5, 0, 1)
    im = np.zeros((N, N)); w = np.zeros((N, N)); im[ty, tx] = ao / 28; w[ty, tx] = 1; ao = (ndi.gaussian_filter(im, 1.5) / (ndi.gaussian_filter(w, 1.5) + 1e-6))[ty, tx]; ao[ro] = 1
    dirt = 1 + 0.16 * noise(pos, 1.1, 11) + 0.12 * noise(pos * [1, 1, 0.22], 0.35, 12) + 0.08 * noise(pos, 0.12, 13); col *= (dirt * (0.45 + 0.55 * ao))[:, None]
    # soot along the nacelles' tails
    so = np.char.startswith(part, 'Nac') * np.clip((nc['L'][2] - 1.0 - pos[:, 2]) / 1.4, 0, 1); col *= (1 - 0.45 * so)[:, None]
    img = np.zeros((N, N, 3)); img[ty, tx] = np.clip(col, 0, 255); idx = ndi.distance_transform_edt(tr < 0, return_distances=False, return_indices=True); img = img[idx[0], idx[1]]
    Image.fromarray(img.astype(np.uint8)).save(out + 'tiltrotor_0.jpg', quality=92, subsampling=0)
    res, at = [], {}
    for i, nm in enumerate(names):
        tt = T[W == i]; vs, t2 = np.unique(tt, return_inverse=True); o = np.zeros(3) if i < 2 else (nc if nm[:3] == 'Nac' else hub)[nm[3]]; at[nm] = o; res.append((nm, q1[vs] - o, n1[vs], uv[vs], t2.reshape(-1, 3), 1 if nm == 'Glass' else 0, None))
    tx = {'baseColorTexture': {'index': 0}}
    write(out, 'tiltrotor', res, at_=at, mats=[{'name': 'skin', 'doubleSided': True, 'pbrMetallicRoughness': {**tx, 'metallicFactor': 0.2, 'roughnessFactor': 0.6}}, {'name': 'glass', 'pbrMetallicRoughness': {**tx, 'metallicFactor': 0.6, 'roughnessFactor': 0.18}}])
# (one texture only)
import json
p = out + ('heli' if what == 'heli' else 'tiltrotor') + '.gltf.json'; G = json.load(open(p)); G['images'] = G['images'][:1]; G['textures'] = G['textures'][:1]; json.dump(G, open(p, 'w'), separators=(',', ':'))
