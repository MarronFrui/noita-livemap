// The PERK DECK of a world, as the game's own perk.lua deals it: the whole shuffled deck (perk_get_spawn_order, run on the entity runtime
// with no perk picked yet = the deck at the start of a run), every perk's name / icon / stacking data (perk_list.lua), and the holy
// mountains' perk rows in the order the holy-mountain lane dealt them (lib/temple-spawns.mjs, ISSUES A29).
//
// The viewer's PERKS panel (src/generator/viewer/genmap-perks.mjs) replays the deal from this deck with the player's picks and rerolls: the
// deck, the names and the rows are the game's; only the bookkeeping around them (perk_reroll_perks, perk_pickup, Extra Perk, Gamble) is
// ported there, and a test pins that an untouched replay reproduces every row this lane dealt.
import { worldHost } from "./entity-runtime.mjs";
import { findNoitaInstallDir } from "./game-mode.mjs";
import fs from "node:fs";
import path from "node:path";

const PERK_LUA = "data/scripts/perks/perk.lua";
// defined INSIDE perk.lua's own environment (perk_list is a global there): one "|"-joined line per perk, the fields the panel needs
const META_LUA = `
function __perk_meta()
  local out = {}
  for _, p in ipairs(perk_list) do
    out[#out + 1] = table.concat({
      p.id, p.ui_name or "", p.ui_description or "", p.ui_icon or "",
      tostring(p.stackable == true), tostring(p.stackable_maximum or ""), tostring(p.stackable_is_rare == true),
      tostring(p.not_in_default_perk_pool == true), p.remove_other_perks and table.concat(p.remove_other_perks, ";") or "",
    }, "|")
  end
  return out
end
`;

// the game's English strings (key -> text), from the install's translations/common.csv or the data dir's own copy (the browser pack ships it)
function loadStrings(dataDir) {
  const install = findNoitaInstallDir();
  for (const p of [install && path.join(install, "data/translations/common.csv"), path.join(dataDir, "translations/common.csv")].filter(Boolean)) {
    try {
      const out = {};
      for (const line of fs.readFileSync(p, "utf8").split("\n")) {
        const m = /^([^,]+),("?)(.*?)\2,/.exec(line);
        if (m && /^perk(desc)?_/.test(m[1]) && m[3]) out[m[1]] = m[3];
      }
      if (Object.keys(out).length) return out;
    } catch { /* the next candidate */ }
  }
  return {};
}

// -> { count, deck: [perk id, ...], perks: { ID: { name, desc, icon, stackable, max, rare, removes: [ids], pool } } }
export function perkDeck(world, { flags = new Set() } = {}) {
  const host = worldHost(world, { flags });
  host.runSourceInEnv(PERK_LUA, META_LUA, "perk-meta");
  const deck = host.callInEnvList(PERK_LUA, "perk_get_spawn_order") ?? [];
  const lines = host.callInEnvList(PERK_LUA, "__perk_meta") ?? [];
  const str = loadStrings(world.dataDir);
  const perks = {};
  for (const line of lines) {
    const [id, nameKey, descKey, icon, stackable, max, rare, notInPool, removes] = line.split("|");
    perks[id] = {
      name: str[nameKey.replace(/^\$/, "")] ?? null, desc: str[descKey.replace(/^\$/, "")] ?? null, icon: icon.replace(/^data\//, "") || null,
      stackable: stackable === "true", max: max === "" ? null : Number(max), rare: rare === "true", pool: notInPool !== "true",
      removes: removes ? removes.split(";") : [],
    };
  }
  return { count: 3, deck, perks, errors: host.errors };
}

// The holy mountains' rows, from the report's perk spawns [{ k: "perk", id, x, y, source }] (already in the viewer frame): grouped by mountain
// (same source + y), in the order the lane dealt them — the temples by depth, then the placed scene's (the seventh mountain continues the
// same deal). Each perk gets `row` + `pos` (left to right); a row = { x0, y, n, source } where perk i of n stands at x0 + (i + 0.5) · 60 / n
// (perk.lua perk_spawn_many: width 60, one slot each). -> rows
export function perkRows(spawns) {
  const groups = new Map();
  for (const s of spawns) {
    if (s.k !== "perk" || (s.source !== "temple" && s.source !== "scene")) continue;
    const k = `${s.source}|${s.y}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(s);
  }
  const order = [...groups.values()].sort((a, b) => (a[0].source === b[0].source ? 0 : a[0].source === "temple" ? -1 : 1) || a[0].y - b[0].y);
  return order.map((g, row) => {
    g.sort((a, b) => a.x - b.x);
    g.forEach((s, pos) => { s.row = row; s.pos = pos; });
    return { x0: Math.round(g[0].x - 30 / g.length), y: g[0].y, n: g.length, source: g[0].source };
  });
}
