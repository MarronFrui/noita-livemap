// dig #156 — I36's registered fix under count tests. The gate's decision core
// (src/research/scripts/precommit-gates-lib.mjs) is THE count-tested subject:
//   (1) each law pin FAILS under the pre-fix law (the exit-code-only gate):
//       the truncated 111-test class, the pre-summary abort class, the skip
//       drift, the stall class — all now REFUSE/RETRY where the old gate
//       would have let an exit-0 truncated run pass;
//   (2) the baseline file itself is pinned (the count law's reference).
// These tests are data-INDEPENDENT (pure strings + the tracked JSON) — they
// run everywhere, always RUN (never skip).
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { parseVitestSummary, parseVitestFiles, decideBattery, lanesFor, expectedSkipped, tier1Plan, decideRelated, stripAnsi, baselineHint, testDelta, isLaw, isGhidra, isCode, GUARDS, STALL_RE } from "../../scripts/precommit-gates-lib.mjs";

const BASE_ALL = JSON.parse(fs.readFileSync(new URL("../../scripts/precommit-baseline.json", import.meta.url), "utf8"));
const BASE = BASE_ALL.research; // the decision core is lane-agnostic; the research lane's section is the subject here

// the REAL 2026-10-17 tail shapes (the dig-#155 run + the (148)-era truncated one)
// the healthy tail = CONSTRUCTED from the tracked baseline (the decider's
// ok-path must accept the file's own counts; a literal snapshot would rust)
const TAIL_OK = [
  " ✓ src/research/tests/research-test/coords.test.mjs (4 tests) 2ms",
  "",
  ` Test Files  ${BASE.filesTotal - 1} passed | 1 skipped (${BASE.filesTotal})`,
  `      Tests  ${BASE.testsTotal - BASE.testsSkipped} passed | ${BASE.testsSkipped} skipped (${BASE.testsTotal})`,
  "   Start at  00:31:26",
  "   Duration  269.81s (transform 218ms, setup 0ms, collect 2.90s, tests 266.15s, environment 0ms, prepare 81ms)",
  "",
].join("\n");

const TAIL_TRUNCATED = [ // the I36 class: the run aborted before reaching the end
  " ✓ src/research/tests/generator-test/prng.test.mjs (14 tests) 40ms",
  " STDERR: Timeout calling \"onTaskUpdate\": a vitest worker RPC stall (the I36/(146) journal class)",
  "",
  "── 9 of 22 test files (111 tests)…",
].join("\n");

const TAIL_PARTIAL_SUMMARY = [ // a partial run that DID reach a (wrong) summary
  " Test Files  9 passed (22)",
  "      Tests  111 passed (111)",
].join("\n");

const TAIL_SKIP_DRIFT = [ // counts RUN, not skip — a hard-skip inflates M
  " Test Files  20 passed | 3 skipped (23)",
  "      Tests  297 passed | 44 skipped (341)",
].join("\n");

const TAIL_FAIL = [
  " Test Files  21 passed | 1 failed (22)",
  "      Tests  337 passed | 1 failed | 3 skipped (341)",
].join("\n");

describe("dig #156 — the battery gate decision core (I36 forms (a)+(b)", () => {
  it("parse: the healthy tail → the baseline's pass/skip/total (files −1, pass+skip)", () => {
    const s = parseVitestSummary(TAIL_OK);
    expect(s).toEqual({
      passed: BASE.testsTotal - BASE.testsSkipped,
      failed: 0,
      skipped: BASE.testsSkipped,
      todo: 0,
      total: BASE.testsTotal,
    });
    const f = parseVitestFiles(TAIL_OK);
    expect(f).toEqual({
      passed: BASE.filesTotal - 1,
      failed: 0,
      skipped: 1,
      total: BASE.filesTotal,
    });
  });

  it("parse: the failed-run shape `337 passed | 1 failed | 3 skipped (341)` parses (the fail field refuses, the total still matches)", () => {
    const s = parseVitestSummary(TAIL_FAIL);
    expect(s.failed).toBe(1);
    expect(s.total).toBe(341);
  });

  it("LAW (a): the I36 truncated run (9 files / 111 tests via the partial summary) = REFUSE, exit 0 and no stall needed — FAILS under the old exit-code-only gate", () => {
    const run = { exitCode: 0, output: TAIL_PARTIAL_SUMMARY };
    const d = decideBattery(run, BASE, { retries: 0 });
    expect(d.verdict).toBe("refuse");
    expect(d.reason).toContain(`Tests total 111 ≠ the baseline ${BASE.testsTotal}`);
    expect(d.reason).toContain("≠ the baseline"); // the count law's shape itself
  });

  it("LAW (a): the pre-summary abort (no Tests line at all) = REFUSE", () => {
    const run = { exitCode: 0, output: " ✓ src/research/tests/generator-test/prng.test.mjs (14 tests) 40ms\n ⎯⎯ killed mid-run ⎯⎯\n" };
    const d = decideBattery(run, BASE, { retries: 0 });
    expect(d.verdict).toBe("refuse");
    expect(d.reason).toContain("no Tests summary line");
  });

  it("LAW (a): the skip drift (44 skipped vs 3) = REFUSE — the counts-RUN bar, machine-checked", () => {
    const d = decideBattery({ exitCode: 0, output: TAIL_SKIP_DRIFT }, BASE, { retries: 0 });
    expect(d.verdict).toBe("refuse");
    expect(d.reason).toContain(`Tests skipped 44 ≠ the baseline ${BASE.testsSkipped}`);
  });

  it("LAW (a): a genuinely failed test (337/1/3/341, exit 1) = REFUSE (never retried past the stall law silently)", () => {
    const d = decideBattery({ exitCode: 1, output: TAIL_FAIL }, BASE, { retries: 0 });
    expect(d.verdict).toBe("refuse");
    expect(d.reason).toContain("1 test(s) failed");
  });

  it("LAW (b): the real truncated tail with the watchdog stall = RETRY once (the (146)-mitigation, first exercised); retry-exhausted = REFUSE with the journal context", () => {
    expect(STALL_RE.test(TAIL_TRUNCATED)).toBe(true);
    const first = decideBattery({ exitCode: 0, output: TAIL_TRUNCATED }, BASE, { retries: 0 });
    expect(first.verdict).toBe("retry");
    const second = decideBattery({ exitCode: 0, output: TAIL_TRUNCATED }, BASE, { retries: 1 });
    expect(second.verdict).toBe("refuse");
    expect(second.reason).toContain("stall class persisted past the retry");
  });

  it("LAW: the healthy tail = OK both fresh and after a satisfied retry", () => {
    expect(decideBattery({ exitCode: 0, output: TAIL_OK }, BASE, { retries: 0 }).verdict).toBe("ok");
    expect(decideBattery({ exitCode: 0, output: TAIL_OK }, BASE, { retries: 1 }).verdict).toBe("ok");
  });

  it("the tracked baseline is present, parseable, and pin-shaped (no reference = no law)", () => {
    expect(BASE.testsTotal).toBeTypeOf("number");
    expect(BASE.testsTotal).toBeGreaterThan(150); // the research lane (the old single battery was 341 at dig #155)
    expect(BASE.testsSkipped).toBeTypeOf("number"); // the count tracks the committed test set (the dig-#205 I50b skip = 4)
    expect(BASE.filesTotal).toBeGreaterThan(23);
    expect(typeof BASE.source).toBe("string");
  });
});

describe("the two lanes (prod / research) — the gate stops running the research battery for prod work", () => {
  it("a viewer / browser / server / build change is PROD only: no exe, no Ghidra in its gate", () => {
    for (const f of ["public/genmap.html", "src/generator/browser/worker-entry.mjs", "src/generator/server/tile-render.mjs", "src/generator/viewer/genmap-spawns.mjs", "src/generator/tools/e2e-browser.mjs", "vite.config.ts", "index.html", "package.json", "src/research/tests/generator-test/pages-build.test.mjs"]) {
      expect(lanesFor([f]), f).toEqual({ prod: true, research: false });
    }
  });
  it("research code / scripts / exe pins are RESEARCH only", () => {
    for (const f of ["src/research/lib/capture-sources.mjs", "src/research/scripts/re-ghidra.sh", "src/research/scripts/precommit-gates.mjs", "src/research/tests/research-test/coords.test.mjs", "src/research/experiments/x.mjs"]) {
      expect(lanesFor([f]), f).toEqual({ prod: false, research: true });
    }
  });
  it("the world-generation law (generator/lib) and the helpers / fixtures both suites read run BOTH lanes", () => {
    for (const f of ["src/generator/lib/colorize.mjs", "src/research/tests/helpers/x.mjs", "src/research/tests/fixtures/y.json"]) {
      expect(lanesFor([f]), f).toEqual({ prod: true, research: true });
    }
  });
  it("docs-only commits run neither lane; a mixed commit is the union", () => {
    expect(lanesFor(["README.md", "src/research/ABOUT_MATH.md", "src/generator/README.md"])).toEqual({ prod: false, research: false });
    expect(lanesFor(["public/genmap.html", "src/research/scripts/re-ghidra.sh"])).toEqual({ prod: true, research: true });
    expect(lanesFor([])).toEqual({ prod: false, research: false });
  });
  it("each lane has its own pinned baseline section", () => {
    for (const k of ["generator", "research"]) {
      const b = BASE_ALL[k];
      expect(b?.testsTotal, k).toBeGreaterThan(10);
      expect(b?.filesTotal, k).toBeGreaterThan(1);
      expect(expectedSkipped(b, "re"), k).toBeTypeOf("number");
      expect(expectedSkipped(b, "bare"), k).toBeTypeOf("number");
      expect(typeof b.source, k).toBe("string");
    }
    expect(BASE_ALL.generator.testsSkippedByEnv).toBeUndefined(); // the prod lane never depends on the exe / Ghidra
  });
  it("an env-keyed skip count is exact for the env asked, and falls back to testsSkipped", () => {
    const b = { filesTotal: 2, testsTotal: 10, testsSkipped: 3, testsSkippedByEnv: { re: 1 } };
    const tail = (sk) => ` Test Files  2 passed (2)\n      Tests  ${10 - sk} passed | ${sk} skipped (10)`;
    expect(decideBattery({ exitCode: 0, output: tail(1), env: "re" }, b).verdict).toBe("ok");
    expect(decideBattery({ exitCode: 0, output: tail(3), env: "re" }, b).verdict).toBe("refuse");
    expect(decideBattery({ exitCode: 0, output: tail(3), env: "bare" }, b).verdict).toBe("ok");
    expect(decideBattery({ exitCode: 0, output: tail(1), env: "bare" }, b).verdict).toBe("refuse");
  });
});

describe("the tiers — a commit proves only what it can have broken", () => {
  it("only the world-generation law (and the files both suites share) triggers the FULL batteries", () => {
    for (const f of ["src/generator/lib/colorize.mjs", "src/research/tests/helpers/world.mjs", "src/research/tests/fixtures/g.json"]) expect(isLaw(f), f).toBe(true);
    for (const f of ["public/genmap.html", "src/generator/server/tile-render.mjs", "src/generator/browser/worker-entry.mjs", "src/generator/viewer/live-link.mjs", "src/research/scripts/precommit-gates.mjs", "src/research/tests/research-test/coords.test.mjs", "src/generator/lib/README.md"]) expect(isLaw(f), f).toBe(false);
  });
  it("a changed Ghidra export is recognised (the hooks only note it; the reproducibility test is run by hand)", () => {
    for (const f of ["src/research/scripts/ghidra/ExportFunctions.java", "src/research/scripts/re-ghidra.sh", "src/research/extractions/ghidra-full/ghidra-full-100b7c0.asm"]) expect(isGhidra(f), f).toBe(true);
    for (const f of ["src/research/scripts/precommit-gates.mjs", "src/research/scripts/rea-mcp.sh", "src/research/extractions/MANIFEST.md", "src/generator/lib/world-gen.mjs"]) expect(isGhidra(f), f).toBe(false);
  });
  it("tier 1 = the staged code files + the always-on guards (+ the pack guards when the pack moves); never a doc", () => {
    const p = tier1Plan(["public/genmap.html", "src/generator/browser/worker-entry.mjs", "README.md", "vite.config.ts"]);
    expect(p.files).toEqual(["src/generator/browser/worker-entry.mjs", "vite.config.ts"]);
    expect(p.guards).toEqual(GUARDS);
    expect(tier1Plan(["public/game-data/noita-data.pack"]).guards.some((g) => g.endsWith("committed-data-pack.test.mjs"))).toBe(true);
    expect(isCode("README.md")).toBe(false);
  });
  it("every always-on guard exists on disk (a renamed guard must not silently stop guarding)", () => {
    for (const g of GUARDS) expect(fs.existsSync(new URL(`../../../../${g}`, import.meta.url)), g).toBe(true);
  });
  const ok = "      Tests  12 passed (12)";
  it("a related run is clean only with exit 0, a summary, >= 1 test, no failure, skips within budget", () => {
    expect(decideRelated({ exitCode: 0, output: ok }).verdict).toBe("ok");
    expect(decideRelated({ exitCode: 1, output: "      Tests  11 passed | 1 failed (12)" }).verdict).toBe("refuse");
    expect(decideRelated({ exitCode: 0, output: "" }).verdict).toBe("refuse"); // no summary = truncated
    expect(decideRelated({ exitCode: 0, output: "      Tests  0 passed (0)" }).verdict).toBe("refuse");
    expect(decideRelated({ exitCode: 0, output: "      Tests  9 passed | 3 skipped (12)" }, { maxSkipped: 1 }).verdict).toBe("refuse");
    expect(decideRelated({ exitCode: 0, output: "      Tests  11 passed | 1 skipped (12)" }, { maxSkipped: 1 }).verdict).toBe("ok");
  });
  it("a watchdog stall is retried once, then refused", () => {
    const out = `Error: Timeout calling "onTaskUpdate"`;
    expect(decideRelated({ exitCode: 1, output: out }, {}, { retries: 0 }).verdict).toBe("retry");
    expect(decideRelated({ exitCode: 1, output: out }, {}, { retries: 1 }).verdict).toBe("refuse");
  });
  it("the research lane's skip count is exact per environment (bare / re / ghidra)", () => {
    const b = BASE_ALL.research;
    expect(expectedSkipped(b, "ghidra")).toBe(0);
    expect(expectedSkipped(b, "re")).toBe(1);
    expect(expectedSkipped(b, "bare")).toBe(2);
  });
});

describe("a coloured vitest summary still parses (2026-11-27: a push died on 'no Tests summary line' with the summary on screen)", () => {
  const colour = "\x1b[2m      Tests \x1b[22m \x1b[1m\x1b[32m980 passed\x1b[39m\x1b[22m\x1b[2m | \x1b[22m\x1b[33m1 skipped\x1b[39m\x1b[90m (981)\x1b[39m\n\x1b[2m Test Files \x1b[22m \x1b[1m\x1b[32m64 passed\x1b[39m\x1b[22m\x1b[90m (64)\x1b[39m";
  it("ANSI is stripped before the summary / files / stall parsers", () => {
    expect(stripAnsi(colour)).toContain("Tests  980 passed | 1 skipped (981)");
    expect(parseVitestSummary(colour)).toEqual({ passed: 980, failed: 0, skipped: 1, todo: 0, total: 981 });
    expect(parseVitestFiles(colour).total).toBe(64);
    expect(decideRelated({ exitCode: 0, output: colour }, { maxSkipped: 1 }).verdict).toBe("ok");
    expect(decideRelated({ exitCode: 1, output: `\x1b[31mError: Timeout calling "onTaskUpdate"\x1b[39m` }, {}, { retries: 0 }).verdict).toBe("retry");
  });
});

describe("a clean run with different counts says exactly how to re-count (not just 'refused')", () => {
  const base = { filesTotal: 64, testsTotal: 979, testsSkipped: 1 };
  const run = (o) => ({ lane: "prod", key: "generator", exitCode: 0, summary: { passed: 980, failed: 0, skipped: 1, total: 981 }, files: { total: 64 }, env: null, ...o });
  it("names the file, the field and the new number", () => {
    const h = baselineHint(run({}), base);
    expect(h).toContain("src/research/scripts/precommit-baseline.json");
    expect(h).toContain('"generator.testsTotal": 979  ->  981');
    expect(h).not.toContain("filesTotal"); // unchanged fields are not listed
  });
  it("is silent for real problems: a failure, a non-zero exit, no summary, or counts that match", () => {
    expect(baselineHint(run({ summary: { failed: 1, skipped: 1, total: 981 } }), base)).toBeNull();
    expect(baselineHint(run({ exitCode: 1 }), base)).toBeNull();
    expect(baselineHint(run({ summary: null }), base)).toBeNull();
    expect(baselineHint(run({ summary: { failed: 0, skipped: 1, total: 979 } }), base)).toBeNull();
  });
  it("an env-keyed skip drift names the env's own field", () => {
    const b = { filesTotal: 27, testsTotal: 205, testsSkipped: 2, testsSkippedByEnv: { re: 1, ghidra: 0 } };
    const h = baselineHint({ lane: "research", key: "research", exitCode: 0, summary: { failed: 0, skipped: 2, total: 205 }, files: { total: 27 }, env: "re" }, b);
    expect(h).toContain('"research.testsSkippedByEnv.re": 1  ->  2');
  });
  it("testDelta counts the tests a staged diff opens / closes", () => {
    const diff = ["--- a/x.test.mjs", "+++ b/x.test.mjs", '+  it("new one", () => {', '+  test.skip("parked", () => {', '-  it("old", () => {', "+  const it2 = 1;"].join("\n");
    expect(testDelta(diff)).toBe(1);
    expect(testDelta("")).toBe(0);
  });
});
