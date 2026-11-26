// The capture's own NOISE FLOOR for the parallel-world comparison: two independent captures of the SAME world
// (mapcap run1 / run1b, seed 78633192, same chunk grid) differ only by dynamic content (creatures, liquids, sprites,
// particles). A parallel-world difference is real only above this floor. Reads src/research/mapcap/out/<run>/chunks and the E0 result
// (pw-capture.json, window cols 29..47 × rows 11..19 of seed 78633191: node …/2026-11-15-parallel-world-capture.mjs --cmin 29 --cmax 47 --step 1 --rows 11,12,13,14,15,16,17,18,19 --out src/research/out/pw-capture-win.json).
// METER-CLASS: E0 (capture identity, no generator).
import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import { repoRoot, findNoitaDataDir } from "../../generator/lib/paths.mjs";
import { loadBiomeConfig, biomeAt } from "../../generator/lib/biomes.mjs";
const P = 512 * 512;
const mask = (f) => { const d = PNG.sync.read(fs.readFileSync(f)).data; const m = new Uint8Array(P); for (let p = 0; p < P; p++) m[p] = d[4 * p] + d[4 * p + 1] + d[4 * p + 2] > 60 ? 1 : 0; return m; };
const diff = (a, b) => { let n = 0; for (let p = 0; p < P; p++) if (a[p] !== b[p]) n++; return n / P * 100; };
const pwWin = JSON.parse(fs.readFileSync(path.join(repoRoot, "src/research/out/pw-capture-win.json")));
const cfg = loadBiomeConfig(findNoitaDataDir());
const rows = [];
for (const r of pwWin) {
  const cx = r.i - 35, cy = r.ty - 14;
  const a = path.join(repoRoot, `src/research/mapcap/out/run1/chunks/chunk_${cx}_${cy}.png`), b = path.join(repoRoot, `src/research/mapcap/out/run1b/chunks/chunk_${cx}_${cy}.png`);
  if (!fs.existsSync(a) || !fs.existsSync(b)) continue;
  const d = biomeAt(cfg, r.i, r.ty)?.biome;
  rows.push({ i: r.i, ty: r.ty, kind: !d ? "none" : d.templateFile ? "wang" : "other", name: d?.name, floor: diff(mask(a), mask(b)), pwW: r.maskMainWest / P * 100, pwE: r.maskMainEast / P * 100 });
}
const q = (a, p) => a.slice().sort((x, y) => x - y)[Math.floor(p * (a.length - 1))].toFixed(2);
for (const kind of ["wang", "other"]) {
  const s = rows.filter((r) => r.kind === kind);
  console.log(`${kind}: n=${s.length}  noise floor (run1 vs run1b) mask-diff% p50 ${q(s.map((r) => r.floor), .5)} p90 ${q(s.map((r) => r.floor), .9)}   main-vs-west p50 ${q(s.map((r) => r.pwW), .5)} p90 ${q(s.map((r) => r.pwW), .9)}   main-vs-east p50 ${q(s.map((r) => r.pwE), .5)} p90 ${q(s.map((r) => r.pwE), .9)}`);
  console.log(`   tiles where PW diff > 3× the floor AND > 0.5%: ${s.filter((r) => r.pwW > 3 * r.floor && r.pwW > 0.5).length}/${s.length} (west), ${s.filter((r) => r.pwE > 3 * r.floor && r.pwE > 0.5).length}/${s.length} (east)`);
}
fs.writeFileSync(path.join(repoRoot, "src/research/out/pw-noise-floor.json"), JSON.stringify(rows));
