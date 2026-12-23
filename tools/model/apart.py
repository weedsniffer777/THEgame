"""Faces lying exactly on top of each other (the source models thin walls as two sheets in one place, and pieces that
touch) flicker: neither is in front. Each is moved a hair along its own normal, so from either side the right one
shows. meshes: {key: [P, N, I, ...]} (P moved in place); used by f22_pack.py and su25_pack.py."""
import numpy as np


def pairs(T, tol=0.003, area=1e-4):
    """[(i, j, same way round)] of the faces that overlap in one plane"""
    n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]); a = np.linalg.norm(n, axis=1); n = n / (a[:, None] + 1e-15)
    big = np.abs(n).argmax(1); sg = np.sign(n[np.arange(len(n)), big]); c = n * sg[:, None]; d = (c * T.mean(1)).sum(1)
    od = np.argsort(d); sd = d[od]; lo, hi = T.min(1), T.max(1); out = []

    def inside(p, t, nn):
        return all(np.dot(np.cross(t[(k + 1) % 3] - t[k], p - t[k]), nn) > 1e-6 for k in range(3))
    for i in range(len(T)):
        if a[i] < 2 * area: continue
        # (a loose window on the plane's offset: a small tilt moves it for faces far from the origin)
        w = od[np.searchsorted(sd, d[i] - 0.12):np.searchsorted(sd, d[i] + 0.12)]
        w = w[(w > i) & (a[w] > 2 * area)]; w = w[(np.abs(c[w] @ c[i]) > 0.9994) & (lo[w] <= hi[i] + 1e-4).all(1) & (hi[w] >= lo[i] - 1e-4).all(1)]
        for j in w:
            if np.abs((T[j] - T[i, 0]) @ n[i]).max() > tol: continue
            g = [T[j].mean(0)] + [T[j].mean(0) * .3 + v * .7 for v in T[j]]; h = [T[i].mean(0)] + [T[i].mean(0) * .3 + v * .7 for v in T[i]]
            if any(inside(q, T[i], n[i]) for q in g) or any(inside(q, T[j], n[j]) for q in h): out.append((i, int(j), bool(n[i] @ n[j] > 0)))
    return out, n


def apart(meshes, keys, by=0.002, first=()):
    """first: of two faces the same way round, a piece named here stays in front (the moving surfaces); the other sinks"""
    T, own = [], []
    for k in keys: P, I = meshes[k][0], meshes[k][2]; T.append(P[I]); own += [(k, f) for f in range(len(I))]
    T = np.concatenate(T).astype(float); ps, n = pairs(T); mv = {}
    for i, j, same in ps:
        if same:
            a, b = own[i][0][0], own[j][0][0]; k = j if any(a.startswith(q) for q in first) or not any(b.startswith(q) for q in first) else i
            mv[k] = -1.5
        else: mv.setdefault(i, 1); mv.setdefault(j, 1)
    push = {}
    for f, s in mv.items():
        k, t = own[f]
        for v in meshes[k][2][t]: push.setdefault((k, int(v)), []).append(n[f] * s * by)
    for (k, v), ds in push.items(): meshes[k][0][v] = meshes[k][0][v] + np.mean(ds, 0)
    print('faces moved apart:', len(mv), 'of', len(T))
