// A minimal ENTITY runtime: loads entity XMLs and runs the game's own init
// Lua on them, so generated content (wands, later chests / potions) comes from
// the game's scripts, not a hand port. Built on WangLuaHost (the fengari VM +
// the byte-exact SetRandomSeed / Random ports).
//
// What runs for real: every LuaComponent with execute_on_added = 1 (the wand
// entities' init: gun_procedural.lua generate_gun -> get_gun_data /
// make_wand_from_gun_data / wand_add_random_cards, AddGunAction, ...).
//
// What is an ENGINE function (C++, not Lua) and therefore ported here — ALL
// BYTE-READ from noita_dev.exe (dig A26, X-rows in MANIFEST; registry
// FUN_008581b0 binds the names: Random 0x832f00, RandomDistribution 0x833970,
// RandomDistributionf 0x833d60, GetRandomActionWithType 0x82f4d0):
//   - RandomDistribution / RandomDistributionf: the core 0x8c0610 (float32)
//   - GetRandomActionWithType -> 0xca8730 -> picker 0xca5f70 (+ its fallback)
//   - CreateItemActionEntity (a card entity: trivial)
//   - int arguments = lua_tointeger of lua51.dll (LuaJIT 2.0.4) = round-half-even
import { readTextCached } from "./data-cache.mjs";
import fs from "node:fs";
import path from "node:path";
import fengari from "fengari";
import { WangLuaHost, roundHalfEven, loadChunk } from "./wang-scenes.mjs";
import { seededPrng } from "./wang-js.mjs";
import { parseXml } from "./xml-mini.mjs";
import { loadActions } from "./actions-table.mjs";
import { loadMaterialTable, allLiquids, allSands } from "./materials-list.mjs";
import { readPng } from "./images.mjs";

const { lua, lauxlib, to_luastring, to_jsstring } = fengari;

export { roundHalfEven };

// roundf (msvcr120): half AWAY from zero
const roundf = (v) => (v < 0 ? -Math.floor(-v + 0.5) : Math.floor(v + 0.5));

// ConfigGun / ConfigGunActionInfo int-typed fields (stored truncated).
const INT_FIELDS = new Set(["deck_capacity", "actions_per_round", "reload_time", "fire_rate_wait", "gun_level", "shuffle_deck_when_empty"]);

// ------------------------------------------------------------ entity files --
// Entity XML -> { tags: Set, name, comps: [{type, enabled, tags: Set, attrs: Map, objs: Map<name, Map>}] }.
// <Base file=...> = inheritance: the base's components come first; elements
// INSIDE <Base> merge into the base's first component of that type; top-level
// components of the derived file are appended.
function toComp(node) {
  const attrs = new Map(), objs = new Map();
  for (const [k, v] of Object.entries(node.attrs)) if (k !== "_tags" && k !== "_enabled") attrs.set(k, v);
  for (const ch of node.children) {
    const o = new Map(Object.entries(ch.attrs));
    objs.set(ch.tag, o);
  }
  return {
    type: node.tag,
    enabled: node.attrs._enabled !== "0",
    tags: new Set((node.attrs._tags ?? "").split(",").filter(Boolean)),
    attrs, objs,
  };
}
function mergeComp(into, node) {
  const c = toComp(node);
  for (const [k, v] of c.attrs) into.attrs.set(k, v);
  for (const [k, o] of c.objs) {
    const dst = into.objs.get(k) ?? new Map();
    for (const [a, v] of o) dst.set(a, v);
    into.objs.set(k, dst);
  }
  if (node.attrs._enabled !== undefined) into.enabled = c.enabled;
  if (node.attrs._tags !== undefined) into.tags = c.tags;
}
export function loadEntityFile(dataDir, rel, depth = 0) {
  const out = { tags: new Set(), name: "", comps: [] };
  if (depth > 8) return out;
  let root;
  try {
    root = parseXml(readTextCached(path.join(dataDir, rel.replace(/^data\//, ""))));
  } catch {
    return out;
  }
  if (!root) return out;
  for (const t of (root.attrs.tags ?? "").split(",").filter(Boolean)) out.tags.add(t);
  out.name = root.attrs.name ?? "";
  for (const ch of root.children) {
    if (ch.tag === "Base") {
      const base = loadEntityFile(dataDir, ch.attrs.file ?? "", depth + 1);
      for (const t of base.tags) out.tags.add(t);
      if (!out.name) out.name = base.name;
      out.comps.push(...base.comps);
      for (const ov of ch.children) {
        const hit = out.comps.find((c) => c.type === ov.tag);
        if (hit) mergeComp(hit, ov);
        else out.comps.push(toComp(ov));
      }
    } else if (ch.tag === "Entity") {
      // child entities (rare in items) are not instantiated
    } else {
      out.comps.push(toComp(ch));
    }
  }
  return out;
}

// Real Lua (PUC and LuaJIT) walks a table's ARRAY part (1..n) first, then the
// hash part; fengari walks in insertion order, so a constructor like
// { name = .., total_prob = 0, {..}, {..} } yields total_prob BEFORE the array
// items (gun_procedural.lua get_gun_probs then takes its "weird state"
// number branch for every draw). The hash part's own order is a hash
// artefact in real Lua and is not emulated (no shipped script depends on it).
// Each script file runs in its OWN global environment (inheriting _G, i.e. the
// engine API): gun_procedural.lua and gun_procedural_better.lua define the same
// names (generate_gun, gun_probs, ...), so one shared environment lets the last
// loaded file win for every later wand (found by the Telescope diff).
const ENV_PRELUDE = `
__ENVS = {}
function __getenv(k)
  local e = __ENVS[k]
  if not e then e = setmetatable({}, { __index = _G }); __ENVS[k] = e end
  return e
end
`;
const ARRAY_FIRST_PAIRS = `
local rawnext = next
local mtype = math.type
pairs = function(t)
  local n = #t
  local i, inArray = 0, true
  return function(_, key)
    if inArray then
      i = i + 1
      if i <= n then return i, t[i] end
      inArray, key = false, nil
    end
    local k, v
    repeat
      k, v = rawnext(t, key)
      key = k
    until k == nil or not (mtype(k) == "integer" and k >= 1 and k <= n)
    return k, v
  end, t, nil
end
`;

// ------------------------------------------------------------------ runtime --
// An EntityHost for a built world: spell picks use the BARE world seed, the Lua stream seed + NG+ count (C200/C202).
// world.seed = the EFFECTIVE seed (seed + ng) used by the fill and the wang Lua; baseSeed / ng are kept beside it.
export const worldHost = (world, extra = {}) => {
  const h = new EntityHost(world.dataDir, world.baseSeed ?? world.seed, { ng: world.ng ?? 0, ...extra });
  h.pwDx = world.pwDx ?? 0; // parallel world: the spawn calls run at x + pw·W (wang-scenes.mjs)
  h.pwW = world.pwW ?? h.pwW;
  return h;
};

export class EntityHost extends WangLuaHost {
  // opts: { flags: Set<string> (persistent flags), ng: NG+ count, globals: {k: v} }
  constructor(dataDir, seed, opts = {}) {
    super(dataDir, opts.script ?? "data/scripts/empty.lua", seed + (opts.ng ?? 0), opts.table ?? new Map());
    this.worldSeed = seed >>> 0; // GetRandomActionWithType does NOT add the NG+ count
    this.flags = opts.flags ?? new Set();
    // Globals / run flags may be SHARED across hosts (one world run = many biome scripts)
    this.globals = opts.globalsMap ?? new Map(Object.entries(opts.globals ?? {}));
    this.runFlags = opts.runFlags ?? new Set();
    // which EntityLoad paths run their LuaComponent init scripts (default: only wands)
    this.runScriptsFor = opts.runScriptsFor ?? ((p) => /\/items\/wand|\/wands\/|\/pickup\/(potion|powder_stash)/.test(p));
    this.actions = loadActions(dataDir);
    this.roundArg = roundHalfEven;
    this.ents = new Map();
    this.comps = new Map();
    this.nextId = 1;
    this.curEntity = 0;
    this.fileCache = new Map();
    this.run(ARRAY_FIRST_PAIRS, "array-first-pairs");
    this.run(ENV_PRELUDE, "env-prelude");
    this.envKey = null;
    this.loadedByEnv = new Map();
    this.#registerApi();
  }

  // call a global function of a script's own environment (the script is loaded there first, once):
  // how the game calls a LuaComponent hook (script_item_picked_up -> on_open ...) on an entity
  callInEnv(script, fn, ...args) {
    const L = this.L, prev = this.envKey;
    this.envKey = script;
    try {
      this.loadedByEnv.get(script)?.has(script) || (this.loadedByEnv.set(script, new Set([script])), this.runFile(script));
      lua.lua_getglobal(L, to_luastring("__getenv"));
      lua.lua_pushstring(L, to_luastring(script));
      if (lua.lua_pcall(L, 1, 1, 0) !== lua.LUA_OK) { lua.lua_pop(L, 1); return false; }
      lua.lua_getfield(L, -1, to_luastring(fn));
      lua.lua_remove(L, -2);
      if (lua.lua_type(L, -1) !== lua.LUA_TFUNCTION) { lua.lua_pop(L, 1); return false; }
      for (const a of args) { if (typeof a === "number") lua.lua_pushnumber(L, a); else lua.lua_pushstring(L, to_luastring(String(a))); }
      if (lua.lua_pcall(L, args.length, 0, 0) !== lua.LUA_OK) {
        this.errors.push(`${script}:${fn}: ${to_jsstring(lua.lua_tostring(L, -1) ?? to_luastring("?"))}`);
        lua.lua_pop(L, 1);
        return false;
      }
      return true;
    } finally { this.envKey = prev; }
  }

  // like callInEnv, but the function RETURNS a Lua array of strings (perk.lua's perk_get_spawn_order, a helper defined by runSourceInEnv):
  // -> string[] | null (null = no such function / it failed; a non-string slot reads as "")
  callInEnvList(script, fn, ...args) {
    const L = this.L, prev = this.envKey;
    this.envKey = script;
    try {
      this.loadedByEnv.get(script)?.has(script) || (this.loadedByEnv.set(script, new Set([script])), this.runFile(script));
      lua.lua_getglobal(L, to_luastring("__getenv"));
      lua.lua_pushstring(L, to_luastring(script));
      if (lua.lua_pcall(L, 1, 1, 0) !== lua.LUA_OK) { lua.lua_pop(L, 1); return null; }
      lua.lua_getfield(L, -1, to_luastring(fn));
      lua.lua_remove(L, -2);
      if (lua.lua_type(L, -1) !== lua.LUA_TFUNCTION) { lua.lua_pop(L, 1); return null; }
      for (const a of args) { if (typeof a === "number") lua.lua_pushnumber(L, a); else lua.lua_pushstring(L, to_luastring(String(a))); }
      if (lua.lua_pcall(L, args.length, 1, 0) !== lua.LUA_OK) {
        this.errors.push(`${script}:${fn}: ${to_jsstring(lua.lua_tostring(L, -1) ?? to_luastring("?"))}`);
        lua.lua_pop(L, 1);
        return null;
      }
      const out = [];
      if (lua.lua_type(L, -1) === lua.LUA_TTABLE) {
        for (let i = 1, n = lua.lua_rawlen(L, -1); i <= n; i++) {
          lua.lua_rawgeti(L, -1, i);
          out.push(lua.lua_type(L, -1) === lua.LUA_TSTRING ? to_jsstring(lua.lua_tostring(L, -1)) : "");
          lua.lua_pop(L, 1);
        }
      }
      lua.lua_pop(L, 1);
      return out;
    } finally { this.envKey = prev; }
  }

  // run extra Lua source INSIDE a script's own environment (the script is loaded there first, once): defines helpers next to its globals
  runSourceInEnv(script, src, name = "inline") {
    const L = this.L, prev = this.envKey;
    this.envKey = script;
    try {
      this.loadedByEnv.get(script)?.has(script) || (this.loadedByEnv.set(script, new Set([script])), this.runFile(script));
      if (loadChunk(L, src, name) === lua.LUA_OK) {
        lua.lua_getglobal(L, to_luastring("__getenv"));
        lua.lua_pushstring(L, to_luastring(script));
        if (lua.lua_pcall(L, 1, 1, 0) === lua.LUA_OK) {
          lua.lua_setupvalue(L, -2, 1); // the chunk's _ENV
          if (lua.lua_pcall(L, 0, 0, 0) === lua.LUA_OK) return true;
        }
      }
      this.errors.push(`${name}: ${to_jsstring(lua.lua_tostring(L, -1) ?? to_luastring("?"))}`);
      lua.lua_pop(L, 1);
      return false;
    } finally { this.envKey = prev; }
  }

  // run a script file inside its own environment (envKey = the script path)
  runFile(rel) {
    if (this.envKey == null) return super.runFile(rel);
    let src;
    try {
      src = readTextCached(path.join(this.dataDir, rel.replace(/^data\//, "")));
    } catch {
      this.errors.push(`missing ${rel}`);
      return false;
    }
    const L = this.L;
    const st = loadChunk(L, src, rel);
    if (st === lua.LUA_OK) {
      lua.lua_getglobal(L, to_luastring("__getenv"));
      lua.lua_pushstring(L, to_luastring(this.envKey));
      if (lua.lua_pcall(L, 1, 1, 0) === lua.LUA_OK) {
        lua.lua_setupvalue(L, -2, 1); // the chunk's _ENV
        if (lua.lua_pcall(L, 0, 0, 0) === lua.LUA_OK) return true;
      }
    }
    this.errors.push(`${rel}: ${to_jsstring(lua.lua_tostring(L, -1) ?? to_luastring("?"))}`);
    lua.lua_pop(L, 1);
    return false;
  }

  // ---- entity / component store ------------------------------------------
  newEntity(x = 0, y = 0, file = "") {
    const e = { id: this.nextId++, x, y, file, name: "", tags: new Set(), comps: [], children: [], parent: 0 };
    this.ents.set(e.id, e);
    return e;
  }
  addComp(e, proto) {
    const c = {
      id: this.nextId++, owner: e.id, type: proto.type, enabled: proto.enabled, tags: new Set(proto.tags),
      attrs: new Map(proto.attrs), objs: new Map([...proto.objs].map(([k, o]) => [k, new Map(o)])),
    };
    this.comps.set(c.id, c);
    e.comps.push(c);
    return c;
  }
  // EntityLoad: create the entity from its file and run its on-added scripts
  loadEntity(rel, x, y) {
    let proto = this.fileCache.get(rel);
    if (!proto) { proto = loadEntityFile(this.dataDir, rel); this.fileCache.set(rel, proto); }
    const e = this.newEntity(x, y, rel);
    e.name = proto.name;
    for (const t of proto.tags) e.tags.add(t);
    for (const p of proto.comps) {
      const c = this.addComp(e, p);
      // the engine stamps a PositionSeedComponent with the position the entity was loaded at
      if (c.type === "PositionSeedComponent") { c.attrs.set("pos_x", x); c.attrs.set("pos_y", y); }
    }
    // a CENTERED physics image body is created with its transform moved by half its image (M-grade,
    // dig #237: equals Telescope's potion (-4.5, -4) / pouch (-4.5, -5.5) = half of 9x8 / 9x11 sprites);
    // the entity's reported (load) position stays the one it was loaded at
    e.loadX = x; e.loadY = y;
    const shape = e.comps.find((c) => c.type === "PhysicsImageShapeComponent" && c.attrs.get("centered") === "1");
    if (shape) {
      const dim = this.imageSize(shape.attrs.get("image_file"));
      if (dim) { e.x = x - dim.w / 2; e.y = y - dim.h / 2; }
    }
    for (const c of [...e.comps]) {
      if (c.type !== "LuaComponent" || !c.enabled || !this.runScriptsFor(rel)) continue;
      if (c.attrs.get("execute_on_added") !== "1") continue;
      const src = c.attrs.get("script_source_file");
      if (!src) continue;
      const prev = this.curEntity, prevEnv = this.envKey;
      this.curEntity = e.id;
      this.envKey = src;
      this.runFile(src);
      this.loadedByEnv.get(src)?.add(src) ?? this.loadedByEnv.set(src, new Set([src]));
      // call_init_function="1": the engine then calls the script's init(entity_id)
      if (c.attrs.get("call_init_function") === "1") this.callInEnv(src, "init", e.id);
      this.curEntity = prev;
      this.envKey = prevEnv;
    }
    return e;
  }
  imageSize(rel) {
    this.imgDims ??= new Map();
    if (!this.imgDims.has(rel)) {
      let d = null;
      try { const im = readPng(path.join(this.dataDir, rel.replace(/^data\//, ""))); d = { w: im.width, h: im.height }; } catch { d = null; }
      this.imgDims.set(rel, d);
    }
    return this.imgDims.get(rel);
  }
  // a card entity (CreateItemActionEntity)
  makeActionEntity(actionId, x = 0, y = 0) {
    const e = this.newEntity(x, y, "");
    e.tags.add("card_action");
    this.addComp(e, { type: "ItemActionComponent", enabled: true, tags: new Set(), attrs: new Map([["action_id", actionId]]), objs: new Map() });
    this.addComp(e, { type: "ItemComponent", enabled: true, tags: new Set(), attrs: new Map(), objs: new Map() });
    return e;
  }

  // ---- engine API ----------------------------------------------------------
  #registerApi() {
    const L = this.L;
    const argStr = (i) => (lua.lua_type(L, i) === lua.LUA_TSTRING ? to_jsstring(lua.lua_tostring(L, i)) : "");
    const argNum = (i) => (lua.lua_isnumber(L, i) ? lua.lua_tonumber(L, i) : 0);
    const raw = (name, fn) => {
      lua.lua_pushjsfunction(L, () => fn());
      lua.lua_setglobal(L, to_luastring(name));
    };
    const pushNum = (v) => (Number.isInteger(v) && Math.abs(v) < 2 ** 31 ? lua.lua_pushinteger(L, v) : lua.lua_pushnumber(L, v));
    const pushStr = (s) => lua.lua_pushstring(L, to_luastring(String(s)));
    const pushIds = (ids) => {
      if (!ids.length) { lua.lua_pushnil(L); return 1; }
      lua.lua_createtable(L, ids.length, 0);
      ids.forEach((id, i) => { pushNum(id); lua.lua_rawseti(L, -2, i + 1); });
      return 1;
    };
    // a component value as the game's string form
    const fmt = (v) => (typeof v === "number" ? (Number.isInteger(v) ? String(v) : String(v)) : String(v));
    const val = (i) => {
      if (lua.lua_type(L, i) === lua.LUA_TBOOLEAN) return lua.lua_toboolean(L, i) ? "1" : "0";
      if (lua.lua_type(L, i) === lua.LUA_TNUMBER) return lua.lua_tonumber(L, i);
      return argStr(i);
    };
    const coerce = (name, v) => (INT_FIELDS.has(name) && typeof v === "number" ? Math.trunc(v) : v);
    const comp = (i) => this.comps.get(argNum(i));
    const ent = (i) => this.ents.get(argNum(i));

    const dofile = (once) => () => {
      const rel = argStr(1);
      const key = this.envKey ?? "";
      let seen = this.loadedByEnv.get(key);
      if (!seen) { seen = new Set(); this.loadedByEnv.set(key, seen); }
      if (once && seen.has(rel)) return 0;
      seen.add(rel);
      this.runFile(rel);
      return 0;
    };
    raw("dofile_once", dofile(true));
    raw("dofile", dofile(false));
    raw("GetUpdatedEntityID", () => { pushNum(this.curEntity); return 1; });
    raw("EntityGetTransform", () => {
      const e = ent(1);
      pushNum(e?.x ?? 0); pushNum(e?.y ?? 0); pushNum(0); pushNum(1); pushNum(1);
      return 5;
    });
    raw("EntityGetName", () => { pushStr(ent(1)?.name ?? ""); return 1; });
    raw("EntityHasTag", () => { lua.lua_pushboolean(L, !!ent(1)?.tags.has(argStr(2))); return 1; });
    raw("EntityAddTag", () => { ent(1)?.tags.add(argStr(2)); return 0; });
    raw("EntityGetFirstComponent", () => {
      const e = ent(1), type = argStr(2), tag = argStr(3);
      const c = e?.comps.find((k) => k.type === type && k.enabled && (!tag || k.tags.has(tag)));
      if (!c) { lua.lua_pushnil(L); return 1; }
      pushNum(c.id); return 1;
    });
    raw("EntityGetFirstComponentIncludingDisabled", () => {
      const e = ent(1), type = argStr(2), tag = argStr(3);
      const c = e?.comps.find((k) => k.type === type && (!tag || k.tags.has(tag)));
      if (!c) { lua.lua_pushnil(L); return 1; }
      pushNum(c.id); return 1;
    });
    raw("EntityGetComponent", () => {
      const e = ent(1), type = argStr(2), tag = argStr(3);
      return pushIds((e?.comps ?? []).filter((k) => k.type === type && k.enabled && (!tag || k.tags.has(tag))).map((k) => k.id));
    });
    raw("ComponentGetIsEnabled", () => { lua.lua_pushboolean(L, !!comp(1)?.enabled); return 1; });
    raw("ComponentSetValue", () => { const c = comp(1); if (c) c.attrs.set(argStr(2), coerce(argStr(2), val(3))); return 0; });
    raw("ComponentSetValue2", () => { const c = comp(1); if (c) c.attrs.set(argStr(2), coerce(argStr(2), val(3))); return 0; });
    const getVal = (v) => (v === undefined ? "" : fmt(v));
    raw("ComponentGetValue", () => { pushStr(getVal(comp(1)?.attrs.get(argStr(2)))); return 1; });
    raw("ComponentGetValue2", () => {
      const v = comp(1)?.attrs.get(argStr(2));
      if (v === undefined) { lua.lua_pushnil(L); return 1; }
      const n = Number(v);
      if (typeof v === "number" || (v !== "" && Number.isFinite(n))) pushNum(Number(v)); else pushStr(v);
      return 1;
    });
    const objSet = () => {
      const c = comp(1);
      if (!c) return 0;
      const o = c.objs.get(argStr(2)) ?? new Map();
      o.set(argStr(3), coerce(argStr(3), val(4)));
      c.objs.set(argStr(2), o);
      return 0;
    };
    raw("ComponentObjectSetValue", objSet);
    raw("ComponentObjectSetValue2", objSet);
    raw("ComponentObjectGetValue", () => { pushStr(getVal(comp(1)?.objs.get(argStr(2))?.get(argStr(3)))); return 1; });
    raw("ComponentObjectGetValue2", () => {
      const v = comp(1)?.objs.get(argStr(2))?.get(argStr(3));
      if (v === undefined) { lua.lua_pushnil(L); return 1; }
      const n = Number(v);
      if (typeof v === "number" || (v !== "" && Number.isFinite(n))) pushNum(Number(v)); else pushStr(v);
      return 1;
    });
    raw("ComponentSetValueVector2", () => { const c = comp(1); if (c) c.attrs.set(argStr(2), `${argNum(3)},${argNum(4)}`); return 0; });
    raw("EntityAddChild", () => {
      const p = ent(1), ch = ent(2);
      if (p && ch) { p.children.push(ch.id); ch.parent = p.id; }
      return 0;
    });
    raw("EntityGetAllChildren", () => pushIds(ent(1)?.children ?? []));
    // the tag queries return an (empty) table, not nil: scripts take #result
    const emptyTable = () => { lua.lua_createtable(L, 0, 0); return 1; };
    raw("EntityGetWithTag", emptyTable);
    raw("EntityGetInRadiusWithTag", emptyTable);
    raw("CreateItemActionEntity", () => {
      const positioned = lua.lua_gettop(L) >= 3; // generate_shop_item passes (item, x, y); AddGunAction does not
      const e = this.makeActionEntity(argStr(1), argNum(2), argNum(3));
      if (positioned) this.entities.push({ fn: this.current, path: `spell:${argStr(1).toUpperCase()}`, x: e.x, y: e.y, id: e.id, kind: "CreateItemActionEntity" });
      pushNum(e.id);
      return 1;
    });
    for (const kind of ["EntityLoad", "EntityLoadCameraBound", "EntityLoadEndGameItem"]) {
      raw(kind, () => {
        // EntityLoad 0x7ede10, EntityLoadCameraBound 0x7eeb60, EntityLoadEndGameItem 0x7ee4d0 (byte-read digs #236/#237):
        // x, y = lua_tointeger = round-half-even, so the entity is created at an INTEGER position
        const rx = roundHalfEven(argNum(2)), ry = roundHalfEven(argNum(3));
        const e = this.loadEntity(argStr(1), rx, ry);
        this.entities.push({ fn: this.current, path: e.file, x: e.loadX ?? e.x, y: e.loadY ?? e.y, id: e.id, kind });
        pushNum(e.id);
        return 1;
      });
    }
    // EntityAddComponent(entity, type, { attr = value, ... }): the perk entity's id lives here
    raw("EntityAddComponent", () => {
      const e = ent(1);
      if (!e) { lua.lua_pushnil(L); return 1; }
      const attrs = new Map();
      if (lua.lua_type(L, 3) === lua.LUA_TTABLE) {
        lua.lua_pushnil(L);
        while (lua.lua_next(L, 3) !== 0) {
          if (lua.lua_type(L, -2) === lua.LUA_TSTRING) {
            const k = to_jsstring(lua.lua_tostring(L, -2)), t = lua.lua_type(L, -1);
            if (t === lua.LUA_TSTRING) attrs.set(k, to_jsstring(lua.lua_tostring(L, -1)));
            else if (t === lua.LUA_TNUMBER) attrs.set(k, String(lua.lua_tonumber(L, -1)));
            else if (t === lua.LUA_TBOOLEAN) attrs.set(k, lua.lua_toboolean(L, -1) ? "1" : "0");
          }
          lua.lua_pop(L, 1);
        }
      }
      const tags = new Set((attrs.get("_tags") ?? "").split(",").filter(Boolean));
      attrs.delete("_tags");
      const c = this.addComp(e, { type: argStr(2), enabled: true, tags, attrs, objs: new Map() });
      if (c.type === "VariableStorageComponent" && attrs.get("name") === "perk_id") {
        this.entities.push({ fn: this.current, path: `perk:${attrs.get("value_string")}`, x: e.x, y: e.y, id: e.id, kind: "perk" });
      }
      // The price tag (generate_shop_item / generate_shop_wand: EntityAddComponent(eid, "ItemCostComponent", { cost = cardcost })): the shop
      // item's own record carries what the game charges — its Lua already folded in the level, the 5x of the late tiers and the sale halving.
      // `sale` = generate_shop_item / generate_shop_wand loaded data/entities/misc/sale_indicator.xml at its position (the cheap_item branch):
      // the record right after the item's (the spell: CreateItemActionEntity, then the indicator) or right before it (the wand: indicator, then EntityLoad)
      if (c.type === "ItemCostComponent" && attrs.has("cost")) {
        const i = this.entities.findLastIndex((r) => r.id === e.id);
        if (i >= 0) {
          const rec = this.entities[i];
          rec.price = Number(attrs.get("cost"));
          // the indicator sits at the integer position EntityLoad rounds to; the spell's own is the unrounded (x + (i-1)*item_width, y)
          const sale = (r) => /\/sale_indicator\.xml$/.test(r?.path ?? "") && Math.abs(r.x - rec.x) <= 0.5 && Math.abs(r.y - rec.y) <= 0.5;
          if (sale(this.entities[i + 1]) || sale(this.entities[i - 1])) rec.sale = true;
        }
      }
      pushNum(c.id);
      return 1;
    });
    raw("EntityApplyTransform", () => {
      const e = ent(1);
      if (e) {
        e.x = argNum(2); e.y = argNum(3);
        const rec = this.entities.findLast((r) => r.id === e.id);
        if (rec) { rec.x = e.x; rec.y = e.y; }
      }
      return 0;
    });
    // EntityConvertToMaterial(entity, material): the entity is turned into that material (a chest -> gold)
    raw("EntityConvertToMaterial", () => {
      const e = ent(1);
      if (e) this.entities.push({ fn: this.current, path: `material:${argStr(2)}`, x: e.x, y: e.y, id: e.id, kind: "EntityConvertToMaterial" });
      return 0;
    });
    raw("GameAddFlagRun", () => { this.runFlags.add(argStr(1)); return 0; });
    raw("GameRemoveFlagRun", () => { this.runFlags.delete(argStr(1)); return 0; });
    raw("GameHasFlagRun", () => { lua.lua_pushboolean(L, this.runFlags.has(argStr(1))); return 1; });
    // the shop's spell pick (0x82f860 -> 0xca8610 -> 0xca5a20, byte-read dig #235)
    raw("GetRandomAction", () => {
      const f = Math.fround;
      pushStr(this.randomAction(f(argNum(1)), f(argNum(2)), roundHalfEven(argNum(3)), lua.lua_gettop(L) >= 4 ? roundHalfEven(argNum(4)) : 0));
      return 1;
    });
    // AddMaterialInventoryMaterial(entity, material, amount): what a potion / pouch holds
    raw("AddMaterialInventoryMaterial", () => {
      const e = ent(1);
      if (e) (e.materials ??= []).push({ material: argStr(2), amount: argNum(3) });
      return 0;
    });
    // CellFactory_GetAllLiquids / GetAllSands(include_statics = true, include_particle_fx = false) -> {string}
    const matList = (fn) => () => {
      this.matTable ??= loadMaterialTable(this.dataDir);
      const names = fn(this.matTable, { includeStatics: lua.lua_gettop(L) < 1 ? true : !!lua.lua_toboolean(L, 1) });
      lua.lua_createtable(L, names.length, 0);
      names.forEach((nm, i) => { pushStr(nm); lua.lua_rawseti(L, -2, i + 1); });
      return 1;
    };
    raw("CellFactory_GetAllLiquids", matList(allLiquids));
    raw("CellFactory_GetAllSands", matList(allSands));
    // GameGetDateAndTimeLocal(): a neutral day (no 4/30, 5/1, 2/14, midsummer or Easter special) — the player's clock is run state
    raw("GameGetDateAndTimeLocal", () => { [2026, 6, 15, 12, 0, 0].forEach(pushNum); lua.lua_pushboolean(L, 0); lua.lua_pushboolean(L, 0); return 8; });
    raw("BiomeMapGetSize", () => { pushNum(Math.round(this.pwW / 512)); return 1; }); // the biome map width in chunks (BiomeMapSetSize(70, 48); 64 for the NG+ / Nightmare maps — pwW = map width · 512, minus 8 px for the 64-wide ones)
    raw("GameGetFrameNum", () => { pushNum(0); return 1; });
    raw("GameGetOrbCountAllTime", () => { pushNum(0); return 1; }); // player progress: a fresh save
    raw("HasFlagPersistent", () => { lua.lua_pushboolean(L, this.flags.has(argStr(1))); return 1; });
    raw("GlobalsGetValue", () => { pushStr(this.globals.get(argStr(1)) ?? argStr(2)); return 1; });
    raw("GlobalsSetValue", () => { this.globals.set(argStr(1), argStr(2)); return 0; });

    // the engine's weighted spell pick (0x82f4d0 -> 0xca8730 -> 0xca5f70, A26)
    raw("GetRandomActionWithType", () => {
      const f = Math.fround;
      const x = f(argNum(1)), y = f(argNum(2)); // lua_tonumber -> float32
      const level = roundHalfEven(argNum(3)); // lua_tointeger
      const type = roundHalfEven(argNum(4));
      const i = lua.lua_gettop(L) >= 5 ? roundHalfEven(argNum(5)) : 0;
      pushStr(this.randomActionWithType(x, y, level, type, i));
      return 1;
    });
    // RandomDistribution(min, max, mean, sharpness = 1, baseline = 0.005) -> int   (0x833970)
    raw("RandomDistribution", () => {
      const f = Math.fround, n = lua.lua_gettop(L);
      const min = roundHalfEven(argNum(1)), max = roundHalfEven(argNum(2)), mean = roundHalfEven(argNum(3));
      const sharp = n >= 4 ? f(argNum(4)) : 1, base = n >= 5 ? f(argNum(5)) : f(0.005);
      this.rng ??= seededPrng(this.seed, 0, 0);
      let v;
      if (sharp === 0) v = Math.trunc(this.rng.nextK() * (max - min + 1)); // + min below, once
      else {
        const span = f(max - min);
        const r = this.distribution(f(f(mean - min) / span), sharp, base);
        v = Math.trunc(roundf(f(r * span)));
      }
      pushNum(v + min);
      return 1;
    });
    // RandomDistributionf(min, max, mean, sharpness = 1, baseline = 0.005) -> number   (0x833d60)
    raw("RandomDistributionf", () => {
      const f = Math.fround, n = lua.lua_gettop(L);
      const min = f(argNum(1)), max = f(argNum(2)), mean = f(argNum(3));
      const sharp = n >= 4 ? f(argNum(4)) : 1, base = n >= 5 ? f(argNum(5)) : f(0.005);
      this.rng ??= seededPrng(this.seed, 0, 0);
      let v;
      if (sharp === 0) v = f(f(f(this.rng.nextK()) * f(max - min)) + min);
      else {
        const span = f(max - min);
        const r = this.distribution(f(f(mean - min) / span), sharp, base);
        v = f(f(r * span) + min);
      }
      pushNum(v);
      return 1;
    });
  }

  // The distribution core 0x8c0610, float32 throughout: per try two draws
  // r1, r2 = (float)(seed * K); div = |r1 - mean|; accept r1 when
  // r2 < (1 - div) * baseline, else (div < 0.5) when r2 <= pow(sin((0.5 - mean + r1)
  // * 3.1415f), sharpness); 100 misses -> one more draw (as float) is returned.
  distribution(mean, sharpness, baseline) {
    const f = Math.fround, PI = f(3.1415), HALF = f(0.5);
    for (let i = 0; i < 100; i++) {
      const r1 = f(this.rng.nextK()), r2 = f(this.rng.nextK());
      const div = f(Math.abs(f(r1 - mean)));
      if (r2 < f(f(1 - div) * baseline)) return r1;
      if (div < HALF) {
        const s = f(Math.sin(f(f(f(HALF - mean) + r1) * PI)));
        const p = f(Math.pow(s, sharpness));
        if (r2 <= p) return r1;
      }
    }
    return f(this.rng.nextK());
  }

  // The picker 0xca5f70 behind GetRandomActionWithType (A26):
  //   level lists = the actions that LIST that level, in registry (file) order; an action
  //   is kept when its spawn_requires_flag is empty, or HELD (FUN_008b89f0 = the persistent
  //   flag lookup), or a game-mode predicate holds (FUN_00663a90, A27/C205: the active mod-list entry is an `is_game_mode` mod or daily_practice — false for a regular run, so not modelled);
  //   the lists are built once, on first use;
  //   SetRandomSeed(worldSeed + i, x, y) [x, y float32]; level clamped to [0, nLevels - 1];
  //   sum = float32 sum of the weights of entries of `type`; r = (float)(u * K) * sum;
  //   walk: entry of `type` with weight > 0 and r <= weight wins, else r -= weight (float32);
  //   a miss draws once more: idx = trunc(u * K * count), the first entry of `type` with
  //   weight > 0 from (idx + j) mod count wins; none -> "".
  levelList(level) {
    this.levels ??= new Map();
    let list = this.levels.get(level);
    if (!list) {
      list = this.actions.filter((a) => a.listed.has(level) && (!a.requiresFlag || this.flags.has(a.requiresFlag)));
      this.levels.set(level, list);
    }
    return list;
  }
  // GetRandomAction (0xca5a20): the same seed (worldSeed + i, x, y), the level list WITHOUT a type
  // filter, the per-level float32 sum, one draw, the cumulative walk; a miss returns "" (no fallback).
  randomAction(x, y, level, i) {
    const f = Math.fround;
    const rng = seededPrng(this.worldSeed + i, x, y);
    level = Math.max(0, Math.min(level, this.levelCount() - 1));
    const list = this.levelList(level);
    let sum = 0;
    for (const a of list) sum = f(sum + f(a.probs[level]));
    let r = f(f(rng.nextK()) * sum);
    for (const a of list) {
      const p = f(a.probs[level]);
      if (p > 0 && r <= p) return a.id;
      r = f(r - p);
    }
    return "";
  }
  // g_action_infos.size() after the build (0xca7a90 tail: resize to the last NON-EMPTY level + 1)
  levelCount() {
    if (this.nLevels === undefined) {
      let n = 0;
      for (let l = 0; l <= 10; l++) if (this.levelList(l).length) n = l + 1;
      this.nLevels = n;
    }
    return this.nLevels;
  }
  randomActionWithType(x, y, level, type, i) {
    const f = Math.fround;
    const rng = seededPrng(this.worldSeed + i, x, y);
    level = Math.max(0, Math.min(level, this.levelCount() - 1));
    const list = this.levelList(level);
    let sum = 0;
    for (const a of list) if (a.type === type) sum = f(sum + f(a.probs[level]));
    let r = f(f(rng.nextK()) * sum);
    for (const a of list) {
      if (a.type !== type) continue;
      const p = f(a.probs[level]);
      if (p > 0 && r <= p) return a.id;
      r = f(r - p);
    }
    if (!list.length) return "";
    const idx = Math.trunc(rng.nextK() * list.length);
    for (let j = 0; j < list.length; j++) {
      const a = list[(idx + j) % list.length];
      if (a.type === type && a.probs[level] > 0) return a.id;
    }
    return "";
  }

  // a generated potion / pouch: what it holds
  describePotion(id) {
    const e = this.ents.get(id);
    return e?.materials?.length ? { file: e.file, x: e.x, y: e.y, materials: e.materials.map((m) => ({ ...m })) } : null;
  }

  // ---- reading a generated wand ---------------------------------------------
  describeWand(id) {
    const e = this.ents.get(id);
    const ab = e?.comps.find((c) => c.type === "AbilityComponent");
    if (!ab) return null;
    const gc = ab.objs.get("gun_config") ?? new Map(), ga = ab.objs.get("gunaction_config") ?? new Map();
    const num = (v, d = 0) => (v === undefined ? d : Number(v));
    const spells = [], alwaysCast = [];
    for (const cid of e.children) {
      const ch = this.ents.get(cid);
      const act = ch?.comps.find((c) => c.type === "ItemActionComponent")?.attrs.get("action_id");
      if (!act) continue;
      const item = ch.comps.find((c) => c.type === "ItemComponent");
      (item?.attrs.get("permanently_attached") === "1" ? alwaysCast : spells).push(act);
    }
    return {
      file: e.file, x: e.x, y: e.y,
      shuffle: num(gc.get("shuffle_deck_when_empty"), 1) === 1,
      spellsPerCast: num(gc.get("actions_per_round"), 1),
      castDelay: num(ga.get("fire_rate_wait")),
      rechargeTime: num(gc.get("reload_time")),
      manaMax: num(ab.attrs.get("mana_max")),
      manaChargeSpeed: num(ab.attrs.get("mana_charge_speed")),
      deckCapacity: num(gc.get("deck_capacity")), // includes one slot per always-cast (AddGunActionPermanent)
      capacity: num(gc.get("deck_capacity")) - alwaysCast.length,
      spreadDegrees: num(ga.get("spread_degrees")),
      speedMultiplier: num(ga.get("speed_multiplier"), 1),
      spriteFile: ab.attrs.get("sprite_file") ?? null,
      spells, alwaysCast,
    };
  }
}
