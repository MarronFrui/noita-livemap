// The Work's SPAWN lane (Heaven / Hell) — what the wang spawn collector does on the rows above / below the biome map.
//
// BYTES (noita_dev.exe, sha256 d2f7dbef…0285; every VA read whole this session — CONSTANTS C210, src/research/extractions/MANIFEST.md):
// - The collector 0x909370 (C191) runs on EVERY chunk the game loads, the Work rows included. Per lattice px (step 10 from the chunk
//   origin): ebx = the chunk's biome — the wang-grid read at (pmod(X >> 9, W), clamp(Y >> 9, 0, H−1)) @0x9093a2..0x9093ec, X / Y = px +
//   (G2, G1) — so above / below the map it is biome row 0 / 47 (the_sky / the_end on cols 27..41); the px counts only when GetBiomeAt
//   0x909da0 (the C187 edge law) resolves the SAME biome (`cmp eax,ebx; jne skip` @0x909411). A kind-2 (wang) biome reads the spawn byte
//   from its image `[ebx+0x1d4]+0x40` at the flip-0 cell (wx, wy) = trunc((X + 0.5)/10) through 0x9fe6b0, which wraps BOTH axes by
//   positive modulo (@0x9fe6b6..0x9fe716, the C186 getter's twin) ⇒ a Work row re-reads the MAIN band's spawn bytes at y mod 2457 cells.
// - What the byte holds (B): the plane +0x40 is written by BitmapNoise_LoadFromImageData 0x8f9ab0: a colour the material resolver (`P+0xb0`,
//   0x8ee1b0) does not know goes to the SPAWN resolver (`P+0xb4`, installed by 0x8ee230 bound to the AREA's biome script: 0x7eb220(script,
//   colour) = a std::map find, −1 if absent) and the plane stores IDX + 1 (@0x8fa067..0x8fa0af; idx > 254 ⇒ the grey arm). idx = the colour's
//   position in THAT script's function list: 0x7ec4e0 (GetOrCreateScript) creates a script and registers the wang_scripts.csv defaults
//   FIRST, walking a std::map in ASCENDING key order (the R/B-swapped colour, 0x454d90, A17 d1i), then the biome Lua's own
//   RegisterSpawnFunction calls append (AddScriptColor 0x7eb020: idx = the name vector's size; a colour already registered is IGNORED,
//   first wins). INFERRED (D): that Init 0x905fb0 shares ONE world P between the wang biomes' `[B+0x1d4]` (the store @0x908583 and the single
//   `new(0xb8)` @0x907323 are read) and fills it from each job's OWN chunks — the shape of its loops (@0x907408..0x9085cd), the C186
//   capture match (Heaven re-reads the whole main band) and the C191 ownership measurement (a neighbour's cells never fire) say so.
// - What a record does: the consumer (0x794620 @0x795864..0x795b5e) takes each 32-byte record {x, y, 1, 1, b, idx, 0, B}, builds the script
//   path from B+0x1d8 (the CHUNK biome the collector stored — NOT the area the byte came from), and 0x7ebf60 queues {script(B), idx, x, y, …};
//   the script method 0x7eace0 calls GetFunctionName 0x7eb180 = names_B[idx] (bounds-checked) and runs that Lua function at (x, y). The hop
//   queue entry → 0x7eace0 is the one link NOT byte-followed (D): the queue processor sits behind the Lua-call glue (0x85d7b0 / 0x85db20).
// CONSEQUENCE: a main-band pixel the area's script reads as function #k fires, on a Work row, the function #k of the Work biome's script.
// the_end.lua / the_sky.lua share one script (data/scripts/biomes/the_end.lua): [30 csv defaults] + spawn_shopitem (#30) + spawn_specialshop
// (#31) — so a snowcave / coalmine / … pixel of function #30 / #31 becomes a tier-10 spell shop item there (spawn_shopitem: 1 in 50 outside
// y −3000..1000; spawn_specialshop: always), and the defaults run the_end.lua's own definitions of the same names.
// The rect gate (@0x90965b..0x909675): a record is kept only when world_pos lies inside the call's rect [x1, x2) × [y1, y2) (x2 = x1 + w − 1;
// the driver 0x792580 hands its region rect, @0x793338..0x793358; a 512-px chunk is INFERRED from the margin assert x < 0x1ff @0x79349a and
// agrees with the Telescope's blockEdgeSpawns) — the record sits 5..14 px before its loop px, so a cell whose
// record falls before the chunk's first px is dropped there (the seam).
// NOT modelled: the job order of overlapping wang areas (a chunk's cells are read from the area that owns the chunk), and the engine's
// per-frame camera culling.

import { biomeAtPixel, biomeChunkDef } from "./biomes.mjs";
import { INIT_COLOR, spawnLoopPx, SPAWN_G1 } from "./wang-scenes.mjs";

// The csv default map's KEY (0x454d90 @0x454df1..0x454e0e, X238): the colour with its R and B bytes swapped, alpha 0xff, compared unsigned.
export const defaultKey = (rgb24) => (((0xff000000 | (rgb24 & 0xff00)) | ((rgb24 & 0xff) << 16) | ((rgb24 >>> 16) & 0xff)) >>> 0);

// The script's function-name table, in the ENGINE's order (0x7ec4e0 + 0x7eb020): the csv defaults in ascending KEY order (spawn_small_enemies
// = 1, spawn_items = 5 — the A17 d1i ranks), then the script's RegisterSpawnFunction calls in call order; a colour already in the table
// is ignored (first wins). defaults: Map(rgb24 → name) = loadWangScriptsCsv; registered: [[rgb24, name], …] = WangLuaHost.registered.
export function scriptFunctionNames(defaults, registered = []) {
  const names = [], idxOf = new Map();
  const add = (c, n) => { if (idxOf.has(c)) return; idxOf.set(c, names.length); names.push(n); };
  for (const c of [...defaults.keys()].sort((a, b) => defaultKey(a) - defaultKey(b))) add(c, defaults.get(c));
  for (const [c, n] of registered) add(c, n);
  return { names, idxOf };
}

// The world wang image's spawn-byte plane (P+0x40): idx + 1 at every spawn cell of every wang area, in P's cell frame
// (cell = 10 px; width floor(W·512/10), height floor(H·512/10), Init @0x907358..0x90738f). A cell is read from the area whose biome
// OWNS its loop px (the collector's own gate, areaOwner); a colour that is not in the area script's list, INIT (the per-chunk init, the
// template lane's) or past idx 254 writes nothing.
//   areas: world.areas; rawOf(a) → { w, h, rgb } | null; ownerOf(a) → (u, v) => bool (the CHUNK that holds the cell's loop px belongs to the
//   area's biome — Init 0x905fb0 copies a job's cells chunk by chunk into the shared P (@0x907408..0x908566), so an edge-displaced px
//   (the collector's GetBiomeAt gate, C187) still keeps the chunk owner's byte); namesOf(luaScript) → { names, idxOf }
export function buildSpawnPlane({ cfg, areas, rawOf, ownerOf, namesOf }) {
  const cw = Math.floor((cfg.map.width * 512) / 10), ch = Math.floor((cfg.map.height * 512) / 10);
  const plane = new Uint8Array(cw * ch);
  for (const a of areas) {
    if (!a.def.luaScript) continue; // no script ⇒ no spawn resolver (P+0xb4 stays null)
    const raw = rawOf(a);
    if (!raw) continue;
    const { idxOf } = namesOf(a.def.luaScript);
    const own = ownerOf(a);
    const x0 = Math.trunc((a.area.x1 * 512) / 10), y0 = Math.trunc((a.area.y1 * 512) / 10);
    for (let j = 0; j < raw.h; j++) {
      for (let i = 0; i < raw.w; i++) {
        const p = 3 * (j * raw.w + i);
        const c = (raw.rgb[p] << 16) | (raw.rgb[p + 1] << 8) | raw.rgb[p + 2];
        if (c === INIT_COLOR) continue;
        const idx = idxOf.get(c);
        if (idx === undefined || idx > 0xfe) continue;
        const cx = x0 + i, cy = y0 + j;
        if (cx >= cw || cy >= ch) continue;
        const { u, v } = spawnLoopPx(cx, cy);
        if (!own(u, v)) continue;
        plane[cy * cw + cx] = idx + 1;
      }
    }
  }
  return { plane, cw, ch };
}

const pmod = (a, n) => ((a % n) + n) % n;

// The spawn records of the Work rows: biome rows −V_OFF_Y..−1 (Heaven) and H..H+V_OFF_Y−1 (Hell) of the clamped virtual map.
// Calls each record's function `names_B[idx]` in B's own script host. -> void (the hosts record the entities).
//   plane/cw/ch = buildSpawnPlane; hostFor(luaScript) → WangLuaHost; namesOf(luaScript); pwDx = the parallel world's x shift (px)
export function runWorkSpawns({ cfg, plane, cw, ch, hostFor, namesOf, pwDx = 0 }) {
  const W = cfg.map.width, H = cfg.map.height;
  const G2 = cfg.originX * 512;
  const rows = [];
  for (let ty = -cfg.V_OFF_Y; ty < 0; ty++) rows.push(ty);
  for (let ty = H; ty < H + cfg.V_OFF_Y; ty++) rows.push(ty);
  let records = 0;
  for (const ty of rows) {
    for (let tx = 0; tx < W; tx++) {
      const B = biomeChunkDef(cfg, tx, ty); // the vmap clamp: row 0 above the map, row 47 below
      if (!B?.templateFile || !B.luaScript) continue; // only a wang biome reads the spawn byte (kind 2, @0x909424); a script-less one has no list
      const u0 = tx * 512, v0 = ty * 512;
      let names = null, host = null;
      for (let m = 0; m * 10 < 512; m++) {
        const v = v0 + 10 * m, wy = Math.trunc((v + 0.5) / 10);
        const row = pmod(wy, ch) * cw;
        for (let k = 0; k * 10 < 512; k++) {
          const u = u0 + 10 * k, wx = Math.trunc((u + 0.5) / 10);
          const b = plane[row + pmod(wx, cw)];
          if (!b) continue;
          if (biomeAtPixel(cfg, u + pwDx, v) !== B) continue; // the collector's gate: GetBiomeAt must resolve the chunk's own biome (C187)
          // the record position (C191): 10·w − 5 − G, in biome-map px here (pu, pv); kept only inside the chunk's rect [u0, u0 + 510] (the rect gate)
          const pu = 10 * wx - 5, pv = 10 * wy - 5;
          if (pu < u0 || pv < v0 || pu >= u0 + 511 || pv >= v0 + 511) continue;
          names ??= namesOf(B.luaScript).names;
          const name = names[b - 1];
          if (!name) continue; // GetFunctionName(idx) past the list: the engine logs and drops
          host ??= hostFor(B.luaScript);
          if (host.call(name, pu - G2, pv - SPAWN_G1)) records++; // the host adds the parallel world's pwDx itself
        }
      }
    }
  }
  return records;
}
