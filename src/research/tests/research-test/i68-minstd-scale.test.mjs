// I68: the caves lane's draw scale = the game's K double @0x11df988 (4.656612875e-10), not 2^-31.
// The record window's inline draws (0x8f130e: cvtdq2pd state; mulsd [0x11df988]) use K.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { TARGET, PINNED_SHA256, sourceExe, sha256, peSections } from "../../scripts/rea-lib.mjs";
import { makeMinstd } from "../../../generator/lib/caves-field.mjs";
import { GAME_K, seededPrng } from "../../../generator/lib/wang-js.mjs";
import { readFileSync as rf } from "node:fs";

function pinnedExe() {
  for (const p of [TARGET, sourceExe()]) { if (!fs.existsSync(p)) continue; const b = fs.readFileSync(p); if (sha256(b) === PINNED_SHA256) return b; }
  return null;
}
const exe = pinnedExe();

describe("makeMinstd scale (data-free)", () => {
  it("next() = state × GAME_K exactly, and differs from state × 2^-31 (4.1e-10 relative)", () => {
    const g = makeMinstd(12345);
    const u = g.next();
    expect(u).toBe(g.state * GAME_K);
    expect(u).not.toBe(g.state * 2 ** -31);
    expect(Math.abs(GAME_K / 2 ** -31 - 1)).toBeGreaterThan(3e-10);
  });
  it("the Schrage step is unchanged (seed 1 → 16807)", () => { const g = makeMinstd(1); g.next(); expect(g.state).toBe(16807); });
});

describe.skipIf(!exe)("the K double in the pinned exe (exe-gated)", () => {
  it("[0x11df988] == GAME_K; the record window multiplies by it (mulsd xmm0,[0x11df988] @0x8f130e)", () => {
    const pe = peSections(exe);
    const f = pe.toFile(0x11df988);
    expect(exe.readDoubleLE(f.offset)).toBe(GAME_K);
    const g = pe.toFile(0x8f130e);
    expect(exe.subarray(g.offset, g.offset + 8).toString("hex")).toBe("f20f590588f91d01");
  });
});

describe("I68 — template-render's temple Random(1,50) draws (temple_wall.lua init = the Lua Random binding 0x832f00 = randomK)", () => {
  it("the four temple sites use randomK, not the 2^31-1-scaled random()", () => {
    const src = rf("src/generator/lib/template-render.mjs", "utf8");
    expect((src.match(/rng\.randomK\(1, 50\)/g) ?? []).length).toBe(4);
    expect(/rng\.random\(/.test(src)).toBe(false);
  });
  it("E1 (METER-CLASS E1, 200k seeded draws): the scale change flips 0 results at range 50 (expected ~5e-4)", () => {
    let flips = 0;
    for (let i = 0; i < 200000; i++) {
      const ws = 1 + (i % 400) * 7919, x = i, y = (i * 7) % 1000;
      if (seededPrng(ws, x, y).random(1, 50) !== seededPrng(ws, x, y).randomK(1, 50)) flips++;
    }
    expect(flips).toBe(0);
  });
});
