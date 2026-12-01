// The wang spawn-scene lane (src/generator/lib/wang-scenes.mjs + world-gen's
// buildWangScenes / wangSceneAt): the art the game LoadPixelScene()s into the
// wang layers from the out_map's spawn colours (the blocked-out rooms — the
// "missing tiles" of layers 1-7 — and the structure pieces).

import { describe, test, expect, afterAll } from "vitest";
import {
  CHUNK, WORLD_CHUNKS_W, WORLD_CHUNKS_H, binAnchor, worldColorAt, wangSceneAt, wangSceneBgAt, rawAreaMap, ensureWorld,
} from "../../../generator/lib/world-gen.mjs";
import { biomeAtPixel } from "../../../generator/lib/biomes.mjs";
import { WangLuaHost, areaSceneCalls, sceneImageSpawnCalls, sceneTriggerCalls, loadWangScriptsCsv, INIT_COLOR, spawnCallOrigin, spawnLoopPx, raytracePlatforms } from "../../../generator/lib/wang-scenes.mjs";
import { worldHost } from "../../../generator/lib/entity-runtime.mjs";
import { loadBiomeExtras } from "../../../generator/lib/colorize.mjs";
import { seededPrng } from "../../../generator/lib/wang-js.mjs";
import { dataDir, hasNoitaData } from "../helpers/data.mjs";
import { releaseWorld } from "../helpers/world.mjs";
import { GEN_CACHE_DIR } from "../../../generator/server/gen-cache.mjs";
import path from "node:path";
import { readPng } from "../../../generator/lib/images.mjs";

const SEED = 78633191;
// a synthetic out_map: w×h black cells with the given trigger cells
const mkRaw = (w, h, cells) => {
  const rgb = Buffer.alloc(3 * w * h);
  for (const [i, j, c] of cells) {
    const p = 3 * (j * w + i);
    rgb[p] = (c >> 16) & 255; rgb[p + 1] = (c >> 8) & 255; rgb[p + 2] = c & 255;
  }
  return { w, h, attempt: 0, rgb };
};
const COALMINE_AREA = { key: "coalmine_34_14", area: { x1: 34, y1: 14 } }; // generator origin (−512, 0); spawn-call origin (−525, −13)
const OILTANK = 0xc35700; // coalmine.lua: RegisterSpawnFunction( 0xffC35700, "load_oiltank" )

describe.skipIf(!hasNoitaData)("wang spawn-scene lane — the Lua host (game data)", () => {
  const csv = hasNoitaData ? loadWangScriptsCsv(dataDir) : new Map();
  const host = () => new WangLuaHost(dataDir, "data/scripts/biomes/coalmine.lua", SEED, csv);

  test("the engine colour table = scripts/wang_scripts.csv (the room loaders)", () => {
    expect(csv.get(0xff0aff)).toBe("load_pixel_scene");
    expect(csv.get(0xff0080)).toBe("load_pixel_scene2");
    expect(csv.get(0xff0000)).toBe("spawn_small_enemies");
  });

  test("the biome script's RegisterSpawnFunction lines extend the table; the script loads clean", () => {
    const h = host();
    expect(h.errors).toEqual([]);
    expect(h.table.get(OILTANK)).toBe("load_oiltank");
    expect(h.table.get(0x969678)).toBe("load_structures");
    expect(h.table.get(0xff0aff)).toBe("load_pixel_scene"); // the engine default survives
  });

  test("count law 0/1/N: one call per trigger cell at (call origin + 10·cell); init colour skipped", () => {
    const h = host();
    expect(areaSceneCalls(h, COALMINE_AREA, mkRaw(8, 8, [])).calls).toBe(0);
    expect(areaSceneCalls(h, COALMINE_AREA, mkRaw(8, 8, [[2, 3, INIT_COLOR]])).calls).toBe(0);
    const one = areaSceneCalls(h, COALMINE_AREA, mkRaw(8, 8, [[2, 3, OILTANK]]));
    expect(one.calls).toBe(1);
    expect(one.scenes).toHaveLength(1);
    // game frame: 10·t − 5 − G (t = 1740 + 2, 716 + 3) = the game cell origin;
    // generator frame: the generator cell origin (zero offset from the trigger cell)
    expect(one.scenes[0]).toMatchObject({ fn: "load_oiltank", callX: -505, callY: 17, x: -512 + 20, y: 30 });
    const n = areaSceneCalls(h, COALMINE_AREA, mkRaw(64, 8, [[10, 1, OILTANK], [30, 1, OILTANK], [50, 1, OILTANK]]));
    expect(n.calls).toBe(3);
    expect(n.scenes.map((s) => s.x)).toEqual([-412, -212, -12]);
    expect(n.scenes.map((s) => s.callX)).toEqual([-425, -225, -25]);
  });

  test("C191 the spawn-record origin: 10·trunc(c·51.2) − 5 − G (G2 = 17920, G1 = 7168)", () => {
    expect(spawnCallOrigin(35, 14)).toEqual({ x: -5, y: -13 }); // 1792 exact / 716.8 → 716
    expect(spawnCallOrigin(34, 14)).toEqual({ x: -525, y: -13 }); // 1740.8 → 1740
    expect(spawnCallOrigin(36, 15)).toEqual({ x: 505, y: 507 }); // 1843.2 → 1843 / 768 exact
    // the old law ((c − 35)·512, (c − 14)·512) differs on every axis
    for (const [x1, y1] of [[34, 14], [35, 14], [36, 15]]) {
      const o = spawnCallOrigin(x1, y1);
      expect(o.x).not.toBe((x1 - 35) * 512);
      expect(o.y).not.toBe((y1 - 14) * 512);
    }
  });

  test("load_even_if_duplicate = false: the same scene at the same spot loads once", () => {
    const h = host();
    const r = areaSceneCalls(h, COALMINE_AREA, mkRaw(8, 8, [[2, 3, OILTANK]]));
    const again = areaSceneCalls(h, COALMINE_AREA, mkRaw(8, 8, [[2, 3, OILTANK]]));
    expect(r.scenes).toHaveLength(1);
    expect(again.calls).toBe(1);
    expect(again.scenes).toHaveLength(0);
  });

  test("the RNG law: load_oiltank's branch = SetRandomSeed(x, y); Random(1, 100) <= 50 (seededPrng)", () => {
    // fails under any other seeding/arity: the branch must track the port
    let tank = 0, pit = 0;
    for (let k = 0; k < 24; k++) {
      const h = host();
      const i = 3 + k, j = 5 + 2 * k;
      const r = areaSceneCalls(h, COALMINE_AREA, mkRaw(64, 64, [[i, j, OILTANK]]));
      const x = -525 + 10 * i, y = -13 + 10 * j; // the spawn-record frame (C191)
      const wantTank = seededPrng(SEED, x, y).random(1, 100) <= 50;
      const isTank = /oiltank_/.test(r.scenes[0].mat);
      expect(isTank).toBe(wantTank);
      if (isTank) tank++; else pit++;
    }
    expect(tank).toBeGreaterThan(0); // both arms exercised
    expect(pit).toBeGreaterThan(0);
  });

  test("colorize: every spawn colour of the biome = a trigger (air), the init colour excluded", () => {
    const vault = loadBiomeExtras(dataDir, "vault");
    expect(vault.spawnColors.has("be82a0")).toBe(true); // spawn_pipes_ver (vault.lua)
    expect(vault.spawnColors.has("ff0aff")).toBe(true); // load_pixel_scene (wang_scripts.csv)
    expect(vault.spawnColors.has("ffeedd")).toBe(false);
  });

  test("C191 ownership: a trigger cell fires only where own(u, v) says its loop px belongs to the area's biome (0/1/N + the skip path)", () => {
    const cells = [[10, 1, OILTANK], [30, 1, OILTANK], [50, 1, OILTANK]];
    const asked = [];
    const none = areaSceneCalls(host(), COALMINE_AREA, mkRaw(64, 8, cells), null, (u, v) => { asked.push([u, v]); return false; });
    expect(none.calls).toBe(0); // the skip path: no call, no scene
    expect(none.scenes).toHaveLength(0);
    // asked once per trigger cell (never per empty cell), at the collector's loop px: cell (i, j) of the area (x1 = 34, y1 = 14)
    // is the lattice cell (trunc(34·51.2) + i, trunc(14·51.2) + j) = (1740 + i, 716 + j)
    expect(asked).toEqual(cells.map(([i, j]) => { const q = spawnLoopPx(1740 + i, 716 + j); return [q.u, q.v]; }));
    // N of 3: only the middle cell is owned
    const mid = areaSceneCalls(host(), COALMINE_AREA, mkRaw(64, 8, cells), null, (u) => u === spawnLoopPx(1770, 716).u);
    expect(mid.calls).toBe(1);
    expect(mid.scenes.map((x) => x.callX)).toEqual([-225]);
    // no predicate (the bare unit rects): every cell fires
    expect(areaSceneCalls(host(), COALMINE_AREA, mkRaw(64, 8, cells)).calls).toBe(3);
  });

  // The scene biome check (ISSUES I72, D-level): a scene loaded with skip_biome_checks = false (C182, the LoadPixelScene signature's 6th arg;
  // director_helpers.lua load_random_pixel_scene passes false) places no spawn px on another biome's ground. User report (127, 1080): the Mines'
  // spell shop (coalmine/shop.png, 260 x 130) loaded at the Mines' bottom row hung its 5 shop-item px over the first Holy Mountain's chunk row.
  const TRAPWAND = 0x50fafa; // coalmine.lua: RegisterSpawnFunction( 0xff50fafa, "spawn_trapwand" ): ALWAYS one EntityLoad at the px
  const LOAD_ALTAR = 0x55af4b; // coalmine.lua: load_altar -> LoadPixelScene( altar.png, …, "", true ): skip_biome_checks = true
  // a scene image with trap-wand trigger px at the given columns of row 3
  const trapScene = (w, cols) => {
    const img = { width: w, height: 6, data: new Uint8Array(w * 6 * 4) };
    for (const i of cols) img.data.set([0x50, 0xfa, 0xfa, 255], 4 * (3 * w + i));
    return img;
  };

  test("LoadPixelScene records skip_biome_checks (the 6th arg): load_random_pixel_scene's scenes pass false, load_altar's passes true", () => {
    const r = areaSceneCalls(host(), COALMINE_AREA, mkRaw(8, 8, [[2, 3, OILTANK]]));
    expect(r.scenes).toHaveLength(1);
    expect(r.scenes[0].skipBiome).toBe(false);
    const a = areaSceneCalls(host(), COALMINE_AREA, mkRaw(8, 8, [[2, 3, LOAD_ALTAR]]));
    expect(a.scenes).toHaveLength(1);
    expect(a.scenes[0].skipBiome).toBe(true);
  });

  test("sceneTriggerCalls' biome check: asked once per trigger px at its game-frame position; 0/1/N spawn px survive; a skip_biome_checks scene is never asked; no gate = every px fires", () => {
    const img = trapScene(40, [2, 12, 22, 32]);
    const scene = { mat: "shop", callX: 1000, callY: 2000, skipBiome: false };
    const run = (sc, gate) => { const h = host(); sceneTriggerCalls(h, [sc], () => img, 0, gate); return h.entities.map((e) => [e.x, e.y]); };
    const at = (i) => [1000 + i, 2003];
    expect(run(scene, null)).toEqual([2, 12, 22, 32].map(at)); // no predicate: every trigger px fires
    const asked = [];
    expect(run(scene, (x, y) => { asked.push([x, y]); return false; })).toEqual([]); // the skip path: no call at all
    expect(asked).toEqual([2, 12, 22, 32].map(at)); // once per trigger px (never per empty px), game frame
    expect(run(scene, (x) => x === 1012)).toEqual([at(12)]); // N of 4: only the px on the loading biome's ground
    expect(run(scene, (x) => x < 1020)).toEqual([at(2), at(12)]);
    const skip = [];
    expect(run({ ...scene, skipBiome: true }, (x, y) => { skip.push([x, y]); return false; })).toEqual([2, 12, 22, 32].map(at)); // skip_biome_checks = true: the gate is not consulted
    expect(skip).toEqual([]);
  });

  test("areaSceneCalls hands the scene biome check to the px of the scenes its cells loaded (and not to its own cells: `own` keeps that)", () => {
    // the loaded scene's art = trap-wand px at columns 2 / 12 of row 3; an oiltank cell loads it through load_random_pixel_scene (skip = false)
    const img = trapScene(40, [2, 12]);
    const asked = [];
    const h = host();
    const r = areaSceneCalls(h, COALMINE_AREA, mkRaw(8, 8, [[2, 3, OILTANK]]), () => img, null, (x, y) => { asked.push([x, y]); return x === asked[0][0]; });
    expect(r.scenes).toHaveLength(1);
    const org = { x: r.scenes[0].callX, y: r.scenes[0].callY };
    expect(asked).toEqual([[org.x + 2, org.y + 3], [org.x + 12, org.y + 3]]);
    expect(r.entities.map((e) => [e.x, e.y])).toEqual([[org.x + 2, org.y + 3]]); // the second px lies on another biome: it spawns nothing
  });
});

// The spawn collector 0x909370 (C191) walks the rect in steps of 10 from each chunk's origin and resolves GetBiomeAt AT THAT PX:
// the px a lattice cell is read at is 512·b + 10·k, not the cell's record corner (10·g − 5 − G).
describe("C191 the collector's loop px (no data)", () => {
  test("a run of cells starts at each chunk origin: the 52nd cell of a chunk is read at the NEXT chunk's origin", () => {
    expect(spawnLoopPx(1792, 716)).toEqual({ u: 17920, v: 7168 }); // chunk (35, 14): its first cell
    expect(spawnLoopPx(1842, 716).u).toBe(18420); // trunc(51.2·36 + 0.05) = 1843 > 1842 -> still chunk 35, k = 50
    expect(spawnLoopPx(1843, 716).u).toBe(18432); // = 512·36: the old cell-corner arithmetic (10·g) says 18430
    expect(spawnLoopPx(1843, 716).u).not.toBe(10 * 1843);
  });
  test("the loop px reads back its own lattice cell (trunc((u + 0.5) / 10)), strictly increasing, and the axes share one law", () => {
    let prev = -1;
    for (let g = 0; g < 4200; g++) {
      const { u, v } = spawnLoopPx(g, g);
      expect(Math.trunc((u + 0.5) / 10)).toBe(g);
      expect(u % 512).toBeLessThanOrEqual(510); // k <= 51
      expect(u).toBeGreaterThan(prev);
      expect(v).toBe(u);
      prev = u;
    }
  });
});

// The wang bounding rect of a biome's chunks also holds cells whose px belong to a NEIGHBOUR biome; the engine reads the
// spawn index from the image of the biome resolved at the px, so those cells never fire. Before: every cell of the rect
// fired — about a quarter of the wang entities sat on another biome's px (wands / potions inside dense sandcave rock with
// no altar: the sandcave altar at (14245, 4688) was fired by the `fun` area). METER-CLASS: E1 (count law).
describe.skipIf(!hasNoitaData)("wang spawn lane — biome ownership of the recorded entities (capture seed, C191)", () => {
  let world = null;
  afterAll(() => { releaseWorld(world); world = null; });
  const load = async () => {
    if (!world) {
      world = ensureWorld(SEED, dataDir, { cacheDir: GEN_CACHE_DIR, spawnOnly: true });
      await world.ready;
    }
    return world;
  };
  test("no area's entity sits on a px another biome owns (<= 2 % at the record corner; the old lane: ~25 %), none of them the sandcave phantom", async () => {
    const w = await load();
    const defOf = new Map(w.areas.map((a) => [a.key, a.def]));
    let n = 0, foreign = 0;
    for (const a of w.wangSceneLog) for (const e of a.entities ?? []) {
      n++;
      if (biomeAtPixel(w.config, e.x + w.config.originX * CHUNK, e.y + 14 * CHUNK) !== defOf.get(a.key)) foreign++;
    }
    expect(n).toBeGreaterThan(15000);
    expect(foreign / n).toBeLessThan(0.02);
    const fun = w.wangSceneLog.find((a) => a.key === "fun_59_16");
    expect(fun.entities.some((e) => e.x === 14245 && e.y === 4688)).toBe(false);
  }, 120000);
});

// The entity recorder (EntityLoad / EntityLoadCameraBound): the spawn overlay's
// input. METER-CLASS: E1 count laws (0/1/N + the skip path).
describe.skipIf(!hasNoitaData)("wang spawn lane — recorded entity spawns (real biome Lua)", () => {
  const csv = hasNoitaData ? loadWangScriptsCsv(dataDir) : new Map();
  const host = () => new WangLuaHost(dataDir, "data/scripts/biomes/coalmine.lua", SEED, csv);
  const HEART_CELL = 0x78ffff, WANDS_CELL = 0x50a0f0;

  test("0 trigger cells => no entities; the init colour records nothing", () => {
    const h = host();
    areaSceneCalls(h, COALMINE_AREA, mkRaw(8, 8, [[1, 1, INIT_COLOR]]));
    expect(h.entities).toEqual([]);
  });

  test("0xffeedd is init everywhere but the sky temples' script, which registers it as spawn_boss: that px IS the Kivi boss's trigger (0/1/N + the skip path)", () => {
    const sky = () => new WangLuaHost(dataDir, "data/biome_impl/static_tile/temples_common.lua", SEED, csv);
    const SKY_AREA = { key: "boss_sky_48_4", area: { x1: 48, y1: 4 } };
    expect(sky().table.get(INIT_COLOR)).toBe("spawn_boss"); // temples_common.lua: RegisterSpawnFunction( 0xffffeedd, "spawn_boss" )
    const chamber = () => new WangLuaHost(dataDir, "data/scripts/biomes/snowcastle_hourglass_chamber.lua", SEED, csv);
    expect(chamber().table.get(INIT_COLOR)).toBe("init"); // RegisterSpawnFunction( 0xffffeedd, "init" ): the per-chunk init (every biome that has one)
    expect(host().table.get(INIT_COLOR)).toBeUndefined(); // coalmine.lua registers none: no function at all
    const none = sky();
    expect(areaSceneCalls(none, SKY_AREA, mkRaw(8, 8, [])).calls).toBe(0);
    expect(none.entities).toEqual([]);
    const one = sky();
    expect(areaSceneCalls(one, SKY_AREA, mkRaw(8, 8, [[2, 3, INIT_COLOR]])).calls).toBe(1);
    expect(one.entities.map((e) => e.path)).toEqual(["data/entities/animals/boss_sky/boss_sky.xml"]);
    const many = sky();
    expect(areaSceneCalls(many, SKY_AREA, mkRaw(8, 8, [[1, 1, INIT_COLOR], [5, 6, INIT_COLOR]])).calls).toBe(2);
    expect(many.entities.length).toBe(2);
    const init = chamber(); // an out_map of a biome whose 0xffeedd is init: skipped (the per-chunk init lane runs it), as is one with no function at all
    expect(areaSceneCalls(init, COALMINE_AREA, mkRaw(8, 8, [[2, 3, INIT_COLOR]])).calls).toBe(0);
    expect(areaSceneCalls(host(), COALMINE_AREA, mkRaw(8, 8, [[2, 3, INIT_COLOR]])).calls).toBe(0);
    expect(init.entities).toEqual([]);
  });

  test("spawn_heart = the real Lua: only heart / chest / mimic paths, at the call position, sparse (0/1/N)", () => {
    const h = host();
    const cells = [];
    for (let j = 0; j < 20; j++) for (let i = 0; i < 20; i++) cells.push([i, j, HEART_CELL]);
    const r = areaSceneCalls(h, COALMINE_AREA, mkRaw(20, 20, cells));
    expect(r.calls).toBe(400);
    expect(r.entities.length).toBeGreaterThan(0);
    expect(r.entities.length).toBeLessThan(400); // r <= 0.3 spawns nothing
    const org = spawnCallOrigin(34, 14);
    for (const e of r.entities) {
      expect(e.path).toMatch(/pickup\/(heart|chest_random|chest_random_super|chest_leggy)\.xml$|chest_mimic\.xml$/);
      expect((e.x - org.x) % 10).toBe(0);
      expect((e.y - org.y) % 10).toBe(0);
    }
    const hearts = r.entities.filter((e) => /heart\.xml$/.test(e.path)).length;
    expect(hearts / 400).toBeGreaterThan(0.2); // P(r > 0.7) = 0.3
    expect(hearts / 400).toBeLessThan(0.4);
  });

  test("a placed wand_altar scene triggers spawn_wands at its 0x50a0f0 px; a scene without the px triggers nothing", () => {
    const h = host();
    const altar = { width: 20, height: 30, data: new Uint8Array(20 * 30 * 4) };
    const q = 4 * (3 * 20 + 10);
    altar.data.set([0x50, 0xa0, 0xf0, 255], q);
    const empty = { width: 20, height: 30, data: new Uint8Array(20 * 30 * 4) };
    const read = (img) => () => img;
    const scenes = [];
    for (let k = 0; k < 60; k++) scenes.push({ mat: "altar", callX: 1000 + 40 * k, callY: 2000 });
    sceneTriggerCalls(h, scenes, read(empty));
    expect(h.entities).toEqual([]);
    sceneTriggerCalls(h, scenes, read(altar));
    expect(h.entities.length).toBeGreaterThan(0);
    for (const e of h.entities) {
      expect(e.fn).toBe("spawn_wands");
      expect(e.path).toMatch(/items\/(wands\/level_01\/)?wand/);
      // spawn(g_items, x-5, y, 0, 0) -> entity_load_camera_bound(v, (x-5)+5, y+5): trigger px (10, 3) + the (5, 5) offset
      expect(e.y).toBe(2003 + 5);
      expect((e.x - 1010) % 40).toBe(0);
    }
  });
});

describe("wang spawn-scene lane — worldColorAt precedence (injected world, no data)", () => {
  const mkWorld = () => {
    const rgb = Buffer.alloc(3 * 4 * 4); // 4×4 cells, all black (bin air)
    for (let p = 0; p < rgb.length; p += 3) { rgb[p] = 70; rgb[p + 1] = 65; rgb[p + 2] = 40; } // soil
    const world = {
      grid: new Int16Array(WORLD_CHUNKS_W * WORLD_CHUNKS_H).fill(-1),
      errors: new Map(), templates: new Map(), maps: new Map(), ready: Promise.resolve(),
    };
    world.grid[62 * WORLD_CHUNKS_W + 35] = 0;
    world.areas = [{ key: "a", def: {}, area: { x1: 35, y1: 14 }, w: 4, h: 4 }];
    world.maps.set("a", { w: 4, h: 4, attempt: 0, rgb });
    return world;
  };
  const sceneBuf = (fill) => new Uint8Array(CHUNK * CHUNK * 3).fill(fill);

  test("a scene px beats the wang bin; an unset (9) scene px falls through to the bin", () => {
    const w = mkWorld();
    const { x: AX, y: AY } = binAnchor(w.areas[0]); // the scene buffers ride the bin frame (C192)
    const buf = sceneBuf(9);
    buf.set([200, 10, 10], 3 * (5 * CHUNK + 5)); // generator px (35·512+5, 62·512+5)
    w.wangScenes = new Map([["35,62", buf]]);
    expect(wangSceneAt(w, 35 * CHUNK + 5, 62 * CHUNK + 5)).toEqual([200, 10, 10]);
    expect(worldColorAt(w, 35 * CHUNK + 5 - AX, 62 * CHUNK + 5 - AY)).toEqual([200, 10, 10]);
    expect(worldColorAt(w, 35 * CHUNK + 6 - AX, 62 * CHUNK + 5 - AY)).toEqual([70, 65, 40]);
    delete w.wangScenes; // no lane = the old law
    expect(worldColorAt(w, 35 * CHUNK + 5 - AX, 62 * CHUNK + 5 - AY)).toEqual([70, 65, 40]);
  });

  test("a scene's background_file paints the bin AIR cells only", () => {
    const w = mkWorld();
    const { x: AX, y: AY } = binAnchor(w.areas[0]);
    const m = w.maps.get("a").rgb;
    m[0] = 13; m[1] = 14; m[2] = 18; // cell (0,0) = bin air (airDark)
    w.wangScenes = new Map([["bg", new Map([["35,62", sceneBuf(33)]])]]);
    expect(wangSceneBgAt(w, 35 * CHUNK, 62 * CHUNK)).toEqual([33, 33, 33]);
    expect(worldColorAt(w, 35 * CHUNK + 2 - AX, 62 * CHUNK + 2 - AY)).toEqual([33, 33, 33]); // air cell
    expect(worldColorAt(w, 35 * CHUNK + 12 - AX, 62 * CHUNK + 2 - AY)).toEqual([70, 65, 40]); // soil cell
  });
});

describe("C194 RaytracePlatforms — the tracer 0x66bfb0 law (no data)", () => {
  test("miss: out = p2 (the walk ends without a blocking cell)", () => {
    expect(raytracePlatforms(10, 5, -90, 5, () => false)).toEqual([false, -90, 5]);
  });
  test("hit: out = the last position whose cell passed; only NEW integer cells are tested", () => {
    const seen = [];
    const r = raytracePlatforms(10, 5, -90, 5, (x, y) => { seen.push(x); return x <= -20; });
    expect(r).toEqual([true, -19, 5]);
    expect(seen[0]).toBe(9); // p1's own cell is never tested
    expect(new Set(seen).size).toBe(seen.length); // each cell once (trunc toward zero merges −0.x into 0)
  });
  test("the first new cell blocks: out = p1", () => {
    expect(raytracePlatforms(10, 5, 110, 5, (x) => x >= 11)).toEqual([true, 10, 5]);
  });
  test("zero length: out = p1, hit = blocks(trunc p2)", () => {
    expect(raytracePlatforms(3.7, 3.2, 3.7, 3.2, () => true)).toEqual([true, Math.fround(3.7), Math.fround(3.2)]);
    expect(raytracePlatforms(3, 3, 3, 3, () => false)).toEqual([false, 3, 3]);
  });
  test("the 2^20 distance cap: a 2000-px ray ends after 1024 steps (miss, out = p2)", () => {
    let n = 0;
    expect(raytracePlatforms(0, 0, 0, 2000, () => { n++; return false; })).toEqual([false, 0, 2000]);
    expect(n).toBe(1024);
  });
});

// b:jtgg: the phantom-heart report's area, replayed. The spawn_heart LAW (data/scripts/
// biome_scripts.lua:144-181: ONE ProceduralRandom(x, y) draw per trigger cell — r > 0.7 heart /
// r > 0.3 chest / else nothing) IS the game's own Lua in our lane; the verdicts below are its
// exact per-cell output on the real area (verified against the frozen oracle dumps on seeds
// 78633191/92/93 this session: every matched pair agrees in class, record x = the real entity x).
// The reported phantom at (1535,2197) is a FILL defect — the wang tile-variant pick decides
// whether a 78ffff pixel exists at all (VERIFIED.md's small-variant-pool residual) — not this lane.
describe.skipIf(!hasNoitaData)("spawn_heart per-cell verdicts — the b:jtgg bug area (seed 1395494389)", () => {
  let world = null;
  afterAll(() => { releaseWorld(world); world = null; });
  const load = async () => {
    if (!world) {
      world = await import("../../../generator/lib/world-gen.mjs").then((m) => m.ensureWorld(1395494389, dataDir, { cacheDir: GEN_CACHE_DIR, onProgress: () => {} }));
      await world.ready;
    }
    return world;
  };
  test("excavationsite_31_17: 8 heart trigger cells -> 4 hearts / 3 chests / 1 NOTHING (the skip path runs)", async () => {
    const w = await load();
    const a = w.areas.find((x) => x.key === "excavationsite_31_17");
    const raw = rawAreaMap(w, a);
    let heartCells = 0;
    for (let j = 0; j < raw.h; j++) for (let i = 0; i < raw.w; i++) {
      const p = 3 * (j * raw.w + i);
      if (raw.rgb[p] === 0x78 && raw.rgb[p + 1] === 0xff && raw.rgb[p + 2] === 0xff) heartCells++;
    }
    expect(heartCells).toBe(8);
    const host = worldHost(w, { script: a.def.luaScript, table: loadWangScriptsCsv(dataDir), flags: w.flags });
    const readSceneImage = (rel) => { try { return readPng(path.join(dataDir, rel.replace(/^data\//, ""))); } catch { return null; } };
    const r = areaSceneCalls(host, a, raw, readSceneImage);
    const lane = r.entities.filter((e) => e.fn === "spawn_heart");
    expect(lane.filter((e) => /pickup\/heart\.xml$/.test(e.path)).map((e) => `${e.x},${e.y}`).sort())
      .toEqual(["-1655,1847", "1355,2317", "1535,2197", "1545,1847"]); // the reported cell is among them (the law says heart there)
    expect(lane.filter((e) => /chest/.test(e.path)).map((e) => `${e.x},${e.y}`).sort())
      .toEqual(["-1765,2257", "-665,2397", "205,2397"]);
    expect(lane.length).toBe(7); // the 8th cell (955,1917) drew r <= 0.3 -> nothing spawns there
  });
});

describe.skipIf(!hasNoitaData)("sceneImageSpawnCalls scans the scenes a trigger px placed (the Water Cave: random_layout -> watercave_layout_N -> its Heart and Full Health Regeneration px)", () => {
  const csv = hasNoitaData ? loadWangScriptsCsv(dataDir) : new Map();
  const readImage = (rel) => { try { return readPng(path.join(dataDir, rel.replace(/^data\//, ""))); } catch { return null; } };
  const run = (seed) => {
    const h = new WangLuaHost(dataDir, "data/scripts/biomes/watercave.lua", seed, csv);
    const calls = sceneImageSpawnCalls(dataDir, [{ file: "data/biome_impl/spliced/watercave.png", x: -2048, y: 0 }], () => h, readImage);
    return { h, calls };
  };
  test("0/1/N: the spliced scene has ONE random_layout px at (-2048, 515); the layout it loads has one heart px and one heart_fullhp px; the returned calls stay the layout alone (the render lane's blit list)", () => {
    const { h, calls } = run(SEED);
    expect(h.errors).toEqual([]);
    expect(calls.map((c) => [c.fn, c.x, c.y, c.mat.split("/").pop()])).toEqual([["random_layout", -2048, 515, "watercave_layout_5.png"]]);
    expect(h.entities.map((e) => [e.path.split("/").pop(), e.fn, e.x, e.y])).toEqual([["heart.xml", "spawn_items", -1864, 611], ["heart_fullhp.xml", "spawn_props", -1906, 901]]);
    expect(h.scenes.length).toBe(1); // nothing nested leaked into the scene list
  });
  test("the layout is the seed's: another seed picks another watercave_layout_N, with its own heart / regeneration positions", () => {
    const seen = new Set();
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const { h, calls } = run(seed);
      seen.add(calls[0].mat);
      expect(h.entities.filter((e) => /heart\.xml$/.test(e.path)).length).toBe(1);
      expect(h.entities.filter((e) => /heart_fullhp\.xml$/.test(e.path)).length).toBe(1);
    }
    expect(seen.size).toBeGreaterThan(1);
  });
});

describe("sceneImageSpawnCalls: a trigger px in a biome that lacks the function falls back to the scene origin's biome Lua (ISSUES A35 / I75, D-level)", () => {
  const COLOR = 0x123456;
  // a 3x1 scene image at world (100, 200): px 0 = transparent, px 1 = the trigger colour, px 2 = INIT_COLOR (never a trigger)
  const img = { width: 3, height: 1, data: Uint8Array.from([0, 0, 0, 0,  0x12, 0x34, 0x56, 255,  0xff, 0xee, 0xdd, 255]) };
  const mkHost = (name, label) => ({ table: new Map(name ? [[COLOR, name]] : []), scenes: [], calls: [], call(fn, x, y) { this.calls.push([fn, x, y, label]); this.scenes.push({ fn, x, y, label }); } });
  const run = (hostAt) => sceneImageSpawnCalls("/data", [{ file: "scene.png", x: 100, y: 200 }], hostAt, () => img);

  test("0: the biome under the trigger px has the function -> it runs there, the origin is not asked", () => {
    const here = mkHost("spawn_it", "here"), origin = mkHost("spawn_origin", "origin");
    const out = run((x) => (x === 101 ? here : origin));
    expect(here.calls).toEqual([["spawn_it", 101, 200, "here"]]);
    expect(origin.calls).toEqual([]);
    expect(out).toEqual([{ fn: "spawn_it", x: 101, y: 200, label: "here" }]);
  });
  test("1: the biome under the px lacks the function (a solid_wall chunk) -> the scene ORIGIN's biome Lua runs it, at the px's position", () => {
    const wall = mkHost(null, "wall"), origin = mkHost("spawn_forge", "origin");
    const out = run((x) => (x === 101 ? wall : origin));
    expect(wall.calls).toEqual([]);
    expect(origin.calls).toEqual([["spawn_forge", 101, 200, "origin"]]);
    expect(out).toEqual([{ fn: "spawn_forge", x: 101, y: 200, label: "origin" }]);
  });
  test("N / skip: neither biome knows the colour -> no call; no host at all (outside the map) -> no call; INIT_COLOR and transparent px never trigger", () => {
    const wall = mkHost(null, "wall"), origin = mkHost(null, "origin");
    expect(run((x) => (x === 101 ? wall : origin))).toEqual([]);
    expect(run(() => null)).toEqual([]);
    expect(wall.calls.length + origin.calls.length).toBe(0);
  });
  test("a scene whose image is missing is skipped (readImage -> null)", () => {
    expect(sceneImageSpawnCalls("/data", [{ file: "gone.png", x: 0, y: 0 }], () => mkHost("x"), () => null)).toEqual([]);
  });
});
