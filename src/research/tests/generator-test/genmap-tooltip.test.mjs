// The spawn tooltips as game-style HTML (src/generator/viewer/genmap-tooltip.mjs). METER-CLASS: E1 (laws).
import { describe, test, expect } from "vitest";
import { wandHtml, tooltipHtml, spellSlot, esc, TOOLTIP_CSS } from "../../../generator/viewer/genmap-tooltip.mjs";
import { setPerkMeta } from "../../../generator/viewer/genmap-spawns.mjs";
import { parseSpellMeta, loadSpellMeta, readAsset } from "../../../generator/server/ui-assets.mjs";
import { dataDir, hasNoitaData } from "../helpers/data.mjs";

const meta = { BOMB: { icon: "ui_gfx/gun_actions/bomb.png", frame: "projectile", name: "Bomb" }, BURST_2: { icon: "ui_gfx/gun_actions/burst_2.png", frame: "draw_many", name: "Burst" } };
const wand = { shuffle: false, perCast: 2, delay: 30, recharge: 90, mana: 200, charge: 40, capacity: 4, spread: 0, sprite: "items_gfx/machinegun.xml", spells: ["BOMB"], alwaysCast: ["BURST_2"] };

describe("wandHtml", () => {
  test("stat rows in game units (frames -> seconds), sprite, always-cast marked, free slots drawn", () => {
    const h = wandHtml(wand, meta);
    expect(h).toContain("0.50 s");
    expect(h).toContain("1.50 s");
    expect(h).toContain("/gen/asset/items_gfx/machinegun.xml");
    expect(h).toContain('class="sp ac"');
    expect((h.match(/sp empty/g) ?? []).length).toBe(3); // capacity 4, 1 filled
    expect(h).not.toContain("Spread"); // 0 spread hidden
  });
  test("0 spells, capacity 0 and no sprite do not break it", () => {
    expect(() => wandHtml({ ...wand, spells: [], alwaysCast: [], capacity: 0, sprite: null }, meta)).not.toThrow();
  });
  test("the always-cast slot carries the game's own badge (b:ppgr: a plain slot read as 'not displayed')", () => {
    const h = wandHtml(wand, meta);
    expect(h).toContain('class="acbadge"');
    expect(h).toContain("ui_gfx/perk_icons/always_cast.png");
    expect(h.match(/acbadge/g).length).toBe(1); // exactly the always-cast slot wears it
  });
});

describe("tooltipHtml", () => {
  test("chest: gold collapses, wand loot gets a full panel; text is escaped", () => {
    const h = tooltipHtml({ k: "chest", x: 1, y: 2, id: "chest_<b>", contents: [{ id: "goldnugget" }, { id: "goldnugget" }, { id: "wand_x", wand }] }, meta);
    expect(h).toContain("2 gold nuggets");
    expect(h).toContain('class="wand"');
    expect(h).not.toContain("chest_<b>");
    expect(esc("<&>")).toBe("&lt;&amp;&gt;");
  });
  test("boss drops: a position-dependent wand carries a star and the note once; the Gate Guardian's cards name their monster; boss notes explain the triggers", () => {
    const h = tooltipHtml({ k: "boss", x: 1, y: 2, id: "boss_dragon", drops: [{ id: "spell:BOMB" }, { id: "wand_unshuffle_06", byPos: true, wand }] }, meta);
    expect(h).toContain('class="bypos"');
    expect(h.match(/class="bypos"/g).length).toBe(1);
    expect(h.match(/bynote/g).length).toBe(1);
    expect(tooltipHtml({ k: "boss", x: 1, y: 2, id: "boss_dragon", drops: [{ id: "spell:BOMB" }] }, meta)).not.toContain("bypos");
    const g = tooltipHtml({ k: "boss", x: 1, y: 2, id: "gate_guardian", drops: [{ id: "spell:BOMB", from: "gate_monster_b" }, { id: "spell:BURST_2", from: "gate_monster_c" }] }, meta);
    expect(g).toContain("Molari: ");
    expect(g).toContain("Mokke: ");
    expect(g).toContain("3 eggs");
    expect(tooltipHtml({ k: "boss", x: 1, y: 2, id: "maggot_tiny", drops: [] }, meta)).toContain("220 px");
  });
  test("a Pacifist chest's title; a utility box shows its contents", () => {
    expect(tooltipHtml({ k: "chest", x: 1, y: 2, id: "chest_random", pacifist: true, contents: [{ id: "goldnugget" }] }, meta)).toContain("Pacifist Chest");
    expect(tooltipHtml({ k: "item", x: 1, y: 2, id: "utility_box", contents: [{ id: "spell:BOMB" }] }, meta)).toContain("Contents");
  });
  test("a perk's tooltip carries the game's description once the report registered it (escaped)", () => {
    setPerkMeta({ BOUNCE: { name: "Bouncy <Shots>", desc: "Projectiles bounce & bounce." } });
    try {
      const h = tooltipHtml({ k: "perk", x: 1, y: 2, id: "BOUNCE" }, meta);
      expect(h).toContain("Bouncy &lt;Shots&gt;");
      expect(h).toContain("Projectiles bounce &amp; bounce.");
    } finally { setPerkMeta(null); }
    expect(tooltipHtml({ k: "perk", x: 1, y: 2, id: "BOUNCE" }, meta)).not.toContain("bounce &amp;");
  });
  test("unknown spell id -> a text slot", () => expect(spellSlot("ZZZ", meta)).toContain("unk"));
  test("a spell's tooltip names use the game's own name, not the humanized id (b:y425)", () => {
    // a spell spawn's title
    expect(tooltipHtml({ k: "spell", x: 1, y: 2, id: "BOMB" }, meta)).toContain(">Bomb</div>");
    expect(tooltipHtml({ k: "spell", x: 1, y: 2, id: "CLUSTERMOD" }, { CLUSTERMOD: { name: "Clusterbolt" } })).toContain(">Clusterbolt</div>");
    // no meta name -> the humanized id fallback still works
    expect(tooltipHtml({ k: "spell", x: 1, y: 2, id: "CLUSTERMOD" }, {})).toContain(">Clustermod</div>");
    // a spell slot's hover title
    expect(spellSlot("BOMB", meta)).toContain('title="Bomb"');
    // a loot spell card names the game's name
    expect(tooltipHtml({ k: "chest", x: 1, y: 2, id: "chest_x", contents: [{ id: "spell:BOMB" }] }, meta)).toContain(" Bomb</div>");
  });
  test("title = the item name + hint, no category prefix; a boss wand drop names the Wand above its panel", () => {
    const h = tooltipHtml({ k: "boss", x: 1, y: 2, id: "boss_pit", drops: [{ id: "wand_good_2", wand }] }, meta);
    expect(h).toContain('class="ttl" style="color:#ff4d4d">Sauvojen tuntija (Connoisseur of Wands)</div>');
    expect(h).toContain('<div class="iname">Wand of Destruction</div>');
    expect(h).toContain('class="wand"');
  });
  test("a chest names its loot under Contents (hearts, potions); a wand card gets the iname line", () => {
    const h = tooltipHtml({ k: "chest", x: 1, y: 2, id: "chest_random", contents: [{ id: "heart" }, { id: "potion", materials: ["water"] }, { id: "wand_x", wand }] }, meta);
    expect(h).toContain('<div class="sec">Contents</div>');
    expect(h).toContain("Extra Max HP");
    expect(h).toContain("Potion of Water");
    expect(h).toContain('<div class="iname">Wand</div>');
  });
  test("a tiered wand drop carries its tier hint on the name line (loot has no k)", () => {
    const h = tooltipHtml({ k: "boss", x: 1, y: 2, id: "boss_pit", drops: [{ id: "wand_unshuffle_05", wand }, { id: "wand_level_06_better", wand }] }, meta);
    expect(h).toContain('<div class="iname">Wand <span class="dim">· tier 5 · no shuffle</span></div>');
    expect(h).toContain('<div class="iname">Wand <span class="dim">· tier 6 · better</span></div>');
  });
  test("a slime potion spawn: the name says the material; no 'contains ...' line", () => {
    const h = tooltipHtml({ k: "potion", x: 1, y: 2, id: "potion", materials: ["slime"] }, meta);
    expect(h).toContain("Potion of Slime");
    expect(h).not.toContain("contains slime");
  });
  test("a shop item's price is its own gold line under the title (a priced wand drops 'for sale' from the hint); the sale item is marked; an unpriced spawn has none", () => {
    const spell = tooltipHtml({ k: "spell", x: -331, y: 1395, id: "BOMB", fn: "spawn_all_shopitems", price: 40 }, meta);
    expect(spell).toContain('<div class="price">for sale: 40 gold</div>');
    expect(spell.indexOf('class="price"')).toBeGreaterThan(spell.indexOf('class="pos"')); // right under the title / position line
    expect(tooltipHtml({ k: "spell", x: 1, y: 2, id: "BOMB", fn: "spawn_shopitem", price: 25, sale: true }, meta)).toContain("for sale: 25 gold (on sale: half price)");
    const w = tooltipHtml({ k: "wand", x: 1, y: 2, id: "wand_level_02", shop: true, price: 580, wand }, meta);
    expect(w).toContain("for sale: 580 gold");
    expect(w.match(/for sale/g).length).toBe(1);
    expect(w.indexOf('class="price"')).toBeLessThan(w.indexOf('class="wand"')); // before the wand panel
    expect(tooltipHtml({ k: "spell", x: 1, y: 2, id: "BOMB" }, meta)).not.toContain("price");
    expect(TOOLTIP_CSS).toContain(".price{");
  });
  test("a shop wand's for-sale flag rides the hint, not a separate <i>", () => {
    const h = tooltipHtml({ k: "wand", x: 1, y: 2, id: "wand_level_02", shop: true }, meta);
    expect(h).toContain("for sale");
    expect(h).not.toContain("<i>");
  });
});

describe("ui-assets", () => {
  test("parseSpellMeta reads icon + type frame; readAsset refuses traversal / non-ui paths", () => {
    const m = parseSpellMeta('\t{\n\t\tid = "BOMB",\n\t\tname = "$action_bomb",\n\t\tsprite = "data/ui_gfx/gun_actions/bomb.png",\n\t\ttype = ACTION_TYPE_PROJECTILE,\n\t},\n');
    expect(m.BOMB).toEqual({ icon: "ui_gfx/gun_actions/bomb.png", frame: "projectile", key: "action_bomb", name: null });
    expect(readAsset("/tmp", "../etc/passwd")).toBeNull();
    expect(readAsset("/tmp", "scripts/gun/gun_actions.lua")).toBeNull();
  });
  test.skipIf(!hasNoitaData)("loadSpellMeta resolves the game's own spell names from common.csv (b:y425)", () => {
    const meta = loadSpellMeta(dataDir);
    expect(meta.CLUSTERMOD.name).toBe("Clusterbolt"); // the humanized id said "Clustermod"
    expect(meta.BOUNCE_SPARK.name).toBe("Bubbly bounce");
    expect(meta.CHAOS_POLYMORPH_FIELD.name).toBe("Circle of unstable metamorphosis");
    expect(meta.SPELLS_TO_POWER.name).toBe("Spells to Power");
    expect(meta.BOMB.name).toBe("Bomb");
  });
});
