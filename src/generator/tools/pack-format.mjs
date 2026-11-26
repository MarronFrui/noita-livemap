// The NDP1 game-data pack format: the constants and the PARSER — no Node API (DataView / TextDecoder only), so the browser worker
// bundles this file and nothing else of the pack tooling. Building / selecting / reading from disk: data-pack.mjs.
//
// One gzip stream (the caller gunzips: Node zlib, browser DecompressionStream): "NDP1" | u32le headerLength | header JSON (utf-8)
// | the file payloads concatenated in header order. Header = { format, build, files: [[path, size], …] }.
export const PACK_FORMAT = 1;
export const MAGIC = [0x4e, 0x44, 0x50, 0x31]; // "NDP1"


// -> { header, files: Map(path -> Uint8Array view into `raw`) }. `raw` = the gunzipped pack (Uint8Array). Browser-safe.
export function parsePack(raw) {
  if (raw.length < 8 || MAGIC.some((m, i) => raw[i] !== m)) throw new Error("not a Noita data pack (bad magic)");
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const headLen = dv.getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(raw.subarray(8, 8 + headLen)));
  if (header.format !== PACK_FORMAT) throw new Error(`data pack format ${header.format} is not ${PACK_FORMAT}`);
  const files = new Map();
  let off = 8 + headLen;
  for (const [p, n] of header.files) {
    if (off + n > raw.length) throw new Error(`data pack is truncated at ${p}`);
    files.set(p, raw.subarray(off, off + n));
    off += n;
  }
  if (off !== raw.length) throw new Error(`data pack has ${raw.length - off} trailing bytes`);
  return { header, files };
}
