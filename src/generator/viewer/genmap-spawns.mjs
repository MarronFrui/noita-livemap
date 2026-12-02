// genmap-spawns — the spawn overlay's pure logic (public/genmap.html draws with it; tested in
// src/research/tests/generator-test/genmap-spawns.test.mjs). Served by the genmap server at /genmap-spawns.mjs. Framework-free ESM.
// Data = /gen/spawns/:seed (src/generator/lib/spawn-report.mjs): { spawns: [{ k, x, y, id, ... }] }, x / y in
// game world px; the viewer's canvas frame = world + (17920, 31744).

export const SPAWN_CATS = [
  { k: "orb", label: "Orbs", color: "#ffd84a", glyph: "●", on: true },
  { k: "boss", label: "Bosses", color: "#ff4d4d", glyph: "☠", on: true },
  { k: "teleporter", label: "Teleporters", color: "#4de1ff", glyph: "◈", on: true, always: true },
  { k: "wand", label: "Wands", color: "#ff9d3d", glyph: "/", on: true },
  { k: "chest", label: "Chests", color: "#c8a46a", glyph: "▣", on: true },
  { k: "perk", label: "Perks", color: "#7dff7d", glyph: "★", on: true },
  { k: "spell", label: "Spells (shops, Eye Room)", color: "#c07dff", glyph: "✦", on: true },
  { k: "potion", label: "Potions & pouches", color: "#6fa8ff", glyph: "⬤", on: true },
  { k: "egg", label: "Eggs", color: "#e3d18f", glyph: "◒", on: true },
  { k: "stone", label: "Stones & runestones", color: "#9ff2c8", glyph: "◆", on: true },
  { k: "essence", label: "Essences", color: "#4df0d0", glyph: "✺", on: true },
  { k: "item", label: "Special items", color: "#ffb35c", glyph: "✧", on: true },
  { k: "forge", label: "Forge (broken wand → better wand)", color: "#ff8a3d", glyph: "⚒", on: true },
  { k: "book", label: "Books & tablets", color: "#d8c8a0", glyph: "▤", on: false },
  { k: "prop", label: "Props", color: "#b8a68f", glyph: "◱", on: false },
  { k: "heart", label: "Hearts & Health Regen", color: "#ff7da8", glyph: "♥", on: true },
  { k: "refresher", label: "Spell refreshers", color: "#5fe08a", glyph: "↻", on: true },
  { k: "puzzle", label: "Puzzles & secrets", color: "#d6a8ff", glyph: "✱", on: true },
];
// There is no "shop" category: the report still carries one marker per shop room (k "shop", shop_hitbox), but the legend row was useless
// (the shop's goods are the spells / wands marked "for sale") and the markers are neither listed nor drawn (backlog g4tk).
// in-game perk icon of a perk spawn id (PERK ids are upper-case in perk_list.lua; files are lower-case)
// The nine perks whose ui_icon file is not their lower-cased id (perk_list.lua ui_icon; checked against the whole list in tests)
export const PERK_ICON_FILES = {
  food_clock: "mystery_eggplant", wand_radar: "radar_wand", item_radar: "radar_item", moon_radar: "radar_moon", bleed_slime: "slime_blood",
  bleed_oil: "oil_blood", bleed_gas: "gas_blood", no_more_knockback: "no_player_knockback", genome_random_allies: "random_allies",
};
export const perkIconPath = (id) => {
  const k = String(id).replace(/^perk:/, "").toLowerCase();
  return `ui_gfx/perk_icons/${PERK_ICON_FILES[k] ?? k}.png`;
};
// The pickup hearts' sprite sheets, by the entity's own image_file (data/entities/items/pickup/heart*.xml -> data/items_gfx/heart*.xml):
// heart / heart_better = Extra Max HP (heart_extrahp, the heart with the +), heart_evil = the Cursed one (purple), heart_fullhp (+ its
// Holy Mountain variant) = the plain heart (heart.png).
export const HEART_ICONS = { heart: "heart_extrahp.png", heart_better: "heart_extrahp.png", heart_evil: "heart_extrahp_evil.png", heart_fullhp: "heart.png", heart_fullhp_temple: "heart.png" };
// in-game icon path (under data/) of a spawn that has one (perks, orbs, teleporters, eggs), else null -> the category glyph
export const spawnIconPath = (s) =>
  s.k === "perk" ? perkIconPath(s.id)
  : s.k === "orb" ? `items_gfx/orbs/${s.id}.png`
  : s.k === "teleporter" ? "buildings_gfx/teleport_center.png"
  : s.k === "egg" ? `items_gfx/${EGG_ICONS[s.id] ?? "egg.png"}`
  : s.k === "stone" ? `items_gfx/${STONE_ICONS[s.id]}`
  : s.k === "essence" ? `items_gfx/${ESSENCE_ICONS[s.id] ?? `essences/${s.id}.png`}`
  : s.k === "item" ? (ITEM_ICONS[s.id] ? `items_gfx/${ITEM_ICONS[s.id]}` : null)
  : s.k === "book" ? `items_gfx/${BOOK_ICONS[s.id] ?? "book_small.png"}`
  : s.k === "prop" ? `props_gfx/${PROP_ICONS[s.id]}`
  : s.k === "wand" ? (s.wand?.sprite ?? null) // the wand's own sprite (the report carries it)
  : s.k === "potion" ? (/powder_stash|pouch/.test(s.id) ? "items_gfx/powder_stash.png" : "items_gfx/potion.png")
  : s.k === "forge" ? "items_gfx/broken_wand.png"
  : s.k === "heart" ? `items_gfx/${HEART_ICONS[s.id] ?? "heart_extrahp.png"}`
  : s.k === "refresher" ? "items_gfx/spell_refresh.png" // the entity's own image_file (spell_refresh.xml -> its Sprite's png)
  : null;
// The part of an icon's image to draw, [sx, sy, sw, sh], or null for the whole image. A pickup's sprite is an ANIMATION SHEET, and its first
// frame is the top-left cell: the hearts' sheets are 80x20 / 80x40 of 20x20 cells (the RectAnimation of items_gfx/heart*.xml: frame_width /
// frame_height 20, pos 0,0) — drawn whole they were a row of tiny hearts — and the orb's is 7 frames of 40x50.
export const spawnIconFrame = (s) => (s.k === "heart" || s.k === "refresher" ? [0, 0, 20, 20] : s.k === "orb" ? [0, 0, 40, 50] : null); // the refresher's sheet is 80x20 of 20x20 cells too
// icon edge in screen px for a canvas zoom `scale` (px per world px): never tiny, grows when zoomed in
export const iconSize = (scale) => Math.round(Math.min(44, Math.max(20, 16 + scale * 6)));
export const catOf = (k) => SPAWN_CATS.find((c) => c.k === k);
// categories the panel lists (teleporters are always drawn, with a destination anchor)
export const panelCats = () => SPAWN_CATS.filter((c) => !c.always);
export const defaultEnabled = () => new Set(SPAWN_CATS.filter((c) => c.on).map((c) => c.k));

// English display names, from the game's own data/translations/common.csv + materials.xml (verified in
// src/research/tests/generator-test/genmap-spawns.test.mjs); the boss nicknames: https://noita.wiki.gg/wiki/Category:Bosses
export const MATERIAL_NAMES = {
  lava: "lava", water: "water", blood: "blood", alcohol: "whiskey", oil: "oil", slime: "slime", acid: "acid",
  radioactive_liquid: "toxic sludge", gunpowder_unstable: "gunpowder", liquid_fire: "fire", blood_cold: "freezing liquid",
  magic_liquid_unstable_teleportation: "unstable teleportatium", magic_liquid_polymorph: "polymorphine",
  magic_liquid_random_polymorph: "chaotic polymorphine", magic_liquid_berserk: "berserkium", magic_liquid_charm: "pheromone",
  magic_liquid_invisibility: "invisiblium", material_confusion: "flummoxium", magic_liquid_movement_faster: "acceleratium",
  magic_liquid_faster_levitation: "levitatium", magic_liquid_worm_attractor: "worm pheromone", magic_liquid_protection_all: "ambrosia",
  magic_liquid_mana_regeneration: "concentrated mana", magic_liquid_hp_regeneration: "healthium", purifying_powder: "purifying powder",
  magic_liquid_weakness: "diminution", sima: "sima", beer: "beer", juhannussima: "juhannussima", mammi: "mämmi",
  sand: "sand", soil: "soil", snow: "snow", salt: "salt", coal: "coal", gunpowder: "gunpowder", fungisoil: "fungal soil",
  copper: "copper", silver: "silver", gold: "gold", brass: "brass", bone: "bone dust", fungi: "weird fungus",
};
// boss id -> [real name, nickname] (from the game's own translations; nicknames from the wiki)
export const BOSS_NAMES = {
  boss_pit: ["Sauvojen tuntija", "Connoisseur of Wands"],
  boss_dragon: ["Suomuhauki", "Dragon"],
  boss_pyramid: ["Kolmisilmän koipi", "Three-Eye's Legs"],
  boss_limbs: ["Kolmisilmän koipi", "Three-Eye's Legs"],
  fish_giga: ["Syväolento", "Creature of the Deep"],
  boss_fish: ["Syväolento", "Creature of the Deep"],
  boss_sky: ["Kivi", "Stone"],
  boss_sky_phase2_marker: ["Kivi", "Stone"],
  boss_ghost: ["Unohdettu", "Forgotten"],
  boss_wizard: ["Mestarien mestari", "Master of Masters"],
  boss_alchemist: ["Ylialkemisti", "High Alchemist"],
  boss_robot: ["Kolmisilmän silmä", "Three-Eye's Eye"],
  boss_centipede: ["Kolmisilmä", "Three-Eye"],
  boss_meat: ["Kolmisilmän sydän", "Three-Eye's Heart"],
  maggot_tiny: ["Limatoukka", "Slime Maggot (Tiny)"],
  gate_guardian: ["Veska, Molari, Mokke & Seula", "Gate Guardian"],
  gate_monster_a: ["Veska", "Goalkeeper"],
  gate_monster_b: ["Molari", "Goalkeeper"],
  gate_monster_c: ["Mokke", "Goalkeeper"],
  gate_monster_d: ["Seula", "Sieve"],
  islandspirit: ["Tapion vasalli", "Tapio's Vassal (the Deer)"],
  friend: ["Toveri", "Friend"],
};

// how each boss that is not simply "there" comes about, one dim line in its tooltip; every one is the game's own script (checked on the shipped data):
//   gate_guardian = buildings/wizardcave_gate.lua (3 eggs, tag egg_item, within 70 px) -> the four monsters of wizardcave_gate_monster_spawner.xml;
//   islandspirit  = boss_spirit/spawner.lua (a player within 200 px and HELPLESS_KILLS >= 30) -> spawn_portal.xml -> spawn_spirit.lua;
//   maggot_tiny   = buildings/maggotspot.lua (a player within 220 px);
//   boss_sky      = animals/boss_sky/boss_sky.lua (death: only the achievement flag + the phase-2 apparitions, no drop).
export const BOSS_NOTES = {
  gate_guardian: "wakes when 3 eggs are thrown at the triangular gate; each of its four guardians drops one random unlocked spell",
  islandspirit: "appears once 30 or more helpless animals have been killed near the lake statue's spirit spawner",
  maggot_tiny: "wakes when a player comes within 220 px of the maggot spot",
  boss_sky: "no drops; its second phase appears at the three phase-2 markers",
};
const BOSS_HINTS = { gate_guardian: "triangular gate · 3 eggs", islandspirit: "after 30 helpless kills", maggot_tiny: "wakes when you come near", boss_sky: "no drops" };

// "chaotic polymorphine" -> "Chaotic Polymorphine" (keeps ä etc.)
export const titleCase = (s) => String(s).toLowerCase().replace(/(^| )\w/g, (c) => c.toUpperCase());
// "WORM_RAIN" -> "Worm Rain"; "teleport_bunker_back" -> "Bunker Back"
export const humanize = (id) => titleCase(String(id).replace(/^(spell:|perk:|boss_|orb_|teleport_)/, "").replace(/_/g, " "));

export const matName = (m) => titleCase(MATERIAL_NAMES[m] ?? humanize(m)); // a material's display name (the search bar's "element" rows use it too)
const HEART_NAMES = { heart: "Extra Max HP", heart_better: "Large Extra Max HP", heart_evil: "Cursed Extra Max HP", heart_fullhp: "Full Health Regeneration", heart_fullhp_temple: "Full Health Regeneration" };
const CHEST_NAMES = { chest_random: "Treasure Chest", chest_random_super: "Great Treasure Chest", chest_steel: "Treasure Chest", chest_dark: "Dark Chest", chest_light: "Coral Chest", chest_mimic: "Matkija (Mimic)", chest_leggy: "Jalkamatkatavara (Leggy Mimic)" };
const WAND_NAMES = { wand_good_1: "Wand of Swiftness", wand_good_2: "Wand of Destruction", wand_good_3: "Wand of Multitudes", wand_vihta: "Vihta" };
// the game's own egg item names (data/translations/common.csv: item_egg_fire, ...; verified in
// src/research/tests/generator-test/genmap-spawns.test.mjs); the unnamed egg entities fall back to humanize
export const EGG_NAMES = { egg_fire: "Toasty egg", egg_hollow: "Hollow egg", egg_purple: "Chilly egg", egg_slime: "Slimy egg", egg_worm: "Wiggling egg" };
// each egg entity's own image_file (data/entities/items/pickup/egg_*.xml)
export const EGG_ICONS = { egg_fire: "egg_red.png", egg_hollow: "egg_slime.png", egg_monster: "egg.png", egg_purple: "egg_purple.png", egg_red: "egg_red.png", egg_slime: "egg_slime.png", egg_spiders: "egg_purple.png", egg_worm: "egg_worm.png" };
// the pickup stones' game-own names (common.csv; the game shows them as the Finnish names even in EN) and
// each entity's own image_file (data/entities/items/pickup/*.xml)
// + the wandstone and the runestones (entities/items/pickup/runestones/; their names are the game's item_runestone_* strings)
export const STONE_NAMES = {
  thunderstone: "Ukkoskivi", brimstone: "Kiuaskivi", waterstone: "Vuoksikivi", stonestone: "Tannerkivi", musicstone: "Kuulokivi", beamstone: "Sädekivi", poopstone: "Kakkakikkare", wandstone: "Sauvan Ydin",
  runestone_laser: "Runestone of light", runestone_fireball: "Runestone of fire", runestone_lava: "Runestone of magma", runestone_disc: "Runestone of edges",
  runestone_null: "Runestone of emptiness", runestone_slow: "Runestone of weight", runestone_metal: "Runestone of Metal",
};
export const STONE_ICONS = {
  thunderstone: "smallgem_03.png", brimstone: "brimstone.png", waterstone: "waterstone.png", stonestone: "stonestone.png", musicstone: "musicstone.png", beamstone: "beamstone.png", poopstone: "kakke.png", wandstone: "goldnugget_01.png",
  runestone_laser: "runestones/runestone_laser.png", runestone_fireball: "runestones/runestone_fireball.png", runestone_lava: "runestones/runestone_lava.png", runestone_disc: "runestones/runestone_disc.png",
  runestone_null: "runestones/runestone_null.png", runestone_slow: "runestones/runestone_slow.png", runestone_metal: "runestones/runestone_metal.png",
};
// The essences (data/entities/items/pickup/essence_*.xml). The entity ids keep the developers' old names: the game's own
// strings call essence_laser "Essence of Earth" and essence_alcohol "Essence of Spirits" (common.csv item_essence_*).
export const ESSENCE_NAMES = { essence_fire: "Essence of Fire", essence_water: "Essence of Water", essence_air: "Essence of Air", essence_laser: "Essence of Earth", essence_alcohol: "Essence of Spirits" };
export const ESSENCE_ICONS = Object.fromEntries(Object.keys(ESSENCE_NAMES).map((id) => [id, `essences/${id}.png`]));
// The one-off curios the wang / scene / init lanes place (the entity's own item_name string + image_file; the two
// instruments' image_file is an animation xml over kantele.png / flute.png).
export const ITEM_NAMES = {
  kantele: "Kantele", flute: "Huilu", leukaluu_kantele: "Kantele hauen leukaluusta", evil_eye: "Paha Silmä",
  greed_curse: "Eternal Wealth", gourd: "Refreshing gourd", utility_box: "Utility box",
};
export const ITEM_ICONS = {
  kantele: "kantele.png", flute: "flute.png", leukaluu_kantele: "wands/custom/leukaluu_kantele.png", evil_eye: "evil_eye.png",
  greed_curse: "greed_curse.png", gourd: "gourd.png", utility_box: "utility_box.png",
};
// The books / tablets (data/entities/items/books/): the eleven orb-room tablets + the lore books. Each is named by its
// own booktitle* / item_book_* string; the tablets inherit base_book's emerald_tablet.png, the others carry book_small.png.
export const BOOK_NAMES = {
  book_00: "Emerald Tablet - volume I", book_01: "Emerald Tablet of Thoth", book_02: "Emerald Tablet - volume II", book_03: "Emerald Tablet - volume III",
  book_04: "Emerald Tablet - volume IV", book_05: "Emerald Tablet - volume V", book_06: "Emerald Tablet - volume VI", book_07: "Emerald Tablet - volume VII",
  book_08: "Emerald Tablet - volume VIII", book_09: "Emerald Tablet - volume IX", book_10: "Emerald Tablet - volume X",
  book_corpse: "Tabula Smaragdina", book_tree: "Secretorum Hermetis", book_barren: "Adept’s Note", book_bunker: "Alchemist's Note", book_mestari: "A Cunning Contraption",
  book_diamond: "Book of the Jewel", book_essences: "Tome of Essences", book_hint: "Book of Guidance", book_moon: "Book of Celestial Bodies",
  book_music_a: "Alchemist's Notebook", book_music_b: "Research Notes", book_music_c: "Book of the Key", book_robot: "Musings of an Adventurer",
  book_all_spells: "Map of Gnosis", book_s_a: "Notes on Grand Alchemy", book_s_b: "Notes on Grand Alchemy", book_s_c: "Notes on Grand Alchemy", book_s_d: "Notes on Grand Alchemy", book_s_e: "Notes on Grand Alchemy",
};
export const BOOK_ICONS = Object.fromEntries(Object.keys(BOOK_NAMES).map((id) => [id, /^book_(\d\d|corpse|tree)$/.test(id) ? "emerald_tablet.png" : id === "book_all_spells" ? "laboratory_tablet.png" : /^book_s_/.test(id) ? "book_s_small.png" : "book_small.png"]));
// the notable props (src/generator/lib/spawn-report.mjs PROPS_RE). Props carry NO game UI names (they are physics
// dressing — swept common.csv: no item_* keys), so these are clear display names; the icons are each
// entity's own image_file (data/entities/props/*.xml), under props_gfx/ (the viewer's asset whitelist
// covers it).
export const PROP_NAMES = {
  physics_barrel_oil: "Oil barrel", physics_barrel_radioactive: "Radioactive barrel", physics_barrel_water: "Water barrel", physics_barrel_burning: "Burning barrel",
  physics_box_explosive: "Explosive box", physics_box_harmless: "Box", physics_crate: "Crate",
  physics_propane_tank: "Propane tank", physics_pressure_tank: "Pressure tank",
  suspended_tank_radioactive: "Suspended radioactive tank", suspended_tank_acid: "Suspended acid tank",
  suspended_seamine: "Suspended seamine", physics_seamine: "Seamine", forcefield_generator: "Forcefield generator",
};
export const PROP_ICONS = {
  physics_barrel_oil: "barrel_unstable.png", physics_barrel_radioactive: "barrel_radioactive.png", physics_barrel_water: "barrel_water.png", physics_barrel_burning: "barrel_burning.png",
  physics_box_explosive: "tnt.png", physics_box_harmless: "box.png", physics_crate: "crate.png",
  physics_propane_tank: "propane_tank.png", physics_pressure_tank: "pressure_tank.png",
  suspended_tank_radioactive: "suspended_tank_radioactive.png", suspended_tank_acid: "suspended_tank_acid.png",
  suspended_seamine: "seamine.png", physics_seamine: "seamine.png", forcefield_generator: "forcefield_generator.png",
};

// The puzzle structures (src/generator/lib/puzzles.mjs): names + one-line goals. The goals follow the wiki's Puzzles page
// (noita.wiki.gg/wiki/Puzzles); the Cube's 18 s is the shipped script (buildings/meditation_cube.lua: 18 ticks of 60 frames). The rooms the
// Cube / Eye / Hourglass portals lead to are reported as their own spawns (`place`).
export const PUZZLE_NAMES = {
  meditation_cube: "Meditation Cube", buried_eye: "Buried Eye", capsule: "Capsule puzzle", puzzle_room: "Coal Pits puzzle room",
  rope_swing: "Rope-swing puzzle", basin_potion: "Empty basin & empty potion puzzle", basin_liquid: "Empty basin puzzle", vat: "Vat puzzle",
};
export const PUZZLE_NOTES = {
  meditation_cube: "stand still next to it for about 18 s: a portal opens above it to the Meditation Chamber, where a wand waits",
  buried_eye: "a brickwork eye like the Holy Mountains' portal eyes: fill it with Teleportatium to open a portal to a snowy cavern with two wands",
  capsule: "the water symbol: pour in about 1¾ flasks of water for a unique wand",
  puzzle_room: "a hand-built room of the Coal Pits with a hidden reward: something in it must be solved",
  rope_swing: "electrify the platform on the right (the electric box on the chain) for a chest",
  basin_potion: "fill the far basin with oil (an empty potion stands next to it) for a unique wand",
  basin_liquid: "fill the basin with the liquid hidden in the vat above it (a random one) for a chest",
  vat: "the two symbols name the liquids that open it: about 70 % of a flask of one of them, for a unique wand",
};
// the secret chambers the portals lead to (src/generator/lib/secret-chambers.mjs): what their contents are called
export const CHAMBER_NAMES = { meditation_chamber: "Meditation Chamber", buried_eye_chamber: "Buried Eye cavern", eye_room: "Eye Room" };
// where a spell lies, from the function that placed it (spell spawns carry `fn`; the secret chambers carry `place`)
export const SPELL_PLACES = {
  spawn_all_shopitems: "holy mountain shop", spawn_shopitem: "shop", spawn_specialshop: "Heaven / Hell shop",
  spawn_ocarina: "Kantele room", spawn_rainbow_card: "special altar",
};
export const spellPlace = (s) => (s.place ? CHAMBER_NAMES[s.place] : SPELL_PLACES[s.fn]) ?? null;

// The game's own perk names / descriptions (the report's perkDeck.perks, perk_list.lua + the translations): the page registers them when a report
// loads; without them a perk is named by humanizing its id.
let PERK_META = {};
export const setPerkMeta = (m) => { PERK_META = m ?? {}; };
export const perkMeta = (id) => PERK_META[String(id).replace(/^perk:/, "")] ?? null;

// the display name of a spawn OR a loot entry (uses only id / materials / k; no category prefix)
export function itemName(e) {
  const id = String(e?.id ?? "");
  if (id === "potion") return e.materials?.length ? `Potion of ${matName(e.materials[0])}` : "Potion";
  if (id === "powder_stash") return e.materials?.length ? `Pouch of ${matName(e.materials[0])}` : "Powder Pouch";
  if (HEART_NAMES[id]) return HEART_NAMES[id];
  if (id === "spell_refresh") return "Spell refresher"; // the game's own item_spell_refresh
  if (e?.pacifist) return "Pacifist Chest"; // the holy mountain's no-kill chest (a chest_random renamed by workshop_trigger_check_stats.lua)
  if (e?.k === "puzzle" && PUZZLE_NAMES[id]) return PUZZLE_NAMES[id];
  if ((e?.k === "perk" || /^perk:/.test(id)) && perkMeta(id)?.name) return perkMeta(id).name;
  if (CHEST_NAMES[id]) return CHEST_NAMES[id];
  if (EGG_NAMES[id]) return EGG_NAMES[id];
  if (STONE_NAMES[id]) return STONE_NAMES[id];
  if (ESSENCE_NAMES[id]) return ESSENCE_NAMES[id];
  if (ITEM_NAMES[id]) return ITEM_NAMES[id];
  if (BOOK_NAMES[id]) return BOOK_NAMES[id];
  if (PROP_NAMES[id]) return PROP_NAMES[id];
  if (BOSS_NAMES[id]) return `${BOSS_NAMES[id][0]} (${BOSS_NAMES[id][1]})`;
  if (/^boss_/.test(id)) return humanize(id);
  if (WAND_NAMES[id]) return WAND_NAMES[id];
  if (/^experimental_wand/.test(id)) return "Experimental Wand";
  if (/wand/.test(id) && id !== "wandstone") return "Wand";
  const orb = /^orb_(\d+)$/.exec(id);
  if (orb) return `Orb of True Knowledge #${Number(orb[1])}`;
  if (id === "teleport_ending") return "Portal to The Laboratory";
  if (id === "mystery_teleport") return "Portal to the Tower";
  if (id === "mystery_teleport_back") return "Portal back to the Mountain";
  if (/teleport/.test(id)) return `Portal (${humanize(id)})`;
  if (id === "wandstone") return "Sauvan Ydin";
  if (id === "forge_item_check") return "The Forge";
  if (/^goldnugget/.test(id)) return "Gold Nugget";
  if (e?.k === "perk" || e?.k === "spell") return humanize(id);
  return humanize(id);
}

// The price line of a shop item, or null: the report's `price` = the gold the game charges (the ItemCostComponent `cost` that generate_shop_item.lua /
// generate_shop_wand sets: the spell's price, the shop's depth, the 5x of the late tiers, the wand cost, all done by the game's own Lua); `sale` = the
// shop's one half-price item (its sale_indicator), whose `price` is already the halved one.
export const priceLine = (s) => (Number.isFinite(s?.price) ? `for sale: ${s.price} gold${s.sale ? " (on sale: half price)" : ""}` : null);

// a short dim qualifier for a SPAWN, or null; never repeats the name
export function itemHint(s) {
  let h = null;
  if (s.k === "wand") {
    const lvl = /^wand_level_(\d+)(_better)?$/.exec(s.id);
    const uns = /^wand_unshuffle_(\d+)$/.exec(s.id);
    if (lvl) h = `tier ${Number(lvl[1])}${lvl[2] ? " · better" : ""}`;
    else if (uns) h = `tier ${Number(uns[1])} · no shuffle`;
    if (s.shop && s.price === undefined) h = `${h ? `${h} · ` : ""}for sale`; // a priced one says it in its price line instead
    if (s.place && CHAMBER_NAMES[s.place]) h = `${h ? `${h} · ` : ""}${CHAMBER_NAMES[s.place]}`;
    return h;
  }
  if (s.id === "heart_fullhp_temple") h = "Holy Mountain";
  else if (s.id === "boss_sky_phase2_marker") h = "phase 2 marker";
  else if (BOSS_HINTS[s.id]) h = BOSS_HINTS[s.id];
  else if (s.pacifist) h = "only if you kill nothing before this holy mountain"; // workshop_trigger_check_stats.lua: enemies_killed (since the last workshop_exit) == 0
  else if (s.k === "forge") h = "throw a broken wand in for a better wand";
  else if (s.k === "refresher") h = "all spells refreshed"; // the game's own itemdesc_spell_refresh
  else if (s.k === "perk") h = s.picked ? "perk · picked" : "perk";
  else if (s.k === "spell") h = spellPlace(s) ?? "spell";
  else if ((s.k === "potion" || s.id === "powder_stash") && s.materials?.length > 1)
    h = `also ${s.materials.slice(1).map(matName).join(", ")}`;
  return h;
}

const wandLine = (w) =>
  `${w.shuffle ? "shuffle" : "no shuffle"} · cast ${w.perCast} · delay ${(w.delay / 60).toFixed(2)}s · recharge ${(w.recharge / 60).toFixed(2)}s · mana ${w.mana} (+${w.charge}/s) · ${w.capacity} slots`;
const spellsLine = (w) => (w.alwaysCast?.length ? `always: ${w.alwaysCast.join(", ")} · ` : "") + (w.spells?.length ? w.spells.join(" ") : "(no spells)");
const wandShort = (c) => `${itemName(c)} [${c.wand.spells.slice(0, 4).join(" ")}${c.wand.spells.length > 4 ? " …" : ""}]`;
const what = (c) => (c.wand ? wandShort(c) : itemName(c));
// a boss drop: who dropped it (the Gate Guardian's four monsters each drop their own) + whether the position it falls at decides it
export const BYPOS_NOTE = "(*) generated from the position it drops at: shown for the boss dying where it spawns — it differs if it dies elsewhere";
export const dropFrom = (d) => (d.from ? `${BOSS_NAMES[d.from]?.[0] ?? humanize(d.from)}: ` : "");
const dropWhat = (d) => `${dropFrom(d)}${what(d)}${d.byPos ? " (*)" : ""}`;

// tooltip lines of one spawn (an array of strings; the first is the title)
export function tooltip(s) {
  const name = itemName(s), hint = itemHint(s);
  const t = [`${name}${hint ? ` · ${hint}` : ""} (${s.x}, ${s.y})`];
  if (priceLine(s)) t.push(priceLine(s));
  if (s.wand) t.push(wandLine(s.wand), spellsLine(s.wand));
  if (s.materials && !/^(Potion|Pouch) of /.test(name)) t.push(`contains ${s.materials.join(", ")}`); // a potion/pouch spawn's name already says it
  if (s.contents) {
    const gold = s.contents.filter((c) => /^goldnugget/.test(c.id)).length;
    const rest = s.contents.filter((c) => !/^goldnugget|^chest_effect/.test(c.id));
    t.push(rest.length || gold ? `holds ${[gold ? `${gold} gold nuggets` : null, ...rest.map(what)].filter(Boolean).join(", ")}` : "holds (nothing recorded)");
    for (const c of s.contents) if (c.wand) t.push(`  ${spellsLine(c.wand)}`);
  } else if (s.id === "chest_leggy") t.push("turns into a Leggy mimic; killing it drops the Leggy Feet perk"); // chest_leggy_death.lua: perk_spawn(LEGGY_FEET)
  else if (s.k === "chest") t.push("contents: this chest has no on-open script");
  if (s.to) t.push(`leads to (${s.to[0]}, ${s.to[1]})`);
  if (s.drops) {
    t.push(s.drops.length ? `drops ${s.drops.map(dropWhat).join(", ")}` : "drops nothing scripted");
    for (const d of s.drops) if (d.wand) t.push(`  ${wandLine(d.wand)}`, `  ${spellsLine(d.wand)}`);
    if (s.drops.some((d) => d.byPos)) t.push(BYPOS_NOTE);
  }
  if (BOSS_NOTES[s.id]) t.push(BOSS_NOTES[s.id]);
  if (s.k === "puzzle" && PUZZLE_NOTES[s.id]) t.push(PUZZLE_NOTES[s.id]);
  if (s.k === "perk" && perkMeta(s.id)?.desc) t.push(perkMeta(s.id).desc);
  return t;
}

// The dense categories are drawn / hit-tested only zoomed IN, so turning them on does not bury the whole-map view: props (~4.5k / world)
// from zF 2, the shop spells (~650, of which ~550 sit in Heaven / Hell's rows) from zF 3, the potions and hearts (~180 / ~80) from zF 4.
// zF is the viewer's continuous zoom, where a HIGHER zF = zoomed OUT (scale = 1 / 2^zF); a category shows for zF < its limit.
export const PROP_MAX_ZF = 2;
export const MAX_ZF = { prop: PROP_MAX_ZF, spell: 3, potion: 4, heart: 4 };
export const enabledAtZoom = (enabled, zF) => {
  const hidden = Object.keys(MAX_ZF).filter((k) => zF >= MAX_ZF[k] && enabled.has(k));
  return hidden.length ? new Set([...enabled].filter((k) => !hidden.includes(k))) : enabled;
};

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

// The loading line / bar of the Wand / Items panel, from /gen/spawns-status/:seed
// ({ state: ready | building | queued | none, label, frac 0..1, elapsed s }) -> { text, pct } (pct 0..100).
export function describeSpawnLoad(st) {
  const secs = (n) => `${Math.floor(n)} s`;
  if (!st || st.state === "none") return { text: "starting…", pct: 0 };
  if (st.state === "ready") return { text: "loading wands / items…", pct: 100 };
  if (st.state === "queued") return { text: "waiting for the generator…", pct: 0 };
  const pct = Math.max(0, Math.min(99, Math.round((st.frac ?? 0) * 100)));
  return { text: `${st.label ?? "building"} · ${pct} %${st.elapsed >= 1 ? ` · ${secs(st.elapsed)}` : ""}`, pct };
}
