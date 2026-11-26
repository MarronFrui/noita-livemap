// Pure-JS PNG decoder: the browser-safe replacement for pngjs's `PNG.sync.read` (whose sync inflate leans on Node's zlib
// internals). Inflate = fflate's `unzlibSync`; everything else is plain Uint8Array byte arithmetic — no Buffer, no fs, no zlib,
// no Node API of any kind, so it runs the same in Node, a Web Worker and the main thread.
//
// CONTRACT: for every PNG, `decodePng(bytes).data` is BYTE-IDENTICAL to `PNG.sync.read(buffer).data` (pngjs 7.0.0), and a PNG
// pngjs refuses (bad signature, CRC, truncation, unknown critical chunk, trailing bytes, bad filter, palette index out of
// range, …) throws an Error here too. pngjs's normalisation is reproduced exactly (sources: node_modules/pngjs/lib/
// bitmapper.js, format-normaliser.js, filter-parse.js, parser.js, interlace.js):
//   - output is always RGBA, 8 bits/sample, w*h*4 bytes; gray -> R=G=B, no alpha -> 255, RGB -> alpha 255;
//   - palette (colour type 3): PLTE entries (floor(len/3), accumulated over PLTE chunks) with alpha 255, tRNS overrides the
//     first len(tRNS) alphas; a palette image is NEVER rescaled (indices -> entries only); an index past the palette throws;
//   - tRNS colour key (colour types 0 and 2 only; ignored for 4/6): compared with the RAW sample (before 16->8 / sub-byte
//     scaling, as a 16-bit value from the chunk against the raw sample), a matching pixel becomes [0,0,0,0];
//   - depth 1/2/4/16 (colour types != 3): every channel, alpha included, is scaled floor(v*255/(2^depth-1) + 0.5) — 16 bit is
//     NOT "high byte", it is round(v/257); a missing alpha is `maxSample` scaled = 255;
//   - gAMA is parsed into `gamma` and NOT applied (pngjs does not apply it either);
//   - CRC32 is checked on the chunks pngjs parses (IHDR PLTE tRNS gAMA IDAT IEND); skipped ancillary chunks are not;
//   - an unknown CRITICAL chunk throws, bytes after IEND throw; an inflated stream that is not EXACTLY the image's size throws
//     (a longer one: pngjs's plain path nominally cuts it to size, but on current Node it ends up short and throws; a shorter
//     one it pads with uninitialised memory — not reproducible, so refused here);
//   - zlib's Adler-32 trailer: pngjs verifies it for Adam7 images only (zlib.inflateSync) — its plain path swallows zlib
//     errors on current Node, so a bad trailer decodes — and so does the default here (`checkAdler` forces it either way).
//     Corruption is caught by the per-chunk CRC32 in practice.
import { unzlibSync } from "fflate";

const TYPE_IHDR = 0x49484452, TYPE_IEND = 0x49454e44, TYPE_IDAT = 0x49444154, TYPE_PLTE = 0x504c5445;
const TYPE_TRNS = 0x74524e53, TYPE_GAMA = 0x67414d41;
const BPP = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }; // samples per pixel by colour type
// Adam7: [x0, y0, dx, dy] per pass (the same pass table pngjs's interlace.js spells out per-pixel)
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

const u32 = (b, p) => ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
const u16 = (b, p) => (b[p] << 8) | b[p + 1];

// ---- CRC32 (the PNG one: poly 0xedb88320) — a byte-at-a-time table, as pngjs's crc.js
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[i] = c;
}
function crc32(b, start, end) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ---- Adler-32 of b[0..len) (zlib trailer). Runs of 3792 bytes (a multiple of 8) cannot overflow a SIGNED 32-bit sum before the
// modulo (255*3792*3793/2 + 3793*65520 < 2^31), which keeps V8 on int32 arithmetic (zlib's 5552 is the unsigned bound).
function adler32(b, len) {
  let a = 1, s = 0;
  for (let i = 0; i < len;) {
    const end = Math.min(i + 3792, len);
    for (; i + 8 <= end; i += 8) {
      a += b[i]; s += a; a += b[i + 1]; s += a; a += b[i + 2]; s += a; a += b[i + 3]; s += a;
      a += b[i + 4]; s += a; a += b[i + 5]; s += a; a += b[i + 6]; s += a; a += b[i + 7]; s += a;
    }
    for (; i < end; i++) { a += b[i]; s += a; }
    a %= 65521; s %= 65521;
  }
  return ((s << 16) | a) >>> 0;
}

// the 8-byte signature + IHDR header peek: -> { width, height } (no decode, no CRC)
export function readPngSize(bytes) {
  const b = asBytes(bytes);
  checkSignature(b);
  if (b.length < 24) throw new Error("PNG header is truncated");
  if (u32(b, 12) !== TYPE_IHDR) throw new Error("Expected IHDR on beggining");
  return { width: u32(b, 16), height: u32(b, 20) };
}

function asBytes(bytes) {
  if (bytes instanceof Uint8Array) return bytes;
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  if (ArrayBuffer.isView(bytes)) return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  throw new TypeError("decodePng: expected a Uint8Array");
}

function checkSignature(b) {
  if (b.length < 8) throw new Error("There are some read requests waitng on finished stream"); // pngjs's wording for a file shorter than its signature
  if (b[0] !== 0x89 || b[1] !== 0x50 || b[2] !== 0x4e || b[3] !== 0x47 || b[4] !== 0x0d || b[5] !== 0x0a || b[6] !== 0x1a || b[7] !== 0x0a) throw new Error("Invalid file signature");
}

// -> [{ w, h, x0, y0, dx, dy }]: one entry for a plain image, the non-empty Adam7 passes otherwise
function passesOf(W, H, interlace) {
  if (!interlace) return [{ w: W, h: H, x0: 0, y0: 0, dx: 1, dy: 1, bw: 0, off: 0 }];
  const out = [];
  for (const [x0, y0, dx, dy] of ADAM7) {
    const w = W > x0 ? Math.ceil((W - x0) / dx) : 0;
    const h = H > y0 ? Math.ceil((H - y0) / dy) : 0;
    if (w > 0 && h > 0) out.push({ w, h, x0, y0, dx, dy, bw: 0, off: 0 });
  }
  return out;
}

// ---- row un-filtering. inf[s..s+bw) = filtered row, raw[d..d+bw) = its output, ub[uo..uo+bw) = the unfiltered row above (a row
// of zeros for the first row of a pass: the spec's "above = 0", which makes Up a copy, Average = left>>1 and Paeth = Sub). `xc` =
// the byte distance to the left neighbour. The 3 / 4 byte cases (RGB / RGBA 8 bit, the whole game data) keep the left pixel in
// locals: a read-after-write on `raw` per byte is what made the generic loop slow. Stores into a Uint8Array wrap mod 256.
function unSub(inf, s, raw, d, bw, xc) {
  if (xc === 4) {
    let a0 = inf[s], a1 = inf[s + 1], a2 = inf[s + 2], a3 = inf[s + 3];
    raw[d] = a0; raw[d + 1] = a1; raw[d + 2] = a2; raw[d + 3] = a3;
    for (let x = 4; x < bw; x += 4) {
      a0 = (inf[s + x] + a0) & 255; a1 = (inf[s + x + 1] + a1) & 255; a2 = (inf[s + x + 2] + a2) & 255; a3 = (inf[s + x + 3] + a3) & 255;
      raw[d + x] = a0; raw[d + x + 1] = a1; raw[d + x + 2] = a2; raw[d + x + 3] = a3;
    }
  } else if (xc === 3) {
    let a0 = inf[s], a1 = inf[s + 1], a2 = inf[s + 2];
    raw[d] = a0; raw[d + 1] = a1; raw[d + 2] = a2;
    for (let x = 3; x < bw; x += 3) {
      a0 = (inf[s + x] + a0) & 255; a1 = (inf[s + x + 1] + a1) & 255; a2 = (inf[s + x + 2] + a2) & 255;
      raw[d + x] = a0; raw[d + x + 1] = a1; raw[d + x + 2] = a2;
    }
  } else {
    for (let x = 0; x < bw && x < xc; x++) raw[d + x] = inf[s + x];
    for (let x = xc; x < bw; x++) raw[d + x] = inf[s + x] + raw[d + x - xc];
  }
}

function unAvg(inf, s, raw, d, ub, uo, bw, xc) {
  if (xc === 4) {
    let a0 = 0, a1 = 0, a2 = 0, a3 = 0;
    for (let x = 0; x < bw; x += 4) {
      a0 = (inf[s + x] + ((a0 + ub[uo + x]) >> 1)) & 255; a1 = (inf[s + x + 1] + ((a1 + ub[uo + x + 1]) >> 1)) & 255;
      a2 = (inf[s + x + 2] + ((a2 + ub[uo + x + 2]) >> 1)) & 255; a3 = (inf[s + x + 3] + ((a3 + ub[uo + x + 3]) >> 1)) & 255;
      raw[d + x] = a0; raw[d + x + 1] = a1; raw[d + x + 2] = a2; raw[d + x + 3] = a3;
    }
  } else if (xc === 3) {
    let a0 = 0, a1 = 0, a2 = 0;
    for (let x = 0; x < bw; x += 3) {
      a0 = (inf[s + x] + ((a0 + ub[uo + x]) >> 1)) & 255; a1 = (inf[s + x + 1] + ((a1 + ub[uo + x + 1]) >> 1)) & 255;
      a2 = (inf[s + x + 2] + ((a2 + ub[uo + x + 2]) >> 1)) & 255;
      raw[d + x] = a0; raw[d + x + 1] = a1; raw[d + x + 2] = a2;
    }
  } else {
    for (let x = 0; x < bw && x < xc; x++) raw[d + x] = inf[s + x] + (ub[uo + x] >> 1);
    for (let x = xc; x < bw; x++) raw[d + x] = inf[s + x] + ((raw[d + x - xc] + ub[uo + x]) >> 1);
  }
}

// the Paeth predictor of left a, above b, upper-left c: p = a+b-c, |p-a| = |b-c|, |p-b| = |a-c|, |p-c| = |a+b-2c|; ties a, then b, then c
const paeth = (a, b, c) => {
  const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - c - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

function unPaeth(inf, s, raw, d, ub, uo, bw, xc) {
  if (xc === 4) {
    let a0 = 0, a1 = 0, a2 = 0, a3 = 0, c0 = 0, c1 = 0, c2 = 0, c3 = 0;
    for (let x = 0; x < bw; x += 4) {
      const b0 = ub[uo + x], b1 = ub[uo + x + 1], b2 = ub[uo + x + 2], b3 = ub[uo + x + 3];
      a0 = (inf[s + x] + paeth(a0, b0, c0)) & 255; a1 = (inf[s + x + 1] + paeth(a1, b1, c1)) & 255;
      a2 = (inf[s + x + 2] + paeth(a2, b2, c2)) & 255; a3 = (inf[s + x + 3] + paeth(a3, b3, c3)) & 255;
      raw[d + x] = a0; raw[d + x + 1] = a1; raw[d + x + 2] = a2; raw[d + x + 3] = a3;
      c0 = b0; c1 = b1; c2 = b2; c3 = b3;
    }
  } else if (xc === 3) {
    let a0 = 0, a1 = 0, a2 = 0, c0 = 0, c1 = 0, c2 = 0;
    for (let x = 0; x < bw; x += 3) {
      const b0 = ub[uo + x], b1 = ub[uo + x + 1], b2 = ub[uo + x + 2];
      a0 = (inf[s + x] + paeth(a0, b0, c0)) & 255; a1 = (inf[s + x + 1] + paeth(a1, b1, c1)) & 255; a2 = (inf[s + x + 2] + paeth(a2, b2, c2)) & 255;
      raw[d + x] = a0; raw[d + x + 1] = a1; raw[d + x + 2] = a2;
      c0 = b0; c1 = b1; c2 = b2;
    }
  } else {
    for (let x = 0; x < bw && x < xc; x++) raw[d + x] = inf[s + x] + ub[uo + x]; // left = upper-left = 0: the predictor is `above`
    for (let x = xc; x < bw; x++) raw[d + x] = inf[s + x] + paeth(raw[d + x - xc], ub[uo + x], ub[uo + x - xc]);
  }
}

// Undo the row filters: inf = inflated stream (filter byte + row, per row), raw = the filter-free rows, pass after pass.
// Fills p.bw (row bytes) and p.off (offset of the pass in raw). The byte stride of the "left" neighbour is bpp for 8-bit,
// 2*bpp for 16-bit and 1 below a byte (the spec: filtering works on bytes, never on sub-byte pixels).
function unfilter(inf, raw, passes, bpp, depth) {
  const xc = depth === 8 ? bpp : depth === 16 ? bpp * 2 : 1;
  let maxBw = 0;
  for (const p of passes) maxBw = Math.max(maxBw, Math.ceil((p.w * bpp * depth) / 8));
  const zeros = new Uint8Array(maxBw);
  let s = 0, d = 0;
  for (const p of passes) {
    const bw = Math.ceil((p.w * bpp * depth) / 8);
    p.bw = bw;
    p.off = d;
    for (let y = 0; y < p.h; y++) {
      const ft = inf[s++];
      const ub = y > 0 ? raw : zeros, uo = y > 0 ? d - bw : 0; // the row above, within THIS pass (zeros for its first row)
      switch (ft) {
        case 0:
          if (bw >= 256) raw.set(inf.subarray(s, s + bw), d);
          else for (let x = 0; x < bw; x++) raw[d + x] = inf[s + x];
          break;
        case 1:
          unSub(inf, s, raw, d, bw, xc);
          break;
        case 2: {
          let x = 0;
          for (; x + 4 <= bw; x += 4) {
            raw[d + x] = inf[s + x] + ub[uo + x]; raw[d + x + 1] = inf[s + x + 1] + ub[uo + x + 1];
            raw[d + x + 2] = inf[s + x + 2] + ub[uo + x + 2]; raw[d + x + 3] = inf[s + x + 3] + ub[uo + x + 3];
          }
          for (; x < bw; x++) raw[d + x] = inf[s + x] + ub[uo + x];
          break;
        }
        case 3:
          unAvg(inf, s, raw, d, ub, uo, bw, xc);
          break;
        case 4:
          unPaeth(inf, s, raw, d, ub, uo, bw, xc);
          break;
        default:
          throw new Error("Unrecognised filter type - " + ft);
      }
      s += bw;
      d += bw;
    }
  }
}

// round(v*255/max): pngjs's scaleDepth, tabulated once per depth (16-bit: 64 Ki entries, built on first use)
const LUTS = new Map();
function scaleLut(depth) {
  let t = LUTS.get(depth);
  if (!t) {
    const max = Math.pow(2, depth) - 1;
    t = new Uint8Array(max + 1);
    for (let v = 0; v <= max; v++) t[v] = Math.floor((v * 255) / max + 0.5);
    LUTS.set(depth, t);
  }
  return t;
}

// raw (filter-free rows) -> RGBA. `palette` = flat [r,g,b,a, …] (colour type 3), `key` = the tRNS colour key or null.
function toRgba(raw, passes, W, H, colorType, depth, palette, key) {
  const out = new Uint8Array(W * H * 4); // zero-filled: a colour-keyed pixel is simply left [0,0,0,0]
  const palLen = palette ? palette.length >> 2 : 0;
  const hasKey = key !== null;
  const bpp = BPP[colorType];
  const lut = depth === 8 || colorType === 3 ? null : scaleLut(depth);
  const mask = depth === 16 ? 0xffff : (1 << depth) - 1;
  const k0 = hasKey ? key[0] : 0, k1 = hasKey && key.length === 3 ? key[1] : 0, k2 = hasKey && key.length === 3 ? key[2] : 0;
  for (const p of passes) {
    const { w, h, x0, y0, dx, dy, bw } = p;
    const ostep = dx * 4;
    for (let y = 0; y < h; y++) {
      let o = ((y0 + y * dy) * W + x0) * 4;
      const row = p.off + y * bw;
      if (depth === 8) {
        let i = row;
        switch (colorType) {
          case 0:
            for (let x = 0; x < w; x++, i++, o += ostep) {
              const g = raw[i];
              if (hasKey && g === k0) continue;
              out[o] = g; out[o + 1] = g; out[o + 2] = g; out[o + 3] = 255;
            }
            break;
          case 2:
            for (let x = 0; x < w; x++, i += 3, o += ostep) {
              const r = raw[i], g = raw[i + 1], b = raw[i + 2];
              if (hasKey && r === k0 && g === k1 && b === k2) continue;
              out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = 255;
            }
            break;
          case 3:
            for (let x = 0; x < w; x++, i++, o += ostep) {
              const idx = raw[i];
              if (idx >= palLen) throw new Error("index " + idx + " not in palette");
              const q = idx * 4;
              out[o] = palette[q]; out[o + 1] = palette[q + 1]; out[o + 2] = palette[q + 2]; out[o + 3] = palette[q + 3];
            }
            break;
          case 4:
            for (let x = 0; x < w; x++, i += 2, o += ostep) {
              const g = raw[i];
              out[o] = g; out[o + 1] = g; out[o + 2] = g; out[o + 3] = raw[i + 1];
            }
            break;
          default: // 6 (only reached by interlaced images; a plain RGBA 8-bit image is returned as is)
            for (let x = 0; x < w; x++, i += 4, o += ostep) {
              out[o] = raw[i]; out[o + 1] = raw[i + 1]; out[o + 2] = raw[i + 2]; out[o + 3] = raw[i + 3];
            }
        }
        continue;
      }
      // 16 bit and sub-byte depths: sample k of the row, then the same mapping as above (+ the scale table unless palette)
      for (let x = 0; x < w; x++, o += ostep) {
        const k = x * bpp;
        let v0, v1 = 0, v2 = 0, v3 = 0;
        if (depth === 16) {
          const q = row + 2 * k;
          v0 = (raw[q] << 8) | raw[q + 1];
          if (bpp > 1) { v1 = (raw[q + 2] << 8) | raw[q + 3]; }
          if (bpp > 2) { v2 = (raw[q + 4] << 8) | raw[q + 5]; }
          if (bpp > 3) { v3 = (raw[q + 6] << 8) | raw[q + 7]; }
        } else {
          let bit = k * depth;
          v0 = (raw[row + (bit >> 3)] >> (8 - depth - (bit & 7))) & mask;
          if (bpp > 1) { bit += depth; v1 = (raw[row + (bit >> 3)] >> (8 - depth - (bit & 7))) & mask; }
          if (bpp > 2) { bit += depth; v2 = (raw[row + (bit >> 3)] >> (8 - depth - (bit & 7))) & mask; }
          if (bpp > 3) { bit += depth; v3 = (raw[row + (bit >> 3)] >> (8 - depth - (bit & 7))) & mask; }
        }
        switch (colorType) {
          case 0:
            if (hasKey && v0 === k0) continue;
            out[o] = out[o + 1] = out[o + 2] = lut[v0]; out[o + 3] = 255;
            break;
          case 2:
            if (hasKey && v0 === k0 && v1 === k1 && v2 === k2) continue;
            out[o] = lut[v0]; out[o + 1] = lut[v1]; out[o + 2] = lut[v2]; out[o + 3] = 255;
            break;
          case 3: {
            if (v0 >= palLen) throw new Error("index " + v0 + " not in palette");
            const q = v0 * 4;
            out[o] = palette[q]; out[o + 1] = palette[q + 1]; out[o + 2] = palette[q + 2]; out[o + 3] = palette[q + 3];
            break;
          }
          case 4:
            out[o] = out[o + 1] = out[o + 2] = lut[v0]; out[o + 3] = lut[v1];
            break;
          default:
            out[o] = lut[v0]; out[o + 1] = lut[v1]; out[o + 2] = lut[v2]; out[o + 3] = lut[v3];
        }
      }
    }
  }
  return out;
}

// -> { width, height, depth, interlace, palette, color, alpha, bpp, colorType, [transColor], data, gamma } — the fields pngjs's
// `PNG.sync.read` returns, with `data` a Uint8Array (RGBA, w*h*4) instead of a Buffer. Throws an Error on anything pngjs refuses.
// Options (they only switch integrity checks, never change a decoded pixel): `checkCRC` (default true, pngjs's own option of that
// name) and `checkAdler` (the zlib trailer; default: Adam7 images only, like pngjs; true = always, ~15 % of the decode time).
export function decodePng(bytes, { checkCRC = true, checkAdler } = {}) {
  const b = asBytes(bytes);
  checkSignature(b);
  const n = b.length;
  let pos = 8;
  let meta = null; // IHDR
  const palette = []; // flat r,g,b,a (a = 255 until a tRNS says otherwise); several PLTE chunks accumulate, as in pngjs
  let sawPlte = false, sawTrns = false, transColor = null, gamma = 0, hasIend = false;
  const idat = [];
  while (!hasIend) {
    if (pos + 8 > n) throw new Error("There are some read requests waitng on finished stream");
    const len = u32(b, pos), type = u32(b, pos + 4);
    if (!meta && type !== TYPE_IHDR) throw new Error("Expected IHDR on beggining");
    const start = pos + 8, end = start + len;
    const known = type === TYPE_IHDR || type === TYPE_IEND || type === TYPE_IDAT || type === TYPE_PLTE || type === TYPE_TRNS || type === TYPE_GAMA;
    if (!known) {
      if (!(b[pos + 4] & 0x20)) throw new Error("Unsupported critical chunk type " + String.fromCharCode(b[pos + 4], b[pos + 5], b[pos + 6], b[pos + 7]));
      if (end + 4 > n) throw new Error("There are some read requests waitng on finished stream");
      pos = end + 4; // skipped ancillary chunk: pngjs does not check its CRC
      continue;
    }
    if (end + 4 > n) throw new Error("There are some read requests waitng on finished stream");
    switch (type) {
      case TYPE_IHDR: {
        if (len < 13) throw new Error("Unsupported interlace method");
        const depth = b[start + 8], colorType = b[start + 9];
        if (depth !== 8 && depth !== 4 && depth !== 2 && depth !== 1 && depth !== 16) throw new Error("Unsupported bit depth " + depth);
        if (!(colorType in BPP)) throw new Error("Unsupported color type");
        if (b[start + 10] !== 0) throw new Error("Unsupported compression method");
        if (b[start + 11] !== 0) throw new Error("Unsupported filter method");
        if (b[start + 12] !== 0 && b[start + 12] !== 1) throw new Error("Unsupported interlace method");
        meta = { width: u32(b, start), height: u32(b, start + 4), depth, interlace: b[start + 12] === 1, colorType, bpp: BPP[colorType] };
        break;
      }
      case TYPE_PLTE:
        for (let i = 0, entries = Math.floor(len / 3); i < entries; i++) palette.push(b[start + i * 3], b[start + i * 3 + 1], b[start + i * 3 + 2], 0xff);
        sawPlte = true;
        break;
      case TYPE_TRNS:
        sawTrns = true;
        if (meta.colorType === 3) {
          if (palette.length === 0) throw new Error("Transparency chunk must be after palette");
          if (len > palette.length >> 2) throw new Error("More transparent colors than palette size");
          for (let i = 0; i < len; i++) palette[i * 4 + 3] = b[start + i];
        }
        if (meta.colorType === 0) {
          if (len < 2) throw new RangeError("tRNS chunk is too short");
          transColor = [u16(b, start)];
        }
        if (meta.colorType === 2) {
          if (len < 6) throw new RangeError("tRNS chunk is too short");
          transColor = [u16(b, start), u16(b, start + 2), u16(b, start + 4)];
        }
        break;
      case TYPE_GAMA:
        if (len < 4) throw new RangeError("gAMA chunk is too short");
        gamma = u32(b, start) / 100000;
        break;
      case TYPE_IDAT:
        if (meta.colorType === 3 && palette.length === 0) throw new Error("Expected palette not found");
        idat.push(b.subarray(start, end));
        break;
      default: // TYPE_IEND
        hasIend = true;
    }
    if (checkCRC) {
      const crc = u32(b, end), calc = crc32(b, pos + 4, end);
      if (calc !== crc) throw new Error("Crc error - " + (crc | 0) + " - " + (calc | 0));
    }
    pos = end + 4;
  }
  if (pos !== n) throw new Error("unrecognised content at end of stream");

  const { width: W, height: H, depth, colorType, bpp, interlace } = meta;
  if (W === 0 || H === 0) throw new Error("bad png - invalid inflate data response");
  const passes = passesOf(W, H, interlace);
  let total = 0, rawTotal = 0; // inflated bytes the image needs (one filter byte + the row bytes, per row) / the same without the filter bytes
  for (const p of passes) {
    const bw = Math.ceil((p.w * bpp * depth) / 8);
    total += p.h * (bw + 1);
    rawTotal += p.h * bw;
  }

  let z;
  if (idat.length === 1) z = idat[0];
  else {
    let m = 0;
    for (const c of idat) m += c.length;
    z = new Uint8Array(m);
    for (let i = 0, o = 0; i < idat.length; o += idat[i++].length) z.set(idat[i], o);
  }
  if (z.length < 8) throw new Error("bad png - invalid inflate data response"); // fflate returns the (zero-filled) out buffer for a stream with no deflate payload
  // one spare byte: `inf.length === total + 1` then says "the stream held more than the image" (writes past `out` are dropped by fflate)
  const inf = unzlibSync(z, { out: new Uint8Array(total + 1) });
  if (inf.length < total) throw new Error("There are some read requests waitng on finished stream"); // short stream: pngjs's reader runs dry
  if (inf.length > total) throw new Error("unrecognised content at end of stream"); // the spare byte of `out` was written: the stream holds more than the image
  if ((checkAdler ?? interlace) && adler32(inf, total) !== u32(z, z.length - 4)) throw new Error("incorrect data check");

  const raw = new Uint8Array(rawTotal);
  unfilter(inf, raw, passes, bpp, depth);
  let data;
  if (colorType === 6 && depth === 8 && !interlace) data = raw; // already RGBA, row after row
  else data = toRgba(raw, passes, W, H, colorType, depth, colorType === 3 ? palette : null, colorType === 0 || colorType === 2 ? transColor : null);

  let paletteField = Boolean(colorType & 1);
  if (sawPlte) { // pngjs overwrites the boolean with its [r,g,b,a] array as soon as a PLTE chunk is read (any colour type)
    paletteField = [];
    for (let i = 0; i < palette.length; i += 4) paletteField.push([palette[i], palette[i + 1], palette[i + 2], palette[i + 3]]);
  }
  const result = { width: W, height: H, depth, interlace, palette: paletteField, color: Boolean(colorType & 2), alpha: Boolean(colorType & 4) || sawTrns, bpp, colorType };
  if (transColor) result.transColor = transColor;
  result.data = data;
  result.gamma = gamma;
  return result;
}
