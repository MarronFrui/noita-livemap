// Parallel worlds: the same terrain at world x + pw·W, spawn functions seeded on the SHIFTED position.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WangLuaHost } from "../../../generator/lib/wang-scenes.mjs";
import { parseWorldId } from "../../../generator/server/world-id.mjs";
import { ensureWorld } from "../../../generator/lib/world-gen.mjs";
import { blitSplicedScenes, splicedNamesOf } from "../../../generator/lib/template-render.mjs";
import { loadBiomeConfig } from "../../../generator/lib/biomes.mjs";
import { GEN_CACHE_DIR } from "../../../generator/server/gen-cache.mjs";
import { dataDir, hasNoitaData, CAPTURE_SEED } from "../helpers/data.mjs";

const W = 70 * 512;
function host(pwDx = 0) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-"));
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.writeFileSync(path.join(dir, "scripts/pw.lua"), `
function probe(x, y)
  local pw = GetParallelWorldPosition(x, y)
  LoadPixelScene("m.png", "", x + 1, y, "", true)
  EntityLoad("e.xml", x, y)
  EntityLoad("pw.xml", pw, 0)
  SetRandomSeed(x, y)
  EntityLoad("r.xml", Random(1, 1000000), 0)
end`);
  const h = new WangLuaHost(dir, "data/scripts/pw.lua", 123, new Map());
  h.pwDx = pwDx;
  return h;
}

describe("WangLuaHost parallel-world shift", () => {
  it("main world: unchanged positions, pw index 0", () => {
    const h = host(0);
    h.call("probe", 100, 50);
    expect(h.entities.map((e) => [e.path, e.x])).toEqual([["e.xml", 100], ["pw.xml", 0], ["r.xml", expect.any(Number)]]);
    expect(h.scenes[0].x).toBe(101);
  });
  it("east world: entities keep the TRUE x, scenes come back in the generator frame, pw index 1", () => {
    const h = host(W);
    h.call("probe", 100, 50);
    expect(h.entities[0]).toMatchObject({ path: "e.xml", x: 100 + W });
    expect(h.entities[1]).toMatchObject({ path: "pw.xml", x: 1 }); // GetParallelWorldPosition(x + W) = 1
    expect(h.scenes[0].x).toBe(101); // old law (no shift-back): 101 + W
  });
  it("the RNG is seeded on the shifted position: a different pick than the main world's", () => {
    const a = host(0), b = host(W), c = host(-W);
    for (const h of [a, b, c]) h.call("probe", 100, 50);
    const picks = [a, b, c].map((h) => h.entities[2].x);
    expect(new Set(picks).size).toBe(3);
  });
  it("world boundaries: the main world spans [-W/2, W/2)", () => {
    const h = host(0);
    const pw = (x) => { h.entities.length = 0; h.call("probe", x, 0); return h.entities[1].x; };
    expect([pw(W / 2 - 1), pw(W / 2), pw(-W / 2), pw(-W / 2 - 1)]).toEqual([0, 1, 0, -1]);
  });
});

describe("world id", () => {
  it("parses seed / NG+ / parallel world", () => {
    expect(parseWorldId("78633191")).toEqual({ seed: 78633191, ng: 0, mode: null, pw: 0 });
    expect(parseWorldId("78633191_ng2")).toEqual({ seed: 78633191, ng: 2, mode: null, pw: 0 });
    expect(parseWorldId("78633191_pw-1")).toEqual({ seed: 78633191, ng: 0, mode: null, pw: -1 });
    expect(parseWorldId("78633191_ng1_pw1")).toEqual({ seed: 78633191, ng: 1, mode: null, pw: 1 });
  });
});

// The spliced structures (the Giant Tree + Kantele, the Lava Lake + its orb, the Laboratory with Kolmi and the seventh holy mountain,
// the Moon, the Lake Island, the Gourd cave, the buried skull, ...) exist in the MAIN world only: each splice piece is a pixel scene at
// a literal position, and a parallel world shows the biome's own generation there ("a completely empty block"). Measured against the
// noitamap west / east capture: src/research/experiments/2026-11-24-pw-splice-empty.mjs (exact-colour share over the splice chunks 43.85 % with
// the main-world art drawn, 78.93 % with none; the final render 81.58 % west / 81.49 % east).
describe.skipIf(!hasNoitaData())("parallel worlds carry no spliced structure", () => {
  const entityFiles = (w) => (w.imageSpawnEntities ?? []).map((e) => e.path.split("/").pop().replace(/\.xml$/, ""));
  const world = (pw) => ensureWorld(CAPTURE_SEED, dataDir, { cacheDir: GEN_CACHE_DIR, pw, spawnOnly: true, onProgress: () => {} });

  it("render lane: the splice blit paints the main world and nothing in a parallel one", () => {
    const config = loadBiomeConfig(dataDir);
    const main = new Map(), west = new Map(), east = new Map();
    blitSplicedScenes(main, dataDir, config, CAPTURE_SEED, null, { pwDx: 0 });
    blitSplicedScenes(west, dataDir, config, CAPTURE_SEED, null, { pwDx: -W });
    blitSplicedScenes(east, dataDir, config, CAPTURE_SEED, null, { pwDx: W });
    expect(main.size).toBeGreaterThan(50); // old law (no gate): the parallel worlds drew the same chunks
    expect(west.size).toBe(0);
    expect(east.size).toBe(0);
  });

  it("NG+: the render follows the NG+ table's own scene list — no lava lake / watercave / pit bottom (noitamap NG+ capture: rock there)", () => {
    const config = loadBiomeConfig(dataDir);
    const names = splicedNamesOf(dataDir, "_pixel_scenes_newgame_plus");
    expect([...names].sort()).toEqual(["boss_arena", "gourd_room", "lake_statue", "moon", "moon_dark", "mountain_lake", "skull", "skull_in_desert", "tree"]);
    const base = new Map(), ngp = new Map();
    blitSplicedScenes(base, dataDir, config, CAPTURE_SEED, null);
    blitSplicedScenes(ngp, dataDir, config, CAPTURE_SEED, names);
    for (const key of ["40,64", "41,65", "41,68"]) { // lavalake2 / lavalake_pit_bottom chunks (canvas, origin 35)
      expect(base.has(key), `main draws chunk ${key}`).toBe(true);
      expect(ngp.has(key), `NG+ leaves chunk ${key} to the terrain`).toBe(false);
    }
    expect(ngp.has("40,62")).toBe(true); // mountain_lake stays
  });

  it("spawn lane: the splice-triggered entities (Kolmi, the Lab's perks, the Kantele, the lava lake's orb, the lake island's essence) are main-only", () => {
    const main = entityFiles(world(0));
    for (const f of ["boss_centipede", "kantele", "orb_03", "essence_fire", "heart_fullhp_temple"]) {
      expect(main.some((x) => x === f || x.startsWith(f)), `main world has ${f}`).toBe(true);
    }
    for (const pw of [-1, 1]) {
      const files = entityFiles(world(pw));
      expect(files.length, `pw ${pw}: the splice lane is empty`).toBe(0);
    }
  });
});
