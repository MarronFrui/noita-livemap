// The spell table the engine's GetRandomActionWithType walks: data/scripts/gun/
// gun_actions.lua's `actions` entries in FILE ORDER (the order is part of the
// law: the pick accumulates probabilities down the list). Read from the game's
// own file, per entry: id, type (ACTION_TYPE_*), spawn_level / spawn_probability
// (parallel comma lists -> a probability per level 0..10), spawn_requires_flag.
import { readTextCached } from "./data-cache.mjs";
import fs from "node:fs";
import path from "node:path";

export const ACTION_TYPES = {
  ACTION_TYPE_PROJECTILE: 0, ACTION_TYPE_STATIC_PROJECTILE: 1, ACTION_TYPE_MODIFIER: 2, ACTION_TYPE_DRAW_MANY: 3,
  ACTION_TYPE_MATERIAL: 4, ACTION_TYPE_OTHER: 5, ACTION_TYPE_UTILITY: 6, ACTION_TYPE_PASSIVE: 7,
};

export function parseActions(luaText) {
  const out = [];
  let cur = null;
  // --[[ ... ]] blocks hold the game's retired entries (the loader never sees them)
  const text = luaText.replace(/--\[\[[\s\S]*?\]\]--?/g, (b) => b.replace(/[^\n]/g, ""));
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/--.*$/, "");
    if (!cur) {
      if (/^\t\{\s*$/.test(line)) cur = {};
      continue;
    }
    if (/^\t\},?\s*$/.test(line)) {
      if (cur.id) {
        const lv = (cur.level ?? "").split(",").map((s) => s.trim()).filter(Boolean).map(Number);
        const pr = (cur.prob ?? "").split(",").map((s) => s.trim()).filter(Boolean).map(Number);
        const probs = new Array(11).fill(0);
        lv.forEach((l, i) => { if (l >= 0 && l <= 10) probs[l] = pr[i] ?? 0; });
        out.push({ id: cur.id, type: cur.type ?? -1, probs, listed: new Set(lv.filter((l) => l >= 0 && l <= 10)), requiresFlag: cur.flag ?? null });
      }
      cur = null;
      continue;
    }
    let m;
    if ((m = /^\t\tid\s*=\s*"([^"]+)"/.exec(line))) cur.id = m[1];
    else if ((m = /^\t\ttype\s*=\s*(ACTION_TYPE_\w+)/.exec(line))) cur.type = ACTION_TYPES[m[1]];
    else if ((m = /^\t\tspawn_level\s*=\s*"([^"]*)"/.exec(line))) cur.level = m[1];
    else if ((m = /^\t\tspawn_probability\s*=\s*"([^"]*)"/.exec(line))) cur.prob = m[1];
    else if ((m = /^\t\tspawn_requires_flag\s*=\s*"([^"]*)"/.exec(line))) cur.flag = m[1];
  }
  return out;
}

export function loadActions(dataDir) {
  return parseActions(readTextCached(path.join(dataDir, "scripts/gun/gun_actions.lua")));
}

// The player's persistent flags: save00/persistent/flags/<name> (one empty file
// per flag). Returns a Set; an unreadable dir = the empty set (a fresh save).
export function loadPersistentFlags(saveDir) {
  try {
    return new Set(fs.readdirSync(path.join(saveDir, "persistent/flags")));
  } catch {
    return new Set();
  }
}
