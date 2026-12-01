// The Work's spawn lane (src/generator/lib/work-spawns.mjs, CONSTANTS C210): the collector 0x909370 on the rows above / below the biome
// map re-reads the main band's spawn bytes (wrap) and runs them through the CHUNK biome's function list.
// METER-CLASS: E1 (count / overlap laws; the oracle is the Telescope's vertical-world list, an independent derivation).
import { describe, test, expect, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSpawnPlane, runWorkSpawns, scriptFunctionNames, defaultKey } from "../../../generator/lib/work-spawns.mjs";
import { loadWangScriptsCsv, WangLuaHost } from "../../../generator/lib/wang-scenes.mjs";
import { ensureWorld } from "../../../generator/lib/world-gen.mjs";
import { buildSpawnReport, allUnlockFlags } from "../../../generator/lib/spawn-report.mjs";
import { dataDir, hasNoitaData, CAPTURE_SEED } from "../helpers/data.mjs";
import { releaseWorld } from "../helpers/world.mjs";
import { GEN_CACHE_DIR } from "../../../generator/server/gen-cache.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

// ---- the pure laws (no game data) -------------------------------------------------------------------------------------------------
describe("scriptFunctionNames — the engine's per-script function list (0x7ec4e0 + 0x7eb020)", () => {
  const defaults = new Map([[0xff0000, "d_red"], [0x0000ff, "d_blue"], [0x00ff00, "d_green"]]);
  test("the defaults come first, in ascending R/B-SWAPPED key order; a script's registrations append in call order (idx = list size)", () => {
    // swapped keys: red ff0000 -> ff0000ff, blue 0000ff -> ffff0000, green 00ff00 -> ff00ff00: ascending = red, green, blue
    expect(defaultKey(0xff0000)).toBe(0xff0000ff);
    expect(defaultKey(0x0000ff)).toBe(0xffff0000);
    const { names, idxOf } = scriptFunctionNames(defaults, [[0x123456, "own_a"], [0xabcdef, "own_b"]]);
    expect(names).toEqual(["d_red", "d_green", "d_blue", "own_a", "own_b"]);
    expect(idxOf.get(0x123456)).toBe(3);
    expect(idxOf.get(0xabcdef)).toBe(4);
  });
  test("a colour already in the list is IGNORED (AddScriptColor: first registration wins), so a re-registration neither moves nor renames it", () => {
    const { names, idxOf } = scriptFunctionNames(defaults, [[0x123456, "own_a"], [0x123456, "again"], [0xff0000, "override_red"]]);
    expect(names).toEqual(["d_red", "d_green", "d_blue", "own_a"]);
    expect(idxOf.get(0xff0000)).toBe(0);
  });
  test("0 registrations = the defaults alone", () => {
    expect(scriptFunctionNames(defaults, []).names.length).toBe(3);
  });
});

// a 1 x 1 biome map (one wang biome, row 0 = row 47 = the same chunk), 48 virtual rows each side
const fakeCfg = (H = 1, W = 1) => {
  const color = (0x11 << 24 | 0x22 << 16 | 0x33 << 8 | 0xff) >>> 0; // images.mjs rgbToRgbaInt
  const def = { name: "fake", templateFile: "x.png", luaScript: "fake.lua" };
  const data = new Uint8Array(4 * W * H);
  for (let i = 0; i < W * H; i++) { data[4 * i] = 0x11; data[4 * i + 1] = 0x22; data[4 * i + 2] = 0x33; data[4 * i + 3] = 0xff; }
  return { cfg: { map: { width: W, height: H, data }, biomes: new Map([[color, def]]), V_OFF_Y: 2, originX: 0 }, def };
};
const recorder = () => { const calls = []; return { calls, host: { call: (name, x, y) => { calls.push([name, x, y]); return true; } } }; };
const names = ["f0", "f1", "f2"];

describe("runWorkSpawns — the Work rows read the main band's byte plane through the wrap", () => {
  // H = 1 -> the plane is floor(512 / 10) = 51 cells high, floor(512 / 10) = 51 wide
  test("0 spawn bytes -> 0 records", () => {
    const { cfg } = fakeCfg();
    const { calls, host } = recorder();
    const cw = 51, ch = 51;
    expect(runWorkSpawns({ cfg, plane: new Uint8Array(cw * ch), cw, ch, hostFor: () => host, namesOf: () => ({ names }) })).toBe(0);
    expect(calls).toEqual([]);
  });
  test("1 spawn byte -> one record per Work row that reads its cell, at the cell's UNWRAPPED record position 10·w − 5 (C191)", () => {
    const { cfg } = fakeCfg();
    const { calls, host } = recorder();
    const cw = 51, ch = 51, plane = new Uint8Array(cw * ch);
    plane[20 * cw + 30] = 2; // cell (30, 20): idx 1 -> names[1]
    runWorkSpawns({ cfg, plane, cw, ch, hostFor: () => host, namesOf: () => ({ names }) });
    // the rows -2, -1 (above) and 1, 2 (below) each cover 512 px = 51.2 cells: the cell recurs once per wrap of 51 cells
    expect(calls.length).toBeGreaterThan(0);
    for (const [name, x, y] of calls) {
      expect(name).toBe("f1");
      expect(x).toBe(10 * 30 - 5);
      // y = 10·(20 + 51·k) − 5 − 7168: a wrap copy of the cell row (positive modulo, the getter's)
      const wy = (y + 7168 + 5) / 10;
      expect(((wy % 51) + 51) % 51).toBe(20);
    }
    // the rows are not the map row: no record may sit inside the 1-row map band [-7168, -7168 + 512)
    for (const [, , y] of calls) expect(y < -7168 || y >= -7168 + 512).toBe(true);
  });
  test("an idx past the script's list is dropped (GetFunctionName(idx) is bounds-checked), idx 0 is a valid function", () => {
    const { cfg } = fakeCfg();
    const { calls, host } = recorder();
    const cw = 51, ch = 51, plane = new Uint8Array(cw * ch);
    plane[5 * cw + 5] = 4; // idx 3 -> out of the 3-name list
    plane[6 * cw + 6] = 1; // idx 0 -> names[0]
    runWorkSpawns({ cfg, plane, cw, ch, hostFor: () => host, namesOf: () => ({ names }) });
    expect(calls.length).toBeGreaterThan(0);
    expect(new Set(calls.map((c) => c[0]))).toEqual(new Set(["f0"]));
  });
  test("the rect gate: a record that falls before its chunk's first px belongs to the previous loop and is dropped", () => {
    const { cfg } = fakeCfg();
    const { calls, host } = recorder();
    const cw = 51, ch = 51, plane = new Uint8Array(cw * ch);
    plane[3 * cw + 0] = 1; // cell (0, 3): the record x = 10·0 − 5 = −5 < the chunk's x origin 0 -> outside the rect
    runWorkSpawns({ cfg, plane, cw, ch, hostFor: () => host, namesOf: () => ({ names }) });
    // (the 1-chunk fake map also wraps cell 51 -> 0 at x = 505, which is inside its rect and kept; x = −5 never is)
    expect(calls.some((c) => c[1] < 0)).toBe(false);
    expect(calls.length).toBeGreaterThan(0);
    expect(new Set(calls.map((c) => c[1]))).toEqual(new Set([505]));
  });
});

// ---- the data side ---------------------------------------------------------------------------------------------------------------
describe.skipIf(!hasNoitaData)("the function lists of the real scripts", () => {
  const csv = hasNoitaData ? loadWangScriptsCsv(dataDir) : null;
  const registered = (script) => new WangLuaHost(dataDir, script, 1, csv).registered;
  test("the csv defaults: 30 rows, spawn_small_enemies = index 1, spawn_items = 5 (A17 d1i: the CE byte planes hold 2 / 6)", () => {
    const { names } = scriptFunctionNames(csv, []);
    expect(names.length).toBe(30);
    expect(names.indexOf("spawn_small_enemies")).toBe(1);
    expect(names.indexOf("spawn_items")).toBe(5);
  });
  test("no biome script re-registers a default colour (so first-wins and last-wins agree on the shipped data)", () => {
    for (const rel of fs.readdirSync(path.join(dataDir, "scripts/biomes"))) {
      if (!rel.endsWith(".lua")) continue;
      for (const [c] of registered(`data/scripts/biomes/${rel}`)) expect(csv.has(c)).toBe(false);
    }
  });
  test("the_end.lua = [30 defaults] + spawn_shopitem (#30, 0xff33934c) + spawn_specialshop (#31, 0xffbe704d); the_sky shares its script (the_sky.xml lua_script)", () => {
    const { names, idxOf } = scriptFunctionNames(csv, registered("data/scripts/biomes/the_end.lua"));
    expect(names.slice(30)).toEqual(["spawn_shopitem", "spawn_specialshop"]);
    expect(idxOf.get(0x33934c)).toBe(30);
    expect(idxOf.get(0xbe704d)).toBe(31);
    expect(fs.readFileSync(path.join(dataDir, "biome/the_sky.xml"), "utf8")).toContain('lua_script="data/scripts/biomes/the_end.lua"');
    expect(fs.readFileSync(path.join(dataDir, "biome/the_end.xml"), "utf8")).toContain('lua_script="data/scripts/biomes/the_end.lua"');
  });
  test("coalmine.lua's first own function is #30 = spawn_nest — a coalmine nest pixel is the Work's spawn_shopitem (the same slot)", () => {
    const { names } = scriptFunctionNames(csv, registered("data/scripts/biomes/coalmine.lua"));
    expect(names[30]).toBe("spawn_nest");
  });
});

// ---- the capture seed: the report's Work lane vs the Telescope's vertical worlds -------------------------------------------------
describe.skipIf(!hasNoitaData)("the Work lane over the capture seed (78633191)", () => {
  let world = null, rep = null;
  afterAll(() => { releaseWorld(world); world = null; });
  const load = async () => {
    if (!rep) {
      const flags = allUnlockFlags(dataDir);
      world = ensureWorld(CAPTURE_SEED, dataDir, { cacheDir: GEN_CACHE_DIR, spawnOnly: true, flags });
      await world.ready;
      rep = buildSpawnReport(world, { flags });
    }
    return rep;
  };
  const oracle = JSON.parse(fs.readFileSync(path.join(here, "../fixtures/oracle/telescope-work-spells-78633191.json"), "utf8"));
  const key = (a) => new Set(a.map(([x, y, s]) => `${x},${y},${s}`));

  test("Heaven and Hell hold ~270 tier-10 spells each (E1 count law: 273 / 274 on this seed), the Work rows only", async () => {
    await load();
    const work = rep.spawns.filter((s) => s.source === "work");
    const spells = work.filter((s) => s.k === "spell");
    const hell = spells.filter((s) => s.y > 17408), heaven = spells.filter((s) => s.y < -7168);
    expect(hell.length).toBe(274);
    expect(heaven.length).toBe(273);
    expect(hell.length + heaven.length).toBe(spells.length); // none inside the main band
    expect(rep.errors).toEqual([]);
  }, 180000);

  test("vs the Telescope's vertical worlds ±1 (all unlocks): every telescope spell at a position we also have is the SAME spell; 269 / 274 Hell and 266 / 271 Heaven coincide exactly", async () => {
    await load();
    const spells = rep.spawns.filter((s) => s.source === "work" && s.k === "spell");
    const ours = { hell: spells.filter((s) => s.y > 17408).map((s) => [s.x, s.y, s.id]), heaven: spells.filter((s) => s.y < -7168).map((s) => [s.x, s.y, s.id]) };
    for (const [side, expected] of [["hell", 269], ["heaven", 266]]) {
      const O = key(ours[side]), T = oracle[side];
      const shared = T.filter(([x, y, s]) => O.has(`${x},${y},${s}`)).length;
      expect(shared).toBe(expected);
      // a position we both have never disagrees on the spell
      const posO = new Set(ours[side].map(([x, y]) => `${x},${y}`));
      for (const [x, y, s] of T) if (posO.has(`${x},${y}`)) expect(O.has(`${x},${y},${s}`)).toBe(true);
    }
  }, 180000);

  test("the two static the_end_shop shops are still there (6 spells each) and are separate from the wrapped lane", async () => {
    await load();
    const shop = rep.spawns.filter((s) => s.k === "spell" && s.source === "scene" && (s.y === 24724 || s.y === -13806));
    expect(shop.length).toBe(12);
  }, 180000);
});
