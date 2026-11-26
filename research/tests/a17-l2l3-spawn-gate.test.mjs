// A17 step 1: the L2/L3 spawn lanes (0x8efdd0, scatter sites 0x8f255d / 0x8f2efb) gate on `index > 0` (JLE), the walk (0x8eec70) on
// `index >= 0` (JL). The vector index = rank of the CSV color in the ASCENDING color map (map compare = unsigned less, 0x933fe0 @0x934000
// `cmp [node+0x10],key; jnc`; the loader 0x7ec4e0 iterates begin..end and the add path 0x7eb020 pushes at index = size).
// CORRECTED A17 d1i: the map key = the colour with R/B bytes swapped (0x454d90); spawn_small_enemies = index 1, spawn_items = 5 (the CE
// byte planes hold 2 / 6) ⇒ both indices > 0 ⇒ the L2/L3 coin lanes DO run the selector + scatter (the earlier 'items = 0 ⇒ skip' was wrong).
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { TARGET, PINNED_SHA256, sourceExe, sha256, peSections } from "../scripts/rea-lib.mjs";
import { dataDir, hasNoitaData } from "../../tests/helpers/data.mjs";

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

describe.skipIf(!hasNoitaData())("A17 spawn key indices — the CSV ranks (data side)", () => {
  it("vector order = ascending unsigned R/B-SWAPPED colour (0x454d90): spawn_small_enemies = 1, spawn_items = 5 (the CE planes hold 2 / 6)", () => {
    const csv = fs.readFileSync(path.join(dataDir, "scripts/wang_scripts.csv"), "utf8").replace(/\r/g, "").split("\n").slice(1).filter((l) => l.includes(","));
    const byKey = new Map();
    for (const l of csv) { const [c, n] = l.split(","); const v = parseInt(c, 16) >>> 0; const k = ((v & 0xff00ff00) | ((v & 0xff) << 16) | ((v >>> 16) & 0xff)) >>> 0; if (!byKey.has(k)) byKey.set(k, n); }
    const names = [...byKey.keys()].sort((a, b) => a - b).map((k) => byKey.get(k));
    expect(names.indexOf("spawn_small_enemies")).toBe(1);
    expect(names.indexOf("spawn_items")).toBe(5);
  });
});

// A17 step 3: the recorder 0x8FAFC0(x, y, idx) — byte plane value = idx + 1, record vector entry = (x, y, idx), in-place update on a repeat.
describe.skipIf(!exe)("A17 recorder 0x8FAFC0 (exe-gated, X234 ghidra-full-8fafc0)", () => {
  it("value arg incremented first (1..254 asserted), byte plane [P+0x58][y*w+x] := value", () => {
    expect(hex(0x8fb022, 1)).toBe("40"); // inc eax
    expect(hex(0x8fb032, 2)).toBe("85c0"); // test eax,eax (assert > 0)
    expect(hex(0x8fb0fe, 5)).toBe("3dff000000"); // cmp eax,0xff (assert < 255)
    expect(hex(0x8fb1be, 4)).toBe("0faf450c"); // imul eax,[ebp+0xc] (y * w)
    expect(hex(0x8fb1d3, 2)).toBe("8808"); // mov [eax],cl  (the byte := idx + 1)
  });
  it("record vector (stride 0xc at P+0x80): existing (x,y) updated to idx (dec al), else pushed (x,y,idx)", () => {
    expect(hex(0x8fb1f3, 2) + hex(0x8fb1fa, 3)).toBe("3906" + "394604"); // cmp [esi],eax ; cmp [esi+4],eax
    expect(hex(0x8fb247, 2) + hex(0x8fb24a, 3)).toBe("fec8" + "884608"); // dec al ; mov [esi+8],al
    expect(hex(0x8fb22d, 2)).toBe("fec8"); // the push path stores idx (dec al) too
  });
});

// A17 step 4: the walk 0x8eec70's PRNG draw SITES (whole-function census, X236): 6 prologue calls of 0x10098c0 (@0x8eecc1, 0x8eef17, 0x8eef45,
// 0x8eef69, 0x8eef8e, 0x8eefb3) + the loop's D3 / D4 (@0x8ef3b3 / 0x8ef3cf) + the growth re-jitter @0x8ef6c0 + the child budget @0x8ef7c6, and
// 7 inline Schrage draws (imul 0x41a7: roll @0x8ef258, D2 arm @0x8ef306, bias1 @0x8ef440, bias2 @0x8ef4e8, x-law @0x8ef5aa, growth gate @0x8ef677,
// child gate @0x8ef72b). In address order = the port's walkChain order: roll, D2, D3, D4, bias1, bias2, x-law, growth gate, re-jitter, child gate, child budget.
describe.skipIf(!exe)("A17 walk draw-site census (exe-gated)", () => {
  it("the 10 call sites of 0x10098c0 and the 7 inline Schrage draws are where the port models them", () => {
    for (const va of [0x8eecc1, 0x8eef17, 0x8eef45, 0x8eef69, 0x8eef8e, 0x8eefb3, 0x8ef3b3, 0x8ef3cf, 0x8ef6c0, 0x8ef7c6]) {
      const f = pe.toFile(va); expect(exe[f.offset], va.toString(16)).toBe(0xe8);
      const rel = exe.readInt32LE(f.offset + 1);
      expect((va + 5 + rel) >>> 0).toBe(0x10098c0);
    }
    for (const va of [0x8ef258, 0x8ef306, 0x8ef440, 0x8ef4e8, 0x8ef5aa, 0x8ef677, 0x8ef72b]) expect(hex(va, 6)).toBe("69c9a7410000");
  });
});

// A17 step 4b: the caller's walk section (0x8eff39..0x8f0663 in 0x8efdd0): 31 draw sites in bytes; the lane select = 3 − trunc(−3u) ∈ {3,4,5}
// (K = −3.0 @0x11e05f8) so the jump table's arms 0..2 (@0x8f02e7 / 0x8f0307 / 0x8f0324, 3 sites) are UNREACHABLE ⇒ 28 reachable sites = the port's
// 28 (cursor 1, case A 2, case B 2, switch 7 [2 jitter + Y0 + lane + 3 arms], budget section 9, flag=1 section 5, two 50/101 gates 2).
describe.skipIf(!exe)("A17 caller walk-section census (exe-gated)", () => {
  it("lane select constants and jump table: only arms 3,4,5 reachable", () => {
    expect(hex(0x11e05f8, 8)).toBe("00000000000008c0"); // -3.0
    expect(hex(0x11dfef0, 8)).toBe("0000000000001840"); // 6.0 (Y0 = trunc(6u))
    const t = hex(0x8f2fd0, 24).match(/.{8}/g).map((w) => Buffer.from(w, "hex").readUInt32LE(0));
    expect(t).toEqual([0x8f02e7, 0x8f0307, 0x8f0324, 0x8f0341, 0x8f035e, 0x8f037b]);
    expect(hex(0x8f02d5, 5)).toBe("2bc883f905"); // sub ecx,eax ; cmp ecx,5
  });
});

// A17 step 4c: the whole generator 0x8efdd0 has 79 inline/called draw sites (scan: `call 0x10098c0` + `imul r,r,0x41a7`); per phase by address
// (walk-caller 0x8eff00..0x8f0700 = 33 incl. the 2 count rolls, loop B 0x8f0700..0x8f0d92 = 10, loop C ..0x8f117b = 5, records ..0x8f1a00 = 5, the L2/L3
// region = the rest). Loop B / C / record-lane counts equal the port's site structure (B: count, base, X, R, Yend, 20 % gate, u6, then R / 50 % gate / v;
// C: count, y, x, v, R; records: count + 4 inline per stamp).
describe.skipIf(!exe)("A17 generator draw-site census (exe-gated)", () => {
  it("79 sites total; per-phase counts", () => {
    const sites = [];
    const lo = 0x8efdd0, hi = 0x8f2fcc;
    for (let va = lo; va < hi; va++) {
      const f = pe.toFile(va);
      if (exe[f.offset] === 0xe8 && ((va + 5 + exe.readInt32LE(f.offset + 1)) >>> 0) === 0x10098c0) sites.push(va);
      else if (exe[f.offset] === 0x69 && exe.readUInt32LE(f.offset + 2) === 0x41a7 && (exe[f.offset + 1] & 0xc0) === 0xc0) sites.push(va);
    }
    const n = (a, b) => sites.filter((v) => v >= a && v < b).length;
    expect(sites.length).toBe(79);
    expect(n(0x8eff00, 0x8f0700)).toBe(33);
    expect(n(0x8f0700, 0x8f0d92)).toBe(10); // loop B
    expect(n(0x8f0d92, 0x8f117b)).toBe(5); // loop C
    expect(n(0x8f117b, 0x8f1a00)).toBe(5); // record lane (count + 4 inline)
  });
});
