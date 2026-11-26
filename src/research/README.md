# src/research/ — how the generator was derived

The reverse-engineering campaign behind `../mapgen/`: Ghidra reads of `noita_dev.exe`, in-game captures and oracles, dated
experiments, and the registries that record what is verified. Nothing here ships and the generator does not import from it.
Agent method and charter: `AGENTS.md` (this directory).

**Docs:** `VERIFIED.md` is the distilled canon — verified truths, eliminated hypotheses (do not re-test), and the ranked open
frontier; feed session context from it. `ABOUT_MATH.md` is the evidence log (§6+). `CONSTANTS.md` pins every byte-derived
constant with its VA cites. `ISSUES.md` is the defect / debt register. `extractions/MANIFEST.md` indexes the byte extractions.
`SESSION_CONTEXT.md` (repo root, gitignored) is the session context loader.

**Authority (2026-09-08):** all facts stand on our own Ghidra asm work + game oracles. `vendor/noita-tools` (noitool) is
OBSOLETE as a world-generation reference — never a comparison target or authority (its wasm output was eliminated as game terrain,
and its shipped hax code is a silent no-op due to constant/data mismatch; see `VERIFIED.md` header). Separately, its fungal-shift
engine powers the viewer's Fungal shifts panel — a product feature, checked against the game's `fungal_shift.lua`.

**Goal of the campaign**: given a seed, produce the same world the game produces, verified against the noitamap capture of seed
`78633191`.

## Layout

```
VERIFIED.md  ABOUT_MATH.md  CONSTANTS.md  ISSUES.md   the four registries
extractions/   byte-extraction dumps (gitignored) + tracked MANIFEST.md
re/            REA inputs: Ghidra seed file, function bounds, the pinned exe copy (target/, gitignored)
scripts/       REA MCP launcher, target pin, Ghidra export, the pre-commit gates + their battery baseline
experiments/   dated one-off investigations (do NOT import from these)
mapcap/        capture-based ground truth (see mapcap/README.md)
pipeline/      capture fetcher (ground-truth tiles)
fixtures/      oracle dumps from game runs (rng-probe, wang-lab, solid/air ladder)
lib/           research-only modules (coords, plz, map-format, wang-template-writer)
mods/          in-game instruments (rng-probe, wang-lab)
tests/         ALL tests: generator-test/ (the generator's regression suite), research-test/ (exe byte pins, RE tooling,
               capture contracts), helpers/, fixtures/
out/           instrument output (gitignored)
```

**Convention**: every new experiment goes in `experiments/` as `YYYY-MM-DD-<what-it-tests>.mjs` and must state its conclusion in
`ABOUT_MATH.md` §6 (evidence log). Only code reused by the generator graduates into `../mapgen/lib/`.
Each experiment's question and conclusion live in its §6 entry — this README does not duplicate them; the current surface-band
instruments are named in the newest §6 entry and in `VERIFIED.md` §12.

## Quick start

```bash
npm run capture:fetch   # download capture tiles (cached) → src/research/out/ref/*.png  [ground truth]
npm run test:research   # exe byte pins (skip without the pinned exe), RE tooling, capture contracts
npm run re:doctor       # the exe pin + REA's readiness check for Ghidra
```

`../mapgen/lib/paths.mjs` resolves the extracted game data; `CAPTURE_SEED` is 78633191.

## Wang Lab (`mods/noita-wang-lab/` + `lib/wang-template-writer.mjs`)

A controlled experiment: injects a 16-tile custom wang biome as a 5×2-chunk
rectangle (biome px tx 2..6, ty 36..37) whose tiles self-report their
placement via spawn-color callbacks. The recovered tile→cell map determines
the vertex-color grid **exactly** — the answer key for fill-hypothesis
testing (see `ABOUT_MATH.md` §7.6).

```bash
# regenerate atlas + lab.lua from the template encoder (self-validating)
node -e 'import("./research/lib/wang-template-writer.mjs").then(async W => { const fs=await import("node:fs"); const t=W.makeLabTemplate(); const {writePng}=await import("./mapgen/lib/images.mjs"); writePng("src/research/mods/noita-wang-lab/files/wang_tiles/lab.png",t.width,t.height,t.rgba); fs.writeFileSync("src/research/mods/noita-wang-lab/files/scripts/lab.lua",W.labLua(t.tiles)); })'

# in-game (lab mod + seed mod ONLY — no rng-probe, both drive the camera):
#   force seed → new game → auto-visit (~35 s) → quit
#   output: save00/noita-wang-lab-tiles-<seed>.csv

# recover vertex grids from the dumps
node src/research/experiments/2026-09-04-lab-vertex-recovery.mjs
```

Artifacts live on the repo disk (gitignored); the game disk only holds the
small CSVs.

## out/ (gitignored)

| Path | Content |
| ---- | ------- |
| `gen/`, `ref/` | generated / captured 512×512 chunk PNGs + manifests |
| `cache/tiles/` | downloaded capture tiles (offline after first run) |
| `report.html`, `stats.json` | comparison report |
| `oracle/` | oracle dumps (CE grids, probe outputs) |

The generator's own caches (gen-cache, tile-cache, spawn-cache, modfs, golden.json) stay in `../mapgen/out/`.
