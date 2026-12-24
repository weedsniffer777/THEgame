import { defineConfig } from 'vite';
// (the built page: one script, so nothing it needs later can fail to come; it isn't fetched until the loading screen's picture is up, and again if the download fails: index.html's window.__boot)
const pictureFirst = { name: 'picture-first', apply: 'build', transformIndexHtml: { order: 'post', handler(html) {
  let src = null; html = html.replace(/\s*<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/, (m, u) => { src = u; return ''; });
  if (!src) throw new Error('picture-first: no main script in the page');
  html = html.replace(/\s*<link rel="modulepreload"[^>]*>/g, '');
  return html.replace('</body>', () => `  <script>window.__boot('${src}');</script>\n</body>`);
} } };
export default defineConfig({ base: './', build: { target: 'es2022', rollupOptions: { output: { codeSplitting: false } } }, plugins: [pictureFirst] });
