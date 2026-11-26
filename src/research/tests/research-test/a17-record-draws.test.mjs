// A17 (d1a): the CaveStructure record stamp's per-cycle draw budget, port vs the pinned exe.
// Byte read 2026-11-17 on the whole-function export ghidra-full-8efdd0 (X234/X235, gap-filled) + 0x668400.
// Per stamp: 4 inline Schrage steps on P (ctor-seed @0x8f12c9, Y-roll @0x8f14ba, X-roll @0x8f1583,
// strength @0x8f1651) + the resolver 0x668400(P) = 1 draw iff a well-formed $[lo-hi] group. The
// ctor 0x8f9470 draws only on its stack-local Random. => 4 draws (plain), 5 (one group); the old "port = 6" is void.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { TARGET, PINNED_SHA256, sourceExe, sha256, peSections } from "../../scripts/rea-lib.mjs";
import { caveRecordStamp, recordPlacement } from "../../../generator/lib/caves-field.mjs";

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

function counting() { let n = 0; return { next: () => { n++; return 0.5; }, get n() { return n; } }; }
const rec = (over = {}) => ({ countMin: 3, countMax: 3, imageFile: "data/x/plain.png", aabbMinX: 5, aabbMaxX: 507, aabbMinY: 0, aabbMaxY: 20, strengthMin: 0.1, strengthMax: 0.5, ...over });

describe("A17 d1a — port draw budget per record (data-free count tests)", () => {
  it("N stamps, plain image: 1 count roll + 4 draws per stamp", () => { const p = counting(); expect(caveRecordStamp(rec(), p, null, 512, 512)).toBe(3); expect(p.n).toBe(1 + 3 * 4); });
  it("N stamps, one $[lo-hi] group: 1 + 5 per stamp", () => { const p = counting(); caveRecordStamp(rec({ imageFile: "data/x/a$[0-999].png" }), p, null, 512, 512); expect(p.n).toBe(1 + 3 * 5); });
  it("1 stamp: 1 + 4", () => { const p = counting(); caveRecordStamp(rec({ countMin: 1, countMax: 1 }), p, null, 512, 512); expect(p.n).toBe(5); });
  it("0 stamps (count 0): only the count roll", () => { const p = counting(); expect(caveRecordStamp(rec({ countMin: 0, countMax: 0 }), p, null, 512, 512)).toBe(0); expect(p.n).toBe(1); });
});

describe("A9/A17 — the placement rolls: Y first (rec+0x28..0x30), then X (rec+0x24..0x2c)", () => {
  const seq = (...u) => { let i = 0; return { next: () => u[i++] }; };
  it("the first draw spans the Y range, the second the X range", () => {
    expect(recordPlacement({ aabbMinX: 5, aabbMaxX: 507, aabbMinY: 0, aabbMaxY: 20 }, seq(0.5, 0.25))).toEqual({ X: 5 + Math.trunc(503 * 0.25), Y: Math.trunc(21 * 0.5) });
    // the old X-first order would give X = 5 + trunc(503*0.5) = 256
    expect(recordPlacement({ aabbMinX: 5, aabbMaxX: 507, aabbMinY: 0, aabbMaxY: 20 }, seq(0.5, 0.25)).X).not.toBe(256);
  });
  it("exactly 2 draws", () => { const p = counting(); recordPlacement(rec(), p); expect(p.n).toBe(2); });
});

describe.skipIf(!exe)("A9/A17 — the placement roll sites + slot map in the pinned exe (exe-gated)", () => {
  it("roll 1 loads rec+0x30 then rec+0x28 (mov eax,[ecx+0x30] / mov eax,[ecx+0x28]) @0x8f1479; roll 2 loads +0x2c / +0x24 @0x8f153a", () => {
    expect(hex(0x8f1479, 3)).toBe("8b4130"); expect(hex(0x8f1482, 3)).toBe("8b4128");
    expect(hex(0x8f153a, 3)).toBe("8b412c"); expect(hex(0x8f1543, 3)).toBe("8b4124");
  });
  it("fnB pushes ys=[ebp-0x108] first, then xs=[ebp-0x154], then calls fn950 @0x8f16c8; roll 1 stores to [ebp-0x108] (rec+0x28 slot var), roll 2 to [ebp-0x154]", () => {
    expect(hex(0x8f16c0, 1)).toBe("50"); expect(hex(0x8f16c1, 6)).toBe("8b85acfeffff"); expect(hex(0x8f16c7, 6)).toBe("50e883e2ffff");
    expect(hex(0x8f1485, 6)).toBe("8985f8feffff"); expect(hex(0x8f15f5, 6)).toBe("898dacfeffff");
  });
  it("the dispatcher 0x4abd60 stores aabb_min_x/min_y/max_x/max_y at +0x24/+0x28/+0x2c/+0x30", () => {
    expect(hex(0x4abe6a, 3)).toBe("894624"); expect(hex(0x4abe98, 3)).toBe("894628");
    expect(hex(0x4abec6, 3)).toBe("89462c"); expect(hex(0x4abef4, 3)).toBe("894630");
  });
});

describe.skipIf(!exe)("A17 d1a — the draw sites in the pinned exe (exe-gated)", () => {
  const MAGIC = "b85f0b4e83"; // mov eax,0x834e0b5f (the Schrage 16807/127773 step's signed divide)
  it("the record window 0x8f11b3..0x8f1746 holds exactly 5 inline Schrage steps: count + 4 per stamp", () => {
    const w = hex(0x8f11b3, 0x8f1746 - 0x8f11b3);
    const at = []; for (let i = w.indexOf(MAGIC); i >= 0; i = w.indexOf(MAGIC, i + 2)) if (i % 2 === 0) at.push(0x8f11b3 + i / 2);
    expect(at).toEqual([0x8f1210, 0x8f12c9, 0x8f14ba, 0x8f1583, 0x8f1651]);
  });
  it("no call to the engine draw 0x10098c0 inside the record window (the rolls are inline)", () => {
    const w = Buffer.from(hex(0x8f11b3, 0x8f1746 - 0x8f11b3), "hex");
    for (let i = 0; i + 5 <= w.length; i++) if (w[i] === 0xe8) expect(0x8f11b3 + i + 5 + w.readInt32LE(i + 1), `call @${(0x8f11b3 + i).toString(16)}`).not.toBe(0x10098c0);
  });
  it("the resolver is handed P: push edi; call 0x668400 @0x8f144d; its draw @0x6685ff uses ecx = [ebp-0xb8] = its arg [ebp+8]", () => {
    expect(hex(0x8f144d, 6)).toBe("57e8ad6fd7ff");
    expect(hex(0x66843e, 3)).toBe("8b4508");
    expect(hex(0x66844b, 6)).toBe("898548ffffff");
    expect(hex(0x6685f7, 6)).toBe("8b8d48ffffff");
    expect(hex(0x6685ff, 5)).toBe("e8bc129a00");
  });
  it("the ctor 0x8f9470 draws on its stack-local Random only: lea ecx,[esp+8]; call 0x10098c0 ×2 @0x8f9583..0x8f9596", () => {
    expect(hex(0x8f9583, 4)).toBe("8d4c2408");
    expect(hex(0x8f958d, 5)).toBe("e82e037100");
    expect(hex(0x8f9592, 4)).toBe("8d4c2408");
    expect(hex(0x8f9596, 5)).toBe("e825037100");
  });
  it("the ctor 0x8f9470 (whole fn re-read 2026-11-17) is on the TEMPLATE object, not P: [this+0]=0, [this+0x8c]=arg seed, local Random seeded sign-table(+2^32 if <0) then x0.5 if >= 2^31-1; [this+0x94] = f32(2nd draw)*200000-100000", () => {
    expect(hex(0x8f9481, 6)).toBe("c70600000000");   // [esi+0] = 0
    expect(hex(0x8f9529, 6)).toBe("8986" + "8c000000"); // [esi+0x8c] = seed arg
    expect(hex(0x8f955c, 9)).toBe("f20f5804c5a00b1e01"); // addsd xmm0,[eax*8+0x11e0ba0] (sign table 0 / 2^32)
    expect(hex(0x8f9571, 8)).toBe("660f2f0520021e01"); // comisd xmm0,[0x11e0220] (2^31-1)
    expect(hex(0x8f95a1, 8)).toBe("f30f590504051e01"); // mulss [0x11e0504] (200000)
    expect(hex(0x8f95a9, 8)).toBe("f30f5c05ec041e01"); // subss [0x11e04ec] (100000)
    expect(hex(0x8f95b1, 8)).toBe("f30f118694000000"); // [esi+0x94] = result
  });
  it("fnB passes the ctor its seed arg = trunc(state'*K*(2^31-1)) of the 'ctor-seed' Schrage draw: movsd [edi],xmm0; mulsd [0x11df988]; mulsd [0x11e0220]; cvttsd2si; push; call 0x8f9470 @0x8f130a..0x8f1323", () => {
    expect(hex(0x8f130a, 4)).toBe("f20f1107");
    expect(hex(0x8f130e, 8)).toBe("f20f590588f91d01");
    expect(hex(0x8f1316, 8)).toBe("f20f590520021e01");
    expect(hex(0x8f131e, 5)).toBe("f20f2cc050");
    expect(hex(0x8f1323, 5)).toBe("e848810000");
  });
});
