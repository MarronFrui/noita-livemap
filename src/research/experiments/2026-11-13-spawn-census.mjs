// Spawn census: every entity the game's own scripts load over one seed's world
// (lib/spawns.mjs collectSpawns). METER-CLASS: E1 (counts).
// Usage: SEED=78633191 [CAT=orb,boss,teleporter] [TOP=40] node src/research/experiments/2026-11-13-spawn-census.mjs
import { ensureWorld } from "../../generator/lib/world-gen.mjs";
import { findNoitaDataDir } from "../../generator/lib/paths.mjs";
import { collectSpawns } from "../../generator/lib/spawns.mjs";

const seed = Number(process.env.SEED ?? 78633191);
const world = ensureWorld(seed, findNoitaDataDir(), {});
await world.ready;
const all = collectSpawns(world);
const byCat = new Map(), bySource = new Map(), byPath = new Map();
for (const e of all) {
  byCat.set(e.category, (byCat.get(e.category) ?? 0) + 1);
  bySource.set(e.source, (bySource.get(e.source) ?? 0) + 1);
  byPath.set(e.path, (byPath.get(e.path) ?? 0) + 1);
}
console.log(`seed ${seed}: ${all.length} entities, ${byPath.size} paths; sources`, Object.fromEntries(bySource));
console.log("categories", Object.fromEntries([...byCat].sort((a, b) => b[1] - a[1])));
const want = (process.env.CAT ?? "").split(",").filter(Boolean);
for (const e of all) if (want.includes(e.category)) console.log(`${e.category.padEnd(10)} ${e.source.padEnd(6)} (${Math.round(e.x)}, ${Math.round(e.y)})  ${e.path}`);
if (!want.length) for (const [p, n] of [...byPath].sort((a, b) => b[1] - a[1]).slice(0, Number(process.env.TOP ?? 25))) console.log(String(n).padStart(6), p);

// CHESTS=1: open every chest of the world (lib/chests.mjs) and tally what they hold
if (process.env.CHESTS === "1") {
  const { chestContents } = await import("../../generator/lib/chests.mjs");
  const { loadActions } = await import("../../generator/lib/actions-table.mjs");
  const opened = chestContents(world, all, { flags: new Set(loadActions(findNoitaDataDir()).map((a) => a.requiresFlag).filter(Boolean)) });
  const tally = new Map();
  for (const c of opened) for (const e of c.contents ?? []) {
    const k = /goldnugget/.test(e.path) ? "gold" : e.wand ? "wand" : e.path.split("/").pop().replace(".xml", "");
    tally.set(k, (tally.get(k) ?? 0) + 1);
  }
  console.log(`chests opened: ${opened.length} (unopenable ${opened.filter((c) => !c.contents).length}), errors ${opened.errors.length}`);
  console.log(Object.fromEntries([...tally].sort((a, b) => b[1] - a[1])));
}
