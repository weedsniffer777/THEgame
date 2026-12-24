import { defineConfig } from 'vite';
// (the built page: the game's script isn't fetched until the loading screen's picture is up: index.html's window.__shot)
const pictureFirst = { name: 'picture-first', apply: 'build', transformIndexHtml: { order: 'post', handler(html) {
  let src = null; html = html.replace(/\s*<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/, (m, u) => { src = u; return ''; });
  if (!src) throw new Error('picture-first: no main script in the page');
  html = html.replace(/\s*<link rel="modulepreload"[^>]*>/g, '');
  return html.replace('</body>', () => `  <script>window.__shot.ready.then(function () { var s = document.createElement('script'); s.type = 'module'; s.crossOrigin = ''; s.src = '${src}'; document.body.appendChild(s); });</script>\n</body>`);
} } };
export default defineConfig({ base: './', build: { target: 'es2022' }, plugins: [pictureFirst] });
