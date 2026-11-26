// Where, relative to the 10-px wang cell grid, do capture(main) vs capture(west) mask differences fall?
// Per wang tile: histogram of (x mod 10) and (y mod 10) of the differing px (x,y = tile-local; tile origin is a multiple of 512, so
// phase = display px mod 10 up to the per-area anchor). A warp-pick difference concentrates on cell boundaries (peaked phase);
// a non-grid cause (texture, dynamic content) is flat. METER-CLASS: E0 (capture identity). Reports peak/mean ratio per axis.
import fs from "node:fs";
import path from "node:path";
import { repoRoot, findNoitaDataDir } from "../../generator/lib/paths.mjs";
import { captureTilesources } from "../lib/capture-sources.mjs";
import { loadBiomeConfig, biomeAt } from "../../generator/lib/biomes.mjs";
const sharp = (await import("sharp")).default;
const segs = captureTilesources["regular-main-branch"].map((e) => ({ base: e.url.replace(/\.dzi$/, ""), fmt: JSON.parse(e.dziContent).Image.Format }));
const cache = path.join(repoRoot, "src/research/out/cache/tiles");
const mask = async (seg, i, j) => {
  const buf = fs.readFileSync(path.join(cache, `${path.basename(seg.base)}-17-${i}_${j}.${seg.fmt}`));
  const raw = await sharp(buf).extract({ left: i * 512 > 0 ? 2 : 0, top: j * 512 > 0 ? 2 : 0, width: 512, height: 512 }).removeAlpha().raw().toBuffer();
  const m = new Uint8Array(512 * 512);
  for (let p = 0; p < m.length; p++) m[p] = raw[3 * p] + raw[3 * p + 1] + raw[3 * p + 2] > 60 ? 1 : 0;
  return m;
};
const win = JSON.parse(fs.readFileSync(path.join(repoRoot, "src/research/out/pw-capture-win.json")));
const cfg = loadBiomeConfig(findNoitaDataDir());
const hx = new Array(10).fill(0), hy = new Array(10).fill(0);
for (const { i, ty } of win) {
  if (!biomeAt(cfg, i, ty)?.biome?.templateFile) continue;
  let a, b; try { a = await mask(segs[0], i, ty + 48); b = await mask(segs[1], i, ty + 48); } catch { continue; }
  const th = new Array(10).fill(0), tv = new Array(10).fill(0);
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) if (a[y * 512 + x] !== b[y * 512 + x]) { th[(i * 512 + x) % 10]++; tv[((ty + 48) * 512 + y) % 10]++; }
  const pk = (h) => (Math.max(...h) / (h.reduce((s, v) => s + v, 0) / 10 || 1)).toFixed(2);
  console.log(`tile ${i}_${ty}  diff ${th.reduce((s, v) => s + v, 0)}  x-phase peak/mean ${pk(th)}  y-phase ${pk(tv)}  x:${th.join(",")}`);
  th.forEach((v, k) => hx[k] += v); tv.forEach((v, k) => hy[k] += v);
}
console.log("ALL x mod10:", hx.join(","), " y mod10:", hy.join(","));
