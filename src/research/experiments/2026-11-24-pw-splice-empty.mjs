// PARALLEL-WORLD SPLICES (user 2026-11-24: "the parallel worlds DO NOT have a tree / the Kantele"; wiki: the Giant Tree, Lava Lake,
// Laboratory, Moon, Lake Island, Gourd cave, buried skull... exist in the main world only, "replaced with a completely empty block").
// Scores the WEST / EAST render (pw -1 / +1) against the noitamap capture of that world (seed 78633191, native level 17), per chunk of
// every splice footprint, (the render as it is checked out; the splice variants measured 2026-11-24 are in template-render.mjs blitSplicedScenes):
//   node src/research/experiments/2026-11-24-pw-splice-empty.mjs <west|east|main> [chunkStep=1]
// Prints, per splice image, the share of px whose colour equals the capture's (exact) over the chunks it touches that the capture
// tile cache holds (rows 59..93 of src/research/out/cache/tiles; fetch via npm run capture:fetch), and the total over all splice chunks.
// METER-CLASS: E1 (exact-colour share per chunk, paired between modes on the same chunks).
import fs from "node:fs"; import path from "node:path";
import { repoRoot, findNoitaDataDir } from "../../generator/lib/paths.mjs";
import { setTexPhaseX } from "../../generator/lib/colorize.mjs";
import { ensureWorld } from "../../generator/lib/world-gen.mjs";
import { SPLICE_PNGS } from "../../generator/lib/template-render.mjs";
import { readPng } from "../../generator/lib/images.mjs";
import { GEN_CACHE_DIR } from "../../generator/server/gen-cache.mjs";
import { worldColorComposedAt } from "../../generator/server/capture-layer.mjs";

const which = process.argv[2] ?? "west", step = Number(process.argv[3] ?? 1);
const pw = { west: -1, main: 0, east: 1 }[which];
const SEG = { west: "left", main: "middle", east: "right" }[which];
const dataDir = findNoitaDataDir(); const sharp = (await import("sharp")).default;
const T = path.join(repoRoot, "src/research/out/cache/tiles");
const world = ensureWorld(78633191, dataDir, { cacheDir: GEN_CACHE_DIR, pw }); await world.ready;
setTexPhaseX(world.pwDx ?? 0);

const chunksOf = (sc) => { // canvas chunks (col, row) that hold a non-transparent px of the image
  const img = readPng(path.join(dataDir, "biome_impl/spliced", sc.file)), set = new Set();
  for (let j = 0; j < img.height; j += 4) for (let i = 0; i < img.width; i += 4) if (img.data[4 * (j * img.width + i) + 3] >= 10) set.add(`${Math.floor((sc.x + i + 17920) / 512)},${Math.floor((sc.y + j + 31744) / 512)}`);
  return [...set].map((k) => k.split(",").map(Number));
};
let tot = [0, 0];
for (const sc of SPLICE_PNGS) {
  let n = 0, ex = 0, chunks = 0; const per = [];
  for (const [i, r] of chunksOf(sc)) {
    if ((i + r) % step) continue;
    let cap; try { cap = await sharp(fs.readFileSync(path.join(T, `regular-main-branch-${SEG}-2024-08-12-78633191-17-${i}_${r}.webp`))).extract({ left: i > 0 ? 2 : 0, top: r > 0 ? 2 : 0, width: 512, height: 512 }).removeAlpha().raw().toBuffer(); } catch { continue; }
    let e = 0;
    for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
      const c = worldColorComposedAt(world, -1, false, i * 512 + x, r * 512 + y) ?? [0, 0, 0], q = 3 * (y * 512 + x);
      if (c[0] === cap[q] && c[1] === cap[q + 1] && c[2] === cap[q + 2]) e++;
    }
    n += 512 * 512; ex += e; chunks++; per.push(`${i}_${r}:${(e / 262144 * 100).toFixed(0)}`);
  }
  tot[0] += n; tot[1] += ex;
  if (chunks) console.log(`${which} ${sc.file.padEnd(24)} chunks ${String(chunks).padStart(2)}  exact ${(ex / n * 100).toFixed(1)}%   ${per.join(" ")}`);
}
console.log(`${which} TOTAL px ${tot[0]} exact ${(tot[1] / tot[0] * 100).toFixed(2)}%`);
