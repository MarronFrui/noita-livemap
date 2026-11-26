// Registration of the cave/tunnel walls around the lava lake: cave air = blue-ish dark px (b >= r), rock = red-brown. Best shift (dx,dy) in ±8 px of the generator mask vs the capture mask per tile,
// and agreement at (0,0). METER-CLASS: E2 (registration scan). Usage: node …
import fs from "node:fs"; import path from "node:path";
import { repoRoot, findNoitaDataDir } from "../../generator/lib/paths.mjs";
import { captureTilesources } from "../lib/capture-sources.mjs";
import { ensureWorld } from "../../generator/lib/world-gen.mjs"; import { GEN_CACHE_DIR } from "../../generator/server/gen-cache.mjs"; import { worldColorComposedAt } from "../../generator/server/capture-layer.mjs";
const sharp = (await import("sharp")).default;
const seg = captureTilesources["regular-main-branch"].map((e) => ({ base: e.url.replace(/\.dzi$/, ""), fmt: JSON.parse(e.dziContent).Image.Format }))[0];
const w = ensureWorld(78633191, findNoitaDataDir(), { cacheDir: GEN_CACHE_DIR }); await w.ready;
const M = 16, N = 512 + 2 * M, cave = (r, g, b) => (r + g + b < 120 && b >= r - 1) ? 1 : 0;
for (const [I, J] of [[39, 63], [40, 63], [41, 63], [40, 64], [41, 64]]) {
  const t = await sharp(fs.readFileSync(path.join(repoRoot, "src/research/out/cache/tiles", `${path.basename(seg.base)}-17-${I}_${J}.${seg.fmt}`))).extract({ left: 2, top: 2, width: 512, height: 512 }).removeAlpha().raw().toBuffer();
  const cap = new Uint8Array(512 * 512), gen = new Uint8Array(N * N);
  for (let p = 0; p < 512 * 512; p++) cap[p] = cave(t[3 * p], t[3 * p + 1], t[3 * p + 2]);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const c = worldColorComposedAt(w, -1, false, I * 512 + x - M, J * 512 + y - M) ?? [0, 0, 0]; gen[y * N + x] = cave(c[0], c[1], c[2]); }
  let best = [-1, 0, 0], at0 = 0;
  for (let dy = -8; dy <= 8; dy++) for (let dx = -8; dx <= 8; dx++) { let a = 0, n = 0; for (let y = 8; y < 504; y += 2) for (let x = 8; x < 504; x += 2) { n++; if (cap[y * 512 + x] === gen[(y + M + dy) * N + x + M + dx]) a++; } const v = a / n; if (!dx && !dy) at0 = v; if (v > best[0]) best = [v, dx, dy]; }
  console.log(`tile ${I}_${J}: cave-mask agreement (0,0) ${(at0 * 100).toFixed(2)}%  best ${(best[0] * 100).toFixed(2)}% at (dx ${best[1]}, dy ${best[2]})  [gen read at +shift]`);
}
