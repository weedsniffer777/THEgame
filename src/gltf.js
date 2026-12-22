import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

// Models ship as glTF JSON with their geometry packed small (tools/slim/build.py makes them from originals/) and textures as
// separate images (the forms the artifact host serves). Unpacked here into a GLB in memory, so loading never fetches a
// data: URL, which strict page policies block.
async function inflate(z) {
  if (typeof DecompressionStream !== 'undefined') return new Uint8Array(await new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  return (await import('three/examples/jsm/libs/fflate.module.js')).unzlibSync(z);
}
const fromBase64 = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

// each buffer view's own coding, z: [0 plain / 1 differences / 2 xor along the column, bytes a value, columns, the scale its
// numbers were rounded at (0: bit for bit)]; the bytes lie as planes, a column's first bytes, then its second bytes...
async function unpack(json) {
  const src = await inflate(fromBase64(json.packed)), out = new ArrayBuffer(json.buffers[0].byteLength); let at = 0;
  for (const v of json.bufferViews) {
    const [mode, size, cols, scale] = v.z, rows = v.byteLength / cols / (scale ? 4 : size), o = v.byteOffset;
    const dst = size === 4 || scale ? new Uint32Array(out, o, rows * cols) : size === 2 ? new Uint16Array(out, o, rows * cols) : new Uint8Array(out, o, rows * cols);
    const f = scale ? new Float32Array(out, o, rows * cols) : null, sh = 32 - size * 8, mask = size === 4 ? 0xffffffff : (1 << size * 8) - 1;
    for (let c = 0; c < cols; c++) {
      let prev = 0;
      for (let r = 0; r < rows; r++) {
        let x = 0; for (let b = 0; b < size; b++) x |= src[at + b * rows + r] << (8 * b);
        if (mode === 1) x = (x + prev) | 0; else if (mode === 2) x ^= prev;
        prev = x;
        if (f) f[r * cols + c] = ((x << sh) >> sh) / scale; else dst[r * cols + c] = x & mask;
      }
      at += rows * size;
    }
    delete v.z;
  }
  delete json.packed;
  return new Uint8Array(out);
}

// swap: textures to load in place of the model's own, by name without its ending ({ f5_0: 'models/jets/paints/...' }), so a
// jet that is only ever seen repainted never downloads the paint under it (paint.js tagTextures keeps the name)
async function packGlb(url, swap) {
  const json = await (await fetch(url)).json(), base = url.slice(0, url.lastIndexOf('/') + 1);
  const bin = await unpack(json);
  for (const im of json.images || []) {
    const name = im.uri.replace(/\.\w+$/, '');
    if (swap?.[name]) im.uri = swap[name].slice(base.length);
    im.extras = { src: name, file: base + im.uri };
  }
  const text = new TextEncoder().encode(JSON.stringify(json));
  const pad = (n) => (n + 3) & ~3;
  const jl = pad(text.length), bl = pad(bin.length);
  const out = new Uint8Array(12 + 8 + jl + 8 + bl);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, jl, true); dv.setUint32(16, 0x4e4f534a, true);
  out.fill(0x20, 20, 20 + jl); out.set(text, 20);
  dv.setUint32(20 + jl, bl, true); dv.setUint32(24 + jl, 0x004e4942, true);
  out.set(bin, 28 + jl);
  return out.buffer;
}

export async function loadGltfJson(url, swap) {
  return new GLTFLoader().parseAsync(await packGlb(url, swap), url.slice(0, url.lastIndexOf('/') + 1));
}
