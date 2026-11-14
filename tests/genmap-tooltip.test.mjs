// The spawn tooltips as game-style HTML (src/genmap-tooltip.mjs). METER-CLASS: E1 (laws).
import { describe, test, expect } from "vitest";
import { wandHtml, tooltipHtml, spellSlot, esc } from "../src/genmap-tooltip.mjs";
import { parseSpellMeta, readAsset } from "../mapgen/server/ui-assets.mjs";

const meta = { BOMB: { icon: "ui_gfx/gun_actions/bomb.png", frame: "projectile" }, BURST_2: { icon: "ui_gfx/gun_actions/burst_2.png", frame: "draw_many" } };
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
});

describe("tooltipHtml", () => {
  test("chest: gold collapses, wand loot gets a full panel; text is escaped", () => {
    const h = tooltipHtml({ k: "chest", x: 1, y: 2, id: "chest_<b>", contents: [{ id: "goldnugget" }, { id: "goldnugget" }, { id: "wand_x", wand }] }, meta);
    expect(h).toContain("2 gold nuggets");
    expect(h).toContain('class="wand"');
    expect(h).not.toContain("chest_<b>");
    expect(esc("<&>")).toBe("&lt;&amp;&gt;");
  });
  test("unknown spell id -> a text slot", () => expect(spellSlot("ZZZ", meta)).toContain("unk"));
});

describe("ui-assets", () => {
  test("parseSpellMeta reads icon + type frame; readAsset refuses traversal / non-ui paths", () => {
    const m = parseSpellMeta('\t{\n\t\tid = "BOMB",\n\t\tsprite = "data/ui_gfx/gun_actions/bomb.png",\n\t\ttype = ACTION_TYPE_PROJECTILE,\n\t},\n');
    expect(m.BOMB).toEqual({ icon: "ui_gfx/gun_actions/bomb.png", frame: "projectile" });
    expect(readAsset("/tmp", "../etc/passwd")).toBeNull();
    expect(readAsset("/tmp", "scripts/gun/gun_actions.lua")).toBeNull();
  });
});
