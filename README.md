# Noita Livemap

A seed-driven map of [Noita](https://store.steampowered.com/app/881100/Noita/)'s world, generated from our own reconstruction of
the game's world generation — not from pre-captured tiles. Enter a seed and get the world the game builds for it:

- **The map** — terrain, pixel scenes, holy mountains, The Work (Heaven / Hell), at any zoom.
- **Spawn overlay** — wands (full stats and spells), chests (and utility boxes, and each holy mountain's Pacifist chest) and their
  contents, potions, hearts, perks, spells (shops, the Eye Room), orbs, bosses (Kivi, Tiny, the Deer and the Gate Guardian included) and
  their drops, essences, runestones, puzzle structures (Meditation Cube, Buried Eye…)… Shop items say what they cost (the game's own
  price, the half-price sale item marked).
- **Search** — a search bar for spells, bosses, perks, potions and their elements, wands, orbs…: autocomplete with the game's icon, name
  and how many marks carry it in this world; pick one and every mark that has it is ringed, the map pans to the nearest, Enter tours the rest.
- **Your unlocks** — spell shops, chests and holy mountains depend on the spells you have unlocked. In the browser, pick your Noita `save00`
  folder under *unlocks* → *my save*: only the file names of its unlock flags are read, in your browser (nothing is uploaded), and the
  save is remembered for the next visit. The Node server reads `save00` itself.
- **Tools** — Fungal shift predictions and Alchemy recipes (Lively Concoction / Draught of Midas), via
  [Noitool](https://github.com/TwoAbove/noita-tools)'s engines; **Perks & rerolls**: the seven holy mountains' perks, the whole perk
  deck, and what each reroll gives — pick a perk or reroll a row and the later mountains (and the map) follow, as in the game.
- **Your layout** — every panel is a tab, like in a browser: the tools (Wand / Items, Fungal, Alchemy, Perks) open as tabs of one window;
  drag a tab onto another window's tab strip to stack it there, or out of the strip to make it a window of its own; drag a window's empty
  strip to move it, an edge or a corner to resize it, click the shown tab to fold it onto its strip. A panel you close forgets its place, size
  and stacking — opened again it is back in its default window. WORLD, the search bar and the info box are remembered in your browser
  (*reset layout* in WORLD puts everything back). Wand / Items is a TOOLS button that shows or hides its panel; the marks of the lines
  checked in it stay on the map either way.
- **Variants** — New Game+ count, Parallel Worlds (experimental), the Nightmare game mode (unmeasured against a capture).
- **Live player marker** — a Noita mod writes your position; a small bridge relays it to the map. *Unreleased.*

![License](https://img.shields.io/badge/license-GPL--3.0-blue.svg)

## Status

**The generator runs in your browser** — open the GitHub Pages site, enter any seed. Nothing is generated on a server: the page downloads the
game data pack (17 MB, cached afterwards) and runs the same generator code as the Node server in a Web Worker, so the world for a seed
appears in ~10–20 s, tiles stream in as you pan, and the Wand / Items overlay is derived from the same world (no second copy in memory). The output is identical to the
Node generator's for the main world, New Game+, both Parallel Worlds and Nightmare: on a real browser, 7 sampled tiles and the whole
spawn report of each of 5 worlds are compared hash for hash with the Node generator on the full game data (`npm run parity:browser`); the pack itself is
validated the same way, 10 of 10 jobs identical (`npm run data:pack:validate`).
A browser generates a tile chunk by chunk, so the map zooms out to level 3; the Node server (below) serves all 7 levels.
Fidelity is measured, not assumed: the research record (`src/research/VERIFIED.md`, `src/research/ISSUES.md`) lists what is verified
against the game binary and captures and what is still approximate.

## Game data

`public/game-data/noita-data.pack` is the part of Noita's data the generator reads — whole directories (`biome`, `biome_impl`, `scripts`,
`entities`, `wang_tiles`, `weather_gfx`, `materials_gfx` and the sprite / icon folders the viewer shows), the English translations and
the Nightmare mode that ships with the game: 11,249 files, 38.6 MB, 17.3 MB gzipped, one deterministic file. It is stamped with the
game build it was packed from (`manifest.json`). A pack is only accepted when it reproduces the generator's output from the full game
data on held-out seeds, New Game+, both Parallel Worlds and Nightmare (`npm run data:pack:validate`: 10 of 10 identical). One file in
it, the coalmine overlay, comes from [Noitool](https://github.com/TwoAbove/noita-tools) (MIT, `public/game-data/LICENSE-noita-tools.txt`).
The pack is rebuilt from your own install with `npm run data:pack`.

## Run it locally

**The browser build, as deployed** (needs nothing from your Noita install — the data pack is in the repo):

```bash
npm install
npm run build && npm run preview     # http://localhost:4173/
```

**The Node server** (all 7 zoom levels, disk caches, the live-tracking bridge) needs Node.js (CI builds with 22) and Noita's data extracted with
`noita.exe -wizard_unpak` (set `NOITA_DATA_DIR`, or it is looked for in the usual Windows / WSL / Proton locations).

```bash
npm install
# optional, for the Fungal / Alchemy panels and the has-path overlay (MIT, pinned, never modified):
git clone https://github.com/TwoAbove/noita-tools vendor/noita-tools && git -C vendor/noita-tools checkout 0c7f27c

npm run gen:server      # then open http://localhost:8082/genmap.html
```

The first view of a seed takes tens of seconds to build; tiles and spawn reports are cached under `.cache/generator/`. A running server
can use several GB of RAM.

### Live tracking (unreleased)

Needs Noita with unsafe mods allowed (the mod writes to the save folder):

1. Copy `mods/noita-live-map/` into Noita's `mods/` folder and enable it.
2. `cd bridge && npm install`, then `npm run dev:bridge` — it watches the telemetry file and broadcasts over WebSocket (`:8080`).
3. Open the viewer; the player marker follows you.

The telemetry is your seed and position, so the bridge listens on the loopback address only (`127.0.0.1`) and refuses a WebSocket handshake
whose `Origin` is not a localhost page or the project's own site. `BRIDGE_PORT` changes the port; `BRIDGE_ALLOWED_ORIGINS` (comma-separated)
adds pages; `BRIDGE_HOST` changes the address — anything but loopback prints a warning, since then any program that can reach the port
reads your position (`bridge/security.js`).

**Without the bridge (Chromium browsers).** Skip step 2: the viewer's *live: save folder…* button asks once for your `save00` folder
(read-only) and follows the position the mod writes there. The same pick loads your unlocks (*my save*). Nothing is uploaded and no
program listens on a port; the browser remembers the folder and asks you to allow it again on a later visit (`save-folder.mjs`).
Firefox and Safari have no folder picker: they keep the bridge.

## Repository layout

```
src/generator/lib/     the generator: world generation
src/generator/server/  the tile + spawn server, worker pools, caches
src/generator/viewer/  the viewer's browser modules (spawn overlay, tooltips, fungal / alchemy panels, movable panels, live-link)
src/generator/browser/ the browser build of the generator: worker, page client, in-memory filesystem, Node-module shims
src/research/          how the generator was derived: reverse-engineering of the game binary, captures, experiments, the
                       registries (start at src/research/VERIFIED.md) — and all the tests (src/research/tests/)
public/genmap.html     the viewer page;  public/game-data/ the game-data pack;  public/fungal/ Noitool's engines
bridge/  mods/noita-live-map/   live tracking
vendor/                upstream code: noitamap (submodule, research only), noita-tools (plain clone, gitignored)
```

`npm test` runs everything; `npm run test:gen` runs the generator's regression suite alone (data-dependent suites skip without
the game data). Contributor and agent guidance: `AGENTS.md`; the research method: `src/research/AGENTS.md`.

## Credits

- Map viewer foundation: [noitamap](https://github.com/acidflow-noita/noitamap) by acidflow / WUOTE (GPL-3.0).
- Fungal shift and Alchemy engines, material tables: [Noitool](https://github.com/TwoAbove/noita-tools) by Seva Maltsev
  (MIT); the coalmine overlay in the data pack comes from the same clone.
- Cross-checking: [Lymm's Telescope](https://github.com/Lymm37/noita-telescope) by Lymm37 (MIT). The spawn overlay is built by running the
  game's own scripts, not from Telescope's code, but Telescope was the independent reference it was checked against: wands, perks, shop
  spells, chests, potions, boss spell drops and the New Game+ map agree on the seeds compared (figures in `src/research/VERIFIED.md`; chests
  1,191 of 1,200, the rest being Telescope's merging of duplicates). Early on three engine functions (the Lua `Random` rounding,
  `RandomDistribution`, `GetRandomActionWithType`) were modelled on Telescope's; they were later replaced by versions read from the game's
  executable, with the same results (`src/research/ISSUES.md` A26). The game-assets disclaimer below uses Telescope's wording.
- Font: [Montserrat](https://github.com/JulietaUla/Montserrat) by The Montserrat Project Authors (SIL Open Font License 1.1), self-hosted
  in `public/fonts/` with its licence (`OFL-Montserrat.txt`); the page asks no font CDN.
- Libraries: [fengari](https://github.com/fengari-lua/fengari) (Lua 5.3 in JavaScript, MIT) runs the game's own scripts;
  [pngjs](https://github.com/pngjs/pngjs) (MIT); [sharp](https://github.com/lovell/sharp) (Apache-2.0, dev tooling).
- All game assets (biome maps, Wang tiles, pixel scenes, sprites, images, icons, and translations) belong to Nolla Games.

*This project is not affiliated with Nolla Games.*

## License

GPL-3.0 (see `LICENSE`), inherited from the noitamap fork.
