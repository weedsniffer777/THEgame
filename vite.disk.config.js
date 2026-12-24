// The scene editor as a folder that opens by double-clicking its page, no server and no internet: npm run editor:zip
// -> dist-disk/Jet scene editor.zip
// A page opened from disk (file://) may not fetch files, run module scripts, or give pictures from disk to the graphics
// card, but it may run plain scripts: so the code is one plain script, and every model, map and texture is wrapped in a
// small script of its own (base64), loaded when it's asked for (the shim below stands in for fetch and picture loading).
import { defineConfig } from 'vite';
import { cpSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const NAME = 'Jet scene editor', OUT = 'dist-disk/' + NAME, skip = /\/(bomber|e3|mig15)[^/]*$/;
const walk = (d) => statSync('public/' + d).isDirectory() ? readdirSync('public/' + d).flatMap(f => walk(d + '/' + f)) : skip.test(d) ? [] : [d];
const TYPE = { json: 'application/json', webp: 'image/webp', jpg: 'image/jpeg', png: 'image/png' };
const SHIM = (list) => `
(() => {
  const LIST = new Set(${JSON.stringify(list)}), TYPE = ${JSON.stringify(TYPE)}, waiting = {};
  const nameOf = (u) => { try { const x = new URL(u, document.baseURI), b = new URL('.', document.baseURI); if (x.protocol !== b.protocol || !x.pathname.startsWith(b.pathname)) return null; const n = decodeURIComponent(x.pathname.slice(b.pathname.length)); return LIST.has(n) ? n : null; } catch { return null; } };
  window.__file = (n, d) => { waiting[n]?.ok(d); };
  const load = (n) => (waiting[n] ??= (() => { const w = {}; w.p = new Promise((ok, no) => { w.ok = ok; const s = document.createElement('script'); s.src = 'files/' + n + '.js'; s.onload = () => { s.remove(); delete waiting[n]; }; s.onerror = () => { s.remove(); delete waiting[n]; no(new TypeError('Missing file: ' + n)); }; document.head.append(s); }); return w; })()).p;
  const type = (n) => TYPE[n.split('.').pop()];
  const real = window.fetch.bind(window);
  window.fetch = async (u, o) => { const n = nameOf(u?.url || String(u)); if (!n) return real(u, o); const s = atob(await load(n)), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return new Response(b, { headers: { 'content-type': type(n), 'content-length': String(b.length) } }); };
  const P = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  Object.defineProperty(HTMLImageElement.prototype, 'src', { ...P, set(u) { const n = nameOf(String(u)); if (!n) return P.set.call(this, u); load(n).then(d => P.set.call(this, 'data:' + type(n) + ';base64,' + d), () => this.dispatchEvent(new Event('error'))); } });
  window.__missing = () => { document.body.innerHTML = '<p style="max-width:420px;margin:20vh auto;padding:0 20px;font:18px/1.5 system-ui,sans-serif">Unpack the whole zip first, then open “${NAME}.html” from the unpacked folder. It needs the “files” folder beside it.</p>'; };
})();`;
export default defineConfig({
  base: './', publicDir: false, logLevel: 'warn',
  build: { target: 'es2022', outDir: 'dist-disk/build', emptyOutDir: true, modulePreload: false, rollupOptions: { input: 'editor.html', output: { format: 'iife', entryFileNames: 'editor.js', codeSplitting: false } } },
  plugins: [{ name: 'disk', writeBundle() {
    rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT + '/files', { recursive: true });
    const packed = ['terrain', 'models/jets', 'models/pilot.json', 'textures/sky'].flatMap(walk);
    for (const f of packed) { const to = `${OUT}/files/${f}.js`; mkdirSync(to.slice(0, to.lastIndexOf('/')), { recursive: true }); writeFileSync(to, `__file(${JSON.stringify(f)},"${readFileSync('public/' + f).toString('base64')}")`); }
    for (const d of ['ui/jets/top', 'ui/maps']) cpSync('public/' + d, `${OUT}/${d}`, { recursive: true, filter: f => !/_plain\.jpg$/.test(f) });   // (only shown on the page, never given to the graphics card: plain files)
    cpSync('dist-disk/build/editor.js', OUT + '/files/editor.js');
    let h = readFileSync('dist-disk/build/editor.html', 'utf8').replace(/<script[^>]*src="[^"]*editor\.js"[^>]*><\/script>/, '').replace(/<meta name="claude:search"[^>]*>\n?/, '');
    h = h.replace('</head>', () => `<script>${SHIM(packed)}</script>\n</head>`).replace('</body>', () => '<script src="files/editor.js" onerror="__missing()"></script>\n</body>');
    writeFileSync(`${OUT}/${NAME}.html`, h);
    rmSync(`dist-disk/${NAME}.zip`, { force: true }); execFileSync('python3', ['-c', `import shutil; shutil.make_archive('dist-disk/${NAME}', 'zip', 'dist-disk', '${NAME}')`]);
  } }],
});
