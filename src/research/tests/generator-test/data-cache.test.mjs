// lib/data-cache.mjs: the process-wide read memo and its PACK (one file that preloads a fresh process).
import { describe, test, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readTextCached, readBufferCached, savePack, loadPack, savePackIfGrown, clearDataCache, dataCacheStats } from "../../../generator/lib/data-cache.mjs";

let dir;
beforeEach(() => { clearDataCache(); dir = fs.mkdtempSync(path.join(os.tmpdir(), "data-cache-")); });
afterEach(() => { clearDataCache(); fs.rmSync(dir, { recursive: true, force: true }); });
const put = (name, v) => { const f = path.join(dir, name); fs.writeFileSync(f, v); return f; };

describe("data cache", () => {
  test("reads are memoized: the second read never touches the file; a missing file throws every time", () => {
    const f = put("a.xml", "<a/>");
    expect(readTextCached(f)).toBe("<a/>");
    fs.rmSync(f);
    expect(readTextCached(f)).toBe("<a/>");
    expect(() => readTextCached(path.join(dir, "nope"))).toThrow();
    expect(() => readTextCached(path.join(dir, "nope"))).toThrow();
  });

  test("pack: text (incl. non-ASCII) + binary round-trip into a cleared cache, with NO file left to read", () => {
    const t = put("t.lua", "-- héllo ✓\nreturn 1"), b = put("b.png", Buffer.from([0, 255, 1, 2, 137, 80]));
    readTextCached(t); readBufferCached(b);
    const pack = path.join(dir, "out", "p.bin");
    expect(savePack(pack)).toBe(2);
    clearDataCache(); fs.rmSync(t); fs.rmSync(b);
    expect(dataCacheStats().files).toBe(0);
    expect(loadPack(pack)).toBe(2);
    expect(readTextCached(t)).toBe("-- héllo ✓\nreturn 1");
    expect([...readBufferCached(b)]).toEqual([0, 255, 1, 2, 137, 80]);
  });

  test("an absent or corrupt pack loads nothing (the cache fills the slow way)", () => {
    expect(loadPack(path.join(dir, "missing.bin"))).toBe(0);
    const bad = put("bad.bin", "garbage that is not a pack");
    expect(loadPack(bad)).toBe(0);
    expect(dataCacheStats().files).toBe(0);
  });

  test("a pack never overrides what the process already read; savePackIfGrown rewrites only past its slack", () => {
    const f = put("x.xml", "v1");
    readTextCached(f);
    const pack = path.join(dir, "p.bin");
    savePack(pack);
    clearDataCache();
    fs.writeFileSync(f, "v2");
    expect(readTextCached(f)).toBe("v2"); // read first
    expect(loadPack(pack)).toBe(0); // the pack's v1 does not replace it
    expect(readTextCached(f)).toBe("v2");
    // growth: 0 new files -> no rewrite; past the slack -> rewrite
    clearDataCache(); loadPack(pack);
    expect(savePackIfGrown(pack, 2)).toBe(0);
    for (let i = 0; i < 3; i++) readTextCached(put(`n${i}.xml`, String(i)));
    expect(savePackIfGrown(pack, 2)).toBe(4);
    clearDataCache();
    expect(loadPack(pack)).toBe(4);
  });
});
