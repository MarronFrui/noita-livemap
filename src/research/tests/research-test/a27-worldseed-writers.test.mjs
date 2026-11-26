// A27: every WRITE of DAT_01327ffc (the world seed) in the pinned exe, classified (exe-gated).
// Read 2026-11-17 on whole-function exports ghidra-full-{662750,6e1c50,720e10,82c510,911730,9118b0} (X234).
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

describe.skipIf(!exe)("A27 — the writers of DAT_01327ffc (world seed)", () => {
  it("the absolute-address operand fc7f3201 occurs at exactly the known sites; the write forms are a3 (mov [abs],eax) / c7 05 (mov [abs],imm)", () => {
    const sites = [0x66285c, 0x6e2087, 0x6e208f, 0x6e22ca, 0x720ea6, 0x721a31, 0x82c883, 0x9117d3, 0x911894, 0x9118a3, 0x9118bb, 0x911991, 0x91199c, 0x911a9b, 0xc15ef8, 0xc15f17];
    for (const va of sites) expect(hex(va, 4), `0x${va.toString(16)}`).toBe("fc7f3201");
    const writes = [0x66285c, 0x6e2087, 0x6e22ca, 0x720ea6, 0x82c883, 0x9117d3, 0x9118a3, 0x911991];
    for (const va of writes) { const op = hex(va - 1, 1); expect(op === "a3" || (hex(va - 2, 2) === "c705"), `write @0x${va.toString(16)}`).toBe(true); }
  });
  it("0x9118b0 (init): asserts the seed is 0 first (cmp [seed],0), then seed = [0x13276a0] (the preset seed) if non-zero else 0x911730 (random), then logs", () => {
    expect(hex(0x9118b9, 7)).toBe("833dfc7f320100");
    expect(hex(0x911980, 5)).toBe("a1a0763201");
    expect(hex(0x911989, 5)).toBe("e8a2fdffff");
    expect(hex(0x911990, 5)).toBe("a3fc7f3201");
  });
  it("0x911730 (random seed): the seed = trunc(rand·…) from a stack-local Random (two 0x10098c0 draws), 0 is mapped to 0x22246", () => {
    expect(hex(0x9117d2, 5)).toBe("a3fc7f3201");
    expect(hex(0x911898, 5)).toBe("b946220200"); // mov ecx,0x22246
    expect(hex(0x91189d, 10)).toBe("85c00f44c1a3fc7f3201"); // test eax,eax; cmovz eax,ecx; mov [seed],eax
  });
  it("0x662750 (load): runs once — guarded by the flag [0x1329f8a] (assert it is 0), seed = 0x6622d0(), flag := 1", () => {
    expect(hex(0x662786, 7)).toBe("803d8a9f320100");
    expect(hex(0x66284b, 5)).toBe("e880faffff"); // call 0x6622d0
    expect(hex(0x66285b, 5)).toBe("a3fc7f3201");
    expect(hex(0x66286a, 7)).toBe("c6058a9f320101");
  });
  it("0x82c510 (arg string → seed): [0x114a9e4](EBX,1) result stored, flag := 1", () => {
    expect(hex(0x82c882, 5)).toBe("a3fc7f3201");
    expect(hex(0x82c887, 7)).toBe("c6058a9f320101");
  });
  it("0x720e10 (world teardown): flag := 0 and seed := 0 — the seed does NOT persist across worlds", () => {
    expect(hex(0x720e9d, 7)).toBe("c6058a9f320100");
    expect(hex(0x720ea4, 10)).toBe("c705fc7f320100000000");
  });
  it("0x6e1c50 (load/start): seed = first dword of a copied 0x70-byte record (0x6e0830 copy-ctor) when BL; else init 0x9118b0 if the seed is 0; flag := 1", () => {
    expect(hex(0x6e207f, 7)).toBe("8b84249c020000");
    expect(hex(0x6e2086, 5)).toBe("a3fc7f3201");
    expect(hex(0x6e208d, 7)).toBe("833dfc7f320100");
    expect(hex(0x6e2096, 5)).toBe("e815f82200"); // call 0x9118b0
    expect(hex(0x6e209b, 7)).toBe("c6058a9f320101");
    // the record: pushed (stride 0x70 × [0x1327bc0] + 0x79d310()) then copy-ctor'd: imul ecx,[0x1327bc0],0x70; add ecx,eax; push ecx; lea ecx,[esp+0x2a0]; call 0x6e0830
    expect(hex(0x6e1eb7, 7)).toBe("6b0dc07b320170"); // imul ecx,[0x1327bc0],0x70
    expect(hex(0x6e1ec0, 1)).toBe("51"); // push ecx — the later [esp+0x2a0] lea is [esp+0x29c] of the seed read
    expect(hex(0x6e1ec1, 7)).toBe("8d8c24a0020000");
    expect(hex(0x6e1ec8, 5)).toBe("e863e9ffff"); // call 0x6e0830
  });

  it("0x6e1c50's selector BL = 0x6e40c0() = whether the save file `??SAV/world_state.xml` exists (string @0x1197e4c, handed to the file-exists vtable call): a saved world takes its seed from the slot record, a fresh game from 0x9118b0", () => {
    expect(hex(0x1197e4c, 0x15)).toBe(Buffer.from("??SAV/world_state.xml").toString("hex"));
    expect(hex(0x6e1dbd, 5)).toBe("e8fe220000"); // call 0x6e40c0; mov bl,al
    expect(hex(0x6e40e9, 7)).toBe("6a15684c7e1901");
  });

  it("the preset seed [0x13276a0] = the launch argument `WORLD_SEED` (argv parser 0x45ed80: compare token @0x45fc33, parse into 0x13276a0 via 0x9c4df0 @0x45fc43..0x45fc4a)", () => {
    expect(hex(0x116c8ac, 11)).toBe(Buffer.from("WORLD_SEED\0").toString("hex"));
    expect(hex(0x45fc33, 5)).toBe("baacc81601");
    expect(hex(0x45fc43, 5)).toBe("68a0763201");
    expect(hex(0x45fc4a, 5)).toBe("e8a1515600");
  });
});
