// The scene editor (editor.html): built on its own into dist-editor/ with just the files it uses, apart from the game.
// npm run editor
import { defineConfig } from 'vite';
import { cpSync, renameSync } from 'node:fs';
const skip = /\/(bomber|e3|mig15)[^/]*$/;   // (the enemy's own aircraft)
export default defineConfig({
  base: './', publicDir: false,
  build: { target: 'es2022', outDir: 'dist-editor', emptyOutDir: true, rollupOptions: { input: 'editor.html' } },
  plugins: [{ name: 'files', closeBundle() {
    for (const d of ['terrain', 'models/jets', 'models/pilot.json', 'textures/sky', 'ui/jets/top', 'ui/maps']) cpSync('public/' + d, 'dist-editor/' + d, { recursive: true, filter: f => !skip.test(f) && !/_plain\.jpg$/.test(f) });
    renameSync('dist-editor/editor.html', 'dist-editor/index.html');
  } }],
});
