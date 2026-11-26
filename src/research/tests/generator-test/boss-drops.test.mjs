// Boss death drops (src/generator/lib/boss-drops.mjs): each boss's own death() script run on the entity runtime.
// METER-CLASS: E1 (pins + laws). Spell drops cross-checked equal to Telescope's alchemist / pyramid / dragon
// drops (10 seeds x 3 bosses = 30/30); the laws are the game's Lua (SetRandomSeed(parallel-world idx, K)).
import { describe, test, expect } from "vitest";
import { EntityHost } from "../../../generator/lib/entity-runtime.mjs";
import { bossDrops, DEATH_SCRIPTS } from "../../../generator/lib/boss-drops.mjs";
import { loadActions } from "../../../generator/lib/actions-table.mjs";
import { dataDir, hasNoitaData, CAPTURE_SEED } from "../helpers/data.mjs";

describe("DEATH_SCRIPTS", () => {
  test("every boss maps to a distinct death script", () => {
    expect(new Set(DEATH_SCRIPTS.map((d) => d.script)).size).toBe(DEATH_SCRIPTS.length);
    expect(bossDrops(null, { path: "data/entities/animals/zombie.xml", x: 0, y: 0 })).toBeNull();
  });
});

describe.skipIf(!hasNoitaData)("boss drops (data)", () => {
  const flags = hasNoitaData ? new Set(loadActions(dataDir).map((a) => a.requiresFlag).filter(Boolean)) : new Set();
  const drop = (seed, path, x = 0, y = 0) => bossDrops(new EntityHost(dataDir, seed, { flags }), { path, x, y });
  const spells = (r) => r.drops.filter((d) => d.path.startsWith("spell:")).map((d) => d.path.slice(6));

  test("the spell drops are a function of the SEED only (parallel-world index 0), not the death position", () => {
    const a = spells(drop(CAPTURE_SEED, "data/entities/animals/boss_alchemist/boss_alchemist.xml", 0, 0));
    const b = spells(drop(CAPTURE_SEED, "data/entities/animals/boss_alchemist/boss_alchemist.xml", 100, 900));
    expect(a).toEqual(b);
    expect(a.length).toBe(4);
    expect(new Set(a).size).toBe(4); // drawn without replacement
  });

  test("count laws: wizard = the 5 fixed spells; pyramid = 4 distinct of 9; dragon (all unlocks) = 1 orbit spell", () => {
    expect(spells(drop(1, "data/entities/animals/boss_wizard/boss_wizard.xml"))).toEqual(["ADD_TRIGGER", "ADD_TIMER", "ADD_DEATH_TRIGGER", "RESET", "DUPLICATE"]);
    const p = spells(drop(1, "data/entities/animals/boss_limbs/boss_limbs_trigger.xml"));
    expect(p.length).toBe(4); expect(new Set(p).size).toBe(4);
    const d = spells(drop(1, "data/entities/animals/boss_dragon.xml"));
    expect(d.length).toBe(1); expect(d[0]).toMatch(/^ORBIT_/);
  });

  test("golden (the capture seed): dragon drops ORBIT_DISCS; pit = WORM_RAIN + METEOR_RAIN; alchemist = GAMMA ALPHA ZETA MU (= Telescope)", () => {
    expect(spells(drop(CAPTURE_SEED, "data/entities/animals/boss_dragon.xml"))).toEqual(["ORBIT_DISCS"]);
    expect(spells(drop(CAPTURE_SEED, "data/entities/animals/boss_pit/boss_pit.xml"))).toEqual(["WORM_RAIN", "METEOR_RAIN"]);
    expect(spells(drop(CAPTURE_SEED, "data/entities/animals/boss_alchemist/boss_alchemist.xml", -4845, 848))).toEqual(["GAMMA", "ALPHA", "ZETA", "MU"]);
  });

  test("wand drops are seeded by the death position; robot drops the MAP perk; meat drops the experimental wand", () => {
    const at = (x) => drop(CAPTURE_SEED, "data/entities/animals/boss_pit/boss_pit.xml", x, 1024).drops.find((d) => d.wand)?.wand.spells.join();
    expect(at(3872)).not.toBe(at(3900));
    expect(drop(1, "data/entities/animals/boss_robot/boss_robot.xml").drops.some((d) => d.path === "perk:MAP")).toBe(true);
    expect(drop(1, "data/entities/animals/boss_meat/boss_meat.xml").drops.some((d) => /experimental_wand_4/.test(d.path))).toBe(true);
  });
});
