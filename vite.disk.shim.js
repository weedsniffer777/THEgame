// What a page opened from disk (file://) needs in place of a server: it may not fetch files or give pictures from disk to
// the graphics card, but it may run plain scripts, so every file is wrapped in a small script of its own (base64), loaded
// when it's asked for (the shim stands in for fetch and picture loading). Used by vite.disk.config.js (the scene editor)
// and vite.recorder.config.js (the game with its dev kit, for filming).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const TYPE = { mp3: 'audio/mpeg', mp4: 'video/mp4', svg: 'image/svg+xml', json: 'application/json', webp: 'image/webp', jpg: 'image/jpeg', png: 'image/png' };
export const SHIM = (list, NAME) => `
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
export function pack(list, OUT) {
  for (const f of list) { const to = `${OUT}/files/${f}.js`; mkdirSync(to.slice(0, to.lastIndexOf('/')), { recursive: true }); writeFileSync(to, `__file(${JSON.stringify(f)},"${readFileSync('public/' + f).toString('base64')}")`); }
}
