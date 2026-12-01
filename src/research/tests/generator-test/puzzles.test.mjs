// The puzzle structures (src/generator/lib/puzzles.mjs): the scenes the wang lane loaded, named by their art file. METER-CLASS: E1 (0/1/N + skip path, pins).
import { describe, test, expect, afterAll } from "vitest";
import { PUZZLES, puzzleOf, collectPuzzles } from "../../../generator/lib/puzzles.mjs";
import { ensureWorld } from "../../../generator/lib/world-gen.mjs";
import { dataDir, hasNoitaData, CAPTURE_SEED } from "../helpers/data.mjs";
import { releaseWorld } from "../helpers/world.mjs";
import { GEN_CACHE_DIR } from "../../../generator/server/gen-cache.mjs";

const B = "data/biome_impl/";
describe("puzzleOf: the art file names the puzzle (no data)", () => {
  test.each([
    [`${B}excavationsite/meditation_cube.png`, "meditation_cube"], [`${B}snowcave/buried_eye.png`, "buried_eye"],
    [`${B}snowcave/puzzle_capsule.png`, "capsule"], [`${B}snowcave/puzzle_capsule_b.png`, "capsule"],
    [`${B}excavationsite/puzzleroom_01.png`, "puzzle_room"], [`${B}excavationsite/puzzleroom_03.png`, "puzzle_room"],
    [`${B}coalmine/physics_swing_puzzle.png`, "rope_swing"], [`${B}coalmine/receptacle_oil.png`, "basin_potion"],
    [`${B}coalmine/oiltank_puzzle.png`, "basin_liquid"], [`${B}vault/lab_puzzle.png`, "vat"],
    // not puzzles: ordinary scenes, the chambers' own art, a near-miss
    [`${B}coalmine/oiltank_1.png`, null], [`${B}excavationsite/cube_chamber.png`, null], [`${B}snowcave/secret_chamber.png`, null],
    [`${B}snowcastle/hourglass_chamber.png`, null], [`${B}excavationsite/gunpowderpool_01.png`, null], [null, null], ["", null],
  ])("%s -> %s", (mat, id) => expect(puzzleOf(mat)).toBe(id));
  test("every puzzle id is distinct", () => expect(new Set(PUZZLES.map((p) => p.id)).size).toBe(PUZZLES.length));
});

describe("collectPuzzles (no data: the art's size is unknown, the marker sits on its origin)", () => {
  const world = { dataDir: null, pwDx: 0 };
  test("0 scenes / no log -> none; the scenes that are not puzzles are skipped", () => {
    expect(collectPuzzles(world, [])).toEqual([]);
    expect(collectPuzzles(world, undefined)).toEqual([]);
    expect(collectPuzzles(world, [{ scenes: [{ mat: `${B}coalmine/oiltank_1.png`, callX: 1, callY: 2 }] }, { entities: [] }])).toEqual([]);
  });
  test("1 / N: one record per puzzle scene, in log order, at callX / callY; a parallel world's shift is put back (the true x)", () => {
    const log = [{ scenes: [{ mat: `${B}snowcave/buried_eye.png`, callX: 10, callY: 20 }] }, { scenes: [{ mat: `${B}vault/lab_puzzle.png`, callX: -30, callY: 40 }, { mat: `${B}coalmine/oiltank_1.png`, callX: 0, callY: 0 }] }];
    expect(collectPuzzles(world, log).map((p) => [p.id, p.x, p.y])).toEqual([["buried_eye", 10, 20], ["vat", -30, 40]]);
    expect(collectPuzzles({ ...world, pwDx: 35840 }, log).map((p) => p.x)).toEqual([10 + 35840, -30 + 35840]);
  });
});

describe.skipIf(!hasNoitaData)("the capture seed's puzzles (data)", () => {
  let world = null;
  afterAll(() => { releaseWorld(world); world = null; });
  test("a Coal Pits puzzle room and a Snowy Depths capsule, at the centre of their art (pinned)", async () => {
    world = ensureWorld(CAPTURE_SEED, dataDir, { cacheDir: GEN_CACHE_DIR, onProgress: () => {} });
    await world.ready;
    expect(collectPuzzles(world).map((p) => [p.id, p.x, p.y])).toEqual([["puzzle_room", 1740, 2052], ["capsule", 1895, 3197]]);
  }, 120000);
});
