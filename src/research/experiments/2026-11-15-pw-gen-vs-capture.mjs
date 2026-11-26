// Does our generator's PARALLEL-WORLD model (ensureWorld({ pw }) — spawn / init Lua at x + pw·W) agree better with the
// capture's west / east segments than the unshifted main-world model does?
// For each sampled tile (biome column i, row ty) of seed 78633191: solid-mask agreement (px where both say solid / both air,
// 0..1) of  gen(pw) vs capture(pw)  and  gen(main) vs capture(pw).  gen(pw) > gen(main) on the tiles that differ
// between capture(main) and capture(pw) = the shift is real; no gain = it is not (FALSIFIES the port).
// METER-CLASS: E2 (shape/registration score — regression sentinel; the E0 evidence is 2026-11-15-parallel-world-capture.mjs).
// Usage: node …/2026-11-15-pw-gen-vs-capture.mjs --pw -1 [--rows 14,20,26,32,40] [--step 2]
import fs from "node:fs";
import path from "node:path";
import { repoRoot, findNoitaDataDir } from "../../generator/lib/paths.mjs";
import { captureTilesources } from "../lib/capture-sources.mjs";
import { ensureWorld } from "../../generator/lib/world-gen.mjs";
import { biomeAt } from "../../generator/lib/biomes.mjs";
import { GEN_CACHE_DIR } from "../../generator/server/gen-cache.mjs";
import { worldColorComposedAt } from "../../generator/server/capture-layer.mjs";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i !== -1 ? process.argv[i + 1] : d; };
const PW = Number(arg("pw", -1));
const step = Number(arg("step", 2));
const rows = arg("rows", "14,20,26,32,40").split(",").map(Number);
const SEED = 78633191;
const dataDir = findNoitaDataDir();
const sharp = (await import("sharp")).default;
const segs = captureTilesources["regular-main-branch"].map((e) => ({ base: e.url.replace(/\.dzi$/, ""), fmt: JSON.parse(e.dziContent).Image.Format }));
const cache = path.join(repoRoot, "src/research/out/cache/tiles");
const capMask = async (seg, i, j) => {
  const buf = fs.readFileSync(path.join(cache, `${path.basename(seg.base)}-17-${i}_${j}.${seg.fmt}`));
  const raw = await sharp(buf).extract({ left: i * 512 > 0 ? 2 : 0, top: j * 512 > 0 ? 2 : 0, width: 512, height: 512 }).removeAlpha().raw().toBuffer();
  const m = new Uint8Array(512 * 512);
  for (let p = 0; p < m.length; p++) m[p] = raw[3 * p] + raw[3 * p + 1] + raw[3 * p + 2] > 60 ? 1 : 0;
  return m;
};
const genMask = (world, i, ty) => {
  const m = new Uint8Array(512 * 512);
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
    const c = worldColorComposedAt(world, -1, false, i * 512 + x, (ty + 48) * 512 + y);
    m[y * 512 + x] = c && c[0] + c[1] + c[2] > 60 ? 1 : 0;
  }
  return m;
};
const agree = (a, b) => { let n = 0; for (let p = 0; p < a.length; p++) if (a[p] === b[p]) n++; return n / a.length; };
// restricted to D = the px where capture(main) ≠ capture(pw): a model that ignores the parallel world scores ≈ 0 there
// by construction (it reproduces capture(main)); a right one scores high. Returns [hits, |D|].
const onD = (g, cm, cp) => { let h = 0, d = 0; for (let p = 0; p < g.length; p++) if (cm[p] !== cp[p]) { d++; if (g[p] === cp[p]) h++; } return [h, d]; };
const changed = (a, b) => { let n = 0; for (let p = 0; p < a.length; p++) if (a[p] !== b[p]) n++; return n; };

const pwSeg = segs[PW < 0 ? 1 : 2];
const tiles = []; for (const ty of rows) for (let i = 0; i < 70; i += step) tiles.push([i, ty]);
const cap = new Map();
for (const [i, ty] of tiles) { try { cap.set(`${i},${ty}`, { main: await capMask(segs[0], i, ty + 48), pw: await capMask(pwSeg, i, ty + 48) }); } catch { /* tile not cached: run the E0 script first */ } }
const res = new Map();
for (const w of [0, PW]) {
  const world = ensureWorld(SEED, dataDir, { cacheDir: GEN_CACHE_DIR, pw: w });
  await world.ready;
  for (const [i, ty] of tiles) {
    const c = cap.get(`${i},${ty}`); if (!c) continue;
    const g = genMask(world, i, ty);
    const r = res.get(`${i},${ty}`) ?? { i, ty, capDiff: 1 - agree(c.main, c.pw) };
    if (w !== 0 && !r.g0) continue;
    r[w === 0 ? "genMain" : "genPw"] = agree(g, c.pw);
    const [h, d] = onD(g, c.main, c.pw); r[w === 0 ? "hitMain" : "hitPw"] = h; r.D = d;
    if (w === 0) r.g0 = g; else r.changedByModel = changed(r.g0, g);
    if (w !== 0) delete r.g0;
    res.set(`${i},${ty}`, r);
  }
  console.error(`pw ${w} rendered`);
}
const out = [...res.values()];
const cfg = (await import("../../generator/lib/biomes.mjs")).loadBiomeConfig(dataDir);
for (const r of out) { const d = biomeAt(cfg, r.i, r.ty)?.biome; r.kind = !d ? "none" : d.templateFile ? "wang" : "other"; r.name = d?.name; }
const mean = (a) => (a.reduce((s, x) => s + x, 0) / (a.length || 1) * 100).toFixed(2);
for (const kind of ["wang", "other"]) for (const [lab, f] of [["all", () => true], ["capture(main)≠capture(pw) > 1%", (r) => r.capDiff > 0.01]]) {
  const s = out.filter((r) => r.kind === kind && f(r));
  console.log(`${kind.padEnd(5)} ${lab.padEnd(32)} n=${String(s.length).padStart(3)}  gen(pw)↔cap(pw) ${mean(s.map((r) => r.genPw))}%   gen(main)↔cap(pw) ${mean(s.map((r) => r.genMain))}%`);
}
for (const kind of ["wang", "other"]) {
  const s = out.filter((r) => r.kind === kind);
  const D = s.reduce((a, r) => a + r.D, 0), hp = s.reduce((a, r) => a + r.hitPw, 0), hm = s.reduce((a, r) => a + r.hitMain, 0), ch = s.reduce((a, r) => a + r.changedByModel, 0);
  console.log(`${kind.padEnd(5)} D=px where capture(main)≠capture(pw): ${D}   gen(pw) matches capture(pw) on ${(hp / D * 100).toFixed(1)}% of D   gen(main) on ${(hm / D * 100).toFixed(1)}%   px our pw-model changed vs main: ${ch}`);
}
fs.writeFileSync(path.join(repoRoot, `src/research/out/pw-gen-vs-capture-${PW}.json`), JSON.stringify(out));
