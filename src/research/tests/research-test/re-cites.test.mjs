// The cite gate: a MANIFEST row may cite only WHOLE Ghidra functions
// (src/research/re/function-bounds.tsv, from the pinned exe's Ghidra project via
// src/research/scripts/re-ghidra.sh bounds). Rows in src/research/re/cites-grandfathered.txt are the
// pre-gate debt (shrink-only). Also: every extraction .asm byte-equals the pinned exe.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { loadBounds, checkRange, checkCite, manifestRanges, PAD } from "../../scripts/re-cites-lib.mjs";
import { loadPE, LINE } from "../../scripts/re-bytecheck-lib.mjs";
import { TARGET, PINNED_SHA256, sha256 } from "../../scripts/rea-lib.mjs";

const F = loadBounds();
const grand = new Set(fs.readFileSync("src/research/re/cites-grandfathered.txt", "utf8").split("\n").filter((l) => /^X\d+$/.test(l)));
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
  it("a sub-range may be cited only as `0xA..0xB ⊂ 0xE..0xF` with the ⊂ range whole and containing it", () => {
    expect(checkCite(syn, { a: 0x1010, b: 0x1020, outer: [0x1000, 0x10ef] }).ok).toBe(true);
    expect(checkCite(syn, { a: 0x1010, b: 0x1020, outer: [0x1000, 0x11ff] }).ok).toBe(true); // union of whole fns
    expect(checkCite(syn, { a: 0x1010, b: 0x1020 }).ok).toBe(false); // bare sub-range
    expect(checkCite(syn, { a: 0x1010, b: 0x1020, outer: [0x1000, 0x10c0] }).ok).toBe(false); // outer is itself a window
    expect(checkCite(syn, { a: 0x1010, b: 0x1200, outer: [0x1000, 0x10ef] }).ok).toBe(false); // not contained
  });
  it("manifestRanges parses the ⊂ notation as one range with .outer", () => {
    const r = manifestRanges("| X9 | `f.asm` | 0x501010..0x501020 ⊂ 0x501000..0x5010ef | x | d | m | c | n |");
    expect(r).toEqual([{ id: "X9", a: 0x501010, b: 0x501020, slab: false, outer: [0x501000, 0x5010ef] }]);
  });
  it("the bounds table is the full function set", () => { expect(F.length).toBeGreaterThan(90000); });
});

describe("cite gate — MANIFEST", () => {
  it("every non-grandfathered row cites only whole Ghidra functions", () => {
    const bad = ranges.filter((r) => !r.slab && !grand.has(r.id)).map((r) => ({ r, c: checkCite(F, r) })).filter((x) => !x.c.ok)
      .map((x) => `${x.r.id} 0x${x.r.a.toString(16)}..0x${x.r.b.toString(16)}: ${x.c.why}`);
    expect(bad, "cite whole functions (src/research/scripts/re-ghidra.sh asm) or fix the range").toEqual([]);
  });
  it("the grandfather list only shrinks: every listed row still fails (remove fixed rows)", () => {
    for (const id of grand) {
      const rs = ranges.filter((r) => r.id === id && !r.slab);
      expect(rs.some((r) => !checkCite(F, r).ok), `${id} now passes — delete it from cites-grandfathered.txt`).toBe(true);
    }
  });
});

// every ⊂ outer function must have a whole-function export on disk (gitignored dumps: skips without them)
const GF = "src/research/extractions/ghidra-full";
describe.skipIf(!fs.existsSync(GF))("cite gate — ⊂ ranges are backed by whole-function exports (exe-gated dumps)", () => {
  it("every function inside a ⊂ range is whole in some extraction .asm on disk", () => {
    // coverage = any .asm under src/research/extractions whose instruction lines span the function (Ghidra exports may have ranges>1 gaps: padding)
    const cov = [], lines = new Map();
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!p.endsWith(".asm") || fs.statSync(p).size > 5e7 || e.name in SLAB) continue;
      const txt = fs.readFileSync(p, "latin1").split("\n"); const gh = txt[0].startsWith("; Ghidra full-function export"); let lo = 1e12, hi = 0;
      for (const l of txt) { const x = LINE.exec(l); if (!x) continue; const va = parseInt(x[1], 16), end = va + x[2].trim().split(/ +/).length;
        lines.set(va, end); lo = Math.min(lo, va); hi = Math.max(hi, end); }
      if (gh) cov.push([lo, hi]); } };
    walk("src/research/extractions");
    for (const v of [...lines.keys()].sort((x, y) => x - y)) { const e = lines.get(v), t = cov.length && cov.__m; // merge contiguous/overlapping instruction runs across files
      if (t && v <= t[1]) t[1] = Math.max(t[1], e); else { cov.__m = [v, e]; cov.push(cov.__m); } }
    const have = { has: (entry) => { const f = F.find((g) => g[0] === entry); return cov.some(([a, b]) => a <= f[0] && b >= f[2] - PAD); } };
    const bad = [];
    for (const r of ranges.filter((x) => x.outer && !x.slab)) {
      for (const f of F.filter((g) => g[2] >= r.outer[0] && g[1] <= r.outer[1])) if (!have.has(f[0])) bad.push(`${r.id} fn ${f[0].toString(16)}`);
    }
    expect(bad, "export with src/research/scripts/re-ghidra.sh asm src/research/extractions/ghidra-full <va>").toEqual([]);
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
    walk("src/research/extractions");
    expect(bad).toEqual([]);
  });
});
