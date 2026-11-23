// Process-wide memo of game-data file reads. The data dir lives on /mnt/c (9p, ~ms per open) and the
// spawn/world lanes re-read the same entity XMLs, Lua scripts and scene PNGs thousands of times.
// Game data is read-only, so the raw bytes/text are cached by absolute path (a missing file throws every time).
import fs from "node:fs";
import path from "node:path";

const MAX_BYTES = 256 * 1024 * 1024;
const cache = new Map();
let bytes = 0;

function read(file, enc) {
  const key = `${enc ?? "buf"}|${file}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const v = enc ? fs.readFileSync(file, enc) : fs.readFileSync(file);
  const size = enc ? v.length * 2 : v.length;
  if (bytes + size <= MAX_BYTES) { cache.set(key, v); bytes += size; }
  return v;
}
export const readTextCached = (file) => read(file, "utf-8");
export const readBufferCached = (file) => read(file, null);
export const dataCacheStats = () => ({ files: cache.size, bytes });
export const clearDataCache = () => { cache.clear(); bytes = 0; packed = 0; };

// ---- the PACK: one file holding every cached read, so a fresh process (a worker after a server restart) loads
// ~1,100 game files (entity XMLs, Lua, scene PNGs; ~4 MB) with ONE sequential read instead of ~1,100 9p opens
// (~4.5 s of a 17 s cold spawn build). The caller keys the pack file by the game-data identity (its stamp): the
// cache holds absolute paths, a pack is only ever loaded for the data it was written from.
// Layout: u32le headerLength | JSON [{ k: cacheKey, n: byteLength }] | payloads (text = utf-8, buffer = raw), in order.
let packed = 0; // entries that came from / went into the pack on disk (savePackIfGrown's baseline)
export function savePack(file) {
  const heads = [], parts = [];
  for (const [k, v] of cache) {
    const b = typeof v === "string" ? Buffer.from(v, "utf-8") : v;
    heads.push({ k, n: b.length });
    parts.push(b);
  }
  const h = Buffer.from(JSON.stringify(heads), "utf-8");
  const len = Buffer.alloc(4);
  len.writeUInt32LE(h.length, 0);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, Buffer.concat([len, h, ...parts]));
  fs.renameSync(tmp, file);
  packed = heads.length;
  return heads.length;
}
// -> the number of entries loaded (0 = no / unreadable pack: the cache just fills the slow way)
export function loadPack(file) {
  let buf;
  try { buf = fs.readFileSync(file); } catch { return 0; }
  try {
    const hl = buf.readUInt32LE(0);
    const heads = JSON.parse(buf.toString("utf-8", 4, 4 + hl));
    let off = 4 + hl, n = 0;
    for (const { k, n: len } of heads) {
      const slice = buf.subarray(off, off + len);
      off += len;
      if (cache.has(k)) continue;
      const v = k.startsWith("buf|") ? slice : slice.toString("utf-8");
      const size = typeof v === "string" ? v.length * 2 : v.length;
      if (bytes + size > MAX_BYTES) break;
      cache.set(k, v); bytes += size; n++;
    }
    packed = cache.size;
    return n;
  } catch { return 0; }
}
// rewrite the pack when the cache grew past it (new files were read since it was loaded / written)
export function savePackIfGrown(file, slack = 16) {
  return cache.size > packed + slack ? savePack(file) : 0;
}
