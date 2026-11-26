// The layer boundary of src/: the generator is the product, research is how it was derived.
//   1. src/generator/** never imports src/research/** (research may import the generator, never the reverse). Reads of research
//      OUTPUT (src/research/out/ref, gitignored, by the optional capture display layer) are runtime paths, not imports, and are
//      not what this pins.
//   2. src/generator/viewer/** are served as raw static files at the site root (the genmap server routes + the Pages build copy
//      them next to genmap.html), so a relative import that leaves viewer/ would 404 in the browser: they import each other only.
import fs from "node:fs";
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
});
