# AGENTS.md

Guidance for coding agents working in this repository.

## Project

**Noita Livemap** — a seed-driven map of Noita's world, generated from our own reconstruction of the game's world
generation (`mapgen/`): tiles for any seed, the notable-spawn overlay (wands, chests, perks, orbs, bosses…), fungal-shift and
alchemy-recipe panels, Parallel Worlds, New Game+ and the Nightmare game mode. A live player marker (Noita mod → bridge →
viewer) exists but is not released.

The repo has two halves:

- **The product** (this file): `mapgen/` (generator + tile/spawn server), `src/` + `public/genmap.html` (viewer),
  `bridge/` + `mods/noita-live-map/` (live tracking), `tests/` (generator regression suite).
- **The research** that produced the generator: `research/` — the reverse-engineering campaign (Ghidra reads of
  `noita_dev.exe`, captures, experiments, the registries). Its method is in `research/AGENTS.md`; read that file before changing a
  *world-generation law* in `mapgen/lib/` (a constant, a lane, an RNG draw order). Viewer / server / bridge / build changes do not need it.

Release 1 target: the generator running on GitHub Pages for the Noita community, shipping the game data it needs under a
Nolla Games copyright disclaimer (Noita and its data are © Nolla Games; this project is unaffiliated).

## Commands

```bash
# One-time setup
npm install
cd bridge && npm install && cd ..
git submodule update --init --recursive   # vendor/noitamap: only the legacy iframe app + capture tile sources need it
git clone https://github.com/TwoAbove/noita-tools vendor/noita-tools && git -C vendor/noita-tools checkout 0c7f27c   # plain clone, needed for the fungal/alchemy panels and the has-path overlay (MIT, never modified)
git config core.hooksPath .githooks   # commit gates (research/scripts/precommit-gates.mjs), see research/AGENTS.md

# The generator (needs the extracted game data, see Environment notes)
npm run gen:server   # tile + spawn server on :8082 (GENMAP_PORT); the viewer is http://localhost:8082/genmap.html
npm run gen:clear    # wipe the generated-world cache (-- --seed N scopes to one seed)

# Live tracking (unreleased)
npm run dev:bridge   # telemetry bridge, WebSocket on :8080 (BRIDGE_PORT, TELEMETRY_PATH)

# Tests (vitest; data-dependent suites auto-skip without extracted data)
npm test             # everything: tests/ (generator) + research/tests/ (exe byte pins, RE tooling) = the commit gate's battery
npm run test:gen     # the generator suite alone
npm run test:research

# Static build (GitHub Pages: .github/workflows/deploy-pages.yml)
npm run build
npm run preview
```

## Structure

| Path | What it is |
| ---- | ---------- |
| `mapgen/lib/` | The generator: biome layout, wang fill, terrain / caves / surface lanes, template + scene renderer, entity runtime (the game's own Lua in fengari), spawn report, game modes, NG+ |
| `mapgen/server/` | The genmap server (`genmap-server.mjs`): `/gen/tile`, `/gen/status`, `/gen/spawns`, `/gen/zones`, `/gen/asset`, `/fungal/*`; tile / spawn worker pools and their disk caches; `bake-static.mjs` (pre-rendered demo for Pages) |
| `mapgen/out/` | The generator's own caches (gitignored): `gen-cache`, `tile-cache`, `spawn-cache`, `modfs`, `golden.json`. Research output lives in `research/out/` |
| `mapgen/update-golden.mjs` | Re-blesses the wang-js regression baseline (`--force` required) |
| `public/genmap.html` | The viewer (canvas map, spawn overlay, TOOLS panels) |
| `src/live-link.mjs` | The telemetry-bridge link state machine (off/connecting/waiting/live/stale/retrying), shared by `public/genmap.html` and `src/main.ts`; pure `transition()` + `describe()` — `tests/live-link.test.mjs` |
| `src/genmap-viewer.mjs` | The viewer's tile-entry (retry), status-poll and status-line machines — `tests/genmap-viewer.test.mjs` |
| `src/genmap-spawns.mjs`, `src/genmap-tooltip.mjs` | The spawn overlay's pure logic (categories, hit-test, tooltips); fed by `/gen/spawns/:seed` — `tests/genmap-spawns.test.mjs`, `tests/genmap-tooltip.test.mjs` |
| `src/genmap-fungal.mjs`, `src/genmap-alchemy.mjs` | The Fungal shifts / Alchemy recipes panels: Noitool's `FungalShift.wasm` / `Alchemy.wasm` + its material table (served by `mapgen/server/fungal-assets.mjs`); checked against the game's own `fungal_shift.lua` — `tests/genmap-fungal.test.mjs`, `tests/genmap-alchemy.test.mjs` |
| `bridge/index.js` | File watcher + WebSocket broadcaster (Node ESM: `ws`, `chokidar`) |
| `mods/noita-live-map/` | The Noita Lua telemetry mod: writes `seed`, `biome`, `x`, `y` to `save00/noita-live-map-telemetry.json` ~10×/s |
| `tests/` | The generator regression suite (`tests/mapgen/`, `tests/bridge/`, `tests/helpers/`, committed oracle fixtures in `tests/fixtures/`) |
| `research/` | The reverse-engineering campaign — see `research/AGENTS.md` |
| `index.html`, `src/main.ts`, `src/style.css`, `scripts/copy-noitamap.mjs` | The legacy noitamap-iframe app (the first product; the Pages root redirects past it to `genmap.html`) |
| `public/noitamap/` | **Generated** from `vendor/noitamap/public` by `npm run copy:noitamap` — do not edit |
| `public/static-tiles/` | The pre-baked tile pyramid the static Pages demo serves (`node mapgen/server/bake-static.mjs`) |
| `dist/` | Build output — do not edit |
| `vendor/noitamap/` | Git submodule (fork of acidflow-noita/noitamap) |
| `vendor/noita-tools/` | Plain gitignored clone of TwoAbove/noita-tools (MIT, pinned to 0c7f27c, never updated or modified): the engine of the fungal / alchemy panels and the source of the coalmine overlay `mapgen/lib/has-path.mjs` reads. **Not a reference for world generation** (see `research/VERIFIED.md`) |
| `.mcp.json`, `opencode.json`, `.opencode/`, `.githooks/` | Agent / hook wiring for the research workflow (they point into `research/scripts/`) |
| `SESSION_CONTEXT.md` | The research session context loader (gitignored by design) |

## Conventions

- Root and `bridge/` are ESM (`"type": "module"`); use `import`/`export`, not `require`.
- Frontend is TypeScript (`src/main.ts`) or plain `.mjs` modules; the generator, server, bridge and scripts are plain JavaScript (`.js`, `.mjs`).
- Treat `vendor/` as read-only upstream code — changes there belong in the respective upstream repos, not here.
- The generator must not import from `research/`; research may import from `mapgen/`. A test that needs the exe or Ghidra belongs
  in `research/tests/`; a test that needs only the repo and the game data belongs in `tests/`. A few generator tests also compare
  against capture artifacts (`research/out/ref/`, gitignored) and skip when those are absent; the optional capture display layer
  (`mapgen/server/capture-layer.mjs`, default off) reads the same directory.
- Generator code paths (`mapgen/lib`, `mapgen/server`, `src`) are meant to stay portable: no personal paths. Reads outside the game
  data directory are limited to: the install's `data/translations/common.csv` and the Nightmare mod (`findNoitaInstallDir`), and
  `vendor/noita-tools` (the has-path coalmine overlay, the fungal / alchemy engines).
- Domain facts must carry a source (file + section) verified on disk **this session**. Never carry numbers from chat memory,
  prior-session summaries or handovers into work or docs — re-check first.
- No linter/formatter is configured at the repo root; there is no root tsconfig (Vite compiles `src/main.ts` directly).

## Environment notes

- Extracted game data (`-wizard_unpak`): resolved via `NOITA_DATA_DIR`, with a WSL scan of `/mnt/c/Users/*/AppData/LocalLow/Nolla_Games_Noita/data` and the Proton path as fallbacks (`mapgen/lib/paths.mjs`) — never copied into the repo.
- The Noita install (`NOITA_INSTALL_DIR`, or the usual Steam layouts: `mapgen/lib/game-mode.mjs` `findNoitaInstallDir`) supplies the spell names (`data/translations/common.csv`) and the Nightmare mod.
- Noita runs on Windows; the bridge typically runs in WSL. `/mnt/c/...` paths do not emit file-change events, hence the polling watcher in `bridge/index.js`.
- Telemetry file (Windows/WSL): `%USERPROFILE%\AppData\LocalLow\Nolla_Games_Noita\save00\noita-live-map-telemetry.json`; the Linux/Proton fallback path is handled inside `bridge/index.js`.
- Memory: one generated world measured ~1.4–1.5 GB RSS (2026-11-24, seed 78633191), and a long-running `gen:server` with its default 4 tile workers was observed at ~11.7 GB — do not run it next to the test battery on a 16 GB machine.
