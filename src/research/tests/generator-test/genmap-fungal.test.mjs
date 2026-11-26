// The fungal shift panel (src/generator/viewer/genmap-fungal.mjs) on Noitool's engine (vendor/noita-tools FungalShift.wasm).
// METER-CLASS: E0 (bit-identity of the shift sequence against the game's own fungal_shift.lua) + unit laws.
import fs from "node:fs";
import path from "node:path";
import { describe, test, expect, beforeAll } from "vitest";
import fengari from "fengari";
import {
  parseWasmMaterials, buildMaterialTable, instantiateFungal, pickShifts, groupByName, shiftRows,
  parseProgress, toggleShift, cooldownLeft, fmtCooldown, progressKey, MAX_SHIFTS, COOLDOWN_S,
} from "../../../generator/viewer/genmap-fungal.mjs";
import { fungalAssetPaths, loadFungalMaterials } from "../../../generator/server/fungal-assets.mjs";
import { WangLuaHost } from "../../../generator/lib/wang-scenes.mjs";
import { repoRoot, dataDir } from "../helpers/data.mjs";

const P = fungalAssetPaths(repoRoot);
const vendored = fs.existsSync(P.wasm); // the vendor/noita-tools clone is present
let wasmIds, fungal, table;
beforeAll(async () => {
  if (!vendored) return;
  wasmIds = parseWasmMaterials(fs.readFileSync(P.materialsTs, "utf8"));
  fungal = await instantiateFungal(fs.readFileSync(P.wasm));
  table = loadFungalMaterials(repoRoot);
});

describe.skipIf(!vendored)("Noitool's engine, as shipped", () => {
  test("the wasm-id table: 77 materials, the ids the engine returns all resolve", () => {
    expect(wasmIds.length).toBe(77);
    expect(wasmIds[0]).toBe("acid");
    expect(wasmIds[57]).toBe("fungal_gas"); // = core/materials.zig `fungal_gas = 57`
    expect(table.length).toBe(wasmIds.length);
    for (const m of table) { expect(m.name.length).toBeGreaterThan(0); expect(m.color).toMatch(/^#[0-9a-f]{8}$/); }
    expect(table[wasmIds.indexOf("radioactive_liquid")].name).toBe("toxic sludge");
  });

  test("seed 123: the first six shifts = Noitool's own spec vector (Fungal.spec.ts; its later rows are stale)", () => {
    const s = pickShifts(fungal, wasmIds, 123);
    expect(s.length).toBe(MAX_SHIFTS);
    expect(s.slice(0, 6)).toEqual([
      { flaskTo: false, flaskFrom: true, from: ["lava"], to: "sand", gold_to_x: "gold", grass_to_x: "grass_holy" },
      { flaskTo: false, flaskFrom: true, from: ["magic_liquid_polymorph", "magic_liquid_unstable_polymorph"], to: "blood", gold_to_x: "gold", grass_to_x: "grass_holy" },
      { flaskTo: false, flaskFrom: true, from: ["radioactive_liquid", "poison", "material_darkness"], to: "water", gold_to_x: "gold", grass_to_x: "grass_holy" },
      { flaskTo: false, flaskFrom: true, from: ["water", "water_static", "water_salt", "water_ice"], to: "radioactive_liquid", gold_to_x: "gold", grass_to_x: "grass_holy" },
      { flaskTo: false, flaskFrom: true, from: ["lava"], to: "blood", gold_to_x: "gold", grass_to_x: "grass_holy" },
      { flaskTo: true, flaskFrom: false, from: ["radioactive_liquid", "poison", "material_darkness"], to: "acid", gold_to_x: "mammi", grass_to_x: "grass" },
    ]);
  });
});

// THE ORACLE: the game's own data/scripts/magic/fungal_shift.lua, run in WangLuaHost (fengari + the byte-exact
// SetRandomSeed / Random / ProceduralRandom ports), engine calls stubbed so material "types" are their names;
// SetRandomSeed is wrapped to count the script's attempts (one SetRandomSeed per `convert_tries` round).
// Per shift index: a run with no flask (from / to), one holding holy grass (which side the flask takes: a
// flask-FROM converts "grass_holy>to", a flask-TO converts into "grass" — never a materials_to entry) and
// one holding gold (the greedy substitute).
const STUBS = `
__held = nil; __log = {}; __globals = {}; __tries = 0
local __srs = SetRandomSeed
function SetRandomSeed(a, b) __tries = __tries + 1; __srs(a, b) end
function GlobalsGetValue(k, d) return __globals[k] or d end
function GlobalsSetValue(k, v) __globals[k] = v end
function GameGetFrameNum() return 0 end
function EntityGetParent() return 0 end
function GameGetWorldStateEntity() return 0 end
function EntityGetFirstComponent() return nil end
function get_held_item_material() if __held then return 1 end return 0 end
function CellFactory_GetName(t) return __held end
function CellFactory_GetType(n) return n end
function CellFactory_HasTag(t, tag) return t == "orb_powder" end
function CellFactory_GetUIName(t) return t end
function GameTextGetTranslatedOrNot(s) return s end
function ConvertMaterialEverywhere(a, b) __log[#__log + 1] = a .. ">" .. b end
local nop = function() return 0 end
GameCreateParticle = nop; EntityRemoveIngestionStatusEffect = nop; GameTriggerMusicFadeOutAndDequeueAll = nop
GameTriggerMusicEvent = nop; EntityLoad = function() return 0 end; EntityAddChild = nop; GameTextGet = function() return "" end
GamePrint = nop; GamePrintImportant = nop; EntityGetAllChildren = function() return nil end
EntityCreateNew = function() return 0 end; EntityAddComponent = nop
function __shift(iter, held)
  __held = held; __log = {}; __tries = 0; __globals = { fungal_shift_iteration = tostring(iter) }
  fungal_shift(1, 0, 0, false)
  __emit(table.concat(__log, ",") .. "|" .. __tries)
end
`;
// shift i -> { plain, grass, gold }, each { conv: [[from, to]], tries }
function luaRuns(seed, n) {
  const host = new WangLuaHost(dataDir, "data/scripts/magic/fungal_shift.lua", seed, []);
  let last = null;
  host.reg("__emit", (Ls) => { last = fengari.to_jsstring(fengari.lua.lua_tostring(Ls, 1)); });
  expect(host.run(STUBS, "stubs")).toBe(true);
  const runOne = (i, held) => {
    expect(host.run(`__shift(${i}, ${held ? `"${held}"` : "nil"})`, "shift")).toBe(true);
    const [log, tries] = last.split("|");
    return { conv: log.split(",").filter(Boolean).map((c) => c.split(">")), tries: Number(tries) };
  };
  const out = [];
  for (let i = 0; i < n; i++) out.push({ plain: runOne(i, null), grass: runOne(i, "grass_holy"), gold: runOne(i, "gold") });
  expect(host.errors).toEqual([]);
  return out;
}

describe.skipIf(!vendored || !dataDir)("Noitool's engine vs the game's fungal_shift.lua", () => {
  // 100 seeds x 20 shifts = 2000 shifts; the seeds span the u32 range (incl. the capture seed + the extremes)
  const seeds = [1, 123, 78633191, 1395494389, 4294967295, ...Array.from({ length: 95 }, (_, i) => (Math.imul(i + 1, 2654435761) >>> 0) || 7)];
  const tally = { exact: 0, reroll: 0, selfDropped: 0 };
  test.each(seeds)("seed %i: every shift = the game's (rows built by shiftRows)", (seed) => {
    const nt = pickShifts(fungal, wasmIds, seed), rows = shiftRows(nt, table), lua = luaRuns(seed, MAX_SHIFTS);
    nt.forEach((s, i) => {
      const { plain, grass, gold } = lua[i], row = rows[i];
      const group = s.from.filter((m) => m !== s.to);
      if (group.length < s.from.length && group.length) tally.selfDropped++;
      // THE REROLL LAW: Noitool's group is entirely the target <=> the game, flask-less, needs > 1 attempt
      expect(row.reroll).toBe(plain.tries > 1);
      expect(row.reroll).toBe(group.length === 0);
      if (row.reroll) {
        tally.reroll++;
        // ... and with a flask on Noitool's side, the game converts on the first attempt as Noitool says
        if (s.flaskFrom) expect(grass).toEqual({ conv: [["grass_holy", s.to]], tries: 1 });
        if (s.flaskTo) expect(grass).toEqual({ conv: s.from.map((m) => [m, s.grass_to_x]), tries: 1 });
        return;
      }
      tally.exact++;
      expect(plain.tries).toBe(1);
      expect(plain.conv).toEqual(group.map((m) => [m, s.to])); // from (minus the self material) + to
      expect(row.from.flatMap((g) => g.ids).sort()).toEqual([...group].sort());
      // the flask side: grass run = 1 attempt; FROM -> grass_holy converts, TO -> the group converts into grass
      expect(grass.tries).toBe(1);
      const flaskFrom = grass.conv.length === 1 && grass.conv[0][0] === "grass_holy";
      const flaskTo = !flaskFrom && grass.conv[0][1] !== s.to;
      expect({ flaskFrom, flaskTo }).toEqual({ flaskFrom: s.flaskFrom, flaskTo: s.flaskTo });
      expect(s.grass_to_x).toBe(flaskTo ? grass.conv[0][1] : "grass_holy");
      expect(s.gold_to_x).toBe(flaskTo ? gold.conv[0][1] : "gold");
    });
  }, 60000);
  test("the tally: both divergence kinds occur, and they are the minority", () => {
    expect(tally.exact + tally.reroll).toBe(seeds.length * MAX_SHIFTS);
    expect(tally.reroll).toBeGreaterThan(0);
    expect(tally.selfDropped).toBeGreaterThan(0);
    expect(tally.reroll / (seeds.length * MAX_SHIFTS)).toBeLessThan(0.05);
  });
});

describe("panel laws", () => {
  const T = [
    { id: "acid_gas", name: "flammable gas", color: "#00ff0080" },
    { id: "acid_gas_static", name: "flammable gas", color: "#00ff0080" },
    { id: "gold", name: "gold", color: "#ebcd01ff" },
    { id: "mammi", name: "mämmi", color: "#232612ff" },
    { id: "grass_holy", name: "holy grass", color: null },
  ];
  test("groupByName: static variants share one line, unknown ids humanize", () => {
    expect(groupByName(["acid_gas", "acid_gas_static", "gold", "pea_soup"], T)).toEqual([
      { name: "flammable gas", color: "#00ff0080", ids: ["acid_gas", "acid_gas_static"] },
      { name: "gold", color: "#ebcd01ff", ids: ["gold"] },
      { name: "pea soup", color: null, ids: ["pea_soup"] },
    ]);
  });
  test("shiftRows: the self material leaves the group; a group that is all target = reroll", () => {
    const [a, b] = shiftRows([
      { flaskFrom: false, flaskTo: false, from: ["acid_gas", "gold"], to: "gold", gold_to_x: "gold", grass_to_x: "grass_holy" },
      { flaskFrom: true, flaskTo: false, from: ["gold"], to: "gold", gold_to_x: "gold", grass_to_x: "grass_holy" },
    ], T);
    expect([a.reroll, a.from.map((g) => g.name)]).toEqual([false, ["flammable gas"]]);
    expect([b.reroll, b.from]).toEqual([true, []]);
  });
  test("shiftRows: the gold / grass substitutes only on a flask-TO shift, and only when they differ", () => {
    const base = { from: ["acid_gas"], to: "gold", gold_to_x: "gold", grass_to_x: "grass_holy" };
    const [a, b, c] = shiftRows([
      { ...base, flaskFrom: true, flaskTo: false },
      { ...base, flaskFrom: false, flaskTo: true, gold_to_x: "mammi", grass_to_x: "grass" },
      { ...base, flaskFrom: false, flaskTo: true },
    ], T);
    expect([a.n, a.goldTo, a.grassTo]).toEqual([1, null, null]);
    expect([b.goldTo.name, b.grassTo.name]).toEqual(["mämmi", "grass"]);
    expect([c.goldTo, c.grassTo]).toEqual([null, null]);
  });
  test("progress: 0 / 1 / N shifts, ticking + unticking, garbage storage", () => {
    expect(parseProgress(null)).toEqual({ done: 0, at: null });
    expect(parseProgress("{oops")).toEqual({ done: 0, at: null });
    expect(parseProgress('{"done":99,"at":5}')).toEqual({ done: MAX_SHIFTS, at: 5 });
    let p = { done: 0, at: null };
    p = toggleShift(p, 1, 1000); expect(p).toEqual({ done: 1, at: 1000 });
    p = toggleShift(p, 4, 2000); expect(p).toEqual({ done: 4, at: 2000 }); // ticking row 4 = rows 1..4 done
    p = toggleShift(p, 2, 3000); expect(p).toEqual({ done: 1, at: 2000 }); // unticking row 2 = back to 1 done
    expect(progressKey(-1)).toBe("noita-livemap:fungal:4294967295");
  });
  test("cooldown: 5 min after the last shift, none before the first", () => {
    expect(cooldownLeft({ done: 0, at: null }, 0)).toBe(0);
    expect(cooldownLeft({ done: 1, at: 0 }, 0)).toBe(COOLDOWN_S);
    expect(cooldownLeft({ done: 1, at: 0 }, 299_001)).toBe(1);
    expect(cooldownLeft({ done: 1, at: 0 }, 300_000)).toBe(0);
    expect(fmtCooldown(300)).toBe("5:00");
    expect(fmtCooldown(61)).toBe("1:01");
  });
});

test("the server's asset paths point into the vendor/noita-tools clone", () => {
  for (const p of Object.values(P)) expect(path.relative(repoRoot, p)).toMatch(/^vendor[\\/]noita-tools[\\/]/);
});
