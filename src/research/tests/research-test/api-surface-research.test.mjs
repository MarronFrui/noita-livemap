// API surface of the research-only lib modules (src/research/lib/): pinned like src/research/tests/generator-test/api-surface.test.mjs does for the
// generator. A failed assert here means a public API changed — update this file with the change.

import { describe, test, expect } from "vitest";
import * as coords from "../../lib/coords.mjs";
import * as plz from "../../lib/plz.mjs";
import * as mapFormat from "../../lib/map-format.mjs";
import * as spec from "../../lib/map-format-spec.mjs";
import * as captureSources from "../../lib/capture-sources.mjs";

describe("coords.mjs", () => {
  test("exports match the documented surface", () => {
    expect(Object.keys(coords).sort()).toEqual([
      "ANCHOR", "CELL", "CHUNK", "CORRECTION", "OFFSET_X", "OFFSET_Y",
      "chunkOfBiomePixel", "chunkToBigMapRect", "worldOfBiomePx",
    ]);
  });
  test("coordinate constants are the verified values", () => {
    expect(coords.CHUNK).toBe(512); // chunk size (VERIFIED.md §1)
    expect(coords.CELL).toBe(10); // 1 atlas cell = 10 world px
    expect(coords.OFFSET_X).toBe(35);
    expect(coords.OFFSET_Y).toBe(14); // biome_offset_y
    expect(coords.ANCHOR).toHaveProperty("mode");
    expect(coords.CORRECTION).toEqual({ offsetX: 0, offsetY: 0, flipX: false, flipY: false });
  });
});

describe("plz.mjs", () => {
  test("exports match the documented surface", () => {
    expect(Object.keys(plz).sort()).toEqual([
      "PLZ_HEADER_BYTES", "PLZ_RAW_THRESHOLD",
      "decodePlz", "decodePlz1", "decodePlz2", "parsePlzHeader", "plzLevel",
    ]);
    expect(plz.PLZ_HEADER_BYTES).toBe(24);
    expect(plz.PLZ_RAW_THRESHOLD).toBe(0x80); // loader gate 0x90E644
  });
});

describe("map-format.mjs", () => {
  test("spec constants and exports are self-consistent", () => {
    expect(mapFormat.MAP_FORMAT_ID).toBe("noita-livemap/map");
    expect(mapFormat.MAP_FORMAT_VERSION).toBe(1);
    expect(mapFormat.MAX_ATTEMPT).toBe(99); // driver runs at most 100 attempts
    expect(mapFormat.REQUIRED_KEYS).toEqual([
      "format", "version", "key", "seed", "attempt", "width", "height", "palette", "px",
    ]);
    expect(Object.keys(spec).sort()).toEqual([
      "FIELD_TYPES", "MAP_FORMAT_ID", "MAP_FORMAT_VERSION", "MAX_ATTEMPT", "REQUIRED_KEYS",
    ].sort());
  });
});

describe("capture-sources.mjs", () => {
  test("exports match the documented surface", () => {
    expect(Object.keys(captureSources)).toEqual(["captureTilesources"]);
    expect(typeof captureSources.captureTilesources).toBe("object");
  });
});
