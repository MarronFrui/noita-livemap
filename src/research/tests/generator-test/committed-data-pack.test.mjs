// The game-data pack that ships on GitHub Pages (public/game-data/): it must be the pack its manifest describes, complete in the
// way the generator needs, and well-formed. Needs no game install — it checks the committed bytes. (That the pack REPRODUCES the
// generator's output is `npm run data:pack:validate`; that it is what the current Noita files give is `npm run data:pack:check`.)
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { describe, expect, test } from "vitest";
import { repoRoot } from "../../../generator/lib/paths.mjs";
import { SELECTION, readPackFile, manifestOf } from "../../../generator/tools/data-pack.mjs";
import { coalmineOverlay } from "../../../generator/lib/has-path.mjs";

const DIR = path.join(repoRoot, "public/game-data");
const PACK = path.join(DIR, "noita-data.pack");
const have = fs.existsSync(PACK) && fs.existsSync(path.join(DIR, "manifest.json"));

describe.skipIf(!have)("the committed game-data pack", () => {
  const manifest = have ? JSON.parse(fs.readFileSync(path.join(DIR, "manifest.json"), "utf8")) : null;
  const parsed = have ? readPackFile(PACK) : null;

  test("its sha256 is the manifest's; counts and per-group bytes match what the pack really holds", () => {
    expect(crypto.createHash("sha256").update(fs.readFileSync(PACK)).digest("hex")).toBe(manifest.sha256);
    expect(fs.statSync(PACK).size).toBe(manifest.packBytes);
    expect(parsed.files.size).toBe(manifest.files);
    const recomputed = manifestOf({ header: parsed.header, sha256: manifest.sha256, pack: { length: manifest.packBytes }, raw: { length: manifest.rawBytes } });
    expect(recomputed.groups).toEqual(manifest.groups);
    expect([...parsed.files.values()].reduce((n, b) => n + b.length, 0) + 8 + new TextEncoder().encode(JSON.stringify(parsed.header)).length).toBe(manifest.rawBytes);
  });

  test("it carries the game build it was packed from", () => {
    expect(manifest.build.versionHash).toMatch(/^[0-9a-f]{40}$/);
    expect(parsed.header.build).toEqual(manifest.build);
  });

  test("every directory of the selection is present and non-empty, plus the files the generator opens first", () => {
    for (const d of SELECTION.dataDirs) expect([...parsed.files.keys()].some((p) => p.startsWith(`data/${d}/`)), d).toBe(true);
    for (const p of ["data/materials.xml", "data/magic_numbers.xml", "data/biome/_biomes_all.xml", "data/biome_impl/biome_map.png", "data/scripts/gun/gun_actions.lua",
      "data/translations/common.csv", "mods/nightmare/mod.xml", "noita-tools/coalmine_overlay.bin"]) {
      expect(parsed.files.has(p), p).toBe(true);
      expect(parsed.files.get(p).length, p).toBeGreaterThan(0);
    }
  });

  test("nothing outside the declared layout, and no file is empty by accident", () => {
    for (const p of parsed.files.keys()) expect(/^(data|mods\/nightmare|noita-tools)\//.test(p), p).toBe(true);
    const empty = [...parsed.files].filter(([, b]) => b.length === 0).map(([p]) => p);
    expect(empty.length).toBeLessThan(10); // the game ships a few 0-byte placeholders; a pack of empties would be a read failure
  });

  test("the coalmine overlay is 256-wide RGB rows and equals the one has-path reads from the noita-tools clone (when present)", () => {
    const ov = parsed.files.get("noita-tools/coalmine_overlay.bin");
    expect(ov.length % (256 * 3)).toBe(0);
    if (fs.existsSync(path.join(repoRoot, "vendor/noita-tools"))) expect(Buffer.from(ov).equals(Buffer.from(coalmineOverlay().bytes))).toBe(true);
  });
});
