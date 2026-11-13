// A minimal ENTITY runtime: loads entity XMLs and runs the game's own init
// Lua on them, so generated content (wands, later chests / potions) comes from
// the game's scripts, not a hand port. Built on WangLuaHost (the fengari VM +
// the byte-exact SetRandomSeed / Random ports).
//
// What runs for real: every LuaComponent with execute_on_added = 1 (the wand
// entities' init: gun_procedural.lua generate_gun -> get_gun_data /
// make_wand_from_gun_data / wand_add_random_cards, AddGunAction, ...).
//
// What is an ENGINE function (C++, not Lua) and therefore ported here:
//   - RandomDistribution / RandomDistributionf   [D: ISSUES A26]
//   - GetRandomActionWithType                    [D: ISSUES A26]
//   - CreateItemActionEntity (a card entity: trivial)
//   - Random(a, b) with a non-integer argument rounds half-to-even   [D: A26]
// "D" = a registered debt: value taken from Telescope's (MIT) port, which it
// validated against the game; NOT byte-read from the exe. See ISSUES §A.
import fs from "node:fs";
import path from "node:path";
import fengari from "fengari";
import { WangLuaHost } from "./wang-scenes.mjs";
import { seededPrng } from "./wang-js.mjs";
import { parseXml } from "./xml-mini.mjs";
import { loadActions } from "./actions-table.mjs";

const { lua, lauxlib, to_luastring, to_jsstring } = fengari;

// round-half-to-even (the engine's float -> int conversion for Random args)
export function roundHalfEven(v) {
  const f = Math.floor(v), d = v - f;
  if (d < 0.5) return f;
  if (d > 0.5) return f + 1;
  return f % 2 === 0 ? f : f + 1;
}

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
    root = parseXml(fs.readFileSync(path.join(dataDir, rel.replace(/^data\//, "")), "utf-8"));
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
export class EntityHost extends WangLuaHost {
  // opts: { flags: Set<string> (persistent flags), ng: NG+ count, globals: {k: v} }
  constructor(dataDir, seed, opts = {}) {
    super(dataDir, "data/scripts/empty.lua", seed + (opts.ng ?? 0), new Map());
    this.worldSeed = seed >>> 0; // GetRandomActionWithType does NOT add the NG+ count
    this.flags = opts.flags ?? new Set();
    this.globals = new Map(Object.entries(opts.globals ?? {}));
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

  // run a script file inside its own environment (envKey = the script path)
  runFile(rel) {
    if (this.envKey == null) return super.runFile(rel);
    let src;
    try {
      src = fs.readFileSync(path.join(this.dataDir, rel.replace(/^data\//, "")), "utf-8");
    } catch {
      this.errors.push(`missing ${rel}`);
      return false;
    }
    const L = this.L;
    const st = lauxlib.luaL_loadbuffer(L, to_luastring(src), null, to_luastring(rel));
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
    for (const p of proto.comps) this.addComp(e, p);
    for (const c of [...e.comps]) {
      if (c.type !== "LuaComponent" || !c.enabled) continue;
      if (c.attrs.get("execute_on_added") !== "1") continue;
      const src = c.attrs.get("script_source_file");
      if (!src) continue;
      const prev = this.curEntity, prevEnv = this.envKey;
      this.curEntity = e.id;
      this.envKey = src;
      this.runFile(src);
      this.curEntity = prev;
      this.envKey = prevEnv;
    }
    return e;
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
    const pushNum = (v) => (Number.isInteger(v) && Math.abs(v) < 2 ** 52 ? lua.lua_pushinteger(L, v) : lua.lua_pushnumber(L, v));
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
    raw("EntityGetWithTag", () => pushIds([]));
    raw("EntityGetInRadiusWithTag", () => pushIds([]));
    raw("CreateItemActionEntity", () => { pushNum(this.makeActionEntity(argStr(1), argNum(2), argNum(3)).id); return 1; });
    for (const kind of ["EntityLoad", "EntityLoadCameraBound", "EntityLoadEndGameItem"]) {
      raw(kind, () => { pushNum(this.loadEntity(argStr(1), argNum(2), argNum(3)).id); return 1; });
    }
    raw("GameGetFrameNum", () => { pushNum(0); return 1; });
    raw("HasFlagPersistent", () => { lua.lua_pushboolean(L, this.flags.has(argStr(1))); return 1; });
    raw("GlobalsGetValue", () => { pushStr(this.globals.get(argStr(1)) ?? argStr(2)); return 1; });
    raw("GlobalsSetValue", () => { this.globals.set(argStr(1), argStr(2)); return 0; });

    // the engine's weighted spell pick; SetRandomSeed(world seed + i, x, y), one draw [D: A26]
    raw("GetRandomActionWithType", () => {
      const x = argNum(1), y = argNum(2);
      const level = Math.min(10, Math.trunc(argNum(3)));
      const type = Math.trunc(argNum(4));
      const i = lua.lua_gettop(L) >= 5 ? Math.trunc(argNum(5)) : 0;
      pushStr(this.randomActionWithType(x, y, level, type, i));
      return 1;
    });
    // RandomDistribution(min, max, mean, sharpness) on the current stream [D: A26]
    const dist = (isInt) => () => {
      this.rng ??= seededPrng(this.seed, 0, 0);
      const min = argNum(1), max = argNum(2), mean = argNum(3), sharp = argNum(4);
      let v;
      if (sharp === 0) v = isInt ? this.rng.random(roundHalfEven(min), roundHalfEven(max)) : min + (max - min) * this.rng.next();
      else {
        const r = this.distribution((mean - min) / (max - min), sharp, 0.005);
        v = isInt ? min + Math.round(r * (max - min)) : min + r * (max - min);
      }
      pushNum(v);
      return 1;
    };
    raw("RandomDistribution", dist(true));
    raw("RandomDistributionf", dist(false));
  }

  // the engine's biased draw: sample until accepted, at most 100 tries [D: A26]
  distribution(mean, sharpness, baseline) {
    const pi = 3.1415;
    for (let i = 0; i < 100; i++) {
      const r1 = this.rng.next(), r2 = this.rng.next();
      const div = Math.abs(r1 - mean);
      if (r2 < (1.0 - div) * baseline) return r1;
      if (div < 0.5) {
        const v = Math.sin((0.5 - mean + r1) * pi) ** sharpness;
        if (v > r2) return r1;
      }
    }
    return this.rng.next();
  }

  randomActionWithType(x, y, level, type, i) {
    const rng = seededPrng(this.worldSeed + i, x, y);
    const ok = (a) => a.type === type && (!a.requiresFlag || this.flags.has(a.requiresFlag));
    let sum = 0;
    for (const a of this.actions) if (ok(a)) sum += a.probs[level];
    let acc = sum * rng.next();
    for (const a of this.actions) {
      if (!ok(a)) continue;
      const p = a.probs[level];
      if (p > 0 && p >= acc) return a.id;
      acc -= p;
    }
    return "";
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
      spells, alwaysCast,
    };
  }
}
