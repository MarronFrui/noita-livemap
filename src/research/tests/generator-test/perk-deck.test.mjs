// The perk deck of a world (src/generator/lib/perk-deck.mjs) and the PERKS panel's replay of it (src/generator/viewer/genmap-perks.mjs).
// METER-CLASS: E0 for the cross-check (an untouched replay of the game's own deck = the rows the holy-mountain lane dealt, perk for perk) + E1 pins.
import { describe, test, expect, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { perkDeck, perkRows } from "../../../generator/lib/perk-deck.mjs";
import { simulate, perkSpawns, deckView } from "../../../generator/viewer/genmap-perks.mjs";
import { ensureWorld } from "../../../generator/lib/world-gen.mjs";
import { buildSpawnReport } from "../../../generator/lib/spawn-report.mjs";
import { dataDir, hasNoitaData, CAPTURE_SEED } from "../helpers/data.mjs";
import { releaseWorld } from "../helpers/world.mjs";
import { GEN_CACHE_DIR } from "../../../generator/server/gen-cache.mjs";

describe("perkRows: the holy mountains' perks grouped into rows (no data)", () => {
  const perk = (id, x, y, source) => ({ k: "perk", id, x, y, source });
  test("0 perks -> no rows; the Moon room's perk (init) is no mountain; rows = temples by depth, then the scene's; perks left to right, each gets row + pos", () => {
    expect(perkRows([])).toEqual([]);
    const spawns = [perk("S3", 2590, 13181, "scene"), perk("S1", 2570, 13181, "scene"), perk("MOON", 16120, 3328, "init"), perk("B2", -2, 2946, "temple"), perk("B1", -22, 2946, "temple"), perk("B3", 18, 2946, "temple"),
      perk("A1", -22, 1410, "temple"), perk("A2", -2, 1410, "temple"), perk("A3", 18, 1410, "temple"), { k: "wand", id: "w", x: 1, y: 1410, source: "temple" }];
    const rows = perkRows(spawns);
    expect(rows).toEqual([{ x0: -32, y: 1410, n: 3, source: "temple" }, { x0: -32, y: 2946, n: 3, source: "temple" }, { x0: 2560 + 10 - 10, y: 13181, n: 2, source: "scene" }].map((r) => (r.source === "scene" ? { ...r, x0: Math.round(2570 - 30 / 2) } : r)));
    const rowOf = (id) => spawns.find((s) => s.id === id);
    expect([rowOf("A1"), rowOf("A2"), rowOf("A3"), rowOf("B1"), rowOf("S1"), rowOf("S3")].map((s) => [s.row, s.pos])).toEqual([[0, 0], [0, 1], [0, 2], [1, 0], [2, 0], [2, 1]]);
    expect(rowOf("MOON").row).toBeUndefined();
  });
});

describe.skipIf(!hasNoitaData)("the capture seed's perk deck (data)", () => {
  let world = null, rep = null;
  afterAll(() => { releaseWorld(world); world = null; });
  const load = async () => {
    if (!rep) {
      world = ensureWorld(CAPTURE_SEED, dataDir, { cacheDir: GEN_CACHE_DIR, onProgress: () => {} });
      await world.ready;
      rep = buildSpawnReport(world);
    }
    return rep.perkDeck;
  };

  test("the deck is perk.lua's own: every slot a known perk, every perk named by the game's strings, with its own icon file; no script error", async () => {
    const pd = await load();
    expect(rep.errors).toEqual([]);
    expect(pd.count).toBe(3);
    expect(pd.deck.length).toBeGreaterThan(90);
    expect(pd.deck.length).toBeLessThan(200);
    for (const id of pd.deck) expect(pd.perks[id], id).toBeDefined();
    for (const [id, p] of Object.entries(pd.perks)) {
      expect(typeof p.name, id).toBe("string");
      expect(p.icon, id).toMatch(/^ui_gfx\/perk_icons\/.+\.png$/);
      expect(fs.existsSync(path.join(dataDir, p.icon)), p.icon).toBe(true);
    }
    expect([pd.perks.EXTRA_PERK.stackable, pd.perks.EXTRA_PERK.max, pd.perks.GAMBLE.stackable, pd.perks.GAMBLE.max, pd.perks.REMOVE_FOG_OF_WAR.stackable]).toEqual([true, 5, true, null, false]);
  });

  test("CROSS-CHECK: an untouched replay of the deck reproduces every row the holy-mountain lane dealt, perk for perk (7 rows of 3 = the report's own perk spawns)", async () => {
    const pd = await load();
    expect(pd.rows.length).toBe(7);
    expect(pd.rows.map((r) => r.source)).toEqual(["temple", "temple", "temple", "temple", "temple", "temple", "scene"]);
    expect(pd.rows.every((r) => r.n === 3)).toBe(true);
    const sim = simulate(pd, {});
    const lane = (r) => rep.spawns.filter((s) => s.row === r).sort((a, b) => a.pos - b.pos).map((s) => s.id);
    for (let r = 0; r < 7; r++) expect(sim.rows[r].perks, `row ${r}`).toEqual(lane(r));
    expect(rep.spawns.filter((s) => s.k === "perk" && s.row === undefined).map((s) => s.id)).toEqual(["MOON_RADAR"]); // the Moon room's perk is no deal
    // and the replay's map spawns equal the report's: same ids, same positions
    const mine = perkSpawns(pd, sim, rep.spawns).filter((s) => s.row !== undefined).map((s) => [s.row, s.pos, s.id, s.x, s.y]);
    const theirs = rep.spawns.filter((s) => s.row !== undefined).map((s) => [s.row, s.pos, s.id, s.x, s.y]);
    expect(mine.sort()).toEqual(theirs.sort());
  });

  test("the deck view of an untouched run: the first 21 slots are dealt, none is picked or rerolled; a reroll takes from the back", async () => {
    const pd = await load();
    const v = deckView(pd, {});
    expect(v.slice(0, 21).every((s) => s.dealt)).toBe(true);
    expect(v.slice(21).some((s) => s.dealt)).toBe(false);
    expect(v.some((s) => s.gone || s.rerolled)).toBe(false);
    const sim = simulate(pd, { rerolls: [1] });
    expect(sim.rows[0].perks).toEqual([pd.deck.at(-1), pd.deck.at(-2), pd.deck.at(-3)]); // the back of the deck, in order
    expect(sim.rows[0].price).toBe(400);
  });
});
