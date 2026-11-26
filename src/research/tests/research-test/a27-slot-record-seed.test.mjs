// A27: the producer of the world-start slot record's +0 seed (the 0x70-byte records at 0x132b090), exe-gated.
// Read 2026-11-17 on fresh whole-function Ghidra exports (src/research/scripts/re-ghidra.sh asm; not retained in ghidra-full/)
// of 0x79d0c0 (table init), 0x79ccb0 (record loader), 0x790f50 (world-header serializer), 0x6e3560 (record copy),
// 0x79d090 (default record), 0x9119d0 (WorldSeed_GetSeed).
// Law: record[i] is loaded by 0x79ccb0(rec, path) from a serialized world header: 0x790f50 (the serializer, called with
// a stack struct S) does S+0xc := WorldSeed_GetSeed() when saving, then vfunc+0x2c(&S+0xc) (read OR write of the u32);
// the loader then stores [rec+0] = [S+0xc]. So the slot seed = the seed the saver wrote from DAT_01327ffc.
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
const callTarget = (va) => { const b = Buffer.from(hex(va, 5), "hex"); expect(b[0], `e8 @0x${va.toString(16)}`).toBe(0xe8); return (va + 5 + b.readInt32LE(1)) >>> 0; };

describe.skipIf(!exe)("A27 — who fills a slot record's +0 seed (pinned exe)", () => {
  it("the table init 0x79d0c0 loops the 10 records from 0x132b090 (stride 0x70): index setter 0x6e4160, default record 0x79d090, copy 0x6e3560", () => {
    expect(hex(0x79d1ed, 5)).toBe("be90b03201");
    expect(callTarget(0x79d202)).toBe(0x6e4160);
    expect(callTarget(0x79d20d)).toBe(0x79d090);
    expect(callTarget(0x79d21c)).toBe(0x6e3560);
    expect(hex(0x79d2d0, 3)).toBe("83c670");
  });
  it("0x79d090 (default record) = the loader 0x79ccb0 with the path ??SAV/world/.autosave (0x119d6b8)", () => {
    expect(hex(0x79d095, 5)).toBe("bab8d61901");
    expect(callTarget(0x79d0a3)).toBe(0x79ccb0);
    const f = pe.toFile(0x119d6b8); expect(exe.subarray(f.offset, f.offset + 21).toString("latin1")).toBe("??SAV/world/.autosave");
  });
  it("the loader 0x79ccb0: parses via 0x790f50 into a stack struct, then [rec+0] := [struct+0xc] (mov eax,[ebp-0x104]; mov [ebx],eax)", () => {
    expect(hex(0x79cee0, 6)).toBe("8d8df0feffff"); // ecx = &struct (ebp-0x110)
    expect(callTarget(0x79cee7)).toBe(0x790f50);
    expect(hex(0x79ceec, 6)).toBe("8b85fcfeffff"); // eax = [ebp-0x104] = struct+0xc
    expect(hex(0x79cef5, 2)).toBe("8903");        // [ebx] = eax: the ONLY +0 store in the loader
  });
  it("the serializer 0x790f50: when saving, [S+0xc] := WorldSeed_GetSeed() (0x9119d0); then vfunc+0x2c(&S+0xc) reads/writes the u32", () => {
    expect(callTarget(0x790fbc)).toBe(0x9119d0);
    expect(callTarget(0x790fc5)).toBe(0x9119d0);
    expect(hex(0x790fca, 3)).toBe("89470c");
    expect(hex(0x790fcf, 3)).toBe("8d470c");
    expect(hex(0x790fd5, 3)).toBe("ff522c");
  });
  it("WorldSeed_GetSeed 0x9119d0 returns [0x1327ffc] (the world seed)", () => {
    expect(hex(0x911a9a, 5)).toBe("a1fc7f3201");
  });
  it("the record copy 0x6e3560 copies +0 (mov eax,[edi]; mov [esi],eax)", () => {
    expect(hex(0x6e356e, 2)).toBe("8b07");
    expect(hex(0x6e3573, 2)).toBe("8906");
  });
});
