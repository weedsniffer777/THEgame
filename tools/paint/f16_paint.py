"""The F-16's paint: a neutral two-tone grey (darker on top, light below and on the sides, a darker band along the
spine) on the model's own atlas, with every national marking, flag and serial number of the source painted out.

  python3 tools/model/f16_uae.py <f16_uae.glb> <tmp>                 (the source atlas, for this only)
  python3 tools/paint/f16_paint.py <tmp>/f16.gltf.json <tmp> <paint dir>   (-> color.jpg, normal.png, mr.jpg)
  python3 tools/model/f16_uae.py <f16_uae.glb> public/models/jets <paint dir>

Which texels are skin comes from the airframe itself: every triangle of the exterior is rasterised into its UV square
with its position and normal, and its connected piece decides what it is (gear, nozzle and stores keep their own look).
The panel lines, stains and small detail of the source are kept (luminance against a median that drops thin lines).
On top of it, painted in 3D from where each texel sits: panel lines (in the colour, and as grooves in a new normal
map) round the fuselage frames, along the spine and sides, round access panels, and round every moving surface (from
the same lines the rig cuts along, src/f16.js F16_LINES); the air-refuelling receptacle behind the canopy with its
boom guide stripe; the gun port, its vents and soot; panel-to-panel tone; exhaust staining.
"""
import base64, json, os, sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
import cv2

sys.path.insert(0, __file__.rsplit('/', 1)[0])
from posmap import load, accessor, node_mats

SIZE = 2048   # (the colour and normal maps are painted at twice the source's size: crisp panel lines)

def pieces(I, P):
    """connected pieces (triangles sharing a welded vertex): a label per triangle"""
    key = np.round(P / 1e-5).astype(np.int64); _, inv = np.unique(key, axis=0, return_inverse=True); t = inv.ravel()[I]
    par = np.arange(t.max() + 1)
    def f(x):
        while par[x] != x: par[x] = par[par[x]]; x = par[x]
        return x
    for a, b, c in t: ra = f(a); par[f(b)] = ra; par[f(c)] = ra
    return np.array([f(v) for v in t[:, 0]])

def raster(j, bufs, matname):
    mi = [k for k, m in enumerate(j['materials']) if m.get('name') == matname][0]
    pos = np.zeros((SIZE, SIZE, 3), np.float32); nrm = np.zeros((SIZE, SIZE, 3), np.float32)
    kind = np.zeros((SIZE, SIZE), np.uint8)   # 0 none, 1 skin, 2 keep as is
    plain = np.zeros((SIZE, SIZE), bool)   # (texels plain skin triangles use: a step mapped onto them must not darken them)
    groove = np.zeros((SIZE, SIZE), np.float32); mark = np.zeros((SIZE, SIZE), bool); markpts = []; doors = np.zeros((SIZE, SIZE), bool)   # the mesh's own panel-line steps; the receptacle's marking
    mats = node_mats(j)
    for ni, n in enumerate(j['nodes']):
        if 'mesh' not in n or ni not in mats: continue
        M = mats[ni]; Nm = np.linalg.inv(M[:3, :3]).T
        for p in j['meshes'][n['mesh']]['primitives']:
            if p['material'] != mi: continue
            P = accessor(j, bufs, p['attributes']['POSITION']).astype(np.float64)
            N = accessor(j, bufs, p['attributes']['NORMAL']).astype(np.float64)
            T = accessor(j, bufs, p['attributes']['TEXCOORD_0']).astype(np.float64)
            I = accessor(j, bufs, p['indices']).reshape(-1, 3)
            P = P @ M[:3, :3].T + M[:3, 3]; N = N @ Nm.T; N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-9
            lab = pieces(I, P)
            gtri, mtri, mpts = grooves(P, N, I); markpts.append(mpts)
            # what each piece is, by where it is: gear, nozzle and engine keep their look
            k = {}; isdoor = {}
            for L in np.unique(lab):
                v = P[np.unique(I[lab == L])]; lo, hi = v.min(0), v.max(0); ax = np.abs(v[:, 0]).max()
                door = 1.3 < (hi[2] - lo[2]) < 2.2 and (hi[1] - lo[1]) > 0.4 and (hi[0] - lo[0]) < 0.6 and abs(lo[0] + hi[0]) / 2 > 0.6   # (a main gear door, hanging open (as the rig finds it): skin, painted)
                gear = hi[1] < 1.15 and ax < 1.45 and -2.3 < lo[2] and hi[2] < 3.0 and len(v) > 20 and not door
                nozzle = hi[2] < -5.6 and ax < 0.6 and lo[1] > 1.3
                thin = (hi[0] - lo[0]) < 0.25 and (hi[2] - lo[2]) > 0.8 and not nozzle    # (pylons and rails: painted whatever their old colour)
                isdoor[L] = door
                k[L] = 2 if (gear or nozzle) else 3 if (thin or door) else 1   # (the stores taken off: painted like the airframe)
            uv = T * SIZE
            # (small pieces first: where an island is shared, the big skin's own place and normal win)
            cnt = np.bincount(np.unique(lab, return_inverse=True)[1].ravel())[np.unique(lab, return_inverse=True)[1].ravel()]
            for ti in np.argsort(cnt, kind='stable'):
                tri = I[ti]
                a, b, c = uv[tri]
                x0, x1 = int(max(0, np.floor(min(a[0], b[0], c[0])))), int(min(SIZE - 1, np.ceil(max(a[0], b[0], c[0]))))
                y0, y1 = int(max(0, np.floor(min(a[1], b[1], c[1])))), int(min(SIZE - 1, np.ceil(max(a[1], b[1], c[1]))))
                if x1 < x0 or y1 < y0: continue
                xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
                d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
                if abs(d) < 1e-12: continue
                w0 = ((b[1] - c[1]) * (xs - c[0]) + (c[0] - b[0]) * (ys - c[1])) / d
                w1 = ((c[1] - a[1]) * (xs - c[0]) + (a[0] - c[0]) * (ys - c[1])) / d
                w2 = 1 - w0 - w1
                inside = (w0 >= -0.02) & (w1 >= -0.02) & (w2 >= -0.02)
                if not inside.any(): continue
                W = np.stack([w0, w1, w2], -1)[inside]
                yy, xx = (ys[inside] - 0.5).astype(int), (xs[inside] - 0.5).astype(int)
                pos[yy, xx] = W @ P[tri]; nrm[yy, xx] = W @ N[tri]
                if gtri[ti]: groove[yy, xx] = 1
                elif k[lab[ti]] == 1 and not mtri[ti]:
                    strict = (W >= 0.02).all(1); plain[yy[strict], xx[strict]] = True
                if mtri[ti]: mark[yy, xx] = True
                if isdoor[lab[ti]]: doors[yy, xx] = True
                kv = kind[yy, xx]; kind[yy, xx] = np.where((kv == 0) | (k[lab[ti]] != 2), k[lab[ti]], kv)   # (skin wins where islands are shared)
    groove[plain] = 0
    return pos, nrm, kind, groove, mark, np.concatenate(markpts) if markpts else np.zeros((0, 3)), doors

# The mesh's panels are plates set a little down (~2-4 cm) from the frame between them: what reads as a panel line is
# the step at a plate's edge. A vertex is down on a plate when vertices close by stand well above it along its normal;
# a step triangle has some corners down and some up (and is small). Those steps are the panel lines, painted exactly
# there. The receptacle's guide marking (the T and the oval behind it on the spine) is cut the same way, but on the
# real jet it's paint: the game flattens it (f16.js, MARK) and white lines are painted where its steps were.
MARK = dict(x=0.24, z0=-1.37, z1=-0.235, y=2.4)
def grooves(P, N, I):
    from scipy.spatial import cKDTree
    tree = cKDTree(P); depth = np.zeros(len(P))
    for i, nb in enumerate(tree.query_ball_point(P, 0.06)):
        if len(nb) > 1: depth[i] = max(0.0, float(((P[nb] - P[i]) @ N[i]).max()))
    floor = depth > 0.015
    C = P[I].mean(1)
    nf = floor[I].sum(1)
    # (a floor triangle has all three corners down there; a wall two of them and short; anything bigger touching one
    # floor corner is skin)
    e = np.stack([np.linalg.norm(P[I[:, 1]] - P[I[:, 0]], axis=1), np.linalg.norm(P[I[:, 2]] - P[I[:, 1]], axis=1), np.linalg.norm(P[I[:, 0]] - P[I[:, 2]], axis=1)], 1)
    g = (nf > 0) & (nf < 3) & (e.min(1) < 0.06)    # (the steps: some corners down on the plate, some up on the frame)
    inmark = (np.abs(C[:, 0]) < MARK['x']) & (C[:, 2] > MARK['z0']) & (C[:, 2] < MARK['z1']) & (C[:, 1] > MARK['y'])
    # (the marking's steps, sampled densely: where its white lines go once it is flat)
    Fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]]); Fn /= np.linalg.norm(Fn, axis=1, keepdims=True) + 1e-12
    st = I[(np.abs(Fn[:, 1]) < 0.6) & inmark];
    w = np.random.default_rng(3).dirichlet((1, 1, 1), size=(len(st), 24))
    pts = np.einsum('tsk,tkd->tsd', w, P[st]).reshape(-1, 3) if len(st) else np.zeros((0, 3))
    return g & ~inmark, inmark, pts

def smooth(x, e0, e1): t = np.clip((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t)

# the rig's lines (src/f16.js F16_LINES), read from the source so the two never disagree
def rig_lines():
    import re
    src = open(__file__.rsplit('/', 3)[0] + '/src/f16.js').read()
    body = re.search(r'F16_LINES = \{(.*?)\};', src, re.S).group(1)
    return {k: float(v) for k, v in re.findall(r'(\w+):\s*(-?[\d.]+)', body)}

if __name__ == '__main__':
    gl, srcdir, outdir = sys.argv[1], sys.argv[2].rstrip('/') + '/', sys.argv[3].rstrip('/') + '/'
    import os; os.makedirs(outdir, exist_ok=True)
    j, bufs = load(gl)
    pos2, nrm2, kind2, groove2, mark2, markpts, doors2 = raster(j, bufs, 'ExteriorShader')
    used2 = kind2 > 0
    idx = ndi.distance_transform_edt(~used2, return_distances=False, return_indices=True)
    pos2 = pos2[idx[0], idx[1]]; nrm2 = nrm2[idx[0], idx[1]]; kind2f = kind2[idx[0], idx[1]]
    # ---- the markings, found and painted out at the source's own size (1024)
    pos, kind, cov = pos2[::2, ::2], kind2f[::2, ::2], used2[::2, ::2] | used2[1::2, 1::2]
    col = np.asarray(Image.open(srcdir + 'f16_1.png').convert('RGB')).astype(np.float32)
    # anything coloured (roundels, flags, coloured warning dots), with what it encloses (the white and black rings of a
    # roundel), and the dark serial numbers on the fin
    sat = col.max(-1) - col.min(-1); lum = col.mean(-1)
    colored = (sat > 45) & cov
    blob = ndi.binary_dilation(colored, iterations=4)
    lab, n = ndi.label(blob)
    sizes = ndi.sum(np.ones_like(lum), lab, range(1, n + 1))
    marks = np.zeros_like(colored)
    for i, sz in enumerate(sizes, 1):
        if sz < 6000: marks |= ndi.binary_fill_holes(lab == i)    # (small: markings; the big coloured areas are not)
    marks = ndi.binary_dilation(marks, iterations=11) & cov        # (a roundel's rings, out to its own radius again)
    ax1 = np.abs(pos[..., 0])
    fin1 = (ax1 < 0.3) & (pos[..., 1] > 3.1) & (pos[..., 2] < -2.3)
    med = ndi.median_filter(lum, size=11)
    digits = ndi.binary_opening(fin1 & (lum < med - 45), iterations=1)
    marks |= ndi.binary_dilation(ndi.binary_closing(digits, iterations=4), iterations=5)
    for x0, y0, x1, y1 in ((902, 447, 926, 493), (802, 495, 826, 543), (348, 915, 386, 945), (549, 904, 583, 934)): marks[y0:y1, x0:x1] = True   # (the source's two fin serials, the stencils on the gear doors)
    # the stencils under the nose (dark letters and brackets on the light underside, ahead of the intake)
    nose1 = (pos[..., 2] > 3.2) & (pos[..., 2] < 5.8) & (pos[..., 1] < 1.9) & (ax1 < 0.8)
    marks |= ndi.binary_dilation(nose1 & (lum < med - 30) & (kind == 1), iterations=3)
    marks &= (kind == 1) | (kind == 3)
    clean1 = cv2.inpaint(np.clip(col, 0, 255).astype(np.uint8), (marks * 255).astype(np.uint8), 9, cv2.INPAINT_TELEA)
    clean = cv2.resize(clean1, (SIZE, SIZE), interpolation=cv2.INTER_CUBIC).astype(np.float32)
    # ---- detail kept from the source: its panel lines, stains (its old camo tones dropped)
    Lm = clean.mean(-1) + 1
    det = np.clip(Lm / ndi.median_filter(Lm, size=41), 0.55, 1.2)
    # the source's own panel lines (thin, light or dark: the layout drawn to fit the model's shapes) are THE panel lines:
    # found as thin features (top-hats), they darken the paint, groove the normal map and roughen the finish, so the
    # three always agree; the rest of the source's detail (stains, soft tone) is kept
    ker = np.ones((7, 7), np.uint8)
    tophat = np.maximum(cv2.morphologyEx(Lm.astype(np.float32), cv2.MORPH_TOPHAT, ker), cv2.morphologyEx(Lm.astype(np.float32), cv2.MORPH_BLACKHAT, ker))
    srcl = np.clip((tophat - 5) / 10, 0, 1)
    det = np.minimum(det, 1.0) * (1 - srcl) + srcl                 # (the lines themselves neutral here: darkened below)
    det = det[..., None]
    # ---- the scheme: dark on top, light below and on the sides, a darker band along the spine
    x, y, z = pos2[..., 0], pos2[..., 1], pos2[..., 2]; ax = np.abs(x); up = nrm2[..., 1]
    # (dark, neutral greys with a metallic sheen (mr below): well apart from the F-5's pale grey)
    light = np.array([110, 113, 116], np.float32)                  # (sides and underside)
    mid = np.array([75, 78, 81], np.float32)                       # (upper surfaces: wings, tailplanes, fuselage top)
    dark_ = np.array([60, 63, 66], np.float32)                     # (spine band)
    k_mid = smooth(up, 0.15, 0.55)[..., None]
    paint = light * (1 - k_mid) + mid * k_mid
    finm = (ax < 0.3) & (y > 2.62) & (z < -4.0)
    paint[finm] = mid
    spine = smooth(up, 0.6, 0.85) * smooth(0.62 - ax, 0, 0.12) * smooth(z, -5.8, -5.2) * smooth(1.45 - z, 0, 0.3) * (y > 2.4)
    paint = paint * (1 - spine[..., None]) + dark_ * spine[..., None]
    paint[doors2] = light            # (the main gear doors are modelled hanging open: shut, both their faces are underside)
    # the radome (forward of the first frame): a lighter, flatter grey all round, as on the source
    radome_c = np.array([88, 91, 93], np.float32)   # (the old F-16's proportions: between our top grey and the light sides)
    radome = (z > 5.63) & (ax < 0.7) & (y > 1.2)
    paint[radome] = radome_c
    det[radome] = 1.0                # (flat: the source's stencils and patches on it gone)

    # ---- 3D detail. tex: metres per texel here (lines are antialiased over one texel)
    gx = np.linalg.norm(np.diff(pos2, axis=1, append=pos2[:, -1:]), axis=-1); gy = np.linalg.norm(np.diff(pos2, axis=0, append=pos2[-1:]), axis=-1)
    tex = np.clip(ndi.median_filter(np.minimum(gx + (gx == 0), gy + (gy == 0)), size=5), 0.003, 0.03)
    def line(dist, width=0.009): return np.clip(1 - (np.abs(dist) - width / 2) / tex, 0, 1)
    L = rig_lines()
    wing = (ax >= 1.33) & (y > 1.85) & (y < 2.3) & (z > -3.9) & (z < 1.2)
    stab = (z < -4.75) & (ax > 1.0) & (y < 2.3) & (y > 1.6)
    fin = (ax < 0.26) & (y > 2.62) & (z < -4.0)
    fus = (ax < 1.33) & ~fin & ~stab
    top = up > 0.45
    lines = np.zeros(pos2.shape[:2], np.float32)
    def add(a): np.maximum(lines, a, out=lines)
    # (no invented panel layout: the source's own lines are the panel lines; ours are only the cuts the rig makes, where
    # the moving surfaces really separate)
    def rect(cx, cz, w, l, mask):
        dx = np.abs(ax - cx) - w / 2; dz = np.abs(z - cz) - l / 2
        return line(np.maximum(dx, dz)) * mask
    # wing: the root, the leading-edge flaps and the flaperons (as the rig cuts them), two access panels a side
    s1 = np.sqrt(1 + L['FLAP_SLANT'] ** 2); s2 = np.sqrt(1 + L['LEF_SWEEP'] ** 2)
    zh = L['FLAP0'] - L['FLAP_SLANT'] * ax; zl = L['LEF0'] - L['LEF_SWEEP'] * ax
    add(line((z - zh) / s1) * wing * (ax > L['FLAP_X0'] - 0.01) * (ax < L['FLAP_X1'] + 0.005))
    add(line(ax - L['FLAP_X1']) * wing * (z < zh + 0.005))
    add(line((z - zl) / s2) * wing * (ax > L['LEF_X0'] - 0.01))
    add(line(ax - L['LEF_X0']) * wing * (z > zl - 0.005))
    add(line(ax - 1.36) * wing * (z < zl))
    # fin: the rudder (as cut), its foot fairing, the cap
    zr = L['RUD0'] - L['RUD_SLANT'] * y; s3 = np.sqrt(1 + L['RUD_SLANT'] ** 2)
    add(line((z - zr) / s3) * fin * (y > L['RUD_Y0'] - 0.01) * (y < L['RUD_Y1'] + 0.01))
    add(line(y - L['RUD_Y0']) * fin * (z < zr)); add(line(y - L['RUD_Y1']) * fin * (z < zr + 0.02))
    # speedbrakes: the seam across the strake ends and their inner edge
    sb = (ax > L['BRK_X0'] - 0.02) & (ax < L['BRK_X1'] + 0.02) & (z < -5.9) & (z > -7.2) & (y > 1.85) & (y < 2.3)
    add(line(z - L['BRK_Z']) * sb); add(line(ax - L['BRK_X0']) * sb * (z < L['BRK_Z']))
    # ---- the air-refuelling receptacle: the source's own (its door outline and boom guide marking, further back on the
    # spine than a real one's: kept where the model has it), only shaded here: the door a touch darker (RECEPT, found
    # from the source's lines in debug renders); nothing invented of ours
    rx = np.abs(x); spine_top = (up > 0.8) & (ax < 0.4) & (y > 2.4)
    door = np.zeros(lines.shape, bool); door_edge = np.zeros_like(lines); stripe = np.zeros_like(lines); stripe_edge = np.zeros_like(lines)
    # ---- the gun: a port on the left strake, vent slots behind it, soot along the side
    gun = np.array([0.72, 2.28, 1.7]); dg = np.linalg.norm(pos2 - gun, axis=-1)
    port = np.zeros_like(dg)   # (no hole painted on the flat skin: the game raises a fairing there with its own bore, f16.js)
    slots = np.zeros_like(lines)
    for k in range(4):
        sz0 = 1.38 - k * 0.085
        slots = np.maximum(slots, ((np.abs(z - sz0) < 0.022) & (np.abs(x - 0.70) < 0.09) & top & (x > 0)).astype(np.float32))
    soot = smooth(0.5 - np.hypot(np.maximum(0, 1.7 - z) * 0.45, (x - 0.72) * 2.2, y - 2.25), 0, 0.5) * (x > 0) * (z < 1.75) * fus
    # ---- panel-to-panel tone (each panel a shade of its own), exhaust staining round the tail
    zi = np.digitize(z, [5.62, 4.92, 4.28, 3.05, 1.50, 0.12, -0.92, -1.95, -3.05, -4.10, -5.10, -5.92]); band = np.digitize(y, [1.32, 2.38]) + 3 * (ax > 0.30)
    h = (zi * 7919 + band * 104729 + (x > 0) * 13) % 1000 / 1000.0
    tone = 1 + 0.035 * (h - 0.5) * fus + 0.03 * (np.floor(ax * 2.2) % 2 - 0.5) * wing
    exhaust = 1 - 0.22 * smooth(-5.9 - z, 0, 0.8) * (ax < 1.1) * ~fin * ~stab
    rng = np.random.default_rng(16)
    var = ndi.gaussian_filter(rng.standard_normal((SIZE, SIZE)), 32); var = 1 + 0.04 * var / (np.abs(var).max() + 1e-6)
    spine = fus & (up > 0.3) & (y > 2.25) & (z < 0.6) & (z > -6.2) & (ax < 0.95)   # (the upper fuselage behind the canopy: its dark source patches are dirt, not parts)
    skin = ((kind2f == 1) & ((clean.mean(-1) > 60) | radome | spine)) | (kind2f == 3)   # (dark source texels keep their own look, except on the radome (its dark stencils) and the spine)
    mr_paint = skin.copy()   # (the painted skin's metalness; gear, nozzle and dark bits keep the source's)
    mr_paint &= ~radome      # (the radome isn't metal)
    c = paint * det * (var * tone * exhaust)[..., None]
    inner = ndi.binary_erosion(used2, iterations=4)               # (not along the islands' edges: seams, not panel lines)
    # the panel lines: the mesh's own grooves (exactly where they are cut), and the cuts of the moving surfaces; the
    # source's painted lines (drawn beside the grooves, not in them) are gone (srcl: made neutral above)
    inbox = (ax < 0.24) & (z > -1.37) & (z < -0.235) & (y > 2.4) & (up > 0.5)   # (the receptacle's guide marking: laid flat in the game, white, no dark lines)
    allL = np.maximum(lines, groove2 * skin * ~inbox)
    c = c * (1 - np.where(spine & (lines == 0), 0.14, 0.42) * allL)[..., None]   # (on the upper fuselage the steps are deep and wide: their own shading is the line, a dark paint on them read as black bars)
    c = c * (1 - 0.22 * soot)[..., None]
    c[door] = c[door] * 0.78
    c = c * (1 - 0.6 * door_edge)[..., None]
    c = c * (1 - 0.8 * stripe_edge)[..., None]; c = c * (1 - stripe[..., None]) + np.array([226, 228, 228], np.float32) * stripe[..., None]
    c = c * (1 - 0.85 * port)[..., None]; c = c * (1 - 0.7 * slots)[..., None]
    # the receptacle's guide marking: white lines where its steps were (the game lays it flat)
    from scipy.spatial import cKDTree
    mk = np.zeros(lines.shape, np.float32)
    if len(markpts):
        ib = np.where(inbox & used2)
        mp = np.concatenate([markpts, pos2[mark2 & used2 & (nrm2[..., 1] < 0.8)]])   # (the step walls' own texels too: the vertices alone are too far apart on straight runs)
        dd, _ = cKDTree(mp[:, [0, 2]]).query(np.stack([x[ib], z[ib]], 1), distance_upper_bound=0.05)
        mk[ib] = np.clip((0.011 - dd) / 0.004 + 0.5, 0, 1)
    mk = ndi.gaussian_filter(mk, 0.4)
    c = c * (1 - mk[..., None]) + np.array([214, 217, 218], np.float32) * mk[..., None]
    res = clean.copy(); res[skin] = np.clip(c, 0, 255)[skin]
    if os.environ.get('F16_DEBUG'):   # (where each set of lines lands: the source's red, ours green, the receptacle blue)
        dbg = np.full_like(res, 150.0); srcl = srcl * ndi.binary_erosion(used2, iterations=4); dbg[..., 0] += 105 * srcl; dbg[..., 1] += 105 * lines - 100 * srcl; dbg[..., 2] += 105 * np.maximum(door_edge, stripe) - 100 * srcl
        dbg[..., 0] -= 100 * lines
        Image.fromarray(np.clip(dbg, 0, 255).astype(np.uint8)).save(outdir + 'debug.jpg', quality=92)
    # padding: every texel no triangle uses takes the colour of the nearest painted skin texel (filtering and mipmaps
    # blend across island edges and into holes in the islands: no old colour may show along them)
    near = ndi.distance_transform_edt(~skin, return_distances=False, return_indices=True)
    res[~used2] = res[near[0], near[1]][~used2]
    Image.fromarray(np.clip(res, 0, 255).astype(np.uint8)).save(outdir + 'color.jpg', quality=92)
    # ---- normal map: the moving surfaces' seams and the gun's vent slots as shallow grooves (tangent space, +Y up in the image)
    hgt = -(np.maximum.reduce([lines, slots * 0.8, port]) * skin)   # (only real seams (the moving surfaces) and the gun's vents: painted lines stay flat paint)
    hgt = ndi.gaussian_filter(hgt, 0.9)
    dx = np.gradient(hgt, axis=1); dy = np.gradient(hgt, axis=0)
    k = 0.7
    nm = np.stack([-dx * k, dy * k, np.ones_like(hgt)], -1); nm /= np.linalg.norm(nm, axis=-1, keepdims=True)
    Image.fromarray(((nm * 0.5 + 0.5) * 255).astype(np.uint8)).save(outdir + 'normal.png', optimize=True)
    # ---- roughness (G) from the source's specular map: clean skin fairly glossy, dirt rougher, lines and soot rougher
    spec = np.asarray(Image.open(srcdir + 'f16_2.png').convert('RGB'))[..., 1].astype(np.float32) / 255   # (the converter's roughness, from the specular map)
    rough = cv2.resize(spec, (SIZE, SIZE), interpolation=cv2.INTER_LINEAR)
    rough = rough * (1 - srcl) + ndi.median_filter(rough, size=9) * srcl     # (the source's line marks out of the finish too)
    rough = 0.2 + 0.35 * np.clip((rough - 0.30) / 0.45, 0, 1)        # (glossy paint: ~0.2 clean, rougher where dirty)
    rough = np.clip(rough + 0.12 * allL + 0.2 * soot + 0.1 * (1 - exhaust) / 0.22, 0, 1)
    rough[~used2] = rough[near[0], near[1]][~used2]
    mr = np.zeros((SIZE, SIZE, 3), np.uint8); mr[..., 1] = (rough * 255).astype(np.uint8); mr[..., 2] = np.where(mr_paint, 77, 20)   # (metalness 0.3 on the paint)
    Image.fromarray(mr).save(outdir + 'mr.jpg', quality=92)
    Image.fromarray((marks * 255).astype(np.uint8)).save(outdir + 'marks.png')
    print('wrote', outdir, 'markings', int(marks.sum()), 'texels')
