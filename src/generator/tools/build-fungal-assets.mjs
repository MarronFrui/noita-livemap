// build-fungal-assets — write the Fungal shifts / Alchemy panels' static assets to public/fungal/ for the Pages build.
//
// The local genmap server answers /fungal/FungalShift.wasm, /fungal/Alchemy.wasm and /fungal/materials straight from the vendor/noita-tools
// clone (server/fungal-assets.mjs); GitHub Pages has no server, so the same three payloads are committed as files and the viewer's
// `fetch("/fungal/…")` finds them at <site>/fungal/…. Noitool is MIT: its notice ships next to them.
//   node src/generator/tools/build-fungal-assets.mjs
import fs from "node:fs";
import path from "node:path";
import { repoRoot } from "../lib/paths.mjs";
import { fungalAssetPaths, loadFungalMaterials } from "../server/fungal-assets.mjs";

const p = fungalAssetPaths(repoRoot);
const out = path.join(repoRoot, "public/fungal");
fs.mkdirSync(out, { recursive: true });
fs.copyFileSync(p.wasm, path.join(out, "FungalShift.wasm"));
fs.copyFileSync(p.alchemyWasm, path.join(out, "Alchemy.wasm"));
fs.writeFileSync(path.join(out, "materials"), JSON.stringify(loadFungalMaterials(repoRoot))); // the same bytes the server's /fungal/materials sends
fs.copyFileSync(path.join(repoRoot, "vendor/noita-tools/LICENSE"), path.join(out, "LICENSE-noita-tools.txt"));
for (const f of fs.readdirSync(out)) console.log(`public/fungal/${f}  ${fs.statSync(path.join(out, f)).size} B`);
