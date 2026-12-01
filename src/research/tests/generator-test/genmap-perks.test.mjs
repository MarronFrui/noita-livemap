// The perk deck panel's logic (src/generator/viewer/genmap-perks.mjs): the game's deal replayed with picks and rerolls. METER-CLASS: E1 (0/1/N laws +
// the skip paths on synthetic decks; the cross-check against the game's own Lua deal is perk-deck.test.mjs).
import { describe, test, expect } from "vitest";
import { simulate, deckView, rerollCost, rerollRow, undoReroll, togglePick, emptyState, perkSpawns, parseState, stateKey, START_COUNT, DEFAULT_STACK_MAX } from "../../../generator/viewer/genmap-perks.mjs";

const deck12 = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"];
const plain = (deck, rows = 3, perks = {}) => ({ deck, rows: Array.from({ length: rows }, () => ({})), perks: Object.fromEntries(deck.map((id) => [id, { stackable: false, max: null, removes: [], ...perks[id] }])) });
const ids = (sim, r) => sim.rows[r].perks;

describe("the deal: 3 perks per holy mountain from the front of the deck", () => {
  test("0 rows -> nothing; an untouched replay deals the deck in order, 3 a row", () => {
    expect(simulate({ deck: deck12, rows: [], perks: {} }).rows).toEqual([]);
    const sim = simulate(plain(deck12));
    expect([0, 1, 2].map((r) => ids(sim, r).join(""))).toEqual(["ABC", "DEF", "GHI"]);
    expect(sim.rows.every((r) => r.rerolls === 0 && r.price === 200 && r.picked.length === 0 && r.count === 3)).toBe(true);
    expect(START_COUNT).toBe(3);
    expect(DEFAULT_STACK_MAX).toBe(128);
  });
  test("the deck wraps", () => {
    const sim = simulate(plain(["A", "B", "C", "D", "E"], 3));
    expect([0, 1, 2].map((r) => ids(sim, r).join(""))).toEqual(["ABC", "DEA", "BCD"]);
  });
});

describe("rerolls: the same number of perks from the BACK of the deck, 200 · 2^n gold, n over the whole run", () => {
  test("0 / 1 / N rerolls in one row", () => {
    expect(ids(simulate(plain(deck12), { rerolls: [0] }), 0).join("")).toBe("ABC");
    const one = simulate(plain(deck12), { rerolls: [1] }).rows[0];
    expect(one.perks.join("")).toBe("LKJ");
    expect([one.costs, one.price]).toEqual([[200], 400]);
    const two = simulate(plain(deck12), { rerolls: [2] }).rows[0];
    expect(two.perks.join("")).toBe("IHG");
    expect([two.costs, two.price]).toEqual([[200, 400], 800]);
  });
  test("the reroll pile and the price are global: a later mountain continues where the earlier one stopped; the front pointer is untouched by rerolls", () => {
    const sim = simulate(plain(deck12), { rerolls: [1, 1] });
    expect(ids(sim, 0).join("")).toBe("LKJ");
    expect(ids(sim, 1).join("")).toBe("IHG"); // dealt DEF, rerolled from where row 0 stopped
    expect(sim.rows[1].costs).toEqual([400]);
    expect(ids(simulate(plain(deck12), { rerolls: [1, 0, 0] }), 1).join("")).toBe("DEF");
  });
  test("the cost law: 200 · 2^n", () => expect([0, 1, 2, 5].map(rerollCost)).toEqual([200, 400, 800, 6400]));
});

describe("picks: a picked perk leaves the deck for every later deal", () => {
  test("a non-stackable perk is skipped when the deck wraps back to it", () => {
    const sim = simulate(plain(["A", "B", "C", "D", "E"], 3), { picks: [[0]] });
    expect(ids(sim, 1).join("")).toBe("DEB"); // A is gone: D, E, (A skipped) B
    expect(sim.rows[0].picked).toEqual([0]);
  });
  test("a stackable perk stays until it was picked `max` times (128 when it has no maximum)", () => {
    const pd = plain(["A", "B", "C", "D", "E"], 4, { A: { stackable: true, max: 2 } });
    const once = simulate(pd, { picks: [[0]] });
    expect([1, 2, 3].map((r) => ids(once, r).join(""))).toEqual(["DEA", "BCD", "EAB"]); // one pick of two: A is still dealt
    const twice = simulate(pd, { picks: [[0], [2]] }); // row 1 = D E A, pick A again
    expect(ids(twice, 3).join("")).toBe("EBC"); // two picks: A left the deck (E, then A skipped)
    const noMax = plain(["A", "B", "C", "D", "E"], 3, { A: { stackable: true } });
    expect(ids(simulate(noMax, { picks: [[0]] }), 1).join("")).toBe("DEA");
  });
  test("remove_other_perks: picking one empties the others' slots too", () => {
    const pd = plain(["A", "B", "C", "D", "E"], 3, { A: { removes: ["E"] } });
    expect(ids(simulate(pd, { picks: [[0]] }), 1).join("")).toBe("DBC"); // E is gone too: D, (E, A skipped) B, C
  });
  test("a pick outside the row, a duplicate and a non-integer are ignored; picks are sorted", () => {
    const sim = simulate(plain(deck12), { picks: [[7, 1, 1, -1, 0.5, 0]] });
    expect(sim.rows[0].picked).toEqual([0, 1]);
  });
  test("Extra Perk: +1 perk for every later mountain, for each time it is picked", () => {
    const pd = plain(["A", "EXTRA_PERK", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O"], 3, { EXTRA_PERK: { stackable: true, max: 5 } });
    const sim = simulate(pd, { picks: [[1]] });
    expect(sim.rows.map((r) => r.perks.length)).toEqual([3, 4, 4]);
    expect(ids(sim, 1).join("")).toBe("DEFG");
  });
});

describe("Gamble: two more perks from the front, a Gamble among them redrawn, all picked", () => {
  test("0 / 1: picking it adds two (not Gamble) perks, which are picked at once and leave the deck", () => {
    const pd = plain(["GAMBLE", "B", "C", "D", "E", "F", "G", "H"], 3, { GAMBLE: { stackable: true } });
    const none = simulate(pd);
    expect(none.rows[0].gamble).toEqual([]);
    const sim = simulate(pd, { picks: [[0]] });
    expect(sim.rows[0].perks).toEqual(["GAMBLE", "B", "C", "D", "E"]);
    expect(sim.rows[0].gamble).toEqual([3, 4]);
    expect(sim.rows[0].count).toBe(3); // only three lie on the floor
    expect(ids(sim, 1).join("")).toBe("FGH"); // D and E were taken away
  });
  test("a Gamble in the draw is skipped and redrawn", () => {
    const pd = plain(["GAMBLE", "B", "C", "GAMBLE", "E", "F", "G", "H"], 2, { GAMBLE: { stackable: true } });
    const sim = simulate(pd, { picks: [[0]] });
    expect(sim.rows[0].perks).toEqual(["GAMBLE", "B", "C", "E", "F"]); // the second GAMBLE was dropped
  });
});

describe("state edits + the deck view", () => {
  test("rerollRow / undoReroll / togglePick return new states; a reroll clears the row's picks (the game disables the reroll after a pick)", () => {
    const s0 = emptyState();
    const s1 = togglePick(s0, 1, 2);
    expect(s1.picks[1]).toEqual([2]);
    expect(s0.picks).toEqual([]); // the old state is untouched
    expect(togglePick(s1, 1, 2).picks[1]).toEqual([]); // toggled back
    const s2 = rerollRow(s1, 1);
    expect([s2.rerolls[1], s2.picks[1]]).toEqual([1, []]);
    expect(undoReroll(s2, 1).rerolls[1]).toBe(0);
    expect(undoReroll(emptyState(), 3).rerolls[3]).toBe(0); // nothing to undo: stays 0
  });
  test("deckView: which slots the front dealt, which a reroll took, which a pick emptied", () => {
    const v = deckView(plain(["A", "B", "C", "D", "E", "F", "G"], 1), { rerolls: [1], picks: [] });
    expect(v.map((s) => [s.dealt, s.rerolled, s.gone].map((b) => (b ? 1 : 0)).join(""))).toEqual(["100", "100", "100", "000", "010", "010", "010"]); // A B C dealt; E F G taken by the reroll
    expect(deckView(plain(["A", "B", "C", "D", "E"], 1), { picks: [[1]] }).map((s) => s.gone)).toEqual([false, true, false, false, false]);
  });
  test("parseState: garbage / missing / out-of-range -> the empty state; a good one survives; the key names the world", () => {
    expect(parseState(null)).toEqual(emptyState());
    expect(parseState("{nope")).toEqual(emptyState());
    expect(parseState('{"rerolls":[1,-2],"picks":[[0]]}')).toEqual(emptyState());
    expect(parseState('{"rerolls":[1,0],"picks":[[0,2],[]]}')).toEqual({ rerolls: [1, 0], picks: [[0, 2], []] });
    expect(stateKey(78633191, 0, "", 0)).toBe("noita-livemap-perks:78633191:0::0");
    expect(stateKey(5, 2, "nightmare", -1)).not.toBe(stateKey(5, 2, "", -1));
  });
});

describe("perkSpawns: the report's holy-mountain perks replaced by the replay", () => {
  const pd = { ...plain(deck12, 2), rows: [{ x0: -32, y: 1410, source: "temple" }, { x0: -32, y: 2946, source: "temple" }] };
  const base = [{ k: "perk", id: "MOON_RADAR", x: 5, y: 6, source: "init" }, { k: "perk", id: "Z", x: -22, y: 1410, source: "temple", row: 0, pos: 0 }, { k: "wand", id: "w", x: 1, y: 1 }];
  test("rows keep their positions (x0 + (i + ½) · 60 / n); perks without a row and other kinds stay; the picked ones are marked", () => {
    const out = perkSpawns(pd, simulate(pd, { picks: [[1]] }), base);
    expect(out.filter((s) => s.row === undefined).map((s) => s.id)).toEqual(["MOON_RADAR", "w"]);
    expect(out.filter((s) => s.row === 0).map((s) => [s.id, s.x, s.y, s.picked])).toEqual([["A", -22, 1410, false], ["B", -2, 1410, true], ["C", 18, 1410, false]]);
    expect(out.filter((s) => s.row === 1).map((s) => s.id).join("")).toBe("DEF");
  });
  test("a fourth perk (Extra Perk) narrows the spacing to 15 px; a Gamble's extras are not drawn", () => {
    const pd2 = { ...plain(["A", "EXTRA_PERK", "C", "D", "E", "F", "G", "H", "GAMBLE", "J"], 2, { EXTRA_PERK: { stackable: true, max: 5 } }), rows: pd.rows };
    const out = perkSpawns(pd2, simulate(pd2, { picks: [[1]] }), []);
    expect(out.filter((s) => s.row === 1).map((s) => s.x)).toEqual([0, 1, 2, 3].map((i) => Math.round(-32 + (i + 0.5) * 15)));
    const pd3 = { ...plain(["GAMBLE", "B", "C", "D", "E", "F"], 1, { GAMBLE: { stackable: true } }), rows: [pd.rows[0]] };
    expect(perkSpawns(pd3, simulate(pd3, { picks: [[0]] }), []).length).toBe(3);
  });
});
