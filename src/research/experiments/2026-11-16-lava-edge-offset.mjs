// Lava-lake wall/edge registration: per column (rows) / per row (cols) the first lava px (orange: r>200,g 70..130,b<40) in capture vs generator on the lava-lake tiles.
// Reports the median / histogram of (gen - capture) in px. Usage: node … . METER-CLASS: E1 (edge position law). 
import fs from "node:fs"; import path from "node:path";
import { repoRoot, findNoitaDataDir } from "../../generator/lib/paths.mjs";
import { captureTilesources } from "../lib/capture-sources.mjs";
import { ensureWorld } from "../../generator/lib/world-gen.mjs"; import { GEN_CACHE_DIR } from "../../generator/server/gen-cache.mjs"; import { worldColorComposedAt } from "../../generator/server/capture-layer.mjs";
const sharp = (await import("sharp")).default;
const seg = captureTilesources["regular-main-branch"].map((e) => ({ base: e.url.replace(/\.dzi$/, ""), fmt: JSON.parse(e.dziContent).Image.Format }))[0];
const w = ensureWorld(78633191, findNoitaDataDir(), { cacheDir: GEN_CACHE_DIR }); await w.ready;
const lava = (r, g, b) => r > 200 && g > 70 && g < 140 && b < 40;
const med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
for (const [I, J] of [[39, 63], [40, 63], [41, 63], [40, 64], [41, 64], [39, 64]]) {
  const cap = await sharp(fs.readFileSync(path.join(repoRoot, "src/research/out/cache/tiles", `${path.basename(seg.base)}-17-${I}_${J}.${seg.fmt}`))).extract({ left: 2, top: 2, width: 512, height: 512 }).removeAlpha().raw().toBuffer();
  const gen = (x, y) => worldColorComposedAt(w, -1, false, I * 512 + x, J * 512 + y) ?? [0, 0, 0];
  const dy = [], dx = [];
  for (let x = 0; x < 512; x += 2) { let a = -1, b = -1; for (let y = 0; y < 512; y++) { const q = 3 * (y * 512 + x); if (a < 0 && lava(cap[q], cap[q + 1], cap[q + 2])) a = y; const g = gen(x, y); if (b < 0 && lava(g[0], g[1], g[2])) b = y; if (a >= 0 && b >= 0) break; } if (a >= 0 && b >= 0) dy.push(b - a); }
  for (let y = 0; y < 512; y += 2) { let a = -1, b = -1; for (let x = 0; x < 512; x++) { const q = 3 * (y * 512 + x); if (a < 0 && lava(cap[q], cap[q + 1], cap[q + 2])) a = x; const g = gen(x, y); if (b < 0 && lava(g[0], g[1], g[2])) b = x; if (a >= 0 && b >= 0) break; } if (a >= 0 && b >= 0) dx.push(b - a); }
  console.log(`tile ${I}_${J}: vertical first-lava (gen−cap) n=${dy.length} median ${dy.length ? med(dy) : "-"}  | horizontal n=${dx.length} median ${dx.length ? med(dx) : "-"}`);
}
