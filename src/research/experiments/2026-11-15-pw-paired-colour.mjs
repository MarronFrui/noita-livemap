// Paired E1 test of the parallel-world term in the smooth gate: render the WEST world (pw -1) twice (MAPGEN_SMOOTH_GATE=1), warp at the true x (mode "true") and at the
// main-world x (mode "nopw"); on the px where the two renders differ, which one is closer (L1 colour) to the west capture? Two processes: `dump <mode>` then `cmp`.
// KIND=other: the noise-biome tiles. PREDICTION: true-x wins >= 60 % of the differing px; FALSIFIED at <= 52 %. METER-CLASS: E1.
import fs from "node:fs"; import path from "node:path";
import { repoRoot, findNoitaDataDir } from "../../generator/lib/paths.mjs";
import { captureTilesources } from "../lib/capture-sources.mjs";
import { setTexPhaseX } from "../../generator/lib/colorize.mjs";
import { ensureWorld } from "../../generator/lib/world-gen.mjs";
import { loadBiomeConfig, biomeAt } from "../../generator/lib/biomes.mjs";
import { GEN_CACHE_DIR } from "../../generator/server/gen-cache.mjs";
import { worldColorComposedAt } from "../../generator/server/capture-layer.mjs";
const CONTROL = process.env.CONTROL === "1"; // control: the MAIN world vs the MAIN capture, texture phase shifted by -W ('true') vs 0 — the unshifted phase must win
const mode = process.argv[2], PW = CONTROL ? 0 : -1, step = 2;
const out = (m) => path.join(repoRoot, `src/research/out/pw-paired-${m}.bin`);
const win = JSON.parse(fs.readFileSync(path.join(repoRoot, "src/research/out/pw-capture-win.json"))); const dataDir = findNoitaDataDir(); const cfg = loadBiomeConfig(dataDir);
const KIND = process.env.KIND ?? "wang"; // wang | other (noise biomes)
const tiles = win.filter((r) => !!biomeAt(cfg, r.i, r.ty)?.biome && !!biomeAt(cfg, r.i, r.ty).biome.templateFile === (KIND === "wang") && (r.i + r.ty) % (KIND === "wang" ? step : 1) === 0);
if (mode === "dump" || mode === "dump0") {
  const world = ensureWorld(78633191, dataDir, { cacheDir: GEN_CACHE_DIR, pw: PW }); await world.ready;
  if (mode === "dump0") world.pwDx = 0;
  if (CONTROL && mode === "dump") world.pwDx = -70 * 512; // control: shift the MAIN world by -W (noise / texture lanes)
  if (process.env.TEX_BOTH === "1" && mode === "dump0") setTexPhaseX(-70 * 512); // isolate the non-texture terms: both renders use the true texture phase
  if (process.env.TEX_PW === "1" && mode === "dump") setTexPhaseX(CONTROL ? -70 * 512 : world.pwDx); // texture phase at the true x (mode dump only)
  const buf = Buffer.alloc(tiles.length * 512 * 512 * 3);
  tiles.forEach(({ i, ty }, k) => { for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) { const c = worldColorComposedAt(world, -1, false, i * 512 + x, (ty + 48) * 512 + y) ?? [0, 0, 0]; const o = (k * 512 * 512 + y * 512 + x) * 3; buf[o] = c[0]; buf[o + 1] = c[1]; buf[o + 2] = c[2]; } });
  fs.writeFileSync(out(mode), buf);
} else {
  const sharp = (await import("sharp")).default;
  const seg = captureTilesources["regular-main-branch"].map((e) => ({ base: e.url.replace(/\.dzi$/, ""), fmt: JSON.parse(e.dziContent).Image.Format }))[CONTROL ? 0 : 1];
  const a = fs.readFileSync(out("dump")), b = fs.readFileSync(out("dump0")); let S = 0, wa = 0, wb = 0, tie = 0;
  for (let k = 0; k < tiles.length; k++) { const { i, ty } = tiles[k], j = ty + 48;
    let cap; try { cap = await sharp(fs.readFileSync(path.join(repoRoot, "src/research/out/cache/tiles", `${path.basename(seg.base)}-17-${i}_${j}.${seg.fmt}`))).extract({ left: i * 512 > 0 ? 2 : 0, top: j * 512 > 0 ? 2 : 0, width: 512, height: 512 }).removeAlpha().raw().toBuffer(); } catch { continue; }
    for (let p = 0; p < 512 * 512; p++) { const o = (k * 512 * 512 + p) * 3, q = p * 3;
      if (a[o] === b[o] && a[o + 1] === b[o + 1] && a[o + 2] === b[o + 2]) continue; S++;
      const da = Math.abs(a[o] - cap[q]) + Math.abs(a[o + 1] - cap[q + 1]) + Math.abs(a[o + 2] - cap[q + 2]), db = Math.abs(b[o] - cap[q]) + Math.abs(b[o + 1] - cap[q + 1]) + Math.abs(b[o + 2] - cap[q + 2]);
      if (da < db) wa++; else if (db < da) wb++; else tie++; } }
  console.log(`differing px ${S}  true-x closer ${(wa / S * 100).toFixed(2)}%  main-x closer ${(wb / S * 100).toFixed(2)}%  tie ${(tie / S * 100).toFixed(2)}%`);
}
