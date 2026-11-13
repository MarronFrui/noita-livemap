// The NEW GAME+ biome map from the game's own script (mapgen/lib/ngplus-map.mjs). METER-CLASS: E0 (goldens: md5 of
// the 64x48 ARGB buffer) + E1 (laws). Cross-checked pixel-identical to Telescope's generateBiomeData on
// 4 seeds x NG+1..12 (48/48); the script is the game's, SetRandomSeed = world seed + NG+ count (C202).
import crypto from "node:crypto";
import { describe, test, expect } from "vitest";
import { generateNgPlusMap } from "../../mapgen/lib/ngplus-map.mjs";
import { dataDir, hasNoitaData, CAPTURE_SEED } from "../helpers/data.mjs";

const md5 = (r) => crypto.createHash("md5").update(Buffer.from(r.pixels.buffer)).digest("hex").slice(0, 12);

describe.skipIf(!hasNoitaData)("NG+ biome map (data)", () => {
  test("goldens: seed 78633191 NG+1 / 2 / 3 / 5 / 7 and seed 12345 NG+1 (64x48, no script errors)", () => {
    const want = [[CAPTURE_SEED, 1, "9cafb377f474"], [CAPTURE_SEED, 2, "c7784c478370"], [CAPTURE_SEED, 3, "cb7b0415ce4b"], [CAPTURE_SEED, 5, "544f773582c0"], [CAPTURE_SEED, 7, "8d5cf9a2f21e"], [12345, 1, "008839cdbe32"]];
    for (const [s, n, h] of want) {
      const r = generateNgPlusMap(dataDir, s, n);
      expect([r.width, r.height, r.errors.length]).toEqual([64, 48, 0]);
      expect(md5(r)).toBe(h);
    }
  });

  test("ng = 7 runs the surface repaint (GetPixel returns colours above 2^31: the push must not wrap)", () => {
    expect(generateNgPlusMap(dataDir, CAPTURE_SEED, 7).errors).toEqual([]);
  });

  test("seed AND ng both matter: another ng or another seed repaints the map", () => {
    const a = md5(generateNgPlusMap(dataDir, CAPTURE_SEED, 1));
    expect(md5(generateNgPlusMap(dataDir, CAPTURE_SEED, 2))).not.toBe(a);
    expect(md5(generateNgPlusMap(dataDir, 12345, 1))).not.toBe(a);
    expect(md5(generateNgPlusMap(dataDir, CAPTURE_SEED, 1))).toBe(a);
  });

  test("11 orbs; the pyramid + floating-island orbs are fixed (map cells (51,11) / (33,11) -> (19,-3) / (1,-3)); hell sits at y = 47 for ng 3 and >= 25 (dy 33)", () => {
    const r = generateNgPlusMap(dataDir, CAPTURE_SEED, 3);
    expect(r.orbs.length).toBe(11);
    expect(r.orbs[0]).toEqual([19, -3]);
    expect(r.orbs[1]).toEqual([1, -3]);
    expect(r.orbs[4][1]).toBe(33);
    expect(generateNgPlusMap(dataDir, CAPTURE_SEED, 2).orbs[4][1]).toBeLessThan(33);
  });

  test("even ng uses the grey stand-in biomes (0xFF3D3E37 coalmine colour appears); odd ng does not", () => {
    const has = (r, c) => r.pixels.includes(c);
    expect(has(generateNgPlusMap(dataDir, CAPTURE_SEED, 2), 0xff3d3e37) || has(generateNgPlusMap(dataDir, CAPTURE_SEED, 2), 0xff3d3e38)).toBe(true);
    expect(has(generateNgPlusMap(dataDir, CAPTURE_SEED, 1), 0xff3d3e37)).toBe(false);
  });
});
