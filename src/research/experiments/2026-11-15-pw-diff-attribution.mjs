// WHERE does the capture's main-vs-parallel difference sit? For wang tiles of seed 78633191 (window cols 29..47 × rows 11..19):
// the D pixels (solid-mask differs between capture(main) and capture(west|east), above the dynamic-content floor) are split by
// whether they fall inside a placed-SCENE rectangle of our main-world model — the wang Lua scenes (LoadPixelScene from the
// spawn functions, the seeded variants), the per-chunk init() scenes, the fixed _pixel_scenes table (main-world-only) — or
// outside every scene (= the wang FILL itself or noise terrain).
//   inside spawn/init scenes  ⇒ the Lua picks changed (position-seeded) — consistent with the shifted-RNG model
//   inside fixed-table scenes ⇒ main-only art absent in the parallel world
//   outside                   ⇒ the fill / terrain differs (a different model needed)
// METER-CLASS: E1 (a share/count law over capture pixels; no shape score). Needs pw-capture-win.json (see 2026-11-15-pw-noise-floor.mjs).
import fs from "node:fs";
import path from "node:path";
import { repoRoot, findNoitaDataDir } from "../../generator/lib/paths.mjs";
import { captureTilesources } from "../lib/capture-sources.mjs";
import { ensureWorld } from "../../generator/lib/world-gen.mjs";
import { biomeAt } from "../../generator/lib/biomes.mjs";
import { readPng } from "../../generator/lib/images.mjs";
import { loadPixelSceneTable, runInitScenes } from "../../generator/lib/template-render.mjs";
import { GEN_CACHE_DIR } from "../../generator/server/gen-cache.mjs";
const SEED = 78633191, dataDir = findNoitaDataDir(), P = 512 * 512;
const sharp = (await import("sharp")).default;
const segs = captureTilesources["regular-main-branch"].map((e) => ({ base: e.url.replace(/\.dzi$/, ""), fmt: JSON.parse(e.dziContent).Image.Format }));
const cache = path.join(repoRoot, "src/research/out/cache/tiles");
const capMask = async (seg, i, j) => {
  const raw = await sharp(fs.readFileSync(path.join(cache, `${path.basename(seg.base)}-17-${i}_${j}.${seg.fmt}`))).extract({ left: i * 512 > 0 ? 2 : 0, top: j * 512 > 0 ? 2 : 0, width: 512, height: 512 }).removeAlpha().raw().toBuffer();
  const m = new Uint8Array(P); for (let p = 0; p < P; p++) m[p] = raw[3 * p] + raw[3 * p + 1] + raw[3 * p + 2] > 60 ? 1 : 0; return m;
};
const world = ensureWorld(SEED, dataDir, { cacheDir: GEN_CACHE_DIR, pw: 0 });
await world.ready;
const dim = new Map();
const size = (rel) => { if (!rel) return null; if (!dim.has(rel)) { try { const p = readPng(path.join(dataDir, rel.replace(/^data\//, ""))); dim.set(rel, [p.width, p.height]); } catch { dim.set(rel, null); } } return dim.get(rel); };
// rect lists in world px (x0, y0, x1, y1) per kind
const spawnRects = [], initRects = [], fixedRects = [];
for (const a of world.wangSceneLog ?? []) for (const s of a.scenes ?? []) { const d = size(s.mat); if (d) spawnRects.push([s.x, s.y, s.x + d[0], s.y + d[1]]); }
for (const sc of loadPixelSceneTable(dataDir, world.pixelTable)) { if (sc.entityOnly || !sc.material) continue; const d = size(sc.material); if (d) fixedRects.push([sc.x, sc.y, sc.x + d[0], sc.y + d[1]]); }
const win = JSON.parse(fs.readFileSync(path.join(repoRoot, "src/research/out/pw-capture-win.json")));
const inR = (rs, x, y) => rs.some((r) => x >= r[0] && x < r[2] && y >= r[1] && y < r[3]);
const tot = { west: { spawn: 0, init: 0, fixed: 0, outside: 0 }, east: { spawn: 0, init: 0, fixed: 0, outside: 0 } };
let tilesDone = 0;
for (const r of win) {
  const def = biomeAt(world.config, r.i, r.ty)?.biome; if (!def?.templateFile) continue;
  // init() scenes of this chunk
  const wx0 = (r.i - 35) * 512, wy0 = (r.ty - 14) * 512;
  const ir = []; try { const run = runInitScenes(dataDir, def, world.seed, wx0, wy0); for (const s of run?.scenes ?? []) { const d = size(s.mat); if (d) ir.push([s.x, s.y, s.x + d[0], s.y + d[1]]); } } catch { /* no init */ }
  const cm = await capMask(segs[0], r.i, r.ty + 48);
  for (const [side, seg] of [["west", segs[1]], ["east", segs[2]]]) {
    const cp = await capMask(seg, r.i, r.ty + 48);
    for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
      const p = y * 512 + x; if (cm[p] === cp[p]) continue;
      const X = wx0 + x, Y = wy0 + y;
      tot[side][inR(spawnRects, X, Y) ? "spawn" : inR(ir, X, Y) ? "init" : inR(fixedRects, X, Y) ? "fixed" : "outside"]++;
    }
  }
  tilesDone++;
}
console.log(`${tilesDone} wang tiles; D px by where they fall (our main-world model's scene rects):`);
for (const side of ["west", "east"]) { const t = tot[side], n = t.spawn + t.init + t.fixed + t.outside; console.log(side, JSON.stringify(t), Object.entries(t).map(([k, v]) => `${k} ${(v / n * 100).toFixed(1)}%`).join("  "), `(floor ≈ 0.16% of px ≈ ${Math.round(0.0016 * P * tilesDone)} px per side over all tiles)`); }
