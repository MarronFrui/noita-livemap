// The NEW GAME+ spawn world (ensureWorld({ ng, spawnOnly })): the NG+ map, the effective seed seed + ng
// (ProceduralTerrain::Init 0x905fb0, C204/X231), the spawn lanes on the 64-wide map (origin 32).
// METER-CLASS: E1 (laws + pins). Cross-checked: the 15 perks of NG+1/2/3 on 3 seeds = Telescope's
// getAllTemplePerks (45/45), the 11 orbs = the map script's orb cells, shop spells 0 differences.
import { describe, test, expect, afterAll } from "vitest";
import { ensureWorld } from "../../../generator/lib/world-gen.mjs";
import { loadBiomeConfig } from "../../../generator/lib/biomes.mjs";
import { spawnCallOrigin } from "../../../generator/lib/wang-scenes.mjs";
import { collectSpawns } from "../../../generator/lib/spawns.mjs";
import { ngPlusOrbs } from "../../../generator/lib/ngplus-map.mjs";
import { worldHost } from "../../../generator/lib/entity-runtime.mjs";
import { allUnlockFlags } from "../../../generator/lib/spawn-report.mjs";
import { dataDir, hasNoitaData, CAPTURE_SEED } from "../helpers/data.mjs";
import { releaseWorld } from "../helpers/world.mjs";
import { GEN_CACHE_DIR } from "../../../generator/server/gen-cache.mjs";

describe("map origin (no world build)", () => {
  test("spawnCallOrigin: G2 = originX * 512 — the NG+ origin 32 shifts x by +3 chunks (1536 px); the default stays 35 (17920)", () => {
    const a = spawnCallOrigin(40, 20), b = spawnCallOrigin(40, 20, 32);
    expect(b.x - a.x).toBe(3 * 512);
    expect(b.y).toBe(a.y);
    expect(spawnCallOrigin(0, 0).x).toBe(-5 - 17920);
  });
});

describe.skipIf(!hasNoitaData)("biome config origin (data)", () => {
  test("the base map is 70 wide = origin 35; a 64-wide map = origin 32 (W / 2)", () => {
    expect(loadBiomeConfig(dataDir).originX).toBe(35);
    const map = { width: 64, height: 48, data: new Uint8Array(64 * 48 * 4) };
    expect(loadBiomeConfig(dataDir, { map }).originX).toBe(32);
  });
  test("worldHost: spell picks keep the BARE seed, the Lua stream = seed + ng (a world carries seed = effective, baseSeed, ng)", () => {
    const h = worldHost({ dataDir, seed: CAPTURE_SEED + 2, baseSeed: CAPTURE_SEED, ng: 2 });
    expect(h.worldSeed).toBe(CAPTURE_SEED);
    expect(h.seed).toBe(CAPTURE_SEED + 2);
    const g = worldHost({ dataDir, seed: CAPTURE_SEED });
    expect([g.worldSeed, g.seed]).toEqual([CAPTURE_SEED, CAPTURE_SEED]);
  });
});

describe.skipIf(!hasNoitaData)("NG+1 spawn world of the capture seed (data)", () => {
  let world = null, all = [];
  afterAll(() => { releaseWorld(world); world = null; });
  const load = async () => {
    if (!world) {
      world = ensureWorld(CAPTURE_SEED, dataDir, { ng: 1, spawnOnly: true, flags: allUnlockFlags(dataDir), cacheDir: GEN_CACHE_DIR, onProgress: () => {} });
      await world.ready;
      all = collectSpawns(world);
    }
  };

  test("effective seed + the 64-wide map: seed = S + 1, baseSeed = S, origin 32, spawnOnly skips the render lanes; no area errors", async () => {
    await load();
    expect([world.seed, world.baseSeed, world.ng, world.config.originX]).toEqual([CAPTURE_SEED + 1, CAPTURE_SEED, 1, 32]);
    expect(world.templates).toBeUndefined();
    expect(world.errors.size).toBe(0);
    expect(world.areas.length).toBe(92);
    expect(world.pixelTable).toBe("_pixel_scenes_newgame_plus");
  }, 600000);

  test("the lanes' 11 orbs = the map script's orb cells in world px (orb_00..orb_10, each once)", async () => {
    await load();
    const key = (e) => `${e.path.match(/orb_(\d+)/)[1]}@${Math.round(e.x)},${Math.round(e.y)}`;
    const lanes = all.filter((e) => /\/items\/orbs\/orb_\d+\.xml$/.test(e.path)).map(key).sort();
    expect(lanes).toEqual(ngPlusOrbs(dataDir, CAPTURE_SEED, 1).map(key).sort());
    expect(lanes.length).toBe(11);
  }, 600000);

  test("15 perks in 5 holy mountains (the 5th = the fixed boss-arena scene) — the NG+1 deal differs from the base world's", async () => {
    await load();
    const perks = all.filter((e) => e.path.startsWith("perk:"));
    expect(perks.length).toBe(15);
    expect(new Set(perks.map((p) => Math.round(p.y))).size).toBe(5);
    expect(perks.map((p) => p.path.slice(5)).slice(0, 3)).not.toEqual(["HEARTS_MORE_EXTRA_HP", "ELECTRICITY", "BOUNCE"]);
  }, 600000);
});
