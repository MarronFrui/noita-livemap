// The viewer's game-UI assets: spell icons / frame types parsed from the game's own gun_actions.lua, and
// a whitelisted PNG route (ui_gfx, items_gfx, buildings_gfx) so the spawn tooltips can draw wands + spells like the game UI.
import fs from "node:fs";
import path from "node:path";

const TYPE_FRAME = {
  ACTION_TYPE_PROJECTILE: "projectile", ACTION_TYPE_STATIC_PROJECTILE: "static_projectile", ACTION_TYPE_MODIFIER: "modifier",
  ACTION_TYPE_DRAW_MANY: "draw_many", ACTION_TYPE_MATERIAL: "material", ACTION_TYPE_OTHER: "other",
  ACTION_TYPE_UTILITY: "utility", ACTION_TYPE_PASSIVE: "passive",
};

// { ID: { icon: "ui_gfx/gun_actions/x.png", frame: "projectile" } } — the file order is irrelevant here
export function parseSpellMeta(luaText) {
  const out = {};
  let cur = null;
  for (const raw of luaText.replace(/--\[\[[\s\S]*?\]\]--?/g, "").split(/\r?\n/)) {
    const line = raw.replace(/--.*$/, "");
    if (!cur) { if (/^\t\{\s*$/.test(line)) cur = {}; continue; }
    if (/^\t\},?\s*$/.test(line)) { if (cur.id) out[cur.id] = { icon: cur.icon ?? null, frame: cur.frame ?? "other" }; cur = null; continue; }
    let m;
    if ((m = /^\t\tid\s*=\s*"([^"]+)"/.exec(line))) cur.id = m[1];
    else if ((m = /^\t\tsprite\s*=\s*"data\/([^"]+)"/.exec(line))) cur.icon = m[1];
    else if ((m = /^\t\ttype\s*=\s*(ACTION_TYPE_\w+)/.exec(line))) cur.frame = TYPE_FRAME[m[1]] ?? "other";
  }
  return out;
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

export const loadSpellMeta = (dataDir) => parseSpellMeta(fs.readFileSync(path.join(dataDir, "scripts/gun/gun_actions.lua"), "utf-8"));
