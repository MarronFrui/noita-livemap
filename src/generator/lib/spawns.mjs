// The unified SPAWN list of one world: every entity the game's own scripts load
// at world generation, from the three lanes that exist so far:
//   - "wang"   : the wang areas' spawn colours + the triggers inside the scenes
//                those functions place (world.wangSceneLog[].entities, game-frame px)
//   - "scene"  : the trigger px inside the spliced / fixed scene images, run through the
//                hosting biome's Lua (world.imageSpawnEntities, game-frame px)
//   - "init"   : the scenes each chunk's init() loads (orbroom.png, ...) and the triggers in them; the three secret chambers' (Meditation
//                Chamber, Buried Eye cavern, Eye Room) come from a report-time pass on the full entity runtime instead (world.chamberEntities,
//                lib/secret-chambers.mjs: their spells follow the unlock set), tagged `place`
//   - "temple" : the holy mountains (lib/temple-spawns.mjs): shop spells, the perk deck, fixtures
//   - "static" : the fixed-scene table's entity-only entries (_pixel_scenes*.xml
//                just_load_an_entity), at their literal (pos_x, pos_y)
//   - "work"   : the rows above / below the biome map (Heaven / Hell): the collector re-reads the main band's spawn bytes there and
//                runs them through the Work biome's own function list (lib/work-spawns.mjs, C210) — world.workEntities, a report-time
//                pass (the shop picks follow the unlock set), absent on a world whose report was not built
//   - "triggered": what a trigger entity above loads when touched (TRIGGERED: the dragon, the pit boss, Tiny, the Deer, the Gate Guardian;
//                  PACIFIST: the no-kill chest of every holy mountain)
// NOT YET covered (ISSUES I69): any template biome whose spawn colours sit in a wang_template image.
// Entity positions are the game's WORLD px (what EntityLoad received).
import { loadPixelSceneTable, initLaneEntities, runInitLane } from "./template-render.mjs";
import { buildTempleSpawns, TEMPLE_FILES } from "./temple-spawns.mjs";
import { worldHost } from "./entity-runtime.mjs";
import { CHAMBER_FILES } from "./secret-chambers.mjs";

// path -> category; first match wins. Paths are the game's entity files.
const RULES = [
  // the five essences (entity ids are the old internal names: essence_laser = "Essence of Earth", essence_alcohol = "Essence of Spirits")
  ["essence", /\/pickup\/essence_(fire|water|air|laser|alcohol)\.xml$/],
  // the one-off curios: instruments, the Evil Eye, the greed crystal, the refreshing gourds, utility boxes
  ["item", /\/items\/(kantele|flute|leukaluu_kantele)\.xml$|\/pickup\/(evil_eye|greed_curse|gourd|utility_box)\.xml$/],
  ["orb", /\/items\/orbs\/|\/orb_room|physics_gold_orb|\/orb[_.]/],
  ["teleporter", /teleport|portal/],
  // Tiny (the Slime Maggot, a miniboss: loaded by buildings/maggotspot.lua) is the one boss whose entity path has no boss_ in it
  ["boss", /\/boss_|\/animals\/boss|boss_arena|\/(pyramid_boss|boss)\b|\/animals\/maggot_tiny\/maggot_tiny\.xml$/],
  ["heart", /\/pickup\/heart/],
  ["chest", /chest/],
  ["wand", /\/wand_|\/wands\/|wand_ghost|broken_wand/],
  ["potion", /\/pickup\/(potion|powder_stash|jar)/],
  ["perk", /^perk:|\/perk|perk_/],
  ["shop", /shop|necromancer_shop/],
  // the Spell refresher (data/entities/items/pickup/spell_refresh.xml): next to the Full Health Regeneration heart of every holy mountain (temple_altar.lua spawn_hp)
  ["refresher", /\/pickup\/spell_refresh\.xml$/],
  ["spell", /^spell:|\/spell|spell_refresh|action_card/],
  ["book", /\/books\//],
  ["egg", /\/egg_/],
  // the notable pickup stones (thunderstone = Ukkoskivi & friends, the wandstone = Sauvan Ydin) and the runestones
  // (pickup/runestones/; runestone_base is only the shared template)
  ["stone", /\/pickup\/(thunderstone|brimstone|waterstone|stonestone|musicstone|beamstone|poopstone|wandstone)\.xml$|\/pickup\/runestones\/runestone_(?!base)/],
  ["enemy", /\/animals\//],
  ["forge", /\/buildings\/forge_item_check/], // the Forge: throw a broken wand in -> a better wand (before the generic building rule)
  ["building", /\/buildings\//],
  ["prop", /\/props\//],
];
// potions / pouches: what they hold = the entity's own init script (potion.lua, powder_stash.lua, ...)
export const CONTAINER = /\/pickup\/(potion|powder_stash|potion_secret|potion_random_material)\.xml$/;

export const categorize = (entityPath) => {
  for (const [cat, re] of RULES) if (re.test(entityPath)) return cat;
  return "other";
};

// Entities a recorded TRIGGER entity loads when the player touches it (the game's collision_trigger
// scripts): the boss appears at the trigger's position + the script's offset. `via` = that script.
//   dragonspot.lua        collision_trigger: EntityLoad(boss_dragon, x, y)
//   orb_07_pitcheck_b.lua collision_trigger: EntityLoad(boss_pit, x - 160, y + 256)
//   maggotspot.lua        every frame, a player within 220 px: EntityLoad(maggot_tiny, x, y) — Tiny (the maggot spot is an
//                         entity-only entry of _pixel_scenes.xml, at its literal position)
//   boss_spirit/spawner.lua (lake_statue.lua spawn_spirit_spawner loads the spawner): a player within 200 px and HELPLESS_KILLS >= 30
//                         -> spawn_portal.xml at the spawner -> spawn_spirit.lua: EntityLoad(islandspirit, x, y) — the Deer (Tapio's vassal)
//   wizardcave_gate.lua   three eggs thrown at the gate -> wizardcave_gate_monster_spawner.xml at the gate, whose four children load
//                         the Gate Guardian's monsters at the offsets below (LoadEntitiesComponent entity_file + the child's transform).
//                         `group` = the four are ONE boss (one marker, at the gate: gx, gy).
export const TRIGGERED = [
  { from: /\/buildings\/dragonspot\.xml$/, to: "data/entities/animals/boss_dragon.xml", dx: 0, dy: 0, via: "data/scripts/buildings/dragonspot.lua" },
  { from: /\/misc\/orb_07_pitcheck_b\.xml$/, to: "data/entities/animals/boss_pit/boss_pit.xml", dx: -160, dy: 256, via: "data/scripts/buildings/orb_07_pitcheck_b.lua" },
  { from: /\/buildings\/maggotspot\.xml$/, to: "data/entities/animals/maggot_tiny/maggot_tiny.xml", dx: 0, dy: 0, via: "data/scripts/buildings/maggotspot.lua" },
  { from: /\/boss_spirit\/spawner\.xml$/, to: "data/entities/animals/boss_spirit/islandspirit.xml", dx: 0, dy: 0, via: "data/entities/animals/boss_spirit/spawner.lua" },
  ...[["a", 0, 0], ["b", -52, -8], ["c", 52, -8], ["d", -8, -60]].map(([k, dx, dy]) =>
    ({ from: /\/buildings\/wizardcave_gate\.xml$/, to: `data/entities/animals/boss_gate/gate_monster_${k}.xml`, dx, dy, via: "data/scripts/buildings/wizardcave_gate.lua", group: "gate_guardian" })),
];

// The Pacifist chest: every holy mountain loads a workshop_trigger_check_stats_reference marker; when the player walks in having killed
// nothing since the previous holy mountain, workshop_trigger_check_stats.lua loads a chest_random.xml AT that marker (and renames it
// "$item_chest_treasure_pacifist"). A synthetic chest record at each marker, so the chest lane opens it like any other chest.
export const PACIFIST = { from: /\/buildings\/workshop_trigger_check_stats_reference\.xml$/, to: "data/entities/items/pickup/chest_random.xml", via: "data/scripts/buildings/workshop_trigger_check_stats.lua" };

// the price tag the game's own shop Lua put on an entity (ItemCostComponent `cost`, entity-runtime.mjs) + whether it is the shop's sale item
export const priceOf = (e) => (e.price !== undefined ? { price: e.price, ...(e.sale ? { sale: true } : {}) } : {});

// world = an ensureWorld() result (awaited). Returns [{ path, x, y, fn, source, category, price?, sale? }].
export function collectSpawns(world) {
  const out = [];
  const push = (e, source) => out.push({ path: e.path, x: e.x, y: e.y, fn: e.fn ?? null, source, category: categorize(e.path), ...(e.wand ? { wand: e.wand } : {}), ...(e.place ? { place: e.place } : {}), ...priceOf(e) });
  for (const a of world.wangSceneLog ?? []) for (const e of a.entities ?? []) push(e, "wang");
  for (const e of world.imageSpawnEntities ?? []) push(e, "scene");
  for (const e of world.workEntities ?? []) push(e, "work");
  // the holy-mountain family is owned by the temple lane (shared perk deal); the init lane skips it
  // A full world has no `initEntities`: run the init lane in ITS canonical order (biome / area / chunk, the spawn-only world's), reusing
  // the runs the render already made. `initLaneEntities` (the runs in the order a cache was filled = the render's) is only for a bare world
  // without a config: its order, and its completeness, would depend on what had been rendered.
  const initEntities = world.initEntities ?? (world.config ? runInitLane(world.dataDir, world.config, world.seed, world.pwDx ?? 0, world.pwW) : initLaneEntities(world.dataDir, world.seed, world.pwDx ?? 0));
  for (const e of initEntities) if (!TEMPLE_FILES.test(e.file ?? "") && !(world.chamberEntities && CHAMBER_FILES.test(e.file ?? ""))) push(e, "init");
  for (const e of world.chamberEntities ?? []) push(e, "init");
  if (world.config) {
    world.templeSpawns ??= buildTempleSpawns(world, { flags: world.flags });
    for (const e of world.templeSpawns.entities) push(e, "temple");
  }
  for (const sc of loadPixelSceneTable(world.dataDir, world.pixelTable)) {
    // the table's literal positions are TRUE world x (it lists the parallel copies itself): a parallel world
    // keeps only the entries inside its own span (the main world keeps the whole table, as before)
    if (world.pw && Math.floor((sc.x + world.pwW / 2) / world.pwW) !== world.pw) continue;
    if (sc.entityOnly && sc.entity) push({ path: sc.entity, x: sc.x, y: sc.y, fn: null }, "static");
  }
  // what each potion / pouch holds (the unlock set does not matter here: no spell is picked)
  if (world.dataDir && out.some((e) => CONTAINER.test(e.path))) {
    const host = worldHost(world, { flags: world.flags });
    for (const e of out) {
      if (!CONTAINER.test(e.path)) continue;
      const m = host.describePotion(host.loadEntity(e.path, e.x, e.y).id);
      if (m) e.materials = m.materials;
    }
  }
  // bosses (and other things) that a trigger entity loads on touch
  for (const e of [...out]) {
    for (const t of TRIGGERED) if (t.from.test(e.path)) out.push({ path: t.to, x: e.x + t.dx, y: e.y + t.dy, fn: null, source: "triggered", via: t.via, category: categorize(t.to), ...(t.group ? { group: t.group, gx: e.x, gy: e.y } : {}) });
    if (PACIFIST.from.test(e.path)) out.push({ path: PACIFIST.to, x: e.x, y: e.y, fn: null, source: "triggered", via: PACIFIST.via, category: categorize(PACIFIST.to), pacifist: true });
  }
  return out;
}
