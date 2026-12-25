import { defineConfig } from 'vite';
// (the built page: one script, so nothing it needs later can fail to come; it isn't fetched until the loading screen's picture is up, and again if the download fails: index.html's window.__boot)
const pictureFirst = { name: 'picture-first', apply: 'build', transformIndexHtml: { order: 'post', handler(html) {
  let src = null; html = html.replace(/\s*<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/, (m, u) => { src = u; return ''; });
  if (!src) throw new Error('picture-first: no main script in the page');
  html = html.replace(/\s*<link rel="modulepreload"[^>]*>/g, '');
  return html.replace('</body>', () => `  <script>window.__boot('${src}');</script>\n</body>`);
} } };
// (the dev server: the same wait for CrazyGames' SDK as the built page's)
const sdkFirst = { name: 'sdk-first', apply: 'serve', transformIndexHtml: { order: 'pre', handler: (html) => html.replace('<script type="module" src="/src/main.js"></script>', '<script type="module">await __portal.ready; await import("/src/main.js");</script>') } };
// (the CrazyGames build: `npm run build:crazygames`, into dist-crazygames/: the page without the dev kit, its readout and the red error box)
const cut = (html, re, by = '') => { if (!re.test(html)) throw new Error('no-dev-kit: not in the page: ' + re); return html.replace(re, by); };
const noDevKit = { name: 'no-dev-kit', transformIndexHtml: { order: 'pre', handler: (html) => {
  html = cut(html, /\s*<button id="devkit">[^<]*<\/button>/);
  html = cut(html, /\s*<div id="perf"><\/div>/);
  html = cut(html, /\s*<div id="devmenu" hidden>.*?<\/div>/s);
  return cut(html, /function show\(m\) \{/, "function show(m) { console.warn('[game]', m); return;");
} } };
export default defineConfig(({ mode }) => {
  const site = mode === 'crazygames';
  return {
    base: './', define: { __DEVKIT__: JSON.stringify(!site) },
    build: { target: 'es2022', cssTarget: ['chrome107', 'firefox104', 'safari16'],   // (adds -webkit-backdrop-filter by itself; written by hand beside it, the plain one is dropped: no blur in a build)
      outDir: site ? 'dist-crazygames' : 'dist', rollupOptions: { output: { codeSplitting: false } } },
    plugins: site ? [noDevKit, pictureFirst] : [pictureFirst, sdkFirst],
  };
});
