"""Shared by the jet converters (f22_pack.py): normals smoothed within a crease, and a texture layout of its own for
an airframe (both from f35_pack.py)."""
import numpy as np


def smooth(Q, I, crease=55):
    """The source is flat-shaded (low poly): each vertex takes the area-weighted normals of the faces round its point
    whose normal is within `crease` degrees of its own face's (curved skin shades round, real edges stay sharp)."""
    T = I.reshape(-1, 3); fn = np.cross(Q[T[:, 1]] - Q[T[:, 0]], Q[T[:, 2]] - Q[T[:, 0]])
    fu = fn / (np.linalg.norm(fn, axis=1, keepdims=True) + 1e-12)
    key = np.unique(np.round(Q / 1e-4).astype(np.int64), axis=0, return_inverse=True)[1].ravel()
    corners = T.ravel(); face = np.repeat(np.arange(len(T)), 3); pt = key[corners]
    by = {}
    for c, f in zip(pt, face): by.setdefault(c, []).append(f)
    out = np.zeros_like(Q); cos = np.cos(np.radians(crease))
    vf = {}   # (each vertex's own face: the faces it is a corner of; a split vertex usually has one)
    for c, f in zip(corners, face): vf.setdefault(c, []).append(f)
    for v, own in vf.items():
        ref = fu[own].sum(0); ref /= np.linalg.norm(ref) + 1e-12
        fs = np.array(by[key[v]]); ok = fs[fu[fs] @ ref > cos]
        n = fn[ok].sum(0); out[v] = n / (np.linalg.norm(n) + 1e-12)
    return out


def unwrap(Q, I, size=2048, pad=4, cone=45, reach=0.9):
    """A layout of its own for the airframe (the pack's is shared between pieces and sides, so nothing painted
    can be told apart): charts grown over the skin while each face stays within `cone` degrees of the chart's first
    face and within `reach` m of it (a box: charts pack better squarer), each laid flat on the plane across that direction (turned to its long axis), packed in shelves at one
    density. Returns per-corner positions' indices into a new vertex list (vertices split along chart edges)."""
    T = I.reshape(-1, 3); fn = np.cross(Q[T[:, 1]] - Q[T[:, 0]], Q[T[:, 2]] - Q[T[:, 0]]); fa = np.linalg.norm(fn, axis=1) / 2
    fu = fn / (np.linalg.norm(fn, axis=1, keepdims=True) + 1e-12)
    key = np.unique(np.round(Q / 1e-4).astype(np.int64), axis=0, return_inverse=True)[1].ravel()
    em = {}
    for f, (a, b, c) in enumerate(key[T]):
        for e in ((a, b), (b, c), (c, a)): em.setdefault((min(e), max(e)), []).append(f)
    nb = [[] for _ in T]
    for fs in em.values():
        for f in fs:
            nb[f].extend(g for g in fs if g != f)
    fc = Q[T].mean(1)
    chart = -np.ones(len(T), int); cs = np.cos(np.radians(cone)); charts = []
    for seed in np.argsort(-fa):
        if chart[seed] >= 0: continue
        cid = len(charts); n0 = fu[seed]; chart[seed] = cid; todo = [seed]; mem = [seed]; c0 = fc[seed]
        while todo:
            f = todo.pop(0)
            for g in nb[f]:
                if chart[g] < 0 and fu[g] @ n0 > cs and np.abs(fc[g] - c0).max() < reach: chart[g] = cid; todo.append(g); mem.append(g)
        charts.append((n0, mem))
    # lay each flat
    flat = []
    for n0, mem in charts:
        a = np.cross(n0, [0, 1, 0] if abs(n0[1]) < 0.9 else [1, 0, 0]); a /= np.linalg.norm(a); b = np.cross(n0, a)
        vs = np.unique(T[mem]); P2 = np.c_[Q[vs] @ a, Q[vs] @ b]
        c = P2 - P2.mean(0)
        if len(vs) > 2:
            w, V = np.linalg.eigh(c.T @ c); P2 = c @ V[:, ::-1]
        P2 -= P2.min(0); flat.append((vs, P2, P2.max(0)))
    def pack(dens):
        # skyline, bottom-left: each chart (tallest first) where it sits lowest
        W = size - pad; sky = [(pad, W, pad)]; out = []   # (x0, x1, height) segments
        for i in sorted(range(len(flat)), key=lambda i: -flat[i][2][1] * 1e3 - flat[i][2][0]):
            w, h = np.ceil(flat[i][2] * dens).astype(int) + pad
            best = None
            for k, (x0, _, _) in enumerate(sky):
                if x0 + w > W: break
                top, j = 0, k
                while j < len(sky) and sky[j][0] < x0 + w: top = max(top, sky[j][2]); j += 1
                if top + h <= W and (best is None or (top, x0) < best[:2]): best = (top, x0)
            if best is None: return None
            y, x = best; out.append((i, x, y))
            new = []
            for (a, b, t) in sky:
                if b <= x or a >= x + w: new.append((a, b, t)); continue
                if a < x: new.append((a, x, t))
                if b > x + w: new.append((x + w, b, t))
            new.append((x, x + w, y + h)); new.sort()
            merged = [new[0]]
            for seg in new[1:]:
                if seg[2] == merged[-1][2] and seg[0] == merged[-1][1]: merged[-1] = (merged[-1][0], seg[1], seg[2])
                else: merged.append(seg)
            sky = merged
        return out
    lo, hi = 40.0, 200.0
    for _ in range(14):
        mid = (lo + hi) / 2
        (lo, hi) = (mid, hi) if pack(mid) else (lo, mid)
    dens = lo; place = pack(dens)
    newQ, newUV, src, newI = [], [], [], np.zeros_like(T)
    for i, x, y in place:
        vs, P2, _ = flat[i]; base = len(src); remap = {v: base + k for k, v in enumerate(vs)}
        src.extend(vs); newUV.append((P2 * dens + [x, y]) / size)
        mem = charts[i][1]
        newI[mem] = np.vectorize(remap.get)(T[mem])
    print('unwrap:', len(charts), 'charts,', round(dens), 'texels a metre')
    return np.array(src), np.concatenate(newUV), newI.ravel()
