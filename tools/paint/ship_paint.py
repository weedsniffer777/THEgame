"""The ships' paint (tools/model/ship_pack.py's layout and classes), one navy finish for both: haze grey walls and hull,
dark red under the waterline with a black band over it, dark non-skid decks, dark glass, pale domes; the shadow in every
corner worked out by casting rays, plates and their weld seams, water and rust running down from the decks and scuppers,
salt and scum along the waterline, tyre marks and stains on the decks. No names, numbers or flags.

  python3 tools/paint/ship_paint.py carrier|destroyer|frigate originals/models/ground/ [frigate.glb]     (needs scipy, embreex)

The frigate comes with a texture of its own: its small drawn things (windows, hatches, vents) are taken over from it.
"""
import sys, json, base64, os
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene

ship, out = sys.argv[1], sys.argv[2].rstrip('/') + '/'
CAR = ship == 'carrier'; FRI = ship == 'frigate'; N = 3072 if CAR else 2048; SEED = {'carrier': 7, 'destroyer': 19, 'frigate': 31}[ship]
j = json.load(open(out + ship + '.gltf.json')); B = base64.b64decode(j['buffers'][0]['uri'].split(',')[1]); CLS = np.load(out + ship + '_cls.npy')
def acc(k):
    a = j['accessors'][k]; bv = j['bufferViews'][a['bufferView']]; nc = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3}[a['type']]; dt = {5126: np.float32, 5125: np.uint32}[a['componentType']]
    r = np.frombuffer(B, dt, a['count'] * nc, bv['byteOffset']); return (r.reshape(-1, nc) if nc > 1 else r).astype(float if dt == np.float32 else np.int64)
P, UV, I, W = [], [], [], []; b = 0
for k, m in enumerate(j['meshes']):
    p = m['primitives'][0]; q = acc(p['attributes']['POSITION']); i = acc(p['indices']).reshape(-1, 3); P.append(q); UV.append(acc(p['attributes']['TEXCOORD_0'])); I.append(i + b); W += [m['name']] * len(i); b += len(q)
P, UV, I, W = np.concatenate(P), np.concatenate(UV), np.concatenate(I), np.array(W)
fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]]); fa = np.linalg.norm(fn, axis=1); fn /= fa[:, None] + 1e-12
def ss(e0, e1, v): t = np.clip((v - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t)

tri = -np.ones((N, N), np.int64); pos_ = np.zeros((N, N, 3), np.float32)
for ti in np.argsort(-fa):
    a, b_, c = UV[I[ti]] * N; uv = np.array([a, b_, c]); x0, y0 = np.maximum(np.floor(uv.min(0)).astype(int), 0); x1, y1 = np.minimum(np.ceil(uv.max(0)).astype(int), N - 1)
    den = (b_[1] - c[1]) * (a[0] - c[0]) + (c[0] - b_[0]) * (a[1] - c[1])
    if abs(den) < 1e-9: continue
    xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + .5, np.arange(y0, y1 + 1) + .5)
    l1 = ((b_[1] - c[1]) * (xs - c[0]) + (c[0] - b_[0]) * (ys - c[1])) / den; l2 = ((c[1] - a[1]) * (xs - c[0]) + (a[0] - c[0]) * (ys - c[1])) / den; l3 = 1 - l1 - l2
    m = (l1 >= -0.02) & (l2 >= -0.02) & (l3 >= -0.02); yy, xx = (ys[m] - .5).astype(int), (xs[m] - .5).astype(int); kp = tri[yy, xx] < 0
    tri[yy[kp], xx[kp]] = ti; pos_[yy[kp], xx[kp]] = np.c_[l1[m], l2[m], l3[m]][kp] @ P[I[ti]]
used = tri >= 0; ty, tx = np.nonzero(used); T = tri[ty, tx]; pos = pos_[ty, tx].astype(float); n = fn[T]; cl = CLS[T]; part = W[T]; px, py, pz = pos.T
print('texels', len(T), 'of', N * N)
def noise(q, scale, seed):
    r = np.random.default_rng(SEED * 100 + seed).random((40, 40, 40)); return ndi.map_coordinates(r, (np.asarray(q) / np.asarray(scale) + 400.).T % 40, order=1, mode='grid-wrap') - 0.5
def fbm(q, s, seed): return noise(q, s, seed) + 0.5 * noise(q, np.asarray(s) / 2.1, seed + 1) + 0.25 * noise(q, np.asarray(s) / 4.3, seed + 2)

up = n[:, 1]; wall = np.abs(up) < 0.6
# the shadow in the corners: rays over the half-sphere, near and far
V = np.concatenate([P[I].reshape(-1, 3), np.array([[-900, -.3, -900], [900, -.3, -900], [900, -.3, 900], [-900, -.3, -900], [900, -.3, 900], [-900, -.3, 900]])]).reshape(-1, 3, 3)
sc = EmbreeScene(); TriangleMesh(sc, V.astype('f4'))
rs = np.random.default_rng(3); near = np.zeros(len(T)); sky = np.zeros(len(T)); NR = 40; sub = np.arange(len(T))
for _ in range(NR):
    d = rs.normal(size=(len(T), 3)); d /= np.linalg.norm(d, axis=1)[:, None]; d = d + n * 1.001; d /= np.linalg.norm(d, axis=1)[:, None]
    far = sc.run((pos + n * 0.06).astype('f4'), d.astype('f4'), output=1)['tfar']; near += np.clip(far / 5, 0, 1); sky += np.clip(far / 45, 0, 1)
def blurred(v, s):
    im = np.zeros((N, N)); w = np.zeros((N, N)); im[ty, tx] = v; w[ty, tx] = 1; return (ndi.gaussian_filter(im, s) / (ndi.gaussian_filter(w, s) + 1e-6))[ty, tx]
ao = blurred(0.55 * near / NR + 0.45 * sky / NR, 1.3); ao = ss(0.0, 0.95, ao) ** 0.8

lin = lambda r, g, b: np.array([r, g, b], float)
GREY, DECK, FLY, RED, BLACK, GLASS, PALE, DARK = lin(136, 144, 149), lin(66, 70, 74), lin(58, 60, 64), lin(104, 38, 32), lin(34, 36, 38), lin(20, 26, 31), lin(196, 200, 199), lin(38, 40, 42)
col = np.tile(GREY, (len(T), 1)); H = np.zeros(len(T))   # (H: the slight relief the normal map is made from, metres)
decky = ((cl == 1) | ((cl == 0) & (up > 0.8))) ; col[decky] = DECK
if CAR: col[cl == 1] = lin(126, 58, 48)   # (its walkways, ledges and side platforms: the brick red of the source, weathered)
fly = (cl == 2) & (up > 0.6); col[fly] = FLY; col[cl == 3] = GLASS; col[cl == 4] = PALE; col[cl == 5] = DARK
walls = (cl == 0) & ~decky
# plates: rows and staggered butts, each a slight shade of its own, a fine weld seam round it
hullish = walls & (py < (14.5 if CAR else 9.5))
ph, pw = np.where(hullish, 2.6, 2.4), np.where(hullish, 9.0, 4.8)
along = np.where(np.abs(n[:, 0]) >= np.abs(n[:, 2]), pz, px); row = np.floor(py / ph); s_ = along / pw + (row % 2) * 0.5; colm = np.floor(s_)
sh = np.random.default_rng(5).random(4096) - 0.5; shade = sh[(row * 131 + colm * 17 + 7000).astype(int) % 4096]
ed = np.minimum(np.minimum(py / ph - row, 1 - (py / ph - row)) * ph, np.minimum(s_ - colm, 1 - (s_ - colm)) * pw)
seam = np.exp(-(ed / 0.09) ** 2); m = walls | (cl == 4) * 0 > 0
col[walls] *= (1 + 0.05 * shade[walls])[:, None]; col[walls] *= (1 - 0.13 * seam[walls])[:, None]; H[walls] += 0.012 * seam[walls]
# (frames showing through the hull's plating: the hungry-horse look, a very slight ripple)
H[hullish] += 0.010 * np.cos(2 * np.pi * along[hullish] / 2.4)
# decks: big soft patches of wear, joints between the sheets, tie-down points
dk = decky | fly; q = pos[dk]; g1 = fbm(q, 14, 10); g2 = fbm(q, 2.2, 20); grain = np.random.default_rng(8).random(dk.sum()) - 0.5
col[dk] *= (1 + 0.28 * g1 + 0.14 * g2 + 0.10 * grain)[:, None]
jx = np.abs((px[dk] / 6.0) % 1 - 0.5) * 6; jz = np.abs((pz[dk] / 9.0) % 1 - 0.5) * 9; jt = np.maximum(np.exp(-((3 - jx) / 0.07) ** 2), np.exp(-((4.5 - jz) / 0.07) ** 2)); col[dk] *= (1 - 0.22 * jt)[:, None]; H[dk] -= 0.006 * jt
if CAR: tx_, tz_ = (px[dk] / 3) % 1 * 3 - 1.5, (pz[dk] / 3) % 1 * 3 - 1.5; tie = np.exp(-((np.hypot(tx_, tz_) / 0.16) ** 4)) * fly[dk]; col[dk] *= (1 - 0.45 * tie)[:, None]

if CAR:   # the flight deck's markings, drawn as a plan (0.1 m a pixel): x across (+ port), z along (+ bow)
    K = 10; X0, Z0, WX, WZ = -36, -156, 76, 282; im = Image.new('L', (WX * K, WZ * K), 0); ye = Image.new('L', im.size, 0); D, Y = ImageDraw.Draw(im), ImageDraw.Draw(ye)
    A = lambda x, z: ((x - X0) * K, (z - Z0) * K)
    def line(d, pts, w, dash=None):
        for (xa, za), (xb, zb) in zip(pts, pts[1:]):
            L = np.hypot(xb - xa, zb - za); segs = [(0, L)] if not dash else [(t, min(L, t + dash[0])) for t in np.arange(0, L, sum(dash))]
            for t0, t1 in segs: d.line([A(xa + (xb - xa) * t0 / L, za + (zb - za) * t0 / L), A(xa + (xb - xa) * t1 / L, za + (zb - za) * t1 / L)], 255, int(w * K))
    # the landing area: its two edges and centre line, the ramp stripes at the stern
    line(D, [(21.5, -150), (21.5, 42)], 0.9); line(D, [(-5.5, -150), (-5.5, 42)], 0.9); line(D, [(-5.5, 42), (21.5, 42)], 0.7)
    line(D, [(8, -150), (8, 44)], 0.9, (5, 4)); [line(D, [(x, -151), (x, -140)], 1.4) for x in np.arange(-3.4, 20.5, 2.9)]
    # the take-off run up to the ski jump
    line(Y, [(-3.5, -30), (-3.5, 118)], 0.8, (4, 3)); line(D, [(-11.5, 46), (-10, 118)], 0.5); line(D, [(6.5, 46), (4.5, 118)], 0.5)
    for z in (72, 90): line(D, [(-7.5, z), (1.5, z)], 0.6)
    # helicopter spots down the port side, two forward
    for x, z in [(14.5, k) for k in (-124, -96, -68, -40, -12, 16)]:
        for r_, w_ in ((5.2, 0.55), (2.4, 0.4)): D.ellipse([*A(x - r_, z - r_), *A(x + r_, z + r_)], outline=255, width=int(w_ * K))
    line(Y, [(24.5, -148), (24.5, 40)], 0.35); line(Y, [(-8.2, -148), (-8.2, 40)], 0.35)
    # lifts
    for x, z, w_, h_ in ((-14, -98, 10, 18), (-13, 78, 8, 14)): line(Y, [(x - w_ / 2, z - h_ / 2), (x + w_ / 2, z - h_ / 2), (x + w_ / 2, z + h_ / 2), (x - w_ / 2, z + h_ / 2), (x - w_ / 2, z - h_ / 2)], 0.35, (1.2, 0.8))
    at = lambda im_: ndi.map_coordinates(np.asarray(im_, float) / 255, ((pz[fly] - Z0) * K, (px[fly] - X0) * K), order=1, mode='constant')
    wear = np.clip(0.80 + 0.9 * fbm(pos[fly], 1.3, 30) + 0.7 * fbm(pos[fly], 9, 34), 0.15, 0.95); a = (at(im) * wear)[:, None]; col[fly] = col[fly] * (1 - a) + lin(186, 188, 184) * a
    a = (at(ye) * wear)[:, None]; col[fly] = col[fly] * (1 - a) + lin(170, 134, 52) * a
    # rubber where they touch down, scorching at the take-off spots
    r_ = np.exp(-((px[fly] - 8) / 4.5) ** 2) * ss(-150, -118, pz[fly]) * (1 - ss(-70, -20, pz[fly])) * (0.6 + 1.2 * noise(np.c_[px[fly] * 5, py[fly] * 0, pz[fly] / 6], 1.6, 40)); col[fly] *= (1 - 0.5 * np.clip(r_, 0, 1))[:, None]
    r_ = np.exp(-((px[fly] + 3.5) / 4) ** 2 - ((pz[fly] - 52) / 14) ** 2); col[fly] *= (1 - 0.45 * r_)[:, None]
elif not FRI:     # a landing circle at the stern, a hatched ring round the gun
    hd = decky & (pz < -50) & (py < 11); r_ = np.hypot(px[hd], pz[hd] + 63.9); wear = np.clip(0.75 + 0.9 * fbm(pos[hd], 1.1, 30), 0.1, 0.95)
    a = np.maximum.reduce([np.exp(-((r_ - 6.2) / 0.22) ** 4), np.exp(-((r_ - 2.0) / 0.18) ** 4), np.exp(-(px[hd] / 0.18) ** 4) * (np.abs(pz[hd] + 63.9) < 9.5), np.exp(-(np.abs(pz[hd] + 63.9) - 9.5) ** 2 / 0.05) * (np.abs(px[hd]) < 8.5)]) * wear; col[hd] = col[hd] * (1 - a[:, None]) + lin(186, 188, 184) * a[:, None]
    gd = decky & (pz > 20) & (pz < 45) & (py < 14); r_ = np.hypot(px[gd], pz[gd] - 31); a = np.exp(-((r_ - 6.1) / 0.2) ** 4) * (np.sin(np.arctan2(px[gd], pz[gd] - 31) * 24) > 0) * 0.8; col[gd] = col[gd] * (1 - a[:, None]) + lin(172, 52, 40) * a[:, None]

# doors, hatches and portholes on the walls of the superstructure: dark outlines, handles as dots, each sunk a little
sup = walls & (py > (15.2 if CAR else 99 if FRI else 10.2)) & (np.abs(up) < 0.45); fl = 2.6; f0 = np.floor(py[sup] / fl); fy = py[sup] - f0 * fl; cellw = 5.2; c0 = np.floor(along[sup] / cellw); fx = along[sup] - c0 * cellw - cellw / 2
rr = np.random.default_rng(11).random(8192)[((f0 * 97 + c0 * 31 + np.where(np.abs(n[sup, 0]) > np.abs(n[sup, 2]), np.sign(n[sup, 0]) * 7, 13) + 5000).astype(int)) % 8192]
door = (rr < 0.13); dx, dy = np.abs(fx) - 0.42, np.abs(fy - 1.15) - 0.9; dd = np.maximum(dx, dy); e = np.exp(-(dd / 0.09) ** 2) * door; col[sup] *= (1 - 0.42 * e)[:, None]; H[sup] -= 0.02 * ((dd < 0) & door)
prt = (rr > 0.87); r_ = np.hypot(fx, fy - 1.6); e = (r_ < 0.27) & prt; k = np.nonzero(sup)[0][e]; col[k] = GLASS
vent = (rr > 0.55) & (rr < 0.62); e = vent & (np.abs(fx) < 0.8) & (np.abs(fy - 1.4) < 0.5) & ((fy * 5 % 1) < 0.5); col[np.nonzero(sup)[0][e]] *= 0.45

if FRI:   # its own texture's small dark and light things, against their surroundings
    import struct, io
    b0 = open(sys.argv[3], 'rb').read(); n0 = struct.unpack('<I', b0[12:16])[0]; J0 = json.loads(b0[20:20 + n0]); B0 = b0[28 + n0:]
    def ac0(i):
        a = J0['accessors'][i]; v = J0['bufferViews'][a['bufferView']]; t = np.dtype({5126: '<f4', 5125: '<u4', 5123: '<u2'}[a['componentType']]); k = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3}[a['type']]
        return np.ndarray((a['count'], k), t, B0, v.get('byteOffset', 0) + a.get('byteOffset', 0), (v.get('byteStride') or t.itemsize * k, t.itemsize)).astype(float)
    from scipy.spatial.transform import Rotation as Rot
    tris, uvs, mats = [], [], []
    def walk(i, M):
        nd = J0['nodes'][i]; L = np.eye(4)
        if 'matrix' in nd: L = np.array(nd['matrix']).reshape(4, 4).T
        else:
            L[:3, :3] = Rot.from_quat(nd.get('rotation', [0, 0, 0, 1])).as_matrix() * np.array(nd.get('scale', [1, 1, 1])); L[:3, 3] = nd.get('translation', [0, 0, 0])
        M = M @ L
        if 'mesh' in nd:
            for p in J0['meshes'][nd['mesh']]['primitives']:
                mt = J0['materials'][p['material']]
                if mt['name'].startswith('MD_501'): continue
                q = ac0(p['attributes']['POSITION']) @ M[:3, :3].T + M[:3, 3]; t = ac0(p['indices']).astype(int).reshape(-1, 3); tris.append((np.c_[q[:, 0], q[:, 1] + 0.55, q[:, 2] + 3.9] * 1.15)[t]); uvs.append(ac0(p['attributes']['TEXCOORD_0'])[t]); mats.extend([mt['pbrMetallicRoughness']['baseColorTexture']['index']] * len(t))
        for c in nd.get('children', []): walk(c, M)
    for r in J0['scenes'][0]['nodes']: walk(r, np.eye(4))
    tris, uvs, mats = np.concatenate(tris), np.concatenate(uvs), np.array(mats); s0 = EmbreeScene(); TriangleMesh(s0, tris.astype('f4')); hit = s0.run((pos + n * 0.05).astype('f4'), (-n).astype('f4'), output=1)
    ok = (hit['primID'] >= 0) & (hit['tfar'] < 0.3); pid = np.where(ok, hit['primID'], 0); uu, vv = hit['u'][:, None], hit['v'][:, None]; q = uvs[pid, 0] * (1 - uu - vv) + uvs[pid, 1] * uu + uvs[pid, 2] * vv; k = np.ones(len(T)); blue_ = np.zeros(len(T), bool)
    for t in np.unique(mats):
        iv = J0['bufferViews'][J0['images'][J0['textures'][t]['source']]['bufferView']]; im = Image.open(io.BytesIO(B0[iv.get('byteOffset', 0):iv.get('byteOffset', 0) + iv['byteLength']])).convert('L'); print('its texture', im.size); a = np.asarray(im, float); m = ok & (mats[pid] == t); f = a / (ndi.gaussian_filter(a, a.shape[0] / 60) + 8)
        k[m] = ndi.map_coordinates(f, ((q[m, 1] % 1) * a.shape[0], (q[m, 0] % 1) * a.shape[1]), order=1, mode='nearest')
    col *= (np.clip(k, 0.3, 1.35) ** 1.15)[:, None]
    hd = decky & (pz < -40); r_ = np.hypot(px[hd], pz[hd] + 50); a = np.maximum(np.exp(-((r_ - 4.6) / 0.2) ** 4), np.exp(-(px[hd] / 0.16) ** 4) * (np.abs(pz[hd] + 50) < 7)) * 0.7; col[hd] = col[hd] * (1 - a[:, None]) + lin(186, 188, 184) * a[:, None]
# water and rust: what runs down the walls from their top edges and from the hull's scuppers
S1 = fbm(np.c_[along, py * 0.06, up * 0 + np.where(np.abs(n[:, 0]) > np.abs(n[:, 2]), np.sign(n[:, 0]) * 5, 9)], 0.9, 50); S2 = noise(pos, 7, 55); run = np.clip(S1 - 0.10 + 0.4 * S2, 0, 1) * 1.7
col[walls] *= (1 - 0.30 * np.clip(run[walls], 0, 1))[:, None]
scup = 11.0 if CAR else 13.0; sx = pz / scup; k0 = np.floor(sx); off = (np.random.default_rng(21).random(512)[(k0.astype(int) + 200) % 512] - 0.5) * 0.7; sd = (sx - k0 - 0.5 - off) * scup; top = 12.5 if CAR else 5.8 if FRI else 8.6
down = np.clip((top - py) / top, 0, 1); st = hullish & (np.abs(n[:, 0]) > 0.3); wob = 0.35 * noise(np.c_[pz * 0, py, k0], 2.0, 60)
rust = np.exp(-((sd + wob) / (0.16 + 0.35 * down)) ** 2) * ss(0, 0.06, down) * (1 - 0.65 * down) * (np.random.default_rng(22).random(512)[(k0.astype(int) + 200) % 512] ** 1.5)
rust = rust * st + 0.5 * np.clip(fbm(pos, (3, 1.2, 3), 64) - 0.33, 0, 1) * walls * 1.6
rust = np.clip(rust * (0.75 + 1.0 * noise(pos, 0.5, 66)), 0, 0.75)[:, None]; col = col * (1 - rust) + lin(112, 66, 40) * rust
# under the water, the black band, scum and salt along it
uw = (py < 0.55) & (cl == 0) & (part == 'Ship'); band = (py >= 0.55) & (py < 1.75) & hullish; col[band] = BLACK * (1 + 0.5 * fbm(pos[band], 1.2, 70))[:, None]; col[uw] = RED * (1 + 0.6 * fbm(pos[uw], 2.0, 73))[:, None]
sl = np.exp(-((py - 1.0 - 0.5 * noise(pos, 3, 76)) / 0.55) ** 2) * hullish * (0.35 + 0.8 * noise(pos, (0.7, 0.3, 0.7), 78)); sl = np.clip(sl, 0, 0.5)[:, None]; col = col * (1 - sl) + lin(120, 122, 108) * sl
# soot behind the funnel's lip
if CAR: so = (part == 'P_engine') * ss(38, 43.5, py) + 0.35 * np.exp(-((pz + 26) / 14) ** 2) * (py > 34) * (part != 'P_engine'); col *= (1 - 0.62 * np.clip(so, 0, 1) * (0.8 + 0.6 * noise(pos, 1.5, 80)))[:, None]
# glass: panes catch the sky a little unevenly
g = cl == 3; col[g] *= (1 + 0.8 * noise(pos[g], 1.4, 84))[:, None]
# faded and dirty all over, broad and soft
col *= (1 + 0.10 * fbm(pos, 22, 90) + 0.05 * fbm(pos, 3, 94))[:, None]
col *= (0.40 + 0.60 * ao)[:, None]
img = np.zeros((N, N, 3)); img[ty, tx] = np.clip(col, 0, 255)
hm = np.zeros((N, N)); hm[ty, tx] = H
idx = ndi.distance_transform_edt(~used, return_distances=False, return_indices=True); img = img[idx[0], idx[1]]; hm = hm[idx[0], idx[1]]
Image.fromarray(img.astype(np.uint8)).save(out + ship + '_0.jpg', quality=93, subsampling=0)
# the normal map, at half the size
e1, e2 = UV[I[:, 1]] - UV[I[:, 0]], UV[I[:, 2]] - UV[I[:, 0]]; dens = np.sqrt(np.abs(e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]).sum() * N * N / fa.sum()); gy, gx = np.gradient(ndi.gaussian_filter(hm, 0.8)); inside = ndi.binary_erosion(used, iterations=3); sx_, sy_ = -gx * dens * 2.2 * inside, -gy * dens * 2.2 * inside
nz = 1 / np.sqrt(sx_ ** 2 + sy_ ** 2 + 1); nm = np.stack([sx_ * nz, -sy_ * nz, nz], -1); Image.fromarray(((nm * 0.5 + 0.5) * 255).round().astype(np.uint8)).resize((N // 2, N // 2), Image.BOX).save(out + ship + '_1.png')
print('texels a metre', round(dens, 1))
