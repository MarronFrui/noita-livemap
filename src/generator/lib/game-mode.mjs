// GAME MODES (C206): a game mode (Nightmare) is a MOD — a folder under `<Noita>/mods/<name>/` whose files the
// engine's virtual file system lays over `data/` (mod.xml `is_game_mode="1"`; A27 / C205: the active mod-list entry).
// What the mod changes is exactly what its own files say, so the generator does NOT re-implement the mod: it builds
// an OVERLAY data directory (the game data + the mod's `data/` files + the mod's Lua appends, concatenated) and runs
// every lane on that directory — the same lanes, the game's own scripts (charter: the game's OWN scripts run).
//
//   overlay = .cache/generator/modfs/<mod>-<signature>/
//     <every entry of data/>      symlinks into the game data (read-only: nothing here ever writes through one)
//     <mod data/ files>           the mod's files, symlinked over the game's (directories on the path are REAL)
//     <ModLuaFileAppend targets>  a real file = the original text + "\n" + the appended file (the engine runs an
//                                 appended file in the same Lua environment right after the original)
//     magic_numbers.xml           the base file with the mod's ModMagicNumbersFileAdd attributes merged
//     mods/<mod>                  a symlink to the mod folder (scripts name `mods/<mod>/files/...` paths)
//     mode.json                   what the mod's init.lua registered (appends, magic numbers, world-init scenes)
//
// `init.lua` itself runs in a bare Lua state (this file): its top level only registers (ModLuaFileAppend,
// ModMagicNumbersFileAdd), and OnWorldInitialized() is called once to collect its LoadPixelScene calls.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import fengari from "fengari";
import { repoRoot } from "./paths.mjs";

const { lua, lauxlib, lualib, to_luastring, to_jsstring } = fengari;

// mode id -> the mod folder it activates. `normal` = no mod. (The id is the URL / world-id spelling.)
export const MODES = Object.freeze({ nightmare: { mod: "nightmare" } });
export const MODE_IDS = Object.freeze(Object.keys(MODES));
export const isModeId = (m) => Object.prototype.hasOwnProperty.call(MODES, m);
// "" / "normal" / undefined -> null; a known id -> itself; anything else throws (a typo must not silently mean "normal")
export function normalizeMode(m) {
  if (m === undefined || m === null || m === "" || m === "normal") return null;
  if (isModeId(m)) return m;
  throw new Error(`unknown game mode "${m}" (known: normal, ${MODE_IDS.join(", ")})`);
}

export const MODFS_ROOT = path.join(repoRoot, ".cache/generator/modfs");
const OVERLAY_FORMAT = 1; // bump when the overlay layout changes

// ---- locating the Noita install (the mods live there, not in the extracted data dir) -------------------------------
export function findNoitaInstallDir() {
  for (const k of ["NOITA_INSTALL_DIR", "NOITA_DIR"]) if (process.env[k] && fs.existsSync(path.join(process.env[k], "mods"))) return process.env[k];
  const tails = ["Program Files (x86)/Steam", "Program Files/Steam", "Steam", "SteamLibrary", "Programmes/Steam", "Programmes (x86)/Steam", "Games/Steam", "Games/SteamLibrary"].map((t) => `${t}/steamapps/common/Noita`);
  const roots = [];
  if (process.platform === "win32") for (const d of "CDEFGH") roots.push(`${d}:/`);
  else {
    try { for (const d of fs.readdirSync("/mnt")) roots.push(path.join("/mnt", d)); } catch { /* not WSL */ }
    roots.push(path.join(os.homedir(), ".local/share"), path.join(os.homedir(), ".steam/steam"), path.join(os.homedir(), ".var/app/com.valvesoftware.Steam/.local/share/Steam"));
    tails.push("Steam/steamapps/common/Noita", "steamapps/common/Noita");
  }
  for (const r of roots) for (const t of tails) {
    const p = path.join(r, t);
    try { if (fs.existsSync(path.join(p, "mods")) && fs.existsSync(path.join(p, "noita.exe"))) return p; } catch { /* unreadable drive */ }
  }
  return null;
}
export function findModDir(mod, installDir = findNoitaInstallDir()) {
  const dirs = [];
  if (process.env.NOITA_MODS_DIR) dirs.push(path.join(process.env.NOITA_MODS_DIR, mod));
  if (installDir) dirs.push(path.join(installDir, "mods", mod));
  for (const d of dirs) if (fs.existsSync(path.join(d, "mod.xml"))) return d;
  throw new Error(`the "${mod}" mod folder was not found (looked in ${dirs.join(", ") || "no Noita install"}); set NOITA_INSTALL_DIR to the Noita folder`);
}

// ---- the mod's own init.lua, run in a bare Lua state ---------------------------------------------------------------
const argStr = (L, i) => (lua.lua_type(L, i) === lua.LUA_TSTRING ? to_jsstring(lua.lua_tostring(L, i)) : "");
const argNum = (L, i) => (lua.lua_isnumber(L, i) ? lua.lua_tonumber(L, i) : 0);
const PRELUDE = `
unpack = unpack or table.unpack
math.pow = math.pow or function(a, b) return a ^ b end
setmetatable(_G, { __index = function(t, k)
  if type(k) == "string" and string.match(k, "^%u%l") then return function() end end
  return nil
end })
`;
// -> { appends: [{ target, source }], magicNumbers: [file], scenes: [{ mat, vis, x, y, bg, skipBiomeChecks, skipEdgeTextures }],
//      biomeValues: [{ biome, key, value }], runFlags: [name], errors: [] }
export function runModInit(modDir, { dataFlags = [] } = {}) {
  const out = { appends: [], magicNumbers: [], scenes: [], biomeValues: [], runFlags: [], errors: [] };
  const L = lauxlib.luaL_newstate();
  lualib.luaL_openlibs(L);
  const globals = new Map();
  const reg = (name, fn) => { lua.lua_pushjsfunction(L, (Ls) => { const r = fn(Ls); if (typeof r === "string") { lua.lua_pushstring(Ls, to_luastring(r)); return 1; } return 0; }); lua.lua_setglobal(L, to_luastring(name)); };
  const exec = (src, name) => {
    const st = lauxlib.luaL_loadbuffer(L, to_luastring(src), null, to_luastring(name));
    if (st !== lua.LUA_OK || lua.lua_pcall(L, 0, 0, 0) !== lua.LUA_OK) { out.errors.push(`${name}: ${to_jsstring(lua.lua_tostring(L, -1) ?? to_luastring("?"))}`); lua.lua_pop(L, 1); return false; }
    return true;
  };
  exec(PRELUDE, "prelude");
  reg("ModLuaFileAppend", (Ls) => { out.appends.push({ target: argStr(Ls, 1), source: argStr(Ls, 2) }); });
  reg("ModMagicNumbersFileAdd", (Ls) => { out.magicNumbers.push(argStr(Ls, 1)); });
  reg("LoadPixelScene", (Ls) => {
    out.scenes.push({
      mat: argStr(Ls, 1), vis: argStr(Ls, 2), x: argNum(Ls, 3), y: argNum(Ls, 4), bg: argStr(Ls, 5),
      skipBiomeChecks: !!lua.lua_toboolean(Ls, 6), skipEdgeTextures: !!lua.lua_toboolean(Ls, 7),
    });
  });
  reg("BiomeSetValue", (Ls) => { out.biomeValues.push({ biome: argStr(Ls, 1), key: argStr(Ls, 2), value: argNum(Ls, 3) }); });
  reg("GameAddFlagRun", (Ls) => { out.runFlags.push(argStr(Ls, 1)); });
  reg("GlobalsGetValue", (Ls) => globals.get(argStr(Ls, 1)) ?? argStr(Ls, 2));
  reg("GlobalsSetValue", (Ls) => { globals.set(argStr(Ls, 1), argStr(Ls, 2)); });
  reg("HasFlagPersistent", () => undefined);
  const src = fs.readFileSync(path.join(modDir, "init.lua"), "utf-8");
  if (!exec(src, "mods/init.lua")) return out;
  // a fresh world: OnWorldInitialized runs once (its once-only global is unset) and loads its pixel scenes
  lua.lua_getglobal(L, to_luastring("OnWorldInitialized"));
  if (lua.lua_type(L, -1) === lua.LUA_TFUNCTION) {
    if (lua.lua_pcall(L, 0, 0, 0) !== lua.LUA_OK) { out.errors.push(`OnWorldInitialized: ${to_jsstring(lua.lua_tostring(L, -1) ?? to_luastring("?"))}`); lua.lua_pop(L, 1); }
  } else lua.lua_pop(L, 1);
  return out;
}

// ---- the overlay --------------------------------------------------------------------------------------------------
const dataRel = (p) => p.replace(/^data\//, "");
// every file under dir -> [relative path, size, mtimeMs] (sorted): the signature's input
function walkFiles(dir, rel = "") {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walkFiles(dir, r));
    else { const st = fs.statSync(path.join(dir, r)); out.push([r, st.size, Math.floor(st.mtimeMs)]); }
  }
  return out;
}
// a nested tree {name: subtree | absolute file path | true} of the files an overlay replaces; `true` = "keep the base
// entry, but make its parents real directories" (a file about to be rewritten)
function addToTree(tree, rel, leaf) {
  const parts = rel.split("/");
  let t = tree;
  for (const p of parts.slice(0, -1)) {
    if (typeof t[p] !== "object") t[p] = {};
    t = t[p];
  }
  t[parts.at(-1)] = leaf;
}
function mirror(baseDir, outDir, tree) {
  fs.mkdirSync(outDir, { recursive: true });
  let base = [];
  try { base = baseDir ? fs.readdirSync(baseDir) : []; } catch { /* the mod adds a directory the base lacks */ }
  for (const name of new Set([...base, ...Object.keys(tree ?? {})])) {
    const m = tree?.[name];
    const baseP = baseDir ? path.join(baseDir, name) : null;
    if (m && typeof m === "object") mirror(baseP && fs.existsSync(baseP) ? baseP : null, path.join(outDir, name), m);
    else if (typeof m === "string") fs.symlinkSync(m, path.join(outDir, name));
    else if (baseP && fs.existsSync(baseP)) fs.symlinkSync(baseP, path.join(outDir, name));
  }
}
// rewrite one overlay file as real text. Refuses to write anywhere but inside the overlay itself (a symlinked
// parent would write into the game data).
function rewrite(outDir, rel, fn) {
  const file = path.join(outDir, rel);
  const parent = fs.realpathSync(path.dirname(file));
  if (!parent.startsWith(fs.realpathSync(outDir) + path.sep) && parent !== fs.realpathSync(outDir)) throw new Error(`overlay: ${rel} would be written outside the overlay`);
  const text = fn(fs.readFileSync(file, "utf-8"));
  try { fs.rmSync(file); } catch { /* not there */ }
  fs.writeFileSync(file, text);
}
const mergeMagicNumbers = (baseText, addText) => {
  let out = baseText;
  for (const m of addText.matchAll(/([A-Z0-9_]+)\s*=\s*"([^"]*)"/g)) {
    const re = new RegExp(`(\\b${m[1]}\\s*=\\s*")[^"]*(")`);
    out = re.test(out) ? out.replace(re, `$1${m[2]}$2`) : out.replace(/<MagicNumbers\b/, `<MagicNumbers ${m[1]}="${m[2]}"`);
  }
  return out;
};
// the BIOME_MAP script a magic_numbers text names
export const biomeMapScriptOf = (magicText) => /\bBIOME_MAP\s*=\s*"([^"]*)"/.exec(magicText)?.[1] ?? "data/scripts/biome_map.lua";

// Builds (or reuses) the overlay of `mode` over `dataDir`. -> { dir, info } with
// info = { mod, appends, magicNumbers, scenes, biomeValues, runFlags, biomeMapScript }.
export function ensureModeOverlay(dataDir, mode, { root = MODFS_ROOT, modDir = null } = {}) {
  const id = normalizeMode(mode);
  if (!id) throw new Error("ensureModeOverlay: no mode");
  const mod = MODES[id].mod;
  modDir ??= findModDir(mod);
  const files = walkFiles(modDir);
  const init = runModInit(modDir);
  const targets = init.appends.map((a) => dataRel(a.target));
  const stamp = (rel) => { try { const st = fs.statSync(path.join(dataDir, rel)); return `${rel}:${st.size}:${Math.floor(st.mtimeMs)}`; } catch { return `${rel}:-`; } };
  const sig = crypto.createHash("sha1")
    .update(JSON.stringify([OVERLAY_FORMAT, dataDir, modDir, files, targets.map(stamp), stamp("magic_numbers.xml")]))
    .digest("hex").slice(0, 12);
  const dir = path.join(root, `${mod}-${sig}`);
  const infoFile = path.join(dir, "mode.json");
  if (fs.existsSync(infoFile)) return { dir, info: JSON.parse(fs.readFileSync(infoFile, "utf-8")) };

  const tmp = `${dir}.tmp.${process.pid}.${Date.now().toString(36)}`;
  fs.mkdirSync(root, { recursive: true });
  try {
    const tree = {};
    for (const [rel] of files) if (rel.startsWith("data/")) addToTree(tree, dataRel(rel), path.join(modDir, rel));
    for (const t of targets) if (typeof tree[t.split("/")[0]] !== "string") addToTree(tree, t, tree[t] ?? true);
    // an append target the mod overrides itself keeps the mod's file as its base text
    const sub = (rel) => rel.split("/").reduce((t, p) => (t && typeof t === "object" ? t[p] : undefined), tree);
    for (const t of targets) { const v = sub(t); if (v === undefined) addToTree(tree, t, true); }
    addToTree(tree, "magic_numbers.xml", sub("magic_numbers.xml") ?? true);
    mirror(dataDir, tmp, tree);
    fs.mkdirSync(path.join(tmp, "mods"), { recursive: true });
    fs.symlinkSync(modDir, path.join(tmp, "mods", mod));
    // ModLuaFileAppend: the appended file's text follows the original's (same environment, in registration order)
    for (const a of init.appends) {
      const src = fs.readFileSync(path.join(modDir, ...a.source.replace(/^mods\/[^/]+\//, "").split("/")), "utf-8");
      rewrite(tmp, dataRel(a.target), (text) => `${text}\n${src}\n`);
    }
    // ModMagicNumbersFileAdd: attribute-wise override of magic_numbers.xml
    for (const m of init.magicNumbers) {
      const src = fs.readFileSync(path.join(modDir, ...m.replace(/^mods\/[^/]+\//, "").split("/")), "utf-8");
      rewrite(tmp, "magic_numbers.xml", (text) => mergeMagicNumbers(text, src));
    }
    const info = {
      mod, id, appends: init.appends, magicNumbers: init.magicNumbers, scenes: init.scenes, biomeValues: init.biomeValues, runFlags: init.runFlags,
      biomeMapScript: biomeMapScriptOf(fs.readFileSync(path.join(tmp, "magic_numbers.xml"), "utf-8")),
      initErrors: init.errors,
    };
    fs.writeFileSync(path.join(tmp, "mode.json"), JSON.stringify(info, null, 1));
    try { fs.renameSync(tmp, dir); } catch (e) { if (!fs.existsSync(infoFile)) throw e; fs.rmSync(tmp, { recursive: true, force: true }); } // a racing builder won
    // older overlays of this mod are stale
    for (const d of fs.readdirSync(root)) if (d.startsWith(`${mod}-`) && d !== path.basename(dir) && !d.includes(".tmp.")) fs.rmSync(path.join(root, d), { recursive: true, force: true });
    return { dir, info };
  } catch (e) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
}
// A cheap identity of a mode's mod files (the server's tile / spawn revision folds it in, so a changed mod never serves
// stale output): sha1 of the mod folder's file list + sizes + mtimes; "-" when the mod is not installed.
export function modeStamp(mode) {
  try {
    const modDir = findModDir(MODES[normalizeMode(mode)].mod);
    return crypto.createHash("sha1").update(JSON.stringify([OVERLAY_FORMAT, walkFiles(modDir)])).digest("hex").slice(0, 12);
  } catch { return "-"; }
}
export const modeStamps = () => MODE_IDS.map((m) => `${m}:${modeStamp(m)}`).join(",");

// The mods active in a data directory: an overlay's mode.json names its mod (the engine's ModIsEnabled(name));
// the plain game data has none. Every Lua host reads it, so a lane built on an overlay is mod-aware with no plumbing.
const modsMemo = new Map();
export function modsOfDataDir(dataDir) {
  let v = modsMemo.get(dataDir);
  if (!v) {
    v = new Set();
    try { v.add(JSON.parse(fs.readFileSync(path.join(dataDir, "mode.json"), "utf-8")).mod); } catch { /* the plain game data */ }
    modsMemo.set(dataDir, v);
  }
  return v;
}
// the data directory every lane of a world runs on (the plain game data for normal)
export const modeDataDir = (dataDir, mode, opts) => (normalizeMode(mode) ? ensureModeOverlay(dataDir, mode, opts).dir : dataDir);
