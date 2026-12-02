// The viewer's SPAWN REPORT of one world: the notable spawns (orbs, teleporters, bosses + what they drop,
// chests (and utility boxes, and the Pacifist chests) + what they hold, wands + their stats, perks, shop spells, potions / pouches + their materials,
// hearts, spell refreshers, essences, books, curios, shops, the Forge, the puzzle structures + the perk deck), flat JSON ready for the overlay (src/generator/viewer/genmap-spawns.mjs). Everything is the game's own Lua
// (lib/spawns.mjs lanes + lib/entity-runtime.mjs); `flags` = the unlocked-spell set (A29: the player's own
// persistent flags decide it; the default of a report is "all unlocks", like Telescope's).
import { collectSpawns, priceOf } from "./spawns.mjs";
import { chestContents } from "./chests.mjs";
import { allBossDrops } from "./boss-drops.mjs";
import { worldHost } from "./entity-runtime.mjs";
import { wangEntities, imageSpawnsFor, workEntities } from "./world-gen.mjs";
import { chamberEntities } from "./secret-chambers.mjs";
import { collectPuzzles } from "./puzzles.mjs";
import { perkDeck, perkRows } from "./perk-deck.mjs";
import fs from "node:fs";
import path from "node:path";
import { loadActions } from "./actions-table.mjs";

export const REPORT_CATEGORIES = ["orb", "teleporter", "boss", "chest", "wand", "perk", "spell", "potion", "egg", "stone", "essence", "item", "book", "prop", "heart", "refresher", "shop", "forge", "puzzle"];

// the notable props only (b:pqs9): barrels, boxes / crates, tanks, seamines, forcefield generators.
// The decorative physics dressing (bones, vases, lamps, furniture, statues, …) stays out of the report.
export const PROPS_RE = /physics_barrel_|physics_box_|physics_crate\.xml|physics_propane_tank|physics_pressure_tank|suspended_tank_|suspended_seamine\.xml|physics_seamine\.xml|forcefield_generator\.xml/;

const short = (p) => p.split("/").pop().replace(/\.xml$/, "");
const WAND_RE = /\/items\/wand|\/wands\//;
const fmtWand = (w) => ({
  shuffle: w.shuffle, perCast: w.spellsPerCast, delay: w.castDelay, recharge: w.rechargeTime,
  mana: Math.round(w.manaMax), charge: Math.round(w.manaChargeSpeed), capacity: w.capacity, spread: w.spreadDegrees, speed: w.speedMultiplier, sprite: w.spriteFile?.replace(/^data\//, "") ?? null, spells: w.spells, alwaysCast: w.alwaysCast,
});
const summarize = (d) => (d.wand ? { wand: fmtWand(d.wand) } : d.materials ? { materials: d.materials.map((m) => m.material) } : {});
// a boss drop as the report carries it; `byPos` (boss-drops.mjs) = it changes when the boss dies somewhere else than where it spawns
const dropOf = (d) => ({ id: short(d.path.replace(/^(spell|perk):/, "$1:")), ...summarize(d), ...(d.byPos ? { byPos: true } : {}) });
// the Gate Guardian's four monsters (one marker, at the gate): path -> the monster's own id
const GATE_RE = /boss_gate\/(gate_monster_[a-d])\.xml$/;

// a teleporter's destination = its TeleportComponent target (x absolute flag, y absolute flag else relative)
const teleCache = new Map();
function teleDest(dataDir, e) {
  const file = e.path;
  if (!teleCache.has(file)) {
    let t = null;
    try {
      const xml = fs.readFileSync(path.join(dataDir, file.replace(/^data\//, "")), "utf-8");
      const c = xml.match(/<TeleportComponent\b[^>]*>/)?.[0];
      const x = c?.match(/target\.x="(-?[\d.]+)"/)?.[1], y = c?.match(/target\.y="(-?[\d.]+)"/)?.[1];
      if (x !== undefined && y !== undefined) t = { x: +x, y: +y, ax: /target_x_is_absolute_position="1"/.test(c), ay: /target_y_is_absolute_position="1"/.test(c) };
    } catch { /* no component: no destination */ }
    teleCache.set(file, t);
  }
  const t = teleCache.get(file);
  return t ? { to: [Math.round(t.ax ? t.x : e.x + t.x), Math.round(t.ay ? t.y : e.y + t.y)] } : {};
}

// every unlock flag of the spell table (= "all unlocks")
export const allUnlockFlags = (dataDir) => new Set(loadActions(dataDir).map((a) => a.requiresFlag).filter(Boolean));

// is `flags` the unlock set the world was built with (then its own wang / scene-image lanes already hold the report's picks)?
export const sameBuildFlags = (world, flags) => {
  const built = world.flags ?? new Set();
  return built.size === flags.size && [...built].every((f) => flags.has(f));
};

// world = ensureWorld() result (awaited). Returns { seed, flags: n, count, spawns: [{ k, x, y, id, label, ...detail }] }.
// onProgress(k): 0..1 over the build (the report job's progress feed)
export function buildSpawnReport(world, { flags = allUnlockFlags(world.dataDir), onProgress = () => {} } = {}) {
  // the wang lane's entity picks and the scene-image lane's (temple + placed scenes) are frozen with the build-time flags
  // (b:qjf9, A34): a report with a DIFFERENT unlock set re-runs both recording passes under its own flags, so the header's
  // `flags: n` holds for every spell record and a full world's report equals a spawn-only world's built with the report's flags.
  // A report world built with the report's own flags (the server's spawn-only worlds) reuses both.
  const same = sameBuildFlags(world, flags);
  const w = Object.assign(Object.create(Object.getPrototypeOf(world)), world, { flags });
  if (!same) {
    w.wangSceneLog = wangEntities(world, flags);
    const pass = imageSpawnsFor(world, flags);
    w.templeSpawns = pass.templeSpawns;
    w.imageSpawnEntities = pass.entities;
  }
  w.workEntities = workEntities(world, flags); // the Work rows' lane (Heaven / Hell, C210): a report-time pass under the report's own unlock set
  w.chamberEntities = chamberEntities(world, flags); // the three secret chambers (the Eye Room's spells…): a report-time pass on the full runtime, under the report's flags
  const all = collectSpawns(w);
  onProgress(0.3);
  const host = worldHost(w, { flags });
  const out = [];
  const push = (k, e, extra = {}) => out.push({ k, x: Math.round(e.x), y: Math.round(e.y), id: short(e.path), source: e.source, ...extra });

  const chests = new Map(chestContents(w, all, { flags }).map((c) => [c.chest, c.contents]));
  onProgress(0.4);
  const drops = new Map(allBossDrops(w, all, { flags }).map((b) => [`${Math.round(b.x)},${Math.round(b.y)},${b.boss}`, b]));
  onProgress(0.45);
  const gate = []; // the Gate Guardian's monster records
  let wandsSeen = 0;
  const wandsTotal = all.filter((e) => e.category === "wand").length || 1;

  for (const e of all) {
    switch (e.category) {
      case "orb": if (/\/items\/orbs\//.test(e.path)) push("orb", e); break;
      case "teleporter": push("teleporter", e, teleDest(w.dataDir, e)); break;
      case "boss": {
        if (GATE_RE.test(e.path)) { gate.push(e); break; } // the four guardians = one boss, below
        if (/\/boss_|boss_dragon|boss_pit|fish_giga|maggot_tiny\.xml/.test(e.path) && !/sampo|music|reference_point|statue|victoryroom|ending|spawn_check|trigger|spawner/.test(e.path)) push("boss", e, { drops: null });
        break;
      }
      case "chest": push("chest", e, { contents: chests.get(e)?.map((c) => ({ id: short(c.path), ...summarize(c) })) ?? null, ...(e.pacifist ? { pacifist: true } : {}) }); break;
      case "wand": {
        if (++wandsSeen % 16 === 0) onProgress(0.45 + 0.5 * (wandsSeen / wandsTotal));
        if (!WAND_RE.test(e.path)) break;
        const d = e.wand ?? host.describeWand(host.loadEntity(e.path, e.x, e.y).id);
        push("wand", e, { ...(d ? { wand: fmtWand(d) } : {}), ...(e.source === "temple" || e.price !== undefined ? { shop: true } : {}), ...(e.place ? { place: e.place } : {}), ...priceOf(e) });
        break;
      }
      case "perk": if (e.path.startsWith("perk:")) push("perk", e, { id: e.path.slice(5) }); break;
      // `fn` = the spawn function that placed it (spawn_all_shopitems = a holy mountain's shop, spawn_shopitem = another shop, spawn_specialshop
      // = Heaven / Hell's, spawn_ocarina = the Kantele room's …); `place` = a secret chamber (the Eye Room's spells)
      // `price` / `sale` = a shop item's price in gold (the game's own ItemCostComponent `cost`: generate_shop_item.lua) and whether it is the shop's half-price sale item
      case "spell": if (e.path.startsWith("spell:")) push("spell", e, { id: e.path.slice(6), ...(e.fn ? { fn: e.fn } : {}), ...(e.place ? { place: e.place } : {}), ...priceOf(e) }); break;
      case "potion": if (e.materials) push("potion", e, { materials: e.materials.map((m) => m.material) }); break;
      case "egg": push("egg", e); break;
      case "stone": push("stone", e); break;
      case "essence": push("essence", e); break;
      case "item": push("item", e, /utility_box\.xml$/.test(e.path) ? { contents: chests.get(e)?.map((c) => ({ id: short(c.path), ...summarize(c) })) ?? null } : {}); break;
      case "book": if (/\/items\/books\//.test(e.path)) push("book", e); break;
      case "prop": if (PROPS_RE.test(e.path)) push("prop", e); break;
      case "heart": push("heart", e); break;
      case "refresher": push("refresher", e); break; // the Spell refresher pickups (the holy mountains', the boss arena's)
      case "forge": push("forge", e); break; // the Forge: throw a broken wand in -> a better wand
      case "shop": if (/shop_hitbox/.test(e.path)) push("shop", e); break; // one marker per shop room (its hitbox: the wand / spell shops of the temples + scenes)
      default:
    }
  }
  // the puzzle structures: one marker per scene whose art is one of the game's puzzles (lib/puzzles.mjs)
  for (const p of collectPuzzles(w, w.wangSceneLog)) out.push({ k: "puzzle", x: Math.round(p.x), y: Math.round(p.y), id: p.id, source: "wang", mat: short(p.mat) });
  // the Gate Guardian: ONE marker at the gate (the four monsters stand within ~60 px of it), each monster's card drop labelled by its name
  if (gate.length) {
    const g = gate[0];
    const members = gate.map((m) => ({ id: m.path.match(GATE_RE)[1], hit: [...drops.values()].find((d) => Math.abs(d.x - m.x) < 2 && Math.abs(d.y - m.y) < 2 && d.boss === m.path.match(GATE_RE)[1]) }));
    out.push({ k: "boss", x: Math.round(g.gx), y: Math.round(g.gy), id: "gate_guardian", source: g.source, via: g.via, members: members.map((m) => m.id),
      drops: members.flatMap((m) => (m.hit?.drops ?? []).map((d) => ({ ...dropOf(d), from: m.id }))) });
  }
  // bosses: attach their death drops (the drop's own death position = the spawn position)
  for (const b of out) {
    if (b.k !== "boss" || b.id === "gate_guardian") continue;
    const hit = [...drops.values()].find((d) => Math.abs(d.x - b.x) < 2 && Math.abs(d.y - b.y) < 2);
    if (hit?.drops) b.drops = hit.drops.map(dropOf);
  }
  // boss records the death table keys by trigger / spawn (pyramid, dragon, pit …) that the filter above skipped
  for (const d of drops.values()) {
    if (/^gate_monster_/.test(d.boss)) continue; // merged into the Gate Guardian's marker above
    if (out.some((b) => b.k === "boss" && Math.abs(b.x - d.x) < 2 && Math.abs(b.y - d.y) < 2)) continue;
    out.push({ k: "boss", x: Math.round(d.x), y: Math.round(d.y), id: `boss_${d.boss}`, source: "death-table", drops: (d.drops ?? []).map(dropOf) });
  }
  // the perk deck (perk.lua's own, with no perk picked yet) + every perk's name / icon / stacking data, for the viewer's PERKS panel; the holy
  // mountains' perks (temple / scene lane) get their row + position in it (lib/perk-deck.mjs)
  const { errors: deckErrors, ...deck } = perkDeck(w, { flags });
  out.errors = [...host.errors, ...deckErrors];
  // A parallel world: the entities carry their TRUE world x (the position the game's functions were seeded on);
  // the viewer draws one world at a time in the generator frame, so x / to[0] come back shifted by -pw·W
  // (wx keeps the true x for the tooltip).
  const dx = w.pwDx ?? 0;
  if (dx) for (const e of out) { e.wx = e.x; e.x -= dx; if (e.to) e.to = [e.to[0] - dx, e.to[1]]; }
  deck.rows = perkRows(out); // after the parallel-world shift: the rows are in the viewer's frame, like the spawns
  return { seed: w.seed, flags: flags.size, count: out.length, spawns: out, errors: out.errors, pw: w.pw ?? 0, perkDeck: deck };
}
