// The unified spawn list (src/generator/lib/spawns.mjs): wang + placed-scene + init-lane +
// fixed-table entities, from the game's own Lua (dig #235). METER-CLASS: E1 (counts/pins).
import { describe, test, expect, afterAll } from "vitest";
import { ensureWorld } from "../../../generator/lib/world-gen.mjs";
import { categorize, collectSpawns } from "../../../generator/lib/spawns.mjs";
import { dataDir, hasNoitaData, CAPTURE_SEED } from "../helpers/data.mjs";
import { releaseWorld } from "../helpers/world.mjs";
import { GEN_CACHE_DIR } from "../../../generator/server/gen-cache.mjs";

describe("categorize (path -> category, first rule wins)", () => {
  test.each([
    ["data/entities/items/orbs/orb_03.xml", "orb"],
    ["data/entities/items/pickup/physics_gold_orb.xml", "orb"],
    ["data/entities/buildings/teleport_ending.xml", "teleporter"],
    ["data/entities/animals/boss_centipede/boss_centipede.xml", "boss"],
    ["data/entities/items/pickup/heart.xml", "heart"],
    ["data/entities/items/pickup/spell_refresh.xml", "refresher"], // the Spell refresher (b:6wkz): was lumped into "spell" and then dropped by the report
    ["data/entities/items/pickup/chest_random.xml", "chest"],
    ["data/entities/items/wand_level_05.xml", "wand"],
    ["data/entities/items/pickup/potion.xml", "potion"],
    ["data/entities/items/pickup/thunderstone.xml", "stone"],
    ["data/entities/items/pickup/poopstone.xml", "stone"],
    ["data/entities/items/pickup/wandstone.xml", "stone"], // Sauvan Ydin
    ["data/entities/items/pickup/runestones/runestone_fireball.xml", "stone"],
    ["data/entities/items/pickup/runestones/runestone_base.xml", "other"], // the shared template is never placed
    ["data/entities/items/pickup/essence_fire.xml", "essence"],
    ["data/entities/items/pickup/essence_laser.xml", "essence"], // "Essence of Earth"
    ["data/entities/items/pickup/essence_alcohol.xml", "essence"], // "Essence of Spirits"
    ["data/entities/items/pickup/essence_eater.xml", "other"], // not an essence (the building is data/entities/buildings/essence_eater.xml)
    ["data/entities/items/kantele.xml", "item"],
    ["data/entities/items/flute.xml", "item"],
    ["data/entities/items/pickup/evil_eye.xml", "item"],
    ["data/entities/items/pickup/greed_curse.xml", "item"],
    ["data/entities/items/pickup/gourd.xml", "item"],
    ["data/entities/items/pickup/utility_box.xml", "item"],
    ["data/entities/items/books/book_essences.xml", "book"],
    ["data/entities/animals/zombie.xml", "enemy"],
    ["data/entities/buildings/forge_item_check.xml", "forge"], // the Forge (before the generic building rule)
    ["data/entities/buildings/shop_hitbox.xml", "shop"],
    ["data/entities/buildings/statue.xml", "building"], // other buildings are unchanged
    ["data/entities/nothing/unknown.xml", "other"],
  ])("%s -> %s", (p, cat) => expect(categorize(p)).toBe(cat));
});

describe("TRIGGERED: a trigger entity yields its boss at trigger + offset (no data)", () => {
  test("pitcheck_b -> boss_pit at (x - 160, y + 256); dragonspot -> boss_dragon at (x, y); other paths yield nothing", () => {
    const w = { dataDir: null, seed: 1, imageSpawnEntities: [
      { path: "data/entities/misc/orb_07_pitcheck_b.xml", x: 100, y: 50 },
      { path: "data/entities/buildings/dragonspot.xml", x: 7, y: 9 },
      { path: "data/entities/misc/orb_07_pitcheck_a.xml", x: 1, y: 1 },
    ] };
    const got = collectSpawns(w).filter((e) => e.source === "triggered").map((e) => [e.path.split("/").pop(), e.x, e.y, e.category]);
    expect(got).toEqual([["boss_pit.xml", -60, 306, "boss"], ["boss_dragon.xml", 7, 9, "boss"]]);
  });
});

describe("TRIGGERED: Tiny, the Deer and the Gate Guardian (no data)", () => {
  const got = (list) => collectSpawns({ dataDir: null, seed: 1, imageSpawnEntities: list }).filter((e) => e.source === "triggered");
  test("the maggot spot loads Tiny at its own position (a boss, not an enemy); the spirit spawner loads the Deer", () => {
    const r = got([{ path: "data/entities/buildings/maggotspot.xml", x: 14941, y: 16454 }, { path: "data/entities/animals/boss_spirit/spawner.xml", x: -13677, y: 93 }]);
    expect(r.map((e) => [e.path.split("/").pop(), e.x, e.y, e.category, e.via.split("/").pop()])).toEqual([
      ["maggot_tiny.xml", 14941, 16454, "boss", "maggotspot.lua"], ["islandspirit.xml", -13677, 93, "boss", "spawner.lua"]]);
  });
  test("the triangular gate loads its four guardians at wizardcave_gate_monster_spawner.xml's offsets, all one group at the gate", () => {
    const r = got([{ path: "data/entities/buildings/wizardcave_gate.xml", x: 2831, y: 11561 }]);
    expect(r.map((e) => [e.path.split("/").pop(), e.x, e.y])).toEqual([
      ["gate_monster_a.xml", 2831, 11561], ["gate_monster_b.xml", 2779, 11553], ["gate_monster_c.xml", 2883, 11553], ["gate_monster_d.xml", 2823, 11501]]);
    expect(r.every((e) => e.group === "gate_guardian" && e.gx === 2831 && e.gy === 11561 && e.category === "boss")).toBe(true);
  });
  test("no trigger entity -> nothing triggered (the skip path); the other animals stay enemies", () => {
    expect(got([])).toEqual([]);
    expect(categorize("data/entities/animals/maggot_tiny/maggot_tiny.xml")).toBe("boss");
    expect(categorize("data/entities/animals/maggot.xml")).toBe("enemy");
  });
});

describe("PACIFIST: every holy mountain's stats-reference marker yields the no-kill chest at the marker (no data)", () => {
  test("a marker -> one chest_random record flagged pacifist, at the marker; no marker -> none; the stats trigger itself yields nothing", () => {
    const w = { dataDir: null, seed: 1, imageSpawnEntities: [
      { path: "data/entities/buildings/workshop_trigger_check_stats_reference.xml", x: -78, y: 1371 },
      { path: "data/entities/buildings/workshop_trigger_check_stats.xml", x: -4, y: 1388 },
    ] };
    const got = collectSpawns(w).filter((e) => e.pacifist);
    expect(got.map((e) => [e.path.split("/").pop(), e.x, e.y, e.category, e.source])).toEqual([["chest_random.xml", -78, 1371, "chest", "triggered"]]);
    expect(collectSpawns({ dataDir: null, seed: 1 }).filter((e) => e.pacifist)).toEqual([]);
  });
});

describe("the secret chambers: the report-time pass REPLACES the init lane's entities of those three biomes (no data)", () => {
  const init = [
    { path: "data/entities/buildings/teleport_hourglass_return.xml", x: -3840, y: 5375, fn: "spawn_teleporter", file: "snowcastle_hourglass_chamber.xml" },
    { path: "data/entities/items/wand_unshuffle_02.xml", x: 5, y: 6, fn: "spawn_wands", file: "snowcave_secret_chamber.xml" },
    { path: "data/entities/items/orbs/orb_03.xml", x: 1, y: 2, fn: "spawn_orb", file: "orbroom.xml" },
  ];
  test("without the pass the init lane's entities stay (a bare world); with it only the pass's own chamber entities + the other biomes' init entities remain", () => {
    expect(collectSpawns({ dataDir: null, seed: 1, initEntities: init }).map((e) => e.path.split("/").pop())).toEqual(["teleport_hourglass_return.xml", "wand_unshuffle_02.xml", "orb_03.xml"]);
    const chamber = [{ path: "spell:RECHARGE", x: -3992, y: 5380, fn: "spawn_items", place: "eye_room" }, { path: "data/entities/buildings/teleport_hourglass_return.xml", x: -3840, y: 5375, fn: "spawn_teleporter", place: "eye_room" }];
    const got = collectSpawns({ dataDir: null, seed: 1, initEntities: init, chamberEntities: chamber });
    expect(got.map((e) => [e.path.split("/").pop(), e.source, e.category, e.place ?? null])).toEqual([
      ["orb_03.xml", "init", "orb", null], ["spell:RECHARGE", "init", "spell", "eye_room"], ["teleport_hourglass_return.xml", "init", "teleporter", "eye_room"]]);
  });
  test("an empty pass (no chamber on the map) still replaces: the chamber files' init entities are dropped, nothing doubles", () => {
    expect(collectSpawns({ dataDir: null, seed: 1, initEntities: init, chamberEntities: [] }).map((e) => e.path.split("/").pop())).toEqual(["orb_03.xml"]);
  });
});

describe("collectSpawns merges the lanes (no data)", () => {
  test("0 sources => []; each source is tagged and categorised", () => {
    expect(collectSpawns({ dataDir: null, seed: 1 })).toEqual([]);
    const w = {
      dataDir: null, seed: 1,
      wangSceneLog: [{ entities: [{ path: "data/entities/items/pickup/heart.xml", x: 5, y: 6, fn: "spawn_heart" }] }, { entities: [] }],
      imageSpawnEntities: [{ path: "data/entities/items/orbs/orb_03.xml", x: 1, y: 2, fn: "spawn_orb" }],
    };
    const got = collectSpawns(w);
    expect(got.map((e) => [e.source, e.category, e.x, e.y])).toEqual([["wang", "heart", 5, 6], ["scene", "orb", 1, 2]]);
  });
});

describe.skipIf(!hasNoitaData)("the capture seed's spawns (real Lua over the whole world)", () => {
  let world = null, all = [];
  const load = async () => {
    if (!world) {
      world = ensureWorld(CAPTURE_SEED, dataDir, { cacheDir: GEN_CACHE_DIR, onProgress: () => {} });
      await world.ready;
      all = collectSpawns(world);
    }
  };
  afterAll(() => { releaseWorld(world); world = null; });

  test("the 11 orbs of the base world: orb_00..orb_10 exactly once each (no NG+ orb_11 / orb_13)", async () => {
    await load();
    const orbs = all.filter((e) => /\/items\/orbs\/orb_\d+\.xml$/.test(e.path)).map((e) => e.path.match(/orb_(\d+)/)[1]).sort();
    expect(orbs).toEqual(["00", "01", "02", "03", "04", "05", "06", "07", "08", "09", "10"]);
  });

  test("orb_07 sits in biome-map cell (43, 15) = the registry's orbroom_07 cell (ISSUES I57); orb_08 is the deepest", async () => {
    await load();
    const o7 = all.find((e) => /orb_07\.xml$/.test(e.path));
    expect([Math.floor(o7.x / 512) + 35, Math.floor(o7.y / 512) + 14]).toEqual([43, 15]);
    const ys = all.filter((e) => /\/items\/orbs\/orb_\d+\.xml$/.test(e.path)).sort((a, b) => b.y - a.y);
    expect(ys[0].y).toBeGreaterThan(16000);
  });

  test("bosses: Kolmi's arena, the fixed fish_giga entry and the pyramid trigger at their pinned positions", async () => {
    await load();
    const at = (re) => all.filter((e) => re.test(e.path)).map((e) => [e.source, Math.round(e.x), Math.round(e.y)]);
    expect(at(/boss_centipede\/boss_centipede\.xml$/)).toEqual([["scene", 3546, 13009]]);
    expect(at(/boss_fish\/fish_giga\.xml$/)).toEqual([["static", -14000, 10000]]);
    expect(at(/boss_limbs_trigger\.xml$/)).toEqual([["scene", 9977, -794]]);
    // trigger-loaded bosses: the dragon at its dragonspot, the pit boss at orb_07_pitcheck_b + (-160, +256)
    expect(at(/animals\/boss_dragon\.xml$/)).toEqual([["triggered", 2344, 7473]]);
    expect(at(/boss_pit\/boss_pit\.xml$/)).toEqual([["triggered", 3872, 1024]]);
  });

  test("the minibosses the lanes miss without help: Kivi (the sky temple's 0xffeedd px), Tiny, the Deer and the Gate Guardian at their pinned positions", async () => {
    await load();
    const at = (re) => all.filter((e) => re.test(e.path)).map((e) => [e.source, Math.round(e.x), Math.round(e.y)]);
    expect(at(/boss_sky\/boss_sky\.xml$/)).toEqual([["wang", 7375, -4543]]); // 3 phase-2 markers sit above it (7382, -4623), (7352, -4573), (7412, -4573)
    expect(at(/maggot_tiny\.xml$/)).toEqual([["triggered", 14941, 16454]]);
    expect(at(/boss_spirit\/islandspirit\.xml$/)).toEqual([["triggered", -13677, 93]]);
    expect(at(/boss_gate\/gate_monster_[abcd]\.xml$/).map((e) => e.slice(1))).toEqual([[2831, 11561], [2779, 11553], [2883, 11553], [2823, 11501]]);
  });

  test("every potion / pouch spawn carries its materials (the entity's own init script), 1000 units each", async () => {
    await load();
    const cont = all.filter((e) => /\/pickup\/(potion|powder_stash|potion_secret|potion_random_material)\.xml$/.test(e.path));
    expect(cont.length).toBeGreaterThan(150);
    for (const e of cont) {
      expect(e.materials?.length).toBe(1);
      expect(e.materials[0].amount).toBe(1000);
    }
  });

  test("the Work (hell) and heaven shops: the_end_shop.png scenes at y 24576 / -13954 sit on clamped biome rows and still run — 6 late-game spells each", async () => {
    await load();
    const sp = all.filter((e) => /^spell:/.test(e.path));
    expect(sp.filter((e) => e.y > 24000 && e.y < 25500).length).toBe(6);
    expect(sp.filter((e) => e.y < -13000 && e.y > -15000).length).toBe(6);
  });

  test("teleporters: the nine ending portals sit 512 px apart on one row (y = 12846); every source lane contributed", async () => {
    await load();
    const end = all.filter((e) => /teleport_ending\.xml$/.test(e.path)).sort((a, b) => a.x - b.x);
    expect(end.length).toBe(9);
    for (let i = 1; i < end.length; i++) expect(end[i].x - end[i - 1].x).toBe(512);
    expect(new Set(end.map((e) => e.y))).toEqual(new Set([12846]));
    for (const src of ["wang", "scene", "init", "static"]) expect(all.some((e) => e.source === src)).toBe(true);
  });
});
