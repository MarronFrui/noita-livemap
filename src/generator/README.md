# src/generator/ — the generator

Noita's procedural world generation, reconstructed: given a seed (plus New Game+ count, Parallel World and game mode), produce
the world the game produces — terrain tiles, pixel scenes, and the spawn report (wands, chests, perks, orbs, bosses…).
`lib/` is the generator, `server/` serves it over HTTP (and runs it on worker threads), the viewer is `public/genmap.html`.

How the reconstruction was derived and verified (Ghidra reads of `noita_dev.exe`, captures, experiments, the registries)
lives in `../research/`; start at `../research/VERIFIED.md`.

## Quick start

Prerequisite: the extracted game data (`NOITA_DATA_DIR`, or auto-detected — `../../AGENTS.md` → Environment notes), then:

```bash
npm run gen:server      # tile + spawn server on :8082 (the viewer: http://localhost:8082/genmap.html)
npm run gen:clear       # wipe the generated-world cache
npm run test:gen        # the generator regression suite
```

## Layout

```
lib/            the generator (world-gen.mjs: ensureWorld; spawn-report.mjs: buildSpawnReport)
server/         the genmap HTTP server, tile / spawn worker pools, disk caches, the static-demo baker
viewer/         the browser modules of public/genmap.html (served raw at the site root)
update-golden.mjs   re-blesses .cache/generator/golden.json

Caches (gitignored) live in ../../.cache/generator/: gen-cache, tile-cache, spawn-cache, modfs, golden.json.
```

Research code does not belong here: dated experiments, capture analysis and RE tooling live in `../research/`. The generator
never imports from it.

## Files

### lib/ (selection — read each module's header for its law)

| File | Purpose |
| ---- | ------- |
| `paths.mjs` | Resolves the extracted game data dir (`NOITA_DATA_DIR` / WSL scan / Proton), `repoRoot`, `CAPTURE_SEED` (78633191) |
| `images.mjs` | PNG/JPEG decode+encode (pngjs, sharp): `readPng`, `writePng`, `readImageRaw`, PNG header peek, color conversions (RGBA ints, ARGB hex) |
| `biomes.mjs` | Parses `_biomes_all.xml` + biome XMLs + `biome_map.png` (70×48); connected-component **areas** per biome color; `biomeAt(tx,ty)` lookup. Game-truth parser (noitool's maps.json = obsolete) |
| `wang-js.mjs` | **Our own JS port** of the corner-mode stbhw builder: exact `NollaPrng` + `SetRandomSeed` (diddle table), template parser, vertex grid, fill scan, pluggable vertex-coloring (sequential vs position-seeded) — the laboratory for coloring hypotheses |

### server/ (generated-map tile server + cache tooling)

| File | Purpose |
| ---- | ------- |
| `genmap-server.mjs` | The genmap MVP tile server (`npm run gen:server`, port `GENMAP_PORT` 8082): `/gen/tile/:seed/:z/:x/:y.png` (± `?c=1`/`?c=0` to override the capture-composite layer, default off), `/gen/status/:seed`, `/gen/zones/:seed`, `/gen/spawns/:seed` + `/gen/spawns-status/:seed` (the Wand / Items report and its build progress), viewer at `/` (`public/genmap.html`) |
| `spawn-service.mjs`, `spawn-job.mjs`, `spawn-worker.mjs` | The spawn-report pipeline of the genmap server: one build per (seed, ng, pw, unlock flags, source revision) on a dedicated worker thread (`spawn-job.mjs`: a spawn-only world built with the report's flags, then `lib/spawn-report.mjs`), queued low-priority as soon as a seed's tiles are built and kept on disk (`.cache/generator/spawn-cache/<rev>/`, plus a game-data pack `spawn-cache/data-pack/`), so the Wand / Items button usually finds it ready; progress at `/gen/spawns-status/:seed` — `src/research/tests/generator-test/spawn-service.test.mjs`, `src/research/tests/generator-test/data-cache.test.mjs` |
| `gen-cache.mjs` | Cache-clearing helper shared by the server endpoints and the CLI |
| `gen-cache-clear.mjs` | CLI: `npm run gen:clear [-- --seed N]` — wipes the generated-world disk cache |

Generated-world caching is three-layered: disk
(`.cache/generator/gen-cache/<revision>/<seed>/<areaKey>.bin`; the `<revision>` (r3b, r3c,
r3d, …) is bumped **manually** when the render pipeline changes), the server's
in-memory per-seed worlds, and the browser's `immutable` tile cache. To force
a brand-new generation: `GET|POST /gen/clear/:seed` (or `/gen/clear` for all
seeds) while the server runs — it drops disk + memory caches and bumps the
`epoch` returned by `/gen/status`, which the viewer appends to tile URLs so
the browser's cache is busted (the viewer's **regen** button does this in one
click) — or `npm run gen:clear` when the server is off.

**Capture-composite display layer** (ISSUES A10; frame law C151): at the
captured seed (78633191) the server serves world px from the capture tiles
(`src/research/out/ref/`, the game's own output) wherever coverage exists, so the viewer
shows the game's true pixels over the still-partial runtime-computed lanes.
Default **OFF** since 2026-10-21 (user call: the capture is a fixed world
that is never the live run's) — re-enable globally with `CAPTURE_LAYER=1`
when starting the server, or toggle per view with the viewer's **capture**
button (`?c=1` / `?c=0` on tile URLs; the layer only fires at the captured
seed either way). It is a display layer, not a generator: the lib lanes
and the bench instruments always read the raw generator.

### tools

| File | Purpose |
| ---- | ------- |
| `update-golden.mjs` | Re-blesses `.cache/generator/golden.json` (the wang-js port regression baseline). Refuses to overwrite without `--force` — re-goldening is always a deliberate act; log the reason in `../research/ABOUT_MATH.md` §6 |

### tests

`npm run test:gen` runs the generator suite (`../research/tests/generator-test/`) — the PROD lane (`npm run gate:prod`: the same run against its pinned
counts); `npm run test:research` runs the research suite (`../research/tests/research-test/`). A commit that touches no world-generation law runs
only the tests related to its files plus a few guards (seconds); a change to `lib/` and every push run the full batteries — see the root
`AGENTS.md`, "What a commit must prove". Data-dependent suites skip automatically when the extracted game
data (or the corresponding artifacts) are absent.
