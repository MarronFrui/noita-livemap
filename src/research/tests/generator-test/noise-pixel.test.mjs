// src/research/tests/generator-test/noise-pixel.test.mjs — the noise lane is evaluated per PIXEL (the driver law), not per 10-px cell.
//
// Law: the scene walk 0x792580 calls the driver 0x908f40 for every px of the 512×512 chunk (C146 / X149); the driver adds
// f64 0.5 (0x11dfdd8) to both coords (@0x908f7e / @0x908f86), runs surfaceField 0x90a860 and classifies the px (0x8f5030).
// The old port sampled one px per 10-px cell (the cell centre, world px + 5) and painted the cell uniformly — C76's tagged
// deviation. Arbiter for the composed effect: the current-build capture frozen91 (fixture frozen91-solid-45_17.u1, see
// src/research/tests/generator-test/pgrid-capture.test.mjs). METER-CLASS: E1 (per-pixel solid agreement / counts).
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { loadBiomeConfig, biomeAt } from "../../../generator/lib/biomes.mjs";
import { noiseChunkMask, surfaceFillLane } from "../../../generator/lib/noise-terrain.mjs";
import { buildCavesField, pGridField0 } from "../../../generator/lib/caves-field.mjs";
import { surfaceField } from "../../../generator/lib/noise-proto.mjs";
import { classify } from "../../../generator/lib/surface-level.mjs";
import { dataDir, hasNoitaData } from "../helpers/data.mjs";

const SEED = 78633191, TX = 45, BTY = 17, TY = BTY + 48;

describe.skipIf(!hasNoitaData())("the noise lane is per pixel (desert chunk 45_17)", () => {
  const cfg = loadBiomeConfig(dataDir);
  const ch = noiseChunkMask(cfg, TX, TY, SEED);
  test("N: ch.pixel = classify(surfaceField(world px + 0.5)) at every sampled px (a reference lane rebuilt from surfaceFillLane + the P arm)", () => {
    const def = biomeAt(cfg, TX, BTY).biome, lane = surfaceFillLane(cfg, def, SEED), caves = buildCavesField(dataDir, def, SEED);
    const uid = { ...lane.uid, pField: (x, y) => pGridField0(caves, x, y) };
    let n = 0, eq = 0, solid = 0;
    for (let y = 0; y < 512; y += 7) for (let x = 0; x < 512; x += 7) {
      const gx = TX * 512 + x, gy = TY * 512 + y;
      const rec = classify(lane.table, gx, gy - 31744, surfaceField(uid, gx - 17920 + 0.5, gy - 31744 + 0.5, 0));
      n++; if ((rec ? rec.i : 255) === ch.pixel(gx, gy)) eq++; if (rec) solid++;
    }
    expect(n).toBe(74 * 74);
    expect(eq).toBe(n);
    expect(solid).toBeGreaterThan(500);
  });
  test("1: mixed 10-px cells exist — px of one cell get different verdicts (the cell law paints a cell uniformly; measured 643 of 2,601)", () => {
    let mixed = 0;
    for (let cy = 0; cy < 51; cy++) for (let cx = 0; cx < 51; cx++) {
      const s = new Set();
      for (let j = 0; j < 10; j += 3) for (let i = 0; i < 10; i += 3) s.add(ch.pixel(TX * 512 + cx * 10 + i, TY * 512 + cy * 10 + j) !== 255);
      if (s.size > 1) mixed++;
    }
    expect(mixed).toBeGreaterThan(300);
  });
  test("the current-build capture (frozen91 45_17): the per-px verdict agrees >= 0.95, the old cell mask <= 0.93 (measured 0.9590 / 0.9232)", () => {
    const bits = fs.readFileSync(path.join(import.meta.dirname, "../fixtures/oracle/frozen91-solid-45_17.u1"));
    let n = 0, ap = 0, ac = 0;
    for (let y = 0; y < 512; y += 2) for (let x = 0; x < 512; x += 2) {
      const cap = (bits[(512 * y + x) >> 3] >> (x & 7)) & 1;
      const p = ch.pixel(TX * 512 + x, TY * 512 + y) !== 255 ? 1 : 0, c = ch.mask[52 * Math.floor(y / 10) + Math.floor(x / 10)];
      n++; if (p === cap) ap++; if (c === cap) ac++;
    }
    expect(ap / n).toBeGreaterThanOrEqual(0.95);
    expect(ac / n).toBeLessThanOrEqual(0.93);
  });
});
