// The spawn overlay's pure logic (src/generator/viewer/genmap-spawns.mjs). METER-CLASS: E1 (laws).
import fs from "node:fs";
import path from "node:path";
import { describe, test, expect } from "vitest";
import { iconSize, panelCats, SPAWN_CATS, catOf, defaultEnabled, enabledAtZoom, tooltip, priceLine, visible, hit, counts, itemName, itemHint, MATERIAL_NAMES, setPerkMeta, BOSS_NAMES, BOSS_NOTES, PUZZLE_NAMES, PUZZLE_NOTES, CHAMBER_NAMES, EGG_NAMES, EGG_ICONS, STONE_NAMES, STONE_ICONS, ESSENCE_NAMES, ESSENCE_ICONS, ITEM_NAMES, ITEM_ICONS, BOOK_NAMES, BOOK_ICONS, PERK_ICON_FILES, perkIconPath, PROP_NAMES, PROP_ICONS, titleCase, humanize, spawnIconPath, spawnIconFrame, HEART_ICONS, describeSpawnLoad } from "../../../generator/viewer/genmap-spawns.mjs";
import { findNoitaInstallDir } from "../../../generator/lib/game-mode.mjs";
import { dataDir } from "../helpers/data.mjs";

const S = [
  { k: "orb", x: 100, y: 100, id: "orb_03" },
  { k: "wand", x: 110, y: 100, id: "wand_level_02", wand: { shuffle: false, perCast: 2, delay: 30, recharge: 90, mana: 200, charge: 40, capacity: 6, spells: ["BOMB", "LIGHT_BULLET"], alwaysCast: ["BURST_2"] } },
  { k: "chest", x: 500, y: 500, id: "chest_random", contents: [{ id: "goldnugget" }, { id: "goldnugget" }, { id: "potion", materials: ["water"] }, { id: "chest_effect" }] },
  { k: "boss", x: 900, y: 900, id: "boss_pit", drops: [{ id: "spell:WORM_RAIN" }, { id: "wand_unshuffle_05", wand: { shuffle: false, perCast: 1, delay: 6, recharge: 30, mana: 90, charge: 30, capacity: 4, spells: ["A", "B", "C", "D", "E"], alwaysCast: [] } }] },
  { k: "spell", x: 5, y: 5, id: "BOMB" },
];

describe("categories", () => {
  test("every category has a colour + glyph; the hearts, spells and flasks default ON (they were hidden by default: players read that as 'not generated'), only books and props are opt-in", () => {
    for (const c of SPAWN_CATS) { expect(c.color).toMatch(/^#/); expect(c.glyph.length).toBeGreaterThan(0); }
    const on = defaultEnabled();
    for (const k of ["orb", "boss", "teleporter", "wand", "chest", "perk", "egg", "stone", "essence", "item", "forge", "refresher", "heart", "spell", "potion", "puzzle"]) expect(on.has(k)).toBe(true); // the spell refreshers show by default (b:6wkz)
    expect(on.has("book")).toBe(false); // the tablets sit on the orbs: opt-in
    expect(on.has("prop")).toBe(false); // ~4.5k of them: opt-in, and only drawn zoomed in
    expect(catOf("zzz")).toBeUndefined();
  });
});

describe("visible / counts / hit", () => {
  test("visible keeps only enabled kinds (0 enabled -> none; the empty list -> none)", () => {
    expect(visible(S, new Set())).toEqual([]);
    expect(visible([], defaultEnabled())).toEqual([]);
    expect(visible(S, new Set(["orb", "spell"])).map((s) => s.id)).toEqual(["orb_03", "BOMB"]);
    expect(counts(S)).toEqual({ orb: 1, wand: 1, chest: 1, boss: 1, spell: 1 });
  });
  test("hit = the NEAREST visible spawn within the radius; none beyond it; disabled kinds are not hit", () => {
    const on = new Set(["orb", "wand", "chest"]);
    expect(hit(S, on, 108, 100, 20).id).toBe("wand_level_02"); // 2 px from the wand, 8 from the orb
    expect(hit(S, on, 100, 100, 5).id).toBe("orb_03");
    expect(hit(S, on, 300, 300, 50)).toBeNull();
    expect(hit(S, new Set(["orb"]), 110, 100, 5)).toBeNull(); // the wand sits there but is disabled
  });
  test("the dense categories only show zoomed in: props from zF 2, spells from zF 3, potions and hearts from zF 4; the rest never hides", () => {
    const all = defaultEnabled(); all.add("prop");
    const at = (zF) => ["prop", "spell", "potion", "heart", "orb", "wand"].filter((k) => enabledAtZoom(all, zF).has(k));
    expect(at(1)).toEqual(["prop", "spell", "potion", "heart", "orb", "wand"]);
    expect(at(2.5)).toEqual(["spell", "potion", "heart", "orb", "wand"]);
    expect(at(3.5)).toEqual(["potion", "heart", "orb", "wand"]);
    expect(at(5)).toEqual(["orb", "wand"]);
    expect(enabledAtZoom(defaultEnabled(), 0)).toEqual(defaultEnabled()); // zoomed all the way in: nothing is filtered
    const off = new Set(["orb"]);
    expect(enabledAtZoom(off, 6)).toBe(off); // nothing dense enabled: the same set back
  });
  test("props only show zoomed IN: zF 0/1 keep them, zF >= 2 (zoomed out; scale = 1/2^zF) drops them; other kinds untouched", () => {
    const on = new Set(["orb", "prop"]);
    expect([...enabledAtZoom(on, 0)]).toEqual(["orb", "prop"]);
    expect([...enabledAtZoom(on, 1.9)]).toEqual(["orb", "prop"]);
    expect([...enabledAtZoom(on, 2)]).toEqual(["orb"]);
    expect([...enabledAtZoom(on, 7)]).toEqual(["orb"]);
    const off = new Set(["orb"]);
    expect(enabledAtZoom(off, 7)).toBe(off); // no prop category -> no copy
  });
});

describe("tooltip", () => {
  test("a wand shows its stats and spells; an always-cast is named", () => {
    const t = tooltip(S[1]);
    expect(t[0]).toBe("Wand · tier 2 (110, 100)");
    expect(t[1]).toContain("no shuffle");
    expect(t[1]).toContain("delay 0.50s");
    expect(t[1]).toContain("recharge 1.50s");
    expect(t[2]).toBe("always: BURST_2 · BOMB LIGHT_BULLET");
  });
  test("a chest folds its gold nuggets, drops the effect entity and names the rest", () => {
    const t = tooltip(S[2]).join("\n");
    expect(t).toContain("holds 2 gold nuggets, Potion of Water");
    expect(t).not.toContain("chest effect");
  });
  test("a boss lists its drops (a wand drop expands to its stats)", () => {
    const t = tooltip(S[3]).join("\n");
    expect(t).toContain("drops Worm Rain, Wand [A B C D …]");
    expect(t).toContain("4 slots");
  });
  test("a boss drop names who dropped it (the Gate Guardian's monsters) and stars the ones that depend on where the boss dies, with one explanation", () => {
    const wandDrop = { id: "wand_unshuffle_06", byPos: true, wand: { shuffle: false, perCast: 1, delay: 6, recharge: 30, mana: 90, charge: 30, capacity: 4, spells: ["A"], alwaysCast: [] } };
    const t = tooltip({ k: "boss", x: 1, y: 2, id: "boss_dragon", drops: [{ id: "spell:ORBIT_DISCS" }, wandDrop] }).join("\n");
    expect(t).toContain("drops Orbit Discs, Wand [A] (*)");
    expect(t.match(/\(\*\) generated from the position/g).length).toBe(1);
    expect(tooltip({ k: "boss", x: 1, y: 2, id: "boss_dragon", drops: [{ id: "spell:ORBIT_DISCS" }] }).join("\n")).not.toContain("(*)"); // nothing depends on the position: no note
    const g = tooltip({ k: "boss", x: 1, y: 2, id: "gate_guardian", drops: [{ id: "spell:SEA_MIMIC", from: "gate_monster_d" }, { id: "spell:GRAVITY", from: "gate_monster_a" }] }).join("\n");
    expect(g).toContain("drops Seula: Sea Mimic, Veska: Gravity");
    expect(g).toContain("3 eggs"); // its note
  });
  test("the puzzle structures are named and say what to do; the chambers' wands say where they lie", () => {
    const p = { k: "puzzle", x: 1, y: 2, id: "meditation_cube" };
    expect(itemName(p)).toBe("Meditation Cube");
    expect(tooltip(p).join("\n")).toContain("about 18 s");
    for (const id of Object.keys(PUZZLE_NAMES)) { expect(itemName({ k: "puzzle", id })).toBe(PUZZLE_NAMES[id]); expect(PUZZLE_NOTES[id].length).toBeGreaterThan(20); }
    expect(itemHint({ k: "wand", id: "wand_unshuffle_02", place: "buried_eye_chamber" })).toBe("tier 2 · no shuffle · Buried Eye cavern");
    expect(Object.keys(CHAMBER_NAMES)).toEqual(["meditation_chamber", "buried_eye_chamber", "eye_room"]);
  });
  test("the game's own perk names + descriptions (the report's perkDeck.perks) replace the humanized ids once registered; a picked perk says so", () => {
    expect(itemName({ k: "perk", id: "HEARTS_MORE_EXTRA_HP" })).toBe("Hearts More Extra Hp"); // before the report: the humanized id
    setPerkMeta({ HEARTS_MORE_EXTRA_HP: { name: "Max Health Up", desc: "Your maximum health is increased." } });
    try {
      expect(itemName({ k: "perk", id: "HEARTS_MORE_EXTRA_HP" })).toBe("Max Health Up");
      expect(itemName({ id: "perk:HEARTS_MORE_EXTRA_HP" })).toBe("Max Health Up"); // a boss / chest drop of that perk
      expect(itemName({ k: "perk", id: "SOME_OTHER_PERK" })).toBe("Some Other Perk"); // not in the table: still humanized
      const t = tooltip({ k: "perk", x: 1, y: 2, id: "HEARTS_MORE_EXTRA_HP", picked: true }).join("\n");
      expect(t).toContain("Max Health Up · perk · picked");
      expect(t).toContain("Your maximum health is increased.");
      expect(itemHint({ k: "perk", id: "HEARTS_MORE_EXTRA_HP" })).toBe("perk");
    } finally { setPerkMeta(null); }
    expect(itemName({ k: "perk", id: "HEARTS_MORE_EXTRA_HP" })).toBe("Hearts More Extra Hp");
  });
  test("a Pacifist chest is named as such and says when it appears; a utility box lists its contents like a chest", () => {
    const p = { k: "chest", x: 1, y: 2, id: "chest_random", pacifist: true, contents: [{ id: "goldnugget" }] };
    expect(itemName(p)).toBe("Pacifist Chest");
    expect(itemHint(p)).toMatch(/kill nothing/);
    expect(itemName({ id: "chest_random" })).toBe("Treasure Chest"); // a loot entry / ordinary chest is not renamed
    expect(tooltip({ k: "item", x: 1, y: 2, id: "utility_box", contents: [{ id: "spell:BOUNCE" }] }).join("\n")).toContain("holds Bounce");
  });
  test("a chest without a script says so (not 'holds nothing')", () => {
    expect(tooltip({ k: "chest", x: 0, y: 0, id: "chest_x", contents: null }).join("\n")).toContain("no on-open script");
  });
  test("NO REPETITION: no category label prefix and no doubled name word in any title (text + HTML)", async () => {
    const { tooltipHtml } = await import("../../../generator/viewer/genmap-tooltip.mjs");
    const spawns = [
      { k: "potion", x: 1, y: 1, id: "potion", materials: ["slime"] },
      { k: "potion", x: 1, y: 1, id: "powder_stash", materials: ["silver"] },
      { k: "heart", x: 1, y: 1, id: "heart" },
      { k: "chest", x: 1, y: 1, id: "chest_random" },
      { k: "boss", x: 1, y: 1, id: "boss_pit" },
      { k: "wand", x: 1, y: 1, id: "wand_level_02" },
      { k: "orb", x: 1, y: 1, id: "orb_03" },
    ];
    for (const s of spawns) {
      const tt = tooltip(s)[0], hh = tooltipHtml(s, {});
      const title = /<div class="ttl"[^>]*>(.*?)<\/div>/.exec(hh)[1];
      for (const t of [tt, title]) {
        for (const c of SPAWN_CATS) expect(t.toLowerCase()).not.toMatch(new RegExp(`^\\s*${c.label.replace(/[&/]/g, "\\$&")}\\s*:`));
      }
      expect(title).toBe(esc2(itemName(s)));
      const word = itemName(s).split(" ")[0];
      expect([...title.matchAll(new RegExp(`\\b${word}\\b`, "gi"))].length).toBe(1);
    }
    // the slime potion's title starts with its name and names Potion exactly once
    const pot = /<div class="ttl"[^>]*>(.*?)<\/div>/.exec(tooltipHtml(spawns[0], {}))[1];
    expect(pot).toMatch(/^Potion of Slime/);
    expect((pot.match(/Potion/g) ?? []).length).toBe(1);
  });
});

describe("teleporters + shops", () => {
  test("a temple wand is marked for sale (in the hint, not a FOR SALE suffix)", () => {
    expect(tooltip({ k: "wand", x: 0, y: 0, id: "wand_level_02", shop: true, wand: { shuffle: false, perCast: 1, delay: 6, recharge: 6, mana: 1, charge: 1, capacity: 1, spells: [], alwaysCast: [] } })[0]).toContain("for sale");
  });
  test("a shop item's tooltip carries its price in gold on its own line (the report's `price` = the game's own ItemCostComponent cost); the sale item says so; the wand's hint then leaves 'for sale' to that line", () => {
    const spell = { k: "spell", x: -331, y: 1395, id: "GRENADE_LARGE", fn: "spawn_all_shopitems", price: 40 };
    expect(tooltip(spell)).toEqual(["Grenade Large · holy mountain shop (-331, 1395)", "for sale: 40 gold"]);
    expect(tooltip({ ...spell, price: 20, sale: true })[1]).toBe("for sale: 20 gold (on sale: half price)");
    expect(tooltip({ ...spell, fn: "spawn_specialshop", price: 35150 })[1]).toBe("for sale: 35150 gold"); // the game's own price sprite is plain digits
    const w = { shuffle: false, perCast: 1, delay: 6, recharge: 6, mana: 1, charge: 1, capacity: 1, spells: [], alwaysCast: [] };
    const wand = tooltip({ k: "wand", x: 0, y: 0, id: "wand_level_02", shop: true, price: 580, wand: w });
    expect(wand[0]).toBe("Wand · tier 2 (0, 0)"); // no 'for sale' twice
    expect(wand[1]).toBe("for sale: 580 gold");
    expect(itemHint({ k: "wand", id: "wand_level_02", shop: true, price: 580 })).toBe("tier 2");
    // nothing priced = no price line (a spell on the floor, a wand in a chest; a NaN is not a price)
    expect(tooltip({ k: "spell", x: 5, y: 5, id: "BOMB" })).toEqual(["Bomb · spell (5, 5)"]);
    expect(priceLine({ k: "spell" })).toBeNull();
    expect(priceLine({ price: NaN })).toBeNull();
  });
  test("teleporters are always drawn, not listed in the panel; the shop rooms' markers are not a category any more (backlog g4tk: a useless legend row — the goods are the spells / wands 'for sale')", () => {
    expect(panelCats().some((c) => c.k === "teleporter")).toBe(false);
    expect(defaultEnabled().has("teleporter")).toBe(true);
    expect(SPAWN_CATS.some((c) => c.k === "shop")).toBe(false);
    expect(panelCats().some((c) => c.k === "shop")).toBe(false);
    expect(defaultEnabled().has("shop")).toBe(false);
    expect(visible([{ k: "shop", x: 1, y: 2, id: "shop_hitbox" }, { k: "orb", x: 3, y: 4, id: "orb_00" }], defaultEnabled()).map((s) => s.k)).toEqual(["orb"]); // a report's shop marker is never drawn nor hit
  });
  test("a teleporter tooltip names its destination", () => {
    expect(tooltip({ k: "teleporter", x: 1, y: 2, id: "teleport", to: [-677, 280] }).join("\n")).toContain("leads to (-677, 280)");
  });
});

describe("itemName", () => {
  test("potions and pouches name their material", () => {
    expect(itemName({ id: "potion", materials: ["slime"] })).toBe("Potion of Slime");
    expect(itemName({ id: "potion", materials: ["magic_liquid_random_polymorph"] })).toBe("Potion of Chaotic Polymorphine");
    expect(itemName({ id: "potion" })).toBe("Potion");
    expect(itemName({ id: "potion", materials: ["foo_bar"] })).toBe("Potion of Foo Bar");
    expect(itemName({ id: "powder_stash", materials: ["silver"] })).toBe("Pouch of Silver");
  });
  test("hearts and chests use the game's own names", () => {
    expect(itemName({ id: "heart" })).toBe("Extra Max HP");
    expect(itemName({ id: "heart_fullhp_temple" })).toBe("Full Health Regeneration");
    expect(itemHint({ k: "heart", id: "heart_fullhp_temple" })).toBe("Holy Mountain");
    expect(itemName({ id: "chest_random" })).toBe("Treasure Chest");
    expect(itemName({ id: "chest_light" })).toBe("Coral Chest");
    expect(itemName({ id: "chest_mimic" })).toBe("Matkija (Mimic)");
  });
  test("bosses carry their wiki nicknames; unknown boss ids humanize", () => {
    expect(itemName({ id: "boss_pit" })).toBe("Sauvojen tuntija (Connoisseur of Wands)");
    expect(itemName({ id: "boss_pyramid" })).toBe("Kolmisilmän koipi (Three-Eye's Legs)");
    expect(itemName({ id: "boss_zzz_top" })).toBe("Zzz Top");
  });
  test("the four minibosses the map was missing carry their names: Kivi, Tiny, the Deer (Tapio's vassal) and the Gate Guardian", () => {
    expect(itemName({ id: "boss_sky" })).toBe("Kivi (Stone)");
    expect(itemName({ id: "maggot_tiny" })).toBe("Limatoukka (Slime Maggot (Tiny))");
    expect(itemName({ id: "islandspirit" })).toBe("Tapion vasalli (Tapio's Vassal (the Deer))");
    expect(itemName({ id: "gate_guardian" })).toBe("Veska, Molari, Mokke & Seula (Gate Guardian)");
    expect(itemHint({ k: "boss", id: "gate_guardian" })).toMatch(/triangular gate/);
    expect(itemHint({ k: "boss", id: "boss_sky" })).toBe("no drops");
    for (const id of ["gate_guardian", "islandspirit", "maggot_tiny", "boss_sky"]) expect(BOSS_NOTES[id].length).toBeGreaterThan(20);
  });
  test("wands, orbs, portals, perk / spell spawns and loot specials", () => {
    expect(itemName({ id: "wand_good_2" })).toBe("Wand of Destruction");
    expect(itemName({ id: "orb_03" })).toBe("Orb of True Knowledge #3");
    expect(itemName({ id: "teleport_ending" })).toBe("Portal to The Laboratory");
    expect(itemName({ id: "teleport_teleroom_3" })).toBe("Portal (Teleroom 3)");
    expect(itemName({ k: "spell", id: "BOMB" })).toBe("Bomb");
    expect(itemHint({ k: "spell", id: "BOMB" })).toBe("spell");
    expect(itemHint({ k: "spell", id: "BOMB", fn: "spawn_all_shopitems" })).toBe("holy mountain shop");
    expect(itemHint({ k: "spell", id: "BOMB", fn: "spawn_shopitem" })).toBe("shop");
    expect(itemHint({ k: "spell", id: "RECHARGE", place: "eye_room", fn: "spawn_items" })).toBe("Eye Room");
    expect(itemName({ id: "perk" })).toBe("Perk");
    expect(itemName({ id: "spell:WORM_RAIN" })).toBe("Worm Rain");
    expect(itemName({ id: "wandstone" })).toBe("Sauvan Ydin");
    expect(itemName({ id: "goldnugget_200" })).toBe("Gold Nugget");
  });
  test("eggs use the game's own names; an unnamed egg id humanizes", () => {
    expect(itemName({ id: "egg_fire" })).toBe("Toasty egg");
    expect(itemName({ id: "egg_worm" })).toBe("Wiggling egg");
    expect(itemName({ id: "egg_purple" })).toBe("Chilly egg");
    expect(itemName({ id: "egg_slime" })).toBe("Slimy egg");
    expect(itemName({ id: "egg_hollow" })).toBe("Hollow egg");
    expect(itemName({ id: "egg_monster" })).toBe("Egg Monster"); // the game shows it as plain "Egg"
    expect(itemName({ id: "egg_zzz" })).toBe("Egg Zzz");
  });
  test("the stones use the game's own names (Ukkoskivi & friends); unknown ids humanize", () => {
    expect(itemName({ id: "thunderstone" })).toBe("Ukkoskivi");
    expect(itemName({ id: "brimstone" })).toBe("Kiuaskivi");
    expect(itemName({ id: "waterstone" })).toBe("Vuoksikivi");
    expect(itemName({ id: "stonestone" })).toBe("Tannerkivi");
    expect(itemName({ id: "musicstone" })).toBe("Kuulokivi");
    expect(itemName({ id: "beamstone" })).toBe("Sädekivi");
    expect(itemName({ id: "poopstone" })).toBe("Kakkakikkare");
    expect(itemName({ id: "zzzstone" })).toBe("Zzzstone");
  });
  test("a stone spawn carries its entity's own sprite", () => {
    expect(spawnIconPath({ k: "stone", id: "thunderstone" })).toBe("items_gfx/smallgem_03.png"); // the game's own image_file
    expect(spawnIconPath({ k: "stone", id: "poopstone" })).toBe("items_gfx/kakke.png");
    expect(spawnIconPath({ k: "stone", id: "brimstone" })).toBe("items_gfx/brimstone.png");
  });
  test("the props use clear display names (the game gives props no UI names) and their own sprites", () => {
    expect(itemName({ id: "physics_barrel_oil" })).toBe("Oil barrel");
    expect(itemName({ id: "physics_box_explosive" })).toBe("Explosive box");
    expect(itemName({ id: "forcefield_generator" })).toBe("Forcefield generator");
    expect(itemName({ id: "physics_zzz" })).toBe("Physics Zzz"); // an unlisted prop id humanizes
    expect(spawnIconPath({ k: "prop", id: "physics_barrel_oil" })).toBe("props_gfx/barrel_unstable.png"); // the game's own image_file
    expect(spawnIconPath({ k: "prop", id: "physics_box_explosive" })).toBe("props_gfx/tnt.png");
    expect(spawnIconPath({ k: "prop", id: "physics_seamine" })).toBe("props_gfx/seamine.png");
  });
  test("the runestones + the wandstone are stones with the game's own names and sprites", () => {
    expect(itemName({ id: "runestone_fireball" })).toBe("Runestone of fire");
    expect(itemName({ id: "runestone_laser" })).toBe("Runestone of light");
    expect(itemName({ id: "runestone_metal" })).toBe("Runestone of Metal");
    expect(spawnIconPath({ k: "stone", id: "runestone_fireball" })).toBe("items_gfx/runestones/runestone_fireball.png");
    expect(spawnIconPath({ k: "stone", id: "wandstone" })).toBe("items_gfx/goldnugget_01.png");
  });
  test("the essences use the game's names (essence_laser = Earth, essence_alcohol = Spirits) and their own sprites", () => {
    expect(itemName({ id: "essence_fire" })).toBe("Essence of Fire");
    expect(itemName({ id: "essence_water" })).toBe("Essence of Water");
    expect(itemName({ id: "essence_air" })).toBe("Essence of Air");
    expect(itemName({ id: "essence_laser" })).toBe("Essence of Earth");
    expect(itemName({ id: "essence_alcohol" })).toBe("Essence of Spirits");
    expect(spawnIconPath({ k: "essence", id: "essence_laser" })).toBe("items_gfx/essences/essence_laser.png");
    expect(catOf("essence").label).toBe("Essences");
  });
  test("curios + books: the game's names; sprites where a plain png exists, the category glyph otherwise", () => {
    expect(itemName({ id: "evil_eye" })).toBe("Paha Silm\u00e4");
    expect(itemName({ id: "greed_curse" })).toBe("Eternal Wealth");
    expect(itemName({ id: "flute" })).toBe("Huilu");
    expect(spawnIconPath({ k: "item", id: "gourd" })).toBe("items_gfx/gourd.png");
    expect(spawnIconPath({ k: "item", id: "zzz" })).toBeNull();
    expect(itemName({ id: "book_00" })).toBe("Emerald Tablet - volume I");
    expect(itemName({ id: "book_essences" })).toBe("Tome of Essences");
    expect(spawnIconPath({ k: "book", id: "book_03" })).toBe("items_gfx/emerald_tablet.png");
    expect(spawnIconPath({ k: "book", id: "book_hint" })).toBe("items_gfx/book_small.png");
  });
  test("a perk's icon is its ui_icon file: the nine perks whose file is not the lower-cased id are mapped (Moon Radar -> radar_moon)", () => {
    expect(perkIconPath("MOON_RADAR")).toBe("ui_gfx/perk_icons/radar_moon.png");
    expect(perkIconPath("perk:FOOD_CLOCK")).toBe("ui_gfx/perk_icons/mystery_eggplant.png");
    expect(perkIconPath("EXTRA_HP")).toBe("ui_gfx/perk_icons/extra_hp.png");
  });
  test("a Leggy chest's tooltip says what it really is (its death drops the Leggy Feet perk), not 'no on-open script'", () => {
    const t = tooltip({ k: "chest", x: 1, y: 2, id: "chest_leggy", contents: null });
    expect(t.join("\n")).toMatch(/Leggy Feet/);
    expect(t.join("\n")).not.toMatch(/no on-open script/);
    expect(tooltip({ k: "chest", x: 1, y: 2, id: "chest_random", contents: null }).join("\n")).toMatch(/no on-open script/);
  });
  test("an egg spawn carries its entity's own sprite; other kinds keep theirs", () => {
    expect(spawnIconPath({ k: "egg", id: "egg_fire" })).toBe("items_gfx/egg_red.png"); // egg_fire reuses egg_red's sprite
    expect(spawnIconPath({ k: "egg", id: "egg_hollow" })).toBe("items_gfx/egg_slime.png");
    expect(spawnIconPath({ k: "egg", id: "egg_monster" })).toBe("items_gfx/egg.png");
    expect(spawnIconPath({ k: "egg", id: "egg_unknown" })).toBe("items_gfx/egg.png");
    expect(spawnIconPath({ k: "perk", id: "EXTRA_HP" })).toBe("ui_gfx/perk_icons/extra_hp.png");
    expect(spawnIconPath({ k: "potion", id: "potion" })).toBe("items_gfx/potion.png");
  });
  test("titleCase + humanize keep diacritics", () => {
    expect(titleCase("chaotic polymorphine")).toBe("Chaotic Polymorphine");
    expect(titleCase("mämmi")).toBe("Mämmi");
    expect(humanize("SAVING_GRACE")).toBe("Saving Grace");
    expect(humanize("teleport_bunker_back")).toBe("Bunker Back");
  });
});

describe("itemHint", () => {
  test("wand tiers, better / no shuffle / for sale", () => {
    expect(itemHint({ k: "wand", id: "wand_level_05_better" })).toBe("tier 5 · better");
    expect(itemHint({ k: "wand", id: "wand_unshuffle_03" })).toBe("tier 3 · no shuffle");
    expect(itemHint({ k: "wand", id: "wand_level_02", shop: true })).toBe("tier 2 · for sale");
    expect(itemHint({ k: "wand", id: "wand_vihta", shop: true })).toBe("for sale");
  });
  test("a plain heart has no hint; a multi-material potion names the rest", () => {
    expect(itemHint({ k: "heart", id: "heart" })).toBeNull();
    expect(itemHint({ k: "heart", id: "heart_evil" })).toBeNull();
    expect(itemHint({ k: "potion", id: "potion", materials: ["slime", "water"] })).toBe("also Water");
    expect(itemHint({ k: "boss", id: "boss_sky_phase2_marker" })).toBe("phase 2 marker");
    expect(itemHint({ k: "perk", id: "SAVING_GRACE" })).toBe("perk");
  });
});

// DATA-BACKED: the names above are the game's own (data/translations/common.csv + materials.xml)
const CSV = [dataDir && path.join(dataDir, "translations/common.csv"), findNoitaInstallDir() && path.join(findNoitaInstallDir(), "data/translations/common.csv")].filter(Boolean).find((p) => fs.existsSync(p));

describe.skipIf(!CSV || !dataDir)("game-data names", () => {
  const en = {};
  for (const line of fs.readFileSync(CSV, "utf8").split("\n")) {
    const m = /^([^,]+),("?)(.*?)\2,/.exec(line);
    if (m && m[1] !== "current_language") en[m[1]] = m[3];
  }
  const uiNames = {};
  const xml = fs.readFileSync(path.join(dataDir, "materials.xml"), "utf8");
  for (const m of xml.matchAll(/<(CellData|CellDataChild|Cell)\b[^>]*>/g)) {
    const nm = /name="([^"]+)"/.exec(m[0]), un = /ui_name="([^"]+)"/.exec(m[0]);
    if (nm && un) uiNames[nm[1]] ??= un[1].replace(/^\$/, "");
  }
  test("MATERIAL_NAMES matches the game's translations", () => {
    for (const [m, name] of Object.entries(MATERIAL_NAMES)) {
      expect(uiNames[m], `material ${m} has a ui_name in materials.xml`).toBeTruthy();
      expect(name.toLowerCase()).toBe(en[uiNames[m]].toLowerCase());
    }
  });
  test("chest + heart names match the game's translations", () => {
    expect(en.item_chest_treasure.toLowerCase()).toBe("treasure chest");
    expect(en.item_chest_light.toLowerCase()).toBe("coral chest");
    expect(en.item_chest_dark.toLowerCase()).toBe("dark chest");
    expect(en.item_heart.toLowerCase()).toBe("extra max hp");
    expect(en.item_heart_fullhp.toLowerCase()).toBe("full health regeneration");
  });
  test("the spell refresher: its name + description are the game's own, its icon the entity's own sprite's first 20x20 frame, and the panel lists it", () => {
    expect(itemName({ k: "refresher", id: "spell_refresh" }).toLowerCase()).toBe(en.item_spell_refresh.toLowerCase()); // "Spell refresher"
    expect(itemHint({ k: "refresher", id: "spell_refresh" }).toLowerCase()).toBe(en.itemdesc_spell_refresh.toLowerCase()); // "All spells refreshed"
    const entity = fs.readFileSync(path.join(dataDir, "entities/items/pickup/spell_refresh.xml"), "utf8");
    expect(entity).toMatch(/item_name="\$item_spell_refresh"/);
    const sheet = /image_file="data\/(items_gfx\/[^"]+)"/.exec(entity)[1]; // spell_refresh.xml
    const sprite = fs.readFileSync(path.join(dataDir, sheet), "utf8");
    expect(/filename="data\/(items_gfx\/[^"]+)"/.exec(sprite)[1]).toBe(spawnIconPath({ k: "refresher", id: "spell_refresh" }));
    const anim = /<RectAnimation[^>]*>/.exec(sprite)[0], num = (k) => Number(new RegExp(`\\b${k}="(\\d+)"`).exec(anim)[1]);
    expect([num("pos_x"), num("pos_y"), num("frame_width"), num("frame_height")]).toEqual(spawnIconFrame({ k: "refresher", id: "spell_refresh" }));
    expect(panelCats().some((c) => c.k === "refresher" && c.label === "Spell refreshers")).toBe(true);
  });
  test("boss real names match the game's translations", () => {
    for (const [id, [real]] of Object.entries(BOSS_NAMES)) {
      const key = `animal_${id}`;
      if (en[key] != null) expect(real.toLowerCase()).toBe(en[key].toLowerCase());
    }
  });
  test("egg names match the game's translations; the icons are each entity's own image_file", () => {
    for (const [id, name] of Object.entries(EGG_NAMES)) {
      expect(en[`item_egg_${id.replace(/^egg_/, "")}`]?.toLowerCase(), `item_egg_${id.replace(/^egg_/, "")} in common.csv`).toBe(name.toLowerCase());
      const xml = fs.readFileSync(path.join(dataDir, `entities/items/pickup/${id}.xml`), "utf8");
      expect(/image_file="data\/items_gfx\/([^"]+)"/.exec(xml)[1]).toBe(EGG_ICONS[id]);
    }
  });
  test("stone names match the game's translations; the icons are each entity's own image_file", () => {
    for (const [id, name] of Object.entries(STONE_NAMES)) {
      const key = { poopstone: "item_kakka", beamstone: "item_mega_beam_stone" }[id] ?? `item_${id}`;
      expect(en[key]?.toLowerCase(), `${key} in common.csv`).toBe(name.toLowerCase());
      const rel = /^runestone_/.test(id) ? `runestones/${id}` : id;
      const xml = fs.readFileSync(path.join(dataDir, `entities/items/pickup/${rel}.xml`), "utf8");
      expect(/image_file="data\/items_gfx\/([^"]+)"/.exec(xml)[1]).toBe(STONE_ICONS[id]);
    }
  });
  // the entity's own name key ($item_name / $ui name) and sprite, resolved against the translations; an animation xml
  // (kantele.xml, flute.xml) resolves to the png its Sprite names
  const ownName = (xml) => (/item_name="\$([^"]+)"/.exec(xml) ?? /\bname="\$([^"]+)"/.exec(xml))?.[1];
  const ownSprite = (xml, fallback = null) => {
    const img = /image_file="data\/items_gfx\/([^"]+)"/.exec(xml)?.[1];
    if (!img) return fallback;
    if (!img.endsWith(".xml")) return img;
    return /filename="data\/items_gfx\/([^"]+)"/.exec(fs.readFileSync(path.join(dataDir, `items_gfx/${img}`), "utf8"))[1];
  };
  const read = (rel) => fs.readFileSync(path.join(dataDir, `entities/${rel}.xml`), "utf8");
  test("heart sprites are each pickup entity's own image_file, and draw as the sheet's first 20x20 frame (the RectAnimation of the sprite xml)", () => {
    for (const [id, file] of Object.entries(HEART_ICONS)) {
      const xml = read(`items/pickup/${id === "heart_fullhp_temple" ? "heart_fullhp" : id}`); // the temple heart is a <Base> of heart_fullhp
      expect(ownSprite(xml), id).toBe(file);
      expect(spawnIconPath({ k: "heart", id })).toBe(`items_gfx/${file}`);
      const sprite = fs.readFileSync(path.join(dataDir, `items_gfx/${file.replace(/\.png$/, ".xml")}`), "utf8");
      const anim = /<RectAnimation[^>]*>/.exec(sprite)[0], num = (k) => Number(new RegExp(`\\b${k}="(\\d+)"`).exec(anim)[1]);
      expect([num("pos_x"), num("pos_y"), num("frame_width"), num("frame_height")], id).toEqual(spawnIconFrame({ k: "heart", id }));
    }
  });
  test("essence names + sprites are each entity's own (the ids are the old internal names)", () => {
    for (const [id, name] of Object.entries(ESSENCE_NAMES)) {
      const xml = read(`items/pickup/${id}`);
      expect(en[ownName(xml)]?.toLowerCase(), ownName(xml)).toBe(name.toLowerCase());
      expect(ownSprite(xml)).toBe(ESSENCE_ICONS[id]);
    }
  });
  test("curio names + sprites are each entity's own", () => {
    for (const [id, name] of Object.entries(ITEM_NAMES)) {
      const xml = read(/^(kantele|flute|leukaluu_kantele)$/.test(id) ? `items/${id}` : `items/pickup/${id}`);
      expect(en[ownName(xml)]?.toLowerCase(), ownName(xml)).toBe(name.toLowerCase());
      expect(ownSprite(xml)).toBe(ITEM_ICONS[id]);
    }
  });
  test("book names + sprites are each entity's own (a tablet without its own sprite inherits base_book's)", () => {
    const base = ownSprite(read("items/books/base_book"));
    for (const [id, name] of Object.entries(BOOK_NAMES)) {
      const xml = read(`items/books/${id}`);
      expect(en[ownName(xml)]?.trim().toLowerCase(), ownName(xml)).toBe(name.toLowerCase());
      expect(ownSprite(xml, base)).toBe(BOOK_ICONS[id]);
    }
  });
  test("PERK_ICON_FILES lists exactly the perks whose ui_icon is not the lower-cased id", () => {
    const lua = fs.readFileSync(path.join(dataDir, "scripts/perks/perk_list.lua"), "utf8");
    const ids = [...lua.matchAll(/^\t\tid\s*=\s*"([A-Z0-9_]+)"/gm)];
    const got = {};
    ids.forEach((m, i) => {
      const icon = /ui_icon\s*=\s*"data\/ui_gfx\/perk_icons\/([^"]+)\.png"/.exec(lua.slice(m.index, ids[i + 1]?.index ?? lua.length))?.[1];
      if (icon && icon !== m[1].toLowerCase()) got[m[1].toLowerCase()] = icon;
    });
    expect(PERK_ICON_FILES).toEqual(got);
  });
  test("prop icons are each entity's own image_file (props_gfx is on the viewer's asset whitelist)", () => {
    const D = dataDir;
    for (const [id, icon] of Object.entries(PROP_ICONS)) {
      const xml = fs.readFileSync(path.join(D, `entities/props/${id}.xml`), "utf8");
      expect(/image_file="data\/props_gfx\/([^"]+)"/.exec(xml)[1], `${id}.xml image_file`).toBe(icon);
      expect(fs.existsSync(path.join(D, "props_gfx", icon)), `${icon} exists`).toBe(true);
    }
  });
});

// local esc for the no-repetition law (imports the real one where possible)
import { esc as esc2 } from "../../../generator/viewer/genmap-tooltip.mjs";

describe("describeSpawnLoad (the panel's progress line)", () => {
  test("none / queued / building / ready", () => {
    expect(describeSpawnLoad(null)).toEqual({ text: "starting…", pct: 0 });
    expect(describeSpawnLoad({ state: "none" })).toEqual({ text: "starting…", pct: 0 });
    expect(describeSpawnLoad({ state: "queued" })).toEqual({ text: "waiting for the generator…", pct: 0 });
    expect(describeSpawnLoad({ state: "ready", frac: 1 })).toEqual({ text: "loading wands / items…", pct: 100 });
    expect(describeSpawnLoad({ state: "building", label: "running the biome scripts", frac: 0.4178, elapsed: 8.6 })).toEqual({ text: "running the biome scripts · 42 % · 8 s", pct: 42 });
  });
  test("building never reads 100 % (the report is not delivered yet) nor a negative / missing fraction; no elapsed under 1 s", () => {
    expect(describeSpawnLoad({ state: "building", label: "x", frac: 1, elapsed: 0.2 })).toEqual({ text: "x · 99 %", pct: 99 });
    expect(describeSpawnLoad({ state: "building", frac: -3, elapsed: 0 })).toEqual({ text: "building · 0 %", pct: 0 });
    expect(describeSpawnLoad({ state: "building" }).pct).toBe(0);
  });
});

describe("the forge, the shops and the sprites of wands / flasks / hearts (ported from the pre-restructure branch dsh/thread-22f634)", () => {
  test("the forge is a category, listed in the panel, with a colour + glyph", () => {
    expect(catOf("forge")).toBeTruthy();
    expect(panelCats().some((c) => c.k === "forge")).toBe(true);
    expect(catOf("forge").glyph).toBe("⚒");
  });
  test("a wand shows its own sprite (the report carries wand.sprite); a wand without one keeps the glyph", () => {
    expect(spawnIconPath({ k: "wand", id: "w", wand: { sprite: "items_gfx/wands/wand_0324.png" } })).toBe("items_gfx/wands/wand_0324.png");
    expect(spawnIconPath({ k: "wand", id: "w" })).toBeNull();
    expect(spawnIconPath({ k: "wand", id: "w", wand: { sprite: null } })).toBeNull();
  });
  test("flasks, pouches, hearts and the forge have in-game sprites", () => {
    expect(spawnIconPath({ k: "potion", id: "potion" })).toBe("items_gfx/potion.png");
    expect(spawnIconPath({ k: "potion", id: "powder_stash" })).toBe("items_gfx/powder_stash.png");
    expect(spawnIconPath({ k: "heart", id: "heart" })).toBe("items_gfx/heart_extrahp.png"); // Extra Max HP: the heart with the +
    expect(spawnIconPath({ k: "heart", id: "heart_evil" })).toBe("items_gfx/heart_extrahp_evil.png");
    expect(spawnIconPath({ k: "heart", id: "heart_fullhp_temple" })).toBe("items_gfx/heart.png"); // Full Health Regeneration: the plain heart
    expect(spawnIconPath({ k: "heart", id: "heart_unknown" })).toBe("items_gfx/heart_extrahp.png");
    expect(spawnIconFrame({ k: "heart", id: "heart" })).toEqual([0, 0, 20, 20]); // not the whole 80x20 animation sheet
    expect(spawnIconFrame({ k: "orb", id: "orb_00" })).toEqual([0, 0, 40, 50]);
    expect(spawnIconFrame({ k: "perk", id: "EXTRA_HP" })).toBeNull();
    expect(spawnIconPath({ k: "forge", id: "forge_item_check" })).toBe("items_gfx/broken_wand.png");
  });
  test("every sprite path the overlay can ask for is inside the whitelist of the asset route (items / ui / buildings / props _gfx)", () => {
    const allowed = /^(ui_gfx|items_gfx|buildings_gfx|props_gfx)\/[\w/.-]+\.(png|xml)$/;
    for (const s of [{ k: "potion", id: "potion" }, { k: "potion", id: "powder_stash" }, { k: "heart", id: "heart" }, { k: "forge", id: "forge_item_check" }, { k: "wand", id: "w", wand: { sprite: "items_gfx/wands/wand_0001.png" } }]) expect(spawnIconPath(s)).toMatch(allowed);
  });
  test("the forge spawn is named and explains itself in its tooltip", () => {
    expect(itemName({ k: "forge", id: "forge_item_check" })).toBe("The Forge");
    expect(tooltip({ k: "forge", x: 7, y: 9, id: "forge_item_check" })[0]).toBe("The Forge · throw a broken wand in for a better wand (7, 9)");
  });
  test("icons grow with the zoom, are never tiny nor huge", () => {
    expect(iconSize(0.01)).toBe(20);
    expect(iconSize(4)).toBeGreaterThan(iconSize(0.5));
    expect(iconSize(1000)).toBe(44);
    for (const s of [0.05, 0.25, 0.5, 1, 2, 4, 8]) expect(Number.isInteger(iconSize(s))).toBe(true);
  });
});
