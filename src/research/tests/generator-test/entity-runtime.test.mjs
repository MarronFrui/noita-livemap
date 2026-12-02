// The entity runtime (src/generator/lib/entity-runtime.mjs): the game's own wand-init
// Lua run over a fengari entity store, + the spell table (actions-table.mjs)
// and the XML reader (xml-mini.mjs).
// METER-CLASS: E1 (count / determinism laws). The wand goldens below were
// cross-checked against Telescope's independent generateGun (15,000 wands,
// 3 seeds, 0 differences). Since dig #234 the three engine functions are
// BYTE-READ (X227, C200): the laws pinned below are the exe's, not Telescope's.

import { describe, test, expect } from "vitest";
import { parseXml } from "../../../generator/lib/xml-mini.mjs";
import { parseActions, loadActions } from "../../../generator/lib/actions-table.mjs";
import { EntityHost, roundHalfEven, loadEntityFile } from "../../../generator/lib/entity-runtime.mjs";
import { NollaPrng, GAME_K } from "../../../generator/lib/wang-js.mjs";
import { dataDir, hasNoitaData } from "../helpers/data.mjs";
import fengari from "fengari";
import fs from "node:fs";
import path from "node:path";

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
      spreadDegrees: -1, speedMultiplier: 0.8688387870788574, capacity: 5, alwaysCast: [],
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

// ---- dig #234 (X227, C200): the engine functions, byte-read ----
const luaOut = (h) => {
  const out = [];
  h.reg("OUT", (L, n) => { for (let i = 1; i <= n; i++) out.push(fengari.lua.lua_tonumber(L, i)); });
  return out;
};

describe("poro Next() output scale (0x10098c0: seed * 4.656612875e-10)", () => {
  test("nextK = state * K, not state / 2147483647 (the two differ by 5.3e-11 relative)", () => {
    const a = new NollaPrng(123456789), b = new NollaPrng(123456789);
    for (let i = 0; i < 50; i++) {
      const u = a.nextK();
      b.next();
      expect(u).toBe(b.seed * GAME_K);
    }
    expect(GAME_K).toBe(4.656612875e-10);
    expect(GAME_K).not.toBe(1 / 2147483647);
  });
});

describe.skipIf(!hasNoitaData)("the Lua RNG bindings (data) — A26, byte-read", () => {
  test("Random(a, b): int arguments are lua_tointeger = round-HALF-EVEN (fails under truncation)", () => {
    const h = new EntityHost(dataDir, SEED, {});
    const out = luaOut(h);
    // Random(1.5, 3.5) -> range [2, 4]; truncation would give [1, 3]
    for (let k = 0; k < 300; k++) h.run(`SetRandomSeed(${k * 7}, ${k * 13 + 1}); OUT(Random(1.5, 3.5))`, "t");
    expect(h.errors).toEqual([]);
    expect(new Set(out)).toEqual(new Set([2, 3, 4]));
  });

  test("Random(a) = trunc(u * (a + 1)) in [0, a]; Random() = a float32 in [0, 1)", () => {
    const h = new EntityHost(dataDir, SEED, {});
    const out = luaOut(h);
    for (let k = 0; k < 200; k++) h.run(`SetRandomSeed(${k}, 9); OUT(Random(5)); OUT(Random())`, "t");
    const ints = out.filter((_, i) => i % 2 === 0), fl = out.filter((_, i) => i % 2 === 1);
    expect(Math.min(...ints)).toBe(0);
    expect(Math.max(...ints)).toBe(5);
    expect(fl.every((v) => v >= 0 && v < 1 && Math.fround(v) === v)).toBe(true);
  });

  test("RandomDistribution with sharpness 0: trunc(u * (max - min + 1)) + min, min added ONCE (the old law added it twice)", () => {
    const h = new EntityHost(dataDir, SEED, {});
    const out = luaOut(h);
    for (let k = 0; k < 400; k++) h.run(`SetRandomSeed(${k}, 77); OUT(RandomDistribution(10, 20, 15, 0))`, "t");
    expect(Math.min(...out)).toBe(10);
    expect(Math.max(...out)).toBe(20); // the double-min law reaches 30
  });

  test("RandomDistribution (sharp > 0): float32 core, result in [min, max], default sharpness 1 / baseline 0.005 accepted", () => {
    const h = new EntityHost(dataDir, SEED, {});
    const out = luaOut(h);
    for (let k = 0; k < 300; k++) h.run(`SetRandomSeed(${k}, 5); OUT(RandomDistribution(5, 60, 30, 2)); OUT(RandomDistribution(0, 10, 5))`, "t");
    expect(h.errors).toEqual([]);
    expect(out.every((v) => Number.isInteger(v) && v >= 0 && v <= 60)).toBe(true);
    const a = out.filter((_, i) => i % 2 === 0);
    expect(Math.abs(a.reduce((x, y) => x + y, 0) / a.length - 30)).toBeLessThan(4); // mean 30 draw
  });
});

describe.skipIf(!hasNoitaData)("GetRandomActionWithType — the picker 0xca5f70 (data), A26", () => {
  const all = hasNoitaData ? new Set(loadActions(dataDir).map((a) => a.requiresFlag).filter(Boolean)) : new Set();
  const pick = (h, x, y, l, t, i = 0) => h.randomActionWithType(x, y, l, t, i);

  test("seed = world seed + i: i = 1 on seed S equals i = 0 on seed S + 1 (fails under a law ignoring i)", () => {
    const a = new EntityHost(dataDir, SEED, { flags: all }), b = new EntityHost(dataDir, SEED + 1, { flags: all });
    let same = 0, differs = 0;
    for (let k = 0; k < 60; k++) {
      const x = 100 + 37 * k, y = 500 + 11 * k;
      if (pick(a, x, y, 3, 0, 1) === pick(b, x, y, 3, 0, 0)) same++;
      if (pick(a, x, y, 3, 0, 1) !== pick(a, x, y, 3, 0, 0)) differs++;
    }
    expect(same).toBe(60);
    expect(differs).toBeGreaterThan(20);
  });

  test("level clamps to the top list: level 99 = level 10; type filter: only that type; an empty (level, type) gives the empty string", () => {
    const h = new EntityHost(dataDir, SEED, { flags: all });
    const types = new Map(h.actions.map((a) => [a.id, a.type]));
    for (let k = 0; k < 40; k++) {
      const x = 10 * k, y = 20 * k + 3;
      expect(pick(h, x, y, 99, 2)).toBe(pick(h, x, y, 10, 2));
      const id = pick(h, x, y, 4, 2);
      if (id) expect(types.get(id)).toBe(2);
    }
    // (level, type) pairs with no weight in the shipped table (census): the picker returns ""
    expect(pick(h, 1, 1, 0, 5)).toBe("");
    expect(pick(h, 1, 1, 8, 0)).toBe("");
  });

  test("a flag-gated action is absent from the lists until its flag is held", () => {
    const gated = loadActions(dataDir).filter((a) => a.requiresFlag && a.listed.size);
    const g = gated.find((a) => a.probs.some((p) => p > 0));
    const lvl = g.probs.findIndex((p) => p > 0);
    const none = new EntityHost(dataDir, SEED, { flags: new Set() }), held = new EntityHost(dataDir, SEED, { flags: all });
    expect(none.levelList(lvl).some((a) => a.id === g.id)).toBe(false);
    expect(held.levelList(lvl).some((a) => a.id === g.id)).toBe(true);
  });

  test("the miss fallback: idx = trunc(u*K*count) over the FULL list (zero-weight entries count), first positive entry of the type from idx", () => {
    const mk = (id, p, t = 0) => ({ id, type: t, probs: [p, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], listed: new Set([0]), requiresFlag: null });
    const h = new EntityHost(dataDir, SEED, {});
    // NaN poisons the float sum so the cumulative walk always misses -> the fallback runs
    h.actions = [mk("A", 0.5), mk("Z1", 0), mk("Z2", 0), mk("Z3", 0), mk("B", 0.5), mk("N", NaN)];
    h.levels = new Map(); h.nLevels = undefined;
    const n = 600, c = { A: 0, B: 0 };
    for (let k = 0; k < n; k++) c[pick(h, 3 * k, 7 * k + 1, 0, 0)]++;
    expect(c.A + c.B).toBe(n);
    // count = 6: A at idx 0 and 5 (N skips on to A) = 1/3; excluding the zero entries it would be 2/3
    expect(c.A / n).toBeGreaterThan(0.26);
    expect(c.A / n).toBeLessThan(0.41);
  });

  test("the weights and the cumulative walk are float32: a walk of two entries picks by r <= p on float32 values", () => {
    const mk = (id, p) => ({ id, type: 0, probs: [p, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], listed: new Set([0]), requiresFlag: null });
    const h = new EntityHost(dataDir, SEED, {});
    h.actions = [mk("A", 0.1), mk("B", 0.9)];
    h.levels = new Map(); h.nLevels = undefined;
    let a = 0;
    for (let k = 0; k < 2000; k++) if (pick(h, k, 2 * k + 5, 0, 0) === "A") a++;
    expect(a / 2000).toBeGreaterThan(0.07);
    expect(a / 2000).toBeLessThan(0.14);
  });
});

// the two helpers the perk deck report uses to read a Lua script's results back (lib/perk-deck.mjs)
describe.skipIf(!hasNoitaData)("EntityHost.runSourceInEnv + callInEnvList: helpers defined in a script's own environment, array results read back", () => {
  const host = () => new EntityHost(dataDir, SEED, {});
  const PERK = "data/scripts/perks/perk.lua";
  test("0 / 1 / N: a helper defined next to the script's globals sees them; a missing function / a non-table result / a failing function are handled", () => {
    const h = host();
    expect(h.callInEnvList(PERK, "no_such_function")).toBeNull();
    expect(h.runSourceInEnv(PERK, `function __ids() local out = {} for _, p in ipairs(perk_list) do out[#out + 1] = p.id end return out end function __num() return 5 end function __boom() error("boom") end function __mixed() return { "a", 7, "c" } end`, "t")).toBe(true);
    const ids = h.callInEnvList(PERK, "__ids");
    expect(ids.length).toBeGreaterThan(100);
    expect(ids).toContain("EXTRA_PERK");
    expect(h.callInEnvList(PERK, "__num")).toEqual([]); // not a table
    expect(h.callInEnvList(PERK, "__mixed")).toEqual(["a", "", "c"]); // a non-string slot reads ""
    expect(h.errors).toEqual([]);
    expect(h.callInEnvList(PERK, "__boom")).toBeNull();
    expect(h.errors.length).toBe(1);
  });
  test("perk_get_spawn_order = the deck: no blank slot on a fresh run, the same list on every call, and a bad chunk is reported, not thrown", () => {
    const h = host();
    const a = h.callInEnvList(PERK, "perk_get_spawn_order"), b = h.callInEnvList(PERK, "perk_get_spawn_order");
    expect(a.length).toBeGreaterThan(90);
    expect(a).toEqual(b);
    expect(a.includes("")).toBe(false);
    expect(h.runSourceInEnv(PERK, "this is not lua", "bad")).toBe(false);
    expect(h.errors.some((e) => e.startsWith("bad:"))).toBe(true);
  });
});

// The shop price tag (data/scripts/items/generate_shop_item.lua): generate_shop_item / generate_shop_wand add an ItemCostComponent whose `cost` is what the
// game charges; the runtime copies it onto the item's entity record as `price` (+ `sale` for the cheap_item branch, which loads sale_indicator.xml).
// The expected numbers below are computed from the game's own gun_actions.lua `price` with the formula READ in that file (spell:
// max(floor((price * 0.3 + 70 * level^2) / 10) * 10, 10); half for the sale item; x5 once level^2 >= 10), never from the runtime's own output.
describe.skipIf(!hasNoitaData)("shop prices: the ItemCostComponent cost of generate_shop_item / generate_shop_wand rides the entity record (data)", () => {
  const flags = hasNoitaData ? new Set(loadActions(dataDir).map((a) => a.requiresFlag).filter(Boolean)) : new Set();
  const SHOP = "data/scripts/biomes/shop_room.lua"; // spawn_shopitem(x, y) = generate_shop_item(x, y, false), spawn_cheap_shopitem = (x, y, true); the level comes from y / 512
  const gunActions = hasNoitaData ? fs.readFileSync(path.join(dataDir, "scripts/gun/gun_actions.lua"), "utf-8") : "";
  const actionPrice = (id) => Number(new RegExp(`id\\s*=\\s*"${id}",[\\s\\S]*?\\bprice\\s*=\\s*(\\d+)`).exec(gunActions)[1]);
  const spellPrice = (price, level, sale) => {
    const sq = level * level;
    let c = Math.max(Math.floor((price * 0.3 + 70 * sq) / 10) * 10, 10);
    if (sale) c *= 0.5;
    return sq >= 10 ? c * 5 : c;
  };
  // y -> the game's biomes[] table of generate_shop_item.lua (chunk y / 512 -> level): 0 for chunks 1-3, 1 for 4-6, 2 for 7-12, 3 for 13-16, 4 for 17-20, 5 for 21-24, 6 for 25-33
  const LEVELS = [[1000, 0], [1700, 0], [3000, 1], [5000, 2], [7000, 3], [9000, 4], [11000, 5], [13000, 6]];

  test("a shop spell's price = the game's formula on its gun_actions price, at every depth level (the x5 of the late tiers from level 4); the sale item is half", () => {
    const h = new EntityHost(dataDir, SEED, { script: SHOP, flags });
    let n = 0;
    for (const [y, level] of LEVELS) {
      for (const x of [100, 126, 153, 179, 206]) {
        for (const [fn, sale] of [["spawn_shopitem", false], ["spawn_cheap_shopitem", true]]) {
          const e0 = h.entities.length;
          h.call(fn, x, y);
          const spell = h.entities.slice(e0).find((r) => r.kind === "CreateItemActionEntity");
          const id = spell.path.slice(6);
          expect(spell.price, `${fn} (${x}, ${y}) ${id}`).toBe(spellPrice(actionPrice(id), level, sale));
          expect(!!spell.sale).toBe(sale);
          n++;
        }
      }
    }
    expect(n).toBe(80);
    expect(h.errors).toEqual([]);
  });

  test("a shop wand's cost = 50 + 210 * (b + b^2) / 2 +- 150 in tens (b = the wand's level, 1..6), half for the sale wand (its sale_indicator is loaded BEFORE the wand: the record before it)", () => {
    const h = new EntityHost(dataDir, SEED, { script: SHOP, flags });
    // the level is an integer literal in the Lua source: a number pushed from JS is a float there, and tostring(3.0) = "3.0" builds a wrong path
    h.runSourceInEnv(SHOP, [1, 2, 3, 4, 5, 6].map((b) => `function __w${b}(x, y) generate_shop_wand(x, y, false, ${b}) end function __wc${b}(x, y) generate_shop_wand(x, y, true, ${b}) end`).join(" "), "t");
    for (const b of [1, 2, 3, 4, 5, 6]) {
      const mid = 50 + 210 * (b + b * b) / 2;
      for (const x of [10, 36, 63, 89, 116]) {
        for (const [fn, sale] of [[`__w${b}`, false], [`__wc${b}`, true]]) {
          const e0 = h.entities.length;
          h.callInEnv(SHOP, fn, x, 2000);
          const wand = h.entities.slice(e0).find((r) => /\/items\/wand_(level|unshuffle)_0\d\.xml$/.test(r.path));
          expect(wand.path).toMatch(new RegExp(`wand_(level|unshuffle)_0${b}\\.xml$`));
          const full = sale ? wand.price * 2 : wand.price;
          expect(full >= mid - 150 && full <= mid + 150 && full % 10 === 0, `${fn} b=${b} x=${x}: ${wand.price}`).toBe(true);
          expect(!!wand.sale).toBe(sale);
        }
      }
    }
    expect(h.errors).toEqual([]);
  });

  test("an item the shop did not price carries no price: a plain EntityLoad, and a spell given with CreateItemActionEntity", () => {
    const h = new EntityHost(dataDir, SEED, { script: SHOP, flags });
    h.runSourceInEnv(SHOP, 'function __plain(x, y) EntityLoad("data/entities/items/pickup/heart.xml", x, y) CreateItemActionEntity("BOMB", x, y) end', "t");
    h.callInEnv(SHOP, "__plain", 5, 6);
    expect(h.entities.length).toBe(2);
    expect(h.entities.every((r) => r.price === undefined && r.sale === undefined)).toBe(true);
  });
});
