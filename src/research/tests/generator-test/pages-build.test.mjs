// The site GitHub Pages serves: `CI=true vite build` into a temp dir, then assert on the artifact — the browser backend flip, the two
// generator entries and everything they import, no Node builtin left in the worker bundle, the data + engines the page fetches, and a
// size guard against bundling something heavy by accident. (The page actually RUNNING is `npm run e2e:browser`.)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { repoRoot } from "../../../generator/lib/paths.mjs";

let out, read, exists;
beforeAll(() => {
  out = fs.mkdtempSync(path.join(os.tmpdir(), "pages-build-"));
  execFileSync("npx", ["vite", "build", "--outDir", out, "--emptyOutDir"], { cwd: repoRoot, env: { ...process.env, CI: "true" }, stdio: "pipe", timeout: 180_000 });
  read = (rel) => fs.readFileSync(path.join(out, rel), "utf8");
  exists = (rel) => fs.existsSync(path.join(out, rel));
}, 200_000);
afterAll(() => fs.rmSync(out, { recursive: true, force: true }));

describe("the built Pages site", () => {
  test("genmap.html runs the generator in the browser; the source page stays on the server backend", () => {
    expect(read("genmap.html")).toContain('<meta name="genmap-backend" content="browser">');
    expect(read("genmap.html")).not.toContain('content="server"');
    expect(fs.readFileSync(path.join(repoRoot, "public/genmap.html"), "utf8")).toContain('<meta name="genmap-backend" content="server">');
  });
  test("the site root lands on the generator (query and hash kept); no baked-tile demo ships", () => {
    expect(read("index.html")).toContain('location.replace("genmap.html" + location.search + location.hash)');
    expect(exists("static-tiles")).toBe(false);
    expect(exists("noitamap")).toBe(false);
  });
  test("the page's modules sit next to it: the 11 viewer modules + the two generator entries, with stable names", () => {
    for (const f of ["live-link.mjs", "genmap-viewer.mjs", "genmap-spawns.mjs", "genmap-tooltip.mjs", "genmap-fungal.mjs", "genmap-alchemy.mjs", "genmap-perks.mjs", "genmap-panels.mjs", "genmap-save.mjs", "genmap-search.mjs", "save-folder.mjs", "generator-client.js", "generator-worker.js"]) expect(exists(f), f).toBe(true);
    expect(read("generator-client.js")).toContain("createBrowserGenerator");
  });
  test("every chunk the two entries import exists (relative to them)", () => {
    for (const entry of ["generator-client.js", "generator-worker.js"]) {
      const imports = [...read(entry).matchAll(/(?:from|import)\s*["'](\.\/[^"']+)["']/g)].map((m) => m[1]);
      for (const i of imports) expect(exists(i.slice(2)), `${entry} -> ${i}`).toBe(true);
    }
  });
  test("no Node builtin is left in the worker bundle (each one is aliased to a shim)", () => {
    const code = read("generator-worker.js") + read("generator-client.js");
    expect(code).not.toMatch(/__vite-browser-external/);
    expect(code).not.toMatch(/\b(?:from|import)\s*["'](?:node:)?(?:fs|path|os|url|crypto|zlib|worker_threads|child_process|http|stream|util|sharp|pngjs)["']/);
    expect(code).not.toMatch(/require\(["'](?:node:)?(?:fs|child_process|worker_threads|sharp)["']\)/);
  });
  test("size guard: the worker is the generator + fengari (≈ 0.45 MB), the client a few KB", () => {
    expect(fs.statSync(path.join(out, "generator-worker.js")).size).toBeGreaterThan(200_000);
    expect(fs.statSync(path.join(out, "generator-worker.js")).size).toBeLessThan(900_000);
    expect(fs.statSync(path.join(out, "generator-client.js")).size).toBeLessThan(40_000);
  });
  test("the data the page fetches is there: the game-data pack (+ manifest + notice) and Noitool's engines (+ notice)", () => {
    for (const f of ["game-data/noita-data.pack", "game-data/manifest.json", "game-data/LICENSE-noita-tools.txt", "fungal/FungalShift.wasm", "fungal/Alchemy.wasm", "fungal/materials", "fungal/LICENSE-noita-tools.txt"]) expect(exists(f), f).toBe(true);
    expect(fs.readFileSync(path.join(out, "game-data/noita-data.pack")).equals(fs.readFileSync(path.join(repoRoot, "public/game-data/noita-data.pack")))).toBe(true);
    expect(JSON.parse(read("fungal/materials")).length).toBeGreaterThan(50);
  });
  test("Montserrat is self-hosted: the woff2 + its OFL notice ship, the page's @font-face points at them (relative, so the Pages base path works), no font CDN is asked", () => {
    for (const f of ["fonts/montserrat-latin-wght-normal.woff2", "fonts/OFL-Montserrat.txt"]) expect(exists(f), f).toBe(true);
    const woff2 = fs.readFileSync(path.join(out, "fonts/montserrat-latin-wght-normal.woff2"));
    expect(woff2.subarray(0, 4).toString("latin1")).toBe("wOF2"); // a real woff2, not an HTML error page saved under its name
    expect(woff2.length).toBeGreaterThan(20_000);
    expect(read("fonts/OFL-Montserrat.txt")).toMatch(/SIL OPEN FONT LICENSE Version 1\.1/);
    const html = read("genmap.html");
    const face = html.match(/@font-face\s*\{[^}]*\}/)?.[0] ?? "";
    expect(face).toContain('font-family: "Montserrat"');
    expect(face).toContain('url("fonts/montserrat-latin-wght-normal.woff2")'); // relative: under /noita-livemap/ on Pages, at the root from the genmap server
    expect(face).toMatch(/font-display:\s*swap/);
    expect(html).not.toMatch(/fonts\.googleapis|fonts\.gstatic|use\.typekit|cdn\.jsdelivr|unpkg\.com/);
    expect(html).not.toMatch(/(?:src|href)\s*=\s*["']https?:\/\/(?!github\.com)/); // no external asset at all (the Noitool link in the panels is an <a>, built at run time)
  });
  test("the page does not ask the server for anything in the browser build: its fetches go through apiFetch / the generator client", () => {
    const html = read("genmap.html");
    expect(html).not.toMatch(/[^i]fetch\(\s*[`"']\/(?:gen|fungal)\//); // a raw fetch of /gen/* or /fungal/* would 404 on Pages
    expect(html).not.toMatch(/src\s*=\s*["'`]\/gen\/asset/);
  });
  test("the browser boot branch is real: a cut-and-paste once left `if (browserGen) {} else if (browserGen) {` and the page never showed its browser panel", () => {
    const html = read("genmap.html");
    expect(html).not.toMatch(/if \(browserGen\) \{\s*\}/);
    expect(html).toMatch(/if \(browserGen\) \{\s*\/\/ the Pages build/);
    expect(html).toContain("runs in your browser");
  });
});
