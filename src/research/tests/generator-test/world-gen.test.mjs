// world-gen.mjs contracts: virtual canvas, area/chunk mapping, seralized
// per-area cache format, chunk sampling. Requires extracted data for full
// world loads; worldColorAt runs against an injected world (no data).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { describe, test, expect, afterAll } from "vitest";
import {
  CHUNK, WORLD_CHUNKS_W, WORLD_CHUNKS_H, SKY_ROWS, WORLD_W, WORLD_H,
  loadWangWorld, worldColorAt, ensureWorld, areaKey, L3_ANCHOR, binAnchor,
} from "../../../generator/lib/world-gen.mjs";
import { blitBackdrop } from "../../../generator/lib/template-render.mjs";
import { writePng } from "../../../generator/lib/images.mjs";
import { dataDir, hasNoitaData, CAPTURE_SEED, repoRoot } from "../helpers/data.mjs";
import { biomeByName } from "../helpers/golden.mjs";
import { releaseWorld } from "../helpers/world.mjs";
import { GEN_CACHE_DIR } from "../../../generator/server/gen-cache.mjs";

// One in-process world per file (memory law): several ensureWorld() builds in
// the singleFork worker plus child-process probes OOM the battery. Every
// in-process test shares this world; only probes that need module-load env
// flags (SURFACE_V3=1) spawn a child, and they run before the shared world
// exists (that describe sits above the cached-generation describe).
const SHARED_CACHE_DIR = GEN_CACHE_DIR;
let _sharedWorld = null;
const sharedWorld = async () => {
  _sharedWorld ??= ensureWorld(CAPTURE_SEED, dataDir, { cacheDir: SHARED_CACHE_DIR, onProgress: () => {} });
  await _sharedWorld.ready;
  return _sharedWorld;
};
afterAll(() => { releaseWorld(_sharedWorld); _sharedWorld = null; });

describe("canvas constants (VERIFIED.md / src/research/ISSUES.md verified extensions)", () => {
  test("chunk = 512 world px; world = 71x144 chunks + 48 sky rows", () => {
    expect(CHUNK).toBe(512);
    expect(SKY_ROWS).toBe(48);
    expect(WORLD_W).toBe(36352);
    expect(WORLD_H).toBe(73728);
  });
});

describe("worldColorAt — injected world (no data needed)", () => {
  const mkWorld = () => {
    const rgb = Buffer.alloc(3 * 2 * 2);
    rgb[0] = 1; rgb[1] = 2; rgb[2] = 3;          // cell (0,0)
    rgb[3] = 4; rgb[4] = 5; rgb[5] = 6;          // cell (1,0)
    rgb[6] = 7; rgb[7] = 8; rgb[8] = 9;          // cell (0,1)
    rgb[9] = 10; rgb[10] = 11; rgb[11] = 12;     // cell (1,1)
    const world = {
      grid: new Int16Array(WORLD_CHUNKS_W * WORLD_CHUNKS_H).fill(-1),
      errors: new Map(),
      templates: new Map(),
      maps: new Map(),
      ready: Promise.resolve(),
    };
    const area = { key: "coalmine_29_14", def: {}, area: { x1: 35, y1: 14 }, w: 2, h: 2, worldX: 0, worldY: 0 };
    world.grid[62 * WORLD_CHUNKS_W + 35] = 0; // canvas ty 62 = biome ty 14
    world.areas = [area];
    world.maps.set("coalmine_29_14", { w: 2, h: 2, attempt: 0, rgb });
    return world;
  };

  test("canvas constants (C78, A17 d1k): the generator lanes read at the display px — L3_ANCHOR = (0, 0) (old: (+11, +12))", () => {
    expect(L3_ANCHOR).toEqual({ x: 0, y: 0 });
  });

  test("C192 the bin anchor per area: +5 + 10·frac(c·51.2) on each axis (dig #222)", () => {
    expect(binAnchor({ area: { x1: 35, y1: 14 } })).toEqual({ x: 5, y: 13 }); // 1792 exact / 716.8
    expect(binAnchor({ area: { x1: 34, y1: 15 } })).toEqual({ x: 13, y: 5 }); // 1740.8 / 768 exact
    expect(binAnchor({ area: { x1: 36, y1: 17 } })).toEqual({ x: 7, y: 9 }); // 1843.2 / 870.4
  });

  test("samples the area map with 1 atlas px = 10 world px scale (the C192 per-area anchor)", () => {
    const w = mkWorld();
    const { x: AX, y: AY } = binAnchor(w.areas[0]); // (5, 13)
    // back-shifted display: display origin − anchor samples content exactly at
    // the area's world origin: biome (35,14) -> canvas (35, 62) -> world (17920, 31744)
    expect(worldColorAt(w, 35 * CHUNK - AX, 62 * CHUNK - AY)).toEqual([1, 2, 3]);
    expect(worldColorAt(w, 35 * CHUNK + 15 - AX, 62 * CHUNK + 5 - AY)).toEqual([4, 5, 6]); // cell x=1
    expect(worldColorAt(w, 35 * CHUNK + 5 - AX, 62 * CHUNK + 15 - AY)).toEqual([7, 8, 9]); // cell y=1
    // unshifted display reads content 5/13 px further = atlas cell (0,1)
    expect(worldColorAt(w, 35 * CHUNK, 62 * CHUNK)).toEqual([7, 8, 9]);
  });

  test("returns null outside the canvas", () => {
    const w = mkWorld();
    expect(worldColorAt(w, -1, 0)).toBeNull();
    expect(worldColorAt(w, 0, WORLD_H)).toBeNull();
    expect(worldColorAt(w, WORLD_W, 0)).toBeNull();
    // display in bounds but the anchor pushes the sample past the canvas:
    // right 11 px / bottom 12 px strips render as background (C78)
    expect(worldColorAt(w, WORLD_W - 1, WORLD_H - 1)).toBeNull();
  });

  test("outside the loaded area's map -> template overlay (9 = unset) or null", () => {
    const w = mkWorld();
    expect(worldColorAt(w, 0, 0)).toBeNull(); // grid -1, no template
    w.templates.set("0,0", new Uint8Array(CHUNK * CHUNK * 3).fill(9)); // all 9 = unset
    expect(worldColorAt(w, 40, 100)).toBeNull();
    const buf = new Uint8Array(CHUNK * CHUNK * 3).fill(9);
    const o = 3 * (100 * CHUNK + 40);
    buf[o] = 120; buf[o + 1] = 121; buf[o + 2] = 122;
    w.templates.set("0,0", buf);
    // C145: the template lane reads at the display frame — cell (40,100) of
    // chunk "0,0" shows at display (40,100), not at the generator-local
    // (−11,−12) offset.
    expect(worldColorAt(w, 40, 100)).toEqual([120, 121, 122]);
    expect(worldColorAt(w, 40 - 11, 100 - 12)).toBeNull(); // old-law coord: local (29,88) = unset
  });

  test("C145 frame law (dig #170): the template lane reads at the DISPLAY frame in both branches", () => {
    const w = mkWorld();
    // underground branch: chunk "40,62" = the game-frame origin (0,0) via
    // setWorldPx's +35/+62 map; art pixel (0,0) writes local (0,0).
    const buf = new Uint8Array(CHUNK * CHUNK * 3).fill(9);
    buf[0] = 10; buf[1] = 20; buf[2] = 30; // art (0,0)
    w.templates.set("40,62", buf);
    expect(worldColorAt(w, 40 * CHUNK, 62 * CHUNK)).toEqual([10, 20, 30]);
    // a generator-local read would sample local (11,12)
    const buf11 = new Uint8Array(CHUNK * CHUNK * 3).fill(9);
    const o11 = 3 * (12 * CHUNK + 11);
    buf11[o11] = 77; buf11[o11 + 1] = 78; buf11[o11 + 2] = 79;
    w.templates.set("40,62", buf11);
    expect(worldColorAt(w, 40 * CHUNK, 62 * CHUNK)).toBeNull(); // old law: [77, 78, 79]
    // sky branch (ty < 62): art pixel (7,5) of chunk "0,10"
    const sky = new Uint8Array(CHUNK * CHUNK * 3).fill(9);
    const os = 3 * (5 * CHUNK + 7);
    sky[os] = 55; sky[os + 1] = 56; sky[os + 2] = 57;
    w.templates.set("0,10", sky);
    expect(worldColorAt(w, 7, 10 * CHUNK + 5)).toEqual([55, 56, 57]); // old law: local (18,17) = 9 -> null
  });

  // I49: worldColorAt arm-order pins. Each test names whether it survives the
  // obs-1 fix or is revised with it.
  test("scene art beats the bin material px; an unset template px keeps the bin's raw rgb (revised 2026-11-18: LoadPixelScene writes over the wang fill)", () => {
    const w = mkWorld();
    const buf = new Uint8Array(CHUNK * CHUNK * 3).fill(9);
    buf[0] = 77; buf[1] = 78; buf[2] = 79; // template sentinel at display local (0,0)
    w.templates.set("35,62", buf);
    // display (35*512, 62*512) -> generator (+5,+13) (C192) = atlas cell (0,1) = [7,8,9]
    // (non-airDark ⇒ the wang terrain). The scene art precedes the bin lane
    // (the hall staircase into the coalmine row; the old I49-era order —
    // bins first — returned [7,8,9] here): the sentinel surfaces.
    expect(worldColorAt(w, 35 * CHUNK, 62 * CHUNK)).toEqual([77, 78, 79]);
    // the next px is unset (9,9,9) in the template: the bin lane serves it
    expect(worldColorAt(w, 35 * CHUNK + 1, 62 * CHUNK)).toEqual([7, 8, 9]);
  });

  test("bin airDark px with no backdrop source (no def.filename, then no dataDir) leaks the raw rgb (I49 pre-fix pin, the bd-null arm)", () => {
    const w = mkWorld();
    const m = w.maps.get("coalmine_29_14");
    m.rgb[0] = 13; m.rgb[1] = 14; m.rgb[2] = 18; // atlas cell (0,0) = the airDark family
    const an = binAnchor(w.areas[0]);
    const at = () => worldColorAt(w, 35 * CHUNK - an.x, 62 * CHUNK - an.y);
    // guard 1: no declared bg filename -> biomeBackdrop null (world-gen.mjs:22)
    expect(at()).toEqual([13, 14, 18]);
    // guard 2: filename declared but world.dataDir unset -> still null
    w.areas[0].def = { filename: "data/biomes/coalmine.xml" };
    expect(at()).toEqual([13, 14, 18]);
  });

  test("fg template art beats the noise lane (order: bin material -> template -> noise; survives)", () => {
    const w = mkWorld();
    // canvas chunk (36,63) has no area on the grid (only (35,62) is set)
    const buf = new Uint8Array(CHUNK * CHUNK * 3).fill(9);
    const o = 3 * (5 * CHUNK + 7);
    buf[o] = 44; buf[o + 1] = 45; buf[o + 2] = 46;
    w.templates.set("36,63", buf);
    w.noiseSolidAt = () => 1; // the noise lane would claim the cell if consulted first
    w.noiseMatAt = () => null;
    expect(worldColorAt(w, 36 * CHUNK + 7, 63 * CHUNK + 5)).toEqual([44, 45, 46]);
  });

  test("noise-air routing (dig #177 C151 sky law / C109 per-area bg): generator row 62 -> skyAt, row 63 -> bgImageAt", () => {
    const w = mkWorld();
    w.noiseSolidAt = () => 0; // everything air
    w.noiseMatAt = () => null;
    w.skyAt = () => [90, 90, 90];
    w.bgImageAt = () => [70, 70, 70];
    // wy = row*512 − 12 puts the generator row exactly at the row edge
    expect(worldColorAt(w, 39 * CHUNK, 62 * CHUNK - L3_ANCHOR.y)).toEqual([90, 90, 90]);
    expect(worldColorAt(w, 39 * CHUNK, 63 * CHUNK - L3_ANCHOR.y)).toEqual([70, 70, 70]);
  });

  // C184 backdrop clip law (0x72c180): a row-62 air cell renders the backdrop
  // at world y >= the biome's background_image_height (default 225.0f) and
  // the sky above it; a limit-off biome renders the backdrop at every height;
  // the limit_y edge sprite fills [height − edge.h, height). Display row 62
  // starts at world y 0.
  describe("dig #212 backdrop clip law (row 62)", () => {
    const Y0 = 62 * CHUNK; // display y of world y 0
    const mk = (backdrop) => {
      const w = mkWorld();
      w.noiseSolidAt = () => 0; // all air
      w.noiseMatAt = () => null;
      w.noiseAt = () => ({ backdrop });
      w.skyAt = () => [90, 90, 90];
      w.bgImageAt = () => [70, 70, 70];
      return w;
    };
    test("limit on (default 225): world y 300 = BACKDROP (fails under the dig-#177 all-sky law), world y 100 = SKY", () => {
      const w = mk({ limit: true, height: 225, edge: null });
      expect(worldColorAt(w, 39 * CHUNK, Y0 + 300)).toEqual([70, 70, 70]);
      expect(worldColorAt(w, 39 * CHUNK, Y0 + 100)).toEqual([90, 90, 90]);
    });
    test("the boundary is the height itself: y = 224 sky, y = 225 backdrop", () => {
      const w = mk({ limit: true, height: 225, edge: null });
      expect(worldColorAt(w, 39 * CHUNK, Y0 + 224)).toEqual([90, 90, 90]);
      expect(worldColorAt(w, 39 * CHUNK, Y0 + 225)).toEqual([70, 70, 70]);
    });
    test("limit off (coalmine/liquidcave/pyramid): the backdrop at world y 10 (fails under the all-sky law)", () => {
      const w = mk({ limit: false, height: 225, edge: null });
      expect(worldColorAt(w, 39 * CHUNK, Y0 + 10)).toEqual([70, 70, 70]);
    });
    test("the limit_y edge sprite sits on [height − edge.h, height), composited over the sky by its alpha", () => {
      const ew = 512, eh = 31;
      const px = new Uint8Array(4 * ew * eh);
      for (let i = 0; i < ew * eh; i++) { px[4 * i] = 200; px[4 * i + 3] = 255; }
      const w = mk({ limit: true, height: 225, edge: { w: ew, h: eh, pixels: px } });
      expect(worldColorAt(w, 39 * CHUNK + 5, Y0 + 194)).toEqual([200, 0, 0]);
      expect(worldColorAt(w, 39 * CHUNK + 5, Y0 + 224)).toEqual([200, 0, 0]);
      expect(worldColorAt(w, 39 * CHUNK + 5, Y0 + 193)).toEqual([90, 90, 90]);
    });
    test("no backdrop record = the default law (limit on, 225): the sky above, the bg lane below", () => {
      const w = mk(null);
      w.noiseAt = () => null;
      expect(worldColorAt(w, 39 * CHUNK, Y0 + 50)).toEqual([90, 90, 90]);
      expect(worldColorAt(w, 39 * CHUNK, Y0 + 400)).toEqual([70, 70, 70]);
    });
  });

  // Winter-band rows law: the surface band's sky rows (bty 6..13 = display
  // 54..61) carry the winter/mountain noise band and run the same
  // classify-or-air law as the ty >= 62 arm. A classify miss (idx 255 /
  // unresolvable) = air, not the flat noiseColor (0x6a5a44).
  test("dig #211: a sky-row (ty<62) mask-solid cell whose classify misses = AIR (fails under the flat-fill law)", () => {
    const w = mkWorld();
    // canvas (17,61) = a bty13 sky-row chunk; the probe lands on the
    // noise-solid path with the classify missing
    w.noiseSolidAt = () => 1;
    w.noiseMatAt = () => ({ idx: 255, names: null });
    expect(worldColorAt(w, 17 * CHUNK + 5, 61 * CHUNK + 5)).toBeNull();
  });

  // --- I49: the background_file fg/bg plane split ---------------------------
  // The real write path: a 2×2 opaque airDark PNG (the right_stub_background
  // color family) blitted through blitBackdrop at a game-frame origin.
  // Frames: setWorldPx keys game (wx,wy) at canvas chunk floor(w/512)+(+35,+62)
  // with local = w mod 512; worldColorAt reads the DISPLAY frame, so canvas =
  // game + (35*512, 62*512). Game (2567,5) -> key "40,62" local (7,5) ->
  // canvas (40*512+7, 62*512+5); mkWorld's grid has an area only at (35,62),
  // so chunk (40,62) has no bin lane (grid -1).
  const blitFixtureBg = (buffers, wx, wy) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dig210-i49-"));
    try {
      fs.mkdirSync(path.join(dir, "fixture"), { recursive: true });
      writePng(path.join(dir, "fixture", "bg.png"), 2, 2,
        Buffer.from([13, 14, 18, 255, 13, 14, 18, 255, 13, 14, 18, 255, 13, 14, 18, 255]));
      return blitBackdrop(buffers, dir, "data/fixture/bg.png", wx, wy);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };

  test("I49 fix: blitBackdrop writes the bg plane (not the fg buffer) and the bg surfaces for scene air (fails under old law)", () => {
    const buffers = new Map();
    expect(blitFixtureBg(buffers, 2567, 5)).toBe(4); // 2x2 opaque px kept
    const bg = buffers.get("bg");
    expect(bg).toBeInstanceOf(Map);
    const o = 3 * (5 * CHUNK + 7);
    expect([bg.get("40,62")[o], bg.get("40,62")[o + 1], bg.get("40,62")[o + 2]]).toEqual([13, 14, 18]);
    // nothing lands in the fg buffer
    expect(buffers.get("40,62")).toBeUndefined();
    // at the scene-air cell (no bin, no fg art, no noise lane) the bg plane
    // surfaces the backdrop color instead of null
    const w = mkWorld();
    w.templates = buffers;
    expect(worldColorAt(w, 40 * CHUNK + 7, 62 * CHUNK + 5)).toEqual([13, 14, 18]);
  });

  test("I49 fix: the bg plane is air-only — the noise lane still wins (fails under old law: bg-as-fg preempted noise)", () => {
    const buffers = new Map();
    blitFixtureBg(buffers, 2567, 5);
    const w = mkWorld();
    w.templates = buffers;
    w.noiseSolidAt = () => 1; // the noise evaluator solids every cell
    w.noiseMatAt = () => null;
    // noiseColor(62, solid) = the provisional surface shade 0x6a5a44
    expect(worldColorAt(w, 40 * CHUNK + 7, 62 * CHUNK + 5)).toEqual([106, 90, 68]);
  });

  test("I49 fix: fg template art beats the bg plane at the same cell (contract)", () => {
    const buffers = new Map();
    blitFixtureBg(buffers, 2567, 5);
    const fg = new Uint8Array(CHUNK * CHUNK * 3).fill(9);
    const o = 3 * (5 * CHUNK + 7);
    fg[o] = 44; fg[o + 1] = 45; fg[o + 2] = 46;
    buffers.set("40,62", fg);
    const w = mkWorld();
    w.templates = buffers;
    expect(worldColorAt(w, 40 * CHUNK + 7, 62 * CHUNK + 5)).toEqual([44, 45, 46]);
  });

  test("dig #227 (replaces I49's sky-band clause): the bg plane shows over the sky band when no fg art / terrain owns the px", () => {
    const buffers = new Map();
    // game y -507 -> canvas chunk row 61 (floor(-507/512) = -1 -> 61), local 5
    blitFixtureBg(buffers, 2567, -507);
    const w = mkWorld();
    w.templates = buffers;
    // the capture shows the init LoadBackgroundSprite art in the sky-band
    // rows (the pyramid hallway 53_13)
    expect(worldColorAt(w, 40 * CHUNK + 7, 61 * CHUNK + 5)).toEqual([13, 14, 18]);
  });
});

describe.skipIf(!hasNoitaData())("loadWangWorld — full biome/world skeleton", () => {
  const world = hasNoitaData() ? loadWangWorld(dataDir) : null;

  test("one entry per connected wang biome area, sorted top-left first", () => {
    expect(world.areas.length).toBeGreaterThan(40);
    for (let i = 1; i < world.areas.length; i++) {
      const a = world.areas[i - 1], b = world.areas[i];
      const cmp = a.area.y1 - b.area.y1 || a.area.x1 - b.area.x1;
      expect(cmp).toBeLessThanOrEqual(0);
    }
  });

  test("spawn coalmine chunk maps to the right area entry on the grid", () => {
    const entry = biomeByName(world.config, "coalmine");
    const idx = world.grid[63 * WORLD_CHUNKS_W + 35]; // canvas ty 63 = biome ty 15
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(world.areas[idx].def.name).toBe(entry.name);
    expect(areaKey(entry, world.areas[idx].area)).toContain("coalmine");
  });

  test("per-area dims use truncating GetWidthFromPix (non-integer cells/chunk area span)", () => {
    for (const a of world.areas.slice(0, 10)) {
      expect(a.w).toBe(Math.trunc(((a.area.x2 + 1) * 512) / 10) - Math.trunc((a.area.x1 * 512) / 10));
    }
  });
});

describe.skipIf(!hasNoitaData())("surface-band sky (dig #177) — the row-62 air renders the SKY, not the cave backdrop", () => {
  // The noise lane's air branch: the air cell of canvas row 62 (display y
  // 0..511 = the surface band; capture Y14 = the C151 frame + SKY_ROWS=48)
  // renders the sky (black + stars, the C110 night law); rows >= 63 keep the
  // cave backdrop (C109 per-area bg). M-grade anchor: capture census
  // ref/39_13..39_19 = black 237,697 / 21,669 / 0 / 0 / 0 / 0 px. Count laws
  // (child probe, SURFACE_V3=1; the flags are captured at module load, and
  // the singleFork worker env is set by other suites):
  //   C1: tile (39,62) black px >= 1000 (falling through to bgImageAt =
  //       the hills' background_cave_04_alt gives 0).
  //   C2: tile (39,63) black px = 0 — the measured sky/cave boundary; the
  //       sky must not leak below the band.
  //   C3: tile (39,61) (sky-band row above, ty < 62) keeps its sky: black
  //       >= 100,000 px — regression guard.
  const probe = `
    process.env.SURFACE_V3 = "1";
    const { findNoitaDataDir, repoRoot } = await import(process.env.PROBE_REPO + "/src/generator/lib/paths.mjs");
    const { ensureWorld, worldColorAt } = await import(process.env.PROBE_REPO + "/src/generator/lib/world-gen.mjs");
    const fs = await import("node:fs");
    const path = await import("node:path");
    const dataDir = findNoitaDataDir();
    const cacheDir = ${JSON.stringify(GEN_CACHE_DIR)};
    const world = ensureWorld(78633191, dataDir, { cacheDir, onProgress: () => {} });
    await world.ready;
    const isBlack = (c) => !c || (c[0] < 3 && c[1] < 3 && c[2] < 3);
    let black61 = 0, black62 = 0, black63 = 0;
    for (let j = 0; j < 512; j++) {
      for (let i = 0; i < 512; i++) {
        if (isBlack(worldColorAt(world, 39 * 512 + i, 61 * 512 + j))) black61++;
        if (isBlack(worldColorAt(world, 39 * 512 + i, 62 * 512 + j))) black62++;
        if (isBlack(worldColorAt(world, 39 * 512 + i, 63 * 512 + j))) black63++;
      }
    }
    process.stdout.write(JSON.stringify({ black61, black62, black63 }));
  `;
  const run = () => {
    const env = { ...process.env, PROBE_REPO: repoRoot };
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", probe], {
      env, encoding: "utf8", cwd: repoRoot, timeout: 240000,
    });
    expect(r.status, r.stderr).toBe(0);
    return JSON.parse(r.stdout);
  };
  let s = null;
  const stats = () => (s ??= run());

  test("C1: the surface-band tile (39,62) renders sky (black) — >= 1000 px (old law: 0)", () => {
    expect(stats().black62).toBeGreaterThanOrEqual(1000);
  });

  test("C2: the sky stops at the band — tile (39,63) renders 0 black px (the cave backdrop below)", () => {
    expect(stats().black63).toBe(0);
  });

  test("C3: the sky-band row above (39,61) keeps its sky — black >= 100,000 px (regression guard)", () => {
    expect(stats().black61).toBeGreaterThanOrEqual(100000);
  });
});

describe.skipIf(!hasNoitaData())("ensureWorld — cached generation (repo gen-cache, seed 78633191)", () => {
  // Use the freshest repo-hosted cache revision that covers the reference
  // seed (genmap server artifacts); skip when no cache exists (cold gen is
  // ~25 s/seed, out of scope for the unit battery).
  function findCacheDir() {
    const base = path.join(repoRoot, ".cache/generator/gen-cache");
    try {
      const revs = fs.readdirSync(base).sort().reverse();
      for (const rev of revs) {
        if (fs.existsSync(path.join(base, rev, String(CAPTURE_SEED)))) {
          return path.join(base, rev);
        }
      }
    } catch {}
    return null;
  }
  const cacheDir = findCacheDir();
  let world = null;
  afterAll(() => { if (world !== _sharedWorld) releaseWorld(world); world = null; });

  test("loads all areas from the disk cache", async () => {
    if (!cacheDir) return; // no cached seed — cold gen out of scope for the battery
    // I36 yield law: ensureWorld yields per area on both branches — a
    // contiguous cache-hit span starves the single-fork worker's birpc
    // channel (`Timeout calling "onTaskUpdate"`). ≥1 scheduled tick per area
    // proves the load interleaves with the event loop (other setImmediate
    // users only add ticks, so the lower bound never false-fails).
    let ticks = 0;
    const origSetImmediate = globalThis.setImmediate;
    globalThis.setImmediate = (fn, ...args) => { ticks++; return origSetImmediate(fn, ...args); };
    try {
      world = ensureWorld(CAPTURE_SEED, dataDir, { cacheDir });
      if (cacheDir === SHARED_CACHE_DIR) _sharedWorld ??= world; // reuse it file-wide
      await world.ready;
    } finally {
      globalThis.setImmediate = origSetImmediate;
    }
    expect(ticks).toBeGreaterThanOrEqual(world.areas.length);
    // some areas legitimately end with no accepted attempt (lake / rainforest_dark — VERIFIED.md §5/open frontier)
    expect(world.errors.size).toBeLessThanOrEqual(10);
    expect(world.maps.size).toBe(world.areas.length - world.errors.size);
  });

  test("accepted attempts stay in the 100-attempt driver range", async () => {
    if (!cacheDir || !world) return;
    for (const [key, m] of world.maps) {
      expect(m.attempt).toBeGreaterThanOrEqual(0);
      expect(m.attempt).toBeLessThanOrEqual(99);
      expect(m.rgb.length).toBe(3 * m.w * m.h);
      expect(m.key ?? key).toBeTypeOf("string");
    }
  });

  test("dig #216 (C187): the Hell west wall's tongues follow the biome-edge law in the render", async () => {
    if (!cacheDir || !world) return;
    // the wall family (rock_hard / rock_hard_border textures: R ≥ 35, G ≥ 19)
    const isWall = (c) => !!c && c[0] >= 35 && c[1] >= 19;
    const win = (x0, x1, y0, y1) => {
      let n = 0;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (isWall(worldColorAt(world, x, y))) n++;
      return n;
    };
    // capture edge at wy 70160 = line − 36: a the_end tongue inside the wall
    // chunk
    expect(win(27 * 512 - 33, 27 * 512 - 27, 70158, 70162)).toBeLessThanOrEqual(12);
    // capture edge at wy 72080 = line + 34: a wall tongue inside the_end's
    // chunk
    expect(win(27 * 512 + 27, 27 * 512 + 32, 72078, 72082)).toBeGreaterThanOrEqual(22);
    // control: deep inside the wall chunk = all wall
    expect(win(26 * 512 + 200, 26 * 512 + 206, 70158, 70162)).toBe(35);
  });

  test("dig #218 (I53): a main-band solid_wall tongue inside the lake_deep chunk renders as rock", async () => {
    if (!cacheDir || !world) return;
    // the rock family is red-dominant (rock_hard / rock_hard_border textures);
    // lake water (39,67,63) is teal — the wall predicate (R ≥ 35, G ≥ 19)
    // would count it, so this pin uses R > G
    const isRock = (c) => !!c && c[0] >= 35 && c[0] > c[1];
    const win = (x0, x1, y0, y1) => {
      let n = 0;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (isRock(worldColorAt(world, x, y))) n++;
      return n;
    };
    // the solid_wall | lake_deep line at x 2048 (map row 18): at map y 9624 the
    // law pushes the wall 33 px into the lake chunk
    expect(win(2062, 2076, 34199, 34201)).toBeGreaterThanOrEqual(40);
    // controls: the lake interior stays lake, the wall interior stays wall
    expect(win(2300, 2314, 34199, 34201)).toBe(0);
    expect(win(1800, 1814, 34199, 34201)).toBe(45);
  });

  test("I53 (a): a wall pixel displaced INTO a wang biome renders empty (P is zero outside wang cells), not rock", async () => {
    if (!cacheDir || !world) return;
    const isRock = (c) => !!c && c[0] >= 35 && c[0] > c[1];
    // the solid_wall | wang line at x 28672 (chunk col 56, map row 26): the window ±45 px around it at display y 38144
    const count = () => {
      let n = 0;
      for (let x = 28627; x <= 28717; x++) if (isRock(worldColorAt(world, x, 38144))) n++;
      return n;
    };
    const on = count();
    process.env.MAPGEN_WANG_INTO_WALL = "0";
    let off;
    try { off = count(); } finally { delete process.env.MAPGEN_WANG_INTO_WALL; }
    // the old law: the wall persists into the displaced cave. Display frame (C78 = (0, 0), A17 d1k): the window is centred on the
    // line (rock from x 28672) ⇒ off 54 (in the retired (11, 12) frame the window sat 11 px past the line: off 65); on = 25 in both
    expect(off).toBeGreaterThanOrEqual(50);
    expect(on).toBeLessThanOrEqual(35); // the byte law: the cave cut into it (E1: edge median 7 → 4 px vs C187)
  });

  test("per-area .bin cache format: u32 w | u32 h | u32 attempt | rgb", async () => {
    if (!cacheDir || !world) return;
    const [key, m] = world.maps.entries().next().value;
    const buf = fs.readFileSync(path.join(cacheDir, String(CAPTURE_SEED), `${key}.bin`));
    expect(buf.readUInt32LE(0)).toBe(m.w);
    expect(buf.readUInt32LE(4)).toBe(m.h);
    expect(buf.readUInt32LE(8)).toBe(m.attempt);
    expect(buf.length).toBe(12 + m.rgb.length);
  });
});

// Default-lane attach contract: worldColorAt's sky band (ty < 62) falls
// through to `world.skyAt?.() ?? null`, and C110's sky law (VERIFIED §12 p2c)
// is unconditional — so skyAt/bgImageAt attach without the SURFACE_* flags
// (otherwise every sky/void/bin-less px = null → opaque black tiles). The
// noise band (C165/C166) is on by default; SURFACE_V3=0/V2=0 opts out (the
// instrument baselines). The probe runs as a child process with SURFACE_*
// stripped: noise-terrain.mjs captures the flags at module load and the
// singleFork worker's env is set by other suites
// (surface-compositor.test.mjs:13 sets SURFACE_V3).
describe("default lane (no SURFACE_* flags) — attach noise-terrain contract", () => {
  const probe = `
    const { attachNoiseTerrain } = await import(process.env.PROBE_REPO + "/src/generator/lib/noise-terrain.mjs");
    const w = attachNoiseTerrain({ config: null }, null, 0);
    process.stdout.write(JSON.stringify({
      sky: typeof w.skyAt, bg: typeof w.bgImageAt,
      solid: typeof w.noiseSolidAt, mask: typeof w.noiseAt, mat: typeof w.noiseMatAt,
    }));
  `;
  const run = () => {
    const env = { ...process.env, PROBE_REPO: repoRoot };
    delete env.SURFACE_V2;
    delete env.SURFACE_V3;
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", probe], {
      env, encoding: "utf8", cwd: repoRoot,
    });
    expect(r.status, r.stderr).toBe(0);
    return JSON.parse(r.stdout);
  };

  test("skyAt + bgImageAt attach unconditionally (the pre-fix law left them undefined → null → black sky)", () => {
    const s = run();
    expect(s.sky).toBe("function");
    expect(s.bg).toBe("function");
  });

  test("the noise band is ON by default (the dig #192 product flip — C165/C166: the byte-backed port ships); the out-lane = SURFACE_V3=0/2=0 explicitly", () => {
    // default (env stripped) = attached:
    const s = run();
    expect(s.solid).toBe("function");
    expect(s.mask).toBe("function");
    expect(s.mat).toBe("function");
    // explicit opt-out = the detached lane (the instrument baselines):
    const env0 = { ...process.env, PROBE_REPO: repoRoot, SURFACE_V2: "0", SURFACE_V3: "0" };
    const r0 = spawnSync(process.execPath, ["--input-type=module", "-e", probe], {
      env: env0, encoding: "utf8", cwd: repoRoot,
    });
    expect(r0.status, r0.stderr).toBe(0);
    const s0 = JSON.parse(r0.stdout);
    expect(s0.solid).toBe("undefined");
    expect(s0.mask).toBe("undefined");
  });
});

describe.skipIf(!hasNoitaData())("default lane sky color (data-gated)", () => {
  // Night law (I32): the sky band = black air (null) + hash-placed stars at
  // every altitude, including the horizon band.
  test("skyAt = the NIGHT law: null at the horizon and high sky; stars present below t=0.75", () => {
    const env = { ...process.env, PROBE_REPO: repoRoot, PROBE_DATA: dataDir };
    delete env.SURFACE_V2;
    delete env.SURFACE_V3;
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", `
      const { attachNoiseTerrain } = await import(process.env.PROBE_REPO + "/src/generator/lib/noise-terrain.mjs");
      const w = attachNoiseTerrain({ config: null }, process.env.PROBE_DATA, 0);
      const lum = (c) => 0.299*c[0] + 0.587*c[1] + 0.114*c[2];
      const pale = (c) => Math.abs(c[0] - c[2]) < 60 && lum(c) >= 60;
      let stars = 0;
      for (let gx = 8700; gx < 9212; gx++) for (let gy = 31000; gy < 31744; gy += 4) {
        const c = w.skyAt(17, 60, gx, gy);
        if (c && pale(c)) stars++;
      }
      process.stdout.write(JSON.stringify({
        horizon: w.skyAt(17, 60, 8800, 31000), // t = 31000/31744 = 0.9766 (old: gold)
        high: w.skyAt(17, 1, 8800, 3000),      // t = 0.094 (old: blue rows)
        stars,                                  // old: 0 (the t<0.75 gate excluded the band)
      }));
    `], { env, encoding: "utf8", cwd: repoRoot });
    expect(r.status, r.stderr).toBe(0);
    const s = JSON.parse(r.stdout);
    expect(s.horizon).toBeNull();
    expect(s.high).toBeNull();
    expect(s.stars).toBeGreaterThan(0);
  });
});

describe.skipIf(!hasNoitaData())("winter-band rows law (dig #211) — the surface band's sky-row rows classify, never the flat noiseColor", () => {
  // Classify-or-air law at the sky-band rows (bty 6..13 = display rows
  // 54..61 = the mask's winter/mountain noise band): the ty < 62 arm of
  // world-gen.mjs classifies like the ty >= 62 arm and a miss = air, so the
  // flat unclassified (106,90,68) share at (17,61) is ~0 (METER-CLASS: E1;
  // repro src/research/experiments/2026-11-03-dig211-lane-attribution.mjs).
  test("tile (17,61) carries no flat noiseColor px (old law: 73.2%)", async () => {
    const world = await sharedWorld();
      let flat = 0, n = 0;
      for (let y = 0; y < 512; y += 2) for (let x = 0; x < 512; x += 2) {
        const c = worldColorAt(world, 17 * 512 + x, 61 * 512 + y);
        n++;
        if (c && c[0] === 106 && c[1] === 90 && c[2] === 68) flat++;
      }
      expect(n).toBeGreaterThan(0);
      expect(flat / n).toBeLessThan(0.005);
    });
  });
  describe.skipIf(!hasNoitaData())("backdrop clip law (dig #212, C184) — data-gated", () => {
    // The parser carries the clip pair with the byte-read ctor defaults
    // (0x495ecf: 225.0f, 0x495ed9: 1) and the shipped overrides.
    test("defs: empty.xml = the defaults (limit on, 225); coalmine.xml = limit off; liquidcave.xml = height 0 + limit off", async () => {
      const { loadBiomeConfig } = await import("../../../generator/lib/biomes.mjs");
      const config = loadBiomeConfig(dataDir);
      const find = (f) => [...config.biomes.values()].find((d) => d?.filename?.endsWith(f));
      const empty = find("/empty.xml"), coal = find("/coalmine.xml"), liq = find("/liquidcave.xml");
      expect(empty).toBeTruthy();
      expect(empty.limitBackgroundImage).toBe(true);
      expect(empty.backgroundImageHeight).toBe(225);
      expect(coal.limitBackgroundImage).toBe(false);
      expect(liq.backgroundImageHeight).toBe(0);
      expect(liq.limitBackgroundImage).toBe(false);
    });
    // Count law (E1): the capture's bty-14 tiles carry 0 sky px below world
    // y 240 in every limit-on biome. Tile 15 = the empty.xml chasm under the
    // bridge (all air): the capture has 0 there and 98,619 above y 225.
    let s = null;
    const stats = () => (s ??= (async () => {
    const world = await sharedWorld();
    const isBlack = (c) => !c || (c[0] < 3 && c[1] < 3 && c[2] < 3);
    let above = 0, below = 0;
    for (let j = 0; j < 512; j++) for (let i = 0; i < 512; i++) {
      if (isBlack(worldColorAt(world, 15 * 512 + i, 62 * 512 + j))) { if (j < 225) above++; else if (j >= 240) below++; }
    }
    return { above, below };
  })());
  test("tile (15,62): 0 black px below world y 240 (old law: 130,066)", async () => {
    expect((await stats()).below).toBe(0);
  }, 240000);
  test("tile (15,62): the sky above the height stays — >= 90,000 black px above y 225 (capture 98,619)", async () => {
    expect((await stats()).above).toBeGreaterThanOrEqual(90000);
  }, 240000);
});

describe.skipIf(!hasNoitaData())("cell colour law in the noise band (dig #213, C185) — data-gated", () => {
  // The noise band paints the material TEXTURE at the world pixel, never the
  // raw wang_color. Tile (38,62) (the tree-west cell, I51's anchor): the
  // capture's 38_14 families are rock.png (39,40,45)/(62,69,85) + earth.png
  // (70,65,40)/(95,87,49); the raw wang pair is (53,57,35)/(82,79,45).
  let s = null;
  const stats = () => (s ??= (async () => {
    const world = await sharedWorld();
    let raw = 0, rock = 0, earth = 0;
    for (let j = 0; j < 512; j++) for (let i = 0; i < 512; i++) {
      const c = worldColorAt(world, 38 * 512 + i, 62 * 512 + j); if (!c) continue;
      const k = c.join(",");
      if (k === "53,57,35" || k === "82,79,45") raw++;
      if (k === "39,40,45" || k === "62,69,85") rock++;
      if (k === "70,65,40" || k === "95,87,49") earth++;
    }
    return { raw, rock, earth };
  })());
  test("tile (38,62): 0 px of the raw wang_color pair (old law: 85.1% of the tile)", async () => {
    expect((await stats()).raw).toBe(0);
  }, 240000);
  test("tile (38,62): the rock.png and earth.png families each cover >= 25% of the tile (old law: (70,65,40) 1.6%, (39,40,45) ~0)", async () => {
    const st = await stats();
    expect(st.rock).toBeGreaterThanOrEqual(0.25 * 262144);
    expect(st.earth).toBeGreaterThanOrEqual(0.25 * 262144);
  }, 240000);
});

// Sky band (biome rows 0..13 = canvas 48..61: between the Work's heaven end
// and the surface — clouds, the static sky rooms, the floating island, the
// mountain tree). Count laws on the capture seed.
describe.skipIf(!hasNoitaData())("sky band (biome rows 0..13) — the cloud / static-room / roadblock / art-colour laws", () => {
  const share = async (tx, ty) => {
    const world = await sharedWorld();
    const m = new Map(); let n = 0;
    for (let j = 0; j < 512; j += 2) for (let i = 0; i < 512; i += 2) {
      const c = worldColorAt(world, tx * 512 + i, ty * 512 + j);
      const k = !c || (c[0] < 3 && c[1] < 3 && c[2] < 3) ? "sky" : c.join(",");
      m.set(k, (m.get(k) ?? 0) + 1); n++;
    }
    return (k) => (m.get(k) ?? 0) / n;
  };

  test("clouds (6,50): air = the sky (C184: limit-on backdrop never above world y 225), cloud = (48,48,52) (old: navy backdrop 80 %, cloud 0)", async () => {
    const s = await share(6, 50);
    expect(s("sky")).toBeGreaterThanOrEqual(0.7); // capture 0.764
    expect(s("48,48,52")).toBeGreaterThanOrEqual(0.18); // capture 0.223
    expect(s("12,16,25")).toBe(0);
  }, 240000);

  test("roadblock (33,59): a BIOME_WANG_TILE with no template generates no terrain — all sky (old: sky 5 %)", async () => {
    expect((await share(33, 59))("sky")).toBeGreaterThanOrEqual(0.99); // capture 1.000
  }, 240000);

  test("potion_mimics (30,51): the bg mask's black px = sky, the solids = templeslab.png (old: sky 0, backdrop 56 %, templeslab 0)", async () => {
    const s = await share(30, 51);
    expect(s("sky")).toBeGreaterThanOrEqual(0.6);
    expect(s("78,67,67")).toBeGreaterThanOrEqual(0.03); // templeslab.png's main colour
  }, 240000);

  test("the mountain tree (31,60): wood_tree paints its C185 texture, never the flat fallback grey (old: (90,90,95) 55 % + (80,80,85) 22 %)", async () => {
    const s = await share(31, 60);
    expect(s("90,90,95") + s("80,80,85")).toBe(0);
  }, 240000);
});

describe.skipIf(!hasNoitaData())("image-spawned scenes (the spliced tree's spawn_pillars) — 2026-11-08", () => {
  test("tree.png's 0xc2d0b4 px runs mountain_tree.lua spawn_pillars: 6 pillars × (1 under + fade + 3 above + end) with no persistent flags (old: none)", async () => {
    const world = await sharedWorld();
    const pillars = world.imageSpawnLog.filter((c) => c.fn === "spawn_pillars");
    expect(pillars.length).toBe(36);
    expect(new Set(pillars.map((c) => c.x)).size).toBe(6);
    // the pillar art paints over the sky above the tree (world y −1399..−1159 = canvas row 59)
    let px = 0;
    for (let j = 0; j < 512; j += 2) for (let i = 0; i < 512; i += 2) {
      const c = worldColorAt(world, 31 * 512 + i, 59 * 512 + j);
      if (c && c[2] > c[0] + 20) px++; // the teal pillar_part art
    }
    expect(px).toBeGreaterThan(100);
  }, 240000);
});

// The template background plane (init LoadBackgroundSprite art) shows over
// the sky band too.
describe("worldColorAt — the template bg plane in the sky band (dig #227, no data)", () => {
  test("a sky-band px with no fg art reads the bg plane before the sky", () => {
    const world = {
      grid: new Int16Array(WORLD_CHUNKS_W * WORLD_CHUNKS_H).fill(-1),
      errors: new Map(), templates: new Map(), maps: new Map(), areas: [], ready: Promise.resolve(),
    };
    const bg = new Uint8Array(CHUNK * CHUNK * 3).fill(9);
    bg.set([26, 26, 36], 3 * (100 * CHUNK + 100));
    world.templates.set("bg", new Map([["53,61", bg]]));
    expect(worldColorAt(world, 53 * CHUNK + 100, 61 * CHUNK + 100)).toEqual([26, 26, 36]);
    expect(worldColorAt(world, 53 * CHUNK + 101, 61 * CHUNK + 100)).toBeNull(); // unset = the sky (no skyAt here)
  });
});

// The backdrop is sampled at the display px (the capture's phase (0,0)), not
// at the per-area bin sample point (+5..13 px).
describe("worldColorAt — the bin-air backdrop phase (dig #230, no data)", () => {
  test("a bin-air cell shows backdrop px (wx mod w, wy mod h), not the anchor-shifted one", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bgph-"));
    const pixels = new Uint8Array(4 * 4 * 4); for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) pixels.set([x, y, 200, 255], 4 * (y * 4 + x));
    writePng(path.join(dir, "bgphase.png"), 4, 4, pixels);
    const world = {
      grid: new Int16Array(WORLD_CHUNKS_W * WORLD_CHUNKS_H).fill(-1),
      errors: new Map(), templates: new Map(), maps: new Map(), ready: Promise.resolve(), dataDir: dir,
    };
    const rgb = Buffer.alloc(3 * 52 * 52); for (let p = 0; p < rgb.length; p += 3) { rgb[p] = 13; rgb[p + 1] = 14; rgb[p + 2] = 18; } // all bin air
    world.grid[63 * WORLD_CHUNKS_W + 36] = 0;
    world.areas = [{ key: "a", def: { filename: `data/biome/bgphase-${Date.now()}.xml`, backgroundImage: "data/bgphase.png" }, area: { x1: 36, y1: 15 }, w: 52, h: 52 }];
    world.maps.set("a", { w: 52, h: 52, attempt: 0, rgb });
    const wx = 36 * CHUNK + 101, wy = 63 * CHUNK + 102;
    expect(worldColorAt(world, wx, wy)).toEqual([wx % 4, wy % 4, 200]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

// C185 per pixel in the bin lane: an explicit solid material cell = its
// texture at the display px, varying inside the 10-px cell.
describe.skipIf(!hasNoitaData())("worldColorAt — per-pixel C185 for solid bin cells (dig #231)", () => {
  test("a wood_static cell shows wood's texture px by px", async () => {
    const { materialColorAt, materialColorByName } = await import("../../../generator/lib/colorize.mjs");
    const [wr, wg, wb] = materialColorByName(dataDir, "wood_static");
    const world = {
      grid: new Int16Array(WORLD_CHUNKS_W * WORLD_CHUNKS_H).fill(-1),
      errors: new Map(), templates: new Map(), maps: new Map(), rawMaps: new Map(), ready: Promise.resolve(), dataDir,
    };
    world.grid[63 * WORLD_CHUNKS_W + 36] = 0;
    world.areas = [{ key: "a", def: {}, area: { x1: 36, y1: 15 }, w: 52, h: 52 }];
    const col = Buffer.alloc(3 * 52 * 52, 77), raw = Buffer.alloc(3 * 52 * 52);
    for (let p = 0; p < raw.length; p += 3) { raw[p] = wr; raw[p + 1] = wg; raw[p + 2] = wb; }
    world.maps.set("a", { w: 52, h: 52, attempt: 0, rgb: col });
    world.rawMaps.set("a", { w: 52, h: 52, attempt: 0, rgb: raw });
    const seen = new Set();
    for (let k = 0; k < 10; k++) {
      const wx = 36 * CHUNK + 200, wy = 63 * CHUNK + 200 + k; // wood = horizontal planks: vary y
      const c = worldColorAt(world, wx, wy);
      expect(c).toEqual(materialColorAt(dataDir, "wood_static", wx - 35 * CHUNK, wy - 62 * CHUNK));
      seen.add(c.join());
    }
    expect(seen.size).toBeGreaterThan(1); // varies inside one cell
  });
});

// The P-empty arm in the main band (the Work lane's law, C186): a grey
// placeholder bin cell = field (its luminance); ≤ 0.5 ⇒ air (the backdrop),
// else the cell's own biome classify at v = 0x908e70(x, y, field), per pixel,
// coloured by C185.
describe.skipIf(!hasNoitaData())("worldColorAt — the placeholder cell = the P-empty classify (dig #233)", () => {
  const mk = (grey) => {
    const world = {
      grid: new Int16Array(WORLD_CHUNKS_W * WORLD_CHUNKS_H).fill(-1),
      errors: new Map(), templates: new Map(), maps: new Map(), rawMaps: new Map(), ready: Promise.resolve(), dataDir,
    };
    world.grid[63 * WORLD_CHUNKS_W + 36] = 0;
    world.areas = [{ key: "a", def: { filename: "data/biome/coalmine.xml" }, area: { x1: 36, y1: 15 }, w: 52, h: 52 }];
    const col = Buffer.alloc(3 * 52 * 52); for (let p = 0; p < col.length; p += 3) { col[p] = 89; col[p + 1] = 83; col[p + 2] = 59; }
    world.maps.set("a", { w: 52, h: 52, attempt: 0, rgb: col });
    world.rawMaps.set("a", { w: 52, h: 52, attempt: 0, rgb: Buffer.alloc(3 * 52 * 52, grey) });
    return world;
  };
  test("grey 200 (field 0.78): each px = C185 of classify(coalmine, x, y, v) (old law: the hashed family colour)", async () => {
    const { materialColorAt, loadMaterials } = await import("../../../generator/lib/colorize.mjs");
    const { workCellAt } = await import("../../../generator/lib/the-work.mjs");
    const { ensureSurfaceTable } = await import("../../../generator/lib/noise-terrain.mjs");
    const world = mk(200);
    const table = ensureSurfaceTable(dataDir, world.areas[0].def);
    const mats = loadMaterials(dataDir);
    let solid = 0;
    for (let k = 0; k < 12; k++) {
      const wx = 36 * CHUNK + 150 + 3 * k, wy = 63 * CHUNK + 160 + k;
      const x = wx - 35 * CHUNK, y = wy - 62 * CHUNK;
      const cell = workCellAt(200, 200, 200, mats, table, x, y);
      const got = worldColorAt(world, wx, wy);
      if (cell.material) { solid++; expect(got).toEqual(materialColorAt(dataDir, cell.material, x, y)); }
      expect(got).not.toEqual([89, 83, 59]);
    }
    expect(solid).toBeGreaterThan(0);
  });
  test("grey 110 (field 0.43 ≤ 0.5) = AIR — never a material colour (old law: the soil family)", () => {
    const world = mk(110);
    const c = worldColorAt(world, 36 * CHUNK + 150, 63 * CHUNK + 160);
    expect(c).not.toEqual([89, 83, 59]);
  });
});

// I62: (a) an air-keyed scene px writes air (TPL_AIR) over the noise rock
// (friendroom / teleroom = wang 000042 over a noise chunk);
// (b) a template-less BIOME_WANG_TILE room chunk has no terrain of its own
// (A24): its scene's black (a C143 miss) shows air (dragoncave);
// (c) the image-spawned scenes paint in the main band (the watercave's
// random_layout inside spliced watercave.png); (d) a scene's background_file
// draws over the biome backdrop in its air cells (orbroom_background.png).
describe.skipIf(!hasNoitaData())("I62 — the per-biome rooms are not filled with rock", () => {
  const lum = (c) => (c ? 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] : 0);
  const art = async (f) => (await import("../../../generator/lib/images.mjs")).readPng(path.join(dataDir, "biome_impl", f));
  // the share of the scene's px matching `pick` that render as air (lum < 24)
  const airShare = async (world, cx, cy, png, pick) => {
    const img = await art(png);
    let n = 0, air = 0;
    for (let j = 40; j < 472; j += 7) for (let i = 40; i < 472; i += 7) {
      const q = 4 * (j * 512 + i);
      if (!pick(img.data[q], img.data[q + 1], img.data[q + 2], img.data[q + 3])) continue;
      n++; if (lum(worldColorAt(world, cx * CHUNK + i, (cy + SKY_ROWS) * CHUNK + j)) < 24) air++;
    }
    return { n, share: air / n };
  };
  test("friend_1 (41_25): friendroom.png's air-keyed px render air (old law: the noise rock, ≈0 %)", async () => {
    const world = await sharedWorld();
    const r = await airShare(world, 41, 25, "friendroom.png", (r, g, b, a) => a > 128 && r === 0 && g === 0 && b === 66);
    expect(r.n).toBeGreaterThan(200);
    expect(r.share).toBeGreaterThan(0.95);
  }, 240000);
  test("dragoncave (39_28): the scene's black cave interior renders air (old law: the noise rock, ≈0 %)", async () => {
    const world = await sharedWorld();
    const r = await airShare(world, 39, 28, "dragoncave.png", (r, g, b, a) => a > 128 && r === 0 && g === 0 && b === 0);
    expect(r.n).toBeGreaterThan(200);
    expect(r.share).toBeGreaterThan(0.9);
  }, 240000);
  test("watercave (31_15): the image-spawned random_layout paints the main band (old law: never read below the sky band)", async () => {
    const world = await sharedWorld();
    const isb = world.imageSpawns.get(`31,${15 + SKY_ROWS}`);
    expect(isb).toBeTruthy();
    let n = 0, same = 0;
    for (let j = 60; j < 452; j += 9) for (let i = 60; i < 452; i += 9) {
      const o = 3 * (j * 512 + i);
      if (isb[o] === 9 && isb[o + 1] === 9) continue; // unset / air
      n++;
      const c = worldColorAt(world, 31 * CHUNK + i, (15 + SKY_ROWS) * CHUNK + j);
      if (c && c[0] === isb[o] && c[1] === isb[o + 1] && c[2] === isb[o + 2]) same++;
    }
    expect(n).toBeGreaterThan(500);
    expect(same / n).toBeGreaterThan(0.95);
  }, 240000);
  test("orbroom_06 (27_33): an air px under orbroom_background.png shows the background art (old law: the biome backdrop)", async () => {
    const world = await sharedWorld();
    const bg = world.templates.get("bg").get(`27,${33 + SKY_ROWS}`);
    expect(bg).toBeTruthy();
    const mat = await art("orbroom.png");
    let n = 0, same = 0;
    for (let j = 40; j < 472; j += 7) for (let i = 40; i < 472; i += 7) {
      const q = 4 * (j * 512 + i), o = 3 * (j * 512 + i);
      const black = mat.data[q + 3] > 128 && mat.data[q] === 0 && mat.data[q + 1] === 0 && mat.data[q + 2] === 0;
      if (!black || (bg[o] === 9 && bg[o + 1] === 9)) continue;
      n++;
      const c = worldColorAt(world, 27 * CHUNK + i, (33 + SKY_ROWS) * CHUNK + j);
      if (c && c[0] === bg[o] && c[1] === bg[o + 1] && c[2] === bg[o + 2]) same++;
    }
    expect(n).toBeGreaterThan(200);
    expect(same / n).toBeGreaterThan(0.9);
  }, 240000);
});

// I63: the lava lake's rock = lavalake2.png's white placeholder cells run the
// P-empty arm (lavalake's classify ⇒ rock_hard / rock_hard_border).
describe.skipIf(!hasNoitaData())("I63 — the lava lake's placeholder rock is filled", () => {
  test("41_16: lavalake2.png's white cells render solid (old law: ≈0 %)", async () => {
    const world = await sharedWorld();
    const { readPng } = await import("../../../generator/lib/images.mjs");
    const img = readPng(path.join(dataDir, "biome_impl/spliced/lavalake2.png"));
    const X0 = (41 - 35) * CHUNK - 2048, Y0 = (16 - 14) * CHUNK; // lavalake2.png sits at world (2048, 0)
    let n = 0, solid = 0;
    for (let j = 20; j < 492; j += 9) for (let i = 20; i < 492; i += 9) {
      const q = 4 * ((Y0 + j) * img.width + X0 + i);
      if (!(img.data[q] === 255 && img.data[q + 1] === 255 && img.data[q + 2] === 255)) continue;
      n++;
      const c = worldColorAt(world, 41 * CHUNK + i, (16 + SKY_ROWS) * CHUNK + j);
      if (c && 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] >= 24) solid++;
    }
    expect(n).toBeGreaterThan(1000);
    expect(solid / n).toBeGreaterThan(0.95);
  }, 240000);
  // user report 2026-11-18 ("the lava lake walls are greyish"): the fill's
  // rock_hard cells took the template-only hand shade (54,55,60)/(48,49,54)/
  // (60,61,66); the cell colour law is rock_hard.png / rock_hard_border.png
  // at the world px (C185), as the capture shows.
  test("41_16: the white cells paint the C185 textures, never the hand grey (old law: the grey family)", async () => {
    const world = await sharedWorld();
    const { readPng } = await import("../../../generator/lib/images.mjs");
    const { materialColorAt } = await import("../../../generator/lib/colorize.mjs");
    const img = readPng(path.join(dataDir, "biome_impl/spliced/lavalake2.png"));
    const X0 = (41 - 35) * CHUNK - 2048, Y0 = (16 - 14) * CHUNK;
    const grey = new Set(["54,55,60", "48,49,54", "60,61,66"]);
    let n = 0, greyN = 0, tex = 0;
    for (let j = 60; j < 452; j += 7) for (let i = 60; i < 452; i += 7) {
      const q = 4 * ((Y0 + j) * img.width + X0 + i);
      if (!(img.data[q] === 255 && img.data[q + 1] === 255 && img.data[q + 2] === 255)) continue;
      n++;
      const wx = 41 * CHUNK + i, wy = (16 + SKY_ROWS) * CHUNK + j;
      const c = worldColorAt(world, wx, wy);
      if (grey.has(String(c))) greyN++;
      const x = wx - 35 * CHUNK, y = wy - 62 * CHUNK;
      if (["rock_hard", "rock_hard_border"].some((m) => String(materialColorAt(dataDir, m, x, y)) === String(c))) tex++;
    }
    expect(n).toBeGreaterThan(1000);
    expect(greyN).toBe(0);
    expect(tex / n).toBeGreaterThan(0.95);
  }, 240000);
});

// The 11/12-px anchor strip (C78) at a chunk edge runs the biome-edge lane;
// the display chunk's own scene art / fill (the template lane, display frame)
// must still win there (user report 2026-11-18: air seams through the lava
// lake walls, the lavalake_pit tunnel and the lava sea under level 7).
describe.skipIf(!hasNoitaData())("edge lane — the anchor strip keeps the chunk's own art", () => {
  test("the lava sea rows 88/89 (cols 27..37): the strip above row 89 is lava (old law: the backdrop (32,24,14))", async () => {
    const world = await sharedWorld();
    let n = 0, lava = 0;
    for (let x = 27 * CHUNK; x < 38 * CHUNK; x += 37) for (const dy of [-11, -8, -4, -1]) { // cols 38.. = the boss_arena splice
      n++;
      if (String(worldColorAt(world, x, 89 * CHUNK + dy)) === "255,96,0") lava++;
    }
    expect(n).toBeGreaterThan(500);
    expect(lava).toBe(n);
  }, 240000);
  test("the lava lake walls (39..41 × 63/64, 41/42 × 64): every strip px with template art shows that art", async () => {
    const world = await sharedWorld();
    let n = 0, same = 0;
    const probe = (wx, wy) => {
      const ttx = Math.floor(wx / CHUNK), tty = Math.floor(wy / CHUNK);
      const b = world.templates.get(`${ttx},${tty}`);
      if (!b) return;
      const o = 3 * ((wy - tty * CHUNK) * CHUNK + (wx - ttx * CHUNK));
      if (b[o] === 9 && b[o + 1] === 9 && (b[o + 2] === 9 || b[o + 2] === 10)) return; // unset / scene air
      n++;
      if (String(worldColorAt(world, wx, wy)) === `${b[o]},${b[o + 1]},${b[o + 2]}`) same++;
    };
    for (let x = 39 * CHUNK; x < 42 * CHUNK; x += 5) for (let dy = -11; dy < 0; dy += 2) probe(x, 64 * CHUNK + dy);
    for (let y = 64 * CHUNK; y < 66 * CHUNK; y += 5) for (let dx = -11; dx < 0; dx += 2) probe(42 * CHUNK + dx, y);
    expect(n).toBeGreaterThan(1500);
    expect(same).toBe(n);
  }, 240000);
});

// The water colours a lake px may show (C208): water (Graphics A0376259) composited over the px's air — the lake / lake_deep /
// solid_wall backdrop background_cave_02.png (every colour of it), or the black sky (35,61,56) above the C184 clip.
let _waterSet = null;
const waterColours = async () => {
  if (_waterSet) return _waterSet;
  const { materialColorAt } = await import("../../../generator/lib/colorize.mjs");
  const { readPng } = await import("../../../generator/lib/images.mjs");
  const bd = readPng(path.join(dataDir, "weather_gfx/background_cave_02.png"));
  const unders = new Set([[0, 0, 0].join()]);
  for (let i = 0; i < bd.data.length; i += 4) unders.add([bd.data[i], bd.data[i + 1], bd.data[i + 2]].join());
  _waterSet = new Set([...unders].map((u) => materialColorAt(dataDir, "water", 0, 0, false, () => u.split(",").map(Number)).join()));
  return _waterSet;
};

// A33 (the liquid settle) + C184 in the edge lane (user report 2026-11-18:
// "air bubbles at the top of the lake, a gap at its bottom; it is pure water").
describe.skipIf(!hasNoitaData())("A33 — the lake is pure water (empty cells under a liquid take it)", () => {
  const isWater = async (c) => !!c && (await waterColours()).has(String(c));
  test("the lake | lake_deep band (cols 4..10, rows 63/64): every px is water (old law: the I53(a) backdrop band)", async () => {
    const world = await sharedWorld();
    let n = 0, water = 0;
    for (let x = 4 * CHUNK + 64; x < 11 * CHUNK - 64; x += 11) for (let y = 64 * CHUNK - 44; y < 64 * CHUNK + 16; y += 3) { // away from the lake's outer walls (cols 3 / 11)
      n++;
      if (await isWater(worldColorAt(world, x, y))) water++;
    }
    expect(n).toBeGreaterThan(5000);
    expect(water).toBe(n);
  }, 240000);
  test("lake_deep's last row strip (cols 6..7 above row 88): every px whose displaced biome is lake_deep is water (old law: the backdrop seam)", async () => {
    const world = await sharedWorld();
    const { biomeAtPixel } = await import("../../../generator/lib/biomes.mjs");
    let n = 0, water = 0;
    for (let x = 6 * CHUNK + 40; x < 8 * CHUNK - 40; x += 7) for (let y = 88 * CHUNK - 30; y < 88 * CHUNK; y += 2) {
      if (!/lake_deep\.xml$/.test(biomeAtPixel(world.config, x, y - SKY_ROWS * CHUNK)?.filename ?? "")) continue; // C187: the wall / room bulging up keeps its own lanes
      n++;
      if (await isWater(worldColorAt(world, x, y))) water++;
    }
    expect(n).toBeGreaterThan(500);
    expect(water / n).toBeGreaterThan(0.99); // 2 / 1,219 px: a pocket under a wall tongue (sideways flow is not modelled)
  }, 240000);
  test("lake_deep's spawn-trigger cells inside the water are water (old law: two 10-px backdrop squares)", async () => {
    const world = await sharedWorld();
    for (const [x, y] of [[2268, 32795], [2648, 32805]]) expect(await isWater(worldColorAt(world, x, y))).toBe(true);
  }, 240000);
  test("C184 in the edge lane: the lake_statue chunk edge above world y 225 is the sky (old law: background_cave_02)", async () => {
    const world = await sharedWorld();
    let n = 0, sky = 0;
    for (let x = 6 * CHUNK + 2; x < 6 * CHUNK + 40; x += 3) for (let y = 62 * CHUNK + 4; y < 62 * CHUNK + 60; y += 5) {
      n++;
      const { L3_ANCHOR } = await import("../../../generator/lib/world-gen.mjs");
      const gx = x + L3_ANCHOR.x, gy = y + L3_ANCHOR.y;
      if (String(worldColorAt(world, x, y)) === String(world.skyAt(Math.floor(gx / CHUNK), Math.floor(gy / CHUNK), gx, gy))) sky++;
    }
    expect(n).toBeGreaterThan(100);
    expect(sky).toBe(n);
  }, 240000);
});

// The east column 70 = column 0 (the chunk fetch wraps x, C187): chunk
// (70, 92) is the lava of column 0 row 44, as in the capture (user report
// 2026-11-18: "void with a tiny bit of lava" at the right border).
describe.skipIf(!hasNoitaData())("the east column wraps to column 0", () => {
  test("chunk (70, 92) renders lava (old law: void — col 69's tower fill found lava and painted nothing)", async () => {
    const world = await sharedWorld();
    let n = 0, lava = 0;
    for (let j = 3; j < 512; j += 17) for (let i = 3; i < 512; i += 17) { n++; if (String(worldColorAt(world, 70 * CHUNK + i, 92 * CHUNK + j)) === "255,96,0") lava++; }
    expect(lava / n).toBeGreaterThan(0.97);
  }, 240000);
});

// BiomeMapGetSize (the BIOME_MAP context: 70 × 48): scale.lua's init (the desert
// balance) calls utilities.lua check_parallel_pos, which multiplies it (user
// report 2026-11-18: the balance is missing).
describe.skipIf(!hasNoitaData())("BiomeMapGetSize — the desert balance", () => {
  test("scale.lua init loads scale_old.png at (x + 100, y + 382) (old law: nil arithmetic in check_parallel_pos, no scene)", async () => {
    const { runInitScenes } = await import("../../../generator/lib/template-render.mjs");
    const { loadBiomeConfig, biomeAt } = await import("../../../generator/lib/biomes.mjs");
    const def = biomeAt(loadBiomeConfig(dataDir), 60, 13).biome;
    const x = (60 - 35) * CHUNK, y = (13 - 14) * CHUNK;
    const r = runInitScenes(dataDir, def, CAPTURE_SEED, x, y);
    expect(r.scenes.map((sc) => [sc.mat, sc.x, sc.y])).toEqual([["data/biome_impl/overworld/scale_old.png", x + 100, y + 382]]);
  });
});

// The <PixelSceneFiles> pieces with a PNG material: skull_in_desert/1.png (+ its
// _visual) at (7100, -100) has no big splice image, so it loads as a table scene
// (user report 2026-11-18: the desert skull is missing).
describe.skipIf(!hasNoitaData())("the desert skull (skull_in_desert, a PNG piece of a listed spliced file)", () => {
  test("the pixel-scene table lists skull_in_desert/1.png at (7100, -100) (old law: absent)", async () => {
    const { loadPixelSceneTable } = await import("../../../generator/lib/template-render.mjs");
    const e = loadPixelSceneTable(dataDir).filter((x) => /skull_in_desert\/1\.png$/.test(x.material));
    expect(e.map((x) => [x.x, x.y, x.visual])).toEqual([[7100, -100, "data/biome_impl/spliced/skull_in_desert/1_visual.png"]]);
  });
  test("its bone px render the visual layer at the placed position (old law: the dune / the sky)", async () => {
    const world = await sharedWorld();
    const { readPng } = await import("../../../generator/lib/images.mjs");
    const mat = readPng(path.join(dataDir, "biome_impl/spliced/skull_in_desert/1.png"));
    const vis = readPng(path.join(dataDir, "biome_impl/spliced/skull_in_desert/1_visual.png"));
    let n = 0, ok = 0;
    for (let j = 1; j < mat.height; j += 7) for (let i = 1; i < mat.width; i += 7) {
      const q = 4 * (j * mat.width + i);
      if (!(mat.data[q] === 0x52 && mat.data[q + 1] === 0x3f && mat.data[q + 2] === 0x03) || vis.data[q + 3] <= 10) continue; // bone_static px with art
      n++;
      if (String(worldColorAt(world, 7100 + i + 35 * CHUNK, -100 + j + 62 * CHUNK)) === `${vis.data[q]},${vis.data[q + 1]},${vis.data[q + 2]}`) ok++;
    }
    expect(n).toBeGreaterThan(500);
    expect(ok / n).toBeGreaterThan(0.95);
  }, 240000);
});

// LoadPixelScene writes over the wang fill: the scene art comes before the bin
// lane in the main band (user report 2026-11-18: the spawn path into level 1 —
// the mountain hall's staircase — was cut at the chunk line by the coalmine bins).
describe.skipIf(!hasNoitaData())("scene art over the wang bins", () => {
  test("the hall staircase inside the coalmine row (36..37 × 62, top 120 px): every px with scene art shows it (old law: the coalmine bins)", async () => {
    const world = await sharedWorld();
    let n = 0, same = 0;
    for (let y = 62 * CHUNK; y < 62 * CHUNK + 120; y += 3) for (let x = 36 * CHUNK; x < 38 * CHUNK; x += 5) {
      const tx = Math.floor(x / CHUNK), ty = Math.floor(y / CHUNK), b = world.templates.get(`${tx},${ty}`);
      if (!b) continue;
      const o = 3 * ((y - ty * CHUNK) * CHUNK + (x - tx * CHUNK));
      if (b[o] === 9 && b[o + 1] === 9 && (b[o + 2] === 9 || b[o + 2] === 10)) continue; // unset / scene air
      n++;
      if (String(worldColorAt(world, x, y)) === `${b[o]},${b[o + 1]},${b[o + 2]}`) same++;
    }
    expect(n).toBeGreaterThan(300);
    expect(same).toBe(n);
  }, 240000);
});

// C187 in the solid_wall fill: the wall paints only its own px (biomeAtPixel);
// a neighbour's bulge into the wall chunk keeps that neighbour's lanes — below
// the lake, lake_deep's bulge = I53(a) empty cells the water fills (A33; the
// capture's water reaches ~40 px into the wall chunk, user report 2026-11-18).
describe.skipIf(!hasNoitaData())("the solid_wall fill follows the biome-edge law", () => {
  test("below the lake (col 6, row 88): every px displaced into lake_deep is water (old law: the wall fill)", async () => {
    const world = await sharedWorld();
    const { biomeAtPixel } = await import("../../../generator/lib/biomes.mjs");
    const water = await waterColours();
    let n = 0, ok = 0;
    for (let x = 6 * CHUNK + 20; x < 7 * CHUNK - 20; x += 5) for (let y = 88 * CHUNK; y < 88 * CHUNK + 48; y += 2) {
      if (!/lake_deep\.xml$/.test(biomeAtPixel(world.config, x, y - SKY_ROWS * CHUNK)?.filename ?? "")) continue;
      n++;
      if (water.has(String(worldColorAt(world, x, y)))) ok++;
    }
    expect(n).toBeGreaterThan(300);
    expect(ok / n).toBeGreaterThan(0.9); // 94.5 %: the rest = pockets under a wall tongue (sideways flow is not modelled, A33); the old fill: rock
  }, 240000);
});

// I64: the world-edge cursed rock (solid_wall_tower, columns 0 / 69) =
// rock_static_cursed's C185 texture; its edge with the solid_wall column =
// the biome-edge law (biomeAtPixel).
describe.skipIf(!hasNoitaData())("I64 — the cursed rock's texture and displaced edge", () => {
  test("rows of 0_20 | 1_20: every px whose biomeAtPixel is the tower = rock_static_cursed's texture, the wall side is not", async () => {
    const world = await sharedWorld();
    const { materialColorAt } = await import("../../../generator/lib/colorize.mjs");
    const { biomeAtPixel } = await import("../../../generator/lib/biomes.mjs");
    let tower = 0, wall = 0, towerOk = 0, wallOk = 0, displaced = 0;
    for (let j = 0; j < 512; j += 16) for (let X = 440; X < 600; X += 2) {
      const Y = 20 * CHUNK + j;
      const isTower = /solid_wall_tower\.xml$/.test(biomeAtPixel(world.config, X, Y)?.filename ?? "");
      if (isTower !== (X < 512)) displaced++;
      const got = worldColorAt(world, X, Y + SKY_ROWS * CHUNK);
      const tex = materialColorAt(dataDir, "rock_static_cursed", X - 35 * CHUNK, Y - 14 * CHUNK);
      const same = !!got && got[0] === tex[0] && got[1] === tex[1] && got[2] === tex[2];
      if (isTower) { tower++; towerOk += same; } else { wall++; wallOk += !same; }
    }
    expect(displaced).toBeGreaterThan(50); // the edge is displaced, not the chunk line
    expect(towerOk / tower).toBeGreaterThan(0.98);
    expect(wallOk / wall).toBeGreaterThan(0.95);
  }, 240000);
});

// I66: no 2-px chunk-edge seams. (a) the noise accessors serve mask cell 51
// (px 510..511, the 51.2-cell remainder the mask computes); (b) an area of n
// chunks has trunc(n·51.2) bin cells, so its last ≤ 9 px read past the bin
// and fall back to the area's own last cell (A25 stand-in).
describe("I66 — no 2-px seams at chunk edges", () => {
  test("noiseSolidAt / noiseMatAt serve cell 51 (px 510..511)", async () => {
    const { noiseSolidAt } = await import("../../../generator/lib/noise-terrain.mjs");
    const mask = new Uint8Array(52 * 52).fill(1);
    const world = { noiseAt: () => ({ mask }) };
    for (const [x, y] of [[510, 5], [511, 5], [5, 510], [5, 511], [511, 511]]) {
      expect(noiseSolidAt(world, 3 * CHUNK + x, 7 * CHUNK + y)).toBe(1);
    }
    expect(noiseSolidAt(world, 3 * CHUNK + 509, 7 * CHUNK + 509)).toBe(1);
  });
  test.skipIf(!hasNoitaData())("seed 78633191: no null px between two painted neighbours on the seam lines", async () => {
    const world = await sharedWorld();
    let seams = 0, checked = 0;
    const c = (x, y) => worldColorAt(world, x, y);
    // vertical bin-edge seams (winter_caves → noise neighbour): 23_15..22, 18_15..19
    for (const [tx, ty0, ty1] of [[23, 15, 22], [18, 15, 19]]) for (let ty = ty0; ty <= ty1; ty++) {
      const X0 = tx * CHUNK, Y0 = (ty + SKY_ROWS) * CHUNK;
      for (let j = 0; j < 512; j += 2) {
        if (!c(X0 + 498, Y0 + j) || !c(X0 + 501, Y0 + j)) continue;
        checked++; seams += !c(X0 + 499, Y0 + j) || !c(X0 + 500, Y0 + j);
      }
    }
    // horizontal noise-cell-51 seams in the surface row (biome ty 13)
    for (let tx = 16; tx <= 30; tx++) {
      const X0 = tx * CHUNK, Y0 = (13 + SKY_ROWS) * CHUNK;
      for (let i = 0; i < 512; i += 2) {
        if (!c(X0 + i, Y0 + 497) || !c(X0 + i, Y0 + 500)) continue;
        checked++; seams += !c(X0 + i, Y0 + 498) || !c(X0 + i, Y0 + 499);
      }
    }
    expect(checked).toBeGreaterThan(3000);
    expect(seams).toBe(0);
  }, 240000);
});

// C78 (A17 d1k): the generator lanes read at the display px. Arbiter = the current-build capture frozen91 (in-game
// noita-mapcap, seed 78633191, the pinned exe's build); fixture = its desert tile 45_17 as a packed solid mask (solid = the
// px differs from the biome backdrop background_crypt.png at the display px; src/research/tests/generator-test/pgrid-capture.test.mjs). The old
// law (11, 12) is re-applied by mutating the exported anchor and restored. METER-CLASS: E1 (step 2, 65,536 px).
describe.skipIf(!hasNoitaData())("C78 (A17 d1k) — the noise lane registers at the display px (frozen91 desert 45_17)", () => {
  test("worldColorAt agrees >= 0.92 with the capture's solid mask at (0, 0); the old (11, 12) sampling stays <= 0.87", async () => {
    const world = await sharedWorld();
    const { readPng } = await import("../../../generator/lib/images.mjs");
    const bits = fs.readFileSync(path.join(repoRoot, "src/research/tests/fixtures/oracle/frozen91-solid-45_17.u1"));
    const bd = readPng(path.join(dataDir, "weather_gfx/background_crypt.png"));
    const agree = () => {
      let n = 0, eq = 0;
      for (let y = 0; y < 512; y += 2) for (let x = 0; x < 512; x += 2) {
        const wx = 45 * CHUNK + x, wy = (17 + SKY_ROWS) * CHUNK + y;
        const c = worldColorAt(world, wx, wy) ?? [0, 0, 0];
        const q = 4 * ((wy % bd.height) * bd.width + (wx % bd.width));
        const s = c[0] === bd.data[q] && c[1] === bd.data[q + 1] && c[2] === bd.data[q + 2] ? 0 : 1;
        n++; if (s === ((bits[(512 * y + x) >> 3] >> (x & 7)) & 1)) eq++;
      }
      return eq / n;
    };
    const now = agree(); // measured 0.9255
    const keep = { ...L3_ANCHOR };
    let old;
    try { L3_ANCHOR.x = 11; L3_ANCHOR.y = 12; old = agree(); } finally { Object.assign(L3_ANCHOR, keep); } // measured 0.8332
    expect(now).toBeGreaterThanOrEqual(0.92);
    expect(old).toBeLessThanOrEqual(0.87);
  }, 240000);
});

// C208 (the liquid law): a translucent cell composites over the px's air. The noitamap capture's lake_deep tile 8_25 =
// (39,67,65) 96.7 % + (46,73,73) 3.1 % = water A0376259 over background_cave_02.png at the display px (1,296,811 of 1,297,225
// water px over 5 lake tiles exact under round((s·a + d·(255 − a))/255)). METER-CLASS: E1.
describe.skipIf(!hasNoitaData())("C208 — lake water composites over the backdrop at the display px (lake_deep 8_25)", () => {
  test("every sampled px = water over background_cave_02 at (wx mod 256, wy mod 256); the old over-black (35,61,56) never shows", async () => {
    const world = await sharedWorld();
    const { readPng } = await import("../../../generator/lib/images.mjs");
    const bd = readPng(path.join(dataDir, "weather_gfx/background_cave_02.png"));
    const mix = (s, d) => Math.round((s * 160 + d * 95) / 255); // water A0376259: alpha 160, rgb (55,98,89)
    let n = 0, ok = 0, black = 0, light = 0;
    for (let y = 0; y < 512; y += 4) for (let x = 0; x < 512; x += 4) {
      const wx = 8 * CHUNK + x, wy = (25 + SKY_ROWS) * CHUNK + y;
      const c = worldColorAt(world, wx, wy);
      const q = 4 * ((wy % bd.height) * bd.width + (wx % bd.width));
      const want = [mix(55, bd.data[q]), mix(98, bd.data[q + 1]), mix(89, bd.data[q + 2])];
      n++; if (String(c) === String(want)) ok++; if (String(c) === "35,61,56") black++; if (String(c) === "46,73,73") light++;
    }
    expect(n).toBe(128 * 128);
    expect(ok / n).toBeGreaterThan(0.99);
    expect(black).toBe(0);
    expect(light).toBeGreaterThan(100); // the backdrop's (30,32,46) streaks show through the water (2.9 % of the texture)
  }, 240000);
});

describe.skipIf(!hasNoitaData())("NG+ render width — the void past the 64-column map stays blank", () => {
  test("widthPx = 64 chunks for NG+ (base keeps the 71-chunk constant); worldColorAt is null from the map's right edge", async () => {
    const ng = ensureWorld(CAPTURE_SEED, dataDir, { cacheDir: GEN_CACHE_DIR, ng: 1, spawnOnly: true, spawnLanes: false, onProgress: () => {} });
    await ng.ready;
    expect(ng.widthPx).toBe(64 * 512);
    expect(worldColorAt(ng, 64 * 512, 40 * 512)).toBeNull(); // GetBiomeAt wraps the chunk index past the map: it drew ghost biome outlines here
    expect(worldColorAt(ng, 64 * 512 + 700, 70 * 512)).toBeNull();
    const base = loadWangWorld(dataDir);
    expect(base.widthPx).toBeUndefined(); // the base world falls back to WORLD_W
  });
});
