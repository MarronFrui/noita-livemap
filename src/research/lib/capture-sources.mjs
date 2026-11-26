// The noitamap capture tile sources (ground-truth DZI pyramids, seed 78633191), read from the vendor/noitamap submodule.
// Research-only: the generator does not need captures (src/generator/lib/paths.mjs keeps just CAPTURE_SEED).
import fs from "node:fs";
import path from "node:path";
import { repoRoot } from "../../generator/lib/paths.mjs";

export const captureTilesources = JSON.parse(
  fs.readFileSync(path.join(repoRoot, "vendor/noitamap/src/data/tilesources.json"), "utf-8")
);
