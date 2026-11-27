// The generator worker: the Node generator (src/generator/lib) running in a Web Worker on the game-data pack. Bundled by Vite with
// the Node modules aliased to ./shims (vite.config.ts). One worker = ONE world: it builds the world (tiles + zones), renders tiles on
// request AND derives the spawn report (Wand / Items overlay) from that same world. A world is ~1.4 GB, so a second one for the
// report would double the memory: a seed switch TERMINATES the worker, and its report with it.
//
// Protocol (page -> worker):
//   { t: "init", packGz: ArrayBuffer }                             decompress + mount the pack          <- { t: "inited", files, build, ms }
//   { t: "world", seed, ng, pw, mode }                             build the world                      <- { t: "progress", done, total } …  { t: "ready", total, errors, ms }
//   { t: "tile", id, z, x, y }                                     queue a tile (nearest to the view first) <- { t: "tile", id, rgba: ArrayBuffer, ms } | { t: "tileError", id, message }
//   { t: "view", x, y, z }                                          the camera (canvas px) + zoom level, for the tile order
//   { t: "cancel", ids }                                           drop queued tiles
//   { t: "zones" } / { t: "spellmeta" }                            <- { t: "zones", w, h, tags } / { t: "spellmeta", meta }
//   { t: "spawns", unlocks, flags? }                               the report of the open world         <- { t: "spawnProgress", unlocks, stage, frac, label } … { t: "spawns", unlocks, report }
//        `unlocks` = the report's identity: "all" | "none" | "save:<id>" (then `flags` = the save's flag names, the persistent flags of the visitor's save folder)
// Any failure: { t: "error", id?, unlocks?, message } (`unlocks` = a failed report: the world itself is fine).
import "./polyfills.mjs"; // MUST stay first: Buffer / process / setImmediate for everything below
import { setFsImpl } from "./shims/fs.mjs";
import { createVfs, fromPackFiles } from "./vfs.mjs";
import { parsePack } from "../tools/pack-format.mjs";
import { gunzip } from "./gunzip.mjs";
import { ensureWorld, worldColorAt, WORLD_CHUNKS_W, WORLD_CHUNKS_H, wangEntities, imageSpawnsFor } from "../lib/world-gen.mjs";
import { setTexPhaseX } from "../lib/colorize.mjs";
import { renderTileRGBA, combineChildren } from "../server/tile-render.mjs";
import { STAGES, stageFrac } from "../server/spawn-job.mjs";
import { allUnlockFlags, buildSpawnReport, sameBuildFlags } from "../lib/spawn-report.mjs";
import { loadSpellMeta } from "../server/ui-assets.mjs";

const INSTALL = "/install", DATA = `${INSTALL}/data`;
const post = (msg, transfer) => self.postMessage(msg, transfer ?? []);
const now = () => performance.now();
let world = null, queue = [], draining = false, worldSpec = null;
let view = { x: 35 * 512, y: 62 * 512, z: 1 }; // the page's camera (canvas px) + zoom level: what to render first
const tilePrio = (q) => Math.hypot((q.x + 0.5) * 512 * 2 ** q.z - view.x, (q.y + 0.5) * 512 * 2 ** q.z - view.y) / 512 + (q.z === view.z ? 0 : 1000);

async function init({ packGz }) {
  const t0 = now();
  const parsed = parsePack(await gunzip(packGz));
  setFsImpl(createVfs(fromPackFiles(parsed.files, INSTALL)));
  process.env.NOITA_DATA_DIR = DATA; // the generator's own discovery (paths.mjs) and the Nightmare overlay (game-mode.mjs) read these
  process.env.NOITA_INSTALL_DIR = INSTALL;
  post({ t: "inited", files: parsed.files.size, build: parsed.header.build, ms: Math.round(now() - t0) });
}

function openWorld({ seed, ng = 0, pw = 0, mode = null }) {
  memo.clear();
  worldSpec = { seed: seed >>> 0, ng, pw, mode };
  const t0 = now();
  let done = 0, last = 0;
  world = ensureWorld(worldSpec.seed, DATA, {
    cacheDir: null, // the browser has no disk cache: a world lives and dies with its worker
    ng, pw, mode,
    onProgress: () => { done++; const n = now(); if (n - last > 150) { last = n; post({ t: "progress", done, total: world?.areas?.length ?? 0 }); } },
  });
  world.ready.then(
    () => { post({ t: "progress", done: world.areas.length, total: world.areas.length }); post({ t: "ready", total: world.areas.length, errors: world.errors.size, ms: Math.round(now() - t0) }); drain(); },
    (e) => post({ t: "error", message: `world build failed: ${e?.stack ?? e}` }),
  );
}

// The tile law, as the server's tile service runs it: z <= DIRECT_MAXZ rendered from the chunks, coarser = the pyramid (4 children at
// z-1 combined 2x2). The direct law at z >= 5 touches 900-7500 chunks per tile and thrashes the chunk cache. Tiles are memoised
// (a small LRU) so the 4 parents of a child do not render it again.
const DIRECT_MAXZ = 4, GRID_W = 71, GRID_H = 144, memo = new Map();
function tileRGBA(z, x, y) {
  if (x < 0 || y < 0 || x >= Math.ceil(GRID_W / 2 ** z) || y >= Math.ceil(GRID_H / 2 ** z)) return null; // outside the map: air
  const k = `${z}/${x}/${y}`, hit = memo.get(k);
  if (hit) { memo.delete(k); memo.set(k, hit); return hit; }
  const rgba = z <= DIRECT_MAXZ
    ? renderTileRGBA((wx, wy) => worldColorAt(world, wx, wy), z, x, y)
    : combineChildren([tileRGBA(z - 1, 2 * x, 2 * y), tileRGBA(z - 1, 2 * x + 1, 2 * y), tileRGBA(z - 1, 2 * x, 2 * y + 1), tileRGBA(z - 1, 2 * x + 1, 2 * y + 1)]);
  memo.set(k, rgba);
  while (memo.size > 96) memo.delete(memo.keys().next().value); // ~100 MB at most
  return rgba;
}

// tiles: one at a time, lowest `prio` first; between tiles the worker yields so cancels / new requests are seen
async function drain() {
  if (draining) return;
  draining = true;
  try {
    await world?.ready;
    while (queue.length) {
      queue.sort((a, b) => tilePrio(a) - tilePrio(b) || a.id - b.id);
      const { id, z, x, y } = queue.shift();
      const t0 = now();
      try {
        setTexPhaseX(world.pwDx ?? 0); // a parallel world's texture phase is shifted by pw·W
        const rgba = new Uint8Array(tileRGBA(z, x, y) ?? new Uint8Array(512 * 512 * 4)); // a copy: the memo keeps its own, this one is transferred
        post({ t: "tile", id, rgba: rgba.buffer, ms: Math.round(now() - t0) }, [rgba.buffer]);
      } catch (e) { post({ t: "tileError", id, message: String(e?.stack ?? e) }); }
      await new Promise((r) => setImmediate(r));
    }
  } finally { draining = false; }
}

// per-chunk classification, as the server's /gen/zones: 0 template/sky/no-wang · 1 wang generated · 2 unsupported atlas · 3 no attempt accepted · 5 Holy Mountain band
function zones() {
  const HM_ROWS = new Set([64, 67, 71, 74, 78, 82, 87]);
  const tags = new Array(WORLD_CHUNKS_W * WORLD_CHUNKS_H).fill(0);
  if (world.grid?.length === tags.length) {
    for (let ty = 0; ty < WORLD_CHUNKS_H; ty++) for (let tx = 0; tx < WORLD_CHUNKS_W; tx++) {
      const gi = ty * WORLD_CHUNKS_W + tx, idx = world.grid[gi];
      tags[gi] = idx >= 0 ? (world.errors.has(world.areas[idx].key) ? (String(world.errors.get(world.areas[idx].key)).includes("corner-type") ? 2 : 3) : 1) : HM_ROWS.has(ty) ? 5 : 0;
    }
  } else tags.fill(1); // a differently framed world (NG+ 64-wide map): no per-chunk classification
  return { w: WORLD_CHUNKS_W, h: WORLD_CHUNKS_H, tags };
}

// The report is read off the OPEN world (no second world): a report under the world's own build flags ("none" = a fresh save) is
// just collected; under another unlock set ("all") the wang + scene-image lanes re-run over the world's raw maps
// (spawn-report.mjs). Equal to a spawn-only world built with the report's flags: spawn-report-flags.test.mjs.
// Three synchronous steps of a few seconds each (wang re-pass, scene-image re-pass, the report itself), a tick between them so the
// tile queue and the page's messages are served at each boundary.
async function spawns({ unlocks = "all", flags: saved = null }) {
  await world?.ready;
  if (!world || !worldSpec) throw new Error("no world is open");
  const kind = String(unlocks).split(":")[0]; // all | none | save
  const flags = kind === "none" ? new Set() : kind === "save" ? new Set(saved ?? []) : allUnlockFlags(DATA);
  const progress = (stage, frac) => post({ t: "spawnProgress", unlocks, stage, frac, label: STAGES.find((s) => s.name === stage)?.label ?? null });
  progress("lanes", 0);
  const tick = () => new Promise((r) => setImmediate(r));
  let report;
  try {
    world.onSpawnProgress = (stage, done, total) => progress(stage, stageFrac(stage, total ? done / total : 0)); // the scene-image lane's own ticks
    if (!sameBuildFlags(world, flags)) {
      imageSpawnsFor(world, flags); await tick();
      progress("wang", stageFrac("wang", 0));
      wangEntities(world, flags); await tick();
    }
    world.onSpawnProgress = null;
    report = buildSpawnReport(world, { flags, onProgress: (k) => progress("report", stageFrac("report", k)) }); // both re-passes are cached by now
  } finally { world.onSpawnProgress = null; }
  post({ t: "spawns", unlocks, report: { ...report, unlocks: kind, ng: worldSpec.ng, pw: worldSpec.pw, gameMode: worldSpec.mode } }); // the report names its KIND (the server's `unlocks: job.mode`)
}

let initDone = null, spawnQueue = Promise.resolve();
self.onmessage = async ({ data: m }) => {
  try {
    if (m.t === "init") { initDone = init(m); await initDone; return; }
    await initDone; // messages that arrive while the pack is still being mounted wait for it
    if (m.t === "world") openWorld(m);
    else if (m.t === "tile") { queue.push({ id: m.id, z: m.z, x: m.x, y: m.y }); drain(); }
    else if (m.t === "view") view = { x: m.x, y: m.y, z: m.z };
    else if (m.t === "cancel") { const drop = new Set(m.ids); queue = queue.filter((q) => !drop.has(q.id)); }
    else if (m.t === "zones") { await world.ready; post({ t: "zones", ...zones() }); }
    else if (m.t === "spellmeta") post({ t: "spellmeta", meta: loadSpellMeta(DATA) });
    else if (m.t === "spawns") spawnQueue = spawnQueue.then(() => spawns(m)).catch((e) => post({ t: "error", unlocks: m.unlocks ?? "all", message: String(e?.stack ?? e) })); // one report at a time
  } catch (e) { post({ t: "error", id: m.id, message: String(e?.stack ?? e) }); }
};
