// The game-data pack (src/generator/tools/data-pack.mjs): selection by whole directories, loud failure on a gap, a byte-exact and
// deterministic round trip, and a parser that needs no Node API (it will run in the browser).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { SELECTION, selectFiles, buildPack, parsePack, manifestOf, unpackTo, PACK_FORMAT } from "../../../generator/tools/data-pack.mjs";

let tmp, dataDir, installDir;
const put = (root, rel, content) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content); };
const SEL = { dataFiles: ["materials.xml"], dataDirs: ["biome", "scripts"], installFiles: ["data/translations/common.csv"], installDirs: ["mods/nightmare"] };

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ndp-test-"));
  dataDir = path.join(tmp, "data"); installDir = path.join(tmp, "install");
  put(dataDir, "materials.xml", "<Materials/>");
  put(dataDir, "unselected.txt", "not in the pack");
  put(dataDir, "biome/b.xml", "b"); put(dataDir, "biome/a.xml", "a"); put(dataDir, "biome/sub/deep.png", Buffer.from([0, 1, 2, 255]));
  put(dataDir, "biome/.hidden", "never"); put(dataDir, "biome/Thumbs.db", "never");
  put(dataDir, "scripts/s.lua", "return 1");
  put(dataDir, "particles/ignored.png", "not selected");
  put(installDir, "data/translations/common.csv", "key,en\nhello,Hello\n");
  put(installDir, "mods/nightmare/mod.xml", "<Mod/>"); put(installDir, "mods/nightmare/files/x.lua", "x");
  put(installDir, "mods/other/mod.xml", "not selected");
});
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("selection", () => {
  test("whole directories + named files, namespaced, sorted, dotfiles skipped, the rest left out", () => {
    const e = selectFiles({ dataDir, installDir, selection: SEL });
    expect(e.map((x) => x.path)).toEqual([
      "data/biome/a.xml", "data/biome/b.xml", "data/biome/sub/deep.png", "data/materials.xml", "data/scripts/s.lua",
      "data/translations/common.csv", "mods/nightmare/files/x.lua", "mods/nightmare/mod.xml",
    ]);
    expect(e.find((x) => x.path === "data/biome/sub/deep.png").size).toBe(4);
  });
  test("a selected directory or file that is missing fails loudly (a silent gap = a silently different world)", () => {
    expect(() => selectFiles({ dataDir, installDir, selection: { ...SEL, dataDirs: ["biome", "nope"] } })).toThrow(/data dir is missing.*nope/);
    expect(() => selectFiles({ dataDir, installDir, selection: { ...SEL, dataFiles: ["gone.xml"] } })).toThrow(/data file is missing/);
    expect(() => selectFiles({ dataDir, installDir, selection: { ...SEL, installFiles: ["data/translations/none.csv"] } })).toThrow(/install file is missing/);
    expect(() => selectFiles({ dataDir, installDir: null, selection: SEL })).toThrow(/install dir is needed/);
  });
  test("generated entries are added; a duplicate path is refused", () => {
    const e = selectFiles({ dataDir, installDir, selection: SEL, extra: [{ path: "noita-tools/overlay.bin", bytes: new Uint8Array([9, 8, 7]) }] });
    expect(e.at(-1)).toMatchObject({ path: "noita-tools/overlay.bin", size: 3 });
    expect(() => selectFiles({ dataDir, installDir, selection: SEL, extra: [{ path: "data/materials.xml", bytes: new Uint8Array(1) }] })).toThrow(/duplicate path/);
  });
  test("the real selection ships the viewer's asset directories (server/ui-assets.mjs whitelists these four)", () => {
    for (const d of ["ui_gfx", "items_gfx", "buildings_gfx", "props_gfx"]) expect(SELECTION.dataDirs).toContain(d);
    for (const d of ["biome", "biome_impl", "scripts", "entities", "wang_tiles", "weather_gfx", "materials_gfx"]) expect(SELECTION.dataDirs).toContain(d);
  });
});

describe("pack", () => {
  const entries = () => selectFiles({ dataDir, installDir, selection: SEL, extra: [{ path: "noita-tools/o.bin", bytes: new Uint8Array([1, 2, 3]) }] });

  test("round trip: every file comes back byte-identical, in order, with the header's build stamp", () => {
    const built = buildPack(entries(), { build: { versionHash: "abc", branch: "master" } });
    const parsed = parsePack(new Uint8Array(zlib.gunzipSync(built.pack)));
    expect(parsed.header).toMatchObject({ format: PACK_FORMAT, build: { versionHash: "abc", branch: "master" } });
    expect([...parsed.files.keys()]).toEqual(entries().map((e) => e.path));
    for (const e of entries()) {
      const want = e.bytes ?? fs.readFileSync(e.abs);
      expect(Buffer.from(parsed.files.get(e.path)).equals(want), e.path).toBe(true);
    }
  });
  test("deterministic: the same inputs give the same bytes; one changed byte changes the pack", () => {
    const a = buildPack(entries(), { build: { v: 1 } }), b = buildPack(entries(), { build: { v: 1 } });
    expect(a.sha256).toBe(b.sha256);
    expect(a.pack.equals(b.pack)).toBe(true);
    put(dataDir, "scripts/s.lua", "return 2");
    expect(buildPack(entries(), { build: { v: 1 } }).sha256).not.toBe(a.sha256);
    put(dataDir, "scripts/s.lua", "return 1");
    expect(buildPack(entries(), { build: { v: 1 } }).sha256).toBe(a.sha256);
  });
  test("the parser needs no Node API: a plain Uint8Array copy parses (the browser path)", () => {
    const raw = buildPack(entries()).raw;
    const plain = new Uint8Array(raw.length); plain.set(raw);
    expect(Object.getPrototypeOf(plain)).toBe(Uint8Array.prototype);
    expect(parsePack(plain).files.size).toBe(entries().length);
  });
  test("a bad magic, a truncated pack and trailing bytes are all refused", () => {
    const raw = new Uint8Array(buildPack(entries()).raw);
    expect(() => parsePack(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9]))).toThrow(/bad magic/);
    expect(() => parsePack(raw.subarray(0, raw.length - 1))).toThrow(/truncated/);
    expect(() => parsePack(Uint8Array.from([...raw, 0]))).toThrow(/trailing/);
  });
  test("the manifest counts files and bytes per group, and unpackTo re-creates the layout the generator expects", () => {
    const built = buildPack(entries(), { build: {} });
    const m = manifestOf(built);
    expect(m.files).toBe(entries().length);
    expect(m.groups["data/biome"]).toEqual({ files: 3, bytes: 1 + 1 + 4 });
    expect(m.groups.mods.files).toBe(2);
    expect(m.sha256).toBe(built.sha256);
    expect(Object.values(m.groups).reduce((n, g) => n + g.bytes, 0)).toBe(entries().reduce((n, e) => n + e.size, 0));
    const out = path.join(tmp, "unpacked");
    unpackTo(parsePack(new Uint8Array(built.raw)), out);
    expect(fs.readFileSync(path.join(out, "data/biome/a.xml"), "utf8")).toBe("a");
    expect(fs.existsSync(path.join(out, "mods/nightmare/mod.xml"))).toBe(true);
    expect(fs.existsSync(path.join(out, "data/unselected.txt"))).toBe(false);
  });
});
