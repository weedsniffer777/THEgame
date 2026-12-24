"""The enemy's ships out of their GLBs into the game's form (originals/models/ground/<ship>.gltf.json):

  python3 tools/model/ship_pack.py carrier <carrier.glb> originals/models/ground/
  python3 tools/model/ship_pack.py destroyer <destroyer.glb> originals/models/ground/
  python3 tools/model/ship_pack.py frigate <frigate.glb> originals/models/ground/
  python3 tools/model/ship_pack.py ciws <carrier.glb> originals/models/ground/     (a close-in gun: both ships wear it)
  python3 tools/model/ship_pack.py vls <destroyer.glb> originals/models/ground/    (a block of vertical launch cells)

Metres, bow toward +Z, the waterline at y = 0, everything deep under it cut away. The big smooth parts and the round
fittings are simplified hard (the carrier comes with 523,000 triangles), flat-sided ones left as they are. Each ship is
one mesh for the hull and one per part that can be destroyed (P_magazine, P_engine, P_bridge, P_radar), all on one
layout of their own (unwrap.py) painted by tools/paint/ship_paint.py, which tells the surfaces apart by the class
written per triangle into <ship>_cls.npy beside it (kept out of the shipped files).
Needs fast_simplification.
"""
import os, re, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from unwrap import smooth, unwrap
from glbkit import read, weld, simple, write, flat

what, src, out = sys.argv[1], sys.argv[2], sys.argv[3].rstrip('/') + '/'
R, J, BIN = read(src); R = [r[:4] for r in R]


# the paint classes: 0 grey hull and walls, 1 decks, 2 the flight deck, 3 glass and dark openings, 4 pale domes and dishes, 5 dark fittings
CLS = dict(grey=0, deck=1, flight=2, glass=3, pale=4, dark=5)

if what in ('carrier', 'ciws'):
    S, WL = 37.5, -0.515
    X = lambda q: np.c_[-q[:, 0], q[:, 1] - WL, -q[:, 2]] * S   # (bow to +Z)
    base = lambda p: re.sub(r'_\d+$', '', p)
    if what == 'ciws':
        # one of the eight guns: a base that stands, a turret that turns, a barrel cluster that rises
        near = [r for r in R if re.match(r'(Cube|Cylinder|Circle)', r[0]) and np.abs(r[2].mean(0) - [-0.59, -0.1, 3.79]).max() < 0.075]
        P = []
        for path, m, q, t in near:
            kind = 'gun' if re.match(r'Cylinder', path) else 'base' if re.match(r'Circle', path) else 'turret'
            nt = {'Material.017': 80, 'Material.018': 40, 'Material.019': 12, 'Material.016': 24}.get(m, 60)
            q, t = simple(X(q), t, min(nt, len(t))); P.append((kind, m, q, t)); print(path, m, kind, len(t), q.min(0).round(2), q.max(0).round(2))
        np.save('/tmp/ciws.npy', np.array([p[2].mean(0) for p in P]))
        allq = np.concatenate([p[2] for p in P]); c = np.array([allq[:, 0].mean(), allq[:, 1].min(), allq[:, 2].mean()])
        parts = {}
        COL = {'Material.017': (.30, .32, .34), 'Material.016': (.03, .03, .035), 'Material.018': (.07, .07, .075), 'Material.019': (.05, .05, .055)}
        for kind, m, q, t in P:
            Q, I = flat((q - c) @ np.array([[0, 0, 1], [0, 1, 0], [-1, 0, 0]]), t); parts.setdefault(kind, []).append((Q, np.tile(COL.get(m, (.3, .32, .34)), (len(Q), 1))))
        res = []
        for kind, L in parts.items():
            Q = np.concatenate([a for a, _ in L]); C = np.concatenate([a for _, a in L]); I = np.arange(len(Q)); print(kind, Q.min(0).round(2), Q.max(0).round(2))
            res.append((kind, Q, smooth(Q, I, 40), None, I.reshape(-1, 3), 0, C))
        write(out, 'ciws', res, uv=False); sys.exit()
    H = {}   # (what each source node becomes: part, triangles to keep (0: all), dropped if None)
    def rule(p, m):
        k = base(p)
        if k in ('Plane.', 'Plane') or p.startswith('Plane_') or m == 'Material.021': return None
        if k in ('Cylinder.029', 'Cylinder.028', 'Cylinder.025', 'Cube.048'): return None
        if m in ('Material.014', 'Material.015', 'Material.013', 'Material.012', 'Material.017', 'Material.016', 'Material.018', 'Material.019', 'Material.031', 'Material.032', 'Material.030', 'Material.029', 'Material.010', 'Material.027'): return None   # (the guns and launchers: put on by the game)
        if k == 'Cube.001': return ('Ship', 5200)
        if k == 'Cube.003': return ('Ship', 2600)
        if k == 'Cube.002': return ('Ship', 2400)
        if k in ('Cylinder.001', 'Cylinder.002', 'Cylinder.003', 'Cylinder.004', 'Cylinder.005'): return ('P_magazine', 260)
        if k in ('Cube.006', 'Cube.007', 'Cube.008', 'Cube.009', 'Cube.010'): return ('P_magazine', 150)
        if k == 'Cylinder' or k == 'Cylinder.026': return ('P_radar', 900)
        if k.startswith('Sphere'): return ('Ship', 60 if m not in ('Material.034', 'Material.035') else 120)
        return ('Ship', 0)
    CM = {'Material.006': 2, 'Material.004': 1, 'Material.007': 3, 'Material.020': 3, 'Material.003': 4, 'Material.005': 0, 'Material.008': 3}
    SIZE = 3072; MINY = -4.0
elif what == 'frigate':
    S, WL = 1.15, -0.55
    X = lambda q: np.c_[q[:, 0], q[:, 1] - WL, q[:, 2] + 3.9] * S
    rule = lambda p, m: None if m.startswith('MD_501') else ('Ship', 0)   # (its little helicopter: ours parks there instead)
    CM = {}; SIZE = 2048; MINY = -3
else:
    S, WL = 29.0, 0.13
    X = lambda q: np.c_[-q[:, 2], q[:, 1] - WL, q[:, 0] - 0.2] * S
    if what == 'vls':
        P = [(m, *simple(X(q), t, 400)) for p, m, q, t in R if p.replace('/', '') in ('VLS_1',)]
        allq = np.concatenate([p[1] for p in P]); c = np.array([(allq[:, 0].min() + allq[:, 0].max()) / 2, allq[:, 1].min(), (allq[:, 2].min() + allq[:, 2].max()) / 2]); Q, C = [], []
        for m, q, t in P: q, _ = flat(q - c, t); Q.append(q); C.append(np.tile((.33, .35, .37) if m == 'Hull.001' else (.055, .06, .065), (len(q), 1)))
        Q = np.concatenate(Q); C = np.concatenate(C); I = np.arange(len(Q)); print(Q.min(0), Q.max(0))
        write(out, 'vls', [('block', Q, smooth(Q, I, 40), None, I.reshape(-1, 3), 0, C)], uv=False); sys.exit()
    def rule(p, m):
        if re.match(r'(StarboardShaft|Rudder|Sonar|Cube\.00|VLS|AN|CannonZone|Helipad)', p): return None   # (the cells and close-in guns: put on by the game; the markings painted)
        if p.startswith('DRDO'): return ('Gun', 0)
        if p.startswith('Torpedos'): return ('Ship', 420)
        if p.startswith('FlightMesh'): return ('Ship', 700)
        if p.startswith('RIBB.'): return ('Ship', 130)
        if p.startswith('LifeRaft'): return ('Ship', 110)
        if p.startswith('RadarDish'): return ('Ship', 330)
        if p.startswith('Capac') or p.startswith('Radar.00'): return ('Ship', 160)
        if p.startswith('RBU'): return ('Ship', 160)
        return ('Ship', 0)
    CM = {'HullDark': 1, 'Material.001': 3, 'Material.002': 3, 'HullBlack': 5, 'HullDark.001': 5, 'HullDark.002': 5, 'HullDark.003': 0, 'HullDark.004': 4, 'Radar__0': 4, 'Hull.003': 4, 'Hull.005': 4}
    SIZE = 2048; MINY = -3.5

# the pieces of a node and material class gathered, welded and simplified together
G = {}
for p, m, q, t in R:
    r = rule(p, m)
    if not r: continue
    cl = CM.get(m, 0); G.setdefault((r[0], p, cl), [r[1], []])[1].append((X(q), t))
parts = {}
for (part, p, cl), (n, L) in G.items():
    q = np.concatenate([a for a, _ in L]); off = np.cumsum([0] + [len(a) for a, _ in L]); t = np.concatenate([b_ + o for (_, b_), o in zip(L, off)])
    n0 = len(t)
    if n: q, t = simple(q, t, n)
    else: q, t = weld(q, t)
    t = t[q[t][:, :, 1].max(1) > MINY]   # (deep under the water: never seen)
    if n0 > 1000 or n: print(f'{part:11} {p:22} {n0:6} -> {len(t)}')
    if len(t): parts.setdefault(part, []).append((q, t, np.full(len(t), cl)))

if what == 'carrier':
    # the funnel (with its exhaust) and the bridge, cut out of the island's own faces, are parts of their own
    q, t, c = zip(*parts['Ship']); off = np.cumsum([0] + [len(a) for a in q]); q = np.concatenate(q); t = np.concatenate([a + o for a, o in zip(t, off)]); c = np.concatenate(c)
    np.savez('/tmp/isl.npz', q=q, t=t, c=c)
    ctr = q[t].mean(1); lo = q[t].min(1); hi = q[t].max(1)
    box = lambda a, b_: ((lo >= np.array(a) - 0.05) & (hi <= np.array(b_) + 0.05)).all(1)
    fun = box((-19, 33, -27.5), (-8, 52, -6)); bri = box((-22, 19.5, 10), (-6, 36, 60))
    parts = {k: v for k, v in parts.items() if k != 'Ship'}
    for nm, k in (('Ship', ~fun & ~bri), ('P_engine', fun), ('P_bridge', bri & ~fun)):
        if k.any(): parts[nm] = [(q, t[k], c[k])]; print(nm, k.sum())
def outward():
    """Some of the source's sheets face inward (the flight deck): each connected sheet turned to face its open side."""
    from embreex.mesh_construction import TriangleMesh
    from embreex.rtcore_scene import EmbreeScene
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    allT = np.concatenate([q[t] for L in parts.values() for q, t, c in L]); sc = EmbreeScene(); TriangleMesh(sc, allT.astype('f4'))
    rng = np.random.default_rng(1); D = rng.normal(size=(24, 3)); D /= np.linalg.norm(D, axis=1)[:, None]; flipped = 0
    for nm, L in parts.items():
        for li, (q, t, c) in enumerate(L):
            v = q[t]; fn = np.cross(v[:, 1] - v[:, 0], v[:, 2] - v[:, 0]); ar = np.linalg.norm(fn, axis=1); fu = fn / (ar[:, None] + 1e-12); ctr = v.mean(1)
            free = np.zeros(len(t))
            for d in D:
                sd = np.sign(fu @ d); sd[sd == 0] = 1; dd = np.tile(d, (len(t), 1)); o = ctr + fu * (sd * 0.03)[:, None]
                far = sc.run(o.astype('f4'), dd.astype('f4'), output=1)['tfar']; free += sd * np.minimum(far, 60) * np.abs(fu @ d)
            e = np.sort(np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]), 1); f = np.tile(np.arange(len(t)), 3); o_ = np.lexsort(e.T); e, f = e[o_], f[o_]
            same = (e[1:] == e[:-1]).all(1); _, comp = connected_components(coo_matrix((np.ones(same.sum()), (f[1:][same], f[:-1][same])), (len(t), len(t))), False)
            score = np.bincount(comp, free * ar); bad = score[comp] < 0; t = t.copy(); t[bad] = t[bad][:, ::-1]; flipped += bad.sum(); L[li] = (q, t, c)
    print('turned outward:', flipped)
outward()
# one layout for all of it
Q, C, W = [], [], []; names = sorted(parts, key=lambda k: k != 'Ship')
for i, nm in enumerate(names):
    for q, t, c in parts[nm]:
        a, _ = flat(q, t); Q.append(a); C.append(c); W.append(np.full(len(c), i))
Q = np.concatenate(Q); C = np.concatenate(C); W = np.concatenate(W); I = np.arange(len(Q))
# (tiny slivers out)
A = np.linalg.norm(np.cross(Q[1::3] - Q[::3], Q[2::3] - Q[::3]), axis=1) / 2; k = A > 1e-5
Q = Q.reshape(-1, 3, 3)[k].reshape(-1, 3); C, W = C[k], W[k]
NV = smooth(Q, np.arange(len(Q)), 32)
u, idx = np.unique(np.round(np.c_[Q * 1e3, NV * 100, np.repeat(C, 3), np.repeat(W, 3)]).astype(np.int64), axis=0, return_inverse=True); first = np.zeros(len(u), int); first[idx.ravel()] = np.arange(len(Q))
q1, n1, T = Q[first], NV[first], idx.ravel().reshape(-1, 3)
sel, uv, T = unwrap(q1 / 10, T.ravel(), size=SIZE, pad=4, cone=50, reach=4.5); T = T.reshape(-1, 3); q1, n1 = q1[sel], n1[sel]
res, cls = [], []
for i, nm in enumerate(names):
    t = T[W == i]; vs, t2 = np.unique(t, return_inverse=True); res.append((nm, q1[vs], n1[vs], uv[vs], t2.reshape(-1, 3), 0, None)); cls.append(C[W == i])
np.save(out + what + '_cls.npy', np.concatenate(cls))
write(out, what, res)
print('bounds', q1.min(0).round(1), q1.max(0).round(1))
