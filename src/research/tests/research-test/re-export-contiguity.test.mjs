// I73 guard: every whole-function export under src/research/extractions/ghidra-full is ONE contiguous byte span —
// consecutive lines abut (addr+len == next addr), the first line is the function entry, and the byte total equals the
// header's "(N bytes" + gapfill (N = Ghidra's own body bytes). A silently cut body (a Ghidra terminal-call / jump-table omission left as a hole) fails here.
// Data-gated on the (gitignored) dump dir. Swept 2026-11-17: 74+ exports, 0 holes; gapfill=N is the in-memory fill of body gaps.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const GF = "src/research/extractions/ghidra-full";
const files = fs.existsSync(GF) ? fs.readdirSync(GF).filter((f) => /^ghidra-full-[0-9a-f]+\.asm$/.test(f)) : [];

describe.skipIf(files.length === 0)("ghidra-full exports are contiguous spans", () => {
  it("every export: entry-first, no address hole, byte total == header bytes + gapfill", () => {
    expect(files.length).toBeGreaterThanOrEqual(74);
    for (const f of files) {
      const lines = fs.readFileSync(path.join(GF, f), "utf8").split("\n");
      const head = /body ([0-9a-f]{8})\.\.([0-9a-f]{8}) \((\d+) bytes; ranges=\d+; gapfill=(\d+)\)/.exec(lines[0]);
      expect(head, f).not.toBeNull();
      let prev = null, total = 0, first = null;
      for (const l of lines) {
        const m = /^\s+([0-9a-f]+):\t([0-9a-f ]+)\t/.exec(l);
        if (!m) continue;
        const a = parseInt(m[1], 16), n = m[2].trim().split(" ").length;
        if (first === null) first = a;
        if (prev !== null) expect(a, `${f}: hole before 0x${a.toString(16)}`).toBe(prev);
        prev = a + n; total += n;
      }
      expect(first, f).toBe(parseInt(head[1], 16));
      expect(total, f).toBe(Number(head[3]) + Number(head[4]));
      expect(prev, f).toBe(parseInt(head[2], 16) + 1);
    }
  });
});
