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
export function generateNgPlusMap(dataDir, seed, ng) {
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
  h.runFile(NGP_SCRIPT);
  const orbs = [];
  h.reg("ORB_OUT", (L) => { orbs[argNum(L, 1) - 1] = [argNum(L, 2), argNum(L, 3)]; });
  h.run(`for i = 1, #orb_list do ORB_OUT(i, orb_list[i][1], orb_list[i][2]) end`, "orbs");
  return { width: W, height: H, pixels: px, orbs, errors: h.errors };
}
