// The COAST map: the GORGE (terrain/ticino) with its southern end sunk under a sea that runs on to the horizon, made at
// load from the same files (nothing more to download). South of a line across the map (line: [u, v] map fractions, where
// the land is all gone) the ground is lowered more and more over `fade` of the map to its north, so valleys flood into
// bays, ridges run out as headlands and islands, and the lake becomes a fjord open to the sea. Past the map's south edge
// it's open sea for ever (the other edges mirror, as on every map). tools/terrain/sea.py reads the numbers from here.
export const SEAS = {
  coast: { from: 'ticino', spec: /* spec */ {
    "level": 193, "depth": 420, "fade": 0.17,
    "line": [[0, 0.66], [0.14, 0.70], [0.22, 0.75], [0.35, 0.80], [0.55, 0.81], [0.70, 0.76], [0.80, 0.66], [0.87, 0.55], [0.94, 0.49], [1, 0.45]]
  } },
};

// heights: the map's raw 16-bit samples (and heights.water, its water mask), changed in place; -> how much of the sea each
// 8th sample is under (0..255), for the shader
export function flood(heights, meta, spec) {
  const [W, H] = meta.size, sc = (meta.heightMax - meta.heightMin) / 65535, L = spec.line, lv = Math.max(0, Math.round((spec.level - meta.heightMin) / sc));
  const water = heights.water ||= new Uint8Array(W * H), q = 8, sw = Math.ceil(W / q), sh = Math.ceil(H / q), sea = new Uint8Array(sw * sh);
  const line = new Float32Array(W);
  for (let i = 0; i < W; i++) {
    const u = (i + 0.5) / W; let n = 1; while (n < L.length - 1 && L[n][0] < u) n++;
    const [a, b] = [L[n - 1], L[n]], t = Math.min(1, Math.max(0, (u - a[0]) / (b[0] - a[0])));
    line[i] = a[1] + (b[1] - a[1]) * t + 0.011 * Math.sin(u * 41 + 1) + 0.007 * Math.sin(u * 97 + 2.3);
  }
  for (let j = 0, n = 0; j < H; j++) for (let i = 0; i < W; i++, n++) {
    const x = Math.min(1, Math.max(0, (line[i] - (j + 0.5) / H) / spec.fade)), k = x * x * (3 - 2 * x);
    if (j % q === 0 && i % q === 0) sea[(j / q) * sw + i / q] = Math.round((1 - k) * 255);
    if (k >= 0.999) continue;
    const g = (meta.heightMin + heights[n] * sc - spec.level) * k - spec.depth * (1 - k);
    if (g <= 0.5) { heights[n] = lv; water[n] = 255; } else heights[n] = Math.min(65535, Math.round((g + spec.level - meta.heightMin) / sc));
  }
  return { data: sea, w: sw, h: sh, level: spec.level };
}
