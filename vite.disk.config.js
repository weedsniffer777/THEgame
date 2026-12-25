// The scene editor as a folder that opens by double-clicking its page, no server and no internet: npm run editor:zip
// -> dist-disk/Jet scene editor.zip
// A page opened from disk (file://) may not fetch files, run module scripts, or give pictures from disk to the graphics
// card, but it may run plain scripts: so the code is one plain script, and every model, map and texture is wrapped in a
// small script of its own (base64), loaded when it's asked for (the shim below stands in for fetch and picture loading).
import { defineConfig } from 'vite';
import { cpSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { SHIM, pack } from './vite.disk.shim.js';
const NAME = 'Jet scene editor', OUT = 'dist-disk/' + NAME, skip = /\/(bomber|e3|mig15)[^/]*$/;
const walk = (d) => statSync('public/' + d).isDirectory() ? readdirSync('public/' + d).flatMap(f => walk(d + '/' + f)) : skip.test(d) ? [] : [d];
export default defineConfig({
  base: './', publicDir: false, logLevel: 'warn',
  build: { target: 'es2022', outDir: 'dist-disk/build', emptyOutDir: true, modulePreload: false, rollupOptions: { input: 'editor.html', output: { format: 'iife', entryFileNames: 'editor.js', codeSplitting: false } } },
  plugins: [{ name: 'disk', writeBundle() {
    rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT + '/files', { recursive: true });
    const packed = ['terrain', 'models/jets', 'models/pilot.json', 'textures/sky'].flatMap(walk);
    pack(packed, OUT);
    for (const d of ['ui/jets/top', 'ui/maps']) cpSync('public/' + d, `${OUT}/${d}`, { recursive: true, filter: f => !/_plain\.jpg$/.test(f) });   // (only shown on the page, never given to the graphics card: plain files)
    cpSync('dist-disk/build/editor.js', OUT + '/files/editor.js');
    let h = readFileSync('dist-disk/build/editor.html', 'utf8').replace(/<script[^>]*src="[^"]*editor\.js"[^>]*><\/script>/, '').replace(/<meta name="claude:search"[^>]*>\n?/, '');
    h = h.replace('</head>', () => `<script>${SHIM(packed, NAME)}</script>\n</head>`).replace('</body>', () => '<script src="files/editor.js" onerror="__missing()"></script>\n</body>');
    writeFileSync(`${OUT}/${NAME}.html`, h);
    rmSync(`dist-disk/${NAME}.zip`, { force: true }); execFileSync('python3', ['-c', `import shutil; shutil.make_archive('dist-disk/${NAME}', 'zip', 'dist-disk', '${NAME}')`]);
  } }],
});
