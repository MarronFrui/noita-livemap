// The entity runtime (mapgen/lib/entity-runtime.mjs): the game's own wand-init
// Lua run over a fengari entity store, + the spell table (actions-table.mjs)
// and the XML reader (xml-mini.mjs).
// METER-CLASS: E1 (count / determinism laws). The wand goldens below were
// cross-checked against Telescope's independent generateGun (15,000 wands,
// 3 seeds, 0 differences — ISSUES A26); the game is NOT the oracle (D).

import { describe, test, expect } from "vitest";
import { parseXml } from "../../mapgen/lib/xml-mini.mjs";
import { parseActions, loadActions } from "../../mapgen/lib/actions-table.mjs";
import { EntityHost, roundHalfEven, loadEntityFile } from "../../mapgen/lib/entity-runtime.mjs";
import { dataDir, hasNoitaData } from "../helpers/data.mjs";

const SEED = 78633191;

describe("xml-mini", () => {
  test("elements, attributes, comments, self-closing; no text nodes", () => {
    const r = parseXml(`<?xml version="1.0"?><!-- c --><Entity tags="a,b"><Base file="x.xml"><A k="1"/></Base><B v='2'></B></Entity>`);
    expect(r.tag).toBe("Entity");
    expect(r.attrs.tags).toBe("a,b");
    expect(r.children.map((c) => c.tag)).toEqual(["Base", "B"]);
    expect(r.children[0].children[0].attrs.k).toBe("1");
    expect(r.children[1].attrs.v).toBe("2");
  });
});

describe("Random(a, b) float argument rounding is half-to-even (A26)", () => {
  test("0.5 cases go to the even neighbour; others round to nearest", () => {
    expect([0.5, 1.5, 2.5, 3.5, -0.5].map(roundHalfEven)).toEqual([0, 2, 2, 4, 0]);
    expect([2.4, 2.6, 7.51].map(roundHalfEven)).toEqual([2, 3, 8]);
  });
});

describe("the spell table (actions-table.mjs)", () => {
  test("a --[[ ]] retired entry never loads; entries keep file order", () => {
    const lua = [
      "actions =", "{",
      "\t--[[", "\t{", '\t\tid = "DEAD",', '\t\ttype = ACTION_TYPE_PROJECTILE,', '\t\tspawn_level = "0",', '\t\tspawn_probability = "1",', "\t},", "\t]]--",
      "\t{", '\t\tid = "A",', "\t\ttype = ACTION_TYPE_MODIFIER,", '\t\tspawn_level = "1,3",', '\t\tspawn_probability = "0.5,2",', '\t\tspawn_requires_flag = "card_unlocked_x",', "\t},",
      "\t{", '\t\tid = "B",', "\t\ttype = ACTION_TYPE_PROJECTILE,", '\t\tspawn_level = "",', '\t\tspawn_probability = "",', "\t},", "}",
    ].join("\n");
    const a = parseActions(lua);
    expect(a.map((x) => x.id)).toEqual(["A", "B"]);
    expect(a[0].type).toBe(2);
    expect(a[0].probs).toEqual([0, 0.5, 0, 2, 0, 0, 0, 0, 0, 0, 0]);
    expect(a[0].requiresFlag).toBe("card_unlocked_x");
    expect(a[1].probs.every((p) => p === 0)).toBe(true);
  });
});

describe.skipIf(!hasNoitaData)("the game's spell table (data)", () => {
  const actions = hasNoitaData ? loadActions(dataDir) : [];
  test("422 loadable actions; BOMB first; retired entries absent (the Telescope spells.js count + order)", () => {
    expect(actions.length).toBe(422);
    expect(actions[0].id).toBe("BOMB");
    expect(actions[0].probs.slice(0, 7)).toEqual([1, 1, 1, 1, 0.5, 0.5, 0.1]);
    for (const dead of ["PIPE_BOMB_DETONATOR", "BLOODTENTACLE", "LIFETIME_INFINITE", "HOMING_PROJECTILE"]) {
      expect(actions.some((a) => a.id === dead)).toBe(false);
    }
  });
});

describe.skipIf(!hasNoitaData)("entity files + the real wand Lua (data)", () => {
  const flags = hasNoitaData ? new Set(loadActions(dataDir).map((a) => a.requiresFlag).filter(Boolean)) : new Set();
  const WAND5 = "data/entities/items/wand_level_05.xml";
  const BETTER5 = "data/entities/items/wand_level_05_better.xml";

  test("Base inheritance: the wand entity carries base_wand's tags + its own AbilityComponent", () => {
    const e = loadEntityFile(dataDir, WAND5);
    expect(e.tags.has("wand")).toBe(true);
    expect(e.comps.some((c) => c.type === "AbilityComponent")).toBe(true);
    expect(e.comps.some((c) => c.type === "LuaComponent")).toBe(true);
  });

  test("golden: seed 78633191, level 5 at (1000, 2000) (= Telescope's generateGun to the last digit)", () => {
    const h = new EntityHost(dataDir, SEED, { flags });
    const w = h.describeWand(h.loadEntity(WAND5, 1000, 2000).id);
    expect(h.errors).toEqual([]);
    expect(w).toMatchObject({
      shuffle: false, spellsPerCast: 3, castDelay: 3, rechargeTime: 49, manaMax: 2550, manaChargeSpeed: 53.6,
      spreadDegrees: -1, speedMultiplier: 0.8688387999631646, capacity: 5, alwaysCast: [],
      spells: ["BURST_2", "TELEPORT_PROJECTILE_CLOSER", "TELEPORT_PROJECTILE_CLOSER", "TELEPORT_PROJECTILE_CLOSER"],
    });
  });

  test("determinism + count law: the same (seed, x, y) gives the same wand; a different x does not", () => {
    const a = new EntityHost(dataDir, SEED, { flags }), b = new EntityHost(dataDir, SEED, { flags });
    const wa = a.describeWand(a.loadEntity(WAND5, 1234, 5678).id);
    const wb = b.describeWand(b.loadEntity(WAND5, 1234, 5678).id);
    expect(wa).toEqual(wb);
    const wc = a.describeWand(a.loadEntity(WAND5, 1235, 5678).id);
    expect(JSON.stringify(wc.spells) + wc.manaMax).not.toBe(JSON.stringify(wa.spells) + wa.manaMax);
  });

  test("script environments are isolated: a _better wand between two plain wands changes nothing (fails under one shared environment)", () => {
    const pts = [[1000, 2000], [-100, 300], [10281, 3136], [-15053, 36194]];
    const solo = new EntityHost(dataDir, SEED, { flags });
    const base = pts.map(([x, y]) => solo.describeWand(solo.loadEntity(WAND5, x, y).id));
    const mixed = new EntityHost(dataDir, SEED, { flags });
    const got = pts.map(([x, y]) => {
      mixed.loadEntity(BETTER5, x + 7, y + 7); // loads gun_procedural_better.lua's globals
      return mixed.describeWand(mixed.loadEntity(WAND5, x, y).id);
    });
    expect(got).toEqual(base);
  });

  test("pairs walks the array part first (fengari's insertion order would take the total_prob branch)", () => {
    const h = new EntityHost(dataDir, SEED, {});
    const seen = [];
    h.reg("VISIT", (Ls, n) => { seen.push(n); return undefined; });
    h.run(`local t = { name = "n", total_prob = 3, "a", "b" }; for k, v in pairs(t) do VISIT(type(k) == "number" and k or 0) end`, "t");
    expect(h.errors).toEqual([]);
    expect(seen.length).toBe(4); // 2 array items + 2 hash items
    h.run(`local t = { name = "n", total_prob = 3, "a", "b" }; local first = nil; for k, v in pairs(t) do first = first or k end; assert(first == 1, "array part first")`, "t2");
    expect(h.errors).toEqual([]);
  });

  test("always-cast bookkeeping: capacity = deck slots minus one per always-cast; unlock flags gate the spell pool", () => {
    // find a wand with an always-cast among many positions (≈ 4% of wands)
    const h = new EntityHost(dataDir, SEED, { flags });
    let found = null;
    for (let i = 0; i < 400 && !found; i++) {
      const w = h.describeWand(h.loadEntity(WAND5, 100 + 37 * i, 900 + 11 * i).id);
      if (w.alwaysCast.length) found = w;
    }
    expect(found).not.toBeNull();
    expect(found.capacity).toBe(found.deckCapacity - found.alwaysCast.length);
    // no flags held: a flag-gated spell can never be picked
    const fresh = new EntityHost(dataDir, SEED, { flags: new Set() });
    const gated = new Set(loadActions(dataDir).filter((a) => a.requiresFlag).map((a) => a.id));
    for (let i = 0; i < 120; i++) {
      const w = fresh.describeWand(fresh.loadEntity(WAND5, 50 * i, 700 + 13 * i).id);
      for (const s of [...w.spells, ...w.alwaysCast]) expect(gated.has(s)).toBe(false);
    }
  });
});
