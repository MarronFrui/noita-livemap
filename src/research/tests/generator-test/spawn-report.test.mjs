// The viewer's spawn report (src/generator/lib/spawn-report.mjs) over the capture seed's world. METER-CLASS: E1.
import { describe, test, expect, afterAll } from "vitest";
import { ensureWorld } from "../../../generator/lib/world-gen.mjs";
import { buildSpawnReport, allUnlockFlags, REPORT_CATEGORIES } from "../../../generator/lib/spawn-report.mjs";
import { biomeAtPixel } from "../../../generator/lib/biomes.mjs";
import { dataDir, hasNoitaData, CAPTURE_SEED } from "../helpers/data.mjs";
import { releaseWorld } from "../helpers/world.mjs";
import { GEN_CACHE_DIR } from "../../../generator/server/gen-cache.mjs";

describe.skipIf(!hasNoitaData)("spawn report (data)", () => {
  let world = null, rep = null;
  afterAll(() => { releaseWorld(world); world = null; });
  const load = async () => {
    if (!rep) {
      world = ensureWorld(CAPTURE_SEED, dataDir, { cacheDir: GEN_CACHE_DIR, onProgress: () => {} });
      await world.ready;
      rep = buildSpawnReport(world);
    }
    return rep;
  };
  const by = (k) => rep.spawns.filter((s) => s.k === k);

  test("every entry is a notable category with integer world coords; no script errors", async () => {
    await load();
    expect(rep.errors).toEqual([]);
    for (const s of rep.spawns) {
      expect(REPORT_CATEGORIES).toContain(s.k);
      expect(Number.isInteger(s.x) && Number.isInteger(s.y)).toBe(true);
    }
  }, 120000);

  test("the headline numbers of the capture seed: 11 orbs, 21 perks, bosses with drops, wands with stats", async () => {
    await load();
    expect(by("orb").length).toBe(11);
    expect(by("perk").length).toBe(22); // 21 holy-mountain / scene perks + the Moon room's MOON_RADAR (init lane)
    expect(by("boss").find((b) => b.id === "boss_pit").drops.some((d) => d.id === "spell:WORM_RAIN")).toBe(true);
    const wands = by("wand");
    expect(wands.length).toBe(282); // 256 wang + 8 scene + 8 init + 10 temple (C191: the 88 phantoms fired by a neighbour biome's area are gone; the scene biome check: 2 more, a trap wand in the first holy mountain's wall and one hanging over a wizardcave)
    expect(wands.every((w) => w.wand && w.wand.capacity >= 1 && w.wand.mana > 0)).toBe(true);
  });

  test("the Forge (ISSUES A35 / I75, a D-level stand-in) and the shop rooms: 1 forge from the placed scene; 7 shop markers = 6 holy-mountain temples + 1 scene shop (the capture seed)", async () => {
    await load();
    expect(by("forge").map((f) => [f.id, f.source])).toEqual([["forge_item_check", "scene"]]);
    const shops = by("shop");
    expect(shops.length).toBe(7);
    expect(shops.every((s) => s.id === "shop_hitbox")).toBe(true);
    expect(shops.filter((s) => s.source === "temple").length).toBe(6); // one per holy mountain (x = -331)
    expect(shops.filter((s) => s.source === "scene").length).toBe(1);
    expect(rep.spawns.length).toBe(4488); // 4505 before the scene biome check (a scene loaded with skip_biome_checks = false places no spawn px on another biome's ground: -17 = 5 spells of the Mines' shop over the first holy mountain, 2 wands, 3 hearts / chests, 7 props); 3914 before the forge + shops were reported (+1 forge, +7 shops), 3922 before the spell refreshers (+7, b:6wkz), 3929 before the Work rows' lane (+554 = 547 tier-10 spells + 7 props, C210), 4483 before Kivi / Tiny / the Deer / the Gate Guardian (+4), 4487 before the Pacifist chests (+6: one per holy mountain), 4493 before the Water Cave's two hearts (+2), 4495 before the Eye Room's 8 spells and the 2 puzzle structures (+10); every other category is unchanged
  }, 120000);

  test("user report (127, 1080): the Mines' spell shop hangs over the first holy mountain's ground and is NOT a shop there (the scene biome check, ISSUES I72 D-level); every wang shop spell stands on the biome of its own shop", async () => {
    await load();
    // the scene is still placed (the render lane's: its cells in the Mines are painted) — coalmine/shop.png at the Mines' bottom row, its 5 shop-item px at y 1080 > 1024
    const log = world.wangSceneLog.find((l) => l.key === "coalmine_34_14");
    const shop = log.scenes.find((s) => /coalmine\/shop\.png$/.test(s.mat));
    expect(shop).toMatchObject({ callX: -5, callY: 987, skipBiome: false });
    // ... but its shop items lie in the temple_altar_right chunk (y >= 1024): no spell, no entity, at any of the five pedestals
    expect(rep.spawns.filter((s) => s.k === "spell" && s.y === 1080 && s.x >= 79 && s.x <= 175)).toEqual([]);
    expect(log.entities.filter((e) => e.fn === "spawn_shopitem")).toEqual([]);
    // the shops the wang lane still reports each lie on a shop-bearing biome (vault / crypt here), never a Holy Mountain's
    const c = world.config;
    const shops = rep.spawns.filter((s) => s.k === "spell" && s.source === "wang" && s.fn === "spawn_shopitem");
    expect(shops.length).toBe(30);
    for (const s of shops) expect(biomeAtPixel(c, s.x + c.originX * 512, s.y + 14 * 512).filename).toMatch(/\/(vault|crypt)\.xml$/);
  }, 120000);

  test("the minibosses: Kivi, Tiny, the Deer and ONE Gate Guardian marker (its four monsters' cards named); wand drops are flagged as depending on the death position", async () => {
    await load();
    const boss = (id) => by("boss").filter((b) => b.id === id);
    expect(boss("boss_sky").map((b) => [b.x, b.y])).toEqual([[7375, -4543]]);
    expect(boss("maggot_tiny").map((b) => [b.x, b.y])).toEqual([[14941, 16454]]);
    expect(boss("islandspirit").map((b) => [b.x, b.y, b.drops.map((d) => d.id)])).toEqual([[-13677, 93, ["spell:MASS_POLYMORPH"]]]);
    const g = boss("gate_guardian");
    expect(g.map((b) => [b.x, b.y])).toEqual([[2831, 11561]]);
    expect(g[0].drops.map((d) => d.from)).toEqual(["gate_monster_a", "gate_monster_b", "gate_monster_c", "gate_monster_d"]);
    expect(g[0].drops.every((d) => d.id.startsWith("spell:"))).toBe(true);
    expect(by("boss").some((b) => /^gate_monster_/.test(b.id))).toBe(false); // the four are one marker
    const dragon = boss("boss_dragon")[0], tiny = boss("maggot_tiny")[0];
    expect(dragon.drops.filter((d) => d.wand).every((d) => d.byPos === true)).toBe(true);
    expect(dragon.drops.filter((d) => !d.wand).every((d) => d.byPos === undefined)).toBe(true);
    expect(tiny.drops.map((d) => !!d.byPos)).toEqual([false, false, true, true]);
  }, 120000);

  test("the Pacifist chests (one per holy mountain, at its stats-reference marker) and the 10 utility boxes carry their contents", async () => {
    await load();
    const pac = by("chest").filter((c) => c.pacifist);
    expect(pac.map((c) => [c.x, c.y, c.id])).toEqual([[-78, 1371, "chest_random"], [-78, 2907, "chest_random"], [-78, 4955, "chest_random"], [-78, 6491, "chest_random"], [-78, 8539, "chest_random"], [-78, 10587, "chest_random"]]);
    expect(pac.every((c) => Array.isArray(c.contents) && c.contents.length > 0)).toBe(true);
    expect(by("chest").filter((c) => !c.pacifist).every((c) => !c.pacifist)).toBe(true);
    const boxes = by("item").filter((s) => s.id === "utility_box");
    expect(boxes.length).toBe(10);
    expect(boxes.every((b) => Array.isArray(b.contents) && b.contents.some((c) => /^spell:/.test(c.id)))).toBe(true); // utility / modifier cards (the on_open reward table)
    expect(by("item").filter((s) => s.id !== "utility_box").every((s) => s.contents === undefined)).toBe(true);
  }, 120000);

  test("the Water Cave has its Heart (Extra Max HP) and its Full Health Regeneration: the spliced scene's random_layout px loads a layout whose own px spawn them", async () => {
    await load();
    const hearts = by("heart");
    expect(hearts.filter((h) => h.id === "heart_fullhp").map((h) => [h.x, h.y, h.source])).toEqual([[-1906, 901, "scene"]]);
    expect(hearts.filter((h) => h.id === "heart" && h.source === "scene").map((h) => [h.x, h.y])).toEqual([[-1864, 611]]);
    expect(hearts.length).toBe(80); // 71 wang hearts + 7 holy-mountain Full Health Regenerations (6 temples + the scene's) + the Water Cave's two
  }, 120000);

  test("the Eye Room's 8 spells (the Hourglass Chamber's chamber, make_random_card under the report's unlocks) and the chambers' wands carry their place; the puzzle structures are markers", async () => {
    await load();
    const eye = by("spell").filter((s) => s.place === "eye_room");
    expect(eye.length).toBe(8); // the wiki's "8 random Spells"
    expect(eye.every((s) => s.source === "init" && s.fn === "spawn_items" && s.x >= -4096 && s.x < -3584 && s.y >= 5120 && s.y < 5632)).toBe(true);
    expect(new Set(eye.map((s) => `${s.x},${s.y}`)).size).toBe(8);
    expect(by("spell").filter((s) => s.place).length).toBe(8); // no other chamber holds a spell
    expect(by("wand").filter((w) => w.place).map((w) => w.place).sort()).toEqual(["buried_eye_chamber", "buried_eye_chamber", "meditation_chamber"]);
    expect(by("teleporter").filter((t) => /_return$/.test(t.id)).length).toBeGreaterThanOrEqual(3); // the chambers' return portals are still there (each once)
    expect(by("puzzle").map((p) => [p.id, p.x, p.y, p.mat])).toEqual([["puzzle_room", 1740, 2052, "puzzleroom_03.png"], ["capsule", 1895, 3197, "puzzle_capsule.png"]]);
    // where a shop spell lies, from the function that placed it
    const fns = new Set(by("spell").map((s) => s.fn));
    for (const f of ["spawn_all_shopitems", "spawn_shopitem", "spawn_specialshop", "spawn_ocarina"]) expect(fns.has(f)).toBe(true);
  }, 120000);

  test("the Spell refreshers (b:6wkz) are reported: one per holy mountain + the boss arena's, each 32 px right of a Full Health Regeneration heart (spawn_hp: heart at x-16, refresher at x+16)", async () => {
    await load();
    const refreshers = by("refresher"), temple = by("heart").filter((h) => h.id === "heart_fullhp_temple");
    expect(refreshers.every((r) => r.id === "spell_refresh")).toBe(true);
    expect(refreshers.length).toBe(7); // the capture seed: 6 holy-mountain temples (source temple) + 1 scene
    expect(refreshers.filter((r) => r.source === "temple").length).toBe(6);
    expect(temple.length).toBe(7);
    for (const r of refreshers) expect(temple.some((h) => h.x + 32 === r.x && h.y === r.y), `no heart 32 px left of the refresher at (${r.x}, ${r.y})`).toBe(true);
    expect(by("spell").every((s) => s.id !== "spell_refresh")).toBe(true); // shop spells stay spells
  }, 120000);

  test("shop prices (b:0wn7): every shop spell and shop wand carries the gold the game charges (generate_shop_item.lua's ItemCostComponent cost, read off the entity the Lua priced); nothing else is priced; each shop has exactly one half-price item", async () => {
    await load();
    const priced = rep.spawns.filter((s) => s.price !== undefined);
    expect(priced.length).toBe(644); // 629 spells + 15 wands (the capture seed)
    expect(priced.every((s) => s.k === "spell" || s.k === "wand")).toBe(true); // no chest content / boss drop / floor item has a price
    expect(priced.every((s) => Number.isInteger(s.price) && s.price >= 5 && s.price % 5 === 0)).toBe(true); // the game's floor of 10, halved to 5 on sale
    expect(priced.filter((s) => !s.sale).every((s) => s.price % 10 === 0)).toBe(true);
    expect(priced.every((s) => s.sale === undefined || s.sale === true)).toBe(true);
    // the spells: exactly the ones the three shop functions placed (spawn_all_shopitems = a holy mountain, spawn_shopitem = another shop, spawn_specialshop = Heaven / Hell's)
    const SHOP_FNS = ["spawn_all_shopitems", "spawn_shopitem", "spawn_specialshop"];
    const shopSpells = by("spell").filter((s) => SHOP_FNS.includes(s.fn));
    expect(shopSpells.length).toBe(629);
    expect(shopSpells.every((s) => s.price !== undefined)).toBe(true);
    expect(by("spell").filter((s) => !SHOP_FNS.includes(s.fn)).every((s) => s.price === undefined)).toBe(true); // the Kantele room's, the Eye Room's, the special altar's: free
    // Heaven / Hell (the Work rows) and the late scene shops sell tier-10 spells: level 10 -> level^2 = 100 >= 10, so 5 x (70 x 100 + 0.3 x the spell's price, floored to tens) >= 35000;
    // a holy mountain's own spells stay far below (the deepest mountain is level 4: 5 x (70 x 16 + ...) ~ 5700)
    const tier10 = shopSpells.filter((s) => s.fn === "spawn_specialshop" || s.source === "work");
    expect(tier10.length).toBe(559);
    expect(tier10.every((s) => s.price >= 35000)).toBe(true);
    expect(Math.max(...shopSpells.filter((s) => s.source === "temple").map((s) => s.price))).toBeLessThan(35000);
    // a shop wand's cost: 50 + 210 x (b + b^2) / 2 +- 150 in tens (b = its level), half on sale (generate_shop_wand)
    const wands = by("wand").filter((w) => w.price !== undefined);
    expect(wands.length).toBe(15);
    expect(wands.every((w) => w.shop === true)).toBe(true); // the flag follows the price now (the seventh holy mountain's scene shop was unflagged)
    expect(by("wand").filter((w) => w.shop).every((w) => w.price !== undefined)).toBe(true);
    for (const w of wands) {
      const b = Number(/_0(\d)(?:_better)?$/.exec(w.id)[1]), mid = 50 + 210 * (b + b * b) / 2, full = w.sale ? w.price * 2 : w.price;
      expect(full >= mid - 150 && full <= mid + 150 && full % 10 === 0, `${w.id} at (${w.x}, ${w.y}): ${w.price}`).toBe(true);
    }
    // each shop room (its hitbox marker): a spell shop = 5 slots x 2 rows of spells, a wand shop = 5 wands; ONE of them is the sale item (spawn_all_shopitems: sale_item_i)
    for (const shop of by("shop")) {
      const items = priced.filter((s) => s.source === shop.source && s.y <= shop.y && s.y >= shop.y - 30 && s.x >= shop.x && s.x < shop.x + 132);
      expect([5, 10], `the shop at (${shop.x}, ${shop.y})`).toContain(items.length);
      expect(items.filter((s) => s.sale).length, `the shop at (${shop.x}, ${shop.y})`).toBe(1);
    }
    expect(priced.filter((s) => s.sale).length).toBe(7); // one per shop room: 6 holy mountains + the scene's wand shop
  }, 120000);

  test("chest contents and potion materials ride along; 'all unlocks' = every flag of the spell table", async () => {
    await load();
    expect(by("chest").some((c) => c.contents?.some((x) => x.wand || /goldnugget/.test(x.id)))).toBe(true);
    expect(by("potion").every((p) => p.materials.length === 1)).toBe(true);
    expect(rep.flags).toBe(allUnlockFlags(dataDir).size);
  });

  test("the sky temples (fixed-image biomes: barren, potion mimics, darkness, boss sky, watchtower) now yield spawns, and the holy-mountain wand shops are marked", async () => {
    await load();
    const raw = rep.spawns; // report is notable-only: use the world's scene log for the biomes themselves
    const fileOf = new Map(world.areas.map((x) => [x.key, x.def.filename.split("/").pop()]));
    const files = new Set((world.wangSceneLog ?? []).filter((a) => (a.entities?.length ?? 0) > 0).map((a) => fileOf.get(a.key)).filter((f) => /^biome_(barren|potion_mimics|darkness|boss_sky|watchtower)/.test(f)));
    expect(files.size).toBe(5);
    expect(raw.some((s) => s.k === "wand" && s.shop)).toBe(true);
  });

  test("the eggs are reported with the game's own ids (the capture seed: 1 fire, 10 slime, 3 monster, 3 purple, 3 worm)", async () => {
    await load();
    const byId = {};
    for (const e of by("egg")) byId[e.id] = (byId[e.id] ?? 0) + 1;
    expect(byId).toEqual({ egg_fire: 1, egg_slime: 10, egg_monster: 3, egg_purple: 3, egg_worm: 3 });
  });

  test("the notable props are reported with the game's own ids (the capture seed: 842 explosive boxes, 603 oil barrels, 567 seamines, 496 propane tanks, …; the decorative dressing stays out)", async () => {
    await load();
    const byId = {};
    for (const e of by("prop")) byId[e.id] = (byId[e.id] ?? 0) + 1;
    expect(byId).toEqual({ physics_box_explosive: 842, physics_barrel_oil: 603, physics_seamine: 567, physics_propane_tank: 496, physics_barrel_radioactive: 283, physics_pressure_tank: 94, forcefield_generator: 25, suspended_tank_radioactive: 19, suspended_tank_acid: 18, suspended_seamine: 12, physics_crate: 9, physics_box_harmless: 8 });
    expect(rep.spawns.some((s) => /physics_(vase|skull|bone|tubelamp|fungus)/.test(s.id))).toBe(false); // the dressing stays out
  });

  test("the stones are reported with the game's own ids (the capture seed: 6 Ukkoskivi, 10 Kiuaskivi, 1 Kuulokivi)", async () => {
    await load();
    const byId = {};
    for (const e of by("stone")) if (!/^runestone_/.test(e.id)) byId[e.id] = (byId[e.id] ?? 0) + 1;
    expect(byId).toEqual({ thunderstone: 6, brimstone: 10, musicstone: 1 });
  });

  test("the runestones are reported next to the stones (the capture seed: 2 fire, metal, emptiness)", async () => {
    await load();
    const byId = {};
    for (const e of by("stone")) if (/^runestone_/.test(e.id)) byId[e.id] = (byId[e.id] ?? 0) + 1;
    expect(byId).toEqual({ runestone_fireball: 2, runestone_metal: 1, runestone_null: 1 });
  });

  test("the five essences are reported with the game's own ids, one each, at their essence rooms (fire = the lake statue)", async () => {
    await load();
    const at = Object.fromEntries(by("essence").map((e) => [e.id, [e.x, e.y]]));
    expect(Object.keys(at).sort()).toEqual(["essence_air", "essence_alcohol", "essence_fire", "essence_laser", "essence_water"]);
    expect(at.essence_fire).toEqual([-14062, 370]);
    expect(at.essence_laser).toEqual([16128, -1792]);
  });

  test("the Moon room's perk is a perk spawn (perk_spawn's perk_id component is read by the init lane); the book beside it too", async () => {
    await load();
    const moon = by("perk").find((p) => p.id === "MOON_RADAR");
    expect(moon).toMatchObject({ x: 16120, y: 3328, source: "init" });
    expect(by("book").some((b) => b.id === "book_music_a" && b.x === 16136 && b.y === 3328)).toBe(true);
  });

  test("the books / tablets and the one-off curios are reported (the capture seed: 22 books incl. the 11 orb-room tablets; kantele, flute, Evil Eye, greed crystal, 8 gourds, 10 utility boxes)", async () => {
    await load();
    const ids = (k) => by(k).map((e) => e.id).sort();
    expect(by("book").length).toBe(22);
    expect(ids("book").filter((i) => /^book_\d\d$/.test(i))).toEqual(["book_00", "book_01", "book_02", "book_03", "book_04", "book_05", "book_06", "book_07", "book_08", "book_09", "book_10"]);
    const byId = {};
    for (const e of by("item")) byId[e.id] = (byId[e.id] ?? 0) + 1;
    expect(byId).toEqual({ utility_box: 10, gourd: 8, kantele: 1, greed_curse: 1, flute: 1, evil_eye: 1 });
  });

  test("the unlock set changes the shop / chest spells: a fresh save differs from all unlocks", async () => {
    await load();
    const fresh = buildSpawnReport(world, { flags: new Set() });
    const key = (r) => JSON.stringify(r.spawns.filter((s) => s.k === "spell" || s.k === "wand").map((s) => [s.x, s.y, s.id, s.wand?.spells]));
    expect(key(fresh)).not.toBe(key(rep));
    expect(fresh.flags).toBe(0);
  }, 120000);
});
