// The HOLY MOUNTAIN spawn lane: the temple family's init() + the spawn triggers in the scenes it
// loads, run as the game's real Lua through the full entity runtime (EntityHost), so the spell shops
// (GetRandomAction), the perk deck (perk.lua) and the altar fixtures come from the scripts.
//
// ORDER (a documented stand-in, ISSUES A29): the perk deck is dealt in the order the holy mountains
// LOAD (GlobalsGetValue "TEMPLE_NEXT_PERK_INDEX" advances per altar). The game loads them as the player
// reaches them; this lane runs the chunks by depth (y), then x — the usual top-to-bottom route.
import { loadWangScriptsCsv, sceneTriggerCalls } from "./wang-scenes.mjs";
import { worldHost } from "./entity-runtime.mjs";
import { biomeAt } from "./biomes.mjs";
import { readPng } from "./images.mjs";
import fs from "node:fs";
import path from "node:path";

export const TEMPLE_FILES = /(?:^|\/)temple_(?:wall|wall_ending|altar|altar_left|altar_right|altar_right_snowcastle|altar_right_snowcave|altar_secret)(?:_empty)?\.xml$/;

// world = loadWangWorld/ensureWorld result ({ config, dataDir, seed }); opts.flags = the persistent flag Set.
// The run state (globalsMap, runFlags) is returned so a LATER lane (the placed scenes' triggers: the
// seventh holy mountain is a fixed scene) continues the same perk deal.
// Returns { chunks: [{ file, tx, ty, x, y }], entities: [{ path, x, y, fn, id, kind, chunk, wand, price?, sale? }], errors } (price = the shop item's ItemCostComponent cost).
export function buildTempleSpawns(world, { flags = new Set() } = {}) {
  const { config, dataDir, seed } = world;
  const chunks = [];
  for (const [, def] of config.biomes) {
    if (!TEMPLE_FILES.test(def.filename) || !def.luaScript) continue;
    for (const a of def.areas ?? []) {
      for (let ty = a.y1; ty <= a.y2; ty++) {
        for (let tx = a.x1; tx <= a.x2; tx++) {
          const at = biomeAt(config, tx, ty);
          if (at?.biome === def) chunks.push({ def, file: def.filename.split("/").pop(), tx, ty, x: (tx - config.originX) * 512, y: (ty - 14) * 512 });
        }
      }
    }
  }
  chunks.sort((p, q) => p.y - q.y || p.x - q.x);
  const csv = loadWangScriptsCsv(dataDir);
  const globalsMap = new Map(), runFlags = new Set(), hosts = new Map();
  const readImage = (rel) => { try { return readPng(path.join(dataDir, rel.replace(/^data\//, ""))); } catch { return null; } };
  const entities = [], errors = [];
  for (const ch of chunks) {
    let host = hosts.get(ch.def.luaScript);
    if (!host) {
      host = worldHost(world, { script: ch.def.luaScript, table: csv, globalsMap, runFlags, flags });
      hosts.set(ch.def.luaScript, host);
    }
    const n0 = host.scenes.length, e0 = host.entities.length;
    host.call("init", ch.x, ch.y, 512, 512);
    const loaded = host.scenes.slice(n0).filter((s) => s.mat).map((s) => ({ mat: s.mat, callX: s.x, callY: s.y }));
    sceneTriggerCalls(host, loaded, readImage);
    for (const e of host.entities.slice(e0)) {
      const wand = /\/items\/wand|\/wands\//.test(e.path) ? host.describeWand(e.id) : null; // the generated stats + spells
      entities.push({ path: e.path, x: e.x, y: e.y, fn: e.fn, id: e.id, kind: e.kind, chunk: `${ch.file}@${ch.tx},${ch.ty}`, wand, ...(e.price !== undefined ? { price: e.price, ...(e.sale ? { sale: true } : {}) } : {}) });
    }
  }
  for (const h of hosts.values()) errors.push(...h.errors);
  return { chunks: chunks.map(({ def, ...c }) => c), entities, errors, globalsMap, runFlags };
}
