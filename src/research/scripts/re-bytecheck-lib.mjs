// PE-aware VA -> file bytes for the pinned exe, plus objdump/Ghidra .asm line parsing.
import fs from 'node:fs';
export function loadPE(path) {
  const b = fs.readFileSync(path);
  const pe = b.readUInt32LE(0x3c);
  const nsec = b.readUInt16LE(pe + 6), opt = b.readUInt16LE(pe + 20), base = b.readUInt32LE(pe + 24 + 28);
  const secs = [];
  for (let i = 0; i < nsec; i++) {
    const o = pe + 24 + opt + i * 40;
    secs.push({ va: base + b.readUInt32LE(o + 12), vsize: b.readUInt32LE(o + 8), raw: b.readUInt32LE(o + 20), rsize: b.readUInt32LE(o + 16) });
  }
  return { b, secs, read(va, n) {
    for (const s of secs) if (va >= s.va && va + n <= s.va + Math.min(s.vsize, s.rsize)) { const f = s.raw + va - s.va; return b.subarray(f, f + n); }
    return null;
  } };
}
export const LINE = /^\s*([0-9a-f]{6,8}):\t((?:[0-9a-f]{2} +)*[0-9a-f]{2})\s*(?:\t|$)/;
