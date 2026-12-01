// What a chest holds, as the game's own pickup script decides it: load the chest entity at its spawn
// position (the engine stamps its PositionSeedComponent with it) and run its `on_open` — the script
// does SetRandomSeed(pos + (509.7, 683.1)) and drops the reward (gold, potions, spells, wands,
// hearts, runestones, ...). Everything is a function of (world seed, spawn position).
import { worldHost } from "./entity-runtime.mjs";

// rec = { path, x, y } (a spawn record of a chest entity). Returns the entities the opening loads.
export function openChest(host, rec) {
  const e = host.loadEntity(rec.path, rec.x, rec.y);
  const hook = e.comps.find((c) => c.type === "LuaComponent" && c.attrs.get("script_item_picked_up"));
  if (!hook) return null;
  const n0 = host.entities.length;
  const ok = host.callInEnv(hook.attrs.get("script_item_picked_up"), "on_open", e.id);
  if (!ok) return null;
  return host.entities.slice(n0).map((r) => ({
    path: r.path, x: r.x, y: r.y, id: r.id,
    ...(/\/items\/wand|\/wands\//.test(r.path) ? { wand: host.describeWand(r.id) } : {}),
    ...(host.ents.get(r.id)?.materials ? { materials: host.describePotion(r.id).materials } : {}),
  }));
}

// the three chests + the Utility box: its script (items/utility_box.lua) has the same on_open (SetRandomSeed(pos + (509.7, 683.1)) ->
// drop_random_reward), only the spell cards it can drop are utility / modifier ones
export const isChestPath = (p) => /\/pickup\/(chest_(random|random_super|leggy)|utility_box)\.xml$/.test(p);

// spawns = collectSpawns(world); returns [{ chest: rec, contents }] for every openable chest.
export function chestContents(world, spawns, { flags = world.flags ?? new Set() } = {}) {
  const host = worldHost(world, { flags });
  const out = [];
  for (const rec of spawns) {
    if (!isChestPath(rec.path)) continue;
    out.push({ chest: rec, contents: openChest(host, rec) });
  }
  out.errors = host.errors;
  return out;
}
