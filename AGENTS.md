# AGENTS.md

Guidance for coding agents working in this repository.

## Project

**Noita Livemap** — a seed-driven map of Noita's world, generated from our own reconstruction of the game's world
generation (`src/generator/`): tiles for any seed, the notable-spawn overlay (wands, chests, perks, orbs, bosses…), fungal-shift and
alchemy-recipe panels, Parallel Worlds, New Game+ and the Nightmare game mode. A live player marker (Noita mod → bridge →
viewer) exists but is not released.

Everything source lives under `src/`, in two layers:

- **`src/generator/`** — the product: `lib/` (world generation), `server/` (tile + spawn server, workers, caches), `viewer/`
  (the browser modules of `public/genmap.html`).
- **`src/research/`** — how the generator was derived: the reverse-engineering campaign (Ghidra reads of `noita_dev.exe`,
  captures, experiments, the registries) **and all tests**. Its method is in `src/research/AGENTS.md`; read that file before
  changing a *world-generation law* in `src/generator/lib/` (a constant, a lane, an RNG draw order). Viewer / server / bridge /
  build changes do not need it.

The rest of the root is the usual: `public/` (the viewer page, the game-data pack, Noitool's engines), `mods/noita-live-map/` and `bridge/`
(live tracking), `vendor/` (upstream clones), configs.

Release 1: the generator **runs in the visitor's browser** on GitHub Pages (a Web Worker on the game-data pack; no server). **We ship the game data the generator needs**
(`public/game-data/`, see below) with the same disclaimer as noita-telescope (README → Credits: the game assets belong to Nolla
Games; the project is not affiliated with Nolla Games) — a decision taken 2026-11-26.

## Commands

```bash
# One-time setup
npm install
cd bridge && npm install && cd ..
git submodule update --init --recursive   # vendor/noitamap: only the research capture fetcher needs it (its tile sources)
git clone https://github.com/TwoAbove/noita-tools vendor/noita-tools && git -C vendor/noita-tools checkout 0c7f27c   # plain clone, needed for the fungal/alchemy panels and the has-path overlay (MIT, never modified)
git config core.hooksPath .githooks   # commit gates (src/research/scripts/precommit-gates.mjs), see src/research/AGENTS.md

# The generator (needs the extracted game data, see Environment notes)
npm run gen:server   # tile + spawn server on :8082 (GENMAP_PORT); the viewer is http://localhost:8082/genmap.html
npm run gen:clear    # wipe the generated-world cache (-- --seed N scopes to one seed)

# Live tracking (unreleased)
npm run dev:bridge   # telemetry bridge, WebSocket on 127.0.0.1:8080, localhost + site origins only (BRIDGE_PORT, TELEMETRY_PATH, BRIDGE_HOST, BRIDGE_ALLOWED_ORIGINS; bridge/security.js)

# Tests (vitest; data-dependent suites auto-skip without extracted data)
npm test             # everything (both lanes)
npm run gate:prod    # the PROD lane's full battery now: test:gen against its pinned baseline (needs only the game data; ~6 min) — also what `git push` runs
npm run gate:research  # the RESEARCH lane's full battery now: test:research against its pinned baseline
npm run gate:ghidra  # the research battery + the Ghidra reproducibility test (headless Ghidra; ~10 s) — by hand from a normal terminal, no hook runs it
npm run test:gen     # src/research/tests/generator-test/ — the generator's regression suite (needs only the game data)
npm run test:research  # src/research/tests/research-test/ — exe byte pins, RE tooling, capture contracts

# The shipped game-data pack (public/game-data/noita-data.pack; needs the game data + install on this machine)
npm run data:pack            # rebuild the pack + manifest from the current Noita files
npm run data:pack:check      # rebuild in memory and compare with the committed manifest (Noita update? changed selection?)
npm run data:pack:validate   # prove the pack: 10 jobs (held-out seeds, NG+, PWs, Nightmare) must equal the full data, ~15 min

# The Pages site = the browser build (.github/workflows/deploy-pages.yml)
npm run build        # vite build: genmap.html (backend marker flipped to "browser") + generator-client.js + generator-worker.js + the pack
npm run preview      # serve dist/ (http://localhost:4173/)
npm run parity:browser  # the built site's generator (browser, pack) vs the Node generator (full game data): 7 tiles + the whole spawn report per world, 5 worlds incl. NG+ / PW / Nightmare — needs the game data + Chromium, ~4 min
npm run e2e:browser  # drive the built site in a real headless Chromium (CHROMIUM=… or Playwright's cached shell): map, overlay, panels, seed/NG+/Nightmare, zoom — minutes, not part of npm test
node src/generator/tools/build-fungal-assets.mjs   # regenerate public/fungal/ from vendor/noita-tools (committed)
```

## What a commit must prove: tiers

The commit gate (`src/research/scripts/precommit-gates.mjs`, rules in `precommit-gates-lib.mjs`) proves only what a change can have broken.
The slow check runs before you **publish**, not on every save.

| Tier | When | What runs | Cost |
| ---- | ---- | --------- | ---- |
| **1 — every commit** | code staged, no law | `vitest related` on the staged files (the tests that import them, transitively) + the always-on guards (`GUARDS`: layer rule, Pages bundle, the gate's own logic; + the pack guards when `public/game-data/` moves). Must be clean: exit 0, a summary, ≥ 1 test, no failure, skips within the baselines' budget. No exact counts | seconds |
| **2 — the law, and every push** | a commit touching `src/generator/lib/` or the shared `tests/helpers/` / `tests/fixtures/`; and **every `git push`** (`.githooks/pre-push`) for the lanes the pushed commits touched | the FULL lane batteries with the I36 exact counts (`precommit-baseline.json`, one section per lane): **prod** = `npm run test:gen` (game data only), **research** = `npm run test:research` | ~6 min (the generator suite builds whole worlds) |
| **3 — the Ghidra export (by hand, not a hook)** | `src/research/scripts/ghidra/`, `re-ghidra.sh` or `extractions/ghidra-full/` changed: the hooks only print a NOTE | `re-ghidra-repro.test.mjs` re-runs headless Ghidra and compares byte-for-byte (opt-in: `REA_GHIDRA_REPRO=1`; `npm run gate:ghidra`) | ~10 s, from a normal terminal: Ghidra writes `~/.config/ghidra` and locks its project, so a sandboxed agent session cannot run it |
| none | `.md` only | — | — |

Why it is safe to skip the research suite for a viewer / build change: `generator-test/architecture.test.mjs` pins that research tests, helpers,
lib and scripts import only `src/generator/lib` — never `server`, `browser`, `viewer`, `tools`. Dig commits keep their registry structure
(commit-msg gate). Run a tier by hand: `npm run gate:prod`, `gate:research`, `gate:ghidra`, `gate` (= prod + research). Re-count a lane's
baseline only on a machine that runs its tests.

## Structure

| Path | What it is |
| ---- | ---------- |
| `src/generator/lib/` | The generator: biome layout, wang fill, terrain / caves / surface lanes, template + scene renderer, entity runtime (the game's own Lua in fengari), spawn report, game modes, NG+ |
| `src/generator/server/` | The genmap server (`genmap-server.mjs`): `/gen/tile`, `/gen/status`, `/gen/spawns`, `/gen/zones`, `/gen/asset`, `/fungal/*`; tile / spawn worker pools and their disk caches (the Node serving of all 7 zoom levels; the Pages site does not use it) |
| `src/generator/viewer/` | The viewer's browser modules, served raw at the site root (so they import only each other): `live-link.mjs` (telemetry-bridge link state machine), `genmap-viewer.mjs` (tile entry / status machines), `genmap-spawns.mjs` + `genmap-tooltip.mjs` (spawn overlay logic, fed by `/gen/spawns/:seed`), `genmap-fungal.mjs` + `genmap-alchemy.mjs` (Noitool's `FungalShift.wasm` / `Alchemy.wasm` panels; materials via `server/fungal-assets.mjs`), `genmap-perks.mjs` (the PERKS & REROLLS panel's replay of the game's perk deal: the deck is `perkDeck` of the spawn report = perk.lua run by `lib/perk-deck.mjs`; picks / rerolls / Extra Perk / Gamble are ported here and pinned against the holy-mountain lane by `perk-deck.test`; registered in 3 places like `save-folder.mjs`), `genmap-search.mjs` (the search bar's logic: the index of everything the spawn report places — spells, bosses, perks, flasks and their elements, wands, orbs… props, shop markers and teleporters excluded, nested chest / boss-drop / wand loot included —, the ranking, the tour of the marks of a picked result, the zoom / category plan, the rings; pure, tested by `genmap-search.test`; registered in 3 places like `genmap-perks.mjs`), `genmap-panels.mjs` (the floating windows of the page — WORLD, Wand / Items, Fungal, Alchemy, Perks, the search bar, the info box, the zones key — every card is a TAB of a free window, like a browser's: the four tools share the `tools` window, a tab is dragged onto another window's strip to stack it and out of a strip to become a window, a window moves by its empty strip, resizes by its 8 edge / corner handles and folds onto its strip; windows are pinned to the nearest corner, always on-screen, no docking or flow; a card the page hides is CLOSED and forgets its window — reopened it is back at its home's default place and size, so after a reload only the cards open at load (WORLD, search, info box) are put back from localStorage `noita-livemap:panels` (format v2); pure layout / placement / resize / strip-drop logic + one DOM controller, `createPanels`; registered in 3 places like `genmap-perks.mjs`), `genmap-save.mjs` (the browser build's "my save": the unlock flags = the file names of a picked save00 folder's `persistent/flags`, remembered in localStorage; the server reads save00 itself), `save-folder.mjs` (the save00 folder as a live File System Access handle, Chromium only: the same pick gives the unlock flag names AND the live position — it polls `noita-live-map-telemetry.json`, no bridge — through `createFileLink`, which reuses `live-link.mjs`'s state machine; the handle is remembered in IndexedDB. Registered in 3 places: the server's `VIEWER_MODULES`, `vite.config.ts`, `pages-build.test`) |
| `src/generator/browser/` | The browser build of the generator: `worker-entry.mjs` (init: gunzip + mount the pack; ONE worker = ONE world: tiles / zones / spell meta AND the spawn report, which `buildSpawnReport` derives from that same world — the wang + scene-image lanes re-pass under the report's unlock set, equal to a spawn-only world's, `spawn-report-flags.test`), `client.mjs` (the page side: pack download, one world worker per seed/NG+/PW/mode — a switch TERMINATES it, and its pending report with it —, `apiFetch` answering the viewer's `/gen/*`, canvas tiles, blob-URL icons), `vfs.mjs` (in-memory `node:fs` over the pack, symlinks included), `polyfills.mjs` (Buffer / process / setImmediate), `shims/` (fs, os, url, crypto, readline-sync, pngjs, empty). `vite.config.ts` aliases the Node modules to the shims for this bundle only |
| `src/generator/tools/` | The game-data pack: `data-pack.mjs` (selection rules, build), `pack-format.mjs` (NDP1 format + the Node-free parser the browser bundles), `build-data-pack.mjs` (CLI: build / `--dry` / `--check`), `validate-data-pack.mjs` (full data vs pack on held-out seeds); `build-fungal-assets.mjs`; `browser-harness.mjs` (Chromium + a Pages-like static server), `e2e-browser.mjs`, `parity-browser.mjs` |
| `public/game-data/` | The shipped game data: `noita-data.pack` (11,249 files, 38.6 MB raw, 17.3 MB gzip), `manifest.json`, `LICENSE-noita-tools.txt` (MIT, for the one Noitool-derived file in the pack) |
| `src/generator/update-golden.mjs` | Re-blesses the wang-js regression baseline (`--force` required) |
| `public/genmap.html` | The viewer page (canvas map, spawn overlay, TOOLS panels) |
| `public/fungal/` | Noitool's `FungalShift.wasm` / `Alchemy.wasm` + the material table + its MIT notice, as static files (the server answers the same `/fungal/*` from the vendor clone) |
| `public/fonts/` | Montserrat (variable woff2, latin subset) + its SIL OFL notice: the page's only font, self-hosted — no request leaves the site (the genmap server serves it from `STATIC_FILES`; pinned by `pages-build.test`; credited in the README) |
| `index.html` | The Pages site root: redirects to `genmap.html` (query and hash kept) |
| `src/research/` | The reverse-engineering campaign and all tests — see `src/research/AGENTS.md` |
| `src/research/tests/generator-test/` | The generator's regression suite (+ the layer-boundary guard) |
| `src/research/tests/research-test/` | The research suite: exe byte pins, RE tooling, the commit gates, capture-artifact contracts |
| `src/research/tests/helpers/`, `…/fixtures/` | Helpers shared by both suites; committed oracle fixtures the generator tests read |
| `.cache/generator/` | The generator's own caches (gitignored): `gen-cache`, `tile-cache`, `spawn-cache`, `modfs`, `golden.json`. Research output lives in `src/research/out/` |
| `bridge/index.js`, `bridge/security.js` | File watcher + WebSocket broadcaster (Node ESM: `ws`, `chokidar`; its own `package.json`); `security.js` = the loopback-only bind + the `Origin` policy (pinned by `generator-test/bridge-security.test.mjs`) |
| `mods/noita-live-map/` | The Noita Lua telemetry mod: writes `seed`, `biome`, `x`, `y` to `save00/noita-live-map-telemetry.json` ~10×/s |
| `dist/` | Build output — do not edit |
| `vendor/noitamap/` | Git submodule (fork of acidflow-noita/noitamap): the research capture fetcher reads its tile sources |
| `vendor/noita-tools/` | Plain gitignored clone of TwoAbove/noita-tools (MIT, pinned to 0c7f27c, never updated or modified): the engine of the fungal / alchemy panels and the source of the coalmine overlay `src/generator/lib/has-path.mjs` reads. **Not a reference for world generation** (see `src/research/VERIFIED.md`) |
| `.mcp.json`, `opencode.json`, `.opencode/`, `.githooks/` | Agent / hook wiring for the research workflow (they point into `src/research/scripts/`) |
| `SESSION_CONTEXT.md` | The research session context loader (gitignored by design) |

## Conventions

- Root and `bridge/` are ESM (`"type": "module"`); use `import`/`export`, not `require`.
- Everything is plain JavaScript (`.mjs`, `.js`); the viewer is `public/genmap.html` plus `src/generator/viewer/*.mjs`.
- Treat `vendor/` as read-only upstream code — changes there belong in the respective upstream repos, not here.
- **The layer rule** (pinned by `generator-test/architecture.test.mjs`): nothing under `src/generator/` imports `src/research/`
  (research imports the generator, never the reverse), and viewer modules import only each other. A test that needs the exe or
  Ghidra goes in `research-test/`; a test that needs only the repo and the game data goes in `generator-test/`. A few generator
  tests also compare against capture artifacts (`src/research/out/ref/`, gitignored) and skip when those are absent; the optional
  capture display layer (`src/generator/server/capture-layer.mjs`, default off) reads the same directory.
- **The data pack is WHOLE directories** (`SELECTION` in `data-pack.mjs`), never the files one run happened to open: the generator picks
  files per seed, and a missing file is silently skipped — a traced-files-only pack gave different worlds for 4 of 4 held-out seeds
  (2026-11-24). Change the selection or the pack only together with `data:pack:validate` passing; `committed-data-pack.test.mjs` pins
  the committed bytes to the manifest.
- **Browser portability.** `src/generator/lib` runs unchanged in the browser bundle. It may use `fs`, `path`, `os`, `url`, `crypto` (sha1 / sha256 only), `Buffer`, `process.env` / `platform` / `cwd` / `argv` / `pid`, `setImmediate` — each has a shim — and nothing else of Node (no `worker_threads`, `child_process`, `http`, `zlib`, native modules; those live in `server/`, `tools/`). A new Node API on the generator path breaks the browser silently at run time: `pages-build.test.mjs` (no builtin left in the bundle) and `npm run e2e:browser` catch it. PNG decoding is `lib/png-decode.mjs` (pngjs only encodes, Node-side). Vite replaces the expression `process.env` — `vite.config.ts` maps it to the polyfilled object; do not remove that.
- Generator code (`src/generator/`) is meant to stay portable: no personal paths. Reads outside the game data directory are
  limited to: the install's `data/translations/common.csv` and the Nightmare mod (`findNoitaInstallDir`), and `vendor/noita-tools`
  (the has-path coalmine overlay, the fungal / alchemy engines).
- Domain facts must carry a source (file + section) verified on disk **this session**. Never carry numbers from chat memory,
  prior-session summaries or handovers into work or docs — re-check first.
- No linter/formatter is configured at the repo root; there is no tsconfig.

## Environment notes

- Extracted game data (`-wizard_unpak`): resolved via `NOITA_DATA_DIR`, with a WSL scan of `/mnt/c/Users/*/AppData/LocalLow/Nolla_Games_Noita/data` and the Proton path as fallbacks (`src/generator/lib/paths.mjs`) — the repo carries only the validated pack of the files the generator needs (`public/game-data/`), never the raw folder.
- The Noita install (`NOITA_INSTALL_DIR`, or the usual Steam layouts: `src/generator/lib/game-mode.mjs` `findNoitaInstallDir`) supplies the spell names (`data/translations/common.csv`) and the Nightmare mod.
- Noita runs on Windows; the bridge typically runs in WSL. `/mnt/c/...` paths do not emit file-change events, hence the polling watcher in `bridge/index.js`.
- Telemetry file (Windows/WSL): `%USERPROFILE%\AppData\LocalLow\Nolla_Games_Noita\save00\noita-live-map-telemetry.json`; the Linux/Proton fallback path is handled inside `bridge/index.js`.
- Memory: one generated world measured ~1.4–1.5 GB RSS (2026-11-24, seed 78633191), and a long-running `gen:server` with its default 4 tile workers was observed at ~11.7 GB — do not run it next to the test battery on a 16 GB machine.
