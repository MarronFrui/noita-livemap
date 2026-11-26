import { readBufferCached } from "./data-cache.mjs";
import fs from "node:fs";
import { PNG } from "pngjs";
import { decodePng, readPngSize } from "./png-decode.mjs";

// PNG DECODING is png-decode.mjs (pure JS, byte-identical to pngjs's PNG.sync.read — proven by generator-test/png-decode.test.mjs),
// so it runs in a browser worker too. pngjs stays for ENCODING only (writePng: Node-only).
export function readPng(filePath) {
  const png = decodePng(readBufferCached(filePath));
  // pngjs handed back `data` as a Buffer and Node-side callers use its methods (research/mapcap `data.copy`, …): same bytes, zero-copy
  // Buffer view (the browser build polyfills Buffer; without one the Uint8Array is returned as is)
  if (typeof Buffer !== "undefined") png.data = Buffer.from(png.data.buffer, png.data.byteOffset, png.data.byteLength);
  return png;
}

export function writePng(filePath, width, height, rgba) {
  const png = new PNG({ width, height });
  Buffer.from(rgba).copy(png.data, 0, 0, width * height * 4);
  fs.writeFileSync(filePath, PNG.sync.write(png));
}

export async function readImageRaw(filePath) {
  const sharp = (await import("sharp")).default;
  const { data, info } = await sharp(filePath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data };
}

// PNG header peek (no full decode): IHDR width/height at bytes 16..24 (png-decode.mjs `readPngSize`)
export function pngDimensions(filePath) {
  return readPngSize(fs.readFileSync(filePath));
}

// Colors are handled as RGBA ints: (r<<24)|(g<<16)|(b<<8)|a
export function pxToRgbaInt(data, i) {
  return (data[i] << 24 | data[i + 1] << 16 | data[i + 2] << 8 | data[i + 3]) >>> 0;
}

export function rgbToRgbaInt(r, g, b, a = 0xff) {
  return (r << 24 | g << 16 | b << 8 | a) >>> 0;
}

export function rgbaIntChannels(int) {
  return [(int >>> 24) & 0xff, (int >>> 16) & 0xff, (int >>> 8) & 0xff, int & 0xff];
}

// Game XML files use ARGB hex strings ("FFD57917"); convert to our RGBA int.
export function argbHexToRgbaInt(hex) {
  const s = hex.replace(/^#/, "");
  const a = parseInt(s.slice(0, 2), 16);
  const r = parseInt(s.slice(2, 4), 16);
  const g = parseInt(s.slice(4, 6), 16);
  const b = parseInt(s.slice(6, 8), 16);
  return rgbToRgbaInt(r, g, b, a);
}
