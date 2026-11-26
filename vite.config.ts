import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

// genmap.html imports its viewer modules (./live-link.mjs, ./genmap-*.mjs), which the
// genmap server serves from src/generator/viewer/ in normal use. For the Pages build (and any
// static serving of public/genmap.html), copy them next to the built page so
// the relative imports resolve.
function copyViewerModules(): Plugin {
  return {
    name: 'copy-viewer-modules',
    closeBundle() {
      for (const f of ['live-link.mjs', 'genmap-viewer.mjs', 'genmap-spawns.mjs', 'genmap-tooltip.mjs', 'genmap-fungal.mjs', 'genmap-alchemy.mjs']) {
        fs.copyFileSync(path.resolve(`src/generator/viewer/${f}`), path.resolve(`dist/${f}`));
      }
    },
  };
}

export default defineConfig({
  plugins: [copyViewerModules()],
  // GitHub normalizes the Pages URL to lowercase.
  base: process.env.CI ? '/noita-livemap/' : '/',
});
