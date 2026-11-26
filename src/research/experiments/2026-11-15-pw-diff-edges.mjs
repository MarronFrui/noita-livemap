// Are the capture's main-vs-parallel differences confined to a BAND around material edges (boundary displacement, the 10-px cell
// layout identical) or do they cover interiors (a different layout)? For wang tiles of seed 78633191: share of D px within r px
// of a solid/air edge of capture(main), vs the share of ALL px within r px of an edge (the null: D uniform over the tile).
// METER-CLASS: E1 (share law over capture px; needs pw-capture-win.json).
import fs from "node:fs";
import path from "node:path";
import { repoRoot, findNoitaDataDir } from "../../generator/lib/paths.mjs";
import { captureTilesources } from "../lib/capture-sources.mjs";
import { loadBiomeConfig, biomeAt } from "../../generator/lib/biomes.mjs";
const P = 512 * 512, dataDir = findNoitaDataDir(), cfg = loadBiomeConfig(dataDir);
const sharp = (await import("sharp")).default;
const segs = captureTilesources["regular-main-branch"].map((e) => ({ base: e.url.replace(/\.dzi$/, ""), fmt: JSON.parse(e.dziContent).Image.Format }));
const cache = path.join(repoRoot, "src/research/out/cache/tiles");
const capMask = async (seg, i, j) => {
  const raw = await sharp(fs.readFileSync(path.join(cache, `${path.basename(seg.base)}-17-${i}_${j}.${seg.fmt}`))).extract({ left: i * 512 > 0 ? 2 : 0, top: j * 512 > 0 ? 2 : 0, width: 512, height: 512 }).removeAlpha().raw().toBuffer();
  const m = new Uint8Array(P); for (let p = 0; p < P; p++) m[p] = raw[3 * p] + raw[3 * p + 1] + raw[3 * p + 2] > 60 ? 1 : 0; return m;
};
// distance (chebyshev, capped) of every px to the nearest px of the other class in mask m — two-pass chamfer
const CAP = 40;
function edgeDist(m) {
  const d = new Uint8Array(P).fill(CAP);
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) { const p = y * 512 + x; for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [-1, 1]]) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X > 511 || Y > 511) continue; if (m[Y * 512 + X] !== m[p]) { d[p] = 1; } } }
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) { const p = y * 512 + x; for (const [dx, dy] of [[-1, 0], [0, -1], [-1, -1], [1, -1]]) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X > 511 || Y > 511) continue; d[p] = Math.min(d[p], d[Y * 512 + X] + 1); } }
  for (let y = 511; y >= 0; y--) for (let x = 511; x >= 0; x--) { const p = y * 512 + x; for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [-1, 1]]) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X > 511 || Y > 511) continue; d[p] = Math.min(d[p], d[Y * 512 + X] + 1); } }
  return d;
}
const R = [2, 4, 8, 16];
const acc = { D: 0, all: 0, dIn: R.map(() => 0), aIn: R.map(() => 0) };
const win = JSON.parse(fs.readFileSync(path.join(repoRoot, "src/research/out/pw-capture-win.json")));
let n = 0;
for (const r of win) {
  if (!biomeAt(cfg, r.i, r.ty)?.biome.templateFile) continue;
  const cm = await capMask(segs[0], r.i, r.ty + 48), cw = await capMask(segs[1], r.i, r.ty + 48);
  const ed = edgeDist(cm);
  for (let p = 0; p < P; p++) { acc.all++; R.forEach((rr, k) => { if (ed[p] <= rr) acc.aIn[k]++; }); if (cm[p] !== cw[p]) { acc.D++; R.forEach((rr, k) => { if (ed[p] <= rr) acc.dIn[k]++; }); } }
  n++;
}
console.log(`${n} wang tiles (west vs main); D = ${acc.D} px`);
R.forEach((rr, k) => console.log(`within ${String(rr).padStart(2)} px of an edge: D ${(acc.dIn[k] / acc.D * 100).toFixed(1)}%   (all px: ${(acc.aIn[k] / acc.all * 100).toFixed(1)}%)`));
