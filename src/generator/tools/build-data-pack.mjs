// build-data-pack — pack the game files the generator needs (data-pack.mjs: SELECTION) into public/game-data/.
//
//   node src/generator/tools/build-data-pack.mjs            write noita-data.pack + manifest.json
//   node src/generator/tools/build-data-pack.mjs --dry      print what would go in (counts / bytes per group), write nothing
//   node src/generator/tools/build-data-pack.mjs --check    rebuild and compare with the committed manifest (exit 1 on drift:
//                                                           a Noita update, a changed selection, different source files)
//   --out <dir>   output dir (default public/game-data)      --data <dir> / --install <dir>   override the auto-detected dirs
//
// Inputs: the extracted game data (NOITA_DATA_DIR / auto-detected), the Noita install (NOITA_INSTALL_DIR / auto-detected: the
// translations + the Nightmare mod) and the vendor/noita-tools clone (the coalmine overlay, MIT).
import fs from "node:fs";
import path from "node:path";
import { repoRoot, findNoitaDataDir } from "../lib/paths.mjs";
import { findNoitaInstallDir } from "../lib/game-mode.mjs";
import { coalmineOverlay } from "../lib/has-path.mjs";
import { selectFiles, buildPack, manifestOf } from "./data-pack.mjs";

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };

const dataDir = opt("--data", findNoitaDataDir());
const installDir = opt("--install", findNoitaInstallDir());
const outDir = path.resolve(repoRoot, opt("--out", "public/game-data"));
if (!installDir) { console.error("[pack] the Noita install dir was not found (set NOITA_INSTALL_DIR)"); process.exit(2); }

const readTrim = (f) => { try { return fs.readFileSync(path.join(installDir, f), "utf8").trim(); } catch { return null; } };
const build = { versionHash: readTrim("_version_hash.txt"), branch: readTrim("_branch.txt") };

const overlay = coalmineOverlay(); // noita-tools' coalmine_overlay[] (MIT), RGB rows of 256
const entries = selectFiles({ dataDir, installDir, extra: [{ path: "noita-tools/coalmine_overlay.bin", bytes: overlay.bytes }] });
const built = buildPack(entries, { build });
const manifest = manifestOf(built);

const mb = (b) => (b / 1e6).toFixed(2).padStart(7);
console.log(`[pack] data ${dataDir}\n[pack] install ${installDir}\n[pack] build ${JSON.stringify(build)}`);
for (const [g, v] of Object.entries(manifest.groups)) console.log(`  ${g.padEnd(26)} ${String(v.files).padStart(6)} files ${mb(v.bytes)} MB`);
console.log(`[pack] ${manifest.files} files, ${mb(manifest.rawBytes)} MB raw -> ${mb(manifest.packBytes)} MB gzip, sha256 ${manifest.sha256.slice(0, 16)}…`);

const manifestFile = path.join(outDir, "manifest.json");
if (flag("--dry")) process.exit(0);
if (flag("--check")) {
  const committed = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  const same = JSON.stringify(committed) === JSON.stringify(manifest);
  console.log(same ? "[pack] check: identical to the committed manifest" : "[pack] check: DIFFERENT from the committed manifest (Noita update, changed selection or source files)");
  process.exit(same ? 0 : 1);
}
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "noita-data.pack"), built.pack);
fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
console.log(`[pack] wrote ${path.relative(repoRoot, outDir)}/{noita-data.pack,manifest.json}`);
