// Is the main-world wang LAYOUT shifted? Cross-correlate the capture's and the generator's "rock" masks (low-saturation mid-grey px) over shifts ±R px (stride 4).
// A peak away from (0,0) = a registration error of the area / bin lane; a flat surface = the layouts are uncorrelated at this scale. METER-CLASS: E2 (registration scan).
// Usage: node … <tileI> <tileJ> [R=160]
import fs from "node:fs"; import path from "node:path";
import { repoRoot, findNoitaDataDir } from "../../generator/lib/paths.mjs";
import { captureTilesources } from "../lib/capture-sources.mjs";
import { ensureWorld } from "../../generator/lib/world-gen.mjs"; import { GEN_CACHE_DIR } from "../../generator/server/gen-cache.mjs"; import { worldColorComposedAt } from "../../generator/server/capture-layer.mjs";
const I = Number(process.argv[2] ?? 33), J = Number(process.argv[3] ?? 66), R = Number(process.argv[4] ?? 160);
const dataDir = findNoitaDataDir(); const sharp = (await import("sharp")).default;
const seg = captureTilesources["regular-main-branch"].map((e) => ({ base: e.url.replace(/\.dzi$/, ""), fmt: JSON.parse(e.dziContent).Image.Format }))[0];
const world = ensureWorld(78633191, dataDir, { cacheDir: GEN_CACHE_DIR }); await world.ready;
// a 3x3 tile neighbourhood so large shifts have content
const N = 1536, ox = (I - 1) * 512, oy = (J - 1) * 512;
const capAll = Buffer.alloc(N * N * 3), gen = new Uint8Array(N * N), cap = new Uint8Array(N * N);
const rock = (r, g, b) => { const s = r + g + b, mx = Math.max(r, g, b), mn = Math.min(r, g, b); return s > 150 && s < 520 && mx - mn < 28 ? 1 : 0; };
for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
  let t; try { t = await sharp(fs.readFileSync(path.join(repoRoot, "src/research/out/cache/tiles", `${path.basename(seg.base)}-17-${I + di}_${J + dj}.${seg.fmt}`))).extract({ left: (I + di) * 512 > 0 ? 2 : 0, top: 2, width: 512, height: 512 }).removeAlpha().raw().toBuffer(); } catch { continue; }
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) { const q = 3 * (y * 512 + x), X = (di + 1) * 512 + x, Y = (dj + 1) * 512 + y; cap[Y * N + X] = rock(t[q], t[q + 1], t[q + 2]);
    const c = worldColorComposedAt(world, -1, false, ox + X, oy + Y) ?? [0, 0, 0]; gen[Y * N + X] = rock(c[0], c[1], c[2]); } }
const lo = 512, hi = 1024; let best = [-1, 0, 0]; const rows = [];
for (let dy = -R; dy <= R; dy += 4) { const row = []; for (let dx = -R; dx <= R; dx += 4) { let a = 0, n = 0;
  for (let y = lo; y < hi; y += 4) for (let x = lo; x < hi; x += 4) { n++; if (cap[y * N + x] === gen[(y + dy) * N + x + dx]) a++; }
  const v = a / n; row.push(v); if (v > best[0]) best = [v, dx, dy]; } rows.push(row); }
const at0 = rows[R / 4][R / 4], all = rows.flat(), mean = all.reduce((s, v) => s + v, 0) / all.length;
console.log(`tile ${I}_${J}: agreement at (0,0) ${(at0 * 100).toFixed(1)}%  best ${(best[0] * 100).toFixed(1)}% at (dx ${best[1]}, dy ${best[2]})  mean over shifts ${(mean * 100).toFixed(1)}%`);
