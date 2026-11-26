// I24 / C94 / §8 row 35: the RandomColor consumer chain, pinned byte-for-byte against the pinned exe (exe-gated: skips without it).
// Reads taken 2026-11-16 (MANIFEST X232 = src/research/extractions/i24-randomcolor-chain.asm).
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

describe.skipIf(!exe)("I24 — RandomColor consumer chain bytes (C94, §8 row 35)", () => {
  it("vtable slot 2 code @0xa99ea0 = mov ecx,[ecx+0x4e]; jmp 0x904c20-side body", () => {
    expect(hex(0xa99ea0, 8)).toBe("8b4904e978ade6ff");
  });
  it("the queue-arm test @0x8cef41 = cmpb $0,0x25(%edi)", () => {
    expect(hex(0x8cef41, 4)).toBe("807f2500");
  });
  it("the ctor store @0x8cf05a = movw $1,0x24(%edi)", () => {
    expect(hex(0x8cf05a, 6)).toBe("66c747240100");
  });
  it("the vtable @0x1199d40 = [a99e20, a99e60, a99ea0, a99eb0, a99ed0, a9b3d0, a99ec0]", () => {
    const f = pe.toFile(0x1199d40);
    const got = [...Array(7)].map((_, i) => exe.readUInt32LE(f.offset + 4 * i));
    expect(got).toEqual([0xa99e20, 0xa99e60, 0xa99ea0, 0xa99eb0, 0xa99ed0, 0xa9b3d0, 0xa99ec0]);
  });
  it("the stream scale @0x11e0578 = -4.656612875e-10 (f64)", () => {
    const f = pe.toFile(0x11e0578);
    expect(exe.readDoubleLE(f.offset)).toBeCloseTo(-4.656612875e-10, 18);
  });
  it("ret @0x905faa = c3", () => { expect(hex(0x905faa, 1)).toBe("c3"); });
  it("the resolver the consumer installs (0x905acd: movl $0x8ee1b0,0x140(%eax)) is the CellFactory colour→index thunk 0x8ee1b0", () => {
    expect(hex(0x905acd, 10)).toBe("c780400100" + "00b0e18e00");
    // singleton @0x134632c (new 0x1a0 B, ctor 0x65f480), then ecx=[obj+0x18]; call 0x741a50(colour)
    expect(hex(0x8ee1d3, 5)).toBe("a12c63340" + "1");
  });
  it("0x741a50 = colour (24-bit) → material index: == [+0x2c] colour → 0; else record i (stride 0x290, colour at rec+0x40 from base [+0x1c]+0x2d0 for i = 1..[+0x28]-1); miss → -1", () => {
    expect(hex(0x741a59, 6)).toBe("81e6ffffff00");
    expect(hex(0x741a5f, 3)).toBe("8b422c");
    expect(hex(0x741a82, 6)).toBe("81c2d0020000");
    expect(hex(0x741a9c, 6)).toBe("81c290020000");
    expect(hex(0x741aa7, 3)).toBe("83c8ff");
  });
});
