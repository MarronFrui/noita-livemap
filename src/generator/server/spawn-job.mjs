// One spawn-report BUILD (the genmap server's /gen/spawns job): a SPAWN-ONLY world built with the report's own
// unlock flags — no render lanes (templates, noise terrain, wang scene blits), one wang entity pass (the build's
// own, reused by buildSpawnReport) — then the report; the world's big buffers are dropped afterwards.
// Pure of server state: the server runs it inside a worker thread (spawn-worker.mjs / spawn-service.mjs).
import { ensureWorld } from "../lib/world-gen.mjs";
import { buildSpawnReport } from "../lib/spawn-report.mjs";

// the progress bar's stage weights (measured, capture seed: lanes ~6.7 s, fill + wang ~9.7 s, report ~4.4 s)
export const STAGES = [
  { name: "lanes", label: "placing scenes, shops and holy mountains", from: 0, to: 0.3 },
  { name: "wang", label: "running the biome scripts", from: 0.3, to: 0.72 },
  { name: "report", label: "generating wands, chests and drops", from: 0.72, to: 1 },
];
export const stageFrac = (name, k = 0) => {
  const s = STAGES.find((x) => x.name === name) ?? STAGES[0];
  return s.from + (s.to - s.from) * Math.max(0, Math.min(1, k));
};

// release the world's buffers (the report is plain JSON; nothing references the world afterwards)
export function releaseWorld(world) {
  for (const k of ["templates", "maps", "rawMaps", "wangScenes", "workDefs", "errors"]) world[k]?.clear?.();
  world.wangSceneLog = null;
  world.wangEntitiesByFlags = null;
  world.workEntitiesByFlags = null;
  world.scriptNames = null;
}

// opts: { seed, ng, pw, gameMode ("nightmare" | null), flags: Set<string>, dataDir, cacheDir, onProgress?({ stage, frac }) }
// -> the buildSpawnReport() object (+ `timings`: per-stage seconds, for the log / status)
export async function buildReportJob({ seed, ng = 0, pw = 0, gameMode = null, flags, dataDir, cacheDir, onProgress = () => {} }) {
  const t0 = performance.now();
  let t = t0;
  const timings = {};
  const lap = (name) => { const n = performance.now(); timings[name] = +((n - t) / 1000).toFixed(2); t = n; };
  onProgress({ stage: "lanes", frac: stageFrac("lanes", 0) });
  const world = ensureWorld(seed, dataDir, {
    cacheDir, ng, pw, mode: gameMode, spawnOnly: true, flags,
    onSpawnProgress: (stage, done, total) => onProgress({ stage, frac: stageFrac(stage, total ? done / total : 0) }),
  });
  lap("lanes"); // the synchronous scene / init / temple lanes
  onProgress({ stage: "wang", frac: stageFrac("wang", 0) });
  await world.ready;
  lap("fill+wang"); // the area fill (disk cache) + the single wang entity pass
  try {
    onProgress({ stage: "report", frac: stageFrac("report", 0) });
    const report = buildSpawnReport(world, { flags, onProgress: (k) => onProgress({ stage: "report", frac: stageFrac("report", k) }) });
    lap("report");
    timings.total = +((performance.now() - t0) / 1000).toFixed(2);
    return { ...report, timings };
  } finally {
    releaseWorld(world);
  }
}

// a fill-only world (no spawn lanes) for the zones overlay: grid / areas / errors
export async function buildFillWorld({ seed, dataDir, cacheDir, mode = null }) {
  const world = ensureWorld(seed, dataDir, { cacheDir, spawnOnly: true, spawnLanes: false, mode });
  await world.ready;
  return world;
}
