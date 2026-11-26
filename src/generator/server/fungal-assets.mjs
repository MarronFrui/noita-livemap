// The fungal shift panel's server side: Noitool's own engine + data files, read straight from the
// vendor/noita-tools clone (upstream github.com/TwoAbove/noita-tools, MIT; gitignored). Nothing is ported:
// /fungal/FungalShift.wasm is their compiled engine, /fungal/materials is their material-id order
// (wasm/materials.ts) joined with their English names + colours. Logic: src/generator/viewer/genmap-fungal.mjs.
import fs from "node:fs";
import path from "node:path";
import { parseWasmMaterials, buildMaterialTable } from "../viewer/genmap-fungal.mjs";

export function fungalAssetPaths(repoRoot) {
  const nt = path.join(repoRoot, "vendor/noita-tools");
  const si = path.join(nt, "src/services/SeedInfo");
  return {
    wasm: path.join(si, "infoHandler/InfoProviders/FungalShift/FungalShift.wasm"),
    alchemyWasm: path.join(si, "infoHandler/InfoProviders/Alchemy/Alchemy.wasm"),
    materialsTs: path.join(si, "wasm/materials.ts"),
    materialsJson: path.join(si, "data/materials.json"),
    localeJson: path.join(nt, "public/locales/en/materials.json"),
  };
}

// [{ id, name, color }] indexed by the engine's material id
export function loadFungalMaterials(repoRoot) {
  const p = fungalAssetPaths(repoRoot);
  return buildMaterialTable(
    parseWasmMaterials(fs.readFileSync(p.materialsTs, "utf8")),
    JSON.parse(fs.readFileSync(p.materialsJson, "utf8")),
    JSON.parse(fs.readFileSync(p.localeJson, "utf8")),
  );
}
