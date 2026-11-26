// The genmap viewer's ALCHEMY RECIPES panel — pure logic (browser + node).
//
// Like the fungal panel, the recipes are NOT ours: they are Noitool's own engine (github.com/TwoAbove/noita-tools,
// MIT; plain clone in vendor/noita-tools), used as shipped: its compiled Zig module Alchemy.wasm
// (src/services/SeedInfo/wasm/entries/alchemy.zig) and the same material-id table the fungal panel uses
// (wasm/materials.ts + materials.json + locales). The genmap server serves them (/fungal/*); this module only
// calls the engine and shapes rows. src/research/tests/generator-test/genmap-alchemy.test.mjs replays Noitool's own spec vector (seed 123).
//
// Two seed-fixed recipes, each = 3 materials (any order, thrown into one pool of liquid together):
//  - LC "Lively Concoction" (material magic_liquid_hp_regeneration_unstable, ui name "lively concoction"; its parent
//    magic_liquid_hp_regeneration is HEALTHIUM),
//  - AP "Alchemic Precursor" (material midas_precursor; it turns into MIDAS on touching meat or Midas —
//    materials.xml reactions midas_precursor + [meat] / + midas).
// The recipe itself lives in the game's C++ (not in data/), so the engine is the only source here.

export const RECIPES = [
  { key: "LC", title: "Healthium", sub: "Lively Concoction recipe", mat: "magic_liquid_hp_regeneration_unstable", index: 0 },
  { key: "AP", title: "Midas", sub: "Alchemic Precursor recipe — becomes Midas on touching meat or Midas", mat: "midas_precursor", index: 3 },
];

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

// panel cards: [{ key, title, sub, product, ingredients: [{ id, name, color }] }]
export function recipeCards(recipes, table) {
  const byId = new Map(table.map((m) => [m.id, m]));
  const one = (id) => byId.get(id) ?? { id, name: String(id).replace(/_/g, " "), color: null };
  return RECIPES.map((r) => ({
    key: r.key, title: r.title, sub: r.sub, product: one(r.mat),
    ingredients: recipes[r.key].map(one),
  }));
}
