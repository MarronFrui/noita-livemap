// src/research/scripts/precommit-gates-lib.mjs — the pure decision core of the precommit
// battery gate (I36), kept separate so vitest can test it without the gate
// CLI's side effects.
//
// The battery can truncate silently under the vitest worker RPC watchdog, so
// the exit code alone is not trusted: parse vitest's own summary totals and
// refuse any run whose total ≠ the tracked baseline (independent of the exit
// code), with one retry on the watchdog stall (`Timeout calling
// "onTaskUpdate"`); a retried run must then hit the baseline or the gate
// refuses. Charter: counts run, not skip — the baseline also pins the skipped
// count.

// The watchdog stall class (vitest worker RPC timeout): lines like `Error: Timeout calling "onTaskUpdate" (2 × 5006ms)`.
export const STALL_RE = /Timeout calling "(?:onTaskUpdate|onCountTaskStart|onUserLog)"/;

// parseVitestSummary — the `Tests N passed | M skipped (T)` tail line
// (vitest 2/3 summary, indented): fields in any order, one trailing `(total)`.
// Returns null when no Tests line is found (truncated before the summary;
// the caller refuses on null).
// total falls back to the fields' sum when the trailer is absent.
// vitest colours its summary when FORCE_COLOR is set (npm exports it from an interactive terminal): `ESC[2m      Tests ESC[22m …`
// would never match `^\s*Tests`. Every parser below strips ANSI first.
export const stripAnsi = (s) => String(s ?? "").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");

export function parseVitestSummary(output) {
  output = stripAnsi(output);
  const line = (/^[ \t]*Tests\s+(.*)$/m.exec(output ?? "") ?? [])[1];
  if (line === undefined) return null;
  const fields = {};
  for (const f of line.matchAll(/(\d+) (passed|failed|skipped|todo)/g)) fields[f[2]] = Number(f[1]);
  const pt = /\((\d+)\)\s*$/.exec(line);
  const total = pt ? Number(pt[1]) : (Object.values(fields).reduce((a, b) => a + b, 0) || null);
  return {
    passed: fields.passed ?? null,
    failed: fields.failed ?? 0,
    skipped: fields.skipped ?? 0,
    todo: fields.todo ?? 0,
    total,
  };
}

// parseVitestFiles — the `Test Files  A passed | B skipped (T)` line, same shape.
export function parseVitestFiles(output) {
  output = stripAnsi(output);
  const line = (/^[ \t]*Test Files\s+(.*)$/m.exec(output ?? "") ?? [])[1];
  if (line === undefined) return null;
  const fields = {};
  for (const f of line.matchAll(/(\d+) (passed|failed|skipped|todo)/g)) fields[f[2]] = Number(f[1]);
  const pt = /\((\d+)\)\s*$/.exec(line);
  const total = pt ? Number(pt[1]) : (Object.values(fields).reduce((a, b) => a + b, 0) || null);
  return { passed: fields.passed ?? null, failed: fields.failed ?? 0, skipped: fields.skipped ?? 0, total };
}

// decideBattery — the gate's pure verdict. inputs: run = { exitCode, output,
// summary|null; files|null }, baseline = the tracked JSON
// { testsTotal, testsSkipped, filesTotal }, retries = how many retries were
// spent so far (0 or 1). Verdicts: "ok" | "retry" | "refuse".
export function decideBattery(run, baseline, { retries = 0 } = {}) {
  const b = baseline ?? {};
  if (!Number.isInteger(b.testsTotal) || b.testsTotal < 1) {
    return { verdict: "refuse", reason: "the battery baseline is missing/unreadable (src/research/scripts/precommit-baseline.json) — the count law has no reference" };
  }
  const stalled = stripAnsi(run.output).match(STALL_RE) != null;
  const summary = run.summary ?? parseVitestSummary(run.output);
  const files = run.files ?? parseVitestFiles(run.output);
  const nonZeroExit = run.exitCode !== 0;

  const mismatch = [];
  if (summary === null) mismatch.push("no Tests summary line in the battery output (truncated or abort-before-summary)");
  else {
    if (summary.total !== b.testsTotal) {
      mismatch.push(`Tests total ${summary.total} ≠ the baseline ${b.testsTotal} (the I36 truncation class: a partial run is REFUSED regardless of the exit code)`);
    }
    if (summary.failed !== 0) mismatch.push(`${summary.failed} test(s) failed`);
    const wantSkipped = expectedSkipped(b, run.env);
    if (Number.isInteger(wantSkipped) && summary.skipped !== wantSkipped) {
      mismatch.push(`Tests skipped ${summary.skipped} ≠ the baseline ${wantSkipped} (skips are never a green mask)`);
    } else if (!Number.isInteger(wantSkipped)) {
      mismatch.push(`the baseline pins no testsSkipped field — pin it (the count law is TOTAL + SKIPPED)`);
    }
  }
  if (files) {
    if (files.total !== b.filesTotal) mismatch.push(`test files total ${files.total} ≠ the baseline ${b.filesTotal}`);
  }
  if (nonZeroExit) mismatch.push(`battery exit code ${run.exitCode} ≠ 0`);

  if (mismatch.length === 0) {
    return { verdict: "ok", reason: `totals match the baseline (${b.filesTotal} files / ${b.testsTotal} tests, ${expectedSkipped(b, run.env)} skipped), exit 0`, retried: retries };
  }
  if (stalled && retries < 1) {
    return { verdict: "retry", reason: `the watchdog stall class matched (${mismatch.join("; ")}) — retrying the battery once (I36 form (b)); per-gate-attempt behavior is journaled`, retried: retries };
  }
  return { verdict: "refuse", reason: `${mismatch.join("; ")}${stalled ? " — the stall class persisted past the retry" : ""} — commit REFUSED (fix the gates or land a registered re-count)` };
}

// expectedSkipped — the baseline's skip count. Most lanes pin one number; a lane whose tests are gated on a machine
// resource (the research lane: the pinned exe + Ghidra) may pin `testsSkippedByEnv: { <env>: n }`, the env being named by
// the caller (`run.env`). An env without an entry falls back to `testsSkipped`. Still exact — never a range.
export function expectedSkipped(b, env) {
  return b?.testsSkippedByEnv?.[env] ?? b?.testsSkipped;
}

// ---- what a commit must prove (the tiers) ----------------------------------------------------------------------
// TIER 1 — every commit, seconds: `vitest related` on the staged code files (the tests that import them, transitively) plus the
//          always-on GUARDS below. No exact counts (the set varies with the change), but the run must be clean: exit 0, a
//          summary, no failure, at least one test, skips within the baselines' own skip budget.
// TIER 2 — the FULL lane batteries with the I36 exact-count law: when a commit touches the world-generation LAW
//          (src/generator/lib, the shared test helpers / fixtures), and before every push (`.githooks/pre-push`).
// TIER 3 — the Ghidra reproducibility test: NOT run by any hook (it needs headless Ghidra to write ~/.config/ghidra and to lock the Ghidra
//          project, which a sandboxed agent session cannot do; it failed every push from one). When the Ghidra export (scripts/ghidra,
//          re-ghidra.sh, extractions/ghidra-full) changes, the hooks only print a NOTE (isGhidra) — run `npm run gate:ghidra` by hand.
export const GUARDS = [
  "src/research/tests/generator-test/architecture.test.mjs", // the layer rule + the gitignore guard
  "src/research/tests/generator-test/pages-build.test.mjs", // the browser bundle: no Node builtin left, the boot branch, the viewer imports
  "src/research/tests/research-test/precommit-gates.test.mjs", // the gate's own decision core
];
export const GUARDS_BY_PATH = [
  [/^public\/game-data\//, "src/research/tests/generator-test/committed-data-pack.test.mjs"], // the committed pack's bytes vs its manifest
  [/^src\/generator\/tools\/(data-pack|pack-format)/, "src/research/tests/generator-test/data-pack.test.mjs"],
];
export const isCode = (f) => /\.(mjs|js|ts)$/.test(f) && /^(src\/|vite\.config\.ts$)/.test(f);
export const isLaw = (f) => /^src\/generator\/lib\//.test(f) && !/\.md$/.test(f) || /^src\/research\/tests\/(helpers|fixtures)\//.test(f);
export const isGhidra = (f) => /^src\/research\/(scripts\/ghidra\/|scripts\/re-ghidra\.sh$|extractions\/ghidra-full\/)/.test(f);

// tier1Plan(staged) -> { files, guards }: what `vitest related` + the guards run for a commit that touches no law
export function tier1Plan(staged) {
  const guards = new Set(GUARDS);
  for (const f of staged) for (const [re, g] of GUARDS_BY_PATH) if (re.test(f)) guards.add(g);
  return { files: staged.filter(isCode), guards: [...guards] };
}

// decideRelated — the verdict on a tier-1 run (no exact baseline). run = { exitCode, output }, { maxSkipped } = the skip budget
// (the baselines' own skips can only be a subset of the related set). Verdicts: "ok" | "retry" | "refuse".
export function decideRelated(run, { maxSkipped = 0 } = {}, { retries = 0 } = {}) {
  const summary = parseVitestSummary(run.output);
  const bad = [];
  if (summary === null) bad.push("no Tests summary line (truncated, or vitest aborted before reporting)");
  else {
    if (!(summary.total >= 1)) bad.push("no test ran");
    if (summary.failed !== 0) bad.push(`${summary.failed} test(s) failed`);
    if (summary.skipped > maxSkipped) bad.push(`${summary.skipped} skipped > the skip budget ${maxSkipped} (skips are never a green mask)`);
  }
  if (run.exitCode !== 0) bad.push(`exit code ${run.exitCode} ≠ 0`);
  if (bad.length === 0) return { verdict: "ok", reason: `${summary.total} related tests clean` };
  const stalled = STALL_RE.test(stripAnsi(run.output));
  if (stalled && retries < 1) return { verdict: "retry", reason: `watchdog stall (${bad.join("; ")})` };
  return { verdict: "refuse", reason: `${bad.join("; ")}${stalled ? " — the stall class persisted past the retry" : ""}` };
}

// ---- the two lanes ------------------------------------------------------------------------------------------------
// PROD     = the shipped product: the generator's viewer / browser build / server / tools, the Pages site, the build.
//            Gate: `npm run test:gen` (src/research/tests/generator-test/) — needs only the game data, never the exe / Ghidra.
// RESEARCH = how the generator was derived: src/research code, scripts, the exe byte pins. Gate: `npm run test:research`.
// src/generator/lib is the world-generation LAW: both lanes, because the research pins read it (6 research tests import
// it; none imports server / browser / viewer / tools). Docs-only commits run neither.
// -> { prod: boolean, research: boolean }
export function lanesFor(staged) {
  let prod = false, research = false;
  for (const f of staged) {
    if (/\.md$/.test(f)) continue;
    if (/^src\/generator\/lib\//.test(f)) { prod = true; research = true; }
    else if (/^src\/generator\//.test(f) || /^public\//.test(f) || /^(index\.html|vite\.config\.ts|package(-lock)?\.json)$/.test(f)) prod = true;
    else if (/^src\/research\/tests\/generator-test\//.test(f)) prod = true;
    else if (/^src\/research\/tests\/(helpers|fixtures)\//.test(f)) { prod = true; research = true; } // shared by both suites
    else if (/^src\/research\/(lib|pipeline|experiments|scripts|re|mods|mapcap|tests\/research-test)\//.test(f)) research = true;
  }
  return { prod, research };
}

// baselineHint — when a full battery is CLEAN (exit 0, nothing failed) but its counts differ from the pinned baseline, the usual reason
// is a deliberate change to the test set (a test added / removed), not a bug: say exactly which file / field to edit and to what.
// Returns null when the run is not of that shape (a failure, a missing summary, a stall — those are real problems, not a re-count).
export function baselineHint({ lane, key, exitCode, summary, files, env }, baseline) {
  if (exitCode !== 0 || !summary || summary.failed) return null;
  const diffs = [];
  if (summary.total !== baseline.testsTotal) diffs.push(`  "${key}.testsTotal": ${baseline.testsTotal}  ->  ${summary.total}`);
  if (files && files.total !== baseline.filesTotal) diffs.push(`  "${key}.filesTotal": ${baseline.filesTotal}  ->  ${files.total}`);
  const wantSkip = expectedSkipped(baseline, env);
  if (summary.skipped !== wantSkip) diffs.push(`  "${key}.${baseline.testsSkippedByEnv && env in baseline.testsSkippedByEnv ? `testsSkippedByEnv.${env}` : "testsSkipped"}": ${wantSkip}  ->  ${summary.skipped}`);
  if (!diffs.length) return null;
  return [
    `The ${lane} lane ran CLEAN (exit 0, nothing failed) but its counts differ from the pinned baseline. If you added or removed tests on purpose, this is just a re-count:`,
    "",
    "  edit src/research/scripts/precommit-baseline.json and set:",
    ...diffs,
    "  (also refresh that section's \"source\" line), commit it, and push again.",
    "",
    "If you did NOT change the test set, a test file may be failing to load or being skipped silently — look at the list above before touching the baseline.",
    "(Make sure the working tree holds exactly what you are publishing: uncommitted tests change the counts.)",
  ].join("\n");
}

// testDelta — the net number of tests a staged diff adds (+) or removes (-): lines opening an it( / test( block. A heuristic for a reminder only.
export function testDelta(diffText) {
  let d = 0;
  for (const l of String(diffText).split("\n")) {
    if (/^\+\+\+|^---/.test(l)) continue;
    if (/^\+\s*(it|test)(\.\w+)*\(/.test(l)) d++;
    else if (/^-\s*(it|test)(\.\w+)*\(/.test(l)) d--;
  }
  return d;
}
