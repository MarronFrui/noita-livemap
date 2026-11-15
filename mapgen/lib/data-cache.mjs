// Process-wide memo of game-data file reads. The data dir lives on /mnt/c (9p, ~ms per open) and the
// spawn/world lanes re-read the same entity XMLs, Lua scripts and scene PNGs thousands of times.
// Game data is read-only, so the raw bytes/text are cached by absolute path (a missing file throws every time).
import fs from "node:fs";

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
