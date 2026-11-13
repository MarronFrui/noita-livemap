// What a boss drops when it dies, as the game's own death script decides it: the boss entity is loaded
// at its spawn position and its `death()` hook is run. The spell drops are seeded by the PARALLEL-WORLD
// index only (SetRandomSeed(pw, K) with pw = check_parallel_pos(x)); a dropped wand is seeded by the
// position it is created at, which is the DEATH position — computed here for "killed where it spawns".
import { EntityHost } from "./entity-runtime.mjs";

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
];

// rec = { path, x, y } (a boss spawn record). Returns { boss, x, y, drops: [{ path, x, y, wand?, materials? }] } or null.
export function bossDrops(host, rec) {
  const d = DEATH_SCRIPTS.find((s) => s.re.test(rec.path));
  if (!d) return null;
  const e = host.loadEntity(rec.path, rec.x, rec.y);
  const prev = host.curEntity;
  host.curEntity = e.id;
  const n0 = host.entities.length;
  const ok = host.callInEnv(d.script, "death", 0, "", 0, true);
  host.curEntity = prev;
  if (!ok) return { boss: d.boss, x: rec.x, y: rec.y, drops: null };
  return {
    boss: d.boss, x: rec.x, y: rec.y,
    drops: host.entities.slice(n0).map((r) => ({
      path: r.path, x: r.x, y: r.y,
      ...(/\/items\/wand|\/wands\//.test(r.path) ? { wand: host.describeWand(r.id) } : {}),
    })),
  };
}

// spawns = collectSpawns(world); every boss whose death is scripted
export function allBossDrops(world, spawns, { flags = world.flags ?? new Set() } = {}) {
  const host = new EntityHost(world.dataDir, world.seed, { flags });
  const out = [];
  for (const rec of spawns) {
    const r = bossDrops(host, rec);
    if (r) out.push(r);
  }
  out.errors = host.errors;
  return out;
}
