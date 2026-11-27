// X234/X235 reproducibility: regenerate the whole-function exports through src/research/scripts/re-ghidra.sh
// and compare to the md5 recorded in MANIFEST (md5 of the files concatenated in name order).
// Gated on the pinned exe + the Ghidra project + the dump dir, AND opt-in (REA_GHIDRA_REPRO=1): it re-runs headless Ghidra, which writes
// ~/.config/ghidra and locks the project (both outside the workspace). NO hook runs it — a sandboxed agent cannot, and it failed every push from
// one (2026-11-27); the gate only notes when the Ghidra export changed (precommit-gates-lib.mjs isGhidra). Run it by hand, from a normal terminal:
// `npm run gate:ghidra` (the research battery + this test) or `REA_GHIDRA_REPRO=1 npx vitest run <this file>`. Skips otherwise.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { TARGET, PINNED_SHA256, sha256 } from "../../scripts/rea-lib.mjs";

const GF = "src/research/extractions/ghidra-full";
const PROJ = process.env.REA_GHIDRA_PROJECT_DIR ?? path.join(os.homedir(), "work/ghidra-projects");
const GH = process.env.REA_GHIDRA_DIR ?? path.join(os.homedir(), "tools/ghidra");
const wanted = process.env.REA_GHIDRA_REPRO === "1";
const ready = wanted && fs.existsSync(TARGET) && sha256(fs.readFileSync(TARGET)) === PINNED_SHA256
  && fs.existsSync(path.join(PROJ, "noita.gpr")) && fs.existsSync(path.join(GH, "support/analyzeHeadless")) && fs.existsSync(GF);

const md = fs.readFileSync("src/research/extractions/MANIFEST.md", "utf8");
const row = (id) => md.split("\n").find((l) => l.startsWith(`| ${id} |`)) ?? "";
const md5Of = (dir, names) => { const h = crypto.createHash("md5"); for (const n of [...names].sort()) h.update(fs.readFileSync(path.join(dir, n))); return h.digest("hex"); };
// X235's VAs are listed in its row; X234 = every other ghidra-full file
const x235 = (/WHOLE Ghidra functions[^(]*\(([^)]*)\)/.exec(row("X235"))?.[1].match(/\b[0-9a-f]{6,7}\b/g) ?? []);
// X236's VAs are listed in its row's file cell (7 functions: the A17 d1b key-hit chain)
const x236 = (/\(8 files[^)]*\)/.exec(row("X236"))?.[0].match(/\b[0-9a-f]{6,7}\b/g) ?? []);
// X237's VAs: the 2 files of the A17 d1g seed-lane read (Random ctor + fnC1)
const x237 = (/\(2 files[^)]*\)/.exec(row("X237"))?.[0].match(/\b[0-9a-f]{6,7}\b/g) ?? []);
const x238 = (/\(2 files[^)]*\)/.exec(row("X238"))?.[0].match(/\b[0-9a-f]{6,7}\b/g) ?? []);
const x239 = (/\(4 files[^)]*\)/.exec(row("X239"))?.[0].match(/\b[0-9a-f]{6,7}\b/g) ?? []);
const name = (va) => `ghidra-full-${va}.asm`;

describe("manifest rows (data-free)", () => {
  it("X235 lists 37 function starts and an md5", () => {
    expect(x235.length).toBe(37);
    expect(/`[0-9a-f]{32}`/.test(row("X235"))).toBe(true);
  });
});

describe.skipIf(!ready)("X234/X235 regenerate byte-identically through src/research/scripts/re-ghidra.sh (Ghidra-gated)", () => {
  it("fresh export == on-disk dump, and md5 == the MANIFEST md5", () => {
    const all = fs.readdirSync(GF).filter((f) => /^ghidra-full-[0-9a-f]+\.asm$/.test(f));
    const vas = all.map((f) => /ghidra-full-([0-9a-f]+)\.asm/.exec(f)[1]);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "re-repro-"));
    try {
      execFileSync("src/research/scripts/re-ghidra.sh", ["asm", tmp, vas.join(",")], { stdio: "pipe", timeout: 600000 });
      for (const f of all) expect(fs.readFileSync(path.join(tmp, f)).equals(fs.readFileSync(path.join(GF, f))), f).toBe(true);
      const s235 = new Set(x235.map(name));
      const s236 = new Set(x236.map(name)), s237 = new Set(x237.map(name)), s238 = new Set(x238.map(name)), s239 = new Set(x239.map(name));
      const a = all.filter((f) => !s235.has(f) && !s236.has(f) && !s237.has(f) && !s238.has(f) && !s239.has(f)), b = all.filter((f) => s235.has(f)), c = all.filter((f) => s236.has(f)), e = all.filter((f) => s237.has(f)), e8 = all.filter((f) => s238.has(f)), e9 = all.filter((f) => s239.has(f));
      expect(e9.length).toBe(4);
      expect(md5Of(tmp, e9)).toBe(/`([0-9a-f]{32})`/.exec(row("X239"))[1]);
      expect(e8.length).toBe(2);
      expect(md5Of(tmp, e8)).toBe(/`([0-9a-f]{32})`/.exec(row("X238"))[1]);
      expect(e.length).toBe(2);
      expect(md5Of(tmp, e)).toBe(/`([0-9a-f]{32})`/.exec(row("X237"))[1]);
      expect(c.length).toBe(8);
      expect(md5Of(tmp, c)).toBe(/`([0-9a-f]{32})`/.exec(row("X236"))[1]);
      expect(md5Of(tmp, b)).toBe(/`([0-9a-f]{32})`/.exec(row("X235"))[1]);
      expect(md5Of(tmp, a)).toBe(/`([0-9a-f]{32})`/.exec(row("X234"))[1]);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }, 700000);
});
