// src/research/tests/generator-test/pgrid-capture.test.mjs — the caves grid's P arm against the CURRENT-BUILD capture (A17 d1k).
//
// Arbiter: frozen91 = an in-game noita-mapcap capture of seed 78633191 made with the pinned exe's build (Jan 25 2025;
// src/research/mapcap/out/frozen91, gitignored). Fixture `src/research/tests/fixtures/oracle/frozen91-solid-45_17.u1` = its desert tile 45_17
// (world chunk (10, 3)) as a packed solid mask (bit x&7 of byte (512·y + x) >> 3; solid = the px differs from the biome
// backdrop background_crypt.png at the display px). The hosted noitamap ref (build 2024-08-12) is NOT an arbiter here:
// its desert carve layouts come from a different grid realization (A17 d1k; no texel offset of the CE grid correlates).
// Law under test (surfaceField 0x90a860, kind-0 copy @0x90ac28..0x90adfe, C206): field0 = the smooth P read at
// u = f32(0.49162514·x + 2560)·0.1f, v = f32(0.49162514·y + 2560·6.86e-7)·0.1f, re-read while < 1 with the simplex
// arm; r' = r·field0; solid = the desert classify at world px (x, y) — the capture frame = the world frame (no C78
// (11, 12) anchor, which registers the 2024 ref). Each pin fails under the alternative arithmetic (the P-less lane, the
// unreachable kind != 0 warp copy, the C78-anchored frame). METER-CLASS: E1 (per-pixel solid agreement, step 2, 65,536 px).
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { loadBiomeConfig, biomeAt } from "../../../generator/lib/biomes.mjs";
import { buildCavesField, pGridField0, pGridSmooth, pGridBias, warpedPoint } from "../../../generator/lib/caves-field.mjs";
import { surfaceFillLane } from "../../../generator/lib/noise-terrain.mjs";
import { surfaceField } from "../../../generator/lib/noise-proto.mjs";
import { classify } from "../../../generator/lib/surface-level.mjs";
import { dataDir, hasNoitaData } from "../helpers/data.mjs";

const SEED = 78633191, TX = 45, BTY = 17;
const bits = fs.readFileSync(path.join(import.meta.dirname, "../fixtures/oracle/frozen91-solid-45_17.u1"));
const capSolid = (x, y) => (bits[(512 * y + x) >> 3] >> (x & 7)) & 1;

describe.skipIf(!hasNoitaData())("A17 d1k — the P arm vs the current-build capture (frozen91 desert 45_17)", () => {
  const cfg = loadBiomeConfig(dataDir);
  const def = biomeAt(cfg, TX, BTY).biome;
  const lane = surfaceFillLane(cfg, def, SEED);
  const caves = buildCavesField(dataDir, def, SEED);
  // agreement of the per-pixel solid verdict with the capture; field = the P lane (null = P-less), (dx, dy) = frame shift
  const agree = (field, dx = 0, dy = 0) => {
    lane.uid.pField = field;
    let n = 0, eq = 0;
    for (let y = 0; y < 512; y += 2) for (let x = 0; x < 512; x += 2) {
      const wx = TX * 512 + x - 17920 + dx, wy = (BTY + 48) * 512 + y - 31744 + dy;
      const s = classify(lane.table, wx, wy, surfaceField(lane.uid, wx + 0.5, wy + 0.5, 0)) ? 1 : 0;
      n++; if (s === capSolid(x, y)) eq++;
    }
    lane.uid.pField = null;
    return eq / n;
  };
  const kind0 = (x, y) => pGridField0(caves, x, y);
  // the kind != 0 copy (@0x90aa59..0x90aab6): field0 < 1 ⇒ re-read at the warp (0x908cb0) of (10u, 10v), flip = 1.5 − field0
  const fr = Math.fround, bias = pGridBias(caves.w);
  const warpCopy = (x, y) => {
    const u = fr(fr(x * 0.49162514 + bias) * fr(0.1)), v = fr(fr(bias * 6.86035959282328e-07 + y * 0.49162514) * fr(0.1));
    const f0 = pGridSmooth(caves.field, caves.w, caves.h, u, v);
    if (!(1 > f0)) return f0;
    const d = warpedPoint(17920 + fr(u * 10), 7168 + fr(v * 10), fr(1.5 - f0));
    return pGridSmooth(caves.field, caves.w, caves.h, fr(d.x), fr(d.y));
  };
  test("the fixture is the capture's tile: 41,796 solid px (15.94 %)", () => {
    let n = 0; for (const b of bits) for (let k = 0; k < 8; k++) n += (b >> k) & 1;
    expect(bits.length).toBe(32768);
    expect(n).toBe(41796);
  });
  test("the kind-0 simplex arm at the world frame agrees >= 0.95; beats the P-less lane by >= 0.08 and the warp copy by >= 0.10", () => {
    const a0 = agree(kind0), pless = agree(null), warp = agree(warpCopy);
    expect(a0).toBeGreaterThanOrEqual(0.95); // measured 0.9590
    expect(a0 - pless).toBeGreaterThanOrEqual(0.08); // P-less 0.8383
    expect(a0 - warp).toBeGreaterThanOrEqual(0.10); // warp 0.8179
  }, 120000);
  test("the frame: (0, 0) beats the C78 (11, 12) registration by >= 0.05 and each 1-px neighbour", () => {
    const a0 = agree(kind0);
    expect(a0 - agree(kind0, 11, 12)).toBeGreaterThanOrEqual(0.05);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) expect(agree(kind0, dx, dy)).toBeLessThan(a0);
  }, 120000);
});
