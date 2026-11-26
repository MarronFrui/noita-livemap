// The report job the genmap server runs in its spawn worker (src/generator/server/spawn-job.mjs): a spawn-only world built
// with the report's flags, then the report — with a monotone progress feed. METER-CLASS: E1 (count laws).
import { describe, test, expect } from "vitest";
import { buildReportJob, STAGES, stageFrac } from "../../../generator/server/spawn-job.mjs";
import { allUnlockFlags } from "../../../generator/lib/spawn-report.mjs";
import { dataDir, hasNoitaData, CAPTURE_SEED } from "../helpers/data.mjs";
import { GEN_CACHE_DIR } from "../../../generator/server/gen-cache.mjs";

describe("stage weights", () => {
  test("the stages tile 0..1 in order", () => {
    expect(STAGES.map((s) => s.name)).toEqual(["lanes", "wang", "report"]);
    expect(STAGES[0].from).toBe(0);
    expect(STAGES[2].to).toBe(1);
    STAGES.slice(1).forEach((s, i) => expect(s.from).toBe(STAGES[i].to));
    expect(stageFrac("wang", 0.5)).toBeCloseTo((STAGES[1].from + STAGES[1].to) / 2);
    expect(stageFrac("wang", 7)).toBe(STAGES[1].to); // clamped
  });
});

describe.skipIf(!hasNoitaData)("buildReportJob (data)", () => {
  test("the capture seed: the report + stage timings, progress monotone through lanes -> wang -> report, no script errors", async () => {
    const seen = [];
    const flags = allUnlockFlags(dataDir);
    const rep = await buildReportJob({ seed: CAPTURE_SEED, flags, dataDir, cacheDir: GEN_CACHE_DIR, onProgress: (p) => seen.push(p) });
    expect(rep.seed).toBe(CAPTURE_SEED);
    expect(rep.flags).toBe(flags.size);
    expect(rep.count).toBeGreaterThan(3500); // 3,914 since C191 ownership (was 5,554 with the phantom cells of a neighbour biome)
    expect(rep.errors).toEqual([]);
    expect(Object.keys(rep.timings)).toEqual(["lanes", "fill+wang", "report", "total"]);
    const fr = seen.map((p) => p.frac);
    expect(fr.every((f, i) => i === 0 || f >= fr[i - 1])).toBe(true); // monotone
    expect(fr.at(-1)).toBeGreaterThan(0.72);
    expect(fr.at(-1)).toBeLessThanOrEqual(1);
    const order = [...new Set(seen.map((p) => p.stage))];
    expect(order).toEqual(["lanes", "wang", "report"]);
    expect(seen.filter((p) => p.stage === "wang").length).toBeGreaterThan(5); // per-area ticks, not one jump
  }, 180000);
});
