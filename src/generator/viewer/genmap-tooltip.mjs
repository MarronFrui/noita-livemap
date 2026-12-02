// genmap-tooltip — the spawn tooltips as HTML in the game's own inventory style (Noita wand panel: sprite,
// stat rows, spell slots with the game's type frames and icons), like Lymm's Telescope. Pure string builders,
// tested in src/research/tests/generator-test/genmap-tooltip.test.mjs; served at /genmap-tooltip.mjs. `meta` = /gen/spellmeta
// ({ ID: { icon, frame } }); assets come from /gen/asset/<path under data/>.
import { catOf, perkIconPath, spawnIconPath, itemName, itemHint, priceLine, humanize, perkMeta, BOSS_NOTES, PUZZLE_NOTES, BYPOS_NOTE, dropFrom } from "./genmap-spawns.mjs";

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const prettyId = (id) => humanize(id); // kept for imports (spell-slot titles); spawn titles use itemName now
// the page injects its own resolver (the browser build serves icons from blob URLs of the game-data pack)
let asset = (rel) => `/gen/asset/${rel}`;
export const setAssetUrl = (fn) => { asset = fn; };
const seconds = (frames) => (frames / 60).toFixed(2);

// one spell slot: the type frame behind the icon (2x, pixelated); unknown ids get a text slot.
// The title = the game's own spell name from meta (b:y425: the humanized id was wrong — CLUSTERMOD
// is "Clusterbolt"); an always-cast slot is unmistakable: the game's own always-cast badge overlaid
// on the icon (b:ppgr — a subtle 1px outline was reported as "not displayed").
export function spellSlot(id, meta, { always = false } = {}) {
  const m = meta?.[id];
  const title = esc((m?.name ?? prettyId(id)) + (always ? " (always cast)" : ""));
  if (!m?.icon) return `<span class="sp unk${always ? " ac" : ""}" title="${title}">${esc(id.slice(0, 3))}${always ? AC_BADGE : ""}</span>`;
  return `<span class="sp${always ? " ac" : ""}" title="${title}"><img class="bg" src="${asset(`ui_gfx/inventory/item_bg_${m.frame}.png`)}"><img class="ic" src="${asset(m.icon)}">${always ? AC_BADGE : ""}</span>`;
}
const AC_BADGE = `<img class="acbadge" src="${asset("ui_gfx/perk_icons/always_cast.png")}">`;

const row = (k, v) => `<div class="r"><span>${k}</span><b>${esc(v)}</b></div>`;
// the wand panel: sprite + the in-game stat list + the spell slots (empty slots included, capacity = free slots)
export function wandHtml(w, meta) {
  const filled = w.spells.length;
  const slots = [...w.alwaysCast.map((s) => spellSlot(s, meta, { always: true })), ...w.spells.map((s) => spellSlot(s, meta))];
  for (let i = filled; i < w.capacity; i++) slots.push('<span class="sp empty"></span>');
  const rows = [
    row("Shuffle", w.shuffle ? "Yes" : "No"),
    row("Spells/Cast", w.perCast),
    row("Cast delay", `${seconds(w.delay)} s`),
    row("Rechrg. Time", `${seconds(w.recharge)} s`),
    row("Mana max", w.mana),
    row("Mana chg. Spd", w.charge),
    row("Capacity", w.capacity),
    ...(w.spread !== undefined && w.spread !== 0 ? [row("Spread", `${w.spread} DEG`)] : []),
  ].join("");
  const sprite = w.sprite ? `<img class="ws" src="${asset(w.sprite)}">` : "";
  return `<div class="wand">${sprite}<div class="stats">${rows}</div><div class="slots">${slots.join("")}</div></div>`;
}

// a boss drop that depends on where the boss dies (a wand is generated from its position): a star, explained once under the list
const STAR = ' <span class="bypos" title="depends on where the boss dies">*</span>';
const card = (c, meta) => {
  const from = c.from ? `<span class="dim">${esc(dropFrom(c))}</span>` : "", star = c.byPos ? STAR : "";
  if (c.wand) {
    const hint = itemHint({ ...c, k: "wand" }); // loot carries no k; the tier comes from the id like a spawned wand's
    return `<div class="item"><div class="iname">${from}${esc(itemName(c))}${hint ? ` <span class="dim">· ${esc(hint)}</span>` : ""}${star}</div>${wandHtml(c.wand, meta)}</div>`;
  }
  if (/^spell:/.test(c.id)) return `<div class="item">${from}${spellSlot(c.id.slice(6), meta)} ${esc(meta?.[c.id.slice(6)]?.name ?? itemName(c))}${star}</div>`;
  if (/^perk:/.test(c.id)) return `<div class="item">${from}<img class="pk" src="${asset(perkIconPath(c.id))}" onerror="this.replaceWith('★')"> ${esc(itemName(c))}${star}</div>`;
  return `<div class="item">${from}${esc(itemName(c))}${star}</div>`;
};

// a list of loot (chest contents / boss drops): gold nuggets collapse into one line
function lootHtml(title, list, meta) {
  const gold = list.filter((c) => /^goldnugget/.test(c.id)).length;
  const rest = list.filter((c) => !/^goldnugget|^chest_effect/.test(c.id));
  const items = [gold ? `<div class="item">${gold} gold nugget${gold > 1 ? "s" : ""}</div>` : "", ...rest.map((c) => card(c, meta))].join("");
  return `<div class="sec">${title}</div>${items || '<div class="item dim">nothing recorded</div>'}`;
}

export function tooltipHtml(s, meta) {
  const cat = catOf(s.k);
  const hint = itemHint(s);
  // a spell spawn's title = the game's own name (b:y425), the humanized id stays the fallback
  const title = s.k === "spell" ? (meta?.[s.id]?.name ?? itemName(s)) : itemName(s);
  let h = `<div class="ttl" style="color:${cat?.color ?? "#cde"}">${esc(title)}</div><div class="pos">${hint ? `${esc(hint)} · ` : ""}(${s.x}, ${s.y})</div>`;
  if (priceLine(s)) h += `<div class="price">${esc(priceLine(s))}</div>`;
  if (s.wand) h += wandHtml(s.wand, meta);
  if (s.contents) h += lootHtml("Contents", s.contents, meta);
  else if (s.k === "chest") h += '<div class="item dim">no on-open script</div>';
  if (s.drops) h += lootHtml("Drops", s.drops, meta) + (s.drops.some((d) => d.byPos) ? `<div class="item dim bynote">${esc(BYPOS_NOTE)}</div>` : "");
  if (BOSS_NOTES[s.id]) h += `<div class="item dim bynote">${esc(BOSS_NOTES[s.id])}</div>`;
  if (s.k === "puzzle" && PUZZLE_NOTES[s.id]) h += `<div class="item dim bynote">${esc(PUZZLE_NOTES[s.id])}</div>`;
  if (s.k === "perk" && perkMeta(s.id)?.desc) h += `<div class="item dim bynote">${esc(perkMeta(s.id).desc)}</div>`;
  if (s.to) h += `<div class="item">leads to (${s.to[0]}, ${s.to[1]})</div>`;
  return h;
}

// the stylesheet the tooltip + the wand panel need (the viewer injects it once)
export const TOOLTIP_CSS = `
.wand{display:grid;grid-template-columns:auto 1fr;gap:4px 10px;margin:4px 0;padding:6px;background:rgba(0,0,0,.55);border:1px solid #5a4a2a;border-radius:3px}
.wand .ws{grid-column:1/-1;height:28px;image-rendering:pixelated;justify-self:start;transform-origin:left}
.wand .stats{grid-column:1/-1}.r{display:flex;justify-content:space-between;gap:16px;color:#bfa56a}.r b{color:#fff;font-weight:normal}
.wand .slots{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:2px;margin-top:4px}
.sp{position:relative;width:20px;height:20px;display:inline-block}.sp img{position:absolute;left:0;top:0;width:20px;height:20px;image-rendering:pixelated}
.sp.empty{background:#14100a;border:1px solid #3a3020;box-sizing:border-box}
.sp.ac{box-shadow:inset 0 0 0 2px #ffd479, 0 0 3px rgba(255,212,121,.55)}
.sp.ac .acbadge{width:9px;height:9px;left:auto;top:auto;right:-1px;bottom:-1px}
.sp.unk{background:#222;color:#999;font-size:9px;text-align:center;line-height:20px}
.ttl{font-weight:bold}.pos{opacity:.55;font-size:11px}.sec{margin-top:6px;color:#ffd479;border-bottom:1px solid #4a3e22}
.pk{width:14px;height:14px;image-rendering:pixelated;vertical-align:middle}
.price{margin:2px 0;color:#ffd24a}
.item{margin:2px 0}.iname{color:#ffd479}.dim{opacity:.6}.bypos{color:#ffb35c;font-weight:bold}.bynote{font-size:11px;margin-top:4px}
`;
