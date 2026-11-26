// GAME MODES (C206, lib/game-mode.mjs): Nightmare = the mod laid over the game data, every lane run on the overlay.
// METER-CLASS: E1 (laws + pins: identities, the overlay's file algebra, the map script's colour / determinism laws, the
// world build's frame). No capture of a Nightmare world exists: nothing here is an E0 pixel claim.
import { describe, test, expect, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { normalizeMode, isModeId, MODE_IDS, modeStamp, findModDir, ensureModeOverlay, modsOfDataDir, runModInit } from "../../../generator/lib/game-mode.mjs";
import { parseWorldId, formatWorldId } from "../../../generator/server/world-id.mjs";
import { runBiomeMapScript } from "../../../generator/lib/ngplus-map.mjs";
import { loadBiomeConfig } from "../../../generator/lib/biomes.mjs";
import { rgbToRgbaInt } from "../../../generator/lib/images.mjs";
import { ensureWorld } from "../../../generator/lib/world-gen.mjs";
import { WangLuaHost, loadWangScriptsCsv } from "../../../generator/lib/wang-scenes.mjs";
import { clearGenCache } from "../../../generator/server/gen-cache.mjs";
import { dataDir, hasNoitaData, CAPTURE_SEED } from "../helpers/data.mjs";
import { releaseWorld } from "../helpers/world.mjs";
import { GEN_CACHE_DIR } from "../../../generator/server/gen-cache.mjs";

let modDir = null;
try { modDir = findModDir("nightmare"); } catch { modDir = null; }
const hasMod = hasNoitaData && !!modDir;
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "modfs-test-"));
afterAll(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

describe("mode ids and world ids (no data)", () => {
  test("normalizeMode: '' / normal / undefined / null = no mode; nightmare = itself; anything else THROWS (a typo is never 'normal')", () => {
    for (const v of ["", "normal", undefined, null]) expect(normalizeMode(v)).toBeNull();
    expect(normalizeMode("nightmare")).toBe("nightmare");
    expect(() => normalizeMode("nightmar")).toThrow(/unknown game mode/);
    expect(isModeId("nightmare")).toBe(true);
    expect(isModeId("toString")).toBe(false); // own-property check, not the prototype chain
    expect(MODE_IDS).toEqual(["nightmare"]);
  });
  test("world id round-trips <seed>[_ng<N>][_<mode>][_pw<P>]; the base ids parse exactly as before", () => {
    for (const w of ["78633191", "78633191_ng2", "78633191_nightmare", "78633191_ng2_pw-1", "7_nightmare_pw1", "7_pw1"]) {
      expect(formatWorldId(parseWorldId(w))).toBe(w);
    }
    expect(parseWorldId("78633191")).toEqual({ seed: 78633191, ng: 0, mode: null, pw: 0 });
    expect(parseWorldId("5_ng3")).toEqual({ seed: 5, ng: 3, mode: null, pw: 0 });
    expect(parseWorldId("5_nightmare")).toEqual({ seed: 5, ng: 0, mode: "nightmare", pw: 0 });
  });
  test("ensureWorld refuses a mode + NG+ / parallel world (not generated) instead of showing a world that is not the game's", () => {
    expect(() => ensureWorld(1, "/nonexistent", { mode: "nightmare", ng: 1 })).toThrow(/not generated/);
    expect(() => ensureWorld(1, "/nonexistent", { mode: "nightmare", pw: 1 })).toThrow(/not generated/);
    expect(() => ensureWorld(1, "/nonexistent", { mode: "bogus" })).toThrow(/unknown game mode/);
  });
  test("clearGenCache(seed) also drops the seed's mode worlds ('<seed>_<mode>'), never another seed's", () => {
    const root = fs.mkdtempSync(path.join(tmpRoot, "gc-"));
    for (const d of ["100", "100_nightmare", "100200", "100200_nightmare", "101_ng1_100", "11_nightmare"]) fs.mkdirSync(path.join(root, "r1", d), { recursive: true });
    const removed = clearGenCache({ seed: 100, root }).map((p) => p.split(path.sep).pop()).sort();
    expect(removed).toEqual(["100", "100_nightmare", "101_ng1_100"]);
  });
});

describe.skipIf(!hasMod)("the Nightmare overlay (mod files over data/)", () => {
  let ov = null;
  const get = () => (ov ??= ensureModeOverlay(dataDir, "nightmare", { root: path.join(tmpRoot, "ov") }));

  test("mod.xml declares a game mode; the mod's init.lua registers 3 Lua appends, 1 magic-numbers file, 4 clean_entrance scenes, run flag run_nightmare", () => {
    expect(fs.readFileSync(path.join(modDir, "mod.xml"), "utf-8")).toMatch(/is_game_mode="1"/);
    const r = runModInit(modDir);
    expect(r.errors).toEqual([]);
    expect(r.appends.map((a) => a.target).sort()).toEqual(["data/scripts/director_helpers.lua", "data/scripts/items/potion.lua", "data/scripts/perks/perk_list.lua"]);
    expect(r.magicNumbers).toEqual(["mods/nightmare/files/magic_numbers.xml"]);
    expect(r.scenes.map((s) => [s.mat, s.x, s.y, s.skipBiomeChecks])).toEqual(
      [1535, 4095, 6655, 10751].map((y) => ["data/biome_impl/clean_entrance.png", 128, y, true]));
    expect(r.runFlags).toEqual(["run_nightmare"]);
    expect(r.biomeValues.length).toBe(40); // 20 biomes x (hp scale, attack speed)
  });
  test("file algebra: the mod's data files shadow the game's (symlinked), untouched files are the game's, appends = original + appended text", () => {
    const { dir } = get();
    const real = (rel) => fs.realpathSync(path.join(dir, rel));
    expect(real("biome/_pixel_scenes.xml")).toBe(fs.realpathSync(path.join(modDir, "data/biome/_pixel_scenes.xml")));
    expect(real("scripts/biomes/mountain/mountain_hall.lua")).toBe(fs.realpathSync(path.join(modDir, "data/scripts/biomes/mountain/mountain_hall.lua")));
    expect(real("materials.xml")).toBe(fs.realpathSync(path.join(dataDir, "materials.xml")));
    expect(real("biome/hills.xml")).toBe(fs.realpathSync(path.join(dataDir, "biome/hills.xml")));
    const orig = fs.readFileSync(path.join(dataDir, "scripts/items/potion.lua"), "utf-8");
    const over = fs.readFileSync(path.join(dir, "scripts/items/potion.lua"), "utf-8");
    expect(over.startsWith(orig)).toBe(true);
    expect(over).toContain('print("nightmare potion")'); // the mod's init() (the appended text)
    expect(fs.lstatSync(path.join(dir, "scripts/items/potion.lua")).isSymbolicLink()).toBe(false);
  });
  test("the game data is never written through the overlay (the appended file is a real file; the original is byte-identical)", () => {
    get();
    const orig = fs.readFileSync(path.join(dataDir, "scripts/items/potion.lua"), "utf-8");
    expect(orig).not.toContain('print("nightmare potion")');
    expect(fs.readFileSync(path.join(dataDir, "magic_numbers.xml"), "utf-8")).toContain('BIOME_MAP="data/scripts/biome_map.lua"');
  });
  test("ModMagicNumbersFileAdd: BIOME_MAP = the mod's script, the other base attributes survive, the mod's own are set", () => {
    const { dir, info } = get();
    const txt = fs.readFileSync(path.join(dir, "magic_numbers.xml"), "utf-8");
    expect(info.biomeMapScript).toBe("mods/nightmare/files/biome_map.lua");
    expect(txt).toContain('BIOME_MAP="mods/nightmare/files/biome_map.lua"');
    expect(txt).toContain('DAMAGE_BLOOD_AMOUNT_MIN="5"');
    expect(txt).toContain('DESIGN_PLAYER_START_POS_X="227"'); // untouched base attribute
  });
  test("modsOfDataDir: the overlay is mod-aware (ModIsEnabled('nightmare') = true), the plain data is not", () => {
    expect(modsOfDataDir(get().dir).has("nightmare")).toBe(true);
    expect(modsOfDataDir(dataDir).size).toBe(0);
  });
  test("the overlay is reused (same signature = same dir, no rebuild)", () => {
    const a = get(), b = ensureModeOverlay(dataDir, "nightmare", { root: path.join(tmpRoot, "ov") });
    expect(b.dir).toBe(a.dir);
    expect(modeStamp("nightmare")).toMatch(/^[0-9a-f]{12}$/);
  });
});

describe.skipIf(!hasMod)("the Nightmare biome map (the mod's own script)", () => {
  const ov = () => ensureModeOverlay(dataDir, "nightmare", { root: path.join(tmpRoot, "ov") });
  const mapOf = (seed) => { const { dir, info } = ov(); return runBiomeMapScript(dir, seed, 0, info.biomeMapScript); };
  test("64 x 48, no script errors, every colour is a biome of _biomes_all.xml (the loader finds all of them)", () => {
    const { dir } = ov();
    for (const seed of [CAPTURE_SEED, 1, 42]) {
      const m = mapOf(seed);
      expect([m.width, m.height, m.errors]).toEqual([64, 48, []]);
      const data = new Uint8Array(m.width * m.height * 4);
      m.pixels.forEach((c, i) => { data[4 * i] = (c >> 16) & 255; data[4 * i + 1] = (c >> 8) & 255; data[4 * i + 2] = c & 255; data[4 * i + 3] = 255; });
      const cfg = loadBiomeConfig(dir, { map: { width: m.width, height: m.height, data } });
      expect(cfg.originX).toBe(32);
      const unknown = new Set();
      for (let i = 0; i < m.pixels.length; i++) { const c = m.pixels[i]; if (!cfg.biomes.has(rgbToRgbaInt((c >> 16) & 255, (c >> 8) & 255, c & 255))) unknown.add(c.toString(16)); }
      expect([...unknown]).toEqual([]);
    }
  });
  test("deterministic per seed, and the seed matters (SetRandomSeed(4573, 4621) = world seed + NG+ count, C202): the swaps / caves differ", () => {
    const a = mapOf(CAPTURE_SEED), b = mapOf(CAPTURE_SEED), c = mapOf(1), d = mapOf(2);
    expect(Array.from(a.pixels)).toEqual(Array.from(b.pixels));
    const diff = (x, y) => x.pixels.reduce((n, v, i) => n + (v !== y.pixels[i] ? 1 : 0), 0);
    expect(diff(a, c) + diff(a, d) + diff(c, d)).toBeGreaterThan(0);
  });
  test("the fixed layout: the base map's image under the script — the 11 orb rooms' cells keep their colour (orb_pyramid at (51, 11), hell orb at (31, 45))", () => {
    const m = mapOf(CAPTURE_SEED), at = (x, y) => m.pixels[y * 64 + x] >>> 0;
    expect(at(51, 11)).toBe(0xffc88f5f);
    expect(at(31, 45)).toBe(0xffffd108);
    expect(at(44, 43)).toBe(0xff50eed7); // the end room
  });
});

describe.skipIf(!hasMod)("the Nightmare world (fill only, capture seed)", () => {
  let world = null;
  afterAll(() => { releaseWorld(world); world = null; });
  test("origin 32 / 64-wide frame, mode world key, the mod's pixel scenes, the mod's own table (fewer spliced scenes), no area errors", async () => {
    world = ensureWorld(CAPTURE_SEED, dataDir, { mode: "nightmare", spawnOnly: true, spawnLanes: false, cacheDir: GEN_CACHE_DIR, onProgress: () => {} });
    await world.ready;
    expect([world.mode, world.ng, world.config.originX, world.config.map.width, world.widthPx]).toEqual(["nightmare", 0, 32, 64, 64 * 512]);
    expect(world.cacheKey).toBe(`${CAPTURE_SEED}_nightmare`);
    expect(world.errors.size).toBe(0);
    expect(world.modeScenes.length).toBe(4);
    expect(world.modeScenes.map((s) => s.y)).toEqual([1535, 4095, 6655, 10751]);
    expect(world.dataDir).not.toBe(dataDir); // every lane reads the overlay
    expect(modsOfDataDir(world.dataDir).has("nightmare")).toBe(true);
  }, 600000);
  test("the plain world keeps its 70-wide frame and has no mode", async () => {
    const w = ensureWorld(CAPTURE_SEED, dataDir, { spawnOnly: true, spawnLanes: false, cacheDir: GEN_CACHE_DIR, onProgress: () => {} });
    await w.ready;
    expect([w.mode, w.config.originX, w.config.map.width, w.cacheKey]).toEqual([null, 35, 70, String(CAPTURE_SEED)]);
    expect(w.modeScenes).toEqual([]);
    expect(w.dataDir).toBe(dataDir);
    releaseWorld(w);
  }, 600000);
});

describe.skipIf(!hasMod)("a mod-aware biome script: excavationsite's meditation cube is gated by ModIsEnabled('nightmare')", () => {
  test("the same position spawns the cube in the plain game and never in Nightmare", () => {
    const { dir } = ensureModeOverlay(dataDir, "nightmare", { root: path.join(tmpRoot, "ov") });
    const csv = (d) => loadWangScriptsCsv(d);
    const spawnsCube = (d, x, y) => {
      const h = new WangLuaHost(d, "data/scripts/biomes/excavationsite.lua", 7, csv(d));
      h.call("spawn_meditation_cube", x, y);
      return h.scenes.length > 0;
    };
    let plain = 0, nm = 0;
    for (let i = 0; i < 400; i++) { plain += spawnsCube(dataDir, 1000 + 7 * i, 5000) ? 1 : 0; nm += spawnsCube(dir, 1000 + 7 * i, 5000) ? 1 : 0; }
    expect(plain).toBeGreaterThan(0); // Random(1, 100) > 96: ~4 %
    expect(nm).toBe(0);
  });
});
