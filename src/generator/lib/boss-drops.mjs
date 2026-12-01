// What a boss drops when it dies, as the game's own death script decides it: the boss entity is loaded
// at its spawn position and its `death()` hook is run. The spell drops are seeded by the PARALLEL-WORLD
// index only (SetRandomSeed(pw, K) with pw = check_parallel_pos(x)); a dropped wand is seeded by the
// position it is created at, which is the DEATH position — computed here for "killed where it spawns".
// Each drop therefore carries `byPos`: does it change when the boss dies somewhere else? (the death is run a second time at a
// displaced position and the two drop lists are compared — measured, not guessed, per boss and per seed.)
import { worldHost } from "./entity-runtime.mjs";

// spawn path -> the death script. The pyramid boss is keyed by its trigger (the arena's boss spawn point
// is not a recorded spawn), the dragon and the pit boss by the trigger-loaded records (lib/spawns.mjs).
export const DEATH_SCRIPTS = [
  { boss: "alchemist", re: /boss_alchemist\/boss_alchemist\.xml$/, script: "data/entities/animals/boss_alchemist/death.lua" },
  { boss: "wizard", re: /boss_wizard\/boss_wizard\.xml$/, script: "data/entities/animals/boss_wizard/death.lua" },
  { boss: "robot", re: /boss_robot\/boss_robot\.xml$/, script: "data/entities/animals/boss_robot/death.lua" },
  { boss: "meat", re: /boss_meat\/boss_meat\.xml$/, script: "data/entities/animals/boss_meat/death.lua" },
  { boss: "fish", re: /boss_fish\/fish_giga\.xml$/, script: "data/entities/animals/boss_fish/death.lua" },
  { boss: "pyramid", re: /boss_limbs\/boss_limbs_trigger\.xml$/, script: "data/entities/animals/boss_limbs/boss_limbs_death.lua" },
  { boss: "dragon", re: /animals\/boss_dragon\.xml$/, script: "data/scripts/animals/boss_dragon_death.lua" },
  { boss: "pit", re: /boss_pit\/boss_pit\.xml$/, script: "data/entities/animals/boss_pit/boss_pit_death.lua" },
  { boss: "ghost", re: /boss_ghost\/ghost_spawn_check\.xml$/, script: "data/entities/animals/boss_ghost/death.lua" },
  // Tiny (hearts + two wands, boss_maggot), the Deer (a Mass Polymorph card), the Gate Guardian's four monsters (one random unlocked
  // card each: SetRandomSeed(k, 10 + pw), k = 0..3 by the monster's name — the position never enters)
  { boss: "maggot", re: /animals\/maggot_tiny\/maggot_tiny\.xml$/, script: "data/entities/animals/maggot_tiny/death.lua" },
  { boss: "islandspirit", re: /boss_spirit\/islandspirit\.xml$/, script: "data/entities/animals/boss_spirit/islandspirit.lua" },
  ...["a", "b", "c", "d"].map((k) => ({ boss: `gate_monster_${k}`, re: new RegExp(`boss_gate\\/gate_monster_${k}\\.xml$`), script: "data/entities/animals/boss_gate/gate_monster_death.lua" })),
];

// how far the second death run is displaced (px) — a prime-ish offset that moves every SetRandomSeed(x, y) key, small enough to stay in the same world
const PROBE_DX = 37, PROBE_DY = 41;

// the drop's identity apart from where it lies: its path + the generated wand / potion stats
const dropKey = (d) => JSON.stringify([d.path, d.wand ?? null, d.materials ?? null]);

// one run of the death script at (x, y); null when the script is absent / failed
function runDeath(host, d, rec, x, y) {
  const e = host.loadEntity(rec.path, x, y);
  const prev = host.curEntity;
  host.curEntity = e.id;
  const n0 = host.entities.length;
  const ok = host.callInEnv(d.script, "death", 0, "", 0, true);
  host.curEntity = prev;
  if (!ok) return null;
  return host.entities.slice(n0).map((r) => ({
    path: r.path, x: r.x, y: r.y,
    ...(/\/items\/wand|\/wands\//.test(r.path) ? { wand: host.describeWand(r.id) } : {}),
  }));
}

// rec = { path, x, y } (a boss spawn record). Returns { boss, x, y, drops: [{ path, x, y, wand?, byPos }] } or null.
// byPos = the drop differs when the boss dies elsewhere (a dropped wand is seeded by its creation position).
export function bossDrops(host, rec) {
  const d = DEATH_SCRIPTS.find((s) => s.re.test(rec.path));
  if (!d) return null;
  const drops = runDeath(host, d, rec, rec.x, rec.y);
  if (!drops) return { boss: d.boss, x: rec.x, y: rec.y, drops: null };
  const elsewhere = runDeath(host, d, rec, rec.x + PROBE_DX, rec.y + PROBE_DY);
  const same = elsewhere && elsewhere.length === drops.length;
  drops.forEach((r, i) => { r.byPos = !same || dropKey(r) !== dropKey(elsewhere[i]); });
  return { boss: d.boss, x: rec.x, y: rec.y, drops };
}

// spawns = collectSpawns(world); every boss whose death is scripted
export function allBossDrops(world, spawns, { flags = world.flags ?? new Set() } = {}) {
  const host = worldHost(world, { flags });
  const out = [];
  for (const rec of spawns) {
    const r = bossDrops(host, rec);
    if (r) out.push(r);
  }
  out.errors = host.errors;
  return out;
}
