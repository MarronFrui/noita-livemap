// E0 chunk-match baseline: per ref tile (mapgen/out/ref/<tx>_<bty>.png, seed 78633191), the share of px whose RGB equals
// the port's worldColorAt (no capture overlay), bucketed per biome lane (wang/template vs procedural) and per bty row.
// A tile is a BYTE-MATCH when exact == 100%, NEAR when >= 99%. METER-CLASS: E0 (tile bit-identity) + E1 (counts).
// Usage: [STEP=1] [LIMIT=n] node mapgen/experiments/2026-11-17-e0-chunk-match.mjs   -> mapgen/out/e0-chunk-match.json
import fs from "node:fs"; import path from "node:path";
import { repoRoot, findNoitaDataDir, CAPTURE_SEED } from "../lib/paths.mjs";
import { ensureWorld, worldColorAt, SKY_ROWS, CHUNK } from "../lib/world-gen.mjs";
import { loadBiomeConfig, biomeAt } from "../lib/biomes.mjs";
import { readPng } from "../lib/images.mjs";
const step = Number(process.env.STEP ?? 1), limit = Number(process.env.LIMIT ?? Infinity);
const dataDir = findNoitaDataDir(), cfg = loadBiomeConfig(dataDir);
const world = ensureWorld(CAPTURE_SEED, dataDir, {}); await world.ready;
const refDir = path.join(repoRoot, "mapgen/out/ref");
const files = fs.readdirSync(refDir).filter((f) => /^\d+_\d+\.png$/.test(f));
const rows = []; const agg = {};
const bump = (k, t) => { const a = (agg[k] ??= { tiles: 0, match: 0, near: 0, px: 0, exact: 0 }); a.tiles++; a.px += t.px; a.exact += t.exact; if (t.exact === t.px) a.match++; if (t.exact >= 0.99 * t.px) a.near++; };
let n = 0;
for (const f of files) {
  if (n++ >= limit) break;
  const [tx, bty] = f.replace(".png", "").split("_").map(Number);
  const png = readPng(path.join(refDir, f)); if (png.width !== 512) continue;
  let px = 0, exact = 0;
  for (let y = 0; y < 512; y += step) for (let x = 0; x < 512; x += step) {
    const i = 4 * (y * 512 + x); if (png.data[i + 3] === 0) continue;
    const c = worldColorAt(world, tx * CHUNK + x, (bty + SKY_ROWS) * CHUNK + y) ?? [0, 0, 0]; px++;
    if (c[0] === png.data[i] && c[1] === png.data[i + 1] && c[2] === png.data[i + 2]) exact++;
  }
  const b = biomeAt(cfg, tx, bty)?.biome; const lane = !b ? "none" : b.templateFile ? "wang" : "proc";
  const t = { tx, bty, lane, biome: b?.name ?? null, px, exact }; rows.push(t);
  bump("ALL", t); bump("lane:" + lane, t); bump("bty:" + String(bty).padStart(2, "0"), t);
}
fs.writeFileSync(path.join(repoRoot, "mapgen/out/e0-chunk-match.json"), JSON.stringify({ step, agg, rows }));
for (const [k, a] of Object.entries(agg).sort()) console.log(k.padEnd(10), `tiles ${a.tiles} byte-match ${a.match} near(>=99%) ${a.near} px-exact ${(100 * a.exact / Math.max(1, a.px)).toFixed(2)}%`);
