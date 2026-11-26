// b:qjf9: the wang lane's shop picks must honor the report's unlock set. The build-time
// wangSceneLog is frozen with the world's build flags (the server builds worlds flag-free),
// so a report claiming `flags: 37` used to serve ∅-flags shop picks. METER-CLASS: E1 (count laws).
import { describe, test, expect, afterAll } from "vitest";
import { ensureWorld, wangEntities } from "../../../generator/lib/world-gen.mjs";
import { buildSpawnReport, allUnlockFlags } from "../../../generator/lib/spawn-report.mjs";
import { dataDir, hasNoitaData } from "../helpers/data.mjs";
import { releaseWorld } from "../helpers/world.mjs";
import { GEN_CACHE_DIR } from "../../../generator/server/gen-cache.mjs";

const BUG_SEED = 1395494389; // the b:qjf9 report: the level-2 wang shop at (113..209, 1994)
const shopSpells = (rep) =>
  rep.spawns
    .filter((s) => s.k === "spell" && s.y === 1994 && s.x >= 113 && s.x <= 209)
    .sort((a, b) => a.x - b.x)
    .map((s) => s.id);

describe.skipIf(!hasNoitaData)("spawn report unlock flags (data)", () => {
  let world = null;
  afterAll(() => { releaseWorld(world); world = null; });
  const load = async () => {
    if (!world) {
      world = ensureWorld(BUG_SEED, dataDir, { cacheDir: GEN_CACHE_DIR, onProgress: () => {} });
      await world.ready;
    }
    return world;
  };

  test("a report built with all unlocks re-runs the wang shop picks under its own flags (the real game's level-2 shop)", async () => {
    const w = await load();
    expect(w.flags.size).toBe(0); // the world is built flag-free (the server's default getWorld)
    const rep = buildSpawnReport(w); // the report's default = all unlock flags
    expect(rep.flags).toBe(allUnlockFlags(dataDir).size);
    // the all-unlocks level-2 pick (seed 1395494389, x=113..209 step 24); the old law served the
    // ∅-flags freeze here (SPEED, ELECTRIC_CHARGE, EXPLOSION, TELEPORT_CAST, PIERCING_SHOT) — fails
    expect(shopSpells(rep)).toEqual(["CLUSTERMOD", "BOUNCE_SPARK", "CHAOS_POLYMORPH_FIELD", "CIRCLE_ACID", "HEAVY_SHOT"]);
  }, 120000);

  test("the ∅-flags report keeps the world's own frozen picks (no re-pass); the re-pass cache is per flag set", async () => {
    const w = await load();
    const rep = buildSpawnReport(w, { flags: new Set() });
    expect(shopSpells(rep)).toEqual(["SPEED", "ELECTRIC_CHARGE", "EXPLOSION", "TELEPORT_CAST", "PIERCING_SHOT"]);
    expect(rep.flags).toBe(0);
    const fresh = wangEntities(w, new Set());
    expect(wangEntities(w, new Set())).toBe(fresh); // same flag set -> the cached log, same identity
    expect(wangEntities(w, allUnlockFlags(dataDir))).not.toBe(fresh); // a different set -> a different log
  }, 120000);

  // the server's report world = spawn-only, built WITH the report's flags (one wang pass, no render lanes)
  test("a spawn-only world built with the report's flags = the full world's report under the same flags (A34: the scene lane re-passes too), no wang re-pass", async () => {
    const w = await load();
    const key = (s) => JSON.stringify(s);
    const multiset = (rep) => rep.spawns.map(key).sort();
    const spawnOnly = async (flags) => {
      const so = ensureWorld(BUG_SEED, dataDir, { cacheDir: GEN_CACHE_DIR, onProgress: () => {}, spawnOnly: true, flags });
      await so.ready;
      return so;
    };
    const noneW = await spawnOnly(new Set());
    const none = buildSpawnReport(noneW, { flags: new Set() });
    expect(multiset(none)).toEqual(multiset(buildSpawnReport(w, { flags: new Set() }))); // E0 for the empty set
    expect(noneW.wangEntitiesByFlags).toBeUndefined(); // the build's own pass was reused: no re-pass
    const all = allUnlockFlags(dataDir);
    const allW = await spawnOnly(all);
    const allRep = buildSpawnReport(allW, { flags: all });
    expect(allW.wangEntitiesByFlags).toBeUndefined();
    expect(shopSpells(allRep)).toEqual(["CLUSTERMOD", "BOUNCE_SPARK", "CHAOS_POLYMORPH_FIELD", "CIRCLE_ACID", "HEAVY_SHOT"]);
    // A34 (scene lane): the heaven / hell shops' spell picks used to be the world's frozen ones whatever the flags
    const heaven = (rep) => rep.spawns.filter((s) => s.source === "scene" && s.k === "spell" && s.y === 24724).sort((a, b) => a.x - b.x).map((s) => s.id);
    expect(heaven(allRep).length).toBeGreaterThan(0);
    expect(heaven(allRep)).not.toEqual(heaven(none));
    // and the full world's all-flags report is the SAME multiset (it used to differ in the scene-lane spells only): this is what
    // lets the browser build the spawn report inside the display world instead of a second world
    const ownScene = w.imageSpawnEntities, ownTemple = w.templeSpawns;
    const fullAll = buildSpawnReport(w);
    expect(heaven(fullAll)).toEqual(heaven(allRep));
    expect(multiset(fullAll)).toEqual(multiset(allRep));
    // ORDER too (the browser's parity hash is order-sensitive): the full world's init lane runs in the canonical biome / area / chunk order,
    // not the order the render happened to fill its cache in (the full world above was built FIRST, so its render filled it)
    expect(fullAll.spawns.map(key)).toEqual(allRep.spawns.map(key));
    expect(fullAll.count).toBe(allRep.count);
    expect(w.imageSpawnEntities).toBe(ownScene); // the world's own build-time lanes are untouched by the re-pass
    expect(w.templeSpawns).toBe(ownTemple);
    releaseWorld(noneW); releaseWorld(allW);
  }, 240000);
});
