// The viewer's spawn report (mapgen/lib/spawn-report.mjs) over the capture seed's world. METER-CLASS: E1.
import { describe, test, expect, afterAll } from "vitest";
import { ensureWorld } from "../../mapgen/lib/world-gen.mjs";
import { buildSpawnReport, allUnlockFlags, REPORT_CATEGORIES } from "../../mapgen/lib/spawn-report.mjs";
import { dataDir, hasNoitaData, CAPTURE_SEED } from "../helpers/data.mjs";
import { releaseWorld } from "../helpers/world.mjs";
import { GEN_CACHE_DIR } from "../../mapgen/server/gen-cache.mjs";

describe.skipIf(!hasNoitaData)("spawn report (data)", () => {
  let world = null, rep = null;
  afterAll(() => { releaseWorld(world); world = null; });
  const load = async () => {
    if (!rep) {
      world = ensureWorld(CAPTURE_SEED, dataDir, { cacheDir: GEN_CACHE_DIR, onProgress: () => {} });
      await world.ready;
      rep = buildSpawnReport(world);
    }
    return rep;
  };
  const by = (k) => rep.spawns.filter((s) => s.k === k);

  test("every entry is a notable category with integer world coords; no script errors", async () => {
    await load();
    expect(rep.errors).toEqual([]);
    for (const s of rep.spawns) {
      expect(REPORT_CATEGORIES).toContain(s.k);
      expect(Number.isInteger(s.x) && Number.isInteger(s.y)).toBe(true);
    }
  }, 120000);

  test("the headline numbers of the capture seed: 11 orbs, 21 perks, bosses with drops, wands with stats", async () => {
    await load();
    expect(by("orb").length).toBe(11);
    expect(by("perk").length).toBe(21);
    expect(by("boss").find((b) => b.id === "boss_pit").drops.some((d) => d.id === "spell:WORM_RAIN")).toBe(true);
    const wands = by("wand");
    expect(wands.length).toBeGreaterThan(300);
    expect(wands.every((w) => w.wand && w.wand.capacity >= 1 && w.wand.mana > 0)).toBe(true);
  });

  test("chest contents and potion materials ride along; 'all unlocks' = every flag of the spell table", async () => {
    await load();
    expect(by("chest").some((c) => c.contents?.some((x) => x.wand || /goldnugget/.test(x.id)))).toBe(true);
    expect(by("potion").every((p) => p.materials.length === 1)).toBe(true);
    expect(rep.flags).toBe(allUnlockFlags(dataDir).size);
  });

  test("the sky temples (fixed-image biomes: barren, potion mimics, darkness, boss sky, watchtower) now yield spawns, and the holy-mountain wand shops are marked", async () => {
    await load();
    const raw = rep.spawns; // report is notable-only: use the world's scene log for the biomes themselves
    const fileOf = new Map(world.areas.map((x) => [x.key, x.def.filename.split("/").pop()]));
    const files = new Set((world.wangSceneLog ?? []).filter((a) => (a.entities?.length ?? 0) > 0).map((a) => fileOf.get(a.key)).filter((f) => /^biome_(barren|potion_mimics|darkness|boss_sky|watchtower)/.test(f)));
    expect(files.size).toBe(5);
    expect(raw.some((s) => s.k === "wand" && s.shop)).toBe(true);
  });

  test("the eggs are reported with the game's own ids (the capture seed: 1 fire, 11 slime, 3 monster, 3 purple, 3 worm)", async () => {
    await load();
    const byId = {};
    for (const e of by("egg")) byId[e.id] = (byId[e.id] ?? 0) + 1;
    expect(byId).toEqual({ egg_fire: 1, egg_slime: 11, egg_monster: 3, egg_purple: 3, egg_worm: 3 });
  });

  test("the notable props are reported with the game's own ids (the capture seed: 1517 explosive boxes, 998 oil barrels, 762 propane tanks, 644 seamines, …; the decorative dressing stays out)", async () => {
    await load();
    const byId = {};
    for (const e of by("prop")) byId[e.id] = (byId[e.id] ?? 0) + 1;
    expect(byId).toEqual({ physics_box_explosive: 1517, physics_barrel_oil: 998, physics_propane_tank: 762, physics_seamine: 644, physics_barrel_radioactive: 354, physics_pressure_tank: 105, forcefield_generator: 26, suspended_tank_radioactive: 20, suspended_tank_acid: 18, suspended_seamine: 13, physics_crate: 10, physics_box_harmless: 8, physics_barrel_burning: 1 });
    expect(rep.spawns.some((s) => /physics_(vase|skull|bone|tubelamp|fungus)/.test(s.id))).toBe(false); // the dressing stays out
  });

  test("the stones are reported with the game's own ids (the capture seed: 6 Ukkoskivi, 14 Kiuaskivi, 1 Kuulokivi)", async () => {
    await load();
    const byId = {};
    for (const e of by("stone")) byId[e.id] = (byId[e.id] ?? 0) + 1;
    expect(byId).toEqual({ thunderstone: 6, brimstone: 14, musicstone: 1 });
  });

  test("the unlock set changes the shop / chest spells: a fresh save differs from all unlocks", async () => {
    await load();
    const fresh = buildSpawnReport(world, { flags: new Set() });
    const key = (r) => JSON.stringify(r.spawns.filter((s) => s.k === "spell" || s.k === "wand").map((s) => [s.x, s.y, s.id, s.wand?.spells]));
    expect(key(fresh)).not.toBe(key(rep));
    expect(fresh.flags).toBe(0);
  }, 120000);
});
