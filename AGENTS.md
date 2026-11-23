# AGENTS.md

Guidance for coding agents working in this repository.

## Project

**Noita Livemap** — a local, live interactive map for the game Noita. Fork of
acidflow's noitamap that shows the live player position on the world map.

Data flow:

```
Noita Lua mod  →  telemetry JSON  →  Node bridge  →  frontend  →  noitamap iframe
```

1. `mods/noita-live-map/` (Lua) writes `seed`, `biome`, `x`, `y` to
   `save00/noita-live-map-telemetry.json` ~10x/second.
2. `bridge/` (Node, ESM) watches that file with chokidar and broadcasts over
   WebSocket (port 8080, override with `BRIDGE_PORT`; path override with
   `TELEMETRY_PATH`). Uses polling when the path is under `/mnt/` (WSL).
3. `src/main.ts` (Vite frontend) receives telemetry, displays it, and drives a
   player marker inside the embedded noitamap iframe.

Long-term goal (README.md §Roadmap; the campaign frontier = `mapgen/VERIFIED.md`
§9 + `SESSION_CONTEXT.md`): procedurally generate
the world map for the live seed using our own Ghidra-reconstructed generation
(`mapgen/VERIFIED.md` is the canon), instead of showing pre-captured tiles.

## Commands

```bash
# One-time setup (submodules required)
git submodule update --init --recursive   # vendor/noitamap only
git clone https://github.com/TwoAbove/noita-tools vendor/noita-tools && git -C vendor/noita-tools checkout 0c7f27c   # plain clone, optional (fungal panel + has-path data)
npm install
cd bridge && npm install
cd ../vendor/noitamap && npm install && npm run build
cd ../..
npm run copy:noitamap
git config core.hooksPath .githooks   # MANDATORY commit gates (scripts/precommit-gates.mjs)

# Development (two terminals)
npm run dev:bridge   # bridge WebSocket server on :8080
npm run dev          # Vite dev server on http://localhost:5173/

# Map generation (generate-exact.mjs is the model; the genmap server runs it)
npm run capture:fetch  # fetch capture tiles (seed 78633191) -> mapgen/out/ref/  [ground truth]
npm run gen:server   # generated-map tile server on :8082 (mapgen/server/genmap-server.mjs)
npm run gen:clear    # wipe the generated-world cache (-- --seed N scopes to one seed)
node mapgen/experiments/2026-10-10-surface-shape-iou.mjs  # the shape instrument (E2 sentinel)

# Capture analysis (see mapcap/README.md; artifacts in mapcap/out/, gitignored)
node mapcap/analyze-capture.mjs --name <run> --seed <seed> [--stitched <png>] [--chunks true]
node mapcap/diff-captures.mjs --a <runA> --b <runB>
node mapcap/diff-vs-reference.mjs --name <run>

# Wang Lab (controlled fill experiments; see mapgen/README.md + ABOUT_MATH §7.6)
node mapgen/experiments/2026-09-04-lab-vertex-recovery.mjs          # dumps → vertex grids

# Tests (vitest; data-dependent suites auto-skip without extracted data)
npm test             # full battery: API surface, PRNG, wang fill, hasPath
                     # oracle, world cache, map-format spec, mapcap JSON
                     # specs, telemetry contract ( see tests/ )

# Production build
npm run build
npm run preview
```

### Reverse engineering with REA (MCP)

The byte side of every dig reads `noita_dev.exe` through the REA MCP server
(Ghidra provider). It is wired per-project — no global setup needed:

- `.mcp.json` (Claude Code) and `opencode.json` (opencode) both launch
  `scripts/rea-mcp.sh`, which sets the Ghidra/JDK env (defaults
  `~/tools/ghidra`, `~/tools/jdk`; override with `REA_GHIDRA_DIR` /
  `REA_JAVA_HOME`), pins the target, points Ghidra at the seed file and runs
  `rea-agents@6.4.0 mcp` (override `REA_VERSION`).
- **The target is pinned:** `npm run re:target` copies the exe to
  `mapgen/re/target/noita_dev.exe` (gitignored) only if its sha256 equals
  the build every registry VA refers to (`d2f7dbef…0285`); a Steam update
  fails loudly instead of silently shifting every address. Always
  `open_binary` that path (`node scripts/rea-target.mjs --path`).
- **The seed file** `mapgen/re/noita_dev.seeds.tsv` names the functions the
  campaign has byte-read (true VAs, cited to their registry rows), so
  decompiles read `surfaceField` / `bandRampEval` instead of `FUN_0090a860`.
  Names are reading aids, never evidence. Add a row when a dig byte-reads a
  new function; `npm run re:check` (and `tests/rea-seeds.test.mjs`) verifies
  every seed is a real function start. `REA_SEEDS=0` disables it.
- `npm run re:doctor` = the pin + REA's own readiness check for Ghidra.
- **Session loop:** `open_binary` (the first analysis of this 17 MB exe is
  slow — the startup ceiling is 8 h) → `analyze_function` /
  `procedure_pseudo_code` / `procedure_callers` / `xrefs` →
  `export_evidence_bundle` into `mapgen/extractions/` (gitignored) →
  `npm run re:bundle -- <file>` prints size + md5 for its MANIFEST row →
  `close_binary` at session end. REA's Ghidra project is per-session (it
  is deleted on close), so the evidence bundle is the durable artifact.

- **Cite gate (Ghidra full functions).** `tests/re-cites.test.mjs` refuses a
  MANIFEST row whose cited VA range is not WHOLE Ghidra function(s) per
  `mapgen/re/function-bounds.tsv` (regen: `scripts/re-ghidra.sh bounds <file>`);
  a sub-range is cited as `0xA..0xB ⊂ 0xE..0xF` (the ⊂ range = whole function(s), each
  exported whole under `mapgen/extractions/`); `mapgen/re/cites-grandfathered.txt` = pre-gate
  rows (now empty; never add). Export a function with `scripts/re-ghidra.sh asm <dir> <va,...>` (or REA
  `analyze_function`); the same test checks every `.asm` byte-equals the pinned exe.
- Tests: vitest battery in `tests/` (`npm test`); data-dependent suites
  auto-skip without extracted data.
- No linter/formatter is configured at the repo root; there is no root
  tsconfig (Vite compiles `src/main.ts` directly).

## Structure

| Path | What it is |
| ---- | ---------- |
| `bridge/index.js` | File watcher + WebSocket broadcaster (Node ESM: `ws`, `chokidar`) |
| `mapgen/` | Map generation: biome layout parser, wang fill, terrain lanes, chunk renderer, tile server, capture fetcher (plain ESM `.mjs`) |
| `mapgen/extractions/` | Byte-extraction dumps (gitignored, path-stable) + tracked `MANIFEST.md` — the manifest rows that docs and code cite (charter: extraction protocol) |
| `mapcap/` | Capture-based ground truth: noita-mapcap slicing, seed-differential analysis, predetermined zones (`mapcap/README.md`) |
| `mods/noita-live-map/` | Noita Lua telemetry mod (`init.lua`, `files/telemetry.lua`) |
| `src/main.ts`, `src/style.css` | Vite frontend; embeds noitamap iframe |
| `src/live-link.mjs` | The telemetry-bridge link state machine (off/connecting/waiting/live/stale/retrying), shared by `src/main.ts` and `public/genmap.html`; pure `transition()` + `describe()` (the only status text) — `tests/live-link.test.mjs` |
| `src/genmap-viewer.mjs` | The genmap viewer's tile-entry (retry), status-poll (one loop) and status-line machines — `tests/genmap-viewer.test.mjs`; served with live-link by the genmap server |
| `src/genmap-fungal.mjs` | The genmap viewer's Fungal shifts panel (TOOLS button): calls Noitool's `FungalShift.wasm`, shapes rows (flask sides, self-material drop, the re-roll flag), per-seed progress + 5-min cooldown; checked against the game's own `fungal_shift.lua` in WangLuaHost — `tests/genmap-fungal.test.mjs` |
| `src/genmap-alchemy.mjs` | The genmap viewer's Alchemy recipes panel (TOOLS button): the seed's Healthium (Lively Concoction) and Midas (Alchemic Precursor) recipes, 3 materials each, from Noitool's `Alchemy.wasm` + the fungal panel's material table (served by `mapgen/server/fungal-assets.mjs`, `/fungal/Alchemy.wasm`); flags the engine's non-deterministic top-of-u32 seeds — `tests/genmap-alchemy.test.mjs` |
| `src/genmap-spawns.mjs` | The genmap spawn overlay's pure logic (categories, hit-test, tooltips); fed by `/gen/spawns/:seed` (`mapgen/lib/spawn-report.mjs`); served by the genmap server — `tests/genmap-spawns.test.mjs` |
| `index.html` | Vite entry point |
| `scripts/copy-noitamap.mjs` | Copies built noitamap assets into `public/noitamap/` |
| `scripts/rea-mcp.sh`, `scripts/rea-target.mjs`, `scripts/rea-lib.mjs` | REA MCP launcher, target pin + seed check, shared helpers |
| `mapgen/re/` | REA inputs: `noita_dev.seeds.tsv` (tracked) + `target/` (the pinned exe copy, gitignored) |
| `.mcp.json`, `opencode.json` | Project MCP registration of REA for Claude Code / opencode |
| `public/noitamap/` | **Generated** — do not edit; comes from `vendor/noitamap/public` |
| `dist/` | Build output — do not edit |
| `vendor/noitamap/` | Git submodule (fork of acidflow-noita/noitamap) |
| `vendor/noita-tools/` | Plain gitignored clone of upstream TwoAbove/noita-tools (MIT; `git clone https://github.com/TwoAbove/noita-tools vendor/noita-tools`, pinned to 0c7f27c, never updated or modified) — **OBSOLETE as a mapgen reference**: never a comparison target for world generation (see `mapgen/VERIFIED.md`); a data container (the coalmine overlay, `lib/has-path.mjs`) and the **product engine of the fungal shift panel** (`FungalShift.wasm` + its material table, served by `mapgen/server/fungal-assets.mjs`) |
| `SESSION_CONTEXT.md` | **The session context loader** (gitignored by design) — read at session start |

## Campaign method charter

Enforced by the `/dig` command. No separate method file — these are the
rules, with the incident that motivates each in one line:

- **Claim levels — B/M/D.** Every claim is B (BYTE: this-session
  full-function extraction, cited to a `mapgen/extractions/MANIFEST.md`
  row), M (MEASURED: instrument artifact), or D (DEBT: a stand-in — must
  be registered in `ISSUES.md` §A, FLAGGED in code, and queued). D
  claims are never load-bearing. **Purification law:** an active-path
  dig ends with fewer D-rows than it started with, or re-opens its
  scope. *(C51's mispin lived ~10 digs by hiding among untagged claims.)*
- **Full-window extraction + fresh reads.** Read claims from the
  enclosing function's prologue→ret, loop heads and epilogues included,
  extracted THIS session; a prior cite is a hint, not evidence.
  Predict the law before opening the disasm; if the port surprises
  you, re-read the bytes — never accommodate the surprise in code.
  *(Dig #122's re-read started past the count roll; dig #123's
  `trunc(−x)` idiom was explained instead of re-read.)*
- **Anti-loop guard (mechanical since dig #125).** A dig names its NEW
  evidence in its ABOUT entry as '**NEW EVIDENCE:**' — the commit-msg
  gate REFUSES any dig entry lacking the declaration (grandfathered ≤
  124); if no new evidence exists, the dig is a repeat — the next queue
  item instead.
- **Count tests.** Stream/budget laws get 0/1/N count tests plus the
  skip path; a replacement test must FAIL under the old law's
  arithmetic; data-dependent suites must RUN (not skip) in gates.
  *(Dig #123's 2-group resolver bug.)*
- **Stream-first.** While a D-level lane sits upstream in the RNG
  stream, shape metrics (C97 IoU) are noise — interpret them only after
  the stream trace is clean through the touched lane and everything
  upstream. Build the stream-trace instrument with dig #124 (fnA walk).
- **Measurement law — meters are tagged, never a compass (entry (128), post-I31).**
  Composed-output meters cannot steer a port: the one-stream generator
  decorrelates 100% of downstream output on any draw-count change, so a
  pointwise/scalar meter reads a coin flip, and while several
  divergences coexist its deltas are error sums that re-cancel
  ((121)–(123) + (127) regressions). Every meter run in an entry carries
  a `METER-CLASS:` tag — **E0** bit-identity/golden/byte-bar (the only
  composed-output pass/fail), **E1** count/distribution laws (presence
  counts, census medians, per-phase draw counts, histograms = THE
  incremental compass), **E2** shape/registration scores (C97-family
  IoU/dyOpt/profL1, C79 line IoU), **E3** sampled pointwise meters (the
  C48 12-sample rows). E2/E3 = regression SENTINELS ONLY; a delta with
  no law-level explanation is logged `UNATTRIBUTED` and is evidence for
  or against NOTHING in either direction — a meter never motivates a
  port change, and a change is never claimed "confirmed" by a scalar it
  cannot rule on. Every A/B pre-registers a `PREDICTION:` line (expected
  class, direction, and the outcome that would FALSIFY the law) BEFORE
  the run; an out-of-prediction result = a byte read, never
  accommodation. The steering compass = the LANE-CLOSED ledger
  (per-phase stream equality, the rng-probe methodology that scored
  100% on 2,113,568 draws) + E1 count laws; composite attribution is
  arbitrated only by a byte-side FULL-GRID dump (game-lab; I31). The
  gate refuses any new ABOUT_MATH entry citing IoU/fG/rms/meanAbs/C79/
  C97 numbers without `METER-CLASS:` in it. *(Full incident history +
  ground rules: entry (128); the regime's first artifact = the I31
  differential.)*
- **No tuning; one dig = one commit.** Commit correctness even when the
  metric ticks down (precedents: digs #122/#123); port + tests + gates +
  the four registries land in one commit, tree ends clean.
- **Document laws (user mandate, post-entry-(128)).** The .md set is
  CLOSED — AGENTS.md (method) · VERIFIED.md (canon) · ABOUT_MATH.md §6
  (evidence log) · CONSTANTS.md (numbers) · ISSUES.md (defects/debt) ·
  `mapgen/extractions/MANIFEST.md` (extraction cites) · README.md files
  (usage only). **NO new .md files, ever** — a fact's home is the
  registry that already owns its kind (amend in place, one home per
  fact, no per-site stamps); the pre-commit gate refuses any added .md
  outside that set. **Removal is allowed** (see the Synthesis law) —
  only *new* .md files are refused; a superseded line is deleted, not
  annotated. And an existence claim ("no X exists", either
  written or acted on) requires a NAMED artifact sweep performed this
  session — grep `src/ public/ mapgen/server` + `git log --all --oneline
  -- <pattern>` + the registers — before it may move work. *(The
  genmap.html duplication: an un-swept "no viewer exists" claim
  rebuilt over a 29-commit-old product.)*
- **Dead-code honesty:** a replaced viewer/instrument page is deleted
  in the same session it is superseded; parallel copies of a product
  are divergence, not safety.
- **Synthesis law (user mandate, 2026-10-21 — the append-only phase is
  over).** Registries carry CURRENT state, never history. Git history is
  the archive: removing a line loses nothing (`git log -p` keeps it).
  Every session MAY — and any session that notices rot MUST — remove:
  (a) superseded text whose correction has already landed, (b) closed
  issues (collapse to one line + the owning §6 entry that holds the
  narrative), (c) duplicate or contradicted statements (keep the true
  one, delete the false one — no struck-through ghosts), (d) entries
  that were eliminated or never landed (a false positive rots into a
  misleading one). An entry that is closed is ONE line, not a
  chronicle; a standing entry is a STATE, not a dig-by-dig log. A
  synthesis commit is a normal non-dig commit whose message names what
  was removed and where each narrative now lives (§6 entry or commit).
  *(Charter history: the old "rows are never silently deleted" rule
  produced 12.5k-line logs, 2k-word table cells and I-rows that exist
  as 4 scattered `[~]` fragments — retracted by the user, 2026-10-21.)*
- **Numbers are claims.** Every reported number carries its unit, range
  and reproduction path; an unqualified number is a non-claim. The
  shorthand decodes as follows — each row is verifiable at its named
  location:
  - `dig #N` / `evidence entry (N)` — one dig = one read→law→port→test
    →docs cycle (ABOUT_MATH §6, dated).
  - `C-row` = one CONSTANTS.md entry (byte-pinned constants/laws, VA
    cites + width). `I-row` = one issue (ISSUES.md). `§8 row` = one
    proven-wrong claim (VERIFIED do-not-re-test). `A1..A6` = one debt
    row (ISSUES §A register). `X-row` = one extraction manifest entry
    (`mapgen/extractions/MANIFEST.md`: file + VA range + md5).
  - `stream / draws` — the PRNG sequence; every draw = one uniform
    u ∈ (0,1) at a consumption site (which site + how many = the count
    laws; see caves-field.mjs header).
  - `IoU <x>` — 2-D solid-mask agreement generated-vs-capture, **0..1
    (1 = pixel-identical)**, aggregated over the 56 C97 capture tiles;
    plain = before registration tolerance; `IoU-shifted` = after the
    best vertical shift. `fG`/`fR` = solid-pixel FRACTION generated /
    reference (0..1 over 512×512). `dyOpt` = best vertical registration
    shift in tile rows (−256..+256; negative = generated sits lower).
    Instrument: `mapgen/experiments/2026-10-10-surface-shape-iou.mjs`;
    artifacts: `mapgen/out/surface-shape-*.json` + overlays.

## Conventions

- Root and `bridge/` are ESM (`"type": "module"`); use `import`/`export`, not `require`.
- Frontend is TypeScript; bridge and scripts are plain JavaScript (`.js`, `.mjs`).
- Treat `vendor/` as read-only upstream code — changes there belong in the
  respective submodule repos, not here.
- Mapgen sessions: start at `SESSION_CONTEXT.md` (gitignored context
  loader, kept current per dig) → derive live state from the four
  registries — no other handover files exist.
- Domain facts must carry a source (file + section) verified on disk **this
  session**. Never carry numbers from chat memory, prior-session summaries, or
  handovers into work or docs — re-check first.
- Map-gen documentation is **two-layered**:
  - `mapgen/ABOUT_MATH.md` §6 is the evidence log — new research results
    (including eliminations and open hypotheses) land there first, with a
    status tag. Like every registry it follows the Synthesis law (above):
    superseded text is removed, git history is the archive.
  - `mapgen/VERIFIED.md` is the distilled canon — verified truths,
    eliminated-don't-retest rows, and the ranked open frontier. When a result
    from the evidence log settles, distill it into `VERIFIED.md` (with its
    source pointer); when new evidence overturns a canon row, the false claim
    leaves the canon and becomes ONE §8 do-not-retest row (no struck-through
    ghost left behind). Feed session context from
    `VERIFIED.md`; read `ABOUT_MATH.md` (and `git log -p`) only for the
    history of a specific claim.

## Environment notes

- Noita install: `/mnt/e/Programmes/Steam/steamapps/common/Noita`
  (`noita_dev.exe` = the RE target, `tools_modding/` ships `wang_gen.exe`).
- RE toolchain (REA's Ghidra provider): Ghidra 12.1.3 at `~/tools/ghidra`,
  JDK 21 at `~/tools/jdk` (`npm run re:doctor` checks both).
- Extracted game data (Step 0 done, `-wizard_unpak`): `/mnt/c/Users/xan98/AppData/LocalLow/Nolla_Games_Noita/data/` — resolved via `NOITA_DATA_DIR` with that path as fallback, never copied into the repo.
- Windows user for telemetry/bridge paths: `xan98`.
- Noita runs on Windows; the bridge typically runs in WSL. `/mnt/c/...` paths
  do not emit file-change events, hence the polling watcher in `bridge/index.js`.
- Telemetry file (Windows/WSL):
  `%USERPROFILE%\AppData\LocalLow\Nolla_Games_Noita\save00\noita-live-map-telemetry.json`
- Linux/Proton fallback path is handled inside `bridge/index.js`.
