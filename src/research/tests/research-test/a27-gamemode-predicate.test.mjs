// A27: the game-mode predicate FUN_00663a90 (gates the GetRandomAction* level lists, C200) pinned
// byte-for-byte against the pinned exe (exe-gated: skips without it). Reads 2026-11-17, MANIFEST
// X233 = src/research/extractions/a27-gamemode-predicate.asm.
//
// The law (B): the object at 0x132b3c0 is the MOD LIST (element stride 0xC0, active index at
// +0xc, i.e. ds:0x132b3cc). 0x663a90 returns TRUE iff the active entry has [+0x64] == 1
// (the mod.xml `is_game_mode` flag, ctor default 0 @0x663210) OR its name (std::string @+0x78)
// == "daily_practice" with the 8-byte workshop id [+0x90..+0x97] == 0. A regular run selects
// index 0 (0x663480's miss path `[this+0xc] = 0`) = the base entry => the predicate is false,
// which is what `entity-runtime.mjs` levelList models.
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
const cstr = (va) => { const f = pe.toFile(va); let e = f.offset; while (exe[e]) e++; return exe.toString("latin1", f.offset, e); };

describe.skipIf(!exe)("A27 — the game-mode predicate 0x663a90 (C200, I67)", () => {
  it("the first test = cmp dword [eax+0x64], 1 -> je (return true)", () => {
    expect(hex(0x663bb9, 4)).toBe("83786401");
    expect(hex(0x663bbd, 2)).toBe("743c"); // je 0x663bfb
    expect(hex(0x663bfb, 1)).toBe("5f"); // pop edi
    expect(hex(0x663bfc, 2)).toBe("b001"); // mov al, 1
  });
  it("the second arm = name == \"daily_practice\" (0x1165b64) then ([+0x90] | [+0x94]) == 0 -> true", () => {
    expect(hex(0x663bd4, 5)).toBe("ba645b1601");
    expect(cstr(0x1165b64)).toBe("daily_practice");
    expect(hex(0x663bdc, 1)).toBe("e8");
    expect(hex(0x663be5, 6)).toBe("8b8e90000000");
    expect(hex(0x663beb, 6)).toBe("0b8e94000000");
    expect(hex(0x663bf1, 2)).toBe("7408"); // je 0x663bfb (both words zero => true)
    expect(hex(0x663bf3, 2)).toBe("32c0"); // xor al, al (false)
  });
  it("the entry is element i of a 0xC0-stride vector (lea eax,[esi+esi*2]; shl eax,6)", () => {
    expect(hex(0x663ac4, 3)).toBe("8d0476");
    expect(hex(0x663ac7, 3)).toBe("c1e006");
    expect(hex(0x663a96, 6)).toBe("8b0dc4b33201"); // vector end   ds:0x132b3c4
    expect(hex(0x663aac, 6)).toBe("8b3dc0b33201"); // begin ds:0x132b3c0
  });
  it("the [+0x64] default = 0 (ctor @0x663210); only the mod.xml flag sets it", () => {
    expect(hex(0x663210, 7)).toBe("c7416400000000");
    expect(exe.includes(Buffer.from("is_game_mode\0", "latin1"))).toBe(true);
  });
  it("the nightmare twin 0x663cc0.. tests name == \"nightmare\" (0x1165b58) with the same id==0 rule", () => {
    expect(cstr(0x1165b58)).toBe("nightmare");
    expect(hex(0x663d36, 5)).toBe("ba585b1601");
    expect(hex(0x663d46, 3)).toBe("8b4618");
    expect(hex(0x663d49, 3)).toBe("0b461c");
  });
  it("the five callers: 0x82b299, 0xca7cc0, 0xca8b9f, 0xce790f, 0xce7d39 all call 0x663a90", () => {
    for (const site of [0x82b299, 0xca7cc0, 0xca8b9f, 0xce790f, 0xce7d39]) {
      const f = pe.toFile(site);
      expect(exe[f.offset]).toBe(0xe8);
      expect((site + 5 + exe.readInt32LE(f.offset + 1)) >>> 0).toBe(0x663a90);
    }
  });
  it("the +0x64 label is UNPROVEN: the entry ctor 0x663d60 zeroes +0x64 (@0x663dd0), and the mod.xml parser 0x8abcf0 stores is_game_mode (0x116aa10) at byte +0x91 of its target (@0x8ac81f), not +0x64", () => {
    expect(hex(0x663dd0, 7)).toBe("c746640000000" + "0");
    expect(hex(0x8ac768, 5)).toBe("68" + "10aa1601");
    expect(hex(0x8ac81f, 6)).toBe("888791000000");
    expect(cstr(0x116aa10)).toBe("is_game_mode");
  });
});
