// The genmap viewer's ALCHEMY RECIPES panel — pure logic (browser + node).
//
// Like the fungal panel, the recipes are NOT ours: they are Noitool's own engine (github.com/TwoAbove/noita-tools,
// MIT; plain clone in vendor/noita-tools), used as shipped: its compiled Zig module Alchemy.wasm
// (src/services/SeedInfo/wasm/entries/alchemy.zig) and the same material-id table the fungal panel uses
// (wasm/materials.ts + materials.json + locales). The genmap server serves them (/fungal/*); this module only
// calls the engine and shapes rows. src/research/tests/generator-test/genmap-alchemy.test.mjs replays Noitool's own spec vector (seed 123).
//
// Two seed-fixed recipes, each = 3 materials mixed together in one pool:
//  - LC "Lively Concoction" (material magic_liquid_hp_regeneration_unstable, ui name "lively concoction"). It is NOT Healthium:
//    Healthium is the separate material magic_liquid_hp_regeneration (ui name "healthium"; the Lively Concoction page of the wiki
//    says "Unlike Healthium …"),
//  - AP "Alchemic Precursor" (material midas_precursor, ui name "alchemic precursor"). The potion it leads to is "Draught of Midas"
//    (material midas, ui name "draught of midas"): materials.xml reactions midas_precursor + [meat] / + midas -> midas.
// The recipe itself lives in the game's C++ (not in data/), so the engine is the only source of the three materials.
// WHICH of the three is converted is NOT in the data either: it is the players' report that the MIDDLE one (the engine's second
// material) is the one that turns into the result, and that a small amount of each of the other two is enough (the wiki's
// Unstable Polymorphine, Blood + Oil + Flummoxium, behaves the same way: only the Blood converts). The panel says so as a hint.

export const RECIPES = [
  { key: "LC", title: "Lively Concoction", sub: "a healing liquid — not Healthium, which is a different material", mat: "magic_liquid_hp_regeneration_unstable", index: 0 },
  { key: "AP", title: "Draught of Midas", sub: "Alchemic Precursor recipe — the precursor becomes Draught of Midas on touching meat or Draught of Midas", mat: "midas_precursor", index: 3 },
];

// the role of the n-th material of a recipe (reported by players, see above): the middle one is converted, the others only need a little
export const roleOf = (i) => (i === 1 ? "main" : "catalyst");
export const ROLE_TEXT = { main: "turns into the result", catalyst: "a little is enough" };

// the WebAssembly exports of Alchemy.wasm, from its bytes
export async function instantiateAlchemy(bytes) {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return instance.exports;
}

// The seed's recipes as Noitool's AlchemyInfoProvider.provide() returns them (material ids are names):
// { LC: [id, id, id], AP: [id, id, id], stable }.
// `stable` = two calls agree. Noitool's engine is NOT deterministic for seeds >= ~4294942226 (the top ~25k of the
// u32 range, ~1e-6 of all seeds; ~17% of those answer differently from call to call — an out-of-bounds read in
// alchemy.zig, measured by src/research/tests/generator-test/genmap-alchemy.test.mjs), so the panel flags such a seed instead of showing it as sure.
export function pickAlchemy(alchemy, wasmIds, seed) {
  const once = () => {
    alchemy.PickAlchemy(seed >>> 0);
    const name = (i) => wasmIds[alchemy.GetAlchemyMaterial(i)] ?? "";
    return { LC: [0, 1, 2].map(name), AP: [3, 4, 5].map(name) };
  };
  const a = once(), b = once();
  return { ...a, stable: JSON.stringify(a) === JSON.stringify(b) };
}

// panel cards: [{ key, title, sub, product, ingredients: [{ id, name, color, role }] }]
export function recipeCards(recipes, table) {
  const byId = new Map(table.map((m) => [m.id, m]));
  const one = (id) => byId.get(id) ?? { id, name: String(id).replace(/_/g, " "), color: null };
  return RECIPES.map((r) => ({
    key: r.key, title: r.title, sub: r.sub, product: one(r.mat),
    ingredients: recipes[r.key].map((id, i) => ({ ...one(id), role: roleOf(i) })),
  }));
}
