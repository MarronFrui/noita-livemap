// The holy-mountain spawn lane (src/generator/lib/temple-spawns.mjs) + GetRandomAction (0xca5a20): the shop
// spells, the perk deal and the shop wands, from the game's real Lua. METER-CLASS: E1 (counts / pins);
// the goldens were cross-checked against Telescope's independent perk deck and GetRandomAction
// (3 seeds: 21/21 perks, 110/110 shop spells identical — dig #235); the game's Lua + bytes are the source.
import { describe, test, expect } from "vitest";
import { loadWangWorld } from "../../../generator/lib/world-gen.mjs";
import { buildTempleSpawns, TEMPLE_FILES } from "../../../generator/lib/temple-spawns.mjs";
import { EntityHost } from "../../../generator/lib/entity-runtime.mjs";
import { loadActions } from "../../../generator/lib/actions-table.mjs";
import { dataDir, hasNoitaData, CAPTURE_SEED } from "../helpers/data.mjs";

describe("TEMPLE_FILES selects the holy-mountain biome family", () => {
  test.each([
    ["data/biome/temple_altar.xml", true], ["data/biome/temple_wall.xml", true], ["data/biome/temple_wall_ending.xml", true],
    ["data/biome/temple_altar_right_snowcave.xml", true], ["data/biome/coalmine.xml", false], ["data/biome/temple_other.xml", false],
  ])("%s -> %s", (f, v) => expect(TEMPLE_FILES.test(f)).toBe(v));
});

describe.skipIf(!hasNoitaData)("GetRandomAction — 0xca5a20 (data)", () => {
  const all = hasNoitaData ? new Set(loadActions(dataDir).map((a) => a.requiresFlag).filter(Boolean)) : new Set();
  test("untyped pick: level clamps to the top list; seed = world seed + i; a pick is a spell that LISTS that level", () => {
    const h = new EntityHost(dataDir, CAPTURE_SEED, { flags: all }), h1 = new EntityHost(dataDir, CAPTURE_SEED + 1, { flags: all });
    const listed = (lvl) => new Set(h.levelList(lvl).map((a) => a.id));
    for (let k = 0; k < 60; k++) {
      const x = 17 * k + 3, y = 31 * k + 9;
      expect(h.randomAction(x, y, 99, 0)).toBe(h.randomAction(x, y, 10, 0));
      expect(h.randomAction(x, y, 3, 1)).toBe(h1.randomAction(x, y, 3, 0));
      expect(listed(3).has(h.randomAction(x, y, 3, 0))).toBe(true);
    }
  });
  test("a level with no weight returns the empty string (no fallback, unlike the typed pick)", () => {
    const h = new EntityHost(dataDir, CAPTURE_SEED, { flags: all });
    const empty = [8, 9].find((l) => h.levelList(l).every((a) => !(a.probs[l] > 0)));
    expect(empty).toBeDefined();
    expect(h.randomAction(5, 5, empty, 0)).toBe("");
  });
});

describe.skipIf(!hasNoitaData)("the holy mountains of the capture seed (data)", () => {
  const flags = hasNoitaData ? new Set(loadActions(dataDir).map((a) => a.requiresFlag).filter(Boolean)) : new Set();
  let t = null;
  const run = () => {
    if (!t) {
      const world = loadWangWorld(dataDir); world.dataDir = dataDir; world.seed = CAPTURE_SEED;
      t = buildTempleSpawns(world, { flags });
    }
    return t;
  };

  test("61 temple chunks run clean; the perk deal = 6 chunk altars x 3 perks (the 7th mountain is a fixed scene: lane 'scene')", () => {
    const r = run();
    expect(r.chunks.length).toBe(61);
    expect(r.errors).toEqual([]);
    const perks = r.entities.filter((e) => e.path.startsWith("perk:"));
    expect(perks.length).toBe(18);
    expect(new Set(perks.map((p) => Math.round(p.y))).size).toBe(6);
  });

  test("golden: mountain 1 (y 1410) deals HEARTS_MORE_EXTRA_HP, ELECTRICITY, BOUNCE at x -22 / -2 / 18 (= Telescope's perk deck)", () => {
    const first = run().entities.filter((e) => e.path.startsWith("perk:") && Math.round(e.y) === 1410)
      .sort((a, b) => a.x - b.x).map((e) => [e.path.slice(5), Math.round(e.x)]);
    expect(first).toEqual([["HEARTS_MORE_EXTRA_HP", -22], ["ELECTRICITY", -2], ["BOUNCE", 18]]);
  });

  test("the perk deal is a deck: no perk is dealt twice across the 18 (stackables aside)", () => {
    const ids = run().entities.filter((e) => e.path.startsWith("perk:")).map((e) => e.path.slice(5));
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("the spell shops: 5 slots x 2 rows = 10 spells per spell-shop mountain; the others sell wands with real stats", () => {
    const r = run();
    const spells = r.entities.filter((e) => e.path.startsWith("spell:"));
    expect(spells.length % 10).toBe(0);
    expect(spells.length).toBeGreaterThan(0);
    const wands = r.entities.filter((e) => e.wand);
    expect(wands.length).toBeGreaterThan(0);
    for (const w of wands) {
      expect(w.wand.manaMax).toBeGreaterThan(0);
      expect(w.wand.capacity).toBeGreaterThanOrEqual(1);
    }
    // each mountain sells EITHER spells OR wands (the 50% branch of spawn_all_shopitems)
    const rowsY = (list) => new Set(list.map((e) => `${e.chunk}`));
    for (const c of rowsY(spells)) expect(rowsY(wands).has(c)).toBe(false);
  });

  test("the first mountain's shop golden (the capture seed, all unlocks): BOUNCY_ORB / GRENADE_LARGE at x -331, y 1365 / 1395", () => {
    const sp = run().entities.filter((e) => e.path.startsWith("spell:") && Math.round(e.x) === -331 && Math.round(e.y) >= 1365 && Math.round(e.y) <= 1395)
      .sort((a, b) => a.y - b.y).map((e) => e.path.slice(6));
    expect(sp).toEqual(["BOUNCY_ORB", "GRENADE_LARGE"]);
  });
});
