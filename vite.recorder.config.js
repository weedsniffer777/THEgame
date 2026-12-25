// The game with its dev kit as a folder that opens by double-clicking its page: npm run recorder:zip
// -> dist-disk/Jet video recorder.zip. For filming with the HUD on (src/recorder.js): a page of its own may film its tab,
// one inside claude.ai may not. How it runs from disk: vite.disk.shim.js.
import { defineConfig } from 'vite';
import { cpSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { SHIM, pack } from './vite.disk.shim.js';
const NAME = 'Jet video recorder', OUT = 'dist-disk/' + NAME, B = 'dist-disk/build-rec';
const walk = (d) => statSync('public/' + d).isDirectory() ? readdirSync('public/' + d).flatMap(f => walk(d + '/' + f)) : [d];
const swap = (s, a, b) => { if (!(a instanceof RegExp ? a.test(s) : s.includes(a))) throw new Error('recorder: not in the page: ' + a); return s.replace(a, () => b); };
export default defineConfig({
  base: './', publicDir: false, logLevel: 'warn', define: { __DEVKIT__: 'true', 'import.meta.url': '"index-disk.js"' },
  build: { target: 'es2022', outDir: B, emptyOutDir: true, modulePreload: false, assetsInlineLimit: 1e7, cssCodeSplit: false, rollupOptions: { input: 'index.html', output: { format: 'iife', entryFileNames: 'game.js', assetFileNames: '[name][extname]', codeSplitting: false } } },
  plugins: [{ name: 'disk', writeBundle() {
    rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT + '/files', { recursive: true });
    const packed = readdirSync('public').flatMap(walk).filter(f => !/^ui\/load\//.test(f)); pack(packed, OUT);
    cpSync('public/ui', OUT + '/ui', { recursive: true });   // (pictures the page's own markup shows: plain files)
    // (a picture used as a mask is refused from disk: written into the script)
    const mask = 'ui/enemies/bomber.png', js = readFileSync(B + '/game.js', 'utf8'); writeFileSync(OUT + '/files/game.js', js.replaceAll(mask, 'data:image/png;base64,' + readFileSync('public/' + mask).toString('base64')));
    const css = readdirSync(B).filter(f => f.endsWith('.css')).map(f => readFileSync(`${B}/${f}`, 'utf8')).join('\n');
    let h = readFileSync(B + '/index.html', 'utf8');
    h = swap(h, /<script[^>]*src="[^"]*game\.js"[^>]*><\/script>/, ''); h = swap(h, /<script id="cgsdk"[^>]*><\/script>/, ''); h = swap(h, /<link rel="stylesheet"[^>]*>/, `<style>${css}\n#perf { display: none !important; }</style>`);
    h = swap(h, '<title>THEgame</title>', `<title>${NAME}</title>\n<script>${SHIM(packed, NAME)}</script>`);
    h = swap(h, '</body>', `<script>__portal.script(false); __shot.ready.then(function () { var s = document.createElement('script'); s.src = 'files/game.js'; s.onerror = __missing; document.body.append(s); });</script>\n</body>`);
    writeFileSync(`${OUT}/${NAME}.html`, h);
    rmSync(`dist-disk/${NAME}.zip`, { force: true }); execFileSync('python3', ['-c', `import shutil; shutil.make_archive('dist-disk/${NAME}', 'zip', 'dist-disk', '${NAME}')`]);
  } }],
});
