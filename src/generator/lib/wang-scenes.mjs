// The wang SPAWN-SCENE lane — the art the game loads INTO the wang layers.
//
// The wang fill (generate-exact.mjs) yields the area's out_map; the game then
// walks every out_map pixel and, when its colour is a registered spawn colour,
// calls the biome script's Lua function at that cell's world position. A
// family of those functions LoadPixelScene() pre-drawn art into the world —
// the blocked-out rooms (has-path.mjs blockOutRooms: the oil tanks, coal pits,
// shrines, gunpowder pools, puzzle rooms) and the free-standing structures
// (load_structures, load_pillar, load_catwalk, the snowcastle panels, the
// crypt's background scenes…). Without this lane those cells render as the
// bare black room the template leaves for the art (the "missing tiles").
//
// Law (all from the game's own files, nothing fitted):
//   - colour → function table = data/scripts/wang_scripts.csv (the engine's
//     defaults: ffff0aff load_pixel_scene, ffff0080 load_pixel_scene2, …)
//     overridden by the biome script's RegisterSpawnFunction(colour, name);
//     0xffffeedd "init" = the per-chunk init, owned by template-render.mjs.
//   - the call = name(x, y) with (x, y) = the engine's spawn-record position
//     10·t − 5 − G (0x909370, C191; see areaSceneCalls below).
//   - the functions run as the REAL biome Lua (fengari VM), with the engine
//     API the scene path needs backed by the byte-exact ports: SetRandomSeed /
//     Random / ProceduralRandom* = wang-js.mjs seededPrng (the Lua-oracle-
//     validated SetRandomSeed port), arities per the exe's own API doc strings
//     (Random(): float, Random(a): int 0..a, Random(a,b): int a..b;
//     ProceduralRandom(x,y): float, (x,y,a): int 0..a, (x,y,a,b): a..b).
//   - LoadPixelScene(mat, vis, x, y, bg, …, load_even_if_duplicate = false):
//     recorded; a repeat of the same (mat, vis, x, y) is dropped (the
//     duplicate rule in the signature).
//   - EntityLoad(path, x, y): recorded in host.entities (the spawn overlay,
//     lib/spawns.mjs); it returns a fresh integer id. Every other engine call
//     = a no-op (CamelCase globals resolve to a stub).
// Known approximation: the call ORDER (row-major per area, areas in
// world.areas order) stands in for the game's chunk-streaming order; it only
// matters for is_unique scene tables (a unique scene is spent on first load).

import { readTextCached } from "./data-cache.mjs";
import { modsOfDataDir } from "./game-mode.mjs";
import fs from "node:fs";
import path from "node:path";
import fengari from "fengari";
import { seededPrng } from "./wang-js.mjs";

const { lua, lauxlib, lualib, to_luastring, to_jsstring } = fengari;

// lua_tointeger of the game's lua51.dll = LuaJIT 2.0.4's: adds the magic
// 2^52 + 2^51 (the double at 0x1004f1c8) and keeps the low word = round-to-
// nearest-EVEN (byte-read, dig A26). Every Random / RandomDistribution /
// GetRandomActionWithType int argument goes through it.
export function roundHalfEven(v) {
  const f = Math.floor(v), d = v - f;
  if (d < 0.5) return f;
  if (d > 0.5) return f + 1;
  return f % 2 === 0 ? f : f + 1;
}

export const INIT_COLOR = 0xffeedd; // the per-chunk init — template-render's lane

// The engine's platform raytrace (C194; X226): the binding 0x7edc90 reads the
// four args as f32 and pre-sets out = (0, 0); the tracer 0x66bfb0 steps a unit
// vector from p1, testing each NEW integer cell (trunc, toward zero) with the
// predicate, while |pos − p1|² < min(round(|d|²), 2^20), at most 1024 steps:
//   - |d|² rounds to 0: out = p1, hit = blocks(trunc p2);
//   - a blocking cell: hit, out = the last position whose cell passed (p1 if
//     the first new cell blocks);
//   - the walk ends: miss, out = p2; > 1024 steps: miss, out stays (0, 0).
// Returns [did_hit, hit_x, hit_y].
export function raytracePlatforms(x1, y1, x2, y2, blocks) {
  const f = Math.fround;
  x1 = f(x1); y1 = f(y1); x2 = f(x2); y2 = f(y2);
  const dx = f(x2 - x1), dy = f(y2 - y1);
  const len2 = f(f(dx * dx) + f(dy * dy));
  const n = Math.trunc(f(len2 + 0.5));
  const len = f(Math.sqrt(len2));
  const ux = len > 0 ? f(dx / len) : 0, uy = len > 0 ? f(dy / len) : 0;
  if (n <= 0) return [!!blocks(Math.trunc(x2), Math.trunc(y2)), x1, y1];
  const lim = f(Math.min(n, 0x100000));
  let px = x1, py = y1, lastX = x1, lastY = y1;
  const d2 = () => { const a = f(px - x1), b = f(py - y1); return f(f(a * a) + f(b * b)); };
  for (let i = 1; d2() < lim; i++) {
    if (i > 0x400) return [false, 0, 0];
    px = f(px + ux); py = f(py + uy);
    const cx = Math.trunc(px), cy = Math.trunc(py);
    if (cx === Math.trunc(lastX) && cy === Math.trunc(lastY)) continue;
    if (blocks(cx, cy)) return [true, lastX, lastY];
    lastX = px; lastY = py;
  }
  return [false, x2, y2];
}

// data/scripts/wang_scripts.csv → Map(rgb24 → function name)
export function loadWangScriptsCsv(dataDir) {
  const out = new Map();
  let txt = "";
  try {
    txt = fs.readFileSync(path.join(dataDir, "scripts/wang_scripts.csv"), "utf-8");
  } catch {
    return out;
  }
  for (const line of txt.split(/\r?\n/)) {
    if (!line || line.startsWith("#")) continue;
    const [col, name] = line.split(",");
    if (!col || !name) continue;
    out.set(Number.parseInt(col, 16) & 0xffffff, name.trim());
  }
  return out;
}

// ---------------------------------------------------------------- Lua host --
const pushJs = (L, v) => {
  if (v === undefined || v === null) lua.lua_pushnil(L);
  else if (typeof v === "boolean") lua.lua_pushboolean(L, v);
  else if (typeof v === "number") {
    if (Number.isInteger(v) && Math.abs(v) < 2 ** 31) lua.lua_pushinteger(L, v);
    else lua.lua_pushnumber(L, v);
  } else lua.lua_pushstring(L, to_luastring(String(v)));
};
const argStr = (L, i) => (lua.lua_type(L, i) === lua.LUA_TSTRING ? to_jsstring(lua.lua_tostring(L, i)) : "");
const argNum = (L, i) => (lua.lua_isnumber(L, i) ? lua.lua_tonumber(L, i) : 0);

// the Lua prelude: 5.1/LuaJIT names the scripts use + the engine-stub fallback
const PRELUDE = `
unpack = unpack or table.unpack
math.pow = math.pow or function(a, b) return a ^ b end
loadstring = loadstring or load
bit = bit or {
  band = function(a, b) return a & b end, bor = function(a, b) return a | b end,
  bxor = function(a, b) return a ~ b end, lshift = function(a, b) return a << b end,
  rshift = function(a, b) return a >> b end, bnot = function(a) return ~a end,
}
setmetatable(_G, { __index = function(t, k)
  if type(k) == "string" and string.match(k, "^%u%l") then return function() end end
  return nil
end })
`;

// A Lua source is parsed ONCE per process: the first load dumps the chunk's bytecode, every later load of the same
// (name, source) — each EntityHost / WangLuaHost is a fresh Lua state, and an entity's init script is re-run per load —
// undumps it (8x faster than the fengari lexer + parser on gun_actions.lua, ~7.8 s of a 42 s report build).
// The chunk runs exactly as before (its own _ENV upvalue, same top-level effects); only the parse is skipped.
const chunkCache = new Map(); // name -> { src, bytes }
export function loadChunk(L, src, name) {
  const hit = chunkCache.get(name);
  if (hit && hit.src === src) return lauxlib.luaL_loadbuffer(L, hit.bytes, null, to_luastring(name));
  const st = lauxlib.luaL_loadbuffer(L, to_luastring(src), null, to_luastring(name));
  if (st === lua.LUA_OK) {
    const parts = [];
    lua.lua_dump(L, (_L, p, sz) => { parts.push(Uint8Array.from(p.subarray(0, sz))); return 0; }, null, false);
    const bytes = new Uint8Array(parts.reduce((n, a) => n + a.length, 0));
    let o = 0;
    for (const a of parts) { bytes.set(a, o); o += a.length; }
    chunkCache.set(name, { src, bytes });
  }
  return st;
}
export const chunkCacheSize = () => chunkCache.size;

export class WangLuaHost {
  constructor(dataDir, scriptRel, seed, engineTable) {
    this.dataDir = dataDir;
    this.seed = seed >>> 0;
    this.rng = null;
    this.scenes = [];
    this.entities = [];
    this.nextEntityId = 1;
    this.seen = new Set();
    this.table = new Map(engineTable);
    // every RegisterSpawnFunction(colour, name) the script made, in call order: the engine's per-script function list is built in this
    // order (AddScriptColor 0x7eb020), so the Work lane (lib/work-spawns.mjs) needs it, not only the colour -> name map
    this.registered = [];
    this.errors = [];
    // PARALLEL WORLDS: the generator works in the main world's frame; a parallel world's spawn functions see the
    // same cell at x + pw·W (the engine's world x, W = the map width in px; NG+ loses 8 px per world, Telescope
    // getWorldSize). call() shifts the position handed to Lua (so SetRandomSeed / ProceduralRandom / EntityLoad
    // all see the true world x); recorded entities keep that true x, recorded scenes / backdrops are shifted
    // BACK so the render lanes stay in the generator frame. pwW also feeds GetParallelWorldPosition.
    this.pwDx = 0;
    this.pwW = 70 * 512;
    // how Random(a, b) turns a Lua number into an int: lua_tointeger (A26)
    this.roundArg = roundHalfEven;
    const L = (this.L = lauxlib.luaL_newstate());
    lualib.luaL_openlibs(L);
    this.run(PRELUDE, "prelude");
    const loaded = new Set();
    const reg = (name, fn) => {
      lua.lua_pushjsfunction(L, (Ls) => {
        const r = fn(Ls, lua.lua_gettop(Ls));
        if (Array.isArray(r)) { r.forEach((v) => pushJs(Ls, v)); return r.length; }
        if (r === undefined) return 0;
        pushJs(Ls, r);
        return 1;
      });
      lua.lua_setglobal(L, to_luastring(name));
    };
    const doFile = (Ls, once) => {
      const rel = argStr(Ls, 1);
      if (once && loaded.has(rel)) return undefined;
      loaded.add(rel);
      this.runFile(rel);
      return undefined;
    };
    reg("dofile_once", (Ls) => doFile(Ls, true));
    reg("dofile", (Ls) => doFile(Ls, false));
    reg("print", () => undefined);
    reg("print_error", () => undefined);
    reg("RegisterSpawnFunction", (Ls) => {
      this.table.set(argNum(Ls, 1) & 0xffffff, argStr(Ls, 2));
      this.registered.push([argNum(Ls, 1) & 0xffffff, argStr(Ls, 2)]);
      return undefined;
    });
    reg("SetRandomSeed", (Ls) => {
      this.rng = seededPrng(this.seed, argNum(Ls, 1), argNum(Ls, 2));
      return undefined;
    });
    reg("Random", (Ls, n) => {
      this.rng ??= seededPrng(this.seed, 0, 0);
      // Random() = (float)u + 0.0f pushed as a number (float32!); Random(a) / Random(a, b)
      // = trunc(u * (b - a + 1)) + a on the double u (binding 0x832f00, A26)
      if (n === 0) return Math.fround(this.rng.nextK());
      if (n === 1) return this.rng.randomK(0, this.roundArg(argNum(Ls, 1)));
      return this.rng.randomK(this.roundArg(argNum(Ls, 1)), this.roundArg(argNum(Ls, 2)));
    });
    // I68 / C205 (bindings 0x833420 Randomf, 0x834170 ProceduralRandom, 0x834840 ProceduralRandomf, read dig-round-3): every draw = poro Next()
    // (0x10098c0, the K scale = nextK); the float forms compute in float32 (mulss / subss / addss on cvtsd2ss'd operands) and push the float as a double;
    // 0 / 2 args of the Procedural pair push the raw double u. all arms byte-read (I68 round 5, src/research/tests/research-test/i68-procedural-bytes.test.mjs);
    // ProceduralRandomf 3 args = float u·a. Both Procedural seed = SetRandomSeed(worldSeed + NG, x, y) (0x9119d0 + [0x1328010], x / y f64).
    const f = Math.fround;
    const flerp = (u, a, b) => f(f(f(u) * f(f(b) - f(a))) + f(a)); // (float)u * (b - a) + a
    reg("Randomf", (Ls, n) => {
      this.rng ??= seededPrng(this.seed, 0, 0);
      const u = this.rng.nextK();
      if (n === 0) return f(u);
      if (n === 1) return flerp(u, 0, argNum(Ls, 1));
      return flerp(u, argNum(Ls, 1), argNum(Ls, 2));
    });
    const proc = (asInt) => (Ls, n) => {
      const g = seededPrng(this.seed, argNum(Ls, 1), argNum(Ls, 2));
      const u = g.nextK();
      // 0x834ef0 ProceduralRandomi, 2 args (byte-read, I68 round 5): r = u<0 ? u-0.5 : u+0.5 (0.5 = f64 @0x11dfdd8), pushed as an INTEGER via ftol (= trunc, so 0 / 1)
      if (n <= 2) return asInt ? Math.trunc(u < 0 ? u - 0.5 : u + 0.5) : u;
      if (n === 3) return asInt ? Math.trunc(u * (Math.trunc(argNum(Ls, 3)) + 1)) : flerp(u, 0, argNum(Ls, 3));
      if (asInt) { const a = Math.trunc(argNum(Ls, 3)), b = Math.trunc(argNum(Ls, 4)); /* lua_tointeger = trunc */ return a + Math.trunc(u * (b - a + 1)); }
      return flerp(u, argNum(Ls, 3), argNum(Ls, 4));
    };
    // 0x834170 (byte-read round 4: 3 args = lua_tointeger(a) → trunc(u·(a+1)) pushed as an INTEGER @0x83460b..0x834629; 4 args = lua_tonumber a, b → float32 (u·(b−a)+a) @0x8347df..0x8347eb)
    const procPlain = proc(false);
    reg("ProceduralRandom", (Ls, n) => {
      if (n !== 3) return procPlain(Ls, n);
      const g = seededPrng(this.seed, argNum(Ls, 1), argNum(Ls, 2));
      return Math.trunc(g.nextK() * (Math.trunc(argNum(Ls, 3)) + 1));
    });
    reg("ProceduralRandomf", proc(false));
    reg("ProceduralRandomi", proc(true));
    // the world index of x (0 = main, ±1 = east / west): the main world spans [-W/2, W/2)
    reg("GetParallelWorldPosition", (Ls) => [Math.floor((argNum(Ls, 1) + this.pwW / 2) / this.pwW), 0]);
    // RaytracePlatforms (0x8227d0 → 0x7edc90 → the tracer 0x66bfb0, C194):
    // the byte-exact walk; the cell predicate ("a cell a character can stand
    // on") = this.blocksAt(x, y) when a terrain probe is attached, else
    // nothing blocks (A22: the init lane runs before the terrain exists) ⇒
    // the engine's miss output (false, x2, y2).
    this.blocksAt = null;
    reg("RaytracePlatforms", (Ls) =>
      raytracePlatforms(argNum(Ls, 1), argNum(Ls, 2), argNum(Ls, 3), argNum(Ls, 4), this.blocksAt ?? (() => false)));
    reg("SessionNumbersGetValue", () => "0");
    // ModIsEnabled(name): the mods of this data directory (a game mode's overlay, game-mode.mjs); none = the plain game
    this.mods = modsOfDataDir(dataDir);
    reg("ModIsEnabled", (Ls) => this.mods.has(argStr(Ls, 1)));
    // BiomeMapGetSize() -> width, height: the context BIOME_MAP (magic_numbers.xml) set up —
    // data/scripts/biome_map.lua BiomeMapSetSize(70, 48); the NG+ map gen 64 × 48. utilities.lua
    // check_parallel_pos (scale.lua init: the balance) multiplies it; unbound it was nil ⇒ the init
    // errored before its LoadPixelScene (user report 2026-11-18: the desert balance is missing).
    reg("BiomeMapGetSize", () => [Math.round(this.pwW / 512), 48]);
    reg("LoadPixelScene", (Ls) => {
      const mat = argStr(Ls, 1), vis = argStr(Ls, 2);
      const x = argNum(Ls, 3) - this.pwDx, y = argNum(Ls, 4);
      const bg = argStr(Ls, 5);
      const skipBiome = lua.lua_toboolean(Ls, 6); // skip_biome_checks (the 6th arg, C182): true = the scene loads whatever biome its rect covers
      const dupOk = lua.lua_toboolean(Ls, 10);
      const k = `${mat}|${vis}|${x}|${y}`;
      if (!dupOk && this.seen.has(k)) return undefined;
      this.seen.add(k);
      this.scenes.push({ fn: this.current, mat, vis, bg, x, y, skipBiome });
      return undefined;
    });
    // EntityLoad / EntityLoadCameraBound / EntityLoadEndGameItem all create an
    // entity at (x, y); the camera-bound variant (director_helpers
    // entity_load_camera_bound, the spawn() path every spawn_wands / enemy
    // table uses) only differs by the streaming gate, not by what spawns.
    for (const kind of ["EntityLoad", "EntityLoadCameraBound", "EntityLoadEndGameItem"]) {
      reg(kind, (Ls) => {
        const id = this.nextEntityId++;
        // the three loaders convert x, y with lua_tointeger (0x7ede10 / 0x7eeb60 / 0x7ee4d0): integer positions
      this.entities.push({ fn: this.current, path: argStr(Ls, 1), x: roundHalfEven(argNum(Ls, 2)), y: roundHalfEven(argNum(Ls, 3)), id, kind });
        return id;
      });
    }
    // EntityAddComponent: only the perk entity's id matters here (perk.lua perk_spawn stamps a VariableStorageComponent
    // { name = "perk_id", value_string = ID } on the perk.xml it loads — the moon room's MOON_RADAR). Recorded the way the
    // entity runtime does it (`perk:ID` at the perk entity's position); every other component stays the no-op stub.
    reg("EntityAddComponent", (Ls) => {
      if (argStr(Ls, 2) !== "VariableStorageComponent" || lua.lua_type(Ls, 3) !== lua.LUA_TTABLE) return undefined;
      let name = null, value = null;
      lua.lua_pushnil(Ls);
      while (lua.lua_next(Ls, 3) !== 0) {
        if (lua.lua_type(Ls, -2) === lua.LUA_TSTRING && lua.lua_type(Ls, -1) === lua.LUA_TSTRING) {
          const k = to_jsstring(lua.lua_tostring(Ls, -2));
          if (k === "name") name = to_jsstring(lua.lua_tostring(Ls, -1));
          else if (k === "value_string") value = to_jsstring(lua.lua_tostring(Ls, -1));
        }
        lua.lua_pop(Ls, 1);
      }
      const target = argNum(Ls, 1);
      const e = name === "perk_id" && value ? this.entities.findLast((r) => r.id === target) : null;
      if (e) this.entities.push({ fn: this.current, path: `perk:${value}`, x: e.x, y: e.y, id: e.id, kind: "perk" });
      return undefined;
    });
    // the per-chunk init's background pieces (template-render's lane)
    this.backdrops = [];
    reg("LoadBackgroundSprite", (Ls) => {
      this.backdrops.push({ fn: this.current, bg: argStr(Ls, 1), x: argNum(Ls, 2) - this.pwDx, y: argNum(Ls, 3) });
      return undefined;
    });
    this.reg = reg; // extension point: the entity runtime registers its engine API here
    this.runFile(scriptRel);
  }
  run(src, name) {
    const L = this.L;
    const st = loadChunk(L, src, name);
    if (st !== lua.LUA_OK || lua.lua_pcall(L, 0, 0, 0) !== lua.LUA_OK) {
      this.errors.push(`${name}: ${to_jsstring(lua.lua_tostring(L, -1) ?? to_luastring("?"))}`);
      lua.lua_pop(L, 1);
      return false;
    }
    return true;
  }
  runFile(rel) {
    let src;
    try {
      src = readTextCached(path.join(this.dataDir, rel.replace(/^data\//, "")));
    } catch {
      this.errors.push(`missing ${rel}`);
      return false;
    }
    return this.run(src, rel);
  }
  // call name(x, y, ...extra) — returns false when the global is not a
  // function (the per-chunk init takes (x, y, w, h))
  call(name, x, y, ...extra) {
    const L = this.L;
    lua.lua_getglobal(L, to_luastring(name));
    if (lua.lua_type(L, -1) !== lua.LUA_TFUNCTION) {
      lua.lua_pop(L, 1);
      return false;
    }
    this.current = name;
    pushJs(L, x + this.pwDx);
    pushJs(L, y);
    for (const v of extra) pushJs(L, v);
    if (lua.lua_pcall(L, 2 + extra.length, 0, 0) !== lua.LUA_OK) {
      if (this.errors.length < 50) this.errors.push(`${name}(${x},${y}): ${to_jsstring(lua.lua_tostring(L, -1) ?? to_luastring("?"))}`);
      lua.lua_pop(L, 1);
    }
    this.current = null;
    return true;
  }
}

// Spawn triggers inside a placed pixel-scene image: the engine's spawn pass also walks the material image of a spliced /
// fixed scene — a px whose colour is registered in the HOSTING biome's spawn
// table calls that function at the px's world position (the spliced tree.png
// carries one 0xc2d0b4 px = mountain_tree.lua's spawn_pillars: the six
// pillars above the tree). `scenes` = [{ file, x, y }] in world px;
// hostFor(world px x, y) -> a WangLuaHost | null (the biome there).
// Returns the LoadPixelScene records the calls made.
export function sceneImageSpawnCalls(dataDir, scenes, hostFor, readImage) {
  const out = [];
  for (const sc of scenes) {
    const img = readImage(sc.file);
    if (!img) continue;
    for (let j = 0; j < img.height; j++) {
      for (let i = 0; i < img.width; i++) {
        const q = 4 * (j * img.width + i);
        if (img.data[q + 3] < 128) continue;
        const c = (img.data[q] << 16) | (img.data[q + 1] << 8) | img.data[q + 2];
        if (c === 0 || c === INIT_COLOR) continue;
        let host = hostFor(sc.x + i, sc.y + j);
        let name = host?.table.get(c);
        if (!name) { // D-LEVEL STAND-IN (ISSUES A35 / I75): a trigger px that lands in a biome whose Lua lacks the function (the forge's px sits in a solid_wall chunk) runs the scene origin's biome Lua
          host = hostFor(sc.x, sc.y);
          name = host?.table.get(c);
        }
        if (!name) continue;
        const before = host.scenes.length;
        host.call(name, sc.x + i, sc.y + j);
        const placed = host.scenes.slice(before);
        // the scenes the call just placed are scanned in turn, like the wang lane's (areaSceneCalls -> sceneTriggerCalls): the Water Cave's
        // random_layout loads watercave_layout_N.png, whose own px are the cave's Heart (spawn_items) and Full Health Regeneration
        // (spawn_props). Records only: entities — the nested art stays out of the returned calls (the render lane's blit list)
        if (placed.length) {
          sceneTriggerCalls(host, placed.map((s) => ({ ...s, callX: s.x, callY: s.y })), readImage);
          host.scenes.length = before + placed.length;
        }
        out.push(...placed);
      }
    }
  }
  return out;
}

// The scene calls for one area. `raw` = the area's out_map (RGB, w×h, the
// generator's accepted attempt — rawAreaMap), `host` = the biome's Lua host.
//
// The call position = the engine's spawn-record law (0x909370, the wang
// spawn collector; C191): per wang cell t of the biome's map-wide image,
// world_pos = (10·tx − 5 − (int)G2, 10·ty − 5 − (int)G1) with G2 = 17920,
// G1 = 7168 (C170) — the record's {x, y} is what CallSpawnFunction hands the
// Lua function (and so what ProceduralRandom(x, y) seeds on). The area's
// out_map pixel i sits at global cell tx = trunc(x1·51.2) + i (the per-term
// GetWidthFromPix frame, world-gen widthCells). This differs from the
// generator frame `(x1 − 35)·512 + 10·i` by 5..13 px, enough to reseed
// every ProceduralRandom pick. The record position is the game cell's
// origin: the bin content samples P through the C167 ±1 snap (rounding), so
// cell t covers [10·t − 5, 10·t + 5) − G (I60). The returned scenes are
// translated into the GENERATOR frame the bin lane renders (cell i at
// (x1 − 35)·512 + 10·i), keeping the game's zero offset from the trigger
// cell; `callX/callY` = the game-frame position.
export const SPAWN_G2 = 17920, SPAWN_G1 = 7168;
// originX = the biome map's world-x origin in chunks (W / 2: 35 for the 70-wide base map -> G2 = 17920; 32 for the NG+ map)
export function spawnCallOrigin(x1, y1, originX = 35) {
  return {
    x: 10 * Math.trunc((x1 * 512) / 10) - 5 - originX * 512,
    y: 10 * Math.trunc((y1 * 512) / 10) - 5 - SPAWN_G1,
  };
}
// Spawn triggers inside the scenes a biome function just loaded: the engine
// scans a placed scene's material image and a px whose colour is a registered
// spawn colour calls that function at the px's world position (wand_altar.png's
// 0x50a0f0 px = spawn_wands; potion_altar.png's 0xbca0f0 = spawn_potions).
// `scenes` carry the GAME-frame position (callX/callY); nested LoadPixelScene
// calls made by those functions are scanned in turn (depth-limited).
// readImage(rel) -> { width, height, data } | null. Returns the scenes the
// triggered calls loaded (their callX/callY = game frame).
//
// `gate(x, y)` (optional) = the biome check of a scene loaded with skip_biome_checks = false (C182; director_helpers.lua
// load_random_pixel_scene passes false): the px at game-frame (x, y) is inside the biome that loaded the scene. A px of such a
// scene that lies on ANOTHER biome's ground is not placed, so its spawn function never runs — the Mines' spell shop (coalmine/shop.png)
// at an area's bottom edge hangs its 5 shop-item px over the Holy Mountain's chunk row; the game has no shop there. D-LEVEL STAND-IN
// (ISSUES I72): the per-px predicate is the render lane's own (world-gen.mjs buildWangScenes); the engine's real mask
// (PixelScene_WorldGenQuery 0x90e840: GetBiomeAt at the rect's four corners, then masked paint loops) is not read yet.
// Scenes loaded with skip_biome_checks = true (sc.skipBiome) are never gated; omitted = every px fires.
export function sceneTriggerCalls(host, scenes, readImage, depth = 0, gate = null) {
  const out = [];
  if (depth > 4) return out;
  for (const sc of scenes) {
    if (!sc.mat) continue;
    const img = readImage(sc.mat);
    if (!img) continue;
    const ox = sc.callX ?? sc.x, oy = sc.callY ?? sc.y;
    const check = gate && !sc.skipBiome ? gate : null;
    for (let j = 0; j < img.height; j++) {
      for (let i = 0; i < img.width; i++) {
        const q = 4 * (j * img.width + i);
        if (img.data[q + 3] < 128) continue;
        const c = (img.data[q] << 16) | (img.data[q + 1] << 8) | img.data[q + 2];
        if (c === 0 || c === INIT_COLOR) continue;
        const name = host.table.get(c);
        if (!name) continue;
        if (check && !check(ox + i, oy + j)) continue;
        const before = host.scenes.length;
        host.call(name, ox + i, oy + j);
        const nested = host.scenes.slice(before).map((s) => ({ ...s, callX: s.x, callY: s.y }));
        out.push(...nested, ...sceneTriggerCalls(host, nested, readImage, depth + 1, gate));
      }
    }
  }
  return out;
}

// The collector's LOOP px of a lattice cell (C191, 0x909370): it walks the rect in steps of 10 from each chunk's origin,
// resolves GetBiomeAt at THAT px, and records the cell wx = trunc((x + G2 + 0.5)/10). In biome-map px (u = x + G2,
// v = y + G1) the cell (gx, gy) is therefore read at u = 512·b + 10·k, v = 512·r + 10·m, b = the biome column whose run
// trunc(51.2·b + 0.05) .. +51 holds gx (k = gx − that start), likewise r / m for the rows.
const runStart = (b) => Math.trunc(51.2 * b + 0.05);
const loopAxis = (g) => {
  let b = Math.max(0, Math.floor((g - 0.05) / 51.2));
  while (runStart(b + 1) <= g) b++;
  while (b > 0 && runStart(b) > g) b--;
  return 512 * b + 10 * (g - runStart(b));
};
export const spawnLoopPx = (gx, gy) => ({ u: loopAxis(gx), v: loopAxis(gy) });

// `own(u, v)` (optional) = the engine's biome ownership: the collector reads the spawn index from the image of the biome
// RESOLVED AT THE PX, so a trigger cell of this area's bounding rect that lies on another biome's px never fires
// (u, v = the cell's loop px in biome-map px, spawnLoopPx). Omitted = every cell fires (the unit tests' bare rects).
// `sceneGate(x, y)` (optional) = sceneTriggerCalls' biome check for the spawn px INSIDE the scenes those cells loaded, at their game-frame position.
export function areaSceneCalls(host, a, raw, readImage = null, own = null, sceneGate = null) {
  const before = host.scenes.length;
  const entBefore = host.entities.length;
  const originX = a.worldX === undefined ? 35 : a.area.x1 - a.worldX; // the map's origin (35 base / 32 NG+)
  const call = spawnCallOrigin(a.area.x1, a.area.y1, originX);
  // generator-frame cell origin − game-frame cell origin (5..13 px per axis)
  const dx = (a.area.x1 - originX) * 512 - call.x, dy = (a.area.y1 - 14) * 512 - call.y;
  const { w, h, rgb } = raw;
  let calls = 0;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const p = 3 * (j * w + i);
      const c = (rgb[p] << 16) | (rgb[p + 1] << 8) | rgb[p + 2];
      const name = host.table.get(c);
      // 0xffeedd registers "init" in every biome script (the per-chunk init lane runs it: not a spawn trigger here) — except the sky
      // temples' script (biome_impl/static_tile/temples_common.lua), which registers it as spawn_boss: that px IS the trigger of the Kivi boss.
      if (!name || (c === INIT_COLOR && name === "init")) continue;
      if (own) {
        const { u, v } = spawnLoopPx(Math.trunc((a.area.x1 * 512) / 10) + i, Math.trunc((a.area.y1 * 512) / 10) + j);
        if (!own(u, v)) continue;
      }
      if (host.call(name, call.x + 10 * i, call.y + 10 * j)) calls++;
    }
  }
  const scenes = host.scenes.slice(before).map((s) => ({ ...s, callX: s.x, callY: s.y, x: s.x + dx, y: s.y + dy }));
  // spawn triggers inside the scenes just placed (records only: entities)
  if (readImage) sceneTriggerCalls(host, scenes, readImage, 0, sceneGate);
  host.scenes.length = before + scenes.length; // the nested scenes' art stays out of the render lane (unmeasured)
  return { calls, scenes, entities: host.entities.slice(entBefore) };
}
