// The cite gate: a MANIFEST row may cite only WHOLE Ghidra functions
// (mapgen/re/function-bounds.tsv, from the pinned exe's Ghidra project via
// scripts/re-ghidra.sh bounds). Rows in mapgen/re/cites-grandfathered.txt are the
// pre-gate debt (shrink-only). Also: every extraction .asm byte-equals the pinned exe.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { loadBounds, checkRange, manifestRanges } from "../scripts/re-cites-lib.mjs";
import { loadPE, LINE } from "../scripts/re-bytecheck-lib.mjs";
import { TARGET, PINNED_SHA256, sha256 } from "../scripts/rea-lib.mjs";

const F = loadBounds();
const grand = new Set(fs.readFileSync("mapgen/re/cites-grandfathered.txt", "utf8").split("\n").filter((l) => /^X\d+$/.test(l)));
const ranges = manifestRanges();

describe("cite gate — logic (data-free)", () => {
  const syn = [[0x1000, 0x1000, 0x10ef], [0x1100, 0x1100, 0x11ff]]; // 0x10f0..0x10ff = padding
  it("accepts whole functions and unions of whole functions (+ ≤16 B padding)", () => {
    expect(checkRange(syn, 0x1000, 0x10ef).ok).toBe(true);
    expect(checkRange(syn, 0x1000, 0x11ff).ok).toBe(true);
    expect(checkRange(syn, 0x1000, 0x10ff).ok).toBe(true);
  });
  it("refuses a window that starts or ends inside a function", () => {
    expect(checkRange(syn, 0x1010, 0x10ef).ok).toBe(false);
    expect(checkRange(syn, 0x1000, 0x10c0).ok).toBe(false);
    expect(checkRange(syn, 0x2000, 0x2010).ok).toBe(false);
  });
  it("the bounds table is the full function set", () => { expect(F.length).toBeGreaterThan(90000); });
});

describe("cite gate — MANIFEST", () => {
  it("every non-grandfathered row cites only whole Ghidra functions", () => {
    const bad = ranges.filter((r) => !r.slab && !grand.has(r.id)).map((r) => ({ r, c: checkRange(F, r.a, r.b) })).filter((x) => !x.c.ok)
      .map((x) => `${x.r.id} 0x${x.r.a.toString(16)}..0x${x.r.b.toString(16)}: ${x.c.why}`);
    expect(bad, "cite whole functions (scripts/re-ghidra.sh asm) or fix the range").toEqual([]);
  });
  it("the grandfather list only shrinks: every listed row still fails (remove fixed rows)", () => {
    for (const id of grand) {
      const rs = ranges.filter((r) => r.id === id && !r.slab);
      expect(rs.some((r) => !checkRange(F, r.a, r.b).ok), `${id} now passes — delete it from cites-grandfathered.txt`).toBe(true);
    }
  });
});

const exePath = [TARGET].find((p) => fs.existsSync(p) && sha256(fs.readFileSync(p)) === PINNED_SHA256);
// pre-111 slab-convention dumps: true VA = listed + 0x400800 (MANIFEST X15–X18)
const SLAB = { "case1core.asm": 0x400800, "worm.asm": 0x400800, "caves-fnA.asm": 0x400800, "cases245.asm": 0x400800 };
describe.skipIf(!exePath)("extractions — bytes equal the pinned exe (exe-gated)", () => {
  it("every .asm instruction line's bytes match the exe at its (shifted) VA", () => {
    const pe = loadPE(exePath);
    const bad = [];
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!p.endsWith(".asm") || fs.statSync(p).size > 5e7) continue;
      const shift = SLAB[e.name] ?? 0; let n = 0, m = 0;
      for (const l of fs.readFileSync(p, "latin1").split("\n")) {
        const x = LINE.exec(l); if (!x) continue;
        const b = Buffer.from(x[2].replace(/ +/g, ""), "hex"); const r = pe.read(parseInt(x[1], 16) + shift, b.length);
        if (!r) continue; n++; if (!r.equals(b)) m++;
      }
      if (m) bad.push(`${e.name}: ${m}/${n} lines differ`);
    } };
    walk("mapgen/extractions");
    expect(bad).toEqual([]);
  });
});
