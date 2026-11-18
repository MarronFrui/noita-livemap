// The viewer's game-UI assets: spell icons / frame types parsed from the game's own gun_actions.lua, and
// a whitelisted PNG route (ui_gfx, items_gfx, buildings_gfx) so the spawn tooltips can draw wands + spells like the game UI.
import fs from "node:fs";
import path from "node:path";
import { repoRoot } from "../lib/paths.mjs";

const TYPE_FRAME = {
  ACTION_TYPE_PROJECTILE: "projectile", ACTION_TYPE_STATIC_PROJECTILE: "static_projectile", ACTION_TYPE_MODIFIER: "modifier",
  ACTION_TYPE_DRAW_MANY: "draw_many", ACTION_TYPE_MATERIAL: "material", ACTION_TYPE_OTHER: "other",
  ACTION_TYPE_UTILITY: "utility", ACTION_TYPE_PASSIVE: "passive",
};

// { ID: { icon: "ui_gfx/gun_actions/x.png", frame: "projectile", key: "action_x", name: "Bomb" } } — the
// file order is irrelevant here. `name` = the game's own translation of the entry's `name = "$action_x"`
// key (b:y425: humanizing the id gave wrong names — CLUSTERMOD is "Clusterbolt"); resolved by
// spellNames() against the game's common.csv, humanize fallback stays client-side when unset.
export function parseSpellMeta(luaText) {
  const out = {};
  let cur = null;
  for (const raw of luaText.replace(/--\[\[[\s\S]*?\]\]--?/g, "").split(/\r?\n/)) {
    const line = raw.replace(/--.*$/, "");
    if (!cur) { if (/^\t\{\s*$/.test(line)) cur = {}; continue; }
    if (/^\t\},?\s*$/.test(line)) { if (cur.id) out[cur.id] = { icon: cur.icon ?? null, frame: cur.frame ?? "other", key: cur.key ?? null, name: null }; cur = null; continue; }
    let m;
    if ((m = /^\t\tid\s*=\s*"([^"]+)"/.exec(line))) cur.id = m[1];
    else if ((m = /^\t\tname\s*=\s*"\$([^"]+)"/.exec(line))) cur.key = m[1];
    else if ((m = /^\t\tsprite\s*=\s*"data\/([^"]+)"/.exec(line))) cur.icon = m[1];
    else if ((m = /^\t\ttype\s*=\s*(ACTION_TYPE_\w+)/.exec(line))) cur.frame = TYPE_FRAME[m[1]] ?? "other";
  }
  return out;
}

// the game's own UI names from common.csv (key -> EN name). The extracted data dir carries no
// translations; the CSV lives in the install's data dir (NOITA_INSTALL_DIR / the usual Steam layouts)
// and the repo's vendored copy (vendor/noitamap) is the last fallback.
const SPELL_CSV_CANDIDATES = (dataDir) => [
  process.env.NOITA_INSTALL_DIR && path.join(process.env.NOITA_INSTALL_DIR, "data/translations/common.csv"),
  "/mnt/e/Programmes/Steam/steamapps/common/Noita/data/translations/common.csv",
  "/mnt/c/Program Files (x86)/Steam/steamapps/common/Noita/data/translations/common.csv",
  path.join(dataDir, "translations/common.csv"),
  path.join(repoRoot, "vendor/noitamap/public/game-translations/common.csv"),
].filter(Boolean);
export function loadSpellNames(dataDir) {
  for (const p of SPELL_CSV_CANDIDATES(dataDir)) {
    try {
      const names = {};
      for (const line of fs.readFileSync(p, "utf8").split("\n")) {
        const m = /^([^,]+),("?)(.*?)\2,/.exec(line);
        if (m && /^action_/.test(m[1]) && m[3]) names[m[1]] = m[3];
      }
      if (Object.keys(names).length) return names;
    } catch { /* try the next candidate */ }
  }
  return {};
}

const ALLOWED = /^(ui_gfx|items_gfx|buildings_gfx|props_gfx)\/[\w\/.-]+\.(png|xml)$/;
// asset path (relative to data/) -> { type, body } | null. An .xml sprite resolves to its image (wand sprite files).
export function readAsset(dataDir, rel) {
  if (!ALLOWED.test(rel) || rel.includes("..")) return null;
  let file = path.join(dataDir, rel);
  try {
    if (rel.endsWith(".xml")) {
      const m = /filename="data\/([^"]+\.png)"/.exec(fs.readFileSync(file, "utf-8"));
      if (!m || !ALLOWED.test(m[1])) return null;
      file = path.join(dataDir, m[1]);
    }
    return { type: "image/png", body: fs.readFileSync(file) };
  } catch { return null; }
}

export const loadSpellMeta = (dataDir) => {
  const meta = parseSpellMeta(fs.readFileSync(path.join(dataDir, "scripts/gun/gun_actions.lua"), "utf-8"));
  const names = loadSpellNames(dataDir); // the game's own $action_* names (b:y425)
  for (const m of Object.values(meta)) m.name = m.key ? names[m.key] ?? null : null;
  return meta;
};
