// Structural test (E1) of the kind-2 smooth gate with the REAL plane: grey placeholder cells carry their luminance (field), black = 0, coloured material = 1;
// solid iff smoothstep-bilinear(plane at the warp-displaced point; flip FLIP) > 0.5. Compared with the HARD cell (lum > 0.5 / coloured) by edge precision / recall
// against capture strong-gradient px (L1 step >= 100), tolerance 2 px, over a registration scan (DX, DY added to the warp input, display px).
// PREDICTION: the smooth law's precision beats HARD's at its best registration; FALSIFIED if it does not. Usage: node … <tileStep> <dxlist> <dylist>
import fs from "node:fs"; import path from "node:path";
import { repoRoot, findNoitaDataDir } from "../../generator/lib/paths.mjs";
import { captureTilesources } from "../lib/capture-sources.mjs";
import { ensureWorld, binSampleAt, rawAreaMap } from "../../generator/lib/world-gen.mjs";
import { loadMaterials } from "../../generator/lib/colorize.mjs";
import { loadBiomeConfig, biomeAt } from "../../generator/lib/biomes.mjs";
import { simplex2d, latticeGrad2d, latticeVal2d } from "../../generator/lib/noise-proto.mjs";
import { GEN_CACHE_DIR } from "../../generator/server/gen-cache.mjs";
const FLIP = Number(process.env.FLIP ?? 1), T = 100, step = Number(process.argv[2] ?? 2);
const dxs = (process.argv[3] ?? "0").split(",").map(Number), dys = (process.argv[4] ?? "0").split(",").map(Number);
const dataDir = findNoitaDataDir(); const sharp = (await import("sharp")).default;
const segs = captureTilesources["regular-main-branch"].map((e) => ({ base: e.url.replace(/\.dzi$/, ""), fmt: JSON.parse(e.dziContent).Image.Format }));
const cache = path.join(repoRoot, "src/research/out/cache/tiles");
const capRgb = async (seg, i, j) => sharp(fs.readFileSync(path.join(cache, `${path.basename(seg.base)}-17-${i}_${j}.${seg.fmt}`))).extract({ left: i * 512 > 0 ? 2 : 0, top: j * 512 > 0 ? 2 : 0, width: 512, height: 512 }).removeAlpha().raw().toBuffer();
const win = JSON.parse(fs.readFileSync(path.join(repoRoot, "src/research/out/pw-capture-win.json"))); const cfg = loadBiomeConfig(dataDir);
const world = ensureWorld(78633191, dataDir, { cacheDir: GEN_CACHE_DIR }); await world.ready;
const warp = (xin, yin) => { const nx = 0.45 * simplex2d(xin * 0.13715, yin * 0.13717) + 0.1, L = latticeGrad2d(yin / 9, xin / 9), m = latticeVal2d(xin / 9, yin / 9), wgt = (1 - nx) * 0.33 + 0.111;
  return [(xin + 0.5) * 0.1 + FLIP * nx * m, (yin + 0.5) * 0.1 + FLIP * wgt * L]; };
const mats = loadMaterials(dataDir);
const sm = (f) => (3 - 2 * f) * f * f;
// the plane = BitmapNoise::LoadFromImageData (0x8f9ab0, this session): black / alpha-0 skipped (0.0); a colour the cell factory knows → -1.0 for air (id 1),
// +1.0 otherwise; an unknown colour (the grey placeholder ramp) → (G + 2B) / 765 (grey: its value).
const val = (m, a, cx, cy) => { const ax = cx - Math.trunc(a.area.x1 * 51.2), ay = cy - Math.trunc(a.area.y1 * 51.2); if (ax < 0 || ay < 0 || ax >= m.w || ay >= m.h) return 0; const p = 3 * (ay * m.w + ax), r = m.rgb[p], g = m.rgb[p + 1], b = m.rgb[p + 2];
  if (r + g + b === 0) return 0; const n = mats.get(((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")); if (n) return n === "air" ? -1 : 1; return (g + 2 * b) / 765; };
const dil = (e, R) => { const o = new Uint8Array(512 * 512); for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) if (e[y * 512 + x]) for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < 512 && Y < 512) o[Y * 512 + X] = 1; } return o; };
const tiles = win.filter((r) => biomeAt(cfg, r.i, r.ty)?.biome?.templateFile && (r.i + r.ty) % step === 0);
const data = [];
for (const { i, ty } of tiles) {
  let cap; try { cap = await capRgb(segs[0], i, ty + 48); } catch { continue; }
  const edge = new Uint8Array(512 * 512);
  for (let y = 0; y < 511; y++) for (let x = 0; x < 511; x++) { const o = 3 * (y * 512 + x), r = 3 * (y * 512 + x + 1), d = 3 * ((y + 1) * 512 + x);
    if (Math.abs(cap[o] - cap[r]) + Math.abs(cap[o + 1] - cap[r + 1]) + Math.abs(cap[o + 2] - cap[r + 2]) >= T || Math.abs(cap[o] - cap[d]) + Math.abs(cap[o + 1] - cap[d + 1]) + Math.abs(cap[o + 2] - cap[d + 2]) >= T) edge[y * 512 + x] = 1; }
  const ar = new Array(512 * 512).fill(null);
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) { const wx = i * 512 + x, wy = (ty + 48) * 512 + y, gx = wx + 11, gy = wy + 12;
    const { idx } = binSampleAt(world, wx, wy, Math.floor(gx / 512), Math.floor(gy / 512), gx, gy); if (idx < 0) continue; const a = world.areas[idx]; if (!a?.area) continue; const m = rawAreaMap(world, a); if (m) ar[y * 512 + x] = [a, m]; }
  data.push({ i, ty, edge, capD: dil(edge, 2), ar });
}
const predict = (d, mode, DX, DY) => { const s = new Int8Array(512 * 512).fill(-1);
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) { const e = d.ar[y * 512 + x]; if (!e) continue; const [a, m] = e, wx = d.i * 512 + x, wy = (d.ty + 48) * 512 + y;
    if (mode === "hard") { s[y * 512 + x] = val(m, a, Math.floor((wx + 5.5) / 10), Math.floor((wy - 24576 + 5.5) / 10)) > 0.5 ? 1 : 0; continue; }
    const [o0, o1] = warp(wx + DX, wy - 24576 + DY), f0 = Math.floor(o0), f1 = Math.floor(o1), u = sm(o0 - f0), v = sm(o1 - f1);
    s[y * 512 + x] = ((val(m, a, f0, f1) * (1 - u) + val(m, a, f0 + 1, f1) * u) * (1 - v) + (val(m, a, f0, f1 + 1) * (1 - u) + val(m, a, f0 + 1, f1 + 1) * u) * v) > 0.5 ? 1 : 0; }
  return s; };
const score = (mode, DX, DY) => { let tp = 0, p = 0, rtp = 0, cap = 0;
  for (const d of data) { const s = predict(d, mode, DX, DY), pe = new Uint8Array(512 * 512);
    for (let y = 0; y < 511; y++) for (let x = 0; x < 511; x++) { const v = s[y * 512 + x]; if (v < 0) continue; const r = s[y * 512 + x + 1], dn = s[(y + 1) * 512 + x]; if ((r >= 0 && r !== v) || (dn >= 0 && dn !== v)) pe[y * 512 + x] = 1; }
    const peD = dil(pe, 2); for (let q = 0; q < pe.length; q++) { if (pe[q]) { p++; if (d.capD[q]) tp++; } if (d.edge[q]) { cap++; if (peD[q]) rtp++; } } }
  const pr = tp / p, rc = rtp / cap; return `precision ${(pr * 100).toFixed(1)}% recall ${(rc * 100).toFixed(1)}% F1 ${(2 * pr * rc / (pr + rc) * 100).toFixed(1)}% (pred ${p})`; };
console.log(`n=${data.length} HARD ${score("hard")}`);
for (const DY of dys) for (const DX of dxs) console.log(`FLIP=${FLIP} DX ${String(DX).padStart(3)} DY ${String(DY).padStart(3)} SMOOTH ${score("smooth", DX, DY)}`);
