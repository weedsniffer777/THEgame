"""The COAST map's sea, as the game makes it at load (src/world/sea.js, kept in step with it): the GORGE's heights sunk under
the sea toward the south. flood(h, water, hmin) -> heights, water (0/255), how much sea (0..1)."""
import json, os, re
import numpy as np

_js = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../src/world/sea.js')).read()
SPEC = json.loads(re.search(r'/\* spec \*/ (\{.*?\})', _js, re.S).group(1))


def flood(h, water, spec=SPEC):
    H, W = h.shape; u = (np.arange(W) + .5) / W; v = (np.arange(H) + .5) / H
    line = np.interp(u, [p[0] for p in spec['line']], [p[1] for p in spec['line']])
    line = line + 0.011 * np.sin(u * 41 + 1) + 0.007 * np.sin(u * 97 + 2.3)
    x = np.clip((line[None, :] - v[:, None]) / spec['fade'], 0, 1); k = x * x * (3 - 2 * x)
    g = spec['level'] + (h - spec['level']) * k - spec['depth'] * (1 - k)
    wet = (k < 0.999) & (g <= spec['level'] + 0.5)
    return np.where(k < 0.999, np.where(wet, spec['level'], g), h), np.where(wet, 255, water), 1 - k
