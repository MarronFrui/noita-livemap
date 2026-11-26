// The layer boundary of src/: the generator is the product, research is how it was derived.
//   1. src/generator/** never imports src/research/** (research may import the generator, never the reverse). Reads of research
//      OUTPUT (src/research/out/ref, gitignored, by the optional capture display layer) are runtime paths, not imports, and are
//      not what this pins.
//   2. src/generator/viewer/** are served as raw static files at the site root (the genmap server routes + the Pages build copy
//      them next to genmap.html), so a relative import that leaves viewer/ would 404 in the browser: they import each other only.
//   2b. research code and research tests import only the generator's LAW (src/generator/lib), never its server / browser / viewer / tools:
//      the commit gate (scripts/precommit-gates-lib.mjs, tier 1) relies on it to skip the research tests for a viewer / build change.
//      (experiments/ — one-off scripts run by hand — do use server/gen-cache + capture-layer; only the ones a test imports are covered.)
//   3. nothing the site / generator / tests need is swallowed by a .gitignore rule. (A `tools/` rule once hid src/generator/tools/ from three
//      commits: every local run passed because the files were on disk, and a clean CI checkout could not have built the site.)
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, expect, test } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../../../..");
const GENERATOR = path.join(ROOT, "src/generator");
const RESEARCH = path.join(ROOT, "src/research");
const VIEWER = path.join(GENERATOR, "viewer");

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : /\.(mjs|js|ts)$/.test(e.name) ? [p] : [];
  });
}
// every relative specifier of static imports, dynamic imports and re-exports, resolved to an absolute path
function relativeImports(file) {
  const text = fs.readFileSync(file, "utf8");
  const out = [];
  for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["'](\.{1,2}\/[^"']+)["']/g)) out.push({ spec: m[1], target: path.resolve(path.dirname(file), m[1]) });
  return out;
}
const inside = (target, dir) => target === dir || target.startsWith(dir + path.sep);

describe("the layer boundary", () => {
  const files = walk(GENERATOR);

  test("the generator tree is non-trivial (the walk really found it)", () => {
    expect(files.length).toBeGreaterThan(40);
    expect(fs.existsSync(RESEARCH)).toBe(true);
  });

  test("nothing under src/generator imports src/research", () => {
    const offenders = files.flatMap((f) => relativeImports(f).filter((i) => inside(i.target, RESEARCH)).map((i) => `${path.relative(ROOT, f)} -> ${i.spec}`));
    expect(offenders).toEqual([]);
  });

  test("viewer modules import only each other (they are served raw at the site root)", () => {
    const viewer = files.filter((f) => inside(f, VIEWER));
    expect(viewer.length).toBeGreaterThanOrEqual(6);
    const offenders = viewer.flatMap((f) => relativeImports(f).filter((i) => !inside(i.target, VIEWER)).map((i) => `${path.relative(ROOT, f)} -> ${i.spec}`));
    expect(offenders).toEqual([]);
  });

  test("research code and tests import the generator's lib only — never server / browser / viewer / tools (the commit gate's routing rests on it)", () => {
    const dirs = ["tests/research-test", "tests/helpers", "lib", "scripts", "pipeline"].map((d) => path.join(RESEARCH, d)).filter((d) => fs.existsSync(d));
    const base = dirs.flatMap(walk);
    // one hop: an experiment a test imports is part of what the test runs
    const hop = base.flatMap((f) => relativeImports(f).map((i) => i.target).filter((t) => inside(t, path.join(RESEARCH, "experiments")) && fs.existsSync(t)));
    const research = [...new Set([...base, ...hop])];
    expect(hop.length).toBeGreaterThan(0); // anti-vacuity: the tests do import experiments
    expect(research.length).toBeGreaterThan(20);
    const prod = ["server", "browser", "viewer", "tools"].map((d) => path.join(GENERATOR, d));
    const offenders = research.flatMap((f) => relativeImports(f).filter((i) => prod.some((d) => inside(i.target, d))).map((i) => `${path.relative(ROOT, f)} -> ${i.spec}`));
    expect(offenders).toEqual([]);
  });

  test("no source file of the shipped trees matches a .gitignore rule (a clean checkout must have everything the build and the tests import)", (ctx) => {
    const roots = ["src/generator", "src/research/tests", "src/research/scripts", "src/research/lib", "public", "bridge", "mods/noita-live-map", "vite.config.ts", "index.html", "package.json"];
    const all = [];
    const collect = (p) => {
      const abs = path.join(ROOT, p);
      if (!fs.existsSync(abs) || p.endsWith("node_modules")) return;
      if (fs.statSync(abs).isDirectory()) for (const e of fs.readdirSync(abs)) { if (e !== "node_modules") collect(path.posix.join(p, e)); }
      else all.push(p);
    };
    roots.forEach(collect);
    expect(all.length).toBeGreaterThan(150);
    let out = "";
    try { out = execFileSync("git", ["check-ignore", "--no-index", "--stdin"], { cwd: ROOT, input: all.join("\n"), encoding: "utf8" }); }
    catch (e) {
      if (e.code === "ENOENT") return ctx.skip(); // no git binary (a tarball checkout)
      if (e.status !== 1) throw e; // 1 = nothing ignored: the good case
    }
    expect(out.split("\n").filter(Boolean)).toEqual([]);
  });
});
