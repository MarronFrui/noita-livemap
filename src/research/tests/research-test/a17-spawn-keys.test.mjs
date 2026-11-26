// A17 d1b: the walk's two key lookups (finder 0x7EB280 over the string vector at obj+0x80) resolve >= 0 for any scripted biome.
// Byte read 2026-11-17 (src/research/scripts/re-ghidra.sh asm; src/research/extractions/MANIFEST.md X-rows d1b):
//  - the walk 0x8eec70 gets obj = 0x7EC4E0(mgr, path = this+0x88) (@0x8eedcc; null ⇒ error log + crash path), then
//    finder(obj, "spawn_small_enemies") @0x8eeeb9 and finder(obj, "spawn_items") @0x8eeefc;
//  - the manager (global [0x1346cd8], ctor 0x7EB3B0, CSV loader 0x7EB480 on "data/scripts/wang_scripts.csv") parses EVERY CSV row
//    into a color->name map at mgr+0xc; the loader 0x7EC4E0 builds a 0x94-byte "BiomeSpawnScripts" object (ctor 0x7EAAF0) and
//    adds ALL map rows through 0x7EB020 into its vector at +0x80 (0x7EC4E0 @0x7ec5d8) — independent of the script's own functions;
//  - so the lookups are >= 0 whenever the CSV lists both names and the biome has a lua_script path.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { TARGET, PINNED_SHA256, sourceExe, sha256, peSections } from "../../scripts/rea-lib.mjs";
import { dataDir, hasNoitaData } from "../helpers/data.mjs";
import { loadBiomeConfig } from "../../../generator/lib/biomes.mjs";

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
const str = (va, n) => { const f = pe.toFile(va); return exe.subarray(f.offset, f.offset + n).toString("latin1"); };

describe.skipIf(!exe)("A17 d1b — key lookups (exe-gated)", () => {
  it("the walk's loader+finder call sites and the key strings", () => {
    expect(hex(0x8eedcc, 5)).toBe("e80fd7efff"); // call 0x7ec4e0
    expect(hex(0x8eeeb9, 5)).toBe("e8c2c3efff"); // call 0x7eb280
    expect(hex(0x8eeefc, 5)).toBe("e87fc3efff"); // call 0x7eb280
    expect(str(0x1173110, 19)).toBe("spawn_small_enemies");
    expect(str(0x1173124, 11)).toBe("spawn_items");
  });
  it("the loader adds every map row: add-path call inside the iteration of mgr+0xc; script path gate = non-empty", () => {
    expect(hex(0x7ec513, 4)).toBe("837b1000"); // cmp [ebx+0x10],0 (empty path ⇒ return null)
    expect(hex(0x7ec5d8, 5)).toBe("e843eaffff"); // call 0x7eb020 (add)
    expect(str(0x1154528, 17)).toBe("BiomeSpawnScripts");
    expect(str(0x1198454, 29)).toBe("data/scripts/wang_scripts.csv");
  });
});

describe.skipIf(!hasNoitaData)("A17 d1b — data side", () => {
  it("wang_scripts.csv lists both keys; every BitmapCaves biome with spawn chain active has a lua_script", () => {
    const csv = fs.readFileSync(path.join(dataDir, "scripts/wang_scripts.csv"), "utf8");
    expect(csv).toMatch(/,spawn_small_enemies,/);
    expect(csv).toMatch(/,spawn_items,/);
    const cfg = loadBiomeConfig(dataDir);
    const defs = [...cfg.biomes.values()];
    const active = defs.filter((d) => d?.bitmapCaves && d.bitmapCaves.spawnPercent > 0);
    expect(active.length).toBeGreaterThan(0);
    for (const d of active) expect(d.luaScript, d.name).toBeTruthy();
  });
});
