// src/research/tests/research-test/l3-session-state.test.mjs — the hills / winter caves-field residual = the per-SESSION spawn-down track (A17 d1l).
//
// Law (bytes): the L3 chain (do_beginning_down, generator 0x8efdd0 @0x8f25ab..0x8f2626 + @0x8f284a) draws its four setup values
// (lo, hi, x0, vel) from the game's SHARED rand() state [0x132a388]: `imul ecx,[0x132a388],0x343fd; add ecx,0x269ec3`. That global
// lives in .data's zero-init tail and is seeded by a CRT static initializer (0x413c40, _initterm entry @0x114b660):
// srand(_time64(0)); [0x132a388] = _time64(0) ^ 0xC (IAT 0x114a388 = MSVCR120 _time64, 0x114a484 = srand); ~697 inlined LCG steps
// across the exe advance it during play. So the track is a session value, not a function of the world seed: two CE dumps of seed
// 78633191 differ only along it (desert / pyramid dumps: identical). The port keeps a fixed stand-in state (opts.l3State, A17 d1l).
// The old attribution (A17 d1i: the residual = the CaveStructure record stamps' field blend) fails here: the stamp-paint model
// (paintStamps = true) breaks the field outside the track region. METER-CLASS: E1 (per-cell field agreement vs the CE grids).
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { loadBiomeConfig } from "../../../generator/lib/biomes.mjs";
import { buildCavesField } from "../../../generator/lib/caves-field.mjs";
import { dataDir, hasNoitaData, repoRoot } from "../helpers/data.mjs";
import { TARGET, PINNED_SHA256, sourceExe, sha256, peSections } from "../../scripts/rea-lib.mjs";

function pinnedExe() {
  for (const p of [TARGET, sourceExe()]) {
    if (!fs.existsSync(p)) continue;
    const buf = fs.readFileSync(p);
    if (sha256(buf) === PINNED_SHA256) return buf;
  }
  return null;
}
const exe = pinnedExe();
describe.skipIf(!exe)("the shared rand state [0x132a388] (exe-gated)", () => {
  const pe = exe ? peSections(exe) : null;
  const hex = (va, n) => { const f = pe.toFile(va); return exe.subarray(f.offset, f.offset + n).toString("hex"); };
  test("the CRT initializer 0x413c40: esi = [_time64]; srand(time(0)); …; mov [0x132a388], time(0) ^ 0xC", () => {
    expect(hex(0x413c41, 6)).toBe("8b3588a31401"); // mov esi,[0x114a388]
    expect(hex(0x413c4c, 6)).toBe("ff1584a41401"); // call [0x114a484] (srand)
    expect(hex(0x413c7c, 15)).toBe("ffd683f00c6890961401a388a33201"); // call esi; xor eax,0xc; push …; mov [0x132a388],eax
    const t = pe.toFile(0x114b660); // the _initterm table slot pointing at 0x413c40
    expect(exe.readUInt32LE(t.offset)).toBe(0x413c40);
  });
  test("the L3 setup reads it: imul ecx,[0x132a388],0x343fd @0x8f25ab; add ecx,0x269ec3 @0x8f25cf", () => {
    expect(hex(0x8f25ab, 10)).toBe("690d88a33201fd430300");
    expect(hex(0x8f25cf, 6)).toBe("81c1c39e2600");
  });
  test("N: the state is shared — >= 600 inlined LCG steps (imul 0x343fd) and >= 800 references to 0x132a388 in .text", () => {
    const t = pe.sections.find((s) => s.name === ".text"), text = exe.subarray(t.raw, t.raw + t.rawSize);
    const count = (b) => { let n = 0, i = 0; while ((i = text.indexOf(b, i)) >= 0) { n++; i++; } return n; };
    expect(count(Buffer.from("fd430300", "hex"))).toBeGreaterThanOrEqual(600); // measured 697
    expect(count(Buffer.from("88a33201", "hex"))).toBeGreaterThanOrEqual(800); // measured 806
  });
});

describe.skipIf(!hasNoitaData())("the hills residual vs the CE grids lies on the L3 track (fixtures ce-grid-hills-<seed>.f32)", () => {
  const cfg = loadBiomeConfig(dataDir);
  const hills = [...cfg.biomes.values()].find((d) => d.filename === "data/biome/hills.xml");
  for (const seed of [78633191, 78633192]) {
    test(`${seed}: >= 95 % of the residual sits in the region the L3 state controls; outside it the field = the game's >= 99.95 %; the stamp-paint model fails there`, () => {
      const b = fs.readFileSync(path.join(repoRoot, `src/research/tests/fixtures/oracle/ce-grid-hills-${seed}.f32`));
      const g = new Float32Array(b.buffer, b.byteOffset, b.length / 4);
      const base = buildCavesField(dataDir, hills, seed).field;
      const region = new Uint8Array(g.length);
      for (let k = 0; k < 24; k++) {
        const alt = buildCavesField(dataDir, hills, seed, false, { l3State: (Math.imul(k + 1, 0x9e3779b1) ^ 0x5bd1e995) | 0 }).field;
        for (let i = 0; i < g.length; i++) if (Math.abs(alt[i] - base[i]) >= 1e-4) region[i] = 1;
      }
      const painted = buildCavesField(dataDir, hills, seed, true).field;
      let res = 0, inR = 0, out = 0, outEq = 0, outPaintEq = 0;
      for (let i = 0; i < g.length; i++) {
        const miss = Math.abs(base[i] - g[i]) >= 1e-4;
        if (miss) { res++; if (region[i]) inR++; }
        if (!region[i]) { out++; if (!miss) outEq++; if (Math.abs(painted[i] - g[i]) < 1e-4) outPaintEq++; }
      }
      expect(res).toBeGreaterThan(500); // the residual exists (measured 1,193 / 814)
      expect(inR / res).toBeGreaterThanOrEqual(0.95); // measured 97.0 / 96.1 %
      expect(outEq / out).toBeGreaterThanOrEqual(0.9995); // measured 99.972 / 99.975 %
      expect(outPaintEq / out).toBeLessThan(0.995); // the stamp-blend attribution: the paint lane breaks the rest of the field
    }, 240000);
  }
});
