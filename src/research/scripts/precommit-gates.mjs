// src/research/scripts/precommit-gates.mjs — mandatory commit gates (charter enforcement).
//
// Wired via `.githooks/pre-commit` + `.githooks/commit-msg` (core.hooksPath).
// Runs git-natively at commit time — no session, prompt, or agent can skip
// it (only the git-native `--no-verify` escape, which is treated as a
// process failure to be registered). Machine-checkable structure in this
// script; the full test battery runs whenever generator/research code is staged.
//
import { execSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { parseVitestSummary, parseVitestFiles, decideBattery, decideRelated, stripAnsi, baselineHint, testDelta, lanesFor, tier1Plan, isLaw, isGhidra, isCode, expectedSkipped } from "./precommit-gates-lib.mjs";

const LANES = {
  prod: { cmd: "npm run test:gen", baseline: "generator", what: "the generator suite (src/research/tests/generator-test/)" },
  research: { cmd: "npm run test:research", baseline: "research", what: "the research suite (src/research/tests/research-test/)" },
};
// the research lane's skip count depends on what this machine has AND on whether the Ghidra reproducibility test was asked for
// (REA_GHIDRA_REPRO=1, set only when the Ghidra export changed): "bare" = no pinned exe; "re" = the exe, Ghidra repro off; "ghidra" = repro on
const haveGhidra = () => fs.existsSync(path.join(process.env.REA_GHIDRA_DIR ?? path.join(os.homedir(), "tools/ghidra"), "support/analyzeHeadless"));
const researchEnv = (ghidra) => (!fs.existsSync("src/research/re/target/noita_dev.exe") ? "bare" : ghidra ? "ghidra" : "re");

const fail = (m) => {
  console.error(`\n[precommit-gates] FAIL: ${m}`);
  process.exit(1);
};
const ok = (m) => console.log(`[precommit-gates] ok: ${m}`);
const sh = (cmd) => {
  try {
    return execSync(cmd, { encoding: "utf8", cwd: process.cwd(), maxBuffer: 268435456 });
  } catch (e) {
    fail(`command failed: ${cmd}\n${e.stdout ?? ""}${e.stderr ?? e.message}`);
  }
};

const staged = sh("git diff --cached --name-only --diff-filter=ACM")
  .split("\n").filter(Boolean);

// `node precommit-gates.mjs --battery prod|research|all` (npm run gate:prod / gate:research / gate): run the lane(s)' battery
// against the pinned baseline NOW, without committing.
if (process.argv[2] === "--battery") {
  const want = process.argv[3] ?? "all";
  if (!["prod", "research", "all"].includes(want)) fail(`--battery takes prod | research | all, got "${want}"`);
  const ghidra = process.argv.includes("--ghidra"); // also run the Ghidra reproducibility test (needs headless Ghidra)
  for (const l of want === "all" ? ["prod", "research"] : [want]) runBattery(l, { ghidra });
  process.exit(0);
}

if (process.argv[2] === "pre-push") runPrePush();

const mode = process.argv[2] === "post-commit"
  ? "post-commit"
  : process.argv[2] && fs.existsSync(process.argv[2]) ? "commit-msg" : "pre-commit";

if (mode === "commit-msg") runCommitMsg(process.argv[2], staged);
else if (mode === "post-commit") runPostCommit();
else runPreCommit(staged);

// ── commit-msg: dig-commit structure (the dig protocol, machine-enforced) ──
function runCommitMsg(msgFile, staged) {
  const msg = fs.readFileSync(msgFile, "utf8");  const m = /^dig #(\d+):/.exec(msg);
  if (!m) return ok("non-dig commit — no dig structure required");

  const n = Number(m[1]);
  // Compare against the HEAD (committed) version, not the working tree —
  // the dig's own entry (N) + next-free (N+1) are part of the staged diff.
  // Entry numbering counts every dated entry header (line-anchored
  // `- **YYYY-MM-DD (N) —`): docs-only entries occupy slots too, so dig #N =
  // the entry axis, not "the last dig's number".
  const headDoc = (() => {
    // src/research/ABOUT_MATH.md; HEADs from before the layout moves still carry it at research/ or mapgen/
    for (const p of ["src/research/ABOUT_MATH.md", "research/ABOUT_MATH.md", "mapgen/ABOUT_MATH.md"]) {
      try { return execSync(`git show HEAD:${p}`, { encoding: "utf8", maxBuffer: 268435456 }); } catch { /* next */ }
    }
    return "";
  })();
  const prevHead = Math.max(...[...headDoc.matchAll(/^- \*\*20\d\d-\d\d-\d\d \((\d+)\) — /gm)].map(m => Number(m[1])), 0);
  const nextFree = prevHead + 1;
  if (n !== nextFree) {
    fail(`dig #${n} ≠ head-entry+1 (${nextFree}) — fix the dig numbering or the skipped registry entry first`);
  }
  for (const need of ["src/research/ABOUT_MATH.md", "src/research/CONSTANTS.md", "src/research/ISSUES.md", "src/research/VERIFIED.md"]) {
    if (!staged.includes(need)) {
      fail(`dig commits land all four registries in the same commit — missing ${need}`);
    }
  }
  const addedAbout = sh("git diff --cached -U0 -- src/research/ABOUT_MATH.md")
    .split("\n").filter((l) => l.startsWith("+")).map((l) => l.slice(1)).join(" ")
    .replace(/\s+/g, " "); // the 'Next free' phrase wraps mid-line in some entries
  for (const need of [`(${n}) — dig #${n}`, `Next free: entry **(${n + 1})**`]) {
    if (!addedAbout.includes(need)) {
      fail(`ABOUT_MATH must gain the dated entry "(${n}) — dig #${n}" and refresh 'Next free: entry **(${n + 1})**'`);
    }
    // the anti-loop guard: every dig entry names its new evidence (charter).
    // Digs ≤124 are grandfathered.
    if (n >= 125 && !addedAbout.includes("**NEW EVIDENCE:**")) {
      fail(`the dig entry must declare '**NEW EVIDENCE:**' (the anti-loop guard, made schema)`);
    }
  }
  // the loader guard: the context loader must be refreshed before the dig
  // commit (/dig step 8); checked here since it is gitignored.
  const loader = path.join(process.cwd(), "SESSION_CONTEXT.md");
  if (fs.existsSync(loader)) {
    const lt = fs.readFileSync(loader, "utf8");
    if (!lt.includes(`dig #${n}`)) {
      fail(`SESSION_CONTEXT.md must reference 'dig #${n}' BEFORE the dig commit (refresh-then-commit, /dig step 8)`);
    }
  } else fail("SESSION_CONTEXT.md (the context loader) is missing");
  const codeChanged = staged.some((f) => /^src\/(generator\/(lib|server)|research\/(lib|pipeline|experiments))\/.*\.mjs$/.test(f));
  const testsChanged = staged.some((f) => /^src\/research\/tests\/.*\.mjs$/.test(f));
  if (codeChanged && !testsChanged) {
    fail("mapgen code staged without tests — every lane law lands with its count tests");
  }
  journal("commit-msg");
  return ok(`dig #${n} structure`);
}

// ---- the gate journal (bypass telemetry) ------------------------------------
// Written by both gated modes at gate-pass time. The post-commit hook
// (`runPostCommit`, same script) writes the `commit <hash>` line per executed
// commit — /verify + /status cross-reference the two line kinds: a commit
// whose timestamp has no matching commit-msg gate entry = a --no-verify (or
// hook-less) bypass → a registered process failure.
function journal(mode) {
  try {
    fs.appendFileSync(path.join(process.cwd(), "src/research/extractions/.gate-journal.log"),
      `${Math.floor(Date.now() / 1000)} ${mode} ok\n`);
  } catch {} // journal failure must not block a gated commit
}

// I36: every battery attempt gets a structured journal line recording its
// exit code + parsed totals.
function journalBattery({ exitCode, summary, files, retries, lane = "all" }) {
  const line = [
    Math.floor(Date.now() / 1000),
    "battery",
    `lane=${lane}`,
    `exit=${exitCode}`,
    files ? `files=${files.total}/pass=${files.passed}/skip=${files.skipped}` : "files=unparsed",
    summary ? `tests=${summary.total}/pass=${summary.passed}/skip=${summary.skipped}/fail=${summary.failed}` : "tests=unparsed",
    `retry=${retries}`,
  ].join(" ");
  try {
    fs.appendFileSync(path.join(process.cwd(), "src/research/extractions/.gate-journal.log"), `${line}\n`);
  } catch {}
}

// ── post-commit: the executed-commit journal (bypass telemetry; the hook ─────
// passes the literal 'post-commit' arg — no commit tree work, always ok).
function runPostCommit() {
  const hash = execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
  const isDig = /^dig #/.test(execSync("git log -1 --format=%s", { encoding: "utf8" }));
  try {
    fs.appendFileSync(path.join(process.cwd(), "src/research/extractions/.gate-journal.log"),
      `${Math.floor(Date.now() / 1000)} commit ${hash}${isDig ? " DIG" : ""}\n`);
  } catch {}
  process.exit(0);
}

// ── pre-commit: gate battery + citation resolvability ──────────────────────
function runPreCommit(staged) {
  // 1. WHAT THE COMMIT MUST PROVE — three tiers (precommit-gates-lib.mjs):
  //    law touched (src/generator/lib, shared test helpers / fixtures) -> the FULL lane batteries, exact I36 counts (prod + research);
  //    anything else with code staged -> TIER 1: `vitest related` on the staged files + the always-on guards (seconds);
  //    docs only -> nothing. The Ghidra reproducibility test rides along only when the Ghidra export changed.
  //    Before a push the full batteries run again (`pre-push`), so the slow check is "before you publish", not on every save.
  const ghidra = staged.some(isGhidra);
  // a reminder, never a refusal: exact counts are only checked by the full batteries (law commits, pushes), so tell the author NOW
  const testFiles = staged.filter((f) => /^src\/research\/tests\/(generator-test|research-test)\/.*\.test\.mjs$/.test(f));
  if (testFiles.length) {
    const delta = testDelta(sh(`git diff --cached -U0 -- ${testFiles.map(shQuote).join(" ")}`));
    if (delta !== 0) {
      const lanesTouched = [...new Set(testFiles.map((f) => (f.includes("/generator-test/") ? "generator" : "research")))];
      console.log(`[precommit-gates] NOTE: this commit ${delta > 0 ? "adds" : "removes"} about ${Math.abs(delta)} test(s) — the pinned count of the ${lanesTouched.join(" + ")} lane(s) changes. Update src/research/scripts/precommit-baseline.json before you push (\`npm run gate:${lanesTouched[0] === "generator" ? "prod" : "research"}\` prints the real totals), or the push gate will refuse.`);
    }
  }
  if (staged.some(isLaw)) {
    const lanes = lanesFor(staged);
    const run = ["prod", "research"].filter((l) => lanes[l]);
    console.log(`[precommit-gates] the world-generation law is staged — FULL batteries (${run.join(" + ")}), exact counts`);
    for (const l of run) runBattery(l, { ghidra });
  } else if (staged.some(isCode)) {
    runRelated(staged, { ghidra });
  } else ok("no code staged — no tests required");

  // 2/3. Per-staged-doc citation hygiene on added lines only (existing text
  //      is grandfathered).
  const docs = staged.filter((f) => f.endsWith(".md"));
  for (const f of docs) {
    if (!fs.existsSync(f)) continue;
    const added = sh(`git diff --cached -U0 -- ${shQuote(f)}`).split("\n")
      .filter((l) => l.startsWith("+")).join("\n");
    const tmpCite = added.match(/\/tmp\/[A-Za-z0-9._\/-]+/);
    if (tmpCite) {
      fail(`${f}: new /tmp citation "${tmpCite[0]}" — /tmp is volatile (the (102)–(123) era orphaned cites); cite a manifest row`);
    }
    for (const m of added.matchAll(/src\/research\/extractions\/([A-Za-z0-9._-]+)/g)) {
      if (m[1] === "MANIFEST.md" || m[1].startsWith(".")) continue; // manifest + internal dot-files are not citeable extractions
      const p = path.join("src/research/extractions", m[1]);
      if (!fs.existsSync(p)) fail(`${f}: extraction cite ${p} does not exist on disk`);
      const manifest = fs.existsSync("src/research/extractions/MANIFEST.md")
        ? fs.readFileSync("src/research/extractions/MANIFEST.md", "utf8") : fail("MANIFEST.md missing");
      if (!manifest.includes(m[1])) fail(`${f}: extraction cite ${m[1]} has no manifest row`);
    }
  }

  // 4. The document-set law (charter 'Document laws'): the .md set is
  //    closed — a newly added .md outside the allowlist is refused. A
  //    fact's home is the registry that already owns its kind.
  const addedFiles = sh("git diff --cached --name-status --diff-filter=A")
    .split("\n").filter((l) => l.startsWith("A\t")).map((l) => l.slice(2));
  const mdAllow = new Set([
    "AGENTS.md", "README.md", "src/generator/README.md", "src/research/AGENTS.md", "src/research/README.md", "src/research/ABOUT_MATH.md",
    "src/research/VERIFIED.md", "src/research/CONSTANTS.md", "src/research/ISSUES.md",
    "src/research/extractions/MANIFEST.md", "src/research/mapcap/README.md",
  ]);
  const badMd = addedFiles.filter((f) => f.endsWith(".md") && !mdAllow.has(f));
  if (badMd.length) {
    fail(`new .md file(s) refused — the document set is CLOSED (charter 'Document laws'): ${badMd.join(", ")}. A fact's home is the registry that already owns its kind`);
  }
  if (addedFiles.some((f) => f.endsWith(".md"))) {
    ok("document-set law: no new .md outside the closed set");
  }

  // 5. The measurement-regime gate (charter 'Measurement law'). Per-entry
  //    tagging is the law; the machine-checkable floor is commit-level:
  //    text newly added to the evidence log that cites an A/B scalar
  //    (IoU/fG/rms/meanAbs/C79/C97 family) must carry 'METER-CLASS:' in
  //    the same added text.
  if (staged.includes("src/research/ABOUT_MATH.md")) {
    const addedAbout = sh("git diff --cached -U0 -- src/research/ABOUT_MATH.md")
      .split("\n").filter((l) => l.startsWith("+")).map((l) => l.slice(1)).join(" ");
    const citesMeter = /\b(IoU|iouShift|dyOpt|profL1|fG|fR|meanAbs|meanAbsDiff|rms)\b|\bC79\b|\bC97\b/.test(addedAbout);
    if (citesMeter) {
      if (!addedAbout.includes("METER-CLASS:")) {
        fail("ABOUT_MATH added text cites meter metrics (IoU/fG/rms/meanAbs/C79/C97 family) without a 'METER-CLASS:' tag — charter 'Measurement law', entry (128): tag the run E0/E1/E2/E3 and record its pre-registered 'PREDICTION:' line");
      }
      ok("meter-tag check: METER-CLASS present (entry (128) regime)");
    }
  }
  journal("pre-commit");
  return ok("citation hygiene");
}



// Run a test command and capture BOTH streams, colourless: the summary must be parseable whatever the caller's terminal does
// (git runs a hook with the terminal attached, npm then exports FORCE_COLOR to vitest — the 2026-11-27 push that "had no summary").
function capture(cmd, extraEnv = {}) {
  const env = { ...process.env, ...extraEnv, NO_COLOR: "1", FORCE_COLOR: "0", npm_config_color: "false" };
  const r = spawnSync(cmd, { shell: true, encoding: "utf8", cwd: process.cwd(), maxBuffer: 268435456, env });
  return { output: stripAnsi(`${r.stdout ?? ""}${r.stderr ?? ""}`), exitCode: r.status ?? 1 };
}

function runBattery(lane, { ghidra = false } = {}) {
  const { cmd, baseline: key, what } = LANES[lane];
  let all;
  try { all = JSON.parse(fs.readFileSync(path.join(process.cwd(), "src/research/scripts/precommit-baseline.json"), "utf8")); }
  catch { fail("src/research/scripts/precommit-baseline.json unreadable — the I36 count law has no reference"); }
  const baseline = all[key];
  if (!baseline) fail(`precommit-baseline.json has no "${key}" section — the ${lane} lane's count law has no reference`);
  const env = lane === "research" ? researchEnv(ghidra) : null;
  let retries = 0;
  for (;;) {
    const { output, exitCode } = capture(cmd, ghidra && lane === "research" ? { REA_GHIDRA_REPRO: "1" } : {});
    // show the vitest tail (output is captured so the summary is parseable)
    console.log(output.split("\n").filter(Boolean).slice(-40).join("\n"));
    const summary = parseVitestSummary(output);
    const files = parseVitestFiles(output);
    journalBattery({ exitCode, summary, files, retries, lane });
    const d = decideBattery({ exitCode, output, summary, files, env }, baseline, { retries });
    if (d.verdict === "ok") {
      ok(`${cmd} — ${what}${retries ? ` — retried ${retries}× past the watchdog stall, totals verified` : ""}`);
      return;
    }
    if (d.verdict === "retry") {
      retries += 1;
      console.log(`[precommit-gates] RETRY ${retries}/1: ${d.reason}`);
      journal(`pre-commit battery retry ${retries}`);
      continue;
    }
    const hint = baselineHint({ lane, key, exitCode, summary, files, env }, baseline);
    fail(`${cmd} (${lane} lane) — ${d.reason}${hint ? `\n\n${hint}` : ""}`);
  }
}

// TIER 1: the tests that import the staged files (transitively) + the always-on guards. Seconds. No exact counts — the set varies
// with the change — but the run must be clean (decideRelated).
function runRelated(staged, { ghidra }) {
  const { files, guards } = tier1Plan(staged);
  let base = {};
  try { base = JSON.parse(fs.readFileSync(path.join(process.cwd(), "src/research/scripts/precommit-baseline.json"), "utf8")); } catch { fail("precommit-baseline.json unreadable"); }
  const maxSkipped = (base.generator?.testsSkipped ?? 0) + (expectedSkipped(base.research, researchEnv(false)) ?? 0);
  const cmd = `npx vitest related --run ${[...files, ...guards].map(shQuote).join(" ")}`;
  console.log(`[precommit-gates] tier 1 — tests related to ${files.length} staged file(s) + ${guards.length} guard(s)`);
  let retries = 0;
  for (;;) {
    const { output, exitCode } = capture(cmd);
    console.log(output.split("\n").filter(Boolean).slice(-12).join("\n"));
    const summary = parseVitestSummary(output);
    journalBattery({ exitCode, summary, files: parseVitestFiles(output), retries, lane: "related" });
    const d = decideRelated({ exitCode, output }, { maxSkipped }, { retries });
    if (d.verdict === "ok") { ok(`tier 1 — ${d.reason}`); break; }
    if (d.verdict === "retry") { retries += 1; console.log(`[precommit-gates] RETRY ${retries}/1: ${d.reason}`); continue; }
    fail(`tier 1 (related tests) — ${d.reason}`);
  }
  if (ghidra) {
    // the Ghidra export changed: its reproducibility test must run (it re-runs headless Ghidra, ~10 s)
    console.log("[precommit-gates] the Ghidra export changed — running its reproducibility test");
    const { output, exitCode } = capture("npx vitest run src/research/tests/research-test/re-ghidra-repro.test.mjs", { REA_GHIDRA_REPRO: "1" });
    const sm = parseVitestSummary(output);
    if (exitCode !== 0 || !sm || sm.failed || sm.skipped) fail(`re-ghidra-repro did not pass (exit ${exitCode}${sm ? `, ${sm.passed} passed / ${sm.failed} failed / ${sm.skipped} skipped` : ""}) — it needs headless Ghidra (not runnable in a sandbox that cannot write ~/.config/ghidra)\n${output.split("\n").slice(-25).join("\n")}`);
    ok("re-ghidra-repro (the Ghidra export reproduces byte-identically)");
  }
}

// pre-push: the slow check is run before you PUBLISH, not on every save. git feeds `<local ref> <local sha> <remote ref> <remote sha>`
// lines on stdin; the files changed by the pushed commits pick the lanes (the law and shared test files -> both), and the full
// batteries run against the exact-count baselines. Nothing code-shaped in the push -> nothing to run.
function runPrePush() {
  const lines = fs.readFileSync(0, "utf8").split("\n").filter(Boolean);
  // the batteries test the WORKING TREE: with uncommitted edits to tracked files they would certify something other than what is pushed
  const dirty = execSync("git status --porcelain --untracked-files=no", { encoding: "utf8" }).split("\n").filter(Boolean);
  if (dirty.length) {
    fail(`pre-push: ${dirty.length} tracked file(s) have uncommitted changes — the batteries test the working tree, so the result would not describe what is pushed.\nCommit or stash them first (git stash), then push again:\n${dirty.slice(0, 12).join("\n")}`);
  }
  const zero = /^0+$/;
  const files = new Set();
  let unknownBase = false;
  for (const line of lines) {
    const [, local, , remote] = line.split(" ");
    if (!local || zero.test(local)) continue; // a branch deletion pushes no code
    let base = remote && !zero.test(remote) ? remote : null;
    if (!base) { try { base = execSync(`git merge-base ${local} origin/main`, { encoding: "utf8" }).trim(); } catch { unknownBase = true; } }
    if (!base) continue;
    try { execSync(`git diff --name-only ${base} ${local}`, { encoding: "utf8", maxBuffer: 268435456 }).split("\n").filter(Boolean).forEach((f) => files.add(f)); }
    catch { unknownBase = true; } // the remote sha is not known locally: be safe, run everything
  }
  const list = [...files];
  const ghidra = list.some(isGhidra);
  const lanes = unknownBase ? { prod: true, research: true } : lanesFor(list);
  const run = ["prod", "research"].filter((l) => lanes[l]);
  if (!run.length) { ok("pre-push: no code in this push — no battery required"); process.exit(0); }
  console.log(`[precommit-gates] pre-push — FULL batteries before publishing (${run.join(" + ")})${unknownBase ? " [the pushed range is unknown: everything]" : ""}${ghidra ? " + the Ghidra repro" : ""}`);
  for (const l of run) runBattery(l, { ghidra });
  process.exit(0);
}

function shQuote(s) {
  return `'${s.replaceAll("'", `'\\''`)}'`;
}
