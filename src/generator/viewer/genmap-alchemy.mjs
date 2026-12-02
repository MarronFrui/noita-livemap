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
// WHICH of the three is converted is in that C++ too, and it is VERIFIED (read on the pinned noita_dev.exe, sha256 d2f7dbef…0285 =
// the Steam install's; `objdump -D -b binary -m i386 -M intel --adjust-vma=0x400c00 --start-address=<VA> noita_dev.exe`, .text file
// offset = VA − 0x400C00; plain disassembly, not a MANIFEST X-row — headless Ghidra could not run for it):
//  - 0xD73C80 builds each recipe's reaction (called @0xD75200 for "magic_liquid_hp_regeneration_unstable" = LC, then @0xD75218 for
//    "midas_precursor" = AP): pick 3 liquids (0xF1F1C0), then 1 solid, shuffle all 4 (0xF08280: Fisher–Yates downwards, rng seeded
//    (world_seed>>1)+12534), then input_cell1 / input_cell2 / input_cell3 = the shuffled materials 0 / 1 / 2 IN THAT ORDER (= this
//    engine's order, alchemy.zig pickForOutput), output_cell1/2/3 = the product, needs_cell3 = 1, blob_radius2 (struct byte +0x2D) =
//    15 + ⌊11·u⌋ (its f64 constant 0x11E0620 = −11.0); blob_radius1 (+0x2C) stays the ctor's 0 (0x4B7600). The two draws (this one and
//    the reaction probability, 10…100, constant 0x11E0640 = −91.0) are the two rng.next() calls Noitool's engine discards.
//  - the XML loader (0x73EF1D / 0x73EF20) stores the attributes blob_radius1 / blob_radius2 to +0x2C / +0x2D, and 0x750650, the
//    function that APPLIES a firing reaction (cell A = input1 touching cell B = input2, cell 3 = input3 next to A), converts cell 3
//    and cell A to their output ONE CELL each (blob_radius1 = 0, @0x75080F) but sends cell B through grid::GridWorld's vtable slot
//    +0x30 (vtable 0x1196720) = 0x763FA0 with blob_radius2 (@0x7507A2): a whole blob of input2 around B becomes the product.
//    The shipped data uses the same mechanism: materials.xml:16320-16322 (Flummoxium + Blood + Oil -> Unstable Polymorphine,
//    input_cell2 = blood, blob_radius2="15").
// So the MIDDLE material (the engine's second) is the one converted in bulk; one cell of each of the other two is used per
// reaction, so a little of them is enough. The panel says so.

export const RECIPES = [
  { key: "LC", title: "Lively Concoction", sub: "a healing liquid — not Healthium, which is a different material", mat: "magic_liquid_hp_regeneration_unstable", index: 0 },
  { key: "AP", title: "Draught of Midas", sub: "Alchemic Precursor recipe — the precursor becomes Draught of Midas on touching meat or Draught of Midas", mat: "midas_precursor", index: 3 },
];

// the role of the n-th material of a recipe (verified in the game's code, see above): the middle one (input_cell2) is converted as a
// blob, the others (input_cell1 / input_cell3) one cell per reaction, so only a little of them is needed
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
