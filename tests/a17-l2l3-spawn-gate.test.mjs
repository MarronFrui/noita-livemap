// A17 step 1: the L2/L3 spawn lanes (0x8efdd0, scatter sites 0x8f255d / 0x8f2efb) gate on `index > 0` (JLE), the walk (0x8eec70) on
// `index >= 0` (JL). The vector index = rank of the CSV color in the ASCENDING color map (map compare = unsigned less, 0x933fe0 @0x934000
// `cmp [node+0x10],key; jnc`; the loader 0x7ec4e0 iterates begin..end and the add path 0x7eb020 pushes at index = size).
// wang_scripts.csv: spawn_items = 0xff00ff00 = the smallest color = index 0; spawn_small_enemies = index 22.
// => the walk's chain runs (0 >= 0) but the L2/L3 coin lanes skip after the coin draw (items index 0 <= 0): no selector / scatter draws.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { TARGET, PINNED_SHA256, sourceExe, sha256, peSections } from "../scripts/rea-lib.mjs";
import { dataDir, hasNoitaData } from "./helpers/data.mjs";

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

describe.skipIf(!exe)("A17 L2/L3 spawn gates (exe-gated)", () => {
  it("L2 / L3: small idx [ebp-0x150] and items idx [ebp-0x124] gated with JLE (<= 0 skips)", () => {
    expect(hex(0x8f2474, 7) + hex(0x8f247b, 6)).toBe("83bdb0feffff00" + "0f8eec000000"); // L2 small
    expect(hex(0x8f2481, 7) + hex(0x8f2488, 6)).toBe("83bddcfeffff00" + "0f8edf000000"); // L2 items
    expect(hex(0x8f2e12, 7) + hex(0x8f2e19, 6)).toBe("83bdb0feffff00" + "0f8eec000000"); // L3 small
    expect(hex(0x8f2e1f, 7) + hex(0x8f2e26, 6)).toBe("83bddcfeffff00" + "0f8edf000000"); // L3 items
  });
  it("the walk gates with JL (< 0 skips): index 0 passes", () => {
    expect(hex(0x8ef3a5, 4) + hex(0x8ef3a9, 2)).toBe("837da800" + "7c56");
    expect(hex(0x8ef3ab, 4) + hex(0x8ef3af, 2)).toBe("837d9c00" + "7c50");
  });
  it("the color map is ascending (lower_bound walk: node.key >= key -> left, unsigned)", () => {
    expect(hex(0x934000, 5)).toBe("3950107305"); // cmp [eax+0x10],edx ; jnc
  });
});

describe.skipIf(!hasNoitaData())("A17 L2/L3 spawn gates — the CSV ranks (data side)", () => {
  it("spawn_items = index 0, spawn_small_enemies = index 22 (ascending unique colors)", () => {
    const csv = fs.readFileSync(path.join(dataDir, "scripts/wang_scripts.csv"), "utf8").replace(/\r/g, "").split("\n").slice(1).filter(Boolean);
    const byColor = new Map();
    for (const l of csv) { const [c, n] = l.split(","); const k = parseInt(c, 16) >>> 0; if (!byColor.has(k)) byColor.set(k, n); }
    const names = [...byColor.keys()].sort((a, b) => a - b).map((k) => byColor.get(k));
    expect(names.indexOf("spawn_items")).toBe(0);
    expect(names.indexOf("spawn_small_enemies")).toBe(22);
  });
});
