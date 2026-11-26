// A28: the scene spawn pass, pinned against the pinned exe (exe-gated). Reads: objdump 2026-11-17.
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

describe.skipIf(!exe)("A28 — the spawn call over a placed scene's trigger records (builder 0x90e840 tail)", () => {
  it("loop 0x910711: record {x +0, y +4, id byte +8}; id 0xfe skipped (cmp cl,0xfe; je)", () => {
    expect(hex(0x910711, 6)).toBe("8a4e0880f9fe");
    expect(hex(0x910717, 2)).toBe("7430");
  });
  it("world y = rec.y + [ebp-0x2e0] (area y), world x = rec.x + [ebp-0x2dc] (area x): 1 px per px, no other offset", () => {
    // mov eax,[esi+4]; add eax,[ebp-0x2e0]; push 0; push 1; push 1; push eax; mov eax,[esi]; add eax,[ebp-0x2dc]; push eax; movzx eax,cl
    expect(hex(0x910719, 0x1c)).toBe("8b4604038520fdffff6a006a016a01508b06038524fdffff500fb6c1".slice(0, 56));
  });
  it("the call 0x7ebf60(this+0x1d8 …, id, x, y, 1, 1, 0) follows", () => {
    expect(hex(0x910738, 9)).toBe("8b85c8fcffff05d801000050".slice(0, 18));
    expect(hex(0x910744, 5)).toBe("e817b8edff");
  });
  it("the area origin: [ebp-0x2dc] = [area+4] @0x90e975..0x90e977, [ebp-0x2e0] = [area+8] @0x90e963/0x90e99b", () => {
    expect(hex(0x90e963, 3)).toBe("8b7108");
    expect(hex(0x90e966, 3)).toBe("8d4104");
    expect(hex(0x90e977, 6)).toBe("89852" + "4fdffff");
  });
});
