// Whole-render fidelity vs the WEST capture segment (seed 78633191): for each rendered variant, the share of px whose colour equals the capture's (exact) and the mean L1
// colour distance. Variants: MAIN = the main-world render (pw 0) compared to the west capture (the "no parallel-world model" baseline); WEST = the pw −1 render with
// the parallel-world terms (texture phase, edge law, noise x, spawn shift; MAPGEN_SMOOTH_GATE env). Usage: node … <main|west> [tileStep=2]. METER-CLASS: E1/E2.
import fs from "node:fs"; import path from "node:path";
import { repoRoot, findNoitaDataDir } from "../../generator/lib/paths.mjs";
import { captureTilesources } from "../lib/capture-sources.mjs";
import { setTexPhaseX } from "../../generator/lib/colorize.mjs";
import { ensureWorld } from "../../generator/lib/world-gen.mjs";
import { loadBiomeConfig, biomeAt } from "../../generator/lib/biomes.mjs";
import { GEN_CACHE_DIR } from "../../generator/server/gen-cache.mjs";
import { worldColorComposedAt } from "../../generator/server/capture-layer.mjs";
const variant = process.argv[2] ?? "west", step = Number(process.argv[3] ?? 2);
const dataDir = findNoitaDataDir(); const sharp = (await import("sharp")).default;
const seg = captureTilesources["regular-main-branch"].map((e) => ({ base: e.url.replace(/\.dzi$/, ""), fmt: JSON.parse(e.dziContent).Image.Format }))[1];
const win = JSON.parse(fs.readFileSync(path.join(repoRoot, "src/research/out/pw-capture-win.json"))); const cfg = loadBiomeConfig(dataDir);
const world = ensureWorld(78633191, dataDir, { cacheDir: GEN_CACHE_DIR, pw: variant === "west" ? -1 : 0 }); await world.ready;
setTexPhaseX(world.pwDx ?? 0);
const acc = { wang: [0, 0, 0], other: [0, 0, 0] };
for (const { i, ty } of win) {
  const b = biomeAt(cfg, i, ty)?.biome; if (!b || (i + ty) % step) continue; const k = b.templateFile ? "wang" : "other";
  let cap; try { cap = await sharp(fs.readFileSync(path.join(repoRoot, "src/research/out/cache/tiles", `${path.basename(seg.base)}-17-${i}_${ty + 48}.${seg.fmt}`))).extract({ left: i * 512 > 0 ? 2 : 0, top: (ty + 48) * 512 > 0 ? 2 : 0, width: 512, height: 512 }).removeAlpha().raw().toBuffer(); } catch { continue; }
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) { const c = worldColorComposedAt(world, -1, false, i * 512 + x, (ty + 48) * 512 + y) ?? [0, 0, 0], q = 3 * (y * 512 + x);
    const d = Math.abs(c[0] - cap[q]) + Math.abs(c[1] - cap[q + 1]) + Math.abs(c[2] - cap[q + 2]); acc[k][0]++; if (d === 0) acc[k][1]++; acc[k][2] += d; }
}
for (const k of ["wang", "other"]) console.log(`${variant} gate=${process.env.MAPGEN_SMOOTH_GATE ?? 0} ${k}: px ${acc[k][0]} exact ${(acc[k][1] / acc[k][0] * 100).toFixed(2)}%  mean L1 ${(acc[k][2] / acc[k][0]).toFixed(2)}`);
