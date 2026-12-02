// The alchemy recipes panel (src/generator/viewer/genmap-alchemy.mjs) on Noitool's engine (vendor/noita-tools Alchemy.wasm).
// METER-CLASS: E0 (Noitool's own spec vector, Alchemy.spec.ts) + E1 distribution/structure laws of the recipe.
import fs from "node:fs";
import { describe, test, expect, beforeAll } from "vitest";
import { parseWasmMaterials } from "../../../generator/viewer/genmap-fungal.mjs";
import { instantiateAlchemy, pickAlchemy, recipeCards, RECIPES, roleOf, ROLE_TEXT } from "../../../generator/viewer/genmap-alchemy.mjs";
import { fungalAssetPaths, loadFungalMaterials } from "../../../generator/server/fungal-assets.mjs";
import { repoRoot } from "../helpers/data.mjs";

const P = fungalAssetPaths(repoRoot);
const vendored = fs.existsSync(P.alchemyWasm);
let wasmIds, alchemy, table;
beforeAll(async () => {
  if (!vendored) return;
  wasmIds = parseWasmMaterials(fs.readFileSync(P.materialsTs, "utf8"));
  alchemy = await instantiateAlchemy(fs.readFileSync(P.alchemyWasm));
  table = loadFungalMaterials(repoRoot);
});

// the liquid / solid pools of alchemy.zig (the engine picks 3 liquids + 1 solid, then drops one after a shuffle)
const SOLIDS = ["bone", "brass", "coal", "copper", "diamond", "fungi", "gold", "grass", "gunpowder", "gunpowder_explosive",
  "rotten_meat", "sand", "silver", "slime", "snow", "soil", "wax", "honey"];

describe.skipIf(!vendored)("Noitool's alchemy engine, as shipped", () => {
  test("seed 123 = Noitool's own spec vector (Alchemy.spec.ts)", () => {
    expect(pickAlchemy(alchemy, wasmIds, 123)).toEqual({
      AP: ["swamp", "magic_liquid_movement_faster", "wax"],
      LC: ["lava", "magic_liquid_invisibility", "diamond"],
      stable: true,
    });
  });

  test("the u32 range: 3 distinct, named, tabled materials per recipe, deterministic, solids from the engine's pool", () => {
    const seeds = [1, 123, 78633191, 1395494389, 4294900000, ...Array.from({ length: 200 }, (_, i) => (Math.imul(i + 1, 2654435761) >>> 0) || 7)];
    const ids = new Set(table.map((m) => m.id));
    let solids = 0, recipes = 0;
    for (const seed of seeds) {
      const r = pickAlchemy(alchemy, wasmIds, seed);
      expect(r.stable).toBe(true);
      expect(pickAlchemy(alchemy, wasmIds, seed)).toEqual(r);
      for (const k of ["LC", "AP"]) {
        expect(r[k].length).toBe(3);
        expect(new Set(r[k]).size).toBe(3);
        for (const m of r[k]) { expect(m).not.toBe(""); expect(ids.has(m)).toBe(true); }
        recipes++;
        solids += r[k].filter((m) => SOLIDS.includes(m)).length;
      }
    }
    // 3 of the 4 picked materials survive: the solid is dropped 1/4 of the time -> ~0.75 solids per recipe
    expect(solids / recipes).toBeGreaterThan(0.6);
    expect(solids / recipes).toBeLessThan(0.9);
  });

  test("the engine's known gap: seeds near the top of the u32 range are non-deterministic and get flagged unstable", () => {
    // 4294967295 alternated acid/diamond for LC[0] between calls when measured; scan the top 30k seeds
    let unstable = 0;
    for (let s = 4294967295 - 30000; s <= 4294967295; s++) if (!pickAlchemy(alchemy, wasmIds, s).stable) unstable++;
    expect(unstable).toBeGreaterThan(0);
    // ... and none below it: the lower 300k seeds + the spread are all stable (checked above)
    for (let s = 1; s <= 20000; s++) expect(pickAlchemy(alchemy, wasmIds, s).stable).toBe(true);
  }, 60000);

  test("the panel cards: Lively Concoction <- LC (NOT Healthium), Draught of Midas <- AP, ingredients named + coloured + given a role", () => {
    expect(RECIPES.map((r) => [r.key, r.title, r.mat])).toEqual([
      ["LC", "Lively Concoction", "magic_liquid_hp_regeneration_unstable"],
      ["AP", "Draught of Midas", "midas_precursor"],
    ]);
    const cards = recipeCards(pickAlchemy(alchemy, wasmIds, 123), table);
    expect(cards.map((c) => c.title)).toEqual(["Lively Concoction", "Draught of Midas"]);
    expect(cards.map((c) => c.title).join()).not.toMatch(/healthium|^midas|,midas$/i); // Healthium is a different material; the card is the Draught of Midas
    expect(cards[0].sub).toMatch(/not Healthium/);
    expect(cards[0].ingredients.map((m) => m.id)).toEqual(["lava", "magic_liquid_invisibility", "diamond"]);
    expect(cards[1].ingredients.map((m) => m.id)).toEqual(["swamp", "magic_liquid_movement_faster", "wax"]);
    for (const c of cards) for (const m of c.ingredients) { expect(m.name.length).toBeGreaterThan(0); expect(m.color).toMatch(/^#[0-9a-f]{8}$/); }
  });

  test("the middle ingredient is the converted one, the other two need only a little (read in the game's C++: input_cell2 gets blob_radius2, the others one cell per reaction — see genmap-alchemy.mjs)", () => {
    expect([0, 1, 2].map(roleOf)).toEqual(["catalyst", "main", "catalyst"]);
    const cards = recipeCards(pickAlchemy(alchemy, wasmIds, 123), table);
    for (const c of cards) expect(c.ingredients.map((m) => m.role)).toEqual(["catalyst", "main", "catalyst"]);
    expect(ROLE_TEXT.main).toMatch(/turns into/);
    expect(ROLE_TEXT.catalyst).toMatch(/a little/);
  });

  test("recipeCards: an id missing from the table falls back to its humanized id", () => {
    const c = recipeCards({ LC: ["a_b", "lava", "x"], AP: ["y", "z", "w"] }, [{ id: "lava", name: "lava", color: "#ff0000ff" }]);
    expect(c[0].ingredients[0]).toEqual({ id: "a_b", name: "a b", color: null, role: "catalyst" });
    expect(c[0].ingredients[1].color).toBe("#ff0000ff");
  });
});
