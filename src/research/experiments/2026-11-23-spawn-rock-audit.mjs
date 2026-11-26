// Audit (2026-11-23): do wang-lane wand / potion spawns sit inside dense rock? For each wang spawn the raw out_map
// cell under it (the spawn-colour marker cell) and its 5x5 neighbourhood are classified: AIR (black / no solid),
// GREY (the P-empty placeholder ramp = rock mass), SOLID (explicit solid material colour), SPAWN (other marker).
// METER-CLASS: E1 (count / distribution of the generator's own out_map cells; no capture involved).
import path from "node:path";
import { findNoitaDataDir, repoRoot } from "../../generator/lib/paths.mjs";
import { ensureWorld, rawAreaMap } from "../../generator/lib/world-gen.mjs";
import { spawnCallOrigin, loadWangScriptsCsv } from "../../generator/lib/wang-scenes.mjs";
import { loadMaterials, materialRenderClass } from "../../generator/lib/colorize.mjs";
const dataDir = findNoitaDataDir();
const seed = +(process.argv[2] ?? 78633191);
const world = ensureWorld(seed, dataDir, { cacheDir: path.join(repoRoot, "src/research/out/cache"), spawnOnly: true, spawnLanes: false });
await world.ready;
const mats = loadMaterials(dataDir);
const csv = loadWangScriptsCsv(dataDir);
const clsOf = (rgb) => {
  const [r, g, b] = rgb;
  if (r === 0 && g === 0 && b === 0) return "air";
  if (r === g && g === b) return "grey";
  if (csv.has((r << 16) | (g << 8) | b)) return "spawn";
  const m = mats.get(((r << 16) | (g << 8) | b).toString(16).padStart(6, "0"));
  if (!m || m === "air") return "air";
  const c = materialRenderClass(dataDir, m);
  return c === "solid" ? "solid" : c === "flow" ? "liquid" : "air";
};
console.error("areas", world.areas.length);
const out = [];
for (const a of world.areas) {
  if (!a.def.luaScript) continue;
  const raw = rawAreaMap(world, a);
  if (!raw) continue;
  const call = spawnCallOrigin(a.area.x1, a.area.y1, a.worldX === undefined ? 35 : a.area.x1 - a.worldX);
  const { w, h, rgb } = raw;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const p = 3 * (j * w + i);
    const name = csv.get((rgb[p] << 16) | (rgb[p + 1] << 8) | rgb[p + 2]);
    if (!name) continue;
    const n = { air: 0, grey: 0, solid: 0, liquid: 0, spawn: 0 };
    for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
      if (!di && !dj) continue;
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= w || jj >= h) continue;
      const q = 3 * (jj * w + ii);
      n[clsOf([rgb[q], rgb[q + 1], rgb[q + 2]])]++;
    }
    out.push({ area: a.key, biome: a.def.name, fn: name, i, j, x: call.x + 10 * i, y: call.y + 10 * j, n });
  }
}
console.log(JSON.stringify(out));
