// Cite gate: every VA range a MANIFEST row cites must be WHOLE Ghidra function(s)
// (start == a function entry, end within PAD of a function's last byte), per
// src/research/re/function-bounds.tsv (regenerate: src/research/scripts/re-ghidra.sh bounds <file>).
import fs from 'node:fs';
export const PAD = 16; // trailing int3/nop padding or the ret itself
export function loadBounds(p = 'src/research/re/function-bounds.tsv') {
  const F = fs.readFileSync(p, 'utf8').trim().split('\n').map((l) => l.split('\t').map((h) => parseInt(h, 16)));
  F.sort((x, y) => x[1] - y[1]); // [entry, min, max]
  return F;
}
function overlapping(F, a, b) { // binary search on min
  let lo = 0, hi = F.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (F[m][2] < a) lo = m + 1; else hi = m; }
  const out = [];
  for (let i = lo; i < F.length && F[i][1] <= b; i++) if (F[i][2] >= a) out.push(F[i]);
  return out;
}
/** -> { ok, why } for one cited range */
export function checkRange(F, a, b) {
  const fs_ = overlapping(F, a, b);
  if (!fs_.length) return { ok: false, why: 'no Ghidra function in range' };
  const first = fs_[0], last = fs_[fs_.length - 1];
  if (first[0] !== a && first[1] !== a) return { ok: false, why: `starts mid-function (${first[0].toString(16)}..${first[2].toString(16)})` };
  if (b < last[2] - PAD || b > last[2] + PAD * 4) return { ok: false, why: `ends ${b < last[2] ? 'inside' : 'past'} function ${last[0].toString(16)}..${last[2].toString(16)}` };
  return { ok: true };
}
/** -> { ok, why } for one parsed MANIFEST range: whole function(s), OR a sub-range written
 *  `0xA..0xB ⊂ 0xE..0xF` where the OUTER range is whole function(s) and contains it. */
export function checkCite(F, r) {
  if (!r.outer) return checkRange(F, r.a, r.b);
  const [e, f] = r.outer;
  if (r.a < e || r.b > f + PAD * 4) return { ok: false, why: `sub-range not inside its ⊂ range 0x${e.toString(16)}..0x${f.toString(16)}` };
  const c = checkRange(F, e, f);
  return c.ok ? c : { ok: false, why: `⊂ range: ${c.why}` };
}
export const RANGE_RE = /0x([0-9A-Fa-f]{6,8})\s*(?:\.\.|–|-)\s*0x([0-9A-Fa-f]{6,8})(?:\s*⊂\s*0x([0-9A-Fa-f]{6,8})\s*(?:\.\.|–|-)\s*0x([0-9A-Fa-f]{6,8}))?/g;
export function manifestRanges(md = fs.readFileSync('src/research/extractions/MANIFEST.md', 'utf8')) {
  const out = [];
  for (const l of md.split('\n')) {
    if (!l.startsWith('| X')) continue;
    const c = l.split('|').map((s) => s.trim());
    const slab = /SLAB|old convention|PRE-111/.test(c[3]);
    for (const m of c[3].matchAll(RANGE_RE)) {
      const a = parseInt(m[1], 16), b = parseInt(m[2], 16);
      const outer = m[3] ? [parseInt(m[3], 16), parseInt(m[4], 16)] : null;
      if (a >= 0x401000 && b > a && b <= 0x1100000 && b - a < 0x20000) out.push({ id: c[1], a, b, slab, outer });
    }
  }
  return out;
}
