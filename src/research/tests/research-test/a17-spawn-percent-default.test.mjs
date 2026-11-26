// A17 d1: the walk's spawn lane is NOT dead for a BitmapCaves config that omits `spawn_percent`.
// Byte read 2026-11-17 (fresh whole-function exports of 0x8eec70 / 0x8efdd0 + the CavesSetup ctor 0x4ae580; not retained, src/research/scripts/re-ghidra.sh asm):
//  - the ctor 0x4ae580 defaults cfg[+0x24] (spawn_percent) = 0x3d4ccccd = 0.05f  (@0x4ae648; size_x 0x200, size_y 0x100, cave_count 50..100 beside it);
//  - the generator passes cfg[+0x24] as the walk's last stack arg (movss @0x8f06a3 -> [esp]; callee [ebp+0x2c]);
//  - the walk reads it at 0x8ef38e and skips the whole spawn chain iff value <= 0 (comiss + jbe @0x8ef39b/0x8ef3a3).
// => a biome XML without the attribute (hills/desert/winter/forest/... 20 of 57) runs the chain at value 0.05 (the port assumed 0);
//    only the 37 files that write spawn_percent="0" skip it. The chain still needs the two key lookups to be >= 0 (A17 d1 residual).
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { TARGET, PINNED_SHA256, sourceExe, sha256, peSections } from "../../scripts/rea-lib.mjs";

function pinnedExe() {
  for (const p of [TARGET, sourceExe()]) {
    if (!fs.existsSync(p)) continue;
    const buf = fs.readFileSync(p);
    if (sha256(buf) === PINNED_SHA256) return buf;
  }
  return null;
}
const exe = pinnedExe();
const pe = exe ? peSections(exe) : null;
const hex = (va, n) => { const f = pe.toFile(va); return exe.subarray(f.offset, f.offset + n).toString("hex"); };

describe.skipIf(!exe)("A17 d1 — spawn_percent default (exe-gated)", () => {
  it("CavesSetup ctor 0x4ae580 defaults cfg[+0x24] = 0.05f (not 0)", () => {
    expect(hex(0x4ae648, 7)).toBe("c74324cdcc4c3d");
    const f = new Float32Array(new Uint32Array([0x3d4ccccd]).buffer)[0];
    expect(f).toBeCloseTo(0.05, 6);
    // neighbours: size_x 0x200 @+0x1c, size_y 0x100 @+0x20, cave_count 50..100 @+0x28/+0x2c
    expect(hex(0x4ae63a, 7)).toBe("c7431c00020000");
    expect(hex(0x4ae64f, 14)).toBe("c7432832000000c7432c64000000");
  });
  it("the generator pushes cfg[+0x24] as the walk's last arg; the walk gates on value > 0", () => {
    expect(hex(0x8f06a3, 5)).toBe("f30f104024"); // movss xmm0,[eax+0x24]
    expect(hex(0x8f06a8, 5)).toBe("f30f110424"); // movss [esp],xmm0 (the first-pushed = highest slot = callee [ebp+0x2c])
    expect(hex(0x8ef38e, 5)).toBe("f30f104d2c"); // movss xmm1,[ebp+0x2c]
    expect(hex(0x8ef39b, 2)).toBe("0f2f"); // comiss xmm1,xmm0(=0)
    expect(hex(0x8ef3a3, 2)).toBe("765c"); // jbe skip  (value <= 0)
  });
  it("the chain: two index >= 0 gates, D3 draw, D4 draw, cmp 95, scatter call", () => {
    expect(hex(0x8ef3a5, 12)).toBe("837da8007c56837d9c007c50");
    expect(hex(0x8ef3b3, 5)).toBe("e808a57100"); // call 0x10098c0 (D3)
    expect(hex(0x8ef3cf, 5)).toBe("e8eca47100"); // call 0x10098c0 (D4)
    expect(hex(0x8ef3f9, 5)).toBe("e8d2f6ffff"); // call 0x8eead0 (scatter)
  });
});
