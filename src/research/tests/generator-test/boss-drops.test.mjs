// Boss death drops (src/generator/lib/boss-drops.mjs): each boss's own death() script run on the entity runtime.
// METER-CLASS: E1 (pins + laws). Spell drops cross-checked equal to Telescope's alchemist / pyramid / dragon
// drops (10 seeds x 3 bosses = 30/30); the laws are the game's Lua (SetRandomSeed(parallel-world idx, K)).
import { describe, test, expect } from "vitest";
import { EntityHost } from "../../../generator/lib/entity-runtime.mjs";
import { bossDrops, DEATH_SCRIPTS } from "../../../generator/lib/boss-drops.mjs";
import { loadActions } from "../../../generator/lib/actions-table.mjs";
import { dataDir, hasNoitaData, CAPTURE_SEED } from "../helpers/data.mjs";

describe("DEATH_SCRIPTS", () => {
  test("every boss id is distinct and maps to its own death script — except the Gate Guardian's four monsters, which share one", () => {
    expect(new Set(DEATH_SCRIPTS.map((d) => d.boss)).size).toBe(DEATH_SCRIPTS.length);
    const scripts = DEATH_SCRIPTS.filter((d) => !/^gate_monster_/.test(d.boss)).map((d) => d.script);
    expect(new Set(scripts).size).toBe(scripts.length);
    expect(new Set(DEATH_SCRIPTS.filter((d) => /^gate_monster_/.test(d.boss)).map((d) => d.script)).size).toBe(1);
    expect(DEATH_SCRIPTS.filter((d) => /^gate_monster_/.test(d.boss)).length).toBe(4);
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

  test("Tiny drops 2 hearts + 2 wands, the Deer a Mass Polymorph card, each Gate Guardian monster one card (no data-less drop: the death scripts run clean)", () => {
    const h = new EntityHost(dataDir, CAPTURE_SEED, { flags });
    const tiny = bossDrops(h, { path: "data/entities/animals/maggot_tiny/maggot_tiny.xml", x: 14941, y: 16454 });
    expect(tiny.drops.map((d) => d.path.split("/").pop())).toEqual(["heart_better.xml", "heart_fullhp.xml", "wand_unshuffle_06.xml", "wand_unshuffle_10.xml"]);
    expect(drop(CAPTURE_SEED, "data/entities/animals/boss_spirit/islandspirit.xml", -13677, 93).drops.map((d) => d.path)).toEqual(["spell:MASS_POLYMORPH"]);
    const gate = ["a", "b", "c", "d"].map((k) => spells(drop(CAPTURE_SEED, `data/entities/animals/boss_gate/gate_monster_${k}.xml`, 2831, 11561)));
    for (const g of gate) expect(g.length).toBe(1);
    expect(new Set(gate.map((g) => g[0])).size).toBe(4); // SetRandomSeed(0..3, 10 + pw): four different draws
    expect(gate).toEqual(["a", "b", "c", "d"].map((k) => spells(drop(CAPTURE_SEED, `data/entities/animals/boss_gate/gate_monster_${k}.xml`, -5000, 7000)))); // the position never enters
    expect(h.errors).toEqual([]);
  });

  test("byPos: a wand drop differs when the boss dies elsewhere (flagged), a spell / heart / perk drop does not (not flagged) — measured by a second death run", () => {
    const d = drop(CAPTURE_SEED, "data/entities/animals/boss_dragon.xml", 2344, 7473).drops;
    expect(d.filter((x) => x.wand).every((x) => x.byPos)).toBe(true);
    expect(d.filter((x) => x.path.startsWith("spell:") || /heart/.test(x.path)).every((x) => !x.byPos)).toBe(true);
    const tiny = drop(CAPTURE_SEED, "data/entities/animals/maggot_tiny/maggot_tiny.xml", 14941, 16454).drops;
    expect(tiny.map((x) => [x.path.split("/").pop(), x.byPos])).toEqual([["heart_better.xml", false], ["heart_fullhp.xml", false], ["wand_unshuffle_06.xml", true], ["wand_unshuffle_10.xml", true]]);
    expect(drop(CAPTURE_SEED, "data/entities/animals/boss_wizard/boss_wizard.xml").drops.every((x) => !x.byPos)).toBe(true); // 5 fixed spells + the book + the wandstone
  });
});
