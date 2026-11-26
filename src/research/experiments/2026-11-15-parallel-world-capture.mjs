// EVIDENCE for the parallel-world claim "same terrain, differently-seeded spawns": the hosted capture of seed 78633191
// has three segments (left / middle / right = west PW / main / east PW, TopLeft x −53760 / −17920 / +17920 = one
// 35,840-px world apart), tile i_j of each = the SAME biome-map column i, so the three tiles are directly comparable
// pixel-for-pixel. METER-CLASS: E0 (capture pixel identity — no generator involved).
// Usage: node …/2026-11-15-parallel-world-capture.mjs [--cols 0..69 step] [--rows 14,20,26,32,40] [--out src/research/out/pw-capture.json]
import fs from "node:fs";
import path from "node:path";
import { repoRoot } from "../../generator/lib/paths.mjs";
import { captureTilesources } from "../lib/capture-sources.mjs";

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i !== -1 ? process.argv[i + 1] : d; };
const step = Number(arg("step", 2));
const rows = arg("rows", "14,20,26,32,40").split(",").map(Number);
const cmin = Number(arg("cmin", 0)), cmax = Number(arg("cmax", 69));
const cols = []; for (let i = cmin; i <= cmax; i += step) cols.push(i);
const segs = captureTilesources["regular-main-branch"].map((e) => ({ base: e.url.replace(/\.dzi$/, ""), fmt: JSON.parse(e.dziContent).Image.Format }));
const names = ["main", "west", "east"];
const cache = path.join(repoRoot, "src/research/out/cache/tiles"); fs.mkdirSync(cache, { recursive: true });
const sharp = (await import("sharp")).default;

async function chunk(seg, i, j) {
  const f = path.join(cache, `${path.basename(seg.base)}-17-${i}_${j}.${seg.fmt}`);
  let buf;
  if (fs.existsSync(f)) buf = fs.readFileSync(f);
  else {
    const res = await fetch(`${seg.base}_files/17/${i}_${j}.${seg.fmt}`);
    if (!res.ok) return null;
    buf = Buffer.from(await res.arrayBuffer()); fs.writeFileSync(f, buf);
  }
  const left = i * 512 > 0 ? 2 : 0, top = j * 512 > 0 ? 2 : 0;
  return sharp(buf).extract({ left, top, width: 512, height: 512 }).removeAlpha().raw().toBuffer();
}
const jobs = []; for (const ty of rows) for (const i of cols) jobs.push([i, ty]);
const out = []; let k = 0;
await Promise.all(Array.from({ length: 8 }, async () => {
  while (k < jobs.length) {
    const [i, ty] = jobs[k++];
    const t = await Promise.all(segs.map((s) => chunk(s, i, ty + 48)));
    if (t.some((x) => !x)) continue;
    const diff = (a, b) => { let n = 0, dark = 0; for (let p = 0; p < a.length; p += 3) { if (a[p] !== b[p] || a[p + 1] !== b[p + 1] || a[p + 2] !== b[p + 2]) n++; } return n; };
    // solid-mask difference: a px is "air" iff black-ish (the capture paints backgrounds, so this is a lower bound on shape change)
    const lum = (b, p) => b[p] + b[p + 1] + b[p + 2];
    const maskDiff = (a, b) => { let n = 0; for (let p = 0; p < a.length; p += 3) if ((lum(a, p) > 60) !== (lum(b, p) > 60)) n++; return n; };
    out.push({ i, ty, mainWest: diff(t[0], t[1]), mainEast: diff(t[0], t[2]), westEast: diff(t[1], t[2]), maskMainWest: maskDiff(t[0], t[1]), maskMainEast: maskDiff(t[0], t[2]) });
  }
}));
out.sort((a, b) => a.ty - b.ty || a.i - b.i);
const P = 512 * 512;
const bucket = (v) => (v === 0 ? "identical" : v / P < 0.01 ? "<1%" : v / P < 0.1 ? "1-10%" : v / P < 0.5 ? "10-50%" : ">=50%");
const hist = {};
for (const r of out) for (const f of ["mainWest", "mainEast", "westEast"]) { hist[f] ??= {}; const b = bucket(r[f]); hist[f][b] = (hist[f][b] ?? 0) + 1; }
console.log(`${out.length} tiles compared (cols step ${step}, biome rows ${rows})`);
console.log("pixel-difference histogram per pair (share of 512x512 px):", JSON.stringify(hist, null, 1));
const sh = (f) => (out.reduce((s, r) => s + r[f], 0) / (out.length * P) * 100).toFixed(2) + "%";
console.log("mean differing px:", { mainWest: sh("mainWest"), mainEast: sh("mainEast"), westEast: sh("westEast"), maskMainWest: sh("maskMainWest"), maskMainEast: sh("maskMainEast") });
const o = arg("out", "src/research/out/pw-capture.json"); fs.writeFileSync(path.join(repoRoot, o), JSON.stringify(out));
