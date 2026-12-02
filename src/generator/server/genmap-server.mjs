// genmap server — on-demand tiles of the generated world for any seed.
//
// Routes:
//   GET /gen/tile/:seed/:z/:x/:y.png   z=0 native (512x512 world-px tiles,
//                                      one per chunk), z+1 halves resolution
//   GET /gen/tile/:seed/:z/:x/:y.png?c=0|1     override the capture-composite
//                                      display layer for this request
//                                      (ISSUES A10; default off, applies
//                                      only at seed 78633191)
//   Every /gen route takes `&mode=nightmare` (a game mode, lib/game-mode.mjs; absent / `normal` = the plain game; a mode + ng / pw = 400).
//   GET /gen/spawns/:seed?unlocks=all|save|none&ng=N&pw=P   the notable spawns (lib/spawn-report.mjs): built once on a
//                                      worker thread (spawn-service.mjs), kept in memory + on disk, queued eagerly
//                                      once a seed's tiles are built
//   GET /gen/spawns-status/:seed?...   { state: ready|building|queued|none, label, frac, elapsed } — the build progress
//   GET /gen/status/:seed              generation progress JSON (includes `epoch`
//                                      + the `capture` layer state)
//   GET|POST /gen/clear/:seed          dev: drop one seed's disk cache + memory,
//                                      next request regenerates from scratch
//   GET|POST /gen/clear                dev: same, for every cached seed
//   GET /, /genmap.html                the viewer (public/genmap.html) + its
//                                      modules /live-link.mjs, /genmap-viewer.mjs
//
// Coordinate system: "canvas px" = biome-map px * 512 — canvas (0,0) is
// biome px (0,0) = world (-17920, -7168). Area maps are placed at
// area.x1*512, area.y1*512 directly. True world px = canvas - (17920, 7168).
//
// Run: npm run gen:server  (port GENMAP_PORT, default 8082)

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { findNoitaDataDir, repoRoot } from "../lib/paths.mjs";
import { clearGenCache, GEN_CACHE_DIR } from "./gen-cache.mjs";
import { TileService, sourceRevision } from "./tile-service.mjs";
import { allUnlockFlags } from "../lib/spawn-report.mjs";
import { buildFillWorld } from "./spawn-job.mjs";
import { SpawnService, workerRunner } from "./spawn-service.mjs";
import { STAGES } from "./spawn-job.mjs";
import { loadPersistentFlags } from "../lib/actions-table.mjs";
import { CAPTURE_SEED, CAPTURE_DEFAULT } from "./capture-layer.mjs";
import { loadSpellMeta, readAsset } from "./ui-assets.mjs";
import { fungalAssetPaths, loadFungalMaterials } from "./fungal-assets.mjs";
import { TilePool } from "./tile-pool.mjs";
import { WORLD_CHUNKS_W, WORLD_CHUNKS_H } from "../lib/world-gen.mjs";
import { normalizeMode, modeStamps } from "../lib/game-mode.mjs";
import { formatWorldId, parseWorldId } from "./world-id.mjs";

const PORT = Number(process.env.GENMAP_PORT ?? 8082);
const dataDir = findNoitaDataDir();
const cacheDir = GEN_CACHE_DIR;

// world id: "<seed>[_ng<N>][_<mode>][_pw<P>]" — the pool / tile-service key (world-id.mjs)
const worldId = (seed, ng, pw = 0, mode = null) => formatWorldId({ seed, ng, pw, mode });
// ?mode= : a game mode ("nightmare"; absent / "normal" = the plain game). Unknown ids and the combinations the generator does
// not produce (a mode + NG+ / a parallel world) answer 400 instead of showing a world that is not the game's.
class BadRequest extends Error {}
const modeParam = (url, ng = 0, pw = 0) => {
  let mode;
  try { mode = normalizeMode(url.searchParams.get("mode")); } catch (e) { throw new BadRequest(e.message); }
  if (mode && (ng > 0 || pw)) throw new BadRequest(`${mode} + ${ng > 0 ? "NG+" : "a parallel world"} is not generated`);
  return mode;
};
// ?pw= : the parallel world shown (-1 west, 0 main, +1 east; the game generates further ones, the viewer offers these)
const pwParam = (url) => Math.min(9, Math.max(-9, Math.trunc(Number(url.searchParams.get("pw") ?? 0)) || 0));
const ngParam = (url) => Math.min(99, Math.max(0, Math.trunc(Number(url.searchParams.get("ng") ?? 0)) || 0));

// The main thread holds NO render world any more (the tile workers render): `zones` needs only a seed's
// FILL (grid / areas / errors) = a spawn-only world without the spawn lanes, a few kept (LRU); the spawn
// reports are built by spawn-job.mjs (a spawn-only world per report, dropped after the build).
const zoneWorlds = new Map(); // world key (seed, or seed_mode) -> Promise<world>
const MAX_ZONE_WORLDS = Math.max(1, Number(process.env.GENMAP_MAX_WORLDS ?? 3));
// The tile revision: a hash of the generator + tile-law
// sources, the gen-cache rev and the paint-affecting env flags. Tiles persist
// on disk under it (.cache/generator/tile-cache/<rev>/…), so a restart keeps every
// valid tile and a code change can never serve a stale one. The viewer's
// `?e=` epoch = `<rev>.<clears>` — /gen/clear still bumps it.
const LIB_DIR = path.join(repoRoot, "src/generator/lib");
const TILE_REV = sourceRevision(
  [
    ...fs.readdirSync(LIB_DIR).filter((f) => f.endsWith(".mjs") || f.endsWith(".js")).map((f) => path.join(LIB_DIR, f)),
    path.join(repoRoot, "src/generator/server/tile-render.mjs"),
    path.join(repoRoot, "src/generator/server/tile-service.mjs"),
    path.join(repoRoot, "src/generator/server/tile-worker.mjs"),
    path.join(repoRoot, "src/generator/server/capture-layer.mjs"),
  ],
  [path.basename(cacheDir), dataDir, modeStamps(), ...["SURFACE_V2", "SURFACE_V3", "CAPTURE_LAYER"].map((k) => `${k}=${process.env[k] ?? ""}`)].join("|")
);
// Spawn reports persist on disk (.cache/generator/spawn-cache/<rev>/<seed>_ng_pw_<flags hash>.json) under a revision of the
// generator sources + the game data they read: a restart keeps every report, a code / data change can never serve a stale one.
const dataStamp = ["data/scripts/gun/gun_actions.lua", "data/biome/_biomes_all.xml", "data/materials.xml", "data/biome/_pixel_scenes.xml", "data/scripts/gun/gun.lua"].map((f) => {
  try { const st = fs.statSync(path.join(dataDir, f.replace(/^data\//, ""))); return `${f}:${st.size}:${Math.floor(st.mtimeMs)}`; } catch { return `${f}:-`; }
}).join("|");
// the spawn worker's game-data pack (lib/data-cache.mjs savePack): keyed by the data identity alone, so a code change keeps it
const DATA_PACK = path.join(repoRoot, ".cache/generator/spawn-cache/data-pack", `${sourceRevision([], `${dataDir}|${dataStamp}`)}.bin`);
{
  const dir = path.dirname(DATA_PACK);
  try { for (const f of fs.readdirSync(dir)) if (path.join(dir, f) !== DATA_PACK) fs.rmSync(path.join(dir, f), { force: true }); } catch { /* none yet */ }
}
const SPAWN_REV = sourceRevision(
  [
    ...fs.readdirSync(LIB_DIR).filter((f) => f.endsWith(".mjs") || f.endsWith(".js")).map((f) => path.join(LIB_DIR, f)),
    path.join(repoRoot, "src/generator/server/spawn-job.mjs"),
    path.join(repoRoot, "src/generator/server/spawn-worker.mjs"),
  ],
  `${dataDir}|${dataStamp}|${modeStamps()}`
);
let clears = 0;
const epochNow = () => `${TILE_REV}.${clears}`;

function zoneWorld(seed, mode = null) {
  const key = mode ? `${seed}_${mode}` : seed;
  let p = zoneWorlds.get(key);
  if (p) { zoneWorlds.delete(key); zoneWorlds.set(key, p); return p; } // LRU: most recent last
  while (zoneWorlds.size >= MAX_ZONE_WORLDS) zoneWorlds.delete(zoneWorlds.keys().next().value);
  p = buildFillWorld({ seed, dataDir, cacheDir, mode });
  p.catch(() => zoneWorlds.delete(key));
  zoneWorlds.set(key, p);
  return p;
}

// Direct-law tiles render on the worker pool (tile-pool.mjs):
// GENMAP_WORKERS threads (default 4), each with its own lazy world and a
// GENMAP_WORKER_CHUNKS chunk cache (default 192 ≈ 150 MB).
const pool = new TilePool({
  size: Number(process.env.GENMAP_WORKERS ?? 4),
  chunkCache: Number(process.env.GENMAP_WORKER_CHUNKS ?? 192),
  dataDir,
  cacheDir,
  log: (m) => console.log(m),
});
const renderDirect = (seed, z, x, y, captureOn, { key, priority } = {}) =>
  pool.render({ key, seed, z, x, y, captureOn, priority });
const tiles = new TileService({
  root: path.join(repoRoot, ".cache/generator/tile-cache"),
  rev: TILE_REV,
  renderDirect,
  gridW: WORLD_CHUNKS_W,
  gridH: WORLD_CHUNKS_H,
  onBump: (k) => pool.bump(k),
  log: (m) => console.log(m),
});

// Prewarm: the first touch of a seed queues, at low priority, the
// opening view (z1 around spawn), then the whole z4 level (every zoomed-out
// view is then a cheap pyramid of cached tiles), then z2 around spawn. The
// tiles land in the disk cache, so each seed prewarms once per revision.
const prewarmed = new Set();
function prewarm(seed) {
  const k = `${seed}`;
  if (prewarmed.has(k)) return;
  prewarmed.add(k);
  const id = parseWorldId(seed);
  const SPAWN = { x: (id.ng || id.mode ? 32 : 35) * 512, y: 62 * 512 }; // the 64-wide NG+ / Nightmare maps: world x 0 = canvas chunk 32
  const ring = (z, rx, ry) => {
    const span = 512 * 2 ** z, out = [];
    const cx = Math.floor(SPAWN.x / span), cy = Math.floor(SPAWN.y / span);
    for (let y = cy - ry; y <= cy + ry; y++) for (let x = cx - rx; x <= cx + rx; x++) if (tiles.inGrid(z, x, y)) out.push([z, x, y]);
    return out.sort((a, b) => Math.hypot(a[1] - cx, a[2] - cy) - Math.hypot(b[1] - cx, b[2] - cy));
  };
  const z4 = [];
  for (let y = 0; y < Math.ceil(WORLD_CHUNKS_H / 16); y++) for (let x = 0; x < Math.ceil(WORLD_CHUNKS_W / 16); x++) z4.push([4, x, y]);
  const plan = [...ring(1, 3, 2), ...z4, ...ring(2, 3, 3)];
  const t0 = Date.now();
  Promise.allSettled(plan.map(([z, x, y]) => tiles.png(seed, z, x, y, CAPTURE_DEFAULT, "low"))).then((r) => {
    const failed = r.filter((x) => x.status === "rejected").length;
    console.log(`[genmap] prewarm seed ${seed}: ${plan.length - failed}/${plan.length} tiles in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  });
}
{
  const gone = tiles.pruneOldRevisions();
  if (gone.length) console.log(`[genmap] tile cache: removed ${gone.length} stale revision dir(s)`);
}

const spawns = new SpawnService({
  root: path.join(repoRoot, ".cache/generator/spawn-cache"),
  rev: SPAWN_REV,
  run: workerRunner({ dataDir, cacheDir, packFile: DATA_PACK, log: (m) => console.log(m) }),
  log: (m) => console.log(m),
});
{
  const gone = spawns.pruneOldRevisions();
  if (gone.length) console.log(`[genmap] spawn cache: removed ${gone.length} stale revision dir(s)`);
}

// the viewer's state-machine modules (genmap.html imports them; tested in tests/)
const VIEWER_MODULES = {
  "/live-link.mjs": path.join(repoRoot, "src/generator/viewer/live-link.mjs"),
  "/genmap-viewer.mjs": path.join(repoRoot, "src/generator/viewer/genmap-viewer.mjs"),
  "/genmap-spawns.mjs": path.join(repoRoot, "src/generator/viewer/genmap-spawns.mjs"),
  "/genmap-tooltip.mjs": path.join(repoRoot, "src/generator/viewer/genmap-tooltip.mjs"),
  "/genmap-fungal.mjs": path.join(repoRoot, "src/generator/viewer/genmap-fungal.mjs"),
  "/genmap-alchemy.mjs": path.join(repoRoot, "src/generator/viewer/genmap-alchemy.mjs"),
  "/genmap-perks.mjs": path.join(repoRoot, "src/generator/viewer/genmap-perks.mjs"),
  "/genmap-panels.mjs": path.join(repoRoot, "src/generator/viewer/genmap-panels.mjs"), // the floating cards: drag, dock, fold, remembered layout
  "/genmap-save.mjs": path.join(repoRoot, "src/generator/viewer/genmap-save.mjs"), // imported by the page in both builds; only the browser build uses it
  "/genmap-search.mjs": path.join(repoRoot, "src/generator/viewer/genmap-search.mjs"), // the search bar: index / ranking / tour / highlight rings
  "/save-folder.mjs": path.join(repoRoot, "src/generator/viewer/save-folder.mjs"), // the save folder as a live handle (File System Access API): unlock flags + live position, no bridge
};

// the files of public/ the page asks for next to its modules: Montserrat (SIL OFL 1.1, self-hosted — no request leaves the site) + its licence
const STATIC_FILES = {
  "/fonts/montserrat-latin-wght-normal.woff2": { file: path.join(repoRoot, "public/fonts/montserrat-latin-wght-normal.woff2"), type: "font/woff2" },
  "/fonts/OFL-Montserrat.txt": { file: path.join(repoRoot, "public/fonts/OFL-Montserrat.txt"), type: "text/plain; charset=utf-8" },
};

// spawn reports (lib/spawn-report.mjs, built by spawn-job.mjs): one per (seed, unlock mode, ng, pw), cached
let spellMeta = null;
let fungalMaterials = null; // the fungal shift panel's material table (Noitool's data, fungal-assets.mjs)
function unlockFlags(mode) {
  if (mode === "none") return new Set();
  if (mode === "save") return loadPersistentFlags(path.join(path.dirname(dataDir), "save00"));
  return allUnlockFlags(dataDir);
}
// a report job from a request: the unlock mode's flag set + the world (ng / pw); `save` flags are re-read at most every 5 s
let saveFlagsMemo = null;
function unlockFlagsMemo(mode) {
  if (mode !== "save") return unlockFlags(mode);
  if (!saveFlagsMemo || Date.now() - saveFlagsMemo.t > 5000) saveFlagsMemo = { t: Date.now(), flags: unlockFlags("save") };
  return saveFlagsMemo.flags;
}
// (`mode` = the unlock mode here; `gameMode` = the game mode, "nightmare" or null)
const spawnJob = (seed, { mode = "all", ng = 0, pw = 0, gameMode = null }) => ({ seed, mode, ng, pw, gameMode, flags: unlockFlagsMemo(mode) });
const spawnJobOf = (seed, url) => {
  const ng = ngParam(url), pw = pwParam(url);
  return spawnJob(seed, {
    mode: ["all", "save", "none"].includes(url.searchParams.get("unlocks")) ? url.searchParams.get("unlocks") : "all",
    ng, pw, gameMode: modeParam(url, ng, pw),
  });
};
// EAGER build: once a world's tiles are built (its fill is then on disk — the report job reads it instead of redoing
// it), queue its default report at low priority, so the Wand / Items button usually finds it done. The default mode =
// the viewer's: "my save" when save00 holds unlock flags, else "all unlocks".
const eagerSeen = new Set();
function eagerSpawns(seed, ng, pw, gameMode = null) {
  const wid = worldId(seed, ng, pw, gameMode);
  if (eagerSeen.has(wid)) return;
  eagerSeen.add(wid);
  const t0 = Date.now();
  const tick = () => {
    if (!eagerSeen.has(wid)) return; // cleared meanwhile
    if (pool.progress(wid).ready) { spawns.prewarm(spawnJob(seed, { mode: saveFlagsCount() > 0 ? "save" : "all", ng, pw, gameMode })); return; }
    if (Date.now() - t0 < 10 * 60_000) setTimeout(tick, 1000).unref();
  };
  tick();
}
// the save00 flag count for the status poll (the viewer defaults the unlock selector to "my save"
// when it is non-zero: "all unlocks" can never match a real player's shop picks — b:qjf9)
let saveFlagsN = null;
const saveFlagsCount = () => (saveFlagsN ??= loadPersistentFlags(path.join(path.dirname(dataDir), "save00")).size);

process.on("uncaughtException", (e) => console.error("[genmap] uncaught:", e));
process.on("unhandledRejection", (e) => console.error("[genmap] unhandled:", e));

const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  const url = new URL(req.url, "http://localhost");
  try {
    let m;
    if ((m = url.pathname.match(/^\/gen\/tile\/(-?\d+)\/(\d+)\/(\d+)\/(\d+)\.png$/))) {
      const seed = Number(m[1]) >>> 0;
      const ng = ngParam(url), pw = pwParam(url), gameMode = modeParam(url, ng, pw);
      const wid = worldId(seed, ng, pw, gameMode);
      const z = Number(m[2]), x = Number(m[3]), y = Number(m[4]);
      const scale = 2 ** z;
      const gw = Math.ceil(WORLD_CHUNKS_W / scale), gh = Math.ceil(WORLD_CHUNKS_H / scale);
      if (z > 7 || x < 0 || y < 0 || x >= gw || y >= gh) {
        res.writeHead(404).end("bad tile coords");
        return;
      }
      const cParam = url.searchParams.get("c");
      const captureOn = cParam != null ? cParam !== "0" : CAPTURE_DEFAULT;
      prewarm(wid);
      const png = await tiles.png(wid, z, x, y, ng || pw || gameMode ? false : captureOn);
      res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=31536000, immutable" });
      res.end(png);
      return;
    }
    if ((m = url.pathname.match(/^\/gen\/status\/(-?\d+)$/))) {
      const seed = Number(m[1]) >>> 0;
      const ng = ngParam(url), pw = pwParam(url), gameMode = modeParam(url, ng, pw);
      const wid = worldId(seed, ng, pw, gameMode);
      prewarm(wid); // the viewer polls status first: start the seed's workers now
      eagerSpawns(seed, ng, pw, gameMode);
      const st = pool.progress(wid);
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-cache" });
      res.end(JSON.stringify({ ready: st.ready, done: st.done, total: st.total, errors: [], epoch: epochNow(), capture: !ng && !pw && !gameMode && CAPTURE_DEFAULT && seed === CAPTURE_SEED, pool: pool.stats, tiles: tiles.stats, saveFlags: saveFlagsCount() }));
      return;
    }
    if ((m = url.pathname.match(/^\/gen\/clear(?:\/(-?\d+))?$/))) {
      // Dev tool: drop the generated-world cache and force a fresh generation.
      // POST is canonical; GET is allowed for convenience (local-only server).
      const seed = m[1] !== undefined ? Number(m[1]) >>> 0 : null;
      const st0 = seed !== null ? pool.progress(`${seed}`) : null;
      const wasGenerating = !!st0 && st0.done < st0.total;
      const removed = clearGenCache({ seed });
      spawns.clear(seed);
      for (const k of [...eagerSeen]) if (seed === null || k === `${seed}` || k.startsWith(`${seed}_`)) eagerSeen.delete(k);
      if (seed === null) zoneWorlds.clear();
      else for (const k of [...zoneWorlds.keys()]) if (k === seed || String(k).startsWith(`${seed}_`)) zoneWorlds.delete(k);
      for (const wid of seed === null ? [null] : [`${seed}`, ...[...prewarmed].filter((k) => k.startsWith(`${seed}_`))]) {
        tiles.clear(wid);
        pool.dropSeed(wid);
        if (wid === null) prewarmed.clear(); else prewarmed.delete(wid);
      }
      clears++;
      console.log(
        `[genmap] cache cleared (seed ${seed ?? "ALL"}, epoch ${epochNow()}, ${removed.length} seed dir(s) removed)${wasGenerating ? " — was mid-generation" : ""}`
      );
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ cleared: true, seed, epoch: epochNow(), removed: removed.length, wasGenerating }));
      return;
    }
    if ((m = url.pathname.match(/^\/gen\/zones\/(-?\d+)$/))) {
      // per-chunk classification (mostly seed-independent; errors need the run)
      // tags: 0 template/sky/no-wang · 1 wang generated · 2 unsupported atlas ·
      //       3 no attempt accepted · 5 Holy Mountain band (non-wang)
      const seed = Number(m[1]) >>> 0;
      const w = await zoneWorld(seed, modeParam(url)); // error tags need the fill, not the spawn lanes
      const HM_ROWS = new Set([64, 67, 71, 74, 78, 82, 87]); // biome rows +48 (canvas)
      const tags = new Array(WORLD_CHUNKS_W * WORLD_CHUNKS_H);
      for (let ty = 0; ty < WORLD_CHUNKS_H; ty++) {
        for (let tx = 0; tx < WORLD_CHUNKS_W; tx++) {
          const gi = ty * WORLD_CHUNKS_W + tx;
          const idx = w.grid[gi];
          if (idx >= 0) {
            tags[gi] = w.errors.has(w.areas[idx].key) ? (String(w.errors.get(w.areas[idx].key)).includes("corner-type") ? 2 : 3) : 1;
          } else {
            tags[gi] = HM_ROWS.has(ty) ? 5 : 0;
          }
        }
      }
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-cache" });
      res.end(JSON.stringify({ w: WORLD_CHUNKS_W, h: WORLD_CHUNKS_H, tags }));
      return;
    }
    if ((m = url.pathname.match(/^\/gen\/spawns(-status)?\/(-?\d+)$/))) {
      // notable spawns of the seed (orbs, bosses + drops, teleporters, wands, chests + contents, perks, ...)
      // /gen/spawns/:seed          the report (built once, then memory / disk); waits for the build
      // /gen/spawns-status/:seed   { state: ready | building | queued | none, stage, label, frac, elapsed } — the progress feed
      const job = spawnJobOf(Number(m[2]) >>> 0, url);
      if (m[1]) {
        const st = spawns.state(job);
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-cache" });
        res.end(JSON.stringify({ ...st, label: STAGES.find((x) => x.name === st.stage)?.label ?? null }));
        return;
      }
      const report = await spawns.get(job);
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-cache" });
      res.end(JSON.stringify({ ...report, unlocks: job.mode, ng: job.ng, pw: job.pw, gameMode: job.gameMode }));
      return;
    }
    if (url.pathname === "/gen/spellmeta") {
      spellMeta ??= loadSpellMeta(dataDir);
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" });
      res.end(JSON.stringify(spellMeta));
      return;
    }
    // the fungal shift panel: Noitool's engine + material table, from the vendor/noita-tools submodule
    if (url.pathname === "/fungal/FungalShift.wasm") {
      res.writeHead(200, { "Content-Type": "application/wasm", "Cache-Control": "no-cache" });
      res.end(fs.readFileSync(fungalAssetPaths(repoRoot).wasm));
      return;
    }
    if (url.pathname === "/fungal/Alchemy.wasm") {
      res.writeHead(200, { "Content-Type": "application/wasm", "Cache-Control": "no-cache" });
      res.end(fs.readFileSync(fungalAssetPaths(repoRoot).alchemyWasm));
      return;
    }
    if (url.pathname === "/fungal/materials") {
      fungalMaterials ??= loadFungalMaterials(repoRoot);
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-cache" });
      res.end(JSON.stringify(fungalMaterials));
      return;
    }
    if ((m = url.pathname.match(/^\/gen\/asset\/(.+)$/))) {
      const a = readAsset(dataDir, decodeURIComponent(m[1]));
      if (!a) { res.writeHead(404).end("no such asset"); return; }
      res.writeHead(200, { "Content-Type": a.type, "Cache-Control": "public, max-age=86400" });
      res.end(a.body);
      return;
    }
    if (STATIC_FILES[url.pathname]) { // the page's font (OFL notice beside it)
      const f = STATIC_FILES[url.pathname];
      res.writeHead(200, { "Content-Type": f.type, "Cache-Control": "public, max-age=86400" });
      res.end(fs.readFileSync(f.file));
      return;
    }
    if (VIEWER_MODULES[url.pathname]) {
      res.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "no-cache" });
      res.end(fs.readFileSync(VIEWER_MODULES[url.pathname]));
      return;
    }
    if (url.pathname === "/" || url.pathname === "/genmap.html") {
      res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-cache" });
      res.end(fs.readFileSync(path.join(repoRoot, "public/genmap.html")));
      return;
    }
    res.writeHead(404).end("not found");
  } catch (e) {
    if (e instanceof BadRequest) { res.writeHead(400).end(e.message); return; }
    console.error("[genmap]", e);
    res.writeHead(500).end(String(e.message ?? e));
  }
});

server.listen(PORT, () => {
  console.log(`[genmap] listening on http://localhost:${PORT} (data: ${dataDir})`);
  console.log(`[genmap] try: http://localhost:${PORT}/gen/tile/78633191/0/34/14.png`);
});
