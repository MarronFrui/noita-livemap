// src/research/scripts/precommit-gates.mjs — mandatory commit gates (charter enforcement).
//
// Wired via `.githooks/pre-commit` + `.githooks/commit-msg` (core.hooksPath).
// Runs git-natively at commit time — no session, prompt, or agent can skip
// it (only the git-native `--no-verify` escape, which is treated as a
// process failure to be registered). Machine-checkable structure in this
// script; the full test battery runs whenever generator/research code is staged.
//
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { parseVitestSummary, parseVitestFiles, decideBattery, lanesFor } from "./precommit-gates-lib.mjs";

const LANES = {
  prod: { cmd: "npm run test:gen", baseline: "generator", what: "the generator suite (src/research/tests/generator-test/)" },
  research: { cmd: "npm run test:research", baseline: "research", what: "the research suite (src/research/tests/research-test/)" },
};
// the research lane's skip count depends on what this machine has (the pinned exe + Ghidra gate 3 tests)
const researchEnv = () => (fs.existsSync("src/research/re/target/noita_dev.exe")
  && fs.existsSync(path.join(process.env.REA_GHIDRA_DIR ?? path.join(os.homedir(), "tools/ghidra"), "support/analyzeHeadless")) ? "re" : "bare");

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
  for (const l of want === "all" ? ["prod", "research"] : [want]) runBattery(l);
  process.exit(0);
}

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
  // 1. The test batteries — TWO LANES (src/research/scripts/precommit-gates-lib.mjs `lanesFor`): a PROD change (viewer, browser
  //    build, server, tools, Pages site) runs only `npm run test:gen` (needs the game data, never the exe / Ghidra); a RESEARCH
  //    change (src/research code, scripts, exe pins) runs only `npm run test:research`; src/generator/lib (the world-generation
  //    law) runs both; docs-only runs neither. Each lane's vitest summary is pinned against its own section of
  //    src/research/scripts/precommit-baseline.json (I36: a truncated run is refused regardless of the exit code, one retry on
  //    the `Timeout calling "onTaskUpdate"` watchdog stall; the count law pins the total AND the skipped count).
  const lanes = lanesFor(staged);
  const run = ["prod", "research"].filter((l) => lanes[l]);
  if (run.length) {
    console.log(`[precommit-gates] lanes: ${run.join(" + ")} — running ${run.map((l) => LANES[l].cmd).join(" ; ")}`);
    for (const l of run) runBattery(l);
  } else ok("no generator / research code staged — test battery not required");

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



function runBattery(lane) {
  const { cmd, baseline: key, what } = LANES[lane];
  let all;
  try { all = JSON.parse(fs.readFileSync(path.join(process.cwd(), "src/research/scripts/precommit-baseline.json"), "utf8")); }
  catch { fail("src/research/scripts/precommit-baseline.json unreadable — the I36 count law has no reference"); }
  const baseline = all[key];
  if (!baseline) fail(`precommit-baseline.json has no "${key}" section — the ${lane} lane's count law has no reference`);
  const env = lane === "research" ? researchEnv() : null;
  let retries = 0;
  for (;;) {
    let output = "";
    let exitCode = 0;
    try {
      output = execSync(cmd, { encoding: "utf8", cwd: process.cwd(), maxBuffer: 268435456 });
    } catch (e) {
      output = `${e.stdout ?? ""}${e.stderr ?? ""}`;
      exitCode = e.status ?? 1;
    }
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
    fail(`${cmd} (${lane} lane) — ${d.reason}`);
  }
}

function shQuote(s) {
  return `'${s.replaceAll("'", `'\\''`)}'`;
}
