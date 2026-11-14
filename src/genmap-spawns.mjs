// genmap-spawns — the spawn overlay's pure logic (public/genmap.html draws with it; tested in
// tests/genmap-spawns.test.mjs). Served by the genmap server at /genmap-spawns.mjs. Framework-free ESM.
// Data = /gen/spawns/:seed (mapgen/lib/spawn-report.mjs): { spawns: [{ k, x, y, id, ... }] }, x / y in
// game world px; the viewer's canvas frame = world + (17920, 31744).

export const SPAWN_CATS = [
  { k: "orb", label: "orbs", color: "#ffd84a", glyph: "●", on: true },
  { k: "boss", label: "bosses", color: "#ff4d4d", glyph: "☠", on: true },
  { k: "teleporter", label: "teleporters", color: "#4de1ff", glyph: "◈", on: true, always: true },
  { k: "wand", label: "wands", color: "#ff9d3d", glyph: "/", on: true },
  { k: "chest", label: "chests", color: "#c8a46a", glyph: "▣", on: true },
  { k: "perk", label: "perks", color: "#7dff7d", glyph: "★", on: true },
  { k: "spell", label: "shop spells", color: "#c07dff", glyph: "✦", on: false },
  { k: "potion", label: "potions / pouches", color: "#6fa8ff", glyph: "⬤", on: false },
  { k: "heart", label: "hearts", color: "#ff7da8", glyph: "♥", on: false },
];
// in-game perk icon of a perk spawn id (PERK ids are upper-case in perk_list.lua; files are lower-case)
export const perkIconPath = (id) => `ui_gfx/perk_icons/${String(id).replace(/^perk:/, "").toLowerCase()}.png`;
// in-game icon path (under data/) of a spawn that has one (perks, orbs, teleporters), else null -> the category glyph
export const spawnIconPath = (s) => (s.k === "perk" ? perkIconPath(s.id) : s.k === "orb" ? `items_gfx/orbs/${s.id}.png` : s.k === "teleporter" ? "buildings_gfx/teleport_center.png" : null);
export const catOf = (k) => SPAWN_CATS.find((c) => c.k === k);
// categories the panel lists (teleporters are always drawn, with a destination anchor)
export const panelCats = () => SPAWN_CATS.filter((c) => !c.always);
export const defaultEnabled = () => new Set(SPAWN_CATS.filter((c) => c.on).map((c) => c.k));

const nice = (id) => String(id).replace(/^(boss_|orb_|teleport_)/, "").replace(/_/g, " ");
const wandLine = (w) =>
  `${w.shuffle ? "shuffle" : "no shuffle"} · cast ${w.perCast} · delay ${(w.delay / 60).toFixed(2)}s · recharge ${(w.recharge / 60).toFixed(2)}s · mana ${w.mana} (+${w.charge}/s) · ${w.capacity} slots`;
const spellsLine = (w) => (w.alwaysCast?.length ? `always: ${w.alwaysCast.join(", ")} · ` : "") + (w.spells?.length ? w.spells.join(" ") : "(no spells)");
const what = (c) => (/^(spell|perk):/.test(c.id) ? c.id.replace(/^(spell|perk):/, "") : c.wand ? `wand [${c.wand.spells.slice(0, 4).join(" ")}${c.wand.spells.length > 4 ? " …" : ""}]` : c.materials ? c.materials.join("+") : nice(c.id));

// tooltip lines of one spawn (an array of strings; the first is the title)
export function tooltip(s) {
  const t = [`${catOf(s.k)?.label ?? s.k}: ${nice(s.id)} (${s.x}, ${s.y})`];
  if (s.shop) t[0] += " · FOR SALE (holy mountain wand shop)";
  if (s.wand) t.push(wandLine(s.wand), spellsLine(s.wand));
  if (s.materials) t.push(`contains ${s.materials.join(", ")}`);
  if (s.contents) {
    const gold = s.contents.filter((c) => /^goldnugget/.test(c.id)).length;
    const rest = s.contents.filter((c) => !/^goldnugget|^chest_effect/.test(c.id));
    t.push(rest.length || gold ? `holds ${[gold ? `${gold} gold nuggets` : null, ...rest.map(what)].filter(Boolean).join(", ")}` : "holds (nothing recorded)");
    for (const c of s.contents) if (c.wand) t.push(`  ${spellsLine(c.wand)}`);
  } else if (s.k === "chest") t.push("contents: this chest has no on-open script");
  if (s.to) t.push(`leads to (${s.to[0]}, ${s.to[1]})`);
  if (s.drops) {
    t.push(s.drops.length ? `drops ${s.drops.map(what).join(", ")}` : "drops nothing scripted");
    for (const d of s.drops) if (d.wand) t.push(`  ${wandLine(d.wand)}`, `  ${spellsLine(d.wand)}`);
  }
  return t;
}

export const visible = (spawns, enabled) => spawns.filter((s) => enabled.has(s.k));

// nearest visible spawn within `radius` world px of (wx, wy), or null
export function hit(spawns, enabled, wx, wy, radius) {
  let best = null, bd = radius * radius;
  for (const s of spawns) {
    if (!enabled.has(s.k)) continue;
    const d = (s.x - wx) ** 2 + (s.y - wy) ** 2;
    if (d <= bd) { bd = d; best = s; }
  }
  return best;
}

// per-category counts of a spawn list
export function counts(spawns) {
  const c = {};
  for (const s of spawns) c[s.k] = (c[s.k] ?? 0) + 1;
  return c;
}
