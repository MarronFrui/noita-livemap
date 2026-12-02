import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

// genmap.html imports its viewer modules (./live-link.mjs, ./genmap-*.mjs), which the
// genmap server serves from src/generator/viewer/ in normal use. For the Pages build (and any
// static serving of public/genmap.html), copy them next to the built page so
// the relative imports resolve.
//
// The Pages build also flips the page to the BROWSER backend: public/genmap.html ships with
// <meta name="genmap-backend" content="server"> (talks to the genmap server), the built copy
// says "browser" (runs the generator in a Web Worker on the game-data pack: generator-client.js +
// generator-worker.js, built below).
function pagesBuild(): Plugin {
  let outDir = path.resolve('dist');
  const buildId = Date.now().toString(36);
  return {
    name: 'pages-build',
    configResolved(config) { outDir = path.resolve(config.root, config.build.outDir); },
    closeBundle() {
      for (const f of ['live-link.mjs', 'genmap-viewer.mjs', 'genmap-spawns.mjs', 'genmap-tooltip.mjs', 'genmap-fungal.mjs', 'genmap-alchemy.mjs', 'genmap-perks.mjs', 'genmap-panels.mjs', 'genmap-save.mjs', 'genmap-search.mjs', 'save-folder.mjs']) {
        // unhashed modules are cached by browsers / the CDN: version every relative viewer import so a new page never meets an old module
        const src = fs.readFileSync(path.resolve(`src/generator/viewer/${f}`), 'utf8');
        fs.writeFileSync(path.join(outDir, f), src.replace(/(from\s+")(\.\/[\w-]+\.mjs)(")/g, `$1$2?v=${buildId}$3`));
      }
      const page = path.join(outDir, 'genmap.html');
      const html = fs.readFileSync(page, 'utf8').replace(/(from\s+")(\.\/[\w-]+\.mjs)(")/g, `$1$2?v=${buildId}$3`);
      const marker = '<meta name="genmap-backend" content="server">';
      if (!html.includes(marker)) throw new Error('genmap.html lost its backend marker');
      fs.writeFileSync(page, html.replace(marker, '<meta name="genmap-backend" content="browser">'));
    },
  };
}

// The generator is Node code (fs, path, os, url, crypto, a PNG encoder, fengari's io/os libs). In the browser build those are
// swapped for in-memory / pure-JS stand-ins (src/generator/browser/shims, vfs.mjs); see worker-entry.mjs.
const shim = (f: string) => path.resolve(`src/generator/browser/shims/${f}`);

export default defineConfig({
  plugins: [pagesBuild()],
  // dependencies written for Node read `global` while loading; Vite would otherwise replace the expression `process.env` with a fresh `{}` on every
  // read, losing the values the worker sets (NOITA_INSTALL_DIR …): point it at the polyfilled object (browser/polyfills.mjs)
  define: { global: 'globalThis', 'process.env': 'globalThis.process.env' },
  // GitHub normalizes the Pages URL to lowercase.
  base: process.env.CI ? '/noita-livemap/' : '/',
  resolve: {
    alias: [
      { find: /^(node:)?fs$/, replacement: shim('fs.mjs') },
      { find: /^(node:)?path$/, replacement: 'path-browserify' },
      { find: /^(node:)?os$/, replacement: shim('os.mjs') },
      { find: /^(node:)?url$/, replacement: shim('url.mjs') },
      { find: /^(node:)?crypto$/, replacement: shim('crypto.mjs') },
      { find: /^pngjs$/, replacement: shim('pngjs.mjs') },
      { find: /^readline-sync$/, replacement: shim('readline-sync.mjs') },
      { find: /^(node:)?(tmp|child_process)$/, replacement: shim('empty.mjs') },
      { find: /^sharp$/, replacement: shim('empty.mjs') }, // images.mjs readImageRaw (a dev helper; the generator decodes PNGs with lib/png-decode.mjs)
    ],
  },
  build: {
    rollupOptions: {
      input: {
        index: path.resolve('index.html'),
        'generator-client': path.resolve('src/generator/browser/client.mjs'),
        'generator-worker': path.resolve('src/generator/browser/worker-entry.mjs'),
      },
      preserveEntrySignatures: 'strict', // generator-client.js is imported by the page: keep its exports
      // the page and the worker load each other by name: no content hash on the two entries
      output: { entryFileNames: (chunk) => (chunk.name.startsWith('generator-') ? '[name].js' : 'assets/[name]-[hash].js') },
    },
  },
});
