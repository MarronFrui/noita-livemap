// Chest contents (src/generator/lib/chests.mjs): the pickup script's own on_open run over the entity runtime.
// METER-CLASS: E1 (pins + law tests). Cross-checked against Telescope's generateChest (1,200 chests,
// 3 seeds: 1,191 identical, the 9 residuals = Telescope merging duplicates into `count` / naming);
// the laws are the game's: the Lua + the binding bytes (C202, X229).
import { describe, test, expect } from "vitest";
import { EntityHost, roundHalfEven } from "../../../generator/lib/entity-runtime.mjs";
import { openChest, isChestPath, chestContents } from "../../../generator/lib/chests.mjs";
import { loadActions } from "../../../generator/lib/actions-table.mjs";
import { dataDir, hasNoitaData, CAPTURE_SEED } from "../helpers/data.mjs";

const CHEST = "data/entities/items/pickup/chest_random.xml";
describe("isChestPath", () => {
  test.each([[CHEST, true], ["data/entities/items/pickup/chest_random_super.xml", true], ["data/entities/items/pickup/chest_leggy.xml", true],
    ["data/entities/items/pickup/utility_box.xml", true], // the Utility box opens like a chest (items/utility_box.lua on_open)
    ["data/entities/animals/chest_mimic.xml", false], ["data/entities/items/pickup/heart.xml", false]])("%s -> %s", (p, v) => expect(isChestPath(p)).toBe(v));
});

describe.skipIf(!hasNoitaData)("the Lua / engine laws behind a chest (data) — dig #236", () => {
  const flags = hasNoitaData ? new Set(loadActions(dataDir).map((a) => a.requiresFlag).filter(Boolean)) : new Set();
  const host = (ng = 0) => new EntityHost(dataDir, CAPTURE_SEED, { flags, ng });

  test("EntityLoad positions are lua_tointeger = round-half-even (0x7ede10): (10.5, 20.5) loads at (10, 20), (11.5, 21.5) at (12, 22)", () => {
    const h = host();
    h.run(`EntityLoad("data/entities/items/pickup/heart.xml", 10.5, 20.5); EntityLoad("data/entities/items/pickup/heart.xml", 11.5, 21.5); EntityLoad("data/entities/items/pickup/heart.xml", 3.4, 4.6)`, "t");
    expect(h.entities.map((e) => [e.x, e.y])).toEqual([[10, 20], [12, 22], [3, 5]]);
  });

  test("Lua SetRandomSeed seeds with world seed + NG+ count (DAT_01328010 = NEW_GAME_PLUS_COUNT): ng = 1 on seed S == ng = 0 on seed S + 1, != ng = 0 on S", () => {
    const draws = (h) => { const out = []; h.reg("OUT", (L, n) => { out.push(fengariNum(L, 1)); }); h.run(`for i = 1, 8 do SetRandomSeed(${123 + 7}, 99); OUT(Random(1, 1000000)) end`, "t"); return out; };
    const a = draws(host(1)), b = draws(new EntityHost(dataDir, CAPTURE_SEED + 1, { flags })), c = draws(host(0));
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });

  test("golden: chest at (1000, 2000) = 270 gold; (1234, 5678) = a wand_unshuffle_01 CHAINSAW x3; (5555, 4444) = ORBIT_SHOT (= Telescope's generateChest)", () => {
    const h = host();
    const gold = (c) => c.filter((e) => /goldnugget/.test(e.path)).reduce((s, e) => s + ({ goldnugget: 10, goldnugget_50: 50, goldnugget_200: 200, goldnugget_1000: 1000 }[e.path.match(/(goldnugget\w*)\.xml/)[1]] ?? 0), 0);
    expect(gold(openChest(h, { path: CHEST, x: 1000, y: 2000 }))).toBe(270);
    const w = openChest(h, { path: CHEST, x: 1234, y: 5678 }).find((e) => e.wand);
    expect(w.path).toMatch(/wand_unshuffle_01\.xml$/);
    expect(w.wand.spells).toEqual(["CHAINSAW", "CHAINSAW", "CHAINSAW"]);
    expect(openChest(h, { path: CHEST, x: 5555, y: 4444 }).map((e) => e.path)).toContain("spell:ORBIT_SHOT");
  });

  test("a chest is a pure function of (seed, position): the same position twice = the same contents; a neighbour differs", () => {
    const sig = (c) => JSON.stringify(c.map((e) => [e.path, Math.round(e.x), Math.round(e.y), e.wand?.spells]));
    const h = host(), g = host();
    expect(sig(openChest(h, { path: CHEST, x: 300, y: 400 }))).toBe(sig(openChest(g, { path: CHEST, x: 300, y: 400 })));
    let differs = 0;
    for (let k = 0; k < 20; k++) if (sig(openChest(h, { path: CHEST, x: 300 + k, y: 400 })) !== sig(openChest(g, { path: CHEST, x: 300, y: 400 }))) differs++;
    expect(differs).toBeGreaterThan(10);
  });

  test("chestContents: 0 chests -> []; only chest paths open; the reward table's kinds appear over 300 chests", () => {
    const world = { dataDir, seed: CAPTURE_SEED, flags };
    expect(chestContents(world, []).length).toBe(0);
    expect(chestContents(world, [{ path: "data/entities/items/pickup/heart.xml", x: 1, y: 2 }]).length).toBe(0);
    const recs = Array.from({ length: 300 }, (_, k) => ({ path: CHEST, x: 37 * k - 5000, y: 91 * k + 100 }));
    const r = chestContents(world, recs);
    expect(r.length).toBe(300);
    expect(r.errors).toEqual([]);
    const kinds = new Set(r.flatMap((c) => c.contents.map((e) => (/goldnugget/.test(e.path) ? "gold" : e.wand ? "wand" : e.path.startsWith("spell:") ? "spell" : /potion/.test(e.path) ? "potion" : /heart/.test(e.path) ? "heart" : "other"))));
    for (const k of ["gold", "wand", "spell", "potion", "heart"]) expect(kinds.has(k)).toBe(true);
  });
});

import fengari from "fengari";
const fengariNum = (L, i) => fengari.lua.lua_tonumber(L, i);
