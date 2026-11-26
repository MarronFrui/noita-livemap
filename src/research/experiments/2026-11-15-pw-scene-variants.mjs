// DIRECT test of the shifted-RNG law on placed scenes. The wang spawn functions pick scene variants with position-seeded
// randoms; in the model of parallel world P the same call sites run at x + P·W. Where the model's pick differs from the main
// world's (same call position, different scene image), the capture of world P must agree better with the P-model's image
// than with the main model's. Score = solid/air agreement of each candidate image's mask with capture(P) over the image rect
// (image px with alpha ≥ 128; solid = non-black colour). METER-CLASS: E1 (a count law over variant decisions: P-model wins /
// main-model wins / tie; null hypothesis "the shift is not real" = 50/50). Needs the capture tiles cached by
// 2026-11-15-parallel-world-capture.mjs (window cols 29..47 × rows 11..19, west + east).
// Usage: node …/2026-11-15-pw-scene-variants.mjs --pw -1
import fs from "node:fs";
import path from "node:path";
import { repoRoot, findNoitaDataDir } from "../../generator/lib/paths.mjs";
import { captureTilesources } from "../lib/capture-sources.mjs";
import { ensureWorld } from "../../generator/lib/world-gen.mjs";
import { readPng } from "../../generator/lib/images.mjs";
import { GEN_CACHE_DIR } from "../../generator/server/gen-cache.mjs";
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i !== -1 ? process.argv[i + 1] : d; };
const PW = Number(arg("pw", -1)), SEED = 78633191, dataDir = findNoitaDataDir();
const sharp = (await import("sharp")).default;
const segs = captureTilesources["regular-main-branch"].map((e) => ({ base: e.url.replace(/\.dzi$/, ""), fmt: JSON.parse(e.dziContent).Image.Format }));
// --control 1: score against capture(MAIN) instead — the main model must win there if the instrument works at all
const CONTROL = arg("control", "0") === "1";
const seg = CONTROL ? segs[0] : segs[PW < 0 ? 1 : 2];
const cache = path.join(repoRoot, "src/research/out/cache/tiles");
const tiles = new Map();
async function capPx(i, ty) { // capture(P) mask tile for biome col i, row ty (or null)
  const k = `${i},${ty}`; if (tiles.has(k)) return tiles.get(k);
  let m = null;
  try {
    const raw = await sharp(fs.readFileSync(path.join(cache, `${path.basename(seg.base)}-17-${i}_${ty + 48}.${seg.fmt}`))).extract({ left: i * 512 > 0 ? 2 : 0, top: 2, width: 512, height: 512 }).removeAlpha().raw().toBuffer();
    m = new Uint8Array(512 * 512); for (let p = 0; p < m.length; p++) m[p] = raw[3 * p] + raw[3 * p + 1] + raw[3 * p + 2] > 60 ? 1 : 0;
  } catch { /* not cached */ }
  tiles.set(k, m); return m;
}
const build = async (pw) => { const w = ensureWorld(SEED, dataDir, { cacheDir: GEN_CACHE_DIR, pw }); await w.ready; return w; };
const scenesOf = (w) => { const m = new Map(); for (const a of w.wangSceneLog ?? []) for (const s of a.scenes ?? []) if (s.mat) m.set(`${s.x},${s.y}`, s); return m; };
const w0 = await build(0), wp = await build(PW);
const s0 = scenesOf(w0), sp = scenesOf(wp);
const img = new Map();
const maskOf = (rel) => { if (!img.has(rel)) { let r = null; try { const p = readPng(path.join(dataDir, rel.replace(/^data\//, ""))); r = p; } catch { /* missing */ } img.set(rel, r); } return img.get(rel); };
let changed = 0, usable = 0, pWins = 0, mWins = 0, ties = 0, onlyOne = 0; const rows = [];
const all = new Set([...s0.keys(), ...sp.keys()]);
for (const k of all) {
  const a = s0.get(k), b = sp.get(k);
  if (!a || !b) { onlyOne++; continue; }
  if (a.mat === b.mat) continue;
  changed++;
  const ia = maskOf(a.mat), ib = maskOf(b.mat); if (!ia || !ib) continue;
  // score over the union rect, in generator frame (world px); tile = (floor(x/512)+35, floor(y/512)+14)
  const x0 = Math.min(a.x, b.x), y0 = Math.min(a.y, b.y), x1 = Math.max(a.x + ia.width, b.x + ib.width), y1 = Math.max(a.y + ib.height, b.y + ia.height);
  const sol = (im, s, X, Y) => { const x = X - s.x, y = Y - s.y; if (x < 0 || y < 0 || x >= im.width || y >= im.height) return -1; const q = 4 * (y * im.width + x); if (im.data[q + 3] < 128) return -1; return im.data[q] + im.data[q + 1] + im.data[q + 2] > 0 ? 1 : 0; };
  let sa = 0, sb = 0, n = 0, missing = false;
  for (let Y = y0; Y < y1 && !missing; Y++) for (let X = x0; X < x1; X++) {
    const va = sol(ia, a, X, Y), vb = sol(ib, b, X, Y);
    if (va === vb) continue; // identical verdict (or both absent): no information
    const ti = Math.floor(X / 512) + 35, tt = Math.floor(Y / 512) + 14;
    const cm = await capPx(ti, tt); if (!cm) { missing = true; break; }
    const c = cm[(((Y % 512) + 512) % 512) * 512 + (((X % 512) + 512) % 512)];
    if (va >= 0 && va === c) sa++; if (vb >= 0 && vb === c) sb++; n++;
  }
  if (missing || n < 50) continue;
  usable++;
  if (sb > sa) pWins++; else if (sa > sb) mWins++; else ties++;
  rows.push({ at: k, main: a.mat.split("/").pop(), pw: b.mat.split("/").pop(), main_score: sa, pw_score: sb, n });
}
console.log(CONTROL ? "CONTROL (capture = main world)" : "");
console.log(`pw ${PW}: scene call sites in both models ${all.size - onlyOne}, only in one ${onlyOne}; variant CHANGED by the shift: ${changed}; with capture coverage + ≥50 informative px: ${usable}`);
console.log(`capture(P) agrees better with the P-model's image: ${pWins}   with the MAIN model's: ${mWins}   tie: ${ties}   (null "shift not real" = equal)`);
console.log(rows.slice(0, 15).map((r) => JSON.stringify(r)).join("\n"));
