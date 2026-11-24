// Parallel worlds: the same terrain at world x + pw·W, spawn functions seeded on the SHIFTED position.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WangLuaHost } from "../../mapgen/lib/wang-scenes.mjs";
import { parseWorldId } from "../../mapgen/server/world-id.mjs";

const W = 70 * 512;
function host(pwDx = 0) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-"));
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.writeFileSync(path.join(dir, "scripts/pw.lua"), `
function probe(x, y)
  local pw = GetParallelWorldPosition(x, y)
  LoadPixelScene("m.png", "", x + 1, y, "", true)
  EntityLoad("e.xml", x, y)
  EntityLoad("pw.xml", pw, 0)
  SetRandomSeed(x, y)
  EntityLoad("r.xml", Random(1, 1000000), 0)
end`);
  const h = new WangLuaHost(dir, "data/scripts/pw.lua", 123, new Map());
  h.pwDx = pwDx;
  return h;
}

describe("WangLuaHost parallel-world shift", () => {
  it("main world: unchanged positions, pw index 0", () => {
    const h = host(0);
    h.call("probe", 100, 50);
    expect(h.entities.map((e) => [e.path, e.x])).toEqual([["e.xml", 100], ["pw.xml", 0], ["r.xml", expect.any(Number)]]);
    expect(h.scenes[0].x).toBe(101);
  });
  it("east world: entities keep the TRUE x, scenes come back in the generator frame, pw index 1", () => {
    const h = host(W);
    h.call("probe", 100, 50);
    expect(h.entities[0]).toMatchObject({ path: "e.xml", x: 100 + W });
    expect(h.entities[1]).toMatchObject({ path: "pw.xml", x: 1 }); // GetParallelWorldPosition(x + W) = 1
    expect(h.scenes[0].x).toBe(101); // old law (no shift-back): 101 + W
  });
  it("the RNG is seeded on the shifted position: a different pick than the main world's", () => {
    const a = host(0), b = host(W), c = host(-W);
    for (const h of [a, b, c]) h.call("probe", 100, 50);
    const picks = [a, b, c].map((h) => h.entities[2].x);
    expect(new Set(picks).size).toBe(3);
  });
  it("world boundaries: the main world spans [-W/2, W/2)", () => {
    const h = host(0);
    const pw = (x) => { h.entities.length = 0; h.call("probe", x, 0); return h.entities[1].x; };
    expect([pw(W / 2 - 1), pw(W / 2), pw(-W / 2), pw(-W / 2 - 1)]).toEqual([0, 1, 0, -1]);
  });
});

describe("world id", () => {
  it("parses seed / NG+ / parallel world", () => {
    expect(parseWorldId("78633191")).toEqual({ seed: 78633191, ng: 0, mode: null, pw: 0 });
    expect(parseWorldId("78633191_ng2")).toEqual({ seed: 78633191, ng: 2, mode: null, pw: 0 });
    expect(parseWorldId("78633191_pw-1")).toEqual({ seed: 78633191, ng: 0, mode: null, pw: -1 });
    expect(parseWorldId("78633191_ng1_pw1")).toEqual({ seed: 78633191, ng: 1, mode: null, pw: 1 });
  });
});
