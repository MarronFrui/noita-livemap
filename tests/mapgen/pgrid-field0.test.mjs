// tests/mapgen/pgrid-field0.test.mjs — the BitmapCaves P grid as surfaceField's field0 (A17 d1j).
//
// Law (surfaceField 0x90A860, the P != NULL arm @0x90a8c1..0x90aab6; getter 0x9fe620; smooth read 0x8fa9b0): u = f32(0.49162514·x + P[+0x94])·0.1f,
// v = f32(P[+0x94]·6.86035959282328e-07 + 0.49162514·y)·0.1f (P[+0x94] = 2560.0 in all 16 CE dumps); field0 = the smoothstep-bilinear read of P's f32
// vector at (u, v) with both coords wrapped modulo (W, H); while field0 < 1.0 the add-noise arm re-reads it at the warp-displaced point
// — kind-0 copy @0x90ac28 (all CE-sampled calls, [R+4] = 0): field0 += f32(simplex(u, v))·f32((1 − field0)·0.495f); the kind != 0 copy re-reads at the
// warp-displaced point (0x908cb0, flip = 1.5 − field0 on the (10u, 10v) pair). One texel = 1 / 0.049162514 = 20.34 px (C96); the old consumer read cell (x mod 512, y mod 256)
// at 10-px cells directly (V3's sampler-gate reading, I31(b)).
// METER-CLASS: n/a — arithmetic pins (E0/E1 law counts).
import { describe, expect, test } from "vitest";
import { pGridSmooth, pGridField0 } from "../../mapgen/lib/caves-field.mjs";
import { simplex2DDeriv } from "../../mapgen/lib/noise-proto.mjs";

const W = 8, H = 4;
const ramp = new Float32Array(W * H).map((_, i) => 10 * Math.floor(i / W) + (i % W)); // g(x, y) = 10y + x

describe("pGridSmooth — 0x8fa9b0 / 0x9fe620", () => {
  test("0: integer cell = the cell value; N=3 wrap pins (+W, −W, +H)", () => {
    expect(pGridSmooth(ramp, W, H, 3, 2)).toBe(23);
    expect(pGridSmooth(ramp, W, H, 3 + W, 2)).toBe(23);
    expect(pGridSmooth(ramp, W, H, 3 - W, 2 + H)).toBe(23);
    expect(pGridSmooth(ramp, W, H, -5, 2 - H)).toBe(23); // negatives lifted by the getter (0x9fe630..0x9fe65d)
  });
  test("1: the smoothstep weight s(f) = (3 − 2f)·f², not linear: f = 0.25 → 0.15625", () => {
    // x-only: between g(3,2) = 23 and g(4,2) = 24
    expect(pGridSmooth(ramp, W, H, 3.25, 2)).toBeCloseTo(23 + 0.15625, 6);
    expect(pGridSmooth(ramp, W, H, 3.5, 2)).toBeCloseTo(23.5, 6);
    // y-only: between g(3,2) = 23 and g(3,3) = 33
    expect(pGridSmooth(ramp, W, H, 3, 2.25)).toBeCloseTo(23 + 10 * 0.15625, 5);
  });
});

describe("pGridField0 — the u / v law", () => {
  // a long ramp grid g(x, y) = 2 + 0.5·x: field0 >= 1 everywhere ⇒ no warp arm
  const GW = 512, GH = 256;
  const g = new Float32Array(GW * GH);
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) g[y * GW + x] = 2 + 0.5 * x;
  const cf = { field: g, w: GW, h: GH };
  test("1 texel = 1 / 0.049162514 px = 20.3407 px (the old 10-px-cell reading steps 2 texels)", () => {
    const X0 = -1000; // u = 0.049162514·X0 + 256 = 206.8
    const d = pGridField0(cf, X0 + 20.340701047143355, 0) - pGridField0(cf, X0, 0);
    expect(d).toBeCloseTo(0.5, 3); // one texel of the 0.5/texel ramp
  });
  test("0: x = −2560 / 0.49162514 maps to u = 0; wrap: x + 10414.438936137398 (512 texels) returns the same value", () => {
    const x = 100, a = pGridField0(cf, x, 300), b = pGridField0(cf, x + 512 * 20.340701047143355, 300);
    expect(b).toBeCloseTo(a, 3);
  });
  test("N: y wraps every 256 texels (5207.2 px) and is anchored at world y = 0 (v = 0.049162514·y)", () => {
    const flat = new Float32Array(GW * GH).map((_, i) => 2 + Math.floor(i / GW) * 0.01); // g = 2 + 0.01·row
    const c2 = { field: flat, w: GW, h: GH };
    expect(pGridField0(c2, 0, 0)).toBeCloseTo(2, 3); // row 0 at world y = 0
    expect(pGridField0(c2, 0, 20.340701047143355 * 10)).toBeCloseTo(2.1, 3); // 10 texels down
    expect(pGridField0(c2, 0, 256 * 20.340701047143355)).toBeCloseTo(2, 3); // wrapped back to row 0
  });
  test("the add-noise arm: field0 < 1 re-reads at the warp-displaced point (a plain smooth read does not)", () => {
    const half = new Float32Array(GW * GH).map((_, i) => ((i % GW) < 256 ? 0 : 1)); // 0 | 1 step at texel 256
    const c3 = { field: half, w: GW, h: GH };
    let differs = 0, same = 0;
    for (let k = 0; k < 400; k++) {
      const xx = (230 + 0.1 * k - 256) * 20.340701047143355; // u = 230 + 0.1·k texels (the 0 | 1 step sits at texel 256)
      const plain = pGridSmooth(half, GW, GH, Math.fround(Math.fround(xx * 0.49162514 + 2560) * Math.fround(0.1)), Math.fround(Math.fround(2560 * 6.86035959282328e-07) * Math.fround(0.1)));
      const got = pGridField0(c3, xx, 0);
      if (plain < 1) { if (Math.abs(got - plain) > 1e-3) differs++; else same++; }
    }
    expect(differs).toBeGreaterThan(0); // the displaced re-read acts
    expect(same + differs).toBeGreaterThan(100);
  });
});

describe("pGridField0 — the kind-0 copy's simplex arm (0x90add4..0x90adfa)", () => {
  const GW = 512, GH = 256;
  const half = new Float32Array(GW * GH).map((_, i) => ((i % GW) < 256 ? 0 : 1)); // 0 | 1 step at texel 256
  const cf = { field: half, w: GW, h: GH };
  const fr = Math.fround;
  test("N: for every sampled cell with field0 < 1, field0' = field0 + f32(simplex(u, v))·(1 − field0)·0.495 (fails under the warp re-read)", () => {
    let n = 0, hit = 0;
    for (let k = 0; k < 300; k++) {
      const x = (200 + 0.2 * k - 256) * 20.340701047143355, y = 37 * k;
      const u = fr(fr(x * 0.49162514 + 2560) * fr(0.1)), v = fr(fr(2560 * 6.86035959282328e-07 + y * 0.49162514) * fr(0.1));
      const f0 = pGridSmooth(half, GW, GH, u, v);
      if (!(f0 < 1)) { expect(pGridField0(cf, x, y)).toBe(f0); continue; } // 0: field0 >= 1 is returned untouched
      n++;
      const want = fr(f0 + fr(fr(simplex2DDeriv(u, v)) * fr(fr(1 - f0) * fr(0.495))));
      expect(pGridField0(cf, x, y)).toBe(want);
      if (Math.abs(want - f0) > 1e-4) hit++;
    }
    expect(n).toBeGreaterThan(100);
    expect(hit).toBeGreaterThan(50); // the simplex term acts
  });
  test("1: kind != 0 keeps the warp re-read (a different value)", () => {
    const x = (230 - 256) * 20.340701047143355;
    expect(pGridField0(cf, x, 0, 2560, 1)).not.toBe(pGridField0(cf, x, 0, 2560, 0));
  });
});
