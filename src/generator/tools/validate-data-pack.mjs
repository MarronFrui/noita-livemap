// validate-data-pack — does a pack reproduce the generator's output from the FULL game data?
//
//   node src/generator/tools/validate-data-pack.mjs --pack <noita-data.pack> [--jobs seed:ng:pw:mode,…] [--parallel 2] [--serial]
//
// For every job the generator runs twice in fresh processes with empty caches — once on the real data dir + install, once on an
// unpacked copy of the pack — and the sha1 of 7 rendered tiles (6 at z0, 1 at z3) and of the whole spawn report are compared.
// Any difference = the pack lacks something the generator reads (a missing file is silently skipped by the generator, which is
// exactly why this check exists). Exit 1 on any mismatch.
//
// Job = seed:ng:pw:mode, e.g. 8675309:0:0: (main world), 78633191:1:0: (NG+1), 555:0:-1: (Parallel World west), 4242:0:0:nightmare.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const sha = (b) => crypto.createHash("sha1").update(b).digest("hex").slice(0, 16);
export const DEFAULT_JOBS = [
  "78633191:0:0:", "8675309:0:0:", "2718281828:0:0:", "123456789:0:0:", "555:0:0:", // the capture seed + the 4 held-out seeds that broke a traced-files-only pack
  "78633191:1:0:", "8675309:3:0:",   // New Game+
  "123456789:0:1:", "555:0:-1:",     // Parallel Worlds (east / west)
  "4242:0:0:nightmare",              // the Nightmare game mode (the mod's files come from the pack's mods/nightmare)
];

// ------------------------------------------------------------------ child: one generator run -> one JSON line
async function child([seedS, ngS, pwS, modeS]) {
  process.env.MAPGEN_CHUNK_CACHE = "192";
  const seed = Number(seedS), ng = Number(ngS), pw = Number(pwS), mode = modeS || null;
  const { findNoitaDataDir } = await import("../lib/paths.mjs");
  const { ensureWorld } = await import("../lib/world-gen.mjs");
  const { buildReportJob } = await import("../server/spawn-job.mjs");
  const { allUnlockFlags } = await import("../lib/spawn-report.mjs");
  const { renderTileRGBA } = await import("../server/tile-render.mjs");
  const { worldColorComposedAt } = await import("../server/capture-layer.mjs");
  const { setTexPhaseX } = await import("../lib/colorize.mjs");
  const dataDir = findNoitaDataDir();
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "ndp-cache-"));
  const t0 = performance.now();
  const hashes = {};
  // exactly the server's tile worker (server/tile-worker.mjs): the world carries ng / pw / mode, and a parallel world shifts the texture phase
  const world = ensureWorld(seed, dataDir, { cacheDir: path.join(cacheDir, "tiles"), ng, pw, mode });
  await world.ready;
  setTexPhaseX(world.pwDx ?? 0);
  for (const [z, x, y] of [[0, 35, 62], [0, 40, 63], [0, 35, 88], [0, 36, 55], [0, 35, 20], [0, 35, 125], [3, 4, 7]]) {
    hashes[`tile z${z} ${x}_${y}`] = sha(renderTileRGBA((wx, wy) => worldColorComposedAt(world, seed, false, wx, wy), z, x, y));
  }
  const rep = await buildReportJob({ seed, ng, pw, gameMode: mode, flags: allUnlockFlags(dataDir), dataDir, cacheDir: path.join(cacheDir, "report") });
  const { timings, ...bare } = rep;
  hashes.report = sha(JSON.stringify(bare));
  fs.rmSync(cacheDir, { recursive: true, force: true });
  console.log(JSON.stringify({ dataDir, hashes, spawns: rep.count ?? null, errors: rep.errors?.length ?? 0, seconds: +((performance.now() - t0) / 1000).toFixed(1) }));
  process.exit(0);
}

// ------------------------------------------------------------------ parent
function run(env, jobArgs) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ["--max-old-space-size=3500", SELF, "--child", ...jobArgs], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => {
      const line = out.trim().split("\n").at(-1);
      try { resolve(JSON.parse(line)); } catch { reject(new Error(`generator run failed (exit ${code}): ${(err || out).slice(-600)}`)); }
    });
  });
}

async function parent() {
  const args = process.argv.slice(2);
  const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
  const packFile = opt("--pack");
  if (!packFile) { console.error("usage: validate-data-pack.mjs --pack <noita-data.pack> [--jobs seed:ng:pw:mode,…] [--parallel N]"); process.exit(2); }
  const jobs = (opt("--jobs") ? opt("--jobs").split(",") : DEFAULT_JOBS).map((j) => j.split(":"));
  const parallel = Number(opt("--parallel", 2));
  const serial = args.includes("--serial"); // one generator process at a time (each holds ~1.5-2.6 GB)
  const { readPackFile, unpackTo } = await import("./data-pack.mjs");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ndp-validate-"));
  const parsed = readPackFile(packFile);
  unpackTo(parsed, tmp);
  console.log(`[validate] pack ${packFile}: ${parsed.files.size} files, build ${JSON.stringify(parsed.header.build)} -> unpacked to ${tmp}`);
  const packEnv = { NOITA_DATA_DIR: path.join(tmp, "data"), NOITA_INSTALL_DIR: tmp };

  let bad = 0, next = 0;
  const lines = new Array(jobs.length);
  async function worker() {
    for (let i = next++; i < jobs.length; i = next++) {
      const j = jobs[i], label = `seed ${j[0]} ng ${j[1]} pw ${j[2]} ${j[3] || "main"}`.padEnd(40);
      try {
        const [full, pack] = serial ? [await run({}, j), await run(packEnv, j)] : await Promise.all([run({}, j), run(packEnv, j)]); // independent processes
        if (!pack.dataDir.startsWith(tmp)) throw new Error(`the pack run read ${pack.dataDir}, not the unpacked pack`);
        const keys = Object.keys(full.hashes);
        const diff = keys.filter((k) => full.hashes[k] !== pack.hashes[k]);
        if (diff.length) bad++;
        lines[i] = `${diff.length ? "✗ DIFF" : "✓ same"}  ${label} ${keys.length} hashes, ${full.spawns ?? "?"} spawns, errors ${full.errors}/${pack.errors}, ${full.seconds}s/${pack.seconds}s` + (diff.length ? `\n      differs: ${diff.join(", ")}` : "");
      } catch (e) { bad++; lines[i] = `✗ FAIL  ${label} ${e.message}`; }
      console.log(lines[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(parallel, jobs.length) }, worker));
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(bad ? `[validate] FAILED: ${bad}/${jobs.length} jobs differ` : `[validate] OK: ${jobs.length}/${jobs.length} jobs identical to the full game data`);
  process.exit(bad ? 1 : 0);
}

if (process.argv[2] === "--child") await child(process.argv.slice(3));
else if (process.argv[1] === SELF) await parent();
