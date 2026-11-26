// Potions / pouches and the material table (src/generator/lib/materials-list.mjs + the entity runtime), dig #237.
// METER-CLASS: E1 (pins + laws). Cross-checked against Telescope: 1,600 containers (400 each of normal /
// secret / random-material potions and powder pouches, 3 positions streams, 0 differences) and its
// 98-liquid / 87-sand lists (set AND order). The engine id order is M-grade (ISSUES A31).
import { describe, test, expect } from "vitest";
import { EntityHost } from "../../../generator/lib/entity-runtime.mjs";
import { loadMaterialTable, allLiquids, allSands } from "../../../generator/lib/materials-list.mjs";
import { dataDir, hasNoitaData, CAPTURE_SEED } from "../helpers/data.mjs";

describe.skipIf(!hasNoitaData)("the material table (data)", () => {
  const t = hasNoitaData ? loadMaterialTable(dataDir) : [];
  test("a child may name a parent defined LATER (peat / moss_rust -> moss): both resolve their parent's cell type", () => {
    const peat = t.find((m) => m.name === "peat"), rust = t.find((m) => m.name === "moss_rust");
    expect(peat.attrs.cell_type).toBe("liquid");
    expect(rust.attrs.cell_type).toBe("liquid");
    expect(rust.attrs.liquid_sand).toBe("1");
  });
  test("engine id order: every <CellData> first, then the children in reverse passes — the lists = Telescope's 98 liquids / 87 sands", () => {
    const liq = allLiquids(t, { includeStatics: false }), sand = allSands(t, { includeStatics: false });
    expect(liq.length).toBe(98);
    expect(sand.length).toBe(87);
    expect(liq.slice(0, 4)).toEqual(["water", "water_temp", "water_ice", "water_swamp"]);
    expect(liq.slice(-8)).toEqual(["liquid_fire_weak", "liquid_fire", "just_death", "mimic_liquid", "void_liquid", "water_salt", "water_fading", "pea_soup"]);
    expect(liq.indexOf("peat")).toBe(64); // the first child after the 64 plain liquids
    expect(t.find((m) => m.name === liq[0]).tag).toBe("CellData");
  });
  test("statics are excluded unless asked (include_statics = false vs true)", () => {
    expect(allLiquids(t, { includeStatics: true }).length).toBeGreaterThan(allLiquids(t, { includeStatics: false }).length);
  });
});

describe.skipIf(!hasNoitaData)("potions and pouches (data) — the runtime runs potion.lua / powder_stash.lua", () => {
  const host = () => new EntityHost(dataDir, CAPTURE_SEED, {});
  const mat = (h, f, x, y) => h.describePotion(h.loadEntity(`data/entities/items/pickup/${f}.xml`, x, y).id)?.materials;

  test("goldens (the capture seed): potion (100, 200) = magic_liquid_movement_faster, (5000, 7000) = blood_cold; pouch (100, 200) = copper; secret (100, 200) = blood_worm; random (5000, 7000) = sand_blue", () => {
    const h = host();
    expect(mat(h, "potion", 100, 200)).toEqual([{ material: "magic_liquid_movement_faster", amount: 1000 }]);
    expect(mat(h, "potion", 5000, 7000)[0].material).toBe("blood_cold");
    expect(mat(h, "powder_stash", 100, 200)[0].material).toBe("copper");
    expect(mat(h, "potion_secret", 100, 200)[0].material).toBe("blood_worm");
    expect(mat(h, "potion_random_material", 5000, 7000)[0].material).toBe("sand_blue");
    expect(h.errors).toEqual([]);
  });

  test("a CENTERED physics image body's transform = the load position minus half its image: potion (-4.5, -4), pouch (-4.5, -5.5); the load position is kept", () => {
    const h = host();
    const p = h.loadEntity("data/entities/items/pickup/potion.xml", 100, 200), q = h.loadEntity("data/entities/items/pickup/powder_stash.xml", 100, 200);
    expect([p.x, p.y, p.loadX, p.loadY]).toEqual([95.5, 196, 100, 200]);
    expect([q.x, q.y]).toEqual([95.5, 194.5]);
  });

  test("the init hook: call_init_function runs init(entity_id) once; the amount is the potion capacity 1000", () => {
    const h = host();
    expect(mat(h, "potion", 777, 888).length).toBe(1);
    expect(mat(h, "potion", 777, 888)[0].amount).toBe(1000);
  });

  test("the potion table's reach over 600 positions: standard + magic liquids both appear, magic ~75%", () => {
    const h = host(); let magic = 0, n = 600;
    for (let k = 0; k < n; k++) if (/^magic_liquid|purifying|material_confusion/.test(mat(h, "potion", 11 * k - 3000, 17 * k + 50)[0].material)) magic++;
    expect(magic / n).toBeGreaterThan(0.6);
    expect(magic / n).toBeLessThan(0.85);
  });
});
