// E0 chunk-match baseline: per ref tile (src/research/out/ref/<tx>_<bty>.png, seed 78633191), the share of px whose RGB equals
// the port's worldColorAt (no capture overlay), bucketed per biome lane (wang/template vs procedural) and per bty row.
// A tile is a BYTE-MATCH when exact == 100%, NEAR when >= 99%. METER-CLASS: E0 (tile bit-identity) + E1 (counts).
// Usage: [STEP=1] [LIMIT=n] [REF=frozen91] [ANCHOR=x,y] node src/research/experiments/2026-11-17-e0-chunk-match.mjs
//   -> src/research/out/e0-chunk-match[-frozen91][-a<x>_<y>][-nov3].json (one file per configuration, so parallel runs never collide)
// REF=frozen91 = the CURRENT-BUILD capture (in-game noita-mapcap, the pinned exe's build, seed 78633191; src/research/mapcap/out/frozen91/chunks/
// chunk_<cx>_<cy>.png, cx = tx − 35, cy = bty − 14; 171 chunks, world −3072..6656 × −1536..3072). The default ref (noitamap, build
// 2024-08-12) is an OLDER build: its BitmapCaves carve layouts differ from the current build's (A17 d1k), so it cannot arbitrate the
// caves-grid lane. ANCHOR overrides the C78 generator-lane registration (11,12), which was fitted against the 2024 ref; the frozen91
// noise lane registers at (0,0) (A17 d1k). The override mutates the exported L3_ANCHOR object for this process only.
import fs from "node:fs"; import path from "node:path";
import { repoRoot, findNoitaDataDir, CAPTURE_SEED } from "../../generator/lib/paths.mjs";
import { ensureWorld, worldColorAt, SKY_ROWS, CHUNK, L3_ANCHOR } from "../../generator/lib/world-gen.mjs";
import { loadBiomeConfig, biomeAt } from "../../generator/lib/biomes.mjs";
import { readPng } from "../../generator/lib/images.mjs";
const step = Number(process.env.STEP ?? 1), limit = Number(process.env.LIMIT ?? Infinity);
const frozen = process.env.REF === "frozen91";
if (process.env.ANCHOR) { const [ax, ay] = process.env.ANCHOR.split(",").map(Number); L3_ANCHOR.x = ax; L3_ANCHOR.y = ay; }
const dataDir = findNoitaDataDir(), cfg = loadBiomeConfig(dataDir);
const world = ensureWorld(CAPTURE_SEED, dataDir, {}); await world.ready;
const refDir = path.join(repoRoot, frozen ? "src/research/mapcap/out/frozen91/chunks" : "src/research/out/ref");
const files = fs.readdirSync(refDir).filter((f) => (frozen ? /^chunk_-?\d+_-?\d+\.png$/ : /^\d+_\d+\.png$/).test(f));
const rows = []; const agg = {};
const bump = (k, t) => { const a = (agg[k] ??= { tiles: 0, match: 0, near: 0, px: 0, exact: 0 }); a.tiles++; a.px += t.px; a.exact += t.exact; if (t.exact === t.px) a.match++; if (t.exact >= 0.99 * t.px) a.near++; };
let n = 0;
for (const f of files) {
  if (n++ >= limit) break;
  const [tx, bty] = frozen ? f.replace(/^chunk_|\.png$/g, "").split("_").map(Number).map((v, i) => v + (i ? 14 : 35)) : f.replace(".png", "").split("_").map(Number);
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
fs.writeFileSync(path.join(repoRoot, `src/research/out/e0-chunk-match${frozen ? "-frozen91" : ""}${process.env.ANCHOR ? `-a${L3_ANCHOR.x}_${L3_ANCHOR.y}` : ""}${process.env.SURFACE_V3 === "0" ? "-nov3" : ""}.json`), JSON.stringify({ step, ref: frozen ? "frozen91" : "noitamap-2024-08-12", anchor: { ...L3_ANCHOR }, agg, rows }));
for (const [k, a] of Object.entries(agg).sort()) console.log(k.padEnd(10), `tiles ${a.tiles} byte-match ${a.match} near(>=99%) ${a.near} px-exact ${(100 * a.exact / Math.max(1, a.px)).toFixed(2)}%`);
