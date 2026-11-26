// generator/lib/png-decode.mjs (the browser-safe, pure-JS PNG decoder) must equal pngjs's `PNG.sync.read` BYTE FOR BYTE — on
// synthetic PNGs covering every colour type × bit depth × interlace × tRNS variant, on mutated / truncated files (both must
// throw, or both decode the same), and on every .png of the committed game-data pack.
//
// pngjs's ENCODER only writes colour types 0/2/4/6 at 8/16 bit, never interlaced, never palette: the matrix below is built by
// `buildPng` (a tiny independent PNG writer: all 5 filters, Adam7, sub-byte packing, PLTE / tRNS / gAMA / split IDAT).
import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { PNG } from "pngjs";
import { zlibSync } from "fflate";
import { decodePng, readPngSize } from "../../../generator/lib/png-decode.mjs";
import { readPackFile } from "../../../generator/tools/data-pack.mjs";
import { repoRoot } from "../../../generator/lib/paths.mjs";

// ---------------------------------------------------------------- a minimal PNG writer (the test's own, not the decoder's)
const CRC_T = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (u8) => { let c = 0xffffffff; for (const b of u8) c = CRC_T[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const be32 = (n) => Uint8Array.of(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const be16 = (n) => Uint8Array.of((n >> 8) & 255, n & 255);
const cat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const chunk = (type, data = new Uint8Array(0)) => { const td = cat(ascii(type), data); return cat(be32(data.length), td, be32(crc32(td))); };
const SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const BPP = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
// Adam7 by DEFINITION (the pixel lattice of each pass), independent of the decoder's pass arithmetic
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

function mulberry32(a) {
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function packRow(vals, depth) {
  if (depth === 8) return Uint8Array.from(vals);
  if (depth === 16) { const o = new Uint8Array(vals.length * 2); vals.forEach((v, i) => { o[2 * i] = v >> 8; o[2 * i + 1] = v & 255; }); return o; }
  const o = new Uint8Array(Math.ceil((vals.length * depth) / 8)); // MSB first, the row padded to a byte
  vals.forEach((v, i) => { const bit = i * depth; o[bit >> 3] |= v << (8 - depth - (bit & 7)); });
  return o;
}
const paethRef = (a, b, c) => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
function filterRow(ft, cur, prev, xc) {
  const out = new Uint8Array(cur.length);
  for (let x = 0; x < cur.length; x++) {
    const a = x >= xc ? cur[x - xc] : 0, b = prev[x], c = x >= xc ? prev[x - xc] : 0;
    const pred = ft === 0 ? 0 : ft === 1 ? a : ft === 2 ? b : ft === 3 ? (a + b) >> 1 : paethRef(a, b, c);
    out[x] = (cur[x] - pred) & 255;
  }
  return out;
}

// S[y][x] = the samples of pixel (x, y) (palette: [index]). -> the PNG bytes.
// opts: depth, ct, interlace, palette ([[r,g,b],…]), trns (Uint8Array chunk data), gama, split (IDAT chunk count), emptyIdat (a
// zero-length IDAT in the middle), filter (number: forced filter type, else a rotating mix), mutate(inflated) -> inflated,
// before/after (extra [type, data] chunks before the first / after the last IDAT), noIend, zlevel
function buildPng(w, h, S, o) {
  const { depth, ct, interlace = false } = o;
  const bpp = BPP[ct];
  const xc = depth < 8 ? 1 : (bpp * depth) / 8;
  const rowsOf = (x0, y0, dx, dy) => { const rows = []; for (let y = y0; y < h; y += dy) { const r = []; for (let x = x0; x < w; x += dx) r.push(...S[y][x]); if (r.length) rows.push(r); } return rows; };
  const passes = interlace ? ADAM7.map(([x0, y0, dx, dy]) => rowsOf(x0, y0, dx, dy)).filter((r) => r.length) : [rowsOf(0, 0, 1, 1)];
  const parts = [];
  let fi = 0;
  for (const rows of passes) {
    let prev = null;
    for (const vals of rows) {
      const cur = packRow(vals, depth);
      const ft = o.filter ?? (fi * 3 + (interlace ? 1 : 0)) % 5;
      parts.push(Uint8Array.of(ft), filterRow(ft, cur, prev ?? new Uint8Array(cur.length), xc));
      prev = cur;
      fi++;
    }
  }
  let inflated = cat(...parts);
  if (o.mutate) inflated = o.mutate(inflated);
  const z = zlibSync(inflated, { level: o.zlevel ?? 6 });
  const split = o.split ?? 1;
  const idats = [];
  for (let i = 0; i < split; i++) idats.push(chunk("IDAT", z.subarray(Math.floor((z.length * i) / split), Math.floor((z.length * (i + 1)) / split))));
  if (o.emptyIdat) idats.splice(1, 0, chunk("IDAT"));
  return cat(
    SIGNATURE,
    chunk("IHDR", cat(be32(w), be32(h), Uint8Array.of(depth, ct, 0, 0, interlace ? 1 : 0))),
    ...(o.gama != null ? [chunk("gAMA", be32(o.gama))] : []),
    ...(o.palette ? [chunk("PLTE", Uint8Array.from(o.palette.flat()))] : []),
    ...(o.trns ? [chunk("tRNS", o.trns)] : []),
    ...(o.before ?? []).map(([t, d]) => chunk(t, d)),
    ...idats,
    ...(o.after ?? []).map(([t, d]) => chunk(t, d)),
    ...(o.noIend ? [] : [chunk("IEND")]),
  );
}

// samples biased to the edge values (0, 1, max-1, max, mid) and with repeated pixels (so a tRNS colour key really hits)
function makeSamples(w, h, ct, depth, seed, maxVal = 2 ** depth - 1) {
  const rng = mulberry32(seed);
  const bpp = BPP[ct];
  const specials = [...new Set([0, maxVal, 1, maxVal - 1, maxVal >> 1, (maxVal >> 1) + 1].filter((v) => v >= 0 && v <= maxVal))];
  const S = [];
  for (let y = 0; y < h; y++) {
    S.push([]);
    for (let x = 0; x < w; x++) {
      const px = [];
      for (let c = 0; c < bpp; c++) px.push(rng() < 0.55 ? specials[Math.floor(rng() * specials.length)] : Math.floor(rng() * (maxVal + 1)));
      S[y].push(px);
    }
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((x + y) % 4 === 0) S[y][x] = S[0][0].slice();
  return S;
}
const makePalette = (n, seed) => { const rng = mulberry32(seed); return Array.from({ length: n }, () => [0, 1, 2].map(() => Math.floor(rng() * 256))); };

// ---------------------------------------------------------------- the oracle comparison
const asBuf = (u8) => Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength);
const tryRef = (bytes) => { try { return { png: PNG.sync.read(Buffer.from(bytes)) }; } catch (error) { return { error }; } };
const tryMine = (bytes) => { try { return { png: decodePng(bytes) }; } catch (error) { return { error }; } };
const fields = ({ data, ...rest }) => rest; // every pngjs result field except the pixels

// pngjs's verdict is the oracle: it throws -> decodePng throws; it decodes -> same fields, same RGBA bytes.
function assertSame(bytes, label) {
  const ref = tryRef(bytes), mine = tryMine(bytes);
  if (ref.error) {
    expect(mine.error, `${label}: pngjs threw "${ref.error.message}", decodePng returned an image`).toBeInstanceOf(Error);
    return false;
  }
  expect(mine.error?.message, `${label}: decodePng threw but pngjs decoded`).toBeUndefined();
  expect(fields(mine.png), label).toEqual(fields(ref.png));
  const refData = ref.png.data instanceof Uint8Array ? ref.png.data : Uint8Array.from(ref.png.data); // pngjs keeps a Uint16Array for the (invalid) 16-bit palette
  expect(mine.png.data.length, `${label}: data length`).toBe(refData.length);
  expect(mine.png.data.length).toBe(mine.png.width * mine.png.height * 4);
  expect(Buffer.compare(asBuf(mine.png.data), asBuf(refData)), `${label}: RGBA bytes differ`).toBe(0);
  return true;
}

const SIZES = [[1, 1], [3, 5], [17, 1], [1, 9], [8, 8], [9, 7], [16, 3], [33, 10]];
const COMBOS = [[0, [1, 2, 4, 8, 16]], [2, [8, 16]], [3, [1, 2, 4, 8]], [4, [8, 16]], [6, [8, 16]]];

// the tRNS variants of one (colour type, depth): [name, opts]
function variants(ct, depth, S, seed) {
  const rng = mulberry32(seed ^ 0x5bd1e995);
  const px0 = S[0][0];
  if (ct === 0) return [["plain", {}], ["key-hit", { trns: be16(px0[0]) }], ["key-miss", { trns: be16(depth === 16 ? 0xfffe : 0xffff) }], ["key-zero", { trns: be16(0) }]];
  if (ct === 2) return [["plain", {}], ["key-hit", { trns: cat(be16(px0[0]), be16(px0[1]), be16(px0[2])) }], ["key-partial", { trns: cat(be16(px0[0]), be16(px0[1]), be16((px0[2] + 1) & 0xffff)) }]];
  if (ct === 3) {
    const n = depth === 8 ? 200 : 2 ** depth;
    const alphas = Array.from({ length: n }, () => Math.floor(rng() * 256));
    return [["plain", {}], ["trns-full", { trns: Uint8Array.from(alphas) }], ["trns-partial", { trns: Uint8Array.from(alphas.slice(0, Math.max(1, n >> 1))) }], ["trns-empty", { trns: new Uint8Array(0) }]];
  }
  return [["plain", {}], ["trns-ignored", { trns: Uint8Array.from({ length: ct === 4 ? 2 : 6 }, () => Math.floor(rng() * 256)) }]]; // tRNS on a colour type that has alpha: pngjs ignores it (but flips `alpha`)
}

// ---------------------------------------------------------------- the real thing (FIRST: the timing below is then measured on a cold, unpolluted JIT — the
// synthetic cases after it make every decoder loop see every colour type / depth)
const PACK = path.join(repoRoot, "public/game-data/noita-data.pack");
describe.skipIf(!fs.existsSync(PACK))("every .png of the committed game-data pack", () => {
  test("decodePng == pngjs on all of them (byte for byte; the same ones throw); prints the formats and the speed", () => {
    const { files } = readPackFile(PACK);
    const pngs = [...files].filter(([p]) => /\.png$/i.test(p));
    expect(pngs.length).toBeGreaterThan(1000);
    let msMine = 0, msRef = 0, bytesIn = 0, pixels = 0;
    const formats = {}, thrown = [];
    for (const [p, b] of pngs) {
      const buf = Buffer.from(b.buffer, b.byteOffset, b.byteLength);
      let t = performance.now();
      const mine = tryMine(b);
      msMine += performance.now() - t;
      t = performance.now();
      const ref = tryRef(buf);
      msRef += performance.now() - t;
      expect(!!mine.error, `${p}: decodePng ${mine.error ? "threw " + mine.error.message : "decoded"}, pngjs ${ref.error ? "threw " + ref.error.message : "decoded"}`).toBe(!!ref.error);
      if (ref.error) { thrown.push(p); continue; }
      const m = mine.png, r = ref.png;
      expect(fields(m), p).toEqual(fields(r));
      expect(Buffer.compare(asBuf(m.data), r.data), `${p}: RGBA bytes differ`).toBe(0);
      expect(readPngSize(b), p).toEqual({ width: r.width, height: r.height });
      const key = `colorType ${m.colorType}, ${m.depth}-bit, ${m.interlace ? "Adam7" : "not interlaced"}${m.transColor ? ", tRNS colour key" : m.colorType === 3 && m.alpha ? ", tRNS palette alphas" : ""}`;
      formats[key] = (formats[key] ?? 0) + 1;
      bytesIn += b.length;
      pixels += m.width * m.height;
    }
    console.log(`[png-decode] ${pngs.length} PNG entries (${thrown.length} unreadable by both: ${thrown.join(", ") || "none"}); ${(bytesIn / 1e6).toFixed(1)} MB compressed, ${(pixels / 1e6).toFixed(1)} Mpx`);
    console.log(`[png-decode] formats: ${JSON.stringify(formats, null, 1)}`);
    console.log(`[png-decode] decode time over the pack: decodePng ${msMine.toFixed(0)} ms vs pngjs ${msRef.toFixed(0)} ms (${(msRef / msMine).toFixed(2)}x)`);
    expect(Object.keys(formats).length).toBeGreaterThan(0);
  }, 180_000);
});

describe("decodePng == pngjs PNG.sync.read — synthetic matrix", () => {
  for (const [ct, depths] of COMBOS) {
    test(`colour type ${ct}: bit depths ${depths.join("/")} × plain|Adam7 × ${SIZES.length} sizes × tRNS variants`, () => {
      let n = 0;
      for (const depth of depths) {
        for (const interlace of [false, true]) {
          for (const [w, h] of SIZES) {
            const seed = ct * 1000 + depth * 31 + w * 7 + h + (interlace ? 99991 : 0);
            const palette = ct === 3 ? makePalette(depth === 8 ? 200 : 2 ** depth, seed) : undefined;
            const S = makeSamples(w, h, ct, depth, seed, ct === 3 ? palette.length - 1 : 2 ** depth - 1);
            for (const [name, v] of variants(ct, depth, S, seed)) {
              const extra = n % 3 === 0 ? { gama: 45455, before: [["tEXt", ascii("Comment\0hello")]] } : n % 3 === 1 ? { split: 3, emptyIdat: true } : { split: 2 };
              const bytes = buildPng(w, h, S, { depth, ct, interlace, palette, ...v, ...extra });
              assertSame(bytes, `ct${ct}/d${depth}/${interlace ? "adam7" : "plain"}/${w}x${h}/${name}`);
              n++;
            }
          }
        }
      }
      expect(n).toBeGreaterThan(50);
    });
  }

  test("every filter type, forced, on every pixel width (bpp 1..8 bytes), plain and Adam7", () => {
    for (const [ct, depth] of [[0, 8], [0, 16], [2, 8], [2, 16], [4, 8], [6, 8], [6, 16], [0, 4], [3, 2]]) {
      for (const filter of [0, 1, 2, 3, 4]) {
        for (const interlace of [false, true]) {
          const w = 21, h = 13, seed = ct * 100 + depth + filter;
          const palette = ct === 3 ? makePalette(4, seed) : undefined;
          const S = makeSamples(w, h, ct, depth, seed, ct === 3 ? 3 : 2 ** depth - 1);
          assertSame(buildPng(w, h, S, { depth, ct, interlace, palette, filter }), `filter ${filter}/ct${ct}/d${depth}/${interlace}`);
        }
      }
    }
  });

  test("odd sizes 1..20 × 1..20: an Adam7 PNG decodes to the same pixels as the plain one (and both equal pngjs)", () => {
    for (let w = 1; w <= 20; w++) {
      for (let h = 1; h <= 20; h += (w % 3) + 1) {
        const S = makeSamples(w, h, 6, 8, w * 100 + h);
        const plain = buildPng(w, h, S, { depth: 8, ct: 6 }), adam = buildPng(w, h, S, { depth: 8, ct: 6, interlace: true });
        assertSame(plain, `plain ${w}x${h}`);
        assertSame(adam, `adam7 ${w}x${h}`);
        expect(Buffer.compare(asBuf(decodePng(adam).data), asBuf(decodePng(plain).data)), `${w}x${h}`).toBe(0);
        // the RGBA of the plain file IS the sample grid (colour type 6, 8 bit: nothing is converted)
        const d = decodePng(plain).data;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) expect([...d.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)]).toEqual(S[y][x]);
      }
    }
  });

  test("colour type / bit depth combinations the spec forbids but pngjs decodes (the generic sample path)", () => {
    for (const [ct, depth] of [[2, 1], [2, 2], [2, 4], [4, 1], [4, 2], [4, 4], [6, 1], [6, 2], [6, 4], [3, 16]]) {
      for (const interlace of [false, true]) {
        for (const [w, h] of [[1, 1], [5, 3], [9, 4]]) {
          const palette = ct === 3 ? makePalette(5, w + h) : undefined;
          const S = makeSamples(w, h, ct, depth, ct * 17 + depth + w, ct === 3 ? 4 : 2 ** depth - 1);
          assertSame(buildPng(w, h, S, { depth, ct, interlace, palette, split: 2 }), `odd combo ct${ct}/d${depth}/${interlace}/${w}x${h}`);
        }
      }
    }
  });

  test("files written by pngjs's own encoder (colour types 0/2/4/6 × 8/16 bit × every filter strategy × sizes)", () => {
    const rng = mulberry32(7);
    let n = 0;
    for (const colorType of [0, 2, 4, 6]) {
      for (const bitDepth of [8, 16]) {
        for (const filterType of [-1, 0, 1, 2, 3, 4]) {
          for (const [w, h] of [...SIZES, [64, 48]]) {
            const png = new PNG({ width: w, height: h });
            for (let i = 0; i < png.data.length; i++) png.data[i] = rng() < 0.3 ? (rng() < 0.5 ? 0 : 255) : Math.floor(rng() * 256);
            const bytes = PNG.sync.write(png, { colorType, inputColorType: 6, inputHasAlpha: true, bitDepth, filterType, deflateLevel: 1 + (n % 9) });
            assertSame(bytes, `pngjs-written ct${colorType}/d${bitDepth}/f${filterType}/${w}x${h}`);
            if (colorType === 6 && bitDepth === 8) expect(Buffer.compare(asBuf(decodePng(bytes).data), png.data), "ct6/8-bit round trip").toBe(0);
            n++;
          }
        }
      }
    }
    expect(n).toBe(4 * 2 * 6 * (SIZES.length + 1));
  });
});

describe("what pngjs's normalisation does (independent of pngjs: the expected bytes are computed here)", () => {
  test("16-bit and sub-byte samples are ROUNDED to 8 bit (round(v*255/max)), over every possible value", () => {
    const round = (v, max) => Math.floor((v * 510 + max) / (2 * max)); // floor(v*255/max + 1/2) in integers
    const S16 = Array.from({ length: 256 }, (_, y) => Array.from({ length: 256 }, (_, x) => [y * 256 + x]));
    const d16 = decodePng(buildPng(256, 256, S16, { depth: 16, ct: 0, interlace: true })).data;
    for (let v = 0; v < 65536; v++) expect([d16[v * 4], d16[v * 4 + 1], d16[v * 4 + 2], d16[v * 4 + 3]]).toEqual([round(v, 65535), round(v, 65535), round(v, 65535), 255]);
    for (const depth of [1, 2, 4]) {
      const max = 2 ** depth - 1;
      const d = decodePng(buildPng(max + 1, 1, [Array.from({ length: max + 1 }, (_, v) => [v])], { depth, ct: 0 })).data;
      for (let v = 0; v <= max; v++) expect(d[v * 4]).toBe(Math.round((v * 255) / max));
    }
  });

  test("gray+alpha and RGBA 16-bit scale every channel; RGB / gray get alpha 255", () => {
    const d = decodePng(buildPng(2, 1, [[[0xffff, 0x8000], [0x0101, 0x00ff]]], { depth: 16, ct: 4 })).data;
    expect([...d]).toEqual([255, 255, 255, 128, 1, 1, 1, 1]);
    const rgb = decodePng(buildPng(1, 1, [[[10, 20, 30]]], { depth: 8, ct: 2 })).data;
    expect([...rgb]).toEqual([10, 20, 30, 255]);
  });

  test("palette: PLTE entries, tRNS alphas for the first entries only, never rescaled; an index past the palette throws", () => {
    const palette = [[10, 20, 30], [40, 50, 60], [70, 80, 90], [1, 2, 3]];
    const S = [[[0], [1], [2], [3]]];
    const d = decodePng(buildPng(4, 1, S, { depth: 2, ct: 3, palette, trns: Uint8Array.of(0, 100) })).data;
    expect([...d]).toEqual([10, 20, 30, 0, 40, 50, 60, 100, 70, 80, 90, 255, 1, 2, 3, 255]);
    expect(() => decodePng(buildPng(4, 1, S, { depth: 2, ct: 3, palette: palette.slice(0, 3) }))).toThrow(/index 3 not in palette/);
  });

  test("tRNS colour key: the pixel becomes [0,0,0,0] (compared on the RAW sample); gAMA is parsed, never applied", () => {
    const S = [[[1, 2, 3], [1, 2, 4], [3, 2, 1]]];
    const png = decodePng(buildPng(3, 1, S, { depth: 8, ct: 2, trns: cat(be16(1), be16(2), be16(3)), gama: 45455 }));
    expect([...png.data]).toEqual([0, 0, 0, 0, 1, 2, 4, 255, 3, 2, 1, 255]);
    expect(png.gamma).toBeCloseTo(0.45455, 8);
    expect(png.alpha).toBe(true); // pngjs flips `alpha` for any tRNS chunk
    // 16-bit gray key: the key is the RAW 16-bit sample, the survivors are scaled
    const g = decodePng(buildPng(2, 1, [[[0x1234], [0x1235]]], { depth: 16, ct: 0, trns: be16(0x1234) })).data;
    expect([...g]).toEqual([0, 0, 0, 0, 18, 18, 18, 255]);
  });

  test("an 8-bit RGBA non-interlaced PNG is handed back as is, rows contiguous", () => {
    const S = makeSamples(5, 4, 6, 8, 1);
    const png = decodePng(buildPng(5, 4, S, { depth: 8, ct: 6, split: 3 }));
    expect(png.data.length).toBe(5 * 4 * 4);
    expect(png.data.constructor).toBe(Uint8Array);
    expect(png.colorType).toBe(6);
    expect([png.width, png.height, png.depth, png.interlace, png.bpp]).toEqual([5, 4, 8, false, 4]);
  });
});

describe("readPngSize", () => {
  test("reads IHDR width/height without decoding; refuses what is not a PNG", () => {
    const S = makeSamples(17, 3, 2, 8, 2);
    const bytes = buildPng(17, 3, S, { depth: 8, ct: 2 });
    expect(readPngSize(bytes)).toEqual({ width: 17, height: 3 });
    expect(readPngSize(Buffer.from(bytes))).toEqual({ width: 17, height: 3 }); // a Node Buffer is a Uint8Array
    expect(readPngSize(bytes.subarray(0, 24))).toEqual({ width: 17, height: 3 }); // the 24-byte header peek is enough
    expect(() => readPngSize(bytes.subarray(0, 23))).toThrow(Error);
    expect(() => readPngSize(new Uint8Array(40))).toThrow(/signature/);
    expect(() => readPngSize(Uint8Array.of(13, 10))).toThrow(Error);
    const noIhdr = bytes.slice(); noIhdr.set(ascii("IDAT"), 12);
    expect(() => readPngSize(noIhdr)).toThrow(/IHDR/);
  });
});

// ---------------------------------------------------------------- malformed files: pngjs's verdict is the oracle
function parseChunks(b) {
  const out = [];
  for (let p = 8; p + 12 <= b.length;) {
    const len = ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
    out.push({ type: String.fromCharCode(...b.subarray(p + 4, p + 8)), pos: p, start: p + 8, end: p + 8 + len, len });
    p += 12 + len;
  }
  return out;
}
const refix = (b, ck) => b.set(be32(crc32(b.subarray(ck.pos + 4, ck.end))), ck.end);

describe("malformed PNGs: decodePng throws exactly where pngjs does (and decodes the same where pngjs still does)", () => {
  const bases = {
    rgba: buildPng(3, 5, makeSamples(3, 5, 6, 8, 11), { depth: 8, ct: 6 }),
    rgbSplit: buildPng(4, 4, makeSamples(4, 4, 2, 8, 12), { depth: 8, ct: 2, split: 3, trns: cat(be16(0), be16(0), be16(0)) }),
    pal4Adam: buildPng(7, 6, makeSamples(7, 6, 3, 4, 13, 9), { depth: 4, ct: 3, interlace: true, palette: makePalette(10, 1), trns: Uint8Array.of(0, 9, 200), gama: 100000 }),
    gray16Adam: buildPng(9, 3, makeSamples(9, 3, 0, 16, 14), { depth: 16, ct: 0, interlace: true, trns: be16(0x1234) }),
  };

  test("the two broken 2-byte `.png` files of the game data, and empty / short / garbage input", () => {
    for (const bytes of [Uint8Array.of(0x0d, 0x0a), new Uint8Array(0), SIGNATURE, cat(SIGNATURE, Uint8Array.of(0, 0, 0)), ascii("GIF89a not a png at all")]) {
      expect(tryRef(bytes).error).toBeInstanceOf(Error);
      expect(() => decodePng(bytes)).toThrow(Error);
    }
  });

  test("truncated at every length", () => {
    for (const [name, b] of Object.entries(bases)) {
      for (let n = 0; n < b.length; n++) assertSame(b.subarray(0, n), `${name} cut at ${n}/${b.length}`);
    }
  });

  // pngjs's NON-interlaced path inflates through a legacy zlib wrapper that swallows zlib's errors on current Node: a corrupt or short
  // pixel stream there yields a buffer tail of uninitialised memory (nondeterministic), so whatever it returns is no oracle. The
  // comparisons below therefore cover everything that IS deterministic; for the rest only decodePng's own robustness is checked.
  const robust = (bytes, label) => {
    const r = tryMine(bytes);
    if (r.error) { expect(r.error, label).toBeInstanceOf(Error); return false; }
    expect(r.png.data.length, label).toBe(r.png.width * r.png.height * 4);
    return true;
  };

  test("a flipped byte anywhere: stale CRC -> pngjs's verdict; repaired CRC outside IHDR / the zlib stream -> pngjs's verdict; inside them -> an Error or a whole image", () => {
    let agreed = 0, refused = 0, robustDecoded = 0, robustRefused = 0;
    for (const [name, b] of Object.entries(bases)) {
      const cks = parseChunks(b);
      const ihdr = cks[0];
      for (let pos = 0; pos < b.length; pos++) {
        if (pos >= ihdr.start && pos < ihdr.start + 3) continue; // width / height high bytes would ask for gigabytes
        if (pos >= ihdr.start + 4 && pos < ihdr.start + 7) continue;
        for (const x of [0x01, 0x80]) {
          const m = b.slice();
          m[pos] ^= x;
          const label = `${name} byte ${pos} ^ ${x}`;
          assertSame(m, `${label} (stale crc)`);
          const ck = cks.find((c) => pos >= c.pos + 4 && pos < c.end); // a byte the chunk's CRC covers (type + data)
          if (!ck) continue;
          refix(m, ck);
          if (ck.type === "IHDR" || (ck.type === "IDAT" && pos >= ck.start)) robust(m, `${label} (crc repaired)`) ? robustDecoded++ : robustRefused++;
          else assertSame(m, `${label} (crc repaired)`) ? agreed++ : refused++;
        }
      }
    }
    expect([agreed, refused, robustDecoded, robustRefused].every((n) => n > 0), JSON.stringify({ agreed, refused, robustDecoded, robustRefused })).toBe(true);
  });

  test("chunk-level faults: bad signature, unknown critical chunk, unknown ancillary chunk (skipped, CRC unchecked), trailing bytes, missing IEND, IDAT before IHDR", () => {
    const b = bases.rgbSplit;
    const sig = b.slice(); sig[1] = 0x51;
    assertSame(sig, "bad signature");
    assertSame(buildPng(4, 4, makeSamples(4, 4, 2, 8, 12), { depth: 8, ct: 2, before: [["ABCD", ascii("xx")]] }), "unknown critical chunk");
    assertSame(buildPng(4, 4, makeSamples(4, 4, 2, 8, 12), { depth: 8, ct: 2, before: [["abcd", ascii("xx")]] }), "unknown ancillary chunk");
    assertSame(buildPng(4, 4, makeSamples(4, 4, 2, 8, 12), { depth: 8, ct: 2, before: [["tEXt", ascii("k\0v")]], after: [["tIME", new Uint8Array(7)]] }), "ancillary chunks around the IDATs");
    const badCrcAncillary = buildPng(4, 4, makeSamples(4, 4, 2, 8, 12), { depth: 8, ct: 2, before: [["tEXt", ascii("k\0v")]] });
    const text = parseChunks(badCrcAncillary).find((c) => c.type === "tEXt");
    badCrcAncillary[text.end] ^= 0xff; // pngjs does not check the CRC of a chunk it skips
    expect(assertSame(badCrcAncillary, "skipped chunk with a bad CRC")).toBe(true);
    assertSame(cat(b, Uint8Array.of(0)), "one trailing byte");
    assertSame(cat(b, ascii("junkjunkjunkjunk")), "trailing garbage");
    assertSame(cat(b, chunk("IEND")), "a second IEND");
    assertSame(buildPng(4, 4, makeSamples(4, 4, 2, 8, 12), { depth: 8, ct: 2, noIend: true }), "no IEND");
    const iend = parseChunks(b).at(-1);
    assertSame(b.subarray(0, iend.pos), "cut right before IEND");
    assertSame(cat(SIGNATURE, chunk("IDAT", Uint8Array.of(1, 2, 3)), b.subarray(8)), "IDAT before IHDR");
  });

  test("IHDR faults: bit depth, colour type, compression, filter method, interlace method, zero size, short IHDR, an Adam7 flag on a plain stream", () => {
    // IHDR data starts at byte 16: width 0..3, height 4..7, depth 8, colour type 9, compression 10, filter method 11, interlace 12
    for (const [off, val, what] of [[8, 3, "depth 3"], [8, 0, "depth 0"], [9, 1, "colour type 1"], [9, 5, "colour type 5"], [10, 1, "compression"], [11, 1, "filter method"], [12, 2, "interlace 2"], [12, 1, "Adam7 flag, plain pixel stream"]]) {
      const b = bases.rgba.slice();
      b[16 + off] = val;
      refix(b, parseChunks(b)[0]);
      assertSame(b, what);
    }
    const zeroW = bases.rgba.slice(); zeroW.set(be32(0), 16); refix(zeroW, parseChunks(zeroW)[0]);
    assertSame(zeroW, "width 0");
    const zeroH = bases.rgba.slice(); zeroH.set(be32(0), 20); refix(zeroH, parseChunks(zeroH)[0]);
    assertSame(zeroH, "height 0");
    assertSame(cat(SIGNATURE, chunk("IHDR", new Uint8Array(8)), chunk("IEND")), "IHDR of 8 bytes");
  });

  test("pixel-stream faults: filter type 5, short / empty / surplus inflated data, a wrong Adler-32, empty and missing IDAT", () => {
    const S = makeSamples(6, 4, 6, 8, 21);
    const o = { depth: 8, ct: 6 };
    assertSame(buildPng(6, 4, S, { ...o, mutate: (z) => { z[0] = 5; return z; } }), "filter type 5");
    assertSame(buildPng(6, 4, S, { ...o, interlace: true, mutate: (z) => { z[0] = 5; return z; } }), "filter type 5, Adam7");
    for (const interlace of [false, true]) {
      const cases = [
        ["one row short", (z) => z.subarray(0, z.length - 25)], ["a partial row short", (z) => z.subarray(0, z.length - 3)],
        ["empty inflated stream", () => new Uint8Array(0)], ["a 1-byte stream", () => Uint8Array.of(0)],
        ["40 surplus bytes", (z) => cat(z, new Uint8Array(40))], ["1 surplus byte", (z) => cat(z, new Uint8Array(1))],
      ];
      for (const [what, mutate] of cases) {
        const bytes = buildPng(6, 4, S, { ...o, interlace, mutate });
        expect(() => decodePng(bytes), `${what}, interlace=${interlace}`).toThrow(Error); // a stream that is not exactly the image: refused
        if (interlace) expect(assertSame(bytes, `${what}, Adam7`)).toBe(false); // (pngjs's Adam7 path is the reliable zlib.inflateSync: it refuses too)
      }
    }
    // a wrong Adler-32 trailer with a repaired chunk CRC: pngjs verifies it for Adam7 images only (its plain path swallows zlib's error)
    for (const interlace of [false, true]) {
      const b = buildPng(6, 4, S, { ...o, interlace });
      const idat = parseChunks(b).find((c) => c.type === "IDAT");
      const adler = b.slice(); adler[idat.end - 1] ^= 0x55; refix(adler, idat);
      expect(assertSame(adler, `bad Adler-32, interlace=${interlace}`), `pngjs ${interlace ? "refuses" : "accepts"} a bad Adler-32`).toBe(!interlace);
      expect(() => decodePng(adler, { checkAdler: true })).toThrow(/incorrect data check/);
      expect(decodePng(adler, { checkAdler: false }).data.length).toBe(6 * 4 * 4);
    }
    // no IDAT at all / an empty one: nothing to inflate
    const b = buildPng(6, 4, S, o);
    const noIdat = cat(SIGNATURE, ...parseChunks(b).filter((c) => c.type !== "IDAT").map((c) => b.subarray(c.pos, c.end + 4)));
    expect(() => decodePng(noIdat)).toThrow(Error);
    expect(() => decodePng(cat(SIGNATURE, ...parseChunks(b).map((c) => (c.type === "IDAT" ? chunk("IDAT") : b.subarray(c.pos, c.end + 4)))))).toThrow(Error);
  });

  test("checkCRC: false skips only the chunk checksums", () => {
    const b = bases.rgba.slice();
    const idat = parseChunks(b).find((c) => c.type === "IDAT");
    b[idat.end] ^= 1; // the CRC bytes themselves
    expect(() => decodePng(b)).toThrow(/Crc error/);
    expect(decodePng(b, { checkCRC: false }).data).toEqual(decodePng(bases.rgba).data);
  });

  test("palette faults: no PLTE, tRNS before PLTE, tRNS longer than the palette, index past the palette, PLTE after tRNS, a PLTE on an RGB image", () => {
    const S = [[[0], [1], [2], [3]]];
    const pal = [[1, 2, 3], [4, 5, 6], [7, 8, 9], [10, 11, 12]];
    assertSame(buildPng(4, 1, S, { depth: 2, ct: 3 }), "no PLTE");
    assertSame(buildPng(4, 1, S, { depth: 2, ct: 3, palette: pal, trns: Uint8Array.of(1, 2, 3, 4, 5) }), "tRNS longer than the palette");
    assertSame(buildPng(4, 1, S, { depth: 2, ct: 3, palette: pal.slice(0, 2) }), "index past the palette");
    assertSame(buildPng(4, 1, S, { depth: 2, ct: 3, trns: Uint8Array.of(1, 2) , before: [["PLTE", Uint8Array.from(pal.flat())]] }), "tRNS before PLTE");
    assertSame(buildPng(4, 1, S, { depth: 2, ct: 3, palette: pal.slice(0, 2), after: [], before: [["PLTE", Uint8Array.from(pal.slice(2).flat())]] }), "two PLTE chunks accumulate");
    const rgb = buildPng(2, 1, [[[1, 2, 3], [4, 5, 6]]], { depth: 8, ct: 2, palette: pal });
    expect(assertSame(rgb, "suggested palette on an RGB image")).toBe(true);
    expect(Array.isArray(decodePng(rgb).palette)).toBe(true); // pngjs overwrites the boolean `palette` with its array
    assertSame(buildPng(2, 1, [[[1, 2, 3], [4, 5, 6]]], { depth: 8, ct: 2, trns: Uint8Array.of(0, 1) }), "short tRNS on RGB");
    assertSame(buildPng(2, 1, [[[1], [2]]], { depth: 8, ct: 0, trns: Uint8Array.of(7) }), "1-byte tRNS on gray");
    assertSame(buildPng(2, 1, [[[1], [2]]], { depth: 8, ct: 0, gama: 1, before: [] , after: [["gAMA", Uint8Array.of(1, 2)]] }), "short gAMA");
  });
});

