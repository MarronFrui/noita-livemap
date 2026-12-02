// genmap-search — the search bar's pure logic (public/genmap.html draws with it; tested in
// src/research/tests/generator-test/genmap-search.test.mjs). Served by the genmap server at /genmap-search.mjs; the Pages build copies it
// next to the page. Framework-free ESM; viewer modules import only each other.
//
// The player types a name; the bar completes it from everything the spawn report places (spells, bosses, perks, potions / pouches and
// the elements in them, wands, chests, hearts, orbs, eggs, stones, essences, special items, books, puzzles, refreshers, the forge) and,
// once one is picked, lights every spawn that has it and tours them nearest-first. Props, shop markers and teleporters are not items
// and are never indexed (EXCLUDED_KINDS).
//
// What an entry is. One entry = one NAME the player would type (an entry groups the spawns that share it):
//   · a spell is keyed by its id (`spell:BOMB`, the game's own name from /gen/spellmeta), a perk by its id (`perk:ELECTRICITY`);
//   · a potion / pouch is the container named by its first material ("Potion of Lava", as its tooltip says) AND every material in it is
//     an "element" entry ("Lava": the match is the element, the marks are the containers that hold it);
//   · a wand is named by its tier ("Wand (tier 5, better)"), the quest wands by their own names;
//   · everything else is keyed by kind + display name (itemName), so the five "Extra Max HP" hearts and the heart a chest holds are one entry.
// An entry's HITS are the map marks to light: the spawn itself ("direct"), or the spawn that CARRIES it — a spell is found on a shop
// shelf, on a wand (spells / always-cast), in a chest or utility box (contents), in a boss's drops, on a wand inside those; a potion's
// element is found in the flask or pouch that holds it. A mark is counted once per entry however many times it carries the thing.
import { catOf, itemName, itemHint, spawnIconPath, spawnIconFrame, spellPlace, perkIconPath, perkMeta, humanize, matName, MAX_ZF } from "./genmap-spawns.mjs";

// the report's kinds that are NOT searchable: props are physics dressing (the user's call), the shop hitboxes are markers, not goods
// (b:g4tk removes them), the teleporters are always-drawn plumbing (77 a world, not something a player hunts by name)
export const EXCLUDED_KINDS = new Set(["prop", "shop", "teleporter"]);
export const MAX_ROWS = 12; // rows the dropdown lists
export const FOCUS_ZF = 1; // the zoom a result is brought to at the most (the page's own start zoom; a higher zF = zoomed OUT)
// loot that is not worth a search row: gold nuggets and the chest's effect markers (the tooltips fold them too), the chest's trap rolls (a
// bomb projectile, an explosion, a teleport: chest_random.lua), the unnamed "perk"
const SKIP_LOOT = /^(goldnugget|chest_effect|explosion|bomb_small|teleport|perk$)/;
const KIND_LABEL = { orb: "orb", boss: "boss", wand: "wand", chest: "chest", perk: "perk", spell: "spell", potion: "potion", egg: "egg", stone: "stone", essence: "essence", item: "item", forge: "forge", book: "book", heart: "heart", refresher: "refresher", puzzle: "puzzle", element: "element" };
const PLURAL = { orb: "orbs", boss: "bosses", wand: "wands", chest: "chests", perk: "perks", spell: "spell shelves", potion: "flasks & pouches", egg: "eggs", stone: "stones", essence: "essences", item: "items", forge: "forges", book: "books", heart: "hearts", refresher: "refreshers", puzzle: "puzzles" };

// ---------------------------------------------------------------- text folding
// Case-, accent- and punctuation-insensitive text, kept 1:1 with the display string so a match can be highlighted in it: every UTF-16
// unit becomes its lower-case base letter / digit, or a space; runs of spaces collapse. `map[j]` = the index in the original of char j.
const WORD_CHAR = /[\p{L}\p{N}]/u;
const foldChar = (c) => { const b = c.normalize("NFD")[0].toLowerCase()[0]; return WORD_CHAR.test(b) ? b : " "; };
export function fold(text) {
  const str = String(text ?? "");
  let s = "";
  const map = [];
  let gap = true; // true at the start: no leading space
  for (let i = 0; i < str.length; i++) {
    const c = foldChar(str[i]);
    if (c === " ") { if (!gap) { s += " "; map.push(i); } gap = true; } else { s += c; map.push(i); gap = false; }
  }
  if (s.endsWith(" ")) { s = s.slice(0, -1); map.pop(); }
  return { s, map };
}
// a typed query, folded (NFC first: a decomposed "ä" typed as a + ¨ must still be one letter)
export const foldQuery = (q) => fold(String(q ?? "").normalize("NFC")).s;

// the spans of one folded string the query matches, and how well: tier 0 = the whole name, 1 = a word prefix (the phrase starting a word,
// or every typed word a prefix of some word, any order), 2 = a substring inside a word; `sub` orders inside a tier (tier 1: 0 = the phrase
// is the name's first word(s) exactly, 1 = starts the name but ends mid-word ("orb" in "Orbit"), 2 / 3 = the same at a later word, 4 = the
// typed words scattered). `substring` false = word-prefix tiers only (a one-letter query must not match half of the list through "a"
// inside words).
function matchFolded(f, q, toks, substring) {
  const s = f.s;
  if (!s) return null;
  if (s === q) return { tier: 0, sub: 0, spans: [[0, s.length]] };
  let best = null;
  for (let i = s.indexOf(q); i !== -1; i = s.indexOf(q, i + 1)) {
    if (i !== 0 && s[i - 1] !== " ") continue;
    const whole = i + q.length === s.length || s[i + q.length] === " ";
    const sub = (i === 0 ? 0 : 2) + (whole ? 0 : 1);
    if (!best || sub < best.sub) best = { tier: 1, sub, spans: [[i, i + q.length]] };
  }
  if (best) return best;
  if (toks.length > 1) {
    const starts = [0];
    for (let i = 1; i < s.length; i++) if (s[i - 1] === " ") starts.push(i);
    const used = new Set(), spans = [];
    for (const t of toks) {
      const at = starts.find((st) => !used.has(st) && s.startsWith(t, st));
      if (at === undefined) break;
      used.add(at);
      spans.push([at, at + t.length]);
    }
    if (spans.length === toks.length) return { tier: 1, sub: 4, spans };
  }
  if (!substring) return null;
  const j = s.indexOf(q);
  if (j !== -1) return { tier: 2, sub: j === 0 ? 0 : 1, spans: [[j, j + q.length]] };
  if (toks.length > 1) {
    const spans = toks.map((t) => { const at = s.indexOf(t); return at === -1 ? null : [at, at + t.length]; });
    if (spans.every(Boolean)) return { tier: 2, sub: 2, spans };
  }
  return null;
}
const toRanges = (f, spans) => spans.map(([a, b]) => [f.map[a], f.map[b - 1] + 1]).sort((x, y) => x[0] - y[0]);

// the display name cut into { text, hit } pieces along the matched ranges (the page bolds the hit ones)
export function highlight(name, ranges) {
  const out = [];
  let at = 0;
  for (const [a, b] of ranges ?? []) {
    if (b <= at) continue;
    const from = Math.max(a, at);
    if (from > at) out.push({ text: name.slice(at, from), hit: false });
    out.push({ text: name.slice(from, b), hit: true });
    at = b;
  }
  if (at < name.length) out.push({ text: name.slice(at), hit: false });
  return out;
}

// ---------------------------------------------------------------- naming
// a wand is named by its tier (itemHint reads it off the id): "Wand (tier 5, better)"; the named wands keep their names
const wandName = (p) => { const t = itemHint({ k: "wand", id: p.id }); return t ? `Wand (${t.split(" · ").join(", ")})` : itemName(p); };
export const spawnLabel = (p) => (p.k === "wand" ? wandName(p) : itemName(p));
const stripKey = (id) => String(id).replace(/^(spell|perk):/, "");

// the kind of a piece of loot (chest contents / boss drops carry no `k`)
function lootKind(c) {
  const id = String(c.id);
  if (c.wand) return "wand";
  if (/^spell:/.test(id)) return "spell";
  if (/^perk:/.test(id)) return "perk";
  if (id === "potion" || id === "powder_stash") return "potion";
  if (/^heart/.test(id)) return "heart";
  if (id === "spell_refresh") return "refresher";
  if (/^chest_/.test(id)) return "chest";
  if (/^egg_/.test(id)) return "egg";
  if (/stone$/.test(id)) return "stone";
  if (/^essence_/.test(id)) return "essence";
  if (/^book_/.test(id)) return "book";
  return "item";
}

// ---------------------------------------------------------------- the index
/**
 * Every searchable thing of a spawn list.
 * @param {object[]} spawns the report's spawns (the page passes its displayed list: the PERKS panel's picks are in it)
 * @param {{ spellMeta?: Record<string, { name?: string, icon?: string }> }} [opts] /gen/spellmeta: the spells' own names and icons
 * @returns {{ entries: object[], byKey: Map<string, object>, size: number }}
 *   entry = { key, name, k, label, color, glyph, icon, frame, alias, hits: [{ spawn, via, name }], count, f, fa, fl }
 */
export function buildIndex(spawns, { spellMeta = {} } = {}) {
  const byKey = new Map();
  const hold = (key, make, spawn, via) => {
    let e = byKey.get(key);
    if (!e) {
      e = make();
      e.key = key;
      e.hits = [];
      e.seen = new Set();
      byKey.set(key, e);
    }
    if (!e.seen.has(spawn)) { e.seen.add(spawn); e.hits.push({ spawn, via, name: markName(spawn) }); }
  };
  // what the mark is called in the tour's line: a shelf spell by the game's spell name (the tooltip does the same), anything else by its label
  const markName = (s) => (s.k === "spell" ? spellMeta[stripKey(s.id)]?.name ?? itemName(s) : spawnLabel(s));
  // what the entry of a thing looks like; `p` = a spawn or a piece of loot made into one ({ k, id, materials, wand })
  const kindEntry = (p) => {
    const k = p.k;
    if (k === "spell") {
      const id = stripKey(p.id), m = spellMeta[id];
      return { key: `spell:${id}`, make: () => ({ name: m?.name ?? humanize(id), k, icon: m?.icon ?? null, frame: null, alias: id }) };
    }
    if (k === "perk") {
      const id = stripKey(p.id);
      return { key: `perk:${id}`, make: () => ({ name: itemName({ k, id }), k, icon: perkIconPath(id), frame: null, alias: id }) };
    }
    const name = spawnLabel(p);
    const alias = ["boss", "item", "essence", "egg", "stone", "puzzle"].includes(k) ? String(p.id) : null;
    return { key: `${k}:${name}`, make: () => ({ name, k, icon: spawnIconPath(p), frame: spawnIconFrame(p), alias }) };
  };
  const elementEntry = (m) => ({ key: `element:${m}`, make: () => ({ name: matName(m), k: "element", icon: "items_gfx/potion.png", frame: null, alias: m }) });
  const addMaterials = (p, spawn, via) => { for (const m of p.materials ?? []) { const e = elementEntry(m); hold(e.key, e.make, spawn, via); } };
  const addWandSpells = (w, spawn, via) => {
    for (const id of new Set([...(w.alwaysCast ?? []), ...(w.spells ?? [])])) {
      const e = kindEntry({ k: "spell", id });
      hold(e.key, e.make, spawn, w.alwaysCast?.includes(id) && !w.spells?.includes(id) ? `${via}Always` : via);
    }
  };
  const addLoot = (list, spawn, via) => {
    for (const c of list ?? []) {
      if (SKIP_LOOT.test(String(c.id))) continue;
      const mat = /^material:(.+)$/.exec(String(c.id));
      if (mat) { const e = elementEntry(mat[1]); hold(e.key, e.make, spawn, via); continue; }
      const e = kindEntry({ k: lootKind(c), id: c.id, materials: c.materials, wand: c.wand });
      hold(e.key, e.make, spawn, via);
      addMaterials(c, spawn, via);
      if (c.wand) addWandSpells(c.wand, spawn, `${via}Wand`);
    }
  };
  for (const s of spawns ?? []) {
    if (EXCLUDED_KINDS.has(s.k)) continue;
    const e = kindEntry(s);
    hold(e.key, e.make, s, "direct");
    if (s.k === "potion") addMaterials(s, s, "has");
    if (s.wand) addWandSpells(s.wand, s, "wand");
    addLoot(s.contents, s, "contents");
    addLoot(s.drops, s, "drops");
  }
  const entries = [...byKey.values()];
  for (const e of entries) {
    e.name = e.name.normalize("NFC");
    e.label = e.k === "potion" && /^(Pouch|Powder Pouch)/.test(e.name) ? "pouch" : KIND_LABEL[e.k] ?? e.k;
    const cat = catOf(e.k === "element" ? "potion" : e.k);
    e.color = cat?.color ?? "#cde";
    e.glyph = cat?.glyph ?? "•";
    e.count = e.hits.length;
    e.f = fold(e.name);
    e.fa = e.alias && fold(e.alias).s !== e.f.s ? fold(e.alias) : null; // the id's own words ("light bullet", "boss pit"); one that only repeats the name is none
    e.fl = fold(e.label).s; // the category word: "perk" lists the perks
    delete e.seen;
  }
  return { entries, byKey, size: entries.length };
}

// ---------------------------------------------------------------- the search
/**
 * The entries a typed text completes to, best first: exact name > word prefix > substring (> the id's own words, for the player who types
 * the id > the category word), ties by how many marks it lights (more first), then the shorter name. A `row.alias` match shows `entry.alias`.
 * @returns {{ query: string, total: number, rows: { entry: object, score: number, ranges: number[][], alias: boolean }[] }}
 */
export function search(index, query, { limit = MAX_ROWS } = {}) {
  const q = foldQuery(query);
  if (!q || !index) return { query: q, total: 0, rows: [] };
  const toks = q.split(" ");
  const substring = q.length > 1; // one letter: word starts only
  const found = [];
  for (const entry of index.entries) {
    const m = matchFolded(entry.f, q, toks, substring);
    if (m) { found.push({ entry, score: m.tier * 10 + m.sub, ranges: toRanges(entry.f, m.spans), alias: false }); continue; }
    const a = entry.fa && substring ? matchFolded(entry.fa, q, toks, true) : null;
    if (a) found.push({ entry, score: 30 + a.tier * 10 + a.sub, ranges: [], alias: true });
    else if (substring && entry.fl.startsWith(q)) found.push({ entry, score: 60, ranges: [], alias: false }); // the category's own word, last of all
  }
  found.sort((a, b) => a.score - b.score || b.entry.count - a.entry.count || a.entry.name.length - b.entry.name.length || a.entry.name.localeCompare(b.entry.name));
  return { query: q, total: found.length, rows: found.slice(0, limit) };
}

// ---------------------------------------------------------------- the tour of an entry's marks
// `from` = a world position (the view's centre when the entry was picked): the marks are visited nearest first
export function startTour(entry, from = { x: 0, y: 0 }) {
  const d = (h) => (h.spawn.x - from.x) ** 2 + (h.spawn.y - from.y) ** 2;
  const order = [...entry.hits].sort((a, b) => d(a) - d(b) || a.spawn.y - b.spawn.y || a.spawn.x - b.spawn.x);
  return { entry, order, i: 0 };
}
export const tourHit = (t) => t?.order[t.i] ?? null;
export const stepTour = (t, by = 1) => { const n = t.order.length; return { ...t, i: n ? (((t.i + by) % n) + n) % n : 0 }; };
export const tourCounter = (t) => `${t.i + 1} / ${t.order.length}`;

// how a mark holds the thing, in words
const VIA_TEXT = {
  wand: "on this wand", wandAlways: "always cast on this wand", contents: "inside", contentsWand: "on a wand inside", contentsWandAlways: "always cast on a wand inside",
  drops: "dropped", dropsWand: "on a wand it drops", dropsWandAlways: "always cast on a wand it drops", has: "inside",
};
export function hitText(hit) {
  const s = hit.spawn;
  const how = hit.via === "direct" ? (s.k === "spell" ? spellPlace(s) : itemHint(s)) : VIA_TEXT[hit.via];
  return `${hit.name ?? spawnLabel(s)}${how ? ` · ${how}` : ""} (${s.x}, ${s.y})`;
}
export const tourText = (t) => (t ? `${tourCounter(t)} · ${hitText(tourHit(t))}` : "");
// one line on where an entry's marks come from: "3 spell shelves · 2 on wands · 1 in chests"
export function breakdown(entry) {
  const n = new Map();
  const add = (text) => n.set(text, (n.get(text) ?? 0) + 1);
  for (const h of entry.hits) {
    const k = PLURAL[h.spawn.k] ?? h.spawn.k, v = h.via;
    if (v === "direct") add(k);
    else if (v === "wand" || v === "wandAlways") add("on wands");
    else if (v.startsWith("drops")) add(/Wand/.test(v) ? "on dropped wands" : "boss drops");
    else add(/Wand/.test(v) ? `on wands in ${k}` : `in ${k}`); // contents / has
  }
  return [...n].sort((a, b) => b[1] - a[1]).map(([t, c]) => `${c} ${t}`).join(" · ");
}

// What the page does when a mark is chosen: the world position to centre, the zoom to show it at, and the categories to switch on.
// zF is the page's continuous zoom (a HIGHER zF = zoomed OUT). The zoom is never pulled OUT past FOCUS_ZF's view — and a dense category
// (MAX_ZF: spells, flasks, hearts, props) only draws below its limit, so the zoom is held under it with half a level to spare.
export function focusPlan(hit, { zF = FOCUS_ZF, enabled = new Set(), hits = [hit] } = {}) {
  const limit = MAX_ZF[hit.spawn.k];
  let z = Math.min(zF, FOCUS_ZF);
  if (limit !== undefined) z = Math.min(z, limit - 0.5);
  const enable = [...new Set(hits.map((h) => h.spawn.k))].filter((k) => !enabled.has(k) && catOf(k) && !catOf(k).always);
  return { x: hit.spawn.x, y: hit.spawn.y, zF: Math.max(0, z), enable };
}
// "Books & tablets, Eggs" — the note when the search switched categories on
export const enableNote = (ks) => (ks.length ? `${ks.map((k) => catOf(k)?.label ?? k).join(", ")} switched on` : "");

// ---------------------------------------------------------------- the highlight
/**
 * Rings round the marks of the chosen entry on the page's canvas (called from its draw(), after the spawn icons). Marks whose category is
 * off are not ringed (there is nothing under the ring); the ones off screen are skipped; the mark the tour stands on gets a big pulsing ring
 * and a pointer. `pulse` 0..1 is the animation phase (0 = at rest).
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ hits: {spawn: object}[], current: object|null, cam: {x:number,y:number}, scale: number, width: number, height: number,
 *           w2c: {x:number,y:number}, size: number, pulse?: number, enabled?: Set<string> }} v
 * @returns {number} how many rings were drawn
 */
export function drawHighlights(ctx, { hits, current = null, cam, scale, width, height, w2c, size, pulse = 0, enabled = null }) {
  const base = size / 2 + 5, margin = base + 12;
  const ox = w2c.x - cam.x, oy = w2c.y - cam.y;
  let drawn = 0;
  ctx.save();
  ctx.lineJoin = "round";
  for (const h of hits) {
    if (enabled && !enabled.has(h.spawn.k)) continue;
    const sx = (h.spawn.x + ox) * scale + width / 2, sy = (h.spawn.y + oy) * scale + height / 2;
    if (sx < -margin || sy < -margin || sx > width + margin || sy > height + margin) continue;
    const now = h === current;
    const r = base + (now ? 4 + 4 * pulse : 0);
    ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(0,0,0,.85)"; ctx.lineWidth = now ? 7 : 5; ctx.stroke();
    ctx.strokeStyle = now ? "#fff3c4" : "#ffd479"; ctx.lineWidth = now ? 3.5 : 2.5; ctx.stroke();
    if (now) { // a pointer above the ring
      ctx.beginPath(); ctx.moveTo(sx, sy - r - 3); ctx.lineTo(sx - 7, sy - r - 15); ctx.lineTo(sx + 7, sy - r - 15); ctx.closePath();
      ctx.fillStyle = "#ffd479"; ctx.strokeStyle = "rgba(0,0,0,.85)"; ctx.lineWidth = 2; ctx.stroke(); ctx.fill();
    }
    drawn++;
  }
  ctx.restore();
  return drawn;
}

// the line the dropdown / note shows while the report is still being built (describeSpawnLoad's text when there is one)
export const loadingText = (progress) => (progress?.text ? `loading wands / items… ${progress.text}` : "loading wands / items…");
