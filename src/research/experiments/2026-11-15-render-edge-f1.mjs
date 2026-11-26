// E1: strong-gradient px (L1 step >= 100 to the right / lower neighbour) of the RENDERED generator output vs the capture's, tolerance 2 px; precision / recall / F1.
// argv[4] = nopw: control, the warp / plane use pwDx = 0 in a pw render. Run with and without MAPGEN_SMOOTH_GATE=1 (separate processes). Usage: node … [tileStep=4] [pw=0]. METER-CLASS: E1/E2 (structure).
import fs from "node:fs"; import path from "node:path";
import { repoRoot, findNoitaDataDir } from "../../generator/lib/paths.mjs";
import { captureTilesources } from "../lib/capture-sources.mjs";
import { ensureWorld } from "../../generator/lib/world-gen.mjs";
import { loadBiomeConfig, biomeAt } from "../../generator/lib/biomes.mjs";
import { GEN_CACHE_DIR } from "../../generator/server/gen-cache.mjs";
import { worldColorComposedAt } from "../../generator/server/capture-layer.mjs";
const step = Number(process.argv[2] ?? 4), PW = Number(process.argv[3] ?? 0), T = 100;
const dataDir = findNoitaDataDir(); const sharp = (await import("sharp")).default;
const segs = captureTilesources["regular-main-branch"].map((e) => ({ base: e.url.replace(/\.dzi$/, ""), fmt: JSON.parse(e.dziContent).Image.Format }));
const cache = path.join(repoRoot, "src/research/out/cache/tiles");
const capRgb = async (seg, i, j) => sharp(fs.readFileSync(path.join(cache, `${path.basename(seg.base)}-17-${i}_${j}.${seg.fmt}`))).extract({ left: i * 512 > 0 ? 2 : 0, top: j * 512 > 0 ? 2 : 0, width: 512, height: 512 }).removeAlpha().raw().toBuffer();
const win = JSON.parse(fs.readFileSync(path.join(repoRoot, "src/research/out/pw-capture-win.json"))); const cfg = loadBiomeConfig(dataDir);
const world = ensureWorld(78633191, dataDir, { cacheDir: GEN_CACHE_DIR, pw: PW }); await world.ready;
if (process.argv[4] === "nopw") world.pwDx = 0; // the bin lane's warp then reads the MAIN-world x (control)
const edges = (rgb) => { const e = new Uint8Array(512 * 512);
  for (let y = 0; y < 511; y++) for (let x = 0; x < 511; x++) { const o = 3 * (y * 512 + x), r = o + 3, d = o + 3 * 512;
    if (Math.abs(rgb[o] - rgb[r]) + Math.abs(rgb[o + 1] - rgb[r + 1]) + Math.abs(rgb[o + 2] - rgb[r + 2]) >= T || Math.abs(rgb[o] - rgb[d]) + Math.abs(rgb[o + 1] - rgb[d + 1]) + Math.abs(rgb[o + 2] - rgb[d + 2]) >= T) e[y * 512 + x] = 1; }
  return e; };
const dil = (e) => { const o = new Uint8Array(512 * 512); for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) if (e[y * 512 + x]) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < 512 && Y < 512) o[Y * 512 + X] = 1; } return o; };
const seg = segs[PW === 0 ? 0 : PW < 0 ? 1 : 2];
let tp = 0, p = 0, rtp = 0, c = 0, n = 0;
for (const { i, ty } of win) {
  if (!biomeAt(cfg, i, ty)?.biome?.templateFile || (i + ty) % step) continue;
  let cap; try { cap = await capRgb(seg, i, ty + 48); } catch { continue; }
  const g = Buffer.alloc(512 * 512 * 3);
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) { const col = worldColorComposedAt(world, -1, false, i * 512 + x, (ty + 48) * 512 + y) ?? [0, 0, 0]; g[3 * (y * 512 + x)] = col[0]; g[3 * (y * 512 + x) + 1] = col[1]; g[3 * (y * 512 + x) + 2] = col[2]; }
  const ge = edges(g), ce = edges(cap), gd = dil(ge), cd = dil(ce);
  for (let q = 0; q < ge.length; q++) { if (ge[q]) { p++; if (cd[q]) tp++; } if (ce[q]) { c++; if (gd[q]) rtp++; } } n++;
}
const pr = tp / p, rc = rtp / c;
console.log(`SMOOTH_GATE=${process.env.MAPGEN_SMOOTH_GATE ?? 0} pw=${PW} tiles=${n} gen edges ${p} cap edges ${c}  precision ${(pr * 100).toFixed(1)}% recall ${(rc * 100).toFixed(1)}% F1 ${(2 * pr * rc / (pr + rc) * 100).toFixed(1)}%`);
