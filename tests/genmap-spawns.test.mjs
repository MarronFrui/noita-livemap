// The spawn overlay's pure logic (src/genmap-spawns.mjs). METER-CLASS: E1 (laws).
import { describe, test, expect } from "vitest";
import { panelCats, SPAWN_CATS, catOf, defaultEnabled, tooltip, visible, hit, counts } from "../src/genmap-spawns.mjs";

const S = [
  { k: "orb", x: 100, y: 100, id: "orb_03" },
  { k: "wand", x: 110, y: 100, id: "wand_level_02", wand: { shuffle: false, perCast: 2, delay: 30, recharge: 90, mana: 200, charge: 40, capacity: 6, spells: ["BOMB", "LIGHT_BULLET"], alwaysCast: ["BURST_2"] } },
  { k: "chest", x: 500, y: 500, id: "chest_random", contents: [{ id: "goldnugget" }, { id: "goldnugget" }, { id: "potion", materials: ["water"] }, { id: "chest_effect" }] },
  { k: "boss", x: 900, y: 900, id: "boss_pit", drops: [{ id: "spell:WORM_RAIN" }, { id: "wand_unshuffle_05", wand: { shuffle: false, perCast: 1, delay: 6, recharge: 30, mana: 90, charge: 30, capacity: 4, spells: ["A", "B", "C", "D", "E"], alwaysCast: [] } }] },
  { k: "spell", x: 5, y: 5, id: "BOMB" },
];

describe("categories", () => {
  test("every category has a colour + glyph; orbs / bosses / teleporters / wands default ON, hearts / shops OFF", () => {
    for (const c of SPAWN_CATS) { expect(c.color).toMatch(/^#/); expect(c.glyph.length).toBeGreaterThan(0); }
    const on = defaultEnabled();
    for (const k of ["orb", "boss", "teleporter", "wand", "chest", "perk"]) expect(on.has(k)).toBe(true);
    for (const k of ["heart", "spell", "potion"]) expect(on.has(k)).toBe(false);
    expect(catOf("zzz")).toBeUndefined();
  });
});

describe("visible / counts / hit", () => {
  test("visible keeps only enabled kinds (0 enabled -> none; the empty list -> none)", () => {
    expect(visible(S, new Set())).toEqual([]);
    expect(visible([], defaultEnabled())).toEqual([]);
    expect(visible(S, new Set(["orb", "spell"])).map((s) => s.id)).toEqual(["orb_03", "BOMB"]);
    expect(counts(S)).toEqual({ orb: 1, wand: 1, chest: 1, boss: 1, spell: 1 });
  });
  test("hit = the NEAREST visible spawn within the radius; none beyond it; disabled kinds are not hit", () => {
    const on = new Set(["orb", "wand", "chest"]);
    expect(hit(S, on, 108, 100, 20).id).toBe("wand_level_02"); // 2 px from the wand, 8 from the orb
    expect(hit(S, on, 100, 100, 5).id).toBe("orb_03");
    expect(hit(S, on, 300, 300, 50)).toBeNull();
    expect(hit(S, new Set(["orb"]), 110, 100, 5)).toBeNull(); // the wand sits there but is disabled
  });
});

describe("tooltip", () => {
  test("a wand shows its stats and spells; an always-cast is named", () => {
    const t = tooltip(S[1]);
    expect(t[0]).toBe("wands: wand level 02 (110, 100)");
    expect(t[1]).toContain("no shuffle");
    expect(t[1]).toContain("delay 0.50s");
    expect(t[1]).toContain("recharge 1.50s");
    expect(t[2]).toBe("always: BURST_2 · BOMB LIGHT_BULLET");
  });
  test("a chest folds its gold nuggets, drops the effect entity and names the rest", () => {
    const t = tooltip(S[2]).join("\n");
    expect(t).toContain("holds 2 gold nuggets, water");
    expect(t).not.toContain("chest effect");
  });
  test("a boss lists its drops (a wand drop expands to its stats)", () => {
    const t = tooltip(S[3]).join("\n");
    expect(t).toContain("drops WORM_RAIN, wand [A B C D …]");
    expect(t).toContain("4 slots");
  });
  test("a chest without a script says so (not 'holds nothing')", () => {
    expect(tooltip({ k: "chest", x: 0, y: 0, id: "chest_x", contents: null }).join("\n")).toContain("no on-open script");
  });
});

describe("teleporters + shops", () => {
  test("a temple wand is marked for sale", () => {
    expect(tooltip({ k: "wand", x: 0, y: 0, id: "wand_level_02", shop: true, wand: { shuffle: false, perCast: 1, delay: 6, recharge: 6, mana: 1, charge: 1, capacity: 1, spells: [], alwaysCast: [] } })[0]).toContain("FOR SALE");
  });
  test("teleporters are always drawn, not listed in the panel; there is no shops category", () => {
    expect(panelCats().some((c) => c.k === "teleporter")).toBe(false);
    expect(defaultEnabled().has("teleporter")).toBe(true);
    expect(SPAWN_CATS.some((c) => c.k === "shop")).toBe(false);
  });
  test("a teleporter tooltip names its destination", () => {
    expect(tooltip({ k: "teleporter", x: 1, y: 2, id: "teleport", to: [-677, 280] }).join("\n")).toContain("leads to (-677, 280)");
  });
});
