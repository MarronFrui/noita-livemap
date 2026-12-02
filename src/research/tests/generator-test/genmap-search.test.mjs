// The search bar's pure logic (src/generator/viewer/genmap-search.mjs): the index of what a spawn report places, the ranking of a typed text,
// the tour of an entry's marks, the focus plan and the highlight rings; + the page's wiring of it. METER-CLASS: E1 (laws).
import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, test } from "vitest";
import * as S from "../../../generator/viewer/genmap-search.mjs";
import { setPerkMeta, SPAWN_CATS, MAX_ZF, perkIconPath } from "../../../generator/viewer/genmap-spawns.mjs";
import { loadSpellMeta } from "../../../generator/server/ui-assets.mjs";
import { dataDir, repoRoot } from "../helpers/data.mjs";

const { buildIndex, search, fold, foldQuery, highlight, startTour, stepTour, tourHit, tourCounter, tourText, hitText, breakdown, focusPlan, enableNote, drawHighlights, loadingText } = S;

const spellMeta = {
  BOMB: { icon: "ui_gfx/gun_actions/bomb.png", frame: "projectile", name: "Bomb" },
  LIGHT_BULLET: { icon: "ui_gfx/gun_actions/light_bullet.png", frame: "projectile", name: "Spark bolt" },
  CLUSTERMOD: { icon: "ui_gfx/gun_actions/clusterbomb.png", frame: "modifier", name: "Clusterbolt" },
  BURST_2: { icon: "ui_gfx/gun_actions/burst_2.png", frame: "other", name: "Double spell" },
  GAMMA: { icon: "ui_gfx/gun_actions/gamma.png", frame: "other", name: "Gamma" },
};
const wand = (spells, alwaysCast = []) => ({ shuffle: false, perCast: 1, delay: 10, recharge: 30, mana: 100, charge: 20, capacity: 6, spells, alwaysCast, sprite: "items_gfx/wands/wand_0001.png" });

// a hand-made report: every kind of nesting the real one has (chest contents, boss drops, a wand in a chest, a potion in a chest), the three
// excluded kinds, a second material in a flask, accents, the dense categories
const SPAWNS = [
  { k: "spell", x: 100, y: 5000, id: "BOMB", fn: "spawn_shopitem" },
  { k: "spell", x: 110, y: 5000, id: "BOMB", fn: "spawn_specialshop" },
  { k: "spell", x: 120, y: 5000, id: "LIGHT_BULLET", fn: "spawn_all_shopitems" },
  { k: "wand", x: 200, y: 100, id: "wand_level_05_better", wand: wand(["BOMB", "LIGHT_BULLET", "BOMB"], ["BURST_2"]) },
  { k: "wand", x: 210, y: 100, id: "wand_level_05_better", wand: wand(["LIGHT_BULLET"]) },
  { k: "wand", x: 220, y: 100, id: "wand_good_1", wand: wand([]) },
  { k: "wand", x: 230, y: 100, id: "wand_unshuffle_02", shop: true, wand: wand(["CLUSTERMOD"]) },
  { k: "chest", x: 300, y: 300, id: "chest_random", contents: [{ id: "goldnugget_200" }, { id: "goldnugget" }, { id: "spell:BOMB" }, { id: "spell:BOMB" }, { id: "chest_effect" }, { id: "bomb_small" }, { id: "potion", materials: ["lava"] }, { id: "heart_better" }, { id: "material:gold" }] },
  { k: "chest", x: 400, y: 400, id: "chest_random_super", contents: [{ id: "wand_level_05_better", wand: wand(["GAMMA", "BOMB"]) }, { id: "perk:MAP" }, { id: "sunseed" }, { id: "thunderstone" }] },
  { k: "boss", x: 500, y: 500, id: "fish_giga", drops: [{ id: "spell:GAMMA" }, { id: "key" }] },
  { k: "boss", x: 510, y: 500, id: "boss_pit", drops: null },
  { k: "boss", x: 520, y: 500, id: "boss_sky", drops: [] },
  { k: "boss", x: 530, y: 500, id: "boss_sky_phase2_marker" },
  { k: "boss", x: 540, y: 500, id: "gate_guardian", drops: [{ id: "spell:GAMMA", from: "gate_monster_a" }, { id: "spell:GAMMA", from: "gate_monster_b" }] },
  { k: "perk", x: 600, y: 600, id: "ELECTRICITY" },
  { k: "perk", x: 610, y: 600, id: "SAVING_GRACE", picked: true },
  { k: "potion", x: 700, y: 700, id: "potion", materials: ["lava"] },
  { k: "potion", x: 710, y: 700, id: "potion", materials: ["lava", "water"] },
  { k: "potion", x: 720, y: 700, id: "potion", materials: ["mammi"] },
  { k: "potion", x: 730, y: 700, id: "powder_stash", materials: ["lava"] },
  { k: "potion", x: 740, y: 700, id: "potion", materials: ["magic_liquid_polymorph"] },
  { k: "heart", x: 800, y: 800, id: "heart_better" },
  { k: "heart", x: 810, y: 800, id: "heart_better" },
  { k: "heart", x: 820, y: 800, id: "heart_fullhp" },
  { k: "orb", x: 900, y: 900, id: "orb_03" },
  { k: "stone", x: 910, y: 900, id: "thunderstone" },
  { k: "item", x: 920, y: 900, id: "utility_box", contents: [{ id: "spell:LIGHT_BULLET" }, { id: "chest_effect" }] },
  { k: "book", x: 930, y: 900, id: "book_03" },
  { k: "refresher", x: 940, y: 900, id: "spell_refresh" },
  // excluded: props (the user's call), the shop hitboxes (markers, not goods), the teleporters (plumbing)
  { k: "prop", x: 1, y: 1, id: "physics_barrel_oil" },
  { k: "prop", x: 2, y: 1, id: "physics_crate" },
  { k: "shop", x: 3, y: 1, id: "shop_hitbox" },
  { k: "teleporter", x: 4, y: 1, id: "teleport_bunker_back", to: [1, 1] },
];
let idx;
beforeAll(() => {
  setPerkMeta({ ELECTRICITY: { name: "Electricity", desc: "d" }, SAVING_GRACE: { name: "Saving Grace", desc: "d" }, MAP: { name: "Clairvoyance — Map", desc: "d" } });
  idx = buildIndex(SPAWNS, { spellMeta });
});
const entry = (key) => idx.byKey.get(key);
const names = (q, opts) => search(idx, q, opts).rows.map((r) => r.entry.name);

describe("fold — case, accent and punctuation insensitive text, 1:1 with the display name", () => {
  test("accents fold to their base letters, case drops, punctuation is a space, runs of spaces collapse", () => {
    expect(fold("Syväolento (Creature of the Deep)").s).toBe("syvaolento creature of the deep");
    expect(fold("Mämmi").s).toBe("mammi");
    expect(fold("Adept’s Note").s).toBe("adept s note");
    expect(fold("  Wand  —  tier 5 ").s).toBe("wand tier 5");
    expect(fold("Ünïcödé Ñ").s).toBe("unicode n");
    expect(fold("").s).toBe("");
    expect(fold(null).s).toBe("");
    expect(fold("---").s).toBe("");
  });
  test("map[j] is the index of folded char j in the original (so a match can be highlighted in the display name)", () => {
    const f = fold("Mämmi (Ö) x");
    expect(f.s).toBe("mammi o x");
    expect(f.s.length).toBe(f.map.length);
    expect([...f.s].every((c, j) => c === " " || fold("Mämmi (Ö) x".slice(f.map[j], f.map[j] + 1)).s === c)).toBe(true);
  });
  test("a query typed with a combining diaeresis (a + ¨) equals the precomposed one", () => {
    expect(foldQuery("ma\u0308mmi")).toBe("mammi");
    expect(foldQuery("  LAVA  ")).toBe("lava");
    expect(foldQuery(undefined)).toBe("");
  });
  test("highlight cuts the display name along the ranges", () => {
    expect(highlight("Potion of Lava", [[10, 14]])).toEqual([{ text: "Potion of ", hit: false }, { text: "Lava", hit: true }]);
    expect(highlight("Lava", [[0, 4]])).toEqual([{ text: "Lava", hit: true }]);
    expect(highlight("Lava", [])).toEqual([{ text: "Lava", hit: false }]);
    expect(highlight("Mämmi", [[0, 2], [1, 3], [3, 5]]).map((p) => p.text).join("")).toBe("Mämmi"); // overlaps never duplicate text
  });
});

describe("the index — what the report places, and where", () => {
  test("props, shop hitboxes and teleporters are never indexed", () => {
    expect(S.EXCLUDED_KINDS).toEqual(new Set(["prop", "shop", "teleporter"]));
    const kinds = new Set(idx.entries.flatMap((e) => e.hits.map((h) => h.spawn.k)));
    for (const k of S.EXCLUDED_KINDS) expect(kinds.has(k), k).toBe(false);
    expect(search(idx, "barrel").total).toBe(0);
    expect(search(idx, "crate").total).toBe(0);
    expect(search(idx, "portal").total).toBe(0);
    expect(search(idx, "shop hitbox").total).toBe(0);
    expect(buildIndex([{ k: "prop", x: 0, y: 0, id: "physics_crate" }]).size).toBe(0);
    expect(buildIndex([]).size).toBe(0);
    expect(buildIndex(undefined).size).toBe(0);
  });
  test("every report kind a player hunts for has an entry (the category list minus the excluded kinds, for the kinds the fake report carries)", () => {
    const cats = new Set(idx.entries.map((e) => e.k));
    for (const k of ["spell", "wand", "chest", "boss", "perk", "potion", "heart", "orb", "stone", "item", "book", "refresher", "element"]) expect(cats.has(k), k).toBe(true);
    for (const e of idx.entries) { expect(e.hits.length).toBeGreaterThan(0); expect(e.count).toBe(e.hits.length); expect(e.color).toMatch(/^#/); expect(e.glyph.length).toBeGreaterThan(0); }
    for (const e of idx.entries) expect([...SPAWN_CATS.map((c) => c.k), "element"]).toContain(e.k);
  });
  test("a spell: the game's own name and icon; it is found on the shelves, on wands (spells AND always-cast), in a chest, in a utility box, in drops, on a wand inside a chest — each mark once", () => {
    const bomb = entry("spell:BOMB");
    expect(bomb.name).toBe("Bomb");
    expect(bomb.icon).toBe("ui_gfx/gun_actions/bomb.png");
    expect(bomb.label).toBe("spell");
    const how = (v) => bomb.hits.filter((h) => h.via === v).map((h) => `${h.spawn.k}@${h.spawn.x}`).sort();
    expect(how("direct")).toEqual(["spell@100", "spell@110"]);
    expect(how("wand")).toEqual(["wand@200"]); // listed twice on that wand: one mark
    expect(how("contents")).toEqual(["chest@300"]); // twice in that chest: one mark
    expect(how("contentsWand")).toEqual(["chest@400"]); // on a wand the chest holds: the chest is the mark
    expect(bomb.count).toBe(5);
    expect(entry("spell:LIGHT_BULLET").hits.map((h) => `${h.spawn.k}@${h.spawn.x}:${h.via}`).sort()).toEqual(["item@920:contents", "spell@120:direct", "wand@200:wand", "wand@210:wand"]);
    const burst = entry("spell:BURST_2");
    expect(burst.hits.map((h) => h.via)).toEqual(["wandAlways"]); // always cast, said so
    expect(entry("spell:GAMMA").hits.map((h) => `${h.spawn.x}:${h.via}`).sort()).toEqual(["400:contentsWand", "500:drops", "540:drops"]); // the gate guardian's four drops: one mark
  });
  test("a spell missing from the meta falls back to its humanized id (no icon: the glyph)", () => {
    const i = buildIndex([{ k: "spell", x: 1, y: 1, id: "DEATH_CROSS" }], { spellMeta: {} });
    expect(i.entries[0].name).toBe("Death Cross");
    expect(i.entries[0].icon).toBeNull();
  });
  test("a perk: its game name, its icon; a perk in loot ('perk:MAP') is the same entry as one on the map; the unnamed generic 'perk' is not an entry", () => {
    expect(entry("perk:ELECTRICITY").name).toBe("Electricity");
    expect(entry("perk:ELECTRICITY").icon).toBe(perkIconPath("ELECTRICITY"));
    expect(entry("perk:SAVING_GRACE").hits[0].spawn.picked).toBe(true);
    expect(entry("perk:MAP").name).toBe("Clairvoyance — Map");
    expect(entry("perk:MAP").hits.map((h) => `${h.spawn.k}:${h.via}`)).toEqual(["chest:contents"]);
    expect(buildIndex([{ k: "boss", x: 0, y: 0, id: "boss_pit", drops: [{ id: "perk" }] }]).entries.map((e) => e.name)).toEqual(["Sauvojen tuntija (Connoisseur of Wands)"]);
  });
  test("a flask is named by its first material; EVERY material in it is an element entry whose marks are the flasks / pouches / chests holding it", () => {
    expect(entry("potion:Potion of Lava").hits.map((h) => h.spawn.x).sort()).toEqual([300, 700, 710]); // two flasks + the chest's
    expect(entry("potion:Pouch of Lava").label).toBe("pouch");
    expect(entry("potion:Pouch of Lava").icon).toBe("items_gfx/powder_stash.png");
    expect(entry("potion:Potion of Lava").icon).toBe("items_gfx/potion.png");
    const lava = entry("element:lava");
    expect(lava.name).toBe("Lava");
    expect(lava.label).toBe("element");
    expect(lava.hits.map((h) => `${h.spawn.x}:${h.via}`).sort()).toEqual(["300:contents", "700:has", "710:has", "730:has"]);
    expect(entry("element:water").hits.map((h) => h.spawn.x)).toEqual([710]); // the flask's second material: found, though the flask is "Potion of Lava"
    expect(entry("potion:Potion of Water")).toBeUndefined(); // ... but it is not a flask NAMED water
    expect(entry("element:gold").hits.map((h) => h.spawn.x)).toEqual([300]); // `material:gold` loot
    expect(entry("potion:Potion of Mämmi").name).toBe("Potion of Mämmi");
    expect(entry("element:magic_liquid_polymorph").name).toBe("Polymorphine");
  });
  test("a wand is named by its tier; the named wands keep their names; wands inside chests join the tier's entry", () => {
    const t5 = entry("wand:Wand (tier 5, better)");
    expect(t5.hits.map((h) => `${h.spawn.k}@${h.spawn.x}:${h.via}`).sort()).toEqual(["chest@400:contents", "wand@200:direct", "wand@210:direct"]);
    expect(t5.icon).toBe("items_gfx/wands/wand_0001.png");
    expect(entry("wand:Wand (tier 2, no shuffle)").hits[0].spawn.shop).toBe(true);
    expect(entry("wand:Wand of Swiftness").count).toBe(1);
  });
  test("bosses by name (the markers share their boss's), hearts merge with the heart a chest holds, unknown ids fall back to humanize", () => {
    expect(entry("boss:Syväolento (Creature of the Deep)").label).toBe("boss");
    expect(entry("boss:Kivi (Stone)").count).toBe(2); // boss_sky + its phase-2 marker
    expect(entry("heart:Large Extra Max HP").hits.map((h) => `${h.spawn.k}@${h.spawn.x}`).sort()).toEqual(["chest@300", "heart@800", "heart@810"]);
    expect(entry("heart:Extra Max HP")).toBeUndefined(); // heart_better is the LARGE one
    expect(entry("heart:Full Health Regeneration").count).toBe(1);
    expect(entry("heart:Large Extra Max HP").frame).toEqual([0, 0, 20, 20]); // a sprite sheet: its first frame
    expect(entry("orb:Orb of True Knowledge #3").icon).toBe("items_gfx/orbs/orb_03.png");
    expect(entry("orb:Orb of True Knowledge #3").frame).toEqual([0, 0, 40, 50]);
    expect(entry("item:Key").hits.map((h) => h.via)).toEqual(["drops"]);
    expect(entry("item:Sunseed")).toBeDefined();
    expect(entry("stone:Ukkoskivi").hits.map((h) => `${h.spawn.k}:${h.via}`).sort()).toEqual(["chest:contents", "stone:direct"]);
    expect(entry("refresher:Spell refresher").label).toBe("refresher");
  });
  test("loot that is not a thing to look for is skipped: gold nuggets, chest effect markers, the bomb trap", () => {
    for (const q of ["gold nugget", "goldnugget", "chest effect", "bomb small", "explosion"]) expect(search(idx, q).total, q).toBe(0);
    expect(search(idx, "treasure").rows.map((r) => r.entry.name).sort()).toEqual(["Great Treasure Chest", "Treasure Chest"]);
  });
  test("names are NFC, the index is built once per list (a second build of the same list is equal), the input list is not mutated", () => {
    const before = JSON.stringify(SPAWNS);
    const again = buildIndex(SPAWNS, { spellMeta });
    expect(again.entries.map((e) => e.key)).toEqual(idx.entries.map((e) => e.key));
    expect(JSON.stringify(SPAWNS)).toBe(before);
    for (const e of idx.entries) expect(e.name).toBe(e.name.normalize("NFC"));
  });
  test("breakdown says where an entry's marks come from", () => {
    expect(breakdown(entry("spell:BOMB"))).toBe("2 spell shelves · 1 on wands · 1 in chests · 1 on wands in chests");
    expect(breakdown(entry("spell:GAMMA"))).toMatch(/^2 boss drops · 1 on wands in chests$/);
    expect(breakdown(entry("element:lava"))).toBe("3 in flasks & pouches · 1 in chests");
  });
});

describe("search — exact > word prefix > substring, ties by count", () => {
  test("tiers: the exact name, then a name starting with it, then a later word, then inside a word", () => {
    const i = buildIndex([
      { k: "item", x: 1, y: 1, id: "kantele" },
      { k: "item", x: 2, y: 1, id: "gourd" },
      { k: "item", x: 3, y: 1, id: "flute" },
      { k: "item", x: 4, y: 1, id: "evil_eye" },
      { k: "spell", x: 5, y: 1, id: "A" }, { k: "spell", x: 6, y: 1, id: "B" }, { k: "spell", x: 7, y: 1, id: "C" }, { k: "spell", x: 8, y: 1, id: "D" },
    ], { spellMeta: { A: { name: "Fire" }, B: { name: "Fireball" }, C: { name: "Holy fire" }, D: { name: "Bonfire" } } });
    const r = search(i, "fire");
    expect(r.rows.map((x) => x.entry.name)).toEqual(["Fire", "Fireball", "Holy fire", "Bonfire"]);
    expect(r.rows.map((x) => Math.floor(x.score / 10))).toEqual([0, 1, 1, 2]); // exact, prefix, prefix (later word), substring
    expect(r.rows[1].score).toBeLessThan(r.rows[2].score); // at the start of the name beats a later word
  });
  test("a whole word beats a word's start: 'orb' lists the Orbs of True Knowledge before 'Orbit Larpa' (same marks, shorter name), and a name that starts with it beats a later word", () => {
    const i = buildIndex([
      { k: "spell", x: 1, y: 1, id: "A" }, { k: "spell", x: 2, y: 1, id: "B" }, { k: "orb", x: 3, y: 1, id: "orb_03" }, { k: "spell", x: 4, y: 1, id: "C" },
    ], { spellMeta: { A: { name: "Orbit" }, B: { name: "Orbiting Arc" }, C: { name: "Holy orb" } } });
    const r = search(i, "orb");
    expect(r.rows.map((x) => x.entry.name)).toEqual(["Orb of True Knowledge #3", "Orbit", "Orbiting Arc", "Holy orb"]);
    expect(r.rows.map((x) => x.score)).toEqual([10, 11, 11, 12]); // whole at the start, partial at the start, ..., whole at a later word
    expect(search(i, "orb of true").rows[0].score).toBe(10);
    expect(search(i, "true orb").rows[0].score).toBe(14); // the words scattered: after every phrase
  });
  test("ties go to the entry with more marks, then the shorter name", () => {
    const sp = (id, n) => Array.from({ length: n }, (_, j) => ({ k: "spell", x: j, y: 0, id }));
    const i = buildIndex([...sp("A", 1), ...sp("B", 5), ...sp("C", 3)], { spellMeta: { A: { name: "Bolt a" }, B: { name: "Bolt bb" }, C: { name: "Bolt c" } } });
    expect(search(i, "bolt").rows.map((x) => x.entry.name)).toEqual(["Bolt bb", "Bolt c", "Bolt a"]);
  });
  test("case- and accent-insensitive both ways: 'syva' finds Syväolento, 'MÄMMI' finds Mämmi, 'mammi' finds both flask and element", () => {
    expect(names("syva")).toEqual(["Syväolento (Creature of the Deep)"]);
    expect(names("MÄMMI")).toEqual(names("mammi"));
    expect(names("mammi")).toEqual(["Mämmi", "Potion of Mämmi"]);
    expect(names("creature of the deep")).toEqual(["Syväolento (Creature of the Deep)"]);
    expect(names("sauvojen")).toEqual(["Sauvojen tuntija (Connoisseur of Wands)"]);
  });
  test("'lava' finds the element, then the flasks / pouches that carry it (the element's marks are the containers)", () => {
    const r = search(idx, "lava");
    expect(r.rows.map((x) => x.entry.name)).toEqual(["Lava", "Potion of Lava", "Pouch of Lava"]);
    expect(r.rows[0].entry.count).toBe(4);
    expect(r.rows[0].ranges).toEqual([[0, 4]]);
    expect(r.rows[1].ranges).toEqual([[10, 14]]); // the typed part, in the display name
  });
  test("a phrase, and the typed words in any order (each a word prefix), and a substring inside a word", () => {
    expect(names("potion of la")).toEqual(["Potion of Lava"]);
    expect(names("tier 5")).toEqual(["Wand (tier 5, better)"]);
    expect(names("better wand")[0]).toBe("Wand (tier 5, better)"); // any order
    expect(names("polymorph")).toEqual(["Polymorphine", "Potion of Polymorphine"]);
    expect(names("morphin")).toEqual(["Polymorphine", "Potion of Polymorphine"]); // inside a word
    const r = search(idx, "morphin");
    expect(r.rows[0].score).toBeGreaterThanOrEqual(20);
    expect(highlight(r.rows[0].entry.name, r.rows[0].ranges).filter((p) => p.hit).map((p) => p.text)).toEqual(["morphin"]);
  });
  test("one letter matches word starts only (no substring noise); two letters may match inside words", () => {
    expect(names("o").every((n) => /(^|[^\p{L}\p{N}])o/iu.test(n))).toBe(true);
    expect(names("o").length).toBeGreaterThan(0);
    expect(names("nuggets")).toEqual([]);
    expect(search(idx, "ee").total).toBeGreaterThan(0);
  });
  test("the id's own words find an entry the game names differently, the category word lists the category, both after the real name matches", () => {
    const byId = search(idx, "light bullet");
    expect(byId.rows.map((r) => r.entry.name)).toEqual(["Spark bolt"]);
    expect(byId.rows[0].alias).toBe(true);
    expect(byId.rows[0].ranges).toEqual([]); // nothing to bold: the name does not contain it
    expect(names("boss_pit")).toEqual(["Sauvojen tuntija (Connoisseur of Wands)"]);
    expect(names("fish giga")).toEqual(["Syväolento (Creature of the Deep)"]);
    const perks = search(idx, "perk").rows;
    expect(perks.map((r) => r.entry.name).sort()).toEqual(["Clairvoyance — Map", "Electricity", "Saving Grace"]);
    expect(search(idx, "boss").rows.every((r) => r.entry.k === "boss")).toBe(true);
    // a name match always outranks an id / category match
    const i = buildIndex([{ k: "spell", x: 1, y: 1, id: "SPARK" }, { k: "boss", x: 2, y: 1, id: "boss_pit" }], { spellMeta: { SPARK: { name: "Boss spark" } } });
    expect(search(i, "boss").rows.map((r) => r.entry.name)).toEqual(["Boss spark", "Sauvojen tuntija (Connoisseur of Wands)"]);
  });
  test("the dropdown limit, the total, the empty / blank / missing cases", () => {
    const r = search(idx, "ee", { limit: 1 });
    expect(r.rows.length).toBe(1);
    expect(r.total).toBeGreaterThan(1);
    expect(S.MAX_ROWS).toBe(12);
    expect(search(idx, "").rows).toEqual([]);
    expect(search(idx, "   ").total).toBe(0);
    expect(search(idx, "!!!").total).toBe(0);
    expect(search(idx, "zzzzzz").total).toBe(0);
    expect(search(null, "bomb").rows).toEqual([]);
    expect(search(idx, "bomb").rows[0].entry.name).toBe("Bomb");
  });
  test("every row carries what the page draws: a name, a label, a count, an icon path or a glyph", () => {
    for (const e of idx.entries) {
      expect(e.name.length).toBeGreaterThan(0);
      expect(e.label.length).toBeGreaterThan(0);
      expect(e.count).toBeGreaterThan(0);
      expect(e.icon === null || /^[\w/.-]+\.png$/.test(e.icon), `${e.name}: ${e.icon}`).toBe(true);
    }
  });
});

describe("the tour — nearest first, cycling", () => {
  const bomb = () => entry("spell:BOMB");
  test("the marks are visited nearest to the view's centre first (ties: by y, then x)", () => {
    const t = startTour(bomb(), { x: 400, y: 380 });
    expect(t.order.map((h) => h.spawn.x)).toEqual([400, 300, 200, 110, 100]);
    expect(startTour(bomb(), { x: 100, y: 5000 }).order.map((h) => h.spawn.x)[0]).toBe(100);
    expect(startTour(bomb()).order.length).toBe(5); // no centre given: world origin
  });
  test("step wraps both ways; the counter reads 'i / n'; the same entry again = the next mark", () => {
    let t = startTour(bomb(), { x: 400, y: 380 });
    expect(tourCounter(t)).toBe("1 / 5");
    t = stepTour(t);
    expect(tourCounter(t)).toBe("2 / 5");
    expect(tourHit(t).spawn.x).toBe(300);
    for (let i = 0; i < 3; i++) t = stepTour(t);
    expect(tourCounter(t)).toBe("5 / 5");
    expect(tourCounter(stepTour(t))).toBe("1 / 5"); // wraps
    expect(tourCounter(stepTour(startTour(bomb()), -1))).toBe("5 / 5");
    expect(tourCounter(stepTour(startTour(bomb()), 12))).toBe("3 / 5");
    expect(tourHit(null)).toBeNull();
  });
  test("a one-mark entry tours onto itself; stepping never mutates the tour it is given", () => {
    const one = startTour(entry("element:water"));
    expect(tourCounter(stepTour(one))).toBe("1 / 1");
    const t = startTour(bomb(), { x: 0, y: 0 });
    stepTour(t);
    expect(t.i).toBe(0);
  });
  test("the line under the bar: counter · what holds it · where", () => {
    const t = startTour(entry("spell:BOMB"), { x: 100, y: 5000 });
    expect(tourText(t)).toBe("1 / 5 · Bomb · shop (100, 5000)");
    expect(tourText(stepTour(t))).toBe("2 / 5 · Bomb · Heaven / Hell shop (110, 5000)");
    const chest = startTour(entry("spell:BOMB"), { x: 300, y: 300 });
    expect(tourText(chest)).toBe("1 / 5 · Treasure Chest · inside (300, 300)");
    expect(hitText(entry("spell:GAMMA").hits.find((h) => h.via === "drops"))).toMatch(/dropped \(\d+, 500\)$/);
    expect(hitText(entry("spell:BURST_2").hits[0])).toBe("Wand (tier 5, better) · always cast on this wand (200, 100)");
    expect(hitText(entry("spell:BOMB").hits.find((h) => h.via === "contentsWand"))).toBe("Great Treasure Chest · on a wand inside (400, 400)");
    expect(hitText(entry("element:water").hits[0])).toBe("Potion of Lava · inside (710, 700)");
    expect(tourText(null)).toBe("");
  });
});

describe("focusPlan — the zoom and the categories a chosen mark needs", () => {
  const spellHit = () => entry("spell:BOMB").hits.find((h) => h.via === "direct");
  test("centres on the mark; zooms IN to the page's start zoom, never out from a closer view", () => {
    const h = spellHit();
    expect(focusPlan(h, { zF: 5 })).toMatchObject({ x: 100, y: 5000, zF: S.FOCUS_ZF });
    expect(focusPlan(h, { zF: 0.4 }).zF).toBe(0.4);
    expect(focusPlan(h, { zF: 0 }).zF).toBe(0);
    expect(focusPlan(h, {}).zF).toBe(S.FOCUS_ZF);
  });
  test("the zoom is always one where the mark's category draws (MAX_ZF: a category shows for zF below its limit)", () => {
    for (const k of Object.keys(MAX_ZF)) {
      const h = { spawn: { k, x: 0, y: 0 }, via: "direct" };
      expect(focusPlan(h, { zF: 7 }).zF, k).toBeLessThan(MAX_ZF[k]);
    }
    // even if the page's start zoom were lowered past a limit
    expect(focusPlan({ spawn: { k: "prop", x: 0, y: 0 }, via: "direct" }, { zF: 7 }).zF).toBeLessThan(MAX_ZF.prop);
  });
  test("switches on the categories of ALL the entry's marks that are off (not the always-on teleporters, not unknown kinds)", () => {
    const e = entry("spell:BOMB");
    expect(focusPlan(e.hits[0], { enabled: new Set(["spell"]), hits: e.hits }).enable.sort()).toEqual(["chest", "wand"]);
    expect(focusPlan(e.hits[0], { enabled: new Set(["spell", "wand", "chest"]), hits: e.hits }).enable).toEqual([]);
    expect(focusPlan({ spawn: { k: "teleporter", x: 0, y: 0 } }, { enabled: new Set() }).enable).toEqual([]);
    expect(focusPlan({ spawn: { k: "book", x: 0, y: 0 } }, { enabled: new Set() }).enable).toEqual(["book"]);
    expect(focusPlan({ spawn: { k: "weird", x: 0, y: 0 } }, { enabled: new Set() }).enable).toEqual([]);
    expect(enableNote(["book", "egg"])).toBe("Books & tablets, Eggs switched on");
    expect(enableNote([])).toBe("");
  });
  test("loadingText carries the report's progress when there is one", () => {
    expect(loadingText(null)).toBe("loading wands / items…");
    expect(loadingText({ text: "scenes · 40 %" })).toBe("loading wands / items… scenes · 40 %");
  });
});

describe("drawHighlights — rings round the marks", () => {
  // a recording 2d context: the calls the rings make
  const rec = () => {
    const calls = [];
    const ctx = new Proxy({}, { get: (_, p) => (p === "calls" ? calls : (...a) => calls.push([p, ...a])), set: (_, p, v) => { calls.push([`set:${p}`, v]); return true; } });
    return ctx;
  };
  const view = (over = {}) => ({ hits: [], current: null, cam: { x: 0, y: 0 }, scale: 1, width: 1000, height: 800, w2c: { x: 0, y: 0 }, size: 20, pulse: 0, ...over });
  const hit = (x, y, k = "wand") => ({ spawn: { k, x, y }, via: "direct" });
  const arcs = (ctx) => ctx.calls.filter((c) => c[0] === "arc");
  test("a ring per mark on screen, at its screen position (the canvas frame = world + w2c, centred on cam)", () => {
    const ctx = rec();
    const n = drawHighlights(ctx, view({ hits: [hit(100, 50), hit(-200, -100)], cam: { x: 10, y: 10 }, w2c: { x: 10, y: 10 } }));
    expect(n).toBe(2);
    expect(arcs(ctx).map((a) => [a[1], a[2]])).toEqual([[600, 450], [300, 300]]); // 500 + 100, 400 + 50 ; 500 - 200, 400 - 100
  });
  test("marks off screen are skipped; marks of a category that is off are skipped; nothing to draw = no ring", () => {
    const ctx = rec();
    expect(drawHighlights(ctx, view({ hits: [hit(5000, 0), hit(0, -5000), hit(100, 100, "chest")], enabled: new Set(["wand"]) }))).toBe(0);
    expect(arcs(ctx).length).toBe(0);
    expect(drawHighlights(rec(), view({ hits: [] }))).toBe(0);
    expect(drawHighlights(rec(), view({ hits: [hit(0, 0, "wand")], enabled: new Set(["wand"]) }))).toBe(1);
  });
  test("the current mark's ring is bigger and grows with the pulse; the state is saved and restored (the page's canvas state is untouched)", () => {
    const hits = [hit(0, 0), hit(50, 0)];
    const radius = (pulse, cur) => { const c = rec(); drawHighlights(c, view({ hits, current: hits[cur], pulse })); return arcs(c).map((a) => a[3]); };
    const [a, b] = radius(0, 0);
    expect(a).toBeGreaterThan(b);
    expect(radius(1, 0)[0]).toBeGreaterThan(a);
    expect(radius(1, 0)[1]).toBe(b); // the others do not pulse
    const c = rec();
    drawHighlights(c, view({ hits }));
    expect(c.calls[0][0]).toBe("save");
    expect(c.calls.at(-1)[0]).toBe("restore");
  });
  test("a ring is not smaller than the icon it surrounds, at every zoom the page uses", () => {
    for (const size of [20, 26, 44]) {
      const c = rec();
      drawHighlights(c, view({ hits: [hit(0, 0)], size }));
      expect(arcs(c)[0][3]).toBeGreaterThan(size / 2);
    }
  });
});

describe("the page's wiring (public/genmap.html)", () => {
  const html = fs.readFileSync(path.join(repoRoot, "public/genmap.html"), "utf8");
  const searchImport = /import \{([^}]*)\} from "\.\/genmap-search\.mjs";/.exec(html);
  test("imports only names the module exports", () => {
    expect(searchImport).not.toBeNull();
    const wanted = searchImport[1].split(",").map((s) => s.trim()).filter(Boolean);
    expect(wanted.length).toBeGreaterThan(5);
    for (const n of wanted) expect(Object.keys(S), n).toContain(n);
  });
  test("one #searchbox element with its input, list and note; one CSS block, every selector of it under #searchbox", () => {
    expect(html.match(/<div id="searchbox"/g)?.length).toBe(1);
    for (const id of ["searchinp", "searchlist", "searchnote", "searchcnt", "searchprev", "searchnext", "searchclr"]) expect(html.match(new RegExp(`id="${id}"`, "g"))?.length, id).toBe(1);
    const block = /\/\* SEARCH[^*]*\*\/([\s\S]*?)<\/style>/.exec(html)[1];
    const sels = [...block.matchAll(/^\s*([^{}\n][^{}]*?)\s*\{/gm)].map((m) => m[1]);
    expect(sels.length).toBeGreaterThan(10);
    for (const sel of sels) for (const part of sel.split(",")) expect(part.trim(), sel).toMatch(/^#searchbox\b/);
  });
  test("the draw hook is one guarded line; the JS section sits before the page boots (resize(); load();)", () => {
    expect(html.match(/if \(searchTour\) drawSearch\(\);/g)?.length).toBe(1);
    expect(html.match(/\/\/ SEARCH — the search bar\./g)?.length).toBe(1);
    expect(html.indexOf("let searchIdx")).toBeLessThan(html.indexOf("resize();\n      load();"));
    expect(html.indexOf("let searchIdx")).toBeGreaterThan(html.indexOf("function draw()"));
  });
  test("the bar listens on its own input only: no document / window key handler, and the keys are stopped from bubbling out of the input", () => {
    const section = html.slice(html.indexOf("// SEARCH — the search bar."), html.indexOf("resize();\n      load();"));
    expect(section).not.toMatch(/(document|window)\.addEventListener\(\s*["']key/);
    expect(section).toContain("e.stopPropagation()");
    expect(section.match(/addEventListener\(\s*"keydown"/g)?.length).toBe(1);
    expect(section).toMatch(/sbInp\.addEventListener\("keydown"/);
  });
  test("it reuses the page's own overlay state machine and loader (no second fetch of the report)", () => {
    const section = html.slice(html.indexOf("// SEARCH — the search bar."), html.indexOf("resize();\n      load();"));
    expect(section).toContain("spawnOn = true; ensureSpawns();"); // the overlay on (the marks, not the Wand / Items panel), the page's own loader
    expect(section).not.toContain("spawnsBtn.onclick()");
    expect(section).not.toMatch(/apiFetch\(/);
    expect(section).not.toMatch(/[^i]fetch\(/);
    expect(section).toContain("assetUrl(");
  });
  test("registered in the three places a viewer module needs: the server's VIEWER_MODULES, vite.config.ts and the Pages build test", () => {
    const server = fs.readFileSync(path.join(repoRoot, "src/generator/server/genmap-server.mjs"), "utf8");
    expect(server).toContain('"/genmap-search.mjs": path.join(repoRoot, "src/generator/viewer/genmap-search.mjs")');
    expect(fs.readFileSync(path.join(repoRoot, "vite.config.ts"), "utf8")).toContain("'genmap-search.mjs'");
    expect(fs.readFileSync(path.join(repoRoot, "src/research/tests/generator-test/pages-build.test.mjs"), "utf8")).toContain('"genmap-search.mjs"');
    expect(fs.existsSync(path.join(repoRoot, "src/generator/viewer/genmap-search.mjs"))).toBe(true);
  });
});

describe.skipIf(!dataDir)("on the game's own data", () => {
  test("every real spell finds itself by its own name (exact tier), whatever its punctuation / accents — and by its id", () => {
    const meta = loadSpellMeta(dataDir);
    const ids = Object.keys(meta);
    expect(ids.length).toBeGreaterThan(300);
    const i = buildIndex(ids.map((id, j) => ({ k: "spell", x: j, y: 0, id })), { spellMeta: meta });
    expect(i.size).toBe(ids.length);
    for (const id of ids) {
      if (!meta[id].name) continue;
      const r = search(i, meta[id].name, { limit: 50 });
      const mine = r.rows.find((x) => x.entry.key === `spell:${id}`);
      expect(mine, `${id} "${meta[id].name}"`).toBeDefined();
      expect(Math.floor(mine.score / 10), `${id} "${meta[id].name}"`).toBe(0); // exact
      expect(search(i, id, { limit: 1000 }).rows.some((x) => x.entry.key === `spell:${id}`), id).toBe(true);
      expect(meta[id].icon === undefined || typeof meta[id].icon === "string").toBe(true);
    }
  });
});
