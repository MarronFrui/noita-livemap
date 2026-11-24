// The NEW GAME+ biome map, from the game's own script: data/biome_impl/biome_map_newgame_plus.lua is run
// (BiomeMapSetSize / LoadImage / SetPixel / GetPixel are the only engine calls it makes besides the RNG).
// Its SetRandomSeed(4573, 4621) is the Lua binding's = world seed + NG+ count (C202), so the map is a
// function of (seed, ng). Also yields the 11 orb cells (orb_list, biome-map coordinates minus (32, 14)).
import path from "node:path";
import fengari from "fengari";
import { EntityHost } from "./entity-runtime.mjs";

const { lua, to_jsstring } = fengari;
const argNum = (L, i) => (lua.lua_isnumber(L, i) ? lua.lua_tonumber(L, i) : 0);
const argStr = (L, i) => (lua.lua_type(L, i) === lua.LUA_TSTRING ? to_jsstring(lua.lua_tostring(L, i)) : "");
import { readPng } from "./images.mjs";

export const NGP_SCRIPT = "data/biome_impl/biome_map_newgame_plus.lua";

// Returns { width, height, pixels: Uint32Array (0xAARRGGBB), orbs: [[dx, dy] x 11], errors }.
export function generateNgPlusMap(dataDir, seed, ng) { return runBiomeMapScript(dataDir, seed, ng, NGP_SCRIPT); }

// Runs ANY biome-map script (the BIOME_MAP magic number: data/scripts/biome_map.lua, the NG+ script, a game mode's
// mods/<mod>/files/biome_map.lua) in the Lua host and returns the map it painted. Same engine calls for all of them.
// `orbs` = the script's orb_list (utilities.lua) when it has one — the NG+ script's own; a mode map paints its orb
// cells directly into the pixels.
export function runBiomeMapScript(dataDir, seed, ng, script) {
  const h = new EntityHost(dataDir, seed, { ng });
  let W = 0, H = 0, px = new Uint32Array(0);
  h.reg("SessionNumbersGetValue", () => String(ng));
  h.reg("BiomeMapSetSize", (L, n) => { W = Math.trunc(argNum(L, 1)); H = Math.trunc(argNum(L, 2)); px = new Uint32Array(W * H); });
  h.reg("BiomeMapLoadImage", (L) => {
    const png = readPng(path.join(dataDir, argStr(L, 3).replace(/^data\//, "")));
    const x0 = Math.trunc(argNum(L, 1)), y0 = Math.trunc(argNum(L, 2));
    for (let y = 0; y < png.height; y++) for (let x = 0; x < png.width; x++) {
      const q = 4 * (y * png.width + x);
      px[(y + y0) * W + x + x0] = ((0xff000000 | (png.data[q] << 16) | (png.data[q + 1] << 8) | png.data[q + 2]) >>> 0);
    }
  });
  // colours are ARGB numbers; lua_tointeger keeps the low 32 bits
  const col = (v) => (Math.trunc(v) >>> 0);
  h.reg("BiomeMapSetPixel", (L) => {
    const x = Math.trunc(argNum(L, 1)), y = Math.trunc(argNum(L, 2));
    if (x >= 0 && y >= 0 && x < W && y < H) px[y * W + x] = col(argNum(L, 3));
  });
  h.reg("BiomeMapGetPixel", (L) => {
    const x = Math.trunc(argNum(L, 1)), y = Math.trunc(argNum(L, 2));
    return x >= 0 && y >= 0 && x < W && y < H ? px[y * W + x] : 0;
  });
  h.reg("GameGetWorldStateEntity", () => 0);
  h.runFile(script);
  const orbs = [];
  h.reg("ORB_OUT", (L) => { orbs[argNum(L, 1) - 1] = [argNum(L, 2), argNum(L, 3)]; });
  h.run(`for i = 1, #orb_list do ORB_OUT(i, orb_list[i][1], orb_list[i][2]) end`, "orbs");
  return { width: W, height: H, pixels: px, orbs, errors: h.errors };
}

// ---- the NG+ orbs in world px ----
// Each orb cell holds an orb-room biome (colour 0xFFFFD1xx; the pyramid-top / floating-island cells are
// ordinary biomes). The orb entity is loaded by that biome's own Lua: its init() loads the room scene at
// the chunk origin and the orb's spawn trigger (a px of the scene) calls spawn_orb. The NG+ map is 64
// wide, so chunk (cx, cy) has its origin at ((cx - 32) * 512, (cy - 14) * 512).
// Returns [{ index, cell: [cx, cy], x, y, path, biome }] for every orb entity those scripts load.
import fs from "node:fs";
import { loadWangScriptsCsv, sceneTriggerCalls } from "./wang-scenes.mjs";

export function ngPlusOrbs(dataDir, seed, ng) {
  const map = generateNgPlusMap(dataDir, seed, ng);
  const xml = fs.readFileSync(path.join(dataDir, "biome/_biomes_all.xml"), "utf-8");
  const byColor = new Map();
  for (const m of xml.matchAll(/<Biome\b([^>]*)>/g)) {
    const f = m[1].match(/biome_filename="([^"]*)"/)?.[1], c = m[1].match(/\bcolor="([0-9a-fA-F]{8})"/)?.[1];
    if (f && c) byColor.set((parseInt(c, 16) >>> 0), f);
  }
  const csv = loadWangScriptsCsv(dataDir);
  const readImage = (rel) => { try { return readPng(path.join(dataDir, rel.replace(/^data\//, ""))); } catch { return null; } };
  const out = [];
  map.orbs.forEach(([dx, dy], i) => {
    const cx = dx + 32, cy = dy + 14;
    const file = byColor.get(map.pixels[cy * map.width + cx]);
    const lua = file && fs.readFileSync(path.join(dataDir, file.replace(/^data\//, "")), "utf-8").match(/lua_script="([^"]*)"/)?.[1];
    if (!lua) return;
    const host = new EntityHost(dataDir, seed, { ng, script: lua, table: csv });
    const x = dx * 512, y = dy * 512;
    const n0 = host.scenes.length;
    host.call("init", x, y, 512, 512);
    sceneTriggerCalls(host, host.scenes.slice(n0).filter((s) => s.mat).map((s) => ({ mat: s.mat, callX: s.x, callY: s.y })), readImage);
    for (const e of host.entities) if (/\/items\/orbs\//.test(e.path)) out.push({ index: i + 1, cell: [cx, cy], x: e.x, y: e.y, path: e.path, biome: file.split("/").pop() });
  });
  return out;
}
