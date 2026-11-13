// Spawn census: every EntityLoad the REAL biome Lua makes over the wang areas
// of one seed (lib/wang-scenes.mjs host.entities). METER-CLASS: E1 (counts).
// Usage: SEED=78633191 node mapgen/experiments/2026-11-13-spawn-census.mjs
import { ensureWorld } from "../lib/world-gen.mjs";
import { findNoitaDataDir } from "../lib/paths.mjs";

const seed = Number(process.env.SEED ?? 78633191);
const world = ensureWorld(seed, findNoitaDataDir(), {});
await world.ready;
const byPath = new Map();
let total = 0;
for (const e of world.wangSceneLog) {
  for (const ent of e.entities ?? []) {
    total++;
    byPath.set(ent.path, (byPath.get(ent.path) ?? 0) + 1);
  }
}
const rows = [...byPath].sort((a, b) => b[1] - a[1]);
console.log(`seed ${seed}: ${total} EntityLoad calls, ${rows.length} distinct paths`);
for (const [p, n] of rows.slice(0, Number(process.env.TOP ?? 40))) console.log(String(n).padStart(6), p);
