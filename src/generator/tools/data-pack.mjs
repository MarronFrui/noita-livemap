// The game-data pack: the Noita files the generator reads, as ONE deterministic gzip file, so a static site (GitHub Pages)
// can ship them and the generator can run on them without the visitor owning the game.
//
// What goes in (SELECTION): WHOLE directories, not the files one traced run happened to open. The generator picks files per
// seed (pixel-scene variants, entity lists, wand sprites…): a pack of only the files read for one seed gives different worlds
// for other seeds without any error (measured 2026-11-24: 4 of 4 held-out seeds differed). `validate-data-pack.mjs` proves a
// pack against the full data on held-out seeds, NG+, Parallel Worlds and Nightmare.
//
// Format NDP1 (one gzip stream): "NDP1" | u32le headerLength | header JSON (utf-8) | the file payloads, concatenated in header
// order. The header is { format, build, files: [[path, size], …] } and paths are posix: `data/…` (the extracted data dir, plus
// `data/translations/common.csv` from the install), `mods/nightmare/…` (the Nightmare game mode, shipped with the game),
// `noita-tools/…` (the MIT coalmine overlay). The parser below uses only DataView / TextDecoder (browser-safe); gzip is the
// caller's (Node: zlib, browser: DecompressionStream).
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";

import { PACK_FORMAT, MAGIC, parsePack } from "./pack-format.mjs";
export { PACK_FORMAT, parsePack };

export const SELECTION = Object.freeze({
  // files in the extracted data dir's root
  dataFiles: ["materials.xml", "magic_numbers.xml"],
  // whole directories of the extracted data dir the generator reads (biome / scene / entity / script data + the sprites it measures)
  // and the viewer shows (ui_gfx, items_gfx, props_gfx, buildings_gfx = server/ui-assets.mjs's asset whitelist)
  dataDirs: ["biome", "biome_impl", "scripts", "entities", "wang_tiles", "weather_gfx", "materials_gfx", "props_gfx", "items_gfx", "buildings_gfx", "enemies_gfx", "ui_gfx"],
  // files of the Noita INSTALL (not in the extracted data dir): the translations (spell / item names)
  installFiles: ["data/translations/common.csv"],
  // directories of the install: the Nightmare game mode (a mod that ships with the game)
  installDirs: ["mods/nightmare"],
});

const IGNORED = (name) => name.startsWith(".") || name === "Thumbs.db" || name === "desktop.ini";
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0); // bytewise by UTF-16 code unit: locale-independent, so the order is reproducible

// every regular file under dir, as [relative posix path, absolute path], sorted
function walk(dir, rel = "") {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name))) {
    if (IGNORED(e.name)) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(dir, r));
    else if (e.isFile()) out.push([r, path.join(dir, r)]);
  }
  return out;
}

// -> [{ path, abs, size }] sorted by path. Throws on anything selected but missing (a silent gap = a silently different world).
export function selectFiles({ dataDir, installDir = null, selection = SELECTION, extra = [] }) {
  const entries = [];
  const add = (p, abs) => entries.push({ path: p, abs, size: fs.statSync(abs).size });
  const need = (abs, what) => { if (!fs.existsSync(abs)) throw new Error(`data pack: ${what} is missing: ${abs}`); return abs; };
  for (const f of selection.dataFiles) add(`data/${f}`, need(path.join(dataDir, f), "data file"));
  for (const d of selection.dataDirs) for (const [r, abs] of walk(need(path.join(dataDir, d), "data dir"))) add(`data/${d}/${r}`, abs);
  if (selection.installFiles.length || selection.installDirs.length) {
    if (!installDir) throw new Error("data pack: the install dir is needed (translations, Nightmare mod)");
    for (const f of selection.installFiles) add(f, need(path.join(installDir, f), "install file"));
    for (const d of selection.installDirs) for (const [r, abs] of walk(need(path.join(installDir, d), "install dir"))) add(`${d}/${r}`, abs);
  }
  for (const x of extra) entries.push({ path: x.path, abs: null, size: x.bytes.length, bytes: x.bytes }); // generated entries (e.g. the coalmine overlay)
  entries.sort((a, b) => cmp(a.path, b.path));
  for (let i = 1; i < entries.length; i++) if (entries[i].path === entries[i - 1].path) throw new Error(`data pack: duplicate path ${entries[i].path}`);
  return entries;
}

// -> { pack: Buffer (gzip), raw: Buffer, header, sha256 } — deterministic: same entries + build => same bytes
export function buildPack(entries, { build = {} } = {}) {
  const header = { format: PACK_FORMAT, build, files: entries.map((e) => [e.path, e.size]) };
  const head = Buffer.from(JSON.stringify(header), "utf-8");
  const len = Buffer.alloc(4);
  len.writeUInt32LE(head.length, 0);
  const parts = [Buffer.from(MAGIC), len, head];
  for (const e of entries) {
    const b = e.bytes ? Buffer.from(e.bytes) : fs.readFileSync(e.abs);
    if (b.length !== e.size) throw new Error(`data pack: ${e.path} changed size while packing (${e.size} -> ${b.length})`);
    parts.push(b);
  }
  const raw = Buffer.concat(parts);
  const pack = zlib.gzipSync(raw, { level: 9 }); // Node writes mtime 0 into the gzip header: the output is reproducible
  return { pack, raw, header, sha256: crypto.createHash("sha256").update(pack).digest("hex") };
}

export const readPackFile = (file) => parsePack(new Uint8Array(zlib.gunzipSync(fs.readFileSync(file))));

// the small, committed description of a pack: counts + bytes per group + the pack's sha256 (the per-file list lives in the pack)
export function manifestOf({ header, sha256, pack, raw }) {
  const groups = {};
  for (const [p, n] of header.files) {
    const g = p.startsWith("data/") ? p.split("/").slice(0, 2).join("/") : p.split("/")[0];
    const o = (groups[g] ??= { files: 0, bytes: 0 });
    o.files++; o.bytes += n;
  }
  return {
    format: header.format,
    build: header.build,
    sha256,
    packBytes: pack.length,
    rawBytes: raw.length,
    files: header.files.length,
    groups: Object.fromEntries(Object.entries(groups).sort((a, b) => cmp(a[0], b[0]))),
  };
}

// write a pack's files into dir (the layout the generator expects: dir/data = NOITA_DATA_DIR, dir = NOITA_INSTALL_DIR)
export function unpackTo(parsed, dir) {
  for (const [p, bytes] of parsed.files) {
    const dest = path.join(dir, p);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, bytes);
  }
}
