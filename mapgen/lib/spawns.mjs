// The unified SPAWN list of one world: every entity the game's own scripts load
// at world generation, from the three lanes that exist so far:
//   - "wang"   : the wang areas' spawn colours + the triggers inside the scenes
//                those functions place (world.wangSceneLog[].entities, game-frame px)
//   - "scene"  : the trigger px inside the spliced / fixed scene images, run through the
//                hosting biome's Lua (world.imageSpawnEntities, game-frame px)
//   - "init"   : the scenes each chunk's init() loads (orbroom.png, ...) and the triggers in them
//   - "temple" : the holy mountains (lib/temple-spawns.mjs): shop spells, the perk deck, fixtures
//   - "static" : the fixed-scene table's entity-only entries (_pixel_scenes*.xml
//                just_load_an_entity), at their literal (pos_x, pos_y)
// NOT YET covered (ISSUES I69): any template biome whose spawn colours sit in a wang_template image.
// Entity positions are the game's WORLD px (what EntityLoad received).
import { loadPixelSceneTable, initLaneEntities } from "./template-render.mjs";
import { buildTempleSpawns, TEMPLE_FILES } from "./temple-spawns.mjs";

// path -> category; first match wins. Paths are the game's entity files.
const RULES = [
  ["orb", /\/items\/orbs\/|\/orb_room|physics_gold_orb|\/orb[_.]/],
  ["teleporter", /teleport|portal/],
  ["boss", /\/boss_|\/animals\/boss|boss_arena|\/(pyramid_boss|boss)\b/],
  ["heart", /\/pickup\/heart/],
  ["chest", /chest/],
  ["wand", /\/wand_|\/wands\/|wand_ghost|broken_wand/],
  ["potion", /\/pickup\/(potion|powder_stash|jar)/],
  ["perk", /^perk:|\/perk|perk_/],
  ["shop", /shop|necromancer_shop/],
  ["spell", /^spell:|\/spell|spell_refresh|action_card/],
  ["book", /\/books\//],
  ["egg", /\/egg_/],
  ["enemy", /\/animals\//],
  ["building", /\/buildings\//],
  ["prop", /\/props\//],
];
export const categorize = (entityPath) => {
  for (const [cat, re] of RULES) if (re.test(entityPath)) return cat;
  return "other";
};

// world = an ensureWorld() result (awaited). Returns [{ path, x, y, fn, source, category }].
export function collectSpawns(world) {
  const out = [];
  const push = (e, source) => out.push({ path: e.path, x: e.x, y: e.y, fn: e.fn ?? null, source, category: categorize(e.path), ...(e.wand ? { wand: e.wand } : {}) });
  for (const a of world.wangSceneLog ?? []) for (const e of a.entities ?? []) push(e, "wang");
  for (const e of world.imageSpawnEntities ?? []) push(e, "scene");
  // the holy-mountain family is owned by the temple lane (shared perk deal); the init lane skips it
  for (const e of initLaneEntities(world.dataDir, world.seed)) if (!TEMPLE_FILES.test(e.file ?? "")) push(e, "init");
  if (world.config) {
    world.templeSpawns ??= buildTempleSpawns(world, { flags: world.flags });
    for (const e of world.templeSpawns.entities) push(e, "temple");
  }
  for (const sc of loadPixelSceneTable(world.dataDir)) {
    if (sc.entityOnly && sc.entity) push({ path: sc.entity, x: sc.x, y: sc.y, fn: null }, "static");
  }
  return out;
}
