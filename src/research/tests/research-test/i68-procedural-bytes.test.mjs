// I68 round 5: the Lua Procedural* binding arms, pinned against the pinned exe (exe-gated). Reads: objdump 2026-11-17.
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

describe.skipIf(!exe)("I68 — ProceduralRandom / ProceduralRandomf / ProceduralRandomi arms", () => {
  it("ProceduralRandom 0x834170: nargs < 2 (jge 0x83442c) falls into the usage-error arm; 2 args push the raw double (movsd @0x834481 → lua_pushnumber)", () => {
    expect(hex(0x8341c1, 9)).toBe("83fb020f8d62020000");
    expect(hex(0x834473, 5)).toBe("83fb0275" + "14");
    expect(hex(0x834481, 6)).toBe("f20f11442424");
  });
  it("ProceduralRandomf 0x834840: 3 args = float32 (u·(a−0)+0) (cvtsd2ss u; cvtpd2ps a; subss; mulss; addss)", () => {
    expect(hex(0x834ce3, 4)).toBe("f20f5ad0");
    expect(hex(0x834cf1, 12)).toBe("f30f5cc1f30f59d0f30f58d1");
  });
  it("ProceduralRandomi 2 args: u<0 ? u−0.5 : u+0.5 (0.5 f64 @0x11dfdd8) → ftol → pushinteger", () => {
    expect(hex(0x835224, 4)).toBe("660f2fc8");
    expect(exe.readDoubleLE(pe.toFile(0x11dfdd8).offset)).toBe(0.5);
    expect(hex(0x835257, 5)).toBe("e814e77f00");
  });
  it("ProceduralRandomi 4 args: trunc(u·(b−a+1)) + a (sub; inc; mulsd; cvttsd2si; add)", () => {
    expect(hex(0x835580, 20)).toBe("2bf746660f6ece" + "f30fe6c9f20f59c1f20f2cf003f7".slice(0, 26));
  });
});
