// The SECRET CHAMBERS' contents: the three small biomes the portals of the world lead to —
//   excavationsite_cube_chamber  the Meditation Chamber behind the Coal Pits' black cube          (1 wand)
//   snowcave_secret_chamber      the snowy cavern behind the Buried Eye                           (2 wands)
//   snowcastle_hourglass_chamber the Eye Room behind the Hourglass Chamber's Unstable Teleportatium (8 random spells)
// Each is a one-chunk biome whose init() loads one scene image (cube_chamber / secret_chamber / hourglass_chamber .png); the trigger px
// inside it call the biome's own Lua (spawn_wands, spawn_items -> make_random_card, spawn_teleporter).
//
// The init lane (template-render.mjs runInitScenes) already runs those px, but on the bare wang-scenes host: it has no card API, so
// make_random_card never recorded the Eye Room's eight spells. The spell picks also depend on the unlock set (make_random_card draws
// until it finds a card the player has unlocked), exactly like the shops' — so this is a report-time pass on the full entity runtime
// under the report's own flags, the way the Work rows' lane (workEntities) is. collectSpawns uses these entities INSTEAD of the init
// lane's own for these three biome files.
import { loadWangScriptsCsv, sceneTriggerCalls } from "./wang-scenes.mjs";
import { worldHost } from "./entity-runtime.mjs";
import { biomeAt } from "./biomes.mjs";
import { readPng } from "./images.mjs";
import path from "node:path";

// biome file (last path part) -> what the chamber is called in the report (`place` of its entities)
export const CHAMBERS = {
  "excavationsite_cube_chamber.xml": "meditation_chamber",
  "snowcave_secret_chamber.xml": "buried_eye_chamber",
  "snowcastle_hourglass_chamber.xml": "eye_room",
};
export const CHAMBER_FILES = /(?:excavationsite_cube_chamber|snowcave_secret_chamber|snowcastle_hourglass_chamber)\.xml$/;

// world = a built world ({ config, dataDir, ... }); flags = the unlocked-spell set. -> [{ path, x, y, fn, id, kind, place }] (game-frame px)
// Cached per flag set on the world (the spell picks follow the unlocks).
export function chamberEntities(world, flags) {
  const key = [...flags].sort().join("|");
  world.chamberEntitiesByFlags ??= new Map();
  const hit = world.chamberEntitiesByFlags.get(key);
  if (hit) return hit;
  const csv = loadWangScriptsCsv(world.dataDir);
  const readImage = (rel) => { try { return readPng(path.join(world.dataDir, rel.replace(/^data\//, ""))); } catch { return null; } };
  const out = [];
  for (const [, def] of world.config.biomes) {
    const place = CHAMBERS[def.filename.split("/").pop()];
    if (!place || !def.luaScript) continue;
    for (const area of def.areas ?? []) for (let ty = area.y1; ty <= area.y2; ty++) for (let tx = area.x1; tx <= area.x2; tx++) {
      if (biomeAt(world.config, tx, ty)?.biome !== def) continue;
      const host = worldHost(world, { script: def.luaScript, table: csv, flags });
      const x = (tx - world.config.originX) * 512, y = (ty - 14) * 512;
      const n0 = host.scenes.length, e0 = host.entities.length;
      host.call("init", x, y, 512, 512);
      const loaded = host.scenes.slice(n0).filter((s) => s.mat).map((s) => ({ mat: s.mat, callX: s.x, callY: s.y }));
      sceneTriggerCalls(host, loaded, readImage);
      for (const e of host.entities.slice(e0)) out.push({ path: e.path, x: e.x, y: e.y, fn: e.fn, id: e.id, kind: e.kind, place });
    }
  }
  world.chamberEntitiesByFlags.set(key, out);
  return out;
}
